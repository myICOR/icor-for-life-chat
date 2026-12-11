/* COMMENT THREADS ON NOTES, the pure half (2.2.0).
 *
 * Tom, 10 Dec 2026: "I love the commenting inside my documents. the problem is that replies appear in the chat and on
 * the document there is no tracking of comments and comment threads. I prefer to have it in the chat it was sent to,
 * but maybe it can be treated like a bot-to-bot discussion but instead a thread on the document with the option to
 * resolve the comment so it get's removed from the document?"
 *
 * A comment sent from a Markdown note starts a thread: where it is (the words, a few characters before and after
 * them, the line as a hint), the chat it went to, and its messages (the comment, the bot's answers, the person's
 * replies). The words are found again in the note's text however it was edited since (`findAnchor`); a thread whose
 * words are gone says so and can still be resolved. Resolve takes the mark off the note; the thread stays in its chat,
 * folded and marked resolved. Nothing is ever written into the note: the threads live in the plugin's own
 * comment-threads.json, like bot-messages.json.
 *
 * A comment's message carries a marker line, `<icor-comment id="…"/>`, so its chat draws it as the thread's folded
 * row and a reload finds the thread again.
 *
 * No Obsidian import: bundled into the pure test surface. */

/** How many characters before and after the words a thread keeps, to tell one place from another with the same words. */
export const CONTEXT_CHARS = 32;

export interface Anchor {
  /** The words, exactly as they are in the note's text. */
  quote: string;
  /** The characters just before and after them. */
  before: string;
  after: string;
  /** The first line, counted from 1: a hint when the words are there more than once. */
  line: number;
}

export interface ThreadMessage {
  who: 'person' | 'bot';
  text: string;
  at: number;
}

/** `waiting`: sent, the bot has not answered yet; `answered`: the bot's answer came; `resolved`: off the note. */
export type CommentState = 'waiting' | 'answered' | 'resolved';

export interface CommentThread {
  id: string;
  path: string;
  anchor: Anchor;
  /** The heading the words were under when commented, with its #s. */
  heading: string | null;
  /** The chat it went to (the comment box's target key) and its name then. */
  chat: string;
  chatLabel: string;
  messages: ThreadMessage[];
  state: CommentState;
  at: number;
  resolvedAt: number | null;
  /** The note was deleted. */
  gone?: boolean;
}

/** Where a thread's words are in the note's text now; `exact` false when only a looser match found them. */
export interface Found {
  from: number;
  to: number;
  exact: boolean;
}

/* ------------------------------------------------------------ the anchor */

/** The anchor of the words between two offsets of a note's text. */
export function anchorAt(content: string, from: number, to: number): Anchor {
  const a = Math.max(0, Math.min(from, to));
  const b = Math.min(content.length, Math.max(from, to));
  return {
    quote: content.slice(a, b),
    before: content.slice(Math.max(0, a - CONTEXT_CHARS), a),
    after: content.slice(b, b + CONTEXT_CHARS),
    line: lineOf(content, a),
  };
}

/** The line an offset is on, counted from 1. */
export function lineOf(content: string, offset: number): number {
  let n = 1;
  const end = Math.min(offset, content.length);
  for (let i = 0; i < end; i += 1) if (content.charCodeAt(i) === 10) n += 1;
  return n;
}

/** Where a line starts, as an offset (lines counted from 1; past the end: the text's length). */
export function offsetOfLine(content: string, line: number): number {
  if (line <= 1) return 0;
  let n = 1;
  for (let i = 0; i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) {
      n += 1;
      if (n === line) return i + 1;
    }
  }
  return content.length;
}

/** How many characters two strings share at their ends (`fromEnd`) or at their starts. */
function shared(a: string, b: string, fromEnd: boolean): number {
  const n = Math.min(a.length, b.length);
  let k = 0;
  if (fromEnd) while (k < n && a.charCodeAt(a.length - 1 - k) === b.charCodeAt(b.length - 1 - k)) k += 1;
  else while (k < n && a.charCodeAt(k) === b.charCodeAt(k)) k += 1;
  return k;
}

