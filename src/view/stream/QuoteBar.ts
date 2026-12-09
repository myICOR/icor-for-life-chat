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

/** A selection's place in words (its ends and their offsets), to tell whether a click changed it; '' when empty. */
export function selectionKey(doc: Document): string {
  const sel = doc.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return '';
  const r = sel.getRangeAt(0);
  const at = (n: Node): string => {
    const path: number[] = [];
    for (let c: Node | null = n; c?.parentNode; c = c.parentNode) path.push(Array.from(c.parentNode.childNodes).indexOf(c as ChildNode));
    return path.join('.');
  };
  return `${at(r.startContainer)}:${r.startOffset}-${at(r.endContainer)}:${r.endOffset}`;
}

/** Whether words follow the selection on its last line, inside the same text (they would be under the bar). */
export function textAfterOnLine(range: Range, box: HTMLElement, last: DOMRect): boolean {
  const rest = box.ownerDocument.createRange();
  rest.setStart(range.endContainer, range.endOffset);
  rest.setEnd(box, box.childNodes.length);
  return Array.from(rest.getClientRects()).some((r) => r.width > 1 && r.top < last.bottom - last.height / 2 && r.bottom > last.top + last.height / 2 && r.left >= last.right - 1);
}

export class QuoteBar {
  private bar: HTMLElement | null = null;
  private pointerDown = false;
  private timer: number | null = null;
  private readonly doc: Document;
  private readonly cleanups: Array<() => void> = [];

  constructor(private readonly column: HTMLElement, private readonly cb: QuoteBarCallbacks) {
    this.doc = column.ownerDocument;
    /* 2.1.5 (Tom, 9 Dec 2026: the bar "stays visible" after clicking away): it goes in the same moment the selection
       does, never through a wait. Only showing it waits, for a keyboard selection to rest. */
    const onSelection = (): void => {
      if (!selectedAnswerText(this.column)) { this.cancel(); this.hideBar(); return; }
      this.schedule();
    };
    const onDown = (ev: PointerEvent): void => {
      const t = ev.target as Node | null;
      if (t && this.bar?.contains(t)) return;
      this.pointerDown = true;
      this.before = selectionKey(this.doc);
      this.cancel();
      this.hideBar();
    };
    // 2.1.2: the bar comes with the next frame after the mouse is let go, not after a wait. A click that left the
    // selection as it was (on a button, on space beside the text) does not bring it back (2.1.5).
    const onUp = (): void => {
      if (!this.pointerDown) return;
      this.pointerDown = false;
      this.cancel();
      const before = this.before;
      this.before = null;
      window.requestAnimationFrame(() => {
        if (this.pointerDown) return;
        if (before !== null && selectionKey(this.doc) === before) return;
        this.evaluate();
      });
    };
    // Another window or app in front: the bar goes with the focus.
    const onBlur = (): void => { this.cancel(); this.hideBar(); };
    const win = this.doc.defaultView;
    this.doc.addEventListener('selectionchange', onSelection);
    this.doc.addEventListener('pointerdown', onDown, true);
    this.doc.addEventListener('pointerup', onUp, true);
    win?.addEventListener('blur', onBlur);
    this.cleanups.push(() => {
      this.doc.removeEventListener('selectionchange', onSelection);
      this.doc.removeEventListener('pointerdown', onDown, true);
      this.doc.removeEventListener('pointerup', onUp, true);
      win?.removeEventListener('blur', onBlur);
    });
  }

  /** The selection as it was when the mouse went down; null for none. */
  private before: string | null = null;

  private cancel(): void {
    if (this.timer !== null) { window.clearTimeout(this.timer); this.timer = null; }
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
    this.showBar(hit.range, hit.answer);
  }

  /**
   * Where the bar goes (2.1.5, Tom's screenshot: it sat on the words being read): never over text. In this order:
   * after the selection's end on its last line, when nothing follows there; in the space right of the text, level with
   * that line; in the space left of it, level with the first line; only when none of these has room, above the words.
   */
  private place(el: HTMLElement, range: Range, box: HTMLElement): void {
    const scroller = this.scroller();
    const host = scroller.getBoundingClientRect();
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const margin = 8;
    const lines = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    const all = range.getBoundingClientRect();
    const first = lines[0] ?? all;
    const last = lines[lines.length - 1] ?? all;
    const text = box.getBoundingClientRect();
    const right = host.left + scroller.clientWidth;
    const level = (line: DOMRect): number => line.top + line.height / 2 - height / 2;
    let x: number;
    let y: number;
    let where: 'after' | 'right' | 'left' | 'above';
    if (Math.min(text.right, right) - last.right >= width + 2 * margin && !textAfterOnLine(range, box, last)) {
      x = last.right + margin; y = level(last); where = 'after';
    } else if (right - text.right >= width + 2 * margin) {
      x = text.right + margin; y = level(last); where = 'right';
    } else if (text.left - host.left >= width + 2 * margin) {
      x = text.left - margin - width; y = level(first); where = 'left';
    } else {
      x = Math.max(host.left + margin, Math.min(all.left + all.width / 2 - width / 2, right - width - margin));
      y = all.top - height - margin;
      if (y < host.top) y = all.bottom + margin;
      where = 'above';
    }
    el.dataset.place = where;
    el.setCssStyles({ left: `${Math.round(x - host.left)}px`, top: `${Math.round(y - host.top + scroller.scrollTop)}px` });
  }

  private showBar(range: Range, box: HTMLElement): void {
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
    this.place(this.bar, range, box);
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
