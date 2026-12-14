/* PROMISES BETWEEN SESSIONS (2.1.0, Tom on 9 Dec 2026: "I need to be able to trust that you will actually pro actively
 * follow up or check what the status is. with plenty of nested sessions we'll lose track very quickly otherwise").
 *
 * A promise is what one session owes: work handed to it (a handover), or something it said it would do or report
 * ("I'll report when the tests pass"), to another session or to the person. It stays open until its report arrives.
 * A watch looks at every open promise once a minute: a session that owes one and has been quiet for PROMISE_QUIET_MS gets a
 * nudge (a message of its own that starts a turn); still quiet PROMISE_QUIET_MS after the nudge, the person gets a card. After a
 * reload, every session that owes something is nudged once, so it carries on by itself. Long background jobs have an
 * expected time, and one that runs over is flagged.
 *
 * Pure: no Obsidian, no DOM, no clock it is not given. */

import type { Party } from './botMessages';

export type PledgeState = 'open' | 'kept' | 'dropped';

export interface Pledge {
  id: string;
  /** Who owes it. */
  by: Party;
  /** To whom: another session, or null for the person (in `by`'s own chat). */
  to: Party | null;
  what: string;
  at: number;
  /** When it should be done (ms), or null. */
  due: number | null;
  state: PledgeState;
  /** The handover it came from, when it did. */
  exchange: string | null;
  keptAt: number | null;
  report: string | null;
  /** The last nudge, or null; reset once the session works again after it. */
  nudgedAt: number | null;
  /** The person was told it went quiet. */
  staleCarded: boolean;
  /** How many reminders it got: after MAX_NUDGES the person is told instead of another one. */
  nudges?: number;
}

/** Reminders a promise gets before the person is told (each one starts a turn). */
export const MAX_NUDGES = 3;

/** Quiet this long with something owed: a nudge; as long again after the nudge: a card for the person. */
export const PROMISE_QUIET_MS = 15 * 60 * 1000;
/** Activity this long after a nudge counts as the session working again. */
const WOKE_MS = 60 * 1000;
/** Promises older than this are not resumed after a reload (they are on the board, not pushed). */
export const RESUME_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const PLEDGE_CAP = 400;

export function newPledgeId(now = Date.now(), rand = Math.random()): string {
  return `p-${now.toString(36)}${Math.floor(rand * 1e6).toString(36)}`;
}

const sameP = (a: Party | null, b: Party | null): boolean =>
  a === null || b === null ? a === b : a.bot === b.bot && (a.session ?? null) === (b.session ?? null);

/** The record as read from disk; anything malformed is left out. */
export function readPledges(raw: unknown): Pledge[] {
  const list = Array.isArray(raw) ? raw : [];
  const party = (p: unknown): Party | null => {
    if (!p || typeof p !== 'object') return null;
    const bot = (p as { bot?: unknown }).bot;
    const session = (p as { session?: unknown }).session;
    return typeof bot === 'string' && bot ? { bot, session: typeof session === 'string' && session ? session : null } : null;
  };
  const out: Pledge[] = [];
  for (const x of list) {
    if (!x || typeof x !== 'object') continue;
    const r = x as Record<string, unknown>;
    const by = party(r.by);
    if (typeof r.id !== 'string' || !by || typeof r.what !== 'string') continue;
    out.push({
      id: r.id, by, to: party(r.to), what: r.what,
      at: typeof r.at === 'number' ? r.at : 0,
      due: typeof r.due === 'number' ? r.due : null,
      state: r.state === 'kept' || r.state === 'dropped' ? r.state : 'open',
      exchange: typeof r.exchange === 'string' ? r.exchange : null,
      keptAt: typeof r.keptAt === 'number' ? r.keptAt : null,
      report: typeof r.report === 'string' ? r.report : null,
      nudgedAt: typeof r.nudgedAt === 'number' ? r.nudgedAt : null,
      staleCarded: r.staleCarded === true,
      nudges: typeof r.nudges === 'number' ? r.nudges : 0,
    });
  }
  const history = new Set(out.filter((p) => p.state !== 'open').slice(-PLEDGE_CAP));
  return out.filter((p) => p.state === 'open' || history.has(p));
}

/** What a party owes and has not kept, oldest first. */
export function openPledgesBy(pledges: readonly Pledge[], p: Party): Pledge[] {
  return pledges.filter((x) => x.state === 'open' && sameP(x.by, p)).sort((a, b) => a.at - b.at);
}

