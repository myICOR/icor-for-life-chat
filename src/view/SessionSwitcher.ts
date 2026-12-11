/* THE SESSION SWITCHER (1.8.0-test.24, ICOR-73). Feedback, 5 Dec 2026: "the option to switch subsession by a dropdown on
 * the header". Clicking the session in a bot's chat header (or the command "Switch session") opens a small floating
 * list under it: a search field, then the bot's main chat and its nested sessions, pinned first, then the most recent
 * (sessionList.ts), each with its state as a shape (a ring while it works, a dot while it needs you, a × when it
 * stopped), and "New session…" at the end. ↑↓ move, ↵ opens, esc closes, typing filters. The session opens in place,
 * in the bot's one tab. Right-click a row (or its dots) for the session menu. It floats, so it is the one thing here
 * with a shadow (INKLINERL). */

import { paintRowLine } from './rowLine';
import { setIcon } from 'obsidian';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME } from '../constants';
import { filterRows, moveHighlight } from '../bots/sessionList';
import type { SwitchRow } from '../bots/sessionList';
import type { Bot } from '../bots/format';
import type IcorChatPlugin from '../main';
import { rowDay } from './BotsView';
import { showSessionMenu } from './sessionMenu';

type Item = { kind: 'session'; row: SwitchRow } | { kind: 'new' };

let openSwitcher: SessionSwitcher | null = null;

export class SessionSwitcher {
  private readonly el: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly list: HTMLElement;
  private items: Item[] = [];
  private at = -1;
  private readonly offs: Array<() => void> = [];
  private menuOpen = false;

  /** Open the switcher for a bot under `anchor` (null: near the top of the window). One at a time. */
  static open(plugin: IcorChatPlugin, bot: Bot, current: string | null, anchor: HTMLElement | null): SessionSwitcher {
    openSwitcher?.close();
    openSwitcher = new SessionSwitcher(plugin, bot, current, anchor);
    return openSwitcher;
  }

  static closeAny(): void {
    openSwitcher?.close();
  }

  static get isOpen(): boolean {
    return openSwitcher !== null;
  }

  private constructor(private readonly plugin: IcorChatPlugin, private readonly bot: Bot, private readonly current: string | null, private readonly anchor: HTMLElement | null) {
    const doc = anchor?.ownerDocument ?? activeDocument;
    this.el = doc.body.createDiv({ cls: 'aic-switcher' });
    this.el.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    this.el.setAttr('role', 'dialog');
    this.el.setAttr('aria-label', `${bot.name}'s sessions`);
    this.input = this.el.createEl('input', { cls: 'aic-switcher__search', attr: { type: 'text', placeholder: `Switch ${bot.name}'s session…`, spellcheck: 'false', 'aria-controls': 'aic-switcher-list', 'aria-autocomplete': 'list' } });
    this.list = this.el.createDiv({ cls: 'aic-switcher__list', attr: { id: 'aic-switcher-list', role: 'listbox' } });
    const foot = this.el.createDiv({ cls: 'aic-switcher__foot' });
    for (const [k, w] of [['↑↓', 'move'], ['↵', 'open'], ['esc', 'close']] as const) {
      const h = foot.createSpan({ cls: 'aic-switcher__hint' });
      h.createSpan({ cls: 'ik-key ik-key--quiet', text: k });
      h.appendText(` ${w}`);
    }
    this.input.addEventListener('input', () => this.paint(true));
    this.input.addEventListener('keydown', (e) => this.onKey(e));
    const outside = (e: MouseEvent): void => {
      if (this.menuOpen) return;
      const t = e.target as Node | null;
      if (t && (this.el.contains(t) || this.anchor?.contains(t))) return;
      this.close();
    };
    doc.addEventListener('mousedown', outside, true);
    this.offs.push(() => doc.removeEventListener('mousedown', outside, true));
    const win = doc.defaultView;
    if (win) {
      const away = (): void => this.close();
      win.addEventListener('resize', away);
      this.offs.push(() => win.removeEventListener('resize', away));
    }
    const repaint = (): void => this.paint(false);
    const r1 = plugin.bots.on('changed', repaint);
    const r2 = plugin.bots.on('activity', repaint);
    this.offs.push(() => { plugin.bots.offref(r1); plugin.bots.offref(r2); });
    this.paint(true);
    this.place();
    this.input.focus();
    anchor?.setAttr('aria-expanded', 'true');
  }

  close(): void {
    for (const off of this.offs.splice(0)) off();
    this.el.remove();
    this.anchor?.setAttr('aria-expanded', 'false');
    if (openSwitcher === this) openSwitcher = null;
  }

  /** Under the anchor's left edge, kept inside the window. */
  private place(): void {
    const win = this.el.ownerDocument.defaultView ?? window;
    const width = Math.min(340, win.innerWidth - 16);
    this.el.style.width = `${width}px`;
    const r = this.anchor?.getBoundingClientRect();
    const left = Math.max(8, Math.min((r?.left ?? (win.innerWidth - width) / 2), win.innerWidth - width - 8));
    const top = r ? r.bottom + 4 : 56;
    this.el.style.left = `${left}px`;
    this.el.style.top = `${top}px`;
    this.el.style.maxHeight = `${Math.max(160, win.innerHeight - top - 16)}px`;
  }

