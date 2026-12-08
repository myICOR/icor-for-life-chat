/* EMBEDS FROM HIDDEN FOLDERS, DRAWN (1.8.0-test.34, ICOR-84). After a reply (or a conversation note in reading view)
 * is rendered, every embed or link whose target is a file in a hidden folder of the vault (`.work/` and the like; the
 * rules are in src/model/hiddenEmbeds.ts) is found again through the vault's adapter, which reads hidden folders too,
 * and drawn the way Obsidian draws an embed: a picture inline (click to enlarge), a film or a sound as a player, a PDF
 * or any other file as a card with Open, Markdown and text as a quoted excerpt with Open. Each is drawn only once it
 * scrolls into view, the media straight from the file (`getResourcePath`), so nothing is copied or moved. */

import { FileSystemAdapter, Modal, Notice, Platform, setIcon } from 'obsidian';
import type { App } from 'obsidian';
import { TEXT_EXCERPT_MAX_FILE, hiddenCandidates, hiddenKind, openAction, realPathAllowed, sizeWords, textExcerpt } from '../model/hiddenEmbeds';
import type { HiddenKind, HiddenPathOptions } from '../model/hiddenEmbeds';
import { maskSecrets } from '../safety/secrets';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME } from '../constants';

export interface HiddenEmbedOptions {
  /** In the chat a picture opens in the chat's own lightbox (it is marked zoomable); elsewhere in a window of its own. */
  chat: boolean;
}

/** What the rules need to know about this vault. */
export function hiddenPathOptions(app: App): HiddenPathOptions {
  const adapter = app.vault.adapter;
  return {
    configDir: app.vault.configDir,
    ...(adapter instanceof FileSystemAdapter ? { basePath: adapter.getBasePath() } : {}),
  };
}

/** The first candidate that is a file, read through the adapter, or null. */
async function findHidden(app: App, candidates: string[]): Promise<{ path: string; size: number | null } | null> {
  const adapter = app.vault.adapter;
  for (const c of candidates) {
    try {
      const stat = await adapter.stat(c);
      if (stat?.type === 'file' && (await realInside(app, c))) return { path: c, size: typeof stat.size === 'number' ? stat.size : null };
    } catch {
      // Not there, or not readable: the next one.
    }
  }
  return null;
}

/**
 * On a computer, the file the path really is (symlinks followed) must be inside the vault and pass the same rules
 * (security review, 1.8.0-test.34): a link in `.work/` to `.obsidian/`, `.icor-for-life/.env` or a file outside the
 * vault shows nothing. On a phone or tablet there is no file system to ask, and no symlink a bot made there.
 */
async function realInside(app: App, path: string): Promise<boolean> {
  return (await realOf(app, path)).ok;
}

/** The real file behind a path on a computer: whether it may be shown, where it is, and whether the path is a link. */
async function realOf(app: App, path: string): Promise<{ ok: boolean; real: string | null; link: boolean }> {
  const adapter = app.vault.adapter;
  if (!Platform.isDesktopApp || !(adapter instanceof FileSystemAdapter)) return { ok: true, real: null, link: false };
  try {
    type Fs = { promises?: { realpath(p: string): Promise<string>; lstat(p: string): Promise<{ isSymbolicLink(): boolean }> } };
    const fs = (window as unknown as { require?: (m: string) => Fs }).require?.('fs');
    if (!fs?.promises?.realpath || !fs.promises.lstat) return { ok: false, real: null, link: false };
    const full = `${adapter.getBasePath()}/${path}`;
    const base = await fs.promises.realpath(adapter.getBasePath());
    const real = await fs.promises.realpath(full);
    const link = (await fs.promises.lstat(full)).isSymbolicLink() || real.replace(/\\/g, '/') !== `${base.replace(/\\/g, '/')}/${path}`;
    return { ok: realPathAllowed(real, base, hiddenPathOptions(app)), real, link };
  } catch {
    return { ok: false, real: null, link: false };
  }
}

/** Runs `draw` once `el` is near the screen (or at once where there is no IntersectionObserver). */
function whenVisible(el: HTMLElement, draw: () => void): void {
  const IO = (el.win as unknown as { IntersectionObserver?: typeof IntersectionObserver } | undefined)?.IntersectionObserver;
  if (!IO) {
    draw();
    return;
  }
  const io = new IO((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    draw();
  }, { rootMargin: '400px 0px' });
  io.observe(el);
}

