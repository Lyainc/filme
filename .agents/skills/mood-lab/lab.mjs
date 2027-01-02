/**
 * 무드 시안(.dc.html)을 같은 입력 묶음으로 그리고, 재고, 비평 자료를 꾸리고, 빠진 규칙을 막는다. 절차는 SKILL.md, 기준은 rubric.md.
 *
 *   lab.mjs audit <무드[,무드…]|all>   마스터의 모든 버전과 공통 사례를 잰다 [--out <폴더>] [--before <폴더>]
 *   lab.mjs init <무드[,무드…]> <run>   캔버스에서 받은 시안으로 run 폴더를 만든다. 둘 이상이면 짝이 되는 판(run.json plates)으로 함께 잰다
 *   lab.mjs ideas <run>                ideas/*.svg 스케치를 번호 붙은 한 장으로 모은다
 *   lab.mjs measure <run>              기준판과 후보를 그리고 잰다 [--approved <png 폴더>]
 *   lab.mjs moods <run>                다른 무드와 같은 영화 · 회차로 나란히 그린다
 *   lab.mjs pack <run>                 비평가 두 명에게 줄 폴더와 지시문을 꾸린다 [--candidate <후보 · 판 id>, 기본은 첫째]
 *   lab.mjs tally <run> --models <a,b> 비평가 답 둘을 합치고 원문을 run 폴더에 남긴다 [--candidate <id>]
 *   lab.mjs check <run>                빠진 규칙과, 측정 결과와 어긋나는 결론을 찾는다
 *
 * <run>은 runs/ 아래 이름이나 경로. 자산 · 다른 무드 · 출력은 .cache/ 아래가 기본이고 --assets --runtime --others --out으로 바꾼다.
 * 무드마다 다른 것은 moods.json, 이번 회차만의 것은 run.json에 적는다. 이 파일에 무드 이름을 넣지 말 것.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import sharp from 'sharp';
import { auditPage, LIMITS } from '../../../scripts/audit-moods.mjs';
import { closeChrome, launchChrome } from '../../../scripts/headless-chrome.mjs';
import { renderSketches } from './sketch.mjs';
import { SAMPLE_TICKETS } from '../../../src/constants/sampleTickets.ts';
import { drawingPage, layoutPage, slotsPage } from './page.mjs';
import { auditCases, fillTemplate, flat } from './template.mjs';
import { ALIAS, keysIn, missing } from './values.mjs';

const HERE = import.meta.dir, CACHE = join(HERE, '.cache');
const argv = process.argv.slice(2), CMD = argv[0];
const AUDIT = CMD === 'audit';
if (!['audit', 'init', 'ideas', 'measure', 'moods', 'pack', 'tally', 'check'].includes(CMD)) throw new Error('명령: audit · init · ideas · measure · moods · pack · tally · check');
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && !argv[i + 1]) throw new Error(`--${name} 값 필요`);
  return i < 0 ? undefined : argv[i + 1];
};
const arg = (name, fallback) => (opt(name) ? resolve(opt(name)) : fallback);
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const save = (f, v) => writeFileSync(f, JSON.stringify(v, null, 2));
const md5 = (v) => createHash('md5').update(v).digest('hex');
/** 그림들을 번호 순서대로 격자 한 장에 앉힌다. */
const grid = (imgs, cols, w, h, g = 16, bg = '#8a8a8a') =>
  sharp({ create: { width: cols * (w + g) + g, height: Math.ceil(imgs.length / cols) * (h + g) + g, channels: 3, background: bg } })
    .composite(imgs.map((input, i) => ({ input, left: g + (i % cols) * (w + g), top: g + Math.floor(i / cols) * (h + g) }))).png();
const ASSETS = arg('assets', join(CACHE, 'blobs')), RUNTIME = arg('runtime', join(CACHE, 'dc-runtime.js')), OTHERS = arg('others', join(CACHE, 'moods'));
const PROFILES = json(join(HERE, 'moods.json'));
const profile = (mood) => PROFILES[mood] ?? (() => { throw new Error(`moods.json에 ${mood} 없음`); })();
const CRITICS = ['critic-a', 'critic-b'];

// ── 새 회차 ── 후보 없이 시작한다. 기준판만 재고 비평받으면 그것이 현행 무드의 감사다. 고치기로 하면 candidates를 더한다.
if (CMD === 'init') {
  const [, list, name] = argv, moods = (list ?? '').split(',').filter(Boolean), dir = join(HERE, 'runs', name ?? '');
  if (!moods.length || !name) throw new Error('init <무드[,무드…]> <run 이름>');
  moods.forEach(profile);
  if (existsSync(dir)) throw new Error(`이미 있음: ${dir}`);
  const sheets = moods.map((mood, i) => {
    const src = join(OTHERS, `${mood}.dc.html`);
    if (!existsSync(src)) throw new Error(`시안 없음: ${src}. 캔버스에서 먼저 받을 것(SKILL.md "캔버스에서 받기")`);
    return { mood, file: i ? `baseline-${mood}.dc.html` : 'baseline.dc.html', html: readFileSync(src, 'utf8') };
  });
  const lack = [...new Set(sheets.flatMap((x) => x.html.match(/_blob\/[0-9a-f]{32}/g) ?? []))].map((x) => x.slice(6)).filter((x) => !existsSync(join(ASSETS, x)));
  if (lack.length || !existsSync(RUNTIME)) throw new Error(`캔버스에서 더 받을 것: ${[...lack, ...(existsSync(RUNTIME) ? [] : ['dc-runtime.js'])].join(' ')}`);
  mkdirSync(dir, { recursive: true });
  for (const x of sheets) writeFileSync(join(dir, x.file), x.html);
  const plates = sheets.slice(1).map(({ mood, file }) => ({ id: mood, mood, name: '현행', file }));
  save(join(dir, 'run.json'), { id: name, mood: moods[0], gates: { visitMedianMin: 3, visitMax: 20 }, baseline: { name: '현행', file: 'baseline.dc.html' }, ...(plates.length && { plates }), candidates: [] });
  // 판이 여럿인 결과표는 판마다 한 열이다.
  const fill = { mood: moods.join(' · '), run: name, plates: moods.join(' | '), dashes: moods.map(() => '---').join('|'), blanks: moods.map(() => '').join(' | ') };
  for (const f of ['brief', 'result']) {
    const from = f === 'result' && plates.length ? 'result-plates' : f;
    writeFileSync(join(dir, `${f}.md`), readFileSync(join(HERE, 'templates', `${from}.md`), 'utf8').replace(/\{\{(\w+)\}\}/g, (all, k) => fill[k] ?? all));
  }
  console.log(`${dir}\n다음: brief.md를 채우고 measure`);
  process.exit(0);
}

