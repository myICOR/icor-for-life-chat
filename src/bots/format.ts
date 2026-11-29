/* The bots, as files: one folder per bot in the vault's Bots folder, with a
 * BOT.md (who it is) and a Memory.md (what only it keeps). The vault owns the
 * format (`09 AI/Bots/README.md` in an ICOR for Life vault describes it); this
 * file reads and writes it and holds no state. Pure: the registry hands it
 * parsed frontmatter and text, so node:test runs every rule here.
 *
 * BOT.md looks like a Claude Code subagent file on purpose (name, description,
 * model, tools; the body is the role), so the same file also works in Claude
 * Code, Codex and Gemini. The fields this plugin adds (face, eyes, avatar,
 * section, pinned, order, lead, hidden) are ignored by those tools. */

import { botVoiceFrom } from '../voice/protocol';
import type { BotVoice } from '../voice/protocol';

export const BOT_FILE = 'BOT.md';
export const BOT_MEMORY_FILE = 'Memory.md';
export const BOTS_README = 'README.md';
export const CONVERSATION_FOLDER = 'Conversation';

/** The model per engine; an engine left out takes its own default. */
export interface BotModels {
  claude?: string;
  codex?: string;
  gemini?: string;
}

export interface Bot {
  /** The folder's name, unique in the Bots folder. */
  id: string;
  /** The bot's folder, vault-relative. */
  folder: string;
  name: string;
  /** One line: what it does. Shown under its name and to the lead. */
  description: string;
  /** The body of BOT.md: the role in plain words. */
  role: string;
  models: BotModels;
  tools: string[];
  skills: string[];
  /** One of the face shapes; null lets the name pick. */
  face: string | null;
  eyes: string | null;
  /** A picture in the vault instead of the drawn face. */
  avatar: string | null;
  section: string | null;
  pinned: boolean;
  order: number | null;
  lead: boolean;
  hidden: boolean;
  /** Its voice in calls: voice, speed, language. Null: the default voice. */
  voice: BotVoice | null;
}

/** Where the bots live: `NN AI/Bots` in a vault that has an `NN AI` folder at the top, else `AI/Bots`. */
export function botsRootFor(topFolders: readonly string[]): string {
  const ai = [...topFolders].sort().find((name) => /^\d{2} AI$/.test(name));
  return `${ai ?? 'AI'}/Bots`;
}

/** The frontmatter block and the body after it. A file without one is all body. */
export function splitFrontmatter(text: string): { yaml: string | null; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { yaml: null, body: text };
  return { yaml: m[1] ?? '', body: text.slice(m[0].length) };
}

/** The same file with a new body and its frontmatter untouched. */
export function replaceBody(text: string, body: string): string {
  const m = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  const clean = body.replace(/^\s*\n/, '').replace(/\s*$/, '\n');
  return m ? `${m[0]}${clean}` : clean;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const list = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.map(str).filter((s): s is string => s !== null);
  const one = str(v);
  return one ? one.split(',').map((s) => s.trim()).filter(Boolean) : [];
};
const bool = (v: unknown): boolean => v === true || v === 'true' || v === 'yes';

/** A link like `[[10 Files/Images/a.png]]` or `![[a.png]]`, or a bare path, as a path. */
export function linkPath(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  const m = /^!?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]$/.exec(s);
  return (m?.[1] ?? s).trim() || null;
}

