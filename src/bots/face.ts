/* The bots' faces: the geometry. Ported unchanged from AYNIC 2.0 (myICOR/aynic,
 * shared/agentFace.ts, "agents are faces, people are letters"; published here
 * with Tom's OK, 2026-11-29). Each shape is one closed line in a 100x100 box
 * with two eyes; the line thins as the face shrinks. Pure: faceView.ts draws
 * and moves it. */
export type Pt = [number, number];
const pts = (a: number[][]): Pt[] => a as Pt[];
const TAU = Math.PI * 2;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export function hash(str: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return h2 >>> 0;
}
function rng(name: string, salt: number) { let a = hash(name.toLowerCase(), salt); return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function resample(pts: Pt[], n: number): Pt[] {
  const P = [...pts, pts[0]!], L = [0];
  for (let i = 1; i < P.length; i++) L.push(L[i - 1]! + Math.hypot(P[i]![0] - P[i - 1]![0], P[i]![1] - P[i - 1]![1]));
  const total = L[L.length - 1], out: Pt[] = []; let j = 1;
  for (let k = 0; k < n; k++) { const d = (k / n) * total!; while (j < L.length - 1 && L[j]! < d) j++; const t = (d - L[j - 1]!) / ((L[j]! - L[j - 1]!) || 1); out.push([lerp(P[j - 1]![0], P[j]![0], t), lerp(P[j - 1]![1], P[j]![1], t)]); }
  return out;
}
const polar = (fn: (t: number) => Pt, n = 360): Pt[] => Array.from({ length: n }, (_, i) => fn((i / n) * TAU)); // t = 0 is the top, clockwise
const radial = (R: (t: number) => number, sx = 1, sy = 1, n = 360) => polar((t) => { const r = R(t); return [Math.sin(t) * r * sx, -Math.cos(t) * r * sy]; }, n);
function catmull(ctrl: Pt[], seg = 14): Pt[] {
  const n = ctrl.length, out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = ctrl[(i - 1 + n) % n]!, p1 = ctrl[i]!, p2 = ctrl[(i + 1) % n]!, p3 = ctrl[(i + 2) % n]!;
    for (let s = 0; s < seg; s++) { const t = s / seg, t2 = t * t, t3 = t2 * t; out.push(([0, 1] as const).map((k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)) as Pt); }
  }
  return out;
}
function poly(V: Pt[], rad = 0.1, seg = 8): Pt[] { // rounded polygon; dense arcs inside V stay as they are
  const out: Pt[] = [], n = V.length;
  for (let i = 0; i < n; i++) {
    const p0 = V[(i - 1 + n) % n]!, p1 = V[i]!, p2 = V[(i + 1) % n]!;
    const l1 = Math.hypot(p0[0] - p1[0], p0[1] - p1[1]) || 1e-6, l2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) || 1e-6;
    const k = Math.min(rad, l1 * 0.45, l2 * 0.45);
    const a: Pt = [p1[0] + (p0[0] - p1[0]) / l1 * k, p1[1] + (p0[1] - p1[1]) / l1 * k], b: Pt = [p1[0] + (p2[0] - p1[0]) / l2 * k, p1[1] + (p2[1] - p1[1]) / l2 * k];
    for (let s = 0; s <= seg; s++) { const t = s / seg, u = 1 - t; out.push([u * u * a[0] + 2 * u * t * p1[0] + t * t * b[0], u * u * a[1] + 2 * u * t * p1[1] + t * t * b[1]]); }
  }
  return out;
}
// an arc: angle 0 is up, clockwise
const arc = (cx: number, cy: number, r: number, a0: number, a1: number, n = 40, ry = r): Pt[] => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [cx + Math.sin(a) * r, cy - Math.cos(a) * ry] as Pt; });
const rot = ([x, y]: Pt, a: number): Pt => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
export const dPath = (pts: Pt[], closed = true) => 'M' + pts.map(p => p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join('L') + (closed ? 'Z' : '');

// ---------- the shapes ----------
// each: points, eyes [cx, cy, gap], optional eye size factor
type ShapeDef = [Pt[], [number, number, number], number?, Pt[][]?];
const S: Record<string, () => ShapeDef> = {
  crown: () => [poly(pts([[-1, 0.7], [-1, -0.55], [-0.5, -0.05], [0, -0.85], [0.5, -0.05], [1, -0.55], [1, 0.7]]), 0.1), [0, 0.32, 0.6]],
  person: () => [catmull(pts([[-1, 1], [-0.95, 0.45], [-0.55, 0.18], [-0.28, 0.1], [-0.45, -0.22], [-0.5, -0.6], [-0.3, -0.95], [0, -1.03], [0.3, -0.95], [0.5, -0.6], [0.45, -0.22], [0.28, 0.1], [0.55, 0.18], [0.95, 0.45], [1, 1], [0, 1.02]])), [0, -0.52, 0.36]],
  tray: () => [poly(pts([[-1, -0.15], [-0.6, -0.8], [0.6, -0.8], [1, -0.15], [1, 0.7], [-1, 0.7]]), 0.12), [0, 0.15, 0.55]],
  magnifier: () => {
    const c: Pt = [-0.22, -0.22], r = 0.72, h = 3 * Math.PI / 4, g = Math.asin(0.15 / r), d: Pt = [Math.sin(h), -Math.cos(h)];
    const ring = arc(c[0], c[1], r, h + g, h + TAU - g, 60), a = ring[ring.length - 1]!, b = ring[0]!;
    return [poly([...ring, [a[0] + d[0] * 0.78, a[1] + d[1] * 0.78], [b[0] + d[0] * 0.78, b[1] + d[1] * 0.78]], 0.08), [c[0], c[1], 0.5]];
  },
  bolt: () => [poly(pts([[0.22, -1], [-0.66, 0.16], [-0.05, 0.16], [-0.24, 1], [0.66, -0.2], [0.06, -0.2]]), 0.07), [0.0, -0.02, 0.34], 0.85],
  flag: () => [poly(pts([[-0.7, 1], [-0.7, -1], [0.85, -0.72], [0.35, -0.32], [0.85, 0.08], [-0.5, 0.08], [-0.5, 1]]), 0.06), [-0.12, -0.4, 0.38], 0.9],
  heart: () => [polar((t) => [Math.sin(t) ** 3, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 16]), [0, -0.12, 0.5]],
  cross: () => [poly(pts([[-0.27, -1], [0.27, -1], [0.27, -0.27], [1, -0.27], [1, 0.27], [0.27, 0.27], [0.27, 1], [-0.27, 1], [-0.27, 0.27], [-1, 0.27], [-1, -0.27], [-0.27, -0.27]]), 0.1), [0, 0, 0.3], 0.85],
  mountain: () => [poly(pts([[-1, 0.75], [-0.35, -0.6], [-0.08, -0.15], [0.35, -0.95], [1, 0.75]]), 0.1), [0, 0.32, 0.45]],
  apple: () => [radial((t) => { const a = Math.atan2(Math.sin(t), Math.cos(t)); return 1 - 0.22 * Math.exp(-(a * a) / 0.065) - 0.07 * Math.exp(-((Math.abs(a) - Math.PI) ** 2) / 0.2) + 0.34 * Math.exp(-((a - 0.1) ** 2) / 0.0025); }, 1.06, 1, 720), [0, 0.12, 0.5]],
  keyhole: () => [catmull(pts([[0, -0.98], [0.45, -0.83], [0.62, -0.38], [0.42, 0.06], [0.56, 1], [-0.56, 1], [-0.42, 0.06], [-0.62, -0.38], [-0.45, -0.83]])), [0, -0.38, 0.42]],
  column: () => [poly(pts([[-0.8, -1], [0.8, -1], [0.8, -0.78], [0.55, -0.78], [0.55, 0.78], [0.8, 0.78], [0.8, 1], [-0.8, 1], [-0.8, 0.78], [-0.55, 0.78], [-0.55, -0.78], [-0.8, -0.78]]), 0.06), [0, -0.25, 0.42]],
  house: () => [poly(pts([[-0.85, 1], [-0.85, -0.1], [0, -0.95], [0.85, -0.1], [0.85, 1]]), 0.12), [0, 0.28, 0.5]],
  piggy: () => [catmull(pts([[-0.92, 0.02], [-0.78, -0.42], [-0.38, -0.64], [-0.22, -0.95], [0.02, -0.68], [0.45, -0.62], [0.85, -0.36], [1, -0.1], [1, 0.16], [0.8, 0.3], [0.66, 0.55], [0.62, 0.88], [0.4, 0.88], [0.36, 0.64], [-0.36, 0.64], [-0.4, 0.88], [-0.62, 0.88], [-0.66, 0.52], [-0.92, 0.3]])), [0.42, -0.22, 0.32]],
  shield: () => [catmull(pts([[0, -1], [0.5, -0.84], [0.86, -0.86], [0.86, 0], [0.52, 0.64], [0, 1], [-0.52, 0.64], [-0.86, 0], [-0.86, -0.86], [-0.5, -0.84]])), [0, -0.2, 0.5]],
  stamp: () => [poly(pts([[-0.26, -1], [0.26, -1], [0.26, -0.3], [0.9, -0.02], [0.9, 0.55], [0.7, 0.55], [0.7, 0.9], [-0.7, 0.9], [-0.7, 0.55], [-0.9, 0.55], [-0.9, -0.02], [-0.26, -0.3]]), 0.08), [0, 0.22, 0.5]],
  octagon: () => [poly(Array.from({ length: 8 }, (_, i) => rot([0, -1], (i + 0.5) * TAU / 8)), 0.12), [0, 0, 0.5]],
  bowl: () => [poly(pts([[-1, -0.3], [1, -0.3], [0.75, 0.38], [0.32, 0.6], [0.36, 0.86], [-0.36, 0.86], [-0.32, 0.6], [-0.75, 0.38]]), 0.12), [0, 0.1, 0.55]],
  hammer: () => [poly(pts([[-0.95, -0.9], [0.55, -0.9], [0.95, -0.55], [0.95, -0.32], [0.17, -0.32], [0.17, 1], [-0.2, 1], [-0.2, -0.32], [-0.95, -0.32]]), 0.08), [-0.25, -0.61, 0.4], 0.9],
  chalkboard: () => [poly(pts([[-1, -0.75], [1, -0.75], [1, 0.4], [0.6, 0.4], [0.76, 1], [0.56, 1], [0.4, 0.4], [-0.4, 0.4], [-0.56, 1], [-0.76, 1], [-0.6, 0.4], [-1, 0.4]]), 0.06), [0, -0.18, 0.55]],
  bulb: () => [catmull(pts([[0, -1], [0.56, -0.86], [0.76, -0.36], [0.52, 0.18], [0.36, 0.44], [0.36, 0.72], [0.2, 0.92], [-0.2, 0.92], [-0.36, 0.72], [-0.36, 0.44], [-0.52, 0.18], [-0.76, -0.36], [-0.56, -0.86]])), [0, -0.35, 0.45]],
  page: () => [poly(pts([[-0.72, -1], [0.3, -1], [0.72, -0.58], [0.72, 1], [-0.72, 1]]), 0.1), [0, 0, 0.45]],
  book: () => [poly(pts([[-1, -0.72], [-0.15, -0.86], [0, -0.7], [0.15, -0.86], [1, -0.72], [1, 0.74], [0.15, 0.62], [0, 0.78], [-0.15, 0.62], [-1, 0.74]]), 0.08), [0, -0.05, 1.0]],
  mortarboard: () => [poly(pts([[-1, -0.36], [0, -0.86], [1, -0.36], [0.56, -0.14], [0.56, 0.55], [-0.56, 0.55], [-0.56, -0.14]]), 0.1), [0, 0.14, 0.45]],
  tag: () => [poly(pts([[-1, 0], [-0.5, -0.6], [1, -0.6], [1, 0.6], [-0.5, 0.6]]), 0.12), [0.22, 0, 0.5]],
  clipboard: () => [poly(pts([[-0.8, -0.8], [-0.3, -0.8], [-0.24, -1], [0.24, -1], [0.3, -0.8], [0.8, -0.8], [0.8, 1], [-0.8, 1]]), 0.1), [0, 0.02, 0.5]],
  bubble: () => [poly(pts([[-1, -0.72], [1, -0.72], [1, 0.45], [-0.12, 0.45], [-0.52, 0.86], [-0.48, 0.45], [-1, 0.45]]), 0.16), [0, -0.14, 0.5]],
  megaphone: () => [poly(pts([[-1, -0.25], [-0.4, -0.25], [0.72, -0.88], [0.72, 0.88], [-0.4, 0.25], [-0.52, 0.25], [-0.36, 0.76], [-0.68, 0.76], [-0.86, 0.25], [-1, 0.25]]), 0.08), [0.22, 0, 0.36], 0.9],
  leaf: () => [catmull(pts([[0, -1], [0.55, -0.5], [0.62, 0.2], [0.22, 0.72], [0, 1], [-0.22, 0.72], [-0.62, 0.2], [-0.55, -0.5]])), [0, -0.02, 0.4]],
  arrow: () => [poly(pts([[0, -1], [0.88, -0.1], [0.36, -0.1], [0.36, 1], [-0.36, 1], [-0.36, -0.1], [-0.88, -0.1]]), 0.1), [0, 0.22, 0.36], 0.9],
  play: () => [poly(pts([[-0.75, -0.95], [0.95, 0], [-0.75, 0.95]]), 0.28), [-0.22, 0, 0.42]],
  bars: () => [poly(pts([[-1, 1], [-1, 0], [-0.4, 0], [-0.4, -0.5], [0.2, -0.5], [0.2, -1], [0.8, -1], [0.8, 1]]), 0.08), [-0.1, 0.5, 0.6]],
  people: () => [catmull(pts([[-1, 1], [-1, 0.35], [-0.86, -0.08], [-0.56, -0.2], [-0.72, -0.52], [-0.56, -0.86], [-0.26, -0.86], [-0.08, -0.6], [0.08, -0.6], [0.26, -0.86], [0.56, -0.86], [0.72, -0.52], [0.56, -0.2], [0.86, -0.08], [1, 0.35], [1, 1], [0, 1.02]])), [0, 0.3, 0.56]],
  flame: () => [catmull(pts([[0.05, -1], [0.3, -0.55], [0.7, -0.2], [0.72, 0.35], [0.4, 0.86], [-0.4, 0.86], [-0.72, 0.35], [-0.55, -0.15], [-0.3, 0.05], [-0.25, -0.45]])), [0, 0.35, 0.42]],
  pin: () => [catmull(pts([[0, -1], [0.66, -0.76], [0.8, -0.2], [0.46, 0.4], [0, 1], [-0.46, 0.4], [-0.8, -0.2], [-0.66, -0.76]])), [0, -0.3, 0.45]],
  drop: () => [polar((t) => [Math.sin(t) * Math.sin(t / 2) ** 1.25 * 0.78, -Math.cos(t)]), [0, 0.32, 0.42]],
  arch: () => [poly(pts([[-0.68, 1], [-0.68, -0.3], ...arc(0, -0.3, 0.68, -Math.PI / 2, Math.PI / 2, 40), [0.68, -0.3], [0.68, 1]]), 0.08), [0, -0.05, 0.45]],
  cube: () => [poly(Array.from({ length: 6 }, (_, i) => rot([0, -1], i * TAU / 6)), 0.12), [0, 0.05, 0.5]],
  gauge: () => [poly(pts([[-1, 0.4], ...arc(0, 0.4, 1, -Math.PI / 2, Math.PI / 2, 60), [1, 0.4], [1, 0.6], [-1, 0.6]]), 0.08), [0, -0.05, 0.55]],
  flower: () => [radial((t) => 0.56 + 0.44 * Math.abs(Math.cos(2.5 * t)) ** 0.8, 1, 1, 720), [0, 0.02, 0.38]],
  pixel: () => [poly(pts([[-0.4, -1], [0.4, -1], [0.4, -0.8], [0.8, -0.8], [0.8, -0.4], [1, -0.4], [1, 0.4], [0.8, 0.4], [0.8, 0.8], [0.4, 0.8], [0.4, 1], [-0.4, 1], [-0.4, 0.8], [-0.8, 0.8], [-0.8, 0.4], [-1, 0.4], [-1, -0.4], [-0.8, -0.4], [-0.8, -0.8], [-0.4, -0.8]]), 0.02), [0, -0.05, 0.6]],
  pie: () => [poly(pts([[0, 0], ...arc(0, 0, 1, 1.4, 0.35 + TAU, 80)]), 0.08), [-0.32, -0.1, 0.42]],
  clapper: () => [poly(pts([[-0.9, -0.32], [-0.9, -0.55], [0.72, -1], [0.8, -0.76], [-0.42, -0.32], [0.9, -0.32], [0.9, 0.9], [-0.9, 0.9]]), 0.06), [0, 0.28, 0.55]],
  film: () => { const top: Pt[] = [[-1, -0.62]], bot: Pt[] = [[1, 0.62]]; for (const c of [-0.6, -0.2, 0.2, 0.6]) top.push([c - 0.1, -0.62], [c - 0.1, -0.44], [c + 0.1, -0.44], [c + 0.1, -0.62]); top.push([1, -0.62]); for (const c of [0.6, 0.2, -0.2, -0.6]) bot.push([c + 0.1, 0.62], [c + 0.1, 0.44], [c - 0.1, 0.44], [c - 0.1, 0.62]); bot.push([-1, 0.62]); return [poly([...top, ...bot], 0.03), [0, 0, 0.5]]; },
  cursor: () => [poly(pts([[-0.62, -1], [0.72, 0.3], [0.1, 0.34], [0.46, 0.98], [0.2, 1.1], [-0.13, 0.46], [-0.62, 0.9]]), 0.06), [-0.28, -0.05, 0.32], 0.85],
  monitor: () => [poly(pts([[-1, -0.8], [1, -0.8], [1, 0.45], [0.2, 0.45], [0.28, 0.82], [0.55, 0.82], [0.55, 1], [-0.55, 1], [-0.55, 0.82], [-0.28, 0.82], [-0.2, 0.45], [-1, 0.45]]), 0.06), [0, -0.18, 0.55]],
  phone: () => [poly(pts([[-0.56, -1], [0.56, -1], [0.56, 1], [-0.56, 1]]), 0.24), [0, -0.2, 0.4]],
  gear: () => [radial((t) => 0.8 + 0.16 * Math.tanh(3 * Math.cos(8 * t)) / Math.tanh(3), 1, 1, 720), [0, 0, 0.42]],
  cylinder: () => [[...arc(0, -0.72, 0.82, -Math.PI / 2, Math.PI / 2, 40, 0.26), [0.82, 0.72], ...arc(0, 0.72, 0.82, Math.PI / 2, 3 * Math.PI / 2, 40, 0.26)], [0, 0.06, 0.5]],
  star: () => [poly(Array.from({ length: 12 }, (_, i) => rot([0, i % 2 ? -0.56 : -1], i * TAU / 12)), 0.1), [0, 0, 0.36]],
  keycap: () => [poly(pts([[-0.72, -0.82], [0.72, -0.82], [1, 0.86], [-1, 0.86]]), 0.16), [0, 0.02, 0.5]],
  rocket: () => [catmull(pts([[0, -1], [0.36, -0.55], [0.4, 0.25], [0.72, 0.65], [0.62, 0.96], [0.3, 0.76], [-0.3, 0.76], [-0.62, 0.96], [-0.72, 0.65], [-0.4, 0.25], [-0.36, -0.55]])), [0, -0.22, 0.32], 0.9],
  crystal: () => [poly(pts([[0, -1], [0.66, -0.34], [0.5, 0.8], [-0.2, 1], [-0.66, 0.2]]), 0.08), [0, 0, 0.45]],
  nib: () => [poly(pts([[0, 1], [0.6, 0], [0.45, -0.55], [0.45, -1], [-0.45, -1], [-0.45, -0.55], [-0.6, 0]]), 0.08), [0, -0.42, 0.4]],
  gamepad: () => [catmull(pts([[-0.9, -0.42], [-0.4, -0.5], [0.4, -0.5], [0.9, -0.42], [1, 0.3], [0.76, 0.66], [0.42, 0.32], [-0.42, 0.32], [-0.76, 0.66], [-1, 0.3]])), [0, -0.12, 0.5]],
  crescent: () => {
    const c2: Pt = [0.48, -0.26], r2 = 0.84, inside2 = ([x, y]: Pt) => Math.hypot(x - c2[0], y - c2[1]) < r2;
    const outer = polar((t) => [Math.sin(t), -Math.cos(t)], 720), inner = polar((t) => [c2[0] + Math.sin(t) * r2, c2[1] - Math.cos(t) * r2], 720);
    const run = (ps: Pt[], keep: (p: Pt) => boolean) => { const n = ps.length; const s = ps.findIndex((p, i) => keep(p) && !keep(ps[(i - 1 + n) % n]!)); const o: Pt[] = []; for (let k = 0; k < n; k++) { const p = ps[(s + k) % n]!; if (!keep(p)) break; o.push(p); } return o; };
    const a = run(outer, (p) => !inside2(p)), b = run(inner, (p) => Math.hypot(p[0], p[1]) < 1).reverse();
    return [[...a, ...b], [-0.62, 0.24, 0.3], 0.85];
  },
  puzzle: () => [poly(pts([[-0.8, -0.8], ...arc(0, -0.98, 0.28, -2.3, 2.3, 30), [0.8, -0.8], ...arc(0.98, 0, 0.28, -0.73, 3.87, 30), [0.8, 0.8], [-0.8, 0.8], ...arc(-0.62, 0, 0.26, 3.907, -0.765, 30)]), 0.08), [0.12, 0.2, 0.46]],
  signpost: () => [poly(pts([[-0.1, 1], [-0.1, 0.15], [-0.78, 0.15], [-1, -0.05], [-0.78, -0.25], [-0.1, -0.25], [-0.1, -1], [0.1, -1], [0.1, -0.88], [0.78, -0.88], [1, -0.67], [0.78, -0.46], [0.1, -0.46], [0.1, 1]]), 0.06), [0.44, -0.67, 0.34], 0.85],
  necktie: () => [poly(pts([[-0.24, -1], [0.24, -1], [0.32, -0.76], [0.13, -0.55], [0.44, 0.62], [0, 1], [-0.44, 0.62], [-0.13, -0.55], [-0.32, -0.76]]), 0.07), [0, 0.22, 0.32], 0.9],
  bowtie: () => [poly(pts([[-1, -0.62], [-0.24, -0.22], [0.24, -0.22], [1, -0.62], [1, 0.62], [0.24, 0.22], [-0.24, 0.22], [-1, 0.62]]), 0.16), [0, 0, 1.18]],
  lighthouse: () => [poly(pts([[-0.52, 1], [-0.34, -0.32], [-0.46, -0.32], [-0.46, -0.52], [-0.26, -0.52], [-0.26, -0.78], [0, -1], [0.26, -0.78], [0.26, -0.52], [0.46, -0.52], [0.46, -0.32], [0.34, -0.32], [0.52, 1]]), 0.05), [0, 0.18, 0.34], 0.9],
  compass: () => [poly(pts([[0, -1], [0.3, -0.3], [0.85, 0], [0.3, 0.3], [0, 1], [-0.3, 0.3], [-0.85, 0], [-0.3, -0.3]]), 0.08), [0, 0, 0.3], 0.85],
  hub: () => [radial((t) => { let r = 0.5; for (let k = 0; k < 6; k++) { let d = t - k * TAU / 6; d = Math.atan2(Math.sin(d), Math.cos(d)); r += 0.5 * Math.exp(-(d * d) / (2 * 0.13 * 0.13)); } return r; }, 1, 1, 720), [0, 0, 0.38]],
  calendar: () => [poly(pts([[-0.9, -0.74], [-0.52, -0.74], [-0.52, -1], [-0.3, -1], [-0.3, -0.74], [0.3, -0.74], [0.3, -1], [0.52, -1], [0.52, -0.74], [0.9, -0.74], [0.9, 0.9], [-0.9, 0.9]]), 0.06), [0, 0.08, 0.55]],
  rosette: () => [radial((t) => 0.9 + 0.1 * Math.cos(14 * t), 1, 1, 720), [0, 0, 0.45]],
  padlock: () => [poly(pts([[-0.8, 1], [-0.8, -0.05], [-0.46, -0.05], [-0.46, -0.42], ...arc(0, -0.42, 0.46, -Math.PI / 2, Math.PI / 2, 40), [0.46, -0.42], [0.46, -0.05], [0.8, -0.05], [0.8, 1]]), 0.08), [0, 0.45, 0.5]],
};

function holistaKnot(): ShapeDef {
  const A = 2.3721187, turn = 2.7559567, sq = 0.8952673;
  const line = polar((t) => { const [x, y] = rot([Math.sin(t) + A * Math.sin(3 * t), Math.cos(t) - A * Math.cos(3 * t)], turn); return [x, y * sq]; }, 720);
  return [line, [0, 0, 1.0]];
}

export function cloudPath(cx: number, cy: number, rx: number, ry: number, n = 8): string {
  const P = Array.from({ length: n }, (_, i) => { const a = (i / n) * TAU + 0.3; return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry] as Pt; });
  let d = `M${P[0]![0].toFixed(2)} ${P[0]![1].toFixed(2)}`;
  for (let i = 1; i <= n; i++) { const A = P[i - 1]!, B = P[i % n]!, r = Math.hypot(B[0] - A[0], B[1] - A[1]) * 0.58; d += ` A${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${B[0].toFixed(2)} ${B[1].toFixed(2)}`; }
  return d + 'Z';
}


