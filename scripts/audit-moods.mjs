/**
 * 무드 렌더 결과에서 인쇄·조판 결함을 기계적으로 찾는다 (#847).
 *
 *   bun scripts/audit-moods.mjs --self-test
 *   bun scripts/audit-moods.mjs --url http://localhost:3047/sample-sheet --matrix --out /tmp/audit.json
 *   bun scripts/audit-moods.mjs --cases
 *   bun scripts/audit-moods.mjs --strict minimal,stub
 *
 * `/sample-sheet`의 `[data-sample]` 칸(자연 픽셀)을 DOM으로 잰다. 기본은 보고만 하고 exit 0이며,
 * `--strict`에 적은 무드에 위반이 있으면 exit 1이다. DOM 판정이라 다음은 보지 못한다:
 * gradient·svg·canvas·box-shadow로 그린 선, 반투명·svg·배경 이미지 덮개(unchecked 수로만 낸다),
 * pseudo-element.
 */
import { writeFile } from 'node:fs/promises';
import { sampleCases } from '../src/constants/sampleCases.ts';
import { sampleMatrix } from '../src/constants/sampleTickets.ts';
import { LAYOUTS } from '../src/utils/layouts.ts';
import { closeChrome, launchChrome, settleSampleSheet } from './headless-chrome.mjs';

// 18px·3px·48px는 무드 리디자인 캔버스의 공통 필수 규격(#847). 3px의 실측 근거는
// docs/PRINT_CALIBRATION.md "잉크·톤·폰트" 절(1 티켓px = 0.56 dot, 1~2px 선은 소실).
export const LIMITS = {
  minFontPx: 18,
  minLinePx: 3,
  safeEdgePx: 48,
  // 두 변이 모두 이보다 작은 배경 조각은 선이 아니라 점(워드마크 "ı"의 점 등)이다.
  dotPx: 6,
  // 이 이상 불투명하면 아래 글자가 안 읽히는 덮개로 본다.
  opaqueAlpha: 0.9,
  // 아래 둘은 규격이 아니라 오탐 방지용 측정 여유다.
  // Range rect 높이는 폰트 ascent+descent라 글자보다 크다. 실효 크기의 이 비율만 남겨 비교한다.
  glyphRatio: 0.72,
  // 겹침·잘림은 이 px를 넘어야 센다(서브픽셀 반올림).
  tolerancePx: 1.5,
};
const MOODS = LAYOUTS.map((l) => l.id);
const RULES = ['font-size', 'line', 'clipped', 'covered', 'overlap', 'edge'];
const MATRIX_CELLS = sampleMatrix().length;

