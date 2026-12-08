/* THE QUIET BAR OVER A SELECTION IN AN ANSWER (1.8.0-test.11, Asana "Quote part of an answer").
 *
 * Select words in a bot's answer and a small bar rises over them: "Quote" (the words go to the top of the message
 * box as a quote) and "Reply here" (a small box opens at the words, the quote above it, and what is written there is
 * sent as the next message with the quote). INKLINE's format bar is the pattern: one thin outline like a menu, no
 * shadow, quiet buttons; pressed is never the marker.
 *
 * The bar lives in the scroller, not in the column, so it scrolls with the words it belongs to and is never counted
 * as a message. It never takes a key Obsidian already uses: Escape closes the reply box only while the box has the
 * focus, and the keyboard way to quote is a command people can rebind (main.ts). */

import { setIcon, setTooltip } from 'obsidian';
import { cleanQuote } from './quotes';

export interface QuoteBarCallbacks {
  /** Quote these words in the message box. */
  onQuote: (quote: string) => void;
  /** Send this as the next message, about these words. */
  onReply: (quote: string, words: string) => void;
  /** The bot's name for the box's placeholder ("Reply to Holista"); null: "Reply". */
  botName: () => string | null;
  /** The key that quotes, as Obsidian shows it (⌥⌘Q), or null when none is set. */
  quoteKey?: () => string | null;
}

/** The words selected inside one answer of this column, or null (nothing selected, or not inside one answer). */
export function selectedAnswerText(column: HTMLElement): { text: string; range: Range; answer: HTMLElement } | null {
  const sel = column.ownerDocument.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  const within = (n: Node | null): HTMLElement | null => {
    const el = n instanceof Element ? n : n?.parentElement ?? null;
    const answer = el?.closest<HTMLElement>('.aic-assistant') ?? null;
    return answer && column.contains(answer) ? answer : null;
  };
  const a = within(range.startContainer);
  const b = within(range.endContainer);
  if (!a || a !== b) return null;
  const text = cleanQuote(sel.toString());
  return text ? { text, range, answer: a } : null;
}

export class QuoteBar {
  private bar: HTMLElement | null = null;
  private box: HTMLElement | null = null;
  private pointerDown = false;
  private timer: number | null = null;
  private readonly doc: Document;
  private readonly cleanups: Array<() => void> = [];

  constructor(private readonly column: HTMLElement, private readonly cb: QuoteBarCallbacks) {
    this.doc = column.ownerDocument;
    const onSelection = (): void => this.schedule();
    const onDown = (ev: PointerEvent): void => {
      const t = ev.target as Node | null;
      if (t && (this.bar?.contains(t) || this.box?.contains(t))) return;
      this.pointerDown = true;
      this.hideBar();
    };
    const onUp = (): void => {
      if (!this.pointerDown) return;
      this.pointerDown = false;
      this.schedule();
    };
    this.doc.addEventListener('selectionchange', onSelection);
    this.doc.addEventListener('pointerdown', onDown, true);
    this.doc.addEventListener('pointerup', onUp, true);
    this.cleanups.push(() => {
      this.doc.removeEventListener('selectionchange', onSelection);
      this.doc.removeEventListener('pointerdown', onDown, true);
      this.doc.removeEventListener('pointerup', onUp, true);
    });
  }

  /** The scroll container the bar is placed in (the stream); the column's parent. */
  private scroller(): HTMLElement {
    return this.column.parentElement ?? this.column;
  }

  /** The words a keyboard user selected, quoted now (the command). True when there were some. */
  quoteSelection(): boolean {
    const hit = selectedAnswerText(this.column);
    if (!hit) return false;
    this.cb.onQuote(hit.text);
    this.hideBar();
    return true;
  }

  /** Whether words in an answer are selected (the command checks before it is offered). */
  hasSelection(): boolean {
    return selectedAnswerText(this.column) !== null;
  }

