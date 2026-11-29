/* A bot's one ongoing conversation, kept in the vault: one note a day in the
 * bot's Conversation folder, appended as the chat goes and never rewritten.
 * The engine's own session (Claude Code keeps it on this computer) is the
 * working copy that gets resumed; these notes are the history that stays.
 * Named `YYYY-MM-DD <Bot> conversation.md`, never after the day alone, so a
 * `[[YYYY-MM-DD]]` link still reaches the daily note. No H1: the file name is
 * the title. Pure. */

import { CONVERSATION_FOLDER } from './format';
import type { Bot } from './format';

export interface LoggedTurn {
  role: 'user' | 'assistant';
  text: string;
  at: number;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** The local calendar day of a time, as YYYY-MM-DD. */
export function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function timeOf(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The note a day's conversation goes in, vault-relative. */
export function conversationNotePath(bot: Pick<Bot, 'folder' | 'name'>, day: string): string {
  const [y, m] = day.split('-');
  const safe = bot.name.replace(/[\\/:*?"<>|#^[\]]+/g, ' ').trim() || 'Bot';
  return `${bot.folder}/${CONVERSATION_FOLDER}/${y}/${m}/${day} ${safe} conversation.md`;
}

/** The head of a new day's note. */
export function conversationNoteHead(bot: Pick<Bot, 'name' | 'id'>, day: string, provider: string): string {
  return ['---', 'source: icor-chat-bot', `bot: ${JSON.stringify(bot.name)}`, `date: ${day}`, `provider: ${provider}`, '---', ''].join('\n');
}

/** Turns as text to append: who and when on one line, the words under it. */
export function renderTurns(turns: readonly LoggedTurn[], botName: string): string {
  const out: string[] = [];
  for (const t of turns) {
    const text = t.text.trim();
    if (!text) continue;
    out.push(`**${t.role === 'user' ? 'You' : botName}** · ${timeOf(t.at)}`, '', text, '');
  }
  return out.join('\n');
}

/** Turns grouped by the day they happened on, in order. */
export function byDay(turns: readonly LoggedTurn[]): Array<{ day: string; turns: LoggedTurn[] }> {
  const out: Array<{ day: string; turns: LoggedTurn[] }> = [];
  for (const t of turns) {
    const day = dayOf(t.at);
    const last = out[out.length - 1];
    if (last && last.day === day) last.turns.push(t);
    else out.push({ day, turns: [t] });
  }
  return out;
}

/** The last words of a conversation, for the Bots tab's second line. */
export function lastLine(noteText: string): string {
  const body = noteText.replace(/^---[\s\S]*?\n---\s*\n/, '');
  const lines = body.split('\n').map((l) => l.trim()).filter((l) => l && !/^\*\*[^*]+\*\* · \d{2}:\d{2}$/.test(l));
  const line = lines[lines.length - 1] ?? '';
  return line.replace(/[*_`#>[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
}