// Jev, the fast decider: a squiggle, always a little restless, with uneven eyes (the plan's cast table)
S.squiggle = () => [radial((t) => 0.8 + 0.11 * Math.sin(5 * t + 0.4) + 0.07 * Math.sin(9 * t + 1.3), 1.06, 0.94, 720), [0, -0.02, 0.48]];
S.holista = holistaKnot;

/* ---------- the bots' own shapes (0.27.0) ----------
 * Tom, 2026-11-30, on a four-lobed Holista drawn in the INKLINE
 * work: "I like better than the venn diagram version. for all the others,
 * I'd like similar shapes". So a bot is a soft shape made of ICOR's circles
 * (since 0.32.0): few parts, round, no pictures. The pictures above (a crown, a megaphone) stay only for the moments
 * a working face turns into what it works on (work.ts). */
type Circle = [number, number, number];
/** The outline of a union of circles, seen from the middle, with the joins
 * rounded off (a soft maximum: `k` large is sharp, small is round). */
function softUnion(circles: Circle[], k = 16, n = 720): Pt[] {
  return polar((t) => {
    const ux = Math.sin(t), uy = -Math.cos(t);
    let top = -Infinity;
    const ds = circles.map(([cx, cy, r]) => {
      const b = ux * cx + uy * cy, disc = b * b - (cx * cx + cy * cy) + r * r;
      const d = disc >= 0 ? b + Math.sqrt(disc) : Math.max(0, b) * 0.5;
      top = Math.max(top, d);
      return d;
    });
    const r = top + Math.log(ds.reduce((sum, d) => sum + Math.exp(k * (d - top)), 0)) / k;
    return [ux * r, uy * r];
  }, n);
}
const ring = (count: number, dist: number, r: number, turn = 0): Circle[] => Array.from({ length: count }, (_, i) => { const a = turn + (i * TAU) / count; return [Math.sin(a) * dist, -Math.cos(a) * dist, r]; });
/** The inside of circles, seen from the middle, with the tips rounded (a soft minimum): a lens is two circles' overlap. */
function softMeet(circles: Circle[], k = 18, n = 720): Pt[] {
  return polar((t) => {
    const ux = Math.sin(t), uy = -Math.cos(t);
    let low = Infinity;
    const ds = circles.map(([cx, cy, r]) => {
      const b = ux * cx + uy * cy, disc = b * b - (cx * cx + cy * cy) + r * r;
      const d = disc >= 0 ? b + Math.sqrt(disc) : 0;
      low = Math.min(low, d);
      return d;
    });
    const r = low - Math.log(ds.reduce((sum, d) => sum + Math.exp(-k * (d - low)), 0)) / k;
    return [ux * r, uy * r];
  }, n);
}
/* THE BOTS' SHAPES ARE ICOR'S CIRCLES (0.32.0). Every shape is made of the
 * circles of the ICOR Venn that Holista wears: one circle, the lens where two
 * meet, two, three or more lobes in a ring, a row or an arc, a bloom, an ink
 * blot and a marker stroke from INKLINE, and the chat bubble. Holista's own
 * four-lobed clover stays hers. */
