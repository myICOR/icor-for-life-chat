/* A canvas as data (0.24.0): what a bot is told about a board and the edits
 * it makes, after a brainstorm call where it could not say which card was
 * selected. Every card text and name here is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCanvasActions, cardSummary, describeCanvas, newCanvasId, contextPreamble } from './build/pure.mjs';

const board = () => ({
  nodes: [
    { id: 'a1', type: 'text', text: 'Launch plan', x: 0, y: 0, width: 260, height: 100 },
    { id: 'b2', type: 'file', file: '04 Notes/Pricing.md', x: 400, y: 0, width: 400, height: 300 },
    { id: 'c3', type: 'group', label: 'Ideas', x: -50, y: -80, width: 900, height: 450 },
  ],
  edges: [{ id: 'e1', fromNode: 'a1', toNode: 'b2' }],
});
let n = 0;
const ids = () => `n${++n}`;

test('a bot is told which cards are selected, in full, and what is in view', () => {
  const text = describeCanvas(board(), ['a1'], { minX: -100, minY: -100, maxX: 500, maxY: 200 });
  assert.match(text, /^3 cards, 1 lines\./);
  assert.match(text, /Selected \(1\):\n- a1 · text "Launch plan" · at 0,0, 260×100/);
  assert.match(text, /In view: -100,-100 to 500,200, 3 cards/);
  assert.match(describeCanvas(board(), [], null), /Selected: nothing\./);
  assert.match(cardSummary(board().nodes[1]), /b2 · note 04 Notes\/Pricing\.md/);
  assert.match(cardSummary(board().nodes[2]), /c3 · group "Ideas"/);
});

test('reading a whole board lists every card and line', () => {
  const text = describeCanvas(board(), [], null, true);
  assert.match(text, /All cards:\n- a1/);
  assert.match(text, /Lines:\n- e1: a1 → b2/);
});

test('new cards go beside the selection and stack; they end up selected', () => {
  const r = applyCanvasActions(board(), [{ op: 'add_text', text: 'First idea' }, { op: 'add_text', text: 'Second idea' }], { selected: ['a1'], viewport: null, newId: ids });
  const [one, two] = r.data.nodes.slice(-2);
  assert.equal(one.x, 320); // right of a1 (260) plus the gap
  assert.equal(one.y, 0);
  assert.equal(two.x, one.x);
  assert.ok(two.y >= one.y + one.height, 'the second stacks under the first');
  assert.deepEqual(r.select, [one.id, two.id]);
  assert.ok(r.changed);
});

test('without a selection, new cards go to the middle of the view, else right of everything', () => {
  const inView = applyCanvasActions(board(), [{ op: 'add_text', text: 'x' }], { selected: [], viewport: { minX: 1000, minY: 1000, maxX: 2000, maxY: 1600 }, newId: ids });
  const card = inView.data.nodes.at(-1);
  assert.equal(card.x, 1500 - card.width / 2);
  const blind = applyCanvasActions(board(), [{ op: 'add_note', path: '04 Notes/Pricing.md' }], { selected: [], viewport: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, newId: ids });
  assert.equal(blind.data.nodes.at(-1).x, 850 + 120); // right of the board's edge (group to 850) with a double gap
});

test('connect, group, colour, move, change text, remove: each reported, unknown ids never guessed', () => {
  const r = applyCanvasActions(board(), [
    { op: 'connect', from: 'b2', to: 'a1', label: 'feeds' },
    { op: 'group', ids: ['a1', 'b2'], label: 'Now' },
    { op: 'color', ids: ['a1'], color: '4' },
    { op: 'move', id: 'a1', x: 10.4, y: 20.6 },
    { op: 'update_text', id: 'a1', text: 'Launch plan v2' },
    { op: 'update_text', id: 'b2', text: 'nope' },
    { op: 'connect', from: 'a1', to: 'zz' },
    { op: 'remove', ids: ['e1', 'zz'] },
  ], { selected: [], viewport: null, newId: ids });
  const edge = r.data.edges.find((e) => e.label === 'feeds');
  assert.deepEqual([edge.fromNode, edge.toNode, edge.fromSide, edge.toSide], ['b2', 'a1', 'left', 'right']);
  assert.equal(r.data.nodes[0].type, 'group', 'a group goes first, behind its cards');
  assert.equal(r.data.nodes[0].label, 'Now');
  const a1 = r.data.nodes.find((x) => x.id === 'a1');
  assert.deepEqual([a1.x, a1.y, a1.color, a1.text], [10, 21, '4', 'Launch plan v2']);
  assert.ok(r.report.some((l) => /b2 is a file card/.test(l)));
  assert.ok(r.report.some((l) => /Cannot connect: no card zz/.test(l)));
  assert.ok(r.report.some((l) => /Removed e1; no card or line zz/.test(l)));
  assert.ok(!r.data.edges.some((e) => e.id === 'e1'));
});

test('removing a card removes its lines; select and zoom are passed on, not applied to the data', () => {
  const r = applyCanvasActions(board(), [{ op: 'remove', ids: ['a1'] }, { op: 'select', ids: ['b2', 'gone'] }, { op: 'zoom' }], { selected: [], viewport: null, newId: ids });
  assert.equal(r.data.edges.length, 0);
  assert.deepEqual(r.select, ['b2']);
  assert.equal(r.zoom, 'all');
  const untouched = board();
  applyCanvasActions(untouched, [{ op: 'remove', ids: ['a1'] }], { selected: [], viewport: null, newId: ids });
  assert.equal(untouched.nodes.length, 3, 'the input is never changed in place');
});

test('ids look like Obsidian\'s: 16 hex digits', () => {
  assert.match(newCanvasId(), /^[0-9a-f]{16}$/);
});

test('each message says which cards are selected when a canvas is in front, and where the cursor is in a note', () => {
  assert.equal(
    contextPreamble({ path: 'B/Board.canvas', basename: 'Board', selection: null, fromLine: null, toLine: null, kind: 'canvas', cards: ['a1 · text "Launch plan" · at 0,0, 260×100'] }),
    'Open canvas: B/Board.canvas\nSelected cards (1):\n- a1 · text "Launch plan" · at 0,0, 260×100',
  );
  assert.equal(contextPreamble({ path: 'B/Board.canvas', basename: 'Board', selection: null, fromLine: null, toLine: null, kind: 'canvas', cards: [] }), 'Open canvas: B/Board.canvas\nSelected cards: none.');
  assert.equal(
    contextPreamble({ path: 'N/Plan.md', basename: 'Plan', selection: null, fromLine: null, toLine: null, cursorLine: 12, heading: '## Plan > ### This week' }),
    'Open note: N/Plan.md\nCursor: line 12, under ## Plan > ### This week',
  );
  // A selection says the selection, not the cursor.
  assert.doesNotMatch(contextPreamble({ path: 'N/Plan.md', basename: 'Plan', selection: 'x', fromLine: 3, toLine: 3, cursorLine: 3 }), /Cursor:/);
});

test('the canvas context says how big the board is, so "the only card" is never guessed', () => {
  assert.match(contextPreamble({ path: 'B/Board.canvas', basename: 'Board', selection: null, fromLine: null, toLine: null, kind: 'canvas', cards: [], cardCount: 2 }), /^Open canvas: B\/Board\.canvas \(2 cards\)/);
  assert.match(contextPreamble({ path: 'B/Board.canvas', basename: 'Board', selection: null, fromLine: null, toLine: null, kind: 'canvas', cards: [], cardCount: 1 }), /\(1 card\)/);
});
