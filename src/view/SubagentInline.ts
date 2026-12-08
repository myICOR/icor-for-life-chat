/* A SUBAGENT'S WORK, INSIDE THE CHAT IT BELONGS TO (1.8.0-test.2).
 *
 * Feedback, 3 Dec 2026: "it should rather show the subagent content inside the
 * session pannel with option to get back to the session that launched the
 * subagent. much like it's working in the terminal accessing subagent work on
 * the fly. but the 'fork' makes no sense to a P1 user who has no clue what
 * this means."
 *
 * A click on a helper's chip steps into its work in the same panel: what it
 * was asked, what it does, live while it runs. At the top, "← Back to
 * <bot>" with the bot's face returns to the conversation where it was. The
 * message box is the conversation's, so it rests while you are inside: the
 * SDK carries no way for a person to write to a running subagent (it can only
 * be stopped, Query.stopTask), and a box that pretended would lie. Its type
 * ("fork", "general-purpose") is never shown: it says nothing to a person.
 * "Open in a tab" keeps the separate tab for whoever wants it. */

import { setIcon, setTooltip } from 'obsidian';
import type { App, Component } from 'obsidian';
import { StreamRenderer } from './stream/StreamRenderer';
import type { RenderHost, StreamFace } from './stream/StreamRenderer';
import type { FaceState } from '../bots/faceView';
import type { SubagentBus, SubagentTranscript } from '../state/subagents';
import { HELPER_WORD, roundState, workedFor } from '../state/subagents';
import { winOf } from './dom';

export { HELPER_WORD, roundState, workedFor } from '../state/subagents';

/** What a helper's chip and title say: what it was sent to do, never its type. */
export function helperTitle(t: Pick<SubagentTranscript, 'description' | 'task'>): string {
  const d = t.description.trim();
  if (d) return d;
  const first = t.task.trim().split('\n')[0] ?? '';
  return first ? (first.length > 60 ? `${first.slice(0, 59)}…` : first) : 'A helper at work';
}

export interface InlineDeps {
  app: App;
  owner: Component;
  bus: SubagentBus;
  renderHost: RenderHost;
  /** The bot this chat talks to: its name for "Back to", its face drawn by `face`. */
  botName: () => string | null;
  face: (wrap: HTMLElement, size: number, state: FaceState, still: boolean) => StreamFace | null;
  openInTab: (agentId: string) => void;
}

export class SubagentInline {
  private el: HTMLElement | null = null;
  private stream: StreamRenderer | null = null;
  private unsubscribe: (() => void) | null = null;
  private faces: StreamFace[] = [];
  private tick: number | null = null;
  private scrollTop = 0;
  agentId: string | null = null;

  constructor(private readonly root: HTMLElement, private readonly scroller: HTMLElement, private readonly deps: InlineDeps) {}

  get isOpen(): boolean {
    return this.el !== null;
  }

