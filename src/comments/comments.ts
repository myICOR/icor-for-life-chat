/* COMMENTS ON OPEN CONTENT, the pure half (2.0.6-comments).
 *
 * Tom, 9 Dec 2026: "would it be possible to add commenting on open Obsidian content which would get sent to the open
 * chat session? … in any content like md, canvas etc, I would be able to comment. If too complicated of understanding
 * where to send the comment too, maybe we could add a bot picker those comments are sent to?"
 *
 * Here: where a comment is in its file, in words a bot can find again (the heading and the lines of a note, the
 * cards of a canvas, the page of a PDF); the row it travels as (stream/quotes.ts); who it goes to (the chat used
 * last, else the lead, or the one picked for that file before); and the delivery, which is a typed message's own,
 * so a comment sent while a turn runs is queued like one. Nothing here writes to the person's note.
 *
 * No Obsidian import: bundled into the pure test surface. */

import type { QuoteRow, QuoteSource } from '../view/stream/quotes';
import { cleanQuote, joinQuoteRows } from '../view/stream/quotes';

export interface MarkdownPlace {
  kind: 'markdown';
  path: string;
  /** The heading the selection is under, with its #s ("## The model in one line"); null above the first. */
  heading: string | null;
  /** The first and last line, counted from 1; null when the lines could not be told (a reading view selection not found in the file). */
  from: number | null;
  to: number | null;
}

export interface CanvasPlace {
  kind: 'canvas';
  path: string;
  cards: Array<{ id: string; title: string }>;
}

export interface PdfPlace {
  kind: 'pdf';
  path: string;
  page: number | null;
}

export type CommentPlace = MarkdownPlace | CanvasPlace | PdfPlace;

const clip = (s: string, n: number): string => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > n ? `${flat.slice(0, n - 1).trimEnd()}…` : flat;
};

/** Where in its file, in words: 'under "## H", lines 12–14', 'line 3', 'cards a1 ("Title"), b2 ("Other")', 'page 4'. */
export function placeWhere(place: CommentPlace): string {
  if (place.kind === 'markdown') {
    const parts: string[] = [];
    if (place.heading) parts.push(`under "${place.heading}"`);
    if (place.from !== null) {
      const to = place.to ?? place.from;
      parts.push(to > place.from ? `lines ${place.from}–${to}` : `line ${place.from}`);
    }
    return parts.join(', ');
  }
  if (place.kind === 'canvas') {
    const cards = place.cards.map((c) => (c.title ? `${c.id} ("${clip(c.title, 60)}")` : c.id));
    if (!cards.length) return '';
    return `${cards.length === 1 ? 'card' : 'cards'} ${cards.join(', ')}`;
  }
  return place.page ? `page ${place.page}` : '';
}

/** The place as a row's source. */
export function placeSource(place: CommentPlace): QuoteSource {
  return { path: place.path, where: placeWhere(place) };
}

/** What a comment travels as: its place, the quoted words (the card titles on a canvas with no words), the comment. */
export function commentRow(place: CommentPlace, quote: string, comment: string): QuoteRow {
  const words = cleanQuote(quote) || (place.kind === 'canvas' ? place.cards.map((c) => c.title || c.id).join('\n') : '');
  return { quote: words, reply: comment.trim(), source: placeSource(place) };
}

/** The message a bot gets for one comment sent on its own. */
export function commentMessage(place: CommentPlace, quote: string, comment: string): string {
  return joinQuoteRows([commentRow(place, quote, comment)], '');
}

/** The heading a line is under: the last heading at or above it (`line` counted from 0, as Obsidian's cache has it). */
export function headingAbove(headings: ReadonlyArray<{ heading: string; level: number; line: number }>, line: number): string | null {
  let best: { heading: string; level: number; line: number } | null = null;
  for (const h of headings) if (h.line <= line && (!best || h.line >= best.line)) best = h;
  return best ? `${'#'.repeat(Math.max(1, Math.min(6, best.level)))} ${best.heading}` : null;
}

/** The lines of an editor selection, counted from 1. A selection that ends at the start of a line ends on the line before. */
export function editorLines(from: { line: number; ch: number }, to: { line: number; ch: number }): { from: number; to: number } {
  const [a, b] = from.line < to.line || (from.line === to.line && from.ch <= to.ch) ? [from, to] : [to, from];
  const end = b.line > a.line && b.ch === 0 ? b.line - 1 : b.line;
  return { from: a.line + 1, to: end + 1 };
}

