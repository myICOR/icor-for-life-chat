/* What a bot adds to a conversation, on top of the vault's own instructions
 * (AGENTS.md, AboutMe.md, the skills, which every engine already reads). The
 * words come from the bot's own files: its role (the body of BOT.md) and its
 * memory (Memory.md). The plugin adds only the frame: who the bot is, where
 * its files are, and how it keeps them. Pure. */

import type { Bot } from './format';
import { BOT_FILE, BOT_MEMORY_FILE, CONVERSATION_FOLDER } from './format';

/** How much of a bot's memory and recent conversation travels with every message. */
export const MEMORY_CAP = 8000;
export const RECENT_CAP = 6000;

const cap = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}\n[…cut; read the file for the rest.]` : text);

export interface BotContext {
  bot: Bot;
  memory: string;
  /** The last lines of the bot's conversation notes, when the working session could not be resumed. */
  recent: string;
  /** Every other bot, for the lead's roster. */
  others: readonly Bot[];
}

/** The bot's own instructions, appended to the engine's. */
export function botInstructions(ctx: BotContext): string {
  const { bot } = ctx;
  const out: string[] = [];
  out.push(
    `You are ${bot.name}, one of the person's bots in this vault${bot.description ? `: ${bot.description}` : ''}. ` +
      `Your files are in "${bot.folder}/": ${BOT_FILE} (who you are; its body is your role), ${BOT_MEMORY_FILE} (what only you keep) ` +
      `and ${CONVERSATION_FOLDER}/ (this conversation, one note a day). Everything else follows the vault's own instructions.`,
  );
  if (bot.role) {
    out.push(`Your role, from ${bot.folder}/${BOT_FILE}:\n\n${bot.role}`);
  } else {
    out.push(
      `Your role is not written yet. Start by interviewing the person, a few short questions at a time: what you should take off their plate first, ` +
        `which sources and tools you may use, what needs their OK. Then write your role in plain words into the body of ${bot.folder}/${BOT_FILE} ` +
        `(keep its frontmatter) and put a one-line description in its "description" field.`,
    );
  }
  const memory = ctx.memory.trim();
  if (memory) out.push(`What you keep, from ${bot.folder}/${BOT_MEMORY_FILE}:\n\n${cap(memory, MEMORY_CAP)}`);
  out.push(
    'A message that starts with 🎙 was spoken in a voice call, and your answer will be read aloud. Answer it with one to three short spoken sentences first (no lists, no markdown, no links), then a line with only ---, then any details for the screen.',
  );
  out.push(
    `Keep ${BOT_MEMORY_FILE} clean: add facts that stay true across conversations; "always" and "never" rules go into ${BOT_FILE}; ` +
      `never put task logs in it; a how-to you repeat becomes a proposed skill; never change a line the person wrote.`,
  );
  const recent = ctx.recent.trim();
  if (recent) {
    out.push(
      `This is a fresh session: the one before could not be resumed on this computer. The end of your conversation so far, from ${bot.folder}/${CONVERSATION_FOLDER}/:\n\n${cap(recent, RECENT_CAP)}`,
    );
  }
  if (bot.lead) {
    const others = ctx.others.filter((b) => !b.hidden);
    out.push(
      'You are the lead: the person comes to you first. You are the only bot that creates bots: when they ask for one, interview them, then make a folder for it beside yours ' +
        `with a ${BOT_FILE} (frontmatter name, description, face; the body is the role) and an empty ${BOT_MEMORY_FILE}.`,
    );
    if (others.length) {
      out.push(
        'The other bots, each available to you as a helper (a subagent) for a piece of your work. Their own conversations are theirs; when the person wants a bot itself, tell them to mention it.\n' +
          others.map((b) => `- ${b.name} (${b.folder}/${BOT_FILE})${b.description ? `: ${b.description}` : ''}`).join('\n'),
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
