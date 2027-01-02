/**
 * HTML 스케치를 그림으로. 스케치는 `/kit/…`(.cache/kit: 글꼴 · 포스터 · 로고 · kit.css)만 불러 쓴다.
 * 단독 실행: bun sketch.mjs <스케치.html> <출력.png>. 여러 사람이 함께 돌려도 크롬은 둘까지만 뜬다.
 */
import { existsSync, mkdirSync, readFileSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { closeChrome, launchChrome } from '../../../scripts/headless-chrome.mjs';

const KIT = join(import.meta.dir, '.cache/kit');
export const SIZE = { width: 2594, height: 1534 };
const TYPES = { css: 'text/css', jpg: 'image/jpeg', svg: 'image/svg+xml', woff: 'font/woff', woff2: 'font/woff2' };

async function slot() {
  mkdirSync(KIT, { recursive: true });
  for (let i = 0; i < 600; i++) {
    for (const n of [1, 2]) {
      const dir = join(KIT, `.lock-${n}`);
      try { mkdirSync(dir); return () => rmdirSync(dir); } catch (e) { if (e.code !== 'EEXIST') throw e; /* 누가 쓰는 중 */ }
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`크롬 자리가 비지 않는다. 남은 잠금이면 지울 것: ${KIT}/.lock-1, .lock-2`);
}

/** [{ html, png }]를 차례로 그린다. 못 불러온 것이 있으면 멈춘다. */
export async function renderSketches(jobs) {
  const free = await slot();
  let browser;
  try {
    browser = await launchChrome(['--force-color-profile=srgb']);
    for (const { html, png } of jobs) {
      const page = await browser.newPage(), lost = [];
      await page.setViewport({ ...SIZE, deviceScaleFactor: 1 });
      await page.setRequestInterception(true);
      page.on('request', (r) => {
        const u = new URL(r.url());
        if (u.protocol === 'data:') return r.continue();
        if (/(^|\.)fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) return r.continue();
        if (u.hostname !== 'sketch.local') { lost.push(r.url()); return r.abort(); }
        if (u.pathname === '/') return r.respond({ contentType: 'text/html; charset=utf-8', body: readFileSync(html) });
        const name = u.pathname.match(/^\/kit\/([\w.-]+)$/)?.[1], f = name && join(KIT, name);
        if (!f || !existsSync(f)) { if (u.pathname !== '/favicon.ico') lost.push(u.pathname); return r.respond({ status: 404, body: '' }); }
        return r.respond({ contentType: TYPES[name.split('.').pop()] ?? 'application/octet-stream', body: readFileSync(f) });
      });
      await page.goto('http://sketch.local/', { waitUntil: 'networkidle0', timeout: 30000 });
      await page.evaluate(() => document.fonts.ready.then(() => Promise.all([...document.images].map((i) => i.decode().catch(() => null)))));
      if (lost.length) throw new Error(`${html}: 못 불러옴 ${lost.join(' ')}`);
      await page.screenshot({ path: png });
      await page.close();
    }
  } finally {
    if (browser) await closeChrome(browser);
    free();
  }
}

if (import.meta.main) {
  const [html, png] = process.argv.slice(2);
  if (!html || !png) throw new Error('bun sketch.mjs <스케치.html> <출력.png>');
  await renderSketches([{ html, png }]);
  console.log(png);
  process.exit(0);
}
