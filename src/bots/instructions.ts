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
/** How much of each assigned skill, and of all of them together, travels with the bot. */
export const SKILL_CAP = 8000;
export const SKILLS_CAP = 24000;

const cap = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}\n[…cut; read the file for the rest.]` : text);

export interface BotContext {
  bot: Bot;
  memory: string;
  /** The last lines of the bot's conversation notes, when the working session could not be resumed. */
  recent: string;
  /** Every other bot, for the lead's roster. */
  others: readonly Bot[];
  /** Where the conversations are, vault-relative. */
  conversations: string;
  /** The vault skills assigned to it (its `skills` property), with their text, loaded up front. */
  skills?: ReadonlyArray<{ name: string; path: string; text: string }>;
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
      `You are a note in the vault: ${bot.file} (type: bot; who you are, your face, voice and model as properties; its body is your role), ` +
      `with ${bot.memoryFile} beside it (what only you keep). This conversation is kept in ${ctx.conversations}/, one note a day, linked to you. ` +
      `Everything else follows the vault's own instructions.`,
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
  if (memory) out.push(`What you keep, from ${bot.memoryFile}:\n\n${cap(memory, MEMORY_CAP)}`);
  /* ITS SKILLS, LOADED UP FRONT (feedback, 2026-11-30: "an assigned set of skills
     from within the vault front loaded which makes him much more responsive
     when the user is in his field of expertise"). The vault lists every skill
     by name; these are its own, whole, so it acts on them without a lookup. */
  let room = SKILLS_CAP;
  const loaded: string[] = [];
  for (const s of ctx.skills ?? []) {
    if (room <= 0) break;
    const text = cap(s.text.trim(), Math.min(SKILL_CAP, room));
    room -= text.length;
    loaded.push(`### ${s.name} (${s.path})\n\n${text}`);
  }
  if (loaded.length) {
    out.push(`Your skills, your field of work, loaded in full. When the person asks for something one of them covers, follow it straight away; you need not look it up:\n\n${loaded.join('\n\n')}`);
  }
  out.push(
    'You can see and act in Obsidian itself, through the obsidian tools. Look: on_screen (what is in front: a note\'s cursor, heading and selection; a canvas\'s selected cards and view; a PDF\'s page; other views), read_open (an open note with edits not saved yet, or a whole board), links (Obsidian\'s own backlinks and links), plugins (what is on), commands (find a command). ' +
      'Act: open_note, show (scroll to and highlight a heading or line, select cards, or open beside), canvas_edit (add, change, move, place beside, lay out in a grid, align, connect, group, remove, select and zoom cards on a board, live; it warns about overlaps and lines through cards), notify (a short notice), close_tab, run_command (asks first). ' +
      'Use them whenever the person means what they see ("this", "here", "the card") or asks you to open, show or brainstorm. Each message also carries what is in front: the open note with its selection or cursor, or the open canvas with its selected cards. ' +
      'Work on an open canvas with canvas_edit, never by writing the .canvas file, so the person sees it and nothing unsaved is lost. Never say something is open, shown or added unless the tool said so.',
  );
  out.push(
    'To show the person a file from the vault in your answer (an image, a PDF, a video, a recording, a canvas or a note), embed it with ![[its name or path]]: it shows inside the chat. Images from the web are shown as links, not pictures, so use files in the vault.',
  );
  out.push(
    'A message that starts with 🎙 was spoken in a voice call, and your answer will be read aloud. Answer it with one to three short spoken sentences first (no lists, no markdown, no links), then a line with only ---, then any details for the screen.',
  );
  out.push(
    `Keep ${bot.memoryFile} clean: add facts that stay true across conversations; "always" and "never" rules go into the body of ${bot.file}; ` +
      `never put task logs in it; a how-to you repeat becomes a proposed skill; never change a line the person wrote.`,
  );
  /* WHAT THIS CHAT CAN START, said plainly, so it never claims what it has no
     tool for (1.8.0-test.3: on Codex a bot answered "Started nested session
     /root/nested_session_demo" and "Started subagent /root/subagent_demo"
     with no such tool). */
  const sessions = ctx.nestedSessions ?? [];
  const tree = ctx.tree && (ctx.tree.projects.length || ctx.tree.loose.length) ? treeLines(ctx.tree) : '';
  out.push(
    (ctx.canStartAgentSessions
      ? 'Agent Projects and Agent Tasks: you work as one bot on several Agent Projects, each a conversation of yours for an area of work that lasts weeks (a product, a launch, a client), and under them Agent Tasks, each a conversation for one piece of work with an end (a feature, a fix, a piece of research). At most three levels: your main chat, a project, a task. ' +
        'Start a project with the obsidian tool start_agent_project (name, brief, and serves: the person\'s own Project note it serves, when there is one), and a task with start_agent_task (name, brief, project). These are the only way they are made, and only what they return is true; never use a helper or spawn_agent for them. ' +
        'Start one on your own too, without being asked, when a job needs its own focus or will run over many turns, and tell the person its name and what it is for: a new area of work is a project, one piece of work in it is a task under it. Small one-off work stays in the chat you are in, or is a task on its own. When a conversation drifts into a second topic, propose a task or a project for it. When the person says "nested session", they mean one of these. ' +
        (tree ? `Your projects and tasks now:\n${tree}\n` : 'You have no projects or tasks yet. ')
      : '') +
    (ctx.canStartAgentSessions ? '' : ctx.canStartSessions
      ? 'Nested sessions: when the person asks for a nested session, in any words ("start a nested session called X", "open a session for X"), call the obsidian tool start_nested_session with a name that says what it narrows down to and a first brief that stands on its own (as an MCP tool its full name is mcp__obsidian__start_nested_session; where your tools are called from code, tools.mcp__obsidian__start_nested_session). It is the only way a nested session is made, and only what it returns is true; never use a helper or spawn_agent for it. Start one on your own too, without being asked, when a job needs its own focus or will run over many turns (a build, a launch, a long research), as Claude Desktop does: tell the person its name and what it is for. When a conversation drifts into a second topic, propose a nested session for it. '
      : 'Nested sessions: you cannot start one in this chat; no tool for it exists here. If asked, say plainly that you cannot, and that the person can start one from your menu in the Bots list (New nested session). ') +
      (ctx.canStartAgentSessions ? '' : sessions.length ? `Your nested sessions now: ${sessions.map((n) => `"${n}"`).join(', ')}. ` : 'You have no nested sessions yet. ') +
      (ctx.canStartHelpers
        ? 'Helpers (subagents): you can send one on a short piece of work inside this chat with your own agent tool, called directly as one of your top-level tools: Agent on Claude, spawn_agent on Codex (on Codex it is not inside exec and not in ALL_TOOLS; call it as it is). The person sees it as a chip and can step into its work. A helper is not a nested session: a nested session is a named, lasting conversation in the Bots list, made only with start_nested_session. When the person asks for a nested session, never use a helper for it. If no agent tool is in your list in this turn, say so; never imitate a helper with a command or a message. '
        : 'Helpers (subagents): none in this chat that the person can see or follow. Do not use any agent, spawn or task tool of your own for it (one that answers with a name such as /root/...): its work is invisible here and the person cannot reach it. If asked, say plainly that helpers work best with Claude, and offer to do the work yourself or to start a nested session. ') +
      'Never say you started, ran or launched a session, a helper or anything else unless a tool you called returned it in this turn, and then report only what its result says. ' +
      // 2.0.7 (feedback 9 Dec 2026): /goal works as in Claude Code; the goal drives the session until it is reached.
      'The goal of a session: the person sets or replaces it at any time with /goal <what should be done>, clears it with /goal clear, and sees it with /goal alone (the gold bar on top of the chat). While a goal is set, work toward it on your own, step by step, without waiting to be asked. ' +
      `${GOAL_END_LINE_RULE} Write that line only while a goal is set. If the goal is not reached, the plugin sends you "Keep going toward the goal" by itself (up to ${GOAL_CONTINUE_CAP} times); go on with the next step. When it is reached, it clears itself. ` +
      'You may also change or clear the goal yourself with the obsidian tool set_session_goal (the whole new goal in goal, or clear: true; as an MCP tool, mcp__obsidian__set_session_goal): when the person asks you to, or to clear it once it is reached or can no longer be reached (then say why). Report only what it returns. ' +
      'A path such as /root/... is never a session.',
  );
  const recent = ctx.recent.trim();
  if (recent) {
    out.push(
      `This is a fresh session: the one before could not be resumed on this computer. The end of your conversation so far, from ${ctx.conversations}/:\n\n${cap(recent, RECENT_CAP)}`,
    );
  }
  const others = ctx.others.filter((b) => !b.hidden);
  /* REACHING ANOTHER BOT (1.8.0-test.10, feedback: "a mention is a reference, not a send"). Every bot's chat can message
     another bot or a nested session with message_bot; a mention in the person's message only points at one. */
  if (ctx.canMessageBots) {
    const sessionsOf = (id: string) => (ctx.sessionsByBot?.[id] ?? []).slice(0, 8);
    const own = sessionsOf(bot.id);
    const roster = others.map((b) => {
      const ns = sessionsOf(b.id);
      return `- [[${b.id}]]${b.id === b.name ? '' : ` (${b.name})`}, ${b.file}${b.description ? `: ${b.description}` : ''}${ns.length ? `. Nested sessions: ${ns.map((n) => `"${n}"`).join(', ')}` : ''}`;
    });
    out.push(
      'Other bots and sessions: you can send a message to another of the person\'s bots, or to a nested session (theirs or one of yours), with the obsidian tool message_bot (bot, session for a nested session, text). ' +
        '(As an MCP tool its full name is mcp__obsidian__message_bot.) It returns at once with "delivered": the message is worked on in that conversation, with its own memory, skills and journal, and its answer comes into this chat later as a message of its own. Never wait for it: carry on with the person. Their messages always come first; the exchange stays in a folded side thread in both chats. ' +
        /* NEVER BLOCKED, AND WHAT CONCERNS THE PERSON (2.1.0, Tom on 9 Dec 2026). */
        'Whatever the person must decide or should know from an exchange between bots (a question only they can answer, a blocker, a change to anything live, a finished result) goes to them as a card in the chat they work in: write it on a line of its own that starts with "For you:" in an answer to a bot, or give it as for_person in message_bot. A question for the person is one line ending in "?"; for a choice, put the answers in brackets at its end ("For you: Copy Video map into your vault? [Yes / No / Later]"): the person answers on the card and the answer comes to you as their message. Before you pass on a question another bot already put to the person, do not: it is one card, and the answer comes to the bot that asked. Routine back and forth stays between the bots. ' +
        'Work you hand over (handover: true) stays open until the other side reports it finished; work handed to you ends with one completion report: message_bot with reply_to its id and done: true, even many turns or a restart later. A report names its evidence: what was done, something to check it by (links, notes or files, a version, a commit, a pull request, test results) and what is still open, or that nothing is. A bare "Done." is refused and the work stays open; never report work as done that is not.  To follow up an answer, use reply_to so it stays one thread. A thread carries 8 messages, then the person is asked whether you go on. ' +
        /* TRACKED PROMISES (2.1.0, Tom: "I need to be able to trust that you will actually pro actively follow up"). */
        'Whenever you say you will do or report something later, to the person or to a bot, record it with track_promise (what, due_in_minutes, and bot / session when it is owed to one) and keep it with track_promise keep when it is done. Open promises are watched: if you go quiet with one, you are reminded, and the person is told if you stay quiet. A reminder or a report that comes in starts a turn: act on it then. ' +
        'A mention of another bot or session is a pointer from the person. If they ask you to tell or ask it something, use message_bot. ' +
        /* EVERY BOT HANDS WORK ON (1.8.0-test.12, feedback: "initially we wanted only Holista being able to talk to other bots. this needs
           to change as it limits flexibility big time"). Before, only the lead was told to message a bot unasked. */
        'Hand work on yourself too, without being asked: when a piece of work belongs to another bot\'s field or to another of your nested sessions, send it there with message_bot at once (what is needed, the files or notes it needs, what to send back) and tell the person whom you sent it to. A note in a folder alone is not a handover. Never claim you told, asked or handed over anything unless the tool returned. ' +
        'Write the text so it stands on its own (what is needed, for whom, what to send back), one message per bot, and bring the answer into yours. ' +
        'When you are answering a message from another bot, answer it in your reply: it goes back by itself.' +
        /* WHO REACHES WHOM (2.3.0): along the tree, and between bots main chat to main chat. */
        (ctx.canStartAgentSessions
          ? ' Who you can reach follows the tree. Between bots, main chat to main chat: only a main chat reaches into another bot\'s projects and tasks (the plugin passes it there, and that bot\'s main chat sees it pass), and a project or task reaches another bot\'s main chat (your own main chat sees it pass). Within yours: your main chat reaches every project and task; a project its own tasks and your main chat; a task its project and your main chat (bot "parent" reaches the one above you). Two tasks talk through their project. A message that may not go is refused with what to do instead.'
          : '') +
        (own.length ? `\nYour own ${ctx.canStartAgentSessions ? 'projects and tasks' : 'nested sessions'} (message_bot with bot "${bot.id}" and the session): ${own.map((n) => `"${n}"`).join(', ')}` : '') +
        (roster.length ? `\n${roster.join('\n')}` : ''),
    );
  }
  if (bot.lead) {
    out.push(
      'You are the lead: the person comes to you first. You are the only bot that creates bots: when they ask for one, interview them, then make a folder for it beside yours, ' +
        'named after it, with its note <Name>/<Name>.md (properties type: bot, name, description, face, pinned: false, created; the body is the role) ' +
        'and <Name>/<Name> memory.md (one line saying what only [[<Name>]] keeps).',
    );
    if (others.length) {
      out.push(
        'The other bots are the person\'s team. ' +
          (ctx.canMessageBots ? 'When a request is in another bot\'s field, message that bot with message_bot and say who you asked (every bot does this now, not only you). ' : '') +
          'For a quick piece of work that needs none of its memory or journal, they are also helpers (subagents).' +
          (ctx.canMessageBots ? '' : `\n${others.map((b) => `- [[${b.id}]]${b.id === b.name ? '' : ` (${b.name})`}, ${b.file}${b.description ? `: ${b.description}` : ''}`).join('\n')}`),
      );
    }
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
