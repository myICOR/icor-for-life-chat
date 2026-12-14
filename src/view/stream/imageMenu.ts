/* A MENU ON EVERY PICTURE IN THE CHAT (2.3.2, ICOR-87).
 *
 * Feedback, 14 Dec 2026: a picture in the chat could not be right-clicked, so a
 * screenshot a bot showed could not be copied into an email. Now a right click
 * (a long press on a phone) on any picture, in the transcript or full size in
 * the lightbox, opens Obsidian's own menu with what Obsidian's image menu
 * offers: Copy image, and for a file of the vault Open in new tab, Reveal file
 * in navigation and Copy link. The choices are imageMenuRules.ts.
 *
 * Copy image puts a PNG on the clipboard through the web clipboard
 * (ClipboardItem), which Obsidian's window has on the computer and on a phone
 * alike, so no Electron module is needed. Whatever the picture was (a JPEG, a
 * WebP, an SVG), it is drawn once onto a canvas and copied as PNG: that is the
 * one image type every mail program and chat app takes from the clipboard. */

import { FileSystemAdapter, Menu, Notice, Platform, TFile, requestUrl, type App } from 'obsidian';
import { LONG_PRESS_MS, LONG_PRESS_SLOP, actionLabel, imageActions, isWebSrc, mimeFromPath, vaultPathFromSrc, type ImageSource } from './imageMenuRules';

interface FileExplorer { revealInFolder?(file: TFile): void }
type LooseApp = App & { internalPlugins?: { getEnabledPluginById?(id: string): FileExplorer | null } };

function explorer(app: App): FileExplorer | null {
  const fe = (app as LooseApp).internalPlugins?.getEnabledPluginById?.('file-explorer') ?? null;
  return fe && typeof fe.revealInFolder === 'function' ? fe : null;
}

/** The vault file behind a picture in the chat: the embed's own link first, else its resource URL.
 *  Never throws: a picture whose file cannot be found is still a picture (copy works, the file entries do not show),
 *  and opening it full size must never depend on this. */
export function imageSourceOf(app: App, img: HTMLImageElement, sourcePath: string): ImageSource {
  const src = img.currentSrc || img.src;
  try {
    const link = img.closest('.internal-embed')?.getAttribute('src');
    if (link) {
      const file = app.metadataCache?.getFirstLinkpathDest(link.split('#')[0] ?? link, sourcePath);
      if (file) return { path: file.path, src };
    }
    const adapter = app.vault?.adapter;
    const base = adapter instanceof FileSystemAdapter ? adapter.getBasePath() : '';
    const path = vaultPathFromSrc(src, base);
    return { path: path && app.vault.getAbstractFileByPath(path) instanceof TFile ? path : null, src };
  } catch {
    return { path: null, src };
  }
}

/** The picture's bytes, as a Blob of its own type. */
async function bytesOf(app: App, source: ImageSource): Promise<Blob> {
  if (source.path) {
    const file = app.vault.getAbstractFileByPath(source.path);
    if (file instanceof TFile) return new Blob([await app.vault.readBinary(file)], { type: mimeFromPath(file.path) });
  }
  if (isWebSrc(source.src)) {
    // requestUrl, not fetch: a picture on another site would be refused to fetch by CORS.
    const res = await requestUrl({ url: source.src });
    return new Blob([res.arrayBuffer], { type: res.headers['content-type'] ?? 'image/png' });
  }
  // A picture the person pasted into the composer: its bytes are in its data: URL.
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(source.src);
  if (m) {
    const body = m[2] ? atob(m[3] ?? '') : decodeURIComponent(m[3] ?? '');
    const bytes = new Uint8Array(body.length);
    for (let i = 0; i < body.length; i++) bytes[i] = body.charCodeAt(i);
    return new Blob([bytes], { type: m[1] });
  }
  throw new Error('this picture has no file to read.');
}