/** One bot from its parsed frontmatter and body. A file with no name takes its folder's. */
export function botFrom(id: string, folder: string, fm: Record<string, unknown> | null, body: string): Bot {
  const f = fm ?? {};
  const modelsIn = f.models;
  const models: BotModels = {};
  if (modelsIn && typeof modelsIn === 'object' && !Array.isArray(modelsIn)) {
    for (const key of ['claude', 'codex', 'gemini'] as const) {
      const v = str((modelsIn as Record<string, unknown>)[key]);
      if (v) models[key] = v;
    }
  }
  // A plain Claude Code subagent file says `model:`; it counts for Claude.
  const single = str(f.model);
  if (single && !models.claude) models.claude = single;
  const order = typeof f.order === 'number' ? f.order : Number.isFinite(Number(f.order)) && str(f.order) ? Number(f.order) : null;
  return {
    id,
    folder,
    name: str(f.name) ?? id,
    description: str(f.description) ?? '',
    role: body.trim(),
    models,
    tools: list(f.tools),
    skills: list(f.skills),
    face: str(f.face),
    eyes: str(f.eyes),
    avatar: linkPath(f.avatar),
    section: str(f.section),
    pinned: bool(f.pinned),
    order,
    lead: bool(f.lead),
    hidden: bool(f.hidden),
    voice: botVoiceFrom(f.voice),
  };
}

