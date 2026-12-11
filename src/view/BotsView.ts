/* THE BOTS TAB, in the left sidebar beside Files, Search and Bookmarks.
 *
 * From the top: the lead (big face, a star), then Pinned, your sections and
 * No section; hidden bots fold away at the bottom. Each row is a face, a
 * name, the last line of its conversation (or why it needs you), the day and
 * an unread dot. A click opens the bot's chat as a tab, or shows the one that
 * is open. Right-click (or the dots on hover) pins, moves, renames, hides and
 * opens the details; rows and section headings drag to reorder.
 *
 * Nothing is stored here: every change is written to the bot's note (or the
 * Bots folder's README.md for the order of the sections) by the registry, and
 * the tab draws what the files say. */

import { ItemView, Menu, Platform, TFile, setIcon, setTooltip } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME, VIEW_TYPE_BOTS } from '../constants';
import type IcorChatPlugin from '../main';
import { LEAD_NAME, groupBots, newSectionOutcome, reorder, reorderSections } from '../bots/format';
import { editInPlace } from './inlineEdit';
import type { Bot } from '../bots/format';
import { BotFace } from '../bots/faceView';
import { nestedKey } from '../bots/sessions';
import { kindLabel, sessionKind, treeOf } from '../bots/tree';
import type { NestedSession } from '../bots/sessions';
import { showSessionMenu } from './sessionMenu';
import { markerKey, sessionStateOf } from '../state/sessionState';
import { paintRowLine } from './rowLine';
import type { SessionState } from '../state/sessionState';

const DRAG_BOT = 'application/x-icor-bot';
/** Where the folded bots are kept on this computer. */
const NESTED_FOLD_KEY = 'icor-chat-nested-folded';
const DRAG_SECTION = 'application/x-icor-bot-section';

/** Where a row sits: its group decides what a drop into it means. */
type GroupKey = { kind: 'pinned' } | { kind: 'section'; name: string } | { kind: 'none' };

interface Row {
  el: HTMLElement;
  sub: HTMLElement;
  dot: HTMLElement;
  face: BotFace | null;
  bot: Bot;
  /** A nested session's row: its quiet line when it is not busy. */
  nested?: string;
  /** The state glyph's place at the row's left (1.8.0-test.18): a ring, a dot, a ×, or nothing. */
  state?: HTMLElement;
  /** The lead's row (1.8.0-test.18): its line says so. */
  lead?: boolean;
}

