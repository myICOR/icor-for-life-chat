/* What a bot adds to a conversation, on top of the vault's own instructions
 * (AGENTS.md, AboutMe.md, the skills, which every engine already reads). The
 * words come from the bot's own files: its role (the body of its note,
 * `<Name>.md`) and its memory (`<Name> memory.md`). The plugin adds only the
 * frame: who the bot is, where its files are, how it keeps them, and that
 * names are written as links. Pure. */

import type { Bot } from './format';
import { isTemporaryBotName } from './format';
import { GOAL_CONTINUE_CAP, GOAL_END_LINE_RULE } from './goal';

/** How much of a bot's memory and recent conversation travels with every message. */
export const MEMORY_CAP = 8000;
export const RECENT_CAP = 6000;
// A skill is an address. Its current instructions are read only when the task needs it.
export const SKILL_CAP = 8000;
export const SKILLS_CAP = 24000;

export function memoryExcerpt(text: string): string {
  if (text.length <= MEMORY_CAP) return text;
  const rules = text.split('\n').filter((s) => /\b(always|never|must|do not|immer|nie)\b/i.test(s)).join('\n');
  const tail = text.slice(-Math.max(1500, MEMORY_CAP - Math.min(6400, rules.length)));
  return `${rules.slice(0, 6400)}\n[Memory shortened. Read the original before relying on older facts or instructions.]\n${tail}`;
}

export interface BotContext {
  bot: Bot;
  memory: string;
  /** The last lines of the bot's conversation notes, when the working session could not be resumed. */
  recent: string;
  /** Every other bot, for the lead's roster. */
  others: readonly Bot[];
  /** Where the conversations are, vault-relative. */
  conversations: string;
  /** The vault skills assigned to it (its `skills` property), as paths for on-demand reads. */
  skills?: ReadonlyArray<{ name: string; path: string; text?: string }>;
  desktop?: boolean;
  /** This chat is a nested session of the bot (its name), or a group's member session (the group's name). Null: the bot's main chat. */
  session?: { name: string; group: string | null } | null;
  /** The start_nested_session tool exists in this chat. */
  canStartSessions?: boolean;
  /** The bot's nested sessions as the plugin's record lists them. */
  nestedSessions?: readonly string[];
  /** This chat can start helpers (subagents): Claude Code's Agent tool. Codex and the own-key engine cannot. */
  canStartHelpers?: boolean;
  /** The message_bot tool exists in this chat (1.8.0-test.10): every bot's chat but a group's, on Claude Code and Codex. */
  canMessageBots?: boolean;
  /** Each bot's nested sessions by the bot's id (group sessions left out), for whom message_bot can reach. */
  sessionsByBot?: Readonly<Record<string, readonly string[]>>;
  /** AGENT PROJECTS AND TASKS (2.3.0): what this chat is, when it is one of the bot's sessions. */
  place?: { kind: 'project' | 'task'; project: string | null; serves: string | null; tasks?: readonly string[]; team?: string | null } | null;
  /** The bot's own tree in words: each project with its tasks, and its tasks on their own (2.3.0). */
  tree?: { projects: ReadonlyArray<{ name: string; tasks: readonly string[] }>; loose: readonly string[] };
  /** The start_agent_project and start_agent_task tools exist in this chat (2.3.0). */
  canStartAgentSessions?: boolean;
  /** This bot leads an Agent Team and speaks for it here (2.3.0, round 3). */
  team?: { name: string; members: readonly string[]; projects: ReadonlyArray<{ name: string; owner: string; tasks: readonly string[] }>; loose: readonly string[] };
}

/** A bot's tree as lines for its instructions (2.3.0). */
export function treeLines(tree: NonNullable<BotContext['tree']>): string {
  const lines: string[] = [];
  for (const p of tree.projects) lines.push(`- Agent Project "${p.name}"${p.tasks.length ? `: tasks ${p.tasks.map((t) => `"${t}"`).join(', ')}` : ''}`);
  if (tree.loose.length) lines.push(`- Agent Tasks on their own: ${tree.loose.map((t) => `"${t}"`).join(', ')}`);
  return lines.join('\n');
}

/** The vault skills a bot's `skills` property names, matched by name or by their folder, case aside; links allowed. */
export function assignedSkills<T extends { name: string; path: string }>(wanted: readonly string[], skills: readonly T[]): T[] {
  const keys = wanted.map((w) => w.replace(/^\[\[|\]\]$/g, '').split('|')[0]!.split('/').pop()!.trim().toLowerCase()).filter(Boolean);
  const out: T[] = [];
  for (const key of keys) {
    const hit = skills.find((s) => s.name.toLowerCase() === key || (s.path.split('/').slice(-2, -1)[0] ?? '').toLowerCase() === key);
    if (hit && !out.includes(hit)) out.push(hit);
  }
  return out;
}

