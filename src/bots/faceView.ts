/* A bot's face, drawn and moved: the plain-DOM port of AYNIC 2.0's
 * `AgentFace.tsx` (myICOR/aynic). The geometry is face.ts.
 *
 * ALIVE IN ONE PLACE (0.25.0): a face moves only in the Bots sidebar. Every
 * other face (the details page, the chat, the call bar, a mention, the voice
 * cards) is `still`: its line and eyes as an icon, nothing moving (Tom,
 * 2026-11-29). No pupils, no glint (Tom, 2026-11-29, "dont add pupils
 * (black dots) into the eyes").
 *
 * THE EYES (0.26.0; ellipses since 0.32.0, Tom 2026-11-30): two upright
 * ellipses. In the sidebar they glance: the gaze jumps to a new spot, lands
 * on a spring with a little overshoot, and holds a moment before the next.
 * Both eyes slide across the face together, lean into the look, and the eye
 * on the side the face turns to narrows and moves less, so the face reads as
 * a turning head. They blink at uneven moments with a small rebound, now and
 * then twice. SVG attributes only, no WebGL.
 *
 * The face says what the bot is doing. Idle, it is a still drawing. It moves
 * only while the bot works (the marker laps the line and the eyes follow it),
 * thinks (looks up and around, a thought cloud), needs you (the outline pulses
 * into the marker and trembles), or after a turn (happy, confused, angry,
 * sad). Below 40px a face stays still (the needs-you colour still shows), and
 * with reduced motion nothing moves. One animation loop serves every face; it
 * draws nothing for a face that is not on screen and sleeps when none is. */

import { LEAD_COLOUR, isPale, botColour, botShape, eyeAt, figureGeometry, homePose, lightOnOutline, outlineBox, turned, trembled, tearPath, dPath, type Pt, type FigureGeometry } from './face';

export type FaceState = 'idle' | 'rest' | 'work' | 'think' | 'need' | 'happy' | 'confused' | 'angry' | 'sad';

/** What a face is drawn from: the bot's name picks the shape and eyes unless they are set. */
export interface FaceSpec {
  name: string;
  shape?: string | null;
  eyes?: string | null;
  /** Its colour: a hex or a palette name; null lets the name pick (the lead: the marker). */
  color?: string | null;
  lead?: boolean;
}

const SVG = 'http://www.w3.org/2000/svg';
const TAU = Math.PI * 2;
const MOVING: readonly FaceState[] = ['idle', 'work', 'think', 'need', 'happy', 'confused', 'angry', 'sad'];

/** A damped spring toward `t`: a glance lands with a little give and settles. */
interface Spring { x: number; v: number; t: number }
const spring = (x: number): Spring => ({ x, v: 0, t: x });
function stepSpring(s: Spring, omega: number, zeta: number, dt: number): void {
  // Small fixed steps keep a stiff spring steady at any frame rate.
  for (let left = dt; left > 1e-6; left -= 1 / 120) {
    const h = Math.min(left, 1 / 120);
    s.v += (-2 * zeta * omega * s.v - omega * omega * (s.x - s.t)) * h;
    s.x += s.v * h;
  }
  if (!Number.isFinite(s.x) || !Number.isFinite(s.v)) {
    s.x = s.t;
    s.v = 0;
  }
}

/**
 * How open an eye is, `ms` after a blink starts (0.32.0, ICOR's own curve):
 * the lid comes down in 90 ms, rests 40 ms, lifts in 160 ms to a hair past
 * open and settles over the next 110 ms. 1 is open.
 */
export function blinkOpen(ms: number): number {
  const easeIn = (t: number) => t * t;
  const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
  if (ms < 0) return 1;
  if (ms < 90) return 1 - 0.92 * easeIn(ms / 90);
  if (ms < 130) return 0.08;
  if (ms < 290) return 0.08 + 0.95 * easeOut((ms - 130) / 160);
  if (ms < 400) return 1.03 - 0.03 * easeOut((ms - 290) / 110);
  return 1;
}

/** Each face's own ids for its gradients and clip. */
let faceIds = 0;

