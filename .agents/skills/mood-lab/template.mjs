import { SAMPLE_CASES } from '../../../src/constants/sampleCases.ts';
import { ALIAS } from './values.mjs';

export const flat = (t, over = {}) => {
  const m = t.movieInfo;
  return {
    poster: t.posterSrc,
    title: m.title, og: m.titleOg, actors: m.actors, release: m.releaseDate || '', reissue: m.isReissue ? m.reissueDate || '' : '',
    date: m.watchDate, time: m.watchTime, theater: m.theater, screen: m.screen, seat: m.seat, runtime: m.runtime,
    rating: m.rating ? m.rating.toFixed(1) : '', booking: m.bookingNumber || '', quote: m.quote || '', signature: m.signature || '',
    ...over,
  };
};

export const auditCases = SAMPLE_CASES.map(({ id, chain, format, ...ticket }) => ({ id, chain, format, f: flat(ticket) }));

// ── 템플릿에 값 넣기 ──
// 시안마다 키 이름과 형(배열 · 숫자)이 달라 원래 값의 모양에 맞춘다.
const shape = (base, f) =>
  Object.fromEntries(Object.entries(base).map(([k, was]) => {
    const v = f[ALIAS[k] ?? k];
    if (v === undefined) throw new Error(`모르는 데이터 키: ${k}`);
    if (Array.isArray(was)) return [k, v ? v.split(/,\s*/) : []];
    if (typeof was === 'number') return [k, v ? +v : 0];
    return [k, k === 'runtime' && !/분/.test(was) ? v.replace('분', '') : v];
  }));

// 같은 그림이 흐림 배경이나 다른 버전에도 쓰여 모든 참조를 함께 바꾼다.
const POSTER = /(?:data-name="poster[^"]*"\s+src="\/|poster[A-Za-z]*['"]?\s*[:=]\s*[^,;]{0,80}?)_blob\/([0-9a-f]{32})/g;
const LOGOS = /(?:color|black|white):\s*\[\s*['"](\/_blob\/[0-9a-f]{32})['"],\s*['"](\/_blob\/[0-9a-f]{32})['"]/g;
const VISIT = /p\.visit \?\? '[^']*'/g;

export function fillTemplate(src, f, poster, props, logos) {
  let html = src.replace(VISIT, "''");
  if (/p\.visit\b/.test(html)) throw new Error('미리보기용 관람 전환(p.visit)을 끌 수 없는 모양이다');
  const posters = new Set(Array.from(src.matchAll(POSTER), (m) => m[1]));
  if (!posters.size) throw new Error('포스터 자리를 못 찾음');
  for (const id of posters) html = html.replaceAll(id, poster);
  if (logos) {
    const pairs = [...src.matchAll(LOGOS)];
    if (!pairs.length) throw new Error('로고 세트를 못 찾음');
    for (const [, chain, format] of pairs) html = html.replaceAll(chain, logos.chain).replaceAll(format, logos.format);
    const tweaks = { ...props, showChain: !!logos.chain, showFormat: !!logos.format };
    html = html.replaceAll('this.props', () => `({...this.props, ...${JSON.stringify(tweaks)}})`);
  }
  let base;
  html = html.replace(/(const D = (?:p\.__data \|\| )?)(\{[\s\S]*?\});/g, (_, prefix, literal) => {
    const data = new Function(`return ${literal}`)();
    base ??= data;
    return prefix + JSON.stringify(shape(data, f)) + ';';
  });
  if (!base) throw new Error('const D 없음');
  return { html, base };
}
