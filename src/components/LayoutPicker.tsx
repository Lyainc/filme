import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { LAYOUTS } from '@/utils/layouts';
import type { LayoutId } from '@/types';
import { cn } from '@/utils/cn';
// 무드 실루엣을 흉내 내는 자리라 색은 무드와 같은 토큰을 쓴다 — 리터럴로 두면 무드 색을
// 고칠 때 썸네일만 조용히 옛 색으로 남는다(#524).
import { CRITERION_PAPER, CRITERION_YELLOW, FILM_BASE } from './moods/_shared';
import { handleRadioGroupKeyDown } from '@/utils/radioGroupKeyboard';
import {
  RAIL_CHIP_SELECTED_RING,
  RAIL_CHIP_SELECTED_SCALE,
  RAIL_CHIP_TOUCH,
  pressableVariants,
} from '@/components/ui/variants';

interface LayoutPickerProps {
  value: LayoutId;
  onChange: (id: LayoutId) => void;
}

// 필름 퍼포레이션 점열 한 줄(#676) — 위치와 반복축만 갈라 35mm(세로 줄)·35mm Wide(가로 줄)가
// 공유한다. 점 색은 CRITERION_PAPER(거의 흰색)로 고정 — 어두운 필름 레일 위에 뚫린 구멍으로
// 빛이 새어 나오는 것처럼 보이게 하는 게 목적이라 무드 색과 무관하게 항상 같다.
function perfDots(position: string, repeat: 'repeat-x' | 'repeat-y') {
  return `repeating-radial-gradient(circle at 3px 3px, ${CRITERION_PAPER} 0 1.2px, transparent 1.2px 100%) ${position} / 7px 7px ${repeat}`;
}

// 무드 칩 배경(#367 → #676) — 티켓 미니어처 대신 무드의 핵심 색면 2~3개만 남긴 추상 칩에,
// 색만으로 안 갈리던 쌍(35mm↔35mm Wide, editorial↔stub)에 한해 구조 표식을 얹는다(#676).
// 무드가 색 토큰을 내보내면 그걸 쓰고(파일 상단 import 주석), 없으면 리터럴로 근사한다.
export const MOOD_CHIP_BG: Record<LayoutId, string> = {
  minimal: 'linear-gradient(180deg, #b9b3a8 0%, #b9b3a8 62%, #17150f 62%)',
  // v5 Revue 재설계(#524): 어두운 좌우 분할이 아니라 **흰 종이 + 옐로 룰 + 가운데 도판**이 실루엣이다.
  criterion: `linear-gradient(#23201c, #23201c) 50% 42% / 52% 49% no-repeat, linear-gradient(180deg, ${CRITERION_PAPER} 0 13%, ${CRITERION_YELLOW} 13% 17%, ${CRITERION_PAPER} 17%)`,
  // v5 재설계(#524) + #676 퍼포레이션: 35mm은 **세로 레일**(좌우 어두운 띠 + 가운데 포스터 컷)에
  // 좌우 가장자리를 따라 세로로 도는 퍼포레이션 점열을 얹는다 — 35mm Wide와 색 구성이 가장
  // 비슷했던 쌍이라, 점열의 방향(세로 vs 가로)이 둘을 가르는 1차 단서가 되게 한다.
  '35mm': `${perfDots('left 4px top 3px', 'repeat-y')}, ${perfDots('right 4px top 3px', 'repeat-y')}, linear-gradient(90deg, ${FILM_BASE} 0 21%, #8a8175 21% 79%, ${FILM_BASE} 79%)`,
  // 색 구성은 그대로(좌우 두 갈래 + 얇은 레드 룰) — stub이 노치를 얻어 갈라진 뒤로는 editorial과
  // 더는 안 겹친다(아래 stub 주석).
  editorial: 'linear-gradient(90deg, #6e675e 0 40%, #A8312A 40% 44%, #f4ede0 44%)',
  // #676: editorial과 "두 갈래 + 얇은 색 룰"이라는 같은 문법을 공유해 색만으로 갈리던 쌍이라,
  // 티켓 스텁 특유의 절취선 펀치를 상단 가장자리에 실제로 파낸 노치로 얹는다. var(--pr-stage)로 채워
  // 뒤 배경과 합성되므로 테마가 바뀌어도 "구멍"처럼 보인다.
  stub: `radial-gradient(circle 3px at 50% 0%, var(--pr-stage) 99%, transparent 100%), linear-gradient(180deg, #8a8175 0 41.7%, #c9baf7 41.7% 46%, #f2ede2 46%)`,
  // 35mm과 같은 퍼포레이션 문법이지만 가로 필름이라 위아래 가장자리를 따라 가로로 돈다 —
  // 점열 방향이 35mm(세로)와 정반대라 그 자체로 "같은 필름 계열, 다른 판형"을 지시한다.
  '35mm-landscape':
    `${perfDots('top 3px left 4px', 'repeat-x')}, ${perfDots('bottom 3px left 4px', 'repeat-x')}, linear-gradient(180deg, ${FILM_BASE} 0 18%, rgba(0,0,0,0) 18% 82%, ${FILM_BASE} 82%), linear-gradient(90deg, ${FILM_BASE} 0 5%, #8a8175 5% 66%, #14120f 66% 95%, ${FILM_BASE} 95%)`,
};

