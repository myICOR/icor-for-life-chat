/* BOTS MESSAGING EACH OTHER (1.8.0-test.10, feedback: "a mention is a reference, not a send").
 *
 * An @ mention of another bot or of a nested session in the composer no longer sends the person's message there.
 * The message goes to the chat it was written in, and the mention travels with it as a pointer: the bot sees which
 * bot or session was meant, with its name and id. When the person asks it to tell or ask that one something, the bot
 * reaches out itself with the obsidian tool message_bot, and the answer comes back as the tool's result.
 *
 * Both sides keep the exchange where their other events are kept: the asking chat's session holds the tool call (the
 * request) and its result (the answer); the answering chat's session holds the request as a turn, marked with
 * <icor-message …>, and its own answer after it. The plugin's record (bot-messages.json) holds every exchange whole,
 * for the view of the two bots' conversation and for an answer that came after the tool had stopped waiting.
 *
 * Pure: the words, the markers and the record's shape; the views do the sending and the drawing. */

import { parsePickup, pickupLine } from '../connectors/pickup';
import { linearHeadline, parseLinear } from '../linear/inbox';
import type { Bot } from './format';
import type { NestedSession } from './sessions';

/** One side of an exchange: a bot's main chat (`session` null) or one of its nested sessions. */
export interface Party {
  bot: string;
  session: string | null;
}

export type ExchangeState = 'waiting' | 'answered' | 'failed';

export interface Exchange {
  id: string;
  from: Party;
  to: Party;
  request: string;
  answer: string | null;
  state: ExchangeState;
  at: number;
  answeredAt: number | null;
}

export interface ExchangeStore {
  exchanges: Exchange[];
}

/** How many exchanges the record keeps (the newest). */
export const EXCHANGE_CAP = 400;

export function partyKey(p: Party): string {
  return p.session ? `${p.bot}#${p.session}` : p.bot;
}

export function sameParty(a: Party, b: Party): boolean {
  return a.bot === b.bot && (a.session ?? null) === (b.session ?? null);
}

/** The record as read from disk; anything malformed is left out. */
export function readExchanges(raw: unknown): ExchangeStore {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { exchanges?: unknown }).exchanges) ? (raw as { exchanges: unknown[] }).exchanges : [];
  const party = (p: unknown): Party | null => {
    if (!p || typeof p !== 'object') return null;
    const bot = (p as { bot?: unknown }).bot;
    const session = (p as { session?: unknown }).session;
    return typeof bot === 'string' && bot ? { bot, session: typeof session === 'string' && session ? session : null } : null;
  };
  const out: Exchange[] = [];
  for (const e of list) {
    if (!e || typeof e !== 'object') continue;
    const r = e as Record<string, unknown>;
    const from = party(r.from);
    const to = party(r.to);
    if (typeof r.id !== 'string' || !from || !to || typeof r.request !== 'string') continue;
    const state: ExchangeState = r.state === 'answered' || r.state === 'failed' ? r.state : 'waiting';
    out.push({
      id: r.id, from, to, request: r.request,
      answer: typeof r.answer === 'string' ? r.answer : null,
      state,
      at: typeof r.at === 'number' ? r.at : 0,
      answeredAt: typeof r.answeredAt === 'number' ? r.answeredAt : null,
    });
  }
  return { exchanges: out.slice(-EXCHANGE_CAP) };
}

/** The exchanges between two parties, either way round, oldest first. */
export function exchangesBetween(store: ExchangeStore, a: Party, b: Party): Exchange[] {
  return store.exchanges
    .filter((e) => (sameParty(e.from, a) && sameParty(e.to, b)) || (sameParty(e.from, b) && sameParty(e.to, a)))
    .sort((x, y) => x.at - y.at);
}

export function newExchangeId(now = Date.now(), rand = Math.random()): string {
  return `m-${now.toString(36)}${Math.floor(rand * 1e6).toString(36)}`;
}

/* ---------------------------------------------------------------- markers */

