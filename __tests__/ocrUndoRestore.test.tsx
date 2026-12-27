/**
 * Regression test for #163 (and the #141 review P1 it codifies).
 *
 * OCR injection mutates two separate slices of state at once:
 *  - form fields (theater/seat/... on `movieInfo`), and
 *  - chain components (`chainVisible`/`chainLabel`), which land in the
 *    exported ticket — the P1 bug was that undo reverted the form fields but
 *    NOT `chainLabel`, leaving a stale brand label baked into the export.
 *
 * This drives the real OcrUploadCard ↔ useOcrUndo state flow through
 * @testing-library/react + user-event, with only `runOcr` mocked, and asserts
 * that "되돌리기" (undo) restores BOTH slices atomically to the pre-OCR snapshot.
 * If handleCancelOcr stops reverting the component snapshot, this fails.
 *
 * Renders MobileEditorShell (the #261 production path), which itself owns
 * useOcrUndo + OcrUploadCard + OcrUndoBanner — the real wiring users hit. Guards the
 * shell's own prop wiring (ocr.apply / setComponents / currentComponents / banner onCancel).
 */
import { describe, expect, test, afterAll, afterEach, mock, spyOn } from 'bun:test';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PhototicketState } from '@/types';
import { STAMP_LABEL_MAX } from '@/constants/fields';
import { OCR_BANNER_HEIGHT_PX } from '@/components/v2/OcrUndoBanner';
import {
  addPosterViaSheet,
  enterWithOcrViaSheet,
  makeFromSheet,
  ocrFileInput,
  uploadScreenshotViaSheet,
} from './helpers/landingAttach';

// runOcr must be mocked BEFORE MobileEditorShell (which transitively imports it via
// OcrUploadCard) is loaded — bun's mock.module is not hoisted, so the shell is
// pulled in via require below, after this registration.
let ocrImpl: (file: File) => Promise<Record<string, unknown>> = async () => ({});
// 스프레드 스냅샷 + afterAll 복원(#611·#618) — `require()`가 주는 건 살아있는 네임스페이스라
// mock.module이 그 객체를 제자리에서 갈아끼운다. 복사본으로 떠 둬야 복원이 진짜 복원이 된다.
// 안 되돌리면 이 runOcr 스텁이 프로세스 끝까지 남아, 뒤 파일이 실제 OCR 호출 대신 이 파일이
// 마지막에 심어둔 ocrImpl을 받는다.
const realOcr = { ...require('@/utils/ocr') };
mock.module('@/utils/ocr', () => ({
  ...realOcr,
  runOcr: (file: File) => ocrImpl(file),
}));

// #809 테스트 전용 — 포스터 크롭 파이프라인(posterCropPipeline.test.tsx와 같은 스프레드 스냅샷
// 관례)도 이 파일에서 가로챈다. canvas 의존 getCroppedImg만 스텁하고 실물 ImageCropModal을 태운다.
const realImageCrop = { ...require('@/utils/imageCrop') };
mock.module('@/utils/imageCrop', () => ({
  ...realImageCrop,
  getCroppedImg: () => Promise.resolve('blob:cropped-809'),
}));

// title 인식 시 OcrUploadCard가 트리거하는 비동기 KOBIS 보강(triggerKobisLookup)은 실제 모듈을
// 그대로 두고 global.fetch만 스텁한다 — @/utils/kobisLookup을 mock.module하면 실제 구현을
// 검증하는 kobisLookup.test.ts가 같은 프로세스에서 이 mock을 받아버린다(bun mock.module은
// 파일 간 격리가 안 되는 프로세스 전역이라 — bun-mock-module-global-leak 메모).
const { clearKobisLookupCache } =
  require('@/utils/kobisLookup') as typeof import('@/utils/kobisLookup');

// require (not top-level await import) so the shell loads AFTER the mock above
// without tripping the es5 target's no-top-level-await rule.
const { MobileEditorShell } =
  require('@/components/v2/MobileEditorShell') as typeof import('@/components/v2/MobileEditorShell');
const { usePhototicket } =
  require('@/hooks/usePhototicket') as typeof import('@/hooks/usePhototicket');

// The Harness owns the real phototicket state (like the page does) and exposes
// the latest snapshot so assertions read the source of truth, not the DOM.
let captured: PhototicketState;

// 프로덕션 OCR 배선은 MobileEditorShell이 직접 쥔 useOcrUndo/OcrUploadCard/OcrUndoBanner다. layout은
// preview 렌더와 무관한 'stub'(OCR은 croppedImageUrl 없이도 동작 — 카드가 collapse 밖·미게이팅).
function MobileHarness() {
  const photo = usePhototicket();
  captured = photo.state;
  return (
    <>
      {/* #328 max 회귀 테스트 전용 시드 — ZoomSegment pill은 croppedImageUrl이 있어야 렌더된다. */}
      <button type="button" onClick={() => photo.handleImageUpload('blob:test-poster')}>
        seed-poster
      </button>
      {/* #348 전용 시드 — formatVisible 기본값이 true라, OCR이 노출을 실제로 "켜는지" 보려면
          꺼둔 상태에서 출발해야 한다(기본값에 기대면 아무것도 검증 못 한다). */}
      <button type="button" onClick={() => photo.updateComponents({ formatVisible: false })}>
        seed-format-off
      </button>
      {/* #737 전용 시드 — 랜딩이 아직 안 걷힌 상태(landingDismissed=false)에서 이미 movieInfo가
          채워져 있는 걸 흉내낸다(복원된 draft). "새로 시작" OCR 경로가 이 값을 리셋해야 한다. */}
      <button
        type="button"
        onClick={() => photo.updateMovieInfo({ theater: '인터스텔라 극장', title: '인터스텔라' })}
      >
        seed-draft-theater
      </button>
      {/* 같은 #737 시드의 components 축 — 옛 draft가 극장/포맷 스탬프 라벨까지 들고 있던 경우.
          fresh-reset 재구성이 prevValues(movieInfo)뿐 아니라 prevComponents도 INITIAL_STATE에서
          떠야 한다는 걸 재는 자리다(claude-review PR #742 P1). */}
      <button
        type="button"
        onClick={() =>
          photo.updateComponents({ chainLabel: '메가박스', formatLabel: 'Dolby', formatVisible: true })
        }
      >
        seed-draft-stamps
      </button>
      {/* #807 전용 — 사용자가 OCR이 채운 극장을 직접 고친 것. 편집기는 전부 updateMovieInfo로 모이고
          되돌리기는 그 시점 상태만 보므로, 어느 편집 경로인지는 판정에 영향이 없다. */}
      <button type="button" onClick={() => photo.updateMovieInfo({ theater: '사용자가 고친 극장' })}>
        seed-user-edit-theater
      </button>
      <button type="button" onClick={() => photo.updateMovieInfo({ theater: 'CGV 강남', seat: 'H12' })}>
        seed-user-restore-ocr-values
      </button>
      <button type="button" onClick={() => photo.updateMovieInfo({ seat: '사용자가 고친 좌석' })}>
        seed-user-edit-seat
      </button>
      <button type="button" onClick={() => photo.updateComponents({ chainLabel: '사용자 라벨' })}>
        seed-user-edit-chain
      </button>
      <button type="button" onClick={() => photo.updateMovieInfo({ titleOg: '사용자가 고친 원제' })}>
        seed-user-edit-titleog
      </button>
      {/* #876 전용 — 재개봉 두 칸을 적어 둔 상태, 그리고 검색으로 또 다른 영화를 직접 고른 것. */}
      <button type="button" onClick={() => photo.updateMovieInfo({ isReissue: true, reissueDate: '2020-01-01' })}>
        seed-reissue
      </button>
      <button type="button" onClick={() => photo.beginMovieSelection({ title: '직접 고른 영화', movieCd: '999' })}>
        seed-user-pick-movie
      </button>
      <MobileEditorShell
        photo={photo}
        canExport
        theme="light"
        themePreference="light"
        onThemeChange={() => {}}
        onDone={() => {}}
        disabledReason=""
        previewMovieInfo={photo.state.movieInfo}
        previewComponents={{ ...photo.state.components, layout: 'stub' }}
        fieldVisibility={photo.state.fieldVisibility}
      />
    </>
  );
}