// 모바일 무드 스트립(#262 갭2, #212 섹션 D) — 가로 scroll-snap. 데스크톱 캐러셀(LayoutPicker)은
// #607에서 마지막 소비자(DesktopDesignPanel)가 사라지며 #620에서 THUMBNAIL_RENDERERS와 함께
// 삭제됐다 — 셸이 하나로 통합돼(#603→#607, docs/CONTRIBUTING.md §4 "데스크톱/모바일 셸 이원화 삭제") 데스크톱도 이 스트립을 쓴다.
// #367에서 rail 상세패널 공통 문법(46px 칩 + 이중 링 + 하단 라벨, ColorPicker·TexturePicker와
// 동일)으로 축소 — 캡션·카드 프레임 제거로 패널이 낮아져 fit 스테이지(#370)의 티켓이 커진다.
// 가장자리 페이드 폭과, 선택·포커스 칩을 드러낼 때 남기는 안쪽 여백(#826). 여백은 페이드 + 선택 링
// (2px 배경 + 2px accent + scale 1.05 오버슈트 ≈ 5.15px)·전역 :focus-visible(3px + offset 2px)을
// 덮는다 — 칩을 가장자리에 딱 붙이면 링이 페이드에 먹히거나 스크롤 박스에 잘린다.
// 같은 값을 스트립 scroll-padding에도 건다 — snap-start가 드러낸 칩을 가장자리로 되당기지 않게.
const EDGE_FADE_PX = 12;
const REVEAL_MARGIN_PX = 20;

/** 넘치는 쪽 가장자리에만 페이드를 거는 mask. 넘치지 않으면 mask 없음. */
function edgeFadeMask(start: boolean, end: boolean): string | undefined {
  if (!start && !end) return undefined;
  const left = start ? `transparent 0, #000 ${EDGE_FADE_PX}px` : '#000 0';
  const right = end ? `#000 calc(100% - ${EDGE_FADE_PX}px), transparent 100%` : '#000 100%';
  return `linear-gradient(to right, ${left}, ${right})`;
}