  /** Step into a helper's work. `id` is the helper, or the call that continued it: then its view opens at that round. */
  open(id: string): void {
    const t = this.deps.bus.get(id);
    if (!t) return;
    const agentId = t.agentId;
    // The round a "See its work" on a continued helper's row means (1.8.0-test.8); else the latest.
    const asked = t.rounds.findIndex((r) => r.via === id);
    if (!this.el) this.scrollTop = this.scroller.scrollTop;
    this.teardown();
    this.agentId = agentId;
    this.deps.bus.markOpened(agentId);
    const el = winOf(this.root).createDiv({ cls: 'aic-subinline' });
    this.root.insertBefore(el, this.scroller);
    this.el = el;
    this.root.addClass('is-in-helper');

    const head = el.createDiv({ cls: 'aic-subinline__head' });
    const back = head.createEl('button', { cls: 'aic-subinline__back', type: 'button' });
    setIcon(back.createSpan({ cls: 'aic-subinline__arrow' }), 'arrow-left');
    const faceWrap = back.createSpan({ cls: 'aic-subinline__face' });
    const face = this.deps.face(faceWrap, 20, 'idle', true);
    if (face) this.faces.push(face);
    else faceWrap.remove();
    const name = this.deps.botName();
    back.createSpan({ text: name ? `Back to ${name}` : 'Back to the chat' });
    back.addEventListener('click', () => this.close());
    const tab = head.createEl('button', { cls: 'clickable-icon aic-subinline__tab', type: 'button', attr: { 'aria-label': 'Open in a tab' } });
    setIcon(tab, 'arrow-up-right');
    setTooltip(tab, 'Open in a tab');
    tab.addEventListener('click', () => this.deps.openInTab(agentId));

    const title = el.createDiv({ cls: 'aic-subinline__title', text: helperTitle(t) });
    title.setAttr('role', 'heading');
    title.setAttr('aria-level', '2');
    const state = el.createDiv({ cls: 'aic-subinline__state' });

    const body = el.createDiv({ cls: 'aic-stream aic-subinline__body' });
    const column = body.createDiv({ cls: 'aic-column' });
    if (t.task.trim()) {
      const task = column.createDiv({ cls: 'aic-task' });
      task.createDiv({ cls: 'aic-kicker', text: name ? `What ${name} asked` : 'What it was asked' });
      task.createDiv({ cls: 'aic-task-body', text: t.task.trim() });
    }
    const stream = new StreamRenderer(this.deps.app, this.deps.owner, column, '', {
      onApproval: () => undefined,
      face: (wrap, size, s, still) => {
        const f = this.deps.face(wrap, size, s, still);
        if (f) this.faces.push(f);
        return f;
      },
      renderHost: this.deps.renderHost,
    });
    this.stream = stream;
    for (const event of t.events) stream.apply(event);
    if (t.status !== 'running') stream.settleReplay();
    if (stream.isEmpty && !t.task.trim()) stream.note('This helper sent no transcript. Its result went back to the conversation.');

    const foot = el.createDiv({ cls: 'aic-subinline__foot' });
    foot.setText(name ? `${name}'s helper at work. Its result goes back to ${name}; you write to ${name} once you are back.` : 'A helper at work. Its result goes back to the chat.');

    const paint = (cur: SubagentTranscript): void => {
      state.empty();
      const { status, ms, round } = roundState(cur, asked);
      const dot = state.createSpan({ cls: `aic-dot aic-dot-${status === 'running' ? 'marker' : status === 'done' ? 'success' : status === 'failed' ? 'destructive' : 'warning'}` });
      if (status !== 'running') dot.addClass('aic-dot-static');
      state.createSpan({ text: HELPER_WORD[status] });
      state.createSpan({ cls: 'aic-middot', text: '·' });
      state.createSpan({ cls: 'aic-subinline__ran', text: workedFor(ms) });
      // A helper continued: which time this is, so the time above is plainly this round's.
      if (cur.rounds.length > 1) {
        state.createSpan({ cls: 'aic-middot', text: '·' });
        state.createSpan({ cls: 'aic-subinline__round', text: `round ${round + 1} of ${cur.rounds.length}` });
      }
      if (this.tick !== null) window.clearTimeout(this.tick);
      this.tick = status === 'running' ? window.setTimeout(() => paint(cur), 1000) : null;
    };
    paint(t);
    /* THE LIVE ROUND IS FOLLOWED (1.8.0-test.9). While the person is at the end of its work, its new work keeps the
       view at the end, also once that work is drawn (words render a frame later and push the end down). Scrolled up
       to read, the view stays where they are. */
    const atEnd = (): boolean => body.scrollHeight - body.scrollTop - body.clientHeight < 80;
    let follow = true;
    // Only the person scrolling UP stops the follow; new work growing below the view does not.
    let lastTop = body.scrollTop;
    body.addEventListener('scroll', () => {
      if (body.scrollTop < lastTop - 4) follow = false;
      if (atEnd()) follow = true;
      lastTop = body.scrollTop;
    }, { passive: true });
    const toEnd = (): void => {
      if (!follow) return;
      body.scrollTop = body.scrollHeight;
      lastTop = body.scrollTop;
    };
    this.unsubscribe = this.deps.bus.subscribe(agentId, (event, cur) => {
      if (event) {
        if (atEnd()) follow = true;
        stream.apply(event);
        if (follow) {
          toEnd();
          window.requestAnimationFrame(() => window.setTimeout(toEnd, 30));
        }
      } else if (cur.status !== 'running') stream.settleReplay();
      paint(cur);
    });
    /* Where it opens: at its newest work, or, from a continued helper's row, at what it was asked that time
       (1.8.0-test.8). A round still at work opens at its newest work, which it then follows (1.8.0-test.9: the view
       stood at the start of the round while the new work came in below, out of sight). Again once its words are drawn
       (they render a frame later and push the end down), unless the person has scrolled since. */
    const live = t.status === 'running' && (asked === -1 || asked === t.rounds.length - 1);
    const mark = asked > 0 && !live ? Array.from(column.querySelectorAll<HTMLElement>('.aic-task--next')).find((b) => b.dataset.via === id) : undefined;
    follow = !mark;
    let landedAt = -1;
    const land = (): void => {
      if (landedAt !== -1 && Math.abs(body.scrollTop - landedAt) > 4) return;
      body.scrollTop = mark ? Math.max(0, mark.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - 8) : body.scrollHeight;
      landedAt = body.scrollTop;
    };
    land();
    window.requestAnimationFrame(() => window.setTimeout(land, 60));
    window.setTimeout(land, 300);
    back.focus();
    el.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        this.close();
      }
    });
  }

  /** Back to the conversation, where it was. */
  close(): void {
    if (!this.el) return;
    this.teardown();
    this.root.removeClass('is-in-helper');
    // Where it was: now, and again after the pane's resize anchor has seen the conversation come back (1.8.0-test.10).
    const top = this.scrollTop;
    const restore = (): void => {
      this.scroller.scrollTop = top;
    };
    restore();
    const win = this.root.ownerDocument.defaultView;
    win?.requestAnimationFrame(() => win.requestAnimationFrame(restore));
    win?.setTimeout(restore, 60);
  }

  private teardown(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.tick !== null) window.clearTimeout(this.tick);
    this.tick = null;
    for (const f of this.faces) f.destroy();
    this.faces = [];
    this.stream?.destroy();
    this.stream = null;
    this.el?.remove();
    this.el = null;
    this.agentId = null;
  }
}