/** The promise a party should keep next: the earliest due, else the oldest. */
export function nextPledge(pledges: readonly Pledge[], p: Party): Pledge | null {
  const open = openPledgesBy(pledges, p);
  if (!open.length) return null;
  const due = open.filter((x) => x.due !== null).sort((a, b) => a.due! - b.due!);
  return due[0] ?? open[0]!;
}

export interface WatchInput {
  now: number;
  /** When the session last did anything (a turn, a tool, a state change), or 0 when not known since the load. */
  lastActive: (p: Party) => number;
  /** It works right now: a turn runs, or a background job of it runs. */
  busy: (p: Party) => boolean;
  /** When this load of the plugin began: nothing before it counts as quiet time it was seen in. */
  loadedAt: number;
}

export type WatchAction = { kind: 'nudge'; pledge: Pledge; quietMs: number; overdue: boolean } | { kind: 'stale'; pledge: Pledge; quietMs: number } | { kind: 'woke'; pledge: Pledge };

/**
 * What the watch does now, for every open promise: nudge a session that owes something and has been quiet for
 * PROMISE_QUIET_MS (or is past its promise's due time), tell the person when it is still quiet PROMISE_QUIET_MS after the nudge, and
 * forget a nudge once the session works again.
 */
export function watch(pledges: readonly Pledge[], w: WatchInput): WatchAction[] {
  const out: WatchAction[] = [];
  // One nudge per session per round, for its most pressing promise.
  const nudged = new Set<string>();
  const key = (p: Party) => `${p.bot}#${p.session ?? ''}`;
  for (const pl of [...pledges].sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || a.at - b.at)) {
    if (pl.state !== 'open') continue;
    const last = Math.max(w.lastActive(pl.by), pl.at, w.loadedAt);
    if (pl.nudgedAt !== null && w.lastActive(pl.by) > pl.nudgedAt + WOKE_MS) {
      out.push({ kind: 'woke', pledge: pl });
      continue;
    }
    if (w.busy(pl.by)) continue;
    const quiet = w.now - last;
    if (pl.nudgedAt === null && (pl.nudges ?? 0) < MAX_NUDGES) {
      const overdue = pl.due !== null && w.now > pl.due;
      if ((quiet >= PROMISE_QUIET_MS || overdue) && !nudged.has(key(pl.by))) {
        nudged.add(key(pl.by));
        out.push({ kind: 'nudge', pledge: pl, quietMs: quiet, overdue });
      }
      continue;
    }
    if (!pl.staleCarded && w.now - Math.max(pl.nudgedAt ?? 0, w.lastActive(pl.by), pl.at, w.loadedAt) >= PROMISE_QUIET_MS) out.push({ kind: 'stale', pledge: pl, quietMs: w.now - last });
  }
  return out;
}

