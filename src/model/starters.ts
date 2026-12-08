/* THREE WAYS TO START (1.5.0, the 3.0 qualification's design review #20).
 *
 * A fresh conversation showed its bot's face and then about 600 px of
 * nothing above the message box. Now it offers three starter prompts. A
 * click, or the key 1, 2 or 3 while the box is empty, puts one in the box;
 * nothing is sent until the person sends it. They go as soon as the box
 * holds anything (a prompt another plugin handed over with openWith
 * included) and for good once the conversation has a message.
 *
 * Pure: the list and the key rule, so node:test reads them. */

export interface Starter {
  /** What the button says. */
  label: string;
  /** What it puts in the message box. */
  prompt: string;
}

/** The lead, or a plain chat: the person's day, where they stand, their week (the vault's own skills answer these). */
const LEAD: readonly Starter[] = [
  { label: 'Process my day', prompt: 'Process my day.' },
  { label: 'Where do I stand?', prompt: 'Where do I stand? My goals, projects and focus.' },
  { label: 'Plan my week', prompt: 'Plan my week.' },
];

/** Any other bot: what it is for, and where the work stands. */
const HELPER: readonly Starter[] = [
  { label: 'What can you do for me?', prompt: 'What can you take off my plate? Give me three examples from my notes.' },
  { label: 'What did we last work on?', prompt: 'What did we last work on together, and what is open?' },
  { label: 'Where do I stand?', prompt: 'Where do I stand in your field? What needs me next?' },
];

/** The starters for a chat: the lead's (and a plain chat's), or a helper bot's. */
export function startersFor(bot: { lead: boolean } | null): Starter[] {
  return [...(bot === null || bot.lead ? LEAD : HELPER)];
}

/**
 * The starter a key picks, or null. Only the keys 1 to 3, with no modifier,
 * and only while the message box is empty: one character typed changes
 * nothing about what a 1 means after it.
 */
export function starterForKey(
  key: string,
  mods: { alt?: boolean; ctrl?: boolean; meta?: boolean; shift?: boolean },
  boxEmpty: boolean,
  starters: readonly Starter[],
): Starter | null {
  if (!boxEmpty || mods.alt || mods.ctrl || mods.meta || mods.shift) return null;
  const n = /^[1-9]$/.test(key) ? Number(key) : 0;
  return n >= 1 && n <= starters.length ? starters[n - 1] ?? null : null;
}
