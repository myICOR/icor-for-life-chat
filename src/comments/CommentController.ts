/* COMMENTS ON OPEN CONTENT, the Obsidian half (2.0.6-comments).
 *
 * Select words in a note (Live Preview, source or Reading view), cards on a canvas, or words in a PDF, and a small
 * "Comment" button stands beside the selection (on a canvas it joins the canvas's own selection bar). It opens a
 * box anchored there: the selection as a quote, a field, "To:" with the chat it goes to, Add to chat and Send. The
 * command "Comment on the selection" and the editor's context menu open the same box.
 *
 * Send goes now, through the chat's own send (queued behind a running turn, like a typed message); Add to chat puts
 * it in that chat's box as a quote row with its reply, to gather several before sending. Afterwards the selection is
 * lit faintly for a moment and a notice says where it went, with a link to the chat. Nothing is ever written into
 * the note: the person's words stay theirs.
 *
 * Canvas and PDF selections are read from Obsidian's views, which are not public API: every read is guarded and a
 * view it cannot read simply offers no button. */

import { MarkdownView, Menu, Notice, Platform, TFile, setIcon, setTooltip } from 'obsidian';
import type { ContextPartHandle } from '../icor-kit';
import type { App, Editor, EventRef, WorkspaceLeaf } from 'obsidian';
import type IcorChatPlugin from '../main';
import { ChatView } from '../view/ChatView';
import { VIEW_TYPE_CHAT } from '../constants';
import { frontTab, layoutOf, tabsShowing, typeOf } from '../obsidian/windows';
import { botIdOfViewState, botOfKey } from '../bots/tabs';
import type { QuoteSource } from '../view/stream/quotes';
import {
  TargetMemory, cardTitle, commentRow, defaultTarget, deliverComment, editorLines, headingAbove, linesOfText,
  orderTargets, placeWhere, sentNotice,
} from './comments';
import type { CommentPlace, CommentTarget } from './comments';
import { anchorAt, commentMarker, findLoose, newThreadId, replyMessage } from './threads';
import type { Anchor, CommentThread } from './threads';
import { CommentMarks } from './CommentMarks';
import { ThreadPopover } from './ThreadPopover';
import { startCommentsPart } from './CommentsPart';
import { joinQuoteRows } from '../view/stream/quotes';

/** What was selected, where it is in its file, where it is on screen, and how to light it after a send. */
interface Capture {
  place: CommentPlace;
  quote: string;
  rect: DOMRect;
  doc: Document;
  flash: () => void;
  /** A note's words as they are in its text (2.2.0): a comment sent on them starts a thread. */
  anchor?: Anchor;
}

interface CanvasNodeLike {
  getData?: () => { id: string; type?: string; text?: string; file?: string; url?: string; label?: string };
  id?: string;
  nodeEl?: HTMLElement;
}

interface CanvasViewLike {
  file?: TFile | null;
  containerEl: HTMLElement;
  canvas?: { selection?: Set<CanvasNodeLike> };
  getViewType(): string;
}

interface EditorViewLike {
  coordsAtPos(pos: number): { left: number; right: number; top: number; bottom: number } | null;
  domAtPos(pos: number): { node: Node; offset: number };
}

const MEMORY_KEY = 'icor-agents-comment-targets';
const CANVAS_BTN = 'aic-canvas-comment';

/** Light a range faintly in its own window, then fainter, then not at all (the CSS Highlight API; skipped without it). */
function flashRange(range: Range): void {
  const win = (range.startContainer.ownerDocument?.defaultView ?? window) as unknown as {
    CSS?: { highlights?: Map<string, unknown> };
    Highlight?: new (...ranges: Range[]) => unknown;
  };
  const reg = win.CSS?.highlights;
  const Make = win.Highlight;
  if (!reg || !Make) return;
  reg.set('aic-commented', new Make(range));
  window.setTimeout(() => {
    reg.delete('aic-commented');
    reg.set('aic-commented-fade', new Make(range));
  }, 900);
  window.setTimeout(() => reg.delete('aic-commented-fade'), 2200);
}

function unionRect(rects: DOMRect[]): DOMRect | null {
  const real = rects.filter((r) => r.width || r.height);
  if (!real.length) return null;
  const left = Math.min(...real.map((r) => r.left));
  const top = Math.min(...real.map((r) => r.top));
  const right = Math.max(...real.map((r) => r.right));
  const bottom = Math.max(...real.map((r) => r.bottom));
  return new DOMRect(left, top, right - left, bottom - top);
}