interface Live {
  root: SVGSVGElement;
  /** Its centre and width on screen, and when they were read (for looking at the pointer). */
  box: [number, number, number];
  boxAt: number;
  fig: SVGGElement;
  ln: SVGPathElement;
  light: FaceLight;
  details: SVGPathElement[];
  shadow: SVGEllipseElement;
  /** The bottom of the face (its lowest point), where a bob squashes it. */
  floor: number;
  mk: SVGCircleElement;
  tail: SVGPathElement;
  eyes: SVGGElement[];
  pus: SVGGraphicsElement[];
  g: FigureGeometry;
  state: FaceState;
  px: number;
  t: number;
  phase: number;
  /** Where the face looks, -1..1 each way, on springs; when it glances next. */
  gx: Spring;
  gy: Spring;
  glanceAt: number;
  /** Where it rests: its own gaze and roll. */
  home: { gx: number; gy: number; roll: number };
  /** Blinks: the start times still to come (seconds), the next one, and a seeded random. */
  blinks: number[];
  blinkAt: number;
  rand: () => number;
  k: number[];
  tilt: number;
  needT: number;
  jclock: number;
  jit: Pt[] | null;
  jt: Pt[] | null;
  /** The line as it is drawn now, and the shape it eases to (null when it is home). */
  cur: Pt[];
  goal: Pt[] | null;
}

const live = new Set<Live>();
let raf = 0;
let sleeper: number | null = null;
let last = 0;

/* THE POINTER (0.37.0, Tom: "look at the mouse position if the user gets
 * close to the bot face(s)"). One listener for every face: where the pointer
 * is and when it last moved. A face at ease turns to look at it while it is
 * near, and goes back to its own glances when it leaves or rests. */
const pointer = { x: 0, y: 0, at: 0 };
let pointerHooked = false;
function hookPointer(): void {
  if (pointerHooked || typeof window === 'undefined') return;
  pointerHooked = true;
  window.addEventListener('pointermove', (e: PointerEvent) => {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.at = performance.now();
  }, { passive: true, capture: true });
}

/** Where the pointer is from a face, as a gaze (-1..1 each way), or null when it is not near or has rested a while. */
function gazeAtPointer(f: Live, now: number): [number, number] | null {
  if (now - pointer.at > 2500) return null;
  // The face's box, read at most a few times a second.
  if (now - f.boxAt > 250) {
    const r = f.root.getBoundingClientRect();
    f.box = [r.left + r.width / 2, r.top + r.height / 2, r.width];
    f.boxAt = now;
  }
  const [cx, cy, w] = f.box;
  if (!w) return null;
  const dx = pointer.x - cx, dy = pointer.y - cy, d = Math.hypot(dx, dy);
  // Near: within about four faces' width, and never less than 180 px.
  if (d > Math.max(180, w * 4)) return null;
  const reach = Math.max(w * 1.4, 60);
  return [Math.max(-1, Math.min(1, dx / reach)), Math.max(-0.9, Math.min(0.9, dy / reach))];
}

function reducedMotion(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number> = {}, parent?: Element): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  parent?.appendChild(node);
  return node;
}

