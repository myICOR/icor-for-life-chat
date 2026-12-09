/* The bots, as objects: one folder per bot in the vault's Bots folder, with
 * the bot's own note `<Name>.md` (`type: bot`; who it is, its face and voice
 * as flat properties, its role as the body) and `<Name> memory.md` (what only
 * it keeps). Its conversation is with every other conversation, in the
 * conversations folder (conversation.ts). The vault owns the format
 * (`09 AI/Bots/README.md` in an ICOR for Life vault describes it, and its
 * schema declares the `bot` type); this file reads and writes it and holds no
 * state. Pure: the registry hands it parsed frontmatter and text.
 *
 * Because the bot is a note named after it, `[[Holista]]` anywhere in the vault
 * is a link to the bot: its conversations, its memory and the notes that
 * mention it show in its backlinks and the graph, and whatever changes on the
 * note (its name, voice, model) is what every AI reads next.
 *
 * The note still reads as a Claude Code subagent file (name, description,
 * model, tools; the body is the role). Before 0.22 the files were BOT.md and
 * Memory.md and the conversation lived in the bot's folder; the registry moves
 * those on first start (legacyBotFields flattens the old fields). */

import type { PhoneBot } from '../phone/protocol';
import { VOICE_LANGUAGES, botVoiceFrom } from '../voice/protocol';
import type { BotVoice } from '../voice/protocol';

export const BOTS_README = 'README.md';
/** The files before 0.22, read once and moved. */
export const LEGACY_BOT_FILE = 'BOT.md';
export const LEGACY_MEMORY_FILE = 'Memory.md';
export const LEGACY_CONVERSATION_FOLDER = 'Conversation';

/** The bot's own note in its folder. */
export const botFileName = (id: string): string => `${id}.md`;
/** What only it keeps, beside it. */
export const memoryFileName = (id: string): string => `${id} memory.md`;

/** The model per engine; an engine left out takes its own default. */
export interface BotModels {
  claude?: string;
  codex?: string;
  gemini?: string;
}

/* WHAT A BOT MAY DO AND WHEN IT CALLS YOU (0.40.0, findings items 4 and 8).
   `permission` is the mode its chats start in; `notify` says when it sends a
   system notice while Obsidian is in the background. */
export type BotPermission = 'ask' | 'edits' | 'plan' | 'full';
export const BOT_PERMISSIONS: ReadonlyArray<readonly [BotPermission, string, 'default' | 'acceptEdits' | 'plan' | 'bypassPermissions']> = [
  ['ask', 'Ask first', 'default'],
  ['edits', 'Edit on its own', 'acceptEdits'],
  ['plan', 'Plan only', 'plan'],
  ['full', 'Full access', 'bypassPermissions'],
];
export type BotNotify = 'always' | 'need' | 'never';
export const BOT_NOTIFY: ReadonlyArray<readonly [BotNotify, string]> = [
  ['always', 'Always'],
  ['need', 'Only when it needs me'],
  ['never', 'Never'],
];
const asPermission = (v: unknown): BotPermission | null => (BOT_PERMISSIONS.some(([k]) => k === v) ? (v as BotPermission) : null);
const asNotify = (v: unknown): BotNotify => (BOT_NOTIFY.some(([k]) => k === v) ? (v as BotNotify) : 'need');