const attr = (s: string) => s.replace(/["<>\n]/g, ' ').trim();

export interface DeliveredMessage {
  id: string;
  from: Party;
  /** The asking bot's name and, for a nested session, the session's name, as they were when it was sent. */
  fromName: string;
  fromSessionName: string | null;
  text: string;
}

/**
 * What the answering chat receives: the request inside a marker (so its view and a replay draw it as a message from
 * that bot, never as the person's words) and one line saying where it came from and where the answer goes.
 */
export function deliveredText(m: DeliveredMessage): string {
  const where = m.fromSessionName ? `its nested session "${m.fromSessionName}"` : 'its main chat';
  return [
    `<icor-message id="${attr(m.id)}" from="${attr(m.from.bot)}" from-name="${attr(m.fromName)}"${m.from.session ? ` from-session="${attr(m.from.session)}" from-session-name="${attr(m.fromSessionName ?? m.from.session)}"` : ''}>`,
    m.text.trim(),
    '</icor-message>',
    `(${threadSystemNote(m.fromName, where)} Don't message other bots about it now.)`,
  ].join('\n');
}

/** A turn's text read back as a message from another bot, or null when it is not one. */
export function parseDelivered(text: string): DeliveredMessage | null {
  const m = /<icor-message ([^>]*)>\n?([\s\S]*?)\n?<\/icor-message>/.exec(text);
  if (!m) return null;
  const attrs = new Map<string, string>();
  for (const a of (m[1] ?? '').matchAll(/([a-z-]+)="([^"]*)"/g)) attrs.set(a[1]!, a[2]!);
  const bot = attrs.get('from');
  const id = attrs.get('id');
  if (!bot || !id) return null;
  const session = attrs.get('from-session') || null;
  return {
    id,
    from: { bot, session },
    fromName: attrs.get('from-name') || bot,
    fromSessionName: session ? attrs.get('from-session-name') || session : null,
    text: (m[2] ?? '').trim(),
  };
}

/** A turn's words as the pinned-prompt band shows them (1.8.0-test.12.1): a message from another bot as "Scout · Shed
 *  window install: …", never its <icor-message> wrapping; anything else as it is. */
export function pinnedText(text: string): string {
  const pickup = parsePickup(text);
  if (pickup) return pickupLine(pickup, null);
  const linear = parseLinear(text);
  if (linear) return `${linearHeadline(linear)}${linear.comment ? `: ${linear.comment}` : ''}`;
  const m = parseDelivered(text);
  if (!m) return text;
  return `${m.fromName}${m.fromSessionName ? ` · ${m.fromSessionName}` : ''}: ${m.text}`;
}

export type ReplyState = 'answered' | 'waiting' | 'failed';

export interface Reply {
  id: string;
  /** Who answered: the bot's id and, for a nested session, its id. */
  to: Party;
  state: ReplyState;
  text: string;
}

/** What the message_bot tool gives back to the asking bot: the answer inside a marker its view reads back. */
export function replyText(r: Reply, toName: string): string {
  const head = `<icor-reply id="${attr(r.id)}" to="${attr(r.to.bot)}"${r.to.session ? ` to-session="${attr(r.to.session)}"` : ''} state="${r.state}">`;
  const said =
    r.state === 'answered' ? `${toName} answered:\n\n${r.text.trim() || 'Done.'}`
    : r.state === 'waiting' ? `${toName} has the message and is still working on it in its own chat. Tell the person its answer will come; it is shown here when it does.`
    : `The message did not reach ${toName}: ${r.text}`;
  return `${head}\n${said}\n</icor-reply>`;
}

/** A tool result read back as a reply. Codex hands an MCP result over as JSON; its text is inside. */
export function parseReply(output: string): Reply | null {
  const text = resultText(output);
  const m = /<icor-reply ([^>]*)>\n?([\s\S]*?)\n?<\/icor-reply>/.exec(text);
  if (!m) return null;
  const attrs = new Map<string, string>();
  for (const a of (m[1] ?? '').matchAll(/([a-z-]+)="([^"]*)"/g)) attrs.set(a[1]!, a[2]!);
  const id = attrs.get('id');
  const bot = attrs.get('to');
  if (!id || !bot) return null;
  const state: ReplyState = attrs.get('state') === 'waiting' ? 'waiting' : attrs.get('state') === 'failed' ? 'failed' : 'answered';
  let body = (m[2] ?? '').trim();
  if (state === 'answered') body = body.replace(/^[^\n]*answered:\n\n?/, '');
  return { id, to: { bot, session: attrs.get('to-session') || null }, state, text: body };
}

/** The words of a tool result: as they are, or the text parts of an MCP result Codex wrote as JSON. */
export function resultText(output: string): string {
  const t = output.trim();
  if (!t.startsWith('{') && !t.startsWith('[')) return output;
  try {
    const parsed = JSON.parse(t) as unknown;
    const content = Array.isArray(parsed) ? parsed : (parsed as { content?: unknown })?.content;
    if (Array.isArray(content)) {
      return content.map((c) => (c && typeof c === 'object' && typeof (c as { text?: unknown }).text === 'string' ? (c as { text: string }).text : '')).join('\n');
    }
  } catch {
    // Not JSON after all: the words as they are.
  }
  return output;
}

/** Whether a tool's name is message_bot, as Claude Code and Codex name an MCP tool. */
export function isMessageBotTool(name: string): boolean {
  return /(^|__)message_bot$/.test(name);
}

/* --------------------------------------------------------------- mentions */

export interface MentionTarget {
  kind: 'bot' | 'session';
  bot: Bot;
  session: NestedSession | null;
  /** What the composer writes after @: the bot's name, or "<bot> · <session>". */
  label: string;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** A nested session as the composer names it: "Holista · Shed budget". */
export function sessionLabel(bot: Bot, n: NestedSession): string {
  return `${bot.name} · ${n.name}`;
}

/** How a name is written after @: `@Pax`, or `@"Social Media"` for a name with a space. */
export function refFor(label: string): string {
  return /\s/.test(label) ? `@"${label}"` : `@${label}`;
}

/**
 * The bots and nested sessions a message names with @, in order, once each. `self` is the chat it is written in,
 * which is never a target. Group sessions are not offered: a group is a room of its own.
 */
export function mentionTargets(text: string, bots: readonly Bot[], nested: readonly NestedSession[], self: Party | null): MentionTarget[] {
  const out: MentionTarget[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(/(^|\s)@(?:"([^"]+)"|([^\s"@]+))/g)) {
    const raw = norm((m[2] ?? m[3] ?? '').replace(/[.,;:!?)]+$/, ''));
    if (!raw) continue;
    let hit: MentionTarget | null = null;
    for (const n of nested) {
      if (n.group) continue;
      const bot = bots.find((b) => b.id === n.bot && !b.hidden);
      if (!bot) continue;
      if (norm(sessionLabel(bot, n)) === raw || norm(`${bot.id} · ${n.name}`) === raw || norm(`${bot.id}#${n.id}`) === raw) {
        hit = { kind: 'session', bot, session: n, label: sessionLabel(bot, n) };
        break;
      }
    }
    if (!hit) {
      const bot = bots.find((b) => !b.hidden && (norm(b.name) === raw || norm(b.id) === raw));
      if (bot) hit = { kind: 'bot', bot, session: null, label: bot.name };
    }
    if (!hit) continue;
    const party: Party = { bot: hit.bot.id, session: hit.session?.id ?? null };
    if (self && sameParty(party, self)) continue;
    const key = partyKey(party);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(hit);
  }
  return out;
}

