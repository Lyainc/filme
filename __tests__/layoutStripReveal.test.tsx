/**
 * #826 — 무드 스트립 선택 칩 노출 · 가장자리 페이드 잠금.
 *
 * 375/393 폭에서 마지막 무드가 선택된 채(복원된 draft) 도크가 열리면 칩이 23.48/5.48px 잘려 있었다.
 * happy-dom은 레이아웃이 없어 rect·scroll 치수를 스텁한다. 노출은 **가로 scrollLeft만** 움직여야 한다
 * (TexturePicker #563과 같은 계약 — scrollIntoView는 세로 조상까지 끌어당긴다).
 *
 * 실패할 수 있는 단언의 received에 DOM 엘리먼트를 넣지 않는다(#693).
 */
import { useState } from 'react';
import { describe, expect, test, afterEach, beforeEach } from 'bun:test';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { LayoutStrip } from '@/components/LayoutPicker';
import { LAYOUTS } from '@/utils/layouts';
import type { LayoutId } from '@/types';

const STRIP_W = 200;
const MARGIN = 20; // REVEAL_MARGIN_PX
const nativeRect = Element.prototype.getBoundingClientRect;
const nativeScrollIntoView = Element.prototype.scrollIntoView;
const nativeMatchMedia = window.matchMedia;
const nativeClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
const nativeRO = globalThis.ResizeObserver;
let stripWidth = STRIP_W; // 0이면 숨은 채 마운트된 스트립
let roCallbacks: (() => void)[] = [];
let scrollIntoViewCalls = 0;
let reduceMotion = false;
const smoothCalls: number[] = [];

/** 칩 i는 i*70 ~ i*70+60(스크롤 0 기준). 스트립은 0~200. scrollLeft를 rect에 반영한다. */
beforeEach(() => {
  scrollIntoViewCalls = 0;
  reduceMotion = false;
  stripWidth = STRIP_W;
  roCallbacks = [];
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.getAttribute('role') === 'radiogroup' ? stripWidth : 0;
    },
  });
  globalThis.ResizeObserver = class {
    constructor(cb: () => void) {
      roCallbacks.push(cb);
    }
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver;
  smoothCalls.length = 0;
  Element.prototype.scrollIntoView = () => {
    scrollIntoViewCalls += 1;
  };
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this.getAttribute('role') === 'radiogroup') return { left: 0, right: STRIP_W, width: STRIP_W } as DOMRect;
    if (this.getAttribute('role') === 'radio') {
      const strip = this.parentElement as HTMLElement;
      const i = Array.from(strip.children).indexOf(this);
      const left = i * 70 - strip.scrollLeft;
      return { left, right: left + 60, width: 60 } as DOMRect;
    }
    return nativeRect.call(this);
  };
  window.matchMedia = ((q: string) =>
    ({
      matches: q.includes('reduced-motion') && reduceMotion,
      media: q,
      addEventListener() {},
      removeEventListener() {},
    }) as unknown as MediaQueryList) as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  Element.prototype.getBoundingClientRect = nativeRect;
  Element.prototype.scrollIntoView = nativeScrollIntoView;
  window.matchMedia = nativeMatchMedia;
  if (nativeClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', nativeClientWidth);
  else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  globalThis.ResizeObserver = nativeRO;
});

const strip = () => screen.getByRole('radiogroup') as HTMLElement;
const lastId = LAYOUTS[LAYOUTS.length - 1].id;
const lastRight = (LAYOUTS.length - 1) * 70 + 60;

function Controlled({ initial }: { initial: LayoutId }) {
  const [v, setV] = useState<LayoutId>(initial);
  return <LayoutStrip value={v} onChange={setV} />;
}

function stubScrollBox(el: HTMLElement) {
  Object.defineProperty(el, 'scrollWidth', { value: lastRight + 6, configurable: true });
  el.scrollTo = ((opts: ScrollToOptions) => {
    smoothCalls.push(opts.left ?? 0);
    el.scrollLeft = opts.left ?? 0;
  }) as typeof el.scrollTo;
}

