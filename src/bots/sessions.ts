/* NESTED SESSIONS AND GROUPS, as data (1.8.0-test.3).
 *
 * Feedback, 3 Dec 2026 (09 AI/Decisions.md): a bot is a profile (role, skills,
 * memory, journal, face, voice, model) and a session is a running conversation
 * that loads it. A bot's main chat is its first session. A NESTED SESSION sits
 * under it, always with a name that says what it narrows down to ("nested
 * sessions should always have a name so it's clear what it narrows down to"),
 * with its own conversation and its own SDK session, resumable for weeks, the
 * same bot and the same memory. A GROUP SESSION is several bots in
 * one conversation, each answering from its own note, memory, skills and
 * model; one leads; nothing is merged.
 *
 * The plugin's own record (nested-sessions.json beside bot-sessions.json) is
 * the only thing that makes a session exist: what a bot writes never does.
 * Everything here is pure, so it is tested without a window. */

import { slugify } from '../icor-kit/fresh';
import { GOAL_MAX } from './goal';

export interface NestedSession {
  /** Unique among the bot's sessions: a slug of its name. */
  id: string;
  /** The bot it belongs to (its folder's name). */
  bot: string;
  /** What it narrows down to. Required. */
  name: string;
  /** The runtime its SDK session belongs to, once it has one. */
  provider: string | null;
  /** Its SDK session, so it resumes; null until its first turn. */
  sessionId: string | null;
  createdAt: number;
  /** Who started it: the person, or the bot through its start_nested_session tool. */
  startedBy: 'person' | 'bot';
  /** A group's member session: listed under the group, not under the bot. */
  group?: string;
  /** Names it had before a rename (1.8.0-test.24): its older day notes carry them, so a delete finds them too. */
  formerNames?: string[];
  /** Still "New session" (1.8.0-test.27): it takes its name from the person's first message, then this goes. */
  autoName?: boolean;
  /* AGENT PROJECTS AND TASKS (2.3.0; Tom, 11 Dec 2026, "08 Workbench/2026-12-11 Agent Projects and Teams"). A bot's
     nested sessions are Agent Projects (an area of work, weeks) and Agent Tasks (one piece of work with an end) under
     them, at most three levels: the main chat, a project, a task. A session from before 2.3.0 is a project. */
  /** What it is; absent: a project. */
  kind?: SessionKind;
  /** A task's project (its id, the same bot); absent: under the main chat (a project, or a small task on its own). */
  parent?: string;
  /** An Agent Team's project or task (the team's id): listed under the team, its bot is its owner (2.3.0, round 3). */
  team?: string;
  /** The My Life project it serves, as a vault path (an Agent Project only). */
  serves?: string;
  /** The message that handed it its work (a task started by a bot): its completion report closes the task. */
  handover?: string;
  /** When a task reported done and closed (it is archived then; it can be reopened). */
  closedAt?: number;
}

/** An Agent Project or an Agent Task (2.3.0). */
export type SessionKind = 'project' | 'task';

/** Something a project holds for its tasks (2.3.0): a version number, a test vault. One task holds it at a time. */
export interface Claim {
  /** What is held, as its tasks name it ("ICOR Agents 2.3.1", "the Demo vault"). */
  name: string;
  /** The session key holding it. */
  holder: string;
  /** What it is held for, in the holder's words. */
  note: string;
  at: number;
}

export interface Group {
  id: string;
  name: string;
  /** Its bots, the lead first. */
  bots: string[];
  /** The bot that answers first and sums up. */
  lead: string;
  createdAt: number;
  /** Still "New group" (1.8.0-test.27): it takes its name from the person's first message, then this goes. */
  autoName?: boolean;
}

