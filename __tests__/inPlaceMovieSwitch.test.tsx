/**
 * #876 — 제목 패널에서 KOBIS 결과를 직접 골라 영화를 바꿀 때 영화에 딸린 값(원제 · 개봉일 · 출연 · 러닝타임 · 재개봉)의
 * 처리와 상세 조회 실패 안내. 실제 usePhototicket + InPlaceFieldEditor, fetch만 스텁한다.
 */
import { describe, expect, test, afterEach } from 'bun:test';
import { act, useState } from 'react';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MovieInfo } from '@/types';
import { usePhototicket } from '@/hooks/usePhototicket';
import { InPlaceFieldEditor } from '@/components/v2/InPlaceFieldEditor';

const movie = (movieCd: string, movieNm: string) => ({ movieCd, movieNm, movieNmEn: '', openDt: '', directors: [] });
const A = movie('A', '영화 에이');
const B = movie('B', '영화 비');
const C = movie('C', '영화 씨');
const DETAIL = { actors: [{ peopleNm: '새 배우' }], showTm: '120' };

/** detail 값이 null이면 그 상세 요청은 실패(500)한다. */
function stubKobis(details: Record<string, Record<string, unknown> | null>) {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost');
    if (url.pathname === '/api/kobis/search') {
      const list = [A, B, C].filter((m) => m.movieNm === url.searchParams.get('movieNm'));
      return Response.json({ movieListResult: { movieList: list } });
    }
    const detail = details[url.searchParams.get('movieCd')!];
    return detail ? Response.json({ movieInfoResult: { movieInfo: detail } }) : new Response('', { status: 500 });
  }) as typeof fetch;
}

let photo: ReturnType<typeof usePhototicket>;
function Harness() {
  photo = usePhototicket();
  const [wrapperEl, setWrapperEl] = useState<HTMLDivElement | null>(null);
  const [ticketEl, setTicketEl] = useState<HTMLDivElement | null>(null);
  return (
    <div>
      <div ref={setWrapperEl}>
        <div ref={setTicketEl} />
      </div>
      {wrapperEl && ticketEl && (
        <InPlaceFieldEditor photo={photo} field="title" wrapperEl={wrapperEl} ticketEl={ticketEl} onField={() => {}} onClose={() => {}} onLift={() => {}} />
      )}
    </div>
  );
}

const originalFetch = globalThis.fetch;
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  globalThis.fetch = originalFetch;
});

const WATCHED = { theater: 'CGV 강남', seat: 'H12', watchDate: '2026-01-02', rating: 4.5, quote: '한줄평', signature: '서명' };
const FILLED_A: Partial<MovieInfo> = {
  title: A.movieNm, movieCd: 'A', titleOg: 'A original', releaseDate: '2014-03-20', actors: 'A 배우', runtime: '99 MIN',
  isReissue: true, reissueDate: '2020-01-01', ...WATCHED,
};
const info = () => photo.state.movieInfo;
const seed = (patch: Partial<MovieInfo>) => act(() => photo.updateMovieInfo(patch));
const type = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });
const notice = () => screen.queryByText('출연 · 러닝타임을 불러오지 못했어요') !== null;

async function pick(user: ReturnType<typeof userEvent.setup>, target: typeof A) {
  type(target.movieNm);
  const option = await screen.findByRole('option');
  await waitFor(() => expect(option.textContent).toContain(target.movieNm));
  await user.click(within(option).getByRole('button'));
}

