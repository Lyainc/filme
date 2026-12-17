import type { KeyboardEvent } from 'react';

// 다이얼로그 안에서 Tab이 도는 대상. tabindex=-1(로빙 탭인덱스 라디오의 비선택 항목)은 Tab 순서가 아니라 뺀다.
const TABBABLE = 'button:not([disabled]):not([tabindex="-1"]), a[href]';

type TabKeyEvent = Pick<KeyboardEvent<HTMLElement>, 'key' | 'shiftKey' | 'preventDefault'>;

/**
 * aria-modal 다이얼로그의 Tab 순환(APG Dialog) — 첫 항목에서 Shift+Tab은 마지막으로, 마지막에서 Tab은 첫 항목으로.
 * 포커스가 다이얼로그 밖(또는 다이얼로그 자신)에 있으면 방향에 맞는 끝으로 데려온다. Escape · 첫 포커스 · 닫은 뒤 복귀는
 * 화면마다 달라 호출부가 쥔다(LandingSheetFrame · EditorMenu · ImageCropModal, #849).
 *
 * @param selector       순환 대상. 크롭 화면은 입력 · [tabindex]까지 넓힌다.
 * @param emptyFocusSelf 순환 대상이 하나도 없으면 Tab을 막고 다이얼로그 자신에 포커스한다(크롭 처리 중엔 컨트롤이 전부
 *                       disabled라 비고, 안 막으면 포커스가 뒤 페이지로 샌다). 다이얼로그가 tabIndex=-1이어야 한다.
 */
export function trapTab(
  container: HTMLElement,
  e: TabKeyEvent,
  { selector = TABBABLE, emptyFocusSelf = false }: { selector?: string; emptyFocusSelf?: boolean } = {},
) {
  if (e.key !== 'Tab') return;
  const items = Array.from(container.querySelectorAll<HTMLElement>(selector));
  if (items.length === 0) {
    if (emptyFocusSelf) {
      e.preventDefault();
      container.focus();
    }
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const at = document.activeElement;
  // container.contains(container)는 true라 다이얼로그 자신이 포커스를 쥔 경우(빈 분기 직후)도 밖으로 친다.
  const outside = !container.contains(at) || at === container;
  if (e.shiftKey && (at === first || outside)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (at === last || outside)) {
    e.preventDefault();
    first.focus();
  }
}

/** onKeyDown에 그대로 거는 기본형 — 이벤트를 받은 요소(currentTarget)를 다이얼로그로 본다. */
export function trapTabKey(e: KeyboardEvent<HTMLElement>) {
  trapTab(e.currentTarget, e);
}
