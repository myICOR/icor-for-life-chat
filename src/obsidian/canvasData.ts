/* A CANVAS AS DATA: what a bot is told about a board, and the edits it makes
 * to one (0.24.0). Holista, after a brainstorm call on 29 November 2026: "Tom
 * asked me which card he had selected on a canvas, and I could not tell him."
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

export type CanvasAction =
  | { op: 'add_text'; text: string; near?: string; color?: string }
  | { op: 'add_note'; path: string; near?: string; color?: string }
  | { op: 'add_link'; url: string; near?: string; color?: string }
  | { op: 'update_text'; id: string; text: string }
  | { op: 'color'; ids: string[]; color: string }
  | { op: 'move'; id: string; x: number; y: number; width?: number; height?: number }
  | { op: 'connect'; from: string; to: string; label?: string }
  | { op: 'group'; ids: string[]; label?: string }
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
}

const GAP = 60;

function textSize(text: string): { width: number; height: number } {
  const lines = text.split('\n').reduce((sum, l) => sum + Math.max(1, Math.ceil(l.length / 34)), 0);
  return { width: 280, height: Math.min(600, Math.max(80, 40 + lines * 26)) };
}

function sides(a: CanvasNodeData, b: CanvasNodeData): { fromSide: string; toSide: string } {
  const dx = b.x + b.width / 2 - (a.x + a.width / 2);
  const dy = b.y + b.height / 2 - (a.y + a.height / 2);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? { fromSide: 'right', toSide: 'left' } : { fromSide: 'left', toSide: 'right' };
  return dy >= 0 ? { fromSide: 'bottom', toSide: 'top' } : { fromSide: 'top', toSide: 'bottom' };
}

/**
 * Applies a bot's edits to a board's data. New cards go next to what they are
 * `near` (a card id, or "selection"), else next to the selection, else in the
 * middle of the view, else to the right of everything; several new cards near
 * the same place stack in a column. Unknown ids are reported, never guessed.
 */
export function applyCanvasActions(
  input: CanvasData,
  actions: readonly CanvasAction[],
  opts: { selected: readonly string[]; viewport: Box | null; newId: () => string },
): ApplyResult {
  const data: CanvasData = { ...input, nodes: input.nodes.map((n) => ({ ...n })), edges: input.edges.map((e) => ({ ...e })) };
  const report: string[] = [];
  const made: string[] = [];
  let select: string[] | null = null;
  let zoom: string[] | 'all' | null = null;
  let changed = false;
  const byId = (id: string) => data.nodes.find((n) => n.id === id);
  const stacks = new Map<string, { x: number; y: number }>();

  const place = (near: string | undefined, size: { width: number; height: number }): { x: number; y: number } => {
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

  for (const a of actions) {
    switch (a.op) {
      case 'add_text':
      case 'add_note':
      case 'add_link': {
        const size = a.op === 'add_text' ? textSize(a.text) : { width: 400, height: a.op === 'add_note' ? 400 : 300 };
        const pos = place(a.near, size);
        const id = opts.newId();
        const node: CanvasNodeData =
          a.op === 'add_text'
            ? { id, type: 'text', text: a.text, ...pos, ...size }
            : a.op === 'add_note'
              ? { id, type: 'file', file: a.path, ...pos, ...size }
              : { id, type: 'link', url: a.url, ...pos, ...size };
        if (a.color) node.color = a.color;
        data.nodes.push(node);
        made.push(id);
        changed = true;
        report.push(`Added ${cardSummary(node, 60)}`);
        break;
      }
      case 'update_text': {
        const n = byId(a.id);
        if (!n) report.push(`No card ${a.id}.`);
        else if (n.type === 'group') {
          n.label = a.text;
          changed = true;
          report.push(`Renamed group ${a.id}.`);
        } else if (n.type === 'text') {
          n.text = a.text;
          changed = true;
          report.push(`Changed the text of ${a.id}.`);
        } else report.push(`${a.id} is a ${n.type} card; only text cards and groups have text to change.`);
        break;
      }
      case 'color': {
        for (const id of a.ids) {
          const n = byId(id);
          if (!n) {
            report.push(`No card ${id}.`);
            continue;
          }
          n.color = a.color;
          changed = true;
        }
        report.push(`Coloured ${a.ids.join(', ')} ${a.color}.`);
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
        changed = true;
        report.push(`Moved ${a.id} to ${n.x},${n.y}.`);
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
        data.edges.push({ id, fromNode: from.id, toNode: to.id, ...sides(from, to), ...(a.label ? { label: a.label } : {}) });
        changed = true;
        report.push(`Connected ${from.id} → ${to.id}${a.label ? ` "${a.label}"` : ''} (line ${id}).`);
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
        // Groups first in the list, so they sit behind their cards.
        data.nodes.unshift({ id, type: 'group', x: b.minX - 40, y: b.minY - 70, width: b.maxX - b.minX + 80, height: b.maxY - b.minY + 110, ...(a.label ? { label: a.label } : {}) });
        made.push(id);
        changed = true;
        report.push(`Grouped ${members.map((m) => m.id).join(', ')}${a.label ? ` as "${a.label}"` : ''} (group ${id}).`);
        break;
      }
      case 'remove': {
        const gone = new Set(a.ids.filter((id) => byId(id) || data.edges.some((e) => e.id === id)));
        data.nodes = data.nodes.filter((n) => !gone.has(n.id));
        data.edges = data.edges.filter((e) => !gone.has(e.id) && !gone.has(e.fromNode) && !gone.has(e.toNode));
        if (gone.size) changed = true;
        const missing = a.ids.filter((id) => !gone.has(id));
        report.push(`Removed ${gone.size ? [...gone].join(', ') : 'nothing'}${missing.length ? `; no card or line ${missing.join(', ')}` : ''}.`);
        break;
      }
      case 'select': {
        select = a.ids.filter((id) => byId(id));
        report.push(select.length ? `Selected ${select.join(', ')}.` : 'Nothing to select.');
        break;
      }
      case 'zoom': {
        zoom = a.ids && a.ids.length ? a.ids.filter((id) => byId(id)) : 'all';
        report.push(zoom === 'all' ? 'Showing the whole board.' : `Showing ${zoom.join(', ')}.`);
        break;
      }
    }
  }
  if (select === null && made.length) select = made;
  return { data, report, select, zoom, changed };
}

/** A new card or line id, in the shape Obsidian makes them: 16 hex digits. */
export function newCanvasId(random: () => number = Math.random): string {
  let out = '';
  for (let i = 0; i < 16; i++) out += Math.floor(random() * 16).toString(16);
  return out;
}
