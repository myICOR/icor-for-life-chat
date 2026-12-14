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
import { readPledges, PLEDGE_CAP } from './promises';
import type { Pledge } from './promises';

/** One side of an exchange: a bot's main chat (`session` null) or one of its nested sessions. */
export interface Party {
  bot: string;
  session: string | null;
}

/** `open`: work handed over (2.1.0) that was answered but not reported finished yet; `done`: reported finished. */
export type ExchangeState = 'waiting' | 'answered' | 'failed' | 'open' | 'done';

/** What a message is (2.1.0): a question (`ask`), work handed over that ends with a completion report (`handover`), or
 *  that report (`done`). */
export type ExchangeKind = 'ask' | 'handover' | 'done';

export interface Exchange {
  id: string;
  from: Party;
  to: Party;
  request: string;
  answer: string | null;
  state: ExchangeState;
  at: number;
  answeredAt: number | null;
  /** 2.1.0. Absent on older records: `ask`. */
  kind?: ExchangeKind;
  /** The first message of its thread (2.1.0): a message's own id when it starts one. */
  thread?: string;
  /** The message this one answers or follows up (reply_to), or null. */
  re?: string | null;
  /** On a thread's first message: how many messages the thread may carry before the person is asked (2.1.0). */
  allow?: number;
  batch?: string;
  report?: 'sending' | 'sent' | 'retry';
  result?: string;
}

/** A card in the chat the person works in (2.1.0): something from a bot-to-bot thread that needs them or that they
 *  should know. Shown in the chat where the thread began, until they settle it. */
export type CardKind = 'for-you' | 'finished' | 'budget' | 'failed' | 'stale' | 'overtime';

export interface PersonCard {
  id: string;
  kind: CardKind;
  /** The thread's first message: its sender's chat shows the card. */
  thread: string;
  /** The chat it shows in. */
  to: Party;
  /** The bot or session it is from. */
  from: Party;
  text: string;
  at: number;
  settled: boolean;
  requestId?: string;
  draft?: string;
  /** Other bots that passed the same question on (2.1.3): one question, one card. */
  alsoFrom?: Party[];
  /** A message held back by the thread's limit (`budget`): sent when the person lets them go on. */
  held?: { from: Party; to: Party; text: string; kind: ExchangeKind; re: string | null } | null;
}

export interface ExchangeStore {
  exchanges: Exchange[];
  cards?: PersonCard[];
  /** What sessions promised (2.1.0, src/bots/promises.ts). */
  pledges?: Pledge[];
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
    const state: ExchangeState = r.state === 'answered' || r.state === 'failed' || r.state === 'open' || r.state === 'done' ? r.state : 'waiting';
    const kind: ExchangeKind = r.kind === 'handover' || r.kind === 'done' ? r.kind : 'ask';
    out.push({
      id: r.id, from, to, request: r.request,
      answer: typeof r.answer === 'string' ? r.answer : null,
      state,
      ...(typeof r.batch === 'string' ? { batch: r.batch } : {}),
      ...(typeof r.result === 'string' ? { result: r.result } : {}),
      ...(r.report === 'sending' || r.report === 'sent' || r.report === 'retry' ? { report: r.report } : {}),
      at: typeof r.at === 'number' ? r.at : 0,
      answeredAt: typeof r.answeredAt === 'number' ? r.answeredAt : null,
      kind,
      thread: typeof r.thread === 'string' && r.thread ? r.thread : r.id,
      re: typeof r.re === 'string' && r.re ? r.re : null,
      ...(typeof r.allow === 'number' && r.allow > 0 ? { allow: r.allow } : {}),
    });
  }
  const rawCards = raw && typeof raw === 'object' && Array.isArray((raw as { cards?: unknown }).cards) ? (raw as { cards: unknown[] }).cards : [];
  const cards: PersonCard[] = [];
  for (const c of rawCards) {
    if (!c || typeof c !== 'object') continue;
    const r = c as Record<string, unknown>;
    const to = party(r.to);
    const from = party(r.from);
    const kind = r.kind === 'for-you' || r.kind === 'finished' || r.kind === 'budget' || r.kind === 'failed' || r.kind === 'stale' || r.kind === 'overtime' ? r.kind : null;
    if (typeof r.id !== 'string' || typeof r.thread !== 'string' || !to || !from || !kind || typeof r.text !== 'string') continue;
    const h = r.held as Record<string, unknown> | null | undefined;
    const hFrom = h ? party(h.from) : null;
    const hTo = h ? party(h.to) : null;
    const also = Array.isArray(r.alsoFrom) ? (r.alsoFrom as unknown[]).map(party).filter((x): x is Party => x !== null) : [];
    cards.push({
      id: r.id, kind, thread: r.thread, to, from, text: r.text,
      ...(also.length ? { alsoFrom: also } : {}),
      at: typeof r.at === 'number' ? r.at : 0,
      settled: r.settled === true,
      ...(typeof r.requestId === 'string' ? { requestId: r.requestId } : {}),
      ...(typeof r.draft === 'string' ? { draft: r.draft } : {}),
      held: h && hFrom && hTo && typeof h.text === 'string'
        ? { from: hFrom, to: hTo, text: h.text, kind: h.kind === 'handover' || h.kind === 'done' ? h.kind : 'ask', re: typeof h.re === 'string' ? h.re : null }
        : null,
    });
  }
  const pledges = readPledges(raw && typeof raw === 'object' ? (raw as { pledges?: unknown }).pledges : null);
  return compactRecord({ exchanges: out, cards, pledges });
}

