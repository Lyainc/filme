import { useContext, useEffect, useRef, useState } from 'react';
import type { MovieInfo, TicketComponents } from '@/types';
import { runOcr } from '@/utils/ocr';
import { clearPreviousMovie, triggerKobisLookup } from '@/utils/kobisLookup';
import { ALLOWED_MIME, MAX_BYTES, chainLabelFor } from '@/utils/ocrConstants';
import { STAMP_LABEL_MAX } from '@/constants/fields';
import { useMatchMedia } from '@/hooks/useMatchMedia';
import { Sprocket } from './Sprocket';
import { ScanIcon } from './ScanIcon';
import { LANDING_NOTICE_MS, LandingSlotContext } from './Landing';
import { cn } from '@/utils/cn';
import { pressableVariants } from '@/components/ui/variants';

export type OcrDirectField = 'theater' | 'screen' | 'watchDate' | 'watchTime' | 'seat' | 'bookingNumber';
export const OCR_DIRECT_FIELDS: OcrDirectField[] = [
  'theater',
  'screen',
  'watchDate',
  'watchTime',
  'seat',
  'bookingNumber',
];
/** KOBIS 보강이 쓰는 키 전부(kobisLookup.ts) — 되돌리기 스냅샷에 미리 담고, 보강이 버려지면 뺀다(#801). */
export const OCR_KOBIS_FIELDS = ['title', 'titleOg', 'releaseDate', 'actors', 'runtime', 'movieCd', 'reissueDate', 'isReissue'] as const;
/**
 * 그중 배너가 남은 항목을 셀 때 쓰는 키(#855). movieCd는 식별자고, 재개봉 두 칸은 보강이 채우지 않고 비우기만 해서
 * (#876) 안 센다.
 */
export const OCR_KOBIS_SHOWN_FIELDS = OCR_KOBIS_FIELDS.filter(
  (key) => key !== 'movieCd' && key !== 'reissueDate' && key !== 'isReissue',
);
/**
 * 보강이 영화를 찾았다는 표시 키(#855) — 값이 없으면 무매칭 안내('영화 정보를 찾지 못했어요')를 띄우고, 되돌리기
 * 배너도 같은 키로(useOcrUndo.movieFound) '영화 정보를 자동으로 불러왔어요.'를 고른다. 두 자리가 따로 판정하면 서로 어긋난다.
 * 원제 · 출연은 단일 매칭이어도 빌 수 있어, 단일 매칭이면 늘 실리는 movieCd로 본다(#857).
 */
export const KOBIS_MATCH_FIELD = 'movieCd' satisfies (typeof OCR_KOBIS_FIELDS)[number];

/**
 * 카드가 내보내는 안내 한 건(#852, 마스터 E-05). `progress`는 실패가 아닌 진행 안내라 경고색으로 그리지 않고,
 * `action`은 실패 문구의 다음 행동을 맡는 그 자리 버튼이다(COPY_TONE_GUIDE 축 3). 버튼이 달린 안내는 타이머로
 * 사라지지 않는다 — 사라지는 자리엔 버튼을 둘 수 없다는 같은 규칙의 반대편이다.
 */
export interface NoticeAction {
  label: string;
  onClick: () => void;
}
export interface OcrNotice {
  message: string;
  progress?: boolean;
  action?: NoticeAction;
}