const selected = AUDIT ? (argv[1] === 'all' ? Object.keys(PROFILES) : [...new Set((argv[1] ?? '').split(','))]) : [];
for (const id of selected) if (!Object.hasOwn(PROFILES, id)) throw new Error('audit 무드 이름 오류: ' + id);
const RUN = AUDIT ? OTHERS : [resolve(argv[1] ?? ''), join(HERE, 'runs', argv[1] ?? '')].find((d) => argv[1] && existsSync(join(d, 'run.json')));
if (!RUN) throw new Error(`run.json 없음: ${argv[1]}`);
const own = AUDIT ? { id: 'audit-' + selected.slice().sort().join(','), candidates: [] } : json(join(RUN, 'run.json'));
const run = AUDIT ? own : { ...profile(own.mood), ...own };
const OUT = arg('out', join(CACHE, 'out', run.id));
// 판: 함께 재는 짝(세로판 · 가로판 따위). 첫째는 baseline이고 run.plates가 없으면 그 하나뿐이다.
const plates = AUDIT ? [] : [{ ...run.baseline, id: 'baseline' }, ...(run.plates ?? [])];
const multi = plates.length > 1;
const moodOf = (t) => t.mood ?? run.mood;
const plateOf = (t) => plates.find((p) => moodOf(p) === moodOf(t));
// 다른 판의 무드는 moods.json의 제 칸을 쓰고, run.json이 그 위를 덮는다.
const conf = (t) => AUDIT ? profile(t.mood) : (moodOf(t) === run.mood ? run : { ...profile(t.mood), ...own });
plates.forEach((p) => profile(moodOf(p)));
for (const c of run.candidates) if (!plateOf(c)) throw new Error(`${c.id}: ${moodOf(c)}의 판(run.json plates)이 없다`);
// 판정 대상: 후보가 있으면 후보, 없으면 현행 판.
const subjects = run.candidates.length ? run.candidates : plates;
// 둘째 대상부터 비평 폴더와 무드 판 이름에 번호를 붙인다. 이름에 무드가 새지 않게 번호만 쓴다.
const suffix = (i) => (i ? `-${i + 1}` : '');
const chosen = () => {
  const id = opt('candidate') ?? subjects[0].id, i = subjects.findIndex((x) => x.id === id);
  if (i < 0) throw new Error(`--candidate 모르는 id: ${id} (${subjects.map((x) => x.id).join(' · ')})`);
  return { c: subjects[i], sfx: suffix(i) };
};

// ── 수정 횟수 ── run 폴더의 rounds.json에 후보별 해시를 차례로 쌓는다. 첫 렌더 뒤에 후보가 바뀔 때마다 수정 1회다.
// 비평 전에 스스로 고친 것도 센다. 상한은 2회. 소유자가 더 허락하면 그 말을 run.json roundsAccepted에, 새 상한을 maxRounds에 적는다.
const roundsFile = (dir) => join(dir, 'rounds.json');
const readRounds = (dir) => (existsSync(roundsFile(dir)) ? json(roundsFile(dir)) : { renders: {}, critique: null });
const sha = (file) => createHash('sha256').update(readFileSync(file, 'utf8')).digest('hex').slice(0, 12);
/** measure · moods · tally가 함께 도는 동안 서로의 칸을 덮지 않게, 잠그고 새로 읽어 고친다. */
const updateRounds = (change) => {
  const lock = `${roundsFile(RUN)}.lock`;
  for (let i = 0; ; i++) {
    try { writeFileSync(lock, '', { flag: 'wx' }); break; } catch (e) { if (e.code !== 'EEXIST' || i >= 200) throw e; Bun.sleepSync(25); }
  }
  try { save(roundsFile(RUN), change(readRounds(RUN))); } finally { rmSync(lock); }
};
/** 렌더와 판정에 쓰는 입력의 지문. 잰 뒤에 바뀌면 그 측정값은 지금 것이 아니다. */
const inputs = () => md5(JSON.stringify([run.cases, run.visitFilm, plates.map((p) => [p.id, moodOf(p), p.file, ...['omits', 'exempt', 'decorative', 'columns', 'spacing', 'controls'].map((k) => conf(p)[k]), ...(conf(p).posterRatio ? [conf(p).posterRatio] : [])])]));
const CAP = run.roundsAccepted ? run.maxRounds ?? 2 : 2;
/** 합격선에 못 미친 것: [result.md의 축, 이유, 참고로만 볼 것인가]. measure의 출력과 check가 함께 쓴다. */
const shortfalls = (row, c) => [
  ['조판 완성도', row.violations.length && `인쇄 규격 위반 ${row.violations.length}건`],
  ['정보 수용성', row.missing.length && `값 누락 ${row.missing.length}건`],
  ['관람 회차 반영', row.visitMedian < run.gates.visitMedianMin && `회차 차이 중앙값 ${row.visitMedian}`, !conf(c).visitRequired],
  ['관람 회차 반영', row.visitMax > run.gates.visitMax && `회차 차이 최대 ${row.visitMax}`],
].filter(([, why]) => why);

// ── 마무리 검사: 글로만 적힌 규칙을 여기서 막는다 ──
if (CMD === 'check') {
  const log = readRounds(RUN), bad = [];
  const result = existsSync(join(RUN, 'result.md')) ? readFileSync(join(RUN, 'result.md'), 'utf8') : '';
  const rows = result.split('\n').filter((l) => l.startsWith('|')).map((l) => l.split('|').slice(1, -1).map((x) => x.trim()));
  for (const axis of ['조형 정체성', '독창성 · 중복성', '조판 완성도', '영화 독립성', '관람 회차 반영', '정보 수용성', '소장 가치', '뜻 읽힘']) {
    // 판이 여럿이면 | 축 | 판마다 결과 | 같은 규칙 | 근거 |
    const ok = ([a, ...r]) => {
      if (a !== axis || (multi && r.length !== plates.length + 2)) return false;
      const marks = multi ? r.slice(0, -2) : r.slice(0, 1), why = multi ? r.at(-1) : r[1];
      return marks.every((x) => /^(통과|약함|실패|미확인)$/.test(x)) && (!multi || /^(같음|다름|미확인)$/.test(r.at(-2))) && why;
    };
    if (!rows.some(ok)) bad.push(`result.md 표에 "${axis}"의 결과나 근거가 없다`);
  }
  const verdict = (axis, c) => rows.find(([a]) => a === axis)?.[1 + plates.indexOf(multi ? plateOf(c) : plates[0])];
  const metrics = existsSync(join(RUN, 'metrics.json')) ? json(join(RUN, 'metrics.json')) : null;
  if (metrics?.inputs && metrics.inputs !== inputs()) bad.push('잰 뒤에 입력(run.json · moods.json)이 바뀌었다. measure를 다시 돌릴 것');
  if (run.candidates.length && run.candidates.every((c) => c.dropped)) bad.push('남은 후보가 없다: 후보가 모두 dropped다');
  if (multi) {
    if (!metrics?.sameRules) bad.push('metrics.json에 판끼리 맞댄 결과(sameRules)가 없다');
    for (const [axis, rules] of [['정보 수용성', ['빠지는 값', '라벨이 보여 주는 값', '칸의 자리 고정']], ['조판 완성도', ['잘림 · 규격 위반']]]) {
      const split = (metrics?.sameRules ?? []).filter((r) => rules.includes(r.rule) && !r.same).map((r) => r.rule);
      if (split.length && rows.find(([a]) => a === axis)?.at(-2) === '같음') bad.push(`판끼리 다른데(${split.join(', ')}) "${axis}"의 같은 규칙이 같음으로 적혀 있다`);
    }
  }
  for (const c of subjects) {
    if (c.dropped) continue; // 떨어뜨린 후보. 이유는 run.json에 남는다.
    const list = log.renders[c.id] ?? [], now = sha(join(RUN, c.file)), n = list.length - 1;
    if (list.at(-1) !== now) bad.push(`${c.id}: 지금 파일을 재지 않았다`);
    if (n > CAP) bad.push(`${c.id}: 수정 ${n}회, 상한 ${CAP}회`);
    const seen = log.critique?.[c.id];
    if (seen?.file !== now) bad.push(`${c.id}: 지금 모습은 비평받지 않았다`);
    else {
      if (!seen.controlOk) bad.push(`${c.id}: 비평가 시험 불합격`);
      if (new Set(seen.models).size < 2) bad.push(`${c.id}: 비평가 둘이 같은 모델이다(${seen.models?.[0] ?? '기록 없음'})`);
    }
    if (log.moods?.[c.id] !== now) bad.push(`${c.id}: 지금 모습을 다른 무드와 나란히 보지 않았다`);
  }
  // 측정 결과와 대조한다. 고친 후보는 합격선을 넘어야 끝나고, 감사는 넘지 못해도 되지만 그 사실이 표에 있어야 한다.
  for (const c of subjects) {
    if (c.dropped) continue;
    const row = metrics?.rows.find((x) => x.id === c.id);
    if (!row || metrics.templates[c.id] !== sha(join(RUN, c.file))) { bad.push(`${c.id}: 지금 파일의 측정 결과(metrics.json)가 없다`); continue; }
    if (JSON.stringify(metrics.gates) !== JSON.stringify(run.gates)) bad.push(`${c.id}: 잰 뒤에 합격선이 바뀌었다`);
    for (const [axis, why, optional] of shortfalls(row, c)) {
      if (verdict(axis, c) === '통과') bad.push(`${c.id}: ${why}인데 "${axis}"가 통과로 적혀 있다`);
      if (run.candidates.length && !optional) bad.push(`${c.id}: 합격선 미달, ${why}`);
    }
  }
  console.log(bad.length ? bad.map((x) => `X ${x}`).join('\n') : 'O 빠진 규칙 없음');
  process.exit(bad.length ? 1 : 0);
}

