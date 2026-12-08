/* The text half of context awareness: pure, so the preamble the model actually
 * receives can be asserted without an Obsidian workspace. */

import { contextRefsBlock } from './context';
import type { ContextRef } from './context';

export interface NoteContext {
  path: string;
  basename: string;
  selection: string | null;
  fromLine: number | null;
  toLine: number | null;
  /** A canvas in front instead of a note (0.24.0). */
  kind?: 'note' | 'canvas';
  /** On a canvas: the selected cards, one line each (src/obsidian/canvasData.ts), and how many cards it has. */
  cards?: string[];
  cardCount?: number;
  /** In a note with nothing selected: the cursor's line, 1-based, and the headings it is under. */
  cursorLine?: number | null;
  heading?: string | null;
}

export const MAX_SELECTION_CHARS = 12_000;

export function selectionRangeLabel(ctx: NoteContext): string | null {
  if (ctx.fromLine === null || ctx.toLine === null) return null;
  return ctx.fromLine === ctx.toLine ? `L${ctx.fromLine}` : `L${ctx.fromLine}-${ctx.toLine}`;
}

/**
 * The context preamble prepended to a message. Plain, bounded, and visible in
 * the transcript, so what the model saw is always recoverable from the record.
 */
export function contextPreamble(ctx: NoteContext | null, refs: readonly ContextRef[] = []): string {
  /* The refs block is appended AFTER the open-note block and only when there
     are refs, so a message with no refs produces exactly the text it always
     did - the existing assertions on this function are the proof. */
  const extra = contextRefsBlock(refs, ctx?.path ?? null);
  if (!ctx) return extra;
  if (ctx.kind === 'canvas') {
    const lines = [`Open canvas: ${ctx.path}${typeof ctx.cardCount === 'number' ? ` (${ctx.cardCount} card${ctx.cardCount === 1 ? '' : 's'})` : ''}`];
    const cards = ctx.cards ?? [];
    if (cards.length) {
      lines.push(`Selected cards (${cards.length}):`);
      for (const c of cards) lines.push(`- ${c}`);
    } else {
      lines.push('Selected cards: none.');
    }
    if (extra) lines.push('', extra);
    return lines.join('\n');
  }
  const lines = [`Open note: ${ctx.path}`];
  if (!ctx.selection && ctx.cursorLine) lines.push(`Cursor: line ${ctx.cursorLine}${ctx.heading ? `, under ${ctx.heading}` : ''}`);
  if (ctx.selection) {
    const range = selectionRangeLabel(ctx);
    lines.push(`Selected text${range ? ` (${range})` : ''}:`);
    lines.push('---');
    lines.push(
      ctx.selection.length > MAX_SELECTION_CHARS
        ? `${ctx.selection.slice(0, MAX_SELECTION_CHARS)}\n[truncated]`
        : ctx.selection,
    );
    lines.push('---');
  }
  if (extra) lines.push('', extra);
  return lines.join('\n');
}

export function withContext(
  message: string,
  ctx: NoteContext | null,
  refs: readonly ContextRef[] = [],
): string {
  const preamble = contextPreamble(ctx, refs);
  return preamble ? `${preamble}\n\n${message}` : message;
}

/**
 * A stored message, split back into the words the person typed and the note it
 * was about. A conversation read back from its session file has the context
 * preamble (`contextPreamble`) in front of every message; drawn as it is, each
 * message became a box that opened with "Open note: …, Cursor: line 12". The
 * note goes back to being the small chip it was when the message was sent.
 * Text without a preamble comes back unchanged.
 */
export function splitPreamble(text: string): { path: string | null; body: string } {
  const lines = text.split('\n');
  const REFS = /^Context: .+ \(\d+ notes?\)$/;
  const head = /^Open (?:note|canvas): (.+?)(?: \(\d+ cards?\))?$/.exec(lines[0] ?? '');
  if (!head && !REFS.test(lines[0] ?? '')) return { path: null, body: text };
  let i = 1;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line === '---') {
      // A selection, fenced: its own blank lines are not the end of the preamble.
      i += 1;
      while (i < lines.length && lines[i] !== '---') i += 1;
      i += 1;
      continue;
    }
    if (line.trim() === '') {
      if (REFS.test(lines[i + 1] ?? '')) {
        i += 1;
        while (i < lines.length && lines[i]!.trim() !== '') i += 1;
        continue;
      }
      break;
    }
    i += 1;
  }
  const body = lines.slice(i).join('\n').trim();
  if (!body) return { path: null, body: text };
  return { path: head ? head[1]! : null, body };
}