afterEach(() => {
  cleanup();
  // #731 테스트가 '임시저장'으로 초안을 localStorage에 쓴다 — 안 비우면 다음 파일이 그 초안을 안고
  // 시작한다. 예전엔 바로 뒤에 돌던 형압 테스트 파일이 우연히 치워줘서 가려져 있었다(#785).
  window.localStorage.clear();
  ocrImpl = async () => ({});
  clearKobisLookupCache();
  // fetch spy는 중간 단언이 실패해도 항상 복원되도록 afterEach에서 처리한다(claude-review
  // PR #397 P2 — 테스트 끝에서만 수동 mockRestore하면 실패 시 다음 테스트로 누수될 수 있었다).
  mock.restore();
});

afterAll(() => {
  mock.module('@/utils/ocr', () => realOcr);
  mock.module('@/utils/imageCrop', () => realImageCrop);
});

// 실제 kobisLookup을 태우고 fetch만 스텁한다(위 clearKobisLookupCache 주석). spy는 afterEach가 복원한다.
const GRAND_BUDAPEST = { movieCd: '20147727', movieNm: '그랜드 부다페스트 호텔', movieNmEn: 'The Grand Budapest Hotel', openDt: '20140320' };
function stubKobis(movieList: unknown[], detail: Record<string, unknown> = {}, detailOk = true, gate?: Promise<void>) {
  spyOn(global, 'fetch').mockImplementation((async (url: string) => {
    await gate; // 조회 중 상태를 붙들어 두는 테스트용
    if (url.includes('/api/kobis/search')) {
      return { ok: true, json: async () => ({ movieListResult: { movieList } }) };
    }
    if (url.includes('/api/kobis/detail')) {
      return { ok: detailOk, json: async () => ({ movieInfoResult: { movieInfo: detail } }) };
    }
    throw new Error(`unexpected url: ${url}`);
  }) as unknown as typeof fetch);
}

describe('OCR undo restoration (#163 / #141 P1)', () => {
  // #261 P1: 셸이 직접 소유한 배선(ocr.apply / setComponents / currentComponents / 배너 onCancel)을
  // 검증 — 프로덕션 모바일이 타는 실제 경로.
  test('MobileEditorShell 경로: undo가 chainVisible/chainLabel + 폼 필드를 원자 복원', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);

    expect(captured.components.chainLabel).toBe('');
    expect(captured.components.chainVisible).toBe(true);
    expect(captured.movieInfo.theater).toBe('');
    expect(captured.movieInfo.seat).toBe('');

    ocrImpl = async () => ({
      chain: 'cgv',
      theater: 'CGV 용산아이파크몰',
      seat: 'H12',
    });

    await enterWithOcrViaSheet(user); // 랜딩 첨부 시트 → 스크린샷 → 만들기(#826 S9)

    const undoButton = await screen.findByRole('button', { name: '되돌리기' });
    expect(captured.components.chainLabel).toBe('CGV');
    expect(captured.components.chainVisible).toBe(true);
    expect(captured.movieInfo.theater).toBe('CGV 용산아이파크몰');
    expect(captured.movieInfo.seat).toBe('H12');

    await user.click(undoButton);

    expect(captured.components.chainLabel).toBe(''); // #141 P1: 라벨 원자 복원
    expect(captured.components.chainVisible).toBe(true);
    expect(captured.movieInfo.theater).toBe('');
    expect(captured.movieInfo.seat).toBe('');

    // `!!` 강제 변환 — 사유는 #693(docs/TESTING.md §8).
    await waitFor(() => {
      expect(!!screen.queryByRole('button', { name: '되돌리기' })).toBe(false);
    });
  });

  // #348: chain과 대칭으로 format도 라벨 자동 채움 + 스탬프 노출 ON. 상태만이 아니라 티켓
  // 프리뷰에 스탬프가 실제로 찍히는 것까지 본다 — formatLabel은 export에 들어가므로 undo도
  // chain과 똑같이 원자 복원해야 한다(#141 리뷰 P1과 같은 이유).
  test('OCR이 인식한 format이 포맷 스탬프를 켜고, undo가 라벨·노출을 되돌린다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);

    // 랜딩을 먼저 걷어야 한다 — #737부터 랜딩이 안 걷힌 채(landingDismissed=false) OCR을 돌리면
    // "새로 시작" 경로가 문서를 리셋해 아래 시드가 지워진다. 실제 프로덕션에서도 포스터가 있는
    // 문서는 항상 landingDismissed=true를 동반하므로(handlePosterCropComplete) 이 순서가 실제 흐름과 맞다.
    await user.click(screen.getByTestId('landing-skip-poster'));

    // 티켓 프리뷰(TicketRenderer)는 croppedImageUrl이 있어야 렌더된다 — 스탬프를 눈으로 보려면 필요.
    await user.click(screen.getByText('seed-poster'));
    await user.click(screen.getByText('seed-format-off'));
    expect(captured.components.formatVisible).toBe(false);
    expect(captured.components.formatLabel).toBe('');
    expect(screen.queryByText('IMAX') === null).toBe(true);

    ocrImpl = async () => ({
      chain: 'cgv',
      format: 'IMAX',
      theater: '영등포타임스퀘어',
    });

    await user.upload(
      ocrFileInput(),
      new File(['x'], 'ticket.png', { type: 'image/png' })
    );

    const undoButton = await screen.findByRole('button', { name: '되돌리기' });
    expect(captured.components.formatVisible).toBe(true);
    expect(captured.components.formatLabel).toBe('IMAX');
    expect(screen.getAllByText('IMAX').length).toBeGreaterThan(0);

    await user.click(undoButton);

    expect(captured.components.formatVisible).toBe(false);
    expect(captured.components.formatLabel).toBe('');
    expect(screen.queryByText('IMAX') === null).toBe(true);
    // chain 스냅샷이 format과 한 객체에 실려도 서로 덮지 않는지 — 같은 prevComponents를 공유한다.
    expect(captured.components.chainLabel).toBe('');
  });

  // #348 PR #351 리뷰 P1: format은 자유 문자열이라 chain의 enum 같은 길이 보장이 없다. 모델이
  // 프롬프트를 벗어나 상영관 줄을 통째로 뱉으면 TextStamp(nowrap·축소 로직 없음)가 티켓 레이아웃을
  // 민다 — 수동 입력(StampSheet의 maxLength)과 같은 상한으로 잘라야 한다.
  test('OCR format이 길게 와도 수동 입력과 같은 상한(STAMP_LABEL_MAX)으로 잘린다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);

    ocrImpl = async () => ({ format: '  IMAX LASER 2D 전도연관[CGV아트하우스] 10층  ' });

    await enterWithOcrViaSheet(user);

    await screen.findByRole('button', { name: '되돌리기' });
    expect(captured.components.formatLabel.length).toBeLessThanOrEqual(STAMP_LABEL_MAX);
    expect(captured.components.formatLabel).toBe(
      'IMAX LASER 2D 전도연관[CGV아트하우스] 10층'.slice(0, STAMP_LABEL_MAX)
    );
  });

  // #379 PR #397 claude-review P1: OCR이 인식한 title이 비동기 KOBIS 보강으로 movieCd를 채우는데,
  // kobisKeys 스냅샷에 movieCd가 빠져 있으면 undo가 title/actors 등은 되돌려도 movieCd는 그대로
  // 남아 바코드 fallback(#379)이 언두된 영화의 movieCd를 계속 반영한다 — #141 P1과 같은 클래스의
  // atomic-restore 버그.
  test('OCR title이 트리거한 KOBIS 보강의 movieCd도 undo가 원자 복원한다', async () => {
    const user = userEvent.setup();

    stubKobis([GRAND_BUDAPEST]);

    render(<MobileHarness />);

    expect(captured.movieInfo.movieCd).toBeUndefined();

    ocrImpl = async () => ({ title: '그랜드 부다페스트 호텔' });

    await enterWithOcrViaSheet(user);

    const undoButton = await screen.findByRole('button', { name: '되돌리기' });
    await waitFor(() => {
      expect(captured.movieInfo.movieCd).toBe('20147727');
    });

    await user.click(undoButton);

    expect(captured.movieInfo.movieCd).toBeUndefined();
    expect(captured.movieInfo.title).toBe('');
  });

  // #328 claude-review 재검토 P1: max는 헤더·서브메뉴·pill·OCR과 함께 OCR 되돌리기 배너·토스트도
  // 숨겨야 "티켓만 노출"이라는 스펙이 성립한다 — 배너가 뜬 채로 전체 보기하면 풀스크린 위에 겹쳐 보이고
  // 탭도 되던 버그(PR #332)의 회귀 테스트.
  test('OCR 배너가 뜬 채로 전체 보기하면 배너가 숨고, 기본 복귀 시 다시 보인다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);

    ocrImpl = async () => ({ theater: 'CGV 용산아이파크몰' });
    await enterWithOcrViaSheet(user);
    await user.click(screen.getByText('seed-poster')); // 전체 보기 버튼은 포스터가 있어야 선다
    expect(await screen.findByRole('button', { name: '되돌리기' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '전체 보기' }));
    expect(screen.queryByRole('button', { name: '되돌리기' }) === null).toBe(true);

    await user.click(screen.getByRole('button', { name: '기본 크기로 돌아가기' }));
    expect(screen.getByRole('button', { name: '되돌리기' })).toBeTruthy();
  });
});