// ── 스케치 판 ── 완성본을 만들기 전에 소유자가 방향을 고르는 그림. 점수도 합격선도 없다.
if (CMD === 'ideas') {
  const dir = join(RUN, 'ideas'), files = existsSync(dir) ? readdirSync(dir).filter((f) => /\.(svg|html)$/.test(f)).sort() : [];
  if (!files.length) throw new Error(`스케치 없음: ${dir}/*.svg 또는 *.html`);
  // HTML 스케치는 먼저 그림으로 만든다. 한 장씩 크게 볼 수 있게 OUT/ideas에 남긴다.
  const shots = join(OUT, 'ideas'), name = (f) => f.replace(/\.\w+$/, ''), src = (f) => (f.endsWith('.html') ? join(shots, `${name(f)}.png`) : join(dir, f));
  const pages = files.filter((f) => f.endsWith('.html'));
  mkdirSync(shots, { recursive: true });
  if (pages.length) await renderSketches(pages.map((f) => ({ html: join(dir, f), png: src(f) })));
  // 두 판을 나란히 그린 스케치는 가로로 길다. 정사각 칸에 넣으면 작아져 칸을 스케치의 비율에 맞춘다.
  const { width, height } = await sharp(src(files[0])).metadata(), wide = width > height * 1.3;
  const box = pages.length ? 1100 : wide ? 760 : 420, tall = wide ? Math.round((box * height) / width) : box, label = 44, bg = '#d9d9d9';
  const text = (s) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${box}" height="${label}"><text x="${box / 2}" y="32" text-anchor="middle" font-family="sans-serif" font-size="28" font-weight="700">${s}</text></svg>`);
  mkdirSync(OUT, { recursive: true });
  const cards = await Promise.all(files.map((f) => sharp(src(f), { density: 144 }).resize(box, tall, { fit: 'contain', background: bg }).extend({ top: label, background: bg }).composite([{ input: text(name(f)), left: 0, top: 0 }]).png().toBuffer()));
  await grid(cards, Math.min(pages.length ? 2 : wide ? 3 : 4, files.length), box, tall + label, 24, bg).toFile(join(OUT, 'ideas.png'));
  console.log(`${join(OUT, 'ideas.png')}\n소유자가 고르면 run.json direction에 그 말을 적고 완성본을 만든다`);
  process.exit(0);
}

// 섞는 순서는 회차 이름에서 나와, 다시 돌려도 같다.
const seeded = (x) => md5(run.id + x);

// ── 비평 자료 ── 이름 · 측정값 · 의도가 새지 않게 번호만 붙여 복사하고, 지시문은 critic.md 하나만 쓴다.
if (CMD === 'pack') {
  const { c, sfx } = chosen();
  const { templates: seen, cards: drawn } = json(join(RUN, 'metrics.json')), now = sha(join(RUN, c.file));
  if (seen[c.id] !== now) throw new Error(`${c.id}: 지금 파일로 measure를 다시 돌릴 것`);
  if (readRounds(RUN).moods?.[c.id] !== now) throw new Error(`${c.id}: 지금 파일로 moods를 먼저 돌릴 것`);
  // 폴더를 훑으면 지난 실행의 카드(지운 cases 따위)가 섞인다.
  if (!drawn) throw new Error('metrics.json에 그린 카드 목록이 없다. measure를 다시 돌릴 것');
  const cards = drawn.filter((k) => k.startsWith(`${c.id}__visits__`) || k.startsWith(`${c.id}__cases__`)).map((k) => `${k}.png`).sort((a, b) => seeded(a).localeCompare(seeded(b)));
  const pairKey = json(join(OUT, 'pairs-key.json'));
  for (const [i, name] of CRITICS.entries()) {
    const dir = join(OUT, `${name}${sfx}`);
    rmSync(dir, { recursive: true, force: true }); // 지난 비평의 답이 남지 않게
    for (const d of ['cards', 'pairs']) mkdirSync(join(dir, d), { recursive: true });
    cards.forEach((f, n) => copyFileSync(join(OUT, 'png', f), join(dir, 'cards', `${String(n + 1).padStart(2, '0')}.png`)));
    const from = join(OUT, i ? 'pairs-ba' : 'pairs-ab');
    for (const f of readdirSync(from).filter((f) => (pairKey[f.replace('.png', '')]?.mood ?? run.mood) === moodOf(c))) copyFileSync(join(from, f), join(dir, 'pairs', f));
    for (const f of ['moods', 'moods-small']) copyFileSync(join(OUT, `${f}${sfx}.png`), join(dir, `${f}.png`));
    copyFileSync(join(OUT, `films-${c.id}.png`), join(dir, 'films.png'));
    copyFileSync(join(OUT, `extremes-${c.id}.png`), join(dir, 'extremes.png'));
    writeFileSync(join(dir, 'prompt.md'), readFileSync(join(HERE, 'critic.md'), 'utf8').replaceAll('{{dir}}', dir));
  }
  // 비평가가 자세히 본 것은 이 후보 하나다. 쌍에서 스친 다른 후보는 비평받은 것으로 치지 않는다.
  save(join(OUT, `packed${sfx}.json`), { id: c.id, file: now, pairs: pairKey });
  save(join(OUT, `cards-key${sfx}.json`), Object.fromEntries(cards.map((f, n) => [String(n + 1).padStart(2, '0'), f.replace('.png', '')])));
  console.log(`${CRITICS.map((n) => join(OUT, `${n}${sfx}`, 'prompt.md')).join('\n')}\n서로 다른 모델 둘에게 하나씩 준다. 결과가 모이면 tally`);
  process.exit(0);
}