/**
 * OPEN, SAFELY (security review, 1.8.0-test.34 and .35). A picture, a film or a sound opens inside Obsidian; a
 * document that only shows (PDF, Markdown, text, CSV, JSON) with this computer's app for it, unless it is a link;
 * anything else (a web page, a program, a script, an app, an unknown kind) is only shown in its folder, with a notice,
 * and never opened or run.
 */
async function openHidden(app: App, path: string): Promise<void> {
  const real = await realOf(app, path);
  if (!real.ok) return;
  const name = path.split('/').pop() ?? path;
  let action = openAction(path);
  /* A link is never opened with an app (security review, 1.8.0-test.35): `.work/report.pdf` that points at a script
     would be opened by the script's own type. The real file's kind must agree too; otherwise it is only shown. */
  if (action === 'app' && (real.link || (real.real !== null && openAction(real.real) !== 'app'))) action = 'reveal';
  if (action === 'inside') {
    new HiddenMediaModal(app, app.vault.adapter.getResourcePath(path), name, hiddenKind(path)).open();
    return;
  }
  const adapter = app.vault.adapter;
  if (!Platform.isDesktopApp || !(adapter instanceof FileSystemAdapter)) return;
  const req = (window as unknown as { require?: (m: string) => { shell?: { openPath?: (p: string) => Promise<string>; showItemInFolder?: (p: string) => void } } }).require;
  const shell = req?.('electron')?.shell;
  const full = `${adapter.getBasePath()}/${path}`;
  if (action === 'app') {
    // The real file, checked above, opened by its own path (never by the name the bot gave it).
    await shell?.openPath?.(real.real ?? full);
    return;
  }
  shell?.showItemInFolder?.(full);
  new Notice(`${name} is shown in its folder. ICOR Agents opens only pictures, films, sounds and documents, never a program or a script.`);
}

/** A picture full size, or a film or a sound playing, inside Obsidian. */
class HiddenMediaModal extends Modal {
  constructor(app: App, private readonly src: string, private readonly alt: string, private readonly kind: HiddenKind = 'image') {
    super(app);
  }

  override onOpen(): void {
    this.modalEl.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    this.modalEl.addClass('aic-modal', 'aic-hidden-embed__modal');
    this.titleEl.setText(this.alt);
    if (this.kind === 'video') this.contentEl.createEl('video', { cls: 'aic-hidden-embed__full', attr: { src: this.src, controls: '', playsinline: '' } });
    else if (this.kind === 'audio') this.contentEl.createEl('audio', { cls: 'aic-hidden-embed__full', attr: { src: this.src, controls: '' } });
    else this.contentEl.createEl('img', { cls: 'aic-hidden-embed__full', attr: { src: this.src, alt: this.alt } });
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}

function openButton(app: App, into: HTMLElement, path: string): void {
  if (!Platform.isDesktopApp) return;
  const b = into.createEl('button', { cls: 'ik-btn ik-btn--ghost ik-btn--sm aic-hidden-embed__open', text: 'Open' });
  b.setAttr('aria-label', openAction(path) === 'reveal' ? `Show ${path.split('/').pop() ?? path} in its folder` : `Open ${path.split('/').pop() ?? path}`);
  if (openAction(path) === 'reveal') b.setText('Show in folder');
  b.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    void openHidden(app, path);
  });
}

function card(app: App, box: HTMLElement, path: string, kind: HiddenKind, size: number | null): HTMLElement {
  const head = box.createDiv({ cls: 'aic-hidden-embed__card' });
  setIcon(head.createSpan({ cls: 'aic-hidden-embed__icon' }), kind === 'pdf' ? 'file-text' : kind === 'text' ? 'file-text' : 'file');
  const words = head.createDiv({ cls: 'aic-hidden-embed__words' });
  words.createDiv({ cls: 'aic-hidden-embed__name', text: path.split('/').pop() ?? path });
  words.createDiv({ cls: 'aic-hidden-embed__where', text: [kind === 'pdf' ? 'PDF' : '', sizeWords(size), path].filter(Boolean).join(' · ') });
  openButton(app, head, path);
  return head;
}

