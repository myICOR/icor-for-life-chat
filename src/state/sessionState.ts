/* SESSION STATES, ONE WORD EACH (1.8.0-test.18, INKLINERL; plan §5 after Linear's agents).
 *
 * A session (a bot's main chat, a nested session, a group room) is in one of five states, read the same way on the
 * bot's row, the session's row, the tab and the status bar:
 *   working   a thin ring        (a turn runs: it thinks, writes or uses a tool)
 *   needs-you the marker dot     (it waits on the person: an OK or a question); only ONE row in a view wears the
 *                                marker, the first in the list, and the status bar carries the count
 *   failed    a × in text-3      (the turn ended on an error)
 *   stopped   a × in text-3      (the person stopped it)
 *   done      nothing            (idle, the default)
 *
 * Everything here is pure, so the tests read it without Obsidian. The views paint what it says. */

import type { FaceState } from '../bots/faceView';

export type SessionState = 'working' | 'needs-you' | 'failed' | 'stopped' | 'done';

/** What the plugin records about a session (bots/registry.ts BotActivity), as far as the state needs it. */
export interface ActivityLike {
  state: FaceState;
  reason?: string;
  /** How the last turn ended when it did not end well (1.8.0-test.18): stopped by the person, or an error. */
  outcome?: 'stopped' | 'failed' | null;
  /** When the session's current turn began (ms), while it works. */
  since?: number | null;
}

/** The state of one session from what the plugin knows of it. */
export function sessionStateOf(a: ActivityLike | null | undefined): SessionState {
  if (!a) return 'done';
  if (a.state === 'need') return 'needs-you';
  if (a.state === 'work' || a.state === 'think') return 'working';
  if (a.state === 'sad' || a.outcome === 'failed') return 'failed';
  if (a.outcome === 'stopped') return 'stopped';
  return 'done';
}