export interface OcrUploadCardProps {
  setInfo: (info: Partial<MovieInfo>) => void;
  currentInfo: Partial<MovieInfo>;
  onOcrApply: (params: {
    keys: Set<OcrDirectField>;
    prevValues: Partial<MovieInfo>;
    // OCR이 chain/format을 인식하면 {chain,format}Visible/Label을 변경하는데, 이 라벨은
    // export에 포함되므로 undo가 반드시 되돌려야 한다(#141 리뷰 P1). 변경 직전 값.
    prevComponents?: Partial<TicketComponents>;
    /** OCR이 직접 필드에 쓴 값 — 되돌리기가 그 뒤 사용자가 고친 필드를 건너뛰는 기준(#807). */
    nextValues: Partial<MovieInfo>;
    /** OCR이 컴포넌트에 쓴 값 — nextValues의 스탬프 라벨·노출 판(#807). */
    nextComponents?: Partial<TicketComponents>;
  }) => void;
  setComponents?: (components: Partial<TicketComponents>) => void;
  /** chain/format 변경 undo 스냅샷용 — 변경 전 컴포넌트 값을 읽는다. */
  currentComponents?: Partial<TicketComponents>;
  ocrEpochRef: { current: number };
  /** 영화 수명 캡처(#793, usePhototicket.captureMovieSelection) — KOBIS 보강은 이 적용기로만 쓴다. */
  captureMovieSelection: () => (info: Partial<MovieInfo>) => boolean;
  /** 초기화 세대 캡처(#806, usePhototicket.captureDraft) — OCR 응답이 초기화 뒤에 오면 버린다. */
  captureDraft: () => () => boolean;
  /** KOBIS 보강이 영화 수명 판정에서 버려졌을 때(#801) — 셸의 useOcrUndo.dropKobisFields. */
  onKobisDiscarded: () => void;
  /** KOBIS 보강이 실제로 쓰였을 때(#807) — 셸의 useOcrUndo.recordKobisApplied. 되돌리기가 그 뒤 사용자가 고친 보강 필드를 건너뛰는 기준. */
  onKobisApplied: (info: Partial<MovieInfo>) => void;
  className?: string;
  /** 이 카드의 업로드 열기를 밖에 내보내는 통로(#826 S2 constraint-17) — 카드는 랜딩 안에 한 벌뿐이라
   * (#614/#624) 정보 모드 '스크린샷으로 자동입력' 버튼과 메뉴 행이 새 카드를 마운트하지 않고 이 함수로 같은
   * 파일 선택을 연다. 인식 중이면 handleClick과 같이 아무 일도 안 한다. */
  openRef?: { current: (() => void) | null };
  /** 파일이 검증을 통과해 인식이 시작되는 순간의 통지 — 응답이 오기 전에 정해져야 하는 것(셸의 "새로 시작" 판정, #826 S2)을
   * 적용 시점이 아니라 시작 시점에 기록하는 자리다. */
  onStart?: () => void;
  /** 인식 진행 여부 통지 — 밖에서 열린 업로드도 '티켓 인식 중…'을 같이 보이게 한다. */
  onBusyChange?: (busy: boolean) => void;
  /** 결과 안내 문구를 밖에서 대신 보여줄 때 넘긴다 — 랜딩이 걷히면 이 카드는 display:none 안이라 자체 토스트가
   * 안 보인다. 넘기면 카드는 자체 토스트를 띄우지 않는다. */
  notify?: (notice: OcrNotice) => void;
  /** KOBIS 무매칭(#445) 안내의 [제목 확인] 버튼이 부른다(#852, 마스터 E-05 → K-01) — 제목 입력을 열 수 있는 셸에서
   * 넘긴다. 안 넘기면 안내 한 줄만 남는다(단독 렌더엔 열 입력이 없다). */
  onNeedManualTitle?: () => void;
}

// aria-label과 보이는 텍스트를 맞춘다(WCAG 2.5.3 Label in Name).
const idleLabel = '티켓 스크린샷으로 자동입력';

