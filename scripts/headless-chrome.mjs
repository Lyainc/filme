/**
 * 헤드리스 크롬을 쓰는 스크립트가 함께 쓰는 것. capture-samples · audit-moods · mood-lab이 부른다.
 */
import puppeteer from 'puppeteer-core';

export const launchChrome = (extraArgs = []) =>
  puppeteer.launch({
    executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: 'new',
    args: ['--no-sandbox', '--hide-scrollbars', ...extraArgs],
  });

/** bun에선 `browser.close()`가 resolve하지 않을 수 있다(#506). 부른 쪽은 끝에 process.exit을 둘 것. */
export const closeChrome = (browser) => Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);

/** 글꼴이 앉고 <img>가 디코드될 때까지 기다린다. */
export async function settleAssets(page) {
  // 폰트가 앉기 전에 재면 fitFontSizeToWidth가 폴백 폭으로 계산한 크기가 박제된다.
  // 포스터 <img> 디코드까지 기다린다 — 빈 프레임이 찍히는 걸 막는다.
  await page.evaluate(() =>
    document.fonts.ready.then(() => Promise.all(Array.from(document.images).map((im) => im.decode().catch(() => null))))
  );
}

/**
 * `/sample-sheet`가 찍거나 재도 되는 상태가 될 때까지 기다린다.
 * 30초 안에 다 마운트되지 않으면 false — 멈출지 칸별로 판정할지는 부른 쪽이 정한다.
 */
export async function settleSampleSheet(page) {
  // Next dev 인디케이터 뱃지가 뷰포트 왼쪽에 떠서 티켓 가장자리에 걸린다.
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  // 무드는 ssr:false라 마운트가 끝나야 내용이 생긴다.
  const mounted = await page
    .waitForFunction(
      () => Array.from(document.querySelectorAll('[data-sample]')).every((e) => e.childElementCount > 0),
      { timeout: 30000 }
    )
    .then(() => true, () => false);
  await settleAssets(page);
  await new Promise((r) => setTimeout(r, 600));
  return mounted;
}
