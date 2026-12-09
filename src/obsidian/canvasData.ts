/* A CANVAS AS DATA: what a bot is told about a board, and the edits it makes
 * to one (0.24.0). Holista, after a brainstorm call on 29 November 2026: "I was
 * asked which card was selected on a canvas, and I could not tell."
 *
 * Pure: the shape is Obsidian's JSON Canvas (nodes and edges), read from the
 * open canvas view and written back to it by src/obsidian/bridge.ts, so the
 * person sees each card appear and nothing unsaved is overwritten. */

export interface CanvasNodeData {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  file?: string;
  subpath?: string;
  url?: string;
  label?: string;
  color?: string;
  [key: string]: unknown;
}

export interface CanvasEdgeData {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide?: string;
  toSide?: string;
  label?: string;
  color?: string;
  [key: string]: unknown;
}

export interface CanvasData {
  nodes: CanvasNodeData[];
  edges: CanvasEdgeData[];
  [key: string]: unknown;
}

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const clip = (s: string, n: number): string => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat;
};

const round = (n: number): number => Math.round(n);

/** One card in a line: its id, what it is, what it says or points to, and where. */
export function cardSummary(n: CanvasNodeData, textChars = 200): string {
  let what: string;
  if (n.type === 'text') what = `text "${clip(n.text ?? '', textChars)}"`;
  else if (n.type === 'file') what = `note ${n.file ?? '?'}${n.subpath ?? ''}`;
  else if (n.type === 'link') what = `link ${n.url ?? '?'}`;
  else if (n.type === 'group') what = `group "${clip(n.label ?? '', 80)}"`;
  else what = n.type;
  return `${n.id} · ${what}${n.color ? ` · colour ${n.color}` : ''} · at ${round(n.x)},${round(n.y)}, ${round(n.width)}×${round(n.height)}`;
}

export function boxOf(nodes: readonly CanvasNodeData[]): Box | null {
  if (!nodes.length) return null;
  return {
    minX: Math.min(...nodes.map((n) => n.x)),
    minY: Math.min(...nodes.map((n) => n.y)),
    maxX: Math.max(...nodes.map((n) => n.x + n.width)),
    maxY: Math.max(...nodes.map((n) => n.y + n.height)),
  };
}

const usable = (b: Box | null): b is Box => !!b && b.maxX - b.minX > 1 && b.maxY - b.minY > 1;

const overlaps = (n: CanvasNodeData, b: Box): boolean => n.x < b.maxX && n.x + n.width > b.minX && n.y < b.maxY && n.y + n.height > b.minY;

/**
 * The board as a bot needs it: how much is on it, what is selected (in full),
 * and what is in view. `all` lists every card too, for reading a whole board.
 */
export function describeCanvas(data: CanvasData, selected: readonly string[], viewport: Box | null, all = false): string {
  const lines = [`${data.nodes.length} cards, ${data.edges.length} lines.`];
  const picked = data.nodes.filter((n) => selected.includes(n.id));
  if (picked.length) {
    lines.push(`Selected (${picked.length}):`);
    for (const n of picked) lines.push(`- ${cardSummary(n, 1500)}`);
  } else {
    lines.push('Selected: nothing.');
  }
  if (usable(viewport)) {
    const seen = data.nodes.filter((n) => overlaps(n, viewport));
    lines.push(`In view: ${round(viewport.minX)},${round(viewport.minY)} to ${round(viewport.maxX)},${round(viewport.maxY)}, ${seen.length} cards${seen.length && !all ? `: ${seen.slice(0, 12).map((n) => cardSummary(n, 60)).join('; ')}` : ''}.`);
  }
  if (all) {
    lines.push('All cards:');
    for (const n of data.nodes) lines.push(`- ${cardSummary(n, 400)}`);
    if (data.edges.length) {
      lines.push('Lines:');
      for (const e of data.edges) lines.push(`- ${e.id}: ${e.fromNode} → ${e.toNode}${e.label ? ` "${clip(e.label, 80)}"` : ''}`);
    }
  }
  return lines.join('\n');
}

