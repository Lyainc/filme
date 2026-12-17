import { afterEach, expect, mock, test } from 'bun:test';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useAttachStaging } from '@/hooks/useAttachStaging';
import type { HistoryStack } from '@/hooks/useEditHistory';
import type { OcrUndoState } from '@/hooks/useOcrUndo';

/**
 * #849 — 첨부 시트 스냅샷 조정자. 시작 · 취소 · 확정과 새 문서 판정이 한 훅에 있고, 취소는 문서(photo) · 실행 취소 스택 ·
 * OCR 되돌리기 · 도크 모드를 한 번에 되돌린다. 세대는 닫고 다시 연 시트를 가려 늦은 크롭 결과를 버리게 한다.
 */
afterEach(cleanup);

function setup() {
  const stack = { stack: ['a'], at: 0 } as unknown as HistoryStack;
  const ocrState = { filledFields: new Set(), undo: null } as unknown as OcrUndoState;
  const photo = { beginStaging: mock(() => {}), cancelStaging: mock(() => {}), commitStaging: mock(() => {}) };
  const history = { exportStack: mock(() => stack), importStack: mock((_s: HistoryStack) => {}) };
  const ocr = { exportState: mock(() => ocrState), importState: mock((_s: OcrUndoState) => {}) };
  const setDockMode = mock((_m: string) => {});
  const h = renderHook(({ dockMode }) => useAttachStaging({ photo, history, ocr, dockMode, setDockMode }), {
    initialProps: { dockMode: 'photo' },
  });
  return { h, photo, history, ocr, setDockMode, stack, ocrState };
}

test('start는 한 번만 뜨고, cancel이 문서 · 스택 · OCR · 도크 모드를 같이 되돌린다', () => {
  const { h, photo, history, ocr, setDockMode, stack, ocrState } = setup();
  let s1 = 0;
  act(() => {
    s1 = h.result.current.start();
  });
  h.rerender({ dockMode: 'design' });
  expect(h.result.current.start()).toBe(s1); // 이미 섰으면 그대로
  expect(photo.beginStaging).toHaveBeenCalledTimes(1);
  expect(h.result.current.claimFresh()).toBe(true);
  expect(h.result.current.claimFresh()).toBe(false);

  h.result.current.cancel();
  expect(photo.cancelStaging).toHaveBeenCalledTimes(1);
  expect(history.importStack).toHaveBeenCalledWith(stack);
  expect(ocr.importState).toHaveBeenCalledWith(ocrState);
  expect(setDockMode).toHaveBeenCalledWith('photo');
  expect(h.result.current.isActive()).toBe(false);
  h.result.current.cancel(); // 이미 닫힌 뒤엔 무해하다
  expect(photo.cancelStaging).toHaveBeenCalledTimes(1);
  expect(h.result.current.commit()).toBe(false);
});

test('닫고 다시 연 시트는 다른 세대라 앞 세대의 늦은 결과는 isActive(session)이 거른다', () => {
  const { h, photo } = setup();
  const s1 = h.result.current.start();
  h.result.current.cancel();
  const s2 = h.result.current.start();
  expect(s2).not.toBe(s1);
  expect(h.result.current.isActive(s1)).toBe(false);
  expect(h.result.current.isActive(s2)).toBe(true);
  expect(h.result.current.commit()).toBe(true);
  expect(photo.commitStaging).toHaveBeenCalledTimes(1);
  expect(h.result.current.isActive(s2)).toBe(false);
});