const SOFT: Record<string, () => ShapeDef> = {
  dot: () => [radial(() => 1, 1, 1, 720), [0, -0.04, 0.46]],
  lens: () => [softMeet([[-0.52, 0, 1.08], [0.52, 0, 1.08]], 16), [0, -0.06, 0.4]],
  duo: () => [softUnion([[-0.36, 0.04, 0.64], [0.38, -0.04, 0.62]], 22), [0, -0.04, 0.5]],
  stack: () => [softUnion([[0, -0.5, 0.5], [0, 0.32, 0.7]], 20), [0, -0.46, 0.4]],
  trio: () => [softUnion(ring(3, 0.44, 0.6, 0), 16), [0, 0.02, 0.44]],
  venn: () => [softUnion(ring(3, 0.52, 0.56, Math.PI), 44), [0, -0.1, 0.46]],
  five: () => [softUnion(ring(5, 0.5, 0.46), 30), [0, 0, 0.42]],
  six: () => [softUnion([...ring(6, 0.7, 0.3, Math.PI / 6), [0, 0, 0.62]], 34), [0, 0, 0.42]],
  row: () => [softUnion([[-0.64, 0.06, 0.4], [0, -0.04, 0.48], [0.64, 0.06, 0.4]], 14), [0, -0.04, 0.46]],
  arc: () => [softUnion([[-0.6, 0.22, 0.42], [0, -0.14, 0.52], [0.6, 0.22, 0.42]], 14), [0, -0.12, 0.46]],
  bloom: () => [softUnion([[0, 0.16, 0.74], [-0.56, -0.5, 0.3], [0, -0.7, 0.3], [0.56, -0.5, 0.3]], 16), [0, 0.12, 0.46]],
  blot: () => [softUnion([[0, 0, 0.7], [0.5, -0.38, 0.36], [-0.56, 0.3, 0.38], [0.36, 0.5, 0.3], [-0.42, -0.52, 0.28], [0.66, 0.16, 0.26]], 10), [0, -0.04, 0.44]],
  stroke: () => [softUnion(Array.from({ length: 7 }, (_, i) => { const u = i / 6; return [-0.72 + 1.44 * u, 0.26 - 0.52 * u, 0.5 - 0.08 * u] as Circle; }), 8), [0, 0, 0.44]],
  chat: () => [poly(pts([[-1, -0.78], [1, -0.78], [1, 0.42], [-0.08, 0.42], [-0.5, 0.9], [-0.46, 0.42], [-1, 0.42]]), 0.36, 20), [0, -0.18, 0.46]],
};
Object.assign(S, SOFT);