export interface SessionStoreData {
  nested: NestedSession[];
  groups: Group[];
  /** Each session's goal (1.8.0-test.3, `/goal`), by its key: the bot, `<bot>#<session>`, or `group:<id>`. */
  goals?: Record<string, string>;
  /** The last goal each session reached (2.0.7), for `/goal` alone once it cleared itself, as Claude Code shows it. */
  goalsReached?: Record<string, { goal: string; why: string; at: number }>;
  /** Pinned sessions (1.8.0-test.24, ICOR-73), by key, with when they were pinned: they sort first. */
  pinned?: Record<string, number>;
  /** Archived nested sessions (1.8.0-test.24), by key, with when: off the lists, restorable from the Bots tab. */
  archived?: Record<string, number>;
  /** What each project holds for its tasks (2.3.0), by the project's key. */
  claims?: Record<string, Claim[]>;
}

/* /goal (2.0.7): its command, its end line and its loop live in goal.ts; re-exported here, where they were. */
export { GOAL_MAX, goalCommand, goalStartMessage } from './goal';

/** What the bot's set_session_goal tool does with what it was given: a new goal, a clear, or a refusal in words. */
export function goalFromTool(args: { goal?: string | null; clear?: boolean | null }): { goal: string | null } | { refuse: string } {
  if (args.clear === true) return { goal: null };
  const goal = (args.goal ?? '').replace(/[ \t]+/g, ' ').trim();
  if (!goal) return { refuse: 'Nothing changed: give the new goal in goal, or clear: true to clear it.' };
  return { goal: goal.slice(0, GOAL_MAX) };
}

/** A nested session's key wherever a bot's key is used (a tab, the face's activity, unread counts): `<bot>#<id>`. */
export function nestedKey(bot: string, id: string): string {
  return `${bot}#${id}`;
}

/** A group's key: `group:<id>`. */
export function groupKey(id: string): string {
  return `group:${id}`;
}

/** A key back to its parts: a bot, a nested session of a bot, or a group. */
export function parseKey(key: string): { bot: string | null; nested: string | null; group: string | null } {
  if (key.startsWith('group:')) return { bot: null, nested: null, group: key.slice(6) };
  const i = key.indexOf('#');
  return i === -1 ? { bot: key, nested: null, group: null } : { bot: key.slice(0, i), nested: key.slice(i + 1), group: null };
}

