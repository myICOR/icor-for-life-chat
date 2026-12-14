import { lookup, capture, excerpt } from './icor';
import type { RangeRead } from './icor';
/* WHAT A BOT SEES AND DOES IN OBSIDIAN ITSELF. Claude Code runs beside
 * Obsidian, not in it: it reads and writes the vault's files, but it could not
 * tell which note the person has in front of them, nor put one there. Feedback,
 * 2026-11-29, after a voice call: "the bot doesn't see what actually is going
 * on inside Obsidian in real time and it seems it doesn't have the right
 * tools" (0.23.0: on_screen, open_note). Then Holista's own request after a
 * brainstorm call, 08 Workbench/2026-11-29 AI Chat Bots/request-canvas-
 * awareness.md (0.24.0): the selected cards of a canvas, where the cursor is,
 * unsaved edits, showing a place, editing a board, Obsidian's link index,
 * commands, notices and which plugins are on.
 *
 * The canvas, a PDF's page and a view's state are not public API: every read
 * of them is guarded and falls back to saying it is not known. */

import { MarkdownView, Notice, TFile, normalizePath } from 'obsidian';
import type { App, WorkspaceLeaf } from 'obsidian';
import type { ObsidianBridge, ShowInput } from '../provider/types';
import { applyCanvasActions, cardSummary, describeCanvas, layoutWarnings, newCanvasId } from './canvasData';
import type { Box, CanvasAction, CanvasData, CanvasNodeData } from './canvasData';
import { artifactEntry, noteBody } from '../web/artifact';
import { chatTab, fileOf, frontTab, layoutOf, placeNewTab, tabsShowing, typeOf, whereText } from './windows';
import type { Layout, TabInfo } from './windows';

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/* ---------------------------------------------------------- the canvas */

/** An element as far as measuring it goes: layout sizes, which the board's zoom does not scale. */
interface ElLike {
  scrollHeight: number;
  clientHeight: number;
  offsetHeight?: number;
  querySelector?(selector: string): ElLike | null;
}

/** A card on the live board. Not public API. */
interface LiveNode {
  getData?: () => CanvasNodeData;
  contentEl?: ElLike;
  moveAndResize?(box: { x: number; y: number; width: number; height: number }): void;
}

/** The parts of Obsidian's canvas this file uses. Not public API. */
interface CanvasLike {
  nodes: Map<string, LiveNode>;
  selection: Set<{ getData?: () => CanvasNodeData; id?: string }>;
  getData(): CanvasData;
  setData?(data: CanvasData): void;
  importData?(data: CanvasData, clear?: boolean): void;
  pushHistory?(data: CanvasData): void;
  history?: { data?: unknown[] };
  requestSave?(pushHistory?: boolean): void;
  getViewportBBox?(): Box;
  deselectAll?(): void;
  select?(node: unknown): void;
  selectOnly?(node: unknown): void;
  zoomToSelection?(): void;
  zoomToFit?(): void;
  zoomToBbox?(box: Box): void;
}

function canvasOf(leaf: WorkspaceLeaf | null): CanvasLike | null {
  const view = leaf?.view as unknown as { getViewType?: () => string; canvas?: unknown } | undefined;
  if (!view || view.getViewType?.() !== 'canvas') return null;
  const c = view.canvas as CanvasLike | undefined;
  return c && typeof c.getData === 'function' && c.nodes instanceof Map ? c : null;
}

function selectedIds(c: CanvasLike): string[] {
  try {
    return [...c.selection].map((n) => n.getData?.().id ?? n.id ?? '').filter(Boolean);
  } catch {
    return [];
  }
}

function viewportOf(c: CanvasLike): Box | null {
  try {
    return c.getViewportBBox?.() ?? null;
  } catch {
    return null;
  }
}

/** A moment for the board to draw what it was given: a text card's words render after setData. */
const settle = (ms = 120): Promise<void> => new Promise((done) => window.setTimeout(done, ms));

function paddingY(el: ElLike): number {
  try {
    const view = (el as unknown as { ownerDocument?: Document }).ownerDocument?.defaultView;
    if (!view) return 0;
    const st = view.getComputedStyle(el as unknown as Element);
    return (parseFloat(st.paddingTop) || 0) + (parseFloat(st.paddingBottom) || 0);
  } catch {
    return 0;
  }
}

/**
 * The height a rendered text card needs to show all of its text, or null when it is not drawn (out of view, not
 * mounted yet). Obsidian drew text cards taller than the height set, over the row below (9 Dec 2026), so the card
 * is measured as rendered: what overflows its scroll area is added; a card with room to spare shrinks to its text.
 */
