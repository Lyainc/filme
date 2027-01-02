// #861 실제 API 호출 없이 입력 패널과 복원 경계를 잰다. 출력은 로컬 진단용.
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { longMovie } from '../__tests__/helpers/longMovie.mjs';
const [url, out] = process.argv.slice(2);
if (!url || !out) throw new Error('bun scripts/measure-mood-input.mjs <url> <output>');
mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const key = 'filme:phototicket:v1';
const read = (page) => page.evaluate(k => JSON.parse(localStorage.getItem(k))?.movieInfo, key);
const close = async page => {
  await page.evaluate(() => [...document.querySelectorAll('[data-field-panel] button')].find(b => b.textContent.trim() === '닫기').click());
  await page.waitForSelector('[data-field-panel]', { hidden: true });
};
const results = [];
try {
  for (const width of [400, 320]) for (const theme of ['dark', 'light']) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.setViewport({ width, height: 675 });
    await page.evaluateOnNewDocument(t => {
      localStorage.setItem('phototicket:theme', t);
      const vv = Object.assign(new EventTarget(), {
        width: innerWidth, height: innerHeight, offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1,
      });
      Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
    }, theme);
    await page.setRequestInterception(true);
    let empty = false;
    page.on('request', req => {
      const route = new URL(req.url()).pathname;
      const data = {
        '/api/ocr': { theater: longMovie.theater, screen: longMovie.screen, watchTime: '25:00' },
        '/api/kobis/search': { movieListResult: { movieList: empty ? [] : [{ movieCd: '861', movieNm: longMovie.title, movieNmEn: longMovie.titleOg, openDt: '20240229' }] } },
        '/api/kobis/detail': { movieInfoResult: { movieInfo: { actors: longMovie.actors.split(', ').map(peopleNm => ({ peopleNm })), showTm: '215' } } },
      }[route];
      return data ? req.respond({ contentType: 'application/json', body: JSON.stringify(data) }) : req.continue();
    });
    await page.goto(url, { waitUntil: 'networkidle2' });
    if (await read(page)) throw new Error('새 측정에 이전 draft가 남아 있습니다');
    await page.click('[data-testid=landing-cta]');
    const input = await page.waitForSelector('input[accept="image/*"]');
    await input.uploadFile('public/assets/posters/sample-crossing.jpg');
    await page.waitForSelector('[data-testid=landing-sheet-make]:not([aria-disabled])');
    await page.click('[data-testid=landing-sheet-make]');
    await page.waitForSelector('[data-testid=ocr-undo-banner]');
    const row = f => '[data-field-row="' + f + '"] button';
    const panel = '[data-field-panel] input';
    await page.waitForSelector('[data-testid=landing]', { hidden: true });
    await page.click('#dock-mode-tab-info');
    await page.waitForSelector(row('title'), { visible: true });
    await page.click(row('title'));
    await page.waitForSelector(panel);
    const capture = async name => {
      await page.screenshot({ path: out + '/' + width + '-' + theme + '-' + name + '.png' });
      return page.evaluate(() => {
        const rect = s => document.querySelector(s)?.getBoundingClientRect().toJSON();
        return { frame: rect('#phone-frame'), panel: rect('[data-field-panel]'), result: rect('[role=option]'), input: rect('[data-field-panel] input') };
      });
    };
    const cleared = await capture('empty-title');
    const blank = await page.$eval(panel, el => el.value);
    empty = true;
    await page.type(panel, 'A');
    await page.waitForFunction(() => document.body.innerText.includes('검색 결과가 없어요'));
    await capture('empty-list');
    empty = false;
    await page.type(panel, 'B');
    await page.waitForSelector('[role=option] button');
    const list = await capture('list');
    const resize = async (keyboard, scale) => {
      await page.evaluate((kb, zoom) => {
        Object.assign(visualViewport, { width: innerWidth / zoom, height: (innerHeight - kb) / zoom, scale: zoom });
        visualViewport.dispatchEvent(new Event('resize'));
      }, keyboard, scale);
      await new Promise(resolve => setTimeout(resolve, 350));
    };
    await resize(270, 1);
    const keyboard = await capture('keyboard');
    await resize(270, 1.25);
    const zoom = await capture('zoom');
    await resize(0, 1);
    await page.click('[role=option] button');
    await page.waitForFunction(k => JSON.parse(localStorage.getItem(k))?.movieInfo?.actors?.includes('송강호'), {}, key);
    if (await page.$('[data-field-panel]')) await close(page);
    await page.waitForSelector(row('seat'), { visible: true });
    await page.click(row('seat'));
    await page.waitForSelector(panel);
    const seats = longMovie.seat + ', J105';
    await page.type(panel, seats);
    // 입력칸은 blur 전까지 원문, 티켓 · 저장값 · blur 뒤 값은 첫 4석이다(#881).
    const expectSeat = (label, actual, expected) => {
      if (actual !== expected) throw new Error(`${width}/${theme} ${label}: 기대 ${JSON.stringify(expected)}, 실제 ${JSON.stringify(actual)}`);
    };
    const waitTicketSeat = label => page.waitForFunction(value => {
      const ticket = [...document.querySelectorAll('[data-ticket-scale-wrapper]')].at(-1);
      return ticket?.querySelector('[data-field-tap="seat"]')?.innerText.split('\n').includes(value);
    }, {}, longMovie.seat).catch(async error => {
      const actual = await page.evaluate(() => [...document.querySelectorAll('[data-ticket-scale-wrapper]')].at(-1)?.querySelector('[data-field-tap="seat"]')?.innerText);
      throw new Error(`${width}/${theme} ${label}: 기대 ${JSON.stringify(longMovie.seat)}, 실제 ${JSON.stringify(actual)}`, { cause: error });
    });
    const typed = await page.$eval(panel, el => el.value);
    expectSeat('좌석 입력값', typed, seats);
    await waitTicketSeat('티켓 좌석');
    // 패널 안 버튼으로 옮겨야 패널이 남는다(받는 곳 없는 blur는 키보드 내림으로 보고 닫는다).
    await page.evaluate(() => [...document.querySelectorAll('[data-field-panel] button')].find(b => b.textContent.trim() === '닫기').focus());
    expectSeat('blur 뒤 좌석 입력값', await page.$eval(panel, el => el.value), longMovie.seat);
    await close(page);
    await page.waitForFunction((k, value) => JSON.parse(localStorage.getItem(k))?.movieInfo?.seat === value, {}, key, longMovie.seat)
      .catch(async error => {
        const actual = (await read(page))?.seat;
        throw new Error(`${width}/${theme} 좌석 저장값: 기대 ${JSON.stringify(longMovie.seat)}, 실제 ${JSON.stringify(actual)}`, { cause: error });
      });
    const saved = await read(page);
    await page.reload({ waitUntil: 'networkidle2' });
    await page.click('[data-testid=landing-restore]');
    await waitTicketSeat('복원 좌석');
    const restored = await page.evaluate(() => [...document.querySelectorAll('[data-ticket-scale-wrapper]')].at(-1).innerText);
    results.push({ width, theme, blank, cleared, list, keyboard, zoom, seats, typed, saved, restored });
    writeFileSync(out + '/input.json', JSON.stringify(results, null, 2));
    await context.close();
  }
} finally {
  await Promise.race([browser.close(), new Promise(r => setTimeout(r, 3000))]);
}
process.exit(0);
