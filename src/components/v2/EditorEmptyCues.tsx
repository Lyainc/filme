import { useEffect, useRef, useState } from 'react';

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

type Boxes = { poster: Box | null; title: Box | null };

// 화면 px 상자 → 레이어의 레이아웃 px. 레이어와 앵커는 같은 래퍼 transform(편집 lift · scale, 240ms 전환) 안이라
// 화면 차이를 그 배율 k로 나누면 전환 중에 재도 transform과 무관한 값이 나온다.
function boxIn(el: Element | null, origin: DOMRect, k: number): Box | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  return { left: (r.left - origin.left) / k, top: (r.top - origin.top) / k, width: r.width / k, height: r.height / k };
}

function sameBox(a: Box | null, b: Box | null) {
  if (!a || !b) return a === b;
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

/**
 * 편집 화면의 빈 포스터 · 빈 제목 탭 단서(PLAN05 E02) — 무드 렌더러를 고치지 않고 셸이 티켓 위에 얹는 장식 레이어다.
 * 자리는 무드가 이미 다는 탭 앵커에서 잰다: 포스터 슬롯은 `[data-poster-tap]`(6무드 모두 posterTapProps를 슬롯
 * 상자에 단다 — minimal은 풀블리드라 루트), 제목은 ghost가 그린 `[data-field-tap="title"]`. 셸 래퍼 안이라 저장
 * 캡처(ResultPanel의 별도 렌더)에 안 들어가고, 탭은 pointer-events-none으로 그대로 아래 앵커가 받는다. 이름은
 * 앵커가 이미 가진다('포스터 추가' · '제목 편집') — 이 레이어는 aria-hidden이다.
 */
export function EditorEmptyCues({
  ticketEl,
  poster,
  title,
}: {
  /** 무드 트리를 담은 셸의 티켓 래퍼 — 앵커를 여기서 찾는다. */
  ticketEl: HTMLElement | null;
  /** 포스터가 없고 온-티켓 포스터 탭이 살아 있을 때. */
  poster: boolean;
  /** 제목이 비었고 ghost가 제목 자리를 그릴 때. */
  title: boolean;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const [boxes, setBoxes] = useState<Boxes>({ poster: null, title: null });
  const active = poster || title;

  useEffect(() => {
    const layer = layerRef.current;
    if (!active || !ticketEl || !layer) {
      setBoxes((prev) => (prev.poster || prev.title ? { poster: null, title: null } : prev));
      return;
    }
    let frame = 0;
    const measure = () => {
      frame = 0;
      const origin = layer.getBoundingClientRect();
      const k = layer.offsetWidth > 0 && origin.width > 0 ? origin.width / layer.offsetWidth : 1;
      const next: Boxes = {
        poster: poster ? boxIn(ticketEl.querySelector('[data-poster-tap]'), origin, k) : null,
        title: title ? boxIn(ticketEl.querySelector('[data-field-tap="title"]'), origin, k) : null,
      };
      setBoxes((prev) => (sameBox(prev.poster, next.poster) && sameBox(prev.title, next.title) ? prev : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    // 무드는 next/dynamic이라 늦게 붙고, 프리뷰 스케일은 래퍼 style(transform)로 바뀐다 — 둘 다 다시 잰다.
    const mo = new MutationObserver(schedule);
    mo.observe(ticketEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    ro?.observe(ticketEl);
    return () => {
      mo.disconnect();
      ro?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [active, ticketEl, poster, title]);

  return (
    <div ref={layerRef} aria-hidden="true" data-testid="editor-empty-cues" className="pointer-events-none absolute inset-0">
      {boxes.poster && (
        <div
          data-testid="editor-cue-poster"
          className="absolute flex items-center justify-center rounded-[4px] border-2 border-dashed border-accent"
          style={boxes.poster}
        >
          <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-1 text-caption font-semibold text-accent-ink" style={{ boxShadow: 'var(--shadow-pop)' }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
            포스터 추가
          </span>
        </div>
      )}
      {boxes.title && (
        <div
          data-testid="editor-cue-title"
          className="absolute rounded-[3px] ring-2 ring-accent ring-offset-1 ring-offset-transparent"
          style={boxes.title}
        />
      )}
    </div>
  );
}
