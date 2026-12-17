import type { KeyboardEvent } from 'react';

// 다이얼로그 안에서 Tab이 도는 대상. tabindex=-1(로빙 탭인덱스 라디오의 비선택 항목)은 Tab 순서가 아니라 뺀다.
const TABBABLE = 'button:not([disabled]):not([tabindex="-1"]), a[href]';

/**
 * aria-modal 다이얼로그의 Tab 순환(APG Dialog) — 첫 항목에서 Shift+Tab은 마지막으로, 마지막에서 Tab은 첫 항목으로.
 * 포커스가 다이얼로그 밖에 있으면 방향에 맞는 끝으로 데려온다. Escape · 첫 포커스 · 닫은 뒤 복귀는 화면마다 달라 호출부가 쥔다
 * (LandingSheetFrame · EditorMenu, #849).
 */
export function trapTabKey(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Tab') return;
  const container = e.currentTarget;
  const items = Array.from(container.querySelectorAll<HTMLElement>(TABBABLE));
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  const at = document.activeElement;
  const outside = !container.contains(at);
  if (e.shiftKey && (at === first || outside)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (at === last || outside)) {
    e.preventDefault();
    first.focus();
  }
}