/** 페이지 안에서 실행된다 — 바깥 스코프를 참조하지 말 것. */
export function auditPage(L) {
  const round = (n) => Math.round(n * 10) / 10;

  const auditCell = (cell) => {
    const cr = cell.getBoundingClientRect();
    const violations = [];
    const excluded = { barcodeBars: 0, decorativeClipped: 0, dots: 0 };
    const unchecked = { gradient: 0, svg: 0, canvas: 0, boxShadow: 0, cover: 0 };

    const pathOf = (el) => {
      const p = [];
      for (let e = el; e && e !== cell; e = e.parentElement) p.unshift([...e.parentElement.children].indexOf(e));
      return p.join('.');
    };
    const add = (rule, el, rect, text, value, key = pathOf(el)) =>
      violations.push({
        rule,
        key,
        text: text.slice(0, 30),
        value,
        rect: [rect.left - cr.left, rect.top - cr.top, rect.right - rect.left, rect.bottom - rect.top].map(round),
      });

    // 셀부터 el까지의 누적 transform. 글자 배율과 회전각을 여기서 읽는다.
    const matrixOf = (el) => {
      let m = new DOMMatrix();
      for (let e = el; e && e !== cell; e = e.parentElement) {
        const s = getComputedStyle(e);
        let own = new DOMMatrix();
        if (s.rotate !== 'none') own = own.rotate(parseFloat(s.rotate));
        if (s.scale !== 'none') own = own.scale(...s.scale.split(' ').map(Number));
        if (s.transform !== 'none') own = own.multiply(new DOMMatrix(s.transform));
        m = own.multiply(m);
      }
      return m;
    };

    const shown = (el) => {
      // display:contents는 상자가 없어 checkVisibility가 항상 false다.
      let e = el;
      while (e !== cell && getComputedStyle(e).display === 'contents') e = e.parentElement;
      // data-hide-on-export는 저장물에 안 실린다.
      return (
        e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        !el.closest('[data-hide-on-export]')
      );
    };

    // el의 내용을 자르는 상자(조상의 overflow + 셀 자체)의 교집합.
    const clipOf = (el, includeSelf) => {
      const box = { left: cr.left, top: cr.top, right: cr.right, bottom: cr.bottom };
      let position = includeSelf ? 'static' : getComputedStyle(el).position;
      for (let e = includeSelf ? el : el.parentElement; e && e !== cell; e = e.parentElement) {
        const s = getComputedStyle(e);
        // absolute 자손은 static 조상의 overflow를 빠져나간다.
        if (position === 'absolute' && s.position === 'static' && s.transform === 'none') continue;
        if (s.position !== 'static') position = s.position;
        else if (position === 'absolute') position = 'static';
        const r = e.getBoundingClientRect();
        if (s.overflowX !== 'visible') {
          box.left = Math.max(box.left, r.left + parseFloat(s.borderLeftWidth));
          box.right = Math.min(box.right, r.right - parseFloat(s.borderRightWidth));
        }
        if (s.overflowY !== 'visible') {
          box.top = Math.max(box.top, r.top + parseFloat(s.borderTopWidth));
          box.bottom = Math.min(box.bottom, r.bottom - parseFloat(s.borderBottomWidth));
        }
      }
      return box;
    };
    const intersect = (a, b) => {
      const r = {
        left: Math.max(a.left, b.left),
        top: Math.max(a.top, b.top),
        right: Math.min(a.right, b.right),
        bottom: Math.min(a.bottom, b.bottom),
      };
      return r.right > r.left && r.bottom > r.top ? r : null;
    };

    // ── 텍스트 ──
    // 알파는 rgba(r, g, b, a) 또는 `… / a)`로 온다.
    const alphaOf = (c) => {
      const m = c.match(/^rgba\(.*, ([\d.]+)\)$|\/ ([\d.]+)\)$/);
      return c === 'transparent' ? 0 : m ? Number(m[1] ?? m[2]) : 1;
    };

    const texts = [];
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      const text = node.textContent.trim();
      if (!text || el.closest('style,script,title,desc') || !shown(el)) continue;
      const s = getComputedStyle(el);
      const m = matrixOf(el);
      const vertical = !s.writingMode.startsWith('horizontal');
      // 글자 크기 방향(가로쓰기 y축, 세로쓰기 x축)의 배율.
      const size = parseFloat(s.fontSize) * (vertical ? Math.hypot(m.a, m.b) : Math.hypot(m.c, m.d));
      const angle = Math.abs((Math.atan2(m.b, m.a) * 180) / Math.PI);
      const quarter = Math.abs(angle - 90) < 1;
      const flat = quarter || angle < 1 || angle > 179;
      // 글자 높이 방향이 화면의 가로축인가.
      const sideways = vertical !== quarter;
      // 마지막 글자 뒤 자간은 잉크가 없다(말줄임은 자간까지 폭으로 치므로 그대로 둔다).
      const trail = s.textOverflow === 'ellipsis' ? 0 : Math.max(parseFloat(s.letterSpacing) || 0, 0);

      const range = document.createRange();
      range.selectNodeContents(node);
      const clip = clipOf(el, true);
      const rects = [];
      let cut = 0;
      let cutRect = null;
      for (const raw of range.getClientRects()) {
        if (raw.width <= 0 || raw.height <= 0) continue;
        const r = { left: raw.left, top: raw.top, right: raw.right, bottom: raw.bottom };
        if (trail && angle < 1) r[vertical ? 'bottom' : 'right'] -= trail;
        if (flat) {
          const [lo, hi] = sideways ? ['left', 'right'] : ['top', 'bottom'];
          const mid = (r[lo] + r[hi]) / 2;
          const half = Math.min(size * L.glyphRatio, r[hi] - r[lo]) / 2;
          r[lo] = mid - half;
          r[hi] = mid + half;
        }
        const over = Math.max(clip.left - r.left, r.right - clip.right, clip.top - r.top, r.bottom - clip.bottom);
        if (over > cut) [cut, cutRect] = [over, r];
        const visible = intersect(r, clip);
        if (visible) rects.push(visible);
      }

      const key = `${pathOf(el)}#${[...el.childNodes].indexOf(node)}`;
      if (cut > L.tolerancePx) {
        // aria-hidden 장식 띠(필름 엣지 코드 반복 등)는 넘치게 채우는 것이 의도다.
        if (el.closest('[aria-hidden="true"]')) excluded.decorativeClipped++;
        else add('clipped', el, cutRect, text, `${round(cut)}px 잘림`, key);
      }
      if (!rects.length) continue;
      if (size < L.minFontPx - 0.05 && !el.closest('[data-small-text]')) add('font-size', el, rects[0], text, `${round(size)}px`, key);
      let inset = Infinity;
      let insetRect;
      for (const r of rects) {
        const d = Math.min(r.left - cr.left, r.top - cr.top, cr.right - r.right, cr.bottom - r.bottom);
        if (d < inset) [inset, insetRect] = [d, r];
      }
      if (inset < L.safeEdgePx - 0.5) add('edge', el, insetRect, text, `가장자리 ${round(inset)}px`, key);
      texts.push({ el, text, key, rects, size, vertical, tilt: Math.atan2(m.b, m.a) });
    }

    // 같은 각도로 조금 기운 글자끼리는 똑바로 되돌려 비교한다. 기운 글자의 외접 상자는 폭만큼 키가 부풀어, 떨어진 두 줄도 닿아 보인다.
    // 글자 높이는 똑바로 선 글자와 같은 비율로 줄인다.
    const upright = (t, q) => {
      const c = Math.cos(q), n = Math.sin(q), k = c * c - n * n;
      return t.rects.map((r) => {
        const W = r.right - r.left, H = r.bottom - r.top, x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
        let w = (W * c - H * Math.abs(n)) / k / 2, h = (H * c - W * Math.abs(n)) / k / 2;
        const ink = (t.size * L.glyphRatio) / 2, u = x * c + y * n, v = y * c - x * n;
        if (t.vertical) w = Math.min(w, ink);
        else h = Math.min(h, ink);
        return { left: u - w, right: u + w, top: v - h, bottom: v + h };
      });
    };

    // ── 겹침 ──
    for (let i = 0; i < texts.length; i++) {
      for (let j = i + 1; j < texts.length; j++) {
        const a = texts[i];
        const b = texts[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        let hit = null;
        const tilted = Math.abs(a.tilt - b.tilt) < 0.005 && Math.abs(a.tilt) > 0.005 && Math.abs(a.tilt) < 0.5;
        const [as, bs] = tilted ? [upright(a, a.tilt), upright(b, b.tilt)] : [a.rects, b.rects];
        for (const ra of as) {
          for (const rb of bs) {
            const x = intersect(ra, rb);
            if (x && Math.min(x.right - x.left, x.bottom - x.top) > L.tolerancePx) hit ??= x;
          }
        }
        if (hit && tilted) {
          // 되돌린 좌표에서 찾은 자리를 화면 좌표로 옮긴다. 크기는 그대로 둔다.
          const c = Math.cos(a.tilt), n = Math.sin(a.tilt), u = (hit.left + hit.right) / 2, v = (hit.top + hit.bottom) / 2;
          const dx = u * c - v * n - u, dy = u * n + v * c - v;
          hit = { left: hit.left + dx, right: hit.right + dx, top: hit.top + dy, bottom: hit.bottom + dy };
        }
        if (hit) {
          add('overlap', a.el, hit, `${a.text.slice(0, 14)} × ${b.text.slice(0, 14)}`,
            `${round(hit.right - hit.left)}×${round(hit.bottom - hit.top)}px`, `${a.key}|${b.key}`);
        }
      }
    }

    // ── 선 ──
    // 바코드: Barcode 컴포넌트의 svg, 또는 글자 없는 같은 높이의 형제 16개 이상(KEYKODE 바).
    const barGroups = new Set(
      [...cell.querySelectorAll('*')].filter(
        (p) =>
          p.children.length >= 16 &&
          [...p.children].every((c) => !c.children.length && !c.textContent && c.offsetHeight === p.children[0].offsetHeight)
      )
    );
    const painted = (color) => alphaOf(color) > 0;

    for (const el of cell.querySelectorAll('*')) {
      const svg = el.closest('svg');
      if (svg && el !== svg) continue;
      if (!shown(el)) continue;
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      // border만 있는 width:0 요소도 면적이 있다. 조상이 통째로 자른 요소는 뺀다.
      if (!intersect(r, clipOf(el, false))) continue;

      if (svg) {
        const bars = el.getAttribute('shape-rendering') === 'crispEdges' ? el.querySelectorAll('rect') : [];
        if (bars.length >= 10) excluded.barcodeBars += bars.length;
        else unchecked.svg++;
        continue;
      }
      if (el.tagName === 'CANVAS') {
        unchecked.canvas++;
        continue;
      }
      if (barGroups.has(el.parentElement)) {
        excluded.barcodeBars++;
        continue;
      }

      const m = matrixOf(el);
      const scale = { x: Math.hypot(m.a, m.b), y: Math.hypot(m.c, m.d) };
      const lines = [];
      for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
        const horizontal = side === 'Top' || side === 'Bottom';
        const w = parseFloat(s[`border${side}Width`]) * (horizontal ? scale.y : scale.x);
        const length = horizontal ? el.offsetWidth : el.offsetHeight;
        if (w > 0 && length > 0 && !['none', 'hidden'].includes(s[`border${side}Style`]) && painted(s[`border${side}Color`])) {
          if (w < L.minLinePx) lines.push(`border-${side.toLowerCase()} ${round(w)}px`);
        }
      }
      // 회전해도 두께가 맞도록 레이아웃 크기 × 배율로 잰다(inline 요소는 offset 값이 정수 반올림).
      const w = (parseFloat(s.width) || el.offsetWidth) * scale.x;
      const h = (parseFloat(s.height) || el.offsetHeight) * scale.y;
      const thin = Math.min(w, h);
      const filled = painted(s.backgroundColor);
      const gradient = s.backgroundImage.includes('gradient');
      if (thin > 0 && thin < L.minLinePx && filled && !gradient) lines.push(`두께 ${round(thin)}px`);
      if (gradient) unchecked.gradient++;
      // blur 0인 그림자는 1~2px 선처럼 보일 수 있지만 무엇을 그리는지 판정하지 않는다.
      if (/(^|, )[^,]*\) (-?[\d.]+px) (-?[\d.]+px) 0px/.test(s.boxShadow)) unchecked.boxShadow++;
      if (filled && Math.max(w, h) < L.dotPx) excluded.dots++;
      else if (lines.length) add('line', el, r, el.textContent.trim(), [...new Set(lines)].join(', '));
    }

    // ── 가려짐 ── (스크롤하므로 좌표를 다 읽은 뒤 마지막에 돈다)
    // x가 글자 위에 그리는 것: 'opaque' | 'unsure'(판정 불가) | null(아무것도 안 칠함).
    const coverOf = (x, px, py) => {
      let alpha = 1;
      let blended = false;
      for (let e = x; e && e !== cell; e = e.parentElement) {
        const s = getComputedStyle(e);
        alpha *= parseFloat(s.opacity);
        blended ||= s.mixBlendMode !== 'normal';
      }
      if (!alpha || x.closest('[data-hide-on-export]')) return null;
      const solid = !blended && alpha >= L.opaqueAlpha;
      const s = getComputedStyle(x);
      if (x instanceof SVGElement || x.tagName === 'CANVAS') return 'unsure';
      if (x.tagName === 'IMG') {
        // contain의 레터박스에는 그림이 없다.
        if (s.objectFit === 'contain') {
          const r = x.getBoundingClientRect();
          const k = Math.min(r.width / x.naturalWidth, r.height / x.naturalHeight);
          if (Math.abs(px - r.left - r.width / 2) > (x.naturalWidth * k) / 2) return null;
          if (Math.abs(py - r.top - r.height / 2) > (x.naturalHeight * k) / 2) return null;
        }
        return solid && s.maskImage === 'none' ? 'opaque' : 'unsure';
      }
      const bg = alphaOf(s.backgroundColor);
      if (solid && bg >= L.opaqueAlpha && s.maskImage === 'none') return 'opaque';
      if (s.backgroundImage !== 'none') {
        // 모든 색 정지점이 불투명한 linear-gradient(금박 띠 등)만 덮개로 확정한다.
        const stops = s.backgroundImage.match(/(rgba?|color|oklab|oklch)\([^)]*\)|transparent/g) ?? [];
        const full =
          s.backgroundImage.startsWith('linear-gradient') &&
          !s.backgroundImage.includes('url(') &&
          stops.every((c) => alphaOf(c) >= L.opaqueAlpha);
        return solid && full && s.maskImage === 'none' ? 'opaque' : 'unsure';
      }
      return bg > 0 ? 'unsure' : null;
    };

    // pointer-events:none 요소는 elementsFromPoint에서 빠지므로 재는 동안만 되살린다.
    const hitStyle = document.head.appendChild(document.createElement('style'));
    hitStyle.textContent = '*{pointer-events:auto!important}';
    for (const { el, text, key, rects } of texts) {
      let total = 0;
      let covered = 0;
      let unsure = false;
      let hit = null;
      for (const r of rects) {
        for (const fx of [0.03, 0.2, 0.35, 0.5, 0.65, 0.8, 0.97]) {
          for (const fy of [0.2, 0.5, 0.8]) {
            const dx = r.left - cr.left + (r.right - r.left) * fx;
            const dy = r.top - cr.top + (r.bottom - r.top) * fy;
            let now = cell.getBoundingClientRect();
            const [x, y] = [now.left + dx, now.top + dy];
            // 뷰포트 밖 좌표는 빈 배열이 나온다.
            if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) {
              window.scrollBy({ left: x - innerWidth / 2, top: y - innerHeight / 2, behavior: 'instant' });
              now = cell.getBoundingClientRect();
            }
            const [px, py] = [now.left + dx, now.top + dy];
            const stack = document.elementsFromPoint(px, py);
            total++;
            if (!stack.length) unsure = true;
            for (const x of stack) {
              if (x === el || x.contains(el)) break;
              if (el.contains(x)) continue;
              const kind = coverOf(x, px, py);
              if (kind === 'unsure') unsure = true;
              if (kind === 'opaque') {
                covered++;
                hit ??= r;
                break;
              }
            }
          }
        }
      }
      // 점 하나는 상자 모서리가 스친 것일 수 있다.
      if (covered >= 2) add('covered', el, hit, text, `${Math.round((covered / total) * 100)}% 가려짐`, key);
      else if (unsure) unchecked.cover++;
    }
    hitStyle.remove();

    return {
      id: cell.dataset.sample,
      mood: cell.dataset.mood ?? cell.dataset.sample,
      film: cell.dataset.film ?? null,
      // 글자가 하나도 없거나 이미지가 깨진 칸은 렌더 실패다.
      renderFailed: texts.length === 0 || [...cell.querySelectorAll('img')].some((i) => !i.naturalWidth),
      violations,
      excluded,
      unchecked,
    };
  };

  return [...document.querySelectorAll('[data-sample]')].map(auditCell);
}