// ── 판정 합산(브라우저 없이) ──
if (CMD === 'tally') {
  const models = (opt('models') ?? '').split(',').filter(Boolean);
  if (models.length !== 2) throw new Error('--models <critic-a 모델,critic-b 모델> 필요');
  const { c: who, sfx } = chosen(), dirs = CRITICS.map((c) => join(OUT, `${c}${sfx}`));
  for (const d of dirs) for (const f of ['result.json', 'report.md']) if (!existsSync(join(d, f))) throw new Error(`비평가 답 없음: ${join(d, f)}`);
  // 그 대상 무드의 쌍만 합산한다. 짝은 pack이 그때 본 것을 쓴다 — 뒤에 다시 잰 pairs-key.json은 번호가 다를 수 있다.
  const packed = json(join(OUT, `packed${sfx}.json`));
  const key = Object.fromEntries(Object.entries(packed.pairs ?? json(join(OUT, 'pairs-key.json'))).filter(([, p]) => (p.mood ?? run.mood) === moodOf(who)));
  const [ab, ba] = dirs.map((d) => new Map(json(join(d, 'result.json')).map((x) => [x.pair, x])));
  // ba는 좌우가 반대다. 빠졌거나 tie · cannot_tell이면 그 값을 그대로 남겨 보류가 되게 한다.
  const pick = (row, ids) => ({ left: ids[0], right: ids[1] })[row?.choice] ?? row?.choice ?? '없음';
  const pairs = Object.entries(key).sort(([a], [b]) => a.localeCompare(b)).map(([pair, { ab: ids, kind }]) => {
    const x = pick(ab.get(pair), ids), y = pick(ba.get(pair), [ids[1], ids[0]]);
    return { pair, kind, ids, ab: x, ba: y, result: x === y && ids.includes(x) ? x : '보류' };
  });
  const control = pairs.filter((p) => p.kind === 'control');
  // ids는 좌우를 뒤집은 순서라 자리로는 못 고른다. 결함 카드가 아닌 쪽이 그 판이다.
  const passed = control.filter((p) => p.result === p.ids.find((x) => !x.startsWith('control__'))).length;
  const ok = control.length > 0 && passed === control.length;
  console.log(`control 통과 ${passed} / ${control.length}`);
  if (!ok) console.log('비평가 시험 불합격: 후보 쌍 판정은 참고용으로도 쓰지 말 것');
  for (const p of pairs) console.log(`${p.pair} ${p.kind} ${p.ids.join(' / ')} · ab ${p.ab} · ba ${p.ba} → ${p.result}`);
  // 비평가가 본 모습의 해시와 원문을 run 폴더에 남긴다. 해시는 check가 마지막 파일과 대조하고, 원문은 나중에 소유자의 선택과 대조한다.
  const { id, file } = packed, keep = join(RUN, 'critique');
  updateRounds((log) => ({ ...log, critique: { ...log.critique, [id]: { file, controlOk: ok, models } } }));
  mkdirSync(keep, { recursive: true });
  for (const [i, c] of CRITICS.entries()) writeFileSync(join(keep, `${id}-${c}.md`), `<!-- ${models[i]} · ${file} -->\n${readFileSync(join(dirs[i], 'report.md'), 'utf8')}`);
  save(join(keep, `${id}-tally.json`), { file, models, control: { passed, total: control.length, ok }, pairs, cards: json(join(OUT, `cards-key${sfx}.json`)) });
  process.exit(0);
}

// 방향을 먼저 정해야 후보를 다시 만드는 일을 줄인다.
if ((CMD === 'measure' || CMD === 'moods') && run.candidates.length && !(run.level && run.direction)) throw new Error('후보를 그리기 전에 소유자의 선택이 필요하다: run.json level(디테일 · 구조 · 컨셉)과 direction(소유자의 말)');

const MOODS = CMD === 'moods';
// 선택 인자. 읽기만 한다 — 출력 폴더와 겹치면 덮어쓰게 되니 막는다.
const BEFORE = AUDIT && arg('before', null);
const APPROVED = arg('approved', null);
if (APPROVED && !existsSync(APPROVED)) throw new Error(`--approved 폴더 없음: ${APPROVED}`);
const within = (x, y) => `${x}${sep}`.startsWith(`${y}${sep}`);
if (BEFORE && (!existsSync(join(BEFORE, 'png')) || within(BEFORE, OUT) || within(OUT, BEFORE))) throw new Error('--before는 출력과 겹치지 않는 이전 audit 폴더여야 한다');
if (APPROVED && (within(APPROVED, OUT) || within(OUT, APPROVED))) throw new Error('--approved와 --out은 서로 밖에 둘 것');
// 무드 비교는 따로 그린다. 측정과 동시에 돌려도 서로 덮어쓰지 않는다.
const PNG = join(OUT, MOODS ? 'png-moods' : 'png');
mkdirSync(PNG, { recursive: true });
const PUBLIC = resolve(import.meta.dir, '../../../public');

// ── 입력 묶음: 영화 6 · 회차 4 · 극단값 5 ──
const film = (id) => SAMPLE_TICKETS.find((t) => t.id === id);
const seen = film(run.visitFilm ?? 'stub');
const visit = (date, time, theater, screen, seat, booking) => flat(seen, { date, time, theater, screen, seat, booking, quote: '건너편의 불빛이 먼저 도착했다' });
const long = film('35mm');
const FIXTURES = {
  films: Object.fromEntries(SAMPLE_TICKETS.map((t) => [t.id, flat(t)])),
  visits: {
    morning: visit('2025.07.06', '10:10', '롯데시네마 월드타워', '수퍼플렉스', 'K열 18번', '20250706-1187'),
    afternoon: visit('2025.08.15', '14:00', 'CGV 왕십리', 'IMAX관', 'G열 10번', '20250815-0731'),
    evening: visit('2026.01.11', '19:40', '메가박스 코엑스', 'Dolby Cinema관', 'A열 1번', '20260111-2093'),
    night: visit('2025.07.05', '22:30', 'CGV 인천', 'ScreenX관', 'D열 4번', '20250705-0442'),
  },
  extremes: {
    full: flat(long, { actors: film('editorial').movieInfo.actors, quote: film('criterion').movieInfo.quote, booking: '2026-0802-1610-F09', release: '2025.09.12', reissue: '2026.07.24', theater: film('35mm-landscape').movieInfo.theater }),
    sparse: flat(film('minimal'), { og: '', actors: '', release: '', reissue: '', runtime: '', rating: '', signature: '', screen: '' }),
    seats: visit('2025.07.05', '22:30', 'CGV 인천', 'ScreenX관', 'D열 4번, 5번', '20250705-0442'),
    notime: visit('2025.07.05', '', 'CGV 인천', 'ScreenX관', 'D열 4번', ''),
    noseat: visit('2025.07.05', '22:30', 'CGV 인천', 'ScreenX관', '', ''),
  },
};
// 후보가 데이터에 따라 갈라지는 자리를 더 보고 싶을 때: run.json의 cases = { 이름: [날짜, 시각, 극장, 상영관, 좌석, 예매번호] }
if (run.cases) FIXTURES.cases = Object.fromEntries(Object.entries(run.cases).map(([k, v]) => [k, visit(...v)]));

