/* What the model can see without being told: the note that is open, and the
 * text that is selected in it. This is called a core function, so it is
 * tracked continuously and shown before it is sent - the tray is the consent
 * surface. Nothing is attached that the user cannot see in the composer.
 *
 * The text assembly lives in model/contextText.ts, which has no Obsidian
 * import, so what the model receives can be asserted headless. */

import { FileView, MarkdownView, TFile, TFolder, getAllTags } from 'obsidian';
import type { App, CachedMetadata, WorkspaceLeaf } from 'obsidian';
import { cardSummary } from '../obsidian/canvasData';
import type { CanvasNodeData } from '../obsidian/canvasData';
import type { NoteContext } from '../model/contextText';

export { selectionRangeLabel, contextPreamble, withContext } from '../model/contextText';
export type { NoteContext } from '../model/contextText';

/**
 * The chat view is itself the active view whenever the user is typing in it,
 * so `getActiveViewOfType` returns nothing exactly when the tray matters most.
 * The caller remembers the last markdown view it saw and passes it here; found
 * by driving the real plugin, where the tray was empty in every state a user
 * would actually be in.
 */
/** Any open markdown view, so a fresh window still has context to show. */
function firstMarkdownView(app: App): MarkdownView | null {
  for (const leaf of app.workspace.getLeavesOfType('markdown')) {
    if (leaf.view instanceof MarkdownView) return leaf.view;
  }
  return null;
}

export function readContext(app: App, remembered?: MarkdownView | null, front?: WorkspaceLeaf | null): NoteContext | null {
  /* A CANVAS IN FRONT (0.24.0): its selected cards, not the last note's
     selection. Holista was told "PVS Niedersachsen" from an invoice while a
     board was in front, and could not say which card was selected. */
  const frontView = front?.view;
  if (frontView instanceof FileView && frontView.file && (frontView.getViewType() === 'canvas' || frontView.file.extension === 'canvas')) {
    const file = frontView.file;
    let cards: string[] = [];
    let cardCount: number | undefined;
    try {
      const canvas = (frontView as unknown as { canvas?: { selection?: Set<{ getData?: () => CanvasNodeData }>; nodes?: Map<string, unknown> } }).canvas;
      cards = [...(canvas?.selection ?? [])].map((n) => n.getData?.()).filter((d): d is CanvasNodeData => !!d).map((d) => cardSummary(d, 1500));
      // How big the board is, so "the only card" is never guessed (0.25.0).
      if (canvas?.nodes instanceof Map) cardCount = canvas.nodes.size;
    } catch {
      cards = [];
    }
    return { path: file.path, basename: file.basename, selection: null, fromLine: null, toLine: null, kind: 'canvas', cards, ...(cardCount !== undefined ? { cardCount } : {}) };
  }
  /* Any other file in front (a PDF, a picture, a base) is what the person is
     looking at: it names the chip, not the last note they had open (1.5.2). */
  if (frontView instanceof FileView && !(frontView instanceof MarkdownView) && frontView.file && !app.workspace.getActiveViewOfType(MarkdownView)) {
    const file = frontView.file;
    return { path: file.path, basename: file.basename, selection: null, fromLine: null, toLine: null };
  }
  const active =
    app.workspace.getActiveViewOfType(MarkdownView) ?? (frontView instanceof MarkdownView ? frontView : null) ?? remembered ?? firstMarkdownView(app);
  const file = active?.file ?? app.workspace.getActiveFile();
  if (!file) return null;
  const base: NoteContext = {
    path: file.path,
    basename: file.basename,
    selection: null,
    fromLine: null,
    toLine: null,
  };
  const editor = active?.editor;
  if (!editor) return base;
  const selected = editor.getSelection();
  if (!selected) {
    // Where the person is when nothing is selected: the cursor's line and the headings above it.
    const line = editor.getCursor().line;
    const headings = app.metadataCache.getFileCache(file)?.headings ?? [];
    const stack: Array<{ level: number; text: string }> = [];
    for (const h of headings) {
      if (h.position.start.line > line) break;
      while (stack.length && (stack[stack.length - 1]?.level ?? 0) >= h.level) stack.pop();
      stack.push({ level: h.level, text: h.heading });
    }
    return { ...base, cursorLine: line + 1, heading: stack.length ? stack.map((h) => `${'#'.repeat(h.level)} ${h.text}`).join(' > ') : null };
  }
  const from = editor.getCursor('from');
  const to = editor.getCursor('to');
  return { ...base, selection: selected, fromLine: from.line + 1, toLine: to.line + 1 };
}

/* ------------------------------------------------ the vault as context */

/* THE RESOLVERS, every one of them a read of the metadata cache and nothing
 * else. No file is opened here: a tag scan that read every note would take
 * seconds on a large vault and would be run every time the `+` menu opened.
 * The cache already holds tags, frontmatter and the folder tree, and it is
 * what Obsidian's own search reads. */

function markdownFilesUnder(folder: TFolder): TFile[] {
  const out: TFile[] = [];
  const walk = (f: TFolder): void => {
    for (const child of f.children) {
      if (child instanceof TFile) {
        if (child.extension === 'md') out.push(child);
      } else if (child instanceof TFolder) {
        walk(child);
      }
    }
  };
  walk(folder);
  return out;
}

/** Every markdown note under a folder, recursively. Empty for a bad path. */
export function resolveFolder(app: App, folderPath: string): string[] {
  const folder = app.vault.getAbstractFileByPath(folderPath);
  if (!(folder instanceof TFolder)) return [];
  return markdownFilesUnder(folder).map((f) => f.path).sort();
}