/* WORK SHAPES (0.35.0). Tom, 2026-11-30: "add 20 more shapes that represent
 * different work areas like the speech buble does". Each is one soft
 * silhouette you can read at a glance, with room for the eyes, and at most a
 * couple of faint detail lines (an envelope's flap, a calendar's header, a
 * camera's lens) that turn with the face. Names are new, so the pictures a
 * working face turns into (work.ts) stay as they were. */
const ringPts = (cx: number, cy: number, r: number, n = 48): Pt[] => arc(cx, cy, r, 0, TAU, n);
const WORK: Record<string, () => ShapeDef> = {
  // inbox, email
  mail: () => [poly(pts([[-1, -0.66], [1, -0.66], [1, 0.66], [-1, 0.66]]), 0.24, 12), [0, 0.3, 0.52], 1, [pts([[-0.84, -0.52], [0, 0.04], [0.84, -0.52]])]],
  // planning, schedule
  day: () => [poly(pts([[-0.9, -0.72], [-0.6, -0.72], [-0.6, -1], [-0.32, -1], [-0.32, -0.72], [0.32, -0.72], [0.32, -1], [0.6, -1], [0.6, -0.72], [0.9, -0.72], [0.9, 0.9], [-0.9, 0.9]]), 0.16, 10), [0, 0.28, 0.5], 1, [pts([[-0.9, -0.3], [0.9, -0.3]])]],
  // finance, money
  coin: () => [radial(() => 1, 1, 1, 720), [0, -0.02, 0.44], 1, [ringPts(0, 0, 0.76)]],
  // health, care
  care: () => [polar((t) => [Math.sin(t) ** 3, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 16]), [0, -0.1, 0.5]],
  // home, family
  home: () => [poly(pts([[-0.86, 0.9], [-0.86, -0.08], [0, -0.92], [0.86, -0.08], [0.86, 0.9]]), 0.24, 12), [0, 0.32, 0.5]],
  // work, business, clients
  case: () => [poly(pts([[-1, -0.5], [-0.34, -0.5], [-0.34, -0.86], [0.34, -0.86], [0.34, -0.5], [1, -0.5], [1, 0.8], [-1, 0.8]]), 0.2, 10), [0, 0.3, 0.56], 1, [pts([[-1, -0.04], [1, -0.04]])]],
  // ideas, creativity
  idea: () => [catmull(pts([[0, -1], [0.56, -0.86], [0.78, -0.36], [0.54, 0.16], [0.36, 0.44], [0.36, 0.74], [0.2, 0.94], [-0.2, 0.94], [-0.36, 0.74], [-0.36, 0.44], [-0.54, 0.16], [-0.78, -0.36], [-0.56, -0.86]])), [0, -0.34, 0.46], 1, [pts([[-0.34, 0.6], [0.34, 0.6]])]],
  // research, search
  loupe: () => {
    const c: Pt = [-0.2, -0.2], r = 0.74, h = 3 * Math.PI / 4, g = Math.asin(0.2 / r), d: Pt = [Math.sin(h), -Math.cos(h)];
    const ring = arc(c[0], c[1], r, h + g, h + TAU - g, 60), a = ring[ring.length - 1]!, b = ring[0]!;
    return [poly([...ring, [a[0] + d[0] * 0.74, a[1] + d[1] * 0.74], [b[0] + d[0] * 0.74, b[1] + d[1] * 0.74]], 0.14), [c[0], c[1], 0.46], 1, [ringPts(c[0], c[1], 0.56)]];
  },
  // writing, editing
  pen: () => {
    const a = Math.PI / 5;
    const body = poly(pts([[-0.36, -1], [0.36, -1], [0.36, 0.42], [0, 1], [-0.36, 0.42]]), 0.14, 10).map((p) => rot(p, a));
    return [body, [rot([0, -0.42], a)[0], rot([0, -0.42], a)[1], 0.36], 0.9, [pts([[-0.36, 0.42], [0.36, 0.42]]).map((p) => rot(p, a))]];
  },
  // photos, video, media
  camera: () => [poly(pts([[-1, -0.5], [-0.42, -0.5], [-0.28, -0.8], [0.28, -0.8], [0.42, -0.5], [1, -0.5], [1, 0.78], [-1, 0.78]]), 0.2, 10), [0, 0.14, 0.42], 1, [ringPts(0, 0.14, 0.5)]],
  // goals, wins, achievements
  cup: () => [poly(pts([[-0.62, -0.9], [0.62, -0.9], [0.62, -0.8], [0.94, -0.8], [0.9, -0.4], [0.54, -0.18], [0.24, 0.24], [0.16, 0.56], [0.46, 0.64], [0.46, 0.92], [-0.46, 0.92], [-0.46, 0.64], [-0.16, 0.56], [-0.24, 0.24], [-0.54, -0.18], [-0.9, -0.4], [-0.94, -0.8], [-0.62, -0.8]]), 0.14, 10), [0, -0.5, 0.42], 0.9],
  // tech, automation, tools
  cog: () => [radial((t) => 0.84 + 0.14 * Math.tanh(2 * Math.cos(8 * t)) / Math.tanh(2), 1, 1, 720), [0, 0, 0.44]],
  // learning, courses
  cap: () => [poly(pts([[-1, -0.36], [0, -0.86], [1, -0.36], [0.56, -0.14], [0.56, 0.56], [-0.56, 0.56], [-0.56, -0.14]]), 0.16, 10), [0, 0.18, 0.46]],
  // nature, garden, growth
  tree: () => [softUnion([[-0.46, -0.24, 0.42], [0.46, -0.24, 0.42], [0, -0.56, 0.46], [0, -0.12, 0.52], [0, 0.5, 0.2], [0, 0.72, 0.2], [0, 0.86, 0.2]], 12), [0, -0.26, 0.44]],
  // fitness, sport
  weight: () => [poly(pts([[-1, -0.6], [-0.5, -0.6], [-0.5, -0.17], [0.5, -0.17], [0.5, -0.6], [1, -0.6], [1, 0.6], [0.5, 0.6], [0.5, 0.17], [-0.5, 0.17], [-0.5, 0.6], [-1, 0.6]]), 0.18, 10), [0, 0, 1.5], 0.9],
  // travel, trips
  balloon: () => [softUnion([[0, -0.28, 0.72], [0, 0.42, 0.26], [0, 0.62, 0.16], [0, 0.84, 0.18]], 12), [0, -0.3, 0.46]],
  // shopping, sales, prices
  price: () => [poly(pts([[-1, 0], [-0.46, -0.62], [1, -0.62], [1, 0.62], [-0.46, 0.62]]), 0.22, 10), [0.3, 0, 0.5], 1, [ringPts(-0.5, 0, 0.12, 24)]],
  // security, legal, privacy
  guard: () => [catmull(pts([[0, -1], [0.5, -0.84], [0.86, -0.86], [0.86, 0], [0.52, 0.64], [0, 1], [-0.52, 0.64], [-0.86, 0], [-0.86, -0.86], [-0.5, -0.84]])), [0, -0.22, 0.48]],
  // data, reports, analytics
  chart: () => [poly(pts([[-1, 0.9], [-1, 0.04], [-0.36, 0.04], [-0.36, -0.4], [0.3, -0.4], [0.3, -0.95], [0.95, -0.95], [0.95, 0.9]]), 0.2, 10), [0, 0.5, 0.62]],
  // code, development
  laptop: () => [poly(pts([[-0.8, -0.86], [0.8, -0.86], [0.8, 0.4], [1, 0.52], [1, 0.74], [-1, 0.74], [-1, 0.52], [-0.8, 0.4]]), 0.12, 10), [0, -0.24, 0.5], 1, [pts([[-0.8, 0.44], [0.8, 0.44]])]],
};
Object.assign(S, WORK);
/* Holista: four round lobes with soft notches between them (redrawn
 * 2026-11-30 from Tom's picture; the Venn knot was 0.25.0's). */
