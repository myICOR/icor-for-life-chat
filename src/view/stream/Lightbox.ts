/* A picture from the chat, full screen, to look at closely.
 *
 * The thumbnails in the transcript are capped so a screenshot does not take
 * over the column, and a capped screenshot is unreadable: the whole reason to
 * send one is usually the small text in it. So the transcript keeps the
 * thumbnail and a click opens the full thing.
 *
 * 1.8.0 (feedback, 3 Dec 2026: "I can click images sent inside the chat so I can see
 * them in full screen lightbox with zoom and pan options"): every picture in
 * the chat opens here, not only the ones the person sent; it opens fitted to
 * the screen, zooms toward the pointer (wheel, pinch, + and −, 0 for the fit,
 * 1 for its own pixels, a double click between the two), moves by dragging
 * once it is larger than the screen, and steps through the conversation's
 * pictures with the arrow keys. The numbers are stream/zoom.ts.
 *
 * IT COVERS THE APP, not the pane. It was scoped to the leaf on the reasoning
 * that a chat is one pane among several, which is a fair argument and the wrong
 * answer: the chat pane is usually a narrow sidebar, so a screenshot opened
 * "full size" inside it was barely larger than the thumbnail it came from. The
 * point of opening an image is to see it. Obsidian's own full-screen affordances
 * take the window, and this matches them.
 *
 * It mounts on the pane's OWN document body rather than on the global one. A
 * chat can be open in a popout window, where `document.body` is another realm's
 * body entirely, and an overlay appended to the wrong document is an overlay
 * nobody ever sees. `ownerDocument` is what makes it app-level and realm-correct
 * at the same time.
 */

import { setIcon } from 'obsidian';
import { STEP, clampPan, fitted, isFitted, toggleFit, wheelFactor, wheelIntent, zoomBy, zoomTo } from './zoom';
import type { Size, View } from './zoom';

export interface LightboxImage {
  src: string;
  alt: string;
  /** A video (1.8.0-test.18): shown playing with its controls, no zoom or pan. */
  video?: boolean;
  poster?: string;
  /** Where to start it (s): where the inline player was. */
  at?: number;
  /** The vault file behind the picture, when there is one (2.3.2: the image menu offers what a file can do). */
  path?: string | null;
}

/** Wires something onto the overlay while it is open (2.3.2: the image menu); returns its undo. */
export type LightboxWire = (overlay: HTMLElement, img: HTMLImageElement, current: () => LightboxImage | null) => () => void;

export interface LightboxOpen {
  /** What opened it: focus goes back there when it closes. */
  from?: HTMLElement | null;
  /** The conversation's pictures, in order, and which one this is: the arrow keys step through them. */
  all?: LightboxImage[];
  index?: number;
}

export class Lightbox {
  private el: HTMLElement | null = null;
  private img: HTMLImageElement | null = null;
  private from: HTMLElement | null = null;
  private all: LightboxImage[] = [];
  private index = 0;
  private view: View = { scale: 1, x: 0, y: 0 };
  /** The pointers on the picture: one drags, two pinch. */
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private dragged = false;
  private pinch: { dist: number; scale: number } | null = null;
  private onResize: (() => void) | null = null;
  private unwire: (() => void) | null = null;

  constructor(private readonly anchor: HTMLElement, private readonly wire?: LightboxWire) {}

  /** The picture on screen now, or null when closed. */
  current(): LightboxImage | null {
    return this.el ? this.all[this.index] ?? null : null;
  }

