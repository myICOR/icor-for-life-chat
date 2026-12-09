/* THE SESSIONS BOARD (2.1.0, Tom on 9 Dec 2026: "with plenty of nested sessions we'll lose track very quickly").
 *
 * Every session of every bot on one page: what it is doing (waiting for you, went quiet, working, waiting on another
 * session, owes a report, done), when it last did anything, and the promise it should keep next. The most pressing rows
 * come first; a click opens the session. It follows the record live (activity, messages, promises). */

import { ItemView, setIcon } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import type IcorChatPlugin from '../main';
import { botFaceIn } from '../bots/faceIn';
import { sameParty } from '../bots/botMessages';
import type { Party } from '../bots/botMessages';
import { board, boardStateWord, dueWords } from '../bots/promises';
import { roughFor, sessionStateOf } from '../state/sessionState';

export const VIEW_TYPE_SESSIONS_BOARD = 'icor-chat-sessions-board';

export class SessionsBoardView extends ItemView {
  private listEl: HTMLElement | null = null;
  private timer: number | null = null;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: IcorChatPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_SESSIONS_BOARD;
  }

  getDisplayText(): string {
    return 'Sessions board';
  }

  override getIcon(): string {
    return 'layout-list';
  }

  override async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass('aic-board');
    const head = root.createDiv({ cls: 'aic-board__head' });
    head.createDiv({ cls: 'aic-board__title', text: 'Sessions' });
    head.createDiv({ cls: 'aic-board__sub', text: 'Every session of every bot, the most pressing first.' });
    this.listEl = root.createDiv({ cls: 'aic-board__list' });
    const redraw = () => this.paint();
    this.registerEvent(this.plugin.bots.on('activity', redraw));
    this.registerEvent(this.plugin.bots.on('exchange', redraw));
    this.registerEvent(this.plugin.bots.on('changed', redraw));
    // "3 min ago" keeps counting.
    this.timer = window.setInterval(redraw, 30_000);
    this.registerInterval(this.timer);
    this.paint();
  }

  override async onClose(): Promise<void> {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }

  private parties(): Party[] {
    const r = this.plugin.bots;
    const out: Party[] = [];
    for (const b of r.bots) {
      if (b.hidden) continue;
      out.push({ bot: b.id, session: null });
      for (const n of r.sessionData.nested) if (n.bot === b.id && !n.group) out.push({ bot: b.id, session: n.id });
    }
    return out;
  }

  /** The session it waits on: a message without an answer yet, or work it handed over that is not finished. */
  private waitingOn(p: Party): string | null {
    const ex = this.plugin.bots.exchangeData.exchanges;
    const open = ex.filter((e) => sameParty(e.from, p) && (e.state === 'waiting' || (e.kind === 'handover' && e.state === 'open')));
    const last = open[open.length - 1];
    return last ? this.plugin.post.nameOf(last.to) : null;
  }

  private paint(): void {
    const list = this.listEl;
    if (!list) return;
    const r = this.plugin.bots;
    const post = this.plugin.post;
    const now = Date.now();
    const rows = board({
      parties: this.parties(),
      pledges: r.pledges,
      stateOf: (p) => sessionStateOf(r.activity.get(p.session ? `${p.bot}#${p.session}` : p.bot)),
      busy: (p) => post.busy(p),
      lastActive: (p) => post.lastActive(p),
      waitingOn: (p) => this.waitingOn(p),
    });
    list.empty();
    for (const row of rows) {
      const t = post.target(row.party);
      if (!t) continue;
      const el = list.createEl('button', { cls: `aic-board__row is-${row.state}`, type: 'button' });
      const face = el.createSpan({ cls: 'aic-board__face' });
      botFaceIn(this.app, face, t.bot, 20, 'idle', true);
      const main = el.createSpan({ cls: 'aic-board__main' });
      const name = main.createSpan({ cls: 'aic-board__name' });
      name.createSpan({ text: t.bot.name });
      if (t.session) name.createSpan({ cls: 'aic-board__session', text: ` · ${t.session.name}` });
      const next = row.next;
      if (next) {
        const words = `${next.to ? `To ${post.nameOf(next.to)}` : 'To you'}: ${next.what}${next.due ? ` (${dueWords(next.due, now)})` : ''}${row.openCount > 1 ? ` · ${row.openCount - 1} more` : ''}`;
        main.createSpan({ cls: 'aic-board__next', text: words });
      }
      const side = el.createSpan({ cls: 'aic-board__side' });
      const state = side.createSpan({ cls: 'aic-board__state' });
      setIcon(state.createSpan({ cls: 'aic-board__icon' }), row.state === 'needs-you' ? 'hand' : row.state === 'stale' ? 'moon' : row.state === 'working' ? 'loader' : row.state === 'waiting' ? 'hourglass' : row.state === 'open' ? 'circle-dot' : 'check');
      state.createSpan({ text: boardStateWord(row.state, row.waitingOn) });
      side.createSpan({ cls: 'aic-board__when', text: row.lastActive > 0 ? `${roughFor(now - row.lastActive)} ago` : 'before the reload' });
      el.addEventListener('click', () => {
        if (t.session) void this.plugin.openNested(t.bot.id, t.session.id, { focus: true });
        else void this.plugin.botChatView(t.bot.id).then((v) => {
          void this.app.workspace.revealLeaf(v.leaf);
        });
      });
    }
    if (!list.childElementCount) list.createDiv({ cls: 'aic-board__empty', text: 'No sessions yet. A bot\'s chat and its nested sessions show here.' });
  }
}
