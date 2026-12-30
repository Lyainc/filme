// #861 합성 입력. 프리뷰나 저장물의 CSS를 바꾸지 않고 기존 draft 입구로 보낸다.
export const longMovie = {
  title: '우리가 마지막 상영을 기다리던 여름밤의 기록 – 사라진 극장에서 다시 만난 사람들의 아주 특별한 이야기 🎞️',
  titleOg: 'The Last Picture Palace: An Extended Conversation with the Projectionists of the Midnight Cinéma',
  actors: '알렉산드라 다다리오, 티모테 샬라메, 샬롯 램플링, 베네딕트 컴버배치, 김태리, 송강호',
  releaseDate: '2024-02-29', releaseDateGranularity: 'date', releaseDateFormat: 'kr-compact',
  isReissue: true, reissueDate: '2026-12-31', runtime: '215 MIN (INTERMISSION 15 MIN)',
  watchDate: '2026-12-30', watchTime: '25:00', rating: 0,
  theater: '시네마테크 서울아트시네마 특별상영전 독립영화전용관', screen: '제12관 (장애인석·커플석 포함) IMAX LASER',
  seat: 'J101, J102, J103, J104', bookingNumber: '2026-1231-9876543210-1234567890',
  signature: '마지막 상영을 기억하는 영화 동아리원'.slice(0, 20),
  quote: '언젠가 이 극장에서 다시 만날 우리들의 여름밤을 오래 기억하자'.slice(0, 31),
};
const hidden = Object.fromEntries('titleOg actors watchDate watchTime theater screen seat runtime rating releaseDate reissue bookingNo signature quote'.split(' ').map(key => [key, false]));
const stamps = {
  chainVisible: true, formatVisible: true,
  chainLabel: '서울국제독립영화제 시네마테크 특별상영관 제1관'.slice(0, 24),
  formatLabel: 'IMAX LASER 3D DOLBY ATMOS'.slice(0, 24),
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
    const fields = [];
    for (const el of root.querySelectorAll('*')) {
      const text = [...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('').trim();
      if (!text) continue;
      const r = el.getBoundingClientRect();
      const css = getComputedStyle(el);
      fields.push({
        field: el.closest('[data-field-tap]')?.dataset.fieldTap, text,
        font: css.fontFamily, size: css.fontSize, overflow: css.overflow,
        natural: [(r.left-box.left)/scale, (r.top-box.top)/scale, r.width/scale, r.height/scale],
        preview: [r.left, r.top, r.width, r.height],
        excess: [el.scrollWidth-el.clientWidth, el.scrollHeight-el.clientHeight],
      });
    }
    return { build: window.__NEXT_DATA__.buildId, fonts: document.fonts.status, scale, fields,
      draft: JSON.parse(localStorage.getItem('filme:phototicket:v1')) };
  });
  if (!data.fields.length || !data.scale) throw new Error('티켓 텍스트 또는 프리뷰 배율 미확인');
  await page.screenshot({ path: out + '.png' });
  return { seed, ...data };
}