/** History limits apply only to closed work. Keep the whole thread and batch of any live request. */
export function compactRecord(store: ExchangeStore): ExchangeStore {
  const recent = <T>(list: T[], cap: number, live: (x: T) => boolean) => {
    const keep = new Set(list.filter((x) => !live(x)).slice(-cap));
    return list.filter((x) => live(x) || keep.has(x));
  };
  const cards = recent(store.cards ?? [], CARD_CAP, (x) => !x.settled);
  const pledges = recent(store.pledges ?? [], PLEDGE_CAP, (x) => x.state === 'open');
  const threads = new Set(cards.filter((x) => !x.settled).map((x) => x.thread));
  const jobs = new Set(pledges.filter((x) => x.state === 'open').map((x) => x.exchange));
  const batches = new Set<string>();
  for (const e of store.exchanges) {
    if (jobs.has(e.id) || e.state === 'open' || e.state === 'waiting' || (e.batch && e.report !== 'sent')) {
      threads.add(e.thread ?? e.id);
      if (e.batch) batches.add(e.batch);
    }
  }
  const exchanges = recent(store.exchanges, EXCHANGE_CAP, (e) => threads.has(e.thread ?? e.id) || !!(e.batch && batches.has(e.batch)));
  return { cards, exchanges, pledges };
}

/** How many cards the record keeps (the newest). */
export const CARD_CAP = 200;

/* ------------------------------------------------- threads, limits, cards (2.1.0) */

/** How many messages one thread between bots may carry before the person is asked whether they go on. */
export const THREAD_BUDGET = 8;

/** A thread's messages, oldest first. */
export function threadMessages(store: ExchangeStore, thread: string): Exchange[] {
  return store.exchanges.filter((e) => (e.thread ?? e.id) === thread).sort((x, y) => x.at - y.at);
}

/** The first message of a thread (where its cards show), or null when the record no longer has it. */
export function threadRoot(store: ExchangeStore, thread: string): Exchange | null {
  return store.exchanges.find((e) => e.id === thread) ?? null;
}

/** How many more messages the thread may carry now (0: the person decides). */
export function budgetLeft(store: ExchangeStore, thread: string): number {
  const root = threadRoot(store, thread);
  const allow = root?.allow ?? THREAD_BUDGET;
  return Math.max(0, allow - threadMessages(store, thread).length);
}

