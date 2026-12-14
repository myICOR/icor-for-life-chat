/* WHAT THE VAULT SAYS ABOUT ITSELF, and nothing else.
 *
 * The chat brings no instructions, agents or rules of its own. A vault that
 * wants an assistant to behave a certain way says so in four places, which
 * any AI that opens the folder reads the same way:
 *
 *   AGENTS.md                         the principles and where to look
 *                                     (CLAUDE.md when there is no AGENTS.md)
 *   AboutMe.md                        who the person is: taken into account,
 *                                     read-only (the write tools refuse it)
 *   09 AI/Skills/<name>/SKILL.md      how to do the work, one skill a folder
 *                                     (_System/Skills/ before 2026-11-28;
 *                                     .agents/skills/ and .claude/skills/
 *                                     hold the same copies on each computer)
 *   _System/schema.json               every note type: its folder, fields,
 *                                     allowed values and link targets
 *
 * `_System/` is a visible folder on purpose (2026-11-20): Obsidian Sync never
 * copies a dot folder, so a phone would otherwise have no schema and no
 * skills. Vaults built before that keep them in `.icor-for-life/schema.json`
 * and `.agents/skills/`, which are read as fallbacks.
 *
 * The Claude Code and Codex engines read AGENTS.md / CLAUDE.md and their skill
 * folders themselves, because they run with the vault as their working
 * directory. The own-key engine has no runtime underneath it, so this file is
 * what tells its model the same things.
 *
 * Every read goes through `app.vault.adapter`: Obsidian does not index folders
 * whose name starts with a dot, so the Vault API cannot see the `.agents/` or
 * `.icor-for-life/` fallbacks, and one reader serves both kinds of path. The pure half
 * (parsing a skill, summarising the schema, writing the prompt) takes strings,
 * so it is tested without a vault. */

import { LEGACY_SCHEMA_PATH, SCHEMA_PATHS, schemaMap, schemaTypeCount } from '../schema';
import { bashAllowRules, vaultSearchTools } from '../safety/readOnlyShell';
import type { VaultSearchTools } from '../safety/readOnlyShell';
export { SCHEMA_PATH, LEGACY_SCHEMA_PATH, SCHEMA_PATHS, schemaTypeCount, schemaFolders, schemaSummary, schemaMap } from '../schema';

export const AGENTS_FILE = 'AGENTS.md';
export const CLAUDE_FILE = 'CLAUDE.md';
/** The person's own page: read into the prompt, never written (see isReadOnlyVaultFile). */
export const ABOUT_FILE = 'AboutMe.md';
/** Searched in this order; a skill name found in an earlier root is not read again from a later one.
 *  `_System/Skills` is where the skills lived before they moved into `09 AI` (2026-11-28). */
export const SKILL_ROOTS = ['09 AI/Skills', '_System/Skills', '.agents/skills', '.claude/skills'] as const;
/** The schema's home, and where vaults built before 2026-11-20 keep it. The first that parses wins. */
/** The hidden skill folders, which only the adapter can read. */
const HIDDEN_SKILL_ROOTS = ['.agents/skills', '.claude/skills'] as const;

/** Profile budget. Vault instructions always travel intact. */
export const AGENTS_CAP = 24_000;

export interface VaultSkill {
  name: string;
  description: string;
  /** Vault-relative path of the SKILL.md. */
  path: string;
}

export interface VaultContext {
  /** AGENTS.md (or CLAUDE.md), or null when the vault has neither. */
  instructions: { path: string; text: string } | null;
  /** AboutMe.md, or null when the vault has none or it is empty. */
  about: { path: string; text: string } | null;
  skills: VaultSkill[];
  /** The schema's own text and its parsed type count, or null when absent or unreadable. */
  schema: { path: string; text: string; types: number } | null;
  /** The vault's own search tools a bot may run without a card (1.5.10); absent before 1.5.10's read. */
  searchTools?: VaultSearchTools;
}

export const EMPTY_VAULT_CONTEXT: VaultContext = { instructions: null, about: null, skills: [], schema: null };