/**
 * What the bot is told about the mentions in the person's message, beside the message (wrapped as context, never
 * shown as their words): which bot or session was meant, with its name and id, and that nothing was sent.
 */
export function mentionNote(targets: readonly MentionTarget[]): string {
  const named = targets.map((t) =>
    t.kind === 'session' && t.session
      ? `${t.label} (the nested session "${t.session.name}" of the bot ${t.bot.name}; message_bot with bot "${t.bot.id}", session "${t.session.id}")`
      : `${t.bot.name} (a bot; message_bot with bot "${t.bot.id}")`,
  );
  return (
    `The person's message mentions ${named.join('; ')}. ` +
    'A mention of another bot or session is a pointer from the person: nothing was sent to it. ' +
    'If they ask you to tell or ask it something, use the obsidian tool message_bot; never claim you did unless the tool returned.'
  );
}

/** "A", "A and B", "A, B and C". */
export function andList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/* -------------------------------------------------------- the tool's words */

/** Who a message_bot call is for, from what the bot gave: a bot's name or id, and a nested session's name or id. */
export function resolveTarget(
  input: { bot: string; session?: string | null },
  bots: readonly Bot[],
  nested: readonly NestedSession[],
): { bot: Bot; session: NestedSession | null } | string {
  const key = norm(input.bot.replace(/^@|^\[\[|\]\]$/g, '').split('|')[0]!);
  const pool = bots.filter((b) => !b.hidden);
  let bot = pool.find((b) => norm(b.id) === key || norm(b.name) === key) ?? null;
  let wanted = input.session ? norm(input.session) : '';
  // "Holista · Shed budget" in the bot field names the session too.
  if (!bot && key.includes(' · ')) {
    const [b, s] = key.split(' · ');
    bot = pool.find((x) => norm(x.id) === b || norm(x.name) === b) ?? null;
    if (bot && !wanted) wanted = s ?? '';
  }
  if (!bot) return `There is no bot called "${input.bot}". The bots are: ${pool.map((b) => b.name).join(', ') || 'none yet'}.`;
  if (!wanted) return { bot, session: null };
  const mine = nested.filter((n) => n.bot === bot.id && !n.group);
  const session = mine.find((n) => norm(n.id) === wanted || norm(n.name) === wanted || norm(sessionLabel(bot, n)) === wanted) ?? null;
  if (!session) return `${bot.name} has no nested session called "${input.session}". Its sessions are: ${mine.map((n) => `"${n.name}"`).join(', ') || 'none'}.`;
  return { bot, session };
}

