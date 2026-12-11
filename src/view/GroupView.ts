/* A GROUP SESSION: SEVERAL BOTS IN ONE CONVERSATION (1.8.0-test.3).
 *
 * Feedback, 3 Dec 2026 (09 AI/Decisions.md): group sessions are a group, not a
 * merge. Each bot answers from its own note, memory, skills and model, in a
 * session of its own for this group; one leads and answers first; every answer
 * carries its bot's face and name; nothing is merged. Everything said in the
 * group is shared with every bot in it, and the group says so at the top, with
 * who is listening.
 *
 * A message goes to the bots one after the other, the lead first, each with
 * what was said in the group so far and what the others have just answered.
 * Each answer is drawn as its bot's card and kept in the group's note,
 * `<date> Group · <group> conversation.md`. */

import type { ApprovalChoice, PendingApproval } from '../provider/types';
import { runGroupMember } from '../bots/groupRunner';
import { ItemView, Notice, setIcon } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME, VIEW_TYPE_GROUP } from '../constants';
import type IcorChatPlugin from '../main';
import type { Bot } from '../bots/format';
import type { Group } from '../bots/sessions';
import { groupSuggest } from '../bots/sessions';
import { BotFace } from '../bots/faceView';
import { botFaceIn } from '../bots/faceIn';
import { StreamRenderer } from './stream/StreamRenderer';
import { Composer } from './composer/Composer';
import { winOf } from './dom';

const hhmm = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** What a member receives: the group, who is in it, what was said so far, and what the others answered just now. */
export function groupMessage(input: { group: string; members: readonly string[]; you: string; text: string; earlier: ReadonlyArray<{ who: string; text: string }>; justNow: ReadonlyArray<{ who: string; text: string }>; lead: boolean }): string {
  const lines = [`↪ In the Agent Team "${input.group}" (with ${input.members.join(', ')}). The person wrote: ${input.text.trim()}`];
  const earlier = input.earlier.slice(-10);
  if (earlier.length) {
    lines.push('', 'Earlier in the team:');
    for (const t of earlier) lines.push(`- ${t.who}: ${clip(t.text.replace(/\s+/g, ' ').trim(), 500)}`);
  }
  if (input.justNow.length) {
    lines.push('', 'Just now, before you:');
    for (const t of input.justNow) lines.push(`- ${t.who}: ${clip(t.text.replace(/\s+/g, ' ').trim(), 1200)}`);
  }
  lines.push(
    '',
    input.lead
      ? `You lead this Agent Team, ${input.you}: answer first, from your own field, briefly. The others answer after you.`
      : `Answer as ${input.you}, from your own field, briefly; add what the others have not said, or say in one line that you have nothing to add.`,
    'Everything you say here is read by every bot in the team.',
  );
  return lines.join('\n');
}

export class GroupView extends ItemView {
  private groupId = '';
  private stream: StreamRenderer | null = null;
  private composer: Composer | null = null;
  private said: Array<{ who: string; text: string }> = [];
  private busy = false;
  private faces: BotFace[] = [];

  constructor(leaf: WorkspaceLeaf, private readonly plugin: IcorChatPlugin) {
    super(leaf);
  }

  override getViewType(): string {
    return VIEW_TYPE_GROUP;
  }

  override getDisplayText(): string {
    return this.group?.name ?? 'Group';
  }

  override getIcon(): string {
    return 'users';
  }

  override getState(): Record<string, unknown> {
    return { group: this.groupId };
  }

  override async setState(state: unknown, result: unknown): Promise<void> {
    const id = (state as { group?: unknown } | null)?.group;
    if (typeof id === 'string') this.groupId = id;
    await super.setState(state, result as Parameters<ItemView['setState']>[1]);
    this.paint();
  }

  override async onOpen(): Promise<void> {
    this.paint();
  }

  override async onClose(): Promise<void> {
    this.clear();
  }

  private clear(): void {
    for (const f of [...this.faces, ...this.headFaces]) f.destroy();
    this.faces = [];
    this.headFaces = [];
    this.stream?.destroy();
    this.stream = null;
    this.composer?.dispose();
    this.composer = null;
  }

  get group(): Group | null {
    return this.groupId ? this.plugin.bots.group(this.groupId) : null;
  }

  private members(group: Group): Bot[] {
    return group.bots.map((id) => this.plugin.bots.byId(id)).filter((b): b is Bot => !!b);
  }

  /** Painted again once the bots are read at start: a group tab restored before then said it was gone (1.8.0-test.5). */
  repaintIfMissing(): void {
    if (this.groupId && this.contentEl.querySelector('.aic-error') && this.group) this.paint();
  }

