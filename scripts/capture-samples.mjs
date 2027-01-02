/**
 * 예시 티켓 6종을 자연 픽셀 크기로 스크린샷한다 (#샘플 데이터 검토용).
 *
 *   bun scripts/capture-samples.mjs --out /tmp/samples
 *   bun scripts/capture-samples.mjs --url http://localhost:3020/sample-sheet --out /tmp/samples
 *   bun scripts/capture-samples.mjs --matrix --out /tmp/matrix
 *
 * `--matrix`는 무드 × 영화 36칸을 찍고 무드별 비교표 `sheet-<mood>.png`를 더 만든다(#847).
 * 칸이 모자라거나 빈 화면·잘린 장이 있으면 exit 1.
 *
 * `/sample-sheet`(dev 전용 페이지)이 무드를 스케일 없이 그리므로, 여기서 뜨는 픽셀은 폰트
 * 자동 축소·자간·말줄임이 실제 저장물과 같은 좌표에서 걸린 결과다. 검토 자료로 쓰려면 이게
 * 전제다 — 스케일이 끼면 무엇이 넘쳤는지 못 본다.
 */
import { mkdir } from 'node:fs/promises';
import sharp from 'sharp';
import { sampleMatrix } from '../src/constants/sampleTickets.ts';
import { closeChrome, launchChrome, settleSampleSheet } from './headless-chrome.mjs';

// capture-export.mjs와 같은 호출 규약(이름만 넘기면 내부에서 `--`를 붙임) — 두 스크립트가
// 서로 다른 규약을 쓰면 옮겨 쓸 때 조용히 기본값으로 빠진다(code-review 지적).
const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};

const MATRIX = argv.includes('--matrix');
const BASE_URL = arg('url', 'http://localhost:3020/sample-sheet');
const URL = MATRIX ? `${BASE_URL}${BASE_URL.includes('?') ? '&' : '?'}matrix=1` : BASE_URL;
const OUT = arg('out', '/tmp/samples');

await mkdir(OUT, { recursive: true });

const SHEET_COLS = 3;
const SHEET_GAP = 24;
const SHEET_BG = '#8a8a8a';

/** 한 무드의 장들을 긴 변 800px로 줄여 격자 한 장으로 붙인다. */
async function writeSheet(mood, paths) {
  const cells = await Promise.all(
    paths.map((p) => sharp(p).resize(800, 800, { fit: 'inside' }).png().toBuffer({ resolveWithObject: true }))
  );
  const { width, height } = cells[0].info;
  const rows = Math.ceil(cells.length / SHEET_COLS);
  const path = `${OUT}/sheet-${mood}.png`;
  await sharp({
    create: {
      width: SHEET_COLS * (width + SHEET_GAP) + SHEET_GAP,
      height: rows * (height + SHEET_GAP) + SHEET_GAP,
      channels: 3,
      background: SHEET_BG,
    },
  })
    .composite(
      cells.map((c, i) => ({
        input: c.data,
        left: SHEET_GAP + (i % SHEET_COLS) * (width + SHEET_GAP),
        top: SHEET_GAP + Math.floor(i / SHEET_COLS) * (height + SHEET_GAP),
      }))
    )
    .png()
    .toFile(path);
  console.log(`비교표 → ${path}`);
}

/** 크기가 요소와 다르면 잘린 것, 4분할 어느 한 칸이라도 단색이면 빈 화면으로 본다. */
async function checkShot(path, box) {
  const { width, height } = await sharp(path).metadata();
  if (width !== Math.round(box.width) * 2 || height !== Math.round(box.height) * 2) {
    return `크기 ${width}x${height}`;
  }
  const w = Math.floor(width / 2);
  const h = Math.floor(height / 2);
  for (const [left, top] of [[0, 0], [w, 0], [0, h], [w, h]]) {
    // stats()는 extract를 무시하고 원본을 재므로 버퍼로 한 번 끊는다.
    const { data, info } = await sharp(path).extract({ left, top, width: w, height: h }).raw().toBuffer({ resolveWithObject: true });
    const { channels } = await sharp(data, { raw: info }).stats();
    if (channels.slice(0, 3).every((c) => c.stdev < 1)) return `단색 영역 (${left},${top})`;
  }
  return null;
}

const browser = await launchChrome(['--force-device-scale-factor=1']);

// 캡처 중 어디서 실패하든 헤드리스 Chrome이 떠 있는 채로 죽지 않게 close까지 finally로 보장한다
// (#반복 실행 시 프로세스 누적 방지, code-review 지적).
let exitCode = 0;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1700, height: 1200, deviceScaleFactor: 2 });
  await page.goto(URL, { waitUntil: 'networkidle0', timeout: 60000 });

  if (!(await settleSampleSheet(page))) throw new Error('30초 안에 다 마운트되지 않은 칸이 있다');

  const ids = await page.$$eval('[data-sample]', (els) => els.map((e) => e.dataset.sample));
  const expected = sampleMatrix().length;
  if (MATRIX && ids.length !== expected) {
    console.error(`[capture-samples] ${expected}칸이어야 하는데 ${ids.length}칸이다`);
    exitCode = 1;
  } else if (ids.length === 0) {
    console.error('[capture-samples] [data-sample] 요소가 하나도 없다 — dev 서버나 URL을 확인할 것');
    exitCode = 1;
  } else {
    const sheets = new Map();
    for (const id of ids) {
      const el = await page.$(`[data-sample="${id}"]`);
      const box = await el.boundingBox();
      const path = `${OUT}/${id}.png`;
      await el.screenshot({ path });
      console.log(`${id.padEnd(16)} ${Math.round(box.width)}x${Math.round(box.height)} @2x → ${path}`);
      if (MATRIX) {
        const problem = await checkShot(path, box);
        if (problem) {
          console.error(`[capture-samples] ${id}: ${problem}`);
          exitCode = 1;
        }
        const mood = await el.evaluate((e) => e.dataset.mood);
        sheets.set(mood, [...(sheets.get(mood) ?? []), path]);
      }
    }
    for (const [mood, paths] of sheets) await writeSheet(mood, paths);
  }
} catch (err) {
  console.error('[capture-samples] 캡처 실패:', err);
  exitCode = 1;
} finally {
  await closeChrome(browser);
}
process.exit(exitCode);
