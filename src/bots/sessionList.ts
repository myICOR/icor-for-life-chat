/* A BOT'S SESSIONS AS A LIST (1.8.0-test.24, ICOR-73).
 *
 * Feedback, 5 Dec 2026: "the option to switch subsession by a dropdown on the header and subsessions need more options like
 * archive or delete and pin." The header's switcher, the Bots tab and the session menu all read one order and one set
 * of options from here: the bot's main chat and its nested sessions (never a group's member sessions), the pinned ones
 * first, then the most recent; an archived session leaves the lists (the Bots tab keeps an "Archived" fold to restore
 * it); a deleted one leaves the record, and Undo puts it back where it was.
 *
 * Pin and archive live where the sessions already live: the plugin's own record (nested-sessions.json), keyed by the
 * session's key (`<bot>#<id>`; the main chat is the bot's id). A bot's main chat can be pinned, never archived, renamed
 * or deleted: it is the bot's own first session, and hiding the bot is the bot's menu. Pure, so it is tested without a
 * window. */

import type { NestedSession, SessionKind, SessionStoreData } from './sessions';
import { nestedKey, parseKey } from './sessions';
import { sessionKind } from './tree';
import type { SessionState } from '../state/sessionState';

/** A state as the switcher draws it: a ring while it works, a dot while it needs you, a × when it stopped. */
export type SwitchState = 'working' | 'needs-you' | 'stopped' | null;

export interface SwitchRow {
  key: string;
  kind: 'main' | 'nested';
  bot: string;
  nested: string | null;
  name: string;
  pinned: boolean;
  /** When it last changed (ms); 0 when nothing says so. */
  updatedAt: number;
  state: SwitchState;
  /** The session this tab shows. */
  current: boolean;
  /** Where it sits in the bot's tree (2.3.0): 0 the main chat, 1 a project or a task on its own, 2 a project's task. */
  level?: 0 | 1 | 2;
  /** An Agent Project or an Agent Task (2.3.0); absent on the main chat. */
  sessionKind?: SessionKind;
}

export function switchStateOf(s: SessionState | null | undefined): SwitchState {
  if (s === 'working' || s === 'needs-you') return s;
  if (s === 'failed' || s === 'stopped') return 'stopped';
  return null;
}

export function isSessionPinned(data: SessionStoreData, key: string): boolean {
  return typeof data.pinned?.[key] === 'number';
}

export function isSessionArchived(data: SessionStoreData, key: string): boolean {
  return typeof data.archived?.[key] === 'number';
}

/** Only a nested session of a bot can be archived, renamed or deleted; a main chat and a group room cannot. */
export function isNestedKey(key: string): boolean {
  const k = parseKey(key);
  return k.bot !== null && k.nested !== null;
}

/** Pin or unpin a session; returns whether it is pinned now. */
export function toggleSessionPin(data: SessionStoreData, key: string, now = Date.now()): boolean {
  const pinned = (data.pinned ??= {});
  if (typeof pinned[key] === 'number') {
    delete pinned[key];
    return false;
  }
  pinned[key] = now;
  return true;
}

/** Archive or restore a nested session. Archiving lets go of its pin (a pinned session in the archive means nothing). */
export function setSessionArchived(data: SessionStoreData, key: string, on: boolean, now = Date.now()): boolean {
  if (!isNestedKey(key)) return false;
  const archived = (data.archived ??= {});
  if (on) {
    archived[key] = now;
    if (data.pinned) delete data.pinned[key];
  } else delete archived[key];
  return true;
}

/** Pinned first, then the most recent; a name breaks a tie, so the order never jumps. */
export function sessionOrder<T extends { pinned: boolean; updatedAt: number; name: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
}

export interface SwitcherInput {
  bot: { id: string; name: string };
  data: SessionStoreData;
  touchedAt: (key: string) => number | null;
  state: (key: string) => SessionState | null | undefined;
  /** The key of the session the tab shows. */
  current: string | null;
}

/**
 * The switcher's rows for one bot: its main chat and its own nested sessions (not a group's member sessions), the
 * archived ones left out except the one in front, pinned first, then the most recent.
 */
export function switcherRows(o: SwitcherInput): SwitchRow[] {
  const when = (key: string, fallback = 0): number => {
    const t = o.touchedAt(key);
    return Math.max(typeof t === 'number' && Number.isFinite(t) ? t : 0, fallback);
  };
  const rows: SwitchRow[] = [{
    key: o.bot.id, kind: 'main', bot: o.bot.id, nested: null, name: 'Main chat', pinned: isSessionPinned(o.data, o.bot.id),
    updatedAt: when(o.bot.id), state: switchStateOf(o.state(o.bot.id)), current: o.current === o.bot.id,
  }];
  const nested: SwitchRow[] = [];
  for (const n of o.data.nested) {
    if (n.bot !== o.bot.id || n.group || n.team) continue;
    const key = nestedKey(n.bot, n.id);
    if (isSessionArchived(o.data, key) && o.current !== key) continue;
    nested.push({ key, kind: 'nested', bot: n.bot, nested: n.id, name: n.name, pinned: isSessionPinned(o.data, key), updatedAt: when(key, n.createdAt), state: switchStateOf(o.state(key)), current: o.current === key, sessionKind: sessionKind(n), level: 1 });
  }
  // 2.3.0: in tree order, each project followed by its tasks; the main chat sorts among the top rows as before.
  return inTreeOrder([...rows, ...nested], (r) => (r.nested ? o.data.nested.find((n) => n.bot === r.bot && n.id === r.nested) ?? null : null))
    .map((r) => (r.kind === 'main' ? { ...r, level: 0 as const } : r));
}