export interface Bot {
  /** The folder's name, unique in the Bots folder. */
  id: string;
  /** The bot's folder, vault-relative. */
  folder: string;
  /** Its note, `<folder>/<id>.md`. */
  file: string;
  /** Its memory, `<folder>/<id> memory.md`. */
  memoryFile: string;
  name: string;
  /** One line: what it does. Shown under its name and to the lead. */
  description: string;
  /** The body of its note: the role in plain words. */
  role: string;
  models: BotModels;
  tools: string[];
  skills: string[];
  /** One of the face shapes; null lets the name pick. */
  face: string | null;
  eyes: string | null;
  /** Its colour: a hex or a palette name (face.ts BOT_COLOURS); null lets the name pick. */
  color: string | null;
  /** A picture in the vault instead of the drawn face. */
  avatar: string | null;
  section: string | null;
  pinned: boolean;
  order: number | null;
  lead: boolean;
  hidden: boolean;
  /** Its voice in calls: voice, speed, language. Null: the default voice. */
  voice: BotVoice | null;
  /** The mode its chats start in; null: the plugin's default. */
  permission: BotPermission | null;
  /** When it sends a system notice while Obsidian is in the background (default: only when it needs you). */
  notify: BotNotify;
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

/**
 * A bot note written by hand or by an AI often has a plain line such as
 * `description: Builds the app: the site, the plugins`. YAML refuses it (a
 * second ": " inside a plain value), so the note read as no properties at all
 * and every write to it (colour, eyes, shape) failed (2.0.7). This quotes only
 * the top-level values that break that way and returns the repaired block,
 * or null when the block is fine as it is or still does not parse.
 */
export function repairFrontmatter(yaml: string, parse: (yaml: string) => unknown): string | null {
  const parses = (y: string): boolean => {
    try {
      parse(y);
      return true;
    } catch {
      return false;
    }
  };
  if (parses(yaml)) return null;
  let changed = false;
  const lines = yaml.split(/\r?\n/).map((line) => {
    const m = /^([A-Za-z_][\w -]*?):[ \t]+(\S.*?)[ \t]*$/.exec(line);
    if (!m) return line;
    const [, key, value] = m as unknown as [string, string, string];
    // Quoted, flow, block, anchor, alias, tag or comment values are left as they are.
    if (/^["'[{|>&*!#%@`]/.test(value)) return line;
    if (!/: |:$| #/.test(value)) return line;
    changed = true;
    return `${key}: ${JSON.stringify(value)}`;
  });
  if (!changed) return null;
  const fixed = lines.join(yaml.includes('\r\n') ? '\r\n' : '\n');
  return parses(fixed) ? fixed : null;
}

/** A bot note's properties, read even when a plain value breaks YAML (see repairFrontmatter); null when none can be read. */
export function readFrontmatter(yaml: string | null, parse: (yaml: string) => unknown): Record<string, unknown> | null {
  if (!yaml) return null;
  const asRecord = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  try {
    return asRecord(parse(yaml));
  } catch {
    const fixed = repairFrontmatter(yaml, parse);
    return fixed === null ? null : asRecord(parse(fixed));
  }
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

const num = (v: unknown): number | null => (typeof v === 'number' ? v : Number.isFinite(Number(v)) && str(v) ? Number(v) : null);

/** Its voice from flat properties (`voice_id`, `voice`, `voice_speed`, `voice_language`), or the nested shape of 0.20 and 0.21. */
function voiceFrom(f: Record<string, unknown>): BotVoice | null {
  const id = str(f.voice_id);
  if (!id) return botVoiceFrom(f.voice);
  return botVoiceFrom({ id, name: str(f.voice) ?? id, speed: num(f.voice_speed) ?? 1, language: str(f.voice_language) ?? 'auto' });
}

/** One bot from its parsed frontmatter and body. A file with no name takes its folder's. */
export function botFrom(id: string, folder: string, fm: Record<string, unknown> | null, body: string): Bot {
  const f = fm ?? {};
  const models: BotModels = {};
  const modelsIn = f.models;
  if (modelsIn && typeof modelsIn === 'object' && !Array.isArray(modelsIn)) {
    for (const key of ['claude', 'codex', 'gemini'] as const) {
      const v = str((modelsIn as Record<string, unknown>)[key]);
      if (v) models[key] = v;
    }
  }
  // `model:` is Claude's, as in a Claude Code subagent file; the others say whose.
  const claude = str(f.model);
  if (claude) models.claude = claude;
  const codex = str(f.codex_model);
  if (codex) models.codex = codex;
  const gemini = str(f.gemini_model);
  if (gemini) models.gemini = gemini;
  return {
    id,
    folder,
    file: `${folder}/${botFileName(id)}`,
    memoryFile: `${folder}/${memoryFileName(id)}`,
    name: str(f.name) ?? id,
    description: str(f.description) ?? '',
    role: body.trim(),
    models,
    tools: list(f.tools),
    skills: list(f.skills),
    face: str(f.face),
    eyes: str(f.eyes),
    color: str(f.color),
    avatar: linkPath(f.avatar),
    section: str(f.section),
    pinned: bool(f.pinned),
    order: num(f.order),
    lead: bool(f.lead),
    hidden: bool(f.hidden),
    voice: voiceFrom(f),
    permission: asPermission(f.permission),
    notify: asNotify(f.notify),
  };
}

/** The flat properties of a voice, for the bot's note; null clears them. */
export function voiceFields(voice: BotVoice | null): Record<string, unknown> {
  if (!voice) return { voice: null, voice_id: null, voice_speed: null, voice_language: null };
  return {
    voice: voice.name,
    voice_id: voice.id,
    voice_speed: voice.speed,
    voice_language: voice.language && voice.language !== 'auto' && VOICE_LANGUAGES.some((l) => l.id === voice.language) ? voice.language : null,
  };
}

/** The models as flat properties: `model` (Claude), `codex_model`, `gemini_model`; null clears one. */
export function modelFields(models: BotModels): Record<string, unknown> {
  return { model: models.claude ?? null, codex_model: models.codex ?? null, gemini_model: models.gemini ?? null };
}

/**
 * The changes that turn a 0.21 BOT.md frontmatter into a bot object's: a
 * `type`, and the nested `models` and `voice` as flat properties. Every other
 * field stays as it was. Null removes a field.
 */
export function legacyBotFields(fm: Record<string, unknown>, created: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (fm.type !== 'bot') out.type = 'bot';
  const models = fm.models;
  if (models && typeof models === 'object' && !Array.isArray(models)) {
    const m = models as Record<string, unknown>;
    const flat = modelFields({ claude: str(m.claude) ?? str(fm.model) ?? undefined, codex: str(m.codex) ?? undefined, gemini: str(m.gemini) ?? undefined });
    for (const [k, v] of Object.entries(flat)) if (v !== null) out[k] = v;
    out.models = null;
  }
  if (fm.voice && typeof fm.voice === 'object' && !Array.isArray(fm.voice)) {
    const voice = botVoiceFrom(fm.voice);
    if (voice) Object.assign(out, Object.fromEntries(Object.entries(voiceFields(voice)).filter(([, v]) => v !== null)));
    if (!voice) out.voice = null;
  }
  if (!fm.created) out.created = created;
  return out;
}

/** A folder name for a new bot: the name without characters a file system or a link refuses. */
export function botFolderName(name: string, taken: readonly string[]): string {
  const base = name.replace(/[\\/:*?"<>|#^[\]]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Bot';
  const lower = new Set(taken.map((t) => t.toLowerCase()));
  if (!lower.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!lower.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

/* NO DIALOG FIRST (1.8.0-test.27, ICOR-77). Feedback, 5 Dec 2026: "creating new notes or journal entries and probably also
   other content should never show an upfront panel like those. it blocks quick capture start." A new bot is made at
   once as "New bot" ("New bot 2" when that is taken, Obsidian's count) and named in place in its chat's head. */
export const NEW_BOT_NAME = 'New bot';

/** The temporary name of a bot made at once: "New bot", else "New bot 2", "New bot 3"… (case does not count). */
export function newBotName(taken: readonly string[]): string {
  return botFolderName(NEW_BOT_NAME, taken);
}

/** Whether a bot still has its temporary name: such a name is never kept in `aliases` when the bot is named. */
export const isTemporaryBotName = (name: string): boolean => /^New bot(?: \d+)?$/i.test(name.trim());

const yamlString = (s: string): string => JSON.stringify(s);

/** A new bot's note. The role stays empty until the interview writes it. */
export function newBotFile(input: { name: string; description: string; face: string | null; lead: boolean; section?: string | null; created: string; role?: string }): string {
  const lines = ['---', 'type: bot', `name: ${yamlString(input.name)}`, `description: ${yamlString(input.description)}`];
  if (input.face) lines.push(`face: ${input.face}`);
  if (input.section) lines.push(`section: ${yamlString(input.section)}`);
  lines.push('pinned: false');
  if (input.lead) lines.push('lead: true');
  // The role, when there is one, starts right after the properties: no blank line first.
  lines.push(`created: ${input.created}`, '---');
  lines.push(input.role?.trim() ? `${input.role.trim()}\n` : '');
  return lines.join('\n');
}

/* THE LEAD EVERY VAULT STARTS WITH (feedback, 2026-11-29: "a main bot should be
   there out of the box"; named Holista since 2026-11-30: "in the demo vault
   it's still called Larry instead of Holista. update it so it's the latest
   defaults"). The ICOR for Life folder ships the same files in
   09 AI/Bots/Holista/; in any other vault the Bots tab makes them, with the
   four-leaf clover face. A vault's existing lead is never switched: it is
   renamed on its page if the person wants. */
/* DESCRIBE A BOT, GET ITS ROLE (0.41.0, findings item 13). One sentence from
   the person becomes a drafted role they read and change before it is saved:
   writing a good role from nothing is the hard part for someone new. */
export function roleDraftPrompt(name: string, sentence: string): { system: string; prompt: string } {
  return {
    system: [
      "You write the role of a new bot in the person's notes vault (ICOR for Life, in Obsidian). The role is the body of the bot's note: it tells the bot who it is and how to work.",
      'Write it to the bot, in the second person ("You ..."), plain and short: 5 to 9 lines as "- " bullets.',
      'Cover: what it takes off the person\'s plate, how it works with their notes (link people, projects and topics as [[links]]), which kind of sources it may use, what needs the person\'s OK first (anything that sends, deletes, publishes or pays), and how it answers (short, plain).',
      'Never invent facts about the person, their tools or accounts.',
      'Reply in this form and nothing else:',
      'Description: <one line, at most 12 words, what it does>',
      '',
      '<the bullets>',
    ].join('\n'),
    prompt: `The bot is called ${name.trim() || 'the new bot'}. The person describes it like this:\n\n${sentence.trim()}`,
  };
}

/** A drafted role as its one-line description and its body; null when the draft is empty. */
export function parseRoleDraft(text: string): { description: string; role: string } | null {
  const t = text.replace(/^```(?:markdown)?\s*|\s*```$/g, '').trim();
  if (!t) return null;
  const m = /^description:\s*(.+)$/im.exec(t);
  const description = m ? m[1]!.trim().replace(/^["']|["']$/g, '') : '';
  const role = (m ? t.replace(m[0], '') : t).trim();
  return role ? { description, role } : null;
}

export const LEAD_NAME = 'Holista';
export const LEAD_DESCRIPTION = 'Your lead: runs your day and makes your other bots';
export const LEAD_ROLE = `You are the person's lead bot: they come to you first, with anything.

- Help with what they bring. When a piece of work fits one of their other bots better, hand it to that bot as a helper and bring the result back, or tell them to mention the bot when they want it themselves.
- Make new bots when they ask for one, or when the same kind of job keeps coming back. Ask a few short questions first (what it should take off their plate, which sources and tools it may use, what needs their OK), then make its folder beside yours, named after it: its note <Name>/<Name>.md with type: bot, name, description and face (the shape for its work or a circle, such as mail, day, coin, pen, chart, laptop, camera, care, case, dot, duo, arc), its role in plain words as the body, and <Name>/<Name> memory.md. Tell them it is in the Bots tab.\n- Write a bot's name as a wikilink to its note wherever you write about it, and the notes, people and projects you mean too.
- Keep it short and plain. Ask before anything that sends, deletes, publishes or pays.
`;

/** The first line 0.18 to 0.21 wrote into a new Memory.md, which the move replaces. */
export function legacyMemoryLine(name: string): string {
  return `What only ${name} keeps: facts that stay true across conversations. Rules ("always", "never") go in BOT.md, how-tos become skills, and lines you wrote are never changed.\n`;
}

/** A new bot's memory note: empty on purpose, with one line that says what goes in, and a link to the bot. */
export function newMemoryFile(id: string, name: string): string {
  const who = id === name ? `[[${id}]]` : `[[${id}|${name}]]`;
  return `What only ${who} keeps: facts that stay true across conversations. Rules ("always", "never") go in the body of ${who}, how-tos become skills, and lines you wrote are never changed.\n`;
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

/**
 * A section made in place (1.8.0-test.27): the row's name as it was left. An empty name removes the row (null); a name
 * that is there already only moves the bot into it; a new one goes at the end of the order.
 */
export function newSectionOutcome(raw: string, sections: readonly string[]): { name: string; sections: string[] } | null {
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name) return null;
  const have = sections.find((s) => s.toLowerCase() === name.toLowerCase());
  return have ? { name: have, sections: [...sections] } : { name, sections: [...sections, name] };
}

/* ------------------------------------------------------------------- face */

/* A shape that says the role, from words in the name or description. A first
   suggestion only: the details page lists every shape, and a face left
   unset is picked by the name. */
/* A role's words suggest one of the bots' soft shapes (0.27.0); the meaning is a hint, not a picture. */
const FACE_WORDS: Array<[RegExp, string]> = [
  // Work areas first (0.35.0): each has its own shape now.
  [/\b(lead|orchestrat|chief|head|boss|main)\w*/i, 'five'],
  [/\b(research|search|find|investigat)\w*/i, 'loupe'],
  [/\b(financ|money|tax|account|budget|invoice|bank|bookkeep)\w*/i, 'coin'],
  [/\b(electric|power|energy)\w*/i, 'stroke'],
  [/\b(social|marketing|post|tweet|campaign|announce|support|help|customer|service)\w*/i, 'chat'],
  [/\b(mail|inbox|email|letter|newsletter)\w*/i, 'mail'],
  [/\b(writ|draft|edit|copy|blog|article|author)\w*/i, 'pen'],
  [/\b(review|check|quality|audit)\w*/i, 'six'],
  [/\b(code|develop|engineer|program|software|tech)\w*/i, 'laptop'],
  [/\b(automat|workflow|tool|system|setup)\w*/i, 'cog'],
  [/\b(fitness|sport|workout|train|gym|run)\w*/i, 'weight'],
  [/\b(health|doctor|medic|care|wellbeing)\w*/i, 'care'],
  [/\b(goal|win|achiev|okr|target)\w*/i, 'cup'],
  [/\b(coach|life|habit|mind|journal)\w*/i, 'arc'],
  [/\b(calendar|schedul|plan|meeting|agenda)\w*/i, 'day'],
  [/\b(learn|teach|course|study|school|student)\w*/i, 'cap'],
  [/\b(home|house|family|household)\w*/i, 'home'],
  [/\b(garden|nature|plant|grow)\w*/i, 'tree'],
  [/\b(secur|safe|guard|privacy|legal|law|contract)\w*/i, 'guard'],
  [/\b(video|film|youtube|record|photo|media|podcast)\w*/i, 'camera'],
  [/\b(idea|creativ|brainstorm|innovat)\w*/i, 'idea'],
  [/\b(data|report|metric|stat|dashboard|analy[sz])\w*/i, 'chart'],
  [/\b(travel|trip|flight|holiday|vacation)\w*/i, 'balloon'],
  [/\b(shop|buy|sale|sell|price|order|store)\w*/i, 'price'],
  [/\b(business|client|work|career|job|sales)\w*/i, 'case'],
];

export function suggestFace(text: string): string | null {
  for (const [re, shape] of FACE_WORDS) if (re.test(text)) return shape;
  return null;
}

/**
 * The computer's bots, as this phone lists them. A computer from 1.2.7 on
 * sends each bot whole; an older one sends its id, name and lead, and the
 * rest comes from this device's note when there is one. Bots only on this
 * device are left out: the computer can't run them.
 */
export function botsFromComputer(list: readonly PhoneBot[], local: readonly Bot[], root: string): Bot[] {
  return list.map((p) => {
    if (p.bot && typeof p.bot.id === 'string') return { ...p.bot, lead: p.lead };
    const mine = local.find((b) => b.id === p.id) ?? botFrom(p.id, `${root}/${p.id}`, null, '');
    return { ...mine, name: p.name, lead: p.lead };
  });
}
