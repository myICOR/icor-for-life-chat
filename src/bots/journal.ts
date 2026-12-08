/* A BOT'S JOURNAL (0.29.0). Each bot keeps its own journal beside its note:
 * `<Bot folder>/Journal/YYYY-MM-DD <Name> journal.md`, one note a day, an
 * entry for each insight from its own area of work (feedback, 2026-11-30: "does
 * each bot has it's own journal too? so they pro actively note down insights
 * from within their area of expertise" ... "after each conversation").
 *
 * When a conversation has gone quiet, the bot looks back at it once, without
 * tools, and writes what is worth keeping from where it stands: what it
 * noticed, a pattern, a risk, an idea, something to follow up. Not a summary
 * of the talk (the conversation note is that) and not facts to remember (its
 * memory is that). Nothing worth keeping, nothing written. The person's own
 * journal is theirs; a bot never writes in it. Pure: the registry writes the
 * notes and the chat view decides when. */

import { dayOf, timeOf } from './conversation';

/** How long a bot's conversation stays quiet before the bot looks back at it. */
export const QUIET_MS = 10 * 60 * 1000;
/** How much of the conversation the bot reads when it looks back (the latest part). */
export const REFLECT_CHARS = 24000;
/** How much of its recent journal it sees, so it does not write the same thing twice. */
export const RECENT_JOURNAL_CHARS = 4000;
/** Fewer words than this in the person's messages and there is nothing to look back on. */
export const MIN_WORDS = 12;

const safeName = (s: string, fallback: string): string => s.replace(/[\\/:*?"<>|#^[\]]+/g, ' ').replace(/\s+/g, ' ').trim() || fallback;

/** The bot's journal folder, beside its note. */
export function journalFolder(botFolder: string): string {
  return `${botFolder}/Journal`;
}

/** The bot's journal note for a day, vault-relative. */
export function journalPath(botFolder: string, botName: string, day: string): string {
  return `${journalFolder(botFolder)}/${day} ${safeName(botName, 'Bot')} journal.md`;
}

/** A new journal note's properties: `type: bot-journal`, the day, and the bot as a link. */
export function journalNoteHead(botLink: string, day: string): string {
  return ['---', 'type: bot-journal', `date: ${day}`, `bot: ${JSON.stringify(botLink)}`, `created: ${day}`, '---', ''].join('\n');
}

export interface JournalTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface JournalEntry {
  /** A few words: what the insight is about. */
  title: string;
  /** One to three sentences, links as [[wikilinks]]. */
  body: string;
}

/** Whether a stretch of conversation has enough of the person in it to look back on. */
export function worthReflecting(turns: readonly JournalTurn[]): boolean {
  const words = turns.filter((t) => t.role === 'user').map((t) => t.text).join(' ').split(/\s+/).filter(Boolean).length;
  return words >= MIN_WORDS && turns.some((t) => t.role === 'assistant');
}

/** The latest part of the conversation as plain text, newest kept when it is long. */
export function transcriptText(turns: readonly JournalTurn[], you: string, them = 'The person', cap = REFLECT_CHARS): string {
  const text = turns.map((t) => `${t.role === 'user' ? them : you}: ${t.text.trim()}`).join('\n\n');
  return text.length <= cap ? text : `…\n${text.slice(text.length - cap)}`;
}

/** What the bot is asked when it looks back: who it is, the conversation, and its recent journal. */
export function reflectionPrompt(bot: { name: string; description: string; role: string }, turns: readonly JournalTurn[], recent: string): { system: string; prompt: string } {
  const system = [
    `You are ${bot.name}${bot.description ? `, ${bot.description}` : ''}. You keep a journal of insights from your own area of work.`,
    bot.role ? `Your role, in the person's words:\n${bot.role.trim()}` : '',
    'You are looking back at a conversation that has just gone quiet. Write down only what is worth keeping from where you stand: something you noticed, a pattern across what the person said, a risk, an idea, a question worth asking later, something to follow up. Not a summary of the conversation (it is kept already) and not plain facts to remember.',
    'Each insight: a heading line starting with "### " (a few words), then one to three plain sentences. Link a note as [[Note name]] only when the conversation named it. Write in the language of the conversation, in your own voice, short.',
    'At most three insights. If nothing is worth keeping, answer exactly NOTHING. Never repeat an insight already in your recent journal.',
  ].filter(Boolean).join('\n\n');
  const prompt = [
    recent.trim() ? `Your recent journal:\n\n${recent.trim()}` : 'Your journal is empty so far.',
    `The conversation:\n\n${transcriptText(turns, bot.name)}`,
    'Your journal entries for it, or NOTHING:',
  ].join('\n\n---\n\n');
  return { system, prompt };
}

/** The entries in the bot's answer: each "### heading" with its text. NOTHING, or no heading, is none. */
export function parseReflection(answer: string): JournalEntry[] {
  const text = answer.trim();
  if (!text || /^nothing\.?$/i.test(text)) return [];
  const out: JournalEntry[] = [];
  for (const part of text.split(/^###\s+/m).slice(1)) {
    const [head = '', ...rest] = part.split('\n');
    const title = head.replace(/[#*_`]/g, '').trim();
    const body = rest.join('\n').trim();
    if (title && body) out.push({ title: title.slice(0, 120), body: body.slice(0, 1200) });
  }
  return out.slice(0, 3);
}

/** The entries as they go into the day's note, under the time they were written, with the conversation they came from. */
export function renderJournalEntries(entries: readonly JournalEntry[], at: number, from: string | null): string {
  const source = from ? `\n\n*From [[${from}]]*` : '';
  return entries.map((e) => `## ${timeOf(at)} · ${e.title}\n\n${e.body}${source}\n`).join('\n');
}

/** The entries in a journal note, newest first: time, title and the note's day. */
export function journalHeadings(text: string, day: string): Array<{ day: string; time: string; title: string }> {
  const out: Array<{ day: string; time: string; title: string }> = [];
  for (const m of text.matchAll(/^## (\d{2}:\d{2}) · (.+)$/gm)) out.push({ day, time: m[1] ?? '', title: (m[2] ?? '').trim() });
  return out.reverse();
}

export { dayOf };