describe('OCR undo가 새 문서 리셋 위에서 일어나면 옛 draft가 아니라 빈 문서로 돌아간다 (#737)', () => {
  test('랜딩이 안 걷힌 채(새로 시작) OCR을 적용하면, 되돌리기가 리셋 전 draft 값이 아니라 빈 값으로 돌아간다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);

    // "이어서 만들기" 없이 곧장 시트의 OCR로 진입하는 시나리오 — landingDismissed는 아직 false다(#826 S9: 새 문서는
    // 인식 시작 때 열리고 랜딩은 만들기가 걷는다). 그 상태에서 movieInfo가 이미 채워져 있는 건 방금 떠난 옛 draft를 흉내낸다.
    await user.click(screen.getByText('seed-draft-theater'));
    expect(captured.movieInfo.theater).toBe('인터스텔라 극장');

    // 새 티켓의 실제 인식 결과 — 옛 draft와 다른 극장이라 restore-vs-reset 차이가 드러난다.
    ocrImpl = async () => ({ theater: 'CGV 강남', seat: 'H12' });

    await enterWithOcrViaSheet(user);

    const undoButton = await screen.findByRole('button', { name: '되돌리기' });
    // "새로 시작" 경로가 옛 draft를 먼저 지운 위에 OCR 값이 얹힌다.
    expect(captured.movieInfo.theater).toBe('CGV 강남');
    expect(captured.movieInfo.seat).toBe('H12');

    await user.click(undoButton);

    // 회귀 지점: 고치기 전엔 prevValues가 리셋 전 currentInfo에서 떠서 '인터스텔라 극장'이 되살아났다.
    expect(captured.movieInfo.theater).toBe('');
    expect(captured.movieInfo.seat).toBe('');
    expect(captured.movieInfo.title).toBe('');
  });

  // claude-review PR #742 P1 — 위 케이스는 movieInfo 축(theater/seat/title)만 잰다. fresh-reset
  // 재구성은 prevComponents(chainLabel/formatLabel/formatVisible)도 같은 방식으로 INITIAL_STATE에서
  // 뜨는데, 그 축은 어느 테스트도 fresh 분기로 통과시키지 않았다 — 기존 chain/format undo 케이스는
  // 시작 상태가 이미 비어 있거나(구분력 없음) landing-skip-poster를 먼저 눌러 non-fresh로 우회한다.
  test('스탬프 라벨도 마찬가지다 — 되돌리기가 옛 draft의 chain/format 라벨을 되살리지 않는다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);

    // 랜딩을 안 걷은 채(landingDismissed=false) 옛 draft가 스탬프 라벨을 들고 있는 상태.
    await user.click(screen.getByText('seed-draft-stamps'));
    expect(captured.components.chainLabel).toBe('메가박스');
    expect(captured.components.formatLabel).toBe('Dolby');

    // 옛 draft와 다른 값이라 restore-vs-reset 차이가 드러난다.
    ocrImpl = async () => ({ chain: 'cgv', format: 'IMAX' });

    await enterWithOcrViaSheet(user);

    const undoButton = await screen.findByRole('button', { name: '되돌리기' });
    expect(captured.components.chainLabel).toBe('CGV');
    expect(captured.components.formatLabel).toBe('IMAX');

    await user.click(undoButton);

    // 회귀 지점: prevComponents가 리셋 **전** 값에서 뜨면 여기서 '메가박스'/'Dolby'가 되살아난다.
    expect(captured.components.chainLabel).toBe('');
    expect(captured.components.formatLabel).toBe('');
  });

  // fresh-context 리뷰 지적 — resetFresh를 문서 전체 리셋으로 구현하면, OCR 적용~되돌리기 사이에
  // 사용자가 한 다른 편집(포스터 추가 등)까지 undo가 통째로 삼킨다. undo는 OCR이 채운 필드만
  // 되돌려야 한다.
  test('OCR 적용 뒤 다른 편집(포스터 추가)을 했다면, 되돌리기가 그 편집까지 지우지 않는다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);

    ocrImpl = async () => ({ theater: 'CGV 강남' });
    await enterWithOcrViaSheet(user);
    const undoButton = await screen.findByRole('button', { name: '되돌리기' });
    expect(captured.movieInfo.theater).toBe('CGV 강남');

    // OCR 배너가 뜬 채로 무관한 편집을 한다 — 포스터 추가.
    await user.click(screen.getByText('seed-poster'));
    expect(captured.croppedImageUrl).toBe('blob:test-poster');

    await user.click(undoButton);

    // OCR이 채운 필드만 되돌아가고, 그 뒤에 한 편집(포스터)은 살아남는다.
    expect(captured.movieInfo.theater).toBe('');
    expect(captured.croppedImageUrl).toBe('blob:test-poster');
  });
});