/** The few adapter calls this needs, so a test can hand in a map. */
export interface AdapterLike {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
}

/* ------------------------------------------------------------- pure half */

function unquote(value: string): string {
  const v = value.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) return v.slice(1, -1);
  return v;
}

/**
 * A skill's name and description from its frontmatter. The folder name stands
 * in for a missing `name`; a skill with no description is still listed, with
 * an empty one, because the file is there to be read.
 */
export function parseSkill(source: string, path: string): VaultSkill {
  const folder = path.split('/').slice(-2, -1)[0] ?? path;
  let name = folder;
  let description = '';
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (text.startsWith('---\n')) {
    const end = text.indexOf('\n---', 4);
    const head = end === -1 ? '' : text.slice(4, end);
    for (const line of head.split('\n')) {
      const m = /^(name|description):\s*(.*)$/.exec(line);
      if (!m) continue;
      const value = unquote(m[2] ?? '');
      if (m[1] === 'name' && value) name = value;
      if (m[1] === 'description') description = value;
    }
  }
  return { name, description, path };
}

/** What the empty state says the chat found, in the order a reader looks for it. */
export function vaultContextParts(ctx: VaultContext): string[] {
  const parts: string[] = [];
  if (ctx.instructions) parts.push(ctx.instructions.path);
  if (ctx.about) parts.push(ctx.about.path);
  if (ctx.skills.length) parts.push(`${ctx.skills.length} ${ctx.skills.length === 1 ? 'skill' : 'skills'}`);
  if (ctx.schema) parts.push(`schema, ${ctx.schema.types} ${ctx.schema.types === 1 ? 'type' : 'types'}`);
  return parts;
}

/**
 * The own-key engine's system prompt: where the model is and what it can do,
 * then the vault's own words. AGENTS.md travels whole, the
 * skills as a list to read on demand, the schema as its summary.
 */
export function vaultSystemPrompt(ctx: VaultContext, tools: readonly string[]): string {
  const out: string[] = [
    `You are a chat assistant inside the person's Obsidian vault. You can use these tools, scoped to this vault: ${tools.join(', ')}. There is no shell and nothing outside the vault.`,
  ];
  if (ctx.instructions) {
    const text = ctx.instructions.text.trim();
    out.push(
      `The vault's own instructions, from ${ctx.instructions.path}. Follow them:\n\n${text}`,
    );
  }
  if (ctx.about) {
    const text = ctx.about.text.trim();
    const cut = text.length > AGENTS_CAP;
    out.push(
      `Who the person is, in their own words, from ${ctx.about.path}. Take it into account in everything: write in their voice and decide by what they believe. It is read-only: never change it; if something should be added, tell them.\n\n${cut ? text.slice(0, AGENTS_CAP) + '\n[Profile shortened. Read the rest with read_note.]' : text}`,
    );
  }
  if (ctx.skills.length) {
    const rows = ctx.skills.map((s) => `- ${s.name} (${s.path})${s.description ? `: ${s.description}` : ''}`);
    out.push(
      'Skills in this vault. When a request matches one, read its SKILL.md with read_note first and follow it step by step:\n' +
        rows.join('\n'),
    );
  }
  if (ctx.schema) {
    const summary = schemaMap(ctx.schema.text, ctx.schema.path, true);
    if (summary) {
      out.push(
        `The vault's structure, from ${ctx.schema.path}. Use only these types, folders, fields and values; read the file with read_note for every detail:\n${summary}`,
      );
    }
  }
  return out.join('\n\n');
}

/**
 * True for a hidden path the own-key engine's `read_note` may read through the
 * adapter: the skill copies, and the schema and templates of a vault built
 * before `_System/` existed. Never an env file or anything else in a dot
 * folder, and never a path that climbs. (`_System/` itself is a visible
 * folder, so the Vault API reads it like any note.)
 */
