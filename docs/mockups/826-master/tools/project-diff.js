// Compare complete local project/ trees. Keep the server's serialization for unchanged HTML.
const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');

const SVG_EMPTY = new Set(['path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'use', 'stop']);
const HTML_VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const BOOLEAN = new Set(['disabled', 'checked', 'selected', 'multiple', 'readonly', 'required', 'hidden', 'autofocus', 'autoplay', 'controls', 'loop', 'muted', 'open', 'reversed', 'novalidate', 'formnovalidate', 'inert']);

// Only normalize known serialization changes, treating quoted attributes and raw text as opaque.
function normalizeHtml(html) {
  return html.replace(/<!--[\s\S]*?-->|<(script|style|textarea|title)\b(?:"[^"]*"|'[^']*'|[^'">])*?>[\s\S]*?<\/\1\s*>|<([a-zA-Z][\w:-]*)(?:"[^"]*"|'[^']*'|[^'">])*?>|[^<]+/gi, (tag, raw, name) => {
    if (tag[0] !== '<') return tag.replace(/&quot;/g, '"');
    if (!name) return tag;
    let normalized = tag.replace(/"[^"]*"|'[^']*'|(\s+)([\w:-]+)(?:[ \t]*=[ \t]*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g, (attribute, space, key) => {
      if (!key || !BOOLEAN.has(key.toLowerCase())) return attribute;
      const value = attribute.slice(space.length + key.length).trim();
      if (value && !/^=\s*(?:""|'')$/.test(value)) return attribute;
      return space + key + '=""';
    });
    if (SVG_EMPTY.has(name) && /\/\s*>$/.test(normalized)) {
      normalized = normalized.replace(/[ \t]*\/>$/, '></' + name + '>');
    } else if (HTML_VOID.has(name.toLowerCase())) {
      normalized = normalized.replace(/[ \t]*\/>$/, '>');
    }
    return normalized;
  });
}

function equalFile(file, left, right) {
  if (left.equals(right)) return true;
  if (file.endsWith('.html')) return normalizeHtml(left.toString()) === normalizeHtml(right.toString());
  if (file.endsWith('.json')) {
    const a = JSON.parse(left.toString());
    const b = JSON.parse(right.toString());
    if (file === 'design-system.json') {
      delete a.lastChange;
      delete b.lastChange;
    }
    return isDeepStrictEqual(a, b);
  }
  return false;
}

function readProject(dir) {
  const files = new Map();
  if (!fs.existsSync(dir)) return files;
  function walk(folder, prefix = '') {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const relative = prefix + entry.name;
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full, relative + '/');
      else if (entry.isFile()) files.set(relative, fs.readFileSync(full));
      else throw new Error('Unsupported project entry: ' + full);
    }
  }
  walk(dir);
  return files;
}

function compareProjects(before, after) {
  const changes = [];
  for (const file of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    if (!before.has(file)) changes.push({ status: 'ADD', file });
    else if (!after.has(file)) changes.push({ status: 'REMOVE', file });
    else if (!equalFile(file, before.get(file), after.get(file))) changes.push({ status: 'CHANGE', file });
  }
  return changes;
}

// Reuse the baseline spelling of equivalent lines, including when line insertions move them.
function retainHtmlLines(before, after) {
  const oldLines = before.toString().split('\n');
  const newLines = after.toString().split('\n');
  const oldKeys = normalizeHtml(before.toString()).split('\n');
  const newKeys = normalizeHtml(after.toString()).split('\n');
  if (oldLines.length !== oldKeys.length || newLines.length !== newKeys.length) return after;
  const spellings = new Map();
  for (let i = 0; i < oldKeys.length; i++) {
    const key = oldKeys[i];
    if (!spellings.has(key)) spellings.set(key, oldLines[i]);
    else if (spellings.get(key) !== oldLines[i]) spellings.set(key, null);
  }
  const retained = Buffer.from(newLines.map((line, i) => {
    if (newKeys[i] === oldKeys[i]) return oldLines[i];
    return spellings.get(newKeys[i]) ?? line;
  }).join('\n'));
  return equalFile('board.html', retained, after) ? retained : after;
}

function printChanges(changes) {
  for (const { status, file } of changes) console.log(status + ' ' + file);
  console.log(changes.length + ' file(s) differ');
}

if (require.main === module) {
  const [generated, published, ...extra] = process.argv.slice(2);
  if (!generated || !published || extra.length || !fs.existsSync(generated) || !fs.existsSync(published)) {
    console.error('Usage: node tools/project-diff.js <generated project/> <downloaded project/>');
    process.exitCode = 2;
  } else {
    const left = readProject(generated), right = readProject(published);
    if (!left.size || !right.size) throw new Error('Both project directories must contain files');
    const changes = compareProjects(left, right);
    printChanges(changes);
    process.exitCode = changes.length ? 1 : 0;
  }
}

module.exports = { normalizeHtml, equalFile, readProject, compareProjects, retainHtmlLines, printChanges };
