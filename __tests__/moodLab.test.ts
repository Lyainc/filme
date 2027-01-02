import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LAYOUTS } from '@/utils/layouts';
import { SAMPLE_CASES, sampleCases } from '@/constants/sampleCases';
import { keysIn, missing } from '../.agents/skills/mood-lab/values.mjs';

// 무드 감사 도구를 어느 무드에나 쓸 수 있는가 (#847). 렌더는 크롬이 필요해 여기서 돌리지 않는다.
const SKILL = join(import.meta.dir, '../.agents/skills/mood-lab');
const dir = mkdtempSync(join(tmpdir(), 'mood-lab-'));
afterAll(() => rmSync(dir, { recursive: true }));

const lab = (cmd: string, ...args: string[]) => {
  const r = Bun.spawnSync(['bun', join(SKILL, 'lab.mjs'), cmd, dir, ...args]);
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};
const check = () => lab('check');
const template = readFileSync(join(SKILL, 'templates/result.md'), 'utf8');

describe('mood-lab', () => {
  test('버전은 시안의 선택지 조합을 하나씩만 쓴다', () => {
    const moods = JSON.parse(readFileSync(join(SKILL, 'moods.json'), 'utf8'));
    const concepts = ['불이 켜지는 끝', '고른 한 컷', '네거티브'].map((concept) => ({ concept }));
    const expected = {
      criterion: ['해설', '모서리'].map((design) => ({ design })),
      credits: ['글 아래', '글 위'].map((design) => ({ design })),
      '35mm': concepts,
      '35mm-landscape': concepts,
      editorial: ['칸', '베를린 숫자'].flatMap((body) =>
        ['칸 세로줄', '베를린 바코드', '바로 선 날짜'].map((stub) => ({ body, stub }))
      ),
    };
    for (const [mood, choices] of Object.entries(expected)) {
      const variants = Object.values(moods[mood].variants);
      expect(variants).toHaveLength(choices.length);
      for (const choice of choices) expect(variants).toContainEqual(choice);
    }
  });

  test('두 판의 데이터 형식과 포스터, 세 가지 색의 로고를 모두 바꾼다', async () => {
    const { auditCases, fillTemplate } = await import(join(SKILL, 'template.mjs'));
    const blob = (n: number) => '/_blob/' + String(n).repeat(32);
    const src = `
      { const p = this.props; const D = {titleOg:'a',actors:[]}; const poster = '${blob(1)}'; }
      { const p = this.props; const D = {og:'b',actors:''}; const poster = '${blob(2)}'; }
      const logos = {color: ['${blob(3)}', '${blob(4)}'], black: ['${blob(5)}', '${blob(6)}'], white: ['${blob(7)}', '${blob(8)}']};
    `;
    const wide = auditCases.find((c: { id: string }) => c.id === 'wide');
    const { html } = fillTemplate(src, { og: 'OG', actors: '가, 나' }, 'new', { design: '글 위' }, wide);
    expect(html).toContain('{"titleOg":"OG","actors":["가","나"]}');
    expect(html).toContain('{"og":"OG","actors":"가, 나"}');
    expect(html.match(/"design":"글 위"/g)).toHaveLength(2);
    expect(html.match(/\/_blob\/new/g)).toHaveLength(2);
    for (const logo of [wide.chain, wide.format]) expect(html.split(logo)).toHaveLength(4);
  });

  test('시안과 앱이 같은 사례 순서와 입력을 쓴다', async () => {
    const { auditCases } = await import(join(SKILL, 'template.mjs'));
    const cells = sampleCases();
    expect(auditCases).toHaveLength(SAMPLE_CASES.length);
    for (const { id } of LAYOUTS) {
      const group = cells.filter((c) => c.mood === id);
      expect(group).toHaveLength(auditCases.length);
      group.forEach(({ film, movieInfo, posterSrc, components }, i) => {
        expect(auditCases[i]).toMatchObject({
          id: film, chain: components.chain, format: components.format,
          f: { poster: posterSrc, title: movieInfo.title, date: movieInfo.watchDate, seat: movieInfo.seat },
        });
      });
    }
  });

  test('이어진 좌석의 범위 표기와 이름 속 줄바꿈 금지 문자를 읽는다', () => {
    const cell = { f: { seat: 'D열 4번, 5번, 6번', actors: 'A Marchand-Vasseur' }, base: { seat: '', actors: '' }, conf: {} };
    expect(missing(cell, 'Rang\nD\n4–6\nA Marchand-\u2060Vasseur')).toEqual([]);
    expect(missing(cell, 'Rang\nD\n4–7\nA Marchand-Vasseur')).toEqual(['seat']);
    expect(missing({ ...cell, f: { seat: 'D열 4번, 5번' } }, 'D 4–5')).toEqual([]);
    expect(missing({ ...cell, f: { seat: 'D열 4번, 6번' } }, 'D 4–6')).toEqual(['seat']);
  });

  test('열이 다른 좌석은 열과 번호의 짝까지 본다', () => {
    const cell = { f: { seat: 'D열 4번, E열 5번' }, base: { seat: '' }, conf: {} };
    for (const text of ['D열 4번, E열 5번', 'D4 · E5', 'Rang\nD\n4\nE\n5']) expect(missing(cell, text)).toEqual([]);
    expect(missing(cell, 'D열 5번, E열 4번')).toEqual(['seat']);
  });

  test('모든 레이아웃에 비평가 시험용 결함 셋이 정해져 있다', () => {
    const moods = JSON.parse(readFileSync(join(SKILL, 'moods.json'), 'utf8'));
    for (const { id } of LAYOUTS) expect(Object.keys(moods[id]?.controls ?? {}).sort()).toEqual(['align', 'overlap', 'space']);
  });

  test('빈 결과 양식과 안 한 단계를 check가 막고, 표를 채우면 표 지적만 사라진다', () => {
    writeFileSync(join(dir, 'run.json'), JSON.stringify({ id: 't', mood: 'minimal', baseline: { file: 'b.dc.html' }, candidates: [] }));
    writeFileSync(join(dir, 'b.dc.html'), '<html></html>');
    writeFileSync(join(dir, 'result.md'), template);
    const blank = check();
    expect(blank.code).toBe(1);
    expect(blank.out.match(/결과나 근거가 없다/g)).toHaveLength(8);
    writeFileSync(join(dir, 'result.md'), template.replaceAll('| | |', '| 미확인 | 못 봄 |'));
    const filled = check();
    expect(filled.code).toBe(1);
    expect(filled.out).not.toContain('결과나 근거가 없다');
    for (const step of ['재지 않았다', '비평받지 않았다', '나란히 보지 않았다', '측정 결과(metrics.json)가 없다']) expect(filled.out).toContain(step);
  });

  test('소유자가 방향을 고르기 전에는 후보를 그리지 않는다', () => {
    writeFileSync(join(dir, 'b.dc.html'), '<html></html>');
    writeFileSync(join(dir, 'run.json'), JSON.stringify({ id: 't', mood: 'minimal', baseline: { file: 'b.dc.html' }, candidates: [{ id: 'a', file: 'b.dc.html' }], level: '구조' }));
    const r = lab('measure');
    expect(r.code).toBe(1);
    expect(r.out).toContain('소유자의 선택이 필요하다');
  });

  test('절차를 다 밟아도 측정 결과와 어긋나면 check가 막는다', () => {
    const hash = createHash('sha256').update('<html></html>').digest('hex').slice(0, 12);
    const gates = { visitMedianMin: 3, visitMax: 20 };
    const setup = (id: string, candidates: object[], row: object, models = ['sonnet', 'opus']) => {
      writeFileSync(join(dir, 'b.dc.html'), '<html></html>');
      writeFileSync(join(dir, 'run.json'), JSON.stringify({ id: 't', mood: 'minimal', gates, baseline: { file: 'b.dc.html' }, candidates }));
      writeFileSync(join(dir, 'rounds.json'), JSON.stringify({ renders: { [id]: [hash] }, moods: { [id]: hash }, critique: { [id]: { file: hash, controlOk: true, models } } }));
      writeFileSync(join(dir, 'metrics.json'), JSON.stringify({ gates, templates: { [id]: hash }, rows: [{ id, violations: [], missing: [], visitMedian: 5, visitMax: 9, ...row }] }));
    };
    const verdicts = (v: string) => writeFileSync(join(dir, 'result.md'), template.replaceAll('| | |', `| ${v} | 근거 |`));
    const bad = { violations: ['line:x(2)'] };

    verdicts('통과');
    setup('baseline', [], {});
    expect(check().code).toBe(0);
    setup('baseline', [], bad);
    expect(check().out).toContain('"조판 완성도"가 통과로 적혀 있다');
    setup('baseline', [], {}, ['sonnet', 'sonnet']);
    expect(check().out).toContain('같은 모델');

    // 감사는 못 미친 사실을 적으면 끝나고, 고친 후보는 적어도 끝나지 않는다.
    verdicts('실패');
    setup('baseline', [], bad);
    expect(check().code).toBe(0);
    setup('a', [{ id: 'a', file: 'b.dc.html' }], bad);
    expect(check().out).toContain('합격선 미달');
  });

  // 짝이 되는 두 판(run.json plates)은 한 표로 판정한다.
  const hash = createHash('sha256').update('<html></html>').digest('hex').slice(0, 12);
  const gates = { visitMedianMin: 3, visitMax: 20 };
  const second = '35mm-landscape';
  const write = (name: string, v: unknown) => writeFileSync(join(dir, name), typeof v === 'string' ? v : JSON.stringify(v));
  const plates = () => write('run.json', { id: 't', mood: '35mm', gates, baseline: { file: 'b.dc.html' }, plates: [{ id: second, mood: second, file: 'b.dc.html' }], candidates: [] });

  test('판이 둘이면 check가 둘 다의 절차와 표를 측정과 대조한다', () => {
    const table = (first: string, other: string, same: string) =>
      write('result.md', ['조형 정체성', '독창성 · 중복성', '조판 완성도', '영화 독립성', '관람 회차 반영', '정보 수용성', '소장 가치', '뜻 읽힘']
        .map((axis) => `| ${axis} | ${first} | ${other} | ${same} | 근거 |`).join('\n'));
    const setup = ({ critiqued = ['baseline', second], violations = [] as string[], sameRules = true } = {}) => {
      const ids = ['baseline', second];
      write('b.dc.html', '<html></html>');
      plates();
      write('rounds.json', {
        renders: Object.fromEntries(ids.map((id) => [id, [hash]])),
        moods: Object.fromEntries(ids.map((id) => [id, hash])),
        critique: Object.fromEntries(critiqued.map((id) => [id, { file: hash, controlOk: true, models: ['sonnet', 'opus'] }])),
      });
      write('metrics.json', {
        gates,
        templates: Object.fromEntries(ids.map((id) => [id, hash])),
        rows: ids.map((id) => ({ id, violations: id === second ? violations : [], missing: [], visitMedian: 5, visitMax: 9 })),
        sameRules: [{ rule: '칸의 자리 고정', same: sameRules }],
      });
    };

    table('통과', '통과', '같음');
    setup();
    expect(check()).toEqual({ code: 0, out: 'O 빠진 규칙 없음\n' });
    setup({ critiqued: ['baseline'] });
    expect(check().out).toBe(`X ${second}: 지금 모습은 비평받지 않았다\n`);
    setup({ violations: ['line:x(2)'] });
    expect(check().out).toContain(`X ${second}: 인쇄 규격 위반 1건인데 "조판 완성도"가 통과로`);
    table('통과', '실패', '다름');
    expect(check().code).toBe(0);
    table('통과', '통과', '같음');
    setup({ sameRules: false });
    expect(check().out).toContain('"정보 수용성"의 같은 규칙이 같음으로');
  });

  test('tally는 둘째 판의 결함 쌍을 그 판 id로 판정한다', () => {
    const out = join(dir, 'out'), control = `control__align__${second}`;
    write('b.dc.html', '<html></html>');
    plates();
    write('rounds.json', { renders: {}, critique: null });
    mkdirSync(out, { recursive: true });
    write('out/pairs-key.json', {
      p01: { ab: ['control__align', 'baseline'], kind: 'control', mood: '35mm' },
      p02: { ab: [control, second], kind: 'control', mood: second },
    });
    write('out/packed-2.json', { id: second, file: hash });
    write('out/cards-key-2.json', {});
    for (const [c, choice] of [['critic-a-2', 'right'], ['critic-b-2', 'left']]) {
      mkdirSync(join(out, c), { recursive: true });
      write(`out/${c}/result.json`, [{ pair: 'p02', choice }]);
      write(`out/${c}/report.md`, '비평');
    }
    const r = lab('tally', '--models', 'sonnet,opus', '--candidate', second, '--out', out);
    expect(r.out).toContain('control 통과 1 / 1');
    expect(JSON.parse(readFileSync(join(dir, 'rounds.json'), 'utf8')).critique[second].controlOk).toBe(true);
    expect(lab('tally', '--models', 'sonnet,opus', '--candidate', 'x', '--out', out).out).toContain('--candidate 모르는 id: x');
  });

  test('도구 코드에 무드 이름을 넣지 않는다', () => {
    for (const file of ['lab.mjs', 'page.mjs', 'values.mjs']) {
      // 견본 영화 id는 무드 id와 같은 글자를 쓴다.
      const src = readFileSync(join(SKILL, file), 'utf8').replace(/\bfilm\([^)]*\)|FIXTURES\.films\.[\w-]+/g, '');
      for (const { id } of LAYOUTS) for (const q of ["'", '"', '`']) expect(src).not.toContain(`${q}${id}${q}`);
    }
  });

  const lost = (f: Record<string, string>, text: string) => missing({ base: {}, f, conf: {} }, text);

  test('날짜는 한 표기 안의 연 · 월 · 일을 모두 본다', () => {
    const date = '2025.07.05';
    for (const text of ['2025-07-05', '2025.07.05.', '2025. 7. 5 (토)', 'JUL 5 2025', 'July 5, 2025', '05·JUL·2025', '5 JUIL 2025', '05.07.2025', '2025년 7월 5일', '5\nJUL\n2025'])
      expect([text, lost({ date }, text)]).toEqual([text, []]);
    // 연도만, 다른 날, 다른 달, 예매번호, 두 날짜의 조각
    for (const text of ['2025', '2025.07.06', '2025.05.07', '20250705-0442', '2025-0705-1610', '2025.07.06 · 05.08.2025', 'JUL 2025', '2025.07\n5관'])
      expect([text, lost({ date }, text)]).toEqual([text, ['date']]);
    expect(lost({ date: '2025-08-15' }, '15 AOÛT 2025')).toEqual([]);
    expect(lost({ reissue: '2026-09-18' }, '18-SEP-2026')).toEqual([]);
    for (const text of ['SEP 2025', 'SEP·2025', '2025-09', '9\nSEP 2025']) expect([text, lost({ release: 'SEP 2025' }, text)]).toEqual([text, []]);
    expect(lost({ release: 'SEP 2025' }, '12 SEP 2025 · 2025.09.03')).toEqual(['release']);
  });

  test('좌석은 열 글자와 번호 전부를 본다', () => {
    for (const text of ['D4', 'D-4', 'D열 4번', 'D 4', 'Rang\nPlace\nD\n4']) expect([text, lost({ seat: 'D열 4번' }, text)]).toEqual([text, []]);
    for (const text of ['E4', 'D5', 'D열 14번', '4DX 22:30', 'D관 4.5', '20250705-D4'])
      expect([text, lost({ seat: 'D열 4번' }, text)]).toEqual([text, ['seat']]);
    expect(lost({ seat: 'D열 4번, 5번' }, 'D4 · D5')).toEqual([]);
    expect(lost({ seat: 'D열 4번, 5번' }, 'D열 4번')).toEqual(['seat']);
    expect(lost({ seat: 'F열 9번' }, 'No. 20260802-1610-F09')).toEqual(['seat']);
  });

  test('시안의 D에 없는 값도 빠진 것으로 세고, omits만 뺀다', () => {
    const cell = { base: { watchDate: '', titleOg: '' }, f: { poster: '/p.jpg', date: '2025.07.05', og: 'NIGHT', quote: '한 줄', rating: '' }, conf: { omits: ['quote'] } };
    expect(missing(cell, '')).toEqual(['watchDate', 'titleOg']);
    expect(missing({ ...cell, conf: {} }, '2025.07.05 NIGHT')).toEqual(['quote']);
    // 로마자 상영관은 '관'이 없어도 같은 값이고, 숫자 상영관은 그대로 있어야 한다.
    expect(missing({ base: {}, f: { screen: 'ScreenX관' }, conf: {} }, 'Salle ScreenX')).toEqual([]);
    expect(missing({ base: {}, f: { screen: '7관' }, conf: {} }, 'Salle 7')).toEqual(['screen']);
    expect(keysIn({ base: { seat: '', date: '' }, f: { seat: 'D열 4번', date: '2025.07.05' } }, '05·JUL·2025 D4')).toBe('date+seat');
  });

  const single = (over: object = {}) => write('run.json', { id: 't', mood: 'minimal', gates, baseline: { file: 'b.dc.html' }, candidates: [], ...over });
  const candidate = { id: 'a', file: 'b.dc.html' };

  test('moods도 후보가 있으면 소유자의 선택과 수정 상한을 지킨다', () => {
    write('b.dc.html', '<html></html>');
    single({ candidates: [candidate] });
    expect(lab('moods', '--out', join(dir, 'out')).out).toContain('소유자의 선택이 필요하다');
    single({ candidates: [candidate], level: '구조', direction: '그대로' });
    write('rounds.json', { renders: { a: ['1', '2', '3'] }, critique: null });
    const r = lab('moods', '--out', join(dir, 'out'));
    expect(r.code).toBe(1);
    expect(r.out).toContain('a: 수정 상한 2회를 다 썼다');
  });

  test('입력이 바뀐 측정값과 후보가 다 떨어진 회차는 check가 막는다', () => {
    write('b.dc.html', '<html></html>');
    single();
    write('metrics.json', { gates, templates: {}, rows: [], inputs: 'old' });
    expect(check().out).toContain('잰 뒤에 입력');
    write('metrics.json', { gates, templates: {}, rows: [] });
    expect(check().out).not.toContain('잰 뒤에 입력');
    single({ candidates: [{ ...candidate, dropped: '물림' }] });
    expect(check().out).toContain('남은 후보가 없다');
  });

  test('pack은 measure가 남긴 카드 목록만 담고, tally는 pack이 본 짝으로 판정한다', () => {
    const out = join(dir, 'packed-out'), ok = (...a: string[]) => lab(a[0], ...a.slice(1), '--out', out);
    write('b.dc.html', '<html></html>');
    single();
    write('rounds.json', { renders: {}, moods: { baseline: hash }, critique: null });
    for (const d of ['png', 'pairs-ab', 'pairs-ba']) mkdirSync(join(out, d), { recursive: true });
    for (const f of ['png/baseline__visits__night.png', 'png/baseline__cases__stale.png', 'moods.png', 'moods-small.png', 'films-baseline.png', 'extremes-baseline.png']) write(`packed-out/${f}`, 'x');
    write('packed-out/pairs-key.json', { p01: { ab: ['baseline', 'control__align'], kind: 'control' } });
    write('metrics.json', { templates: { baseline: hash } });
    expect(ok('pack').out).toContain('그린 카드 목록이 없다');
    write('metrics.json', { templates: { baseline: hash }, cards: ['baseline__visits__night'] });
    expect(ok('pack').code).toBe(0);
    expect(JSON.parse(readFileSync(join(out, 'cards-key.json'), 'utf8'))).toEqual({ '01': 'baseline__visits__night' });

    // pack 뒤에 다시 재서 번호의 뜻이 바뀌어도 pack 때의 짝으로 읽는다.
    write('packed-out/pairs-key.json', { p01: { ab: ['control__space', 'baseline'], kind: 'control' } });
    for (const c of ['critic-a', 'critic-b']) write(`packed-out/${c}/report.md`, '비평');
    write('packed-out/critic-a/result.json', [{ pair: 'p01', choice: 'left' }]);
    write('packed-out/critic-b/result.json', [{ pair: 'p01', choice: 'right' }]);
    expect(ok('tally', '--models', 'sonnet,opus').out).toContain('control 통과 1 / 1');
  });
});