// ── self-test ──
const t = (style, text) => `<div style="position:absolute;white-space:nowrap;line-height:1;${style}">${text}</div>`;
const box = (style) => `<div style="position:absolute;${style}"></div>`;
const at = (x, y, size = 24) => `left:${x}px;top:${y}px;font-size:${size}px;`;
/** [이름, 마크업, 검출돼야 하는 규칙들] — 정상 사례는 빈 배열. */
const CASES = [
  ['정상 글자', t(at(100, 100), 'NORMAL TEXT'), []],
  ['작은 글자', t(at(100, 100, 14), 'SMALL'), ['font-size']],
  ['허락한 작은 글자', `<div data-small-text>${t(at(100, 100, 14), 'SMALL')}</div>`, []],
  ['scale로 작아진 글자', `<div style="transform:scale(.5)">${t(at(400, 400, 30), 'SCALED')}</div>`, ['font-size']],
  ['scale로 커진 글자', t(`${at(200, 200, 12)}transform:scale(2)`, 'BIG'), []],
  ['정상 3px 선', box('left:100px;top:100px;width:200px;height:3px;background:#000'), []],
  ['1px 요소', box('left:100px;top:100px;width:200px;height:1px;background:#000'), ['line']],
  ['1px border', box('left:100px;top:100px;width:200px;border-top:1px solid #000'), ['line']],
  ['투명 1px', box('left:100px;top:100px;width:200px;height:1px;background:#000;opacity:0'), []],
  ['바코드 막대', `<div style="position:absolute;left:100px;top:100px;display:flex">${'<i style="width:1px;height:40px;background:#000"></i>'.repeat(20)}</div>`, []],
  ['말줄임', t(`${at(100, 100)}width:80px;overflow:hidden;text-overflow:ellipsis`, 'LONG LONG LONG LONG'), ['clipped']],
  ['줄 수 제한', `<div style="position:absolute;${at(100, 100)}width:120px;line-height:1;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden">ONE TWO THREE FOUR FIVE</div>`, ['clipped']],
  ['좁은 line-height는 정상', t(`${at(100, 100, 100)}line-height:.85;overflow:hidden`, '가나다'), []],
  ['칸 밖', t(at(560, 300), 'OUTSIDE THE CELL'), ['clipped', 'edge']],
  ['가장자리', t(at(10, 300), 'EDGE'), ['edge']],
  ['겹침', t(at(100, 100, 40), 'AAAAAA') + t(at(110, 110, 40), 'BBBBBB'), ['overlap']],
  ['line 상자만 닿음', t(`${at(100, 100, 40)}line-height:1.6`, 'AAAAAA') + t(`${at(100, 148, 40)}line-height:1.6`, 'BBBBBB'), []],
  ['세로쓰기 정상', t(`${at(100, 100)}writing-mode:vertical-rl`, 'VERTICAL') + t(at(130, 100), 'NEXT'), []],
  ['세로쓰기 작은 글자·겹침', t(`${at(100, 100, 14)}writing-mode:vertical-rl`, 'VERTICAL') + t(at(90, 120), 'OVER'), ['font-size', 'overlap']],
  ['회전 정상', t(`${at(200, 300)}transform:rotate(-90deg)`, 'ROTATED'), []],
  ['회전 후 칸 가장자리', t(`${at(-60, 300)}transform:rotate(90deg)`, 'ROTATED TEXT'), ['edge']],
  ['함께 기운 두 줄은 정상', `<div style="position:absolute;left:60px;top:100px;width:480px;transform:rotate(-3deg)">${t(at(0, 0, 30), 'AAAAAAAAAAAAAAAAAA')}${t(at(0, 40, 30), 'BBBBBBBBBBBBBBBBBB')}</div>`, []],
  ['함께 기운 좁은 두 줄도 정상', `<div style="position:absolute;left:60px;top:100px;width:480px;transform:rotate(-3deg)">${t(at(0, 0, 30), 'AAAAAAAAAAAAAAAAAA')}${t(at(0, 27, 30), 'BBBBBBBBBBBBBBBBBB')}</div>`, []],
  ['함께 기울고 겹침', `<div style="position:absolute;left:60px;top:100px;width:480px;transform:rotate(-3deg)">${t(at(0, 0, 30), 'AAAAAAAAAAAAAAAAAA')}${t(at(0, 14, 30), 'BBBBBBBBBBBBBBBBBB')}</div>`, ['overlap']],
  ['숨긴 글자', t(`${at(0, 0, 8)}visibility:hidden`, 'HIDDEN'), []],
  ['불투명 요소가 덮음', t(at(100, 100), 'HIDDEN UNDER') + box('left:180px;top:80px;width:200px;height:80px;background:#a00'), ['covered']],
  ['반투명 오버레이', t(at(100, 100), 'UNDER GLOSS') + box('inset:0;background:rgba(255,255,255,.3)') + box('inset:0;background:linear-gradient(rgba(0,0,0,.5),transparent)') + box('inset:0;background:#000;mix-blend-mode:overlay'), []],
  ['pointer-events:none 덮개', t(at(100, 100), 'HIDDEN UNDER') + box('left:80px;top:80px;width:300px;height:80px;background:#000;pointer-events:none'), ['covered']],
  ['배경 위의 정상 글자', box('left:80px;top:80px;width:300px;height:80px;background:#000') + t(`${at(100, 100)}color:#fff`, 'ON TOP'), []],
  ['작은 점', box('left:100px;top:100px;width:2.8px;height:2.8px;background:#000'), []],
  ['장식 반복 띠', `<div aria-hidden="true">${t(`${at(100, 100)}width:80px;overflow:hidden`, 'CODE CODE CODE CODE')}</div>`, []],
];

