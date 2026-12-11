/* A COMMENT THREAD, OPENED ON THE NOTE (2.2.0). A click on a thread's margin mark opens it beside the mark: where it
 * is and the words, then its messages (the person's comment and replies, the bot's answers), a reply field, the chat
 * it lives in, and Resolve, which takes the mark off the note (the thread stays in its chat, folded, marked resolved).
 * The look is the comment box's own (aic-comment): one box that floats, its shadow, a hairline, no marker colour. */

import { Component, MarkdownRenderer, setIcon, setTooltip } from 'obsidian';
import type { App } from 'obsidian';
import { threadStateWords } from './threads';
import type { CommentThread } from './threads';
import { relativeTime } from '../view/stream/quotes';

export interface PopoverActions {
  /** The person's reply: sent to the thread's chat. */
  reply(id: string, words: string): void;
  resolve(id: string): void;
  reopen(id: string): void;
  /** The thread's chat, brought to the front with the thread unfolded. */
  openChat(id: string): void;
  /** Whether the thread's words are on the note now (null: unknown). */
  found(t: CommentThread): boolean | null;
}

export class ThreadPopover {
  private box: HTMLElement | null = null;
  private cleanup: (() => void) | null = null;
  private comp: Component | null = null;
  private id: string | null = null;
  /** Words written in the reply field of a thread that closed unsent: a stray click loses nothing. */
  private unsent = new Map<string, string>();

  constructor(private readonly app: App, private readonly actions: PopoverActions) {}

  get openId(): string | null {
    return this.box ? this.id : null;
  }

  /** Open a thread beside an element (its margin mark), or at a point. */
  open(t: CommentThread, near: HTMLElement | DOMRect, doc: Document = near instanceof HTMLElement ? near.ownerDocument : document): void {
    this.close();
    this.id = t.id;
    const win = doc.defaultView ?? window;
    const comp = new Component();
    comp.load();
    this.comp = comp;
    const box = doc.body.createDiv({ cls: 'aic-comment aic-cmt-pop' });
    box.setAttr('role', 'dialog');
    box.setAttr('aria-label', 'Comment thread');
    box.dataset.thread = t.id;
    this.paint(box, t);
    const outside = (ev: PointerEvent): void => {
      const target = ev.target as Node | null;
      if (target && box.contains(target)) return;
      if ((target as Element | null)?.closest?.('.menu, .aic-cmt-chip')) return;
      this.close();
    };
    const keys = (ev: KeyboardEvent): void => {
      if (ev.key !== 'Escape' || ev.isComposing) return;
      ev.preventDefault();
      ev.stopPropagation();
      this.close();
    };
    doc.addEventListener('pointerdown', outside, true);
    box.addEventListener('keydown', keys);
    this.cleanup = () => doc.removeEventListener('pointerdown', outside, true);
    this.box = box;
    // Under the mark's line, its right edge on the mark's, so the commented words stay in view; above when there is no
    // room below, always inside the window.
    const r = near instanceof HTMLElement ? near.getBoundingClientRect() : near;
    const w = box.offsetWidth || 400;
    const h = box.offsetHeight || 260;
    // Inside the note's pane when it is wide enough, else inside the window.
    const pane = near instanceof HTMLElement ? near.closest('.workspace-leaf-content')?.getBoundingClientRect() ?? null : null;
    const lo = pane && pane.width >= w + 16 ? pane.left + 8 : 8;
    const hi = pane && pane.width >= w + 16 ? pane.right - w - 8 : win.innerWidth - w - 8;
    const left = Math.max(lo, Math.min(r.right - w, hi));
    let top = r.bottom + 6;
    if (top + h > win.innerHeight - 8) top = r.top - h - 6;
    if (top < 8) top = Math.max(8, win.innerHeight - h - 8);
    box.setCssStyles({ left: `${Math.round(left)}px`, top: `${Math.round(Math.max(8, top))}px` });
    win.setTimeout(() => box.querySelector<HTMLTextAreaElement>('.aic-comment__input')?.focus(), 0);
  }

  /** The open thread changed (an answer came, it was resolved elsewhere): drawn again, the reply kept. */
  update(t: CommentThread): void {
    if (!this.box || this.id !== t.id) return;
    const field = this.box.querySelector<HTMLTextAreaElement>('.aic-comment__input');
    const had = field?.value ?? '';
    const focused = field ? field.ownerDocument.activeElement === field : false;
    this.comp?.unload();
    this.comp = new Component();
    this.comp.load();
    this.box.empty();
    this.paint(this.box, t);
    const again = this.box.querySelector<HTMLTextAreaElement>('.aic-comment__input');
    if (again) {
      again.value = had;
      if (focused) again.focus();
    }
  }