/** The person lets a thread go on: `more` messages beyond what it has carried. */
export function raiseBudget(store: ExchangeStore, thread: string, more = THREAD_BUDGET): void {
  const root = threadRoot(store, thread);
  if (!root) return;
  root.allow = threadMessages(store, thread).length + more;
}

/** Work handed to a party and not reported finished: what it is reminded of on every turn, restarts included. */
export function openJobsFor(store: ExchangeStore, p: Party): Exchange[] {
  return store.exchanges.filter((e) => e.kind === 'handover' && sameParty(e.to, p) && (e.state === 'open' || e.state === 'waiting'));
}

/** What a session is told about its open jobs, beside each message (hidden from the chat). */
export function openJobsNote(jobs: readonly Exchange[], nameOf: (p: Party) => string): string {
  const list = jobs.map((j) => `"${threadGist(j.request, 120)}" from ${nameOf(j.from)} (reply_to "${j.id}", bot "${j.from.bot}"${j.from.session ? `, session "${j.from.session}"` : ''})`);
  return (
    `Work other bots handed you and you have not reported finished: ${list.join('; ')}. ` +
    'When one is finished, send one completion with message_bot (that bot and session, reply_to its id, done: true): what was done, links, what is still open. Until then, carry on with it where it fits.'
  );
}

/** The cards a chat shows: its own, not settled yet, oldest first. */
export function cardsFor(store: ExchangeStore, p: Party): PersonCard[] {
  return (store.cards ?? []).filter((c) => !c.settled && sameParty(c.to, p)).sort((a, b) => a.at - b.at);
}

/**
 * The lines of a bot's message meant for the person (2.1.0): each line that starts with "For you:" (bold or not).
 * `rest` is the message without them, for the bot it goes to.
 */
export function forYouLines(text: string): { lines: string[]; rest: string } {
  const lines: string[] = [];
  const keep: string[] = [];
  for (const l of text.split('\n')) {
    const m = /^\s*(?:[-*]\s+)?(?:\*\*|__)?for (?:you|the person)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.+)$/i.exec(l);
    if (m && m[1]!.trim()) lines.push(m[1]!.replace(/\*\*$/, '').trim());
    else keep.push(l);
  }
  return { lines, rest: keep.join('\n').trim() };
}

/** Whether a delivered message's answer goes back by itself: a request does; an answer or a report does not (so two
 *  bots never answer each other forever). */
export function answersGoBack(kind: DeliveredKind | undefined): boolean {
  return kind === undefined || kind === 'ask' || kind === 'handover';
}

/** Which kind a message_bot call is. */
export function kindOf(opts: { handover?: boolean; done?: boolean }): ExchangeKind {
  return opts.done ? 'done' : opts.handover ? 'handover' : 'ask';
}

/* A COMPLETION REPORT NAMES ITS EVIDENCE (2.1.1, found live: a handover closed with "Done." while half of it was not
 * built). done: true carries what was done, something to check it by (a link, a file or note, a version, a commit, a
 * test result) and what is still open (or that nothing is). */

/** Why a completion report is refused, or [] when it carries its substance. */
export function completionProblems(text: string): string[] {
  const t = text.trim();
  const out: string[] = [];
  const words = t.split(/\s+/).filter(Boolean).length;
  if (words < 15) out.push('it is only a few words: say what was done');
  const evidence = /\[\[[^\]]+\]\]|https?:\/\/\S+|\b\d+\.\d+\.\d+\b|\b[0-9a-f]{7,40}\b|(?:^|\s)[\w.-]+\/[\w./ -]+|\b\w+\.(?:md|ts|js|json|css|py|html|png|pdf)\b|#\d+\b|\b\d+\s*(?:\/|of)\s*\d+\s*(?:tests?|pass)/i;
  /* 2.3.0: an Agent Task whose result is an answer (a name, a figure, a decision) has no file or link to point to: the
     result itself counts as its evidence when the report gives it under "Evidence:" in at least six words. A bare
     "Done." is still refused by the rules around it. */
  const resultAsEvidence = /(?:^|\n)\s*(?:\*\*)?evidence(?:\*\*)?\s*(?:\([^)]*\))?\s*:\s*(\S+(?:\s+\S+){5,})/i.test(t);
  if (!evidence.test(t) && !resultAsEvidence) out.push('it names no evidence: a link, a note or file, a version, a commit, a pull request, a test result, or the result itself under "Evidence:"');
  if (!/\b(open|left|still|remain|remaining|next|todo|to do|not yet|missing|nothing else|waits?|pending)\b/i.test(t)) out.push('it does not say what is still open (or that nothing is)');
  return out;
}

