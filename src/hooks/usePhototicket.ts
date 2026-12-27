import { useState, useCallback, useEffect, useRef } from 'react';
import { PhototicketState, MovieInfo, TicketComponents, TicketField } from '@/types';
import { defaultBrightnessForTexture } from '@/components/moods/_shared';
import { defaultIntensityForTexture, migrateLegacyComponents } from '@/utils/textureRecipes';
import { ALL_FIELDS_ON } from '@/constants/fieldVisibility';
import { sanitizeComponents, sanitizeFieldVisibility, sanitizeMovieInfo } from '@/utils/persistedDraft';
import { saveImages, loadImages, clearImages } from '@/utils/imageDb';
import { usePosterCrop } from '@/hooks/usePosterCrop';
import { showError } from '@/utils/errorToast';

// blob: URL을 다시 Blob으로 — 페이지가 만든 objectURL을 읽는 것뿐이라 네트워크를 안 타고,
// captureToImage.ts가 피하는 fetch(data:) CSP 제약과도 무관하다. 실패(이미 revoke된 URL 등)는
// undefined로 흡수해 saveImages가 그 키를 건너뛰게 한다.
async function blobUrlToBlob(url: string | null | undefined): Promise<Blob | undefined> {
  if (!url || !url.startsWith('blob:')) return undefined;
  try {
    const res = await fetch(url);
    return await res.blob();
  } catch {
    return undefined;
  }
}

const DEFAULT_VISIBILITY_ON_UPLOAD: Record<TicketField, boolean> = {
  title: true,
  titleOg: true,
  actors: false,
  watchDate: true,
  watchTime: false,
  theater: true,
  screen: false,
  seat: true,
  runtime: false,
  rating: true,
  releaseDate: false,
  reissue: false,
  bookingNo: false,
  signature: false,
  quote: false,
};

// 영속화 키 — 스키마가 깨지게 바뀌면 버전을 올려 옛 데이터를 자연히 무시한다(복원 시 키 불일치 → null).
// export인 이유는 _document.tsx의 첫 페인트 스크립트(#675)가 같은 키를 읽기 때문 — 리터럴을
// 양쪽에 두면 키를 올릴 때 한쪽만 바뀌어 랜딩 게이트가 조용히 죽는다.
export const STORAGE_KEY = 'filme:phototicket:v1';

/** `has-draft`(#675) 걷기 — 저장분이 없다는 게 확인된 순간에만 부른다. 이 클래스가 남아 있으면
 *  globals.css가 랜딩을 계속 숨겨, 랜딩도 캔버스도 없는 빈 셸에 갇힌다. */
function clearDraftPaintGate() {
  if (typeof document !== 'undefined') document.documentElement.classList.remove('has-draft');
}

/** `has-draft`(#675) 세우기 — 이 세션에 저장분이 처음 생겨도 랜딩 복원 행(globals.css 첫 페인트 게이트)이 보이게,
 *  저장이 성공한 순간에만 부른다. _document.tsx의 blocking 스크립트는 로드 시점의 저장분만 본다. */
function markDraftPaintGate() {
  if (typeof document !== 'undefined') document.documentElement.classList.add('has-draft');
}

// 자동저장 on/off는 문서(STORAGE_KEY)가 아니라 UI 취향값이라 별도 키로 영속(옛 툴바 위치 키 선례, #436).
const AUTOSAVE_PREF_KEY = 'filme:autosave:v1';
// 프리뷰 디바운스(280ms, index.tsx)보다 느슨하게 — 저장은 프리뷰만큼 즉각적일 필요가 없다(#436).
const AUTOSAVE_DEBOUNCE_MS = 1000;
// 연속 편집 상한(#651 시나리오②) — 슬라이더·브러시 드래그처럼 dirtyTick이 쉬지 않고 오르면
// 아래 디바운스 effect가 매번 재예약돼 자동저장이 한 번도 안 걸린다. 최초 dirty 시점부터 이
// 시간이 지나면 dirtyTick이 계속 올라와도 강제로 flush한다.
const AUTOSAVE_MAX_WAIT_MS = AUTOSAVE_DEBOUNCE_MS * 5;

// 좌석은 쉼표로 구분된 자리 표기(예: "H12, H13")까지만 허용 — 5번째 토큰부터는 조용히 버린다(#381).
// Editorial/Stub의 좌석 렌더가 fitFontSizeToWidth로 안전하게 축소되는 상한이 4토큰이라, 그 상한을
// 입력/저장 단계(수동 폼 입력 + OCR 반영 공용 choke point인 updateMovieInfo)에서도 강제한다.
export const SEAT_TOKEN_MAX = 4;

export function capSeatTokens(raw: string): string {
  const tokens = raw.split(',').map((t) => t.trim()).filter(Boolean);
  if (tokens.length <= SEAT_TOKEN_MAX) return raw;
  return tokens.slice(0, SEAT_TOKEN_MAX).join(', ');
}

// 텍스트·설정만 영속화한다. 포스터(croppedImageUrl)는 objectURL이라 세션이 끝나면 무효라 제외하고,
// recommendedColors는 포스터에서 재추출되므로 제외한다(#178).
// hadPoster는 croppedImageUrl 자체가 아니라 "저장 시점에 포스터가 있었는지"만 남기는 플래그 —
// restoredDraftHadPosterRef가 이걸로 "텍스트만 있던 draft"와 "포스터가 있었지만 IndexedDB
// 복원이 실패한 draft"를 구분한다(#489, claude-review PR #515 P1).
// savedAt은 저장 시각(epoch ms, #826 S5 D18-1 A) — 랜딩 복원 행이 날짜로 보인다. 매 저장마다 갱신되고, 이 필드가
// 없는 옛 저장분은 날짜 없이 그대로 읽힌다(복원은 이 값을 안 본다).
type PersistedState = Pick<PhototicketState, 'movieInfo' | 'components' | 'fieldVisibility'> & {
  hadPoster?: boolean;
  savedAt?: number;
};

// undo/redo(#356) 스냅샷 = 편집 가능한 문서 상태 전부. 포스터(croppedImageUrl)는 blob 수명
// 관리가 히스토리와 얽혀 제외(이슈 결정), recommendedColors는 포스터 파생값이라 제외.
export type HistorySnapshot = Pick<PhototicketState, 'movieInfo' | 'components' | 'fieldVisibility'>;

// #673 — 히스토리 스택(useEditHistory의 HistoryStack.stack, JSON 직렬화된 HistorySnapshot 배열)이
// 지금 붙들고 있는 업로드 이미지 blob URL의 합집합. updateComponents가 제거(빈 값으로 되돌리기)
// 시점에 이 집합에 없는 URL만 revoke한다 — 있으면 undo가 아직 그 URL을 가리키는 것이므로 풀면
// undo가 죽은 blob을 복원한다.
//
// **사용자가 올리는 blob 필드가 늘면 여기도 같이 는다.** `backgroundPatternImage`(#671/#672)가
// 그 예다 — 로고 3종과 같은 수명 규칙을 타는데 이 목록에 없으면 undo가 참조하는 배경 이미지를
// 제거 시점에 그냥 풀어버려 #673이 그 필드에서만 되살아난다.
export function getReferencedBlobUrls(snapshotJsons: string[]): Set<string> {
  const urls = new Set<string>();
  for (const json of snapshotJsons) {
    try {
      const snap = JSON.parse(json) as HistorySnapshot;
      const { chain, format, signatureImage, backgroundPatternImage } = snap.components ?? {};
      if (chain?.startsWith('blob:')) urls.add(chain);
      if (format?.startsWith('blob:')) urls.add(format);
      if (signatureImage?.startsWith('blob:')) urls.add(signatureImage);
      if (backgroundPatternImage?.startsWith('blob:')) urls.add(backgroundPatternImage);
    } catch {
      // 문법 오류든 구조 불일치(components 없음 등)든 이 스냅샷은 그냥 건너뛴다 — 히스토리
      // JSON은 useEditHistory 자신이 만들므로 실질적으로는 발생하지 않는다.
      continue;
    }
  }
  return urls;
}

function loadPersisted(): Partial<PersistedState> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    // 손상·구버전·접근 차단(프라이빗 모드)은 조용히 폴백 — INITIAL_STATE로 시작한다.
    return null;
  }
}

/** 저장분의 저장 시각(#826 S5 D18-1 A) — 없거나(옛 저장분) 손상이면 null. */
export function readDraftSavedAt(): number | null {
  const savedAt = loadPersisted()?.savedAt;
  return typeof savedAt === 'number' && Number.isFinite(savedAt) ? savedAt : null;
}

// export — OCR "새로 시작" 되돌리기(#737)가 리셋 후의 정확한 빈 값을 스냅샷에 담으려면 필요하다.
export const INITIAL_STATE: PhototicketState = {
  movieInfo: {
    title: '',
    titleOg: '',
    actors: '',
    releaseDate: '',
    releaseDateGranularity: 'date',
    releaseDateFormat: 'kr-compact',
    reissueDate: '',
    isReissue: false,
    watchDate: '',
    watchDateFormat: 'kr-compact',
    watchTime: '',
    theater: '',
    screen: '',
    seat: '',
    // 0 = 미입력(#368) — 무드 6종 모두 `rating > 0`을 표시 게이트로 쓰므로, 사용자가 직접
    // 입력하기 전엔 "★ 5.0"이 티켓에 노출되지 않는다.
    rating: 0,
    runtime: '',
    bookingNumber: '',
    signature: '',
    quote: '',
  },
  components: {
    layout: 'minimal',
    chain: '',
    format: '',
    chainLabel: '',
    formatLabel: '',
    // 옛 단일 texture 기본값 'none'(유광) → 2축 마이그레이션 매핑과 동일하게 {original, gloss}(#475).
    material: 'original',
    coating: 'gloss',
    materialIntensity: 1,
    coatingIntensity: 1,
    posterOpacity: 0.5,
    componentOpacity: 1,
    themeColor: '#FFFFFF',
    // #141 (8): 로고는 기본 ON — 텍스트 라벨/이미지가 없으면 dashed placeholder(미리보기 전용)로 입력을 유도한다.
    chainVisible: true,
    formatVisible: true,
    chainScale: 1,
    formatScale: 1,
    signatureImage: '',
    signatureScale: 1,
    // #558 — 'auto'가 기존 containsHangul 자동분기라 기본 렌더는 안 변한다. 저장본에 이 키가
    // 없어도 소비부가 `?? 'auto'`로 읽어 마이그레이션이 필요 없다.
    quoteFont: 'auto',
    // #437 — quoteFont와 같은 이유로 기본값 'auto', 같은 이유로 마이그레이션 불필요.
    signatureFont: 'auto',
  },
  recommendedColors: [],
  croppedImageUrl: null,
  fieldVisibility: ALL_FIELDS_ON,
};