/** "2 min", "41 s", "1 h": how long a session has worked, short. */
export function roughFor(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${Math.max(s, 1)} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h`;
}

/** "1 min 52 s", "41 s": the live line's clock, a little finer than roughFor. */
export function liveClock(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** The words a session row shows on its right for a state; null keeps its quiet line ("Started by you · Thu"). */
export function stateWords(state: SessionState, o: { since?: number | null; now?: number } = {}): string | null {
  switch (state) {
    case 'working': {
      const since = o.since ?? null;
      const now = o.now ?? Date.now();
      return since ? `Working · ${roughFor(now - since)}` : 'Working';
    }
    case 'needs-you':
      return 'Needs you';
    case 'failed':
      return 'Stopped · error';
    case 'stopped':
      return 'Stopped';
    default:
      return null;
  }
}

/** The status bar's count: "1 needs you · 2 working", or '' when nothing waits or works. */
export function statusCounts(states: Iterable<SessionState>): { need: number; working: number; text: string } {
  let need = 0;
  let working = 0;
  for (const s of states) {
    if (s === 'needs-you') need += 1;
    else if (s === 'working') working += 1;
  }
  const parts: string[] = [];
  if (need) parts.push(`${need} needs you`);
  if (working) parts.push(`${working} working`);
  return { need, working, text: parts.join(' · ') };
}

/**
 * The one key that wears the marker in a list: the first that needs the person, in the order the list shows them.
 * The others that need the person show the same dot in the text colour (INKLINE: one marker per view).
 */
export function markerKey(ordered: ReadonlyArray<{ key: string; state: SessionState }>): string | null {
  return ordered.find((r) => r.state === 'needs-you')?.key ?? null;
}

/* ------------------------------------------------------------ the activity block */

/** How a turn's activity block reads once the turn is over. */
export interface TurnEnd {
  /** 'done': a reply; 'stopped': the person stopped it; 'failed': it ended on an error. */
  how: 'done' | 'stopped' | 'failed';
  /** How long the turn took (ms), or null when not known (an old replay). */
  durationMs: number | null;
  /** What the rows did, in one lower-case clause list ("read 3 notes, ran 1 command"); '' when it used no tool. */
  did: string;
  /** The bot's step list at the end, when it kept one. */
  steps?: { done: number; total: number } | null;
}

/** "Worked 41 s · read 3 notes", "Stopped by you after 12 s · 2 of 4 steps done", "Stopped · error after 8 s". */
export function turnLine(t: TurnEnd): string {
  const took = t.durationMs !== null && t.durationMs >= 0 ? roughFor(t.durationMs) : '';
  const head =
    t.how === 'stopped' ? (took ? `Stopped by you after ${took}` : 'Stopped by you')
      : t.how === 'failed' ? (took ? `Stopped · error after ${took}` : 'Stopped · error')
        : took ? `Worked ${took}` : 'Worked';
  const tail: string[] = [];
  if (t.how === 'stopped' && t.steps && t.steps.total > 0) tail.push(`${t.steps.done} of ${t.steps.total} steps done`);
  else if (t.did) tail.push(t.did);
  // No time known (an old replay): "Read 3 notes", never a bare "Worked ·".
  if (t.how === 'done' && !took) return tail.length ? tail[0]!.charAt(0).toUpperCase() + tail[0]!.slice(1) : 'Worked';
  return [head, ...tail].join(' · ');
}

/** A clause list from activitySummary's sentence, lower-cased at its start: "Read 3 notes, ran 1 command" → "read 3 notes, ran 1 command". */
export function didClause(sentence: string): string {
  // The group's own sentence ends in its duration ("· 41.0S"): the block's line says the turn's time once, first.
  const s = (sentence.split(' · ')[0] ?? '').trim();
  if (!s) return '';
  return s.charAt(0).toLowerCase() + s.slice(1);
}

/* ------------------------------------------------------------ the approval card */

/** What the approval card says and shows: a heading ("Scout wants to run a command") and a short preview. */
export interface ApprovalPreview {
  heading: string;
  /** The thing it acts on, shown bold first ("05 Contacts/People/Rick Dahl.md"); '' when none. */
  subject: string;
  /** A few lines of what it would write, run or send; '' when there is nothing more than the subject. */
  body: string;
}

const PREVIEW_MAX = 280;

function clip(text: string, max = PREVIEW_MAX): string {
  const t = text.replace(/\r\n/g, '\n').trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1).trimEnd()}…`;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** The card's words for a tool that asks first, from its name, target and input. `who` is the bot's name or "The bot". */
export function approvalPreview(who: string, name: string, target: string, input: Record<string, unknown> | null | undefined, purpose = ''): ApprovalPreview {
  const i = input ?? {};
  const path = str(i.file_path) || str(i.path) || str(i.notebook_path);
  switch (name) {
    case 'Bash':
      return { heading: `${who} wants to run a command`, subject: '', body: clip(str(i.command) || target) };
    case 'Write':
      return { heading: `${who} wants to write a file`, subject: path || target, body: clip(str(i.content)) };
    case 'Edit':
    case 'MultiEdit':
      return { heading: `${who} wants to change a file`, subject: path || target, body: clip(str(i.new_string)) };
    case 'NotebookEdit':
      return { heading: `${who} wants to change a notebook`, subject: path || target, body: clip(str(i.new_source)) };
    case 'WebFetch':
      return { heading: `${who} wants to open a web page`, subject: str(i.url) || target, body: '' };
    case 'WebSearch':
      return { heading: `${who} wants to search the web`, subject: str(i.query) || target, body: '' };
    default: {
      // A connector's tool or anything else: its plain purpose when the broker made one, else its name.
      const what = purpose && !/^Used /.test(purpose) ? purpose : name;
      const body = target && target !== what ? clip(target) : '';
      return { heading: `${who} wants to use ${shortTool(name)}`, subject: what === name ? '' : what, body };
    }
  }
}

/** "mcp__obsidian__open_note" → "open note"; "Read" stays "Read". */
export function shortTool(name: string): string {
  if (!name.startsWith('mcp__')) return name;
  const at = name.lastIndexOf('__');
  return name.slice(at + 2).replace(/_/g, ' ');
}

/* ------------------------------------------------------------ the handoff line */

/** "Handed over by Holista for you · from Shed budget": the top of a session that another bot handed work to. */
export function handoffFromLine(_fromName: string, fromSession: string | null): { lead: string; tail: string } {
  return { lead: 'Handed over by', tail: fromSession ? `for you · from ${fromSession}` : 'for you' };
}

/** The sender's row: "Handed to" and, after the party, its live state in words ("working", "answered"). */
export function handoffToState(state: SessionState | null, answered: boolean, failed: boolean): string {
  if (failed) return 'did not reach it';
  if (answered) return 'answered';
  switch (state) {
    case 'working': return 'working';
    case 'needs-you': return 'needs you';
    case 'failed': return 'stopped · error';
    case 'stopped': return 'stopped';
    default: return 'waiting';
  }
}

/* ------------------------------------------------------------ the composer */

/** What sits in Send's place: Send when idle or when words are typed (they queue), Stop while a turn runs and the box is empty. */
export function primaryAction(o: { streaming: boolean; hasText: boolean; hasAttachments?: boolean }): 'send' | 'stop' {
  if (!o.streaming) return 'send';
  return o.hasText || o.hasAttachments ? 'send' : 'stop';
}

/** What Escape does in the composer, in order: close what is open, deny a waiting OK, stop the turn; null: nothing (Obsidian keeps the key). */
export function escapeAction(o: { pickerOpen: boolean; fullOpen: boolean; approvalWaiting: boolean; streaming: boolean }): 'close' | 'deny' | 'stop' | null {
  if (o.pickerOpen || o.fullOpen) return 'close';
  if (o.approvalWaiting) return 'deny';
  if (o.streaming) return 'stop';
  return null;
}

/* ------------------------------------------------------------ live rows */

/** A list in an answer becomes live rows when two or more of its items lead with a link to a vault note. */
export function liveRowsWanted(items: ReadonlyArray<{ leadsWithNote: boolean }>): boolean {
  return items.length >= 2 && items.every((i) => i.leadsWithNote);
}

/** The words after an item's leading link, without the joining marks ("— Dahl Windows" → "Dahl Windows"). */
export function rowMeta(rest: string): string {
  return rest.replace(/^[\s:–—\-·,]+/, '').trim();
}