describe('문서를 리셋하면 옛 문서의 OCR 되돌리기가 같이 사라진다 (#804)', () => {
  // 메뉴 초기화는 2탭 arm이고, 더블탭 가드(350ms) 밖에서 재탭해야 실행된다(#374·PR #375 P1).
  async function clearFromMenu(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: '편집 메뉴' }));
    await user.click(screen.getByRole('button', { name: '초기화' }));
    await new Promise((r) => setTimeout(r, 400));
    await user.click(screen.getByRole('button', { name: '한 번 더 눌러 전체 삭제' }));
  }

  test('OCR 배너가 뜬 채로 메뉴에서 초기화하면 배너가 사라지고, 새 문서에 옛 OCR 전 값이 되돌려지지 않는다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);

    // 편집 중인 문서 — OCR 전 값이 빈 값이 아니어야 "옛 값이 되돌려졌는지"가 새 문서의 빈 값과 구분된다.
    await user.click(screen.getByTestId('landing-skip-poster'));
    await user.click(screen.getByText('seed-draft-theater'));
    ocrImpl = async () => ({ theater: 'CGV 강남', seat: 'H12' });
    await user.upload(ocrFileInput(), new File(['x'], 'ticket.png', { type: 'image/png' }));
    await screen.findByRole('button', { name: '되돌리기' });
    expect(captured.movieInfo.theater).toBe('CGV 강남');

    await clearFromMenu(user);
    expect(captured.movieInfo.theater).toBe('');

    // 초기화 직후(랜딩 위)에 이미 없어야 한다 — 배너는 fixed라 랜딩 위에도 떠서, 남아 있으면 누르는
    // 순간 '인터스텔라 극장'이 새 문서에 쓰인다. 새로 시작(startFreshDoc)을 거친 뒤에만 재면
    // performClear 쪽 누락을 못 잡는다. `!!` 강제 변환 — 사유는 #693(docs/TESTING.md §8).
    expect(!!screen.queryByTestId('ocr-undo-banner')).toBe(false);
    expect(!!screen.queryByRole('button', { name: '되돌리기' })).toBe(false);

    await user.click(screen.getByTestId('landing-skip-poster'));
    expect(!!screen.queryByRole('button', { name: '되돌리기' })).toBe(false);
    expect(captured.movieInfo.theater).toBe('');
  });

  // 초기화 전에 보낸 OCR 요청의 응답은 옛 문서의 것이다(#806) — 초기화 뒤에 도착하면 새 문서에 아무것도
  // 쓰지 않고 배너도 띄우지 않는다. 고치기 전엔 옛 티켓 값이 새 문서에 쓰이고 랜딩 위에 배너가 떴다.
  test('초기화 전에 보낸 OCR이 초기화 뒤에 도착하면, 새 문서에 아무것도 쓰지 않고 배너도 띄우지 않는다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);

    await user.click(screen.getByTestId('landing-skip-poster'));
    let resolveOcr!: (r: Record<string, unknown>) => void;
    ocrImpl = () => new Promise((res) => { resolveOcr = res; });
    await user.upload(ocrFileInput(), new File(['x'], 'ticket.png', { type: 'image/png' }));

    await clearFromMenu(user);
    resolveOcr({ chain: 'cgv', theater: 'CGV 강남', seat: 'H12' });
    // 버려지는 응답은 기다릴 신호가 없다 — 응답 체인이 흘러갈 틈만 준다.
    await new Promise((r) => setTimeout(r, 50));

    expect(!!screen.queryByTestId('ocr-undo-banner')).toBe(false);
    expect(captured.movieInfo.theater).toBe('');
    expect(captured.movieInfo.seat).toBe('');
    expect(captured.components.chainLabel).toBe('');
  });

  // 초기화가 아닌 랜딩의 "새로 시작"(여기선 직접 입력)은 인식 중인 OCR이 들어갈 새 문서를 여는 것이다 —
  // 그걸 문서 리셋으로 보고 응답을 버리면 사용자가 올린 티켓 인식이 조용히 사라진다(#806 code-review 지적).
  // #826 S9: 랜딩의 OCR은 첨부 시트에서만 열려 인식 중에 '직접 입력'을 누를 길이 없다(시트가 그 버튼 자리를 덮는다).
  // 같은 축의 S9 판 — 인식 중 시트를 **닫으면** 응답이 옛 문서 세대라 버려지고 새 문서도 배너도 안 생긴다(constraint-9).
  test('시트에서 OCR을 올리고 인식 중에 시트를 닫으면, 늦은 인식 결과는 문서에 안 들어가고 배너도 안 뜬다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);
    await user.click(screen.getByText('seed-draft-theater')); // 닫으면 이 문서로 돌아와야 한다

    let resolveOcr!: (r: Record<string, unknown>) => void;
    ocrImpl = () => new Promise((res) => { resolveOcr = res; });
    await uploadScreenshotViaSheet(user);
    expect(captured.movieInfo.theater).toBe(''); // 새 문서가 열렸다

    await user.click(screen.getByRole('button', { name: '닫기' }));
    expect(captured.movieInfo.theater).toBe('인터스텔라 극장'); // 스냅샷으로 복원
    resolveOcr({ theater: 'CGV 강남' });
    await new Promise((r) => setTimeout(r, 50));

    expect(captured.movieInfo.theater).toBe('인터스텔라 극장');
    expect(!!screen.queryByRole('button', { name: '되돌리기' })).toBe(false);
    expect(screen.getByTestId('landing').classList.contains('fixed')).toBe(true);
  });

  // startFreshDoc이 스냅샷을 버려도, 랜딩 OCR은 그 직후 같은 배치에서 새 스냅샷을 뜬다(#737·#727 c7).
  test('초기화 뒤 랜딩에서 OCR로 새로 시작하면 배너가 다시 뜨고, 되돌리기는 옛 스냅샷이 아니라 빈 새 문서로 돌아간다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);

    await user.click(screen.getByTestId('landing-skip-poster'));
    await user.click(screen.getByText('seed-draft-theater'));
    ocrImpl = async () => ({ theater: 'CGV 강남' });
    await user.upload(ocrFileInput(), new File(['x'], 'ticket.png', { type: 'image/png' }));
    await screen.findByRole('button', { name: '되돌리기' });

    await clearFromMenu(user);

    // 랜딩이 다시 뜬 상태(landingDismissed=false) — 여기서의 시트 OCR은 "새로 시작" 경로다.
    ocrImpl = async () => ({ theater: 'CGV 용산', seat: 'J7' });
    await enterWithOcrViaSheet(user, new File(['x'], 'ticket2.png', { type: 'image/png' }));
    const undoButton = await screen.findByRole('button', { name: '되돌리기' });
    expect(captured.movieInfo.theater).toBe('CGV 용산');
    expect(captured.movieInfo.seat).toBe('J7');

    await user.click(undoButton);

    // INITIAL_STATE 기준 — 옛 스냅샷의 '인터스텔라 극장'도, OCR 값도 아니다.
    expect(captured.movieInfo.theater).toBe('');
    expect(captured.movieInfo.seat).toBe('');
    await waitFor(() => {
      expect(!!screen.queryByRole('button', { name: '되돌리기' })).toBe(false);
    });
  });
});

describe('OCR이 채운 필드를 사용자가 고쳤으면 되돌리기가 그 필드는 두고 나머지만 되돌린다 (#807)', () => {
  test('극장을 고친 뒤 되돌리면 고친 극장은 남고, 안 고친 좌석과 체인 라벨은 OCR 전으로 돌아간다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);
    await user.click(screen.getByTestId('landing-skip-poster'));

    ocrImpl = async () => ({ chain: 'cgv', theater: 'CGV 강남', seat: 'H12' });
    await user.upload(ocrFileInput(), new File(['x'], 'ticket.png', { type: 'image/png' }));
    const undoButton = await screen.findByRole('button', { name: '되돌리기' });
    expect(captured.movieInfo.theater).toBe('CGV 강남');

    await user.click(screen.getByText('seed-user-edit-theater'));
    await user.click(undoButton);

    expect(captured.movieInfo.theater).toBe('사용자가 고친 극장');
    expect(captured.movieInfo.seat).toBe('');
    // 안 고친 쪽은 여전히 한 번에 되돌아간다(#141 P1).
    expect(captured.components.chainLabel).toBe('');
  });

  test('OCR이 채운 체인 라벨을 고친 뒤 되돌리면 고친 라벨은 남고 극장은 OCR 전으로 돌아간다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);
    await user.click(screen.getByTestId('landing-skip-poster'));

    ocrImpl = async () => ({ chain: 'cgv', theater: 'CGV 강남' });
    await user.upload(ocrFileInput(), new File(['x'], 'ticket.png', { type: 'image/png' }));
    const undoButton = await screen.findByRole('button', { name: '되돌리기' });
    expect(captured.components.chainLabel).toBe('CGV');

    await user.click(screen.getByText('seed-user-edit-chain'));
    await user.click(undoButton);

    expect(captured.components.chainLabel).toBe('사용자 라벨');
    expect(captured.movieInfo.theater).toBe('');
  });

  test('KOBIS 보강이 채운 원제를 고친 뒤 되돌리면 고친 원제는 남고 나머지 보강은 OCR 전으로 돌아간다', async () => {
    const user = userEvent.setup();
    stubKobis([GRAND_BUDAPEST]);
    render(<MobileHarness />);
    await user.click(screen.getByTestId('landing-skip-poster'));

    ocrImpl = async () => ({ title: '그랜드 부다페스트 호텔' });
    await user.upload(ocrFileInput(), new File(['x'], 'ticket.png', { type: 'image/png' }));
    const undoButton = await screen.findByRole('button', { name: '되돌리기' });
    await waitFor(() => {
      expect(captured.movieInfo.movieCd).toBe('20147727');
    });

    await user.click(screen.getByText('seed-user-edit-titleog'));
    await user.click(undoButton);

    expect(captured.movieInfo.titleOg).toBe('사용자가 고친 원제');
    expect(captured.movieInfo.title).toBe('');
    expect(captured.movieInfo.movieCd).toBeUndefined();
  });

  // updateMovieInfo는 좌석을 SEAT_TOKEN_MAX개로 다듬어 저장한다 — 비교 기준을 같이 안 다듬으면 사용자가
  // 손대지 않은 좌석을 고친 걸로 오판해 되돌리지 못한다.
  test('다듬어져 저장된 긴 좌석도 사용자가 안 고쳤으면 되돌아간다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);
    await user.click(screen.getByTestId('landing-skip-poster'));

    ocrImpl = async () => ({ seat: 'H1, H2, H3, H4, H5, H6' });
    await user.upload(ocrFileInput(), new File(['x'], 'ticket.png', { type: 'image/png' }));
    const undoButton = await screen.findByRole('button', { name: '되돌리기' });
    expect(captured.movieInfo.seat).toBe('H1, H2, H3, H4');

    await user.click(undoButton);
    expect(captured.movieInfo.seat).toBe('');
  });
});