// 첨부 시트 스냅샷(S9 constraint-9) — resetDocument · handleImageUpload · update*가 바꿀 수 있는 것 전부.
interface StagingSnapshot {
  state: PhototicketState;
  draftRestored: boolean;
  awaitingPosterRestore: boolean;
  posterOriginalSrc: string | null;
  restoredDraftHadPoster: boolean;
  brightnessTouched: boolean;
  materialIntensityTouched: boolean;
  coatingIntensityTouched: boolean;
  latestUrl: string | null;
  latestChainUrl: string | null;
  latestFormatUrl: string | null;
  latestSignatureUrl: string | null;
  latestBgPatternUrl: string | null;
  lastPersistedImageFingerprint: string;
  autoSaveFirstDirtyAt: number | null;
  dirtyTick: number;
  hadPendingAutoSave: boolean;
  historySnapshots: string[];
  pendingRevokeUrls: Set<string>;
}

function blobUrlsOf(state: PhototicketState): string[] {
  const { chain, format, signatureImage, backgroundPatternImage } = state.components;
  return [state.croppedImageUrl, chain, format, signatureImage, backgroundPatternImage].filter(
    (u): u is string => !!u && u.startsWith('blob:'),
  );
}

/** 스냅샷을 되돌리면 다시 쓰이는 blob 전부 — 문서 · 크롭 원본 · 실행 취소 스택이 쥔 것 · 히스토리 때문에 풀기를 미룬 것. */
function urlsHeldBy(snap: Pick<StagingSnapshot, 'state' | 'posterOriginalSrc' | 'historySnapshots' | 'pendingRevokeUrls'>) {
  const held = new Set<string>(blobUrlsOf(snap.state));
  if (snap.posterOriginalSrc) held.add(snap.posterOriginalSrc);
  getReferencedBlobUrls(snap.historySnapshots).forEach((u) => held.add(u));
  snap.pendingRevokeUrls.forEach((u) => held.add(u));
  return held;
}