const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toLch = (r, g, b) => {
  [r, g, b] = [r, g, b].map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
};
const toHex = (L, C, h) => {
  const a = C * Math.cos((h * Math.PI) / 180), b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return '#' + [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((x) => Math.min(1, Math.max(0, x)))
    .map((x) => Math.round((x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055) * 255).toString(16).padStart(2, '0')).join('');
};
/** 포스터의 대표 색상만 따온다. ACC는 글자용(어둡게), ACC_F는 면용. 유채색이 4% 미만이면 먹. */
async function accent(poster) {
  const { data } = await sharp(join(PUBLIC, poster)).resize(80, 80, { fit: 'inside' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const bins = Array(36).fill(0);
  let chroma = 0;
  for (let i = 0; i < data.length; i += 3) {
    const [L, C, h] = toLch(data[i], data[i + 1], data[i + 2]);
    if (C > 0.05 && L > 0.2 && L < 0.92) { chroma++; bins[Math.floor(h / 10) % 36] += C; }
  }
  if (chroma / (data.length / 3) < 0.04) return { ACC: '#1A1612', ACC_F: '#1A1612', ACC_ON: '#F4EDE0' };
  const hue = bins.indexOf(Math.max(...bins)) * 10 + 5, warm = hue >= 40 && hue <= 115;
  return { ACC: toHex(0.46, 0.11, hue), ACC_F: warm ? toHex(0.62 + ((hue - 40) / 75) * 0.2, 0.15, hue) : toHex(0.46, 0.14, hue), ACC_ON: warm ? '#1A1612' : '#F4EDE0' };
}

// 후보가 있으면 무드 비교도 렌더다. 같은 상한을 지키고 같은 자리에 센다.
const counted = !AUDIT && (!MOODS || run.candidates.length > 0);
const drawnNow = counted ? subjects.map((c) => [c.id, sha(join(RUN, c.file))]) : [];
const addRender = (renders, [id, now]) => {
  const list = renders[id] ?? [];
  return list.at(-1) === now ? renders : { ...renders, [id]: [...list, now] };
};
for (const [id, now] of drawnNow) {
  const list = readRounds(RUN).renders[id] ?? [];
  if (list.at(-1) !== now && list.length > CAP) throw new Error(`${id}: 수정 상한 ${CAP}회를 다 썼다. 남은 문제는 result.md에 적어 넘기거나, 소유자가 허락한 말과 새 상한을 run.json roundsAccepted · maxRounds에 적는다`);
}
// 무드 비교: 후보와 다른 무드를 같은 영화 · 같은 회차로 그린다. 포스터 blob은 시안마다 다르므로 파일에서 읽는다.
const masters = selected.flatMap((mood) =>
  Object.entries(profile(mood).variants ?? { default: {} }).map(([variant, props]) => ({
    id: mood + '__' + variant, file: mood + '.dc.html', mood, variant, props,
  }))
);
const templates = AUDIT ? masters : MOODS
  ? [...subjects, ...readdirSync(OTHERS).filter((f) => f.endsWith('.dc.html') && !subjects.some((c) => f === `${moodOf(c)}.dc.html`)).sort().map((f) => ({ id: f.replace('.dc.html', ''), path: join(OTHERS, f) }))]
  : [...plates, ...run.candidates];
const blobs = {};
const pages = {};
const cells = [];
const hashes = {};
/** 판의 사진 자리와 방향이 반대인 견본 포스터는 그 비율로 잘라 넣는다(moods.json posterRatio). 앱의 크롭 프리셋도 자리의 방향을 따른다. */
async function posterFor(src, ratio) {
  const file = join(PUBLIC, src), { width, height } = await sharp(file).metadata();
  if (!ratio || width > height === ratio > 1) return { id: md5(src), file };
  const id = md5(`${src}@${ratio}/2`), cut = join(OUT, 'posters', `${id}.jpg`);
  const [w, h] = width / height > ratio ? [Math.round(height * ratio), height] : [width, Math.round(width / ratio)];
  mkdirSync(join(OUT, 'posters'), { recursive: true });
  if (!existsSync(cut)) await sharp(file).resize(w, h, { fit: 'cover', position: ratio > 1 ? 'centre' : 'attention' }).jpeg({ quality: 92 }).toFile(cut);
  return { id, file: cut };
}
for (const t of templates) {
  const src = readFileSync(t.path ?? join(RUN, t.file), 'utf8');
  hashes[t.id] = createHash('sha256').update(src).digest('hex').slice(0, 12);
  const groups = MOODS ? { visits: { night: FIXTURES.visits.night, afternoon: FIXTURES.visits.afternoon }, films: { minimal: FIXTURES.films.minimal } } : FIXTURES;
  const inputs = AUDIT ? auditCases.map((c) => ['cases', c.id, c.f, c]) :
    Object.entries(groups).flatMap(([group, set]) => Object.entries(set).map(([name, f]) => [group, name, f]));
  for (const [group, name, f, logos] of inputs) {
    const { id, file } = await posterFor(f.poster, (t.path ? PROFILES[t.id] : conf(t))?.posterRatio);
    blobs[id] = file;
    let html, base;
    try { ({ html, base } = fillTemplate(src, f, id, t.props, logos)); } catch (e) { throw new Error(`${t.path ?? t.file}: ${e.message}`); }
    for (const [k, v] of Object.entries(await accent(f.poster))) html = html.replace(new RegExp(`\\b${k} = '#[0-9a-fA-F]{6}'`, 'g'), `${k} = '${v}'`);
    const key = `${t.id}__${group}__${name}`;
    pages[key] = html;
    cells.push({ key, mood: t.mood, variant: t.variant, t: t.id, group, name, f, base, conf: conf(t), ctl: group === 'visits' && name === 'night' && plates.includes(t) && t });
  }
}

// ── 렌더 + 측정 ──
const MIME = (b) => (b[0] === 0x3c ? 'image/svg+xml' : b[0] === 0xff ? 'image/jpeg' : b[0] === 0x89 ? 'image/png' : b.toString('latin1', 0, 4) === 'wOF2' ? 'font/woff2' : b.toString('latin1', 0, 4) === 'wOFF' ? 'font/woff' : b.toString('latin1', 0, 4) === 'RIFF' ? 'image/webp' : 'application/octet-stream');
// Carbon과 Fluent 2의 공개 간격표를 합친 것. 무드가 따로 정하면 moods.json spacing으로 바꾼다.
const SPACING = [2, 4, 6, 8, 10, 12, 16, 20, 24, 28, 32, 36, 40, 48, 52, 56, 64, 80, 96, 160];
// 비평가 시험용 결함. 무엇을 밀지는 moods.json controls가 준다(셀렉터, 또는 [셀렉터, 이동]).
const DEFECTS = { overlap: '0 -40px', align: '17px 0', space: '0 26px' };
const controlsOf = (t) => Object.keys(DEFECTS).filter((k) => conf(t).controls?.[k]);
const controlName = (p, k) => `control__${k}${p.id === 'baseline' ? '' : `__${p.id}`}`;
const cardOf = (p) => `${p.id}__visits__night`;
const CONTROL_CELL = !AUDIT && cardOf(plates[0]);

// 바깥 글꼴은 한 번만 받아 모든 카드에 돌려 쓴다. 카드마다 받으면 느리고, 한 장만 늦어도 측정이 멈춘다.
const fonts = new Map();
const font = (url, ua) => {
  if (!fonts.has(url)) fonts.set(url, fetch(url, { headers: { 'user-agent': ua } }).then(async (r) => {
    // 오류 응답을 글꼴로 넘기면 대체 글꼴로 재어진다. 실패로 쳐서 캐시에서 지운다.
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return { status: r.status, contentType: r.headers.get('content-type') ?? '', headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(await r.arrayBuffer()) };
  }));
  return fonts.get(url);
};

async function shoot(browser, cell) {
  const page = await browser.newPage(), lost = [];
  try {
    await page.setViewport({ width: 1700, height: 1700, deviceScaleFactor: 1 });
    await page.setRequestInterception(true);
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.protocol === 'data:' || u.protocol === 'blob:') return r.continue();
      if (/(^|\.)fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) return font(r.url(), agent).then((x) => r.respond(x), () => { fonts.delete(r.url()); lost.push(r.url()); return r.abort(); });
      if (u.hostname !== 'lab.local') return r.abort();
      if (u.pathname === '/project/cell.dc.html') return r.respond({ contentType: 'text/html; charset=utf-8', body: pages[cell.key] });
      if (u.pathname === '/project/support.js') return r.respond({ contentType: 'text/javascript; charset=utf-8', body: readFileSync(RUNTIME) });
      const id = u.pathname.match(/^\/_blob\/([0-9a-f]{32})$/)?.[1];
      const f = id && (blobs[id] ?? join(ASSETS, id));
      if (!f || !existsSync(f)) {
        if (id) lost.push(id);
        return r.respond({ status: 404, body: '' });
      }
      const body = readFileSync(f);
      return r.respond({ contentType: MIME(body), body });
    });
    await page.goto('http://lab.local/project/cell.dc.html', { waitUntil: 'networkidle0', timeout: 60000 });
    await page.waitForSelector('[data-name="ticket"]', { timeout: 15000 });
    const box = await page.evaluate(async (id, deco, title) => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((i) => i.decode().catch(() => null)));
      const t = document.querySelector('[data-name="ticket"]');
      t.dataset.sample = id;
      const c = t.cloneNode(true);
      c.style.cssText += ';position:fixed;left:-9999px;top:0';
      deco.forEach((s) => c.querySelectorAll(s).forEach((e) => e.remove()));
      document.body.append(c);
      delete c.dataset.sample;
      const text = c.innerText;
      c.remove();
      const r = t.getBoundingClientRect();
      // 제목 글자 크기: 제목 글을 담은 가장 안쪽 요소들 가운데 가장 큰 것
      const flat = (v) => v.replace(/\s+/g, '');
      const titlePx = Math.max(0, ...[...t.querySelectorAll('*')]
        .filter((e) => flat(e.textContent) === flat(title) && !deco.some((s) => e.closest(s)))
        .map((e) => parseFloat(getComputedStyle(e).fontSize)));
      return { x: r.x, y: r.y, width: r.width, height: r.height, text, titlePx };
    }, cell.key, cell.conf.decorative ?? [], cell.f.title);
    // 그리기가 덜 끝난 채 찍히면 카드가 조각나거나 일부가 빈다. 연달아 찍은 두 장이 같을 때만 저장한다.
    const shoot = () => page.screenshot({ clip: { x: box.x, y: box.y, width: box.width, height: box.height }, captureBeyondViewport: true });
    const snap = async (name) => {
      let last = await shoot();
      for (let i = 0; i < 6; i++) {
        const next = await shoot();
        if (Buffer.compare(last, next) === 0) return writeFileSync(join(PNG, `${name}.png`), next);
        last = next;
      }
      throw new Error(`${name}: 화면이 멈추지 않아 찍지 못함`);
    };
    await snap(cell.key);
    // smallText: 작은 글자만 허락한다. 자리 · 겹침 · 누락은 그대로 본다.
    await page.evaluate((list) => list.forEach((sel) => document.querySelectorAll(sel).forEach((e) => e.setAttribute('data-small-text', ''))), cell.conf.smallText ?? []);
    const [audit] = await page.evaluate(auditPage, LIMITS);
    // 글꼴이나 그림을 못 받은 카드는 대체 글꼴로 재어져 멀쩡해 보인다. 못 그린 것으로 쳐서 다시 그린다.
    const renderFailed = audit.renderFailed || (lost.length ? `못 받음 ${lost.join(' ')}` : false), lack = missing(cell, box.text);
    // 무드 비교는 그림과 빠진 값만 쓴다.
    if (MOODS) return { missing: lack, renderFailed };
    // 소유자가 예외로 둔 영역(run.json exempt, [위, 아래] px)의 글자 크기 · 가장자리 위반은 뺀다.
    const body = audit.violations.filter((v) => !['font-size', 'edge'].includes(v.rule) || !(cell.conf.exempt ?? []).some(([a, b]) => v.rect[1] >= a && v.rect[1] <= b));
    const drawing = await page.evaluate(drawingPage, LIMITS.minLinePx);
    const violations = [...body.map((v) => `${v.rule}:${v.text}(${v.value})`), ...drawing];
    if (AUDIT) return { missing: lack, violations, renderFailed };
    // 새 무드의 moods.json을 채울 때 보는 이름표: data-name마다 카드 안 자리 [x, y, 폭, 높이]
    const names = cell.ctl && (await page.evaluate(() => {
      const t = document.querySelector('[data-name="ticket"]'), o = t.getBoundingClientRect();
      return Object.fromEntries([...t.querySelectorAll('[data-name]')].map((e) => [e.dataset.name, e.getBoundingClientRect()]).map(([n, b]) => [n, [b.x - o.x, b.y - o.y, b.width, b.height].map(Math.round)]));
    }));
    const layout = await page.evaluate(layoutPage, cell.conf.decorative ?? [], cell.conf.columns ?? null, cell.conf.spacing ?? SPACING);
    const slots = await page.evaluate(slotsPage, cell.conf.decorative ?? []);
    // 결함은 측정을 다 마친 뒤에 넣는다. translate 속성은 시안의 transform을 덮지 않는다.
    if (cell.ctl) for (const k of controlsOf(cell.ctl)) {
      const [sel, by = DEFECTS[k]] = [cell.conf.controls[k]].flat();
      const set = (v) => page.$eval(sel, (e, v) => (e.style.translate = v), v);
      await set(by);
      await snap(controlName(cell.ctl, k));
      await set('');
    }
    return { missing: lack, violations, renderFailed, layout, names, slots, titlePx: box.titlePx };
  } finally {
    await page.close();
  }
}

