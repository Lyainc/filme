import { longMovie } from '../__tests__/helpers/longMovie.mjs';

const hidden = Object.fromEntries('titleOg actors watchDate watchTime theater screen seat runtime rating releaseDate reissue bookingNo signature quote'.split(' ').map(key => [key, false]));
const stamps = {
  chainVisible: true, formatVisible: true,
  chainLabel: '서울국제독립영화제 시네마테크 특별상영관 1관',
  formatLabel: 'IMAX LASER 3D · ATMOS 4K',
};
export const extremes = {
  long: { movieInfo: longMovie, components: stamps },
  empty: { movieInfo: { title: '괴', releaseDate: '2024', rating: 0, isReissue: true, reissueDate: '' } },
  hidden: { movieInfo: longMovie, fieldVisibility: hidden },
  cast: { movieInfo: { ...longMovie, title: '괴', actors: '알렉산드라 다다리오', isReissue: false, reissueDate: '' }, fieldVisibility: { ...hidden, actors: true } },
  restore: { movieInfo: { ...longMovie, seat: longMovie.seat + ', J105' }, fieldVisibility: { reissue: false } },
};

export async function recordPreview(page, out, seed) {
  await page.click('#dock-mode-tab-design');
  await page.waitForSelector('#dock-mode-tab-design[aria-selected=true]');
  await page.waitForSelector('[data-ticket-scale-wrapper] [data-field-tap="title"]');
  const data = await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const root = [...document.querySelectorAll('[data-ticket-scale-wrapper]')].at(-1);
    const box = root.getBoundingClientRect();
    const scale = box.width / root.offsetWidth;
    const geometry = el => {
      const r = el.getBoundingClientRect();
      return {
        natural: [(r.left-box.left)/scale, (r.top-box.top)/scale, r.width/scale, r.height/scale],
        preview: [r.left, r.top, r.width, r.height],
        excess: [el.scrollWidth-el.clientWidth, el.scrollHeight-el.clientHeight],
      };
    };
    const fields = [];
    for (const el of root.querySelectorAll('*')) {
      const text = [...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('').trim();
      if (!text) continue;
      const css = getComputedStyle(el);
      const clippingAncestors = [];
      for (let parent = el.parentElement; parent; parent = parent.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(parent);
        if (overflowX !== 'visible' || overflowY !== 'visible') {
          clippingAncestors.push({ tag: parent.localName, overflowX, overflowY, ...geometry(parent) });
        }
        if (parent === root) break;
      }
      fields.push({
        field: el.closest('[data-field-tap]')?.dataset.fieldTap, text,
        font: css.fontFamily, size: css.fontSize, overflow: css.overflow,
        ...geometry(el), clippingAncestors,
      });
    }
    return { build: window.__NEXT_DATA__.buildId, fonts: document.fonts.status, scale, fields,
      draft: JSON.parse(localStorage.getItem('filme:phototicket:v1')) };
  });
  if (!data.fields.length || !data.scale) throw new Error('티켓 텍스트 또는 프리뷰 배율 미확인');
  await page.screenshot({ path: out + '.png' });
  return { seed, ...data };
}
