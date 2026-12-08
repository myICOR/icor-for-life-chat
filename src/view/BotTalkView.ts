/* THE CONVERSATION BETWEEN TWO BOTS, INSIDE THE CHAT (1.8.0-test.10).
 *
 * Feedback, 4 Dec 2026: clicking a "Messaged" or "Message from" line opens the conversation between the two: both faces
 * and names in the head ("Holista ⇄ Werkstatt"), each message with its bot's face and its name small in the bot's
 * colour, and a Close back to where you were. A nested session is its name with its bot's face.
 *
 * It takes the panel the way a helper's work does (SubagentInline): the conversation, its pins and the message box
 * rest out of sight, and come back where they were. Its messages are the plugin's record of the exchanges between
 * the two (bot-messages.json), so it reads the same after a reload, and it follows a new exchange or an answer as it
 * comes. Keyboard: it opens with Close focused, Tab walks it, Esc closes and gives the focus back to the line. */

import { MarkdownRenderer } from 'obsidian';
import type { App, Component } from 'obsidian';
import type { Exchange, Party } from '../bots/botMessages';
import type { StreamFace } from './stream/StreamRenderer';
import { nameColour } from '../bots/face';

export interface TalkDeps {
  app: App;
  owner: Component;
  party: (p: Party) => { name: string; color: string | null } | null;
  face: (wrap: HTMLElement, bot: string, size: number) => StreamFace | null;
  between: (a: Party, b: Party) => Exchange[];
  /** Calls back on every change to the record; gives back how to stop. */
  subscribe: (fn: () => void) => () => void;
}

/** "14:07", or "4 Dec, 14:07" for another day. */
export function talkTime(at: number, now = Date.now()): string {
  const d = new Date(at);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const today = new Date(now);
  if (d.toDateString() === today.toDateString()) return hm;
  return `${d.getDate()} ${d.toLocaleString('en', { month: 'short' })}, ${hm}`;
}

export class BotTalkView {
  private el: HTMLElement | null = null;
  private faces: StreamFace[] = [];
  /** The messages' faces, drawn again with them. */
  private bodyFaces: StreamFace[] = [];
  private unsubscribe: (() => void) | null = null;
  private scrollTop = 0;
  private returnFocus: HTMLElement | null = null;

  constructor(private readonly root: HTMLElement, private readonly scroller: HTMLElement, private readonly deps: TalkDeps) {}

  get isOpen(): boolean {
    return this.el !== null;
  }