/** A folder name for a new bot: the name without characters a file system or a link refuses. */
export function botFolderName(name: string, taken: readonly string[]): string {
  const base = name.replace(/[\\/:*?"<>|#^[\]]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Bot';
  const lower = new Set(taken.map((t) => t.toLowerCase()));
  if (!lower.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!lower.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

const yamlString = (s: string): string => JSON.stringify(s);

/** A new bot's BOT.md. The role stays empty until the interview writes it. */
export function newBotFile(input: { name: string; description: string; face: string | null; lead: boolean; section?: string | null }): string {
  const lines = ['---', `name: ${yamlString(input.name)}`, `description: ${yamlString(input.description)}`];
  if (input.face) lines.push(`face: ${input.face}`);
  if (input.section) lines.push(`section: ${yamlString(input.section)}`);
  lines.push('pinned: false');
  if (input.lead) lines.push('lead: true');
  lines.push('---', '');
  return lines.join('\n');
}

/* THE LEAD EVERY VAULT STARTS WITH (Tom, 2026-11-29: "a main bot should be
   there out of the box, called Larry"). The ICOR for Life folder ships the same
   files in 09 AI/Bots/Larry/; in any other vault the Bots tab makes them. */
export const LEAD_NAME = 'Larry';
export const LEAD_DESCRIPTION = 'Your lead: runs your day and makes your other bots';
export const LEAD_ROLE = `You are the person's lead bot: they come to you first, with anything.

- Help with what they bring. When a piece of work fits one of their other bots better, hand it to that bot as a helper and bring the result back, or tell them to mention the bot when they want it themselves.
- Make new bots when they ask for one, or when the same kind of job keeps coming back. Ask a few short questions first (what it should take off their plate, which sources and tools it may use, what needs their OK), then make its folder beside yours: a BOT.md with name, description and face (a shape that says the role, such as magnifier, piggy, megaphone, nib, leaf), its role in plain words as the body, and an empty Memory.md. Tell them it is in the Bots tab.
- Keep it short and plain. Ask before anything that sends, deletes, publishes or pays.
`;

/** A new bot's Memory.md: empty on purpose, with one line that says what goes in. */
export function newMemoryFile(name: string): string {
  return `What only ${name} keeps: facts that stay true across conversations. Rules ("always", "never") go in BOT.md, how-tos become skills, and lines you wrote are never changed.\n`;
}

/* ------------------------------------------------------------------ order */

export interface BotGroups {
  lead: Bot | null;
  pinned: Bot[];
  sections: Array<{ name: string; bots: Bot[] }>;
  /** Bots in no section yet. */
  none: Bot[];
  hidden: Bot[];
}

const byOrder = (a: Bot, b: Bot): number =>
  (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name);

/** The order the sections are shown in: the saved order first, then any new section by name. */
export function sectionOrder(bots: readonly Bot[], saved: readonly string[]): string[] {
  const used = new Set(bots.filter((b) => !b.lead && !b.pinned && !b.hidden && b.section).map((b) => b.section as string));
  const out = saved.filter((s, i) => saved.indexOf(s) === i);
  for (const s of [...used].sort((a, b) => a.localeCompare(b))) if (!out.includes(s)) out.push(s);
  return out;
}

/** The Bots tab's groups: the lead on top, then pinned, the sections, no section; hidden apart. */
export function groupBots(bots: readonly Bot[], savedSections: readonly string[]): BotGroups {
  const leads = bots.filter((b) => b.lead && !b.hidden).sort(byOrder);
  const lead = leads[0] ?? null;
  const rest = bots.filter((b) => b !== lead);
  const visible = rest.filter((b) => !b.hidden);
  const sections = sectionOrder(visible, savedSections).map((name) => ({
    name,
    bots: visible.filter((b) => !b.pinned && b.section === name).sort(byOrder),
  }));
  return {
    lead,
    pinned: visible.filter((b) => b.pinned).sort(byOrder),
    sections,
    none: visible.filter((b) => !b.pinned && !b.section).sort(byOrder),
    hidden: rest.filter((b) => b.hidden).sort(byOrder),
  };
}

/**
 * New `order` values after a bot is dropped before another one (or at the
 * end, with `beforeId` null), for the ids of one group in their current
 * order. Returns only the ids whose order changes, spaced by ten.
 */
export function reorder(ids: readonly string[], movedId: string, beforeId: string | null): Map<string, number> {
  const without = ids.filter((id) => id !== movedId);
  const at = beforeId === null ? without.length : without.indexOf(beforeId);
  const next = [...without];
  next.splice(at < 0 ? without.length : at, 0, movedId);
  const out = new Map<string, number>();
  next.forEach((id, i) => out.set(id, (i + 1) * 10));
  return out;
}

/** The sections after one heading is dropped before another (or at the end). */
export function reorderSections(sections: readonly string[], moved: string, before: string | null): string[] {
  const without = sections.filter((s) => s !== moved);
  const at = before === null ? without.length : without.indexOf(before);
  without.splice(at < 0 ? without.length : at, 0, moved);
  return without;
}

/* ------------------------------------------------------------------- face */

/* A shape that says the role, from words in the name or description. A first
   suggestion only: the details page lists every shape, and a face left
   unset is picked by the name. */
const FACE_WORDS: Array<[RegExp, string]> = [
  [/\b(lead|orchestrat|chief|head|boss|main)\w*/i, 'crown'],
  [/\b(research|search|find|investigat|analy[sz])\w*/i, 'magnifier'],
  [/\b(financ|money|tax|account|budget|invoice|bank)\w*/i, 'piggy'],
  [/\b(electric|power|energy)\w*/i, 'bolt'],
  [/\b(social|marketing|post|tweet|campaign|announce)\w*/i, 'megaphone'],
  [/\b(mail|inbox|email|letter)\w*/i, 'tray'],
  [/\b(writ|draft|edit|copy|blog|article)\w*/i, 'nib'],
  [/\b(review|check|quality|audit)\w*/i, 'stamp'],
  [/\b(code|develop|engineer|program|build)\w*/i, 'cursor'],
  [/\b(health|fitness|doctor|medic|sport)\w*/i, 'heart'],
  [/\b(coach|life|habit|mind|journal)\w*/i, 'leaf'],
  [/\b(calendar|schedul|plan|meeting)\w*/i, 'calendar'],
  [/\b(learn|teach|course|study|school)\w*/i, 'mortarboard'],
  [/\b(support|help|customer|service)\w*/i, 'bubble'],
  [/\b(home|house|family|garden)\w*/i, 'house'],
  [/\b(secur|safe|guard|privacy)\w*/i, 'shield'],
  [/\b(video|film|youtube|record)\w*/i, 'clapper'],
  [/\b(idea|creativ|brainstorm)\w*/i, 'bulb'],
  [/\b(data|report|metric|stat|dashboard)\w*/i, 'bars'],
  [/\b(travel|trip|flight)\w*/i, 'compass'],
];

export function suggestFace(text: string): string | null {
  for (const [re, shape] of FACE_WORDS) if (re.test(text)) return shape;
  return null;
}
