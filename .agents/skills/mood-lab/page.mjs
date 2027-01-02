// 시안 화면 안에서 도는 측정 함수. lab.mjs가 page.evaluate로 넘기므로 바깥 변수를 쓰지 말 것.

/**
 * 조판 참고 측정 셋. 합격선이 아니다 — 일부러 어긋나게 둔 것도 여기 나온다.
 *  offLine  세로 정렬선에 걸리지 않은 요소. 선은 run.json columns, 없으면 두 요소 이상이 함께 쓰는 왼쪽 끝.
 *           글과 그림은 왼쪽 · 가운데 · 오른쪽 중 하나만 걸리면 되고, 칠한 칸은 양 끝이 다 걸려야 한다.
 *  labelGap 영문 대문자 라벨과 바로 아래 값 사이의 글자 잉크 간격.
 *  offScale 간격표에 없는 gap · padding · margin. 음수는 글자 여백 보정으로 보고 뺀다.
 */
export function layoutPage(deco, columns, scale) {
  const ticket = document.querySelector('[data-name="ticket"]'), o = ticket.getBoundingClientRect(), r1 = (v) => Math.round(v * 10) / 10;
  const all = [...ticket.querySelectorAll('*')].filter((e) => !e.closest('svg,style,script,[aria-hidden="true"]') && !deco.some((s) => e.closest(s)) && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
  const name = (e) => e.dataset.name || e.closest('[data-name]')?.dataset.name || '';
  const text = (e) => e.textContent.trim().replace(/\s+/g, ' ');
  const block = (e) => !/^(inline|contents)/.test(getComputedStyle(e).display);
  const leaf = (e) => block(e) && text(e) && ![...e.querySelectorAll('*')].some((c) => block(c) && text(c));
  const ink = (e) => { const r = document.createRange(); r.selectNodeContents(e); const b = [...r.getClientRects()].filter((x) => x.width > 0); return b.length ? { l: Math.min(...b.map((x) => x.left)) - o.x, r: Math.max(...b.map((x) => x.right)) - o.x } : null; };
  const painted = (e) => e !== ticket && getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)' && e.getBoundingClientRect().width < o.width - 1;
  const fills = all.filter(painted), items = [];
  for (const e of all) {
    const b = e.getBoundingClientRect(), box = { l: b.left - o.x, r: b.right - o.x };
    if (fills.includes(e)) items.push({ kind: 'fill', n: name(e), ...box });
    else if (fills.some((f) => f.contains(e))) continue;
    else if (e.tagName === 'IMG') { if (b.width < o.width - 1) items.push({ kind: 'img', n: name(e), ...box }); }
    else if (leaf(e)) { const t = ink(e); if (t) items.push({ kind: 'text', n: text(e).slice(0, 14), ...t }); }
  }
  // 글꼴의 옆 여백과 자간 보정 때문에 글자는 선에서 4px까지 벗어나도 같은 선으로 본다.
  const near = (a, b, k) => Math.abs(a - b) <= (k === 'text' ? 4 : 1.5);
  const lines = columns ?? [...new Set(items.filter((a) => items.filter((b) => near(a.l, b.l, a.kind)).length > 1).map((a) => Math.round(a.l)))];
  const on = (v, k) => lines.some((x) => near(v, x, k));
  const mid = o.width / 2;
  const offLine = items.filter((i) => (i.kind === 'fill' ? !(on(i.l) && on(i.r)) : !(on(i.l, i.kind) || on(i.r, i.kind) || near((i.l + i.r) / 2, mid, i.kind)))).map((i) => `${i.n} ${r1(i.l)}~${r1(i.r)}`);

  const ctx = document.createElement('canvas').getContext('2d');
  const glyph = (e, last) => {
    const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), nodes = [];
    for (let n = w.nextNode(); n; n = w.nextNode()) if (n.textContent.trim()) nodes.push(n);
    const n = last ? nodes.at(-1) : nodes[0], c = getComputedStyle(n.parentElement), r = document.createRange();
    r.selectNodeContents(n);
    const rects = r.getClientRects(), b = last ? rects[rects.length - 1] : rects[0];
    ctx.font = `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`;
    // 괄호는 기준선 아래로 내려가 라벨의 아랫선을 흐린다.
    const m = ctx.measureText(n.textContent.trim().replace(/[()]/g, '')), base = b.top + m.fontBoundingBoxAscent;
    return { top: base - m.actualBoundingBoxAscent, bottom: base + m.actualBoundingBoxDescent };
  };
  const labelGap = all.filter((e) => leaf(e) && /^[A-Z][A-Z .()]+$/.test(text(e)) && e.nextElementSibling && text(e.nextElementSibling) && e.nextElementSibling.getBoundingClientRect().top >= e.getBoundingClientRect().bottom - 1)
    .map((e) => ({ label: text(e), px: r1(glyph(e.nextElementSibling).top - glyph(e, true).bottom) }));

  const props = ['rowGap', 'columnGap', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft'];
  const offScale = all.flatMap((e) => props.filter((k) => /^\d*\.?\d+px$/.test(e.style[k])).map((k) => [k, parseFloat(e.style[k])]).filter(([, v]) => v && !scale.includes(v)).map(([k, v]) => `${name(e)} ${k} ${v}`));
  return { offLine, labelGap, offScale };
}