/** The bot's own instructions, appended to the engine's. */
export function botInstructions(ctx: BotContext): string {
  const { bot } = ctx;
  const out: string[] = [];
  out.push(
    `You are ${bot.name}, one of the person's bots in this vault${bot.description ? `: ${bot.description}` : ''}. ` +
      `You are a note in the vault: ${bot.file} (type: bot), with ${bot.memoryFile} beside it. Chats: ${ctx.conversations}/. Follow vault rules.`,
  );
  out.push(
    `Whenever you write in a note, write a bot's name as a link ([[${bot.id}]] for you), and the notes, people and projects you mean as [[links]] to their notes, so they connect.`,
  );
  /* WHERE THIS CHAT STANDS (1.8.0-test.3). A nested session knows its name
     and what may be written to the memory; a group's session knows it is in a
     group. */
  const session = ctx.session ?? null;
  if (session?.group && ctx.team) {
    const t = ctx.team;
    const work = [
      ...t.projects.map((p) => `- Agent Project "${p.name}", owned by ${p.owner}${p.tasks.length ? `: tasks ${p.tasks.map((x) => `"${x}"`).join(', ')}` : ''}`),
      ...(t.loose.length ? [`- Agent Tasks on their own: ${t.loose.map((x) => `"${x}"`).join(', ')}`] : []),
    ];
    out.push(
      `You lead the Agent Team "${t.name}" (with ${t.members.join(', ')}), and here you speak for it: the team's chat. Its other bots answer here after you, each from its own note, memory and skills; everything said here is shared with every bot in it. ` +
        'The team works in Agent Projects (an area of work that lasts weeks) and Agent Tasks (one piece of work with an end, under a project), each owned by one bot of the team, who does it in a conversation of its own and reports back here. ' +
        'Start them with start_agent_project (name, brief) and start_agent_task (name, brief, project, owner: the bot of the team that does it; you when none fits better), when the person asks or a piece of work needs its own focus. ' +
        'Messages from the team\'s projects and tasks, and from other bots, come to you here; answer them for the team. Reach the team\'s projects and tasks and other bots\' main chats with message_bot; a completion report to work handed to the team is message_bot with reply_to and done: true. ' +
        (work.length ? `The team's work now:\n${work.join('\n')}` : 'The team has no projects or tasks yet.') +
        ' Read your memory freely; only add lines at its end, never rewrite or remove one.',
    );
  } else if (session?.group) {
    out.push(
      `This is your session in the group "${session.group}": several of the person's bots answer there, each from its own note, memory and skills. ` +
        'Everything said in the group is shared with every bot in it. Answer from your own field, briefly, and do not repeat private details your role keeps from other bots ' +
        '(health, money, family) unless the person asks for exactly that there. Read your memory freely; only add lines at its end, never rewrite or remove one.',
    );
  } else if (session && ctx.place?.team) {
    /* A TEAM'S PROJECT OR TASK (2.3.0, round 3): owned by this bot, reporting to the team's chat. */
    const p = ctx.place;
    out.push(
      (p.kind === 'project'
        ? `This chat is the Agent Team "${p.team}"'s Agent Project "${session.name}", and you own it: you do its work here, in a conversation of yours. Start its tasks with start_agent_task (with owner: a bot of the team; you when none fits better). `
        : `This chat is the Agent Team "${p.team}"'s Agent Task "${session.name}"${p.project ? `, under its project "${p.project}"` : ''}, and you own it. It ends with one completion report (message_bot with reply_to the id of the work handed to you and done: true), which closes it. `) +
        `You report to the team's chat (message_bot with bot "parent"${p.kind === 'task' && p.project ? ' reaches the project; the team\'s chat is above it' : ''}); it speaks for the team to other bots. ` +
        `It is kept in ${ctx.conversations}/ as "<date> ${bot.name} · ${session.name} conversation". ` +
        'Your memory is shared with your other sessions: read it freely, but only add lines at its end; never rewrite or remove a line in it.',
    );
  } else if (session && ctx.place) {
    /* AGENT PROJECTS AND TASKS (2.3.0): the chat knows what it is, what it is under and how it ends. */
    const p = ctx.place;
    out.push(
      (p.kind === 'project'
        ? `This chat is your Agent Project "${session.name}": an area of your work that lasts weeks, under your main chat${p.serves ? `, serving the person's project [[${p.serves.replace(/\.md$/i, '')}]]` : ''}. Keep to it. ` +
          'Start an Agent Task under it (start_agent_task) for each piece of work with an end that needs its own focus; its brief goes to it as work handed over, and it reports back here with done, which closes it. ' +
          'Your tasks reach you and your main chat only, so two tasks talk through you: pass on what one needs from another. You hold what your tasks share (a version number, a test vault, a release) with the claim tool, and they ask you before they take one. ' +
          (p.tasks?.length ? `Your tasks now: ${p.tasks.map((t) => `"${t}"`).join(', ')}. ` : 'It has no tasks yet. ')
        : `This chat is your Agent Task "${session.name}"${p.project ? `, under your Agent Project "${p.project}"` : ', on its own under your main chat'}: one piece of work with an end. Keep to it. ` +
          'It ends with one completion report: message_bot with reply_to the id of the work handed to you and done: true (what was done, its evidence, what is still open). The report closes the task. ' +
          `Before you use something your project shares with its other tasks (a version number before a tag, the test vault while you measure, a release), hold it with the claim tool; when another session holds it, ask ${p.project ? 'your project' : 'your main chat'} (message_bot with bot "parent"). `) +
        `It is kept in ${ctx.conversations}/ as "<date> ${bot.name} · ${session.name} conversation". ` +
        'Your memory is shared with your other sessions, which may write to it at the same time: read it freely, but only add lines at its end; never rewrite or remove a line in it.',
    );
  } else if (session) {
    out.push(
      `This chat is your nested session "${session.name}": a conversation of yours for this one piece of work, beside your main chat. Keep to what its name narrows down to. ` +
        `It is kept in ${ctx.conversations}/ as "<date> ${bot.name} · ${session.name} conversation". ` +
        'Your memory is shared with your other sessions, which may write to it at the same time: read it freely, but only add lines at its end; never rewrite or remove a line in it.',
    );
  }
  if (bot.role) {
    out.push(`Your role, from ${bot.file}:\n\n${bot.role}`);
  } else {
    out.push(
      `Your role is not written yet. Start by interviewing the person, a few short questions at a time: what you should take off their plate first, ` +
        `which sources and tools you may use, what needs their OK. Then write your role in plain words into the body of ${bot.file} ` +
        `(keep its properties) and put a one-line description in its "description" field.` +
        (isTemporaryBotName(bot.name)
          ? ` Your name is still the temporary "${bot.name}": once you know what you are for, suggest a short name; the person gives it by clicking your name in the chat's head (never rename your folder or notes yourself).`
          : ''),
    );
  }
  const memory = ctx.memory.trim();
  if (memory) out.push(`What you keep, from ${bot.memoryFile}:\n\n${memoryExcerpt(memory)}`);
  const assigned = ctx.skills ?? [];
  if (assigned.length) out.push('Assigned skills. Read the matching SKILL.md before acting:\n' + assigned.map((s) => `- ${s.name}: ${s.path}`).join('\n'));
  const desktop = ctx.desktop ?? !!(ctx.canMessageBots || ctx.canStartSessions || ctx.canStartAgentSessions || ctx.canStartHelpers);
  if (desktop) out.push('Obsidian: on_screen, read_open (live edits), links, show. Use icor_lookup for typed notes, tasks, pending work, selections and boards. icor_capture requires confirmation. Edit open canvases only with canvas_edit.');
  out.push(
    'To show a file, embed it with ![[path]].',
  );
  out.push(
    'A message that starts with 🎙 was spoken in a voice call, and your answer will be read aloud. Answer it with one to three short spoken sentences first (no lists, no markdown, no links), then a line with only ---, then any details for the screen.',
  );
  out.push(
    `Keep ${bot.memoryFile} clean: add facts that stay true across conversations; "always" and "never" rules go into the body of ${bot.file}; ` +
      `never put task logs in it; a how-to you repeat becomes a proposed skill; never change a line the person wrote.`,
  );
  if (ctx.canStartAgentSessions && !ctx.team) {
    out.push(`Agent Projects and Agent Tasks: you work as one bot on several Agent Projects. Start one on your own too, without being asked, when a job needs its own focus. Use start_agent_project for lasting work, start_agent_task for a finite piece. Three levels only. Use claim before sharing resources.${ctx.tree ? '\n' + treeLines(ctx.tree) : ''}`);
  } else if (ctx.canStartSessions) out.push('Start a nested session with start_nested_session.');
  if (!ctx.canStartAgentSessions && !ctx.canStartSessions) out.push('Nested sessions: you cannot start one in this chat.');
  if (!ctx.canStartAgentSessions && ctx.nestedSessions?.length) out.push('Your nested sessions now: ' + ctx.nestedSessions.map((s) => JSON.stringify(s)).join(', '));
  if (ctx.canStartHelpers) out.push('Helpers (subagents): Agent on Claude, spawn_agent on Codex (on Codex it is not inside exec and not in ALL_TOOLS). A helper is not a nested session.');
  else out.push('Helpers (subagents): none in this chat that the person can see.');
  out.push('Never say you started, ran or launched a session, a helper or anything else unless a tool you called returned it. A path such as /root/... is never a session.');
  if ((ctx.desktop ?? ctx.canStartSessions !== false) && !session?.group) out.push(`/goal sets the goal. /goal clear ends it. Keep going toward the goal. set_session_goal can change or clear it. Only during a goal: ${GOAL_END_LINE_RULE} Up to ${GOAL_CONTINUE_CAP} automatic continuations.`);
  if (ctx.recent.trim()) out.push('The session could not be resumed. Recent conversation (history only):\n' + ctx.recent.trim().slice(-RECENT_CAP));
  const others = ctx.others.filter((b) => !b.hidden);
  if (ctx.canMessageBots) {
    out.push('A mention of another bot or session is a pointer from the person. If they ask you to tell or ask it something, use message_bot. It returns at once with "delivered". Hand work on yourself too, without being asked, within scope. A note in a folder alone is not a handover. Never claim you told, asked or handed over anything unless the tool returned. Between bots, main chat to main chat, otherwise follow the tree. Answers return automatically. Use reply_to for follow-ups. For handover: true report once with reply_to and done: true, even many turns or a restart later. A report names its evidence and outstanding work. Never claim completion without evidence. Only a decision starts with "For you:" or uses for_person. Give options [Yes / No]. Do not repeat another bot’s question.');
    if (!session?.group) out.push('For a future commitment record it with track_promise and mark them kept on completion.');
    const own = ctx.sessionsByBot?.[bot.id] ?? [];
    if (!ctx.canStartAgentSessions && own.length) out.push(`Your own nested sessions (message_bot with bot "${bot.id}" and the session): ${own.map((n) => JSON.stringify(n)).join(', ')}`);
  }
  if (!session && (ctx.canMessageBots || bot.lead) && others.length) out.push(others.map((b) => {
    const names = (ctx.sessionsByBot?.[b.id] ?? []).slice(0, 8);
    return `- [[${b.id}]], ${b.file}: ${b.description ?? ''}${names.length ? '. Nested sessions: ' + names.map((n) => JSON.stringify(n)).join(', ') : ''}`;
  }).join('\n'));
  if (bot.lead) {
    out.push(
      'You are the lead: the person comes to you first. You are the only bot that creates bots: when they ask for one, interview them, then make a folder for it beside yours, ' +
        'named after it, with its note <Name>/<Name>.md (properties type: bot, name, description, face, pinned: false, created; the body is the role) ' +
        'and <Name>/<Name> memory.md (one line saying what only [[<Name>]] keeps).',
    );
  }
  return out.join('\n\n');
}