S.holista = () => [softUnion(ring(4, 0.56, 0.6, Math.PI / 4), 40), [0, 0, 0.58], 1.2];

/* ---------- colour and pose (0.28.0) ----------
 * Tom, 2026-11-30: "let me also pick colors and switch from outline to
 * filled color, which would need different eye color, like black. And also
 * make the move in 3D in the directions the eyes are looking". A face is a
 * filled shape in its bot's colour with ink eyes. */
/** The colours a bot can pick, by name. Warm-leaning so they sit with INKLINE's ink and paper; the marker stays the one accent. */
export const BOT_COLOURS: ReadonlyArray<readonly [string, string]> = [
  ['orange', '#F29B38'], ['red', '#E5484D'], ['pink', '#E2559E'], ['purple', '#8E62F0'],
  ['blue', '#3F7FEE'], ['sky', '#4DAEE0'], ['teal', '#26AFA2'], ['green', '#46B47E'],
  ['yellow', '#EEC04F'], ['brown', '#9A6B45'], ['slate', '#737985'], ['paper', '#F2EFE8'],
  ['marker', '#FF5A2D'],
];
/** INKLINE's one accent: the lead bot's colour unless it chose another (Tom, 2026-11-30: "make default orchestrator bot INKLINE accent color"). */
export const LEAD_COLOUR = '#FF5A2D';
/** A bot's colour: a hex it chose, a palette name, the marker for the lead, or one its name picks (Holista's lobes are paper). */
export function botColour(name: string, color: string | null | undefined, shape?: string | null, lead = false): string {
  const c = (color ?? '').trim();
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(c)) return c;
  const named = BOT_COLOURS.find(([n]) => n === c.toLowerCase());
  if (named) return named[1];
  if (lead) return LEAD_COLOUR;
  if (shape === 'holista') return '#F2EFE8';
  // Any colour but paper and the marker (the lead's), spread evenly over names.
  return BOT_COLOURS[Math.floor(rng(name || 'bot', 11)() * (BOT_COLOURS.length - 2))]![1];
}
/** How a face rests when it is not looking anywhere: a gaze (-1..1 each way) and a roll in degrees, its own. */
export function homePose(name: string): { gx: number; gy: number; roll: number } {
  const r = rng(name || 'bot', 5);
  return { gx: (r() * 2 - 1) * 0.35, gy: -0.3 + r() * 0.38, roll: (r() * 2 - 1) * 9 };
}
/**
 * A point of the face (in its 100 box) on a head turned toward a gaze: the
 * face is a gently domed plate, turned by `lx` (left/right) and `ly`
 * (up/down) and seen in perspective, so the side turning away shortens and
 * the front slides round. Returns the point and how much it is scaled there.
 */