/** A small seeded random, so two faces never glance or blink in step. */
function seeded(phase: number): () => number {
  let a = Math.floor(phase * 1e6) + 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function at(pts: Pt[], i: number): Pt {
  return pts[((i % pts.length) + pts.length) % pts.length] ?? [50, 50];
}

function frame(f: Live, dt: number): void {
  const { g, state: x } = f;
  f.t += dt;
  /* THE MORPH: every point eases toward its place in the goal shape (the
     shapes share 192 points, aligned so the line does not twist), and the
     line is home again once it gets there. */
  if (f.goal) {
    const k = 1 - Math.exp(-dt * 6);
    let most = 0;
    for (let i = 0; i < f.cur.length; i++) {
      const c = f.cur[i] ?? [50, 50];
      const t = f.goal[i] ?? c;
      c[0] += (t[0] - c[0]) * k;
      c[1] += (t[1] - c[1]) * k;
      f.cur[i] = c;
      most = Math.max(most, Math.abs(t[0] - c[0]) + Math.abs(t[1] - c[1]));
    }
    if (most <= 0.02 && f.goal === g.pts) f.goal = null;
  }
  const line = f.cur;
  let drawn: Pt[] = line;
  // The line: needs you pulses into the marker and trembles with it; angry trembles; a restless figure shivers a little.
  let strength = x === 'angry' ? 1 : g.restless && x !== 'rest' ? 0.25 : 0;
  if (x === 'need') {
    f.needT += dt;
    const k = (1 - Math.cos((f.needT / 1.9) * TAU)) / 2;
    f.ln.setCssProps({ '--aic-face-need': `${(k * 100).toFixed(1)}%` });
    strength = k;
  }
  if (strength > 0.001 || f.jit) {
    f.jclock -= dt;
    if (strength > 0.001 && f.jclock <= 0) {
      f.jclock = 0.07;
      f.jt = trembled(line, Math.max(1.1, 45 / f.px) * strength).map((p, i) => [p[0] - at(line, i)[0], p[1] - at(line, i)[1]] as Pt);
    }
    if (strength <= 0.001) f.jt = line.map(() => [0, 0] as Pt);
    const jit = (f.jit ??= line.map(() => [0, 0] as Pt));
    const a = 1 - Math.exp(-dt * 35);
    let most = 0;
    const jt = f.jt ?? line.map(() => [0, 0] as Pt);
    for (let i = 0; i < jit.length; i++) {
      const cur = jit[i] ?? [0, 0];
      const goal = jt[i] ?? [0, 0];
      cur[0] += (goal[0] - cur[0]) * a;
      cur[1] += (goal[1] - cur[1]) * a;
      jit[i] = cur;
      most = Math.max(most, Math.abs(cur[0]) + Math.abs(cur[1]));
    }
    drawn = line.map((p, i) => [p[0] + (jit[i]?.[0] ?? 0), p[1] + (jit[i]?.[1] ?? 0)] as Pt);
    if (strength <= 0.001 && most < 0.02) f.jit = null;
  }
  // The marker laps the line while working, and the eyes follow it.
  let target: Pt | null = null;
  let tail: Pt[] | null = null;
  if (x === 'work') {
    f.phase = (f.phase + dt * 0.28) % 1;
    const n = line.length;
    const i = f.phase * n;
    const i0 = Math.floor(i) % n;
    const fr = i - Math.floor(i);
    const p = at(line, i0);
    const q = at(line, i0 + 1);
    const m: Pt = [p[0] + (q[0] - p[0]) * fr, p[1] + (q[1] - p[1]) * fr];
    const tl: Pt[] = [];
    for (let k = 18; k >= 0; k--) tl.push(at(line, i0 - k));
    tl.push(m);
    tail = tl;
    target = m;
  }
  const deep = x === 'think' && (f.t + g.phase * 7.5) % 7.5 > 5;
  f.fig.classList.toggle('deep', deep);
  const a = 1 - Math.exp(-dt * 12);
  const tilt = f.home.roll * (x === 'work' ? 0.4 : 1) + (x === 'confused' ? Math.sin(f.t * 1.7) * 6 : deep ? -5 : 0);
  f.tilt += (tilt - f.tilt) * a;
  let bob = 0;
  if (x === 'happy') {
    const c = f.t % 3.4;
    if (c < 0.75) bob = -Math.abs(Math.sin(c * Math.PI * 4)) * 3.2 * (1 - c / 0.75);
  }
  /* AFLOAT (0.35.0, Tom: "with the combination of shadows we can make it
     even more bobbly"): a face at ease floats up and down on its own beat,
     squashes a little at the bottom of each bob like something soft, and its
     shadow draws in and pales as it rises. */
  const s = Math.sin(f.t * 1.9 + g.phase * TAU);
  const easy = x === 'idle' || x === 'think' || x === 'work' || x === 'happy';
  bob += easy ? -s * 1.7 : 0;
  const squash = easy ? Math.max(0, -s) ** 3 * 0.045 : 0;
  const yb = f.floor;
  f.fig.setAttribute('transform', `translate(0 ${bob.toFixed(2)}) translate(50 ${yb.toFixed(2)}) scale(${(1 + squash).toFixed(4)} ${(1 - squash).toFixed(4)}) translate(-50 ${(-yb).toFixed(2)}) rotate(${f.tilt.toFixed(2)} 50 50)`);
  // -1 at the bottom of a bob, 1 at the top (a happy hop goes higher).
  const rise = Math.max(-1, Math.min(1.8, -bob / 1.7));
  f.shadow.setAttribute('transform', `translate(50 0) scale(${(1 - 0.12 * rise).toFixed(3)} 1) translate(-50 0)`);
  f.shadow.style.opacity = Math.max(0.3, Math.min(1, 0.78 - 0.24 * rise)).toFixed(3);
  // WHERE THE FACE LOOKS, as one gaze for both eyes (-1..1 each way).
  let gx = 0;
  let gy = 0;
  let omega = 15;
  let seen: [number, number] | null = null;
  if (target) {
    const c = [(g.eyes[0].x + g.eyes[1].x) / 2, (g.eyes[0].y + g.eyes[1].y) / 2];
    const vx = target[0] - (c[0] ?? 50);
    const vy = target[1] - (c[1] ?? 50);
    const d = Math.hypot(vx, vy) || 1;
    const k = Math.min(1, d / 18) * 0.9;
    gx = (vx / d) * k;
    gy = (vy / d) * k;
    omega = 11;
  } else if (deep) {
    gx = 0.9;
    gy = -0.95;
  } else if (x === 'think') {
    const ph = g.phase * TAU;
    const side = Math.tanh(2.4 * Math.sin(f.t * 0.75 + ph));
    gx = 0.85 * side;
    gy = -(0.7 + 0.2 * Math.sin(f.t * 1.9 + ph) - 0.15 * Math.abs(side));
    omega = 9;
  } else if (x === 'confused') {
    gx = Math.sin(f.t * 2.6) * 0.8;
    gy = -0.2;
  } else if (x === 'sad') {
    gy = 0.8;
  } else if (x === 'angry') {
    gy = 0.25;
  } else if (x === 'idle' && (seen = gazeAtPointer(f, performance.now()))) {
    // The pointer is near: it looks at it, quickly, and saves its own glances for later.
    gx = seen[0];
    gy = seen[1];
    omega = 13;
    f.glanceAt = Math.max(f.glanceAt, f.t + 1.2);
  } else if (x === 'idle') {
    // A glance: jump to a new spot now and then, hold it, often come back to the middle.
    if (f.t >= f.glanceAt) {
      const home = f.rand() < 0.4;
      f.gx.t = home ? f.home.gx + (f.rand() - 0.5) * 0.2 : (f.rand() * 2 - 1);
      f.gy.t = home ? f.home.gy + (f.rand() - 0.5) * 0.15 : (f.rand() * 1.3 - 0.7);
      f.glanceAt = f.t + 1.5 + f.rand() * 2.9;
    }
    gx = f.gx.t;
    gy = f.gy.t;
  }
  f.gx.t = gx;
  f.gy.t = gy;
  stepSpring(f.gx, omega * 0.88, 0.64, dt);
  stepSpring(f.gy, omega * 0.88, 0.64, dt);
  // A blink now and then while idle, working or thinking; sometimes two.
  let open = 1;
  if (x === 'idle' || x === 'work' || x === 'think') {
    if (f.t >= f.blinkAt) {
      f.blinks = [f.t];
      if (f.rand() < 0.1) f.blinks.push(f.t + 0.46);
      f.blinkAt = f.t + 3.2 + f.rand() * 4.3;
    }
    for (const b of f.blinks) open = Math.min(open, blinkOpen((f.t - b) * 1000));
  }
  const lx = Math.max(-1.2, Math.min(1.2, f.gx.x));
  const ly = Math.max(-1.2, Math.min(1.2, f.gy.x));
  // The whole face turns toward the look: the outline, the marker and the eyes, on a domed plate in perspective.
  const outline = drawn.map((p) => { const q = turned(p, lx, ly); return [q[0], q[1]] as Pt; });
  f.ln.setAttribute('d', dPath(outline));
  placeLight(f.light, outline, f.tilt);
  placeDetails(g, f.details, lx, ly);
  if (tail && target) {
    const m = turned(target, lx, ly);
    f.mk.setAttribute('cx', m[0].toFixed(2));
    f.mk.setAttribute('cy', m[1].toFixed(2));
    f.tail.setAttribute('d', dPath(tail.map((p) => { const q = turned(p, lx, ly); return [q[0], q[1]] as Pt; }), false));
  }
  f.eyes.forEach((_, i) => {
    const e = g.eyes[i as 0 | 1];
    const scale = (x === 'need' ? 1.2 : x === 'confused' ? (i ? 0.78 : 1.18) : 1) * e.scale;
    f.k[i] = (f.k[i] ?? 1) + (scale - (f.k[i] ?? 1)) * a;
  });
  placeEyes(g, f.eyes, f.pus, lx, ly, open, f.k);
}

/**
 * The eyes on a face turned toward (`lx`, `ly`): each sits where the turned
 * surface carries it, a little further along the look, leans into it, and the
 * one on the side the face turns to narrows (it goes round the head). `open`
 * below 1 is a blink; `k` is each eye's own scale.
 */
function placeEyes(g: FigureGeometry, eyes: SVGGElement[], pus: SVGGraphicsElement[], lx: number, ly: number, open: number, k: readonly number[]): void {
  eyes.forEach((node, i) => {
    const e = g.eyes[i as 0 | 1];
    const a = eyeAt(e, i ? 1 : -1, lx, ly, k[i] ?? e.scale, open);
    node.setAttribute('transform', `translate(${a.x.toFixed(2)} ${a.y.toFixed(2)}) rotate(${a.lean.toFixed(2)})`);
    const pu = pus[i];
    if (pu && !e.square) {
      pu.setAttribute('rx', a.w.toFixed(2));
      pu.setAttribute('ry', a.h.toFixed(2));
    }
  });
}

interface FaceLight { lit: SVGRadialGradientElement; shine: SVGEllipseElement; spark: SVGCircleElement; at: [number, number, number, number, number, number]; rest: [number, number, number, number] }

/**
 * The light on a face whose outline is now `line` (already turned), rolled
 * `roll` degrees: from one lamp above and to the left that stays put, so the
 * soft light and the shine keep their place against the outline and their
 * angle on screen while the eyes and the face turn under them.
 */
function placeLight(l: FaceLight, line: readonly Pt[], roll: number): void {
  const [gx, gy, sx, sy, rx, ry] = l.at;
  const box = outlineBox(line);
  const c = lightOnOutline([gx, gy], l.rest, box, roll);
  l.lit.setAttribute('cx', c[0].toFixed(2));
  l.lit.setAttribute('cy', c[1].toFixed(2));
  const [x, y] = lightOnOutline([sx, sy], l.rest, box, roll);
  l.shine.setAttribute('cx', x.toFixed(2));
  l.shine.setAttribute('cy', y.toFixed(2));
  l.shine.setAttribute('rx', rx.toFixed(2));
  l.shine.setAttribute('ry', ry.toFixed(2));
  l.shine.setAttribute('transform', `rotate(${(-30 - roll).toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)})`);
  // A second, smaller glint beside the shine, as on a bubble, on the same side of it on screen.
  const [px, py] = lightOnOutline([sx + rx * 1.55, sy + ry * 1.5], l.rest, box, roll);
  l.spark.setAttribute('cx', px.toFixed(2));
  l.spark.setAttribute('cy', py.toFixed(2));
  l.spark.setAttribute('r', (ry * 0.42).toFixed(2));
}

/** A work shape's inner lines on a face turned toward (`lx`, `ly`). */
function placeDetails(g: FigureGeometry, paths: SVGPathElement[], lx: number, ly: number): void {
  paths.forEach((node, i) => {
    const l = g.details[i];
    if (l) node.setAttribute('d', dPath(l.map((p) => { const q = turned(p, lx, ly); return [q[0], q[1]] as Pt; }), false));
  });
}

function tick(now: number): void {
  raf = 0;
  const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
  last = now;
  let shown = 0;
  for (const f of [...live]) {
    if (!f.root.isConnected) {
      live.delete(f);
      continue;
    }
    // A face in a hidden sidebar or a background tab is not drawn.
    if (f.root.getClientRects().length === 0) continue;
    shown += 1;
    frame(f, dt);
  }
  schedule(shown > 0);
}

/* The loop runs at the screen's rate while a moving face is visible, and
   looks again twice a second while every moving face is hidden. */
function schedule(visible: boolean): void {
  if (live.size === 0 || raf || sleeper !== null) return;
  if (visible) {
    raf = window.requestAnimationFrame(tick);
    return;
  }
  sleeper = window.setTimeout(() => {
    sleeper = null;
    last = performance.now();
    raf = window.requestAnimationFrame(tick);
  }, 500);
}

function join(f: Live): void {
  hookPointer();
  live.add(f);
  if (!raf && sleeper === null) {
    last = performance.now();
    raf = window.requestAnimationFrame(tick);
  }
}

/**
 * The goal shape's points, started where they move the line least (both
 * directions, every fourth start point, measured on every sixth point:
 * AYNIC's `alignTo`), so a morph eases rather than twists.
 */
export function alignShape(from: readonly Pt[], to: readonly Pt[]): Pt[] {
  const n = Math.min(from.length, to.length);
  if (!n) return [...to];
  let best = Infinity;
  let bestShift = 0;
  let bestDir = 1;
  for (const dir of [1, -1]) {
    for (let shift = 0; shift < n; shift += 4) {
      let sum = 0;
      for (let i = 0; i < n; i += 6) {
        const a = from[i] ?? [0, 0];
        const b = to[(((dir * i + shift) % n) + n) % n] ?? [0, 0];
        sum += (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
      }
      if (sum < best) {
        best = sum;
        bestShift = shift;
        bestDir = dir;
      }
    }
  }
  return Array.from({ length: n }, (_, i) => {
    const p = to[(((bestDir * i + bestShift) % n) + n) % n] ?? [0, 0];
    return [p[0], p[1]] as Pt;
  });
}

/** One bot's face, drawn into `parent`. Change what it does with `setState`. */
export class BotFace {
  readonly root: SVGSVGElement;
  private fig: SVGGElement;
  private g: FigureGeometry;
  private live: Live | null = null;
  private state: FaceState;
  /** The shape it is working on (a face shape name), or null when it is itself. */
  private subject: string | null = null;
  private subjectPts: Pt[] | null = null;

  /** A still face: an icon of the bot, never moving or morphing; only its needs-you colour shows. */
  private readonly still: boolean;

  constructor(parent: HTMLElement, spec: FaceSpec, readonly size: number, state: FaceState = 'idle', title?: string, opts: { still?: boolean } = {}) {
    this.still = opts.still === true;
    const shape = botShape(spec.name, spec.shape, spec.lead === true);
    this.g = figureGeometry(spec.name, shape, size, spec.eyes ?? null);
    this.home = homePose(spec.name);
    const g = this.g;
    const roomy = size >= 40 && !this.still;
    const fill = botColour(spec.name, spec.color, shape, spec.lead === true);
    this.root = el('svg', { class: `aic-face${this.still ? ' is-still' : ''}${isPale(fill) ? ' is-pale' : ''}`, viewBox: '0 0 100 100', width: size, height: size });
    // On a face in the marker's own colour, its trail, cloud and needs-you ring are paper.
    this.root.setCssProps({ '--aic-face-sw': `${g.sw}px`, '--aic-face-fill': fill, '--aic-face-accent': fill.toUpperCase() === LEAD_COLOUR ? '#F6F3EC' : 'var(--aic-marker)' });
    if (title) {
      this.root.setAttribute('role', 'img');
      this.root.setAttribute('aria-label', title);
    } else {
      this.root.setAttribute('aria-hidden', 'true');
    }
    /* DEPTH (0.34.0, Tom 2026-11-30: lit from above and a shadow, each its
       own setting; cheeks were tried and dropped as too childish). Every face
       carries them and the body classes the settings set show them. The
       light is a gradient and a shine clipped to the face's own line (a
       <use> of it); both sit on the domed face and turn with it (Tom: "it
       should properly move based on the 3D shape of the face moving"). The
       shadow sits under the face and does not turn. */
    const id = `aic-face-${++faceIds}`;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [px, py] of g.pts) { x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py); }
    const w = x1 - x0, h = y1 - y0;
    const defs = el('defs', {}, this.root);
    const lit = el('radialGradient', { class: 'aic-face__lit', id: `${id}-l`, gradientUnits: 'userSpaceOnUse', cx: x0 + w * 0.32, cy: y0 + h * 0.26, r: Math.max(w, h) * 0.78 }, defs);
    el('stop', { offset: 0, 'stop-color': '#fff', 'stop-opacity': 0.36 }, lit);
    el('stop', { offset: 0.55, 'stop-color': '#fff', 'stop-opacity': 0 }, lit);
    el('stop', { offset: 1, 'stop-color': '#000', 'stop-opacity': 0.24 }, lit);
    const dark = el('radialGradient', { id: `${id}-s` }, defs);
    el('stop', { offset: 0, 'stop-color': '#000', 'stop-opacity': 0.5 }, dark);
    el('stop', { offset: 1, 'stop-color': '#000', 'stop-opacity': 0 }, dark);
    el('use', { href: `#${id}` }, el('clipPath', { id: `${id}-c` }, defs));
    el('ellipse', { class: 'aic-face__shadow', cx: 50, cy: y1 + 4, rx: w * 0.4, ry: 4.2, fill: `url(#${id}-s)` }, this.root);
    this.fig = el('g', { class: 'aic-face__fig is-idle' }, this.root);
    el('path', { class: 'aic-face__ln', id, d: g.d }, this.fig);
    const light = el('g', { class: 'aic-face__light', 'clip-path': `url(#${id}-c)` }, this.fig);
    el('rect', { x: -20, y: -20, width: 140, height: 140, fill: `url(#${id}-l)` }, light);
    this.details = g.details.map(() => el('path', { class: 'aic-face__detail', 'clip-path': `url(#${id}-c)` }, this.fig));
    this.shadow = this.root.querySelector<SVGEllipseElement>('.aic-face__shadow')!;
    this.light = { lit, shine: el('ellipse', { class: 'aic-face__shine' }, light), spark: el('circle', { class: 'aic-face__shine' }, light), at: [x0 + w * 0.32, y0 + h * 0.26, x0 + w * 0.3, y0 + h * 0.2, Math.max(3.5, w * 0.09), Math.max(2, w * 0.05)], rest: [x0 + w / 2, y0 + h / 2, w, h] };
    g.eyes.forEach((e, i) => {
      const eye = el('g', { class: 'aic-face__eye', transform: `translate(${e.x} ${e.y}) scale(${e.scale})` }, this.fig);
      if (e.square) el('rect', { class: 'aic-face__pu', x: -e.r * 0.9, y: -e.r * 0.9, width: e.r * 1.8, height: e.r * 1.8 }, eye);
      // Upright ellipses (Tom: "vertical elipses"), no pupils.
      else el('ellipse', { class: 'aic-face__pu', rx: e.rx, ry: e.ry }, eye);
      el('path', { class: 'aic-face__arc', d: `M${-e.r * 1.2} ${e.r * 0.5} Q0 ${-e.r * 1.5} ${e.r * 1.2} ${e.r * 0.5}` }, eye);
      el('path', { class: 'aic-face__lid', d: `M${-e.r * 1.15} ${-e.r * 0.1} Q0 ${e.r * 1.1} ${e.r * 1.15} ${-e.r * 0.1}` }, eye);
      if (roomy) {
        const side = i ? 1 : -1;
        const top = e.ry + e.r * 0.55;
        const hi = top + e.r * 0.75;
        const brow = (yo: number, yi: number, cls: string) =>
          el('path', { class: `aic-face__brow ${cls}`, d: `M${side * e.r * 1.3} ${-yo} L${-side * e.r * 1.05} ${-yi}` }, eye);
        brow(hi, top, 'is-angry');
        brow(top, hi, 'is-sad');
        if (i) brow(hi + e.r * 0.2, hi + e.r * 0.2, 'is-confused');
        else brow(top, top - e.r * 0.1, 'is-confused');
        if (i === 1) el('path', { class: 'aic-face__tear', transform: `translate(${e.r * 0.35} ${e.ry + e.r * 0.5})`, d: tearPath(e.r) }, eye);
      }
    });
    if (g.cloud) {
      const bubble = el('g', { class: 'aic-face__bubble' }, this.fig);
      el('path', { class: 'aic-face__cl', d: g.cloud }, bubble);
    }
    el('path', { class: 'aic-face__tail' }, this.fig);
    const e0 = g.eyes[0];
    el('circle', { class: 'aic-face__mk', r: g.small ? 7 : 3.6, cx: e0.x, cy: e0.y }, this.fig);
    parent.appendChild(this.root);
    this.state = 'idle';
    this.rest();
    this.setState(state);
  }

  /** Where it rests: its own pose, eyes open, its line as it is (or as what it works on). */
  private readonly home: { gx: number; gy: number; roll: number };

  /** The face drawn at rest in its own pose: what a still face shows, and where a moving one starts and ends. */
  private rest(): void {
    const { gx, gy, roll } = this.home;
    const line = this.subjectPts ?? this.g.pts;
    this.fig.setAttribute('transform', `rotate(${roll.toFixed(2)} 50 50)`);
    const outline = line.map((p) => { const q = turned(p, gx, gy); return [q[0], q[1]] as Pt; });
    this.fig.querySelector<SVGPathElement>('.aic-face__ln')?.setAttribute('d', dPath(outline));
    placeEyes(this.g, Array.from(this.fig.querySelectorAll<SVGGElement>('.aic-face__eye')), Array.from(this.fig.querySelectorAll<SVGGraphicsElement>('.aic-face__pu')), gx, gy, 1, this.g.eyes.map((e) => e.scale));
    placeLight(this.light, outline, roll);
    placeDetails(this.g, this.details, gx, gy);
  }

  /** A work shape's faint inner lines (an envelope's flap), drawn on the turned face. */
  private details: SVGPathElement[] = [];
  /** The soft shadow under the face. */
  private shadow!: SVGEllipseElement;

  /** Its light: the gradient, the shine and where both sit on the face at rest (gradient x, y; shine x, y, half width, half height). */
  private readonly light: FaceLight;

  /** What the bot is doing. A small face shows only rest and needs-you. */
  setState(state: FaceState): void {
    const roomy = this.size >= 40 && !this.still;
    const shown: FaceState = roomy || state === 'need' || state === 'rest' ? state : 'idle';
    // A small face in the sidebar still wanders and blinks; it just shows no moods.
    const moves = !this.still && !reducedMotion() && (roomy ? MOVING.includes(shown) || this.g.restless : shown === 'idle' || shown === 'need');
    if (shown === this.state && moves === (this.live !== null)) return;
    this.state = shown;
    this.fig.setAttribute('class', `aic-face__fig is-${shown}`);
    this.stop();
    if (!moves) return;
    const q = <T extends Element>(sel: string): T => this.fig.querySelector(sel) as T;
    const f: Live = {
      root: this.root,
      box: [0, 0, 0],
      boxAt: -1e9,
      fig: this.fig,
      ln: q<SVGPathElement>('.aic-face__ln'),
      light: this.light,
      details: this.details,
      shadow: this.shadow,
      floor: Math.max(...this.g.pts.map((p) => p[1])),
      mk: q<SVGCircleElement>('.aic-face__mk'),
      tail: q<SVGPathElement>('.aic-face__tail'),
      eyes: Array.from(this.fig.querySelectorAll<SVGGElement>('.aic-face__eye')),
      pus: Array.from(this.fig.querySelectorAll<SVGGraphicsElement>('.aic-face__pu')),
      g: this.g,
      state: shown,
      px: this.size,
      t: this.g.phase * 10,
      phase: this.g.phase,
      gx: spring(this.home.gx),
      gy: spring(this.home.gy),
      home: this.home,
      glanceAt: this.g.phase * 10 + 0.8 + this.g.phase * 2,
      blinks: [],
      blinkAt: this.g.phase * 10 + 1.5 + this.g.phase * 4,
      rand: seeded(this.g.phase),
      k: this.g.eyes.map((e) => e.scale),
      tilt: this.home.roll,
      needT: this.g.phase * 1.9,
      jclock: 0,
      jit: null,
      jt: null,
      cur: this.g.pts.map((p) => [p[0], p[1]] as Pt),
      goal: this.subjectPts,
    };
    this.live = f;
    join(f);
  }

  /**
   * What the bot works on, as a shape: the line eases into it and the eyes
   * go; null brings it home and the eyes come back. Only a face that is
   * moving morphs; a still one (small, or reduced motion) changes at once.
   */
  setSubject(shape: string | null): void {
    if (this.still || shape === this.subject) return;
    this.subject = shape;
    this.subjectPts = shape ? alignShape(this.g.pts, figureGeometry(`${shape}:${this.size}`, shape, this.size).pts) : null;
    this.fig.classList.toggle('is-morphed', shape !== null);
    if (this.live) {
      this.live.goal = this.subjectPts ?? this.g.pts;
    } else {
      this.rest();
    }
  }

  private stop(): void {
    if (!this.live) return;
    live.delete(this.live);
    this.live = null;
    this.rest();
    const ln = this.fig.querySelector<SVGPathElement>('.aic-face__ln');
    ln?.setCssProps({ '--aic-face-need': '0%' });
  }

  destroy(): void {
    this.stop();
    this.root.remove();
  }
}
