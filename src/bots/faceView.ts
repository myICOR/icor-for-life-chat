/* A bot's face, drawn and moved: the plain-DOM port of AYNIC 2.0's
 * `AgentFace.tsx` (myICOR/aynic). The geometry is face.ts.
 *
 * ALIVE IN ONE PLACE (0.25.0): a face moves only in the Bots sidebar. Every
 * other face (the details page, the chat, the call bar, a mention, the voice
 * cards) is `still`: its line and eyes as an icon, nothing moving (Tom,
 * 2026-11-29). In the sidebar the eyes have depth: they wander slowly even
 * at rest, narrow as they turn like a sphere would, a glint lags behind them,
 * and now and then they blink; SVG transforms, no WebGL.
 *
 * The face says what the bot is doing. Idle, it is a still drawing. It moves
 * only while the bot works (the marker laps the line and the eyes follow it),
 * thinks (looks up and around, a thought cloud), needs you (the outline pulses
 * into the marker and trembles), or after a turn (happy, confused, angry,
 * sad). Below 40px a face stays still (the needs-you colour still shows), and
 * with reduced motion nothing moves. One animation loop serves every face; it
 * draws nothing for a face that is not on screen and sleeps when none is. */

import { figureGeometry, trembled, tearPath, dPath, type Pt, type FigureGeometry } from './face';

export type FaceState = 'idle' | 'rest' | 'work' | 'think' | 'need' | 'happy' | 'confused' | 'angry' | 'sad';

/** What a face is drawn from: the bot's name picks the shape and eyes unless they are set. */
export interface FaceSpec {
  name: string;
  shape?: string | null;
  eyes?: string | null;
}

const SVG = 'http://www.w3.org/2000/svg';
const TAU = Math.PI * 2;
const MOVING: readonly FaceState[] = ['idle', 'work', 'think', 'need', 'happy', 'confused', 'angry', 'sad'];