function normalizeTag(tag: unknown): string | null {
  // A frontmatter `tags: [2026]` reaches here as a number; `.trim` on it was
  // one throw away from an empty Tags submenu. Stringify, then normalise.
  const text = typeof tag === 'string' ? tag : typeof tag === 'number' ? String(tag) : '';
  const bare = text.trim().replace(/^#+/, '');
  return bare ? `#${bare.toLowerCase()}` : null;
}

function tagsOf(cache: CachedMetadata | null): string[] {
  if (!cache) return [];
  let raw: unknown[];
  try {
    raw = getAllTags(cache) ?? [];
  } catch {
    // One note with a malformed cache must not empty the whole list.
    return [];
  }
  const out: string[] = [];
  for (const tag of raw) {
    const norm = normalizeTag(tag);
    if (norm) out.push(norm);
  }
  return out;
}

/** Every note carrying the tag, in either `#tag` or `tag` form, any case. */
export function resolveTag(app: App, tag: string): string[] {
  const wanted = normalizeTag(tag);
  const out: string[] = [];
  if (!wanted) return out;
  for (const file of app.vault.getMarkdownFiles()) {
    if (tagsOf(app.metadataCache.getFileCache(file)).includes(wanted)) out.push(file.path);
  }
  return out.sort();
}

/** A frontmatter value as the strings a user would type to match it. */
function valueStrings(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.flatMap(valueStrings);
  if (typeof value === 'string') return [value];
  if (typeof value === 'number' || typeof value === 'boolean') return [String(value)];
  return [];
}

/** Every note whose frontmatter has `key` with `value` (arrays match any element). */
export function resolveProperty(app: App, key: string, value: string): string[] {
  const out: string[] = [];
  for (const file of app.vault.getMarkdownFiles()) {
    const fm = app.metadataCache.getFileCache(file)?.frontmatter;
    if (!fm || !(key in fm)) continue;
    if (valueStrings(fm[key]).includes(value)) out.push(file.path);
  }
  return out.sort();
}

export interface TagCount {
  tag: string;
  count: number;
}

/** Every tag in the vault with how many notes carry it, most common first. */
export function listTags(app: App): TagCount[] {
  const counts = new Map<string, number>();
  for (const file of app.vault.getMarkdownFiles()) {
    const seen = new Set(tagsOf(app.metadataCache.getFileCache(file)));
    for (const tag of seen) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return Array.from(counts, ([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export interface PropertyValues {
  key: string;
  values: Array<{ value: string; count: number }>;
}

/** Distinct values per key, capped so a key like `date` cannot list a thousand rows. */
export const PROPERTY_VALUE_CAP = 200;

/** Every frontmatter key with its distinct values and counts, most used key first. */
export function listProperties(app: App): PropertyValues[] {
  const keys = new Map<string, Map<string, number>>();
  for (const file of app.vault.getMarkdownFiles()) {
    const fm = app.metadataCache.getFileCache(file)?.frontmatter;
    if (!fm) continue;
    for (const [key, raw] of Object.entries(fm)) {
      if (key === 'position') continue;
      const values = keys.get(key) ?? new Map<string, number>();
      keys.set(key, values);
      for (const v of new Set(valueStrings(raw))) values.set(v, (values.get(v) ?? 0) + 1);
    }
  }
  return Array.from(keys, ([key, values]) => ({
    key,
    values: Array.from(values, ([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
      .slice(0, PROPERTY_VALUE_CAP),
  })).sort((a, b) => {
    const an = a.values.reduce((n, v) => n + v.count, 0);
    const bn = b.values.reduce((n, v) => n + v.count, 0);
    return bn - an || a.key.localeCompare(b.key);
  });
}

export interface FolderCount {
  path: string;
  count: number;
}

/** Every folder holding at least one note (recursively), with its note count. */
export function listFolders(app: App): FolderCount[] {
  const out: FolderCount[] = [];
  const walk = (folder: TFolder): number => {
    let count = 0;
    for (const child of folder.children) {
      if (child instanceof TFile) {
        if (child.extension === 'md') count += 1;
      } else if (child instanceof TFolder) {
        count += walk(child);
      }
    }
    if (count > 0 && !folder.isRoot()) out.push({ path: folder.path, count });
    return count;
  };
  walk(app.vault.getRoot());
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** The note a `[[target]]` points at from `sourcePath`, or null. */
export function resolveWikilink(app: App, target: string, sourcePath: string): TFile | null {
  const file = app.metadataCache.getFirstLinkpathDest(target, sourcePath);
  return file instanceof TFile ? file : null;
}

/* ------------------------------------------------------- linked notes */

/** The notes a note links to, resolved through the cache. Notes only. */
export function linkedFromNote(app: App, path: string): string[] {
  const links = app.metadataCache.resolvedLinks[path] ?? {};
  return Object.keys(links).filter((p) => p.endsWith('.md') && p !== path).sort();
}

/** Every note whose resolved links include this one. */
export function linksToNote(app: App, path: string): string[] {
  const out: string[] = [];
  for (const [source, links] of Object.entries(app.metadataCache.resolvedLinks)) {
    if (source === path || !source.endsWith('.md')) continue;
    if (Object.prototype.hasOwnProperty.call(links, path)) out.push(source);
  }
  return out.sort();
}
