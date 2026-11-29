/* NO COMPONENT EVER RESOLVES A PROMISE (0.22.1).
 *
 * Every Obsidian Setting and component has a chaining `then(cb)` method that
 * calls `cb(this)` and returns `this`. So a promise callback that returns
 * one (`.then((k) => row.setDesc(k))`) makes the promise adopt it as a
 * thenable: `then` resolves with the same object again, forever, and the
 * window freezes in an endless microtask loop. It froze Obsidian whenever AI
 * Chat's settings tab opened with voice calls switched on.
 *
 * The rule the test holds: in the UI code, where components live, a
 * `.then(` callback has a block body, so it returns nothing. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const UI_DIRS = ['src/settings', 'src/view', 'src/bots'];

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

test('a .then callback in the UI code never returns a value that could be a component', () => {
  const bad = [];
  for (const file of UI_DIRS.flatMap(files)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/\.then\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>(?!\s*\{)/g)) {
      const line = text.slice(0, m.index).split('\n').length;
      bad.push(`${file}:${line}`);
    }
  }
  assert.deepEqual(bad, [], `Give these .then callbacks a block body: ${bad.join(', ')}`);
});

test('the rule catches the shape that froze the settings tab', () => {
  const re = /\.then\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>(?!\s*\{)/;
  assert.ok(re.test('void voice.readKey().then((k) => keyRow.setDesc(k));'));
  assert.ok(re.test('p.then(k => row.setName(k))'));
  assert.ok(!re.test('void voice.readKey().then((k) => {\n  keyRow.setDesc(k);\n});'));
});