describe('OCR 되돌리기 배너와 전역 스낵바가 좌표 충돌하지 않는다 (#731)', () => {
  test('OCR 배너가 뜬 채로 전역 토스트가 뜨면, 토스트가 배너 위로 올라가고 배너를 가리지 않는다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);

    ocrImpl = async () => ({ theater: 'CGV 용산아이파크몰' });
    await enterWithOcrViaSheet(user);
    await screen.findByRole('button', { name: '되돌리기' });

    // 전역 스낵바 트리거 — 임시저장(#310)은 arm 없이 바로 flashToast를 띄운다.
    await user.click(screen.getByRole('button', { name: '편집 메뉴' }));
    await user.click(screen.getByRole('switch', { name: /^자동저장/ }));
    await user.click(screen.getByRole('button', { name: '임시저장' }));

    const toast = await screen.findByTestId('global-toast');
    expect(toast.textContent).toBe('임시저장했어요');
    // 회귀 지점: 고치기 전엔 배너와 똑같이 bottom-6이라 좌표가 겹쳤다(#731). #826 S2부터 둘 다 도크에 얹혀 서고
    // (E-05 · E-06), 토스트는 도크 위 8 + 배너 70 + 8 = 86px에 서서 배너 위로 쌓인다.
    const banner = screen.getByTestId('ocr-undo-banner');
    // (happy-dom은 env()가 든 style을 버려서 앵커는 data 속성으로 읽는다 — 값의 원천은 style과 같다.)
    expect(banner.getAttribute('data-dock-offset')).toBe('8');
    expect(toast.getAttribute('data-anchor')).toBe('dock');
    expect(toast.getAttribute('data-offset-px')).toBe(String(8 + OCR_BANNER_HEIGHT_PX + 8));
    expect(toast.className).not.toContain('bottom-');
    expect(banner.className).not.toContain('bottom-');
    // 배너 자신은 토스트에 안 가리고 그대로 남아 있다.
    expect(screen.getByRole('button', { name: '되돌리기' })).toBeTruthy();
  });

  test('배너가 없을 때는 통보 토스트가 도크 바로 위 12px에 선다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);
    await user.click(screen.getByTestId('landing-skip-poster')); // 메뉴(⋯)는 랜딩을 떠난 뒤에 선다(#826 S2)

    await user.click(screen.getByRole('button', { name: '편집 메뉴' }));
    await user.click(screen.getByRole('switch', { name: /^자동저장/ }));
    await user.click(screen.getByRole('button', { name: '임시저장' }));

    const toast = await screen.findByTestId('global-toast');
    expect(toast.getAttribute('data-anchor')).toBe('dock');
    expect(toast.getAttribute('data-offset-px')).toBe('12');
    expect(toast.className).not.toContain('bottom-');
  });
});

// #809 — OCR 응답이 도착하기 전 랜딩 시트에서 포스터 크롭을 확정하면, OcrUploadCard는 업로드 시점에
// 캡처한 옛 currentInfo/onOcrApply가 아니라 지금(latestRef) props로 적용해야 한다. 안 그러면
// 옛 onOcrApply(랜딩 fresh 분기)가 한 번 더 startFreshDoc()을 부르며 keepPoster 없이 포스터를
// 지우고, 되돌리기 스냅샷도 리셋 전 옛 문서 기준으로 뜬다. S9에서는 새 문서가 인식 시작 때 열리므로
// 크롭 확정은 그 새 문서에 포스터만 얹고(startFreshDoc 없음), 응답은 그 위에 값만 얹는다.
describe('랜딩 시트에서 OCR 인식 중에 포스터 크롭을 확정해도 레이스가 없다 (#809 → #826 S9)', () => {
  test('시트 OCR 중 크롭 확정 → 응답 → 포스터 유지·값 반영·되돌리기는 OCR 필드만', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);

    // 옛 draft 값 시드 — OCR이 채울 필드(theater)와 안 채울 필드(title) 둘 다 있어야 "새로 시작"과
    // "복원"이 구분된다. 랜딩은 아직 안 걷힌 채(landingDismissed=false)다.
    await user.click(screen.getByText('seed-draft-theater'));
    expect(captured.movieInfo.theater).toBe('인터스텔라 극장');
    expect(captured.movieInfo.title).toBe('인터스텔라');

    let resolveOcr!: (r: Record<string, unknown>) => void;
    ocrImpl = () => new Promise((res) => { resolveOcr = res; });
    await uploadScreenshotViaSheet(user);
    // 인식 시작 때 새 문서가 열렸다 — 옛 draft 값이 없다.
    expect(captured.movieInfo.title).toBe('');

    // OCR 응답 전에 같은 시트에서 포스터를 올리고 크롭을 확정한다 — #809가 겨냥하는 레이스.
    await addPosterViaSheet(user, 'poster.png');

    // 크롭 확정은 새 문서에 포스터만 얹는다 — 포스터는 남고, OCR이 안 건드릴 필드(title)는 비어 있다.
    expect(!!captured.croppedImageUrl).toBe(true);
    expect(captured.movieInfo.title).toBe('');

    resolveOcr({ chain: 'cgv', theater: 'CGV 강남', seat: 'H12' });
    await waitFor(() => {
      expect(screen.getByTestId('landing-sheet-screenshot').textContent).toContain('인식했어요');
    });
    await makeFromSheet(user);

    const undoButton = await screen.findByRole('button', { name: '되돌리기' });
    // 포스터가 지워지지 않았고(고쳤던 #809 버그는 keepPoster 없이 재리셋했다), OCR 값이 반영됐다.
    expect(!!captured.croppedImageUrl).toBe(true);
    expect(captured.movieInfo.theater).toBe('CGV 강남');
    expect(captured.movieInfo.seat).toBe('H12');
    expect(captured.components.chainLabel).toBe('CGV');
    expect(captured.components.chainVisible).toBe(true);
    expect(captured.movieInfo.title).toBe('');

    await user.click(undoButton);

    // 되돌리기 기준은 새 문서(빈 값)다 — 리셋 전 옛 draft의 '인터스텔라 극장'이 아니다.
    expect(captured.movieInfo.theater).toBe('');
    expect(captured.movieInfo.seat).toBe('');
    expect(captured.components.chainLabel).toBe('');
    expect(captured.components.chainVisible).toBe(true);
    expect(!!captured.croppedImageUrl).toBe(true);
  });
});

// #810 — 배너 카운트(filledFields.size)는 되돌리기가 실제로 되돌릴 필드만 세야 한다. 사용자가 OCR
// 채움 뒤 고친 필드는 되돌리기 대상에서도, 카운트에서도 빠져야 숫자와 동작이 일치한다.
describe('OCR 되돌리기 배너 카운트가 사용자가 고친 필드를 제외한다 (#810)', () => {
  test('두 필드 채움 → 하나 수정 → 배너 1', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);
    await user.click(screen.getByTestId('landing-skip-poster'));

    ocrImpl = async () => ({ theater: 'CGV 강남', seat: 'H12' });
    await user.upload(ocrFileInput(), new File(['x'], 'ticket.png', { type: 'image/png' }));

    await screen.findByRole('button', { name: '되돌리기' });
    expect(screen.getByTestId('ocr-undo-banner').textContent).toContain('2개 항목이 자동 입력되었어요.');

    await user.click(screen.getByText('seed-user-edit-theater'));

    expect(screen.getByTestId('ocr-undo-banner').textContent).toContain('1개 항목이 자동 입력되었어요.');
  });
});