/** Characters a looser match leaves out: Markdown's marks and spacing, which a rendered view drops and edits change. */
const LOOSE_SKIP = /[\s*_`~#>[\]|=]/;

/** A text with Markdown's marks and spacing left out and lower-cased, with where each kept character was. */
function loose(text: string): { s: string; at: number[] } {
  let s = '';
  const at: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (LOOSE_SKIP.test(c)) continue;
    s += c.toLowerCase();
    at.push(i);
  }
  return { s, at };
}

/**
 * Words found in a note's text without their Markdown (words selected in Reading view, or words whose bold or
 * spacing changed): the match nearest the hint line wins. Null when they are not there.
 */
export function findLoose(content: string, words: string, line = 1): Found | null {
  const want = loose(words).s;
  if (!want) return null;
  const hay = loose(content);
  const hint = offsetOfLine(content, line);
  let best: Found | null = null;
  let bestDist = Infinity;
  for (let i = hay.s.indexOf(want); i >= 0; i = hay.s.indexOf(want, i + 1)) {
    const from = hay.at[i]!;
    const to = hay.at[i + want.length - 1]! + 1;
    const dist = Math.abs(from - hint);
    if (dist < bestDist) {
      best = { from, to, exact: false };
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Where a thread's words are now. Every exact match is weighed by how much of the characters before and after it
 * still match, then by how near it is to the line it was on; failing that, a looser match without Markdown's marks.
 * Null: the words were changed or deleted.
 */
export function findAnchor(content: string, anchor: Anchor): Found | null {
  const q = anchor.quote;
  if (!q.trim()) return null;
  const hint = offsetOfLine(content, anchor.line);
  let best: Found | null = null;
  let bestScore = -Infinity;
  for (let i = content.indexOf(q); i >= 0; i = content.indexOf(q, i + 1)) {
    const before = shared(content.slice(Math.max(0, i - anchor.before.length), i), anchor.before, true);
    const after = shared(content.slice(i + q.length, i + q.length + anchor.after.length), anchor.after, false);
    // Context counts most; distance only breaks a tie (a whole note's length is worth less than one character).
    const score = (before + after) * 1e7 - Math.abs(i - hint);
    if (score > bestScore) {
      bestScore = score;
      best = { from: i, to: i + q.length, exact: true };
    }
  }
  return best ?? findLoose(content, q, anchor.line);
}

/* ------------------------------------------------------------ the marker */

const MARKER_RE = /^<icor-comment id="([A-Za-z0-9_-]+)"( reply)?\s*\/>[ \t]*(?:\n|$)/m;

/** The line a comment's message starts with: the thread it belongs to, and whether it is a reply in it. */
export function commentMarker(id: string, reply = false): string {
  return `<icor-comment id="${id}"${reply ? ' reply' : ''}/>`;
}

/** A message's comment marker read off it: the thread, whether a reply, and the message without the marker. */
export function parseCommentMarker(text: string): { id: string; reply: boolean; rest: string } | null {
  // At the start of a line: what came before it (a call's note read back from a session) is not the comment's.
  const m = MARKER_RE.exec(text);
  if (!m?.[1]) return null;
  return { id: m[1], reply: m[2] !== undefined, rest: text.slice(m.index + m[0].length) };
}

/** A message with any comment marker left off (what a conversation note and a pin show). */
export function stripCommentMarker(text: string): string {
  return parseCommentMarker(text)?.rest ?? text;
}

/** A new thread's id: short, unique enough, safe in a marker. */
export function newThreadId(now = Date.now(), rand: () => number = Math.random): string {
  return `c-${now.toString(36)}${Math.floor(rand() * 36 ** 4).toString(36).padStart(4, '0')}`;
}

/** The message a reply in a thread goes as: the marker, the words it is about, the reply. */
export function replyMessage(t: CommentThread, words: string): string {
  const name = t.path.split('/').pop()?.replace(/\.md$/i, '') ?? t.path;
  const quote = t.anchor.quote.replace(/\s+/g, ' ').trim();
  const short = quote.length > 160 ? `${quote.slice(0, 159).trimEnd()}…` : quote;
  return `${commentMarker(t.id, true)}\nReply in the comment thread on [[${t.path.replace(/\.md$/i, '')}|${name}]] about "${short}":\n\n${words.trim()}`;
}

/** A reply message read back: the person's own words, after its first line. */
export function replyWords(rest: string): string {
  return rest.replace(/^Reply in the comment thread on [^\n]*\n+/, '').trim();
}

/* ------------------------------------------------------------ words */

/** A thread's first words, for its row: the comment, else the quote. */
export function threadFirstWords(t: CommentThread, max = 60): string {
  const first = t.messages.find((m) => m.who === 'person')?.text ?? t.anchor.quote;
  const flat = first.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/** A thread's state in words: "waiting for <bot>", "answered", "resolved"; "words changed" when not found. */
export function threadStateWords(t: CommentThread, found: boolean): string {
  if (t.state === 'resolved') return 'resolved';
  if (t.gone) return 'note deleted';
  if (!found) return 'words changed';
  return t.state === 'waiting' ? `waiting for ${t.chatLabel}` : 'answered';
}

/** Open threads first (waiting before answered, newest first), then the resolved ones, newest first. */
export function orderThreads(list: readonly CommentThread[]): CommentThread[] {
  const rank = (t: CommentThread): number => (t.state === 'waiting' ? 0 : t.state === 'answered' ? 1 : 2);
  return [...list].sort((a, b) => rank(a) - rank(b) || b.at - a.at);
}

/* ------------------------------------------------------------ the record */

/** How many resolved threads are kept; the oldest go first. Open ones are always kept. */
export const RESOLVED_MAX = 500;

export interface ThreadFile {
  threads: CommentThread[];
}

function validThread(x: unknown): x is CommentThread {
  if (!x || typeof x !== 'object') return false;
  const t = x as Record<string, unknown>;
  const a = t.anchor as Record<string, unknown> | undefined;
  return typeof t.id === 'string' && typeof t.path === 'string' && !!a && typeof a.quote === 'string'
    && typeof a.before === 'string' && typeof a.after === 'string' && typeof a.line === 'number'
    && typeof t.chat === 'string' && Array.isArray(t.messages)
    && (t.state === 'waiting' || t.state === 'answered' || t.state === 'resolved');
}

/** The threads of every note, kept in the plugin's own file. Every change is saved and told to the listeners. */
export class CommentThreads {
  private list: CommentThread[];
  private readonly listeners = new Set<(path: string | null) => void>();

  constructor(saved: unknown, private readonly save: (data: ThreadFile) => void) {
    const arr = (saved as { threads?: unknown } | null)?.threads;
    this.list = Array.isArray(arr) ? arr.filter(validThread) : [];
  }

  /** Told the path whose threads changed (null: many). Returns the way to stop listening. */
  on(cb: (path: string | null) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private changed(path: string | null): void {
    // The resolved ones beyond the cap go, oldest first.
    const resolved = this.list.filter((t) => t.state === 'resolved');
    if (resolved.length > RESOLVED_MAX) {
      const drop = new Set(resolved.sort((a, b) => (a.resolvedAt ?? a.at) - (b.resolvedAt ?? b.at)).slice(0, resolved.length - RESOLVED_MAX).map((t) => t.id));
      this.list = this.list.filter((t) => !drop.has(t.id));
    }
    this.save({ threads: this.list });
    for (const cb of this.listeners) cb(path);
  }

  all(): readonly CommentThread[] {
    return this.list;
  }

  get(id: string): CommentThread | null {
    return this.list.find((t) => t.id === id) ?? null;
  }

  /** A note's threads, open first. */
  forPath(path: string): CommentThread[] {
    return orderThreads(this.list.filter((t) => t.path === path));
  }

  /** A note's open threads (the ones marked on it). */
  openFor(path: string): CommentThread[] {
    return this.forPath(path).filter((t) => t.state !== 'resolved');
  }

  /** A comment sent: a new thread, waiting for its answer. */
  start(t: Omit<CommentThread, 'messages' | 'state' | 'resolvedAt'> & { comment: string }): CommentThread {
    const { comment, ...rest } = t;
    const thread: CommentThread = { ...rest, messages: [{ who: 'person', text: comment.trim(), at: t.at }], state: 'waiting', resolvedAt: null };
    this.list.push(thread);
    this.changed(thread.path);
    return thread;
  }

  /** The person replied in the thread: it waits for the bot again (and is open again if it was resolved). */
  reply(id: string, text: string, at = Date.now()): CommentThread | null {
    const t = this.get(id);
    if (!t || !text.trim()) return null;
    t.messages.push({ who: 'person', text: text.trim(), at });
    t.state = 'waiting';
    t.resolvedAt = null;
    this.changed(t.path);
    return t;
  }

  /** The bot's answer to the thread's last message. The same answer told twice (a replay) is kept once. */
  answer(id: string, text: string, at = Date.now()): CommentThread | null {
    const t = this.get(id);
    const words = text.trim();
    if (!t || !words) return null;
    const last = t.messages[t.messages.length - 1];
    if (last?.who === 'bot' && last.text === words) return t;
    if (t.messages.some((m) => m.who === 'bot' && m.text === words)) return t;
    t.messages.push({ who: 'bot', text: words, at });
    if (t.state === 'waiting') t.state = 'answered';
    this.changed(t.path);
    return t;
  }

  /** The turn that answered it ended without words (stopped, an error): it no longer waits. */
  unanswered(id: string): void {
    const t = this.get(id);
    if (!t || t.state !== 'waiting') return;
    t.state = 'answered';
    this.changed(t.path);
  }

  /** Off the note; it stays in its chat, marked resolved. */
  resolve(id: string, at = Date.now()): CommentThread | null {
    const t = this.get(id);
    if (!t || t.state === 'resolved') return t;
    t.state = 'resolved';
    t.resolvedAt = at;
    this.changed(t.path);
    return t;
  }

  /** Back on the note. */
  reopen(id: string): CommentThread | null {
    const t = this.get(id);
    if (!t || t.state !== 'resolved') return t;
    t.state = t.messages[t.messages.length - 1]?.who === 'bot' ? 'answered' : 'waiting';
    t.resolvedAt = null;
    this.changed(t.path);
    return t;
  }

  /** The words were found elsewhere in the note (edited while it was closed): the anchor follows them. */
  moveAnchor(id: string, anchor: Anchor): void {
    const t = this.get(id);
    if (!t) return;
    if (t.anchor.quote === anchor.quote && t.anchor.before === anchor.before && t.anchor.after === anchor.after && t.anchor.line === anchor.line) return;
    t.anchor = anchor;
    this.changed(t.path);
  }

  /** A note renamed or moved: its threads follow it. */
  rename(from: string, to: string): void {
    let any = false;
    for (const t of this.list) {
      if (t.path !== from) continue;
      t.path = to;
      any = true;
    }
    if (any) this.changed(null);
  }

  /** A note deleted: its open threads say so. */
  deleted(path: string): void {
    let any = false;
    for (const t of this.list) {
      if (t.path !== path || t.gone) continue;
      t.gone = true;
      any = true;
    }
    if (any) this.changed(path);
  }

  /** Waiting threads whose chat has no turn running for them (a restart): they no longer wait. */
  settleWaiting(isWaiting: (t: CommentThread) => boolean): void {
    let any = false;
    for (const t of this.list) {
      if (t.state !== 'waiting' || isWaiting(t)) continue;
      t.state = 'answered';
      any = true;
    }
    if (any) this.changed(null);
  }
}

/* ------------------------------------------------------------ Reading view */

/** Which match of the words (loosely, counted from 0) the one at `from` is: the same match is looked for on the page. */
export function occurrenceIndex(content: string, words: string, from: number): number {
  const want = loose(words).s;
  if (!want) return 0;
  const hay = loose(content);
  let n = 0;
  for (let i = hay.s.indexOf(want); i >= 0; i = hay.s.indexOf(want, i + 1)) {
    if (hay.at[i]! >= from) break;
    n += 1;
  }
  return n;
}

/** A point in a run of text nodes: which node, and the offset in it. */
export interface NodePoint {
  node: number;
  offset: number;
}

/**
 * The `nth` match of the words (loosely, without Markdown's marks) in a page's text nodes, as a start and an end
 * point; when there are fewer matches, the last one. Null when the words are not on the page.
 */
export function locateInTexts(texts: readonly string[], words: string, nth = 0): { start: NodePoint; end: NodePoint } | null {
  const want = loose(words).s;
  if (!want) return null;
  let s = '';
  const map: NodePoint[] = [];
  texts.forEach((t, node) => {
    for (let offset = 0; offset < t.length; offset += 1) {
      const c = t[offset]!;
      if (LOOSE_SKIP.test(c)) continue;
      s += c.toLowerCase();
      map.push({ node, offset });
    }
  });
  let found = -1;
  let k = 0;
  for (let i = s.indexOf(want); i >= 0; i = s.indexOf(want, i + 1)) {
    found = i;
    if (k === nth) break;
    k += 1;
  }
  if (found < 0) return null;
  const end = map[found + want.length - 1]!;
  return { start: map[found]!, end: { node: end.node, offset: end.offset + 1 } };
}

/** Marks that share a line stand side by side in the margin: each mark's place in its line's row, from 0. */
export function chipSlots(lines: readonly number[]): number[] {
  const seen = new Map<number, number>();
  return lines.map((l) => {
    const n = seen.get(l) ?? 0;
    seen.set(l, n + 1);
    return n;
  });
}

/**
 * Where the margin marks of one line stand: side by side from `base` (just right of the text), each at its own width,
 * `gap` apart; a row that would pass `maxRight` moves left to end there. Lefts, in the order given.
 */
export function placeChips(widths: readonly number[], base: number, maxRight: number, gap = 4): number[] {
  const total = widths.reduce((a, w) => a + w, 0) + gap * Math.max(0, widths.length - 1);
  let x = base + total > maxRight ? maxRight - total : base;
  return widths.map((w) => {
    const left = x;
    x += w + gap;
    return left;
  });
}

/** How much room the text gives up for the marks when the margin is too narrow for them. */
export const TIGHT_ROOM = 48;

/**
 * Whether the text column makes room for the marks: on when the margin is narrower than the marks need, off again only
 * when it would be wide enough without the room it gave (so it never flips back and forth).
 */
export function needsRoom(margin: number, need: number, roomNow: boolean): boolean {
  if (need <= 0) return false;
  if (!roomNow) return margin < need;
  return margin - TIGHT_ROOM < need;
}