  open(image: LightboxImage, opts: LightboxOpen = {}): void {
    this.close(false);
    const doc = this.anchor.ownerDocument;
    const host = doc.body ?? this.anchor;
    this.from = opts.from ?? null;
    this.all = opts.all && opts.all.length > 0 ? opts.all : [image];
    this.index = Math.max(0, Math.min(this.all.length - 1, opts.index ?? 0));
    const el = host.createDiv({ cls: 'aic-lightbox' });
    /* A dialog, and a labelled one: without the role this is a div that happens
       to cover the screen, and a screen reader would go on reading the
       transcript underneath it as though nothing had opened. */
    el.setAttr('role', 'dialog');
    el.setAttr('aria-modal', 'true');
    el.tabIndex = -1;

    const img = el.createEl('img', { cls: 'aic-lightbox-img' });
    img.draggable = false;
    // A plain X, as every close in the suite: it is also the way out on a phone, where there is no Esc.
    const x = el.createEl('button', { cls: 'aic-lightbox-close clickable-icon', type: 'button', attr: { 'aria-label': 'Close' } });
    setIcon(x, 'x');
    x.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.close();
    });
    this.el = el;
    this.img = img;
    this.show();

    /* THE BACKDROP CLOSES, THE IMAGE DOES NOT. Clicking the picture you just
       opened in order to look at it must not take it away again, which is what
       a close handler on the whole overlay would do. */
    el.addEventListener('click', (ev: MouseEvent) => {
      if (ev.target === img || this.dragged) return;
      this.close();
    });
    img.addEventListener('dblclick', (ev) => {
      ev.preventDefault();
      this.apply(toggleFit(this.view, this.at(ev), this.size(), this.screen()), true);
    });
    el.addEventListener('wheel', (ev: WheelEvent) => this.onWheel(ev), { passive: false });
    img.addEventListener('pointerdown', (ev) => this.onDown(ev));
    img.addEventListener('pointermove', (ev) => this.onMove(ev));
    for (const up of ['pointerup', 'pointercancel'] as const) img.addEventListener(up, (ev) => this.onUp(ev));
    /* Bound on the OVERLAY, not on the document. The overlay holds focus while
       it is open, so it receives the key; a document listener would also fire
       for a chat in another leaf and close an overlay the user is not looking
       at. */
    el.addEventListener('keydown', (ev) => this.onKey(ev));
    this.unwire = this.wire ? this.wire(el, img, () => this.current()) : null;
    this.onResize = (): void => this.apply(this.fits ? fitted(this.size(), this.screen()) : clampPan(this.view, this.size(), this.screen()));
    (doc.defaultView ?? window).addEventListener('resize', this.onResize);
    el.focus();
  }

  /** Put the current picture up, fitted. */
  private show(): void {
    const img = this.img, el = this.el;
    if (!img || !el) return;
    const image = this.all[this.index]!;
    el.querySelector('video.aic-lightbox-video')?.remove();
    img.toggleClass('is-hidden', image.video === true);
    if (image.video) {
      // A video plays as it is: its controls, fitted by the stylesheet, from where the inline player stopped.
      el.setAttr('aria-label', image.alt || 'Video');
      const v = el.createEl('video', { cls: 'aic-lightbox-video' });
      v.controls = true;
      v.playsInline = true;
      if (image.poster) v.poster = image.poster;
      v.src = image.src;
      if (image.at && Number.isFinite(image.at)) v.currentTime = image.at;
      v.addEventListener('click', (ev) => ev.stopPropagation());
      void v.play().catch(() => undefined);
      return;
    }
    el.setAttr('aria-label', this.all.length > 1 ? `${image.alt || 'Image'}, ${this.index + 1} of ${this.all.length}` : image.alt || 'Image');
    img.alt = image.alt;
    this.fits = true;
    const place = (): void => this.apply(fitted(this.size(), this.screen()));
    img.addEventListener('load', place, { once: true });
    img.src = image.src;
    if (img.complete && img.naturalWidth > 0) place();
  }

  /** Whether the picture is at its fit: then a resize refits it, and a drag has nothing to move. */
  private fits = true;

  private size(): Size {
    return { w: this.img?.naturalWidth || 1, h: this.img?.naturalHeight || 1 };
  }

  private screen(): Size {
    const r = this.el?.getBoundingClientRect();
    return { w: r?.width || 1, h: r?.height || 1 };
  }

  /** A pointer's place, from the screen's centre. */
  private at(ev: { clientX: number; clientY: number }): { x: number; y: number } {
    const r = this.el!.getBoundingClientRect();
    return { x: ev.clientX - r.left - r.width / 2, y: ev.clientY - r.top - r.height / 2 };
  }

  /** Draw the view. `glide`: a key or a double click moves there in one short move; a wheel or a drag is the hand itself and is not eased. */
  private apply(view: View, glide = false): void {
    const img = this.img, el = this.el;
    if (!img || !el) return;
    this.view = view;
    this.fits = isFitted(view, this.size(), this.screen());
    img.toggleClass('is-gliding', glide);
    img.setCssProps({ '--aic-lb-x': `${view.x}px`, '--aic-lb-y': `${view.y}px`, '--aic-lb-s': String(view.scale) });
    img.setCssStyles({ width: `${this.size().w}px`, height: `${this.size().h}px` });
    el.toggleClass('is-zoomed', !this.fits);
  }

  private onWheel(ev: WheelEvent): void {
    ev.preventDefault();
    if (wheelIntent(ev, !this.fits) === 'pan') {
      this.apply(clampPan({ scale: this.view.scale, x: this.view.x - ev.deltaX, y: this.view.y - ev.deltaY }, this.size(), this.screen()));
      return;
    }
    this.apply(zoomBy(this.view, wheelFactor(ev), this.at(ev), this.size(), this.screen()));
  }

  private onDown(ev: PointerEvent): void {
    this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    this.dragged = false;
    this.img?.setPointerCapture?.(ev.pointerId);
    if (this.pointers.size === 2) this.pinch = { dist: this.spread(), scale: this.view.scale };
  }

  private onMove(ev: PointerEvent): void {
    const was = this.pointers.get(ev.pointerId);
    if (!was) return;
    this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this.pointers.size === 2 && this.pinch) {
      // Two fingers: the picture grows with their spread, about the point between them.
      const [a, b] = Array.from(this.pointers.values()) as [{ x: number; y: number }, { x: number; y: number }];
      const mid = this.at({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
      this.apply(zoomTo(this.view, this.pinch.scale * (this.spread() / Math.max(1, this.pinch.dist)), mid, this.size(), this.screen()));
      this.dragged = true;
      return;
    }
    const dx = ev.clientX - was.x, dy = ev.clientY - was.y;
    if (Math.abs(dx) + Math.abs(dy) > 2) this.dragged = true;
    if (this.fits) return;
    this.apply(clampPan({ scale: this.view.scale, x: this.view.x + dx, y: this.view.y + dy }, this.size(), this.screen()));
    this.img?.addClass('is-dragging');
  }

  private onUp(ev: PointerEvent): void {
    this.pointers.delete(ev.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    this.img?.removeClass('is-dragging');
    // The click that ends a drag is not a click on the backdrop: let it pass, then forget the drag.
    if (this.dragged) window.setTimeout(() => (this.dragged = false), 0);
  }

  private spread(): number {
    const [a, b] = Array.from(this.pointers.values());
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 1;
  }

  private onKey(ev: KeyboardEvent): void {
    const centre = { x: 0, y: 0 };
    const size = this.size(), screen = this.screen();
    const act: Record<string, (() => void) | undefined> = {
      Escape: () => this.close(),
      '+': () => this.apply(zoomBy(this.view, STEP, centre, size, screen), true),
      '=': () => this.apply(zoomBy(this.view, STEP, centre, size, screen), true),
      '-': () => this.apply(zoomBy(this.view, 1 / STEP, centre, size, screen), true),
      '0': () => this.apply(fitted(size, screen), true),
      '1': () => this.apply(zoomTo(this.view, 1, centre, size, screen), true),
      ArrowLeft: () => this.step(-1),
      ArrowRight: () => this.step(1),
    };
    const run = act[ev.key];
    if (!run || ev.metaKey || ev.altKey) return;
    ev.preventDefault();
    ev.stopPropagation();
    run();
  }

  /** The picture before or after this one in the conversation. At either end it stays. */
  private step(by: number): void {
    const next = this.index + by;
    if (next < 0 || next >= this.all.length) return;
    this.index = next;
    this.show();
  }

  /** Close it; focus goes back to what opened it (`refocus` false when another picture is about to open). */
  close(refocus = true): void {
    if (!this.el) return;
    this.unwire?.();
    this.unwire = null;
    if (this.onResize) (this.el.ownerDocument.defaultView ?? window).removeEventListener('resize', this.onResize);
    this.el.remove();
    this.el = null;
    this.img = null;
    this.onResize = null;
    this.pointers.clear();
    this.pinch = null;
    const from = this.from;
    this.from = null;
    if (refocus && from?.isConnected) from.focus();
  }

  get isOpen(): boolean {
    return this.el !== null;
  }
}
