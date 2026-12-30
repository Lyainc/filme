/**
 * #82 / #215 KOBIS 검색 회귀 — 현재 제목 입력 패널(InPlaceFieldEditor).
 * IME 커밋, 한 글자 제목, 공백 무검색, detail 경합과 완료 게이팅(#284)을 검증한다.
 * 목록 렌더·검색 오류는 inPlacePanelS3, 결과 행 메타데이터는 inPlaceKobisResultRow가 맡는다.
 * fetch 전역 스왑과 fake timer로 실제 useKobisSearch를 구동한다.
 */
import { describe, expect, test, beforeEach, afterEach, jest } from 'bun:test';
import { act, useState } from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { usePhototicket } from '@/hooks/usePhototicket';
import { useExportReady } from '@/hooks/useExportReady';
import { InPlaceFieldEditor } from '@/components/v2/InPlaceFieldEditor';

const MOVIE_A = {
  movieCd: 'M001', movieNm: '영화A', movieNmEn: 'Movie A', openDt: '20141106', genreAlt: '드라마', nationAlt: '한국', prdtYear: '2014',
  typeNm: '장편', prdtStatNm: '개봉', directors: [{ peopleNm: '감독A' }],
};
const MOVIE_B = { movieCd: 'M002', movieNm: '영화B', movieNmEn: 'Movie B', openDt: '20190320', genreAlt: 'SF', nationAlt: '한국', prdtYear: '2019' };
const SEARCH_RESPONSE = { movieListResult: { movieList: [MOVIE_A, MOVIE_B] } };

function detailResponse(actorName: string, showTm: string) {
  return { movieInfoResult: { movieInfo: { nations: [{ nationNm: '한국' }], actors: [{ peopleNm: actorName, peopleNmEn: '' }], showTm } } };
}

const originalFetch = globalThis.fetch;
let searchCalls: string[];

function mockFetch(detailImpl: (movieCd: string) => Promise<Response>) {
  globalThis.fetch = ((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('/api/kobis/search')) {
      searchCalls.push(new URLSearchParams(url.split('?')[1]).get('movieNm') ?? '');
      return Promise.resolve(Response.json(SEARCH_RESPONSE));
    }
    if (url.startsWith('/api/kobis/detail')) {
      return detailImpl(new URLSearchParams(url.split('?')[1]).get('movieCd') ?? '');
    }
    return Promise.reject(new Error(`unexpected fetch: ${url}`));
  }) as typeof fetch;
}

let photoRef: ReturnType<typeof usePhototicket>;
function Harness() {
  const photo = usePhototicket();
  photoRef = photo;
  const canExport = useExportReady({ state: photo.state });
  const [wrapperEl, setWrapperEl] = useState<HTMLDivElement | null>(null);
  const [ticketEl, setTicketEl] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <div data-testid="export">{canExport ? 'ready' : 'blocked'}</div>
      <div ref={setWrapperEl}>
        <div ref={setTicketEl}>
          <span data-field-tap="title">제목</span>
        </div>
      </div>
      {wrapperEl && ticketEl && (
        <InPlaceFieldEditor photo={photo} field="title" wrapperEl={wrapperEl} ticketEl={ticketEl} onField={() => {}} onClose={() => {}} onLift={() => {}} />
      )}
    </>
  );
}

// 300ms 디바운스를 fake timer로 발화시킨다 — act(async)가 뒤이은 fetch/json/setState 마이크로태스크
// 체인도 settle될 때까지 흡수한다(React act의 표준 fake-timer 패턴).
const flushDebounce = () => act(async () => { jest.advanceTimersByTime(310); });
const titleInput = () => screen.getByRole('textbox', { name: '제목' }) as HTMLInputElement;
const results = () => screen.queryAllByRole('option');
const info = () => photoRef.state.movieInfo;

beforeEach(() => {
  window.localStorage.clear();
  searchCalls = [];
  mockFetch((movieCd) => Promise.resolve(Response.json(detailResponse(`배우-${movieCd}`, '120'))));
  jest.useFakeTimers();
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  globalThis.fetch = originalFetch;
  jest.useRealTimers();
});

