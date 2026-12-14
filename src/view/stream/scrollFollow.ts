import { setIcon, setTooltip } from 'obsidian';
import { FOLLOW_GAP, jumpLabel, jumpWords, newKindOf, showJump } from './scrollRules';
import type { NewKind } from './scrollRules';

/* STAY WHERE YOU READ (2.3.1, ICOR-86). Tom scrolled up to read and was pulled to the bottom each time a bot posted.
 * The chat now follows the newest words only while you are at the bottom, as ChatGPT, Claude and Grok do. Scrolled
 * up, it stays put; a round button with a down arrow shows the way back, and counts what came in meanwhile. Your own
 * message always takes you down; so does the button, or scrolling back to the end yourself. */

/** One chat's scroller: follows while you are at the bottom, stays where you read otherwise, and draws the way back. */
export class ScrollFollow {
  /** At the bottom: the chat follows the newest words. */
  following = true;
  /** What came in while you were away from the bottom. */
  unseen = 0;
  /** When this chat was opened: what was made before it is not news. */
  readonly since = Date.now();
  private last: NewKind | null = null;
  private hushed = 0;
  /** Every row the column has shown: a row moved or redrawn is never counted twice. */
  private readonly known = new WeakSet<Element>();
  private readonly button: HTMLButtonElement;
  private readonly words: HTMLElement;
  private shown = false;
  private readonly undo: Array<() => void> = [];

  constructor(private readonly scroller: HTMLElement, private readonly column: HTMLElement, dock: HTMLElement) {
    this.button = dock.createEl('button', { cls: 'aic-jump', type: 'button' });
    this.button.setAttr('hidden', '');
    const icon = this.button.createSpan({ cls: 'aic-jump__icon' });
    setIcon(icon, 'arrow-down');
    this.words = this.button.createSpan({ cls: 'aic-jump__words' });
    this.button.addEventListener('click', () => this.jump(true));
    dock.prepend(this.button);

    const onScroll = (): void => {
      const at = this.gap() <= FOLLOW_GAP;
      if (at && !this.following) this.seen();
      this.following = at;
      this.paint();
    };
    // A wheel or a swipe up lets go at once, before a frame already queued could pull the view back down.
    const onWheel = (ev: WheelEvent): void => {
      if (ev.deltaY < 0 && this.scroller.scrollHeight > this.scroller.clientHeight) { this.following = false; this.paint(); }
    };
    let touchY: number | null = null;
    const onTouchStart = (ev: TouchEvent): void => { touchY = ev.touches[0]?.clientY ?? null; };
    const onTouchMove = (ev: TouchEvent): void => {
      const y = ev.touches[0]?.clientY;
      if (touchY !== null && y !== undefined && y > touchY + 4) { this.following = false; this.paint(); }
    };
    const onKey = (ev: KeyboardEvent): void => {
      if (['PageUp', 'Home', 'ArrowUp'].includes(ev.key) && ev.target === this.scroller) { this.following = false; this.paint(); }
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    scroller.addEventListener('wheel', onWheel, { passive: true });
    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchmove', onTouchMove, { passive: true });
    scroller.addEventListener('keydown', onKey);
    this.undo.push(() => {
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('wheel', onWheel);
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchmove', onTouchMove);
      scroller.removeEventListener('keydown', onKey);
    });

    // New rows while you read above: counted, never scrolled to.
    if (typeof MutationObserver !== 'undefined') {
      const mo = new MutationObserver((records) => {
        for (const r of records) {
          for (const node of Array.from(r.addedNodes)) {
            if (!(node instanceof HTMLElement)) continue;
            // A row moved (the open cards kept last) or drawn again is not news: each row counts once, ever.
            if (this.known.has(node)) continue;
            this.known.add(node);
            // A row from before this chat was opened (an old card drawn late) is not news either.
            if (node.dataset.aicSeen) continue;
            if (this.hushed === 0) this.added(newKindOf(node.className));
          }
        }
        this.paint();
      });
      this.markKnown();
      mo.observe(column, { childList: true });
      this.undo.push(() => mo.disconnect());
    }
    // An answer growing as it streams moves the end away: the button follows that too.
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        // At the bottom, the chat stays at the bottom as rows lay out late (an answer rendered, a picture loaded).
        if (this.following && this.gap() > 0) this.scroller.scrollTop = this.scroller.scrollHeight;
        this.paint();
      });
      ro.observe(column);
      this.undo.push(() => ro.disconnect());
    }
  }

  /** How far the end is below what you see. */
  gap(): number {
    const el = this.scroller;
    return Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
  }

  /** Follow the newest words, if you are at the bottom; otherwise stay where you read. */
  follow(): void {
    if (!this.following) { this.paint(); return; }
    window.requestAnimationFrame(() => {
      if (this.following) this.scroller.scrollTop = this.scroller.scrollHeight;
    });
  }

  /** To the end, wherever you were: your own message, a chat opened, the button. Smooth only for the button. */
  jump(smooth = false): void {
    this.following = true;
    this.seen();
    this.paint();
    const el = this.scroller;
    // Two frames: the first lets new rows lay out, the second measures a scrollHeight that is finally true.
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (!this.following) return;
        const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
        if (smooth && !reduce) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
        else el.scrollTop = el.scrollHeight;
      });
    });
  }

  /** While a whole history is drawn, its rows are not news: hush the count until the returned function is called. */
  hush(): () => void {
    this.hushed += 1;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      // What the history drew is known now, even where its records arrive after this.
      this.markKnown();
      this.hushed = Math.max(0, this.hushed - 1);
    };
  }

  private markKnown(): void {
    for (const el of Array.from(this.column.children)) this.known.add(el);
  }

  destroy(): void {
    for (const u of this.undo.splice(0)) u();
    this.button.remove();
  }

  private added(kind: NewKind | null): void {
    if (!kind || this.following) return;
    // An answer drawn in parts (text, a tool, more text) is one new message.
    if (kind === 'answer' && this.last === 'answer') return;
    this.last = kind;
    this.unseen += 1;
  }

  private seen(): void {
    this.unseen = 0;
    this.last = null;
  }

  private paint(): void {
    const show = showJump(this.gap(), this.unseen, this.following);
    if (show !== this.shown) {
      this.shown = show;
      this.button.toggleAttribute('hidden', !show);
    }
    if (!show) return;
    const label = jumpLabel(this.unseen);
    if (this.button.getAttr('aria-label') !== label) {
      this.button.setAttr('aria-label', label);
      setTooltip(this.button, label, { placement: 'top' });
    }
    this.words.setText(jumpWords(this.unseen));
    this.button.toggleClass('has-new', this.unseen > 0);
  }
}