  private paint(): void {
    this.clear();
    const root = this.contentEl;
    root.empty();
    root.addClass('aic-root', 'aic-group');
    root.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    const group = this.group;
    if (!group) {
      root.createDiv({ cls: 'aic-error', text: 'This Agent Team is no longer in the list.' });
      return;
    }
    const members = this.members(group);
    this.headEl = root.createDiv({ cls: 'aic-group__head' });
    this.paintHead(group);

    const scroller = root.createDiv({ cls: 'aic-stream' });
    const column = scroller.createDiv({ cls: 'aic-column' });
    this.stream = new StreamRenderer(this.app, this, column, '', { onApproval: () => undefined, renderHost: this.plugin.renderHostFor() });
    if (!this.said.length) this.stream.note(`${members.find((b) => b.id === group.lead)?.name ?? 'The lead'} answers first, then the others, each from its own notes and memory.`);
    const dock = root.createDiv({ cls: 'aic-dock' });
    this.composer = new Composer(dock, { streaming: false, mode: 'default', model: '', effort: 'medium', hideRuntimeControls: true }, {
      onSubmit: (text) => void this.send(text),
      onStop: () => undefined,
      onModeChange: () => undefined,
      onModelChange: () => undefined,
      onEffortChange: () => undefined,
      onNotice: (message) => new Notice(message),
    });
    this.composer.setPlaceholder(`Write to ${members.map((b) => b.name).join(' and ')}…`);
    if (!this.said.length) void this.replayTalk(group);
  }

  private headEl: HTMLElement | null = null;
  private headFaces: BotFace[] = [];

  /**
   * The room's head: its name, its bots (the lead first) and, since 1.8.0-test.27 (ICOR-77), the field that adds a bot:
   * type a name, a small list of matching bots shows under it, ↑↓ pick, ↵ adds. No dialog: the room opened at once
   * with one bot. Who is listening is said under it, where it cannot be missed.
   */
  private paintHead(group: Group, focusAdd = false): void {
    const head = this.headEl;
    if (!head) return;
    for (const f of this.headFaces) f.destroy();
    this.headFaces = [];
    head.empty();
    const members = this.members(group);
    head.createDiv({ cls: 'aic-group__name', text: group.name });
    const who = head.createDiv({ cls: 'aic-group__members' });
    for (const bot of members) {
      const m = who.createDiv({ cls: `aic-group__member${bot.id === group.lead ? ' is-lead' : ''}` });
      const f = m.createDiv({ cls: 'aic-group__face' });
      this.headFaces.push(new BotFace(f, { name: bot.name, shape: bot.face, eyes: bot.eyes, color: bot.color, lead: bot.lead }, 28, 'idle', bot.name, { still: true }));
      m.createSpan({ cls: 'aic-group__member-name', text: bot.id === group.lead ? `${bot.name} · leads` : bot.name });
    }
    const input = this.paintAdd(who, group);
    const shared = head.createDiv({ cls: 'aic-group__shared' });
    setIcon(shared.createSpan({ cls: 'aic-group__shared-icon' }), 'eye');
    shared.createSpan({ text: `Everything said here is shared with every bot in this Agent Team: ${members.map((b) => b.name).join(', ')}. Keep private details out unless all of them should hear it.` });
    this.composer?.setPlaceholder(`Write to ${members.map((b) => b.name).join(' and ')}…`);
    this.paintTabHead(group, members);
    if (focusAdd) input?.focus();
  }