export function OcrUploadCard({
  setInfo,
  currentInfo,
  onOcrApply,
  setComponents,
  currentComponents,
  ocrEpochRef,
  captureMovieSelection,
  captureDraft,
  onKobisDiscarded,
  onKobisApplied,
  className = '',
  openRef,
  onBusyChange,
  onStart,
  notify,
  onNeedManualTitle,
}: OcrUploadCardProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  // 랜딩이 빌려준 자리(#826 S5 → S9 constraint-11) — 있으면 안내를 이 카드 아래가 아니라 첨부 시트의 '티켓 스크린샷'
  // 행 상태 줄에 띄우고, 인식 중 여부도 그 행에 알린다. 랜딩 밖(테스트 단독 렌더)에선 null이라 자체 토스트로 남는다.
  const landingSlot = useContext(LandingSlotContext);
  const [isProcessing, setIsProcessing] = useState(false);
  const [toast, setToast] = useState<OcrNotice | null>(null);

  // 언마운트 후 비동기 콜백의 로컬 UI state(toast/isProcessing) 누수 가드. KOBIS 보강의 최신성
  // 판단(setInfo 적용 여부)엔 안 쓴다 — 아래 ocrEpochRef 참고.
  const mountedRef = useRef(true);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // OCR 응답은 업로드한 시점 렌더의 props를 들고 도착한다(#809). 그 사이 랜딩에서 포스터를 확정하면
  // 셸은 문서를 새로 시작하고 랜딩을 걷는데, 옛 onOcrApply는 그걸 모른 채 한 번 더 새로 시작해 포스터를
  // 지우고, 옛 currentInfo는 되돌리기 스냅샷을 옛 문서 기준으로 뜬다. 그래서 적용할 때는 지금 props를 읽는다.
  // 랜딩의 hidden은 unmount가 아니라 display:none이라(Landing.tsx) 걷힌 뒤에도 이 값이 계속 갱신된다.
  const latestRef = useRef({ currentInfo, currentComponents, onOcrApply, notify });
  latestRef.current = { currentInfo, currentComponents, onOcrApply, notify };

  useEffect(() => {
    mountedRef.current = true; // Strict Mode 재마운트 시 true 복구
    return () => {
      mountedRef.current = false;
      clearTimeout(toastTimerRef.current);
    };
  }, []);

  function showToast(msg: string | OcrNotice, durationMs = LANDING_NOTICE_MS) {
    const notice = typeof msg === 'string' ? { message: msg } : msg;
    // 밖에서 보여주는 중이면(랜딩이 걷힌 뒤) 자체 토스트는 display:none 안이라 안 보인다 — 비동기 응답 뒤에도
    // 최신 notify를 읽는다(#809와 같은 이유).
    const outside = latestRef.current.notify;
    if (outside) {
      outside(notice);
      return;
    }
    if (!mountedRef.current) return;
    // 버튼을 누르면 안내는 할 일을 다 했으니 걷는다(랜딩 행 버튼이 이 onClick을 부른다).
    const action = notice.action;
    const onClick = action && (() => {
      setToast(null);
      action.onClick();
    });
    setToast(action && onClick ? { ...notice, action: { ...action, onClick } } : notice);
    clearTimeout(toastTimerRef.current);
    if (!action) toastTimerRef.current = setTimeout(() => setToast(null), durationMs);
  }

  function validateFile(file: File): string | null {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (ext === 'heic' || file.type === 'image/heic' || file.type === 'image/heif') {
      return 'HEIC는 지원하지 않아요';
    }
    if (!ALLOWED_MIME.has(file.type)) {
      return 'PNG, JPG, WebP만 인식할 수 있어요';
    }
    if (file.size > MAX_BYTES) {
      // 다시 시도는 주 CTA 자체라 문구에 다음 행동을 안 싣는다(마스터 L-03, COPY_TONE_GUIDE #826 결정 8).
      return '10MB 이하 이미지만 돼요';
    }
    return null;
  }

  function applyOcr(
    direct: Partial<MovieInfo>,
    title?: string,
    prevComponents?: Partial<TicketComponents>,
    nextComponents?: Partial<TicketComponents>,
  ) {
    const { currentInfo, onOcrApply } = latestRef.current; // #809
    const filled = new Set<OcrDirectField>();
    const toApply: Partial<MovieInfo> = {};
    const prevValues: Partial<MovieInfo> = {};

    for (const key of OCR_DIRECT_FIELDS) {
      if (direct[key] !== undefined) {
        (toApply as Record<string, unknown>)[key] = direct[key];
        (prevValues as Record<string, unknown>)[key] = currentInfo[key];
        filled.add(key);
      }
    }

    // Snapshot KOBIS-injectable fields so undo can revert them too.
    // KOBIS lookup only ever writes these fields (see kobisLookup.ts);
    // store currentInfo[key] verbatim — preserving undefined — so undo
    // restores the exact pre-injection state instead of clobbering with ''.
    if (title) {
      for (const key of OCR_KOBIS_FIELDS) {
        (prevValues as Record<string, unknown>)[key] = currentInfo[key];
      }
    }

    // Surface the undo banner whenever OCR will mutate the form — direct fields
    // applied now, a title that schedules async KOBIS injection, or a chain that
    // set chainLabel/chainVisible on components. With zero direct fields the KOBIS
    // path still needs an undo affordance: keys is an empty Set, but prevValues
    // already carries the KOBIS snapshot (#100). chain-only도 라벨이 export에
    // 반영되므로 undo가 필요하다(#141 리뷰 P1).
    //
    // **필드를 쓰기 전에 부른다**(#727) — 랜딩에서 온 OCR은 "새로 시작"이라 셸이 이 콜백 안에서
    // 문서를 새 문서로 되돌린다(usePhototicket.resetDocument). 뒤에 부르면 그 리셋이 같은 배치의
    // 마지막 setState가 돼 방금 채운 필드를 통째로 지운다. 아래 setInfo/호출부 setComponents는
    // 전부 함수형 갱신이라 리셋 위에 정확히 얹힌다.
    if (filled.size > 0 || title || prevComponents) {
      onOcrApply({ keys: filled, prevValues, prevComponents, nextValues: toApply, nextComponents });
    }

    if (filled.size > 0) {
      setInfo(toApply);
    }

    if (title) {
      // ocrEpochRef는 셸이 소유한다(#388). 여기서 증가시켜 "이 실행이 최신"임을 표시 — 더 새 OCR 실행이나
      // undo(cancel(), useOcrUndo.ts)가 뒤이어 오면 그 증가가 아래 비교를 무효화한다. 인스턴스 로컬
      // mountedRef로 가드하지 않는 이유: 그 기준으로 가드하면 카드가 unmount되는 순간 titleOg·releaseDate가
      // 유실된다(#363/#372와 같은 클래스, claude-review PR #413 P0) — setInfo는 이 인스턴스가 아니라 셸이 쥔
      // photo 상태를 갱신하므로 unmount 이후에도 안전하게 적용할 수 있다. 근거: docs/CONTRIBUTING.md §5.
      //
      // epoch는 OCR 실행끼리·undo와의 순서만 안다. 조회 중에 사용자가 다른 영화를 고르거나 제목을 고치면
      // 늦은 결과가 그 선택을 덮고 선택의 상세 보강까지 취소하므로(#793), 영화 수명도 같이 본다 — 캡처는
      // onOcrApply(랜딩의 문서 리셋) 뒤라야 새 문서 기준이 된다.
      const epoch = ++ocrEpochRef.current;
      const applyKobis = captureMovieSelection();
      triggerKobisLookup(title).then((found) => {
        if (epoch !== ocrEpochRef.current) return;
        // 제목은 이 보강이 처음 쓰므로 지금 문서의 영화가 곧 이전 영화다(#871).
        const kobisInfo = clearPreviousMovie(found, latestRef.current.currentInfo, currentInfo);
        // 버려진 보강은 스냅샷의 KOBIS 키도 거둔다(#801) — 안 그러면 되돌리기가 OCR이 쓰지도 않은
        // 사용자 선택을 OCR 전 값으로 되돌린다. epoch 비교 뒤라 새 실행·undo의 스냅샷은 안 건드린다.
        if (!applyKobis(kobisInfo)) {
          onKobisDiscarded();
          return;
        }
        onKobisApplied(kobisInfo);
        // 제목 입력을 저절로 열지 않고 [무슨 일] 한 줄 + 그 자리 [제목 확인]으로 묻는다(#852, 마스터 E-05).
        if (!kobisInfo[KOBIS_MATCH_FIELD]) {
          showToast({
            message: '영화 정보를 찾지 못했어요',
            action: onNeedManualTitle ? { label: '제목 확인', onClick: onNeedManualTitle } : undefined,
          });
        }
      });
    }

    if (filled.size === 0 && !title && !prevComponents) {
      showToast('인식된 정보가 없어요. 직접 입력해 주세요.');
    } else if (filled.size === 0 && title) {
      showToast({ message: '영화 정보 검색 중…', progress: true });
    }
  }

  async function processFile(file: File) {
    onStart?.();
    // 새 인식이 시작되면 옛 안내는 끝난다 — 버튼 달린 안내(#852)는 타이머가 없어 안 걷으면 시트 행에 지난 [제목 확인]이 남는다.
    clearTimeout(toastTimerRef.current);
    setToast(null);
    setIsProcessing(true);

    try {
      // 인식 중에 초기화하면 응답은 옛 문서의 것이라 통째로 버린다(#806) — 안 버리면 옛 티켓 값이 새 문서에
      // 쓰이고 되돌리기 배너까지 뜬다. 실패 안내도 옛 문서의 것이라 같이 버린다. 랜딩의 새로 시작은 안 본다
      // (usePhototicket.captureDraft 주석).
      const sameDraft = captureDraft();
      const result = await runOcr(file);
      if (!sameDraft()) return;

      // shared 윈도우 소진(#635 c2) — "인식된 정보가 없어요"와 원인이 다르므로 갈라 안내하고,
      // 아래 필드 적용 로직(전부 빈 결과이므로 어차피 no-op)은 타지 않는다. 이탈 경로는 이 토스트가
      // 아니라 랜딩의 '직접 입력' 버튼(#826 S9)이 상시 담당한다.
      if (result.rateLimited) {
        showToast('지금 요청이 많아요. 잠시 후 다시 시도하거나 직접 입력해 주세요.');
        return;
      }
      if (result.failed) {
        showToast('인식에 실패했어요');
        return;
      }

      // 텍스트 라벨을 바로 채워 로고 없이도 체인/포맷이 표시되게 한다(#141 (7)·#348). 이미지를
      // 올리면 ChainStamp/FormatStamp가 이미지를 우선하므로 라벨은 자동으로 가려진다.
      // 변경 전 값을 스냅샷해 undo가 라벨/노출을 정확히 되돌리게 한다(#141 리뷰 P1).
      const { currentComponents } = latestRef.current; // #809
      const prev: Partial<TicketComponents> = {};
      const next: Partial<TicketComponents> = {};
      const labels: string[] = [];

      if (result.chain) {
        const label = chainLabelFor(result.chain);
        prev.chainVisible = currentComponents?.chainVisible;
        prev.chainLabel = currentComponents?.chainLabel;
        next.chainVisible = true;
        next.chainLabel = label;
        labels.push(label);
      }
      // chain과 달리 매핑 테이블이 없다 — 서버가 이미 표준 토큰(IMAX/4DX/LASER…)으로 준다.
      // 다만 format은 자유 문자열이라 chain의 enum 같은 길이 보장이 없어서, 수동 입력과 같은
      // 상한으로 자른다 — TextStamp는 nowrap에 축소 로직이 없어 긴 라벨이 레이아웃을 민다.
      const format = result.format?.trim().slice(0, STAMP_LABEL_MAX);
      if (format) {
        prev.formatVisible = currentComponents?.formatVisible;
        prev.formatLabel = currentComponents?.formatLabel;
        next.formatVisible = true;
        next.formatLabel = format;
        labels.push(format);
      }

      let prevComponents: Partial<TicketComponents> | undefined;
      if (labels.length > 0 && setComponents) {
        prevComponents = prev;
      }

      const direct: Partial<MovieInfo> = {};
      for (const key of OCR_DIRECT_FIELDS) {
        if (result[key] !== undefined) {
          (direct as Record<string, unknown>)[key] = result[key];
        }
      }

      applyOcr(direct, result.title, prevComponents, prevComponents ? next : undefined);
      // applyOcr 뒤다(#727) — 그 안의 onOcrApply가 셸의 문서 리셋을 부르므로, 컴포넌트 패치도
      // 리셋 **뒤에** 큐에 들어가야 살아남는다(위 applyOcr 주석과 같은 이유).
      if (prevComponents && setComponents) setComponents(next);
    } catch (err) {
      // 예기치 않은 적용 오류도 기존 로컬 안내 위치를 유지한다(#645 C2).
      console.error('[ocr]', err);
      showToast('인식에 실패했어요');
    } finally {
      if (mountedRef.current) setIsProcessing(false);
    }
  }

  async function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    const err = validateFile(file);
    if (err) {
      showToast(err);
      return;
    }

    await processFile(file);
  }

  function handleClick() {
    if (!isProcessing) {
      inputRef.current?.click();
    }
  }

  // 밖의 진입점(정보 모드 버튼 · 메뉴 행)이 같은 파일 선택을 연다 — 매 렌더 최신 isProcessing을 닫는다.
  if (openRef) openRef.current = handleClick;
  useEffect(() => {
    onBusyChange?.(isProcessing);
  }, [isProcessing, onBusyChange]);
  // 안내를 랜딩 자리에 싣는다 — 수명(3000ms, 버튼이 달리면 무기한)은 이 카드의 toast 타이머가 쥐고 랜딩은 보여주기만 한다.
  useEffect(() => {
    landingSlot?.setNotice(toast);
  }, [toast, landingSlot]);

  const prefersReducedMotion = useMatchMedia('(prefers-reduced-motion: reduce)');

  return (
    <div className={`relative ${className}`}>
      {/* 보이는 트리거(자체 버튼 · 첨부 시트 행)가 따로 있어 tabIndex -1로 보이지 않는 탭 스톱을 없앤다(#826).
          aria-hidden은 여전히 금지 — 접근 이름은 테스트·SR이 쓴다. */}
      <input
        ref={inputRef}
        type="file"
        tabIndex={-1}
        accept="image/*"
        aria-label={idleLabel}
        className="sr-only"
        onChange={handleChange}
      />

      {/* OCR이 주 CTA다(#635, #142 위계 반전 — 포스터 CTA가 이제 보조). PrimaryCta와 같은
          시각 언어(accent 채움 + 스프로킷 로딩)를 여기서 직접 낸다 — isProcessing/파일 input을
          OcrUploadCard가 쥐고 있어 별도 컴포넌트로 쪼개면 상태를 다시 끌어올려야 한다. */}
      {/* 랜딩 안에서는 보이는 버튼을 그리지 않는다(S9 constraint-8) — 랜딩의 주 버튼이 첨부 시트를 열고, 시트의
          '티켓 스크린샷' 행이 openRef로 이 입력을 연다. 단독 렌더(랜딩 밖)에서만 자체 버튼이 선다. */}
      {!landingSlot && (
      <button
        type="button"
        onClick={handleClick}
        disabled={isProcessing}
        aria-busy={isProcessing}
        aria-label={idleLabel}
        data-touch="44"
        className={cn(
          pressableVariants({ transition: 'cta' }),
          'w-full min-h-touch rounded-field-sm flex items-center justify-center gap-2 border text-body',
          // 인식 중엔 채움을 걷고 보조 모양이 된다(마스터 .c-btn.pri[aria-disabled], L-03 로딩) — 흐린 붉은 채움은
          // 아직 누를 수 있는 주 행동처럼 읽힌다.
          isProcessing
            ? 'cursor-default border-hair-strong bg-transparent font-medium text-ink-2'
            : 'cursor-pointer border-transparent bg-accent font-semibold text-accent-ink hover:bg-accent-hover',
        )}
      >
        {isProcessing ? (
          <span aria-hidden="true" className={prefersReducedMotion ? '' : 'animate-sprocket-spin'}>
            <Sprocket size={16} />
          </span>
        ) : (
          <ScanIcon size={16} />
        )}
        <span>{isProcessing ? '티켓 인식 중…' : idleLabel}</span>
      </button>
      )}

      {toast && !landingSlot && (
        <div className="absolute top-full left-0 mt-2 max-w-[260px] bg-ink text-s2 text-caption font-medium px-3 py-1.5 rounded-chip shadow-lg animate-fade-in z-10">
          {/* 단독 렌더(랜딩 · 셸 밖) 전용 — 버튼은 실제 자리(셸 토스트 · 시트 행)만 그린다. */}
          {toast.message}
        </div>
      )}

      {/* 토스트 announce — 라이브리전은 콘텐츠 변경 전부터 DOM에 있어야 SR이 잡으므로(토스트와
          동시 삽입되면 무시됨, #199 리뷰 P1) 항상 마운트하고 텍스트만 바꾼다. 시각 토스트와 분리. */}
      <div role="status" aria-live="polite" className="sr-only">
        {toast?.message ?? ''}
      </div>
    </div>
  );
}