describe('제목 패널에서 영화를 직접 고르기 (#876)', () => {
  test('다른 영화면 새 영화에 없는 값 · 재개봉을 비우고, 관람 기록은 남긴다', async () => {
    const user = userEvent.setup();
    stubKobis({ B: { actors: [{ peopleNm: '새 배우' }] } }); // 러닝타임 없음
    render(<Harness />);
    seed(FILLED_A);
    await pick(user, B);
    await waitFor(() => expect(info().actors).toBe('새 배우'));
    expect(info()).toMatchObject({
      title: B.movieNm, movieCd: 'B', titleOg: '', releaseDate: '', runtime: '', isReissue: false, reissueDate: '', ...WATCHED,
    });
    expect(notice()).toBe(false);
  });

  test('상세가 실패하면 비운 채 알리고, 다시 시도가 성공하면 채우고 안내를 걷는다', async () => {
    const user = userEvent.setup();
    stubKobis({ B: null });
    render(<Harness />);
    seed(FILLED_A);
    await pick(user, B);
    await waitFor(() => expect(notice()).toBe(true));
    expect(info()).toMatchObject({ movieCd: 'B', actors: '', runtime: '' });

    // 또 실패하면 다시 보인다.
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(notice()).toBe(true));

    let answer = () => {};
    const gate = new Promise<void>((r) => { answer = r; });
    globalThis.fetch = (async () => {
      await gate;
      return Response.json({ movieInfoResult: { movieInfo: DETAIL } });
    }) as unknown as typeof fetch;
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(screen.getByRole('status').textContent).toBe('검색 중…');
    await act(async () => answer());
    await waitFor(() => expect(info().actors).toBe('새 배우'));
    expect(info().runtime).toBe('120 MIN');
    expect(notice()).toBe(false);
  });

  test('실패 뒤 제목을 고치면 안내가 사라진다', async () => {
    const user = userEvent.setup();
    stubKobis({ B: null });
    render(<Harness />);
    await pick(user, B);
    await waitFor(() => expect(notice()).toBe(true));
    const { title, movieCd } = info();
    type('');
    expect(notice()).toBe(false);
    seed({ title, movieCd }); // 실행 취소로 돌아와도 결과가 버려질 [다시 시도]를 되살리지 않는다
    expect(notice()).toBe(false);
  });

  test('제목을 타이핑한 뒤 같은 영화를 다시 고르면 직접 적은 값이 남는다', async () => {
    const user = userEvent.setup();
    stubKobis({ A: {} });
    render(<Harness />);
    seed(FILLED_A);
    type('영화');
    await pick(user, A);
    await act(async () => {});
    expect(info()).toMatchObject(FILLED_A);
  });

  test.each([
    ['새 값이 없으면 미리 적은 값이 남는다', {}, '88 MIN'],
    ['새 값이 있으면 새 값이 된다', DETAIL, '120 MIN'],
  ])('빈 티켓에서 처음 고를 때 %s', async (_, detail, runtime) => {
    const user = userEvent.setup();
    stubKobis({ B: detail });
    render(<Harness />);
    seed({ isReissue: true, reissueDate: '2020-01-01', runtime: '88 MIN' });
    await pick(user, B);
    await act(async () => {});
    await waitFor(() => expect(info().runtime).toBe(runtime));
    expect(info()).toMatchObject({ movieCd: 'B', isReissue: true, reissueDate: '2020-01-01' });
  });

  test('제목만 직접 고치고 결과를 고르지 않으면 아무것도 비우지 않는다', async () => {
    stubKobis({});
    render(<Harness />);
    seed(FILLED_A);
    type(B.movieNm);
    await screen.findByRole('option');
    const { title: _t, movieCd: _m, ...rest } = FILLED_A;
    expect(info()).toMatchObject({ ...rest, title: B.movieNm });
  });

  test('한 패널에서 A → B → C로 골라도 B의 값이 C에 남지 않는다', async () => {
    const user = userEvent.setup();
    stubKobis({ A: {}, B: DETAIL, C: {} });
    render(<Harness />);
    await pick(user, A);
    await pick(user, B);
    await waitFor(() => expect(info().actors).toBe('새 배우'));
    await pick(user, C);
    await act(async () => {});
    expect(info()).toMatchObject({ movieCd: 'C', actors: '', runtime: '' });
  });
});
