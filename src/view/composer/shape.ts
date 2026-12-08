/* ONE ROW OR A BLOCK: when the message box changes its shape (1.8.0).
 *
 * A message that fits on one line is one row: +, the words, send. Once the
 * words wrap, or a line break is typed, they get the card's whole width and
 * the buttons go under them.
 *
 * Feedback, 3 Dec 2026: "if I go beyond the first line there is a jittering as it
 * seems it's expanding and yet not properly it needs a few charakters before
 * it's properly expanded". Measured before this file: typing through the end of
 * the first line, the card went block, row, block, row, block over five
 * characters. The old rule asked "would it fit the one row?" with a width it
 * guessed differently in each shape (the field's own width as a row, the
 * field's width less 96 px as a block), so each shape sent the box to the
 * other; and the field's height was read before the shape changed, so it was
 * one keystroke stale.
 *
 * The rule now, pure so it is tested without a window:
 *  - one width for the row in both shapes, measured from the card itself;
 *  - as a row, it becomes a block exactly when the words wrap (or no longer
 *    fit that width), or a line break or an attachment arrives;
 *  - as a block, it goes back to a row only when the words fit the row with
 *    `BACK_ROOM` to spare, so there is no width at which it can flip twice. */

/** How much shorter than the row the words must be before a block becomes a row again, in px. */
export const BACK_ROOM = 24;

export interface ShapeInput {
  /** The shape it has now. */
  compact: boolean;
  /** The message is empty. */
  empty: boolean;
  /** A line break in the message. */
  hasNewline: boolean;
  /** A picture or file is attached: its thumbnails need the block. */
  hasAttachments: boolean;
  /** As a row: the field shows more than one line right now (it has wrapped). */
  wraps: boolean;
  /** The words' width on one line, in px. */
  textWidth: number;
  /** The width the words have in the one row, in px: the same number in both shapes. */
  rowWidth: number;
}

/** Whether the box is one row (true) or a block (false) after this keystroke. */
export function staysCompact(i: ShapeInput): boolean {
  if (i.hasNewline || i.hasAttachments) return false;
  if (i.empty) return true;
  if (i.compact) return !i.wraps && i.textWidth <= i.rowWidth;
  return i.textWidth <= i.rowWidth - BACK_ROOM;
}

/**
 * The width the words have in the one row, from the card: its inner width
 * less the row's own padding, the buttons beside the words and the gaps
 * between the row's four columns.
 */
export function rowWidthOf(card: { inner: number; rowPadding: number; buttons: number; gaps: number }): number {
  return Math.max(0, card.inner - card.rowPadding - card.buttons - card.gaps);
}

/** INKLINE's SOFT (layout moves) as the animation's timing: the token when the theme has it, else a calm ease-out. */
export function softTiming(token: string): { duration: number; easing: string } {
  const m = /^\s*([\d.]+)(ms|s)\s+(.+)$/.exec(token.trim());
  if (!m) return { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
  const ms = parseFloat(m[1]!) * (m[2] === 's' ? 1000 : 1);
  // Typing never waits on a move: a long spring is held to 320 ms.
  return { duration: Math.min(320, Math.max(120, ms)), easing: m[3]!.trim() };
}