/* CARDS THE PERSON CAN ANSWER (2.1.3, Tom: "I'm confused about those boxes. what are they meant for?"). A card says in
 * one line what it is; a question is answered on the card (its options as buttons, or a short reply), and the answer
 * goes to the bot that asked as the person's own words; one question passed on by a second bot stays one card. */

export interface CardAsk {
  /** It asks the person something. */
  question: boolean;
  /** The answers the bot offered ("[Yes / No / Later]" at the end of the line), or none. */
  options: string[];
  /** The words without the options. */
  text: string;
}

/** What a card asks: "Copy Video map into your vault? [Yes / No]" is a question with two options. */
export function cardAsk(text: string): CardAsk {
  const t = text.trim();
  const m = /\[([^[\]]{1,160})\]\s*\.?\s*$/.exec(t);
  let options: string[] = [];
  let rest = t;
  if (m && m[1]!.includes('/')) {
    options = m[1]!.split('/').map((o) => o.trim()).filter((o) => o && o.length <= 40).slice(0, 4);
    if (options.length >= 2) rest = t.slice(0, m.index).trim();
    else options = [];
  }
  const question = options.length > 0 || /\?\s*(\*\*)?\s*$/.test(rest) || /\?\s/.test(rest);
  if (question && !options.length && /^(should|may|can|shall|do|does|is|are|will|would|could)\b/i.test(rest.replace(/^[^A-Za-z]+/, ''))) options = ['Yes', 'No'];
  return { question, options, text: rest };
}

export type CardKindWord = 'Question' | 'Decision' | 'Result' | 'Warning' | 'Note';

/** The one line that says what a card is. */
export function cardKindWord(kind: CardKind, text: string): CardKindWord {
  if (kind === 'budget') return 'Decision';
  if (kind === 'finished') return 'Result';
  if (kind === 'failed' || kind === 'stale' || kind === 'overtime') return 'Warning';
  const ask = cardAsk(text);
  if (!ask.question) return 'Note';
  return ask.options.length > 2 || (ask.options.length === 2 && !(ask.options[0] === 'Yes' && ask.options[1] === 'No')) ? 'Decision' : 'Question';
}

const contentWords = (t: string): Set<string> =>
  new Set(
    t.replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, '$1').toLowerCase().match(/[a-z0-9äöüß]{4,}/g)?.filter((w) => !['that', 'this', 'with', 'into', 'from', 'your', 'should', 'would', 'could', 'there', 'their', 'about', 'have', 'they', 'them', 'what', 'when', 'which', 'asks', 'asked', 'question', 'person'].includes(w)) ?? [],
  );

/** Two cards ask the same thing: most of their words are shared (a bot passing a question on in its own words). */
export function sameQuestion(a: string, b: string): boolean {
  const x = contentWords(a);
  const y = contentWords(b);
  if (x.size < 2 || y.size < 2) return false;
  let both = 0;
  for (const w of x) if (y.has(w)) both += 1;
  return both / Math.min(x.size, y.size) >= 0.6;
}

/* ONE PIECE OF NEWS, ONE CARD (2.1.6, Tom: the same Video map news came as three cards). A note or a result passed on by
 * another bot joins the open card that already says it. In the same chat or thread most words must be shared; across
 * chats it must also name the same thing (a [[link]], a version, a capitalised name) and be recent. */