/** A session's name, tidied; null when it cannot be one (empty, too long, or only marks). */
export function sessionName(raw: string): string | null {
  const name = raw.replace(/\s+/g, ' ').trim().replace(/^["'“”]+|["'“”]+$/g, '').trim();
  if (!name || name.length > 80 || !/[\p{L}\p{N}]/u.test(name)) return null;
  return name;
}

/* NO DIALOG FIRST (1.8.0-test.27, ICOR-77): a session and a group start at once under a temporary name and take their
   name from the person's first message. */
export const NEW_SESSION_NAME = 'New session';
export const NEW_GROUP_NAME = 'New team';

/** `base`, else `base 2`, `base 3`… among the names taken (case does not count). */
export function uniqueName(base: string, taken: readonly string[]): string {
  const lower = new Set(taken.map((t) => t.toLowerCase()));
  if (!lower.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!lower.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

/** Whether a word is one a name never ends on ("about", "the", "mit"): the kit's slug drops it at the end. */
const smallWord = (word: string): boolean => {
  const slug = slugify(word);
  return !!slug && slugify(`x ${word}`) === 'x';
};

/**
 * A session's name from the person's first message (1.8.0-test.27): its first words as they were written, at most six
 * and 60 letters, cut on a word boundary and never ending on a small word, as the kit's slug is cut (kit/fresh.ts), but
 * readable: "Plan the launch of the new course" → "Plan the launch of the new". Links show their text, a leading
 * slash command its words. Null when nothing readable is left (the session keeps its name).
 */
export function sessionNameFromMessage(text: string, maxWords = 6, maxLength = 60): string | null {
  const line = String(text ?? '').split('\n').map((l) => l.trim()).find((l) => /[\p{L}\p{N}]/u.test(l)) ?? '';
  const plain = line
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, (_m, t: string) => t.split('/').pop()!.replace(/\.md$/, ''))
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\//, '')
    .replace(/[*_`#>]+/g, ' ');
  const words = plain.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}@]+|[^\p{L}\p{N}]+$/gu, '')).filter((w) => /[\p{L}\p{N}]/u.test(w));
  const out: string[] = [];
  for (const w of words) {
    if (out.length >= maxWords) break;
    if (!out.length && w.length > maxLength) { out.push(w.slice(0, maxLength)); break; }
    if (out.length && out.join(' ').length + 1 + w.length > maxLength) break;
    out.push(w);
  }
  while (out.length > 1 && smallWord(out[out.length - 1]!)) out.pop();
  if (!out.length) return null;
  const name = out.join(' ');
  return sessionName(name.charAt(0).toUpperCase() + name.slice(1));
}

/**
 * The name other Claude sessions on this computer list a bot's session by (1.8.0-test.13, ICOR-37): "<Bot> · <session>"
 * for a nested session or a group room, "<Bot> · Main" for its main chat. One line, at most 100 characters.
 */
export function peerSessionName(botName: string, session: string | null): string {
  const clean = (t: string): string => [...t].map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch)).join('').replace(/\s+/g, ' ').trim();
  const name = `${clean(botName) || 'Bot'} · ${clean(session ?? '') || 'Main'}`;
  return name.length > 100 ? `${name.slice(0, 99).trimEnd()}…` : name;
}

/** A slug for an id: letters, digits and hyphens, unique among `taken`. */
export function sessionId(name: string, taken: readonly string[]): string {
  const base = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'session';
  let id = base;
  for (let i = 2; taken.includes(id); i++) id = `${base}-${i}`;
  return id;
}

/** A name as it may stand in a file name. */
function safe(s: string): string {
  return s.replace(/[\\/:*?"<>|#^[\]]/g, '-').replace(/\s+/g, ' ').trim();
}

/** A nested session's note for a day: `YYYY/MM/YYYY-MM-DD <Bot> · <session> conversation.md`. */
export function nestedNotePath(root: string, botName: string, session: string, day: string): string {
  const [y, m] = day.split('-');
  return `${root}/${y}/${m}/${day} ${safe(botName)} · ${safe(session)} conversation.md`;
}

/**
 * A conversation note's session key from its name (1.8.0-test.22, ICOR-72), for when the session last changed:
 * `<day> <Bot> conversation` is the bot's main chat, `<day> <Bot> · <session> conversation` a nested session,
 * `<day> Group · <group> conversation` a room. Names are compared as they stand in a file name. Null for any other note.
 */
export function sessionKeyOfNote(basename: string, data: SessionStoreData, bots: ReadonlyArray<{ id: string; name: string }>): string | null {
  const m = /^\d{4}-\d{2}-\d{2} (.+) conversation$/.exec(basename);
  if (!m) return null;
  const rest = m[1]!;
  if (rest.startsWith('Group · ')) {
    const name = rest.slice(8);
    const g = data.groups.find((x) => safe(x.name) === name);
    return g ? groupKey(g.id) : null;
  }
  const at = rest.indexOf(' · ');
  const botName = at === -1 ? rest : rest.slice(0, at);
  const bot = bots.find((b) => safe(b.name) === botName);
  if (!bot) return null;
  if (at === -1) return bot.id;
  const session = rest.slice(at + 3);
  const n = data.nested.find((x) => x.bot === bot.id && safe(x.name) === session);
  return n ? nestedKey(bot.id, n.id) : null;
}

/** A group's note for a day: `YYYY/MM/YYYY-MM-DD Group · <group> conversation.md`. */
export function groupNotePath(root: string, group: string, day: string): string {
  const [y, m] = day.split('-');
  return `${root}/${y}/${m}/${day} Group · ${safe(group)} conversation.md`;
}

/**
 * The frontmatter of a nested session's or a group's note, within the
 * `conversation` type: `bot` as always (a nested session's bot; a group's
 * lead), `session` its name, `parent` the conversation it was started from
 * when that note exists, `bots` a group's members.
 */
export function sessionNoteHead(h: { day: string; provider: string; botLink: string; session: string; parentLink?: string | null; botLinks?: readonly string[]; kind?: SessionKind | 'team'; projectLink?: string | null }): string {
  const lines = ['---', 'type: conversation', `date: ${h.day}`, `bot: ${JSON.stringify(h.botLink)}`];
  if (h.botLinks?.length) lines.push(`bots: [${h.botLinks.map((b) => JSON.stringify(b)).join(', ')}]`);
  lines.push(`session: ${JSON.stringify(h.session)}`);
  // 2.3.0: what the conversation is (an Agent Project, an Agent Task, an Agent Team) and the person's project it serves.
  if (h.kind) lines.push(`kind: ${h.kind}`);
  if (h.parentLink) lines.push(`parent: ${JSON.stringify(h.parentLink)}`);
  if (h.projectLink) lines.push(`project: ${JSON.stringify(h.projectLink)}`);
  lines.push(`provider: ${h.provider}`, `created: ${h.day}`, '---', '');
  return lines.join('\n');
}

/** A record read from disk, kept only where it is whole. */
export function readStore(raw: unknown): SessionStoreData {
  const out: SessionStoreData = { nested: [], groups: [], goals: {} };
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as { nested?: unknown; groups?: unknown; goals?: unknown; goalsReached?: unknown; pinned?: unknown; archived?: unknown };
  if (r.goals && typeof r.goals === 'object') for (const [k, v] of Object.entries(r.goals as Record<string, unknown>)) if (typeof v === 'string' && v.trim()) out.goals![k] = v;
  if (r.goalsReached && typeof r.goalsReached === 'object') {
    for (const [k, v] of Object.entries(r.goalsReached as Record<string, unknown>)) {
      const g = v as { goal?: unknown; why?: unknown; at?: unknown } | null;
      if (g && typeof g.goal === 'string' && g.goal.trim()) (out.goalsReached ??= {})[k] = { goal: g.goal, why: typeof g.why === 'string' ? g.why : '', at: typeof g.at === 'number' ? g.at : 0 };
    }
  }
  for (const field of ['pinned', 'archived'] as const) {
    const map = r[field];
    if (!map || typeof map !== 'object') continue;
    for (const [k, v] of Object.entries(map as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v)) (out[field] ??= {})[k] = v;
  }
  for (const n of Array.isArray(r.nested) ? r.nested : []) {
    const s = n as Partial<NestedSession>;
    if (typeof s?.id !== 'string' || typeof s.bot !== 'string' || typeof s.name !== 'string') continue;
    out.nested.push({
      id: s.id, bot: s.bot, name: s.name,
      provider: typeof s.provider === 'string' ? s.provider : null,
      sessionId: typeof s.sessionId === 'string' ? s.sessionId : null,
      createdAt: typeof s.createdAt === 'number' ? s.createdAt : 0,
      startedBy: s.startedBy === 'bot' ? 'bot' : 'person',
      ...(typeof s.group === 'string' ? { group: s.group } : {}),
      ...(Array.isArray(s.formerNames) ? { formerNames: s.formerNames.filter((x): x is string => typeof x === 'string') } : {}),
      ...(s.autoName === true ? { autoName: true } : {}),
      ...(s.kind === 'task' || s.kind === 'project' ? { kind: s.kind } : {}),
      ...(typeof s.parent === 'string' && s.parent ? { parent: s.parent } : {}),
      ...(typeof s.team === 'string' && s.team ? { team: s.team } : {}),
      ...(typeof s.serves === 'string' && s.serves ? { serves: s.serves } : {}),
      ...(typeof s.handover === 'string' && s.handover ? { handover: s.handover } : {}),
      ...(typeof s.closedAt === 'number' && Number.isFinite(s.closedAt) ? { closedAt: s.closedAt } : {}),
    });
  }
  const rawClaims = (raw as { claims?: unknown }).claims;
  if (rawClaims && typeof rawClaims === 'object') {
    for (const [k, list] of Object.entries(rawClaims as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      const kept = list.filter((c): c is Claim => !!c && typeof (c as Claim).name === 'string' && typeof (c as Claim).holder === 'string')
        .map((c) => ({ name: c.name, holder: c.holder, note: typeof c.note === 'string' ? c.note : '', at: typeof c.at === 'number' ? c.at : 0 }));
      if (kept.length) (out.claims ??= {})[k] = kept;
    }
  }
  for (const g of Array.isArray(r.groups) ? r.groups : []) {
    const group = g as Partial<Group>;
    if (typeof group?.id !== 'string' || typeof group.name !== 'string' || !Array.isArray(group.bots)) continue;
    const bots = group.bots.filter((b): b is string => typeof b === 'string');
    // A room opens at once with one bot (1.8.0-test.27); the others are added from its head.
    if (bots.length < 1) continue;
    out.groups.push({
      id: group.id, name: group.name, bots, lead: typeof group.lead === 'string' && bots.includes(group.lead) ? group.lead : bots[0]!, createdAt: typeof group.createdAt === 'number' ? group.createdAt : 0,
      ...(group.autoName === true ? { autoName: true } : {}),
    });
  }
  return out;
}

/** The nested sessions shown under a bot: its own (not a group's member sessions), the newest first. */
export function nestedUnder(data: SessionStoreData, bot: string): NestedSession[] {
  return data.nested.filter((n) => n.bot === bot && !n.group && !n.team).sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * The last thing the PERSON said in a conversation note, for the line under
 * a bot in the sidebar (1.8.0-test.3). It was the bot's own last line, so a
 * bot that claimed "The nested session is running" had the claim printed
 * under its face as if it were a fact. The plugin says what it knows (working,
 * needs you, how many sessions); the rest is your own last words.
 */
export function lastPersonLine(noteText: string): string {
  const body = noteText.replace(/^---[\s\S]*?\n---\s*\n/, '');
  const lines = body.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!/^\*\*You\*\*( · \d{1,2}:\d{2})?\s*$/.test(lines[i]!.trim())) continue;
    for (let j = i + 1; j < lines.length; j++) {
      const t = lines[j]!.trim();
      if (!t) continue;
      if (/^\*\*[^*]+\*\*( · \d{1,2}:\d{2})?$/.test(t)) break;
      return t.replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, '$2').replace(/[*_`#>[\]]/g, '').replace(/^🎙\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 160);
    }
  }
  return '';
}

/** Whether an answer says a helper (subagent) ran, started or reported something. */
export function claimsHelper(text: string): boolean {
  return /\b(helper|sub-?agent)s?\b[^.\n]{0,80}\b(ran|run|started|running|launched|named|found|said|says|confirmed|returned|counted|answered|reported|listed)\b/i.test(text)
    || /\b(started|launched|ran|spawned)\s+(a\s+|the\s+)?(helper|sub-?agent)\b/i.test(text);
}

/* WHAT THE PLUGIN ADDS FOR THE AI, NEVER SHOWN AS THE PERSON'S WORDS (1.8.0-test.5): the conversation handed to a new
   AI app after a switch, a goal set with /goal. Wrapped when sent, stripped when a session is read back. */
const HIDDEN_OPEN = '<icor-context>';
const HIDDEN_CLOSE = '</icor-context>';

export function wrapHidden(text: string): string {
  return `${HIDDEN_OPEN}\n${text}\n${HIDDEN_CLOSE}`;
}

/** The app a message's hand-over says the conversation moved to, or null when it carries none. */
export function switchedFrom(text: string): string | null {
  const m = /^(?:<icor-context>\s*)?This conversation ran on [^\n]+? until now and continues here on ([^.\n]+)\./.exec(text);
  return m?.[1] ? m[1].trim() : null;
}

/**
 * What was said before a switch of the AI, read back from the hand-over a message carried, so a replay shows the
 * whole conversation and not only the new app's half (1.8.0-test.5). An older hand-over that carried an earlier one
 * is unfolded too. `bot` is the bot's name as the hand-over wrote it.
 */
export function handoverTurns(text: string, bot: string): Array<{ role: 'user' | 'assistant'; text: string }> {
  const body = text.replace(/^<icor-context>\s*/, '');
  if (!/^This conversation ran on [^\n]+ until now and continues here on /.test(body)) return [];
  const start = body.indexOf('\n---\n');
  if (start < 0) return [];
  let inner = body.slice(start + 5);
  const close = inner.lastIndexOf('\n---');
  if (close >= 0) inner = inner.slice(0, close);
  inner = inner.replace(/^\(the earlier part is left out\)\n\n/, '');
  const name = bot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = inner.split(new RegExp(`\\n\\n(?=(?:You|${name}|The assistant): )`));
  const out: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  for (const part of parts) {
    const m = new RegExp(`^(You|${name}|The assistant): ([\\s\\S]*)$`).exec(part.trim());
    if (!m?.[1] || m[2] === undefined) continue;
    const said = m[2].trim();
    if (m[1] === 'You' && /^This conversation ran on /.test(said)) {
      out.push(...handoverTurns(said, bot));
      continue;
    }
    // An older hand-over inside this one ends in a rule line, and the person's question after it is a turn of its own.
    const [before, ...after] = said.replace(/\n---\s*$/, '').split(/\n---\n+/);
    const clean = (before ?? '').trim();
    if (clean) out.push({ role: m[1] === 'You' ? 'user' : 'assistant', text: clean });
    const asked = after.join('\n---\n').trim();
    if (asked) out.push({ role: 'user', text: asked });
  }
  return out;
}

/** A group's note, read back as who said what ("You" or a bot's id), so a reopened group shows its talk (1.8.0-test.5). */
export function parseGroupNote(text: string): Array<{ who: string; text: string }> {
  const body = text.replace(/^---[\s\S]*?\n---\s*\n/, '');
  const head = /^\*\*(You|\[\[([^\]|]+)(?:\|[^\]]+)?\]\])\*\* · \d{1,2}:\d{2}\s*$/gm;
  const marks: Array<{ who: string; start: number; end: number }> = [];
  for (let m = head.exec(body); m; m = head.exec(body)) marks.push({ who: m[2] ?? 'You', start: m.index, end: m.index + m[0].length });
  return marks.map((mk, i) => ({ who: mk.who, text: body.slice(mk.end, marks[i + 1]?.start ?? body.length).trim() })).filter((t) => t.text);
}

export function stripHidden(text: string): string {
  return text
    .replace(/<icor-context>[\s\S]*?<\/icor-context>\s*/g, '')
    // As test.3 sent them, before they were wrapped.
    // A hand-over from before 1.8.0-test.5 (not wrapped): the person's own words follow its last rule line.
    .replace(/^This conversation ran on [^\n]+ until now and continues here on [\s\S]*\n---\n+/, '')
    .replace(/^\(The person (set|cleared) the goal of this session[^)]*\)\n+/, '')
    .replace(/^\s+/, '');
}

/** The bots the add field offers for what was typed: names that start with it first, then names that hold it; five at most. */
export function groupSuggest<T extends { name: string }>(bots: readonly T[], query: string, max = 5): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const starts = bots.filter((b) => b.name.toLowerCase().startsWith(q));
  const holds = bots.filter((b) => !b.name.toLowerCase().startsWith(q) && b.name.toLowerCase().includes(q));
  return [...starts, ...holds].slice(0, max);
}