export function isReadableVaultFile(path: string): boolean {
  if (!path || path.split('/').some((part) => part === '..' || part === '')) return false;
  if (/(^|\/)\.env(\.|$)/.test(path)) return false;
  if (path === LEGACY_SCHEMA_PATH) return true;
  if (path.startsWith('.icor-for-life/templates/') && path.endsWith('.md')) return true;
  return HIDDEN_SKILL_ROOTS.some((root) => path.startsWith(`${root}/`));
}

/** True for a file no write tool may touch: the person's own page. */
export function isReadOnlyVaultFile(path: string): boolean {
  return path.trim().replace(/^\/+/, '').toLowerCase() === ABOUT_FILE.toLowerCase();
}

/* ------------------------------------------------------- the adapter half */

async function readIfThere(adapter: AdapterLike, path: string): Promise<string | null> {
  try {
    return (await adapter.exists(path)) ? await adapter.read(path) : null;
  } catch {
    return null;
  }
}

async function readSkills(adapter: AdapterLike): Promise<VaultSkill[]> {
  const foldersSeen = new Set<string>();
  const seen = new Set<string>();
  const out: VaultSkill[] = [];
  for (const root of SKILL_ROOTS) {
    let folders: string[] = [];
    try {
      if (!(await adapter.exists(root))) continue;
      folders = (await adapter.list(root)).folders;
    } catch {
      continue;
    }
    for (const folder of [...folders].sort()) {
      const key = folder.split('/').pop()!.toLowerCase();
      if (foldersSeen.has(key)) continue;
      const path = `${folder}/SKILL.md`;
      const source = await readIfThere(adapter, path);
      if (source === null) continue;
      foldersSeen.add(key);
      const skill = parseSkill(source, path);
      if (seen.has(skill.name)) continue;
      seen.add(skill.name);
      out.push(skill);
    }
  }
  return out;
}

/** Read what the vault says about itself. Never throws; a missing part is null or empty. */
async function readSchema(adapter: AdapterLike): Promise<VaultContext['schema']> {
  for (const path of SCHEMA_PATHS) {
    const text = await readIfThere(adapter, path);
    const types = text === null ? null : schemaTypeCount(text);
    if (text !== null && types !== null) return { path, text, types };
  }
  return null;
}

const indexes = new WeakMap<AdapterLike, { at: number; items: Promise<VaultSkill[]> }>();
export function invalidateSkills(adapter: AdapterLike): void { indexes.delete(adapter); }
function skillIndex(adapter: AdapterLike): Promise<VaultSkill[]> {
  const prior = indexes.get(adapter);
  if (prior && Date.now() - prior.at < 30000) return prior.items;
  const items = readSkills(adapter);
  indexes.set(adapter, { at: Date.now(), items });
  return items;
}

export async function readVaultContext(adapter: AdapterLike): Promise<VaultContext> {
  const [agents, claude, aboutText, skills, schema, settings, settingsLocal, hasSearch, hasEntity] = await Promise.all([
    readIfThere(adapter, AGENTS_FILE),
    readIfThere(adapter, CLAUDE_FILE),
    readIfThere(adapter, ABOUT_FILE),
    skillIndex(adapter),
    readSchema(adapter),
    readIfThere(adapter, '.claude/settings.json'),
    readIfThere(adapter, '.claude/settings.local.json'),
    adapter.exists('_System/Tools/in-obsidian.py').catch(() => false),
    adapter.exists('_System/Tools/find-entity.py').catch(() => false),
  ]);
  const searchTools = vaultSearchTools({ search: hasSearch, findEntity: hasEntity }, [...bashAllowRules(settings), ...bashAllowRules(settingsLocal)]);
  const instructions =
    agents !== null && agents.trim()
      ? { path: AGENTS_FILE, text: agents }
      : claude !== null && claude.trim()
        ? { path: CLAUDE_FILE, text: claude }
        : null;
  const about = aboutText !== null && aboutText.trim() ? { path: ABOUT_FILE, text: aboutText } : null;
  return { instructions, about, skills, schema, ...(searchTools.search || searchTools.findEntity ? { searchTools } : {}) };
}
