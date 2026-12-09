/* THE QUIET BAR OVER A SELECTION IN AN ANSWER (1.8.0-test.11, Asana "Quote part of an answer").
 *
 * Select words in a bot's answer and a small bar rises over them with one button, "Quote and reply": the words go to
 * the top of the message box as a row with its reply field open (2.0.6-comments). It was two, Quote and Reply here,
 * and Reply here sent at once: Tom, 9 Dec 2026, "our version is confusing as we have reply which directly sends it,
 * and quote which doesn't allow to stack answers". INKLINE's format bar is the pattern: one thin outline like a
 * menu, no shadow, quiet buttons; pressed is never the marker.
 *
 * The bar lives in the scroller, not in the column, so it scrolls with the words it belongs to and is never counted
 * as a message. It never takes a key Obsidian already uses: the row's reply field in the box handles its keys only
 * while it has the focus, and the keyboard way to quote is a command people can rebind (main.ts). */

import { setTooltip } from 'obsidian';
import { cleanQuote } from './quotes';

export interface QuoteBarCallbacks {
  /** Quote these words in the message box, their reply field open. */
  onQuote: (quote: string) => void;
  /** The key that quotes, as Obsidian shows it (⌥⌘Q), or null when none is set. */
  quoteKey?: () => string | null;
}

/**
 * Every bot text in a chat that can be quoted (2.1.2, feedback 9 Dec 2026: "why in some replies I can no longer quote
 * reply?"): an answer, and since 2.1.0 the bot-to-bot threads (what was asked, the answer, the report), the cards for
 * the person and a call's recap. Resumed history draws its answers as answers too.
 */
export const QUOTABLE = '.aic-assistant, .aic-thread__ask, .aic-thread__answer, .aic-thread__body, .aic-pcard__body, .aic-call-card__recap';

/** The quotable text a node sits in, inside this column; null when it is in none. */
export function quotableOf(node: Node | null, column: HTMLElement): HTMLElement | null {
  const el = node instanceof Element ? node : node?.parentElement ?? null;
  const box = el?.closest<HTMLElement>(QUOTABLE) ?? null;
  return box && column.contains(box) ? box : null;
}

/** The words selected inside one quotable text of this column, or null (nothing selected, or not inside one). */
export function selectedAnswerText(column: HTMLElement): { text: string; range: Range; answer: HTMLElement } | null {
  const sel = column.ownerDocument.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  const a = quotableOf(range.startContainer, column);
  const b = quotableOf(range.endContainer, column);
  if (!a || a !== b) return null;
  const text = cleanQuote(sel.toString());
  return text ? { text, range, answer: a } : null;
}

export class QuoteBar {
  private bar: HTMLElement | null = null;
  private pointerDown = false;
  private timer: number | null = null;
  private readonly doc: Document;
  private readonly cleanups: Array<() => void> = [];

  constructor(private readonly column: HTMLElement, private readonly cb: QuoteBarCallbacks) {
    this.doc = column.ownerDocument;
    const onSelection = (): void => this.schedule();
    const onDown = (ev: PointerEvent): void => {
      const t = ev.target as Node | null;
      if (t && this.bar?.contains(t)) return;
      this.pointerDown = true;
      this.hideBar();
    };
    // 2.1.2: the bar comes with the next frame after the mouse is let go, not after a wait; a keyboard selection still
    // waits for the keys to rest (selectionchange, below).
    const onUp = (): void => {
      if (!this.pointerDown) return;
      this.pointerDown = false;
      if (this.timer !== null) { window.clearTimeout(this.timer); this.timer = null; }
      window.requestAnimationFrame(() => { if (!this.pointerDown) this.evaluate(); });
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
      const quote = bar.createEl('button', { cls: 'aic-quotebar__btn', type: 'button', text: 'Quote and reply' });
      const key = this.cb.quoteKey?.() ?? null;
      setTooltip(quote, key ? `Quote in your message and reply to it (${key})` : 'Quote in your message and reply to it');
      quote.addEventListener('mousedown', (ev) => ev.preventDefault());
      quote.addEventListener('click', () => {
        const hit = selectedAnswerText(this.column);
        if (hit) this.cb.onQuote(hit.text);
        this.hideBar();
      });
      this.bar = bar;
    }
    this.place(this.bar, rect, true);
  }

  private hideBar(): void {
    this.bar?.remove();
    this.bar = null;
  }

  destroy(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.hideBar();
    for (const c of this.cleanups) c();
  }
}