/** Rows in tree order (2.3.0): projects and tasks on their own in the usual order, each project followed by its tasks;
 *  a project's task is at level 2. A task whose project is not among the rows stands on its own. */
export function inTreeOrder<T extends { pinned: boolean; updatedAt: number; name: string; level?: 0 | 1 | 2 }>(rows: readonly T[], sessionOf: (r: T) => NestedSession | null): T[] {
  const projectIds = new Set(rows.map(sessionOf).filter((n): n is NestedSession => !!n && sessionKind(n) === 'project').map((n) => n.id));
  const under = (r: T): string | null => {
    const n = sessionOf(r);
    return n && sessionKind(n) === 'task' && n.parent && projectIds.has(n.parent) ? n.parent : null;
  };
  const top = sessionOrder(rows.filter((r) => !under(r)));
  const out: T[] = [];
  for (const r of top) {
    out.push({ ...r, level: 1 });
    const n = sessionOf(r);
    if (n && sessionKind(n) === 'project') for (const t of sessionOrder(rows.filter((x) => under(x) === n.id))) out.push({ ...t, level: 2 });
  }
  return out;
}

/** Letters as they are typed and as they stand in a name, without case or accents. */
function fold(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** The rows whose name holds every word typed, in their order. An empty query keeps them all. */
export function filterRows<T extends { name: string }>(rows: readonly T[], query: string): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [...rows];
  return rows.filter((r) => {
    const name = fold(r.name);
    return words.every((w) => name.includes(w));
  });
}

/** Where the highlight goes on ↑ or ↓ in a list of `count` (it wraps), from `at` (-1: none yet). */
export function moveHighlight(at: number, count: number, step: 1 | -1): number {
  if (count <= 0) return -1;
  if (at < 0) return step === 1 ? 0 : count - 1;
  return (at + step + count) % count;
}

/** The nested sessions the Bots tab lists under a bot: its own, not archived, pinned first, then the most recent. */
export function listedNested(data: SessionStoreData, bot: string, touchedAt: (key: string) => number | null): NestedSession[] {
  return listedTree(data, bot, touchedAt).map((r) => r.n);
}

/** The Bots tab's rows under a bot in tree order (2.3.0): each project followed by its tasks (level 2). */
export function listedTree(data: SessionStoreData, bot: string, touchedAt: (key: string) => number | null): Array<{ n: NestedSession; level: 1 | 2 }> {
  const rows = data.nested
    .filter((n) => n.bot === bot && !n.group && !n.team && !isSessionArchived(data, nestedKey(n.bot, n.id)))
    .map((n) => {
      const key = nestedKey(n.bot, n.id);
      const t = touchedAt(key);
      const level = 1 as 0 | 1 | 2;
      return { n, name: n.name, pinned: isSessionPinned(data, key), updatedAt: Math.max(typeof t === 'number' && Number.isFinite(t) ? t : 0, n.createdAt), level };
    });
  return inTreeOrder(rows, (r) => r.n).map((r) => ({ n: r.n, level: r.level === 2 ? 2 : 1 }));
}

/** The archived sessions, the most recently archived first, for the Bots tab's "Archived" fold. */
export function archivedSessions(data: SessionStoreData): Array<{ session: NestedSession; key: string; archivedAt: number }> {
  const out: Array<{ session: NestedSession; key: string; archivedAt: number }> = [];
  for (const n of data.nested) {
    if (n.group) continue;
    const key = nestedKey(n.bot, n.id);
    const at = data.archived?.[key];
    if (typeof at === 'number') out.push({ session: n, key, archivedAt: at });
  }
  return out.sort((a, b) => b.archivedAt - a.archivedAt);
}

/** What a delete took away, so Undo puts it back as it was. */
export interface RemovedSession {
  session: NestedSession;
  index: number;
  pinned?: number;
  archived?: number;
  goal?: string;
}

/** Take a nested session out of the record with its pin, archive mark and goal. Null when it is not there (or is a main chat). */
export function removeSession(data: SessionStoreData, bot: string, id: string): RemovedSession | null {
  const index = data.nested.findIndex((n) => n.bot === bot && n.id === id && !n.group);
  if (index < 0) return null;
  const session = data.nested[index]!;
  const key = nestedKey(bot, id);
  const out: RemovedSession = { session, index };
  if (typeof data.pinned?.[key] === 'number') out.pinned = data.pinned[key];
  if (typeof data.archived?.[key] === 'number') out.archived = data.archived[key];
  if (typeof data.goals?.[key] === 'string') out.goal = data.goals[key];
  data.nested.splice(index, 1);
  if (data.pinned) delete data.pinned[key];
  if (data.archived) delete data.archived[key];
  if (data.goals) delete data.goals[key];
  if (data.goalsReached) delete data.goalsReached[key];
  return out;
}

