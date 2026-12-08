/* WHERE A REPLY SAVED AS ITS OWN NOTE GOES, and its name, with no vault under it.
 *
 * The folder is the vault's Daily notes folder: Obsidian's own Daily notes
 * setting (`.obsidian/daily-notes.json`) when it names one, else the ICOR for
 * Life Daily Notes folder the vault has. Its name moved with the folder order
 * (feedback, 2026-12-02: inbox first, then daily notes, then journal): `01 Daily
 * Notes` now, `00 Daily Notes` in a 3.0 vault from before the move, `00 Daily
 * Scratchpad` in a 2.x vault. The newest that exists wins, and a setting that
 * still names an older one moves to the newest once only that is there.
 * Folders are matched by their full name, never by the number in front.
 *
 * The folder is date-nested, and a note in it is named by the minute it was
 * made, never by its subject: a quick capture is
 * `<Daily Notes>/YYYY/MM/YYYYMMDDHHmm.md`, in the machine's own day, with
 * ` 2`, ` 3` after the stamp on a same-minute collision (GL-1004, the name
 * the ICOR for Life Scratchpad plugin writes). A given moment has one right
 * answer for the folders and the name, so both are asserted in
 * test/scratchpad-capture.test.mjs without a vault. */

import { localDate } from './format';
import { DAILY_NOTES_FOLDER } from '../schema';
export { DAILY_NOTES_FOLDER, EARLIER_DAILY_NOTES_FOLDERS, dailyNotesFolderOf, schemaDailyFolder, scratchFolder } from '../schema';

function two(n: number): string {
  return String(n).padStart(2, '0');
}

/** The folder, its year and its month, in that order, so a caller can create each that is missing. */
export function captureFolders(now = Date.now(), folder = DAILY_NOTES_FOLDER): string[] {
  const d = new Date(now);
  const year = `${folder}/${d.getFullYear()}`;
  return [folder, year, `${year}/${two(d.getMonth() + 1)}`];
}

/** `<folder>/YYYY/MM/YYYYMMDDHHmm`, before the extension and the collision check. */
export function captureBase(now = Date.now(), folder = DAILY_NOTES_FOLDER): string {
  const d = new Date(now);
  const stamp = `${localDate(now).replace(/-/g, '')}${two(d.getHours())}${two(d.getMinutes())}`;
  return `${folder}/${d.getFullYear()}/${two(d.getMonth() + 1)}/${stamp}`;
}

/** `base.md`, else `base<separator>2.md`, `base<separator>3.md`, ...: the first not already taken. */
export function uniquePath(base: string, exists: (path: string) => boolean, separator = '-'): string {
  let path = `${base}.md`;
  for (let n = 2; exists(path); n += 1) path = `${base}${separator}${n}.md`;
  return path;
}

/** The quick capture's full path for this moment: a same-minute collision takes ` 2`, never `-2`, which the 12-digit name does not allow. */
export function capturePath(now: number, exists: (path: string) => boolean, folder = DAILY_NOTES_FOLDER): string {
  return uniquePath(captureBase(now, folder), exists, ' ');
}

/** The frontmatter of a saved reply. `source` and `session_ids` are what lets the note find its conversation: `archivedSession` in main.ts reads both to resume it. */
export function captureFrontmatter(date: string, sessionId: string): string {
  return ['---', `date: ${date}`, 'source: icor-chat', `session_ids: ${JSON.stringify(sessionId ? [sessionId] : [])}`, '---', ''].join('\n');
}