/** The promises to push on after a reload: open, young enough, one per session (its next). */
export function toResume(pledges: readonly Pledge[], now: number): Pledge[] {
  const seen = new Set<string>();
  const out: Pledge[] = [];
  for (const pl of pledges) {
    if (pl.state !== 'open' || now - pl.at > RESUME_MAX_AGE_MS) continue;
    const k = `${pl.by.bot}#${pl.by.session ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(nextPledge(pledges, pl.by) ?? pl);
  }
  return out;
}

/** "in 20 min", "3 min ago", for a promise's due time. */
export function dueWords(due: number | null, now: number): string {
  if (due === null) return '';
  const m = Math.round((due - now) / 60000);
  if (m === 0) return 'due now';
  const span = (n: number) => (n >= 120 ? `${Math.round(n / 60)} h` : `${n} min`);
  return m > 0 ? `due in ${span(m)}` : `due ${span(-m)} ago`;
}

/** What a nudge says to the session that owes something. */
export function nudgeText(pl: Pledge, toName: string | null, quietMs: number, why: 'quiet' | 'overdue' | 'reload', now: number): string {
  const whom = toName ? `to ${toName}` : 'to the person';
  const head =
    why === 'reload' ? 'Obsidian was reloaded and this session stopped.'
    : why === 'overdue' ? `This is past its time (${dueWords(pl.due, now)}).`
    : `You have been quiet for ${Math.max(1, Math.round(quietMs / 60000))} min.`;
  const close = pl.exchange
    ? `When it is finished, report with message_bot (reply_to "${pl.exchange}", done: true).`
    : `When it is finished, report it and close it with track_promise (keep "${pl.id}", what: your report).`;
  return `${head} You promised ${whom}: "${pl.what}" (promise ${pl.id}). Carry on with it now, or report where it stands. ${close} If it cannot go on, say why on a line that starts with "For you:".`;
}

/* ------------------------------------------------------------- long jobs */

export interface JobLike {
  id: string;
  kind: 'helper' | 'command';
  title: string;
  prompt: string;
  startedAt: number;
}

/** How long a background job is expected to take, from what it runs. */
export function expectedMs(job: JobLike): number {
  const words = `${job.title} ${job.prompt}`.toLowerCase();
  if (/\b(npm (run )?test|node --test|vitest|jest|pytest|gate|tsc|typecheck|lint|eslint)\b/.test(words)) return 10 * 60 * 1000;
  if (/\b(build|esbuild|bundle|compile)\b/.test(words)) return 10 * 60 * 1000;
  if (/\b(install|npm ci|render|record|ffmpeg|sim(ulation)?|download|upload)\b/.test(words)) return 30 * 60 * 1000;
  return job.kind === 'helper' ? 30 * 60 * 1000 : 20 * 60 * 1000;
}

/** Background jobs running past their expected time that have not been flagged yet. */
export function overtime<T extends JobLike>(jobs: readonly T[], now: number, flagged: ReadonlySet<string>): Array<{ job: T; expected: number; ran: number }> {
  const out: Array<{ job: T; expected: number; ran: number }> = [];
  for (const job of jobs) {
    if (flagged.has(job.id)) continue;
    const expected = expectedMs(job);
    const ran = now - job.startedAt;
    if (ran > expected) out.push({ job, expected, ran });
  }
  return out;
}

/* ------------------------------------------------------------- the board */

export type BoardState = 'working' | 'needs-you' | 'waiting' | 'stale' | 'open' | 'done';

export interface BoardRow {
  party: Party;
  state: BoardState;
  /** The session it waits on (`waiting`), by name. */
  waitingOn: string | null;
  lastActive: number;
  next: Pledge | null;
  openCount: number;
}

export interface BoardInput {
  parties: readonly Party[];
  pledges: readonly Pledge[];
  /** The session state from its activity: working, needs-you, failed, stopped or done. */
  stateOf: (p: Party) => 'working' | 'needs-you' | 'failed' | 'stopped' | 'done';
  busy: (p: Party) => boolean;
  lastActive: (p: Party) => number;
  /** Who it waits on: a message it sent without an answer yet, or work it handed over that is not finished. */
  waitingOn: (p: Party) => string | null;
}

const ORDER: Record<BoardState, number> = { 'needs-you': 0, stale: 1, working: 2, waiting: 3, open: 4, done: 5 };

/** One row per session, the most pressing first: needs you, went quiet, working, waiting on another, owes something, done. */
export function board(b: BoardInput): BoardRow[] {
  const rows = b.parties.map((p): BoardRow => {
    const mine = openPledgesBy(b.pledges, p);
    const s = b.stateOf(p);
    const waitingOn = b.waitingOn(p);
    const state: BoardState =
      s === 'needs-you' ? 'needs-you'
      : mine.some((x) => x.staleCarded) && !b.busy(p) && s !== 'working' ? 'stale'
      : s === 'working' || b.busy(p) ? 'working'
      : waitingOn ? 'waiting'
      : mine.length ? 'open'
      : 'done';
    return { party: p, state, waitingOn: state === 'waiting' ? waitingOn : null, lastActive: b.lastActive(p), next: nextPledge(b.pledges, p), openCount: mine.length };
  });
  return rows.sort((x, y) => ORDER[x.state] - ORDER[y.state] || y.lastActive - x.lastActive);
}

export function boardStateWord(s: BoardState, waitingOn: string | null): string {
  switch (s) {
    case 'needs-you': return 'Waiting for you';
    case 'stale': return 'Went quiet';
    case 'working': return 'Working';
    case 'waiting': return waitingOn ? `Waiting on ${waitingOn}` : 'Waiting on another session';
    case 'open': return 'Owes a report';
    case 'done': return 'Done';
  }
}