export function measuredTextHeight(node: LiveNode | undefined, current: number): number | null {
  const content = node?.contentEl;
  if (!content) return null;
  const scroller = content.querySelector?.('.markdown-preview-view') ?? content;
  if (!scroller.clientHeight) return null;
  const chrome = current - scroller.clientHeight;
  if (scroller.scrollHeight > scroller.clientHeight + 1) return Math.ceil(current + scroller.scrollHeight - scroller.clientHeight);
  const sizer = scroller.querySelector?.('.markdown-preview-sizer');
  if (!sizer?.offsetHeight) return null;
  return Math.ceil(chrome + sizer.offsetHeight + paddingY(scroller));
}

/** Brings the live board to `after`: each card that moved or changed size, through the card itself (no redraw, no
 *  undo step); the whole board again only when a line changed or a card cannot be reached. */
function reshape(c: CanvasLike, before: CanvasData, after: CanvasData): void {
  const old = new Map(before.nodes.map((n) => [n.id, n]));
  const sameLines = before.edges.length === after.edges.length && after.edges.every((e, i) => before.edges[i]?.id === e.id && before.edges[i]?.fromSide === e.fromSide && before.edges[i]?.toSide === e.toSide);
  const moves: Array<[LiveNode, CanvasNodeData]> = [];
  let whole = !sameLines || before.nodes.length !== after.nodes.length;
  for (const n of after.nodes) {
    const o = old.get(n.id);
    if (!o) whole = true;
    else if (o.x !== n.x || o.y !== n.y || o.width !== n.width || o.height !== n.height) {
      const live = c.nodes.get(n.id);
      if (live && typeof live.moveAndResize === 'function') moves.push([live, n]);
      else whole = true;
    }
  }
  if (whole) {
    if (typeof c.setData === 'function') c.setData(after);
    else c.importData?.(after, true);
    return;
  }
  for (const [live, n] of moves) live.moveAndResize?.({ x: n.x, y: n.y, width: n.width, height: n.height });
}

/* ------------------------------------------------------- the workspace */