  open(self: Party, other: Party, focusId: string | null, from: HTMLElement | null): void {
    if (!this.el) this.scrollTop = this.scroller.scrollTop;
    this.teardown();
    this.returnFocus = from;
    const el = this.root.createDiv({ cls: 'aic-talk', attr: { role: 'region' } });
    this.root.insertBefore(el, this.scroller);
    this.el = el;
    this.root.addClass('is-in-talk');

    const nameOf = (p: Party): string => this.deps.party(p)?.name ?? (p.session ? `${p.bot} · ${p.session}` : p.bot);
    el.setAttr('aria-label', `${nameOf(self)} and ${nameOf(other)}`);

    const head = el.createDiv({ cls: 'aic-talk__head' });
    const pair = head.createDiv({ cls: 'aic-talk__pair' });
    pair.setAttr('role', 'heading');
    pair.setAttr('aria-level', '2');
    const who = (p: Party): void => {
      const w = pair.createSpan({ cls: 'aic-talk__who' });
      const wrap = w.createSpan({ cls: 'aic-talk__face' });
      const f = this.deps.face(wrap, p.bot, 22);
      if (f) this.faces.push(f);
      else wrap.remove();
      w.createSpan({ cls: 'aic-talk__name', text: nameOf(p) });
    };
    who(self);
    pair.createSpan({ cls: 'aic-talk__arrows', text: '⇄', attr: { 'aria-label': 'and' } });
    who(other);
    const close = head.createEl('button', { cls: 'ik-btn ik-btn--sm aic-talk__close', type: 'button' });
    close.createSpan({ text: 'Close' });
    close.createSpan({ cls: 'ik-key', text: 'esc', attr: { 'aria-hidden': 'true' } });
    close.addEventListener('click', () => this.close());

    const body = el.createDiv({ cls: 'aic-stream aic-talk__body' });
    const column = body.createDiv({ cls: 'aic-column aic-talk__column' });

    const paint = (): void => {
      for (const f of this.bodyFaces) f.destroy();
      this.bodyFaces = [];
      column.empty();
      const list = this.deps.between(self, other);
      if (!list.length) {
        column.createDiv({ cls: 'aic-talk__empty', text: `No messages between ${nameOf(self)} and ${nameOf(other)} yet.` });
        return;
      }
      let target: HTMLElement | null = null;
      for (const e of list) {
        const group = column.createDiv({ cls: 'aic-talk__exchange' });
        group.dataset.exchange = e.id;
        group.createDiv({ cls: 'aic-talk__time', text: talkTime(e.at) });
        this.message(group, e.from, nameOf(e.from), e.request, false);
        if (e.state === 'answered' && e.answer) this.message(group, e.to, nameOf(e.to), e.answer, false);
        else if (e.state === 'failed') group.createDiv({ cls: 'aic-talk__note', text: `It did not reach ${nameOf(e.to)}: ${e.answer ?? 'unknown reason'}` });
        else this.message(group, e.to, nameOf(e.to), `${nameOf(e.to)} is working on it…`, true);
        if (e.id === focusId) target = group;
      }
      if (target) {
        target.addClass('is-focus');
        target.scrollIntoView({ block: 'start' });
      } else {
        body.scrollTop = body.scrollHeight;
      }
    };
    paint();
    this.unsubscribe = this.deps.subscribe(() => {
      const atEnd = body.scrollHeight - body.scrollTop - body.clientHeight < 80;
      const top = body.scrollTop;
      focusId = null;
      paint();
      body.scrollTop = atEnd ? body.scrollHeight : top;
    });

    el.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        this.close();
      }
    });
    close.focus();
  }

  /** One message: the bot's face, its name small in its colour, its words. */
  private message(parent: HTMLElement, p: Party, name: string, text: string, pending: boolean): void {
    const msg = parent.createDiv({ cls: 'aic-b2b-msg aic-talk__msg' });
    if (pending) msg.addClass('is-pending');
    const head = msg.createDiv({ cls: 'aic-b2b-msg__head' });
    const wrap = head.createSpan({ cls: 'aic-b2b-msg__face' });
    const f = this.deps.face(wrap, p.bot, 20);
    if (f) this.bodyFaces.push(f);
    else wrap.remove();
    const n = head.createSpan({ cls: 'aic-b2b-msg__name', text: name });
    const color = this.deps.party(p)?.color;
    const tint = nameColour(color);
    if (tint) n.style.setProperty('--aic-b2b-color', tint);
    const body = msg.createDiv({ cls: 'aic-b2b-msg__body' });
    if (pending) body.setText(text);
    else void MarkdownRenderer.render(this.deps.app, text, body, '', this.deps.owner);
  }

  /** Back to the conversation, where it was, with the focus on the line that opened this. */
  close(): void {
    if (!this.el) return;
    const back = this.returnFocus;
    this.teardown();
    this.root.removeClass('is-in-talk');
    /* Where it was: now, and again after the pane's resize anchor has seen the conversation come back (it reads the
       hidden scroller as a pane that shrank to nothing and grew again, and moved it by a screen). */
    const top = this.scrollTop;
    const restore = (): void => {
      this.scroller.scrollTop = top;
    };
    restore();
    const win = this.root.ownerDocument.defaultView;
    win?.requestAnimationFrame(() => win.requestAnimationFrame(restore));
    win?.setTimeout(restore, 60);
    if (back?.isConnected) back.focus({ preventScroll: true });
  }

  private teardown(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const f of [...this.faces, ...this.bodyFaces]) f.destroy();
    this.faces = [];
    this.bodyFaces = [];
    this.el?.remove();
    this.el = null;
  }
}
