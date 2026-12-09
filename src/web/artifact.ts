/* WHICH FILE "OPEN ARTIFACT" OPENS. An artifact note (`type: artifact`) names
 * its page in `entry`, a file beside the note: one self-contained web page
 * (`<Title>.html`) or a Markdown dashboard (`<Title>.md`, usually the note
 * itself). The note is written by a bot, so its `entry` is untrusted text:
 * this decides what it may name before any file is touched. Pure, no Obsidian
 * import, measured in test/web.test.mjs.
 *
 * 2.0.10: the page opens inside Obsidian (src/obsidian/bridge.ts, openPage):
 * a web page in the view registered for .html (ICOR Interface's sandboxed
 * tab), a Markdown entry as the note. The system browser is only the fallback
 * when no view in Obsidian shows .html, and it only ever gets a web page: an
 * `entry` naming an app or a script must never reach the shell's `openPath`.
 *
 * With no `entry`, the page is found beside the note: `<note name>.html` (how
 * artifacts are made since 9 Dec 2026), then `index.html` (artifacts made
 * before), then the note itself when it has a body (a Markdown dashboard). */

import { hasControlChar } from './browser';

/** The page artifacts made before 9 Dec 2026 have; today's are named for their note. */
export const LEGACY_ENTRY = 'index.html';

export type EntryKind = 'page' | 'note';
export type EntryResult = { ok: true; path: string; kind: EntryKind } | { ok: false; reason: string };

/** A web page (.html, .htm) or a Markdown note (.md); anything else is not an artifact's entry. */
export function entryKind(path: string): EntryKind | null {
  if (/\.html?$/i.test(path)) return 'page';
  if (/\.md$/i.test(path)) return 'note';
  return null;
}

const folderOf = (notePath: string): string => {
  const slash = notePath.lastIndexOf('/');
  return slash >= 0 ? notePath.slice(0, slash) : '';
};

const inFolder = (dir: string, file: string): string => (dir ? `${dir}/${file}` : file);

/** The vault path of the file `entry` names, beside the note, or why it cannot be that. Says nothing of whether it is there. */
export function artifactEntryPath(notePath: string, entry: unknown): EntryResult {
  const given = typeof entry === 'string' ? entry.trim() : entry === undefined || entry === null ? '' : null;
  if (given === null) return { ok: false, reason: 'The note\'s entry is not a file name.' };
  if (!given) return { ok: false, reason: 'The note has no entry.' };
  if (given.includes('\\') || given.startsWith('/') || given.includes(':') || hasControlChar(given)) {
    return { ok: false, reason: `The entry "${given}" must be a file in the note's own folder.` };
  }
  const parts = given.split('/').filter((p) => p !== '' && p !== '.');
  if (parts.length === 0 || parts.includes('..')) {
    return { ok: false, reason: `The entry "${given}" must stay inside the note's own folder.` };
  }
  const file = parts.join('/');
  const kind = entryKind(file);
  if (!kind) return { ok: false, reason: `The entry "${given}" is not a web page (.html) or a note (.md).` };
  return { ok: true, path: inFolder(folderOf(notePath), file), kind };
}

/** A note's text without its properties: what Obsidian shows under them. */
export function noteBody(text: string): string {
  return text.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '').trim();
}

/**
 * The file "Open artifact" opens. A given `entry` must be safe and there. Without one: `<note name>.html` beside
 * the note, then `index.html`, then the note itself when it has a body. `exists` says whether a vault path is a file.
 */
export function artifactEntry(notePath: string, entry: unknown, exists: (path: string) => boolean, hasBody: boolean): EntryResult {
  const blank = entry === undefined || entry === null || (typeof entry === 'string' && !entry.trim());
  if (!blank) {
    const named = artifactEntryPath(notePath, entry);
    if (!named.ok) return named;
    return exists(named.path) ? named : { ok: false, reason: `The page ${named.path} is not there.` };
  }
  const dir = folderOf(notePath);
  const name = (notePath.split('/').pop() ?? '').replace(/\.md$/i, '');
  for (const file of [`${name}.html`, LEGACY_ENTRY]) {
    const path = inFolder(dir, file);
    if (exists(path)) return { ok: true, path, kind: 'page' };
  }
  if (hasBody) return { ok: true, path: notePath, kind: 'note' };
  return { ok: false, reason: `There is no page beside the note (${name}.html), and the note itself is empty. Give it an entry, or write the dashboard in the note.` };
}