export class CommentController {
  private readonly app: App;
  private readonly memory: TargetMemory;
  private button: HTMLElement | null = null;
  private box: HTMLElement | null = null;
  private boxCleanup: (() => void) | null = null;
  private timer: number | null = null;
  private pointerDown = false;
  /** Words written in a box that closed unsent, for the same file: a stray click loses nothing. */
  private unsent: { path: string; text: string } | null = null;
  private readonly docs = new Set<Document>();
  /** The threads' marks on the notes, the open thread, and Context's Comments part (2.2.0). */
  marks: CommentMarks | null = null;
  private popover: ThreadPopover | null = null;
  private part: ContextPartHandle | null = null;

  constructor(private readonly plugin: IcorChatPlugin) {
    this.app = plugin.app;
    this.memory = new TargetMemory(this.app.loadLocalStorage(MEMORY_KEY) as unknown, (data) => this.app.saveLocalStorage(MEMORY_KEY, data));
  }

  /** Commands, menus and the listeners that raise the button, in every window. */
  register(): void {
    const p = this.plugin;
    p.addCommand({
      id: 'comment-on-selection',
      name: 'Comment on the selection',
      checkCallback: (checking) => {
        const leaf = this.frontLeaf();
        const cap = this.captureFrom(leaf);
        if (!cap) return false;
        if (!checking) this.openBox(cap);
        return true;
      },
    });
    p.registerEvent(this.app.workspace.on('editor-menu', (menu: Menu, editor: Editor, info) => {
      if (!editor.somethingSelected()) return;
      const leaf = info instanceof MarkdownView ? info.leaf : this.frontLeaf();
      menu.addItem((item) => item.setTitle('Comment').setIcon('message-square').setSection('selection').onClick(() => {
        const cap = this.captureFrom(leaf);
        if (cap) this.openBox(cap);
      }));
    }));
    // The canvas's own right-click menus on a selection and on a card (not public API: named events, guarded).
    const ws = this.app.workspace as unknown as { on(name: string, cb: (...args: unknown[]) => unknown): EventRef };
    const canvasMenu = (menu: unknown): void => {
      if (!(menu instanceof Menu)) return;
      const leaf = this.frontLeaf();
      if (!this.captureFrom(leaf)) return;
      menu.addItem((item) => item.setTitle('Comment').setIcon('message-square').onClick(() => {
        const cap = this.captureFrom(leaf);
        if (cap) this.openBox(cap);
      }));
    };
    p.registerEvent(ws.on('canvas:selection-menu', canvasMenu));
    p.registerEvent(ws.on('canvas:node-menu', canvasMenu));
    p.registerEvent(this.app.vault.on('rename', (file, old) => this.memory.rename(old, file.path)));
    this.registerThreads();
    this.watch(document);
    p.registerEvent(this.app.workspace.on('window-open', (_w, win) => this.watch(win.document)));
    p.register(() => this.destroy());
  }

  private watch(doc: Document): void {
    if (this.docs.has(doc)) return;
    this.docs.add(doc);
    const p = this.plugin;
    p.registerDomEvent(doc, 'selectionchange', () => this.schedule());
    p.registerDomEvent(doc, 'pointerdown', (ev: PointerEvent) => {
      const t = ev.target as Node | null;
      if (t && (this.button?.contains(t) || this.box?.contains(t))) return;
      if ((t as Element | null)?.closest?.(`.${CANVAS_BTN}`)) return;
      this.pointerDown = true;
      this.hideButton();
    }, { capture: true });
    p.registerDomEvent(doc, 'pointerup', () => {
      this.pointerDown = false;
      this.schedule();
    }, { capture: true });
    p.registerDomEvent(doc, 'keyup', () => this.schedule());
    p.registerDomEvent(doc, 'scroll', () => {
      if (this.button) this.schedule();
    }, { capture: true, passive: true });
  }

