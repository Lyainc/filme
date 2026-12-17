import { afterEach, expect, test } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { trapTabKey } from '@/utils/dialogFocusTrap';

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