  /** The add-a-bot field with its inline suggest; null when every bot is in the room already. */
  private paintAdd(host: HTMLElement, group: Group): HTMLInputElement | null {
    const others = this.plugin.bots.bots.filter((b) => !b.hidden && !group.bots.includes(b.id));
    if (!others.length) return null;
    const wrap = host.createDiv({ cls: 'aic-group__add' });
    const input = wrap.createEl('input', { cls: 'aic-group__add-input', type: 'text', attr: { placeholder: 'Add a bot…', 'aria-label': 'Add a bot to this Agent Team', 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: 'false' } });
    const list = wrap.createDiv({ cls: 'aic-group__suggest is-hidden', attr: { role: 'listbox' } });
    let shown: Bot[] = [];
    let at = 0;
    const paint = (): void => {
      list.empty();
      const q = input.value.trim().toLowerCase();
      shown = q ? groupSuggest(others, q) : [];
      at = Math.min(at, Math.max(0, shown.length - 1));
      list.toggleClass('is-hidden', shown.length === 0);
      shown.forEach((b, i) => {
        const row = list.createDiv({ cls: `aic-group__suggest-row${i === at ? ' is-selected' : ''}`, attr: { role: 'option', 'aria-selected': String(i === at) } });
        row.createSpan({ cls: 'aic-group__suggest-name', text: b.name });
        if (b.description) row.createSpan({ cls: 'aic-group__suggest-desc', text: b.description });
        row.addEventListener('mousedown', (e) => {
          e.preventDefault();
          void add(b);
        });
      });
    };
    const add = async (b: Bot): Promise<void> => {
      if (!(await this.plugin.bots.addToGroup(group.id, b.id))) return;
      const now = this.group;
      if (now) this.paintHead(now, true);
    };
    input.addEventListener('input', () => {
      at = 0;
      paint();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!shown.length) return;
        e.preventDefault();
        at = (at + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length;
        paint();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const pick = shown[at];
        if (pick) void add(pick);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        input.value = '';
        paint();
      }
    });
    input.addEventListener('blur', () => list.addClass('is-hidden'));
    return input;
  }

  /** A reopened group shows what was said in it, from its notes, and its bots hear it as before (1.8.0-test.5). */
  private async replayTalk(group: Group): Promise<void> {
    const talk = await this.plugin.bots.readGroupTalk(group);
    const stream = this.stream;
    if (!talk.length || !stream || this.said.length || this.busy) return;
    stream.note('Earlier in this group');
    for (const t of talk) {
      if (t.who === 'You') {
        stream.appendUserWell(t.text, null, [], null, [], null);
        this.said.push({ who: 'You', text: t.text });
        continue;
      }
      const bot = this.plugin.bots.byId(t.who);
      if (!bot) continue;
      const card = this.memberCard(bot);
      await this.paintAnswer(card, bot, t.text);
      this.said.push({ who: bot.name, text: t.text });
    }
    this.contentEl.querySelector('.aic-stream')?.scrollTo({ top: 1e9 });
  }

  /** The group in the tab's header: its members' faces, its name, and "Group" (1.8.0-test.3). */
  private paintTabHead(group: Group, members: Bot[]): void {
    const header = this.containerEl.querySelector<HTMLElement>(':scope > .view-header');
    if (!header) return;
    header.querySelector('.aic-tabhead')?.remove();
    const el = winOf(this.containerEl).createDiv({ cls: 'aic-tabhead' });
    el.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    const titleBox = header.querySelector('.view-header-title-container');
    if (titleBox) titleBox.before(el);
    else header.prepend(el);
    header.addClass('has-aic-tabhead');
    const faces = el.createDiv({ cls: 'aic-tabhead__faces' });
    for (const b of members.slice(0, 3)) {
      const f = faces.createDiv({ cls: 'aic-tabhead__face' });
      this.faces.push(new BotFace(f, { name: b.name, shape: b.face, eyes: b.eyes, color: b.color, lead: b.lead }, 24, 'idle', b.name, { still: true }));
    }
    const text = el.createDiv({ cls: 'aic-tabhead__text' });
    text.createDiv({ cls: 'aic-tabhead__name', text: group.name });
    const line = text.createDiv({ cls: 'aic-tabhead__line' });
    line.createSpan({ cls: 'aic-tabhead__mark is-nested', text: 'Agent Team' });
    line.createSpan({ cls: 'aic-tabhead__title', text: members.map((b) => b.name).join(', ') });
  }

  private async send(text: string): Promise<void> {
    const group = this.group;
    const stream = this.stream;
    if (!group || !stream || !text.trim() || this.busy) return;
    this.busy = true;
    this.composer?.setStreaming(true);
    const now = Date.now();
    stream.appendUserWell(text.trim(), null, [], null, [], null);
    // A room opened at once is "New group" until its first message names it, before anything is written (1.8.0-test.27).
    if (group.autoName && (await this.plugin.bots.nameGroupFromMessage(group.id, text))) {
      this.paintHead(group);
      (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
    }
    void this.plugin.bots.appendGroup(group, `**You** · ${hhmm(now)}\n\n${text.trim()}\n`, now);
    const members = this.members(group);
    const justNow: Array<{ who: string; text: string }> = [];
    const earlier = [...this.said];
    this.said.push({ who: 'You', text });
    for (const bot of members) {
      const card = this.memberCard(bot);
      try {
        const n = await this.plugin.bots.groupSessionOf(group, bot);
        // Its own session for this group, run by the plugin itself: no tab opens for it (1.8.0-test.4).
        const answer = (await runGroupMember(this.plugin, group, bot, n, groupMessage({ group: group.name, members: members.map((b) => b.name), you: bot.name, text, earlier, justNow, lead: bot.id === group.lead }), (request) => this.askApproval(card, bot, request), { lead: bot.id === group.lead })).trim() || '(no answer)';
        await this.paintAnswer(card, bot, answer);
        justNow.push({ who: bot.name, text: answer });
        this.said.push({ who: bot.name, text: answer });
        void this.plugin.bots.appendGroup(group, `**[[${bot.id}]]** · ${hhmm(Date.now())}\n\n${answer}\n`, Date.now());
      } catch (error) {
        card.querySelector('.aic-group-answer__body')?.setText(`${bot.name} could not answer: ${error instanceof Error ? error.message : String(error)}`);
        card.removeClass('is-pending');
      }
    }
    this.busy = false;
    this.composer?.setStreaming(false);
  }

  /* A TEAM'S CHAT RECEIVES MESSAGES (2.3.0): from its projects and tasks and from other bots. The lead answers each one
     for the team; it shows here as a quiet line with the message and the lead's answer under it. */
  get teamId(): string {
    return this.groupId;
  }

  /** A message to the team, drawn as it comes in; its answer card follows (paintIncomingAnswer). */
  showIncoming(text: string): HTMLElement | null {
    if (!this.stream) return null;
    const note = this.stream.block('aic-team-incoming');
    note.createDiv({ cls: 'aic-team-incoming__line', text: `Message to the team: ${text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240)}` });
    const lead = this.group ? this.plugin.bots.byId(this.group.lead) : null;
    return lead ? this.memberCard(lead) : null;
  }

  async paintIncomingAnswer(card: HTMLElement, lead: Bot, answer: string): Promise<void> {
    await this.paintAnswer(card, lead, answer || '(no answer)');
    this.said.push({ who: lead.name, text: answer });
  }

  /** The person's answer on a card, sent here as their own message. */
  sendFromCard(text: string): void {
    void this.send(text);
  }

  /** A member asks to run something: the question under its face, with Deny, Allow once and Always allow. */
  private askApproval(card: HTMLElement, bot: Bot, request: PendingApproval): void {
    if (request.questions?.length) {
      // A choice card needs the bot's own chat; here it is declined in words.
      request.resolve('deny');
      return;
    }
    const box = card.createDiv({ cls: 'aic-group-approval' });
    const root = `${this.plugin.vaultPath}/`;
    const target = request.target && request.target.startsWith(root) ? request.target.slice(root.length) : request.target;
    box.createDiv({ cls: 'aic-group-approval__ask', text: `${bot.name} needs your OK to use ${request.toolName}` });
    if (target) box.createDiv({ cls: 'aic-group-approval__target', text: target });
    const row = box.createDiv({ cls: 'aic-group-approval__choices' });
    const choices: Array<[ApprovalChoice, string]> = [['deny', 'Deny'], ['allow-once', 'Allow once'], ['allow-always', 'Always allow']];
    for (const [choice, label] of choices) {
      const b = row.createEl('button', { cls: 'ik-btn ik-btn--sm', type: 'button', text: label });
      b.addEventListener('click', () => {
        box.empty();
        const said = choice === 'deny' ? 'Denied' : choice === 'allow-once' ? 'Allowed once' : 'Always allowed';
        box.createDiv({ cls: 'aic-group-approval__done', text: `${said}: ${request.toolName}${target ? ` · ${target}` : ''}` });
        request.resolve(choice);
      });
    }
    card.scrollIntoView({ block: 'end' });
  }

  /** A member's answer card: its face (working while it writes), its name, its words. */
  private memberCard(bot: Bot): HTMLElement {
    const card = this.stream!.block('aic-group-answer is-pending');
    const head = card.createDiv({ cls: 'aic-group-answer__head' });
    const faceWrap = head.createDiv({ cls: 'aic-group-answer__face' });
    const face = botFaceIn(this.app, faceWrap, bot, 40, 'work', false);
    (card as HTMLElement & { _face?: typeof face })._face = face;
    head.createDiv({ cls: 'aic-group-answer__name', text: bot.name });
    card.createDiv({ cls: 'aic-group-answer__body', text: `${bot.name} is writing…` });
    return card;
  }

  private async paintAnswer(card: HTMLElement, bot: Bot, answer: string): Promise<void> {
    const face = (card as HTMLElement & { _face?: { setState(s: 'idle'): void } })._face;
    face?.setState('idle');
    card.removeClass('is-pending');
    const body = card.querySelector<HTMLElement>('.aic-group-answer__body');
    if (body) await this.stream!.renderMarkdown(body, answer);
    void bot;
  }
}