/* ---------------------------------------------------------------- edits */

export type Side = 'top' | 'right' | 'bottom' | 'left';
export type Align = 'start' | 'center' | 'end';

/**
 * Where a card or group goes beside a card already on the board (2.0.7): right of, left of, below or above it (one
 * across and one up or down may be combined), `gap` apart (40), along its top or left edge, its centre, or its far edge.
 */
export interface Place {
  right_of?: string;
  left_of?: string;
  below?: string;
  above?: string;
  gap?: number;
  align?: Align;
}

export type CanvasAction =
  | { op: 'add_text'; text: string; near?: string; place?: Place; color?: string; width?: number }
  | { op: 'add_note'; path: string; near?: string; place?: Place; color?: string; width?: number; height?: number }
  | { op: 'add_link'; url: string; near?: string; place?: Place; color?: string; width?: number; height?: number }
  | { op: 'update_text'; id: string; text: string }
  /** "" or "none" clears the colour. */
  | { op: 'color'; ids: string[]; color: string }
  | { op: 'move'; id: string; x: number; y: number; width?: number; height?: number }
  | { op: 'connect'; from: string; to: string; label?: string; fromSide?: Side; toSide?: Side }
  | { op: 'group'; ids: string[]; label?: string; place?: Place }
  | { op: 'grid'; ids: string[]; columns: number; gap?: number; x?: number; y?: number; align?: 'top' | 'center' | 'bottom' }
  | { op: 'align'; ids: string[]; axis: 'x' | 'y'; to: Align }
  | { op: 'remove'; ids: string[] }
  | { op: 'select'; ids: string[] }
  | { op: 'zoom'; ids?: string[] };

export interface ApplyResult {
  data: CanvasData;
  /** What happened, one line per action, with the ids made. */
  report: string[];
  /** Cards to select afterwards (the ones made, unless the actions chose). */
  select: string[] | null;
  /** Cards to bring into view, or all of them. */
  zoom: string[] | 'all' | null;
  changed: boolean;
  /** Text cards sized to their text, for the view to measure as rendered and size again. */
  autoHeight: string[];
  /** Every card and line the actions made or changed, so warnings about them come first. */
  touched: string[];
}

const GAP = 60;
const PLACE_GAP = 40;
export const TEXT_WIDTH = 280;

/**
 * A text card's height before it is rendered, for a canvas that is not on screen (Obsidian draws no card there to
 * measure). Calibrated on a real board (9 Dec 2026, Demo vault): 40 px of padding, 27 px per line of text or list item
 * (wrapped at the card's width), more for headings (# 46, ## 38, ### 32), 14 px for an empty line between paragraphs.
 * A heading, a line and a list item measured 131 px; this gives 132. The bridge measures the rendered card when it can.
 */