/** 짧은 변 80px로 줄여 글자가 안 읽히는 크기에서 달라진 화소의 비율(%). */
const thumb = async (key) => {
  const img = sharp(join(PNG, `${key}.png`));
  const { width, height } = await img.metadata(), s = 80 / Math.min(width, height);
  return img.resize(Math.round(width * s), Math.round(height * s)).removeAlpha().raw().toBuffer();
};
const diff = (a, b, over = 32, unit = 10) => {
  let n = 0;
  for (let i = 0; i < a.length; i += 3) if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > over) n++;
  return Math.round((n / (a.length / 3)) * 100 * unit) / unit;
};
async function sheet(file, cols, keys, w = 480) {
  const meta = await sharp(join(PNG, `${keys[0]}.png`)).metadata(), h = Math.round((w * meta.height) / meta.width);
  const imgs = await Promise.all(keys.map((k) => sharp(join(PNG, `${k}.png`)).resize(w, h).png().toBuffer()));
  await grid(imgs, cols, w, h).toFile(join(OUT, file));
}

let chrome, agent;
// 크롬이 도중에 죽으면 같은 브라우저로는 다시 그릴 수 없다. 남은 카드만 새 브라우저로, 두 장씩 한 번 더 그린다.
for (const tabs of [4, 2]) {
  const queue = cells.filter((c) => !c.result || c.result.renderFailed);
  if (!queue.length) break;
  const browser = await launchChrome(['--force-color-profile=srgb']);
  try {
    chrome = await browser.version();
    agent = (await browser.userAgent()).replace('Headless', '');
    await Promise.all(Array.from({ length: tabs }, async () => {
      for (let c; (c = queue.shift()); ) c.result = await shoot(browser, c).catch((e) => ({ renderFailed: String(e) }));
    }));
  } finally {
    await closeChrome(browser);
  }
}

if (AUDIT) {
  const rows = cells.map(({ key, mood, variant, name, result }) => ({ key, mood, variant, case: name, ...result }));
  console.table(rows.map(({ mood, variant, case: name, missing, violations, renderFailed }) => ({
    mood, variant, case: name, missing: missing?.length, violations: violations?.length, renderFailed,
  })));
  save(join(OUT, 'report.json'), { chrome, limits: LIMITS, rows });
  console.log(OUT);
  if (BEFORE) {
    const matches = rows.filter((r) => !r.renderFailed && existsSync(join(BEFORE, 'png', r.key + '.png')));
    if (!matches.length) throw new Error('--before와 이름이 같은 그림이 없다');
    // 한 줄에 전후 두 쌍을 놓고 가로판과 세로판의 비율을 유지한다.
    const imgs = [];
    for (const { key } of matches) for (const dir of [BEFORE, OUT]) {
      imgs.push(await sharp(join(dir, 'png', key + '.png')).resize(420, 420, { fit: 'contain', background: '#8a8a8a' }).png().toBuffer());
    }
    await grid(imgs, Math.min(imgs.length, 4), 420, 420).toFile(join(OUT, 'before-after.png'));
  }
  process.exit(rows.some((r) => r.renderFailed || r.missing.length || r.violations.length) ? 1 : 0);
}

// 못 그린 카드가 있으면 여기서 멈춘다. 빠진 채로 잰 값은 합격처럼 보일 수 있다.
const broken = cells.filter((c) => c.result.renderFailed);
if (broken.length) {
  console.log(broken.map((c) => `못 그림 ${c.key} ${c.result.renderFailed}`).join('\n'));
  process.exit(1);
}
if (counted) updateRounds((log) => ({ ...log, renders: drawnNow.reduce(addRender, log.renders) }));

