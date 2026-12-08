/* THE LIGHTBOX'S ZOOM AND PAN, as numbers (1.8.0).
 *
 * Feedback, 3 Dec 2026: "I can click images sent inside the chat so I can see them
 * in full screen lightbox with zoom and pan options." The picture's place is
 * one scale and one offset of its centre from the screen's centre. Everything
 * here is pure, so the two promises are tested without a window: zooming
 * keeps the point under the pointer where it is, and the picture can never be
 * dragged or zoomed off the screen. */

export interface Size { w: number; h: number }
export interface View { scale: number; x: number; y: number }

/** The largest zoom: eight times the picture's own pixels. */
export const MAX_SCALE = 8;
/** One step of the + and − keys, and of a wheel notch. */
export const STEP = 1.25;

/** The scale at which the whole picture is on screen with `pad` px around it; a small picture is never blown up. */
export function fitScale(image: Size, screen: Size, pad = 24): number {
  if (image.w <= 0 || image.h <= 0) return 1;
  return Math.min(1, Math.max(0.01, (screen.w - 2 * pad) / image.w), Math.max(0.01, (screen.h - 2 * pad) / image.h));
}

/** The smallest zoom is the fit (or the picture's own size, when that is smaller). */
export function minScale(image: Size, screen: Size): number {
  return Math.min(1, fitScale(image, screen));
}

/** Keep the picture on screen: an axis that fits is centred, one that does not can be moved only until its edge meets the screen's. */
export function clampPan(view: View, image: Size, screen: Size): View {
  const limit = (len: number, room: number): number => Math.max(0, (len * view.scale - room) / 2);
  const lx = limit(image.w, screen.w), ly = limit(image.h, screen.h);
  // `+ 0`: a centred axis is 0, never the -0 that clamping a 0 between -0 and 0 can leave.
  return { scale: view.scale, x: Math.min(lx, Math.max(-lx, view.x)) + 0, y: Math.min(ly, Math.max(-ly, view.y)) + 0 };
}

/**
 * Zoom to `scale` so that the point of the picture under `at` stays under it.
 * `at` is measured from the screen's centre, as the offset is.
 */
export function zoomTo(view: View, scale: number, at: { x: number; y: number }, image: Size, screen: Size): View {
  const next = Math.min(MAX_SCALE, Math.max(minScale(image, screen), scale));
  const k = next / view.scale;
  return clampPan({ scale: next, x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k }, image, screen);
}

/** Zoom by a factor toward a point. */
export function zoomBy(view: View, factor: number, at: { x: number; y: number }, image: Size, screen: Size): View {
  return zoomTo(view, view.scale * factor, at, image, screen);
}

/** The picture as it opens: whole, in the middle. */
export function fitted(image: Size, screen: Size): View {
  return { scale: fitScale(image, screen), x: 0, y: 0 };
}

/** Whether the view is the fitted one (to a hair), which is when a drag has nothing to move. */
export function isFitted(view: View, image: Size, screen: Size): boolean {
  return Math.abs(view.scale - fitScale(image, screen)) < 1e-3;
}

/** A double click: from the fit to the picture's own pixels at that point, from anything else back to the fit. */
export function toggleFit(view: View, at: { x: number; y: number }, image: Size, screen: Size): View {
  if (!isFitted(view, image, screen)) return fitted(image, screen);
  if (fitScale(image, screen) >= 1) return zoomTo(view, 2, at, image, screen);   // already at its own pixels: twice that
  return zoomTo(view, 1, at, image, screen);
}

/**
 * What a wheel event means. A pinch on a trackpad arrives as a wheel with Ctrl
 * held: zoom. A mouse wheel turns in whole notches down one axis: zoom. Two
 * fingers on a trackpad scroll in small steps, often on both axes: that moves
 * a zoomed picture, and zooms one that still fits (there is nothing to move).
 */
export function wheelIntent(e: { ctrlKey: boolean; deltaX: number; deltaY: number; deltaMode: number }, zoomed: boolean): 'zoom' | 'pan' {
  if (e.ctrlKey) return 'zoom';
  if (e.deltaMode !== 0) return 'zoom';
  const notch = e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50;
  if (notch) return 'zoom';
  return zoomed ? 'pan' : 'zoom';
}

/** The zoom factor of a wheel event: a notch is one step, a pinch or a fine scroll its own small share. */
export function wheelFactor(e: { ctrlKey: boolean; deltaY: number; deltaMode: number }): number {
  const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
  const k = e.ctrlKey ? 0.01 : 0.0022;
  return Math.exp(-Math.max(-240, Math.min(240, dy)) * k);
}
