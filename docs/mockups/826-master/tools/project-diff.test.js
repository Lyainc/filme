const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { equalFile, compareProjects, retainHtmlLines, readProject } = require('./project-diff');
const buf = Buffer.from;

function run(...args) {
  const gen = path.join(__dirname, 'gen-canvas.js');
  const result = spawnSync(process.execPath, [gen, ...args], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result;
}

test('normalizes server HTML serialization without altering text, script or attribute content', () => {
  const before = buf('<svg><path d="x"/></svg><input disabled>');
  const after = buf('<svg><path d="x"></path></svg><input disabled="" />');
  assert(equalFile('board.dc.html', before, after));
  assert(!equalFile('board.dc.html', before, buf('<svg><path d="y"></path></svg><input disabled="">')));
  assert(!equalFile('board.dc.html', buf('<script>const x = "<path/>";</script>'), buf('<script>const x = "<path></path>";</script>')));
  assert(!equalFile('board.dc.html', buf('<div title=" disabled">'), buf('<div title=" disabled=\'\'">')));
  assert(!equalFile('board.dc.html', buf('<input disabled>'), buf('<input>')));
  assert(equalFile('board.dc.html', buf('<p>&quot;원본&quot;이면</p>'), buf('<p>"원본"이면</p>')));
  assert(!equalFile('board.dc.html', buf('<script>x = `&quot;`</script>'), buf('<script>x = `"`</script>')));
});

test('keeps baseline serialization of unchanged lines after moving and changing another line', () => {
  const before = buf('<svg><path d="x"></path></svg>\n<input disabled="">\nOld');
  const after = buf('Inserted\n<svg><path d="x"/></svg>\n<input disabled>\nNew');
  const retained = retainHtmlLines(before, after);
  assert.equal(retained.toString(), 'Inserted\n<svg><path d="x"></path></svg>\n<input disabled="">\nNew');
  assert(equalFile('board.dc.html', retained, after));
});

test('compares all paths and only ignores design-system.json lastChange', () => {
  const before = new Map([['design-system.json', buf('{"version":1,"lastChange":{"at":"old"}}')], ['old.txt', buf('old')], ['x.json', buf('{"lastChange":1}')]]);
  const after = new Map([['design-system.json', buf('{"lastChange":{"at":"new"},"version":1}')], ['new.txt', buf('new')], ['x.json', buf('{"lastChange":2}')]]);
  assert.deepEqual(compareProjects(before, after), [
    { status: 'ADD', file: 'new.txt' }, { status: 'REMOVE', file: 'old.txt' }, { status: 'CHANGE', file: 'x.json' }
  ]);
});

test('regeneration reports changed annotated frame and retains historical boards and index', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'filme-canvas-test-'));
  const before = path.join(root, 'before');
  const after = path.join(root, 'after');
  run(before);
  const base = path.join(before, 'project');
  const oldFrame = path.join(base, 'master/E-01.dc.html');
  const text = readFileSync(oldFrame, 'utf8');
  // Simulate an older published annotation on a frame that must be considered in unit mode.
  assert(text.includes('<h2>기능 · 요구</h2>'));
  writeFileSync(oldFrame, text.replace('<h2>기능 · 요구</h2>', '<h2>old annotation</h2>'));
  const historicalKey = 'decisions/D03-test.dc.html';
  writeFileSync(path.join(base, historicalKey), 'historical content');
  writeFileSync(path.join(base, 'decisions/D02-palette.dc.html'), 'older published D02');
  const canvasPath = path.join(base, 'canvas.json');
  const index = JSON.parse(readFileSync(canvasPath, 'utf8'));
  index.boards[historicalKey] = { x: 5000, y: 0, w: 100, h: 100, title: 'Historic D03', page: 'decisions' };
  index.order.push(historicalKey);
  writeFileSync(canvasPath, JSON.stringify(index));
  const evidence = [...readProject(base).keys()].find(file => file.startsWith('evidence/'));
  const unit = path.basename(evidence, '.dc.html');
  const result = run(after, unit, '--baseline', base);
  assert.match(result.stdout, /CHANGE master\/E-01\.dc\.html/);
  const output = path.join(after, 'project');
  assert.equal(readFileSync(path.join(output, historicalKey), 'utf8'), 'historical content');
  assert.equal(readFileSync(path.join(output, 'decisions/D02-palette.dc.html'), 'utf8'), 'older published D02');
  const next = JSON.parse(readFileSync(path.join(output, 'canvas.json'), 'utf8'));
  assert.deepEqual(next.boards[historicalKey], index.boards[historicalKey]);
  assert(next.order.includes(historicalKey));
  assert.match(run(after).stdout, /0 file\(s\) differ/);
  const other = index.order.find(file => file.startsWith('evidence/') && file !== evidence);
  index.boards[other].h = 9876;
  writeFileSync(canvasPath, JSON.stringify(index));
  writeFileSync(path.join(base, other), 'older evidence');
  const partial = run(after, unit, '--baseline', base);
  assert.match(partial.stderr, /evidence outside selected unit differs/);
  assert.equal(readFileSync(path.join(output, other), 'utf8'), 'older evidence');
  assert.equal(JSON.parse(readFileSync(path.join(output, 'canvas.json'), 'utf8')).boards[other].h, 9876);
});

test('locally generated D01 and D02 cannot mask missing published files or index entries', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'filme-incomplete-'));
  const base = path.join(root, 'project');
  run(root);
  const indexPath = path.join(base, 'canvas.json');
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  delete index.boards['decisions/D01-selection-serif-brick.dc.html'];
  index.order = index.order.filter(file => file !== 'decisions/D02-palette.dc.html');
  writeFileSync(indexPath, JSON.stringify(index));
  const result = run(path.join(root, 'next'), '--baseline', base);
  assert.match(result.stderr, /historical decision boards missing: D01, D02, D03/);
});

test('single-unit generation in a new folder supplies every indexed evidence board', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'filme-unit-'));
  run(root, 'questions');
  const files = readProject(path.join(root, 'project'));
  const index = JSON.parse(files.get('canvas.json').toString());
  const missing = index.order.filter(file => !files.has(file));
  assert.deepEqual(missing, []);
});

test('browser ZIP index cannot replace a source project index', () => {
  const base = mkdtempSync(path.join(tmpdir(), 'filme-zip-'));
  const index = JSON.stringify({ artboards: [{ file: 'decisions/D03-ghost.dc.html' }] });
  writeFileSync(path.join(base, 'canvas.json'), index);
  const result = spawnSync(process.execPath, [path.join(__dirname, 'gen-canvas.js'), path.join(base, 'next'), '--baseline', base], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Browser ZIP/);
  assert.equal(readFileSync(path.join(base, 'canvas.json'), 'utf8'), index);
});