export function estimateTextHeight(text: string, width = TEXT_WIDTH): number {
  const perLine = Math.max(8, Math.floor((width - 40) / 7.5));
  let h = 40;
  for (const raw of (text.trim() || ' ').split('\n')) {
    const l = raw.trim();
    if (!l) { h += 14; continue; }
    const head = /^(#{1,6})\s/.exec(l);
    const level = head?.[1]?.length ?? 0;
    const lineH = level === 1 ? 46 : level === 2 ? 38 : level >= 3 ? 32 : 27;
    h += lineH * Math.max(1, Math.ceil(l.length / perLine));
  }
  return Math.min(4000, Math.round(h));
}

/** The sides a line leaves and enters by: horizontal neighbours right to left, vertical ones bottom to top. */
export function autoSides(a: CanvasNodeData, b: CanvasNodeData): { fromSide: Side; toSide: Side } {
  const gapX = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
  const gapY = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
  const dx = b.x + b.width / 2 - (a.x + a.width / 2);
  const dy = b.y + b.height / 2 - (a.y + a.height / 2);
  const horizontal = gapX > 0 || gapY > 0 ? gapX >= gapY : Math.abs(dx) >= Math.abs(dy);
  if (horizontal) return dx >= 0 ? { fromSide: 'right', toSide: 'left' } : { fromSide: 'left', toSide: 'right' };
  return dy >= 0 ? { fromSide: 'bottom', toSide: 'top' } : { fromSide: 'top', toSide: 'bottom' };
}

function sidePoint(n: CanvasNodeData, side: string): { x: number; y: number } {
  if (side === 'top') return { x: n.x + n.width / 2, y: n.y };
  if (side === 'bottom') return { x: n.x + n.width / 2, y: n.y + n.height };
  if (side === 'left') return { x: n.x, y: n.y + n.height / 2 };
  return { x: n.x + n.width, y: n.y + n.height / 2 };
}

const intersects = (a: CanvasNodeData, b: CanvasNodeData): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const contains = (outer: CanvasNodeData, inner: CanvasNodeData): boolean =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

/** Whether the straight segment p→q crosses the box (Liang-Barsky). */
function segmentHits(p: { x: number; y: number }, q: { x: number; y: number }, r: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const edges: Array<[number, number]> = [
    [-dx, p.x - r.minX],
    [dx, r.maxX - p.x],
    [-dy, p.y - r.minY],
    [dy, r.maxY - p.y],
  ];
  for (const [pp, qq] of edges) {
    if (pp === 0) {
      if (qq < 0) return false;
      continue;
    }
    const t = qq / pp;
    if (pp < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
  }
  return t0 < t1;
}

/** A card by its short title, as a person would name it, with its id: "Launch plan" (a1). */
export function shortTitle(n: CanvasNodeData): string {
  let t = '';
  if (n.type === 'text') {
    t = (n.text ?? '').split('\n').map((l) => l.replace(/^[#>*+\-\s]+/, '').replace(/\[\[|\]\]|\*\*|__|`/g, '').trim()).find(Boolean) ?? '';
  } else if (n.type === 'file') t = (n.file ?? '').split('/').pop()?.replace(/\.md$/, '') ?? '';
  else if (n.type === 'link') t = (n.url ?? '').replace(/^https?:\/\/(www\.)?/, '');
  else if (n.type === 'group') t = n.label ?? '';
  return t ? `"${clip(t, 32)}" (${n.id})` : `${n.type === 'group' ? 'group' : 'card'} ${n.id}`;
}

/**
 * What looks wrong on a board after an edit: two cards whose rectangles overlap (a group and the cards inside it
 * excepted), and a line that, drawn straight between the sides it attaches to, passes through a third card.
 * Those about `first` come first; at most `limit`, then how many more.
 */
export function layoutWarnings(data: CanvasData, first: readonly string[] = [], limit = 12): string[] {
  const focus = new Set(first);
  const found: Array<{ text: string; hot: boolean }> = [];
  const nodes = data.nodes;
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i] as CanvasNodeData;
      const b = nodes[j] as CanvasNodeData;
      if (!intersects(a, b)) continue;
      if ((a.type === 'group' && contains(a, b)) || (b.type === 'group' && contains(b, a))) continue;
      found.push({ text: `${shortTitle(a)} overlaps ${shortTitle(b)}.`, hot: focus.has(a.id) || focus.has(b.id) });
    }
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const e of data.edges) {
    const from = byId.get(e.fromNode);
    const to = byId.get(e.toNode);
    if (!from || !to) continue;
    const auto = autoSides(from, to);
    const p = sidePoint(from, e.fromSide ?? auto.fromSide);
    const q = sidePoint(to, e.toSide ?? auto.toSide);
    for (const n of nodes) {
      if (n === from || n === to || n.type === 'group') continue;
      if (!segmentHits(p, q, { minX: n.x + 2, minY: n.y + 2, maxX: n.x + n.width - 2, maxY: n.y + n.height - 2 })) continue;
      found.push({
        text: `The line ${shortTitle(from)} → ${shortTitle(to)}${e.label ? ` "${clip(e.label, 30)}"` : ''} passes through ${shortTitle(n)}.`,
        hot: focus.has(e.id) || focus.has(from.id) || focus.has(to.id) || focus.has(n.id),
      });
    }
  }
  const sorted = [...found.filter((f) => f.hot), ...found.filter((f) => !f.hot)].map((f) => f.text);
  return sorted.length > limit ? [...sorted.slice(0, limit), `…and ${sorted.length - limit} more.`] : sorted;
}

/**
 * Applies a bot's edits to a board's data. New cards go where `place` says (beside a card), else next to what they
 * are `near` (a card id, or "selection"), else next to the selection, else in the middle of the view, else to the
 * right of everything; several new cards near the same place stack in a column. A card made earlier in the same
 * call is "#n", its action's number. Text cards are sized to their text: `heights` gives the measured ones, else
 * the estimate. Unknown ids are reported, never guessed.
 */
export function applyCanvasActions(
  input: CanvasData,
  actions: readonly CanvasAction[],
  opts: { selected: readonly string[]; viewport: Box | null; newId: () => string; heights?: ReadonlyMap<string, number> },
): ApplyResult {
  const data: CanvasData = { ...input, nodes: input.nodes.map((n) => ({ ...n })), edges: input.edges.map((e) => ({ ...e })) };
  const report: string[] = [];
  const made: string[] = [];
  const madeAt = new Map<number, string>();
  const touched = new Set<string>();
  const autoHeight = new Set<string>();
  let select: string[] | null = null;
  let zoom: string[] | 'all' | null = null;
  let changed = false;
  const ref = (id: string): string => {
    const m = /^#(\d+)$/.exec(id.trim());
    return m ? (madeAt.get(Number(m[1])) ?? id) : id;
  };
  const byId = (id: string) => {
    const real = ref(id);
    return data.nodes.find((n) => n.id === real);
  };
  const stacks = new Map<string, { x: number; y: number }>();
  const fitText = (id: string, text: string, width: number): number => {
    autoHeight.add(id);
    return Math.round(opts.heights?.get(id) ?? estimateTextHeight(text, width));
  };
  const how = (id: string) => `sized to its text (${opts.heights?.has(id) ? 'measured' : 'estimated'})`;

  const nearPlace = (near: string | undefined, size: { width: number; height: number }): { x: number; y: number } => {
    const anchorNode = near && near !== 'selection' ? byId(near) : undefined;
    const sel = data.nodes.filter((n) => opts.selected.includes(n.id));
    let key: string;
    let start: { x: number; y: number };
    if (anchorNode) {
      key = `node:${anchorNode.id}`;
      start = { x: anchorNode.x + anchorNode.width + GAP, y: anchorNode.y };
    } else if (sel.length && near !== 'view') {
      const b = boxOf(sel) as Box;
      key = 'selection';
      start = { x: b.maxX + GAP, y: b.minY };
    } else if (usable(opts.viewport)) {
      key = 'view';
      start = { x: (opts.viewport.minX + opts.viewport.maxX) / 2 - size.width / 2, y: (opts.viewport.minY + opts.viewport.maxY) / 2 - size.height / 2 };
    } else {
      const b = boxOf(input.nodes);
      key = 'right';
      start = b ? { x: b.maxX + GAP * 2, y: b.minY } : { x: 0, y: 0 };
    }
    const at = stacks.get(key) ?? start;
    stacks.set(key, { x: at.x, y: at.y + size.height + 40 });
    return { x: Math.round(at.x), y: Math.round(at.y) };
  };

  /** Beside a card, or a sentence saying why not. */
  const besidePlace = (p: Place, size: { width: number; height: number }): { x: number; y: number } | string => {
    const gap = p.gap ?? PLACE_GAP;
    const hRef = p.right_of ?? p.left_of;
    const vRef = p.below ?? p.above;
    if (hRef === undefined && vRef === undefined) return 'place needs right_of, left_of, below or above';
    const h = hRef !== undefined ? byId(hRef) : undefined;
    const v = vRef !== undefined ? byId(vRef) : undefined;
    if (hRef !== undefined && !h) return `no card ${hRef} to place it by`;
    if (vRef !== undefined && !v) return `no card ${vRef} to place it by`;
    const along = (start: number, length: number, own: number) => (p.align === 'center' ? start + (length - own) / 2 : p.align === 'end' ? start + length - own : start);
    let x = 0;
    let y = 0;
    if (h) x = p.right_of !== undefined ? h.x + h.width + gap : h.x - gap - size.width;
    else if (v) x = along(v.x, v.width, size.width);
    if (v) y = p.below !== undefined ? v.y + v.height + gap : v.y - gap - size.height;
    else if (h) y = along(h.y, h.height, size.height);
    return { x: Math.round(x), y: Math.round(y) };
  };

  /** Moves cards to new places; a group takes the cards inside it along, unless they are moved themselves. */
  const moveAll = (plan: ReadonlyArray<{ n: CanvasNodeData; x: number; y: number }>) => {
    const planned = new Set(plan.map((p) => p.n));
    const inside = new Map(plan.map((p) => [p.n, p.n.type === 'group' ? data.nodes.filter((m) => m !== p.n && !planned.has(m) && contains(p.n, m)) : []]));
    const moved = new Set<CanvasNodeData>();
    for (const { n, x, y } of plan) {
      const dx = Math.round(x) - n.x;
      const dy = Math.round(y) - n.y;
      n.x += dx;
      n.y += dy;
      touched.add(n.id);
      for (const m of inside.get(n) ?? []) {
        if (moved.has(m)) continue;
        moved.add(m);
        m.x += dx;
        m.y += dy;
      }
    }
  };

  const existing = (ids: readonly string[], what: string): CanvasNodeData[] => {
    const out: CanvasNodeData[] = [];
    const missing: string[] = [];
    for (const id of ids) {
      const n = byId(id);
      if (!n) missing.push(id);
      else if (!out.includes(n)) out.push(n);
    }
    if (missing.length) report.push(`No card ${missing.join(', ')} to ${what}.`);
    return out;
  };

  for (const [i, a] of actions.entries()) {
    switch (a.op) {
      case 'add_text':
      case 'add_note':
      case 'add_link': {
        const id = opts.newId();
        const width = Math.round(a.width ?? (a.op === 'add_text' ? TEXT_WIDTH : 400));
        const height = a.op === 'add_text' ? fitText(id, a.text, width) : Math.round(a.height ?? (a.op === 'add_note' ? 400 : 300));
        const size = { width, height };
        let pos: { x: number; y: number };
        let note = '';
        if (a.place) {
          const p = besidePlace(a.place, size);
          if (typeof p === 'string') {
            note = ` (${p}; placed by near instead)`;
            pos = nearPlace(a.near, size);
          } else pos = p;
        } else pos = nearPlace(a.near, size);
        const node: CanvasNodeData =
          a.op === 'add_text'
            ? { id, type: 'text', text: a.text, ...pos, ...size }
            : a.op === 'add_note'
              ? { id, type: 'file', file: a.path, ...pos, ...size }
              : { id, type: 'link', url: a.url, ...pos, ...size };
        if (a.color && a.color.toLowerCase() !== 'none') node.color = a.color;
        data.nodes.push(node);
        made.push(id);
        madeAt.set(i + 1, id);
        touched.add(id);
        changed = true;
        report.push(`Added ${cardSummary(node, 60)}${a.op === 'add_text' ? `, ${how(id)}` : ''}${note}.`);
        break;
      }
      case 'update_text': {
        const n = byId(a.id);
        if (!n) report.push(`No card ${a.id}.`);
        else if (n.type === 'group') {
          n.label = a.text;
          changed = true;
          touched.add(n.id);
          report.push(`Renamed group ${n.id}.`);
        } else if (n.type === 'text') {
          n.text = a.text;
          n.height = fitText(n.id, a.text, n.width);
          changed = true;
          touched.add(n.id);
          report.push(`Changed the text of ${n.id}; now ${round(n.width)}×${n.height}, ${how(n.id)}.`);
        } else report.push(`${n.id} is a ${n.type} card; only text cards and groups have text to change.`);
        break;
      }
      case 'color': {
        const clear = !a.color.trim() || a.color.trim().toLowerCase() === 'none';
        const cards = existing(a.ids, clear ? 'clear' : 'colour');
        for (const n of cards) {
          if (clear) delete n.color;
          else n.color = a.color;
          touched.add(n.id);
        }
        if (cards.length) {
          changed = true;
          report.push(clear ? `Cleared the colour of ${cards.map((n) => n.id).join(', ')}.` : `Coloured ${cards.map((n) => n.id).join(', ')} ${a.color}.`);
        }
        break;
      }
      case 'move': {
        const n = byId(a.id);
        if (!n) {
          report.push(`No card ${a.id}.`);
          break;
        }
        n.x = Math.round(a.x);
        n.y = Math.round(a.y);
        if (a.width) n.width = Math.round(a.width);
        if (a.height) n.height = Math.round(a.height);
        // A text card made narrower or wider, with no height given, is sized to its text again.
        else if (a.width && n.type === 'text') n.height = fitText(n.id, n.text ?? '', n.width);
        changed = true;
        touched.add(n.id);
        report.push(`Moved ${n.id} to ${n.x},${n.y}, ${n.width}×${n.height}.`);
        break;
      }
      case 'connect': {
        const from = byId(a.from);
        const to = byId(a.to);
        if (!from || !to) {
          report.push(`Cannot connect: no card ${!from ? a.from : a.to}.`);
          break;
        }
        const id = opts.newId();
        const auto = autoSides(from, to);
        const fromSide = a.fromSide ?? auto.fromSide;
        const toSide = a.toSide ?? auto.toSide;
        data.edges.push({ id, fromNode: from.id, toNode: to.id, fromSide, toSide, ...(a.label ? { label: a.label } : {}) });
        changed = true;
        touched.add(id);
        report.push(`Connected ${from.id} → ${to.id}${a.label ? ` "${a.label}"` : ''}, ${fromSide} to ${toSide} (line ${id}).`);
        break;
      }
      case 'group': {
        const members = a.ids.map(byId).filter((n): n is CanvasNodeData => !!n);
        if (!members.length) {
          report.push('Cannot group: none of those cards exist.');
          break;
        }
        const b = boxOf(members) as Box;
        const id = opts.newId();
        const group: CanvasNodeData = { id, type: 'group', x: b.minX - 40, y: b.minY - 70, width: b.maxX - b.minX + 80, height: b.maxY - b.minY + 110, ...(a.label ? { label: a.label } : {}) };
        let note = '';
        if (a.place) {
          const p = besidePlace(a.place, group);
          if (typeof p === 'string') note = ` (${p}; left where its cards are)`;
          else {
            const dx = p.x - group.x;
            const dy = p.y - group.y;
            moveAll(members.map((n) => ({ n, x: n.x + dx, y: n.y + dy })));
            group.x = p.x;
            group.y = p.y;
            note = `, moved with its cards to ${p.x},${p.y}`;
          }
        }
        // Groups first in the list, so they sit behind their cards.
        data.nodes.unshift(group);
        made.push(id);
        madeAt.set(i + 1, id);
        touched.add(id);
        changed = true;
        report.push(`Grouped ${members.map((m) => m.id).join(', ')}${a.label ? ` as "${a.label}"` : ''} (group ${id}, ${round(group.width)}×${round(group.height)})${note}.`);
        break;
      }
      case 'grid': {
        const cards = existing(a.ids, 'lay out');
        if (!cards.length) break;
        const cols = Math.max(1, Math.floor(a.columns));
        const gap = a.gap ?? PLACE_GAP;
        const align = a.align ?? 'center';
        const b = boxOf(cards) as Box;
        const x0 = Math.round(a.x ?? b.minX);
        const y0 = Math.round(a.y ?? b.minY);
        const rows = Math.ceil(cards.length / cols);
        const colW: number[] = Array.from({ length: cols }, () => 0);
        const rowH: number[] = Array.from({ length: rows }, () => 0);
        cards.forEach((n, k) => {
          colW[k % cols] = Math.max(colW[k % cols] ?? 0, n.width);
          rowH[Math.floor(k / cols)] = Math.max(rowH[Math.floor(k / cols)] ?? 0, n.height);
        });
        const sum = (xs: number[], upTo: number) => xs.slice(0, upTo).reduce((s, v) => s + v, 0);
        moveAll(
          cards.map((n, k) => {
            const c = k % cols;
            const r = Math.floor(k / cols);
            const top = y0 + sum(rowH, r) + r * gap;
            const tall = rowH[r] ?? n.height;
            return { n, x: x0 + sum(colW, c) + c * gap, y: align === 'top' ? top : align === 'bottom' ? top + tall - n.height : top + (tall - n.height) / 2 };
          }),
        );
        changed = true;
        report.push(`Laid out ${cards.map((n) => n.id).join(', ')} in ${cols} column${cols === 1 ? '' : 's'} and ${rows} row${rows === 1 ? '' : 's'} from ${x0},${y0}, ${gap} apart, each row ${align === 'center' ? 'centred' : `aligned ${align}`}.`);
        break;
      }
      case 'align': {
        const cards = existing(a.ids, 'align');
        if (!cards.length) break;
        const vertical = a.axis === 'y';
        const pos = (n: CanvasNodeData) => (vertical ? n.y : n.x);
        const len = (n: CanvasNodeData) => (vertical ? n.height : n.width);
        let target: (n: CanvasNodeData) => number;
        let on = '';
        if (a.to === 'start') {
          const s = Math.min(...cards.map(pos));
          target = () => s;
        } else if (a.to === 'end') {
          const e = Math.max(...cards.map((n) => pos(n) + len(n)));
          target = (n) => e - len(n);
        } else {
          // On the biggest card's centre, so the main card stays and the small ones come to it.
          const big = cards.reduce((m, n) => (len(n) > len(m) ? n : m));
          const c = pos(big) + len(big) / 2;
          target = (n) => c - len(n) / 2;
          on = ` on the ${vertical ? 'tallest' : 'widest'} card's centre (${big.id})`;
        }
        moveAll(cards.map((n) => ({ n, x: vertical ? n.x : target(n), y: vertical ? target(n) : n.y })));
        changed = true;
        const what = vertical ? { start: 'top edges', center: 'vertical centres', end: 'bottom edges' } : { start: 'left edges', center: 'horizontal centres', end: 'right edges' };
        report.push(`Aligned the ${what[a.to]} of ${cards.map((n) => n.id).join(', ')}${on}.`);
        break;
      }
      case 'remove': {
        const ids = a.ids.map(ref);
        const gone = new Set(ids.filter((id) => byId(id) || data.edges.some((e) => e.id === id)));
        data.nodes = data.nodes.filter((n) => !gone.has(n.id));
        data.edges = data.edges.filter((e) => !gone.has(e.id) && !gone.has(e.fromNode) && !gone.has(e.toNode));
        if (gone.size) changed = true;
        const missing = ids.filter((id) => !gone.has(id));
        report.push(`Removed ${gone.size ? [...gone].join(', ') : 'nothing'}${missing.length ? `; no card or line ${missing.join(', ')}` : ''}.`);
        break;
      }
      case 'select': {
        select = a.ids.map(ref).filter((id) => byId(id));
        report.push(select.length ? `Selected ${select.join(', ')}.` : 'Nothing to select.');
        break;
      }
      case 'zoom': {
        zoom = a.ids && a.ids.length ? a.ids.map(ref).filter((id) => byId(id)) : 'all';
        report.push(zoom === 'all' ? 'Showing the whole board.' : `Showing ${zoom.join(', ')}.`);
        break;
      }
    }
  }
  if (select === null && made.length) select = made;
  const live = new Set(data.nodes.map((n) => n.id));
  return { data, report, select, zoom, changed, autoHeight: [...autoHeight].filter((id) => live.has(id)), touched: [...touched] };
}

/** One action as a bot sends it, every field optional: canvas_edit's input before toCanvasActions checks it. */
export interface RawCanvasAction {
  op: string;
  text?: string;
  path?: string;
  url?: string;
  id?: string;
  ids?: string[];
  from?: string;
  to?: string;
  label?: string;
  near?: string;
  place?: Place;
  color?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fromSide?: Side;
  toSide?: Side;
  columns?: number;
  gap?: number;
  align?: 'top' | 'center' | 'bottom';
  axis?: 'x' | 'y';
}

/** The loose tool input as the typed actions, or a sentence saying which one is missing what. */
export function toCanvasActions(raw: readonly RawCanvasAction[]): CanvasAction[] | string {
  const out: CanvasAction[] = [];
  for (const [i, a] of raw.entries()) {
    const need = (what: string) => `Action ${i + 1} (${a.op}) needs ${what}.`;
    switch (a.op) {
      case 'add_text':
        if (!a.text) return need('text');
        out.push({ op: 'add_text', text: a.text, near: a.near, place: a.place, color: a.color, width: a.width });
        break;
      case 'add_note':
        if (!a.path) return need('path');
        out.push({ op: 'add_note', path: a.path, near: a.near, place: a.place, color: a.color, width: a.width, height: a.height });
        break;
      case 'add_link':
        if (!a.url) return need('url');
        out.push({ op: 'add_link', url: a.url, near: a.near, place: a.place, color: a.color, width: a.width, height: a.height });
        break;
      case 'update_text':
        if (!a.id || a.text === undefined) return need('id and text');
        out.push({ op: 'update_text', id: a.id, text: a.text });
        break;
      case 'color':
        // "" or "none" clears the colour (2.0.7); only a missing colour is a mistake.
        if (!a.ids?.length || a.color === undefined) return need('ids and color (or "" to clear it)');
        out.push({ op: 'color', ids: a.ids, color: a.color });
        break;
      case 'move':
        if (!a.id || a.x === undefined || a.y === undefined) return need('id, x and y');
        out.push({ op: 'move', id: a.id, x: a.x, y: a.y, width: a.width, height: a.height });
        break;
      case 'connect':
        if (!a.from || !a.to) return need('from and to');
        out.push({ op: 'connect', from: a.from, to: a.to, label: a.label, fromSide: a.fromSide, toSide: a.toSide });
        break;
      case 'group':
        if (!a.ids?.length) return need('ids');
        out.push({ op: 'group', ids: a.ids, label: a.label, place: a.place });
        break;
      case 'grid':
        if (!a.ids?.length || !a.columns || a.columns < 1) return need('ids and columns (1 or more)');
        out.push({ op: 'grid', ids: a.ids, columns: a.columns, gap: a.gap, x: a.x, y: a.y, align: a.align });
        break;
      case 'align': {
        const to = a.to === 'center' || a.to === 'start' || a.to === 'end' ? a.to : null;
        if (!a.ids?.length || !a.axis || !to) return need('ids, axis ("x" or "y") and to ("start", "center" or "end")');
        out.push({ op: 'align', ids: a.ids, axis: a.axis, to });
        break;
      }
      case 'remove':
        if (!a.ids?.length) return need('ids');
        out.push({ op: 'remove', ids: a.ids });
        break;
      case 'select':
        out.push({ op: 'select', ids: a.ids ?? [] });
        break;
      case 'zoom':
        out.push({ op: 'zoom', ids: a.ids });
        break;
      default:
        return `Action ${i + 1}: there is no op "${a.op}".`;
    }
  }
  return out;
}

/** A new card or line id, in the shape Obsidian makes them: 16 hex digits. */
export function newCanvasId(random: () => number = Math.random): string {
  let out = '';
  for (let i = 0; i < 16; i++) out += Math.floor(random() * 16).toString(16);
  return out;
}