  private schedule(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      if (this.pointerDown || this.box) return;
      this.evaluate();
    }, 150);
  }

  /** The button beside what is selected now, or none. Not on a phone: its own selection bar is there. */
  private evaluate(): void {
    if (Platform.isMobile) return this.hideButton();
    const leaf = this.frontLeaf();
    const cap = this.captureFrom(leaf);
    if (!cap) return this.hideButton();
    if (cap.place.kind === 'canvas' && this.joinCanvasBar(leaf)) return this.hideButton();
    this.showButton(cap);
  }

  /* ------------------------------------------------------------ reading a selection */

  /** The note, canvas or PDF the person used last, in whichever window (the main window's most recent leaf misses a pop-out's). */
  private frontLeaf(): WorkspaceLeaf | null {
    try {
      return frontTab(layoutOf(this.app))?.leaf ?? null;
    } catch {
      return null;
    }
  }

  /** What is selected in a leaf's view, or null (nothing selected, or a view that is not a note, a canvas or a PDF). */
  captureFrom(leaf: WorkspaceLeaf | null): Capture | null {
    const view = leaf?.view;
    if (!view) return null;
    try {
      if (view instanceof MarkdownView && view.file) {
        return view.getMode() === 'preview' ? this.fromReading(view, view.file) : this.fromEditor(view, view.file);
      }
      const type = view.getViewType();
      const file = (view as unknown as { file?: TFile | null }).file ?? null;
      if (!(file instanceof TFile)) return null;
      if (type === 'canvas') return this.fromCanvas(view, file);
      if (type === 'pdf') return this.fromPdf(view.containerEl, file);
    } catch {
      // A view changing under us: no button this time.
    }
    return null;
  }

  private headingAt(file: TFile, line0: number): string | null {
    const headings = this.app.metadataCache.getFileCache(file)?.headings ?? [];
    return headingAbove(headings.map((h) => ({ heading: h.heading, level: h.level, line: h.position.start.line })), line0);
  }

  private fromEditor(view: MarkdownView, file: TFile): Capture | null {
    const editor = view.editor;
    if (!editor.somethingSelected()) return null;
    const quote = editor.getSelection();
    if (!quote.trim()) return null;
    const from = editor.getCursor('from');
    const to = editor.getCursor('to');
    const lines = editorLines(from, to);
    const place: CommentPlace = { kind: 'markdown', path: file.path, heading: this.headingAt(file, from.line), from: lines.from, to: lines.to };
    const cm = (editor as unknown as { cm?: EditorViewLike }).cm ?? null;
    const a = editor.posToOffset(from);
    const b = editor.posToOffset(to);
    let rect: DOMRect | null = null;
    if (cm) {
      const s = cm.coordsAtPos(a);
      const e = cm.coordsAtPos(b);
      if (s && e) rect = new DOMRect(Math.min(s.left, e.left), s.top, Math.max(1, Math.abs(e.right - s.left)), Math.max(1, e.bottom - s.top));
    }
    const doc = view.containerEl.ownerDocument;
    rect ??= (() => {
      const sel = doc.getSelection();
      return sel && sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null;
    })();
    if (!rect) return null;
    const anchor = anchorAt(editor.getValue(), Math.min(a, b), Math.max(a, b));
    const flash = (): void => {
      if (!cm) return;
      try {
        const s = cm.domAtPos(a);
        const e = cm.domAtPos(b);
        const range = doc.createRange();
        range.setStart(s.node, s.offset);
        range.setEnd(e.node, e.offset);
        flashRange(range);
      } catch {
        // The lines were redrawn: no light this time.
      }
    };
    return { place, quote, rect, doc, flash, anchor };
  }

  /** A DOM selection inside an element, as text and a range, or null. */
  private domSelection(root: HTMLElement): { text: string; range: Range } | null {
    const sel = root.ownerDocument.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
    const text = sel.toString();
    return text.trim() ? { text, range: range.cloneRange() } : null;
  }

  private fromReading(view: MarkdownView, file: TFile): Capture | null {
    const root = view.containerEl.querySelector<HTMLElement>('.markdown-reading-view') ?? view.contentEl;
    const hit = this.domSelection(root);
    if (!hit) return null;
    const lines = linesOfText(view.data, hit.text);
    let heading = lines ? this.headingAt(file, lines.from - 1) : null;
    if (!lines) {
      // Not found in the file's text: the heading above it on the page.
      const start = hit.range.startContainer.instanceOf(Element) ? hit.range.startContainer : hit.range.startContainer.parentElement;
      const all = Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'));
      const above = start ? all.filter((h) => h.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).pop() : undefined;
      if (above) heading = `${'#'.repeat(Number(above.tagName.slice(1)) || 1)} ${above.textContent?.trim() ?? ''}`;
    }
    const place: CommentPlace = { kind: 'markdown', path: file.path, heading, from: lines?.from ?? null, to: lines?.to ?? null };
    // The words in the note's text, Markdown and all (2.2.0): the thread's anchor.
    const found = findLoose(view.data, hit.text, lines?.from ?? 1);
    const anchor = found ? anchorAt(view.data, found.from, found.to) : undefined;
    return { place, quote: hit.text, rect: hit.range.getBoundingClientRect(), doc: root.ownerDocument, flash: () => flashRange(hit.range), ...(anchor ? { anchor } : {}) };
  }

  private fromPdf(root: HTMLElement, file: TFile): Capture | null {
    const hit = this.domSelection(root);
    if (!hit) return null;
    const start = hit.range.startContainer.instanceOf(Element) ? hit.range.startContainer : hit.range.startContainer.parentElement;
    const page = Number(start?.closest<HTMLElement>('[data-page-number]')?.dataset.pageNumber ?? '') || null;
    return { place: { kind: 'pdf', path: file.path, page }, quote: hit.text, rect: hit.range.getBoundingClientRect(), doc: root.ownerDocument, flash: () => flashRange(hit.range) };
  }

  private fromCanvas(view: CanvasViewLike, file: TFile): Capture | null {
    const nodes = [...(view.canvas?.selection ?? [])];
    if (!nodes.length) return null;
    const cards: Array<{ id: string; title: string }> = [];
    const els: HTMLElement[] = [];
    for (const n of nodes) {
      const data = n.getData?.();
      const id = data?.id ?? n.id ?? '';
      if (!id) continue;
      cards.push({ id, title: data ? cardTitle(data) : '' });
      if (n.nodeEl) els.push(n.nodeEl);
    }
    if (!cards.length) return null;
    const rect = unionRect(els.map((e) => e.getBoundingClientRect())) ?? view.containerEl.getBoundingClientRect();
    const flash = (): void => {
      for (const el of els) el.addClass('aic-commented');
      // Then the light fades: the transition rides only on the way out, so a selection's own ring never animates.
      window.setTimeout(() => { for (const el of els) { el.addClass('aic-commented-out'); el.removeClass('aic-commented'); } }, 900);
      window.setTimeout(() => { for (const el of els) el.removeClass('aic-commented-out'); }, 2000);
    };
    return { place: { kind: 'canvas', path: file.path, cards }, quote: cards.map((c) => c.title || c.id).join('\n'), rect, doc: view.containerEl.ownerDocument, flash };
  }

  /* ------------------------------------------------------------ the button */

  /** On a canvas, a Comment button in the canvas's own selection bar; false when there is no such bar. */
  private joinCanvasBar(leaf: WorkspaceLeaf | null): boolean {
    const bar = leaf?.view.containerEl.querySelector<HTMLElement>('.canvas-menu');
    if (!bar || !bar.isShown()) return false;
    if (bar.querySelector(`.${CANVAS_BTN}`)) return true;
    const btn = bar.createEl('button', { cls: `clickable-icon ${CANVAS_BTN}`, type: 'button' });
    setIcon(btn, 'message-square');
    btn.setAttr('aria-label', 'Comment');
    setTooltip(btn, 'Comment on the selection', { placement: 'top' });
    btn.addEventListener('click', () => {
      const cap = this.captureFrom(leaf);
      if (cap) this.openBox(cap);
    });
    return true;
  }

  private showButton(cap: Capture): void {
    if (this.button && this.button.ownerDocument !== cap.doc) this.hideButton();
    if (!this.button) {
      const btn = cap.doc.body.createEl('button', { cls: 'aic-commentbtn', type: 'button' });
      setIcon(btn.createSpan({ cls: 'aic-commentbtn__icon' }), 'message-square');
      btn.createSpan({ text: 'Comment' });
      setTooltip(btn, 'Comment on the selection and send it to a chat');
      // The selection stays: the button never takes the focus on a press.
      btn.addEventListener('mousedown', (ev) => ev.preventDefault());
      btn.addEventListener('click', () => {
        const now = this.captureFrom(this.frontLeaf());
        if (now) this.openBox(now);
      });
      this.button = btn;
    }
    const win = cap.doc.defaultView ?? window;
    const w = this.button.offsetWidth || 96;
    const h = this.button.offsetHeight || 28;
    const r = cap.rect;
    const left = Math.max(8, Math.min(r.right + 6, win.innerWidth - w - 8));
    let top = r.bottom + 6;
    if (top + h > win.innerHeight - 8) top = Math.max(8, r.top - h - 6);
    // Off screen (scrolled away): no button.
    if (r.bottom < 0 || r.top > win.innerHeight) return this.hideButton();
    this.button.setCssStyles({ left: `${Math.round(left)}px`, top: `${Math.round(top)}px` });
  }

  private hideButton(): void {
    this.button?.remove();
    this.button = null;
  }

  /* ------------------------------------------------------------ who gets it */

  /** The chats open now (the one used last first), then every other bot. */
  targets(): CommentTarget[] {
    const open: CommentTarget[] = [];
    try {
      for (const t of layoutOf(this.app).tabs) {
        if (typeOf(t.leaf) !== VIEW_TYPE_CHAT) continue;
        const v = t.leaf.view instanceof ChatView ? t.leaf.view : null;
        const key = v ? v.commentKey : botIdOfViewState(t.leaf.getViewState(), VIEW_TYPE_CHAT);
        if (!key) continue;
        open.push({ key, label: this.labelFor(key, v), open: true, time: t.time });
      }
    } catch {
      // The layout could not be read: the bots alone.
    }
    const bots = this.plugin.bots.bots.filter((b) => !b.hidden).map((b) => ({ id: b.id, name: b.name }));
    return orderTargets(open, bots);
  }

  private labelFor(key: string, view: ChatView | null): string {
    const bot = this.plugin.bots.byId(botOfKey(key));
    if (bot && key.includes('#')) {
      const n = this.plugin.bots.nested(bot.id, key.slice(key.indexOf('#') + 1));
      return `${bot.name} · ${n?.name ?? 'session'}`;
    }
    if (bot) return bot.name;
    return view?.getDisplayText() || 'Chat';
  }

  /** The chat behind a target: its open view, one at work without a tab, or a bot's chat opened in the background. */
  private async chatFor(t: CommentTarget): Promise<ChatView> {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
      const loaded = leaf.view instanceof ChatView ? leaf.view : null;
      if (loaded?.commentKey === t.key) return loaded;
      if (!loaded && botIdOfViewState(leaf.getViewState(), VIEW_TYPE_CHAT) === t.key) {
        await leaf.loadIfDeferred();
        if (leaf.view instanceof ChatView) return leaf.view;
      }
    }
    const held = this.plugin.host.peek(t.key);
    if (held) return held;
    const bot = botOfKey(t.key);
    if (t.key.includes('#')) {
      const view = await this.plugin.openNested(bot, t.key.slice(t.key.indexOf('#') + 1), { focus: false });
      if (view) return view;
    } else if (this.plugin.bots.byId(bot)) {
      return this.plugin.botChatView(bot);
    }
    throw new Error(`${t.label} is no longer open`);
  }

  /** Bring a chat to the front, from the notice's link. */
  private async showChat(t: CommentTarget, view: ChatView): Promise<void> {
    if (view.leaf.view === view && this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT).includes(view.leaf)) {
      await this.app.workspace.revealLeaf(view.leaf);
      this.app.workspace.setActiveLeaf(view.leaf, { focus: true });
      return;
    }
    const bot = botOfKey(t.key);
    if (t.key.includes('#')) await this.plugin.openNested(bot, t.key.slice(t.key.indexOf('#') + 1));
    else await this.plugin.openBot(bot);
  }

  /* ------------------------------------------------------------ the box */

  openBox(cap: Capture): void {
    this.hideButton();
    this.closeBox();
    const doc = cap.doc;
    const win = doc.defaultView ?? window;
    const list = this.targets();
    let target = defaultTarget(list, this.memory.get(cap.place.path), this.plugin.bots.lead?.id ?? null);

    const box = doc.body.createDiv({ cls: 'aic-comment' });
    box.setAttr('role', 'dialog');
    box.setAttr('aria-label', 'Comment on the selection');
    const where = placeWhere(cap.place);
    const name = cap.place.path.split('/').pop()?.replace(/\.md$/i, '') ?? cap.place.path;
    box.createDiv({ cls: 'aic-comment__where', text: where ? `${name} · ${where}` : name });
    box.createDiv({ cls: 'aic-comment__quote', text: cap.quote.replace(/\n{3,}/g, '\n\n').trim() });
    const field = box.createEl('textarea', { cls: 'aic-comment__input' });
    field.rows = 2;
    field.placeholder = 'Your comment';
    field.setAttr('aria-label', 'Your comment');
    if (this.unsent?.path === cap.place.path) field.value = this.unsent.text;
    const foot = box.createDiv({ cls: 'aic-comment__foot' });
    const to = foot.createEl('button', { cls: 'aic-comment__to ik-btn ik-btn--sm ik-btn--ghost', type: 'button' });
    to.setAttr('aria-haspopup', 'menu');
    const paintTo = (): void => {
      to.empty();
      to.createSpan({ cls: 'aic-comment__to-label', text: target ? `To: ${target.label}` : 'To: no chat' });
      setIcon(to.createSpan({ cls: 'aic-comment__chev' }), 'chevron-down');
      to.setAttr('aria-label', target ? `Send to ${target.label}. Choose another chat` : 'Choose a chat');
    };
    paintTo();
    to.addEventListener('click', (ev) => {
      const menu = new Menu();
      list.forEach((t) => {
        menu.addItem((item) => item
          .setTitle(t.label)
          .setIcon(t.open ? 'message-circle' : 'bot')
          .setChecked(t.key === target?.key)
          .setSection(t.open ? 'open' : 'bots')
          .onClick(() => {
            target = t;
            paintTo();
            field.focus();
          }));
      });
      if (!list.length) menu.addItem((item) => item.setTitle('No bots yet').setDisabled(true));
      menu.showAtMouseEvent(ev);
    });
    foot.createDiv({ cls: 'aic-comment__space' });
    const add = foot.createEl('button', { cls: 'aic-comment__add ik-btn ik-btn--sm ik-btn--ghost', type: 'button', text: 'Add to chat' });
    setTooltip(add, 'Add it to the chat\'s message, to send with other comments');
    const send = foot.createEl('button', { cls: 'aic-comment__send', type: 'button' });
    setIcon(send, 'arrow-up');
    send.setAttr('aria-label', 'Send');
    setTooltip(send, 'Send (↵)');
    const sync = (): void => {
      const empty = field.value.trim().length === 0 || !target;
      send.disabled = empty;
      add.disabled = empty;
    };
    sync();
    const go = (how: 'send' | 'add'): void => {
      const words = field.value.trim();
      if (!words || !target) return;
      const t = target;
      this.unsent = null;
      this.closeBox();
      void this.deliver(cap, words, t, how);
    };
    field.addEventListener('input', () => {
      sync();
      field.setCssStyles({ height: 'auto' });
      field.setCssStyles({ height: `${Math.min(field.scrollHeight, 180)}px` });
    });
    field.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        go('send');
      }
    });
    box.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && !ev.isComposing) {
        ev.preventDefault();
        ev.stopPropagation();
        this.keepUnsent(cap.place.path, field.value);
        this.closeBox();
      }
    });
    send.addEventListener('click', () => go('send'));
    add.addEventListener('click', () => go('add'));
    const outside = (ev: PointerEvent): void => {
      const t = ev.target as Node | null;
      if (t && box.contains(t)) return;
      // The picker's menu is not inside the box.
      if ((t as Element | null)?.closest?.('.menu')) return;
      this.keepUnsent(cap.place.path, field.value);
      this.closeBox();
    };
    doc.addEventListener('pointerdown', outside, true);
    this.boxCleanup = () => doc.removeEventListener('pointerdown', outside, true);
    this.box = box;

    // Beside the selection: under it when there is room, else over it, always inside the window.
    const w = box.offsetWidth || 380;
    const h = box.offsetHeight || 200;
    const r = cap.rect;
    const left = Math.max(8, Math.min(r.left, win.innerWidth - w - 8));
    let top = r.bottom + 8;
    if (top + h > win.innerHeight - 8) top = r.top - h - 8;
    if (top < 8) top = Math.max(8, win.innerHeight - h - 8);
    box.setCssStyles({ left: `${Math.round(left)}px`, top: `${Math.round(top)}px` });
    window.setTimeout(() => {
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    }, 0);
  }

  private keepUnsent(path: string, text: string): void {
    this.unsent = text.trim() ? { path, text } : null;
  }

  closeBox(): void {
    this.boxCleanup?.();
    this.boxCleanup = null;
    this.box?.remove();
    this.box = null;
  }

  /** Send the comment, or add it to the chat's box; then the light, the memory and the notice. */
  private async deliver(cap: Capture, words: string, t: CommentTarget, how: 'send' | 'add'): Promise<void> {
    const row = commentRow(cap.place, cap.quote, words);
    let view: ChatView;
    try {
      view = await this.chatFor(t);
    } catch (e) {
      this.unsent = { path: cap.place.path, text: words };
      new Notice(`Not sent: ${e instanceof Error ? e.message : String(e)}. Your comment is kept: open the box again.`);
      return;
    }
    this.memory.set(cap.place.path, t.key);
    cap.flash();
    let text: string;
    if (how === 'add') {
      view.addCommentRow(row);
      text = `Added to your message to ${t.label}.`;
    } else if (cap.place.kind === 'markdown' && cap.anchor && this.plugin.commentThreads) {
      /* A THREAD (2.2.0): the comment goes with its thread's marker, so its chat folds it into one row with the
         answer, and the words are marked on the note until it is resolved. */
      const thread = this.plugin.commentThreads.start({
        id: newThreadId(), path: cap.place.path, anchor: cap.anchor, heading: cap.place.heading,
        chat: t.key, chatLabel: t.label, at: Date.now(), comment: words,
      });
      const message = `${commentMarker(thread.id)}\n${joinQuoteRows([row], '')}`;
      const { queued } = deliverComment({ busy: view.isBusy, send: () => view.sendCommentText(message) }, [row]);
      text = sentNotice(t.label, queued);
    } else {
      const { queued } = deliverComment({ busy: view.isBusy, send: (rows) => view.sendComment(rows) }, [row]);
      text = sentNotice(t.label, queued);
    }
    const frag = createFragment((f) => {
      f.appendText(`${text} `);
      const a = f.createEl('a', { text: 'Open the chat', href: '#' });
      a.addEventListener('click', (ev) => {
        ev.preventDefault();
        void this.showChat(t, view);
      });
    });
    new Notice(frag, 6000);
  }

  /** A comment's place in a sent message, opened: the file, at the line when the place names one. */
  async openSource(src: QuoteSource): Promise<void> {
    const file = this.app.metadataCache.getFirstLinkpathDest(src.path, '') ?? this.app.vault.getAbstractFileByPath(src.path);
    if (!(file instanceof TFile)) {
      new Notice(`${src.path} is no longer in the vault.`);
      return;
    }
    const m = /\blines? (\d+)/.exec(src.where);
    const line = m ? Math.max(0, Number(m[1]) - 1) : null;
    const shown = tabsShowing(layoutOf(this.app), file.path)[0];
    const eState = line !== null ? { line } : undefined;
    if (shown) {
      await this.app.workspace.revealLeaf(shown.leaf);
      this.app.workspace.setActiveLeaf(shown.leaf, { focus: true });
      if (eState) shown.leaf.setEphemeralState(eState);
      return;
    }
    await this.app.workspace.getLeaf('tab').openFile(file, { active: true, ...(eState ? { eState } : {}) });
  }

  /* ------------------------------------------------------------ threads (2.2.0) */

  private registerThreads(): void {
    const store = this.plugin.commentThreads;
    if (!store) return;
    const p = this.plugin;
    this.marks = new CommentMarks(this.app, store, (id, chip) => this.openThread(id, chip));
    p.registerEditorExtension(this.marks.extension);
    this.popover = new ThreadPopover(this.app, {
      reply: (id, words) => void this.replyIn(id, words),
      resolve: (id) => this.resolve(id),
      reopen: (id) => this.reopen(id),
      openChat: (id) => void this.openThreadChat(id),
      found: (t) => this.marks?.isShown(t) ?? null,
    });
    const off = store.on((path) => {
      this.marks?.refresh(path);
      const open = this.popover?.openId;
      const t = open ? store.get(open) : null;
      if (t) this.popover?.update(t);
      this.part?.refresh();
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) if (leaf.view instanceof ChatView) leaf.view.refreshCommentThreads();
    });
    p.register(off);
    p.registerEvent(this.app.vault.on('rename', (file, old) => store.rename(old, file.path)));
    p.registerEvent(this.app.vault.on('delete', (file) => {
      if (file instanceof TFile && file.extension === 'md') store.deleted(file.path);
    }));
    // Reading view draws again when the note changes, when a tab switches mode, and when another note opens.
    /* An editor keeps its marks through edits (they move with the text), so a change to the note redraws only Reading
       view; another note opening or a tab switching mode finds every note's words again. */
    let timer: number | null = null;
    let all = false;
    const again = (path: string | null, full: boolean): void => {
      all ||= full;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        if (all) this.marks?.refresh(null);
        else this.marks?.refreshReading(path);
        all = false;
      }, 120);
    };
    p.register(() => { if (timer !== null) window.clearTimeout(timer); });
    p.registerEvent(this.app.metadataCache.on('changed', (file) => { if (store.openFor(file.path).length) again(file.path, false); }));
    p.registerEvent(this.app.workspace.on('layout-change', () => again(null, true)));
    p.registerEvent(this.app.workspace.on('file-open', () => again(null, true)));
    p.registerEvent(this.app.workspace.on('resize', () => again(null, false)));
    this.app.workspace.onLayoutReady(() => {
      again(null, true);
      this.part = startCommentsPart(p, (t) => void this.goTo(t));
    });
    p.addCommand({
      id: 'comment-threads-of-note',
      name: 'Show the comments on this note',
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== 'md') return false;
        if (!checking) this.part?.show({ open: true });
        return true;
      },
    });
  }

  /** A thread opened beside its margin mark (or a point, when the mark is not drawn). */
  openThread(id: string, near: HTMLElement | DOMRect, doc?: Document): void {
    const t = this.plugin.commentThreads?.get(id);
    if (!t || !this.popover) return;
    if (this.popover.openId === id) {
      this.popover.close();
      return;
    }
    this.popover.open(t, near, doc);
  }

  /** Go to a thread's words on its note (opened if it is not), and open it there. */
  async goTo(t: CommentThread): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(t.path);
    if (!(file instanceof TFile)) {
      new Notice(`${t.path} is no longer in the vault.`);
      return;
    }
    if (!tabsShowing(layoutOf(this.app), t.path).length) await this.app.workspace.getLeaf('tab').openFile(file, { active: true, eState: { line: Math.max(0, t.anchor.line - 1) } });
    const chip = await this.marks?.reveal(t);
    const now = this.plugin.commentThreads?.get(t.id) ?? t;
    if (chip) this.openThread(now.id, chip);
    else {
      // The words changed or are not drawn: the thread opens all the same, in the middle of the window.
      const w = window;
      this.popover?.open(now, new DOMRect(w.innerWidth / 2 + 190, w.innerHeight / 3, 1, 1), document);
    }
  }

  /** The person's reply in a thread: kept, then sent to the thread's chat with its marker. */
  async replyIn(id: string, words: string): Promise<void> {
    const store = this.plugin.commentThreads;
    const t = store?.get(id);
    if (!store || !t) return;
    let view: ChatView;
    try {
      view = await this.chatFor({ key: t.chat, label: t.chatLabel, open: false, time: 0 });
    } catch (e) {
      new Notice(`Not sent: ${e instanceof Error ? e.message : String(e)}.`);
      return;
    }
    store.reply(id, words);
    const { queued } = deliverComment({ busy: view.isBusy, send: () => view.sendCommentText(replyMessage(t, words)) }, []);
    if (queued) new Notice(sentNotice(t.chatLabel, true));
  }

  resolve(id: string): void {
    this.plugin.commentThreads?.resolve(id);
  }

  reopen(id: string): void {
    this.plugin.commentThreads?.reopen(id);
  }

  /** The thread's chat in front, with the thread unfolded. */
  async openThreadChat(id: string): Promise<void> {
    const t = this.plugin.commentThreads?.get(id);
    if (!t) return;
    const target: CommentTarget = { key: t.chat, label: t.chatLabel, open: false, time: 0 };
    let view: ChatView;
    try {
      view = await this.chatFor(target);
    } catch (e) {
      new Notice(`${e instanceof Error ? e.message : String(e)}.`);
      return;
    }
    await this.showChat(target, view);
    view.revealCommentThread(id);
  }

  destroy(): void {
    this.popover?.close();
    this.marks?.destroy();
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.hideButton();
    this.closeBox();
    for (const doc of this.docs) doc.querySelectorAll(`.${CANVAS_BTN}`).forEach((b) => b.remove());
    this.docs.clear();
  }
}