interface Live {
  root: SVGSVGElement;
  fig: SVGGElement;
  ln: SVGPathElement;
  mk: SVGCircleElement;
  tail: SVGPathElement;
  eyes: SVGGElement[];
  glints: (SVGElement | null)[];
  g: FigureGeometry;
  state: FaceState;
  px: number;
  t: number;
  phase: number;
  look: [number, number][];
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

function reducedMotion(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number> = {}, parent?: Element): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  parent?.appendChild(node);
  return node;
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
  let morphing = false;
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
    morphing = most > 0.02;
    if (!morphing && f.goal === g.pts) f.goal = null;
  }
  const line = f.cur;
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
    f.ln.setAttribute('d', dPath(line.map((p, i) => [p[0] + (jit[i]?.[0] ?? 0), p[1] + (jit[i]?.[1] ?? 0)] as Pt)));
    if (strength <= 0.001 && most < 0.02) {
      f.jit = null;
      f.ln.setAttribute('d', dPath(line));
    }
  } else if (morphing || f.goal) {
    f.ln.setAttribute('d', dPath(line));
  }
  // The marker laps the line while working, and the eyes follow it.
  let target: Pt | null = null;
  if (x === 'work') {
    f.phase = (f.phase + dt * 0.28) % 1;
    const n = line.length;
    const i = f.phase * n;
    const i0 = Math.floor(i) % n;
    const fr = i - Math.floor(i);
    const p = at(line, i0);
    const q = at(line, i0 + 1);
    const m: Pt = [p[0] + (q[0] - p[0]) * fr, p[1] + (q[1] - p[1]) * fr];
    f.mk.setAttribute('cx', String(m[0]));
    f.mk.setAttribute('cy', String(m[1]));
    const tl: Pt[] = [];
    for (let k = 18; k >= 0; k--) tl.push(at(line, i0 - k));
    tl.push(m);
    f.tail.setAttribute('d', dPath(tl, false));
    target = m;
  }
  const deep = x === 'think' && (f.t + g.phase * 7.5) % 7.5 > 5;
  f.fig.classList.toggle('deep', deep);
  const a = 1 - Math.exp(-dt * 12);
  const tilt = x === 'confused' ? Math.sin(f.t * 1.7) * 6 : deep ? -5 : 0;
  f.tilt += (tilt - f.tilt) * a;
  let bob = 0;
  if (x === 'happy') {
    const c = f.t % 3.4;
    if (c < 0.75) bob = -Math.abs(Math.sin(c * Math.PI * 4)) * 3.2 * (1 - c / 0.75);
  }
  f.fig.setAttribute('transform', `translate(0 ${bob.toFixed(2)}) rotate(${f.tilt.toFixed(2)} 50 50)`);
  f.eyes.forEach((node, i) => {
    const e = g.eyes[i as 0 | 1];
    const look = f.look[i] ?? [0, 0];
    const scale = (x === 'need' ? 1.2 : x === 'confused' ? (i ? 0.78 : 1.18) : 1) * e.scale;
    let dx = 0;
    let dy = 0;
    if (target) {
      const vx = target[0] - e.x;
      const vy = target[1] - e.y;
      const d = Math.hypot(vx, vy) || 1;
      const k = Math.min(1, d / 18) * e.r * 0.45;
      dx = (vx / d) * k;
      dy = (vy / d) * k;
    }
    if (x === 'confused') {
      dx = Math.sin(f.t * 2.6) * e.r * 0.45;
      dy = -e.r * 0.15;
    }
    if (deep) {
      const vx = 85 - e.x;
      const vy = 7 - e.y;
      const d = Math.hypot(vx, vy) || 1;
      dx = (vx / d) * e.r * 1.5;
      dy = (vy / d) * e.r * 1.5;
    } else if (x === 'think') {
      const ph = g.phase * TAU;
      const side = Math.tanh(2.4 * Math.sin(f.t * 0.75 + ph));
      dx = e.r * 0.48 * side;
      dy = -e.r * (0.42 + 0.12 * Math.sin(f.t * 1.9 + ph) - 0.1 * Math.abs(side));
    }
    if (x === 'sad') { dx = 0; dy = e.r * 0.4; }
    if (x === 'angry') { dx = 0; dy = e.r * 0.12; }
    if (x === 'idle') {
      // At rest the gaze wanders, slowly and smoothly, each face on its own beat.
      const ph = g.phase * TAU;
      const gx = Math.max(-1, Math.min(1, Math.sin(f.t * 0.37 + ph) * 0.85 + Math.sin(f.t * 0.13 + ph * 3) * 0.4));
      dx = e.r * 0.55 * gx;
      dy = e.r * 0.3 * Math.sin(f.t * 0.29 + ph * 5);
    }
    look[0] += (dx - look[0]) * a;
    look[1] += (dy - look[1]) * a;
    f.look[i] = look;
    const k = (f.k[i] ?? 1) + (scale - (f.k[i] ?? 1)) * a;
    f.k[i] = k;
    /* Depth: an eye turned to the side narrows as a sphere would, one looking
       up or down a little less, and its glint lags behind the turn. A blink
       now and then, on the face's own beat. */
    const nx = Math.max(-1, Math.min(1, look[0] / (e.r * 0.6)));
    const ny = Math.max(-1, Math.min(1, look[1] / (e.r * 0.6)));
    const beat = (f.t + g.phase * 5.3) % 5.3;
    const blink = x === 'idle' || x === 'work' || x === 'think' ? (beat < 0.16 ? 0.12 + Math.abs(beat - 0.08) * 11 : 1) : 1;
    const sx = k * (1 - 0.26 * Math.abs(nx));
    const sy = k * (1 - 0.1 * Math.abs(ny)) * blink;
    node.setAttribute('transform', `translate(${(e.x + look[0]).toFixed(2)} ${(e.y + look[1]).toFixed(2)}) scale(${sx.toFixed(3)} ${sy.toFixed(3)})`);
    f.glints[i]?.setAttribute('transform', `translate(${(-nx * e.rx * 0.35).toFixed(2)} ${(-ny * e.ry * 0.3).toFixed(2)})`);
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
    this.g = figureGeometry(spec.name, spec.shape ?? null, size, spec.eyes ?? null);
    const g = this.g;
    const roomy = size >= 40 && !this.still;
    this.root = el('svg', { class: `aic-face${this.still ? ' is-still' : ''}`, viewBox: '0 0 100 100', width: size, height: size });
    this.root.setCssProps({ '--aic-face-sw': `${g.sw}px` });
    if (title) {
      this.root.setAttribute('role', 'img');
      this.root.setAttribute('aria-label', title);
    } else {
      this.root.setAttribute('aria-hidden', 'true');
    }
    this.fig = el('g', { class: 'aic-face__fig is-idle' }, this.root);
    el('path', { class: 'aic-face__ln', d: g.d }, this.fig);
    g.eyes.forEach((e, i) => {
      const eye = el('g', { class: 'aic-face__eye', transform: `translate(${e.x} ${e.y}) scale(${e.scale})` }, this.fig);
      if (e.square) el('rect', { class: 'aic-face__pu', x: -e.r * 0.9, y: -e.r * 0.9, width: e.r * 1.8, height: e.r * 1.8 }, eye);
      else el('ellipse', { class: 'aic-face__pu', rx: e.rx, ry: e.ry }, eye);
      // The glint that gives the eye its depth; only a face that moves has one.
      if (!this.still && !e.square) el('circle', { class: 'aic-face__glint', cx: -e.rx * 0.3, cy: -e.ry * 0.36, r: Math.max(0.6, e.r * 0.26) }, eye);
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
    this.setState(state);
  }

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
      fig: this.fig,
      ln: q<SVGPathElement>('.aic-face__ln'),
      mk: q<SVGCircleElement>('.aic-face__mk'),
      tail: q<SVGPathElement>('.aic-face__tail'),
      eyes: Array.from(this.fig.querySelectorAll<SVGGElement>('.aic-face__eye')),
      glints: Array.from(this.fig.querySelectorAll<SVGGElement>('.aic-face__eye')).map((eye) => eye.querySelector<SVGElement>('.aic-face__glint')),
      g: this.g,
      state: shown,
      px: this.size,
      t: this.g.phase * 10,
      phase: this.g.phase,
      look: [[0, 0], [0, 0]],
      k: this.g.eyes.map((e) => e.scale),
      tilt: 0,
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
    const ln = this.fig.querySelector<SVGPathElement>('.aic-face__ln');
    if (this.live) {
      this.live.goal = this.subjectPts ?? this.g.pts;
    } else {
      ln?.setAttribute('d', this.subjectPts ? dPath(this.subjectPts) : this.g.d);
    }
  }

  private stop(): void {
    if (!this.live) return;
    live.delete(this.live);
    this.live = null;
    this.fig.removeAttribute('transform');
    const ln = this.fig.querySelector<SVGPathElement>('.aic-face__ln');
    ln?.setAttribute('d', this.subjectPts ? dPath(this.subjectPts) : this.g.d);
    ln?.setCssProps({ '--aic-face-need': '0%' });
  }

  destroy(): void {
    this.stop();
    this.root.remove();
  }
}
