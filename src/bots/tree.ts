/* AGENT PROJECTS, AGENT TASKS AND AGENT TEAMS (2.3.0), as data. Tom, 11 Dec 2026 ("08 Workbench/2026-12-11 Agent
 * Projects and Teams/proposal - Agent Projects and Teams.md"):
 *
 *   the main chat (the bot itself)  →  Agent Projects (an area of work, weeks)  →  Agent Tasks (one piece of work)
 *
 * At most three levels; a small task may sit right under the main chat. An Agent Team (a room of several bots) has the
 * same shape: its projects and tasks each have one owner bot. Who may message whom follows the tree:
 *   - between bots, main chat to main chat. A project or task reaches another bot's main chat (its own main chat gets a
 *     folded note of it), and only a main chat reaches into another bot's projects and tasks, which the plugin delivers
 *     there while that bot's main chat gets a folded note: no turn is spent passing a message on;
 *   - within a bot, the main chat reaches all its sessions; a project its own tasks and the main chat; a task its
 *     project and the main chat. Two tasks talk through their project, which holds what they share (claims).
 *
 * No Obsidian import: bundled into the pure test surface. */

import type { Claim, Group, NestedSession, SessionKind } from './sessions';
import { groupKey, nestedKey } from './sessions';

/** What a session is; a session from before 2.3.0 is a project. */
export function sessionKind(n: Pick<NestedSession, 'kind'>): SessionKind {
  return n.kind === 'task' ? 'task' : 'project';
}

/** The words for a kind, as the person reads them everywhere. */
export function kindLabel(kind: SessionKind | 'main' | 'team'): string {
  return kind === 'task' ? 'Agent Task' : kind === 'project' ? 'Agent Project' : kind === 'team' ? 'Agent Team' : 'Main chat';
}

/** A bot's own sessions (not a room's member sessions, not a team's), open or closed. */
function own(nested: readonly NestedSession[], bot: string): NestedSession[] {
  return nested.filter((n) => n.bot === bot && !n.group && !n.team);
}

export interface TreeProject { session: NestedSession; tasks: NestedSession[]; }
/** A bot's tree: its projects with their tasks, and the tasks right under its main chat. Archived ones left out. */
export interface BotTree { projects: TreeProject[]; loose: NestedSession[]; }

/** The tree under a bot's main chat, or under a team (its projects and tasks, whatever their owner bot). Sessions in
 *  `hidden` (archived or closed) are left out; a task whose project is hidden or gone counts as loose. Newest first. */
export function treeOf(nested: readonly NestedSession[], owner: { bot: string } | { team: string }, hidden: (n: NestedSession) => boolean = () => false): BotTree {
  const pool = ('team' in owner ? nested.filter((n) => n.team === owner.team) : own(nested, owner.bot)).filter((n) => !hidden(n));
  const byNew = (a: NestedSession, b: NestedSession): number => b.createdAt - a.createdAt;
  const projects = pool.filter((n) => sessionKind(n) === 'project').sort(byNew);
  // The pool is one bot's own sessions or one team's, so a parent id is enough to place a task.
  const ids = new Set(projects.map((p) => p.id));
  const tasks = pool.filter((n) => sessionKind(n) === 'task').sort(byNew);
  return {
    projects: projects.map((p) => ({ session: p, tasks: tasks.filter((t) => t.parent === p.id) })),
    loose: tasks.filter((t) => !t.parent || !ids.has(t.parent)),
  };
}

/** A session's project (its parent), when it is a task with one that still exists. */
export function projectOf(nested: readonly NestedSession[], n: NestedSession): NestedSession | null {
  if (sessionKind(n) !== 'task' || !n.parent) return null;
  return nested.find((p) => p.id === n.parent && (n.team ? p.team === n.team : p.bot === n.bot && !p.team) && sessionKind(p) === 'project') ?? null;
}

/** Whether a session may become this kind under this parent; a sentence why not, else null. */
export function placementProblem(nested: readonly NestedSession[], n: NestedSession, kind: SessionKind, parent: string | null): string | null {
  if (kind === 'project') {
    if (parent) return 'An Agent Project sits right under the main chat; only a task has a project above it.';
    return null;
  }
  if (nested.some((t) => sessionKind(t) === 'task' && t.parent === n.id && (n.team ? t.team === n.team : t.bot === n.bot && !t.team)))
    return `"${n.name}" has tasks of its own, so it stays an Agent Project. Move its tasks first.`;
  if (!parent) return null;
  if (parent === n.id) return 'A task cannot be its own project.';
  const p = nested.find((x) => x.id === parent && (n.team ? x.team === n.team : x.bot === n.bot && !x.team));
  if (!p) return n.team ? 'That project is not in this team.' : 'That project is not one of this bot\'s projects.';
  if (sessionKind(p) !== 'project') return `"${p.name}" is a task; a task can only sit under an Agent Project.`;
  return null;
}

