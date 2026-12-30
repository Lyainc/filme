import { test, expect } from 'bun:test';
import { summarize, readProbe } from './layout-shift.mjs';

test('CLS excludes recent input and takes the largest session, splitting at 1 s gaps or 5 s duration', () => {
  const entry = (startTime, value = 1, hadRecentInput = false) => ({ startTime, value, hadRecentInput });
  expect(summarize([])).toEqual({ cls: 0, raw: 0 });
  expect(summarize([entry(0), entry(750, 7, true), entry(1000, 2), entry(1999)])).toEqual({ cls: 3, raw: 11 });
  expect(summarize([0, 900, 1800, 2700, 3600, 4500, 5000].map(t => entry(t)))).toEqual({ cls: 6, raw: 7 });
});

test('missing observer or input is not an observed zero', async () => {
  const page = result => ({ evaluate: async () => result });
  await expect(readProbe(page(null))).rejects.toThrow('observer');
  await expect(readProbe(page({ frame: {}, timeline: [], entries: [] }))).rejects.toThrow('입력');
});

test('--layout-shift rejects a missing directory or a non-mobile viewport before opening Chrome', () => {
  for (const args of [[], ['--theme', 'dark'], ['trace', '--viewport', '320x675'], ['trace', '--viewport', '400x800']]) {
    const result = Bun.spawnSync([process.execPath, 'scripts/measure-chrome.mjs', '--layout-shift', ...args], {
      env: { ...process.env, CHROME_PATH: '/nonexistent/chrome' },
    });
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain('--layout-shift <출력 폴더>는 400x675');
  }
});
