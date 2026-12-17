import { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import TicketRenderer from '@/components/TicketRenderer';
import { getLayout } from '@/utils/layouts';
import { useResultCapture } from '@/hooks/useResultCapture';
import { useResultSave } from '@/hooks/useResultSave';
import { useResultLink } from '@/hooks/useResultLink';
import { DEFAULT_TICKET_TTL_DAYS, UNOFFICIAL_TICKET_NOTICE } from '@/utils/ticketCleanup';
import { cn } from '@/utils/cn';
import { pressableVariants } from '@/components/ui/variants';
import { PreviewFilmCell } from './PreviewFilmCell';
import type { MovieInfo, TicketComponents, TicketField } from '@/types';

// 결과 화면 경고는 한 번에 하나다(#826 S7 constraint-6). 다시 시도는 그 버튼 자체라 경고 안에 버튼이 없다.
type ResultAlert = 'save' | 'link' | null;

const ALERT_COPY: Record<'save' | 'link', string> = {
  save: '저장하지 못했어요',
  link: '링크를 만들지 못했어요',
};

/** 고지 블록 높이 — 만료 한 줄 + 고지 두 줄(16px 줄높이). ResultStage의 세로 예산이 이 값을 뺀다. */
export const RESULT_NOTICE_BLOCK_PX = 48;

// 세 버튼 공통 — 아이콘 간격 4 · 좌우 여백 8로 줄여야 320px 프레임에서도 라벨이 한 줄에 든다(라벨 실측 폭
// 64 · 52 · 24px, 14px 본문). 줄바꿈 대신 칸 안에서 잘리게 nowrap을 건다.
const ACTION_BUTTON = 'flex min-h-touch items-center justify-center gap-1 whitespace-nowrap rounded-field-sm px-2 text-body transition-colors disabled:cursor-not-allowed';
// 보조 버튼([링크 복사] · [공유]) 공통 모양.
const SECONDARY_BUTTON = cn(ACTION_BUTTON, 'border border-hair bg-s2 font-medium text-ink disabled:text-ink-3');

const RESULT_NOTICE_SAVED = '저장했어요';
const RESULT_NOTICE_COPIED = '링크를 복사했어요';

/** 결과 화면 티켓의 입력 — 보이는 hero(ResultStage)와 캡처 원본(ResultPanel)이 같은 값을 받는다(#768, #826 리뷰 C2). */
export interface ResultTicketInput {
  croppedImageUrl: string | null;
  movieInfo: MovieInfo;
  components: TicketComponents;
  fieldVisibility: Record<TicketField, boolean>;
}

/** 결과 화면 티켓 — 빈 항목 표시(ghost)는 늘 꺼진다. hero와 저장본이 이 한 곳에서 나와야 저장물 = 보이는 티켓이다(#768). */
export const ResultTicket = forwardRef<HTMLDivElement, ResultTicketInput>(function ResultTicket(props, ref) {
  return <TicketRenderer ref={ref} {...props} ghost={false} />;
});

interface ResultPanelProps extends ResultTicketInput {
  /**
   * 성공 통보('저장했어요' · '링크를 복사했어요')를 결과 화면 위쪽 통보 영역으로 올린다(#826 S7
   * constraint-17). 통보 영역은 ResultStage가 쥔다 — 결과 화면에선 편집 셸이 hidden이라 셸의 토스트 ·
   * ErrorToastHost가 보이지 않고, 이 패널은 showError를 부르지 않는다.
   */
  onNotice?: (message: string) => void;
}

/**
 * 결과 화면의 조작 블록(#826 S7, 마스터 R-01~R-03 · D11 A) — 화면 밖 캡처 대상 + [이미지 저장] [링크 복사] [공유] 한 줄 +
 * 비공식 고지. 경고 상자와 대체 링크 칸은 버튼 줄 위에 겹쳐 떠서 티켓 크기를 바꾸지 않는다(constraint-19).
 *
 * 동작은 훅이 쥔다: 캡처 줄 · 미리 캡처 · 세대(`useResultCapture`), 파일 저장(`useResultSave`), 링크 · 공유
 * (`useResultLink`, 공유 의도일 때만 발급 #194). 이 컴포넌트는 경고 하나와 표시만 맡는다.
 */
export function ResultPanel({
  croppedImageUrl,
  movieInfo,
  components,
  fieldVisibility,
  onNotice,
}: ResultPanelProps) {
  // 캡처 원본 — 여기 달린 TicketRenderer의 (스케일 전) 내부 DOM이 내보내기 대상이다.
  const ticketRef = useRef<HTMLDivElement>(null);
  const linkInputRef = useRef<HTMLInputElement>(null);
  const [alert, setAlert] = useState<ResultAlert>(null);

  const layout = getLayout(components.layout);
  const saveTitle = movieInfo.title || 'untitled';
  const saveOptions = useMemo(
    () => ({ filename: `phototicket_${layout.id}_${saveTitle}.jpg`, width: layout.width, height: layout.height }),
    [layout.id, layout.width, layout.height, saveTitle],
  );

  // 캡처 줄 · 미리 캡처 · 세대는 저장과 링크가 같이 쓴다(#167, #858). 입력 변경 · 떠남이면 진행 중 조작이 부수효과 전에 멈춘다.
  const capture = useResultCapture(ticketRef, { croppedImageUrl, movieInfo, components, fieldVisibility }, saveOptions);
  const { saveState, handleSave, resetSave } = useResultSave({
    capture,
    options: saveOptions,
    shareTitle: saveTitle,
    onSaved: useCallback(() => onNotice?.(RESULT_NOTICE_SAVED), [onNotice]),
    onFailed: useCallback((failed: boolean) => setAlert(failed ? 'save' : null), []),
  });
  const { permalink, permaLoading, fallbackNonce, copyLink, handleLink, handleShare, resetLink } = useResultLink({
    capture,
    movieInfo,
    layout,
    onCopied: useCallback(() => onNotice?.(RESULT_NOTICE_COPIED), [onNotice]),
    onFailed: useCallback((failed: boolean) => setAlert(failed ? 'link' : null), []),
  });
  const showFallback = fallbackNonce > 0 && permalink !== null;

  // 캡처/발급 진행 중 = 다른 액션 비활성(PR #168 리뷰 P1, #167 가드가 만든 edge case).
  const isBusy = saveState === 'loading' || permaLoading;

  // 대체 칸은 마운트 뒤에 포커스 · 전체 선택을 건다(constraint-18) — 마운트 전 ref에 select()를 부르면 no-op이다.
  useEffect(() => {
    if (fallbackNonce === 0) return;
    const input = linkInputRef.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(0, input.value.length);
  }, [fallbackNonce]);

  // 티켓 내용이 바뀌면 기존 링크는 옛 스냅샷이고 진행 중 조작은 옛 세대라 조용히 멈춘다 — 표시만 처음으로 되돌린다.
  useEffect(() => {
    resetSave();
    resetLink();
  }, [croppedImageUrl, movieInfo, components, fieldVisibility, resetSave, resetLink]);

  return (
    <div>
      {/* 캡처 대상 — DOM에 두되 화면 밖으로 뺀다. display:none이면 html-to-image가 레이아웃을 못 잡는다.
          보이는 hero(ResultStage)와 같은 props · ghost={false}여야 저장물 = 보이는 티켓이다(#768, 요구 6). */}
      <div style={{ position: 'fixed', left: -99999, top: 0, width: layout.width }} aria-hidden>
        <PreviewFilmCell saving={saveState === 'loading'} promoted>
          <ResultTicket
            ref={ticketRef}
            croppedImageUrl={croppedImageUrl}
            movieInfo={movieInfo}
            components={components}
            fieldVisibility={fieldVisibility}
          />
        </PreviewFilmCell>
      </div>

      <div className="relative">
        {/* 경고 · 대체 칸은 버튼 줄 위에 겹쳐 뜬다(constraint-19) — 세로 예산 밖이라 티켓 크기가 안 튄다. */}
        {(alert || showFallback) && (
          <div className="absolute inset-x-0 bottom-full z-10 mb-2 flex flex-col gap-2">
            {showFallback && permalink && (
              <div
                data-testid="result-link-fallback"
                className="flex items-stretch gap-2 rounded-field-sm border border-hair bg-s2 p-2"
                style={{ boxShadow: 'var(--shadow-pop)' }}
              >
                <input
                  ref={linkInputRef}
                  type="text"
                  readOnly
                  value={permalink}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label="공유 링크"
                  className="min-w-0 flex-1 rounded-field-sm border border-hair bg-s1 px-3 text-[16px] text-ink outline-none focus-visible:border-accent"
                />
                <button
                  type="button"
                  onClick={() => void copyLink(permalink)}
                  className={cn(pressableVariants(), 'inline-flex min-h-touch shrink-0 items-center justify-center rounded-field-sm border border-hair bg-s1 px-3.5 text-body font-medium text-ink')}
                >
                  복사
                </button>
              </div>
            )}
            {alert && (
              <p
                role="alert"
                data-testid="result-alert"
                className="rounded-field-sm border border-warn bg-s2 px-3 py-2.5 text-body text-warn"
                style={{ boxShadow: 'var(--shadow-pop)' }}
              >
                {ALERT_COPY[alert]}
              </p>
            )}
          </div>
        )}

        {/* minmax(0, …) — fr의 최소가 내용 폭(auto)이면 진행 중 라벨이 링크 칸을 96→130px로 밀어 세 버튼 폭이 바뀌었다
            (#826 리뷰 02 실측, 375·393 모두). 칸 폭은 상태와 무관하게 고정이다. 비율은 라벨 길이를 따른다 — 320px
            프레임(버튼 줄 288)에서 108 · 95 · 69px로 각 버튼 필요 폭(100 · 88 · 60)을 넘는다. */}
        <div data-testid="result-actions" className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1.1fr)_minmax(0,0.8fr)] gap-2">
          <button
            type="button"
            data-testid="result-save"
            onClick={handleSave}
            disabled={permaLoading}
            aria-busy={saveState === 'loading' || undefined}
            className={cn(pressableVariants(), ACTION_BUTTON, 'bg-accent font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-50')}
          >
            {saveState === 'loading' ? <Spinner /> : saveState === 'success' ? <CheckIcon /> : <DownloadIcon />}
            <span className="truncate">이미지 저장</span>
          </button>
          <button
            type="button"
            data-testid="result-link"
            onClick={handleLink}
            disabled={isBusy}
            aria-busy={permaLoading || undefined}
            className={cn(pressableVariants(), SECONDARY_BUTTON)}
          >
            {permaLoading ? <Spinner /> : <LinkIcon />}
            {/* 보이는 라벨은 고정이고 진행은 스피너가 말한다 — 진행 문구는 고정 칸에 안 들어가 잘린다.
                접근명에는 진행 상태를 남긴다(aria-busy와 함께). */}
            <span className="truncate">링크 복사{permaLoading && <span className="sr-only"> 중…</span>}</span>
          </button>
          <button
            type="button"
            data-testid="result-share"
            onClick={handleShare}
            disabled={isBusy}
            // 보이는 '공유'는 링크를 보내는 동작이라 접근명에서 대상을 밝힌다 — 보이는 글자를 포함한다(label-in-name).
            aria-label="링크 공유"
            className={cn(pressableVariants(), SECONDARY_BUTTON)}
          >
            <ShareIcon />
            <span className="truncate">공유</span>
          </button>
        </div>

        {/* 고지 자리는 만료 줄까지 미리 잡아 둔다 — 링크를 만든 뒤 만료 문장이 붙어도 티켓 크기가 안 바뀐다
            (constraint-4). 만료 일 수는 cleanup과 같은 단일 출처(DEFAULT_TICKET_TTL_DAYS, #179). */}
        <div
          className="mt-2 flex flex-col justify-end text-center text-micro text-ink-2"
          style={{ height: RESULT_NOTICE_BLOCK_PX, lineHeight: '16px' }}
        >
          {permalink && (
            <p data-testid="result-expiry" className="break-keep">
              이 링크는 {DEFAULT_TICKET_TTL_DAYS}일 후 만료돼요.
            </p>
          )}
          <p data-testid="result-notice" className="break-keep">
            {UNOFFICIAL_TICKET_NOTICE}
          </p>
        </div>
      </div>
    </div>
  );
}



// 스피너 · 체크는 PreviewFilmCell · PrimaryCta에도 있지만 그 둘은 이 변경의 범위(#826 S7 constraint-3) 밖이라 여기 둔다.
function Spinner() {
  return (
    <svg className="animate-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg data-testid="result-save-check" width="16" height="16" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
      <path d="M10.28 2.28 4.75 7.81 1.72 4.78.28 6.22l4.47 4.47 7-7-1.47-1.41z" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
    </svg>
  );
}


function LinkIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <path d="m8.59 13.51 6.83 3.98M15.41 6.51 8.59 10.49" />
    </svg>
  );
}