/** Where a new session goes, from what a bot asked for and where it asks from (start_agent_project / start_agent_task):
 *  a project always under the main chat; a task under the given project, else under the asking project, else under the
 *  asking task's project, else under the main chat. */
export function placeNew(nested: readonly NestedSession[], bot: string, kind: SessionKind, from: NestedSession | null, project: string | null): { parent: string | null } | { refuse: string } {
  if (kind === 'project') return { parent: null };
  if (project) {
    const norm = (s: string): string => s.trim().toLowerCase();
    const p = own(nested, bot).find((x) => sessionKind(x) === 'project' && (norm(x.id) === norm(project) || norm(x.name) === norm(project)));
    if (!p) return { refuse: `There is no Agent Project called "${project}". The projects are: ${own(nested, bot).filter((x) => sessionKind(x) === 'project').map((x) => `"${x.name}"`).join(', ') || 'none yet'}.` };
    return { parent: p.id };
  }
  if (from && sessionKind(from) === 'project') return { parent: from.id };
  if (from && sessionKind(from) === 'task' && from.parent) return { parent: from.parent };
  return { parent: null };
}

/* ---------------------------------------------------------------- routing */

/** A side of a message: a bot's main chat (`session` null), one of its sessions, or a team's room (`team`). */
export interface Spot { bot: string; session: string | null; team?: string }

/** A team's room as a party of a message: its key stands where a bot's id would. */
export const TEAM_PREFIX = 'team:';
export function teamParty(team: string): Spot { return { bot: `${TEAM_PREFIX}${team}`, session: null }; }
export function teamOfParty(p: { bot: string }): string | null { return p.bot.startsWith(TEAM_PREFIX) ? p.bot.slice(TEAM_PREFIX.length) : null; }

export interface Route {
  /** Who it goes to. */
  to: Spot;
  /** Main chats that get a folded note of it, without a turn (the sender's own, when it is not the main chat; the
   *  receiver's, when it goes into one of that bot's sessions). */
  notes: Spot[];
}

/** Whether a message may go from one place to another, and the main chats that see it pass. A refusal says what to do. */
export function routeMessage(nested: readonly NestedSession[], from: Spot, to: Spot, names: { bot: (id: string) => string; session: (n: NestedSession) => string }): Route | { refuse: string } {
  const find = (s: Spot): NestedSession | null => (s.session ? nested.find((n) => n.bot === s.bot && n.id === s.session) ?? null : null);
  const src = find(from);
  const dst = find(to);
  const fromTeam = teamOfParty(from) ?? src?.team ?? null;
  const toTeam = teamOfParty(to) ?? dst?.team ?? null;
  // A team's own family: the room, its projects and tasks.
  if (fromTeam || toTeam) {
    if (fromTeam && toTeam && fromTeam === toTeam) return familyRoute(nested, src, dst, from, to, names);
    // Out of a team, or into one: only the room speaks for it, and only the room is spoken to.
    if (toTeam && dst) return { refuse: `Only the team's own chat reaches its projects and tasks. Message the team "${names.bot(`${TEAM_PREFIX}${toTeam}`)}" instead.` };
    if (fromTeam && src) return { refuse: 'A team\'s project or task talks to its team\'s chat only; the team\'s chat speaks to other bots.' };
    return { to, notes: [] };
  }
  if (from.bot === to.bot) return familyRoute(nested, src, dst, from, to, names);
  // Between bots.
  const notes: Spot[] = [];
  if (src) notes.push({ bot: from.bot, session: null });
  if (dst) {
    if (src) return { refuse: `Only a main chat reaches into another bot's projects and tasks. Message ${names.bot(to.bot)} (its main chat), or ask your main chat to.` };
    notes.push({ bot: to.bot, session: null });
  }
  return { to, notes };
}

/** Within one bot (or one team): the main chat reaches everything; a project its tasks and the main chat; a task its
 *  project and the main chat. */