/** What a piece of news names: linked notes, versions, capitalised names (not the first word of a sentence). */
export function newsAnchors(t: string): Set<string> {
  const out = new Set<string>();
  for (const m of t.matchAll(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g)) for (const w of m[1]!.toLowerCase().match(/[a-z0-9äöüß]{3,}/g) ?? []) out.add(w);
  for (const m of t.matchAll(/\b\d+\.\d+\.\d+\b/g)) out.add(m[0]);
  // Capitalised words, but not the first word of a sentence (no lookbehind: older iOS cannot run one).
  for (const sentence of t.replace(/\[\[[^\]]*\]\]/g, ' ').split(/[.!?:]\s+|\n+/)) {
    const words = sentence.trim().split(/\s+/).slice(1);
    for (const w of words) if (/^[A-Z][a-zäöüß]{2,}[,;)]?$/.test(w)) out.add(w.replace(/[,;)]$/, '').toLowerCase());
  }
  return out;
}

/** Two cards tell the same news. `near`: the same chat or thread. */
export function sameNews(a: string, b: string, near: boolean): boolean {
  const x = contentWords(a);
  const y = contentWords(b);
  if (x.size < 2 || y.size < 2) return false;
  let both = 0;
  for (const w of x) if (y.has(w)) both += 1;
  const share = both / Math.min(x.size, y.size);
  if (near) return share >= 0.5 && both >= 2;
  const ax = newsAnchors(a);
  const ay = newsAnchors(b);
  let named = 0;
  for (const w of ax) if (ay.has(w)) named += 1;
  return share >= 0.6 && both >= 3 && named >= 1;
}

/** Cards that may join: a question only a question, news (a note or a result) only news. */
export function sameCardContent(a: { kind: CardKind; text: string }, b: { kind: CardKind; text: string }, near: boolean): boolean {
  const news = (k: CardKind) => k === 'for-you' || k === 'finished';
  if (!news(a.kind) || !news(b.kind)) return false;
  const qa = a.kind === 'for-you' && cardAsk(a.text).question;
  const qb = b.kind === 'for-you' && cardAsk(b.text).question;
  if (qa !== qb) return false;
  return qa ? sameQuestion(a.text, b.text) && (near || sameNews(a.text, b.text, false)) : sameNews(a.text, b.text, near);
}

/** The person's answer on a card, as it goes to the bot that asked: their words, with what they answer. */
export function cardAnswerText(question: string, answer: string): string {
  return `On your question "${threadGist(question.replace(/\s+/g, ' '), 140)}": ${answer.trim()}`;
}

/** A thread's limit card, said plainly (2.3.1): who has talked, how much, then the question; the held message last. */
export function budgetCardText(fromName: string, toName: string, n: number, topic: string, held: string): string {
  return `${fromName} and ${toName} have exchanged ${n} messages in this thread ("${topic}"). Keep going? ${fromName}'s next message waits until you choose: ${held}`;
}

/** A card's heading: "Forge needs you", "Forge finished", … */
export function personCardTitle(kind: CardKind, fromName: string): string {
  switch (kind) {
    case 'for-you': return `${fromName} · for you`;
    case 'finished': return `${fromName} finished`;
    case 'budget': return `${fromName}: keep going?`;
    case 'failed': return `${fromName} didn't get the message`;
    case 'stale': return `${fromName} went quiet`;
    case 'overtime': return `${fromName}: a job runs long`;
  }
}