const fold = (s: string): string => s.replace(/[*_`~#>[\]|]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Where words selected in a reading view are in the file's text, as lines counted from 1; null when they cannot be
 * found. The rendered words have lost their Markdown, so each line is matched loosely; the first line found decides.
 */
export function linesOfText(content: string, selected: string): { from: number; to: number } | null {
  const want = selected.split('\n').map(fold).filter(Boolean);
  if (!want.length) return null;
  const lines = content.replace(/\r\n?/g, '\n').split('\n').map(fold);
  const first = want[0]!;
  const last = want[want.length - 1]!;
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i]!.includes(first.slice(0, 80))) continue;
    if (want.length === 1) return { from: i + 1, to: i + 1 };
    for (let j = i; j < lines.length && j < i + 400; j += 1) {
      if (lines[j]!.includes(last.slice(-80))) return { from: i + 1, to: j + 1 };
    }
    return { from: i + 1, to: i + 1 };
  }
  return null;
}

/** A canvas card's title: a text card's first line, a note's name, a link, a group's label. */
export function cardTitle(node: { type?: string; text?: string; file?: string; url?: string; label?: string }): string {
  if (node.type === 'text') return clip((node.text ?? '').split('\n').find((l) => l.trim())?.replace(/^#+\s*/, '') ?? '', 80);
  if (node.type === 'file') return (node.file ?? '').split('/').pop()?.replace(/\.md$/i, '') ?? '';
  if (node.type === 'link') return node.url ?? '';
  if (node.type === 'group') return node.label ?? '';
  return '';
}

/* ------------------------------------------------------------ who gets it */

/** A chat a comment can go to: an open one, or a bot's main chat that is not open. */
export interface CommentTarget {
  /** The bot (`id`), the nested session (`bot#session`), or an open plain chat's own key. */
  key: string;
  /** "Funnela", "Funnela · Research", or a plain chat's title. */
  label: string;
  /** Open in a tab now. */
  open: boolean;
  /** When its tab was used last (0 when not open). */
  time: number;
}

/**
 * The picker's list: the chats open now first, the one used last on top (a nested session as "Bot · session"), then
 * every other bot's main chat in the bots' own order.
 */
export function orderTargets(open: readonly CommentTarget[], bots: ReadonlyArray<{ id: string; name: string }>): CommentTarget[] {
  const seen = new Set<string>();
  const out: CommentTarget[] = [];
  for (const t of [...open].sort((a, b) => b.time - a.time)) {
    if (seen.has(t.key)) continue;
    seen.add(t.key);
    out.push({ ...t, open: true });
  }
  for (const b of bots) {
    if (seen.has(b.id)) continue;
    seen.add(b.id);
    out.push({ key: b.id, label: b.name, open: false, time: 0 });
  }
  return out;
}

/** Who a comment goes to unless the person picks: the one picked for this file before, else the chat used last, else the lead. */
export function defaultTarget(list: readonly CommentTarget[], remembered: string | null, lead: string | null): CommentTarget | null {
  const byKey = (k: string | null): CommentTarget | null => (k ? list.find((t) => t.key === k) ?? null : null);
  return byKey(remembered)
    ?? [...list].filter((t) => t.open).sort((a, b) => b.time - a.time)[0]
    ?? byKey(lead)
    ?? list[0]
    ?? null;
}

/** How many files keep their last choice; the oldest goes first. */
export const TARGET_MEMORY_MAX = 200;

/** The last choice for each file, oldest first, kept to TARGET_MEMORY_MAX. */
export class TargetMemory {
  private map: Map<string, string>;

  constructor(saved: unknown, private readonly save: (data: Array<[string, string]>) => void) {
    const pairs = Array.isArray(saved) ? saved.filter((p): p is [string, string] => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string') : [];
    this.map = new Map(pairs.slice(-TARGET_MEMORY_MAX));
  }

  get(path: string): string | null {
    return this.map.get(path) ?? null;
  }

  set(path: string, key: string): void {
    this.map.delete(path);
    this.map.set(path, key);
    while (this.map.size > TARGET_MEMORY_MAX) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
    this.save([...this.map.entries()]);
  }

  /** A file renamed: its choice follows it. */
  rename(from: string, to: string): void {
    const key = this.map.get(from);
    if (key === undefined) return;
    this.map.delete(from);
    this.set(to, key);
  }
}

/** A chat as the delivery sees it. */
export interface CommentChat {
  /** A turn is running: the comment waits for it, like a typed message. */
  readonly busy: boolean;
  /** The chat's own send, the one the box uses. */
  send(rows: QuoteRow[]): Promise<void>;
}

/**
 * Send the rows through the chat's own send, not waited for (an answer can take minutes; a failure lands in the chat
 * as its error). Says whether they went queued behind a running turn.
 */
export function deliverComment(chat: CommentChat, rows: QuoteRow[]): { queued: boolean } {
  const queued = chat.busy;
  void chat.send(rows).catch(() => undefined);
  return { queued };
}

/** The notice after a send: "Sent to Funnela", or that it waits for the answer being written. */
export function sentNotice(label: string, queued: boolean): string {
  return queued ? `Queued for ${label}: it goes when the current answer is done.` : `Sent to ${label}.`;
}