function familyRoute(nested: readonly NestedSession[], src: NestedSession | null, dst: NestedSession | null, _from: Spot, to: Spot, names: { bot: (id: string) => string; session: (n: NestedSession) => string }): Route | { refuse: string } {
  if (!src || !dst) return { to, notes: [] };
  if (dst.id === src.parent || src.id === dst.parent) return { to, notes: [] };
  const proj = projectOf(nested, src);
  const main = src.team ? 'your team\'s chat' : 'your main chat';
  if (sessionKind(src) === 'task')
    return { refuse: proj ? `A task talks to its project and to ${main}. Ask "${names.session(proj)}" to pass it on.` : `A task talks to ${main} only. Ask it to pass it on.` };
  return { refuse: `A project talks to its own tasks and to ${main}. "${names.session(dst)}" belongs elsewhere: ask ${main} to pass it on.` };
}

/** Where a session reports by default (a done report with no thread to answer): a task to its project, else to its
 *  main chat (or its team's room); a project to its main chat. */
export function parentSpot(nested: readonly NestedSession[], n: NestedSession): Spot {
  const p = projectOf(nested, n);
  if (p) return { bot: p.bot, session: p.id };
  return n.team ? teamParty(n.team) : { bot: n.bot, session: null };
}

/** The session key of a spot. */
export function spotKey(s: Spot): string {
  const team = teamOfParty(s);
  if (team) return groupKey(team);
  return s.session ? nestedKey(s.bot, s.session) : s.bot;
}

/* ----------------------------------------------------------------- claims */

/** The project whose claims a session uses: a project its own, a task its project's; null for a main chat or a loose task. */
export function claimScope(nested: readonly NestedSession[], n: NestedSession | null): NestedSession | null {
  if (!n) return null;
  return sessionKind(n) === 'project' ? n : projectOf(nested, n);
}

/** Claim something in a project: held by someone else is refused, by the asker refreshed. */
export function claim(list: readonly Claim[], c: Claim, holderName: (key: string) => string): { claims: Claim[] } | { refuse: string } {
  const norm = (s: string): string => s.trim().toLowerCase();
  const held = list.find((x) => norm(x.name) === norm(c.name));
  if (held && held.holder !== c.holder) return { refuse: `"${held.name}" is held by ${holderName(held.holder)}${held.note ? ` (${held.note})` : ''}. Ask it, or your project, before you use it.` };
  return { claims: [...list.filter((x) => norm(x.name) !== norm(c.name)), { ...c, name: c.name.trim() }] };
}

/** Let go of a claim; only its holder can. */
export function release(list: readonly Claim[], name: string, holder: string): { claims: Claim[] } | { refuse: string } {
  const norm = (s: string): string => s.trim().toLowerCase();
  const held = list.find((x) => norm(x.name) === norm(name));
  if (!held) return { claims: [...list] };
  if (held.holder !== holder) return { refuse: `"${held.name}" is held by another session; only its holder lets it go.` };
  return { claims: list.filter((x) => x !== held) };
}

/** Everything a session holds, for letting go when a task closes. */
export function releaseAll(list: readonly Claim[], holder: string): Claim[] {
  return list.filter((x) => x.holder !== holder);
}

/* ------------------------------------------------------- sorting old ones */

/** A first guess for a session made before 2.3.0, for the person to confirm: a name that narrows a project down
 *  ("ICOR Agents: comment threads", "X · Y") is a task under the project whose name it starts with, if one exists. */
export function guessPlace(nested: readonly NestedSession[], n: NestedSession): { kind: SessionKind; parent: string | null } {
  const head = /^(.+?)(?::| · | - )\s*.+$/.exec(n.name)?.[1]?.trim().toLowerCase() ?? null;
  if (!head) return { kind: sessionKind(n), parent: n.parent ?? null };
  const pool = own(nested, n.bot).filter((p) => p.id !== n.id && sessionKind(p) === 'project' && !p.parent);
  const p = pool.find((x) => x.name.toLowerCase().startsWith(head) || head.startsWith(x.name.toLowerCase()));
  return p ? { kind: 'task', parent: p.id } : { kind: 'task', parent: null };
}

/** A team's members in order, the lead first; the owner a team project or task may have. */
export function teamOwners(g: Group): string[] {
  return [g.lead, ...g.bots.filter((b) => b !== g.lead)];
}