function resolveFile(app: App, raw: string): TFile | null {
  const wanted = raw.trim().replace(/^\[\[|\]\]$/g, '').split('|')[0]?.trim() ?? '';
  if (!wanted) return null;
  const byPath = app.vault.getAbstractFileByPath(normalizePath(wanted));
  if (byPath instanceof TFile) return byPath;
  return app.metadataCache.getFirstLinkpathDest(wanted.replace(/#.*$/, ''), '');
}

/** The tab that shows a file, in any window (the one on show first), loaded when Obsidian had not loaded it yet. */
async function liveLeafFor(app: App, file: TFile): Promise<TabInfo | null> {
  const t = tabsShowing(layoutOf(app), file.path)[0] ?? null;
  if (t && (t.leaf as unknown as { isDeferred?: boolean }).isDeferred) await t.leaf.loadIfDeferred();
  return t;
}

async function bringToFront(app: App, t: TabInfo | WorkspaceLeaf): Promise<void> {
  const leaf = 'leaf' in t ? t.leaf : t;
  await app.workspace.revealLeaf(leaf);
  app.workspace.setActiveLeaf(leaf, { focus: true });
  // A tab in another window: that window comes forward too.
  try {
    const win = 'leaf' in t ? t.window.win : null;
    win?.focus();
  } catch {
    // The window could not take focus; the tab is shown in it all the same.
  }
}

interface Opened {
  leaf: WorkspaceLeaf;
  /** It was open already and is now on show. */
  reused: boolean;
  /** Where it is, in words: "Window 2 (bots), right group". */
  where: string;
}

/** A new, empty place for a file: beside the chat, never on top of it (windows.ts placeNewTab). */
function newLeaf(app: App, chatLeaf: WorkspaceLeaf | null, beside: TabInfo | null): WorkspaceLeaf {
  const ws = app.workspace;
  if (beside) return ws.createLeafBySplit(beside.leaf, 'vertical');
  const layout = layoutOf(app);
  const chat = chatTab(layout, chatLeaf);
  const place = placeNewTab(layout, chat);
  if (place.kind === 'split') return ws.createLeafBySplit(place.beside, 'vertical');
  if (place.kind === 'group') {
    const anchor = place.group.current ?? place.group.leaves[0];
    if (anchor) {
      // An empty tab is used as it is, the way Obsidian itself does.
      if (typeOf(anchor) === 'empty') return anchor;
      ws.setActiveLeaf(anchor, { focus: false });
    }
  }
  const leaf = ws.getLeaf('tab');
  // Never in the chat's own group: if Obsidian put it there after all, it goes beside the chat instead.
  const parent = (l: WorkspaceLeaf): unknown => (l as unknown as { parent?: unknown }).parent;
  if (chat && parent(leaf) === parent(chat.leaf)) {
    leaf.detach();
    return ws.createLeafBySplit(chat.leaf, 'vertical');
  }
  return leaf;
}

/** Opens a file: the tab it is already in, in any window, else a new tab beside the chat; or a split beside the one in front. */
async function openFile(app: App, chatLeaf: WorkspaceLeaf | null, file: TFile, how: { newTab?: boolean; beside?: boolean } = {}): Promise<Opened> {
  const open = how.newTab || how.beside ? null : await liveLeafFor(app, file);
  if (open) {
    await bringToFront(app, open);
    return { leaf: open.leaf, reused: true, where: whereText(open) };
  }
  const front = how.beside ? frontTab(layoutOf(app)) : null;
  const leaf = newLeaf(app, chatLeaf, front);
  await leaf.openFile(file);
  const t = layoutOf(app).info(leaf);
  if (t) await bringToFront(app, t);
  else await bringToFront(app, leaf);
  return { leaf, reused: false, where: t ? whereText(t) : 'a new tab' };
}

/** What open_note and show say they did. */
function openedText(file: TFile, o: Opened): string {
  return o.reused ? `${file.path} was already open in ${o.where}; brought to front.` : `Opened ${file.path} in a new tab in ${o.where}; it is in front now.`;
}

/* ------------------------------------------ a web page, and an artifact (2.0.10) */

/** Opens a vault page (its vault path) in the system browser, the fallback; true when it opened. Desktop only. */
export type PageBrowser = (path: string) => Promise<boolean>;

export const PAGE_IN_BROWSER = 'Opened in your browser: turn on ICOR Interface to open pages inside Obsidian.';
export const PAGE_NEEDS_INTERFACE = 'Turn on ICOR Interface to open pages inside Obsidian.';

const isWebPage = (file: TFile): boolean => /^html?$/i.test(file.extension);

/**
 * The view Obsidian opens a file of this extension in, as Obsidian's own `openFile` asks (the extension as written);
 * null when none is registered, undefined when the registry cannot be asked. `viewRegistry` is not public API.
 */
function viewTypeFor(app: App, extension: string): string | null | undefined {
  const reg = (app as unknown as { viewRegistry?: { getTypeByExtension?: (e: string) => string | undefined } }).viewRegistry;
  if (typeof reg?.getTypeByExtension !== 'function') return undefined;
  try {
    return reg.getTypeByExtension(extension) || null;
  } catch {
    return undefined;
  }
}

export type PageOpened = { how: 'obsidian'; opened: Opened } | { how: 'browser' } | { how: 'none'; reason: string };

/**
 * Opens a file inside Obsidian, the way open_note does: the tab it is in already, in any window, else a new tab
 * beside the chat. A web page opens in the view registered for .html (ICOR Interface's sandboxed tab). With no
 * such view, Obsidian itself would hand the page to the system's default app and leave an empty tab behind, so
 * the page goes to the system browser here instead, and a notice says how to keep pages inside Obsidian.
 */
export async function openPage(app: App, chatLeaf: WorkspaceLeaf | null, file: TFile, opts: { newTab?: boolean; browser?: PageBrowser | null; notice?: (text: string) => void } = {}): Promise<PageOpened> {
  if (isWebPage(file) && viewTypeFor(app, file.extension) === null) {
    const notice = opts.notice ?? ((t: string) => new Notice(t));
    if (opts.browser && (await opts.browser(file.path).catch(() => false))) {
      notice(PAGE_IN_BROWSER);
      return { how: 'browser' };
    }
    notice(PAGE_NEEDS_INTERFACE);
    return { how: 'none', reason: PAGE_NEEDS_INTERFACE };
  }
  return { how: 'obsidian', opened: await openFile(app, chatLeaf, file, { newTab: opts.newTab }) };
}

/** What open_note says of a page it opened or could not open. */
function pageText(file: TFile, r: PageOpened): string {
  if (r.how === 'obsidian') return openedText(file, r.opened);
  const why = `no view in Obsidian shows .${file.extension} files (ICOR Interface is off, or its "Open HTML files in Obsidian" is off); the person was told to turn on ICOR Interface to open pages inside Obsidian.`;
  return r.how === 'browser' ? `${file.path} opened in the person's browser, not in Obsidian: ${why}` : `${file.path} did not open: ${why}`;
}

export interface ArtifactPorts {
  /** The system browser, for a page when no view in Obsidian shows .html; absent off the desktop. */
  browser?: PageBrowser | null;
  notice?: (text: string) => void;
  /** The chat it was asked from, so the page opens beside it; none from the command palette. */
  chatLeaf?: WorkspaceLeaf | null;
}

/**
 * "Open artifact" (2.0.10): the page of an artifact note (`type: artifact`) inside Obsidian. Its `entry` beside the
 * note, or by default `<note name>.html`, `index.html`, the note itself (web/artifact.ts); a web page in the view
 * for .html, a Markdown entry as the note. Says what it did, in words; every refusal is also a notice.
 */
export async function openArtifact(app: App, note: TFile | null, ports: ArtifactPorts = {}): Promise<string> {
  const notice = ports.notice ?? ((t: string) => new Notice(t));
  const fm = note ? app.metadataCache.getFileCache(note)?.frontmatter : undefined;
  if (!note || fm?.type !== 'artifact') {
    const t = 'Open an artifact note first (a note with type: artifact).';
    notice(t);
    return t;
  }
  const fileAt = (p: string): TFile | null => {
    const f = app.vault.getAbstractFileByPath(p);
    return f instanceof TFile ? f : null;
  };
  const blank = fm.entry === undefined || fm.entry === null || (typeof fm.entry === 'string' && !fm.entry.trim());
  const hasBody = blank ? noteBody(await app.vault.cachedRead(note).catch(() => '')).length > 0 : false;
  const entry = artifactEntry(note.path, fm.entry, (p) => fileAt(p) !== null, hasBody);
  const file = entry.ok ? fileAt(entry.path) : null;
  if (!entry.ok || !file) {
    const t = entry.ok ? `The page ${entry.path} is not there.` : entry.reason;
    notice(t);
    return t;
  }
  const r = await openPage(app, ports.chatLeaf ?? null, file, { browser: ports.browser, notice });
  return r.how === 'obsidian' ? openedText(file, r.opened) : r.how === 'browser' ? PAGE_IN_BROWSER : r.reason;
}

/** The headings above a line, outermost first: "## Plan > ### This week". */
function headingPath(app: App, file: TFile, line: number): string {
  const headings = app.metadataCache.getFileCache(file)?.headings ?? [];
  const stack: Array<{ level: number; text: string }> = [];
  for (const h of headings) {
    if (h.position.start.line > line) break;
    while (stack.length && (stack[stack.length - 1]?.level ?? 0) >= h.level) stack.pop();
    stack.push({ level: h.level, text: h.heading });
  }
  return stack.map((h) => `${'#'.repeat(h.level)} ${h.text}`).join(' > ');
}

function viewState(leaf: WorkspaceLeaf): string {
  try {
    const state = JSON.stringify(leaf.getViewState().state ?? {});
    const eph = JSON.stringify((leaf as unknown as { getEphemeralState?: () => unknown }).getEphemeralState?.() ?? {});
    return `state ${clip(state, 400)}${eph && eph !== '{}' ? `, view ${clip(eph, 300)}` : ''}`;
  } catch {
    return 'state not known';
  }
}

/** A note in an editor: where the cursor is, what is selected, and whether it has edits not saved yet. */
async function describeNote(app: App, view: MarkdownView, file: TFile): Promise<string[]> {
  const lines: string[] = [];
  const editor = view.editor;
  const cursor = editor.getCursor();
  const under = headingPath(app, file, cursor.line);
  lines.push(`Cursor: line ${cursor.line + 1}${under ? `, under ${under}` : ''}${view.getMode?.() === 'preview' ? ' (reading view)' : ''}.`);
  const selected = editor.getSelection();
  if (selected.trim()) {
    const from = editor.getCursor('from').line + 1;
    const to = editor.getCursor('to').line + 1;
    lines.push(`Selected (line ${from === to ? from : `${from}-${to}`}): "${clip(selected.trim(), 3000)}"`);
  }
  try {
    const saved = await app.vault.cachedRead(file);
    if (saved !== editor.getValue()) lines.push('It has edits not saved yet: read_open gives the text as it is on screen.');
  } catch {
    // Nothing to compare with.
  }
  return lines;
}

/** A PDF's page and the text selected in it, when the viewer says. */
function describePdf(leaf: WorkspaceLeaf): string[] {
  const lines: string[] = [];
  try {
    const viewer = (leaf.view as unknown as { viewer?: { child?: { pdfViewer?: { pdfViewer?: { currentPageNumber?: number; pagesCount?: number } } } } }).viewer;
    const pdf = viewer?.child?.pdfViewer?.pdfViewer;
    if (pdf?.currentPageNumber) lines.push(`Page ${pdf.currentPageNumber}${pdf.pagesCount ? ` of ${pdf.pagesCount}` : ''}.`);
    const doc = leaf.view.containerEl.ownerDocument;
    const sel = doc.getSelection();
    if (sel && sel.toString().trim() && leaf.view.containerEl.contains(sel.anchorNode)) lines.push(`Selected: "${clip(sel.toString().trim(), 3000)}"`);
  } catch {
    lines.push('The page is not known.');
  }
  return lines;
}

/** A canvas: its cards, what is selected, what is in view. */
function describeOpenCanvas(c: CanvasLike, all: boolean): string {
  try {
    return describeCanvas(c.getData(), selectedIds(c), viewportOf(c), all);
  } catch {
    return 'The board could not be read.';
  }
}

/* ------------------------------------------------------------- bridge */

/** A tab in a line of on_screen: "04 Notes/Plan.md (markdown)", "Funnela (chat)", "empty tab". */
function tabText(t: TabInfo): string {
  const type = typeOf(t.leaf);
  if (t.path) return `${t.path} (${type})`;
  if (type === 'empty') return 'empty tab';
  let name = type;
  try {
    name = t.leaf.getDisplayText() || type;
  } catch {
    // Its type is enough.
  }
  return t.chat ? `${clip(name, 60)} (chat)` : `${clip(name, 60)} (${type})`;
}

/** The cards selected on a canvas that is on show but not in front, in one line, or nothing. */
function selectionLine(t: TabInfo): string {
  const c = canvasOf(t.leaf);
  if (!c) return '';
  try {
    const ids = selectedIds(c);
    if (!ids.length) return '';
    const nodes = c.getData().nodes.filter((n) => ids.includes(n.id));
    return `; selected on it (${nodes.length}): ${nodes.slice(0, 8).map((n) => cardSummary(n, 120)).join('; ')}`;
  } catch {
    return '';
  }
}

/** Every window and its tab groups, each group's shown tab first: what on_screen lists after what is in front. */
function windowLines(layout: Layout, front: TabInfo | null): string[] {
  const lines: string[] = [];
  for (const w of layout.windows) {
    for (const g of layout.groups.filter((x) => x.window === w)) {
      const tabs = layout.tabs.filter((t) => t.group === g);
      // A sidebar only when it holds a file; its chats and panels are not tabs the person reads.
      if (g.sidebar && !tabs.some((t) => t.path)) continue;
      const shown = tabs.find((t) => t.shown) ?? tabs[0];
      if (!shown) continue;
      const rest = tabs.filter((t) => t !== shown && (t.path || t.chat));
      const mark = (t: TabInfo): string => (t === front ? ', in front' : '');
      lines.push(`- ${whereText(g)}: ${tabText(shown)}${mark(shown)}${shown === front ? '' : selectionLine(shown)}${rest.length ? `; behind it: ${rest.map((t) => `${tabText(t)}${mark(t)}`).join('; ')}` : ''}`);
    }
  }
  return lines;
}

export interface BridgeOptions {
  pending?: () => unknown;
  /** The chat the tools are called from, so a note opens beside it and never on top of it. */
  chatLeaf?: () => WorkspaceLeaf | null;
  /** The system browser, for a web page when no view in Obsidian shows .html (2.0.10); without it such a page does not open. */
  pageBrowser?: PageBrowser | null;
}

export function obsidianBridge(app: App, options: BridgeOptions = {}): ObsidianBridge {
  const chatLeaf = (): WorkspaceLeaf | null => {
    try {
      return options.chatLeaf?.() ?? null;
    } catch {
      return null;
    }
  };

  const findCanvas = async (path?: string): Promise<{ c: CanvasLike; file: TFile } | string> => {
    if (path) {
      const file = resolveFile(app, path);
      if (!file) return `There is no canvas at "${path}".`;
      if (file.extension !== 'canvas') return `${file.path} is not a canvas.`;
      const leaf = (await liveLeafFor(app, file))?.leaf ?? (await openFile(app, chatLeaf(), file)).leaf;
      const c = canvasOf(leaf);
      return c ? { c, file } : `${file.path} is open but its board could not be reached.`;
    }
    const front = frontTab(layoutOf(app));
    if (front && (front.leaf as unknown as { isDeferred?: boolean }).isDeferred) await front.leaf.loadIfDeferred();
    const c = front ? canvasOf(front.leaf) : null;
    const file = front ? fileOf(front.leaf) : null;
    return c && file ? { c, file } : 'No canvas is in front. Name the canvas, or open it first.';
  };

  return {
    lookup: (input) => lookup(app, input, options.pending),
    capture: (input) => capture(app, input),
    async onScreen(): Promise<string> {
      const layout = layoutOf(app);
      const front = frontTab(layout);
      const leaf = front?.leaf ?? null;
      const file = leaf ? fileOf(leaf) : null;
      const lines = [`Vault: ${app.vault.getName()}`];
      if (!leaf || !file || !front) {
        lines.push(front?.path ? `In front: ${front.path} (not loaded yet), in ${whereText(front)}` : 'In front: nothing (the chat, or an empty tab).');
      } else {
        const type = leaf.view.getViewType();
        lines.push(`In front: ${file.path} (${type}), in ${whereText(front)}`);
        if (leaf.view instanceof MarkdownView) lines.push(...(await describeNote(app, leaf.view, file)));
        else if (canvasOf(leaf)) lines.push(describeOpenCanvas(canvasOf(leaf) as CanvasLike, false));
        else if (type === 'pdf') lines.push(...describePdf(leaf));
        else lines.push(`View ${viewState(leaf)}`);
      }
      const many = layout.windows.length > 1;
      lines.push(`Open tabs${many ? `, in ${layout.windows.length} windows` : ''} (each group's shown tab first):`, ...windowLines(layout, front));
      // Views of plugins that are open beside the notes (the Planner, the Journal, a dashboard), with what they say they show.
      const side: string[] = [];
      for (const t of layout.tabs) {
        if (t.path || t.chat) continue;
        const ty = typeOf(t.leaf);
        if (['empty', 'file-explorer', 'search', 'tag', 'bookmarks', 'outline', 'backlink', 'outgoing-link', 'all-properties', 'file-properties'].includes(ty)) continue;
        side.push(`${ty}${many ? ` (${whereText(t)})` : ''}: ${viewState(t.leaf)}`);
      }
      if (side.length) lines.push(`Other views open: ${side.slice(0, 6).join(' | ')}`);
      return lines.join('\n');
    },

    async openNote(raw: string, newTab: boolean): Promise<string> {
      const file = resolveFile(app, raw);
      if (!file) return `There is no note or file at "${raw.trim()}". Use its path in the vault, for example "04 Notes/Name.md".`;
      return pageText(file, await openPage(app, chatLeaf(), file, { newTab, browser: options.pageBrowser ?? null }));
    },

    async readOpen(path?: string, range?: RangeRead): Promise<string> {
      let file: TFile | null = null;
      let t: TabInfo | null = null;
      if (path) {
        file = resolveFile(app, path);
        if (file) t = await liveLeafFor(app, file);
      } else {
        t = frontTab(layoutOf(app));
        if (t && (t.leaf as unknown as { isDeferred?: boolean }).isDeferred) await t.leaf.loadIfDeferred();
        file = t ? fileOf(t.leaf) ?? (t.path ? resolveFile(app, t.path) : null) : null;
      }
      if (!file) return path ? `There is no note or file at "${path}".` : 'Nothing is in front.';
      const leaf = t?.leaf ?? null;
      const where = t && layoutOf(app).windows.length > 1 ? ` (${whereText(t)})` : '';
      const c = leaf ? canvasOf(leaf) : null;
      if (c) return `${file.path}, as on screen${where}:\n${describeOpenCanvas(c, true)}`;
      if (leaf?.view instanceof MarkdownView) {
        const text = leaf.view.editor.getValue();
        const saved = await app.vault.cachedRead(file).catch(() => text);
        return `${file.path}, as in the editor${where}${saved === text ? '' : ' (with edits not saved yet)'}:\n\n${excerpt(text, range)}`;
      }
      if (file.extension === 'md' || file.extension === 'canvas' || file.extension === 'base') return `${file.path} (${leaf ? 'open, read' : 'not open'}, from disk):\n\n${excerpt(await app.vault.cachedRead(file), range)}`;
      return `${file.path} is a ${file.extension} file; open it to see it, or read it from disk.`;
    },

    async show(input: ShowInput): Promise<string> {
      const file = resolveFile(app, input.path);
      if (!file) return `There is no note or file at "${input.path}".`;
      const opened = await openFile(app, chatLeaf(), file, { beside: input.beside === true });
      const leaf = opened.leaf;
      const lead = openedText(file, opened);
      const c = canvasOf(leaf);
      if (c) {
        const ids = (input.cards ?? []).filter((id) => c.nodes.has(id));
        if (!ids.length) {
          c.zoomToFit?.();
          return `${lead}${input.cards?.length ? ` No card ${input.cards.join(', ')} on it.` : ''}`;
        }
        try {
          c.deselectAll?.();
          for (const id of ids) c.select?.(c.nodes.get(id));
          c.zoomToSelection?.();
        } catch {
          return `${lead} The cards could not be selected.`;
        }
        return `${lead} ${ids.join(', ')} selected and in view.`;
      }
      if (!(leaf.view instanceof MarkdownView)) return lead;
      const editor = leaf.view.editor;
      let line = input.line ? input.line - 1 : -1;
      let to = input.toLine ? input.toLine - 1 : -1;
      if (input.heading) {
        const want = input.heading.replace(/^#+\s*/, '').trim().toLowerCase();
        const headings = app.metadataCache.getFileCache(file)?.headings ?? [];
        const i = headings.findIndex((h) => h.heading.trim().toLowerCase() === want);
        const h = headings[i] ?? headings.find((x) => x.heading.toLowerCase().includes(want));
        if (!h) return `${lead} It has no heading "${input.heading}".`;
        line = h.position.start.line;
        const next = headings.slice(headings.indexOf(h) + 1).find((x) => x.level <= h.level);
        if (to < 0) to = (next ? next.position.start.line : editor.lineCount()) - 1;
      }
      if (line < 0) return lead;
      line = Math.min(line, editor.lineCount() - 1);
      to = Math.max(line, Math.min(to < 0 ? line : to, editor.lineCount() - 1));
      if (input.select) editor.setSelection({ line, ch: 0 }, { line: to, ch: editor.getLine(to).length });
      else editor.setCursor({ line, ch: 0 });
      editor.scrollIntoView({ from: { line, ch: 0 }, to: { line: to, ch: 0 } }, true);
      return `${lead} At line ${line + 1}${input.select ? `, lines ${line + 1}-${to + 1} selected` : ''}.`;
    },

    async canvasEdit(path: string | undefined, actions: readonly CanvasAction[]): Promise<string> {
      const found = await findCanvas(path);
      if (typeof found === 'string') return found;
      const { c, file } = found;
      const made: string[] = [];
      const opts = { selected: selectedIds(c), viewport: viewportOf(c) };
      let before: CanvasData;
      let result;
      try {
        before = c.getData();
        result = applyCanvasActions(before, actions, {
          ...opts,
          newId: () => {
            const id = newCanvasId();
            made.push(id);
            return id;
          },
        });
      } catch (error) {
        return `The board could not be read: ${error instanceof Error ? error.message : String(error)}`;
      }
      /** The same actions again with measured heights, making the same ids. */
      const again = (heights: ReadonlyMap<string, number>) => {
        let i = 0;
        return applyCanvasActions(before, actions, { ...opts, heights, newId: () => made[i++] ?? newCanvasId() });
      };
      let warnings: string[] = [];
      try {
        const steps = c.history?.data?.length ?? -1;
        if (result.changed) {
          if (typeof c.setData === 'function') c.setData(result.data);
          else if (typeof c.importData === 'function') c.importData(result.data, true);
          else return 'This Obsidian has no way to change the board in place; nothing was changed.';
        }
        const select = result.select?.filter((id) => c.nodes.has(id)) ?? [];
        if (select.length) {
          c.deselectAll?.();
          for (const id of select) c.select?.(c.nodes.get(id));
        }
        if (result.zoom === 'all') c.zoomToFit?.();
        else if (result.zoom && result.zoom.length) {
          c.deselectAll?.();
          for (const id of result.zoom) c.select?.(c.nodes.get(id));
          c.zoomToSelection?.();
        } else if (select.length) c.zoomToSelection?.();
        if (result.changed && result.autoHeight.some((id) => c.nodes.get(id)?.contentEl)) {
          /* Text cards sized to their text as Obsidian drew it (2.0.7): measured once they are on screen, then the
             same actions again with those heights, so what was placed below or beside them moves too. */
          await settle();
          const heights = new Map<string, number>();
          for (const id of result.autoHeight) {
            const card = result.data.nodes.find((n) => n.id === id);
            const h = card ? measuredTextHeight(c.nodes.get(id), card.height) : null;
            if (h && h > 20) heights.set(id, h);
          }
          if (heights.size) {
            const second = again(heights);
            reshape(c, result.data, second.data);
            result = second;
          }
        }
        if (result.changed) {
          /* Exactly one step on the board's own undo. Measured on Obsidian 1.15:
             requestSave() records a step at once and another when its timer
             fires, so one edit took two undos; setData may record one itself.
             So: a step only if setData did not, then a save that records none. */
          if ((c.history?.data?.length ?? -1) === steps) c.pushHistory?.(c.getData());
          c.requestSave?.(false);
          warnings = layoutWarnings(c.getData(), result.touched);
        }
      } catch (error) {
        return `The board did not take the change: ${error instanceof Error ? error.message : String(error)}`;
      }
      return [`${file.path}:`, ...result.report, ...(warnings.length ? ['Check the layout:', ...warnings.map((w) => `- ${w}`)] : [])].join('\n');
    },

    links(path: string): string {
      const file = resolveFile(app, path);
      if (!file) return `There is no note at "${path}".`;
      const resolved = app.metadataCache.resolvedLinks;
      const back = Object.entries(resolved).filter(([, to]) => to[file.path]).map(([from]) => from).sort();
      const out = Object.keys(resolved[file.path] ?? {}).sort();
      const missing = Object.keys(app.metadataCache.unresolvedLinks[file.path] ?? {}).sort();
      const cache = app.metadataCache.getFileCache(file);
      const aliases = cache?.frontmatter?.aliases as unknown;
      const tags = [...new Set([...(cache?.tags ?? []).map((t) => t.tag), ...((cache?.frontmatter?.tags as unknown[] | undefined) ?? []).map((t) => `#${String(t)}`)])];
      const lines = [`${file.path}`];
      lines.push(`Linked from (${back.length}): ${back.slice(0, 80).join('; ') || 'nothing'}`);
      lines.push(`Links to (${out.length}): ${out.slice(0, 80).join('; ') || 'nothing'}`);
      if (missing.length) lines.push(`Links to notes that do not exist yet: ${missing.join('; ')}`);
      if (Array.isArray(aliases) && aliases.length) lines.push(`Aliases: ${aliases.join(', ')}`);
      if (tags.length) lines.push(`Tags: ${tags.join(' ')}`);
      const headings = cache?.headings ?? [];
      if (headings.length) lines.push(`Headings: ${headings.slice(0, 40).map((h) => `${'#'.repeat(h.level)} ${h.heading}`).join(' | ')}`);
      return lines.join('\n');
    },

    plugins(): string {
      const p = (app as unknown as { plugins?: { enabledPlugins?: Set<string>; manifests?: Record<string, { name: string; version: string }> } }).plugins;
      const on = [...(p?.enabledPlugins ?? new Set<string>())].sort().map((id) => {
        const m = p?.manifests?.[id];
        return m ? `${m.name} (${id}) ${m.version}` : id;
      });
      const core = (app as unknown as { internalPlugins?: { plugins?: Record<string, { enabled?: boolean }> } }).internalPlugins?.plugins ?? {};
      const coreOn = Object.entries(core).filter(([, v]) => v.enabled).map(([id]) => id).sort();
      return [`Community plugins on (${on.length}): ${on.join('; ') || 'none'}`, `Core plugins on: ${coreOn.join(', ') || 'not known'}`].join('\n');
    },

    notify(text: string, seconds = 6): string {
      new Notice(clip(text, 400), Math.max(2, Math.min(30, seconds)) * 1000);
      return 'Shown.';
    },

    commands(query: string): string {
      const list = (app as unknown as { commands?: { listCommands?: () => Array<{ id: string; name: string }> } }).commands?.listCommands?.() ?? [];
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const hits = list.filter((c) => words.every((w) => `${c.id} ${c.name}`.toLowerCase().includes(w))).slice(0, 40);
      return hits.length ? hits.map((c) => `${c.id}: ${c.name}`).join('\n') : `No command matches "${query}".`;
    },

    async runCommand(id: string): Promise<string> {
      const commands = (app as unknown as { commands?: { executeCommandById?: (id: string) => boolean; commands?: Record<string, unknown> } }).commands;
      if (!commands?.commands?.[id]) return `There is no command ${id}. Find it with commands first.`;
      const ran = commands.executeCommandById?.(id) ?? false;
      return ran ? `Ran ${id}.` : `${id} did not run here (it may need a note in front, or the right view).`;
    },

    closeTab(path: string): string {
      const file = resolveFile(app, path);
      if (!file) return `There is no note or file at "${path}".`;
      const layout = layoutOf(app);
      const tabs = tabsShowing(layout, file.path);
      // Counted per window before any closes: closing a window's last tab closes the window.
      const per = new Map<string, number>();
      for (const t of tabs) per.set(t.window.label, (per.get(t.window.label) ?? 0) + 1);
      for (const t of tabs) t.leaf.detach();
      if (!tabs.length) return `${file.path} was not open.`;
      const where = layout.windows.length > 1 ? ` (${[...per].map(([w, n]) => `${n} in ${w}`).join(', ')})` : '';
      return `Closed ${tabs.length} tab${tabs.length === 1 ? '' : 's'} with ${file.path}${where}; the file is unchanged.`;
    },
  };
}