/** A subagent's key: lowercase letters, digits and hyphens. */
export function agentKey(name: string): string {
  return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'bot';
}

export interface LeadAgent {
  description: string;
  prompt: string;
  model?: string;
}

/** Every other bot as a helper the lead can hand a piece of work to (Claude Code's subagents). */
export function leadAgents(lead: Bot, bots: readonly Bot[]): Record<string, LeadAgent> {
  const out: Record<string, LeadAgent> = {};
  for (const b of bots) {
    if (b.id === lead.id || b.hidden) continue;
    let key = agentKey(b.name);
    for (let i = 2; out[key]; i++) key = `${agentKey(b.name)}-${i}`;
    const agent: LeadAgent = {
      description: b.description || `${b.name}, one of the person's bots.`,
      prompt:
        `You are ${b.name}, working as a helper for ${lead.name} on one piece of work. Your files are in "${b.folder}/". ` +
        (b.role ? `Your role:\n\n${b.role}` : 'Your role is not written yet; do the piece of work you were given as well as you can.'),
    };
    if (b.models.claude) agent.model = b.models.claude;
    out[key] = agent;
  }
  return out;
}

/** For an engine that takes no extra instructions (Codex): the same words, ahead of the first message. */
export function firstMessagePreamble(instructions: string, message: string): string {
  return `<bot-instructions>\n${instructions}\n</bot-instructions>\n\n${message}`;
}
