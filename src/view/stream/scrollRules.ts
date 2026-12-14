/* STAY WHERE YOU READ (2.3.1, ICOR-86): the rules the jump button follows, pure, so the gate can read them. */

/** Within this many pixels of the end, you are at the bottom and the chat follows; small layout shifts never undo it. */
export const FOLLOW_GAP = 64;
/** Further than this from the end, the button shows even with nothing new: the way back is always one click. */
export const SHOW_JUMP_GAP = 240;

/** What a new row in the column is, for the count: a message (yours or a bot's, a card, a thread) or part of an answer. */
export type NewKind = 'message' | 'answer';

const MESSAGE_CLASSES = ['aic-user', 'aic-pcard', 'aic-thread', 'aic-b2b-line', 'aic-b2b-msg', 'aic-question', 'aic-approve-card', 'aic-cthread'];

/** A row added to the column, by its classes: what it counts as, or nothing (a note, a seam, the working row). */
export function newKindOf(className: string): NewKind | null {
  const cls = className.split(/\s+/);
  if (cls.includes('aic-assistant')) return 'answer';
  // A message of yours waiting to go (NEXT) is yours: it is never news to you.
  if (cls.includes('is-queued')) return null;
  return MESSAGE_CLASSES.some((c) => cls.includes(c)) ? 'message' : null;
}

/** The count on the button: none at zero, 99+ above 99. */
export function unseenBadge(n: number): string {
  if (n <= 0) return '';
  return n > 99 ? '99+' : String(n);
}

/** What the button says to a mouse and a screen reader. */
export function jumpLabel(n: number): string {
  if (n <= 0) return 'Jump to the latest message';
  return `${n > 99 ? '99+' : n} new ${n === 1 ? 'message' : 'messages'}: jump to the latest`;
}

/** The words beside the arrow while something new waits ("2 new"); the arrow alone otherwise. */
export function jumpWords(n: number): string {
  return n <= 0 ? '' : `${unseenBadge(n)} new`;
}

/** Whether the button shows: away from the end, or something new waits below. */
export function showJump(gap: number, unseen: number, following: boolean): boolean {
  if (following && gap <= FOLLOW_GAP) return false;
  return gap > SHOW_JUMP_GAP || unseen > 0;
}