export function turned(p: Pt, lx: number, ly: number): [number, number, number] {
  const yaw = lx * 0.46, pitch = ly * 0.34, R = 48;
  const px = p[0] - 50, py = p[1] - 50;
  const pz = Math.sqrt(Math.max(0, R * R - px * px - py * py)) * 0.5;
  const x1 = px * Math.cos(yaw) + pz * Math.sin(yaw), z1 = -px * Math.sin(yaw) + pz * Math.cos(yaw);
  const y2 = py * Math.cos(pitch) + z1 * Math.sin(pitch), z2 = -py * Math.sin(pitch) + z1 * Math.cos(pitch);
  // Perspective relative to the face at rest, so a face looking straight ahead is drawn exactly as it is.
  const k = 240 / (240 - (z2 - pz));
  return [50 + x1 * k, 50 + y2 * k, k];
}

/**
 * THE LIGHT IS IN THE ROOM, NOT ON THE FACE (Tom, 2026-11-30: "one stationary
 * top left light source in 3D space"). A lamp above and to the left lights a
 * round body at the same place against its outline however the body turns:
 * the face turns under the light, the light does not turn with it. So a spot
 * of light set at `p` on the face at rest (its outline's box `rest`: centre
 * x, y, width, height) keeps that place against the outline's box now
 * (`box`), and keeps its place on screen when the face rolls `roll` degrees.
 * Returned in the face's own drawing space, inside the roll.
 */
