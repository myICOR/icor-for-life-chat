/* THE VAULT'S SHAPE, read in one place, on the shared ICOR kit (1.4.4).
 *
 * The schema, the folders and the Daily Notes folder come from the ICOR kit
 * (src/icor-kit/, copied from ICOR Objects by its kit/sync.mjs and checked by
 * test/icor-kit.verify.mjs), so every ICOR plugin reads them the same way and
 * the old folder names live in the kit alone. This file only words what the
 * kit reads for the bots: where each kind of note lives and what it links to,
 * the folder map by stage, and where a saved reply goes. Pure: no Obsidian. */

import { DAILY_TYPE, LEGACY_FOLDERS, SCHEMA_PATH, dailyFolderIn, defaultSchema, folderIn, parseSchema } from './icor-kit';

export { SCHEMA_PATH };
/** Where vaults built before 2026-11-20 keep the schema; AI Chat still reads it there. */
export const LEGACY_SCHEMA_PATH = '.icor-for-life/schema.json';
export const SCHEMA_PATHS = [SCHEMA_PATH, LEGACY_SCHEMA_PATH] as const;

interface SchemaType {
  label?: unknown;
  description?: unknown;
  folder?: unknown;
  path?: unknown;
  required?: unknown;
  fields?: unknown;
  values?: unknown;
  links?: unknown;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** How many note types the schema declares, or null when it is not a schema. */
export function schemaTypeCount(text: string): number | null {
  const parsed = parseSchema(text);
  return parsed ? Object.keys(parsed.types).length : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/**
 * The schema's top folders, name to one line. `folders` since ICOR for Life
 * 3.0; a schema written before it calls the same map `rooms`, which is read
 * the same way.
 */
export function schemaFolders(parsed: { folders?: unknown; rooms?: unknown }): Record<string, unknown> | null {
  return record(parsed.folders ?? parsed.rooms);
}

/**
 * The folders as lines: grouped under their stage when the schema has
 * `stages` (a stage with no folder says what it is instead), any folder no
 * stage names after them, and a flat list when there are no stages.
 */
function folderLines(folders: Record<string, unknown> | null, stages: Record<string, unknown> | null): string[] {
  const about = (name: string): string => {
    const what = folders?.[name];
    return `- ${name}: ${typeof what === 'string' ? what : ''}`.trimEnd();
  };
  if (!stages) return folders ? ['Folders:', ...Object.keys(folders).map(about)] : [];
  const lines = ['Folders, grouped by stage:'];
  const placed = new Set<string>();
  for (const [id, raw] of Object.entries(stages)) {
    const stage = record(raw) ?? {};
    const label = typeof stage.label === 'string' && stage.label ? stage.label : id;
    const own = strings(stage.folders);
    if (!own.length) {
      lines.push(`${label}: ${typeof stage.about === 'string' && stage.about ? stage.about : 'no folder'}`);
      continue;
    }
    lines.push(`${label}:`);
    for (const name of own) {
      placed.add(name);
      lines.push(about(name));
    }
  }
  const rest = Object.keys(folders ?? {}).filter((name) => !placed.has(name));
  if (rest.length) lines.push('Other folders:', ...rest.map(about));
  return lines;
}

/**
 * The schema as a short list a model can work from: the folders by stage,
 * then one line per note type with its folder, then its required fields,
 * other fields, allowed values and link targets. Returns null for text that
 * is not a schema.
 */
export function schemaSummary(text: string): string | null {
  const parsed = parseSchema(text);
  if (!parsed) return null;
  const lines: string[] = [];
  const common = strings(parsed.common);
  if (common.length) lines.push(`Every note carries: ${common.join(', ')}.`);
  lines.push(...folderLines(schemaFolders(parsed), record(parsed.stages)));
  lines.push('Note types (type: folder):');
  for (const [id, raw] of Object.entries(parsed.types as Record<string, SchemaType>)) {
    const t = raw ?? {};
    const folder = typeof t.folder === 'string' ? t.folder : '';
    const path = typeof t.path === 'string' ? `/${t.path}` : '';
    const desc = typeof t.description === 'string' ? ` ${t.description}` : '';
    lines.push(`- ${id}: ${folder}${path}.${desc}`);
    const required = strings(t.required);
    const fields = strings(t.fields).filter((f) => !required.includes(f) && !common.includes(f));
    if (required.length) lines.push(`  required: ${required.join(', ')}`);
    if (fields.length) lines.push(`  fields: ${fields.join(', ')}`);
    if (typeof t.values === 'object' && t.values !== null) {
      for (const [field, allowed] of Object.entries(t.values as Record<string, unknown>)) {
        const list = strings(allowed);
        if (list.length) lines.push(`  ${field} is one of: ${list.join(', ')}`);
      }
    }
    if (typeof t.links === 'object' && t.links !== null) {
      const links: string[] = [];
      for (const [field, link] of Object.entries(t.links as Record<string, unknown>)) {
        const to = typeof link === 'object' && link !== null ? (link as { to?: unknown; many?: unknown }) : {};
        if (typeof to.to !== 'string') continue;
        links.push(`${field} -> ${to.to}${to.many === true ? ' (many)' : ''}`);
      }
      if (links.length) lines.push(`  links: ${links.join(', ')}`);
    }
  }
  return lines.join('\n');
}

/**
 * Where each kind of note lives and what it links to, one line a type: the
 * short map a bot keeps in mind so it goes straight to the right folder
 * (1.3.0; the release check measured how many steps a lookup takes). The
 * fields and allowed values stay in the schema file, read when a note is made.
 */
export function schemaMap(text: string, schemaPath = SCHEMA_PATH, compact = false): string | null {
  const schema = parseSchema(text);
  if (!schema) return null;
  const lines: string[] = [];
  for (const [id, t] of Object.entries(schema.types)) {
    const folder = folderIn(schema, id);
    if (!folder) continue;
    const links = Object.entries(t?.links ?? {})
      .filter(([, link]) => typeof link?.to === 'string')
      .map(([field, link]) => `${field} → ${link.to}`);
    lines.push(`- ${id}: ${folder}${!compact && links.length ? ` (links: ${links.join(', ')})` : ''}`);
  }
  if (!lines.length) return null;
  return [`Where each kind of note lives in this vault (type: folder), from ${schemaPath}. Fields and allowed values are in that file.`, ...lines].join('\n');
}

/** The Daily Notes folder of an ICOR for Life vault, as the kit's schema names it. */
export const DAILY_NOTES_FOLDER = folderIn(defaultSchema(), DAILY_TYPE) ?? '';
/** Its earlier names, newest first, from the kit. A vault from before the folder move may still have one. */
export const EARLIER_DAILY_NOTES_FOLDERS: readonly string[] = LEGACY_FOLDERS[DAILY_NOTES_FOLDER] ?? [];

function bareFolder(path: string): string {
  return path.trim().replace(/^\/+|\/+$/g, '');
}

/** The folder Obsidian's Daily notes setting names, from the text of `daily-notes.json`; '' when unset or unreadable. */
export function dailyNotesFolderOf(json: string | null): string {
  if (!json) return '';
  try {
    const parsed = JSON.parse(json) as { folder?: unknown };
    return typeof parsed.folder === 'string' ? bareFolder(parsed.folder) : '';
  } catch {
    return '';
  }
}

/** The daily-note folder a schema names, or '' (no schema, or none named). */
export function schemaDailyFolder(text: string | null | undefined): string {
  const schema = parseSchema(text);
  return schema ? folderIn(schema, DAILY_TYPE) ?? '' : '';
}

/**
 * The folder a saved reply goes into, or null for the vault root. The kit
 * decides, as for every ICOR plugin: the first that exists of Obsidian's
 * Daily notes setting, the schema's daily-note folder, the kit's own and the
 * names it had; with none there, the setting's, else the schema's. A vault
 * with no setting, no schema and none of those folders saves at its root.
 */
export function scratchFolder(setting: string, isFolder: (path: string) => boolean, schemaFolder = ''): string | null {
  const core = bareFolder(setting);
  const fromSchema = bareFolder(schemaFolder);
  const chosen = dailyFolderIn({ core, schema: fromSchema, exists: isFolder });
  if (!core && !fromSchema && !isFolder(chosen)) return null;
  return chosen;
}
