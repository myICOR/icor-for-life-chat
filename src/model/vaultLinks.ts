/* A REPLY'S POINTERS INTO THE VAULT, made into links that open.
 *
 * A model asked for "a link to my last journal entry" answers the way it would
 * in a terminal: `[Today was amazing](/Users/…/02 Journal/2026/12/…md)` or the
 * bare path. Markdown takes no spaces in a link target, so that reached the
 * screen as raw text, and an absolute path means nothing on a phone whose vault
 * sits elsewhere (an iPhone, 2026-12-01). Before a reply is rendered, every
 * pointer that resolves to a file in this vault becomes an Obsidian link,
 * `[[02 Journal/…md|Today was amazing]]`, and a picture becomes an embed,
 * `![[…png]]`. Code is left as written. A pointer that resolves to nothing is
 * left alone, except a broken Markdown link, which keeps only its words.
 *
 * Pure: the caller passes `resolve`, which answers with a vault path or null. */

const WEB = /^(?:https?|mailto|obsidian|tel):/i;
const MD_LINK = /(!?)\[((?:[^[\]]|\[[^[\]]*\])*)\]\(\s*(<[^>]*>|[^)]*?)\s*\)/g;
const FILE_URL = /\bfile:\/\/[^\s)<>\]`]+/g;
const ABS_PATH = /(^|[\s(“"'])((?:\/(?:Users|home|private|var|Volumes|mnt|storage)\/|[A-Za-z]:\\)[^\n`<>|]*?\.(?:md|canvas|base|pdf|png|jpe?g|gif|webp|svg|mp4|mov|m4a|mp3))(?=$|[\s).,;:!?”"'])/g;
const IMAGE = /\.(?:png|jpe?g|gif|webp|svg)$/i;

export type ResolveVaultPath = (raw: string) => string | null;

function decode(target: string): string {
  let t = target.trim().replace(/^<|>$/g, '').replace(/^file:\/\//i, '');
  try {
    t = decodeURI(t);
  } catch {
    // A stray % is a character in a file name, not an escape.
  }
  return t.replace(/\\/g, '/');
}

function label(text: string): string {
  return text.replace(/[|\]]/g, ' ').replace(/\s+/g, ' ').trim();
}

function base(path: string): string {
  const name = path.split('/').pop() ?? path;
  return name.replace(/\.(md|canvas|base)$/i, '');
}

function linkFor(path: string, words: string | null, embed: boolean): string {
  if (embed) return `![[${path}]]`;
  const shown = words ? label(words) : '';
  return shown && shown !== path && shown !== base(path) ? `[[${path}|${shown}]]` : `[[${path}]]`;
}

function prose(text: string, resolve: ResolveVaultPath): string {
  let out = text.replace(MD_LINK, (whole, bang: string, words: string, target: string) => {
    const raw = target.replace(/\s+["'(][^"')]*["')]$/, '');
    if (!raw || WEB.test(raw.trim())) return whole;
    const path = resolve(decode(raw));
    if (path) return linkFor(path, words, bang === '!' && IMAGE.test(path));
    // Not in this vault: a target Markdown cannot read keeps its words only.
    return /\s/.test(raw.trim()) || /^\/|^file:/i.test(raw.trim()) ? words : whole;
  });
  out = out.replace(FILE_URL, (whole) => {
    const path = resolve(decode(whole));
    return path ? linkFor(path, null, IMAGE.test(path)) : whole;
  });
  out = out.replace(ABS_PATH, (whole, lead: string, raw: string) => {
    const path = resolve(decode(raw));
    return path ? `${lead}${linkFor(path, null, false)}` : whole;
  });
  return out;
}

/** Inline code spans on one line stay as written; the prose between them is linked. */
function line(text: string, resolve: ResolveVaultPath): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const tick = text.indexOf('`', i);
    if (tick < 0) { out += prose(text.slice(i), resolve); break; }
    out += prose(text.slice(i, tick), resolve);
    let run = 0;
    while (text[tick + run] === '`') run++;
    const fence = '`'.repeat(run);
    const close = text.indexOf(fence, tick + run);
    if (close < 0) { out += text.slice(tick); break; }
    out += text.slice(tick, close + run);
    i = close + run;
  }
  return out;
}

/** Every pointer into this vault in a reply, as a link that opens it. */
export function linkVaultPaths(markdown: string, resolve: ResolveVaultPath): string {
  const lines = markdown.split('\n');
  let fence: string | null = null;
  for (let k = 0; k < lines.length; k++) {
    const text = lines[k] ?? '';
    const open = /^\s{0,3}(`{3,}|~{3,})/.exec(text);
    const marker = open ? (open[1] ?? '') : '';
    if (fence !== null) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && text.trim() === marker) fence = null;
      continue;
    }
    if (marker) { fence = marker; continue; }
    if (/^( {4}|\t)/.test(text)) continue;
    lines[k] = line(text, resolve);
  }
  return lines.join('\n');
}

/**
 * A path as the model wrote it, found in this vault. An absolute path from the
 * computer is read from its end: the longest tail that is a file here wins, so
 * the same answer resolves on the computer and on a phone whose vault lives
 * elsewhere. `exists` says whether a vault-relative path is a file.
 */
export function resolveAgainstVault(raw: string, exists: (path: string) => boolean): string | null {
  const clean = raw.replace(/^\.\//, '').replace(/\/+$/, '');
  if (!clean) return null;
  if (exists(clean)) return clean;
  const parts = clean.split('/').filter((p) => p.length > 0);
  for (let i = 1; i < parts.length; i++) {
    const tail = parts.slice(i).join('/');
    if (exists(tail)) return tail;
  }
  return null;
}