export function newCardId(now = Date.now(), rand = Math.random()): string {
  return `c-${now.toString(36)}${Math.floor(rand * 1e6).toString(36)}`;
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

/** What a delivered turn is (2.1.0): a request (`ask`, `handover`), the answer to one, or a completion report. */
export type DeliveredKind = 'ask' | 'handover' | 'answer' | 'done' | 'nudge';

export interface DeliveredMessage {
  id: string;
  from: Party;
  /** 2.1.0; absent (read back from older turns): `ask`. */
  kind?: DeliveredKind;
  /** The message it answers or follows up, and its thread (2.1.0). */
  re?: string | null;
  thread?: string | null;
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
  const kind = m.kind ?? 'ask';
  const extra = `${kind !== 'ask' ? ` kind="${kind}"` : ''}${m.re ? ` re="${attr(m.re)}"` : ''}${m.thread && m.thread !== m.id ? ` thread="${attr(m.thread)}"` : ''}`;
  return [
    `<icor-message id="${attr(m.id)}" from="${attr(m.from.bot)}" from-name="${attr(m.fromName)}"${m.from.session ? ` from-session="${attr(m.from.session)}" from-session-name="${attr(m.fromSessionName ?? m.from.session)}"` : ''}${extra}>`,
    m.text.trim(),
    '</icor-message>',
    `(${deliveredNote(m, where)})`,
  ].join('\n');
}

/** What the receiving bot is told with a delivered message, by its kind (2.1.0). */
export function deliveredNote(m: DeliveredMessage, where: string): string {
  const kind = m.kind ?? 'ask';
  const forYou = 'If something in it needs the person (a decision or question only they can answer, a blocker, a change to anything live, a finished result), put it on a line of its own that starts with "For you:": the person sees that line as a card in the chat they work in; the rest stays between the bots.';
  const reach = `bot "${m.from.bot}"${m.from.session ? `, session "${m.from.session}"` : ''}`;
  if (m.id.startsWith('summary-')) return 'These are the results of one request. Answer the person once in the main conversation. Never repeat a decision already on a card. Do not start another exchange automatically.';
  switch (kind) {
    case 'nudge':
      return 'This is a reminder from ICOR Agents, not a message from a bot: nothing goes back by itself. Act on it now.';
    case 'answer':
      return `This is ${m.fromName}'s answer to your message${m.re ? ` ${m.re}` : ''}, sent from ${where}. It is a side thread: take it into your work. Nothing goes back by itself; only if something is missing, follow up with message_bot (${reach}, reply_to "${m.id}"). ${forYou}`;
    case 'done':
      return `${m.fromName} reports the work you handed over${m.re ? ` (${m.re})` : ''} as finished, from ${where}. The person sees it as a card. Take it into your work; nothing goes back by itself. ${forYou}`;
    case 'handover':
      return `${threadSystemNote(m.fromName, where)} This is work handed over to you: say in your answer what you take on. It stays open until you report back: when it is finished, in this turn or many turns or days later, send one completion with message_bot (${reach}, reply_to "${m.id}", done: true): what was done, its evidence (links, notes or files, versions, commits, test results) and what is still open. A bare "Done." is refused. ${forYou} Start a nested session of your own when the work needs its own focus.`;
    default:
      return `${threadSystemNote(m.fromName, where)} ${forYou}`;
  }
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
  const k = attrs.get('kind');
  return {
    id,
    from: { bot, session },
    kind: k === 'handover' || k === 'answer' || k === 'done' || k === 'nudge' ? k : 'ask',
    re: attrs.get('re') || null,
    thread: attrs.get('thread') || id,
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

export type ReplyState = 'answered' | 'waiting' | 'failed' | 'delivered';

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
    r.state === 'answered' ? `${toName} answered:\n\n${r.text.trim() || '(no words)'}`
    : r.state === 'delivered' ? `Delivered to ${toName} (message ${r.id}). It is worked on in its own chat; its answer comes into this chat later as a message of its own. Carry on now: don't wait for it and don't say it has answered.`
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
  const st = attrs.get('state');
  const state: ReplyState = st === 'waiting' || st === 'failed' || st === 'delivered' ? st : 'answered';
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

export type ThreadState = 'queued' | 'sending' | 'delivered' | 'working' | 'needs-you' | 'answered' | 'failed' | 'open' | 'done';

/** The state word at the end of a thread line. */
export function threadStateWord(state: ThreadState): string {
  switch (state) {
    case 'queued': return 'waits its turn';
    case 'sending': return 'sending';
    case 'delivered': return 'delivered';
    case 'open': return 'working on it';
    case 'done': return 'finished';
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