/** The line in a conversation note for a message a bot sent or received. */
export function noteLine(dir: 'to' | 'from', who: string, text: string): string {
  const first = (text.trim().split('\n')[0] ?? '').slice(0, 400);
  return dir === 'to' ? `> **Messaged ${who}:** ${first}\n` : `> **Message from ${who}:** ${first}\n`;
}

/* ------------------------------------------------- the side thread (1.8.0-test.25, ICOR-74) */

/* A BOT'S MESSAGE IS A SIDE THREAD (feedback, 5 Dec 2026: "the thread shouldn't get interrupted by off topic conversations
 * between other bots/subsessions"). A message one bot sends another and the answer to it form a thread of their own:
 * one folded line in either chat, "↳ Forge asked: who are P1 and P2? · answered", that opens onto both; in the
 * conversation note a folded callout, readable without the plugin. The person's own thread goes on above and below. */

/** What the receiving bot is told with the message: it answers the bot, not the person. */
export function threadSystemNote(fromName: string, where?: string): string {
  return `This is a message from another bot, ${fromName}${where ? `, sent from ${where}` : ''}. Answer it for that bot; your answer goes back to it. Don't address the person.`;
}

/** What the bot is told with the person's next message after it answered another bot: that exchange is not the person's. */
export function sideThreadNote(names: readonly string[]): string {
  const who = andList([...new Set(names)]);
  return (
    `Before this message you answered ${who} in a side thread between bots. That exchange is done and was not the person's; ` +
    'this message is from the person: answer it, and bring up the side thread only if they ask about it.'
  );
}

export type ThreadState = 'queued' | 'sending' | 'working' | 'needs-you' | 'answered' | 'failed';

/** The state word at the end of a thread line. */
export function threadStateWord(state: ThreadState): string {
  switch (state) {
    case 'queued': return 'waits its turn';
    case 'sending': return 'sending';
    case 'working': return 'answering';
    case 'needs-you': return 'needs you';
    case 'answered': return 'answered';
    case 'failed': return 'failed';
  }
}

/** A message's gist for its folded line: its first line, at most `max` characters. */
export function threadGist(text: string, max = 90): string {
  const first = (text.trim().split('\n').find((l) => l.trim()) ?? '').replace(/\s+/g, ' ').trim();
  return first.length > max ? `${first.slice(0, max - 1).trimEnd()}…` : first;
}

export interface ThreadNote {
  /** `from`: a message this chat received (and answered); `to`: one this chat sent. */
  dir: 'from' | 'to';
  /** The other side as a link: `[[Scout]]` or `[[Holista]] · Shed budget`. */
  other: string;
  /** This chat's bot as a link, for "… answered". */
  self: string;
  request: string;
  answer: string | null;
  /** `unanswered`: the turn that took the message ended without words. */
  state: 'answered' | 'failed' | 'waiting' | 'unanswered';
  at: number;
  /** Sent again with Retry: said in the title, so the note's two callouts read as one message tried twice. */
  again?: boolean;
}

const quoteLines = (text: string): string[] => text.trim().split('\n').map((l) => (l.trim() ? `> ${l}` : '>'));

/**
 * A side thread in a conversation note: a folded callout (`> [!thread]-`), so Obsidian shows one line that opens and
 * any other reader a quote. The title says who asked, the gist and how it ended; the body holds both messages whole.
 */
export function threadCallout(t: ThreadNote): string {
  const hhmm = t.at > 0 ? ` · ${String(new Date(t.at).getHours()).padStart(2, '0')}:${String(new Date(t.at).getMinutes()).padStart(2, '0')}` : '';
  const state = t.state === 'answered' ? 'answered' : t.state === 'failed' ? 'failed' : t.state === 'unanswered' ? 'no answer' : 'answer still to come';
  const gist = threadGist(t.request, 80).replace(/[[\]]/g, '');
  const title = t.dir === 'from' ? `↳ ${t.other} asked: ${gist}${hhmm} · ${state}` : `↳ Asked ${t.other}${t.again ? ' again' : ''}: ${gist}${hhmm} · ${state}`;
  const asker = t.dir === 'from' ? t.other : t.self;
  const answerer = t.dir === 'from' ? t.self : t.other;
  const out = [`> [!thread]- ${title}`, `> **${asker}:**`, ...quoteLines(t.request)];
  // A failure's reason is the plugin's words, never the other bot's.
  if (t.answer && t.answer.trim()) out.push('>', `> **${t.state === 'failed' ? 'Failed' : answerer}:**`, ...quoteLines(t.answer));
  return `${out.join('\n')}\n`;
}