// #814 — #810 이후 사용자가 OCR 직접 필드를 전부 고치면 카운트가 0이 되는데, 0은 원래 "제목만 인식"(#100)을
// 뜻했다. 제목을 인식 못 했으면 영화 정보 문구가 거짓이고, 되돌릴 게 없으면 배너 자체가 거짓이다.
describe('OCR 직접 필드를 전부 고치면 배너가 남은 되돌릴 것만 말한다 (#814)', () => {
  test('제목·스탬프 없이 극장·좌석만 인식 → 둘 다 고침 → 되돌릴 게 없으니 배너가 닫힌다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);
    await user.click(screen.getByTestId('landing-skip-poster'));

    ocrImpl = async () => ({ theater: 'CGV 강남', seat: 'H12' });
    await user.upload(ocrFileInput(), new File(['x'], 'ticket.png', { type: 'image/png' }));
    await screen.findByRole('button', { name: '되돌리기' });
    expect(screen.getByTestId('ocr-undo-banner').textContent).toContain('2개 항목이 자동 입력되었어요.');

    await user.click(screen.getByText('seed-user-edit-theater'));
    await user.click(screen.getByText('seed-user-edit-seat'));

    expect(screen.queryByTestId('ocr-undo-banner') === null).toBe(true);
    expect(screen.queryByRole('button', { name: '되돌리기' }) === null).toBe(true);

    // 닫힌 배너는 끝난 것이다 — 사용자가 OCR 값과 같은 값을 다시 쳐도 옛 되돌리기가 되살아나지 않는다.
    await user.click(screen.getByText('seed-user-restore-ocr-values'));
    expect(captured.movieInfo.theater).toBe('CGV 강남');
    expect(screen.queryByTestId('ocr-undo-banner') === null).toBe(true);
  });

  test('제목 없이 체인·극장·좌석 인식 → 극장·좌석 고침 → 영화 정보가 아니라 남은 스탬프 1개를 말하고, 되돌리기는 스탬프만 되돌린다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);
    await user.click(screen.getByTestId('landing-skip-poster'));

    ocrImpl = async () => ({ chain: 'cgv', theater: 'CGV 강남', seat: 'H12' });
    await user.upload(ocrFileInput(), new File(['x'], 'ticket.png', { type: 'image/png' }));
    const undoButton = await screen.findByRole('button', { name: '되돌리기' });

    await user.click(screen.getByText('seed-user-edit-theater'));
    await user.click(screen.getByText('seed-user-edit-seat'));

    const text = screen.getByTestId('ocr-undo-banner').textContent ?? '';
    expect(text).not.toContain('영화 정보를 자동으로 불러왔어요.');
    expect(text).toContain('1개 항목이 자동 입력되었어요.');

    await user.click(undoButton);
    expect(captured.components.chainLabel).toBe('');
    expect(captured.movieInfo.theater).toBe('사용자가 고친 극장');
    expect(captured.movieInfo.seat).toBe('사용자가 고친 좌석');
  });

  test('제목만 인식된 경로(#100)는 체인 스탬프가 같이 있어도 그대로 영화 정보 문구다', async () => {
    const user = userEvent.setup();
    stubKobis([GRAND_BUDAPEST]);
    render(<MobileHarness />);

    ocrImpl = async () => ({ title: '그랜드 부다페스트 호텔', chain: 'cgv' });
    await enterWithOcrViaSheet(user);
    await screen.findByRole('button', { name: '되돌리기' });
    expect(screen.getByTestId('ocr-undo-banner').textContent).toContain('영화 정보를 자동으로 불러왔어요.');

    await waitFor(() => {
      expect(captured.movieInfo.movieCd).toBe('20147727');
    });
    expect(screen.getByTestId('ocr-undo-banner').textContent).toContain('영화 정보를 자동으로 불러왔어요.');
  });
});

// #855 — 제목만 인식되고 KOBIS가 못 찾으면 셸 토스트는 '영화 정보를 찾지 못했어요'인데 배너가 '영화 정보를
// 자동으로 불러왔어요.'라고 하면 두 안내가 어긋난다. 무매칭이면 배너는 OCR이 실제로 쓴 제목을 항목으로 세고,
// 되돌리기는 제목(과 그에 딸린 movieCd)을 OCR 전으로 돌린다(쓰지 않은 보강 키는 스냅샷에서 빠진다).
describe('KOBIS 무매칭이면 배너가 영화 정보를 불러왔다고 하지 않는다 (#855)', () => {
  const toastText = () => screen.queryByTestId('global-toast-msg')?.textContent ?? null;
  // 셸 토스트 자리를 testid로 읽는다 — 같은 문장이 라이브리전에도 있어 findByText는 여러 개를 찾는다.
  async function waitNoMatchToast() {
    await waitFor(() => {
      expect(toastText()).toBe('영화 정보를 찾지 못했어요');
    });
  }

  async function ocrTitleOnly(user: ReturnType<typeof userEvent.setup>, title: string) {
    render(<MobileHarness />);
    await user.click(screen.getByTestId('landing-skip-poster'));
    await user.click(screen.getByText('seed-draft-theater')); // OCR 전 제목 '인터스텔라'
    ocrImpl = async () => ({ title });
    await user.upload(ocrFileInput(), new File(['x'], 'ticket.png', { type: 'image/png' }));
  }

  test('무매칭: 토스트는 못 찾았다, 배너는 제목 1개 항목 — 되돌리면 제목이 OCR 전으로 돌아간다', async () => {
    const user = userEvent.setup();
    stubKobis([]);
    await ocrTitleOnly(user, '알수없는영화');

    await waitNoMatchToast();
    expect(captured.movieInfo.title).toBe('알수없는영화');
    const text = screen.getByTestId('ocr-undo-banner').textContent ?? '';
    expect(text).not.toContain('영화 정보를 자동으로 불러왔어요.');
    expect(text).toContain('1개 항목이 자동 입력되었어요.');

    await user.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(captured.movieInfo.title).toBe('인터스텔라');
    expect(captured.movieInfo.theater).toBe('인터스텔라 극장');
    expect(screen.queryByTestId('ocr-undo-banner') === null).toBe(true);
  });

  test('무매칭 뒤 사용자가 원제를 채우면 되돌리기는 제목만 돌리고 원제는 둔다', async () => {
    const user = userEvent.setup();
    stubKobis([]);
    await ocrTitleOnly(user, '알수없는영화');
    await waitNoMatchToast();

    await user.click(screen.getByText('seed-user-edit-titleog'));
    await user.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(captured.movieInfo.title).toBe('인터스텔라');
    expect(captured.movieInfo.titleOg).toBe('사용자가 고친 원제');
  });

  test('매칭: 배너는 영화 정보를 불러왔다 — 되돌리면 제목과 보강 필드가 OCR 전으로 돌아간다', async () => {
    const user = userEvent.setup();
    stubKobis([GRAND_BUDAPEST], { showTm: '99' });
    await ocrTitleOnly(user, '그랜드 부다페스트 호텔');

    await waitFor(() => {
      expect(captured.movieInfo.runtime).toBe('99 MIN');
    });
    expect(toastText()).not.toBe('영화 정보를 찾지 못했어요');
    expect(screen.getByTestId('ocr-undo-banner').textContent).toContain('영화 정보를 자동으로 불러왔어요.');

    await user.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(captured.movieInfo.title).toBe('인터스텔라');
    expect(captured.movieInfo.titleOg ?? '').toBe('');
    expect(captured.movieInfo.movieCd ?? '').toBe('');
    expect(captured.movieInfo.runtime ?? '').toBe('');
  });

  // #857 — 매칭 판정은 movieCd다. 원제 · 출연이 비어도 단일 매칭이면 영화는 찾은 것이다.
  const NO_EN_TITLE = { ...GRAND_BUDAPEST, movieNmEn: '' };

  test.each([
    ['상세에 출연이 없어도', true, '99 MIN'],
    ['상세 조회가 실패해도', false, ''],
  ])('단일 매칭인데 영문 제목이 비고 %s 무매칭 안내가 없다 (#857)', async (_, detailOk, runtime) => {
    const user = userEvent.setup();
    stubKobis([NO_EN_TITLE], { showTm: '99' }, detailOk);
    await ocrTitleOnly(user, '그랜드 부다페스트 호텔');

    await waitFor(() => {
      expect(captured.movieInfo.movieCd).toBe(NO_EN_TITLE.movieCd);
    });
    expect(captured.movieInfo.runtime ?? '').toBe(runtime);
    expect(toastText()).not.toBe('영화 정보를 찾지 못했어요');
    expect(screen.getByTestId('ocr-undo-banner').textContent).toContain('영화 정보를 자동으로 불러왔어요.');
  });
});