if (MOODS) {
  // 다른 티켓을 나란히 놓고 비교하지 않게, 회차 값이 안 보이는 시안이 있으면 멈춘다.
  const stray = cells.map((c) => [c.key, c.result.missing.filter((k) => ['date', 'time', 'theater', 'seat'].includes(ALIAS[k] ?? k))]).filter(([, k]) => k.length);
  if (stray.length) {
    console.log(stray.map(([key, k]) => `넣은 값이 안 보임 ${key} ${k.join(' · ')}`).join('\n'));
    process.exit(1);
  }
  // 세로 · 가로 판이 섞여 있어 같은 상자 안에 넣는다. 작은 판은 글자가 안 읽히는 크기(지갑 속에서 흘긋 볼 때)다.
  const board = async (file, box, columns) => {
    // cells는 무드별로 묶여 있다. 무드가 한 열이 되게 행부터 채우는 순서로 바꾼다.
    const per = cells.length / templates.length, mine = columns.map((t) => cells.filter((c) => c.t === t.id));
    const byRow = Array.from(cells, (_, i) => mine[i % templates.length][Math.floor(i / templates.length)]);
    const imgs = await Promise.all(byRow.map((c) => sharp(join(PNG, `${c.key}.png`)).resize(box, box, { fit: 'contain', background: '#8a8a8a' }).png().toBuffer()));
    await grid(imgs, templates.length, box, box, Math.round(box / 12)).toFile(join(OUT, file));
  };
  // 비평가는 1열을 평가 대상으로 보므로 대상마다 그 대상이 첫 열인 판을 따로 만든다.
  for (const [i, c] of subjects.entries()) {
    const columns = [c, ...templates.filter((t) => t !== c)];
    await board(`moods${suffix(i)}.png`, 640, columns);
    await board(`moods-small${suffix(i)}.png`, 150, columns);
  }
  updateRounds((log) => ({ ...log, moods: Object.fromEntries(subjects.map((c) => [c.id, hashes[c.id]])) }));
  console.log(`무드 ${templates.map((t) => t.id).join(' · ')} → ${OUT}/moods.png, moods-small.png`);
  process.exit(0);
}

const visits = Object.keys(FIXTURES.visits);
const base = Object.fromEntries(await Promise.all(plates.map(async (p) => [p.id, await Promise.all(visits.map((v) => thumb(`${p.id}__visits__${v}`)))])));
const rows = [];
for (const t of templates) {
  const mine = cells.filter((c) => c.t === t.id);
  const px = await Promise.all(visits.map((v) => thumb(`${t.id}__visits__${v}`)));
  const pairs = visits.flatMap((_, i) => visits.slice(i + 1).map((__, j) => diff(px[i], px[i + 1 + j]))).sort((a, b) => a - b);
  const change = Math.max(...visits.map((v, i) => diff(px[i], base[plateOf(t).id][i])));
  const list = (k) => mine.flatMap((c) => c.result[k].map((x) => `${c.group}/${c.name} ${x}`));
  rows.push({ id: t.id, name: t.name, missing: list('missing'), violations: list('violations'), visitMin: pairs[0], visitMedian: Math.round((pairs[2] + pairs[3]) * 50) / 100, visitMax: pairs[5], change });
}