// ── 실행 ──
// auditPage는 .agents/skills/mood-lab/lab.mjs도 불러 쓴다. 직접 실행할 때만 아래를 돈다.
if (import.meta.main) {
  const argv = process.argv.slice(2);
  const arg = (name, dflt) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
  };
  const selfTest = argv.includes('--self-test');
  const cases = argv.includes('--cases');
  const matrix = !cases && argv.includes('--matrix');
  const strict = arg('strict', '').split(',').filter(Boolean);
  const out = arg('out', null);
  const url = new URL(arg('url', 'http://localhost:3000/sample-sheet'));
  if (cases) url.searchParams.set('cases', '1');
  else if (matrix) url.searchParams.set('matrix', '1');

  const unknown = strict.filter((m) => !MOODS.includes(m));
  if (unknown.length || (argv.includes('--strict') && !strict.length)) {
    console.error(`[audit-moods] --strict 무드 이름 오류: ${unknown.join(', ') || '(비어 있음)'} — ${MOODS.join(', ')}`);
    process.exit(1);
  }

  const browser = await launchChrome(['--force-device-scale-factor=1']);

  async function runSelfTest(page) {
    await page.setContent(
      '<body style="margin:0;font-family:sans-serif">' +
        CASES.map(([, html], i) => `<div data-sample="${i}" style="position:relative;width:600px;height:600px;overflow:hidden">${html}</div>`).join('') +
        '</body>'
    );
    const cells = await page.evaluate(auditPage, LIMITS);
    let failed = 0;
    CASES.forEach(([name, , expected], i) => {
      const got = [...new Set(cells[i].violations.map((v) => v.rule))].sort();
      const ok = got.join() === [...expected].sort().join();
      if (!ok) failed++;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: 기대 [${expected}] 검출 [${got}]`);
    });
    console.log(`self-test ${CASES.length - failed}/${CASES.length}`);
    return failed ? 1 : 0;
  }

  async function runAudit(page) {
    await page.setViewport({ width: 1700, height: 1200, deviceScaleFactor: 1 });
    await page.goto(url.href, { waitUntil: 'networkidle0', timeout: 120000 });
    // 시간 안에 안 뜬 칸은 아래 칸별 판정이 잡는다.
    await settleSampleSheet(page);

    const cells = await page.evaluate(auditPage, LIMITS);
    const errors = [];
    if (!cells.length) errors.push('[data-sample] 칸이 0개');
    if (matrix && cells.length !== MATRIX_CELLS) errors.push(`--matrix인데 칸이 ${cells.length}개 (기대 ${MATRIX_CELLS})`);
    if (cases) {
      const expected = sampleCases();
      const ids = new Set(cells.map((c) => c.id));
      if (cells.length !== expected.length || expected.some((c) => !ids.has(c.id))) errors.push('--cases의 무드와 사례 조합이 일치하지 않는다');
    }
    const broken = cells.filter((c) => c.renderFailed).map((c) => c.id);
    if (broken.length) errors.push(`렌더 실패 칸: ${broken.join(', ')}`);
    const absent = strict.filter((m) => !cells.some((c) => c.mood === m));
    if (absent.length) errors.push(`--strict 무드의 칸이 없다: ${absent.join(', ')}`);

    const all = cells.flatMap((c) => c.violations.map((v) => ({ mood: c.mood, film: c.film, ...v })));
    const moods = [...new Set(cells.map((c) => c.mood))];
    const count = (list) => `${list.length}(${new Set(list.map((v) => `${v.mood}:${v.key}`)).size})`;

    console.log(`\n${url.href} — ${cells.length}칸. 위반 수(고유 위치 수)`);
    console.log(['mood'.padEnd(16), ...RULES.map((r) => r.padStart(11))].join(''));
    for (const mood of moods) {
      console.log([mood.padEnd(16), ...RULES.map((r) => count(all.filter((v) => v.mood === mood && v.rule === r)).padStart(11))].join(''));
    }
    console.log(['합계'.padEnd(14), ...RULES.map((r) => count(all.filter((v) => v.rule === r)).padStart(11))].join(''));

    for (const rule of RULES) {
      const seen = new Set();
      // 대표 예시는 무드마다 하나씩, 최대 4개.
      const examples = all.filter((v) => v.rule === rule && !seen.has(v.mood) && seen.add(v.mood)).slice(0, 4);
      if (!examples.length) continue;
      console.log(`\n[${rule}]`);
      for (const v of examples) console.log(`  ${v.mood.padEnd(16)} "${v.text}" ${v.value} @${v.rect.join(',')}`);
    }

    const sum = (field) =>
      cells.reduce((acc, c) => {
        for (const [k, n] of Object.entries(c[field])) acc[k] = (acc[k] ?? 0) + n;
        return acc;
      }, {});
    const excluded = sum('excluded');
    const unchecked = sum('unchecked');
    console.log(`\nexcluded ${JSON.stringify(excluded)}\nunchecked ${JSON.stringify(unchecked)}`);

    if (out) {
      await writeFile(out, JSON.stringify({ url: url.href, limits: LIMITS, errors, excluded, unchecked, cells }, null, 2));
      console.log(`→ ${out}`);
    }
    for (const e of errors) console.error(`[audit-moods] ${e}`);
    const strictHits = all.filter((v) => strict.includes(v.mood)).length;
    if (strictHits) console.error(`[audit-moods] --strict 위반 ${strictHits}건`);
    return errors.length || strictHits ? 1 : 0;
  }

  let exitCode = 0;
  try {
    const page = await browser.newPage();
    exitCode = await (selfTest ? runSelfTest(page) : runAudit(page));
  } catch (err) {
    console.error('[audit-moods] 실패:', err);
    exitCode = 1;
  } finally {
    await closeChrome(browser);
  }
  process.exit(exitCode);
}