/** Any picture as a PNG: drawn once on a canvas unless it already is one. */
async function asPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;
  const url = URL.createObjectURL(blob);
  try {
    const img = createEl('img');
    img.src = url;
    await img.decode();
    const canvas = createEl('canvas');
    canvas.width = img.naturalWidth || 1;
    canvas.height = img.naturalHeight || 1;
    canvas.getContext('2d')?.drawImage(img, 0, 0);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture could not be drawn.'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Puts the picture on the clipboard as a PNG. The ClipboardItem is made at once, with the PNG
 *  still on its way, because Safari (Obsidian on an iPhone or iPad) only allows a clipboard write
 *  that starts inside the tap itself. */
export async function copyImage(app: App, doc: Document, source: ImageSource): Promise<void> {
  const win = doc.defaultView ?? window;
  const png = (async (): Promise<Blob> => asPng(await bytesOf(app, source)))();
  try {
    await win.navigator.clipboard.write([new win.ClipboardItem({ 'image/png': png })]);
    new Notice('Image copied');
  } catch (err) {
    new Notice(`The image could not be copied: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Opens the menu for one picture at a point on the screen. */
export function showImageMenu(app: App, doc: Document, at: { x: number; y: number }, source: ImageSource, sourcePath: string): void {
  const fe = explorer(app);
  const file = source.path ? app.vault.getAbstractFileByPath(source.path) : null;
  const menu = new Menu();
  for (const action of imageActions(source, { canReveal: !!fe })) {
    const { title, icon } = actionLabel(action, source);
    menu.addItem((item) => item.setTitle(title).setIcon(icon).onClick(() => {
      switch (action) {
        case 'copy-image': void copyImage(app, doc, source); break;
        case 'open-tab': if (file instanceof TFile) void app.workspace.getLeaf('tab').openFile(file); break;
        case 'reveal': if (file instanceof TFile) fe?.revealInFolder?.(file); break;
        case 'copy-link': {
          const text = file instanceof TFile ? app.fileManager.generateMarkdownLink(file, sourcePath) : source.src;
          void (doc.defaultView ?? window).navigator.clipboard.writeText(text).then(() => { new Notice('Link copied'); });
          break;
        }
      }
    }));
  }
  menu.showAtPosition(at, doc);
  /* Over the lightbox too: Obsidian's menus sit below its modal layer, and the
     lightbox is on that layer. A native menu (the desktop setting) is above
     everything anyway; this is for Obsidian's own. */
  (menu as Menu & { dom?: HTMLElement }).dom?.addClass('aic-image-menu');
}

/** Wires the menu onto an element: right click anywhere it is, and a long press on a phone.
 *  `pick` finds the picture under the event and what it is, or null to leave the event alone. */
export function wireImageMenu(
  el: HTMLElement,
  app: App,
  pick: (target: EventTarget | null) => { source: ImageSource; sourcePath: string } | null,
): () => void {
  const doc = el.ownerDocument;
  let lastMenu = 0;
  let suppressClick = false;
  const open = (target: EventTarget | null, x: number, y: number): boolean => {
    const hit = pick(target);
    if (!hit) return false;
    // One menu per gesture: Android sends a contextmenu after the long press has already opened one.
    if (Date.now() - lastMenu < 700) return true;
    lastMenu = Date.now();
    showImageMenu(app, doc, { x, y }, hit.source, hit.sourcePath);
    return true;
  };
  const onContext = (ev: MouseEvent): void => {
    if (open(ev.target, ev.clientX, ev.clientY)) {
      ev.preventDefault();
      ev.stopPropagation();
    }
  };
  el.addEventListener('contextmenu', onContext);

  // A long press, on a phone or tablet: iOS sends no contextmenu at all.
  let timer = 0;
  let start: { x: number; y: number; target: EventTarget | null } | null = null;
  const cancel = (): void => { if (timer) window.clearTimeout(timer); timer = 0; start = null; };
  const onTouchStart = (ev: TouchEvent): void => {
    const t = ev.touches[0];
    if (ev.touches.length !== 1 || !t || !pick(ev.target)) return cancel();
    start = { x: t.clientX, y: t.clientY, target: ev.target };
    timer = window.setTimeout(() => {
      const s = start;
      cancel();
      if (s && open(s.target, s.x, s.y)) suppressClick = true;
    }, LONG_PRESS_MS);
  };
  const onTouchMove = (ev: TouchEvent): void => {
    const t = ev.touches[0];
    if (start && t && Math.hypot(t.clientX - start.x, t.clientY - start.y) > LONG_PRESS_SLOP) cancel();
  };
  // The tap that ends a long press must not also open the picture full size.
  const onClick = (ev: MouseEvent): void => {
    if (!suppressClick) return;
    suppressClick = false;
    ev.preventDefault();
    ev.stopPropagation();
  };
  if (Platform.isMobile) {
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('touchend', cancel);
    el.addEventListener('touchcancel', cancel);
    el.addEventListener('click', onClick, true);
  }
  return () => {
    cancel();
    el.removeEventListener('contextmenu', onContext);
    el.removeEventListener('touchstart', onTouchStart);
    el.removeEventListener('touchmove', onTouchMove);
    el.removeEventListener('touchend', cancel);
    el.removeEventListener('touchcancel', cancel);
    el.removeEventListener('click', onClick, true);
  };
}
