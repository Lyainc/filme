/**
 * 넣은 값이 시안에 찍혔는지 읽는 판정. lab.mjs의 missing(빠진 값)과 keysIn(라벨 칸의 값)이 같은 규칙을 쓴다.
 * 렌더 없이 테스트할 수 있게 따로 둔다.
 */
// 시안마다 키 이름이 달라 견본 값의 이름으로 맞춘다.
export const ALIAS = { titleOg: 'og', releaseDate: 'release', watchDate: 'date', watchTime: 'time', bookingNo: 'booking' };
export const norm = (s) => String(s).replace(/[\s\u2060]+/g, '').toLowerCase();
const DATES = ['date', 'release', 'reissue'];

// ── 날짜 ── 원문(줄바꿈 그대로)에서 표기 하나를 통째로 찾는다. 다른 날짜의 조각이나 긴 숫자의 일부는 맞추지 않는다.
// 영문 · 프랑스어 월 이름과 약어. 차례가 곧 달이다.
const MONTHS = ['january|jan|janvier|janv', 'february|feb|février|févr', 'march|mar|mars', 'april|apr|avril|avr', 'may|mai', 'june|jun|juin', 'july|jul|juillet|juil', 'august|aug|août', 'september|septembre|sept|sep', 'october|octobre|oct', 'november|novembre|nov', 'december|dec|décembre|déc'];
const MON = `(?<!\\p{L})(${MONTHS.join('|')})(?!\\p{L})\\.?`;
const month = (s) => (/^\d/.test(s) ? +s : MONTHS.findIndex((m) => m.split('|').includes(s.toLowerCase())) + 1);
const GAP = '[\\s.,·\\-/]*', SEP = '\\s*[.·\\-/]\\s*', Y = '(\\d{4})(?!\\d)', HEAD = '(?<![\\d.\\-/])(\\d{1,2})';
// [정규식, 연 · 월 · 일이 몇째 묶음인가]
const FORMS = [
  [`(?<!\\d)(\\d{4})${SEP}(\\d{1,2})(?:${SEP}(\\d{1,2}))?(?!\\d)`, 1, 2, 3], // 2025-07-05 · 2025. 7. 5 · 2025-09
  [`(?<!\\d)(\\d{4})\\s*년\\s*(\\d{1,2})\\s*월(?:\\s*(\\d{1,2})\\s*일)?`, 1, 2, 3],
  [`${HEAD}\\s*\\.\\s*(\\d{1,2})\\s*\\.\\s*${Y}`, 3, 2, 1], // 09.05.2026
  [`${HEAD}${GAP}${MON}${GAP}${Y}`, 3, 2, 1], // 5 JUIL 2025 · 05·JUL·2025 · 18-SEP-2026
  [`${MON}${GAP}(\\d{1,2})(?!\\d)${GAP}${Y}`, 3, 1, 2], // July 5, 2025
  // SEP 2025. 같은 줄 앞에 일이 붙어 있으면 그 날짜의 조각이다.
  [`(?<!(?<!\\d)\\d{1,2}[ \\t.·\\-/]{0,3})${MON}${GAP}${Y}`, 2, 1],
].map(([re, y, m, d]) => ({ re: new RegExp(re, 'giu'), y, m, d }));
const datesIn = (text) => FORMS.flatMap(({ re, y, m, d }) => [...text.matchAll(re)].map((x) => ({ y: +x[y], m: month(x[m]), d: +(x[d] ?? 0), span: [x.index, x.index + x[0].length] })));
/** 값의 날짜가 찍힌 자리. 값에 일이 없으면 일 없이 찍힌 것만 맞는다. 날짜로 못 읽는 값은 undefined. */
function dateSpans(text, value) {
  const [want] = datesIn(value);
  if (!want) return undefined;
  const hit = datesIn(text).find((x) => x.y === want.y && x.m === want.m && x.d === want.d);
  return hit ? [hit.span] : null;
}