  private paint(box: HTMLElement, t: CommentThread): void {
    const name = t.path.split('/').pop()?.replace(/\.md$/i, '') ?? t.path;
    const head = box.createDiv({ cls: 'aic-cmt-pop__head' });
    // On its note the note's name would say it twice: the heading the words are under, else the name.
    head.createDiv({ cls: 'aic-comment__where', text: t.heading ? t.heading.replace(/^#+\s*/, '') : name });
    const found = this.actions.found(t);
    const state = head.createSpan({ cls: 'aic-cmt-pop__state', text: threadStateWords(t, found !== false) });
    state.dataset.state = t.state;
    const x = head.createEl('button', { cls: 'aic-cmt-pop__close clickable-icon', type: 'button' });
    setIcon(x, 'x');
    x.setAttr('aria-label', 'Close');
    x.addEventListener('click', () => this.close());
    box.createDiv({ cls: 'aic-comment__quote', text: t.anchor.quote.replace(/\n{3,}/g, '\n\n').trim() });
    const list = box.createDiv({ cls: 'aic-cmt-pop__msgs' });
    const now = Date.now();
    for (const m of t.messages) {
      const row = list.createDiv({ cls: `aic-cmt-msg is-${m.who}` });
      const who = row.createDiv({ cls: 'aic-cmt-msg__who' });
      who.createSpan({ cls: 'aic-cmt-msg__name', text: m.who === 'person' ? 'You' : t.chatLabel });
      who.createSpan({ cls: 'aic-cmt-msg__time', text: relativeTime(m.at, now) });
      const body = row.createDiv({ cls: 'aic-cmt-msg__text markdown-rendered' });
      if (m.who === 'bot' && this.comp) void MarkdownRenderer.render(this.app, m.text, body, t.path, this.comp);
      else body.setText(m.text);
    }
    if (t.state === 'waiting') list.createDiv({ cls: 'aic-cmt-msg is-waiting', text: `${t.chatLabel} is answering…` });
    const fieldRow = box.createDiv({ cls: 'aic-cmt-pop__field' });
    const field = fieldRow.createEl('textarea', { cls: 'aic-comment__input' });
    field.rows = 1;
    field.placeholder = t.state === 'resolved' ? 'Reply to open it again  ↵' : 'Reply  ↵';
    field.setAttr('aria-label', 'Reply in this thread');
    const kept = this.unsent.get(t.id);
    if (kept) field.value = kept;
    const foot = box.createDiv({ cls: 'aic-comment__foot' });
    const chat = foot.createEl('button', { cls: 'aic-cmt-pop__chat ik-btn ik-btn--sm ik-btn--ghost', type: 'button' });
    setIcon(chat.createSpan({ cls: 'aic-cmt-pop__chat-icon' }), 'message-circle');
    chat.createSpan({ text: t.chatLabel });
    chat.setAttr('aria-label', `Open the thread in ${t.chatLabel}`);
    setTooltip(chat, `Open the thread in its chat, ${t.chatLabel}`);
    chat.addEventListener('click', () => {
      this.close();
      this.actions.openChat(t.id);
    });
    foot.createDiv({ cls: 'aic-comment__space' });
    const resolved = t.state === 'resolved';
    const res = foot.createEl('button', { cls: 'aic-cmt-pop__resolve ik-btn ik-btn--sm', type: 'button' });
    setIcon(res.createSpan({ cls: 'aic-cmt-pop__resolve-icon' }), resolved ? 'rotate-ccw' : 'check');
    res.createSpan({ text: resolved ? 'Reopen' : 'Resolve' });
    setTooltip(res, resolved ? 'Mark it on the note again' : 'Take the mark off the note; the thread stays in its chat');
    res.addEventListener('click', () => {
      if (resolved) this.actions.reopen(t.id);
      else {
        this.unsent.delete(t.id);
        this.actions.resolve(t.id);
        this.close();
      }
    });
    // Send beside the field it sends, not beside Resolve.
    const send = fieldRow.createEl('button', { cls: 'aic-comment__send', type: 'button' });
    setIcon(send, 'arrow-up');
    send.setAttr('aria-label', 'Send the reply');
    setTooltip(send, 'Send (↵)');
    const sync = (): void => {
      send.disabled = !field.value.trim();
    };
    sync();
    const go = (): void => {
      const words = field.value.trim();
      if (!words) return;
      field.value = '';
      this.unsent.delete(t.id);
      sync();
      this.actions.reply(t.id, words);
    };
    field.addEventListener('input', () => {
      sync();
      if (field.value.trim()) this.unsent.set(t.id, field.value);
      else this.unsent.delete(t.id);
      field.setCssStyles({ height: 'auto' });
      field.setCssStyles({ height: `${Math.min(field.scrollHeight, 160)}px` });
    });
    field.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        go();
      }
    });
    send.addEventListener('click', go);
    // The newest message in view.
    list.scrollTop = list.scrollHeight;
  }

  close(): void {
    this.cleanup?.();
    this.cleanup = null;
    this.comp?.unload();
    this.comp = null;
    this.box?.remove();
    this.box = null;
    this.id = null;
  }
}