  private schedule(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      if (this.pointerDown) return;
      this.evaluate();
    }, 120);
  }

  private evaluate(): void {
    // While the reply box is open it is the conversation's focus: a selection elsewhere does not move it.
    if (this.box) return;
    const hit = selectedAnswerText(this.column);
    if (!hit) {
      this.hideBar();
      return;
    }
    this.showBar(hit.range);
  }

  /** Where a rectangle on screen is inside the scroller's content. */
  private place(el: HTMLElement, rect: DOMRect, above: boolean): void {
    const scroller = this.scroller();
    const host = scroller.getBoundingClientRect();
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const margin = 8;
    let left = rect.left + rect.width / 2 - width / 2 - host.left;
    left = Math.max(margin, Math.min(left, scroller.clientWidth - width - margin));
    let top = above ? rect.top - host.top - height - margin : rect.bottom - host.top + margin;
    // No room above in view: under the words.
    if (above && top < 0) top = rect.bottom - host.top + margin;
    el.setCssStyles({ left: `${Math.round(left)}px`, top: `${Math.round(top + scroller.scrollTop)}px` });
  }

  private showBar(range: Range): void {
    const rect = range.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    if (!this.bar) {
      const scroller = this.scroller();
      const bar = scroller.createDiv({ cls: 'aic-quotebar' });
      bar.setAttr('role', 'toolbar');
      bar.setAttr('aria-label', 'The selected words');
      const quote = bar.createEl('button', { cls: 'aic-quotebar__btn', type: 'button', text: 'Quote' });
      const key = this.cb.quoteKey?.() ?? null;
      setTooltip(quote, key ? `Quote in your message (${key})` : 'Quote in your message');
      quote.addEventListener('mousedown', (ev) => ev.preventDefault());
      quote.addEventListener('click', () => {
        const hit = selectedAnswerText(this.column);
        if (hit) this.cb.onQuote(hit.text);
        this.hideBar();
      });
      bar.createSpan({ cls: 'aic-quotebar__sep' });
      const reply = bar.createEl('button', { cls: 'aic-quotebar__btn', type: 'button', text: 'Reply here' });
      setTooltip(reply, 'Reply to these words right here');
      reply.addEventListener('mousedown', (ev) => ev.preventDefault());
      reply.addEventListener('click', () => {
        const hit = selectedAnswerText(this.column);
        if (hit) this.openBox(hit.text, hit.range.getBoundingClientRect());
      });
      this.bar = bar;
    }
    this.place(this.bar, rect, true);
  }

  private hideBar(): void {
    this.bar?.remove();
    this.bar = null;
  }

  /** The small reply box at the words: the quote above, a field, send. */
  openBox(quote: string, rect: DOMRect): void {
    this.hideBar();
    this.closeBox();
    const scroller = this.scroller();
    const box = scroller.createDiv({ cls: 'aic-replybox' });
    box.setAttr('role', 'dialog');
    box.setAttr('aria-label', 'Reply to the selected words');
    box.createDiv({ cls: 'aic-replybox__quote', text: quote });
    const row = box.createDiv({ cls: 'aic-replybox__row' });
    const field = row.createEl('textarea', { cls: 'aic-replybox__input' });
    field.rows = 1;
    const who = this.cb.botName();
    field.placeholder = who ? `Reply to ${who}` : 'Reply';
    field.setAttr('aria-label', field.placeholder);
    const send = row.createEl('button', { cls: 'aic-replybox__send', type: 'button' });
    setIcon(send, 'arrow-up');
    send.setAttr('aria-label', 'Send');
    setTooltip(send, 'Send (↵)');
    send.disabled = true;
    const grow = (): void => {
      field.setCssStyles({ height: 'auto' });
      field.setCssStyles({ height: `${Math.min(field.scrollHeight, 140)}px` });
      send.disabled = field.value.trim().length === 0;
    };
    const go = (): void => {
      const words = field.value.trim();
      if (!words) return;
      this.closeBox();
      this.doc.getSelection()?.removeAllRanges();
      this.cb.onReply(quote, words);
    };
    field.addEventListener('input', grow);
    field.addEventListener('keydown', (ev) => {
      // The box's own keys, only while it has the focus: Enter sends, Shift+Enter is a new line, Escape closes.
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        go();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        this.closeBox();
      }
    });
    send.addEventListener('click', go);
    // A click outside closes it, unless something was written: nothing typed is ever lost to a stray click.
    const outside = (ev: PointerEvent): void => {
      if (box.contains(ev.target as Node)) return;
      if (field.value.trim()) return;
      this.closeBox();
    };
    this.doc.addEventListener('pointerdown', outside, true);
    this.boxCleanup = () => this.doc.removeEventListener('pointerdown', outside, true);
    this.box = box;
    this.place(box, rect, true);
    window.setTimeout(() => field.focus(), 0);
  }

  private boxCleanup: (() => void) | null = null;

  closeBox(): void {
    this.boxCleanup?.();
    this.boxCleanup = null;
    this.box?.remove();
    this.box = null;
  }

  destroy(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.hideBar();
    this.closeBox();
    for (const c of this.cleanups) c();
  }
}