/** "14:32" today, "Mon" this week, "29 Nov" before. */
export function rowDay(ms: number, now = Date.now()): string {
  if (!ms) return '';
  const d = new Date(ms);
  const n = new Date(now);
  if (d.toDateString() === n.toDateString()) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (now - ms < 6 * 86400000) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export class BotsView extends ItemView {
  private readonly rows = new Map<string, Row>();
  private leadFace: BotFace | null = null;
  private hiddenOpen = false;
  private readonly folded = new Set<string>();

  constructor(leaf: WorkspaceLeaf, private readonly plugin: IcorChatPlugin) {
    super(leaf);
  }

  override getViewType(): string {
    return VIEW_TYPE_BOTS;
  }

  override getDisplayText(): string {
    return 'Bots';
  }

  override getIcon(): string {
    return 'bot';
  }

  override async onOpen(): Promise<void> {
    this.contentEl.addClass('aic-bots');
    this.contentEl.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    this.registerEvent(this.plugin.bots.on('changed', () => this.render()));
    this.registerEvent(this.plugin.bots.on('activity', (id: unknown) => {
      // A bot that starts or stops waiting on the person moves between its place and the Needs you group.
      const need = this.needKey();
      if (need !== this.shownNeed) this.render();
      else if (typeof id === 'string') this.paintActivity(id);
    }));
    // "Working · 2 min" keeps counting (1.8.0-test.18).
    this.registerInterval(window.setInterval(() => {
      for (const [key, r] of this.rows) if (r.el.dataset.state === 'working' || r.sub.dataset.line) this.paintActivity(key);
    }, 15000));
    this.render();
  }

  override async onClose(): Promise<void> {
    this.clearFaces();
  }

  private clearFaces(): void {
    for (const f of this.groupFaces) f.destroy();
    this.groupFaces = [];
    for (const row of this.rows.values()) row.face?.destroy();
    this.rows.clear();
    this.leadFace?.destroy();
    this.leadFace = null;
  }

  /** The comfortable list (1.8.0-test.24, feedback 5 Dec: "for the bot styling I liked this one [test.16], just with Holista
      also right aligned not front and center"): 44 px faces, the name and role on the first line, the last line under
      it, the time at the right; nested sessions with the bot's small face under a thin guide line. Compact is the dense
      rows of test.18. The lead is a row like the others in both. */
  private get comfortable(): boolean {
    return this.plugin.settings.botListStyle !== 'compact';
  }

  /** Which bots wait on the person, as one string, so a change in it redraws the list. */
  private shownNeed = '';
  private needKey(): string {
    return this.plugin.bots.needsYou().map((b) => b.id).join('\n');
  }

  render(): void {
    const registry = this.plugin.bots;
    this.shownNeed = this.needKey();
    this.clearFaces();
    const root = this.contentEl;
    // A name in edit is drawn again below; the blur its removal may cause is not a commit.
    this.redrawing = true;
    root.empty();
    this.redrawing = false;
    // The compact list (1.8.0-test.3): one line per row, the face and the title.
    root.toggleClass('is-comfortable', this.comfortable);

    const bar = root.createDiv({ cls: 'aic-bots__bar' });
    bar.createDiv({ cls: 'aic-bots__title', text: 'Bots' });
    const add = bar.createEl('button', { cls: 'clickable-icon aic-bots__add', attr: { 'aria-label': 'New bot' } });
    setIcon(add, 'plus');
    /* A new bot two ways: made at once and named in place, interviewing you in its own chat (1.8.0-test.27), or
       asked of the lead, who interviews you and writes the files. */
    setTooltip(add, 'New bot');
    add.addEventListener('click', (e) => {
      const lead = registry.lead;
      /* NO DIALOG FIRST (1.8.0-test.27, ICOR-77): the first bot, the lead, is made at once as the others are. */
      if (!lead) {
        void this.plugin.newBot();
        return;
      }
      const menu = new Menu();
      menu.addItem((i) => i.setTitle('New bot').setIcon('plus').onClick(() => void this.plugin.newBot()));
      menu.addItem((i) => i.setTitle(`Let ${lead.name} ask you`).setIcon('messages-square').onClick(() => void this.plugin.newBotViaLead()));
      menu.addItem((i) => i.setTitle('New Agent Team').setIcon('users').setSection('group').onClick(() => void this.plugin.newGroup()));
      menu.showAtMouseEvent(e);
    });
    const usage = bar.createEl('button', { cls: 'clickable-icon aic-bots__usage', attr: { 'aria-label': 'Usage this week' } });
    setIcon(usage, 'bar-chart-3');
    usage.addEventListener('click', () => this.plugin.showUsage());

    if (!registry.isLoaded) return;
    // THE FIRST-RUN CHECK (0.41.0): when Claude Code is not found, say so plainly, with the way to install it.
    const claude = this.plugin.claudeStatus();
    if (!Platform.isDesktopApp) {
      // On a phone: the bots answer from the person's computer once this phone is paired with it.
      const host = this.plugin.phoneClient?.host();
      if (!host) {
        const warn = root.createDiv({ cls: 'aic-bots__check' });
        setIcon(warn.createSpan({ cls: 'aic-bots__check-icon' }), 'smartphone');
        warn.createSpan({ text: 'Your bots answer here from your computer, on your own plan, once this phone is paired. On your computer: the ICOR Agents settings, Phone.' });
      }
    } else if (claude.found === false && this.plugin.settings.defaultProvider === 'claude') {
      const warn = root.createDiv({ cls: 'aic-bots__check' });
      setIcon(warn.createSpan({ cls: 'aic-bots__check-icon' }), 'alert-triangle');
      warn.createSpan({ text: claude.line });
      const how = warn.createEl('button', { cls: 'ik-btn ik-btn--sm', text: 'How to install' });
      how.addEventListener('click', () => void this.plugin.installRuntime('claude'));
    }
    const groups = groupBots(registry.bots, registry.sections);
    if (!groups.lead && registry.bots.length === 0) {
      const empty = root.createDiv({ cls: 'aic-bots__empty' });
      empty.createDiv({ cls: 'aic-bots__empty-line', text: 'No bots yet.' });
      empty.createDiv({ cls: 'aic-bots__empty-hand', text: `They live in ${registry.root}, one folder each. Holista, your lead, makes the others with you.` });
      const start = empty.createEl('button', { cls: 'ik-btn', text: `Meet ${LEAD_NAME}, your lead` });
      start.addEventListener('click', () => void this.plugin.meetTheLead());
      return;
    }

    if (groups.lead) this.renderLead(root, groups.lead);
    else {
      // The lead is not chosen from the others: a vault without one meets Holista.
      const none = root.createDiv({ cls: 'aic-bots__nolead' });
      const meet = none.createEl('button', { cls: 'ik-btn', text: `Meet ${LEAD_NAME}, your lead` });
      meet.addEventListener('click', () => void this.plugin.meetTheLead());
    }

    const list = root.createDiv({ cls: 'aic-bots__list' });
    /* NEEDS YOU (0.37.0): a bot that waits on the person (a question, an OK)
       moves up here while it waits and goes back to its place after. The
       lead stays on top in its own card. */
    const waiting = registry.needsYou().filter((b) => b.id !== groups.lead?.id);
    const away = new Set(waiting.map((b) => b.id));
    // A section being made holds its bot (1.8.0-test.27): drawn under the new row, not in its old place.
    const pending = this.pendingSection && registry.byId(this.pendingSection.botId) ? this.pendingSection : null;
    if (pending) away.add(pending.botId);
    const stay = (bots: Bot[]) => bots.filter((b) => !away.has(b.id));
    if (waiting.length) this.renderNeedGroup(list, waiting);
    const pinned = stay(groups.pinned);
    if (pinned.length) this.renderGroup(list, 'Pinned', { kind: 'pinned' }, pinned, false);
    for (const section of groups.sections) {
      const bots = stay(section.bots);
      if (bots.length === 0) continue;
      this.renderGroup(list, section.name, { kind: 'section', name: section.name }, bots, true);
    }
    if (pending) this.renderPendingSection(list, pending);
    const none = stay(groups.none);
    if (none.length) {
      const sectioned = groups.sections.some((s) => s.bots.length) || groups.pinned.length > 0;
      // With no sections the tab's own title already says "Bots": no second heading (1.8.0-test.18).
      this.renderGroup(list, sectioned ? 'No section' : 'Bots', { kind: 'none' }, none, false, !sectioned);
    }
    this.renderGroups(list);
    if (groups.hidden.length) {
      const head = list.createDiv({ cls: 'aic-bots__heading is-quiet' });
      const toggle = head.createSpan({ cls: 'aic-bots__heading-text', text: `Hidden (${groups.hidden.length})` });
      head.setAttr('role', 'button');
      head.setAttr('aria-expanded', String(this.hiddenOpen));
      toggle.addEventListener('click', () => {
        this.hiddenOpen = !this.hiddenOpen;
        this.render();
      });
      if (this.hiddenOpen) for (const bot of groups.hidden) this.renderRow(list, bot, { kind: 'none' });
    }
    this.renderArchived(list);
  }

  /* A NEW SECTION IN PLACE (1.8.0-test.27, ICOR-77; was a "New section" dialog). The bot's menu adds a section row to
     the list with its name in edit and the bot under it; ↵ or leaving it keeps the section, esc or an empty name
     removes the row and the bot stays where it was. */
  private pendingSection: { botId: string; text: string } | null = null;
  private redrawing = false;

  private startNewSection(botId: string): void {
    this.pendingSection = { botId, text: '' };
    this.render();
  }

  private renderPendingSection(list: HTMLElement, pending: { botId: string; text: string }): void {
    const bot = this.plugin.bots.byId(pending.botId);
    if (!bot) return;
    const group = list.createDiv({ cls: 'aic-bots__group is-new-section' });
    const head = group.createDiv({ cls: 'aic-bots__heading' });
    setIcon(head.createSpan({ cls: 'aic-bots__chevron' }), 'chevron-down');
    const nameEl = head.createSpan({ cls: 'aic-bots__heading-text' });
    this.renderRow(group, bot, { kind: 'none' });
    nameEl.addEventListener('input', () => {
      if (this.pendingSection) this.pendingSection.text = nameEl.textContent ?? '';
    });
    editInPlace(nameEl, {
      initial: pending.text,
      placeholder: 'Section name',
      done: (value, cancelled) => {
        if (this.redrawing) return;
        this.pendingSection = null;
        void this.commitNewSection(bot.id, cancelled ? '' : value);
      },
    });
  }

  private async commitNewSection(botId: string, value: string): Promise<void> {
    const registry = this.plugin.bots;
    const bot = registry.byId(botId);
    const out = newSectionOutcome(value, registry.sections);
    if (!out || !bot) {
      this.render();
      return;
    }
    if (out.sections.length !== registry.sections.length) await registry.saveSections(out.sections);
    await registry.update(bot, { section: out.name, pinned: false });
  }

  /** A section's heading edited in place (its menu's Rename section). */
  private renameSectionInPlace(nameEl: HTMLElement, from: string): void {
    const head = nameEl.parentElement;
    if (head) head.draggable = false;
    editInPlace(nameEl, {
      initial: from,
      placeholder: 'Section name',
      done: (value, cancelled) => {
        if (this.redrawing) return;
        if (!cancelled && value && value !== from) void this.plugin.bots.renameSection(from, value);
        else this.render();
      },
    });
  }

  /* ARCHIVED (1.8.0-test.24, ICOR-73): archived sessions fold away at the very bottom, the most recently archived
     first, "<Bot> · <session>". A click opens one as it is; its menu restores or deletes it. */
  private archivedOpen = false;
  private renderArchived(list: HTMLElement): void {
    const all = this.plugin.bots.archived().filter((a) => this.plugin.bots.byId(a.session.bot));
    if (!all.length) return;
    const head = list.createDiv({ cls: 'aic-bots__heading is-quiet aic-bots__archived-head' });
    const chevron = head.createSpan({ cls: 'aic-bots__chevron' });
    setIcon(chevron, this.archivedOpen ? 'chevron-down' : 'chevron-right');
    // 2.3.0: tasks that reported done close into this fold too, so it is "Done and archived" once there are some.
    const done = all.filter((a) => typeof a.session.closedAt === 'number').length;
    head.createSpan({ cls: 'aic-bots__heading-text', text: `${done ? 'Done and archived' : 'Archived'} (${all.length})` });
    head.setAttr('role', 'button');
    head.setAttr('tabindex', '0');
    head.setAttr('aria-expanded', String(this.archivedOpen));
    const toggle = (): void => {
      this.archivedOpen = !this.archivedOpen;
      this.render();
    };
    head.addEventListener('click', toggle);
    head.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggle();
      }
    });
    if (!this.archivedOpen) return;
    const wrap = list.createDiv({ cls: 'aic-nested aic-archived' });
    for (const a of all) {
      const bot = this.plugin.bots.byId(a.session.bot)!;
      const row = wrap.createDiv({ cls: 'aic-bot-row aic-nested-row aic-archived-row' });
      row.setAttr('role', 'button');
      row.setAttr('tabindex', '0');
      row.createSpan({ cls: 'aic-bot-row__state' }).setAttr('aria-hidden', 'true');
      const text = row.createDiv({ cls: 'aic-bot-row__text' });
      text.createDiv({ cls: 'aic-bot-row__name', text: `${bot.name} · ${a.session.name}` });
      const side = row.createDiv({ cls: 'aic-bot-row__side' });
      (this.comfortable ? text : side).createDiv({ cls: 'aic-bot-row__sub ik-row__meta', text: `${typeof a.session.closedAt === 'number' ? 'Done' : 'Archived'} · ${rowDay(a.archivedAt)}` });
      const open = (): void => void this.plugin.openNested(bot.id, a.session.id);
      row.addEventListener('click', open);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      });
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showSessionMenu(this.plugin, a.key, { x: e.clientX, y: e.clientY }, undefined, row.ownerDocument);
      });
    }
  }

  /* THE LEAD AS A ROW (1.8.0-test.18, INKLINERL; plan §2): the big face hero goes. The lead heads the list as a bot
     row like the others, its line saying "Lead · …", its sessions under it. */
  private renderLead(root: HTMLElement, bot: Bot): void {
    const wrap = root.createDiv({ cls: 'aic-bots__lead-row' });
    this.renderRow(wrap, bot, { kind: 'none' }, true);
  }

  /* ------------------------------------------- nested sessions (1.8.0-test.3) */

  /**
   * A bot's nested sessions, indented under it: each with the bot's face and
   * its name. Only what the plugin's own record holds is listed; nothing a bot
   * writes makes a row. A click opens the session; its menu renames it or
   * takes it off the list (its conversation notes stay).
   */
  private renderNested(parent: HTMLElement, bot: Bot): void {
    const list = this.plugin.bots.listedTreeOf(bot.id);
    if (!list.length) return;
    // Folded away (1.8.0-test.3): the bot's row keeps the count, and says "Needs you" when one of them does.
    if (this.nestedFolded().has(bot.id)) return;
    const wrap = parent.createDiv({ cls: 'aic-nested' });
    wrap.setAttr('aria-label', `${bot.name}'s projects and tasks`);
    for (const { n, level } of list) {
      const key = nestedKey(bot.id, n.id);
      /* AGENT PROJECTS AND TASKS (2.3.0): a project's tasks sit one step further in, under it; each row says what it is. */
      const kind = sessionKind(n);
      const row = wrap.createDiv({ cls: `aic-bot-row aic-nested-row is-${kind}${level === 2 ? ' aic-nested-row--task' : ''}` });
      row.setAttr('role', 'button');
      row.setAttr('tabindex', '0');
      row.setAttr('aria-label', `Open ${bot.name}'s ${kindLabel(kind)} ${n.name}`);
      /* A DENSE ROW (1.8.0-test.18): the state glyph in the gutter, the session's name, and on the right its state in
         words or who started it and when ("Started by you · Thu"). No face: the bot's row above has it. */
      const state = row.createSpan({ cls: 'aic-bot-row__state' });
      state.setAttr('aria-hidden', 'true');
      /* the comfortable list (test.24): the bot's small face, the name, and its line under it */
      const face = this.comfortable ? this.drawFace(row.createDiv({ cls: 'aic-bot-row__face aic-nested-row__face' }), bot, 24, this.plugin.bots.activity.get(key)?.state ?? 'idle') : null;
      const text = row.createDiv({ cls: 'aic-bot-row__text' });
      const nameEl = text.createDiv({ cls: 'aic-bot-row__name' });
      const glyph = nameEl.createSpan({ cls: 'aic-bot-row__kind' });
      glyph.setAttr('aria-hidden', 'true');
      setIcon(glyph, kind === 'task' ? 'circle-dashed' : 'folder');
      setTooltip(glyph, kindLabel(kind));
      nameEl.createSpan({ text: n.name });
      /* 1.8.0-test.24: a pinned session sorts first and says so with a quiet pin after its name */
      if (this.plugin.bots.isPinned(key)) {
        const pin = nameEl.createSpan({ cls: 'aic-bot-row__pin' });
        pin.setAttr('aria-hidden', 'true');
        setIcon(pin, 'pin');
        row.setAttr('aria-label', `Open ${bot.name}'s nested session ${n.name}, pinned`);
      }
      const side = row.createDiv({ cls: 'aic-bot-row__side' });
      const sub = (this.comfortable ? text : side).createDiv({ cls: 'aic-bot-row__sub ik-row__meta' });
      const dot = side.createDiv({ cls: 'aic-bots__dot' });
      if (face) this.groupFaces.push(face);
      // The glyph says what it is; the line says what it holds, who started it and when (INKLINERL 16: one fact once).
      const tasks = kind === 'project' ? list.filter((r) => r.n.parent === n.id).length : 0;
      const holds = tasks ? `${tasks} ${tasks === 1 ? 'task' : 'tasks'} · ` : '';
      this.rows.set(key, { el: row, sub, dot, face, bot, state, nested: `${holds}${n.startedBy === 'bot' ? `by ${bot.name}` : 'by you'} · ${rowDay(n.createdAt)}` });
      this.paintActivity(key);
      const open = (): void => void this.plugin.openNested(bot.id, n.id);
      row.addEventListener('click', open);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      });
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showSessionMenu(this.plugin, key, { x: e.clientX, y: e.clientY }, undefined, row.ownerDocument);
      });
    }
  }

  /** Groups: several bots in one conversation, each row with its bots' faces side by side. */
  private renderGroups(list: HTMLElement): void {
    const groups = this.plugin.bots.groups;
    if (!groups.length) return;
    const section = list.createDiv({ cls: 'aic-bots__group' });
    const head = section.createDiv({ cls: 'aic-bots__heading' });
    head.createSpan({ cls: 'aic-bots__heading-text', text: 'Agent Teams' });
    for (const group of groups) {
      const members = group.bots.map((id) => this.plugin.bots.byId(id)).filter((b): b is Bot => !!b);
      const row = section.createDiv({ cls: 'aic-bot-row aic-group-row' });
      row.setAttr('role', 'button');
      row.setAttr('tabindex', '0');
      row.setAttr('aria-label', `Open the Agent Team ${group.name}, with ${members.map((b) => b.name).join(', ')}`);
      const faces = row.createDiv({ cls: 'aic-group-row__faces' });
      for (const b of members.slice(0, 3)) {
        const f = faces.createDiv({ cls: 'aic-group-row__face' });
        const face = this.drawFace(f, b, 24, 'idle');
        if (face) this.groupFaces.push(face);
      }
      const text = row.createDiv({ cls: 'aic-bot-row__text' });
      text.createDiv({ cls: 'aic-bot-row__name', text: group.name });
      text.createDiv({ cls: 'aic-bot-row__sub', text: members.map((b) => b.name).join(', ') });
      const open = (): void => void this.plugin.openGroup(group.id);
      row.addEventListener('click', open);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      });
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const menu = new Menu();
        menu.addItem((i) => i.setTitle('Open').setIcon('users').onClick(open));
        // 2.3.0: a team's projects, each owned by one of its bots (the lead first).
        menu.addItem((i) => i.setTitle('New team project').setIcon('folder-plus').onClick(() => void this.plugin.newTeamSession(group.id, 'project', null)));
        menu.addItem((i) => i.setTitle('Remove from the list').setIcon('archive').onClick(() => void this.plugin.bots.removeGroup(group.id)));
        menu.showAtMouseEvent(e);
      });
      this.renderTeamTree(section, group.id);
    }
  }

  /** A team's projects and their tasks under its row (2.3.0): each row with its owner's small face and name. */
  private renderTeamTree(parent: HTMLElement, team: string): void {
    const bots = this.plugin.bots;
    const t = treeOf(bots.sessionData.nested, { team }, (n) => bots.isArchived(nestedKey(n.bot, n.id)));
    const rows: Array<{ n: NestedSession; level: 1 | 2 }> = [];
    for (const p of t.projects) {
      rows.push({ n: p.session, level: 1 });
      for (const x of p.tasks) rows.push({ n: x, level: 2 });
    }
    for (const x of t.loose) rows.push({ n: x, level: 1 });
    if (!rows.length) return;
    const wrap = parent.createDiv({ cls: 'aic-nested aic-team-tree' });
    for (const { n, level } of rows) {
      const owner = bots.byId(n.bot);
      if (!owner) continue;
      const key = nestedKey(n.bot, n.id);
      const kind = sessionKind(n);
      const row = wrap.createDiv({ cls: `aic-bot-row aic-nested-row is-${kind}${level === 2 ? ' aic-nested-row--task' : ''}` });
      row.setAttr('role', 'button');
      row.setAttr('tabindex', '0');
      row.setAttr('aria-label', `Open the team's ${kindLabel(kind)} ${n.name}, owned by ${owner.name}`);
      const state = row.createSpan({ cls: 'aic-bot-row__state' });
      state.setAttr('aria-hidden', 'true');
      // The owner's small face, as a bot's own rows have theirs (the comfortable list).
      const face = this.comfortable ? this.drawFace(row.createDiv({ cls: 'aic-bot-row__face aic-nested-row__face' }), owner, 24, bots.activity.get(key)?.state ?? 'idle') : null;
      if (face) this.groupFaces.push(face);
      const text = row.createDiv({ cls: 'aic-bot-row__text' });
      const nameEl = text.createDiv({ cls: 'aic-bot-row__name' });
      const glyph = nameEl.createSpan({ cls: 'aic-bot-row__kind' });
      glyph.setAttr('aria-hidden', 'true');
      setIcon(glyph, kind === 'task' ? 'circle-dashed' : 'folder');
      setTooltip(glyph, kindLabel(kind));
      nameEl.createSpan({ text: n.name });
      const side = row.createDiv({ cls: 'aic-bot-row__side' });
      const sub = (this.comfortable ? text : side).createDiv({ cls: 'aic-bot-row__sub ik-row__meta' });
      const dot = side.createDiv({ cls: 'aic-bots__dot' });
      this.rows.set(key, { el: row, sub, dot, face, bot: owner, state, nested: owner.name });
      this.paintActivity(key);
      const open = (): void => void this.plugin.openNested(owner.id, n.id);
      row.addEventListener('click', open);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      });
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showSessionMenu(this.plugin, key, { x: e.clientX, y: e.clientY }, undefined, row.ownerDocument);
      });
    }
  }

  private groupFaces: BotFace[] = [];

  /** The bots whose nested sessions are folded away, kept on this computer across reloads. */
  private nestedFolded(): Set<string> {
    if (!this.foldedCache) {
      const raw = this.app.loadLocalStorage(NESTED_FOLD_KEY) as unknown;
      this.foldedCache = new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []);
    }
    return this.foldedCache;
  }

  private foldedCache: Set<string> | null = null;

  private toggleNested(botId: string): void {
    const set = this.nestedFolded();
    if (set.has(botId)) set.delete(botId);
    else set.add(botId);
    this.app.saveLocalStorage(NESTED_FOLD_KEY, [...set]);
    this.render();
  }

  /** The fold toggle on a bot's row: only when it has nested sessions. */
  private foldToggle(host: HTMLElement, bot: Bot): void {
    const n = this.plugin.bots.listedNestedOf(bot.id).length;
    if (!n) return;
    const folded = this.nestedFolded().has(bot.id);
    host.addClass('has-fold');
    const btn = host.createEl('button', { cls: 'clickable-icon aic-nested-fold', attr: { 'aria-label': folded ? `Show ${bot.name}'s ${n} projects and tasks` : `Fold ${bot.name}'s projects and tasks`, 'aria-expanded': String(!folded) } });
    setIcon(btn, folded ? 'chevron-right' : 'chevron-down');
    if (folded) btn.createSpan({ cls: 'aic-nested-fold__count', text: String(n) });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleNested(bot.id);
    });
  }

  private drawFace(parent: HTMLElement, bot: Bot, size: number, state: Parameters<BotFace['setState']>[0]): BotFace | null {
    if (bot.avatar) {
      const file = this.app.vault.getAbstractFileByPath(bot.avatar);
      if (file instanceof TFile) {
        parent.addClass('has-avatar');
        parent.createEl('img', { cls: 'aic-bots__avatar', attr: { src: this.app.vault.getResourcePath(file), alt: '', width: size, height: size } });
        return null;
      }
    }
    return new BotFace(parent, { name: bot.name, shape: bot.face, eyes: bot.eyes, color: bot.color, lead: bot.lead }, size, state, bot.name);
  }

  /** The bots that wait on the person, on top, with how many. */
  private renderNeedGroup(list: HTMLElement, bots: Bot[]): void {
    const group = list.createDiv({ cls: 'aic-bots__group is-need' });
    const head = group.createDiv({ cls: 'aic-bots__heading is-need' });
    head.createSpan({ cls: 'aic-bots__heading-text', text: 'Needs you' });
    head.createSpan({ cls: 'aic-bots__count', text: String(bots.length) });
    for (const bot of bots) this.renderRow(group, bot, { kind: 'none' });
  }

  private renderGroup(list: HTMLElement, label: string, key: GroupKey, bots: Bot[], isSection: boolean, headless = false): void {
    const group = list.createDiv({ cls: 'aic-bots__group' });
    const head = group.createDiv({ cls: 'aic-bots__heading' });
    if (headless) head.addClass('is-headless');
    const foldKey = key.kind === 'section' ? `section:${key.name}` : key.kind;
    const folded = this.folded.has(foldKey);
    const chevron = head.createSpan({ cls: 'aic-bots__chevron' });
    setIcon(chevron, folded ? 'chevron-right' : 'chevron-down');
    const nameEl = head.createSpan({ cls: 'aic-bots__heading-text', text: label });
    head.setAttr('role', 'button');
    head.setAttr('aria-expanded', String(!folded));
    head.addEventListener('click', () => {
      if (nameEl.isContentEditable) return;
      if (this.folded.has(foldKey)) this.folded.delete(foldKey);
      else this.folded.add(foldKey);
      this.render();
    });
    // A dropped bot lands at the end of the group.
    this.dropTarget(head, key, null);
    if (isSection && key.kind === 'section') {
      head.draggable = !Platform.isMobile;
      head.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData(DRAG_SECTION, key.name);
        head.addClass('is-dragging');
      });
      head.addEventListener('dragend', () => head.removeClass('is-dragging'));
      head.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const menu = new Menu();
        menu.addItem((i) => i.setTitle('Rename section').setIcon('pencil').onClick(() => this.renameSectionInPlace(nameEl, key.name)));
        menu.addItem((i) => i.setTitle('New bot in this section').setIcon('plus').onClick(() => void this.plugin.newBotViaLead(key.name)));
        menu.showAtMouseEvent(e);
      });
    }
    if (folded) return;
    for (const bot of bots) this.renderRow(group, bot, key);
  }

  private renderRow(parent: HTMLElement, bot: Bot, key: GroupKey, lead = false): void {
    const row = parent.createDiv({ cls: 'aic-bot-row' });
    row.toggleClass('is-lead', lead);
    row.setAttr('role', 'button');
    row.setAttr('tabindex', '0');
    row.setAttr('aria-label', lead ? `Open ${bot.name}, the lead` : `Open ${bot.name}`);
    // Dragging to reorder is for a mouse: on a touch screen a long press opens the bot's menu instead. The lead stays on top.
    row.draggable = !Platform.isMobile && !lead;
    const state = row.createSpan({ cls: 'aic-bot-row__state' });
    state.setAttr('aria-hidden', 'true');
    const faceWrap = row.createDiv({ cls: 'aic-bot-row__face' });
    const activity = this.plugin.bots.activity.get(bot.id);
    // A 20 px face on one dense line (1.8.0-test.18; 32 px rows, 44 under touch); 44 px in the comfortable list (test.24).
    const face = this.drawFace(faceWrap, bot, this.comfortable ? 44 : 20, activity?.state ?? 'idle');
    const text = row.createDiv({ cls: 'aic-bot-row__text' });
    const nameEl = text.createDiv({ cls: 'aic-bot-row__name', text: bot.name });
    if (this.comfortable) {
      /* the name and its role on the first line; the lead with a quiet star */
      if (lead) {
        const star = nameEl.createSpan({ cls: 'aic-bot-row__star' });
        star.setAttr('aria-hidden', 'true');
        setIcon(star, 'star');
      }
      if (bot.description) text.createDiv({ cls: 'aic-bot-row__role', text: bot.description });
    }
    const sub = text.createDiv({ cls: 'aic-bot-row__sub' });
    const side = row.createDiv({ cls: 'aic-bot-row__side' });
    side.createDiv({ cls: 'aic-bot-row__day', text: rowDay(this.plugin.bots.lastLines.get(bot.id)?.at ?? 0) });
    const dot = side.createDiv({ cls: 'aic-bots__dot' });
    this.foldToggle(row, bot);
    const more = row.createEl('button', { cls: 'clickable-icon aic-bot-row__more', attr: { 'aria-label': `More for ${bot.name}` } });
    setIcon(more, 'more-horizontal');
    more.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openMenu(bot, { x: e.clientX, y: e.clientY });
    });
    this.rows.set(bot.id, { el: row, sub, dot, face, bot, state, lead });
    this.paintActivity(bot.id);

    row.addEventListener('click', () => void this.plugin.openBot(bot.id));
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        void this.plugin.openBot(bot.id);
      }
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.openMenu(bot, { x: e.clientX, y: e.clientY });
    });
    row.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData(DRAG_BOT, bot.id);
      row.addClass('is-dragging');
    });
    row.addEventListener('dragend', () => row.removeClass('is-dragging'));
    if (!lead) this.dropTarget(row, key, bot.id);
    this.renderNested(parent, bot);
  }

  /** A row (or a heading, with `beforeId` null) takes a dropped bot or section. */
  private dropTarget(el: HTMLElement, key: GroupKey, beforeId: string | null): void {
    el.addEventListener('dragover', (e) => {
      const types = e.dataTransfer?.types ?? [];
      if (!types.includes(DRAG_BOT) && !(types.includes(DRAG_SECTION) && key.kind === 'section' && beforeId === null)) return;
      e.preventDefault();
      el.addClass('is-drop');
    });
    el.addEventListener('dragleave', () => el.removeClass('is-drop'));
    el.addEventListener('drop', (e) => {
      el.removeClass('is-drop');
      const botId = e.dataTransfer?.getData(DRAG_BOT);
      const section = e.dataTransfer?.getData(DRAG_SECTION);
      e.preventDefault();
      if (botId) void this.dropBot(botId, key, beforeId);
      else if (section && key.kind === 'section') void this.dropSection(section, key.name);
    });
  }

  private async dropBot(id: string, key: GroupKey, beforeId: string | null): Promise<void> {
    const registry = this.plugin.bots;
    if (id === beforeId) return;
    const groups = groupBots(registry.bots, registry.sections);
    const members =
      key.kind === 'pinned' ? groups.pinned : key.kind === 'section' ? (groups.sections.find((s) => s.name === key.name)?.bots ?? []) : groups.none;
    const orders = reorder(members.map((b) => b.id), id, beforeId);
    await registry.reorder(orders, {
      id,
      section: key.kind === 'section' ? key.name : key.kind === 'none' ? null : (registry.byId(id)?.section ?? null),
      pinned: key.kind === 'pinned',
    });
  }

  private async dropSection(moved: string, before: string): Promise<void> {
    if (moved === before) return;
    const registry = this.plugin.bots;
    const current = groupBots(registry.bots, registry.sections).sections.map((s) => s.name);
    await registry.saveSections(reorderSections(current, moved, before));
  }

  /** What a bot is doing, painted on its row without redrawing the list. */
  private paintActivity(id: string): void {
    const row = this.rows.get(id);
    if (!row) return;
    const registry = this.plugin.bots;
    let activity = registry.activity.get(id);
    // A bot whose nested sessions are folded shows what they need: "Needs you", their new replies.
    const foldedKids = !row.nested && this.nestedFolded().has(row.bot.id) ? registry.listedNestedOf(row.bot.id).map((n) => nestedKey(row.bot.id, n.id)) : [];
    const kidNeed = foldedKids.map((k) => registry.activity.get(k)).find((a) => a?.state === 'need');
    if (kidNeed && activity?.state !== 'need') activity = { state: 'need', reason: `a nested session: ${kidNeed.reason ?? 'an answer'}` };
    const state = activity?.state ?? 'idle';
    const session: SessionState = sessionStateOf(activity);
    row.el.dataset.state = session;
    this.paintStateGlyph(row, session, activity?.reason ?? null);
    // The comfortable list's faces move with what they do, as in test.16; compact rows say it by the glyph.
    if (this.comfortable) row.face?.setState(state);
    row.face?.setSubject(state === 'work' ? (activity?.subject ?? null) : null);
    row.el.toggleClass('is-need', state === 'need');
    row.el.toggleClass('is-working', state === 'work' || state === 'think');
    // The plugin's own facts only: what it knows the bot is doing, how many sessions it has, your last words (never the bot's own claim).
    const listed = row.nested ? [] : registry.listedNestedOf(row.bot.id);
    const sessions = listed.length;
    const projects = listed.filter((n) => sessionKind(n) === 'project').length;
    /* comfortable: the role is on the first line already, so the line under it is the last words only (one fact once) */
    const said = registry.lastLines.get(id)?.text ?? row.bot.description;
    const last = this.comfortable && said === row.bot.description ? '' : said;
    // 2.3.0: "2 projects, 5 tasks"
    const tasks = sessions - projects;
    const count = sessions ? [projects ? `${projects} ${projects === 1 ? 'project' : 'projects'}` : '', tasks ? `${tasks} ${tasks === 1 ? 'task' : 'tasks'}` : ''].filter(Boolean).join(', ') : '';
    // The count first, so a narrow list never cuts it off behind the last words (2.3.0).
    const line = row.nested ?? (last && count ? `${count} · ${last}` : last || count);
    const onCall = registry.onCall.has(id);
    row.el.toggleClass('is-on-call', onCall);
    if (row.nested) {
      /* A SESSION ROW SAYS WHAT IT LAST GOT DONE (2.1.4, Tom: "instead of working, it might be better to see what was
         last completed and a smaller working indicator next to it"): its last finished step, a live mark and the time
         since while it works; waiting for you, waiting on another session, went quiet, or what it finished. */
      if (onCall) row.sub.setText('On a call');
      else paintRowLine(row.sub, this.plugin.post.rowLineFor(id, line));
    } else if (!onCall && state !== 'need' && (session === 'working' || this.plugin.bots.lastSteps.has(id)) && session !== 'failed') {
      // A bot's main chat at work, or with a finished step to show: the same line as a session's.
      const quiet = row.lead && !this.comfortable && !/\blead\b/i.test(line) ? `Lead · ${line}` : line;
      const rl = this.plugin.post.rowLineFor(id, quiet);
      if (rl.state === 'done' && !this.comfortable) row.sub.setText(quiet);
      else paintRowLine(row.sub, rl);
    } else {
      // "Lead · …", unless its own line already says lead ("Your lead: runs your day").
      const quiet = row.lead && !this.comfortable && !/\blead\b/i.test(line) ? `Lead · ${line}` : line;
      row.sub.setText(
        state === 'need' ? `Needs you: ${activity?.reason ?? 'an answer'}` : onCall ? 'On a call' : state === 'work' || state === 'think' ? 'Working…' : session === 'failed' ? 'Stopped · error' : quiet,
      );
    }
    this.paintMarker();
    // Replies not seen yet: how many, kept across restarts.
    const unread = registry.unreadCount(id) + foldedKids.reduce((n, k) => n + registry.unreadCount(k), 0);
    row.dot.toggleClass('is-on', unread > 0);
    row.dot.setText(unread > 0 ? String(Math.min(unread, 99)) : '');
    row.dot.setAttr('aria-label', unread > 0 ? `${unread} new ${unread === 1 ? 'reply' : 'replies'}` : '');
  }

  /** The glyph in a row's gutter: a ring while it works, a dot while it needs you, a × after an error or a stop. */
  private paintStateGlyph(row: Row, state: SessionState, reason: string | null): void {
    const g = row.state;
    if (!g) return;
    if (g.dataset.state === state) return;
    g.dataset.state = state;
    g.empty();
    g.className = `aic-bot-row__state is-${state}`;
    if (state === 'working') g.createSpan({ cls: 'aic-state-ring' });
    else if (state === 'needs-you') g.createSpan({ cls: 'aic-state-dot' });
    else if (state === 'failed' || state === 'stopped') g.createSpan({ cls: 'aic-state-x', text: '×' });
    if (state === 'failed' && reason) setTooltip(row.el, reason);
  }

  /* ONE MARKER IN THE VIEW (1.8.0-test.18, INKLINE): of the rows that need the person, only the first in the list
     wears the marker; the others show the same dot in the text colour. */
  private paintMarker(): void {
    const ordered = [...this.rows.entries()].map(([key, r]) => ({ key, state: (r.el.dataset.state ?? 'done') as SessionState }));
    const marked = markerKey(ordered);
    for (const [key, r] of this.rows) r.el.toggleClass('has-marker', key === marked);
  }

  private openMenu(bot: Bot, at: { x: number; y: number }): void {
    const registry = this.plugin.bots;
    const menu = new Menu();
    menu.addItem((i) => i.setTitle('Open').setIcon('message-square').onClick(() => void this.plugin.openBot(bot.id)));
    menu.addItem((i) => i.setTitle('Details').setIcon('settings-2').onClick(() => void this.plugin.openBotDetails(bot.id)));
    // 2.3.0: a bot works on Agent Projects, with Agent Tasks under them.
    menu.addItem((i) => i.setTitle('New Agent Project').setIcon('folder-plus').onClick(() => void this.plugin.newNestedSession(bot.id, 'project')));
    menu.addItem((i) => i.setTitle('New Agent Task').setIcon('circle-dashed').onClick(() => void this.plugin.newNestedSession(bot.id, 'task')));
    if (this.plugin.bots.listedTreeOf(bot.id).length) menu.addItem((i) => i.setTitle('Sort sessions into projects and tasks…').setIcon('folder-tree').onClick(() => this.plugin.sortSessions(bot.id)));
    if (!bot.lead) {
      menu.addItem((i) =>
        i.setTitle(bot.pinned ? 'Unpin from the top' : 'Pin to the top').setIcon(bot.pinned ? 'pin-off' : 'pin').setSection('place')
          .onClick(() => void registry.update(bot, { pinned: !bot.pinned })),
      );
      for (const section of registry.sections.length ? registry.sections : []) {
        if (section === bot.section && !bot.pinned) continue;
        menu.addItem((i) => i.setTitle(`Move to ${section}`).setIcon('folder-input').setSection('place')
          .onClick(() => void registry.update(bot, { section, pinned: false })));
      }
      for (const section of new Set(registry.bots.map((b) => b.section).filter((s): s is string => !!s && !registry.sections.includes(s)))) {
        if (section === bot.section && !bot.pinned) continue;
        menu.addItem((i) => i.setTitle(`Move to ${section}`).setIcon('folder-input').setSection('place')
          .onClick(() => void registry.update(bot, { section, pinned: false })));
      }
      if (bot.section) {
        menu.addItem((i) => i.setTitle('Move to no section').setIcon('folder-minus').setSection('place')
          .onClick(() => void registry.update(bot, { section: null, pinned: false })));
      }
      menu.addItem((i) => i.setTitle('New section').setIcon('folder-plus').setSection('place').onClick(() => this.startNewSection(bot.id)));
    }
    menu.addItem((i) => i.setTitle(`New Agent Team with ${bot.name}`).setIcon('users').setSection('place').onClick(() => void this.plugin.newGroup(bot.id)));
    /* Renamed in place in its chat's head (1.8.0-test.27): the folder and both notes follow, the old name in aliases. */
    menu.addItem((i) => i.setTitle('Rename').setIcon('pencil').setSection('edit').onClick(() => void this.plugin.renameBotInPlace(bot.id)));
    // The lead is always there: it can be renamed and changed, never hidden.
    if (!bot.lead) {
      menu.addItem((i) => i.setTitle(bot.hidden ? 'Show' : 'Hide').setIcon(bot.hidden ? 'eye' : 'eye-off').setSection('edit')
        .onClick(() => void registry.update(bot, { hidden: !bot.hidden })));
    }
    const dom = (menu as unknown as { dom?: HTMLElement }).dom;
    dom?.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    menu.showAtPosition(at);
  }
}