/**
 * 라벨 칸: 영문 대문자 라벨 leaf와 바로 다음 요소의 값 글을 읽는 순서(위→아래, 왼→오른)로. 자리는 라벨의 티켓 기준 px.
 *  라벨이 없는 칸은 세지 않는다.
 */
export function slotsPage(deco) {
  const ticket = document.querySelector('[data-name="ticket"]'), o = ticket.getBoundingClientRect();
  const visible = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const block = (e) => !/^(inline|contents)/.test(getComputedStyle(e).display);
  const text = (e) => e.textContent.trim().replace(/\s+/g, ' ');
  // 값과 뒤에 붙는 작은 글이 여백으로만 떨어져 있으면 textContent는 붙여 버린다. 글 조각마다 띄어 잇는다.
  const words = (e) => {
    const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), out = [];
    for (let n = w.nextNode(); n; n = w.nextNode()) if (n.textContent.trim() && visible(n.parentElement)) out.push(n.textContent.trim());
    return out.join(' ');
  };
  return [...ticket.querySelectorAll('*')]
    .filter((e) => !e.closest('svg,style,script,[aria-hidden="true"]') && !deco.some((s) => e.closest(s)) && visible(e) && block(e)
      && /^[A-Z][A-Z .()-]+$/.test(text(e)) && ![...e.querySelectorAll('*')].some((c) => block(c) && text(c))
      && e.nextElementSibling && visible(e.nextElementSibling) && words(e.nextElementSibling))
    .map((e) => {
      const b = e.getBoundingClientRect();
      return { label: text(e), value: words(e.nextElementSibling), x: Math.round(b.x - o.x), y: Math.round(b.y - o.y), w: Math.round(b.width) };
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

/**
 * 그림(data: SVG) 속 인쇄 하한. auditPage는 이미지 안을 보지 못해 여기서 따로 잰다. 바코드는 막대 폭을 시안이 정하므로 뺀다.
 *  선 굵기 · 칠한 조각의 짧은 변 · 나란한 칠 조각 사이 틈 · 고리의 살이 min(px)보다 얇으면 위반이다.
 */
export function drawingPage(min) {
  const out = new Map(), r1 = (v) => Math.round(v * 10) / 10, hit = (k, v) => { if (v > 0.05 && v < min - 0.05) out.set(`${k}`, Math.min(out.get(k) ?? 99, r1(v))); };
  for (const img of document.querySelectorAll('[data-name="ticket"] img[src^="data:image/svg"]:not([data-name="barcode"])')) {
    const svg = new DOMParser().parseFromString(decodeURIComponent(img.src.slice(img.src.indexOf(',') + 1)), 'image/svg+xml').documentElement;
    svg.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden';
    document.body.append(svg);
    const k = img.getBoundingClientRect().width / (svg.viewBox.baseVal.width || svg.width.baseVal.value);
    const flat = [];
    for (const e of svg.querySelectorAll('path,rect,circle,ellipse,line,polygon,polyline')) {
      const s = getComputedStyle(e), b = e.getBBox(), line = s.stroke !== 'none' ? parseFloat(s.strokeWidth) * k : 0;
      if (line) hit('선 굵기', line);
      else if (s.fill !== 'none') { hit('조각 크기', Math.min(b.width, b.height) * k); flat.push({ l: b.x * k, t: b.y * k, r: (b.x + b.width) * k, b: (b.y + b.height) * k, fill: s.fill }); }
    }
    flat.forEach((a, i) => flat.slice(i + 1).forEach((c) => {
      const dx = Math.max(a.l, c.l) - Math.min(a.r, c.r), dy = Math.max(a.t, c.t) - Math.min(a.b, c.b);
      if (a.fill === c.fill && (dx > 0) !== (dy > 0)) hit('조각 사이 틈', Math.max(dx, dy));
      if (a.fill !== c.fill && c.l >= a.l && c.r <= a.r && c.t >= a.t && c.b <= a.b) hit('고리의 살', Math.min(c.l - a.l, a.r - c.r, c.t - a.t, a.b - c.b));
    }));
    svg.remove();
  }
  return [...out].map(([k, v]) => `그림 ${k}(${v}px)`);
}