export function lightOnOutline(p: Pt, rest: readonly [number, number, number, number], box: readonly [number, number, number, number], roll = 0): [number, number] {
  const ox = ((p[0] - rest[0]) / (rest[2] || 1)) * box[2];
  const oy = ((p[1] - rest[1]) / (rest[3] || 1)) * box[3];
  const r = (-roll * Math.PI) / 180;
  return [box[0] + ox * Math.cos(r) - oy * Math.sin(r), box[1] + ox * Math.sin(r) + oy * Math.cos(r)];
}

/** The box round an outline: centre x, y, width, height. */
export function outlineBox(pts: readonly Pt[]): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [(x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0];
}

/** Where an eye sits on a face turned toward (`lx`, `ly`), and its half width and height; `k` is its own scale, `open` below 1 a blink. */
export function eyeAt(e: FigureEye, side: -1 | 1, lx: number, ly: number, k: number, open = 1): { x: number; y: number; w: number; h: number; lean: number } {
  const away = Math.max(0, side * lx);
  const [x, y, s] = turned([e.x + lx * e.r * 0.55 * (1 - 0.35 * away), e.y + ly * e.r * 0.45], lx, ly);
  let w = e.rx * k * s * (1 - 0.3 * away);
  let h = e.ry * k * s * (1 - 0.1 * Math.abs(ly));
  if (open < 1) {
    // Shut: the ellipse squashes to a short flat line and widens a little.
    h = Math.max(w * 0.42, h * open);
    w *= 1 + 0.15 * (1 - open);
  } else {
    h *= open;
  }
  return { x, y, w, h, lean: lx * 7 };
}

/** Ink for the eyes on a colour: INKLINE's ink with a little of the colour in it. */
export function inkOn(hex: string): string {
  const full = hex.length === 4 ? '#' + [...hex.slice(1)].map((c) => c + c).join('') : hex;
  const c = [1, 3, 5].map((i) => parseInt(full.slice(i, i + 2), 16));
  const ink = [9, 10, 12];
  return '#' + c.map((v, i) => Math.round(ink[i]! * 0.84 + v * 0.16).toString(16).padStart(2, '0')).join('');
}

/** A colour too pale to draw as a line on paper (the paper swatch): its outline falls back to the text colour in the light theme. */
export function isPale(hex: string): boolean {
  const full = hex.length === 4 ? '#' + [...hex.slice(1)].map((c) => c + c).join('') : hex;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 0.82;
}

