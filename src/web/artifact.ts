/* WHICH FILE "OPEN ARTIFACT" OPENS. An artifact note (`type: artifact`) names
 * its page in `entry`, a file beside the note. The note is written by a bot,
 * so its `entry` is untrusted text: this decides what it may name before any
 * file is touched. Pure, no Obsidian import, measured in test/web.test.mjs.
 *
 * The page opens in the system browser. Obsidian's Web viewer cannot show it:
 * its address bar turns a `file://` address into a web search (tested
 * 2026-11-30 on Obsidian 1.15.1), and the file would not run in a sandbox the
 * plugin controls. So the way to a local page is the system's own browser.
 *
 * Only an HTML file is opened. The path goes to the shell's `openPath`, which
 * launches whatever a file is for: an `entry` naming an app or a script must
 * never get there. */

import { hasControlChar } from './browser';

export const DEFAULT_ENTRY = 'index.html';

export type EntryResult = { ok: true; path: string } | { ok: false; reason: string };

/** The vault path of the artifact's page: the note's folder plus `entry`, or why it cannot be that. */
export function artifactEntryPath(notePath: string, entry: unknown): EntryResult {
  const given = typeof entry === 'string' ? entry.trim() : entry === undefined || entry === null ? '' : null;
  if (given === null) return { ok: false, reason: 'The note\'s entry is not a file name.' };
  const named = given || DEFAULT_ENTRY;
  if (named.includes('\\') || named.startsWith('/') || named.includes(':') || hasControlChar(named)) {
    return { ok: false, reason: `The entry "${named}" must be a file in the note's own folder.` };
  }
  const parts = named.split('/').filter((p) => p !== '' && p !== '.');
  if (parts.length === 0 || parts.includes('..')) {
    return { ok: false, reason: `The entry "${named}" must stay inside the note's own folder.` };
  }
  const file = parts.join('/');
  if (!/\.html?$/i.test(file)) return { ok: false, reason: `The entry "${named}" is not a web page (.html).` };
  const slash = notePath.lastIndexOf('/');
  const dir = slash >= 0 ? notePath.slice(0, slash) : '';
  return { ok: true, path: dir ? `${dir}/${file}` : file };
}