describe('InPlaceFieldEditor 제목 KOBIS 검색', () => {
  test('compositionend가 최종 커밋 값으로 재검색(#82 IME)', async () => {
    render(<Harness />);
    const input = titleInput();
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: '기생추' } });
    // 최종 글자가 trailing change 없이 DOM 값으로만 반영되는 IME를 재현한다.
    input.value = '기생충';
    fireEvent.compositionEnd(input);
    await flushDebounce();
    // 디바운스가 onChange+compositionend 스케줄을 한 번으로 합침.
    expect(searchCalls).toEqual(['기생충']);
    expect(results().length).toBe(2);
  });

  test('1글자 제목도 검색된다(#82 단일 문자 게이트)', async () => {
    render(<Harness />);
    fireEvent.change(titleInput(), { target: { value: '돈' } });
    await flushDebounce();
    expect(searchCalls).toEqual(['돈']);
  });

  test('공백만 입력하면 검색하지 않는다', async () => {
    render(<Harness />);
    fireEvent.change(titleInput(), { target: { value: '   ' } });
    await flushDebounce();
    expect(searchCalls).toEqual([]);
    expect(results().length).toBe(0);
  });

  test('detail 경합: 늦게 도착한 이전 선택의 detail이 최신을 덮지 않는다(#82 race)', async () => {
    const pending = new Map<string, (res: Response) => void>();
    mockFetch((movieCd) => new Promise<Response>((resolve) => pending.set(movieCd, resolve)));
    render(<Harness />);

    // A 선택 — detail 미해결.
    fireEvent.change(titleInput(), { target: { value: '영화' } });
    await flushDebounce();
    await act(async () => { fireEvent.click(screen.getByText('영화A')); });
    expect(info().title).toBe('영화A');

    // 다시 검색해 B 선택 — A detail 여전히 미해결.
    fireEvent.change(titleInput(), { target: { value: '영화' } });
    await flushDebounce();
    await act(async () => { fireEvent.click(screen.getByText('영화B')); });
    expect(info().title).toBe('영화B');

    // B detail 먼저 해결.
    await act(async () => { pending.get('M002')!(Response.json(detailResponse('배우B', '95'))); });
    expect(info().actors).toBe('배우B');
    expect(info().runtime).toBe('95 MIN');

    // A stale detail 늦게 도착 → 버려져야 함.
    await act(async () => { pending.get('M001')!(Response.json(detailResponse('배우A', '170'))); });
    expect(info().actors).toBe('배우B');
    expect(info().runtime).toBe('95 MIN');
  });

  test('detail 조회가 미해결이어도 export 게이팅은 그대로 열려 있다(#284 pending 게이트 제거)', async () => {
    const pending = new Map<string, (res: Response) => void>();
    mockFetch((movieCd) => new Promise<Response>((resolve) => pending.set(movieCd, resolve)));
    render(<Harness />);
    expect(screen.getByTestId('export').textContent).toBe('blocked');

    fireEvent.change(titleInput(), { target: { value: '영화' } });
    await flushDebounce();
    // A 선택: 제목·원제·개봉일이 즉시 반영되고 detail(M001)은 미해결로 남는다.
    await act(async () => { fireEvent.click(screen.getByText('영화A')); });
    expect(pending.has('M001')).toBe(true);
    expect(info().title).toBe('영화A');
    expect(info().titleOg).toBe('Movie A');
    expect(info().releaseDate).toBe('2014-11-06');
    // detail in-flight인데도 export는 열려 있어야 한다 — 현재 표면은 pending을 게이팅하지 않는다.
    expect(screen.getByTestId('export').textContent).toBe('ready');

    // detail 해결 후에도 동일.
    await act(async () => { pending.get('M001')!(Response.json(detailResponse('배우A', '120'))); });
    expect(screen.getByTestId('export').textContent).toBe('ready');
  });
});
