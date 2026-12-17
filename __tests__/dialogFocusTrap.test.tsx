import { afterEach, expect, test } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { trapTab, trapTabKey } from '@/utils/dialogFocusTrap';

/**
 * #849 — LandingSheetFrame · EditorMenu가 같이 쓰는 Tab 순환(APG Dialog). 첫 · 마지막에서 감기고, tabindex=-1(로빙 라디오의
 * 비선택 항목)과 disabled는 순서에서 빠지며, 포커스가 다이얼로그 밖이면 방향에 맞는 끝으로 들어온다.
 */
afterEach(cleanup);

function Harness() {
  return (
    <>
      <button type="button">밖</button>
      <div role="dialog" aria-modal="true" onKeyDown={(e) => trapTabKey(e)}>
        <button type="button">첫</button>
        <button type="button" tabIndex={-1}>로빙</button>
        <button type="button" disabled>꺼짐</button>
        <a href="/x">끝</a>
      </div>
    </>
  );
}

const dialog = () => screen.getByRole('dialog');
const focused = () => document.activeElement?.textContent;

test('마지막에서 Tab은 첫 항목으로, 첫 항목에서 Shift+Tab은 마지막으로 감긴다', () => {
  render(<Harness />);
  screen.getByText('끝').focus();
  fireEvent.keyDown(dialog(), { key: 'Tab' });
  expect(focused()).toBe('첫');
  fireEvent.keyDown(dialog(), { key: 'Tab', shiftKey: true });
  expect(focused()).toBe('끝');
});

test('포커스가 다이얼로그 밖이면 Tab은 첫 항목, Shift+Tab은 마지막 항목으로 들어온다', () => {
  render(<Harness />);
  screen.getByText('밖').focus();
  fireEvent.keyDown(dialog(), { key: 'Tab' });
  expect(focused()).toBe('첫');
  screen.getByText('밖').focus();
  fireEvent.keyDown(dialog(), { key: 'Tab', shiftKey: true });
  expect(focused()).toBe('끝');
});

test('가운데 항목에서는 브라우저 기본 Tab에 맡기고(preventDefault 없음), Tab 외 키는 무시한다', () => {
  render(<Harness />);
  screen.getByText('로빙').focus();
  expect(fireEvent.keyDown(dialog(), { key: 'Tab' })).toBe(true);
  expect(fireEvent.keyDown(dialog(), { key: 'Enter' })).toBe(true);
  expect(focused()).toBe('로빙');
});

// 크롭 화면(ImageCropModal)은 document에 건 리스너로 trapTab을 부른다 — 넓은 선택자 · 빈 순환 대상 · 자신이 포커스를 쥔 경우.
function CropLike({ busy }: { busy: boolean }) {
  return (
    <>
      <button type="button">밖</button>
      <div
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        onKeyDown={(e) =>
          trapTab(e.currentTarget, e, { selector: 'button:not([disabled]),input:not([disabled]):not([tabindex="-1"])', emptyFocusSelf: true })
        }
      >
        <button type="button" disabled={busy}>닫기</button>
        <input aria-label="숨은 입력" tabIndex={-1} />
        <input aria-label="보이는 입력" disabled={busy} />
      </div>
    </>
  );
}

test('빈 순환 대상이면(emptyFocusSelf) Tab을 막고 다이얼로그 자신에 포커스한다', () => {
  render(<CropLike busy />);
  screen.getByText('밖').focus();
  expect(fireEvent.keyDown(dialog(), { key: 'Tab' })).toBe(false);
  expect(document.activeElement === dialog()).toBe(true);
});

test('다이얼로그 자신이 포커스를 쥐면 밖으로 쳐서 끝으로 데려오고, 선택자가 tabindex=-1 입력은 뺀다', () => {
  render(<CropLike busy={false} />);
  dialog().focus();
  fireEvent.keyDown(dialog(), { key: 'Tab' });
  expect(document.activeElement?.textContent).toBe('닫기');
  fireEvent.keyDown(dialog(), { key: 'Tab', shiftKey: true });
  expect(document.activeElement?.getAttribute('aria-label')).toBe('보이는 입력');
});

test('emptyFocusSelf 없이 빈 다이얼로그는 Tab을 막지 않는다', () => {
  render(
    <div role="dialog" aria-modal="true" onKeyDown={trapTabKey}>
      <button type="button" disabled>꺼짐</button>
    </div>,
  );
  expect(fireEvent.keyDown(dialog(), { key: 'Tab' })).toBe(true);
});
