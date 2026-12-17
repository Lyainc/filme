import type { ReactNode } from 'react';
import { cn } from '@/utils/cn';
import { pressableVariants } from '@/components/ui/variants';
import { LandingSheetFrame } from './LandingSheetFrame';
import type { NoticeAction } from './OcrUploadCard';

export type AttachScreenshotState =
  | { kind: 'empty' }
  | { kind: 'busy' }
  | { kind: 'done' }
  /** 실패가 아닌 진행 안내(#852 '영화 정보 검색 중…') — 보조색. */
  | { kind: 'info'; message: string }
  /** action은 실패 문구의 그 자리 버튼(#852 [제목 확인]) — 행 자체가 버튼이라 행 안에 못 넣고 행 바로 아래에 선다. */
  | { kind: 'error'; message: string; action?: NoticeAction };

const THUMB = 'grid h-[54px] w-9 shrink-0 place-items-center overflow-hidden rounded-[3px] border border-hair-strong text-ink-3';

function Row({
  testId,
  title,
  onClick,
  thumb,
  children,
}: {
  testId: string;
  title: string;
  onClick: () => void;
  thumb: ReactNode;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className={cn(
        pressableVariants({ transition: 'cta' }),
        'flex min-h-[64px] w-full items-center gap-3 rounded-ctl border border-hair-strong bg-transparent px-3 py-2 text-left text-ink',
      )}
    >
      {thumb}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-[15px] font-semibold leading-[22px]">{title}</span>
        {children}
      </span>
    </button>
  );
}

/**
 * 랜딩 첨부 시트(#826 S9 constraint-8, D25-12) — 티켓 스크린샷 · 포스터를 한 시트에서 넣고 '만들기'로 시작한다.
 * 열림 · 닫힘은 셸이 쥔다(컨트롤드). 화면을 어둡게 덮지 않는다 — 뒤의 큰 티켓이 실시간으로 차오르는 걸 보여야 해서다.
 * 시트 밖 탭은 투명 캐처가 받아 닫는다. 포커스 복귀(주 버튼)는 시트를 연 Landing이 맡는다.
 */
export function LandingAttachSheet({
  screenshot,
  posterThumb,
  canMake,
  onPickScreenshot,
  onPickPoster,
  onMake,
  onClose,
}: {
  screenshot: AttachScreenshotState;
  posterThumb: string | null;
  canMake: boolean;
  onPickScreenshot: () => void;
  onPickPoster: () => void;
  onMake: () => void;
  onClose: () => void;
}) {
  return (
    <LandingSheetFrame
      title="티켓과 포스터"
      testId="landing-attach-sheet"
      catcherTestId="landing-sheet-catcher"
      catcherClassName="z-[4]"
      className="relative z-[5] shrink-0 gap-2"
      style={{ paddingBottom: 'calc(16px + env(safe-area-inset-bottom, 0px))' }}
      focusFirstContent
      onClose={onClose}
    >
      <div className="flex flex-col gap-2">
        <Row
          testId="landing-sheet-screenshot"
          title="티켓 스크린샷"
          onClick={onPickScreenshot}
          thumb={
            <span aria-hidden="true" className={THUMB}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 12h8" />
              </svg>
            </span>
          }
        >
          {screenshot.kind === 'empty' && (
            <span className="text-caption leading-4 text-ink-2">영화와 관람 정보를 자동 입력해요</span>
          )}
          {screenshot.kind === 'busy' && (
            <span className="flex items-center gap-1.5 text-caption leading-4 text-ink-2">
              <span aria-hidden="true" className="h-3 w-3 animate-sprocket-spin rounded-[6px] border-2 border-hair-strong border-t-ink motion-reduce:animate-none" />
              인식 중
            </span>
          )}
          {screenshot.kind === 'done' && (
            <span className="text-caption leading-4 text-ink-2">인식했어요</span>
          )}
          {screenshot.kind === 'info' && (
            <span data-testid="landing-sheet-screenshot-info" className="break-keep text-caption leading-4 text-ink-2">
              {screenshot.message}
            </span>
          )}
          {screenshot.kind === 'error' && (
            <span data-testid="landing-sheet-screenshot-error" className="break-keep text-caption leading-4 text-warn">
              {screenshot.message}
            </span>
          )}
        </Row>
        {screenshot.kind === 'error' && screenshot.action && (
          <button
            type="button"
            data-testid="landing-sheet-screenshot-action"
            onClick={screenshot.action.onClick}
            className={cn(
              pressableVariants(),
              'min-h-touch self-end px-2 text-caption font-medium text-ink underline underline-offset-2',
            )}
          >
            {screenshot.action.label}
          </button>
        )}
        <Row
          testId="landing-sheet-poster"
          title="포스터"
          onClick={onPickPoster}
          thumb={
            <span className={THUMB}>
              {posterThumb ? (
                <img data-testid="landing-sheet-poster-thumb" src={posterThumb} alt="" className="h-full w-full object-cover" />
              ) : (
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="4" y="4" width="16" height="16" rx="2" />
                  <circle cx="9" cy="9" r="1.6" />
                  <path d="M20 15l-4.5-4.5L6 20" />
                </svg>
              )}
            </span>
          }
        >
          {!posterThumb && <span className="text-caption leading-4 text-ink-2">포스터만으로도 시작할 수 있어요</span>}
        </Row>
      </div>

      <button
        type="button"
        data-testid="landing-sheet-make"
        aria-disabled={canMake ? undefined : 'true'}
        onClick={() => {
          if (canMake) onMake();
        }}
        className={cn(
          pressableVariants({ transition: 'cta' }),
          'min-h-[48px] w-full rounded-ctl border text-body',
          canMake
            ? 'cursor-pointer border-transparent bg-accent font-semibold text-accent-ink hover:bg-accent-hover'
            : 'cursor-default border-hair-strong bg-transparent font-medium text-ink-2',
        )}
      >
        만들기
      </button>
    </LandingSheetFrame>
  );
}
