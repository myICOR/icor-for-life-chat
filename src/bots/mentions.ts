/* MENTIONS: you bring a bot into a chat by naming it with @. Bots never talk
 * to each other on their own (Tom, 2026-11-29); a mention is you asking.
 *
 * `@Pax` (or `@"Social Media"` for a name with a space, the composer's note
 * syntax) in any chat sends the message to that bot's own conversation, with
 * the last turns of the chat it came from. The answer comes back as a card in
 * the asking chat, and that chat's bot hears it with your next message. Pure:
 * the parsing and the words; the views do the sending. */

import type { Bot } from './format';

/** How a bot is written in a message: `@Pax`, or `@"Social Media"`. */
export function botRef(name: string): string {
  return /\s/.test(name) ? `@"${name}"` : `@${name}`;
}

const norm = (s: string) => s.trim().toLowerCase();

/** The bots a message names, in order, once each. `@` must start a word. */
export function botMentionsIn(text: string, bots: readonly Bot[]): Bot[] {
  const out: Bot[] = [];
  for (const m of text.matchAll(/(^|\s)@(?:"([^"]+)"|([^\s"@]+))/g)) {
    const raw = (m[2] ?? m[3] ?? '').replace(/[.,;:!?)]+$/, '');
    const hit = bots.find((b) => !b.hidden && (norm(b.name) === norm(raw) || norm(b.id) === norm(raw)));
    if (hit && !out.includes(hit)) out.push(hit);
  }
  return out;
}

/** Bots for the composer's @ list: the name starting with what was typed first, then containing it. */
export function filterBots(bots: readonly Bot[], query: string, exclude: string | null): Bot[] {
  const q = norm(query);
  const pool = bots.filter((b) => !b.hidden && b.id !== exclude);
  if (!q) return pool.slice(0, 6);
  const starts = pool.filter((b) => norm(b.name).startsWith(q));
  const has = pool.filter((b) => !starts.includes(b) && norm(b.name).includes(q));
  return [...starts, ...has].slice(0, 6);
}

export interface Turn {
  role: 'user' | 'assistant';
  text: string;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * What the mentioned bot receives: who asked from where, the words, and the
 * last turns of that chat (eight, 500 characters each, as AYNIC's hand-overs
 * learned: thin hand-overs lose the intent).
 */
export function handOverText(input: { from: string; text: string; recent: readonly Turn[]; fromBotName: string | null }): string {
  const lines = [`↪ From ${input.from}: ${input.text.trim()}`];
  const recent = input.recent.filter((t) => t.text.trim()).slice(-8);
  if (recent.length) {
    lines.push('', `Earlier in ${input.from}:`);
    for (const t of recent) lines.push(`- ${t.role === 'user' ? 'You' : (input.fromBotName ?? 'The assistant')}: ${clip(t.text.replace(/\s+/g, ' ').trim(), 500)}`);
  }
  lines.push('', 'Answer here, in your own conversation; your answer is shown in the chat it came from.');
  return lines.join('\n');
}

/** What the asking chat's bot hears with the next message: what the mentioned bot answered. */
export function answerNote(botName: string, answer: string): string {
  return `(Earlier the person asked ${botName} directly, with an @ mention, and ${botName} answered in their own chat: ${clip(answer.replace(/\s+/g, ' ').trim(), 1500)})`;
}
