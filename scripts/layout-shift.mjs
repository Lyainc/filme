// #862. Chrome 진단 전용. 페이지 안에서 performance.now() 기준으로 기록한다.
export function observeShifts() {
  if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) return;
  const entries = [], timeline = [];
  function add(batch) {
    for (const e of batch) {
      entries.push({
        startTime: e.startTime, value: e.value, hadRecentInput: e.hadRecentInput,
        sources: (e.sources ?? []).map(({ node, previousRect, currentRect }) => ({
          node: node ? [node.nodeName, node.id, node.getAttribute?.('data-testid')] : null,
          previousRect: previousRect.toJSON(), currentRect: currentRect.toJSON(),
        })),
      });
    }
  }
  const observer = new PerformanceObserver((list) => add(list.getEntries()));
  observer.observe({ type: 'layout-shift', buffered: true });
  function mark(name) { timeline.push({ name, time: performance.now() }); }
  for (const event of ['pointerdown', 'keydown', 'input', 'click', 'change']) {
    document.addEventListener(event, () => timeline.push({ name: event, time: performance.now(), input: true }), true);
  }
  window.filmeProbe = {
    mark,
    read() {
      add(observer.takeRecords());
      return {
        entries, timeline, frame: document.querySelector('#phone-frame')?.getBoundingClientRect().toJSON(),
        fonts: document.fonts.status, images: [...document.images].map(i => [i.complete, i.naturalWidth]),
        viewport: [innerWidth, innerHeight], build: window.__NEXT_DATA__?.buildId,
      };
    },
  };
}

export function summarize(entries) {
  let cls = 0, start = -Infinity, last = -Infinity, sum = 0, raw = 0;
  for (const { startTime: t, hadRecentInput, value } of entries) {
    raw += value;
    if (hadRecentInput) continue;
    if (t - last >= 1000 || t - start >= 5000) {
      sum = 0;
      start = t;
    }
    last = t;
    sum += value;
    cls = Math.max(cls, sum);
  }
  return { cls, raw };
}

export async function delayRequest(page, kind) {
  const start = performance.now();
  await new Promise(resolve => setTimeout(resolve, 700));
  const delayMs = performance.now() - start;
  await page.evaluate(name => window.filmeProbe.mark(name + ':release'), kind);
  return delayMs;
}

export async function startProbe(page) {
  await page.setCacheEnabled(false);
  await page.evaluateOnNewDocument(observeShifts);
}

export async function readProbe(page) {
  const result = await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].filter(i => i.currentSrc && i.loading !== 'lazy').map(i => i.decode()));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return window.filmeProbe?.read();
  });
  if (!result?.frame) throw new Error('layout-shift observer 또는 프레임 미확인');
  const boundary = result.timeline.find(e => e.input)?.time;
  if (boundary == null) throw new Error('입력 시각 미관측');
  const load = summarize(result.entries.filter(e => e.startTime < boundary));
  const flow = summarize(result.entries.filter(e => e.startTime >= boundary));
  return { ...result, ...summarize(result.entries), load, flow };
}

// 같은 Chrome 프로세스에서 각 첫 전환을 새 저장소와 캐시로 격리한다.
export async function measureTransitions(browser, url, theme, directory, report) {
  const moods = ['미니멀', '크라이테리언', '35mm', '에디토리얼', '스텁', '35mm 와이드'];
  for (const [index, label] of moods.entries()) {
    const context = await browser.createBrowserContext();
    let interceptError;
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      await page.setViewport({ width: 400, height: 675 });
      await startProbe(page);
      await page.evaluateOnNewDocument((theme, layout) => {
        localStorage.setItem('phototicket:theme', theme);
        localStorage.setItem('filme:phototicket:v1', JSON.stringify({
          movieInfo: { title: '테스트', releaseDate: '2014' }, components: { layout },
        }));
      }, theme, index === 0 ? 'criterion' : 'minimal');
      const shot = name => page.screenshot({ path: directory + '/' + theme + '-' + index + '-' + name + '.png' });
      const mark = name => page.evaluate(n => window.filmeProbe.mark(n), name);
      let switching = false;
      const delayed = [];
      await page.setRequestInterception(true);
      async function intercept(req) {
        const kind = switching && req.resourceType() === 'script' ? 'chunk'
          : index === 0 && req.resourceType() === 'font' ? 'font'
          : req.url().includes('/api/kobis/search?') ? 'search' : null;
        if (!kind) return req.continue();
        const delayMs = await delayRequest(page, kind);
        delayed.push({ kind, url: req.url(), delayMs });
        if (kind !== 'search') return req.continue();
        await req.respond({ contentType: 'application/json', body: JSON.stringify({
          movieListResult: { movieList: [{ movieCd: 'fixture', movieNm: '테스트 후보', openDt: '20140101' }] },
        }) });
      }
      page.on('request', req => intercept(req).catch(error => {
        if (!page.isClosed()) {
          interceptError = error;
          if (!req.isInterceptResolutionHandled()) void req.abort().catch(() => {});
        }
      }));
      await page.goto(url, { waitUntil: 'networkidle2' });
      await page.waitForSelector('[data-testid="landing-restore"]', { visible: true });
      await page.evaluate(() => document.fonts.ready);
      await mark('landing');
      await shot('landing');
      await page.click('[data-testid="landing-restore"]');
      await page.waitForSelector('[data-testid="landing"]', { hidden: true });
      const title = '[data-ticket-scale-wrapper] [data-field-tap="title"]';
      await page.waitForSelector(title, { visible: true });
      await mark('editor');
      if (index === 0) {
        await page.click('[data-field-row="title"] button');
        const input = 'input[aria-label="제목"]';
        await page.waitForSelector(input);
        await Promise.all([
          page.waitForRequest(req => req.url().includes('/api/kobis/search?')),
          page.type(input, 'A'),
        ]);
        await shot('search');
        await page.waitForSelector('[role="listbox"] [role="option"]', { visible: true });
        await mark('search:ready');
        await shot('results');
        const close = await page.evaluateHandle(() =>
          [...document.querySelectorAll('[data-field-panel="title"] button')].find(button => button.textContent.trim() === '닫기'));
        if (!close.asElement()) throw new Error('제목 입력 패널 닫기 버튼 미확인');
        await close.asElement().click();
        await page.waitForSelector('[data-field-panel="title"]', { hidden: true });
      }
      await page.click('#dock-mode-tab-design');
      await page.waitForSelector('#design-tool-tab-mood');
      await page.click('#design-tool-tab-mood');
      const radio = 'button[role="radio"][aria-label^="' + label + ' ·"]';
      await page.waitForSelector(radio);
      await page.waitForNetworkIdle();
      await shot('before');
      switching = true;
      await mark('mood:start');
      await page.click(radio);
      await page.waitForSelector(radio + '[aria-checked="true"]');
      await page.waitForSelector(title, { hidden: true });
      await mark('mood:gap');
      await shot('gap');
      if (await page.$(title)) throw new Error(label + ' 청크 공백 캡처 미확인');
      await page.waitForSelector(title, { visible: true });
      switching = false;
      await mark('mood:ready');
      await page.waitForNetworkIdle();
      await shot('ready');
      const data = await readProbe(page);
      if (interceptError) throw interceptError;
      report.transitions.push({ label, delayed, ...data });
      for (const kind of index === 0 ? ['font', 'search', 'chunk'] : ['chunk']) {
        if (!delayed.some(d => d.kind === kind)) throw new Error(label + ' 지연 미확인 ' + kind);
      }
    } catch (error) {
      throw interceptError ?? error;
    } finally {
      await context.close();
    }
  }
}