  private paint(resetHighlight: boolean): void {
    if (!this.el.isConnected) return;
    const rows = filterRows(this.plugin.bots.switcherOf(this.bot, this.current), this.input.value);
    const keyAt = this.items[this.at]?.kind === 'session' ? (this.items[this.at] as { row: SwitchRow }).row.key : null;
    this.items = [...rows.map((row) => ({ kind: 'session' as const, row })), { kind: 'new' as const }];
    if (resetHighlight || keyAt === null) this.at = this.input.value.trim() ? 0 : Math.max(0, rows.findIndex((r) => r.current));
    else this.at = Math.max(0, this.items.findIndex((i) => i.kind === 'session' && i.row.key === keyAt));
    this.list.empty();
    if (!rows.length) this.list.createDiv({ cls: 'aic-switcher__empty', text: 'No session by that name.' });
    this.items.forEach((item, i) => this.drawItem(item, i));
    this.highlight();
  }

  private drawItem(item: Item, i: number): void {
    const el = this.list.createDiv({ cls: 'aic-switcher__row', attr: { role: 'option', id: `aic-switcher-opt-${i}` } });
    const state = el.createSpan({ cls: 'aic-switcher__state' });
    state.setAttr('aria-hidden', 'true');
    if (item.kind === 'new') {
      el.addClass('is-new');
      setIcon(state, 'plus');
      el.createSpan({ cls: 'aic-switcher__name', text: 'New Agent Project…' });
    } else {
      const r = item.row;
      if (r.state === 'working') state.createSpan({ cls: 'aic-state-ring' });
      else if (r.state === 'needs-you') state.createSpan({ cls: 'aic-state-dot' });
      else if (r.state === 'stopped') state.createSpan({ cls: 'aic-state-x', text: '×' });
      el.toggleClass('is-current', r.current);
      el.toggleClass('is-main', r.kind === 'main');
      // 2.3.0: a project's tasks sit one step in; each row says what it is with a quiet glyph.
      el.toggleClass('is-task-row', r.level === 2);
      if (r.sessionKind) {
        const g = el.createSpan({ cls: 'aic-switcher__kind' });
        g.setAttr('aria-hidden', 'true');
        setIcon(g, r.sessionKind === 'task' ? 'circle-dashed' : 'folder');
      }
      el.createSpan({ cls: 'aic-switcher__name', text: r.name });
      if (r.pinned) {
        const pin = el.createSpan({ cls: 'aic-switcher__pin' });
        setIcon(pin, 'pin');
        pin.setAttr('aria-hidden', 'true');
      }
      const words = r.state === 'needs-you' ? 'Needs you' : r.state === 'working' ? 'Working' : r.state === 'stopped' ? 'Stopped' : '';
      // What it last got done, with a live mark while it works (2.1.4); "Here" for the session this tab shows.
      const meta = el.createSpan({ cls: 'aic-switcher__meta' });
      if (r.current) meta.setText('Here');
      else paintRowLine(meta, this.plugin.post.rowLineFor(r.key, rowDay(r.updatedAt)));
      el.setAttr('aria-label', `${r.sessionKind === 'task' ? 'Agent Task ' : r.sessionKind === 'project' ? 'Agent Project ' : ''}${r.name}${r.pinned ? ', pinned' : ''}${words ? `, ${words.toLowerCase()}` : ''}${r.current ? ', shown here' : ''}`);
      const more = el.createEl('button', { cls: 'clickable-icon aic-switcher__more', attr: { type: 'button', 'aria-label': `Options for ${r.name}`, tabindex: '-1' } });
      setIcon(more, 'more-horizontal');
      more.addEventListener('click', (e) => {
        e.stopPropagation();
        const b = more.getBoundingClientRect();
        this.menu(r, { x: b.left, y: b.bottom + 2 });
      });
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.menu(r, { x: e.clientX, y: e.clientY });
      });
    }
    el.addEventListener('mousemove', () => {
      if (this.at === i) return;
      this.at = i;
      this.highlight();
    });
    el.addEventListener('click', () => this.choose(i));
  }

  private menu(r: SwitchRow, at: { x: number; y: number }): void {
    this.menuOpen = true;
    const m = showSessionMenu(this.plugin, r.key, at, (action) => {
      if (action === 'open' || action === 'rename' || action === 'delete') this.close();
    }, this.el.ownerDocument, () => {
      this.menuOpen = false;
      if (this.el.isConnected) this.input.focus();
    });
    if (!m) this.menuOpen = false;
  }

  private highlight(): void {
    const rows = this.list.querySelectorAll<HTMLElement>('.aic-switcher__row');
    rows.forEach((el, i) => {
      const on = i === this.at;
      el.toggleClass('is-highlighted', on);
      el.setAttr('aria-selected', String(on));
      if (on) el.scrollIntoView({ block: 'nearest' });
    });
    this.input.setAttr('aria-activedescendant', this.at >= 0 ? `aic-switcher-opt-${this.at}` : '');
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      this.at = moveHighlight(this.at, this.items.length, e.key === 'ArrowDown' ? 1 : -1);
      this.highlight();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (this.at >= 0) this.choose(this.at);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    }
  }

  private choose(i: number): void {
    const item = this.items[i];
    if (!item) return;
    this.close();
    if (item.kind === 'new') {
      void this.plugin.newNestedSession(this.bot.id);
      return;
    }
    if (item.row.current) return;
    void this.plugin.sessionAction(item.row.key, 'open');
  }
}