describe('편집 중 다른 영화를 자동입력하면 이전 영화의 정보가 남지 않는다 (#871)', () => {
  const DETAIL = { actors: [{ peopleNm: '랄프 파인즈', peopleNmEn: 'Ralph Fiennes' }], showTm: '99' };
  const OTHER = { movieCd: '20190001', movieNm: '다른 영화', movieNmEn: '', openDt: '20190530' };
  const info = () => {
    const { title, titleOg, releaseDate, actors, runtime, movieCd } = captured.movieInfo;
    return { title, titleOg, releaseDate, actors, runtime, movieCd };
  };
  const banner = () => screen.getByTestId('ocr-undo-banner').textContent ?? '';

  async function recognize(user: ReturnType<typeof userEvent.setup>, title: string) {
    ocrImpl = async () => ({ title });
    await user.upload(ocrFileInput(), new File(['x'], 'ticket.png', { type: 'image/png' }));
  }
  // 편집 화면에서 영화 A(그랜드 부다페스트 호텔)를 원제 · 출연 · 러닝타임까지 채운 상태를 만든다.
  async function startWithMovieA(user: ReturnType<typeof userEvent.setup>) {
    stubKobis([GRAND_BUDAPEST], DETAIL);
    render(<MobileHarness />);
    await user.click(screen.getByTestId('landing-skip-poster'));
    await recognize(user, GRAND_BUDAPEST.movieNm);
    await waitFor(() => expect(captured.movieInfo.movieCd).toBe(GRAND_BUDAPEST.movieCd));
    expect(captured.movieInfo.actors).toBe('Ralph Fiennes');
    await user.click(screen.getByRole('button', { name: '확인' }));
    mock.restore();
  }

  test.each([
    ['KOBIS에 값이 없으면', true],
    ['상세 조회가 실패해도', false],
  ])('%s 빈 칸으로 바뀌고, 되돌리면 이전 영화가 그대로 돌아온다', async (_, detailOk) => {
    const user = userEvent.setup();
    await startWithMovieA(user);
    const before = info();

    stubKobis([OTHER], {}, detailOk);
    await recognize(user, OTHER.movieNm);
    await waitFor(() => expect(captured.movieInfo.movieCd).toBe(OTHER.movieCd));
    expect(info()).toEqual({
      title: '다른 영화', titleOg: '', releaseDate: '2019-05-30', actors: '', runtime: '', movieCd: OTHER.movieCd,
    });
    expect(banner()).toContain('영화 정보를 자동으로 불러왔어요.');

    await user.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(info()).toEqual(before);
  });

  test('조회가 끝나기 전에 사용자가 고친 값은 비우지 않고, 되돌려도 남는다', async () => {
    const user = userEvent.setup();
    await startWithMovieA(user);

    let answer = () => {};
    stubKobis([OTHER], {}, true, new Promise<void>((r) => { answer = r; }));
    await recognize(user, OTHER.movieNm);
    await user.click(screen.getByText('seed-user-edit-titleog'));
    answer();
    await waitFor(() => expect(captured.movieInfo.movieCd).toBe(OTHER.movieCd));
    expect(captured.movieInfo.titleOg).toBe('사용자가 고친 원제');
    expect(captured.movieInfo.actors).toBe('');

    await user.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(captured.movieInfo.titleOg).toBe('사용자가 고친 원제');
    expect(captured.movieInfo.actors).toBe('Ralph Fiennes');
  });

  test('비우기만 한 칸은 배너가 자동 입력으로 세지 않는다', async () => {
    const user = userEvent.setup();
    await startWithMovieA(user);
    stubKobis([OTHER]);
    await recognize(user, OTHER.movieNm);
    await waitFor(() => expect(captured.movieInfo.movieCd).toBe(OTHER.movieCd));

    // 제목을 고치면 채운 것 중 개봉일만 남는다 — 비운 원제 · 출연 · 러닝타임은 안 센다.
    await user.click(screen.getByText('seed-draft-theater'));
    expect(banner()).toContain('1개 항목이 자동 입력되었어요.');
  });

  test('채운 항목을 다 고쳐 비운 칸만 남으면, 불러왔다고 하지 않고 비웠다고 한다', async () => {
    const user = userEvent.setup();
    await startWithMovieA(user);
    stubKobis([{ ...OTHER, openDt: '' }]); // 새 영화에서 채운 건 제목뿐이다
    await recognize(user, OTHER.movieNm);
    await waitFor(() => expect(captured.movieInfo.movieCd).toBe(OTHER.movieCd));
    await user.click(screen.getByText('seed-draft-theater'));
    expect(banner()).toContain('이전 영화 정보를 비웠어요.');

    await user.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(captured.movieInfo.actors).toBe('Ralph Fiennes');
    expect(captured.movieInfo.title).toBe('인터스텔라');
  });

  // 무매칭 세 갈래 — 0편 · 여러 편 · 검색 실패.
  const stubNoMatch = (kind: string, gate?: Promise<void>) => {
    if (kind === '검색 실패') {
      spyOn(global, 'fetch').mockImplementation((async () => ({ ok: false, status: 500 })) as unknown as typeof fetch);
      return;
    }
    stubKobis(kind === '0편' ? [] : [OTHER, { ...OTHER, movieCd: '20190002' }], {}, true, gate);
  };
  const waitNoMatch = () => waitFor(() => {
    expect(screen.queryByTestId('global-toast-msg')?.textContent ?? null).toBe('영화 정보를 찾지 못했어요');
  });

  test.each(['0편', '여러 편', '검색 실패'])(
    '못 찾아도(%s) 제목이 확실히 다르면 네 칸을 비우고, 되돌리면 movieCd까지 돌아온다',
    async (kind) => {
      const user = userEvent.setup();
      await startWithMovieA(user);
      const before = info();

      stubNoMatch(kind);
      await recognize(user, OTHER.movieNm);
      await waitNoMatch();
      expect(info()).toEqual({
        title: '다른 영화', titleOg: '', releaseDate: '', actors: '', runtime: '', movieCd: undefined,
      });
      expect(banner()).toContain('1개 항목이 자동 입력되었어요.');

      await user.click(screen.getByRole('button', { name: '되돌리기' }));
      expect(info()).toEqual(before);
    },
  );

  test('못 찾은 제목이 지금 제목을 포함하면 네 칸은 남고, 되돌리면 movieCd도 돌아온다', async () => {
    const user = userEvent.setup();
    await startWithMovieA(user);
    const before = info();
    const title = `${GRAND_BUDAPEST.movieNm} 재개봉`;

    stubKobis([]);
    await recognize(user, title);
    await waitNoMatch();
    expect(info()).toEqual({ ...before, title, movieCd: undefined });

    await user.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(info()).toEqual(before);
  });

  test('못 찾은 뒤 사용자가 제목을 고치면 되돌리기가 이전 movieCd를 되살리지 않는다', async () => {
    const user = userEvent.setup();
    await startWithMovieA(user);
    stubKobis([]);
    await recognize(user, OTHER.movieNm);
    await waitNoMatch();

    await user.click(screen.getByText('seed-draft-theater'));
    await user.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(captured.movieInfo.title).toBe('인터스텔라');
    expect(captured.movieInfo.movieCd).toBeUndefined();
    expect(captured.movieInfo.actors).toBe('Ralph Fiennes');
  });

  test('못 찾은 조회 중에 사용자가 고친 칸은 비우지 않는다', async () => {
    const user = userEvent.setup();
    await startWithMovieA(user);

    let answer = () => {};
    stubNoMatch('0편', new Promise<void>((r) => { answer = r; }));
    await recognize(user, OTHER.movieNm);
    await user.click(screen.getByText('seed-user-edit-titleog'));
    answer();
    await waitNoMatch();
    expect(captured.movieInfo.titleOg).toBe('사용자가 고친 원제');
    expect(captured.movieInfo.actors).toBe('');
  });

  test('못 찾은 뒤 다시 인식해 찾으면 이전 영화의 값이 섞이지 않는다', async () => {
    const user = userEvent.setup();
    await startWithMovieA(user);
    stubKobis([]);
    await recognize(user, `${GRAND_BUDAPEST.movieNm} 재개봉`); // 포함 관계라 이전 값이 남은 상태
    await waitNoMatch();

    mock.restore();
    stubKobis([OTHER]);
    await recognize(user, OTHER.movieNm);
    await waitFor(() => expect(captured.movieInfo.movieCd).toBe(OTHER.movieCd));
    expect(info()).toEqual({
      title: '다른 영화', titleOg: '', releaseDate: '2019-05-30', actors: '', runtime: '', movieCd: OTHER.movieCd,
    });
  });

  test('같은 영화를 다시 인식하면 KOBIS에 없는 칸의 직접 입력한 값은 남는다', async () => {
    const user = userEvent.setup();
    await startWithMovieA(user);
    await user.click(screen.getByText('seed-user-edit-titleog'));

    clearKobisLookupCache();
    stubKobis([{ ...GRAND_BUDAPEST, movieNmEn: '', openDt: '20140321' }]);
    await recognize(user, GRAND_BUDAPEST.movieNm);
    await waitFor(() => expect(captured.movieInfo.releaseDate).toBe('2014-03-21'));
    expect(captured.movieInfo.titleOg).toBe('사용자가 고친 원제');
    expect(captured.movieInfo.actors).toBe('Ralph Fiennes');
    expect(captured.movieInfo.runtime).toBe('99 MIN');
  });

  const reissue = () => {
    const { isReissue, reissueDate } = captured.movieInfo;
    return { isReissue, reissueDate };
  };

  test('다른 영화면 재개봉 두 칸도 비우고(배너 항목 수 밖), 되돌리면 돌아온다 (#876)', async () => {
    const user = userEvent.setup();
    await startWithMovieA(user);
    await user.click(screen.getByText('seed-reissue'));
    stubKobis([OTHER]);
    await recognize(user, OTHER.movieNm);
    await waitFor(() => expect(captured.movieInfo.movieCd).toBe(OTHER.movieCd));
    expect(reissue()).toEqual({ isReissue: false, reissueDate: '' });

    await user.click(screen.getByText('seed-draft-theater')); // 제목을 고치면 채운 것 중 개봉일만 남는다
    expect(banner()).toContain('1개 항목이 자동 입력되었어요.');
    await user.click(screen.getByRole('button', { name: '되돌리기' }));
    expect(reissue()).toEqual({ isReissue: true, reissueDate: '2020-01-01' });
  });

  test('조회 중에 다른 영화를 직접 고르고 되돌려도 고른 영화가 남는다 (#876)', async () => {
    const user = userEvent.setup();
    await startWithMovieA(user);
    let answer = () => {};
    stubKobis([OTHER], {}, true, new Promise<void>((r) => { answer = r; }));
    await recognize(user, OTHER.movieNm);
    await user.click(screen.getByText('seed-user-pick-movie'));
    const picked = info();
    await user.click(screen.getByRole('button', { name: '되돌리기' }));
    answer();
    expect(info()).toEqual(picked);
  });

  test('자동입력 뒤 다른 영화를 직접 고르면 되돌리기가 옛 영화의 값을 되살리지 않는다 (#876)', async () => {
    const user = userEvent.setup();
    await startWithMovieA(user);
    await user.click(screen.getByText('seed-reissue'));
    stubKobis([OTHER]);
    ocrImpl = async () => ({ title: OTHER.movieNm, seat: 'H12' }); // 직접 필드가 있어 배너가 남는다
    await user.upload(ocrFileInput(), new File(['x'], 'ticket.png', { type: 'image/png' }));
    await waitFor(() => expect(captured.movieInfo.movieCd).toBe(OTHER.movieCd));
    await user.click(screen.getByText('seed-user-pick-movie'));
    const picked = { ...info(), ...reissue() };

    await user.click(screen.getByRole('button', { name: '되돌리기' }));
    expect({ ...info(), ...reissue() }).toEqual(picked);
    expect(captured.movieInfo.seat).toBe('');
  });
});