/** One hidden file drawn into `box` as its kind is shown. */
async function draw(app: App, box: HTMLElement, path: string, size: number | null, opts: HiddenEmbedOptions, width: string | null): Promise<void> {
  const kind = hiddenKind(path);
  const name = path.split('/').pop() ?? path;
  const src = app.vault.adapter.getResourcePath(path);
  box.addClass(`is-${kind}`);
  switch (kind) {
    case 'image': {
      const img = box.createEl('img', { cls: 'aic-hidden-embed__img', attr: { src, alt: name, loading: 'lazy', decoding: 'async' } });
      if (width && /^\d{1,4}$/.test(width)) img.setAttr('width', width);
      if (opts.chat) {
        // The chat's lightbox opens every picture marked zoomable (StreamRenderer).
        img.addClass('aic-zoomable');
        img.tabIndex = 0;
        img.setAttr('role', 'button');
        img.setAttr('aria-label', `Open ${name} full size`);
      } else {
        img.addClass('is-clickable');
        img.addEventListener('click', () => new HiddenMediaModal(app, src, name).open());
      }
      return;
    }
    case 'video':
      box.createEl('video', { cls: 'aic-hidden-embed__video', attr: { src, controls: '', preload: 'metadata', playsinline: '' } });
      return;
    case 'audio':
      box.createEl('audio', { cls: 'aic-hidden-embed__audio', attr: { src, controls: '', preload: 'metadata' } });
      return;
    case 'text': {
      card(app, box, path, kind, size);
      if (size !== null && size > TEXT_EXCERPT_MAX_FILE) return;
      try {
        const text = await app.vault.adapter.read(path);
        const ex = textExcerpt(text);
        const quote = box.createEl('blockquote', { cls: 'aic-hidden-embed__excerpt' });
        // A key or a token in the file is never shown (the person's keys by value, the rest by their shape).
        quote.setText(maskSecrets(ex.text) + (ex.more ? '\n…' : ''));
      } catch {
        // Unreadable: the card alone.
      }
      return;
    }
    default:
      card(app, box, path, kind, size);
  }
}

/**
 * Every embed and link in `root` that points into a hidden folder, drawn from the file itself. Anything else is left
 * exactly as Obsidian drew it. Safe to call twice: a drawn one is not drawn again.
 */
export function renderHiddenEmbeds(root: HTMLElement, app: App, sourcePath: string, opts: HiddenEmbedOptions): void {
  // No vault to read from (a test fixture): nothing to draw.
  if (!(app as Partial<App> | undefined)?.vault?.adapter) return;
  const rules = hiddenPathOptions(app);
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('.internal-embed'))) {
    if (el.closest('.aic-hidden-embed')) continue;
    const target = el.getAttribute('src') ?? '';
    const candidates = hiddenCandidates(target, sourcePath, rules);
    if (!candidates.length) continue;
    const width = el.getAttribute('width');
    const box = createDiv({ cls: 'aic-hidden-embed' });
    box.setAttr('data-path', candidates[0]!);
    el.replaceWith(box);
    whenVisible(box, () => void (async () => {
      const found = await findHidden(app, candidates);
      if (!found) {
        box.addClass('is-missing');
        box.setText(`"${target.split('|')[0]}" could not be found.`);
        return;
      }
      box.setAttr('data-path', found.path);
      await draw(app, box, found.path, found.size, opts, width);
    })());
  }
  for (const a of Array.from(root.querySelectorAll<HTMLAnchorElement>('a.internal-link'))) {
    if (a.hasClass('aic-hidden-link')) continue;
    const target = a.getAttribute('data-href') ?? a.getAttribute('href') ?? '';
    const candidates = hiddenCandidates(target, sourcePath, rules);
    if (!candidates.length) continue;
    a.addClass('aic-hidden-link');
    a.removeClass('is-unresolved');
    // Obsidian would open a new note by that name: the file opens the safe way instead (openHidden).
    a.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      void (async () => {
        const found = await findHidden(app, candidates);
        if (found) await openHidden(app, found.path);
      })();
    }, true);
  }
}

/** Whether a note is a conversation note (reading view draws hidden embeds there only). */
export function isConversationNote(frontmatter: unknown): boolean {
  return !!frontmatter && typeof frontmatter === 'object' && (frontmatter as { type?: unknown }).type === 'conversation';
}