export function usePhototicket() {
  const [state, setState] = useState<PhototicketState>(INITIAL_STATE);
  // 자동저장 on/off(기본 ON) + 마지막 저장 시각(인디케이터 반짝임 트리거, #436).
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(true);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  // 실사용자 편집만 카운트(update* 3종에서만 증가) — clearDraft/마운트 복원도 movieInfo 등을
  // 바꾸지만 이 카운터는 안 건드려서, 자동저장 effect가 그 둘에는 재발동하지 않는다
  // (claude-review PR #488 P1: clearDraft 직후 지운 저장 키가 1초 뒤 재생성되던 문제).
  const [dirtyTick, setDirtyTick] = useState(0);
  // 이번 마운트가 저장분에서 복원됐는지(#614 D7) — 랜딩 오버레이를 건너뛰는 유일한 근거다.
  // "포스터가 있었나"(restoredDraftHadPosterRef)가 아니라 "저장분이 있었나"로 넓다: 텍스트만
  // 입력하고 나간 재방문자도 랜딩을 다시 보면 안 된다. ref가 아니라 state인 이유는 소비자가
  // 이 값으로 렌더 분기를 하기 때문. clearDraft가 false로 되돌려 랜딩이 복귀한다.
  const [draftRestored, setDraftRestored] = useState(false);
  // 마운트 시 복원된 draft에 포스터가 있었는지 — #489 서브버그: 복원 후 재업로드가 isFirstUpload로
  // 오판돼 방금 복원한 fieldVisibility를 DEFAULT_VISIBILITY_ON_UPLOAD로 덮어쓰는 것을 막는 게이트.
  // "draft 존재 여부"가 아니라 "포스터 존재 여부"로 좁힌다(claude-review PR #515 P1) — 텍스트만
  // 입력하고 포스터는 한 번도 안 올린 draft가 있는 상태에서 이번 세션 첫 업로드를 하면, 그건
  // 진짜 첫 업로드이므로 DEFAULT_VISIBILITY_ON_UPLOAD가 정상 적용돼야 한다.
  const restoredDraftHadPosterRef = useRef(false);
  // 포스터가 있던 draft를 복원 중인가(#683) — localStorage 복원(동기 effect)이 hadPoster를 보고
  // true로 세우고, 뒤이은 IndexedDB 이미지 복원(비동기 effect)이 끝나면(성공·실패 무관) false로
  // 되돌린다. 셸의 canvasReady가 이 신호를 보고 그 창 동안 랜딩을 inline으로 안 내린다 — 안 보면
  // draftRestored는 이미 동기로 서 있는데 croppedImageUrl만 비동기로 늦게 와서, 그 사이 랜딩이
  // "텍스트만 있던 draft" 전용 inline 모드로 잘못 떨어져 잠깐 보였다 사라진다(#675와 원인이 다른
  // 잔여 플래시, IDB 복원 실패 시엔 그대로 false로 풀려 기존 재업로드 유도 inline이 살아난다).
  const [awaitingPosterRestore, setAwaitingPosterRestore] = useState(false);
  // 첨부 시트 스냅샷(S9 constraint-9). staging 중에는 스냅샷이 쥔 blob URL을 어떤 경로도 풀지 않고(protectedUrlsRef),
  // 자동저장은 보류된다. stagingRef는 동기 판정용, isStaging은 자동저장 effect를 다시 돌리는 렌더 신호다.
  const stagingRef = useRef<StagingSnapshot | null>(null);
  const [isStaging, setIsStaging] = useState(false);
  const protectedUrlsRef = useRef<Set<string>>(new Set());
  // 보류를 푼 뒤 첫 자동저장 effect 판정 기준 — 이 값 이하의 dirtyTick은 "시트 전의 편집"이라 저장을 새로 걸지 않는다.
  const skipAutoSaveAtOrBelowRef = useRef<number | null>(null);
  // begin/cancel/commit이 안정 콜백이라 읽는 최신 렌더 값 미러(saveDraftRef와 같은 패턴).
  const stateRef = useRef(state);
  stateRef.current = state;
  const draftRestoredRef = useRef(draftRestored);
  draftRestoredRef.current = draftRestored;
  const awaitingPosterRestoreRef = useRef(awaitingPosterRestore);
  awaitingPosterRestoreRef.current = awaitingPosterRestore;
  const dirtyTickRef = useRef(dirtyTick);
  dirtyTickRef.current = dirtyTick;
  /**
   * 이 훅(과 usePosterCrop)의 **유일한** blob 해제 경로(#849) — `URL.revokeObjectURL`은 여기서만 부른다. 첨부 시트 스냅샷이
   * 쥔 URL(protectedUrlsRef)은 풀지 않고 false를 준다. 스냅샷 URL의 실제 해제는 commit(새 문서가 안 쓰는 것) · cancel
   * (스냅샷 밖의 것) · 언마운트가 보호를 걷은 뒤 이 함수로 한다. 안정 콜백이라 usePosterCrop에 그대로 넘긴다.
   * 이미 푼 URL은 다시 revoke하지 않는다(언마운트 정리가 앞서 푼 URL과 겹친다).
   */
  const releasedUrlsRef = useRef<Set<string>>(new Set());
  const release = useCallback((url: string): boolean => {
    if (protectedUrlsRef.current.has(url)) return false;
    if (releasedUrlsRef.current.has(url)) return true;
    releasedUrlsRef.current.add(url);
    URL.revokeObjectURL(url);
    return true;
  }, []);
  // saveDraft가 마지막으로 IndexedDB에 실제로 쓴 이미지 조합의 지문 — 텍스트만 바뀐 autosave
  // tick마다 이미지 5종을 무조건 재컨버팅·재기록하던 것을 막는다(claude-review PR #515 P1).
  const lastPersistedImageFingerprintRef = useRef('');
  // saveDraft의 IndexedDB 쓰기를 호출 순서대로 직렬화 — 안 하면 autosave와 수동 저장이 겹칠 때
  // 늦게 시작한 쪽이 먼저 끝나 최신 상태를 옛 상태가 덮어쓸 수 있다(claude-review PR #515 P1).
  const imagePersistChainRef = useRef<Promise<void>>(Promise.resolve());
  const latestUrlRef = useRef<string | null>(null);
  // chain/format은 picker가 교체 시점에만 revoke하므로, 언마운트 정리를 위해
  // 상태 소유자(hook)가 마지막 blob URL을 추적한다 (latestUrlRef와 동일 패턴).
  const latestChainUrlRef = useRef<string | null>(null);
  const latestFormatUrlRef = useRef<string | null>(null);
  const latestSignatureUrlRef = useRef<string | null>(null);
  // useEditHistory가 매 렌더 최신 HistoryStack.stack을 여기 채운다(seedOriginalRef와 동일한 외부
  // 주입 ref 패턴, #548) — updateComponents가 제거 시점 revoke 판정에 읽는다(#673).
  const historySnapshotsRef = useRef<string[]>([]);
  // 제거 시점엔 히스토리가 참조해 revoke를 보류한 URL — 스택이 실제로 바뀔 때마다(캡 초과 축출·
  // redo 가지 절단·초기화 후 새 베이스라인) 다시 걸러 그사이 참조를 잃은 것만 회수한다. 안 하면
  // 딱 그 순간의 참조 여부만 보고 영영 다시 안 보므로, 참조가 나중에 끊겨도 탭 수명 내내 안 풀린다.
  const pendingRevokeUrlsRef = useRef<Set<string>>(new Set());
  /** 보류 URL 중 지금 히스토리가 안 쥔 것을 회수한다. 첨부 시트 스냅샷이 쥔 URL은 남긴다(S9 constraint-9) — 시트를 닫아
   *  복원되면 되돌린 스택이 다시 참조한다. */
  const sweepPendingRevokes = useCallback(() => {
    if (pendingRevokeUrlsRef.current.size === 0) return;
    // 지금 문서가 다시 쓰는 URL도 남긴다 — 디바운스가 그 문서를 스택에 올리기 전엔 스택만 봐서는 모른다(#849: 시트에서
    // 보류 로고를 되살린 직후 commit). 문서가 다시 놓으면 updateComponents의 제거 경로가 다시 판정한다.
    const referenced = getReferencedBlobUrls(historySnapshotsRef.current);
    blobUrlsOf(stateRef.current).forEach((u) => referenced.add(u));
    pendingRevokeUrlsRef.current.forEach((url) => {
      if (!referenced.has(url) && release(url)) pendingRevokeUrlsRef.current.delete(url);
    });
  }, [release]);
  const setHistorySnapshots = useCallback((snapshots: string[]) => {
    if (snapshots === historySnapshotsRef.current) return; // 스택 배열 참조 불변 = pushSnapshot no-op/undo·redo(캡·절단 없음)
    historySnapshotsRef.current = snapshots;
    sweepPendingRevokes();
  }, [sweepPendingRevokes]);
  // #671 배경 패턴 커스텀 이미지 — 로고 3종과 같은 blob 수명 규칙(선언부터 revoke까지 대칭).
  const latestBgPatternUrlRef = useRef<string | null>(null);
  // 사용자가 밝기 슬라이더를 직접 만졌는지 추적(#146). 한번 만지면 이후 material/coating 전환에서
  // 기본 밝기를 덮어쓰지 않고 사용자 값을 존중한다.
  const brightnessTouchedRef = useRef(false);
  // 강도 슬라이더 직접 조작 추적(#434 → #475 축별 분리) — brightnessTouchedRef와 같은 패턴. 한번
  // 만지면 이후 그 축 전환에서 기본 강도로 덮지 않고 사용자 값을 존중한다. 밝기와 달리 새 포스터
  // 업로드로는 리셋하지 않는다 — 강도는 포스터 명암이 아니라 재질/코팅 취향에 종속적이다.
  const materialIntensityTouchedRef = useRef(false);
  const coatingIntensityTouchedRef = useRef(false);
  // 자동저장 디바운스 타이머 핸들 — clearDraft가 직접 취소하는 용도(아래 effect 참고).
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // AUTOSAVE_MAX_WAIT_MS 계산용 — 저장이 안 걸린 채로 dirtyTick이 연속 갱신되는 구간의 시작 시각.
  // 저장(디바운스 fire·visibilitychange flush)이나 clearDraft가 일어나면 null로 되돌아간다.
  const autoSaveFirstDirtyAtRef = useRef<number | null>(null);
  // 문서 세대(#727 c8) — resetDocument가 올린다. 진행 중인 IndexedDB 복원이 `.then`에서 주입하기
  // 직전에 이 값을 대조해, 새 문서로 갈아탄 뒤 도착한 옛 이미지를 버린다. 기존 `cancelled` 플래그는
  // 언마운트/StrictMode 이중 마운트만 막지 "같은 마운트 안에서 문서가 바뀐 것"을 모른다.
  // 같은 처방의 선례가 OCR 보강의 ocrEpochRef다(#388 / claude-review PR #413 P0, 커밋 007f381).
  const docEpochRef = useRef(0);
  // 패널 언마운트와 무관한 영화 선택 수명(#784). 제목 수정/재선택/undo가 이전 상세 보강을 무효화한다.
  // 문서 교체는 docEpochRef가 따로 잡으므로 둘 다 그대로일 때만 늦은 상세를 적용한다.
  const movieSelectionRef = useRef(0);
  // 선택 번호는 영화가 실제로 바뀔 때만 올린다 — 같은 제목을 다시 쓰거나 같은 영화로 undo하는 건
  // 선택을 끝낸 게 아니라서, 올리면 아직 유효한 상세가 버려져 출연·러닝타임이 영영 비는다.
  // 비교 기준은 최신 movieInfo(latest-ref, saveDraftRef와 같은 패턴).
  const movieInfoRef = useRef(state.movieInfo);
  movieInfoRef.current = state.movieInfo;
  const bumpMovieSelectionIfChanged = useCallback((next: Partial<Pick<MovieInfo, 'title' | 'movieCd'>>) => {
    const cur = movieInfoRef.current;
    if (('title' in next && next.title !== cur.title) || ('movieCd' in next && next.movieCd !== cur.movieCd)) {
      movieSelectionRef.current += 1;
    }
  }, []);
  // 크롭 원본 시드 경로의 latest-ref(saveDraftRef와 동일 패턴) — handleImageUpload는 소비자가
  // 많아 stable해야 하는데 아래 usePosterCrop보다 먼저 정의되므로 이 ref로 순환을 끊는다.
  const seedOriginalRef = useRef<(url: string | null) => void>(() => {});

  const handleImageUpload = useCallback((croppedUrl: string, originalUrl?: string | null) => {
    // 새 포스터 업로드는 밝기 슬레이트를 초기화한다 — 이후 texture 전환에서 그 texture의
    // 기본 밝기가 다시 적용된다(#146 리뷰). fieldVisibility(첫 업로드에만 리셋)와 달리
    // 밝기는 포스터 콘텐츠(어두운/밝은 포스터)에 종속적이라 매 업로드마다 리셋한다.
    brightnessTouchedRef.current = false;
    // 포스터 업로드도 실사용자 편집이라 dirtyTick을 올린다 — 첫 업로드는 fieldVisibility를
    // DEFAULT_VISIBILITY_ON_UPLOAD로 갈아끼우는데(영속 대상), 안 올리면 "포스터만 올리고 다른
    // 편집은 안 함" 케이스에서 그 변경이 다음 update*까지 자동저장에 안 실린다. 마운트 복원
    // 경로는 setState로 croppedImageUrl을 직접 넣고 이 콜백을 안 거치므로 재발동 걱정은 없다.
    setDirtyTick((t) => t + 1);
    // 크롭 파이프라인을 거친 호출은 이미 같은 원본을 쥔 채 들어오므로 이 시드는 no-op이고,
    // 훅을 직접 부르는 경로(테스트·프로그램적 주입)만 여기서 원본을 채운다(#548).
    seedOriginalRef.current(originalUrl ?? null);
    setState((prev) => {
      if (prev.croppedImageUrl) release(prev.croppedImageUrl);
      latestUrlRef.current = croppedUrl;
      // 복원된 draft에 포스터가 있었으면(restoredDraftHadPosterRef) 이번 업로드가
      // croppedImageUrl===null이어도 "첫 업로드"가 아니다 — IDB 이미지 복원이 실패해 재업로드를
      // 유도한 경우, 이미 복원된 fieldVisibility를 덮어쓰면 안 된다(#489 서브버그). 포스터가
      // 없던 텍스트 전용 draft라면 이 게이트가 안 걸려 진짜 첫 업로드로 정상 처리된다.
      const isFirstUpload = prev.croppedImageUrl === null && !restoredDraftHadPosterRef.current;
      return {
        ...prev,
        croppedImageUrl: croppedUrl,
        ...(isFirstUpload ? { fieldVisibility: DEFAULT_VISIBILITY_ON_UPLOAD } : {}),
      };
    });
  }, [release]);

  // 크롭 전 원본 objectURL과 크롭 모달 상태의 단일 소유자(#548) — 소비자(ImageUploader ·
  // MobileEditorShell)가 아니라 이 훅과 같은 수명을 갖는다. 셸이 언마운트돼도(브레이크포인트
  // 전환) 원본이 안 죽으므로, 아래 saveDraft가 읽는 URL도 항상 살아있다.
  const posterCrop = usePosterCrop(handleImageUpload, release);
  seedOriginalRef.current = posterCrop.seedOriginal;
  const posterCropRef = useRef(posterCrop);
  posterCropRef.current = posterCrop;

  // 마운트 시 localStorage에서 텍스트·설정을 복원한다. SSR 하이드레이션 불일치를 피하려
  // useState 초기화가 아니라 effect에서 한다(서버는 INITIAL_STATE로 렌더, 클라가 마운트 후 복원).
  // 얕은 병합이라 누락/추가 필드는 INITIAL_STATE 기본값으로 자연히 메워진다(#178).
  useEffect(() => {
    const saved = loadPersisted();
    // 스크립트는 키의 **존재**만 봤으므로 손상·구버전이면 여기서 복원이 실패한다 — 그때 게이트를
    // 안 거두면 랜딩이 영영 안 뜬다(#675). 복원에 성공한 경로는 아래 draftRestored가 랜딩을 자기
    // 판정으로 숨기므로 게이트를 그대로 둬도 무해하고, 여기서 거두면 리렌더 전 한 프레임이 샌다.
    if (!saved) {
      clearDraftPaintGate();
      return;
    }
    setDraftRestored(true);
    // 복원된 draft에 포스터가 있었다는 표시 — handleImageUpload의 isFirstUpload 판정이 이걸로
    // 게이트된다(#489 서브버그: IDB 이미지 복원이 실패해도 croppedImageUrl은 null인 채로
    // 재업로드를 유도하는데, 그 재업로드를 "첫 업로드"로 오판해 방금 복원한 fieldVisibility를
    // 리셋하면 안 된다). 텍스트만 있던 draft(hadPoster=false/undefined)는 그대로 첫 업로드로
    // 취급해 DEFAULT_VISIBILITY_ON_UPLOAD가 정상 적용되게 한다(claude-review PR #515 P1).
    restoredDraftHadPosterRef.current = saved.hadPoster === true;
    if (restoredDraftHadPosterRef.current) setAwaitingPosterRestore(true);
    // 옛 단일 texture 저장분을 {material, coating, ...Intensity}로 매핑(#475 c4) — 이미 새
    // shape면 그대로 통과. 이후 touched 판정·merge 모두 이 결과를 쓴다.
    // 그 뒤 타입 · 허용값을 검증해 잘못된 키는 버린다(#864).
    const migratedComponents = sanitizeComponents(migrateLegacyComponents({ ...saved.components }));
    // 저장된 밝기가 기본값과 다르면 사용자가 만진 값이므로 touched로 표시한다 — 안 그러면
    // brightnessTouchedRef(false)가 복원 직후 첫 전환에서 기본 밝기로 저장된 값을 덮어쓴다
    // (#178 리뷰 P1). ref라 영속화엔 안 들어가 복원 시 따로 복구.
    if (
      migratedComponents.posterOpacity !== undefined &&
      migratedComponents.posterOpacity !== INITIAL_STATE.components.posterOpacity
    ) {
      brightnessTouchedRef.current = true;
    }
    // 저장된 강도가 그 축 기본값과 다르면 사용자가 만진 값이므로 touched로 표시한다(#434/#475,
    // 위 밝기와 동일 패턴). 구버전 저장본엔 materialIntensity/coatingIntensity가 없어(undefined)
    // 기본값과 갈리므로 touched로 오판할 수 있으나, undefined는 아래 얕은 병합에서 INITIAL_STATE
    // 기본값(1)으로 메워지고 'gloss' 기본 강도도 1이라 실질 오판이 없다.
    if (
      migratedComponents.materialIntensity !== undefined &&
      migratedComponents.materialIntensity !==
        defaultIntensityForTexture(migratedComponents.material ?? INITIAL_STATE.components.material)
    ) {
      materialIntensityTouchedRef.current = true;
    }
    if (
      migratedComponents.coatingIntensity !== undefined &&
      migratedComponents.coatingIntensity !==
        defaultIntensityForTexture(migratedComponents.coating ?? INITIAL_STATE.components.coating)
    ) {
      coatingIntensityTouchedRef.current = true;
    }
    setState((prev) => ({
      ...prev,
      movieInfo: { ...prev.movieInfo, ...sanitizeMovieInfo(saved.movieInfo) },
      components: { ...prev.components, ...migratedComponents },
      fieldVisibility: { ...prev.fieldVisibility, ...sanitizeFieldVisibility(saved.fieldVisibility) },
    }));
  }, []);

  // 자동저장 on/off 취향값 복원 — 문서 복원과 키가 갈려 독립 effect(#436).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(AUTOSAVE_PREF_KEY);
      if (raw !== null) setAutoSaveEnabled(raw === '1');
    } catch {
      // 손상·접근 차단은 기본값(ON) 유지 — best-effort.
    }
  }, []);

  // 이미지(포스터·원본·로고·서명) 복원 — IndexedDB는 비동기라 localStorage 복원과 별도 effect다.
  // 실패(미지원·프라이빗 모드·용량 초과)는 catch에서 조용히 흡수 — croppedImageUrl이 null인 채로
  // 남아 현재(lossy) 동작대로 재업로드를 유도한다(#489 결정 5). StrictMode 이중 마운트에서 두
  // 번째 실행이 먼저 끝나 setState한 뒤 첫 번째 실행이 뒤늦게 도착하는 경우를 cancelled로 막는다.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let cancelled = false;
    // 이 복원이 시작된 시점의 문서 세대(#727 c8) — 도착 전에 사용자가 랜딩에서 "새로 시작"을
    // 골랐으면(resetDocument) 세대가 어긋나 여기서 통째로 버린다. objectURL을 만들기 **전에**
    // 반환해야 orphan blob URL이 안 생긴다.
    const epoch = docEpochRef.current;
    loadImages()
      .then((images) => {
        if (cancelled || docEpochRef.current !== epoch) return;
        const chainUrl = images.chain ? URL.createObjectURL(images.chain) : null;
        const formatUrl = images.format ? URL.createObjectURL(images.format) : null;
        const signatureUrl = images.signature ? URL.createObjectURL(images.signature) : null;
        // 배경 이미지(#672) — 로고 3종과 완전히 같은 모양이라 같은 defer-to-setState 패턴을 탄다.
        const bgUrl = images.background ? URL.createObjectURL(images.background) : null;
        const posterUrl = images.poster ? URL.createObjectURL(images.poster) : null;
        // 크롭 원본 복원(#489) — 크롭 파이프라인(posterCrop)이 이 URL의 단일 소유자이고,
        // saveDraft도 거기서 읽어 다음 저장에 다시 실어보낸다(안 하면 복원 직후 첫 자동저장이
        // 원본을 빈 값으로 갈아치워 IndexedDB에서 지운다). seedOriginal은 이미 원본이 있으면
        // 무시하므로, 이 비동기 복원이 그 사이 사용자가 올린 포스터를 덮어쓰지 않는다.
        if (images.posterOriginal) {
          seedOriginalRef.current(URL.createObjectURL(images.posterOriginal));
        }
        if (!chainUrl && !formatUrl && !signatureUrl && !bgUrl && !posterUrl) return;
        // #683 fresh-context 리뷰 — 이 복원은 IndexedDB라 도착까지 시간이 걸리는데, 그 창이 이제
        // (awaitingPosterRestore, 위 canvasReady) 조작 가능한 편집 캔버스 + 필드 드로어로 열려
        // 있다. posterOriginal과 같은 "이미 있으면 무시" 처방을 나머지 네 축에도 준다 — prev를
        // setState 콜백 안에서 봐야 그사이 사용자가 실제로 채운 값을 정확히 판정할 수 있다(effect
        // 바깥에서 만든 시점의 state는 이미 stale할 수 있다). 버려지는 objectURL은 여기서 바로
        // revoke하고, 실제로 쓰는 URL만 latestXUrlRef에 등록해 언마운트 cleanup이 orphan이 아니라
        // 화면에 진짜 쓰이는 URL을 revoke하게 한다.
        setState((prev) => {
          const componentsPatch: Partial<TicketComponents> = {};
          if (chainUrl) {
            if (prev.components.chain) release(chainUrl);
            else {
              latestChainUrlRef.current = chainUrl;
              componentsPatch.chain = chainUrl;
            }
          }
          if (formatUrl) {
            if (prev.components.format) release(formatUrl);
            else {
              latestFormatUrlRef.current = formatUrl;
              componentsPatch.format = formatUrl;
            }
          }
          if (signatureUrl) {
            if (prev.components.signatureImage) release(signatureUrl);
            else {
              latestSignatureUrlRef.current = signatureUrl;
              componentsPatch.signatureImage = signatureUrl;
            }
          }
          if (bgUrl) {
            if (prev.components.backgroundPatternImage) release(bgUrl);
            else {
              latestBgPatternUrlRef.current = bgUrl;
              componentsPatch.backgroundPatternImage = bgUrl;
            }
          }
          let croppedImageUrlPatch: string | null = null;
          if (posterUrl) {
            if (prev.croppedImageUrl) release(posterUrl);
            else {
              latestUrlRef.current = posterUrl;
              croppedImageUrlPatch = posterUrl;
            }
          }
          if (!croppedImageUrlPatch && Object.keys(componentsPatch).length === 0) return prev;
          return {
            ...prev,
            ...(croppedImageUrlPatch ? { croppedImageUrl: croppedImageUrlPatch } : {}),
            components: { ...prev.components, ...componentsPatch },
          };
        });
      })
      .catch(() => {
        // IndexedDB 미지원·프라이빗 모드·용량 초과(#645 C5) — croppedImageUrl은 null인 채로
        // 현재 lossy 동작(재업로드 유도)으로 폴백한다. restoredDraftHadPosterRef는 위 localStorage
        // 복원 effect(선언 순서상 먼저 실행)가 동기로 채워두므로, 이 비동기 catch 시점엔 이미
        // 확정돼 있다 — 포스터가 있던 draft에서만 알린다. 포스터가 아예 없던 draft·첫 방문(=이
        // 환경이 그냥 IndexedDB를 지원 안 함)까지 "다시 올려 주세요"를 띄우면 잃은 것도 없는데
        // 매번 경고가 뜬다.
        if (restoredDraftHadPosterRef.current) {
          showError('저장된 포스터를 불러오지 못했어요. 포스터를 다시 올려 주세요.', { persistent: true });
        }
      })
      .finally(() => {
        // 복원 시도가 끝났다 — 성공(포스터 도착)이든 실패(재업로드 유도)든 대기 게이트를 푼다.
        if (!cancelled) setAwaitingPosterRestore(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const updateFieldVisibility = useCallback((partial: Partial<Record<TicketField, boolean>>) => {
    setState((prev) => ({
      ...prev,
      fieldVisibility: { ...prev.fieldVisibility, ...partial },
    }));
    setDirtyTick((t) => t + 1);
  }, []);

  const updateMovieInfo = useCallback((info: Partial<MovieInfo>) => {
    bumpMovieSelectionIfChanged(info);
    setState((prev) => {
      // title만 단독으로(movieCd 없이) 바뀌면 수동 편집이라 본다 — 이전 KOBIS 선택의 movieCd는
      // 더 이상 화면의 title과 대응하지 않으므로 같이 무효화한다. 안 그러면 바코드 fallback(#379)이
      // 스테일 movieCd를 계속 인코딩한다(claude-review PR #397 P1). KOBIS 선택/보강과 OCR undo
      // 스냅샷은 title과 movieCd를 항상 같은 patch에 실어 보내므로 이 분기를 타지 않는다.
      const staleMovieCd = 'title' in info && !('movieCd' in info) && info.title !== prev.movieInfo.title;
      const capped = typeof info.seat === 'string' ? { ...info, seat: capSeatTokens(info.seat) } : info;
      return {
        ...prev,
        movieInfo: { ...prev.movieInfo, ...capped, ...(staleMovieCd ? { movieCd: undefined } : {}) },
      };
    });
    setDirtyTick((t) => t + 1);
  }, [bumpMovieSelectionIfChanged]);

  // OCR의 KOBIS 보강도 captureMovieSelection으로 같은 수명을 본다(#793) — 조회 중에 사용자가 다른 영화를
  // 고르거나 제목을 고치면 늦은 OCR 결과가 그 선택을 덮고, 제목이 바뀌며 선택의 상세 보강까지 취소하던
  // 교차 문제가 있었다. 적용기는 적용 여부를 돌려줘 OCR이 무매칭 안내를 띄울지 가른다.
  const captureMovieSelection = useCallback(() => {
    const selection = movieSelectionRef.current;
    const docEpoch = docEpochRef.current;
    return (patch: Partial<MovieInfo>) => {
      if (movieSelectionRef.current !== selection || docEpochRef.current !== docEpoch) return false;
      updateMovieInfo(patch);
      return true;
    };
  }, [updateMovieInfo]);

  // 초기화(clearDraft) 세대(#806) — OCR 응답은 초기화를 건너 도착하면 옛 문서의 것이라 버린다. docEpochRef가
  // 아니라 따로 세는 건, 랜딩의 "새로 시작"(resetDocument만 부른다: 첨부 시트의 첫 첨부 · 직접 입력, #826 S9)은
  // 인식 중인 OCR이 들어갈 바로 그 새 문서를 여는 거라 버리면 안 되기 때문이다(code-review 지적).
  // 영화 선택도 안 본다 — 사용자가 영화를 골랐다고 극장·좌석 인식까지 버릴 이유는 없다.
  const clearEpochRef = useRef(0);
  const captureDraft = useCallback(() => {
    const clearEpoch = clearEpochRef.current;
    return () => clearEpochRef.current === clearEpoch;
  }, []);

  // KOBIS 선택 전용(#784) — 기본 필드를 반영하고 선택 시점의 문서/영화를 캡처한다. 반환한 적용기는
  // 둘 다 그대로일 때만 상세(출연·러닝타임)를 얹는다. 입력 패널을 닫아도 같은 문서에는 상세가 도착해야
  // 하므로, 인스턴스 로컬인 useKobisSearch의 detailRunRef가 아니라 셸이 수명을 판정한다(ocrEpochRef와 같은 처방).
  const beginMovieSelection = useCallback((info: Partial<MovieInfo>) => {
    updateMovieInfo(info);
    return captureMovieSelection();
  }, [updateMovieInfo, captureMovieSelection]);

  // 비동기 자동 보강 전용 — updateMovieInfo와 달리 이미 값이 있는 필드는 덮지 않는다. 사용자가
  // 먼저 손으로 채운 필드를 뒤늦게 도착한 보강이 지워버리면 안 되기 때문이다.
  // prev 기준으로 빈 필드를 판정하므로 호출 시점 클로저가 stale해도 안전하다(레이스 없음).
  //
  // **지금 호출부가 0이다** — 유일한 소비자였던 TMDB 포스터 확정 경로(#537 c8)가 #665에서
  // 철거됐다. 그래도 남긴다: 이 규칙과 아래 #638 P2 회귀(숫자 0 오판 금지)는 다음 자동 보강
  // 경로(#635의 OCR 체인이 첫 후보)가 붙을 때 그대로 다시 필요하고,
  // __tests__/fillEmptyMovieInfoRatingZero.test.tsx가 계속 그걸 지킨다.
  const fillEmptyMovieInfo = useCallback((info: Partial<MovieInfo>) => {
    setState((prev) => {
      const patch: Partial<MovieInfo> = {};
      for (const key of Object.keys(info) as (keyof MovieInfo)[]) {
        const current = prev.movieInfo[key];
        // truthy 체크(`!current`)는 숫자 0(rating의 미입력 sentinel과 우연히 같은 값)까지
        // 빈 값으로 오판한다(#638 P2) — nullish/빈 문자열만 빈 값으로 본다.
        if (current === undefined || current === null || current === '') {
          (patch as Record<string, unknown>)[key] = info[key];
        }
      }
      return Object.keys(patch).length === 0 ? prev : { ...prev, movieInfo: { ...prev.movieInfo, ...patch } };
    });
    setDirtyTick((t) => t + 1);
  }, []);

  const updateComponents = useCallback((components: Partial<TicketComponents>) => {
    // posterOpacity가 직접 실려오면 슬라이더 조작이므로 touched로 기록한다. ref 뮤테이션은
    // setState updater 밖에서 한다 — updater는 순수해야 하고(StrictMode 이중 호출), 이 갱신은
    // prev에 의존하지 않으므로 바깥이 맞다(latestUrlRef 패턴과 동일).
    if (components.posterOpacity !== undefined) {
      brightnessTouchedRef.current = true;
    }
    if (components.materialIntensity !== undefined) {
      materialIntensityTouchedRef.current = true;
    }
    if (components.coatingIntensity !== undefined) {
      coatingIntensityTouchedRef.current = true;
    }
    setState((prev) => {
      const nextComponents = { ...prev.components, ...components };

      // 제거(빈 값으로 되돌리기)만 대상 — 교체(새 업로드)는 useLogoCrop 주석과 동일 이유로 직전
      // URL을 그대로 둔다. 히스토리가 더는 참조하지 않는 URL만 여기서 회수하고, 아직 참조 중이면
      // pendingRevokeUrlsRef에 넣어 나중에 그 참조가 끊길 때(setHistorySnapshots) 회수되게 한다(#673).
      const clearedChain = components.chain === '' && prev.components.chain.startsWith('blob:');
      const clearedFormat = components.format === '' && prev.components.format.startsWith('blob:');
      const clearedSignature = components.signatureImage === '' && !!prev.components.signatureImage?.startsWith('blob:');
      // 배경 이미지(#671/#672)도 같은 규칙 — 이 줄이 없으면 제거해도 revoke가 아예 안 걸려
      // 탭 수명 동안 blob이 남는다(#673이 로고 3종에서 없앤 바로 그 누수).
      const clearedBgPattern =
        components.backgroundPatternImage === '' && !!prev.components.backgroundPatternImage?.startsWith('blob:');
      if (clearedChain || clearedFormat || clearedSignature || clearedBgPattern) {
        const referenced = getReferencedBlobUrls(historySnapshotsRef.current);
        // 스냅샷이 쥔 URL은 release가 안 푼다(S9 constraint-9) — commit이 새 문서가 안 쓰는 것만 푼다.
        const releaseOrDefer = (url: string) => {
          if (referenced.has(url)) pendingRevokeUrlsRef.current.add(url);
          else release(url);
        };
        if (clearedChain) releaseOrDefer(prev.components.chain);
        if (clearedFormat) releaseOrDefer(prev.components.format);
        if (clearedSignature) releaseOrDefer(prev.components.signatureImage!);
        if (clearedBgPattern) releaseOrDefer(prev.components.backgroundPatternImage!);
      }

      latestChainUrlRef.current = nextComponents.chain.startsWith('blob:') ? nextComponents.chain : null;
      latestFormatUrlRef.current = nextComponents.format.startsWith('blob:') ? nextComponents.format : null;
      latestSignatureUrlRef.current = nextComponents.signatureImage?.startsWith('blob:') ? nextComponents.signatureImage : null;
      latestBgPatternUrlRef.current = nextComponents.backgroundPatternImage?.startsWith('blob:') ? nextComponents.backgroundPatternImage : null;

      const materialChanged = components.material !== undefined && components.material !== prev.components.material;
      const coatingChanged = components.coating !== undefined && components.coating !== prev.components.coating;

      // #146 확정 b → #475 2축 확장: material/coating 전환 시 그 조합의 기본 밝기를 적용 — 단,
      // 슬라이더를 직접 만진 적이 없고(touched=false) posterOpacity가 이 업데이트에 실려오지
      // 않았을 때만. 두 축 중 하나만 바뀌어도 조합이 바뀌므로 재계산한다.
      if (components.posterOpacity === undefined && (materialChanged || coatingChanged) && !brightnessTouchedRef.current) {
        nextComponents.posterOpacity = defaultBrightnessForTexture(nextComponents.material, nextComponents.coating);
      }

      // 강도도 동일 규칙(#434/#475) — 축 전환 시 그 축 기본 강도를 적용, 단 사용자가 그 축 강도
      // 슬라이더를 직접 만진 적 없고(touched=false) 그 축 intensity가 이 업데이트에 실려오지 않았을 때만.
      if (components.materialIntensity === undefined && materialChanged && !materialIntensityTouchedRef.current) {
        nextComponents.materialIntensity = defaultIntensityForTexture(components.material!);
      }
      if (components.coatingIntensity === undefined && coatingChanged && !coatingIntensityTouchedRef.current) {
        nextComponents.coatingIntensity = defaultIntensityForTexture(components.coating!);
      }

      return { ...prev, components: nextComponents };
    });
    setDirtyTick((t) => t + 1);
  }, []);

  const setRecommendedColors = useCallback((colors: string[]) => {
    setState((prev) => ({ ...prev, recommendedColors: colors }));
  }, []);

  // undo/redo(#356) 복원 전용 경로 — updateComponents를 거치지 않는다. 거치면 posterOpacity가
  // 항상 실려와 brightnessTouchedRef가 오염되고 texture 기본 밝기 로직이 스냅샷을 덮는다.
  // 언마운트 revoke 대상 ref만 복원된 로고에 맞춰 갱신한다.
  const restoreSnapshot = useCallback((snap: HistorySnapshot) => {
    bumpMovieSelectionIfChanged({ title: snap.movieInfo.title, movieCd: snap.movieInfo.movieCd });
    latestChainUrlRef.current = snap.components.chain.startsWith('blob:') ? snap.components.chain : null;
    latestFormatUrlRef.current = snap.components.format.startsWith('blob:') ? snap.components.format : null;
    latestSignatureUrlRef.current = snap.components.signatureImage?.startsWith('blob:') ? snap.components.signatureImage : null;
    latestBgPatternUrlRef.current = snap.components.backgroundPatternImage?.startsWith('blob:') ? snap.components.backgroundPatternImage : null;
    // touched도 스냅샷 시점 기준으로 재유도(#178의 loadPersisted 패턴, PR #361 리뷰 P1) —
    // 안 하면 밝기 조작 이전 시점으로 undo해도 ref가 true로 남아, 이후 전환에서 기본 밝기
    // 적용이 스킵된다.
    brightnessTouchedRef.current =
      snap.components.posterOpacity !== defaultBrightnessForTexture(snap.components.material, snap.components.coating);
    materialIntensityTouchedRef.current =
      snap.components.materialIntensity !== defaultIntensityForTexture(snap.components.material);
    coatingIntensityTouchedRef.current =
      snap.components.coatingIntensity !== defaultIntensityForTexture(snap.components.coating);
    setState((prev) => ({
      ...prev,
      movieInfo: snap.movieInfo,
      components: snap.components,
      fieldVisibility: snap.fieldVisibility,
    }));
    // 실행 취소도 문서 편집이라 자동저장을 예약한다 — 안 하면 저장이 끝난 뒤의 실행 취소가 새로고침에 되살아나고,
    // 자동저장이 켜진 동안은 메뉴에 임시저장도 없어 저장할 길이 없다.
    setDirtyTick((t) => t + 1);
  }, [bumpMovieSelectionIfChanged]);

  // #310이 폐지했던 자동저장을 #436이 enabled 게이트 뒤에 되살린다 — 명시적 트리거(버튼 클릭)는 그대로 유지.
  // 반환값은 localStorage 쓰기(텍스트/설정, 동기) 성공 여부 — 호출부(자동저장 effect·임시저장
  // 버튼)가 이걸로 "저장됐다"는 인디케이터/토스트를 게이팅한다(#645 C1: 실패해도 무조건 성공
  // 표시하던 거짓 성공 제거). IndexedDB 이미지 쓰기는 비동기라 이 반환값엔 안 실린다 — 실패는
  // 아래에서 별도로 showError한다.
  const saveDraft = useCallback((): boolean => {
    if (typeof window === 'undefined') return false;
    // 첨부 시트가 열려 있는 동안엔 저장분을 쓰지 않는다(S9 constraint-9) — 닫기가 "아무것도 안 바뀜"이어야 해서.
    if (stagingRef.current) return false;
    let textSaved = true;
    try {
      const payload: PersistedState = {
        movieInfo: state.movieInfo,
        // chain/format이 업로드 로고의 blob: URL이면 비운다 — 포스터와 같은 이유로 재시작 후
        // 죽은 참조다. 라벨·토글은 유지되어 복원 시 dashed placeholder로 재업로드를 유도한다.
        components: {
          ...state.components,
          chain: state.components.chain.startsWith('blob:') ? '' : state.components.chain,
          format: state.components.format.startsWith('blob:') ? '' : state.components.format,
          signatureImage: state.components.signatureImage?.startsWith('blob:') ? '' : state.components.signatureImage,
          // 배경 이미지도 blob:이면 비운다(재시작 후 죽은 참조라서) — 대신 아래 IndexedDB에
          // Blob으로 실어 새로고침에 왕복 복원한다(#672). #671이 남겼던 비대칭(배경만 IDB에 안
          // 실려 새로고침에 조용히 사라짐)이 여기서 닫힌다: 프리셋이 없어진 뒤로 배경 이미지가
          // 이 축의 전부라, 유실되면 티켓 위에 흔적조차 안 남아 레일을 열어야만 알 수 있었다.
          backgroundPatternImage: state.components.backgroundPatternImage?.startsWith('blob:')
            ? ''
            : state.components.backgroundPatternImage,
        },
        fieldVisibility: state.fieldVisibility,
        hadPoster: state.croppedImageUrl !== null,
        savedAt: Date.now(),
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      markDraftPaintGate();
    } catch {
      // 저장 실패(쿼터 초과·프라이빗 모드, #645 C1) — 예전엔 무시하고 아래 setLastSavedAt이
      // 무조건 실행돼 인디케이터가 성공처럼 반짝였다. 이제 실패를 알리고 false를 돌려준다.
      textSaved = false;
      showError('저장에 실패했어요. 브라우저 저장 공간이 가득 찼거나 비공개 모드일 수 있어요.', { persistent: true });
    }

    // 이미지는 텍스트와 별도로 IndexedDB에 저장 — 위 localStorage 쓰기가 이미 끝났으므로 여기서
    // 실패해도(미지원·프라이빗 모드·용량 초과) 텍스트/설정 복원은 지켜진다(#489 결정 5).
    // blob: URL을 Blob으로 되돌려 저장하고, 다음 새로고침에서 위 IDB 복원 effect가 새
    // objectURL을 재발급한다.
    //
    // 직전 저장과 이미지 URL 조합이 같으면(텍스트만 바뀐 autosave tick) 스킵 — fetch(blob:)+IDB
    // 재기록을 매번 반복하지 않는다(claude-review PR #515 P1). 실제로 쓸 게 있을 때만
    // imagePersistChainRef에 이어붙여 호출 순서를 지킨다 — 안 하면 autosave와 수동 저장이 겹쳐
    // 늦게 시작한 쪽이 먼저 끝나며 최신 상태를 옛 상태가 덮어쓸 수 있다(같은 리뷰 P1).
    const fingerprint = [
      state.croppedImageUrl,
      posterCrop.originalSrc,
      state.components.chain,
      state.components.format,
      state.components.signatureImage,
      state.components.backgroundPatternImage,
    ].join('|');
    if (fingerprint !== lastPersistedImageFingerprintRef.current) {
      imagePersistChainRef.current = imagePersistChainRef.current.then(async () => {
        try {
          const [poster, posterOriginal, chain, format, signature, background] = await Promise.all([
            blobUrlToBlob(state.croppedImageUrl),
            blobUrlToBlob(posterCrop.originalSrc),
            blobUrlToBlob(state.components.chain),
            blobUrlToBlob(state.components.format),
            blobUrlToBlob(state.components.signatureImage),
            blobUrlToBlob(state.components.backgroundPatternImage),
          ]);
          await saveImages({ poster, posterOriginal, chain, format, signature, background });
          lastPersistedImageFingerprintRef.current = fingerprint;
        } catch {
          // IndexedDB 미지원·프라이빗 모드·용량 초과(#645 C1 자매) — fingerprint를 안 갱신해 다음
          // 저장 시도에서 다시 시도한다. 비동기라 saveDraft의 반환값엔 안 실리므로 별도로 알린다.
          // ephemeral인 이유: 실패가 이어지면 매 autosave tick마다 다시 호출되는데, showError의
          // 동일 메시지 dedup이 재생 애니메이션 없이 타이머만 늘려 스팸 없이 계속 보인다.
          showError('포스터 저장에 실패했어요. 저장 공간이 찼거나 비공개 모드일 수 있어요.');
        }
      });
    }
    return textSaved;
  }, [state.movieInfo, state.components, state.fieldVisibility, state.croppedImageUrl, posterCrop.originalSrc]);

  // 디바운스 타이머 콜백이 항상 최신 saveDraft를 호출하도록 하는 latest-ref 패턴 — 매 렌더 갱신.
  // dirtyTick은 "언제 예약할지"만 게이팅하고, 실행 시점엔 이 ref로 그 사이 바뀐 최신 state를
  // 저장한다. 문서 리셋처럼 dirtyTick을 안 올리는 갱신도 이 ref엔 반영되므로,
  // 예약된 타이머가 undo 이전 옛 state를 저장하는 사고를 막는다(claude-review PR #488 2차 P1).
  const saveDraftRef = useRef(saveDraft);
  saveDraftRef.current = saveDraft;

  // 자동저장 토글(#436) — 취향값이라 옛 툴바 위치 키와 동일하게 즉시 동기 저장(디바운스 불필요, 클릭당 1회).
  const toggleAutoSave = useCallback(() => {
    setAutoSaveEnabled((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(AUTOSAVE_PREF_KEY, next ? '1' : '0');
        } catch {
          // best-effort — 저장 실패해도 이번 세션 토글은 유효.
        }
      }
      return next;
    });
  }, []);

  // 자동저장 디바운스 effect(#436) — dirtyTick(실사용자 편집만 증가)이 "언제 예약할지"의 게이트다.
  // clearDraft/마운트 복원도 movieInfo 등을 바꾸지만 dirtyTick은 그대로라 재발동하지 않는다
  // (claude-review PR #488 1차 P1). dirtyTick===0(아직 편집 없음)이면 마운트 직후에도 발동 안 함.
  // 실행 시점엔 saveDraftRef로 항상 최신 state를 저장하므로, 문서 리셋처럼 dirtyTick을 안 올리는
  // 변경이 예약 중에 끼어들어도 그 옛 state가 아니라 최신 state가 저장된다(2차 P1). 편집 직후
  // clearDraft가 오면 예약된 타이머 자체를 clearDraft가 직접 취소해 지운 키가 재생성되지 않는다.
  //
  // 지연 시간은 고정 AUTOSAVE_DEBOUNCE_MS가 아니라 AUTOSAVE_MAX_WAIT_MS 상한까지 남은 시간과 비교한
  // 더 짧은 쪽이다(#651 시나리오②) — 슬라이더 드래그처럼 dirtyTick이 쉬지 않고 오르면 매 tick마다
  // cleanup이 타이머를 지우고 새로 걸어, 고정 지연만으로는 드래그가 끝날 때까지 한 번도 안 걸린다.
  // firstDirtyAt을 기준으로 상한에 가까워질수록 지연이 짧아지므로, 드래그가 계속돼도 상한 시점에는
  // 반드시 저장이 걸린다.
  useEffect(() => {
    // 첨부 시트 보류(S9 constraint-9) — 타이머를 안 걸고, 풀린 뒤 이 effect가 isStaging 변화로 다시 돈다.
    if (isStaging) return;
    // 보류를 푼 직후 한 번: 시트 전부터 있던 편집(dirtyTick ≤ 기준)은 새로 저장하지 않는다 — 취소된 시트의 복원본은
    // 이미 저장분과 같고, 편집 없이 커밋된 새 문서가 저장분을 덮어서도 안 된다(#727 c7).
    const skipAtOrBelow = skipAutoSaveAtOrBelowRef.current;
    skipAutoSaveAtOrBelowRef.current = null;
    if (skipAtOrBelow !== null && dirtyTick <= skipAtOrBelow) return;
    if (!autoSaveEnabled) {
      // 꺼져 있던 동안 흐른 시간이 firstDirtyAt에 그대로 쌓이면, 나중에 다시 켰을 때 그 정지
      // 시간까지 경과로 잡혀 remaining이 음수가 되고 재활성화 즉시 강제 저장이 걸려버린다 —
      // 여기서 리셋해야 다시 켰을 때 새 5초 창을 받는다.
      autoSaveFirstDirtyAtRef.current = null;
      return;
    }
    if (dirtyTick === 0) return;
    const now = Date.now();
    if (autoSaveFirstDirtyAtRef.current === null) autoSaveFirstDirtyAtRef.current = now;
    const remaining = AUTOSAVE_MAX_WAIT_MS - (now - autoSaveFirstDirtyAtRef.current);
    const delay = Math.max(0, Math.min(AUTOSAVE_DEBOUNCE_MS, remaining));
    const timer = setTimeout(() => {
      if (stagingRef.current) return;
      // 실패 시(#645 C1) 인디케이터를 안 반짝인다 — saveDraft 내부가 이미 showError로 알린다.
      if (saveDraftRef.current()) setLastSavedAt(Date.now());
      autoSaveTimerRef.current = null;
      autoSaveFirstDirtyAtRef.current = null;
    }, delay);
    autoSaveTimerRef.current = timer;
    return () => {
      clearTimeout(timer);
      // ref를 안 지우면 autoSaveEnabled를 끄는 순간(cleanup만 돌고 재예약은 안 됨) 죽은 타이머
      // ID가 그대로 남아, 아래 visibilitychange flush(#651)가 "대기 중"으로 오판해 꺼둔 자동저장을
      // 강행해버린다.
      autoSaveTimerRef.current = null;
    };
  }, [autoSaveEnabled, dirtyTick, isStaging]);

  // 탭 이탈 flush(#651) — 마지막 편집 후 AUTOSAVE_DEBOUNCE_MS(1s) 안에 탭을 벗어나면(전환·닫기)
  // 위 디바운스 타이머가 아직 안 끝난 채로 페이지가 언마운트될 수 있어 그 편집분이 통째로
  // 유실된다. visibilitychange(hidden)는 언마운트보다 먼저 오므로, 대기 중인 타이머가 있으면
  // 기다리지 않고 즉시 saveDraftRef로 저장한다. autoSaveEnabled가 꺼져 있으면 애초에 타이머가
  // 없어 autoSaveTimerRef.current가 null이라 별도 게이팅이 필요 없다.
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'hidden' || !autoSaveTimerRef.current || stagingRef.current) return;
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
      autoSaveFirstDirtyAtRef.current = null;
      if (saveDraftRef.current()) setLastSavedAt(Date.now());
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  /**
   * 메모리 문서만 새 문서로 되돌린다 — `localStorage`/IndexedDB 저장분은 **안 건드린다**(#727 c7).
   *
   * 랜딩의 "새로 시작" 네 경로(OCR·포스터 크롭 확정·직접 입력·무드 갤러리 탭)가 부른다. 저장분을
   * 그 자리에서 지우면 석 달 전 draft가 오탭 한 번에 되돌릴 수 없이 사라지므로, 덮이는 시점은
   * **새 문서의 첫 자동저장**으로 미룬다(그 전까지는 새로고침 한 번으로 "이어서 만들기"가 돌아온다).
   * 랜딩에 머무는 동안 아무것도 안 써지는 근거는 자동저장의 `dirtyTick === 0` 게이트다 — 복원·리셋은
   * dirtyTick을 안 올린다.
   *
   * @param opts.layout          새 문서를 이 무드로 시작한다(무드 갤러리 탭). `updateComponents`가
   *                             아니라 여기로 싣는 이유는 그쪽이 dirtyTick을 올려 1초 뒤 자동저장이
   *                             걸리고, 그러면 c7이 지키려던 오탭 복구 창이 1초로 줄기 때문이다.
   * @param opts.keepPoster      방금 확정한 포스터 위에서 되돌린다 — 포스터 경로 전용. 크롭
   *                             **성공 뒤에** 부르므로 `croppedImageUrl`과 크롭 원본은 이미 새 문서의
   *                             것이라 유지하고(revoke도 안 한다), 노출셋은 첫 업로드 기본값으로 세운다.
   *                             크롭 실패·취소면 애초에 안 불린다(복원된 문서가 그대로 남아야 한다).
   */
  const resetDocument = useCallback((opts?: { layout?: TicketComponents['layout']; keepPoster?: boolean }) => {
    // 진행 중인 IndexedDB 복원 무효화(#727 c8) — 이걸 안 올리면 옛 포스터가 새 문서에 끼어든다.
    docEpochRef.current += 1;
    // 편집 직후(디바운스 대기 중) 리셋이 호출되는 경우, 예약된 자동저장이 옛 state로
    // 저장 키를 되살리지 못하게 직접 취소한다(claude-review PR #488 P1).
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    autoSaveFirstDirtyAtRef.current = null;
    // 복원 관련 상태도 전체 슬레이트 리셋 대상 — 안 하면 리셋 후 새로 업로드해도 "복원된 draft에
    // 포스터가 있었다"는 표시가 남아 isFirstUpload가 영구히 오판된다(#489).
    restoredDraftHadPosterRef.current = false;
    setAwaitingPosterRestore(false);
    // 새 문서는 "복원된 세션"이 아니다 — 안 되돌리면 이 문서를 저장한 적도 없는데 재방문으로
    // 취급된다.
    setDraftRestored(false);
    // 크롭 원본·모달 상태도 전체 슬레이트 리셋 — 원본 blob은 posterCrop의 revoke effect가 푼다.
    if (!opts?.keepPoster) posterCrop.reset();
    // 이미지 지문도 리셋 — 안 하면 리셋 직후 저장(이미지 없음)이 "직전과 동일"로 오판돼
    // IndexedDB가 안 비워질 수 있다(claude-review PR #515 P1 fingerprint 최적화와의 상호작용).
    lastPersistedImageFingerprintRef.current = '';
    brightnessTouchedRef.current = false;
    // 새 문서는 전체 슬레이트 리셋이라 강도 touched도 함께 되돌린다(#434 PR #472 리뷰 P1, #475 축분리) —
    // 안 하면 리셋 후 축을 바꿔도 그 축 기본 강도가 적용되지 않고 리셋 전 touched가 남는다.
    // (handleImageUpload은 강도를 의도적으로 유지하지만 이쪽은 밝기와 대칭으로 리셋한다.)
    materialIntensityTouchedRef.current = false;
    coatingIntensityTouchedRef.current = false;
    setState((prev) => {
      if (!opts?.keepPoster) {
        if (prev.croppedImageUrl) release(prev.croppedImageUrl);
        latestUrlRef.current = null;
      }
      // chain/format 로고도 poster와 동일하게 처리 — 안 하면 blob이 탭 닫힐 때까지 안 풀린다.
      if (prev.components.chain.startsWith('blob:')) release(prev.components.chain);
      if (prev.components.format.startsWith('blob:')) release(prev.components.format);
      if (prev.components.signatureImage?.startsWith('blob:')) release(prev.components.signatureImage);
      if (prev.components.backgroundPatternImage?.startsWith('blob:')) release(prev.components.backgroundPatternImage);
      latestChainUrlRef.current = null;
      latestFormatUrlRef.current = null;
      latestSignatureUrlRef.current = null;
      latestBgPatternUrlRef.current = null;
      if (opts?.keepPoster) {
        // 새 문서 + 방금 올린 포스터 = 첫 업로드 상태다 — handleImageUpload의 isFirstUpload가
        // 세우는 것과 같은 노출셋을 여기서 명시한다. prev의 노출셋을 물려받으면 옛 draft의
        // 필드 구성이 새 문서로 새어 들어온다.
        // 첨부 시트의 포스터 경로는 고른 무드도 같이 싣는다(S9 constraint-5 · 9).
        return {
          ...INITIAL_STATE,
          croppedImageUrl: prev.croppedImageUrl,
          fieldVisibility: DEFAULT_VISIBILITY_ON_UPLOAD,
          ...(opts.layout ? { components: { ...INITIAL_STATE.components, layout: opts.layout } } : {}),
        };
      }
      return opts?.layout
        ? { ...INITIAL_STATE, components: { ...INITIAL_STATE.components, layout: opts.layout } }
        : INITIAL_STATE;
    });
  }, [posterCrop.reset, release]);

  /**
   * 첨부 시트 스냅샷 시작(S9 constraint-9) — 시트에서 첫 파일을 고르는 순간, 새 문서를 열기 **전에** 부른다
   * (포스터라면 posterCrop.complete 전에: 확정이 이전 포스터를 갈아끼운다). 이미 staging이면 no-op.
   *
   * 메모리 문서와 그것을 만들 수 있는 ref를 전부 뜨고, 스냅샷이 쥔 blob URL(포스터 · 로고 3종 · 배경 · 크롭 원본 ·
   * 히스토리가 쥔 보류 URL)을 protectedUrlsRef에 올려 resetDocument · handleImageUpload · 로고 제거 ·
   * posterCrop이 못 풀게 한다. 자동저장(타이머 · 탭 이탈 flush · saveDraft)은 cancel/commit까지 보류된다.
   * 실행 취소 스택 · OCR 되돌리기 상태는 셸이 history.exportStack / ocr.exportState로 따로 뜬다.
   */
  const beginStaging = useCallback(() => {
    if (stagingRef.current) return;
    const snapState = stateRef.current;
    const posterOriginalSrc = posterCropRef.current.exportState().originalSrc;
    stagingRef.current = {
      state: snapState,
      draftRestored: draftRestoredRef.current,
      awaitingPosterRestore: awaitingPosterRestoreRef.current,
      posterOriginalSrc,
      restoredDraftHadPoster: restoredDraftHadPosterRef.current,
      brightnessTouched: brightnessTouchedRef.current,
      materialIntensityTouched: materialIntensityTouchedRef.current,
      coatingIntensityTouched: coatingIntensityTouchedRef.current,
      latestUrl: latestUrlRef.current,
      latestChainUrl: latestChainUrlRef.current,
      latestFormatUrl: latestFormatUrlRef.current,
      latestSignatureUrl: latestSignatureUrlRef.current,
      latestBgPatternUrl: latestBgPatternUrlRef.current,
      lastPersistedImageFingerprint: lastPersistedImageFingerprintRef.current,
      autoSaveFirstDirtyAt: autoSaveFirstDirtyAtRef.current,
      dirtyTick: dirtyTickRef.current,
      hadPendingAutoSave: autoSaveTimerRef.current !== null,
      historySnapshots: historySnapshotsRef.current,
      pendingRevokeUrls: new Set(pendingRevokeUrlsRef.current),
    };
    // 히스토리 스택이 붙든 URL과 그 때문에 풀기를 미룬 URL도 스냅샷의 일부다 — 복원된 스택이 되살린다.
    protectedUrlsRef.current = urlsHeldBy(stagingRef.current);
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    setIsStaging(true);
  }, []);

  /**
   * 시트를 닫아 스냅샷으로 되돌린다(S9 constraint-9) — 저장분은 begin 이후 한 번도 안 써졌으므로 건드리지 않는다.
   * 스냅샷에 없는 blob(시트 중에 만든 포스터 · 로고 · 크롭 원본)은 여기서 푼다. 진행 중이던 IndexedDB 복원 ·
   * KOBIS 보강(docEpoch)과 OCR 응답(clearEpoch, #806)은 세대를 올려 늦게 도착해도 버려진다.
   * 실행 취소 스택 · OCR 상태 복원(history.importStack / ocr.importState)은 같은 핸들러에서 셸이 부른다.
   */
  const cancelStaging = useCallback(() => {
    const snap = stagingRef.current;
    if (!snap) return;
    // 되살아날 URL(옛 문서 · 원본 · 실행 취소 스택 · 보류)은 보호를 걷기 **전에** 스냅샷에서 다시 정한다. 해제 후보는
    // 업데이터 밖에서 마지막으로 렌더된 문서 · 지금 스택 · 지금 보류다(업데이터는 다시 불릴 수 있어 부수효과를 두지 않는다).
    // 시트 중의 크롭 원본은 importState 뒤 usePosterCrop effect가 보호가 걷힌 release로 푼다.
    const keep = urlsHeldBy(snap);
    const discard = new Set<string>(blobUrlsOf(stateRef.current));
    getReferencedBlobUrls(historySnapshotsRef.current).forEach((u) => discard.add(u));
    pendingRevokeUrlsRef.current.forEach((u) => discard.add(u));
    stagingRef.current = null;
    protectedUrlsRef.current = new Set();
    // 늦게 오는 IndexedDB 복원 · KOBIS 보강(docEpoch)과 OCR 응답(clearEpoch, #806)을 버린다 — clearDraft가 아니라
    // 저장소를 안 건드리는 내부 증가다.
    docEpochRef.current += 1;
    clearEpochRef.current += 1;
    discard.forEach((url) => {
      if (!keep.has(url)) release(url);
    });
    pendingRevokeUrlsRef.current = new Set(snap.pendingRevokeUrls);
    historySnapshotsRef.current = snap.historySnapshots;
    setState(snap.state);
    posterCrop.importState({ originalSrc: snap.posterOriginalSrc });
    setDraftRestored(snap.draftRestored);
    setAwaitingPosterRestore(snap.awaitingPosterRestore);
    restoredDraftHadPosterRef.current = snap.restoredDraftHadPoster;
    brightnessTouchedRef.current = snap.brightnessTouched;
    materialIntensityTouchedRef.current = snap.materialIntensityTouched;
    coatingIntensityTouchedRef.current = snap.coatingIntensityTouched;
    latestUrlRef.current = snap.latestUrl;
    latestChainUrlRef.current = snap.latestChainUrl;
    latestFormatUrlRef.current = snap.latestFormatUrl;
    latestSignatureUrlRef.current = snap.latestSignatureUrl;
    latestBgPatternUrlRef.current = snap.latestBgPatternUrl;
    lastPersistedImageFingerprintRef.current = snap.lastPersistedImageFingerprint;
    autoSaveFirstDirtyAtRef.current = snap.autoSaveFirstDirtyAt;
    setDirtyTick(snap.dirtyTick);
    // 시트 전에 예약돼 있던 자동저장만 되살린다 — 없었으면 복원본을 새로 저장하지 않는다.
    skipAutoSaveAtOrBelowRef.current = snap.hadPendingAutoSave ? null : snap.dirtyTick;
    setIsStaging(false);
  }, [posterCrop.importState, release]);

  /**
   * '만들기' — 새 문서를 확정한다(S9 constraint-9). 미뤄 둔 이전 문서 blob 중 새 문서가 안 쓰는 것을 풀고 보류를
   * 푼다. 새 문서가 편집됐으면(dirtyTick이 스냅샷 시점보다 큼) 보류가 풀린 effect가 보통 자동저장을 건다.
   */
  const commitStaging = useCallback(() => {
    const snap = stagingRef.current;
    if (!snap) return;
    const deferred = protectedUrlsRef.current;
    // 새 문서가 쓰는 URL(문서 · 크롭 원본 — 스냅샷 포스터를 그대로 이어 쓴 경우 등)은 남긴다. cancelStaging과 같은 이유로
    // 업데이터 밖에서 마지막으로 렌더된 문서를 본다. 새 문서의 실행 취소 · 다시 실행 스택이 쥔 URL은 바로 풀지 않고 보류에
    // 넣어, 보호를 걷은 뒤 sweep이 스택이 안 쥔 것만 푼다(스택이 놓으면 setHistorySnapshots가 다시 거른다).
    const live = new Set(blobUrlsOf(stateRef.current));
    const stillUsedOriginal = posterCropRef.current.exportState().originalSrc;
    if (stillUsedOriginal) live.add(stillUsedOriginal);
    stagingRef.current = null;
    protectedUrlsRef.current = new Set();
    deferred.forEach((url) => {
      if (!live.has(url)) pendingRevokeUrlsRef.current.add(url);
    });
    sweepPendingRevokes();
    skipAutoSaveAtOrBelowRef.current = snap.dirtyTick;
    setIsStaging(false);
  }, [sweepPendingRevokes]);

  // #310: 저장분 삭제 + 문서 리셋(파괴적 — 호출부에서 확인 UX를 거친다). 문서 리셋 조각은
  // resetDocument와 공유하고, 여기만 저장분과 첫 페인트 게이트까지 지운다(#727 c7이 가른 축).
  const clearDraft = useCallback(() => {
    clearEpochRef.current += 1;
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(STORAGE_KEY);
      } catch {
        // 삭제 실패(프라이빗 모드 등)는 무시 — best-effort.
      }
    }
    void clearImages().catch(() => {
      // IndexedDB 삭제 실패(미지원·프라이빗 모드)는 무시 — best-effort.
    });
    // 저장분이 없어졌으니 첫 페인트 게이트(#675 → #727 c9로 의미가 "복원 행을 드러낸다"로 뒤집혔다)도
    // 나란히 거둔다 — 안 거두면 새 문서인데 랜딩에 "이어서 만들기"가 남아 없는 draft를 가리킨다.
    clearDraftPaintGate();
    resetDocument();
  }, [resetDocument]);

  useEffect(() => {
    return () => {
      // 문서와 함께 끝나는 쥔 곳을 전부 합쳐 푼다(#849) — 시트가 열린 채면 스냅샷이 미뤄 둔 URL(S9 constraint-9), 제거 때
      // 히스토리 때문에 보류한 URL, 교체로 실행 취소 스택에만 남은 로고, 지금 문서의 최신 URL. 보호를 먼저 걷는다.
      // 겹치는 URL은 release가 한 번만 푼다.
      const held = protectedUrlsRef.current;
      protectedUrlsRef.current = new Set();
      held.forEach((url) => release(url));
      pendingRevokeUrlsRef.current.forEach((url) => release(url));
      getReferencedBlobUrls(historySnapshotsRef.current).forEach((url) => release(url));
      for (const url of [
        latestUrlRef.current,
        latestChainUrlRef.current,
        latestFormatUrlRef.current,
        latestSignatureUrlRef.current,
        latestBgPatternUrlRef.current,
      ]) {
        if (url) release(url);
      }
    };
  }, [release]);

  return {
    state,
    handleImageUpload,
    updateMovieInfo,
    beginMovieSelection,
    captureMovieSelection,
    captureDraft,
    fillEmptyMovieInfo,
    updateComponents,
    setRecommendedColors,
    updateFieldVisibility,
    restoreSnapshot,
    setHistorySnapshots,
    saveDraft,
    clearDraft,
    // 저장분을 남긴 채 문서만 되돌린다(#727 c7) — 랜딩의 "새로 시작" 네 경로가 쓴다.
    resetDocument,
    autoSaveEnabled,
    lastSavedAt,
    toggleAutoSave,
    draftRestored,
    awaitingPosterRestore,
    // 첨부 시트 스냅샷(S9 constraint-9) — 시트가 열린 동안 문서 수명과 자동저장을 쥔다.
    isStaging,
    beginStaging,
    cancelStaging,
    commitStaging,
    // 포스터 크롭 파이프라인(#548) — 원본 objectURL·모달 상태의 단일 소유자. 셸/패널은 소비만 한다.
    posterCrop,
  };
}