/** A bot's still face as the inside of an icon (`addIcon`, a 100 box): its shape in its colour, its eyes in ink, in its own pose. */
export function faceIconSvg(name: string, face: string | null | undefined, color: string | null | undefined, eyes?: string | null, lead = false): string {
  const shape = botShape(name, face, lead);
  const g = figureGeometry(name, shape, 24, eyes ?? null);
  const fill = botColour(name, color, shape, lead), ink = inkOn(fill);
  const { gx, gy, roll } = homePose(name);
  const d = dPath(g.pts.map((p) => { const q = turned(p, gx, gy); return [q[0], q[1]] as Pt; }));
  const detailEls = g.details.map((l) => `<path class="aic-ico-detail" d="${dPath(l.map((p) => { const q = turned(p, gx, gy); return [q[0], q[1]] as Pt; }), false)}" fill="none" stroke="${ink}" stroke-opacity="0.35" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
  const eyeEls = g.eyes.map((e, i) => {
    const a = eyeAt(e, i ? 1 : -1, gx, gy, e.scale);
    const at = `class="aic-ico-eye" fill="${ink}" stroke="none" transform="translate(${a.x.toFixed(2)} ${a.y.toFixed(2)}) rotate(${a.lean.toFixed(2)})"`;
    return e.square
      ? `<rect x="${(-a.w).toFixed(2)}" y="${(-a.h).toFixed(2)}" width="${(2 * a.w).toFixed(2)}" height="${(2 * a.h).toFixed(2)}" rx="0.6" ${at}/>`
      : `<ellipse rx="${a.w.toFixed(2)}" ry="${a.h.toFixed(2)}" ${at}/>`;
  }).join('');
  /* Both looks are in the icon: the body class for outline faces turns the
     fill off and the line on, in the colour the group carries. */
  return `<g class="aic-ico${isPale(fill) ? ' is-pale' : ''}" color="${fill}" transform="rotate(${roll.toFixed(2)} 50 50)"><path class="aic-ico-shape" d="${d}" fill="${fill}" stroke="none"/>${detailEls}${eyeEls}</g>`;
}

/** The shapes a bot can wear, in the order the picker shows them (holista and squiggle are Holista's and Jev's). */
export const BOT_SHAPES: string[] = [...Object.keys(SOFT), ...Object.keys(WORK)];
/** The shapes a bot with none of its own gets by its name: the circle shapes, as before 0.35.0, so no bot changes its face. */
const BY_NAME: string[] = Object.keys(SOFT);
const RESERVED = new Set(['holista', 'squiggle']);
/** Every shape a bot wore before 0.32.0 (the soft set of 0.27-0.31 and the pictures before it), each given the ICOR shape nearest in spirit. */
const LEGACY: Record<string, string> = {
  // the soft shapes of 0.27-0.31
  blob: 'blot', pebble: 'dot', squircle: 'dot', pill: 'row', tablet: 'stack', wedge: 'trio', hexagon: 'six', gem: 'lens',
  cloud: 'arc', flower: 'five', trefoil: 'trio', peanut: 'duo', puff: 'bloom', teardrop: 'lens', bean: 'blot', ghost: 'stack',
  // the pictures before 0.27
  crown: 'five', magnifier: 'loupe', piggy: 'coin', bolt: 'stroke', megaphone: 'chat', tray: 'mail', nib: 'pen',
  stamp: 'six', cursor: 'lens', heart: 'care', leaf: 'tree', calendar: 'day', mortarboard: 'cap', bubble: 'chat',
  house: 'home', shield: 'guard', clapper: 'camera', bulb: 'idea', bars: 'chart', compass: 'five', rosette: 'six', star: 'five',
  people: 'duo', book: 'cap', page: 'stack', phone: 'stack', monitor: 'laptop', gear: 'cog', hammer: 'case', rocket: 'balloon', tag: 'price',
};
/** The shape a bot wears: its own soft shape, the soft one for a picture shape it chose before, or one picked by its name. */
export function botShape(name: string, face: string | null | undefined, lead = false): string {
  /* The lead (the main bot, Holista in an ICOR for Life vault) wears the
     four-leaf clover unless it chose another shape; the crown was the lead's
     picture before 0.27.0 (Tom, 2026-11-30). */
  if (lead && (!face || face === 'crown')) return 'holista';
  if (face && (RESERVED.has(face) || BOT_SHAPES.includes(face))) return face;
  if (face && LEGACY[face]) return LEGACY[face];
  return BY_NAME[hash((face || name || 'bot').toLowerCase(), 7) % BY_NAME.length]!;
}

/** Every shape a figure can have. */
export const FIGURE_SHAPES: string[] = Object.keys(S);
export const EYE_STYLES = ['dot', 'tall', 'wide', 'small', 'square'] as const;
export type EyeStyleName = (typeof EYE_STYLES)[number];

/** One eye: its centre, its size `r`, half its width `rx` and half its height `ry` (drawn as an ellipse), and its own scale. */
export interface FigureEye { x: number; y: number; r: number; rx: number; ry: number; square: boolean; scale: number }
export interface FigureGeometry {
  shape: string;
  /** the outline, resampled to an even line (192 points) */
  pts: Pt[];
  d: string;
  /** faint lines inside a work shape (an envelope's flap), open polylines in the same box */
  details: Pt[][];
  eyes: [FigureEye, FigureEye];
  /** stroke width in css px */
  sw: number;
  small: boolean;
  /** the thought cloud at the upper right (not drawn below 40px) */
  cloud: string | null;
  /** a beat of its own (0..1), so a team never moves in step */
  phase: number;
  restless: boolean;
}

const cache = new Map<string, FigureGeometry>();

/** The geometry of one agent's figure at a size. Unknown shapes fall back to a circle-ish rosette so nobody is faceless. */
export function figureGeometry(name: string, shape: string | null | undefined, px: number, eyeStyle?: string | null): FigureGeometry {
  const key = `${name}|${shape}|${px}|${eyeStyle ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const sh = shape && S[shape] ? shape : 'rosette';
  const [raw, [ex, ey, gap], ef = 1, rawDetails = []] = S[sh]!();
  const r = rng(name || sh, 2);
  /* Tall eyes for every bot unless it chose others (Tom, 2026-11-30:
     "vertical elipses"): two upright ellipses about twice as tall as wide,
     no pupils. */
  const style = (eyeStyle && (EYE_STYLES as readonly string[]).includes(eyeStyle) ? eyeStyle : sh === 'pixel' ? 'square' : 'tall') as EyeStyleName;
  const size = lerp(4.6, 5.4, r()) * ef;
  let b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of raw) b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
  const s = 78 / Math.max(b[2] - b[0], b[3] - b[1]), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
  const T = ([x, y]: Pt): Pt => [50 + (x - cx) * s, 50 + (y - cy) * s];
  const line = resample(raw.map(T), 192);
  const small = px < 40, er = Math.max(size, (1.1 * 100) / px);
  // A bold outline, about 6.5% of the face (Tom's Holista picture, 2026-11-30); never thinner than 1.3px.
  const sw = Math.max(1.3, Math.round(px * 0.065 * 10) / 10);
  // Half the width and half the height of each eye, an ellipse.
  const [rx, ry] = style === 'tall' ? [er * 0.76, er * 1.52] : style === 'wide' ? [er * 1.35, er * 0.72] : style === 'small' ? [er * 0.78, er * 0.78] : [er, er];
  // Larger eyes keep a clear space between them on every shape.
  const smallGap = Math.max(gap * s, er * (small ? 3.0 : 2.9));
  const uneven = sh === 'squiggle';
  const eye = (side: number): FigureEye => ({ x: ex * s + 50 - cx * s + side * smallGap / 2, y: (ey - cy) * s + 50, r: er, rx, ry, square: style === 'square', scale: uneven ? (side < 0 ? 1.18 : 0.82) : 1 });
  const g: FigureGeometry = { shape: sh, pts: line, d: dPath(line), details: rawDetails.map((l) => l.map(T)), eyes: [eye(-1), eye(1)], sw, small, cloud: small ? null : cloudPath(85, 7, 16, 10.5), phase: (hash(name || sh) % 1000) / 1000, restless: sh === 'squiggle' };
  cache.set(key, g);
  return g;
}

/** A smoothed random tremble of the line (frustrated, needs you, a restless figure): new offsets each call, averaged along the line. */
export function trembled(ptsIn: Pt[], amp: number, rand: () => number = Math.random): Pt[] {
  const n = ptsIn.length;
  let t: Pt[] = ptsIn.map(() => [(rand() * 2 - 1) * amp, (rand() * 2 - 1) * amp]);
  for (let pass = 0; pass < 2; pass++) t = t.map((_, i) => { let x = 0, y = 0; for (let k = -3; k <= 3; k++) { const q = t[(i + k + n) % n]!; x += q[0]; y += q[1]; } return [x / 7 * 1.6, y / 7 * 1.6] as Pt; });
  return ptsIn.map((p, i) => [p[0] + t[i]![0], p[1] + t[i]![1]] as Pt);
}

/** A tear (sad) under the right eye, as a path in the eye's own coordinates. */
export const tearPath = (er: number) => dPath(polar((t) => [Math.sin(t) * Math.sin(t / 2) ** 1.3 * er * 0.62, (1 - Math.cos(t)) * er * 0.85], 40));