describe('선택 칩 노출 (#826)', () => {
  test('복원된 draft의 마지막 무드는 마운트 즉시 여백까지 드러나고 가로 스크롤만 움직인다', () => {
    render(<LayoutStrip value={lastId} onChange={() => {}} />);
    expect(strip().scrollLeft).toBe(lastRight + MARGIN - STRIP_W);
    expect(scrollIntoViewCalls).toBe(0);
  });

  test('숨은 채 마운트되면 보일 때(폭 0 → 실폭) 선택 칩을 드러낸다', () => {
    stripWidth = 0;
    render(<LayoutStrip value={lastId} onChange={() => {}} />);
    expect(strip().scrollLeft).toBe(0);
    stripWidth = STRIP_W;
    roCallbacks.forEach((cb) => cb());
    expect(strip().scrollLeft).toBe(lastRight + MARGIN - STRIP_W);
    expect(scrollIntoViewCalls).toBe(0);
  });

  test('여백까지 이미 보이는 칩이면 움직이지 않는다', () => {
    // 칩 1은 70~130 — 양쪽 여백 20을 둬도 0~200 안이다.
    render(<LayoutStrip value={LAYOUTS[1].id} onChange={() => {}} />);
    expect(strip().scrollLeft).toBe(0);
    expect(scrollIntoViewCalls).toBe(0);
  });

  test('방향키 선택은 부드럽게 노출하고, 동작 줄이기면 즉시 노출한다', () => {
    render(<Controlled initial={LAYOUTS[0].id} />);
    stubScrollBox(strip());
    const radios = screen.getAllByRole('radio');
    radios[0].focus();
    fireEvent.keyDown(strip(), { key: 'End' });
    expect(smoothCalls.length > 0).toBe(true);
    expect(strip().scrollLeft).toBe(lastRight + MARGIN - STRIP_W);

    cleanup();
    reduceMotion = true;
    smoothCalls.length = 0;
    render(<Controlled initial={LAYOUTS[0].id} />);
    stubScrollBox(strip());
    screen.getAllByRole('radio')[0].focus();
    fireEvent.keyDown(strip(), { key: 'End' });
    expect(smoothCalls.length).toBe(0);
    expect(strip().scrollLeft).toBe(lastRight + MARGIN - STRIP_W);
  });

  test('Tab으로 들어온 칩도 여백까지 드러낸다', () => {
    render(<LayoutStrip value={LAYOUTS[0].id} onChange={() => {}} />);
    stubScrollBox(strip());
    const radios = screen.getAllByRole('radio');
    radios[radios.length - 1].focus(); // 실제 포커스라야 :focus-visible이 선다
    expect(strip().scrollLeft).toBe(lastRight + MARGIN - STRIP_W);
  });
});

describe('넘치는 가장자리에만 페이드 (#826)', () => {
  const mask = () => strip().style.maskImage || strip().style.getPropertyValue('mask-image');

  test('처음엔 오른쪽만, 끝까지 넘기면 왼쪽만, 넘치지 않으면 없음', () => {
    render(<LayoutStrip value={LAYOUTS[0].id} onChange={() => {}} />);
    stubScrollBox(strip());
    strip().scrollLeft = 0;
    fireEvent.scroll(strip());
    expect(mask().startsWith('linear-gradient(to right, #000 0')).toBe(true);
    expect(mask().includes('transparent 100%')).toBe(true);

    strip().scrollLeft = lastRight + 6 - STRIP_W;
    fireEvent.scroll(strip());
    expect(mask().includes('transparent 0')).toBe(true);
    expect(mask().includes('transparent 100%')).toBe(false);

    Object.defineProperty(strip(), 'scrollWidth', { value: STRIP_W, configurable: true });
    strip().scrollLeft = 0;
    fireEvent.scroll(strip());
    expect(mask()).toBe('');
  });
});
