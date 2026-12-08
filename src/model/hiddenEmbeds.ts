/* EMBEDS FROM HIDDEN FOLDERS (1.8.0-test.34, ICOR-84). Feedback, 8 Dec 2026: "copying it out makes no sense and duplicates
 * information. So Holista AI should be able to read and show .work content."
 *
 * Bots keep screenshots, renders and films in a Workbench folder's hidden `.work/` folder, as the vault's rules say.
 * Obsidian does not index a folder whose name starts with a dot, so `![[…/.work/shot.png]]` in an answer showed "could
 * not be found". The chat (and a conversation note in reading view) resolves such a path itself, through the vault's
 * adapter, and shows it the way Obsidian shows an embed. Nothing is copied or moved.
 *
 * This file decides which paths may be shown, and as what. Only a path inside the vault, in a `.work/` folder, is taken;
 * never Obsidian's own folder, this plugin suite's machine folder (keys), git's, or a dot-file such as `.env`; never a
 * `..` step or an absolute path outside the vault.
 *
 * Pure: no Obsidian, so node:test holds every rule. */

/** Hidden folders never shown, whatever the vault: the suite's machine files and keys, git, the trash, a home's secrets.
 *  Obsidian's own settings folder is refused by its name in this vault (`configDir`). */
const NEVER = new Set([
  '.icor-for-life', '.git', '.trash', '.ssh', '.gnupg', '.aws', '.config',
  // The AI apps' and tools' own settings, which can hold keys and permissions (security review, 1.8.0-test.34).
  '.claude', '.codex', '.agents', '.vscode', '.docker',
  '.cursor', '.gemini', '.windsurf', '.continue', '.idea', '.kube', '.azure', '.gcloud', '.terraform', '.npm', '.netrc',
]);

/** The hidden folders whose files are shown at all (security review, 1.8.0-test.35: an allowlist, not only a
 *  blocklist): a Workbench folder's `.work/`, where bots keep their screenshots, renders and films. */
const SHOWN = new Set(['.work']);

export type HiddenKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'file';

const KINDS: Record<string, HiddenKind> = {
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', avif: 'image', bmp: 'image',
  mp4: 'video', mov: 'video', m4v: 'video', webm: 'video', ogv: 'video',
  mp3: 'audio', m4a: 'audio', wav: 'audio', ogg: 'audio', flac: 'audio', aac: 'audio', opus: 'audio',
  pdf: 'pdf',
  md: 'text', txt: 'text', json: 'text', csv: 'text', tsv: 'text', log: 'text', yaml: 'text', yml: 'text', srt: 'text', vtt: 'text', html: 'text', css: 'text', js: 'text', ts: 'text', py: 'text', sh: 'text', mjs: 'text', xml: 'text',
};

/** What a file is shown as, by its extension. */
export function hiddenKind(path: string): HiddenKind {
  const name = path.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? KINDS[name.slice(dot + 1).toLowerCase()] ?? 'file' : 'file';
}

/** The biggest text file whose start is shown as an excerpt (bytes), and how much of it is read. */
export const TEXT_EXCERPT_MAX_FILE = 5 * 1024 * 1024;
export const TEXT_EXCERPT_LINES = 12;
export const TEXT_EXCERPT_CHARS = 1600;

export interface HiddenPathOptions {
  /** The vault's settings folder (`app.vault.configDir`): never shown. */
  configDir: string;
  /** The vault's folder on this computer, for an absolute path the model wrote; without it, absolute paths are refused. */
  basePath?: string;
}

