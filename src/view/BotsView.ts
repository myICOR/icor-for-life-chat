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

import { ItemView, Menu, Modal, Setting, TFile, setIcon, setTooltip } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME, VIEW_TYPE_BOTS } from '../constants';
import type IcorChatPlugin from '../main';
import { LEAD_NAME, parseRoleDraft, roleDraftPrompt, groupBots, reorder, reorderSections } from '../bots/format';
import type { Bot } from '../bots/format';
import { BotFace } from '../bots/faceView';

const DRAG_BOT = 'application/x-icor-bot';
const DRAG_SECTION = 'application/x-icor-bot-section';

/** Where a row sits: its group decides what a drop into it means. */
type GroupKey = { kind: 'pinned' } | { kind: 'section'; name: string } | { kind: 'none' };

interface Row {
  el: HTMLElement;
  sub: HTMLElement;
  dot: HTMLElement;
  face: BotFace | null;
  bot: Bot;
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

/** One line of text in a small dialog: a name for a section, a new name for a bot. */
export class TextPrompt extends Modal {
  private value: string;
  constructor(plugin: IcorChatPlugin, private readonly heading: string, initial: string, private readonly done: (value: string) => void) {
    super(plugin.app);
    this.value = initial;
  }

  override onOpen(): void {
    this.titleEl.setText(this.heading);
    this.modalEl.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    new Setting(this.contentEl).addText((text) => {
      text.setValue(this.value).onChange((v) => (this.value = v));
      text.inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.submit();
        }
      });
      window.setTimeout(() => text.inputEl.select(), 0);
    });
    const buttons = this.contentEl.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { cls: 'mod-cta', text: 'Save' }).addEventListener('click', () => this.submit());
  }

  private submit(): void {
    const v = this.value.trim();
    this.close();
    if (v) this.done(v);
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * A new bot, described in a sentence (0.41.0, findings item 13): its name,
 * what it should do in your words, and a role drafted from that which you read
 * and change before it is saved. Without a draft, the bot interviews you in its
 * chat as before. The dialog says plainly whether Claude Code is found.
 */
export class NewBotModal extends Modal {
  private name = '';
  private description = '';
  private sentence = '';
  private role = '';
  private roleArea: HTMLTextAreaElement | null = null;
  private descInput: HTMLInputElement | null = null;
  constructor(private readonly plugin: IcorChatPlugin, private readonly section: string | null = null) {
    super(plugin.app);
  }

  override onOpen(): void {
    const first = !this.plugin.bots.lead;
    this.titleEl.setText(first ? 'Your lead bot' : 'New bot');
    this.modalEl.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    this.modalEl.addClass('aic-modal');
    this.modalEl.addClass('aic-newbot');
    const status = this.plugin.claudeStatus();
    const check = this.contentEl.createDiv({ cls: `aic-newbot__check is-${status.found === true ? 'ok' : status.found === false ? 'missing' : 'unknown'}` });
    setIcon(check.createSpan({ cls: 'aic-newbot__check-icon' }), status.found === true ? 'check-circle' : status.found === false ? 'alert-triangle' : 'loader');
    check.createSpan({ text: status.line });
    if (status.found === false) {
      const how = check.createEl('button', { cls: 'ik-btn ik-btn--sm', text: 'How to install' });
      how.addEventListener('click', () => void this.plugin.installRuntime('claude'));
    }
    if (first) {
      this.contentEl.createEl('p', {
        cls: 'setting-item-description',
        text: 'The lead is the bot you talk to first. It knows your other bots and is the one that makes new ones.',
      });
    }
    const name = new Setting(this.contentEl).setName('Name').addText((t) => {
      t.setPlaceholder(first ? 'For example: Holista' : 'For example: Researcher').onChange((v) => (this.name = v));
      window.setTimeout(() => t.inputEl.focus(), 0);
    });
    name.settingEl.addClass('aic-setting-stack');
    const what = new Setting(this.contentEl)
      .setName('Describe it in a sentence')
      .setDesc('What should it take off your plate? Then let it draft its role, and change what you like.')
      .addTextArea((t) => {
        t.setPlaceholder(first ? 'Runs my day and hands work to the others' : 'Reads my inbox every morning and drafts replies I can send').onChange((v) => (this.sentence = v));
        t.inputEl.rows = 3;
      });
    what.settingEl.addClass('aic-setting-stack');
    const draftRow = this.contentEl.createDiv({ cls: 'aic-newbot__draft' });
    const draftBtn = draftRow.createEl('button', { cls: 'ik-btn ik-btn--sm', text: 'Draft its role' });
    const draftNote = draftRow.createSpan({ cls: 'aic-newbot__note' });
    draftBtn.disabled = status.found === false;
    draftBtn.addEventListener('click', () => void this.draft(draftBtn, draftNote));
    const desc = new Setting(this.contentEl).setName('One line').setDesc('Shown under its name.').addText((t) => {
      this.descInput = t.inputEl;
      t.onChange((v) => (this.description = v));
    });
    desc.settingEl.addClass('aic-setting-stack');
    const role = new Setting(this.contentEl).setName('Its role').setDesc('The body of its note: who it is and how it works. Leave it empty and it interviews you in its chat instead.').addTextArea((t) => {
      this.roleArea = t.inputEl;
      t.inputEl.rows = 9;
      t.onChange((v) => (this.role = v));
    });
    role.settingEl.addClass('aic-setting-stack');
    const buttons = this.contentEl.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { cls: 'mod-cta', text: 'Create' }).addEventListener('click', () => void this.create());
  }

  private async draft(btn: HTMLButtonElement, note: HTMLElement): Promise<void> {
    const sentence = this.sentence.trim();
    if (!sentence) {
      note.setText('Describe it in a sentence first.');
      return;
    }
    btn.disabled = true;
    note.setText('Drafting…');
    try {
      const { system, prompt } = roleDraftPrompt(this.name, sentence);
      const draft = parseRoleDraft(await this.plugin.oneShot(system, prompt));
      if (!draft) throw new Error('The draft came back empty.');
      this.role = draft.role;
      if (this.roleArea) this.roleArea.value = draft.role;
      if (draft.description && !this.description.trim()) {
        this.description = draft.description;
        if (this.descInput) this.descInput.value = draft.description;
      }
      note.setText('Drafted. Read it and change what you like.');
    } catch (error) {
      note.setText(error instanceof Error ? error.message : String(error));
    } finally {
      btn.disabled = false;
    }
  }

  private async create(): Promise<void> {
    const name = this.name.trim();
    if (!name) return;
    this.close();
    const description = this.description.trim() || this.sentence.trim();
    const id = await this.plugin.bots.create({ name, description, section: this.section, role: this.role.trim() || undefined });
    await this.plugin.openBot(id);
  }

  override onClose(): void {
    this.contentEl.empty();
  }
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
    this.render();
  }

  override async onClose(): Promise<void> {
    this.clearFaces();
  }

  private clearFaces(): void {
    for (const row of this.rows.values()) row.face?.destroy();
    this.rows.clear();
    this.leadFace?.destroy();
    this.leadFace = null;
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
    root.empty();

    const bar = root.createDiv({ cls: 'aic-bots__bar' });
    bar.createDiv({ cls: 'aic-bots__title', text: 'Bots' });
    const add = bar.createEl('button', { cls: 'clickable-icon aic-bots__add', attr: { 'aria-label': 'New bot' } });
    setIcon(add, 'plus');
    /* A new bot two ways (0.41.0): describe it yourself and get its role
       drafted, or let the lead interview you in its chat and write the files. */
    setTooltip(add, 'New bot');
    add.addEventListener('click', (e) => {
      const lead = registry.lead;
      if (!lead) {
        new NewBotModal(this.plugin).open();
        return;
      }
      const menu = new Menu();
      menu.addItem((i) => i.setTitle('Describe it, draft its role').setIcon('pencil-line').onClick(() => new NewBotModal(this.plugin).open()));
      menu.addItem((i) => i.setTitle(`Let ${lead.name} ask you`).setIcon('messages-square').onClick(() => void this.plugin.newBotViaLead()));
      menu.showAtMouseEvent(e);
    });
    const usage = bar.createEl('button', { cls: 'clickable-icon aic-bots__usage', attr: { 'aria-label': 'Usage this week' } });
    setIcon(usage, 'bar-chart-3');
    usage.addEventListener('click', () => this.plugin.showUsage());

    if (!registry.isLoaded) return;
    // THE FIRST-RUN CHECK (0.41.0): when Claude Code is not found, say so plainly, with the way to install it.
    const claude = this.plugin.claudeStatus();
    if (claude.found === false && this.plugin.settings.defaultProvider === 'claude') {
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
      const start = empty.createEl('button', { cls: 'mod-cta', text: `Meet ${LEAD_NAME}, your lead` });
      start.addEventListener('click', () => void this.plugin.meetTheLead());
      return;
    }

    if (groups.lead) this.renderLead(root, groups.lead);
    else {
      // The lead is not chosen from the others: a vault without one meets Holista.
      const none = root.createDiv({ cls: 'aic-bots__nolead' });
      const meet = none.createEl('button', { cls: 'mod-cta', text: `Meet ${LEAD_NAME}, your lead` });
      meet.addEventListener('click', () => void this.plugin.meetTheLead());
    }

    const list = root.createDiv({ cls: 'aic-bots__list' });
    /* NEEDS YOU (0.37.0): a bot that waits on the person (a question, an OK)
       moves up here while it waits and goes back to its place after. The
       lead stays on top in its own card. */
    const waiting = registry.needsYou().filter((b) => b.id !== groups.lead?.id);
    const away = new Set(waiting.map((b) => b.id));
    const stay = (bots: Bot[]) => bots.filter((b) => !away.has(b.id));
    if (waiting.length) this.renderNeedGroup(list, waiting);
    const pinned = stay(groups.pinned);
    if (pinned.length) this.renderGroup(list, 'Pinned', { kind: 'pinned' }, pinned, false);
    for (const section of groups.sections) {
      const bots = stay(section.bots);
      if (bots.length === 0) continue;
      this.renderGroup(list, section.name, { kind: 'section', name: section.name }, bots, true);
    }
    const none = stay(groups.none);
    if (none.length) {
      const label = groups.sections.some((s) => s.bots.length) || groups.pinned.length ? 'No section' : 'Bots';
      this.renderGroup(list, label, { kind: 'none' }, none, false);
    }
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
  }

  private renderLead(root: HTMLElement, bot: Bot): void {
    const lead = root.createDiv({ cls: 'aic-bots__lead' });
    lead.setAttr('role', 'button');
    lead.setAttr('tabindex', '0');
    lead.setAttr('aria-label', `Open ${bot.name}, the lead`);
    const faceWrap = lead.createDiv({ cls: 'aic-bots__lead-face' });
    const activity = this.plugin.bots.activity.get(bot.id);
    this.leadFace = this.drawFace(faceWrap, bot, 80, activity?.state ?? 'idle');
    const star = faceWrap.createDiv({ cls: 'aic-bots__star' });
    setIcon(star, 'star');
    setTooltip(star, 'The lead');
    const name = lead.createDiv({ cls: 'aic-bots__lead-name' });
    name.setText(bot.description ? `${bot.name} · ${bot.description}` : bot.name);
    const sub = lead.createDiv({ cls: 'aic-bots__lead-sub' });
    const dot = faceWrap.createDiv({ cls: 'aic-bots__dot' });
    this.rows.set(bot.id, { el: lead, sub, dot, face: this.leadFace, bot });
    this.paintActivity(bot.id);
    lead.addEventListener('click', () => void this.plugin.openBot(bot.id));
    lead.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        void this.plugin.openBot(bot.id);
      }
    });
    lead.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.openMenu(bot, { x: e.clientX, y: e.clientY });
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

  private renderGroup(list: HTMLElement, label: string, key: GroupKey, bots: Bot[], isSection: boolean): void {
    const group = list.createDiv({ cls: 'aic-bots__group' });
    const head = group.createDiv({ cls: 'aic-bots__heading' });
    const foldKey = key.kind === 'section' ? `section:${key.name}` : key.kind;
    const folded = this.folded.has(foldKey);
    const chevron = head.createSpan({ cls: 'aic-bots__chevron' });
    setIcon(chevron, folded ? 'chevron-right' : 'chevron-down');
    head.createSpan({ cls: 'aic-bots__heading-text', text: label });
    head.setAttr('role', 'button');
    head.setAttr('aria-expanded', String(!folded));
    head.addEventListener('click', () => {
      if (this.folded.has(foldKey)) this.folded.delete(foldKey);
      else this.folded.add(foldKey);
      this.render();
    });
    // A dropped bot lands at the end of the group.
    this.dropTarget(head, key, null);
    if (isSection && key.kind === 'section') {
      head.draggable = true;
      head.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData(DRAG_SECTION, key.name);
        head.addClass('is-dragging');
      });
      head.addEventListener('dragend', () => head.removeClass('is-dragging'));
      head.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const menu = new Menu();
        menu.addItem((i) => i.setTitle('Rename section').setIcon('pencil').onClick(() => {
          new TextPrompt(this.plugin, 'Rename section', key.name, (v) => void this.plugin.bots.renameSection(key.name, v)).open();
        }));
        menu.addItem((i) => i.setTitle('New bot in this section').setIcon('plus').onClick(() => void this.plugin.newBotViaLead(key.name)));
        menu.showAtMouseEvent(e);
      });
    }
    if (folded) return;
    for (const bot of bots) this.renderRow(group, bot, key);
  }

  private renderRow(parent: HTMLElement, bot: Bot, key: GroupKey): void {
    const row = parent.createDiv({ cls: 'aic-bot-row' });
    row.setAttr('role', 'button');
    row.setAttr('tabindex', '0');
    row.setAttr('aria-label', `Open ${bot.name}`);
    row.draggable = true;
    const faceWrap = row.createDiv({ cls: 'aic-bot-row__face' });
    const activity = this.plugin.bots.activity.get(bot.id);
    const face = this.drawFace(faceWrap, bot, 40, activity?.state ?? 'idle');
    const text = row.createDiv({ cls: 'aic-bot-row__text' });
    text.createDiv({ cls: 'aic-bot-row__name', text: bot.name });
    const sub = text.createDiv({ cls: 'aic-bot-row__sub' });
    const side = row.createDiv({ cls: 'aic-bot-row__side' });
    side.createDiv({ cls: 'aic-bot-row__day', text: rowDay(this.plugin.bots.lastLines.get(bot.id)?.at ?? 0) });
    const dot = side.createDiv({ cls: 'aic-bots__dot' });
    const more = row.createEl('button', { cls: 'clickable-icon aic-bot-row__more', attr: { 'aria-label': `More for ${bot.name}` } });
    setIcon(more, 'more-horizontal');
    more.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openMenu(bot, { x: e.clientX, y: e.clientY });
    });
    this.rows.set(bot.id, { el: row, sub, dot, face, bot });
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
    this.dropTarget(row, key, bot.id);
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
    const activity = registry.activity.get(id);
    const state = activity?.state ?? 'idle';
    row.face?.setState(state);
    row.face?.setSubject(state === 'work' ? (activity?.subject ?? null) : null);
    row.el.toggleClass('is-need', state === 'need');
    row.el.toggleClass('is-working', state === 'work' || state === 'think');
    const line = registry.lastLines.get(id)?.text ?? row.bot.description;
    const onCall = registry.onCall.has(id);
    row.el.toggleClass('is-on-call', onCall);
    row.sub.setText(
      state === 'need' ? `Needs you: ${activity?.reason ?? 'an answer'}` : onCall ? 'On a call' : state === 'work' || state === 'think' ? 'Working…' : line,
    );
    // Replies not seen yet: how many, kept across restarts.
    const unread = registry.unreadCount(id);
    row.dot.toggleClass('is-on', unread > 0);
    row.dot.setText(unread > 0 ? String(Math.min(unread, 99)) : '');
    row.dot.setAttr('aria-label', unread > 0 ? `${unread} new ${unread === 1 ? 'reply' : 'replies'}` : '');
  }

  private openMenu(bot: Bot, at: { x: number; y: number }): void {
    const registry = this.plugin.bots;
    const menu = new Menu();
    menu.addItem((i) => i.setTitle('Open').setIcon('message-square').onClick(() => void this.plugin.openBot(bot.id)));
    menu.addItem((i) => i.setTitle('Details').setIcon('settings-2').onClick(() => void this.plugin.openBotDetails(bot.id)));
    if (!bot.lead) {
      menu.addItem((i) =>
        i.setTitle(bot.pinned ? 'Unpin' : 'Pin').setIcon(bot.pinned ? 'pin-off' : 'pin').setSection('place')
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
      menu.addItem((i) => i.setTitle('New section…').setIcon('folder-plus').setSection('place').onClick(() => {
        new TextPrompt(this.plugin, 'New section', '', (name) => {
          void (async () => {
            if (!registry.sections.includes(name)) await registry.saveSections([...registry.sections, name]);
            await registry.update(bot, { section: name, pinned: false });
          })();
        }).open();
      }));
    }
    menu.addItem((i) => i.setTitle('Rename').setIcon('pencil').setSection('edit').onClick(() => {
      new TextPrompt(this.plugin, 'Rename bot', bot.name, (name) => void registry.update(bot, { name })).open();
    }));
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