// ── 좌석 ── 열 글자와 번호 전부. 둘이 다른 요소로 떨어져 있어도 된다.
/** 좌석이 아닌 숫자(날짜 · 예매번호)를 같은 길이의 빈칸으로 지운다. */
const blank = (text) => {
  const s = [...datesIn(text).map((x) => x.span), ...[...text.matchAll(/[A-Za-z\d-]*\d{4,}[A-Za-z\d-]*/g)].map((x) => [x.index, x.index + x[0].length])];
  return s.reduce((t, [a, b]) => t.slice(0, a) + ' '.repeat(b - a) + t.slice(b), text);
};
function seatSpans(text, value) {
  let row;
  const seats = [...value.matchAll(/(?:([A-Za-z]{1,2}|[가-힣](?=\s*열))\s*열?[\s-]*)?(\d{1,3})/g)].map((x) => ({ row: (row = x[1] ?? row), n: +x[2] }));
  // 4–6처럼 이어진 번호는 사이 번호를 쓰지 않는다. 넣은 번호의 처음과 끝이 같을 때만 범위로 읽는다.
  const ns = seats.map((s) => s.n), last = ns.length - 1;
  const clean = blank(text), spans = [];
  const range = last > 0 && ns.every((n, i) => n === ns[0] + i && seats[i].row === seats[0].row) && clean.match(new RegExp(`(?<!\\d)${ns[0]}\\s*[–~-]\\s*${ns[last]}(?!\\d)`));
  if (range) seats.splice(1, last - 1);
  for (const s of seats) {
    // 번호는 홀로 선 숫자여야 한다(22:30 · 4.5 · 4DX의 일부가 아니게).
    const at = (row) => `(?<![A-Za-z\\d])(?:${row})(?![A-Za-z])`, num = range ? range[0].replace(/[–~-]/, '[–~-]') : `(?<!\\d|\\d[.:/\\-–~])0*${s.n}(?!\\d|[A-Za-z]|[.:/\\-–~]\\d)`;
    // 열이 여럿이면 번호 바로 앞의 열이 제 열이어야 한다(D4 · E5가 D5 · E4로 찍힌 것을 잡는다).
    const others = [...new Set(seats.map((x) => x.row))].filter((r) => r && r !== s.row).join('|');
    const want = s.row && others ? [`(${at(s.row)})(?:(?!${at(others)})[\\s\\S])*?(${num})`] : [s.row && at(s.row), num].filter(Boolean);
    for (const re of want) {
      const hit = clean.match(new RegExp(re));
      if (!hit) return null;
      const end = hit.index + hit[0].length;
      spans.push(...(hit[2] ? [[hit.index, hit.index + hit[1].length], [end - hit[2].length, end]] : [[hit.index, end]]));
    }
  }
  return seats.length ? spans : undefined;
}
/** 날짜와 좌석의 자리. 그 밖의 키와 읽을 수 없는 값은 undefined(글자 그대로 찾는다). */
const spansOf = (name, text, value) => (DATES.includes(name) ? dateSpans(text, value) : name === 'seat' ? seatSpans(text, value) : undefined);

/** 넣은 값 가운데 화면에 없는 것. 시안의 D에 없는 값도 센다. 이름은 시안 키가 있으면 그것, 없으면 견본 키. */
export function missing(cell, text) {
  const t = norm(text), has = (v) => t.includes(norm(v));
  return Object.entries(cell.f).filter(([name, v]) => {
    if (name === 'poster' || !v || (cell.conf.omits ?? []).includes(name)) return false;
    if (name === 'actors') return !has(v.split(/,\s*/)[0]);
    if (name === 'runtime') return !has(v.replace(/\D/g, ''));
    if (name === 'screen') return !has(v.replace(/([A-Za-z])\s*관$/, '$1')); // ScreenX관 = ScreenX. 숫자(7관)는 다른 수와 헷갈려 그대로 찾는다.
    const spans = spansOf(name, text, v);
    return spans === undefined ? !has(v) : !spans;
  }).map(([name]) => Object.keys(cell.base).find((k) => (ALIAS[k] ?? k) === name) ?? name);
}

/** 라벨 아래 값이 어느 데이터 키에서 왔는가. 여러 키가 함께면 잇고, 겹치면 가장 긴 일치, 못 찾으면 '?'. */
export function keysIn(cell, value) {
  const t = norm(value), at = (i) => norm(value.slice(0, i)).length;
  const runs = [...value.matchAll(/\d+/g)].map((m) => ({ n: +m[0], span: [at(m.index), at(m.index) + m[0].length] }));
  const found = Object.keys(cell.base).flatMap((k) => {
    const name = ALIAS[k] ?? k, all = cell.f[name], v = name === 'actors' && !t.includes(norm(all)) ? all.split(/,\s*/)[0] : all;
    if (!v || name === 'poster') return [];
    let spans;
    if (name === 'runtime') {
      const hit = (v.match(/\d+/g) ?? []).map((n) => runs.find((r) => r.n === +n));
      spans = hit.length && hit.every(Boolean) && hit.map((r) => r.span);
    } else {
      const own = spansOf(name, value, v), i = t.indexOf(norm(v));
      spans = own === undefined ? i >= 0 && [[i, i + norm(v).length]] : own && own.map(([a, b]) => [at(a), at(b)]);
    }
    return spans ? [{ name, spans, len: spans.reduce((n, [a, b]) => n + b - a, 0) }] : [];
  });
  const taken = [];
  for (const x of found.sort((a, b) => b.len - a.len)) if (!x.spans.some(([a, b]) => taken.some((y) => y.spans.some(([c, d]) => a < d && c < b)))) taken.push(x);
  return taken.sort((a, b) => a.spans[0][0] - b.spans[0][0]).map((x) => x.name).join('+') || '?';
}
