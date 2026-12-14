/* THE IMAGE MENU'S RULES (2.3.2), pure: no Obsidian, so the tests run them in Node.
 *
 * A picture in the chat is one of three things, and the menu offers what each can do:
 * - a file of the vault (a reply's `![[10 Files/Images/….png]]`, drawn from an app:// resource URL):
 *   copy it, open it in a tab, reveal it in the file list, copy its link;
 * - a picture from the web (http or https): copy it, copy its address;
 * - a picture the person pasted into the composer (a data: or blob: URL, no file behind it): copy it.
 * Copy image is always there: it is the reason the menu exists ("I can't copy an image into an email"). */

export type ImageAction = 'copy-image' | 'open-tab' | 'reveal' | 'copy-link';

export interface ImageSource {
  /** The vault path of the file behind the picture, when there is one. */
  path: string | null;
  /** The picture's own URL (what the img shows). */
  src: string;
}

/** True for a picture loaded from the web. */
export function isWebSrc(src: string): boolean {
  return /^https?:\/\//i.test(src);
}

/** The vault path behind an Obsidian resource URL (app://<id>/<absolute path>?<mtime>), else null.
 *  `base` is the vault's folder on disk; a file outside it has no vault path. */
export function vaultPathFromSrc(src: string, base: string): string | null {
  const m = /^app:\/\/[^/]+(\/.*)$/i.exec(src);
  if (!m || !base) return null;
  let abs = m[1]!.split('?')[0]!.split('#')[0]!;
  try {
    abs = decodeURIComponent(abs);
  } catch {
    return null;
  }
  // Windows: app://id/C:/Users/… comes through as /C:/Users/…
  if (/^\/[A-Za-z]:\//.test(abs)) abs = abs.slice(1);
  const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const root = norm(base);
  const file = norm(abs);
  if (!file.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return null;
  return file.slice(root.length + 1) || null;
}

/** The menu's entries, in order, for one picture. */
export function imageActions(source: ImageSource, opts: { canReveal: boolean }): ImageAction[] {
  const out: ImageAction[] = ['copy-image'];
  if (source.path) {
    out.push('open-tab');
    if (opts.canReveal) out.push('reveal');
    out.push('copy-link');
  } else if (isWebSrc(source.src)) {
    out.push('copy-link');
  }
  return out;
}

/** The words and icon of each entry: Obsidian's own names for its image menu where it has one. */
export function actionLabel(action: ImageAction, source: ImageSource): { title: string; icon: string } {
  switch (action) {
    case 'copy-image': return { title: 'Copy image', icon: 'image' };
    case 'open-tab': return { title: 'Open in new tab', icon: 'file-plus' };
    case 'reveal': return { title: 'Reveal file in navigation', icon: 'folder-open' };
    case 'copy-link': return source.path ? { title: 'Copy link', icon: 'link' } : { title: 'Copy image address', icon: 'link' };
  }
}

/** The file's media type from its name; png when unknown (what the clipboard gets in the end). */
export function mimeFromPath(path: string): string {
  const ext = (path.split('.').pop() ?? '').toLowerCase();
  const map: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif',
  };
  return map[ext] ?? 'image/png';
}

/** How long a finger rests on a picture before the menu opens (a phone has no right click). */
export const LONG_PRESS_MS = 500;
/** How far the finger may drift and still count as resting. */
export const LONG_PRESS_SLOP = 10;
