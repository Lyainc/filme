import { expect, test } from 'bun:test';

// setup/happydom.ts의 MutationObserver 보정 잠금 — 빼면 GC 뒤 알림이 0건이다(#826).
test('관찰 중에 GC가 돌아도 MutationObserver 알림이 온다', async () => {
  const el = document.createElement('div');
  let calls = 0;
  const observer = new MutationObserver(() => {
    calls += 1;
  });
  observer.observe(el, { childList: true });
  for (let i = 0; i < 2; i += 1) {
    await new Promise((r) => setTimeout(r, 20));
    Bun.gc(true);
  }
  el.appendChild(document.createElement('i'));
  await new Promise((r) => setTimeout(r, 20));
  observer.disconnect();
  expect(calls).toBe(1);
});