export const LayoutStrip = memo(function LayoutStrip({ value, onChange }: LayoutPickerProps) {
  const stripRef = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState({ start: false, end: false });

  const measureOverflow = useCallback(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const start = strip.scrollLeft > 1;
    const end = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1;
    setOverflow((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, []);

  // 칩을 스트립 안으로 드러낸다 — **가로 scrollLeft만** 움직인다(TexturePicker #563과 같은 이유:
  // scrollIntoView는 도크의 세로 스크롤 조상까지 끌어당긴다). 판정은 inline:'nearest' + 여백.
  const reveal = useCallback((chip: HTMLElement, smooth: boolean) => {
    const strip = stripRef.current;
    if (!strip) return;
    const c = chip.getBoundingClientRect();
    const s = strip.getBoundingClientRect();
    let delta = 0;
    if (c.left - REVEAL_MARGIN_PX < s.left) delta = c.left - REVEAL_MARGIN_PX - s.left;
    else if (c.right + REVEAL_MARGIN_PX > s.right) delta = c.right + REVEAL_MARGIN_PX - s.right;
    if (delta === 0) return;
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const left = strip.scrollLeft + delta;
    if (smooth && !reduce && typeof strip.scrollTo === 'function') strip.scrollTo({ left, behavior: 'smooth' });
    else strip.scrollLeft = left;
  }, []);

  // 선택 칩 노출(#826): 첫 마운트(복원된 draft·도크 재진입)는 즉시, 이후 선택 변경(클릭·방향키)은 부드럽게.
  // 375/393 폭에서 마지막 무드가 선택된 채 열리면 칩이 23.48/5.48px 잘려 있었다.
  const mountedRef = useRef(false);
  const revealChecked = useCallback(
    (smooth: boolean) => {
      const strip = stripRef.current;
      // 숨은 채(랜딩 아래 · display:none 패널) 마운트되면 폭이 0이라 잴 수 없다 — 보일 때 아래 ResizeObserver가 다시 부른다.
      if (!strip || strip.clientWidth === 0) return;
      const chip = strip.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
      if (chip) reveal(chip, smooth);
    },
    [reveal],
  );
  useEffect(() => {
    revealChecked(mountedRef.current);
    mountedRef.current = true;
    measureOverflow();
  }, [value, revealChecked, measureOverflow]);

  // 폭이 바뀌면(숨김 → 보임, 프레임 폭 변경) 선택 칩을 즉시 다시 드러내고 페이드를 다시 잰다.
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip || typeof ResizeObserver === 'undefined') return;
    let lastWidth = strip.clientWidth;
    const ro = new ResizeObserver(() => {
      if (strip.clientWidth !== lastWidth) {
        lastWidth = strip.clientWidth;
        revealChecked(false);
      }
      measureOverflow();
    });
    ro.observe(strip);
    return () => ro.disconnect();
  }, [revealChecked, measureOverflow]);

  const mask = edgeFadeMask(overflow.start, overflow.end);
  return (
    <div
      ref={stripRef}
      // py-1.5(#565): TexturePicker와 같은 링(4px) + scale(1.05)이라 5.15px가 필요한데
      // pt-1(4px)이라 1.15px 모자랐다. 전역 :focus-visible(3px + offset 2px)까지 덮는다.
      // px-1.5(#826): 같은 이유로 양 끝 칩의 링·포커스 링(≈5.15px)이 스크롤 끝에서 잘리지 않게 한다.
      className="flex gap-3 overflow-x-auto px-1.5 py-1.5 snap-x no-scrollbar"
      style={{ scrollPaddingInline: REVEAL_MARGIN_PX, maskImage: mask, WebkitMaskImage: mask }}
      role="radiogroup"
      aria-label="무드 목록"
      onKeyDown={handleRadioGroupKeyDown}
      onScroll={measureOverflow}
      // Tab으로 들어온 칩도 드러낸다 — 브라우저 기본 포커스 스크롤은 여백 없이 가장자리에 붙인다.
      // 키보드 포커스(:focus-visible)만 — 포인터 포커스에서 굴리면 탭 도중 칩이 손가락 밑에서 움직여
      // click이 빗나갈 수 있다. 포인터 선택은 위 [value] effect가 드러낸다.
      onFocus={(e) => {
        if (e.target.getAttribute('role') === 'radio' && e.target.matches(':focus-visible')) reveal(e.target, true);
      }}
    >
      {LAYOUTS.map((layout, index) => {
        const active = value === layout.id;
        // roving tabindex 폴백(claude-review 발견) — 복원된 draft의 layout이 지금
        // LAYOUTS에 없는 id면 active가 전부 false가 돼 탭 스톱이 사라진다. ColorPicker의
        // isCustom 폴백과 같은 처방으로, 아무 칩도 안 맞을 때만 첫 칩이 탭 스톱을 대신 맡는다.
        const anyActive = LAYOUTS.some((l) => l.id === value);
        const tabIndex = active ? 0 : anyActive ? -1 : index === 0 ? 0 : -1;
        return (
          <button
            key={layout.id}
            type="button"
            role="radio"
            aria-checked={active}
            // 라벨은 칩 하단(짧은 label)만 노출 — 접근명엔 캡션까지 넣어 SR·테스트가 무드를
            // 한국어명으로도 특정할 수 있게 유지한다(designRail.test의 /크라이테리언/ 쿼리).
            aria-label={`${layout.label} · ${layout.caption}`}
            title={layout.caption}
            onClick={() => onChange(layout.id)}
            tabIndex={tabIndex}
            data-touch={RAIL_CHIP_TOUCH}
            className={cn(pressableVariants(), 'flex shrink-0 snap-start flex-col items-center gap-1.5')}
          >
            <span
              aria-hidden="true"
              className="block h-[46px] w-[46px] rounded-[12px] border transition-transform"
              style={{
                background: MOOD_CHIP_BG[layout.id],
                borderColor: active ? 'transparent' : 'var(--glass-border)',
                boxShadow: active ? RAIL_CHIP_SELECTED_RING : undefined,
                transform: active ? RAIL_CHIP_SELECTED_SCALE : undefined,
              }}
            />
            <span
              className={`text-micro transition-colors ${active ? 'font-semibold text-ink' : 'font-medium text-ink-2'}`}
            >
              {layout.label}
            </span>
          </button>
        );
      })}
    </div>
  );
});