/** Undo a delete: the session back at its place, with what it had. Nothing when a session of that id came meanwhile. */
export function restoreSession(data: SessionStoreData, r: RemovedSession): boolean {
  const { session } = r;
  if (data.nested.some((n) => n.bot === session.bot && n.id === session.id)) return false;
  data.nested.splice(Math.min(Math.max(r.index, 0), data.nested.length), 0, session);
  const key = nestedKey(session.bot, session.id);
  if (r.pinned !== undefined) (data.pinned ??= {})[key] = r.pinned;
  if (r.archived !== undefined) (data.archived ??= {})[key] = r.archived;
  if (r.goal !== undefined) (data.goals ??= {})[key] = r.goal;
  return true;
}

/**
 * The names whose day notes a deleted session may take to the trash: its name and its former names, less any name
 * another session of the same bot still uses (the notes are named by bot and session name, so two sessions of one
 * name share them; those stay).
 */
export function namesToTrash(gone: NestedSession, data: SessionStoreData): string[] {
  const kept = new Set<string>();
  for (const n of data.nested) {
    if (n.bot !== gone.bot || n.id === gone.id) continue;
    kept.add(n.name);
    for (const f of n.formerNames ?? []) kept.add(f);
  }
  return [...new Set([gone.name, ...(gone.formerNames ?? [])])].filter((name) => !kept.has(name));
}

/** A delete asks first only while the session runs (a turn, or a question waiting for the person). */
export function deleteNeedsConfirm(state: SessionState | null | undefined): boolean {
  return state === 'working' || state === 'needs-you';
}

/** The day notes of a nested session, by their names (`<day> <Bot> · <session> conversation.md`), from a list of paths. */
export function sessionNotePaths(paths: readonly string[], root: string, botName: string, session: string): string[] {
  const safe = (s: string): string => s.replace(/[\\/:*?"<>|#^[\]]/g, '-').replace(/\s+/g, ' ').trim();
  const tail = ` ${safe(botName)} · ${safe(session)} conversation.md`;
  const base = root.replace(/\/+$/, '');
  return paths.filter((p) => {
    if (!p.startsWith(`${base}/`)) return false;
    const name = p.slice(p.lastIndexOf('/') + 1);
    return /^\d{4}-\d{2}-\d{2} /.test(name) && name.endsWith(tail) && name.length === 10 + tail.length;
  });
}

export type SessionAction = 'open' | 'pin' | 'rename' | 'newtask' | 'place' | 'archive' | 'delete';

export interface SessionMenuItem {
  id: SessionAction;
  title: string;
  /** The key that runs it while the menu is open, shown quietly. */
  key: string;
  icon: string;
}

/**
 * The session menu (the reference: Open, Pin P, Rename R, Archive A, Delete D). A main chat offers Open and Pin;
 * an archived session offers Restore in Archive's place and no Pin. Delete is last, in the text colour.
 */
export function sessionMenu(o: { main: boolean; pinned: boolean; archived: boolean; closed?: boolean; project?: boolean }): SessionMenuItem[] {
  const items: SessionMenuItem[] = [{ id: 'open', title: 'Open', key: '↵', icon: 'message-square' }];
  // An archived session is off the lists, so a pin would mean nothing: restore it first.
  if (!o.archived) items.push({ id: 'pin', title: o.pinned ? 'Unpin' : 'Pin', key: 'P', icon: o.pinned ? 'pin-off' : 'pin' });
  if (o.main) return items;
  items.push({ id: 'rename', title: 'Rename', key: 'R', icon: 'pencil' });
  // An Agent Project starts its tasks from its own menu (2.3.0).
  if (o.project && !o.archived) items.push({ id: 'newtask', title: 'New task in this project', key: 'T', icon: 'circle-dashed' });
  // 2.3.0: make it an Agent Project, or an Agent Task under one of the bot's projects.
  if (!o.archived) items.push({ id: 'place', title: 'Move to a project…', key: 'M', icon: 'folder-tree' });
  items.push(
    // A task that reported done is closed: it reopens rather than restores.
    { id: 'archive', title: o.closed ? 'Reopen' : o.archived ? 'Restore' : 'Archive', key: 'A', icon: o.archived ? 'archive-restore' : 'archive' },
    { id: 'delete', title: 'Delete', key: 'D', icon: 'trash-2' },
  );
  return items;
}

/** The action a key runs in an open session menu, or null. */
export function menuActionOfKey(items: readonly SessionMenuItem[], key: string): SessionAction | null {
  if (key === 'Enter') return items.some((i) => i.id === 'open') ? 'open' : null;
  const k = key.length === 1 ? key.toUpperCase() : '';
  return items.find((i) => i.key === k)?.id ?? null;
}