/** A link's target as it was written, without its heading, block, size or alias, and any `file://` or `<…>`. */
function clean(raw: string): string {
  let t = (raw ?? '').trim().replace(/^<|>$/g, '').replace(/^file:\/\//i, '');
  t = t.split('|')[0] ?? '';
  t = t.split('#')[0] ?? '';
  try {
    t = decodeURI(t);
  } catch {
    // A stray % is a character in a file name.
  }
  return t.replace(/\\/g, '/').trim();
}

/**
 * The vault path of a file in a hidden folder, or null when the target is not one or may not be shown. `raw` is the
 * target as written (vault-relative, `./…`, `/…` from the vault's top, or an absolute path inside this vault).
 */
export function hiddenVaultPath(raw: string, opts: HiddenPathOptions): string | null {
  let t = clean(raw);
  if (!t || /[\0\r\n]/.test(t) || /^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[A-Za-z]:\//.test(t)) return null;
  const base = (opts.basePath ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
  const absolute = t.startsWith('/') || /^[A-Za-z]:\//.test(t) || t.startsWith('~');
  if (absolute && base && (t === base || t.startsWith(`${base}/`))) t = t.slice(base.length);
  else if (absolute && !(t.startsWith('/') && !/^\/(?:Users|home|private|var|Volumes|mnt|storage|tmp|etc|opt|System|Library|Applications|usr|bin|sbin|dev|proc|root)(?:\/|$)/.test(t))) return null;
  // `/08 Workbench/…` from the vault's top, `./…`: the same path.
  t = t.replace(/^\/+/, '').replace(/^(?:\.\/)+/, '');
  const parts = t.split('/');
  if (parts.length < 2 || !safeParts(parts, opts)) return null;
  if (!parts.slice(0, -1).some((d) => SHOWN.has(d.toLowerCase()))) return null;
  return parts.join('/');
}

/**
 * Whether a vault path's parts may be shown at all: no empty, `.` or `..` step, no step with a `:` (a Windows stream or
 * drive) or ending in `.` or a space (Windows drops those, so `.obsidian.` is `.obsidian`), no control character, no
 * folder of the never-list or the vault's settings folder, and no dot-file, env file or key file at the end.
 */
function safeParts(parts: readonly string[], opts: HiddenPathOptions): boolean {
  if (!parts.length) return false;
  for (const p of parts) {
    // eslint-disable-next-line no-control-regex -- a control character in a path is refused, so it must be named
    if (p === '' || p === '.' || p === '..' || p.trim() !== p || p.endsWith('.') || p.includes(':') || /[\u0000-\u001f\u007f]/.test(p)) return false;
  }
  const config = (opts.configDir ?? '').replace(/^\/+|\/+$/g, '').toLowerCase();
  for (const d of parts.slice(0, -1)) {
    const low = d.toLowerCase();
    if (NEVER.has(low) || (config && low === config)) return false;
  }
  const name = parts[parts.length - 1]!;
  // A dot-file (.env, .DS_Store, .netrc) is never shown, nor a file that names itself a key or an env file.
  if (name.startsWith('.') || /^\.?env(\.|$)/i.test(name) || /\.(?:pem|key|p12|pfx)$/i.test(name)) return false;
  return true;
}

/**
 * The file a hidden path really is (symlinks followed, `realPath`) checked again (security review, 1.8.0-test.34): it
 * must be inside the vault's own real folder (`realBase`) and pass the same rules, so a link in `.work/` that points
 * at `.obsidian/`, `.icor-for-life/.env` or outside the vault shows nothing. Both paths with `/` between steps.
 */
export function realPathAllowed(realPath: string, realBase: string, opts: HiddenPathOptions): boolean {
  const base = realBase.replace(/\\/g, '/').replace(/\/+$/, '');
  const real = realPath.replace(/\\/g, '/');
  if (!base || !real.startsWith(`${base}/`)) return false;
  return safeParts(real.slice(base.length + 1).split('/'), opts);
}

/** Opened with this computer's app for it, from Open: documents that only show (never a program, a script or an app).
 *  Pictures, films and sounds open inside Obsidian; anything else is shown in its folder, never opened. */
const OPEN_WITH_APP = new Set(['pdf', 'md', 'txt', 'csv', 'json']);

/** What Open does with a file: shown inside Obsidian, opened with its app (a document), or shown in its folder. */
export function openAction(path: string): 'inside' | 'app' | 'reveal' {
  const kind = hiddenKind(path);
  if (kind === 'image' || kind === 'video' || kind === 'audio') return 'inside';
  const name = path.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 && OPEN_WITH_APP.has(name.slice(dot + 1).toLowerCase()) ? 'app' : 'reveal';
}

/**
 * Where to look for a hidden target, first hit wins: the path as written from the vault's top, then from the folder of
 * the note it is written in (as a normal embed would be read). Each candidate is checked with `hiddenVaultPath`.
 */
export function hiddenCandidates(raw: string, sourcePath: string, opts: HiddenPathOptions): string[] {
  const out: string[] = [];
  const direct = hiddenVaultPath(raw, opts);
  if (direct) out.push(direct);
  const folder = sourcePath.includes('/') ? sourcePath.slice(0, sourcePath.lastIndexOf('/')) : '';
  const t = clean(raw);
  if (folder && t && !t.startsWith('/') && !/^[A-Za-z]:\//.test(t)) {
    const rel = hiddenVaultPath(`${folder}/${t.replace(/^(?:\.\/)+/, '')}`, opts);
    if (rel && !out.includes(rel)) out.push(rel);
  }
  return out;
}

/** The first lines of a text file, for its excerpt. */
export function textExcerpt(text: string, lines = TEXT_EXCERPT_LINES, chars = TEXT_EXCERPT_CHARS): { text: string; more: boolean } {
  // A note's properties are not its words.
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
  const all = body.split(/\r?\n/);
  let shown = all.slice(0, lines).join('\n');
  let more = all.length > lines;
  if (shown.length > chars) {
    shown = shown.slice(0, chars);
    more = true;
  }
  return { text: shown.replace(/\s+$/, ''), more };
}

/** A file size as a person reads it. */
export function sizeWords(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
