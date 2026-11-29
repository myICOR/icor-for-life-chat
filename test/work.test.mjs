/* Morphing faces: a working bot's face becomes the shape of what it does,
 * and the morph's alignment moves the line the least. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { shapeOfTool, alignShape, figureGeometry, FIGURE_SHAPES } from './build/pure.mjs';

test('Claude Code\'s tools become their shape: read a book, search a magnifier, edit a nib, write a page, helpers the people', () => {
  assert.equal(shapeOfTool('Read', 'notes/a.md'), 'book');
  assert.equal(shapeOfTool('Grep', 'tax'), 'magnifier');
  assert.equal(shapeOfTool('Edit', 'a.md'), 'nib');
  assert.equal(shapeOfTool('Write', 'b.md'), 'page');
  assert.equal(shapeOfTool('Task', ''), 'people');
  assert.equal(shapeOfTool('WebFetch', 'https://example.com'), 'compass');
});

test('a command says what it does: tests, git, a build, the web, else the screen', () => {
  assert.equal(shapeOfTool('Bash', 'npm test'), 'clipboard');
  assert.equal(shapeOfTool('Bash', 'git commit -m x'), 'signpost');
  assert.equal(shapeOfTool('Bash', 'npm run build'), 'gear');
  assert.equal(shapeOfTool('Bash', 'curl https://example.com'), 'compass');
  assert.equal(shapeOfTool('Bash', 'ls -la'), 'monitor');
});

test('an outside tool says its subject in its name; an unknown one is a puzzle piece', () => {
  assert.equal(shapeOfTool('mcp__todoist__find-tasks'), 'clipboard');
  assert.equal(shapeOfTool('mcp__gmail__send_message'), 'tray');
  assert.equal(shapeOfTool('mcp__calendar__list_events'), 'calendar');
  assert.equal(shapeOfTool('mcp__acme__frobnicate'), 'puzzle');
  for (const name of ['Read', 'Edit', 'Bash', 'mcp__x__y', 'Whatever']) assert.ok(FIGURE_SHAPES.includes(shapeOfTool(name, '')), name);
});

test('the morph starts the goal shape where the line moves least, in either direction', () => {
  const from = figureGeometry('Quill', 'nib', 80).pts;
  const to = figureGeometry('x', 'book', 80).pts;
  const aligned = alignShape(from, to);
  assert.equal(aligned.length, from.length);
  const cost = (a, b) => a.reduce((s, p, i) => s + (p[0] - b[i][0]) ** 2 + (p[1] - b[i][1]) ** 2, 0);
  assert.ok(cost(from, aligned) <= cost(from, to) + 1e-6, 'aligned is never worse than as it came');
  // Aligning a shape to a rotated copy of itself finds the rotation back.
  const rotated = [...to.slice(40), ...to.slice(0, 40)];
  assert.ok(cost(to, alignShape(to, rotated)) < 1e-6);
});
