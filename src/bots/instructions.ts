/* What a bot adds to a conversation, on top of the vault's own instructions
 * (AGENTS.md, AboutMe.md, the skills, which every engine already reads). The
 * words come from the bot's own files: its role (the body of its note,
 * `<Name>.md`) and its memory (`<Name> memory.md`). The plugin adds only the
 * frame: who the bot is, where its files are, how it keeps them, and that
 * names are written as links. Pure. */

import type { Bot } from './format';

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
  if (bot.role) {
    out.push(`Your role, from ${bot.file}:\n\n${bot.role}`);
  } else {
    out.push(
      `Your role is not written yet. Start by interviewing the person, a few short questions at a time: what you should take off their plate first, ` +
        `which sources and tools you may use, what needs their OK. Then write your role in plain words into the body of ${bot.file} ` +
        `(keep its properties) and put a one-line description in its "description" field.`,
    );
  }
  const memory = ctx.memory.trim();
  if (memory) out.push(`What you keep, from ${bot.memoryFile}:\n\n${cap(memory, MEMORY_CAP)}`);
  /* ITS SKILLS, LOADED UP FRONT (Tom, 2026-11-30: "an assigned set of skills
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
      'Act: open_note, show (scroll to and highlight a heading or line, select cards, or open beside), canvas_edit (add, change, move, connect, group, remove, select and zoom cards on a board, live), notify (a short notice), close_tab, run_command (asks first). ' +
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
  const recent = ctx.recent.trim();
  if (recent) {
    out.push(
      `This is a fresh session: the one before could not be resumed on this computer. The end of your conversation so far, from ${ctx.conversations}/:\n\n${cap(recent, RECENT_CAP)}`,
    );
  }
  if (bot.lead) {
    const others = ctx.others.filter((b) => !b.hidden);
    out.push(
      'You are the lead: the person comes to you first. You are the only bot that creates bots: when they ask for one, interview them, then make a folder for it beside yours, ' +
        'named after it, with its note <Name>/<Name>.md (properties type: bot, name, description, face, pinned: false, created; the body is the role) ' +
        'and <Name>/<Name> memory.md (one line saying what only [[<Name>]] keeps).',
    );
    if (others.length) {
      out.push(
        'The other bots, the person\'s team. When a request is in another bot\'s field, ask that bot in its own chat with the obsidian tool ask_bot ' +
          '(it answers with its own memory, skills and journal, and the person sees the exchange in both chats); say who you asked, and bring its answer into yours. ' +
          'Ask the ones whose field it is, one request each, written so it stands on its own. For a quick piece of work that needs none of that, they are also helpers (subagents).\n' +
          others.map((b) => `- [[${b.id}]]${b.id === b.name ? '' : ` (${b.name})`}, ${b.file}${b.description ? `: ${b.description}` : ''}`).join('\n'),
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
