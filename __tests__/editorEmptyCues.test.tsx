import { describe, expect, test } from 'bun:test';
import { render, screen } from '@testing-library/react';
import { EditorEmptyCues } from '@/components/v2/EditorEmptyCues';

// happy-dom은 레이아웃이 없어 상자가 0이다 — 앵커 · 레이어의 화면 상자를 손으로 준다.
function stubRect(el: Element, r: { left: number; top: number; width: number; height: number }) {
  (el as HTMLElement).getBoundingClientRect = () =>
    ({ ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => r }) as DOMRect;
}

function ticket() {
  const el = document.createElement('div');
  el.innerHTML = '<div data-poster-tap="true"><div data-field-tap="title">TITLE</div></div>';
  stubRect(el.querySelector('[data-poster-tap]')!, { left: 110, top: 70, width: 200, height: 300 });
  stubRect(el.querySelector('[data-field-tap="title"]')!, { left: 130, top: 280, width: 160, height: 20 });
  document.body.appendChild(el);
  return el;
}

// 레이어(셸의 relative 래퍼에 inset-0)의 화면 상자와 레이아웃 폭 — 배율 k = 화면 폭 / offsetWidth.
const LAYER_RECT = { left: 100, top: 60, width: 220, height: 320 };
function stubLayer(layoutWidth: number) {
  const proto = HTMLElement.prototype as unknown as { getBoundingClientRect: () => DOMRect };
  const origRect = proto.getBoundingClientRect;
  const rectDescriptor = Object.getOwnPropertyDescriptor(proto, 'getBoundingClientRect');
  const widthDescriptor = Object.getOwnPropertyDescriptor(proto, 'offsetWidth');
  proto.getBoundingClientRect = function (this: HTMLElement) {
    if (this.dataset.testid === 'editor-empty-cues') {
      return { ...LAYER_RECT, x: 100, y: 60, right: 320, bottom: 380, toJSON: () => LAYER_RECT } as DOMRect;
    }
    return origRect.call(this);
  };
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.dataset.testid === 'editor-empty-cues' ? layoutWidth : 0;
    },
  });
  return () => {
    // 상속된 메서드는 자체 속성을 지워 복원한다. 복사해 두면 후속 테스트의 Element 스텁을 가린다.
    if (rectDescriptor) Object.defineProperty(proto, 'getBoundingClientRect', rectDescriptor);
    else Reflect.deleteProperty(proto, 'getBoundingClientRect');
    if (widthDescriptor) Object.defineProperty(proto, 'offsetWidth', widthDescriptor);
    else Reflect.deleteProperty(proto, 'offsetWidth');
  };
}

describe('편집 화면 빈 포스터 · 빈 제목 탭 단서 (PLAN05 E02)', () => {
  test('켜지면 포스터 슬롯 · 제목 앵커 자리에 단서가 서고, 레이어는 장식(aria-hidden · 탭 통과)이다', () => {
    const restore = stubLayer(220);
    try {
      const el = ticket();
      render(<EditorEmptyCues ticketEl={el} poster title />);
      const layer = screen.getByTestId('editor-empty-cues');
      expect(layer.getAttribute('aria-hidden')).toBe('true');
      expect(layer.className.includes('pointer-events-none')).toBe(true);
      const poster = screen.getByTestId('editor-cue-poster');
      expect([poster.style.left, poster.style.top, poster.style.width, poster.style.height]).toEqual(['10px', '10px', '200px', '300px']);
      expect(poster.textContent).toBe('포스터 추가');
      const title = screen.getByTestId('editor-cue-title');
      expect([title.style.left, title.style.top, title.style.width]).toEqual(['30px', '220px', '160px']);
      el.remove();
    } finally {
      restore();
    }
  });

  test('편집 lift · scale 전환 중에 재도 배율을 나눠 레이아웃 px로 둔다', () => {
    // 레이어 레이아웃 폭 200, 화면 폭 220 → k = 1.1.
    const restore = stubLayer(200);
    try {
      const el = ticket();
      render(<EditorEmptyCues ticketEl={el} poster title={false} />);
      const poster = screen.getByTestId('editor-cue-poster');
      expect(parseFloat(poster.style.width)).toBeCloseTo(200 / 1.1, 3);
      expect(parseFloat(poster.style.left)).toBeCloseTo(10 / 1.1, 3);
      el.remove();
    } finally {
      restore();
    }
  });

  test('끄면(ghost off · 포스터 있음 · 제목 있음) 단서가 없다', () => {
    const restore = stubLayer(220);
    try {
      const el = ticket();
      render(<EditorEmptyCues ticketEl={el} poster={false} title={false} />);
      expect(screen.queryByTestId('editor-cue-poster') === null).toBe(true);
      expect(screen.queryByTestId('editor-cue-title') === null).toBe(true);
      el.remove();
    } finally {
      restore();
    }
  });
});