const perTemplate = async (fn) => Object.fromEntries(await Promise.all(templates.map(async (t) => [t.id, await fn(cells.filter((c) => c.t === t.id))])));
// 조판 참고 측정: 카드마다 나온 것을 모아 몇 장에서 보였는지 센다. 라벨 간격은 라벨별 최소~최대.
const layout = await perTemplate((mine) => {
  const tally = (k) => Object.fromEntries(Object.entries(mine.flatMap((c) => [...new Set(c.result.layout[k])]).reduce((a, x) => ({ ...a, [x]: (a[x] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]));
  const gaps = {};
  for (const { label, px } of mine.flatMap((c) => c.result.layout.labelGap)) (gaps[label] ??= []).push(px);
  return { offLine: tally('offLine'), labelGap: Object.fromEntries(Object.entries(gaps).map(([k, v]) => [k, [Math.min(...v), Math.max(...v)]])), offScale: tally('offScale') };
});
// 같은 판 기준판의 같은 칸보다 제목이 작아진 칸. 합격선이 아니라 참고 목록 — 자리가 모자라 물러난 흔적이다.
const titleShrunk = await perTemplate((mine) => mine.flatMap((c) => {
  const was = cells.find((b) => b.t === plateOf(templates.find((t) => t.id === c.t)).id && b.group === c.group && b.name === c.name).result.titlePx, now = c.result.titlePx;
  return now < was ? [`${c.group}/${c.name} ${was}→${now}px`] : [];
}));
const raw = (file) => sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const regression = APPROVED && (await perTemplate(async (mine) => {
  const found = [];
  for (const { key } of mine) {
    const old = join(APPROVED, `${key}.png`), now = join(PNG, `${key}.png`);
    if (!existsSync(old) || !existsSync(now)) continue;
    const [a, b] = await Promise.all([raw(old), raw(now)]);
    if (a.info.width === b.info.width && a.info.height === b.info.height) found.push(diff(a.data, b.data, 8, 1000));
  }
  return found.length ? Math.max(...found) : null;
}));
const env = { chrome, platform: process.platform, viewport: { width: 1700, height: 1700 }, dpr: 1 };
const namesOf = (p) => cells.find((c) => c.key === cardOf(p)).result.names;

// ── 같은 규칙인가 ── 판끼리(무드마다 후보가 하나씩이면 그 후보끼리) 같은 이름의 카드를 맞대 본다.
function sameRules() {
  const each = plates.map((p) => run.candidates.filter((c) => moodOf(c) === moodOf(p)));
  const peers = each.every((l) => l.length === 1) ? each.map((l) => l[0]) : plates;
  const mine = (t) => cells.filter((c) => c.t === t.id), card = (c) => `${c.group}/${c.name}`;
  const count = (list) => Object.entries(list.reduce((a, x) => ({ ...a, [x]: (a[x] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
  const times = (list, unit = '') => count(list).map(([k, n]) => `${k}(${n}${unit})`).join(' · ');
  const row = (rule, of, sum) => {
    const maps = peers.map((t) => new Map(mine(t).map((c) => [card(c), of(c, t)])));
    const differs = [...maps[0].keys()].filter((k) => maps.some((m) => m.get(k) !== maps[0].get(k)));
    return { rule, plates: Object.fromEntries(peers.map((t, i) => [t.id, sum([...maps[i]], t) || '없음'])), same: !differs.length, differs };
  };
  const listed = (cards) => cards.filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(' · ');
  const moving = peers.map((t) => {
    const at = {};
    for (const { label, x, y } of mine(t).flatMap((c) => c.result.slots)) (at[label] ??= new Set()).add(`${x},${y}`);
    return Object.entries(at).filter(([, v]) => v.size > 1).map(([k, v]) => [k, v.size]).sort(([a], [b]) => a.localeCompare(b));
  });
  const shrunk = (c, t) => {
    const top = Math.max(...mine(t).map((x) => x.result.titlePx));
    return c.result.titlePx < top ? `${top}→${c.result.titlePx}px` : '';
  };
  return [
    row('빠지는 값', (c) => c.result.missing.map((k) => ALIAS[k] ?? k).sort().join(' '), listed),
    row('잘림 · 규격 위반', (c) => [...new Set(c.result.violations.map((v) => v.split(':')[0]))].sort().join(', '), (cards) => times(cards.flatMap(([, v]) => (v ? v.split(', ') : [])), '장')),
    row('라벨이 보여 주는 값', (c) => c.result.slots.map((s) => `${s.label}=${keysIn(c, s.value)}`).sort().join('\n'), (cards) => {
      const pairs = cards.flatMap(([, v]) => (v ? v.split('\n').map((x) => x.split('=')) : []));
      return [...new Set(pairs.map(([l]) => l))].map((l) => `${l}: ${times(pairs.filter(([x]) => x === l).map(([, k]) => k))}`).join('; ');
    }),
    row('칸의 순서', (c) => c.result.slots.map((s) => s.label).join(' > '), (cards) => {
      const [top, ...rest] = count(cards.map(([, v]) => v));
      return `${top[0] || '라벨 없음'} (${top[1]}장)${rest.length ? `, 다른 순서 ${rest.length}가지` : ''}`;
    }),
    {
      rule: '칸의 자리 고정',
      plates: Object.fromEntries(peers.map((t, i) => [t.id, moving[i].map(([k, n]) => `${k} ${n}자리`).join(' · ') || '모두 고정'])),
      same: new Set(moving.map((m) => JSON.stringify(m.map(([k]) => k)))).size === 1,
      differs: [],
    },
    row('제목이 작아지는 카드', (c, t) => (shrunk(c, t) ? '작음' : ''), (cards, t) => listed(mine(t).map((c) => [card(c), shrunk(c, t)]))),
  ];
}
const same = multi && sameRules();
save(join(RUN, 'metrics.json'), {
  gates: run.gates, inputs: inputs(), env, names: namesOf(plates[0]), templates: hashes, cards: cells.map((c) => c.key), rows, layout, titleShrunk, regression,
  ...(multi && {
    plateNames: Object.fromEntries(plates.map((p) => [p.id, namesOf(p)])),
    slots: await perTemplate((mine) => Object.fromEntries(mine.map((c) => [`${c.group}/${c.name}`, c.result.slots]))),
    sameRules: same,
  }),
});
if (same) {
  const cell = (s) => String(s).replaceAll('|', '\\|'), line = (l) => `| ${l.map(cell).join(' | ')} |`;
  const ids = Object.keys(same[0].plates), moods = ids.map((id) => moodOf(templates.find((t) => t.id === id)));
  const table = [['규칙', ...moods, '같은 규칙인가', '갈린 카드'], ...same.map((r) => [r.rule, ...ids.map((id) => r.plates[id]), r.same ? '같음' : '다름', r.differs.join(' · ') || '—'])].map(line);
  table.splice(1, 0, `|${'---|'.repeat(ids.length + 3)}`);
  writeFileSync(join(RUN, 'rules.md'), `# ${run.id} 같은 규칙\n\n${table.join('\n')}\n`);
}

for (const t of templates) {
  await sheet(`films-${t.id}.png`, 3, Object.keys(FIXTURES.films).map((v) => `${t.id}__films__${v}`));
  await sheet(`extremes-${t.id}.png`, 5, Object.keys(FIXTURES.extremes).map((v) => `${t.id}__extremes__${v}`));
}
// 블라인드 쌍: 그림 안에 이름이 없다. 짝은 pairs-key.json에만 있다.
const bundle = (id) => [...visits.map((v) => `${id}__visits__${v}`), ...Object.keys(FIXTURES.films).slice(0, 4).map((v) => `${id}__films__${v}`)];
// 후보가 하나뿐이면 기준판과 겨룬다. 후보끼리는 같은 무드 안에서만 겨룬다.
// 후보가 없으면(감사) 결함 카드만 섞인다.
const wanted = [
  ...plates.flatMap((p) => {
    const mine = run.candidates.filter((c) => moodOf(c) === moodOf(p)), rivals = mine.length > 1 ? mine : [{ id: p.id }, ...mine];
    return rivals.flatMap((a, i) => rivals.slice(i + 1).map((b) => ({ kind: 'candidate', mood: moodOf(p), ids: [a.id, b.id], sides: [bundle(a.id), bundle(b.id)], cols: 4, w: 300 })));
  }),
  ...plates.flatMap((p) => controlsOf(p).map((k) => ({ kind: 'control', mood: moodOf(p), ids: [p.id, controlName(p, k)], sides: [[cardOf(p)], [controlName(p, k)]], cols: 1, w: 700 }))),
].sort((a, b) => seeded(a.ids.join()).localeCompare(seeded(b.ids.join())));

async function pairImage(sides, cols, w) {
  const g = 16, mid = 60, meta = await sharp(join(PNG, `${sides[0][0]}.png`)).metadata(), h = Math.round((w * meta.height) / meta.width);
  const block = cols * w + (cols - 1) * g, rowCount = Math.ceil(sides[0].length / cols);
  const imgs = await Promise.all(sides.flatMap((keys, side) => keys.map(async (k, i) => ({
    input: await sharp(join(PNG, `${k}.png`)).resize(w, h).png().toBuffer(),
    left: g + side * (block + mid) + (i % cols) * (w + g), top: g + Math.floor(i / cols) * (h + g),
  }))));
  return sharp({ create: { width: g * 2 + block * 2 + mid, height: rowCount * (h + g) + g, channels: 3, background: '#8a8a8a' } }).composite(imgs).png().toBuffer();
}
for (const d of ['pairs-ab', 'pairs-ba']) {
  rmSync(join(OUT, d), { recursive: true, force: true }); // 지난 실행의 번호가 남지 않게
  mkdirSync(join(OUT, d));
}
const pairKey = {};
for (const [i, p] of wanted.entries()) {
  const name = `p${String(i + 1).padStart(2, '0')}`;
  const flip = parseInt(seeded(`side${p.ids.join()}`).slice(0, 2), 16) % 2;
  const order = flip ? [1, 0] : [0, 1];
  writeFileSync(join(OUT, 'pairs-ab', `${name}.png`), await pairImage(order.map((n) => p.sides[n]), p.cols, p.w));
  writeFileSync(join(OUT, 'pairs-ba', `${name}.png`), await pairImage([...order].reverse().map((n) => p.sides[n]), p.cols, p.w));
  pairKey[name] = { ab: order.map((n) => p.ids[n]), kind: p.kind, mood: p.mood };
}
save(join(OUT, 'pairs-key.json'), pairKey);

for (const c of run.candidates) console.log(`${c.id}: 수정 ${readRounds(RUN).renders[c.id].length - 1}회 / 상한 ${CAP}회${run.roundsAccepted ? `(${run.roundsAccepted})` : ''}`);
for (const p of plates) {
  const n = controlsOf(p).length;
  if (n < 3) console.log(`비평가 시험용 결함 ${n}개: moods.json ${moodOf(p)} controls를 채울 것. 자리는 metrics.json ${p.id === 'baseline' ? 'names' : `plateNames.${p.id}`}에 있다`);
}
for (const r of same || []) console.log(`[같은 규칙] ${r.rule}: ${r.same ? '같음' : '다름'}`);
for (const r of rows) {
  console.log(`\n${r.id} ${r.name}\n  회차 차이 최소 ${r.visitMin} 중앙 ${r.visitMedian} 최대 ${r.visitMax} · 기준 대비 변경 ${r.change}${regression?.[r.id] == null ? '' : ` · 승인본과 다른 화소 최대 ${regression[r.id]}%`}`);
  console.log(`  ${shortfalls(r, templates.find((t) => t.id === r.id)).map(([axis, why, optional]) => `${optional ? '[참고]' : 'X'} ${axis}: ${why}`).join('\n  ') || 'O 합격선 통과'}`);
  for (const x of [...r.missing.map((s) => `값 없음 ${s}`), ...r.violations].slice(0, 8)) console.log(`  - ${x}`);
  const y = layout[r.id], some = (o) => Object.entries(o).slice(0, 6).map(([k, n]) => `${k} (${n}장)`).join(' · ') || '없음';
  console.log(`  [참고] 정렬선 밖: ${some(y.offLine)}\n  [참고] 라벨과 값 사이: ${Object.entries(y.labelGap).map(([k, [a, b]]) => `${k} ${a === b ? a : `${a}~${b}`}`).join(' · ') || '없음'}\n  [참고] 간격표 밖: ${some(y.offScale)}`);
}
process.exit(0);