describe('편집에서 시작한 OCR의 신선도는 시작 시점에 정해진다 (#826 S2)', () => {
  // 적용 시점에 `!landingDismissed`로 판정하면, 편집에서 시작한 인식이 응답 전에 ‹로 랜딩이 다시 뜬 뒤 도착할 때
  // "랜딩에서 온 새로 시작"으로 오인해 문서(포스터 · 입력값)를 통째로 지운다. 선택: 편집에서 시작한 OCR은 현재 문서에
  // 적용하고(‹는 문서를 보존하는 길이고, 사용자가 이 문서를 채우려고 시작한 인식이다) 랜딩 상태는 건드리지 않는다.
  test('정보 모드에서 시작 → 응답 전에 ‹ → 늦게 도착해도 문서는 그대로이고 OCR 값이 그 문서에 얹힌다', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);
    await user.click(screen.getByTestId('landing-skip-poster'));
    await user.click(screen.getByText('seed-poster'));
    await user.click(screen.getByText('seed-draft-theater'));

    let resolveOcr: (v: Record<string, unknown>) => void = () => {};
    ocrImpl = () => new Promise((r) => (resolveOcr = r));
    await user.click(screen.getByRole('button', { name: '스크린샷으로 자동입력' })); // 정보 모드 버튼(같은 카드의 파일 선택을 연다)
    await user.upload(ocrFileInput(), new File(['x'], 'ticket.png', { type: 'image/png' }));

    await user.click(screen.getByRole('button', { name: '랜딩으로 돌아가기' }));
    const landingEl = screen.getByTestId('landing');
    expect(landingEl.classList.contains('fixed')).toBe(true);

    await act(async () => {
      resolveOcr({ theater: 'CGV 강남', seat: 'H12' });
    });
    await waitFor(() => {
      expect(captured.movieInfo.seat).toBe('H12');
    });

    // 문서는 지워지지 않았다 — 포스터 · 제목이 그대로고, OCR 값이 그 위에 얹혔다.
    expect(captured.croppedImageUrl).toBe('blob:test-poster');
    expect(captured.movieInfo.title).toBe('인터스텔라');
    expect(captured.movieInfo.theater).toBe('CGV 강남');
    // 랜딩은 그대로 떠 있다(적용이 랜딩을 걷거나 새 문서를 열지 않는다).
    expect(landingEl.classList.contains('fixed')).toBe(true);
    expect(landingEl.classList.contains('hidden')).toBe(false);

    // 배너는 랜딩 위에 뜨지 않는다(#826 S9 — 시트의 '만들기'를 가리던 회귀) — '이어서 만들기'로 편집 화면에 돌아오면 그대로 있다.
    expect(screen.queryByTestId('ocr-undo-banner') === null).toBe(true);
    await user.click(screen.getByTestId('landing-restore'));

    // 되돌리기 스냅샷도 이 문서의 값이다 — 새 문서 기준(INITIAL_STATE)으로 다시 뜨지 않았다.
    await user.click(await screen.findByRole('button', { name: '되돌리기' }));
    expect(captured.movieInfo.theater).toBe('인터스텔라 극장');
    expect(captured.movieInfo.title).toBe('인터스텔라');
    expect(captured.croppedImageUrl).toBe('blob:test-poster');
  });

  test('랜딩에서 시작한 OCR은 여전히 새로 시작이다(대조군 — 시작 시점 기록이 랜딩 경로를 안 깬다)', async () => {
    const user = userEvent.setup();
    render(<MobileHarness />);
    await user.click(screen.getByText('seed-draft-theater')); // 복원된 draft를 흉내 — 랜딩은 그대로 떠 있다

    ocrImpl = async () => ({ seat: 'H12' });
    await enterWithOcrViaSheet(user); // 시트 → 스크린샷 → 만들기
    await waitFor(() => {
      expect(captured.movieInfo.seat).toBe('H12');
    });

    expect(captured.movieInfo.title).toBe(''); // 옛 draft는 새 문서로 되돌려졌다
    expect(screen.getByTestId('landing').classList.contains('hidden')).toBe(true);
  });
});
