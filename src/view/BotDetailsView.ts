/* A BOT'S DETAILS, in the right sidebar: select a bot in the Bots tab, click
 * Details, and its page opens here. Who it is (face or picture, name, line,
 * section), how it runs (the model per engine) and its role, the body
 * of its note. Every field writes the bot's own files at once; this view
 * keeps nothing. */

import { FuzzySuggestModal, ItemView, Notice, Setting, TFile, TFolder } from 'obsidian';
import type { FuzzyMatch } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME, VIEW_TYPE_BOT_DETAILS } from '../constants';
import type IcorChatPlugin from '../main';
import { BOT_NOTIFY, BOT_PERMISSIONS } from '../bots/format';
import type { Bot } from '../bots/format';
import { modelFields, voiceFields } from '../bots/format';
import { renderWeek } from '../usage/view';
import { BotFace } from '../bots/faceView';
import { readVaultContext } from '../vault/vaultContext';
import { assignedSkills } from '../bots/instructions';
import { BOT_COLOURS, BOT_SHAPES, EYE_STYLES, botColour, botShape } from '../bots/face';
import { SPEED_MAX, SPEED_MIN, VOICE_LANGUAGES, clampSpeed } from '../voice/protocol';
import type { BotVoice } from '../voice/protocol';

const IMAGE = /\.(png|jpe?g|gif|webp|svg|avif)$/i;
/* Shapes kept out of the picker: Holista's knot and Jev's squiggle belong to
   those two assistants. A file that names one still draws it. */
/* Pictures as pictures (feedback, 2026-11-29): each row shows the picture, its name without the extension, the folder it
   is in, and its type as a badge (PNG, SVG). The row is INKLINE's shared picker row (.ink-pick, 1.14.5), so every
   picker in the suite can show its content the same way. Newest first; search still reads the whole path. */
class ImagePicker extends FuzzySuggestModal<TFile> {
  constructor(plugin: IcorChatPlugin, private readonly picked: (file: TFile) => void) {
    super(plugin.app);
    this.setPlaceholder('Pick a picture from the vault');
    this.modalEl.addClass('ink-pick-modal');
    this.limit = 60;
  }
  getItems(): TFile[] {
    return this.app.vault.getFiles().filter((f) => IMAGE.test(f.path)).sort((a, b) => b.stat.mtime - a.stat.mtime);
  }
  getItemText(file: TFile): string {
    return file.path;
  }
  override renderSuggestion(match: FuzzyMatch<TFile>, el: HTMLElement): void {
    const file = match.item;
    const row = el.createDiv({ cls: 'ink-pick' });
    const thumb = row.createDiv({ cls: 'ink-pick__thumb' });
    thumb.createEl('img', { attr: { src: this.app.vault.getResourcePath(file), alt: '', loading: 'lazy', decoding: 'async' } });
    const text = row.createDiv({ cls: 'ink-pick__text' });
    text.createDiv({ cls: 'ink-pick__name', text: file.basename });
    const folder = file.parent && file.parent.path !== '/' ? file.parent.path : '';
    if (folder) text.createDiv({ cls: 'ink-pick__path', text: folder });
    row.createSpan({ cls: 'ink-pick__badge', text: file.extension.toUpperCase() });
  }
  onChooseItem(file: TFile): void {
    this.picked(file);
  }
}

export class BotDetailsView extends ItemView {
  private botId: string | null = null;
  private faces: BotFace[] = [];
  private shapesOpen = false;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: IcorChatPlugin) {
    super(leaf);
  }

  override getViewType(): string {
    return VIEW_TYPE_BOT_DETAILS;
  }

  override getDisplayText(): string {
    const bot = this.plugin.bots.byId(this.botId);
    return bot ? `${bot.name}: details` : 'Bot details';
  }

  override getIcon(): string {
    return 'bot';
  }

  override getState(): Record<string, unknown> {
    return this.botId ? { bot: this.botId } : {};
  }

  override async setState(state: unknown, result: unknown): Promise<void> {
    const id = state && typeof state === 'object' ? (state as { bot?: unknown }).bot : null;
    if (typeof id === 'string' && id) this.botId = id;
    await super.setState(state, result as Parameters<ItemView['setState']>[1]);
    this.render();
  }

  /** Voice was switched on or off in the settings. */
  refresh(): void {
    this.render();
  }

  showBot(id: string): void {
    this.botId = id;
    this.render();
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
    this.app.workspace.requestSaveLayout();
  }

  override async onOpen(): Promise<void> {
    this.contentEl.addClass('aic-bot-details');
    this.contentEl.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    this.registerEvent(this.plugin.bots.on('renamed', (from: unknown, to: unknown) => {
      if (typeof from === 'string' && typeof to === 'string' && from === this.botId) {
        this.botId = to;
        this.app.workspace.requestSaveLayout();
      }
    }));
    this.registerEvent(this.plugin.bots.on('journal', (id: unknown) => {
      if (id === this.botId) this.render();
    }));
    this.registerEvent(this.plugin.bots.on('changed', () => {
      // Never redraw under the cursor: a field being typed in keeps its text. A dropdown or a
      // toggle keeps focus after a pick, and the page must still show what was picked.
      const active = document.activeElement;
      if (active instanceof HTMLTextAreaElement && this.contentEl.contains(active)) return;
      if (active instanceof HTMLInputElement && this.contentEl.contains(active) && !['checkbox', 'range', 'radio'].includes(active.type)) return;
      this.render();
    }));
    this.registerEvent(this.plugin.bots.on('activity', (id: unknown) => {
      if (typeof id !== 'string' || id !== this.botId) return;
      const now = this.plugin.bots.activity.get(id);
      this.faces[0]?.setState(now?.state ?? 'idle');
      this.faces[0]?.setSubject(now?.state === 'work' ? (now.subject ?? null) : null);
    }));
    this.render();
  }

  override async onClose(): Promise<void> {
    this.clearFaces();
  }

  private clearFaces(): void {
    for (const f of this.faces) f.destroy();
    this.faces = [];
  }

  private render(): void {
    this.clearFaces();
    const root = this.contentEl;
    root.empty();
    const registry = this.plugin.bots;
    const bot = registry.byId(this.botId);
    if (!bot) {
      root.createDiv({ cls: 'aic-bot-details__empty', text: 'Pick a bot in the Bots tab and choose Details.' });
      return;
    }

    const head = root.createDiv({ cls: 'aic-bot-details__head' });
    const faceEl = head.createDiv({ cls: 'aic-bot-details__face' });
    const avatar = bot.avatar ? this.app.vault.getAbstractFileByPath(bot.avatar) : null;
    if (avatar instanceof TFile) {
      const file = avatar;
      faceEl.createEl('img', { cls: 'aic-bots__avatar', attr: { src: this.app.vault.getResourcePath(file), alt: '' } });
    } else {
      this.faces.push(new BotFace(faceEl, { name: bot.name, shape: bot.face, eyes: bot.eyes, color: bot.color, lead: bot.lead }, 96, registry.activity.get(bot.id)?.state ?? 'idle', bot.name));
    }
    head.createDiv({ cls: 'aic-bot-details__name', text: bot.name });
    if (bot.lead) head.createDiv({ cls: 'aic-bot-details__tag ik-chip', text: 'Lead' });
    // The page's one action, calm (INKLINER, 1.4.0): no marker fill.
    const open = head.createEl('button', { cls: 'ik-btn', text: `Talk to ${bot.name}` });
    open.addEventListener('click', () => void this.plugin.openBot(bot.id));

    this.whoSection(root, bot);
    this.faceSection(root, bot);
    this.runSection(root, bot);
    if (this.plugin.voice.state.enabled) this.voiceSection(root, bot);
    this.roleSection(root, bot);
    this.skillsSection(root, bot);
    this.journalSection(root, bot);
    this.usageSection(root, bot);
    this.filesSection(root, bot);
  }

  /** What it used this week (0.38.0): by day, in tokens; dollars only where billed and reported. */
  private usageSection(root: HTMLElement, bot: Bot): void {
    this.heading(root, 'Usage');
    const box = root.createDiv({ cls: 'aic-usage aic-bot-details__usage' });
    void this.plugin.usage.rows().then((rows) => {
      renderWeek(box, rows, bot.id);
      const more = box.createEl('button', { cls: 'ik-btn ik-btn--sm aic-usage__all', text: 'All bots' });
      more.addEventListener('click', () => this.plugin.showUsage());
    });
  }

  private heading(root: HTMLElement, text: string): void {
    new Setting(root).setName(text).setHeading();
  }

  private whoSection(root: HTMLElement, bot: Bot): void {
    const registry = this.plugin.bots;
    this.heading(root, 'Who');
    new Setting(root).setName('Name').addText((t) => {
      t.setValue(bot.name);
      t.inputEl.addEventListener('change', () => {
        const v = t.getValue().trim();
        // A real rename: the note, its memory, its conversation notes and every [[link]] to it follow.
        if (v && v !== bot.name) {
          void registry.rename(bot, v).catch((error: unknown) => {
            new Notice(error instanceof Error ? error.message : String(error));
            t.setValue(bot.name);
          });
        }
      });
    });
    new Setting(root).setName('What it does').setDesc('One line, shown under its name and to the lead.').addText((t) => {
      t.setValue(bot.description);
      t.inputEl.addEventListener('change', () => void registry.update(bot, { description: t.getValue().trim() }));
    });
    if (!bot.lead) {
      new Setting(root).setName('Pinned').addToggle((t) => t.setValue(bot.pinned).onChange((v) => void registry.update(bot, { pinned: v })));
      const sections = [...new Set([...registry.sections, ...registry.bots.map((b) => b.section).filter((s): s is string => !!s)])];
      new Setting(root).setName('Section').addDropdown((d) => {
        d.addOption('', 'No section');
        for (const s of sections) d.addOption(s, s);
        d.setValue(bot.section ?? '').onChange((v) => void registry.update(bot, { section: v || null }));
      });
    }
  }

  private faceSection(root: HTMLElement, bot: Bot): void {
    const registry = this.plugin.bots;
    this.heading(root, 'Face');
    const pic = new Setting(root).setName('Picture').setDesc(bot.avatar ? bot.avatar : 'The drawn face. Use a picture of your own instead.');
    pic.addButton((b) => b.setButtonText(bot.avatar ? 'Replace' : 'Replace with an image').onClick(() => {
      new ImagePicker(this.plugin, (file) => void registry.update(bot, { avatar: `[[${file.path}]]` })).open();
    }));
    pic.addButton((b) => b.setButtonText('From this computer').onClick(() => this.uploadAvatar(bot)));
    if (bot.avatar) pic.addButton((b) => b.setButtonText('Use the drawn face').onClick(() => void registry.update(bot, { avatar: null })));
    if (bot.avatar) return;

    // Colour (feedback, 2026-11-30: "let me also pick colors"): a swatch, any colour, or the one the name picks.
    const current = botColour(bot.name, bot.color, botShape(bot.name, bot.face, bot.lead), bot.lead);
    const colour = new Setting(root).setName('Colour').setDesc(bot.color ? (BOT_COLOURS.find(([, hex]) => hex.toLowerCase() === current.toLowerCase())?.[0] ?? current) : bot.lead ? 'The marker, as the lead' : 'Picked by the name');
    const swatches = colour.controlEl.createDiv({ cls: 'aic-bot-details__swatches' });
    for (const [name, hex] of BOT_COLOURS) {
      const sw = swatches.createEl('button', { cls: 'aic-bot-details__swatch', attr: { 'aria-label': name, title: name } });
      sw.setCssProps({ '--aic-swatch': hex });
      if (hex.toLowerCase() === current.toLowerCase()) sw.addClass('is-on');
      sw.addEventListener('click', () => void registry.update(bot, { color: name }));
    }
    colour.addColorPicker((c) => c.setValue(current).onChange((v) => void registry.update(bot, { color: v })));
    if (bot.color) colour.addExtraButton((b) => b.setIcon('rotate-ccw').setTooltip('Let the name pick').onClick(() => void registry.update(bot, { color: null })));

    new Setting(root).setName('Eyes').addDropdown((d) => {
      d.addOption('', 'Picked by the name');
      for (const e of EYE_STYLES) d.addOption(e, e);
      d.setValue(bot.eyes ?? '').onChange((v) => void registry.update(bot, { eyes: v || null }));
    });
    const worn = botShape(bot.name, bot.face, bot.lead);
    const shapes = new Setting(root).setName('Shape').setDesc(bot.face ? worn : `${worn}, picked by the name`);
    shapes.addButton((b) => b.setButtonText(this.shapesOpen ? 'Hide shapes' : 'Show shapes').onClick(() => {
      this.shapesOpen = !this.shapesOpen;
      this.render();
    }));
    if (bot.face) shapes.addButton((b) => b.setButtonText('Let the name pick').onClick(() => void registry.update(bot, { face: null })));
    if (!this.shapesOpen) return;
    const grid = root.createDiv({ cls: 'aic-bot-details__shapes' });
    // The lead may also wear the clover, its own shape.
    for (const shape of bot.lead ? ['holista', ...BOT_SHAPES] : BOT_SHAPES) {
      const cell = grid.createEl('button', { cls: 'aic-bot-details__shape', attr: { 'aria-label': shape, title: shape } });
      if (shape === worn) cell.addClass('is-on');
      this.faces.push(new BotFace(cell, { name: bot.name, shape, eyes: bot.eyes, color: bot.color, lead: bot.lead }, 32, 'idle', undefined, { still: true }));
      cell.addEventListener('click', () => void registry.update(bot, { face: shape }));
    }
  }

  /** A picture from this computer, copied into the vault next to the other pictures. */
  private uploadAvatar(bot: Bot): void {
    const input = createEl('input', { attr: { type: 'file', accept: 'image/*' } });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return;
      void (async () => {
        try {
          const ext = (file.name.split('.').pop() ?? 'png').toLowerCase();
          const folder = this.imagesFolder();
          const name = `bot-${bot.id.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.${ext}`;
          const path = folder ? this.freePath(`${folder}/${name}`) : await this.app.fileManager.getAvailablePathForAttachment(name, bot.file);
          const created = await this.app.vault.createBinary(path, await file.arrayBuffer());
          await this.plugin.bots.update(bot, { avatar: `[[${created.path}]]` });
        } catch (error) {
          new Notice(`Could not add the picture: ${error instanceof Error ? error.message : String(error)}`);
        }
      })();
    });
    input.click();
  }

  /** `NN Files/Images` in a vault that has it. */
  private imagesFolder(): string | null {
    for (const child of this.app.vault.getRoot().children) {
      if (child instanceof TFolder && /^\d{2} Files$/.test(child.name)) {
        const images = this.app.vault.getAbstractFileByPath(`${child.path}/Images`);
        if (images instanceof TFolder) return images.path;
      }
    }
    return null;
  }

  private freePath(path: string): string {
    if (!this.app.vault.getAbstractFileByPath(path)) return path;
    const dot = path.lastIndexOf('.');
    for (let i = 2; ; i++) {
      const next = `${path.slice(0, dot)} ${i}${path.slice(dot)}`;
      if (!this.app.vault.getAbstractFileByPath(next)) return next;
    }
  }

  private runSection(root: HTMLElement, bot: Bot): void {
    const registry = this.plugin.bots;
    this.heading(root, 'How it runs');
    const model = (engine: 'claude' | 'codex', label: string, hint: string) =>
      new Setting(root).setName(label).setDesc(hint).addText((t) => {
        t.setPlaceholder('The engine’s default').setValue(bot.models[engine] ?? '');
        t.inputEl.addEventListener('change', () => {
          const models: Record<string, string> = { ...bot.models };
          const v = t.getValue().trim();
          if (v) models[engine] = v;
          else delete models[engine];
          void registry.update(bot, { ...modelFields(models), models: null });
        });
      });
    model('claude', 'Model with Claude Code', 'For example sonnet, opus or a full model id.');
    model('codex', 'Model with Codex', 'A model id Codex knows.');
    // What it may do on its own, as the mode its chats start in (0.40.0).
    new Setting(root).setName('What it may do').setDesc('The mode its chats start in. Ask first: it asks before it changes anything. Edit on its own: it edits notes without asking. Plan only: it reads and plans, changes nothing. Full access: it runs anything without asking.').addDropdown((d) => {
      d.addOption('', 'As in the settings');
      for (const [k, label] of BOT_PERMISSIONS) d.addOption(k, label);
      d.setValue(bot.permission ?? '').onChange((v) => void registry.update(bot, { permission: v || null }));
    });
    // When it may call you while Obsidian is in the background (0.40.0).
    new Setting(root).setName('Notify me').setDesc('A system notice while Obsidian is in the background: when it needs your OK or has a question, and with Always also when it answered.').addDropdown((d) => {
      for (const [k, label] of BOT_NOTIFY) d.addOption(k, label);
      d.setValue(bot.notify).onChange((v) => void registry.update(bot, { notify: v === 'need' ? null : v }));
    });
  }

  /** Its voice in calls: which voice, how fast, which language. Stored as `voice`, `voice_id`, `voice_speed` and `voice_language` on its note. */
  private voiceSection(root: HTMLElement, bot: Bot): void {
    const registry = this.plugin.bots;
    const voice = this.plugin.voice;
    const state = voice.state;
    this.heading(root, 'Voice');
    const current: BotVoice = bot.voice ?? { id: '', name: '', speed: 1, language: 'auto' };
    const write = (next: BotVoice) =>
      void registry.update(bot, {
        ...voiceFields(next.id ? { id: next.id, name: next.name, speed: clampSpeed(next.speed), language: next.language } : null),
      });
    if (!state.voices.length) {
      new Setting(root).setName('Voices').setDesc('Set up voice calls in the settings first: it loads your ElevenLabs voices.');
      return;
    }
    // What is picked now, not what was picked when the page was drawn: the play button previews it (0.23.0).
    let chosen = current.id;
    const describe = (id: string) => (id ? '' : `The default voice: ${state.defaultVoiceName || 'none chosen yet'}.`);
    const row = new Setting(root).setName('Voice').setDesc(describe(chosen));
    row
      .addDropdown((d) => {
        d.addOption('', `Default (${state.defaultVoiceName || 'none'})`);
        for (const v of state.voices) d.addOption(v.id, v.traits ? `${v.name} · ${v.traits}` : v.name);
        d.setValue(current.id).onChange((id) => {
          chosen = id;
          row.setDesc(describe(id));
          write({ ...current, id, name: id ? voice.voiceName(id) : '' });
        });
      })
      .addExtraButton((b) =>
        b.setIcon('play').setTooltip('Play this voice').onClick(() => {
          const id = chosen || state.defaultVoiceId;
          const url = state.voices.find((v) => v.id === id)?.previewUrl;
          if (url) void new Audio(url).play();
          else new Notice('This voice has no preview.');
        }),
      );
    if (!current.id) return;
    new Setting(root)
      .setName('Speed')
      .setDesc(`${current.speed.toFixed(2)}×. ElevenLabs allows ${SPEED_MIN} to ${SPEED_MAX}.`)
      .addSlider((s) =>
        s.setLimits(SPEED_MIN, SPEED_MAX, 0.05).setValue(current.speed).setDynamicTooltip().onChange((v) => write({ ...current, speed: v })),
      );
    new Setting(root).setName('Language').addDropdown((d) => {
      for (const l of VOICE_LANGUAGES) d.addOption(l.id, l.label);
      d.setValue(current.language).onChange((language) => write({ ...current, language }));
    });
  }

  private roleSection(root: HTMLElement, bot: Bot): void {
    this.heading(root, 'Role');
    root.createDiv({
      cls: 'setting-item-description aic-bot-details__hint',
      text: bot.role ? `The body of its note, ${bot.file}, in plain words.` : 'Not written yet: the bot writes it after a short interview in its chat. You can also write it here.',
    });
    const area = root.createEl('textarea', { cls: 'aic-bot-details__role' });
    area.value = bot.role;
    area.rows = 10;
    const save = root.createEl('button', { cls: 'aic-bot-details__save', text: 'Save role' });
    save.addEventListener('click', () => {
      void this.plugin.bots.setRole(bot, area.value).then(() => {
        new Notice(`${bot.name}'s role is saved.`);
      });
    });
  }

  /** Its skills: the vault's skills it carries in full, its field of work (its `skills` property). */
  private skillsSection(root: HTMLElement, bot: Bot): void {
    const registry = this.plugin.bots;
    this.heading(root, 'Its skills');
    const box = root.createDiv({ cls: 'aic-bot-details__skills' });
    void readVaultContext(this.app.vault.adapter).then((vault) => {
      if (!vault.skills.length) {
        new Setting(box).setName('No skills in this vault yet').setDesc('Skills live in 09 AI/Skills, one folder each.');
        return;
      }
      new Setting(box).setDesc('The skills it carries in full, so it answers straight away in its field. A change applies the next time its chat opens. Every bot can still use any skill by name.');
      const mine = assignedSkills(bot.skills, vault.skills).map((s) => s.name);
      for (const skill of vault.skills) {
        new Setting(box).setName(skill.name).setDesc(skill.description).addToggle((t) => {
          t.setValue(mine.includes(skill.name)).onChange((on) => {
            const next = on ? [...mine, skill.name] : mine.filter((n) => n !== skill.name);
            void registry.update(bot, { skills: next.length ? next : null });
          });
        });
      }
    });
  }

  /** What it noticed: the newest entries of its journal (src/bots/journal.ts), each opening its day's note. */
  private journalSection(root: HTMLElement, bot: Bot): void {
    this.heading(root, 'What it noticed');
    const box = root.createDiv({ cls: 'aic-bot-details__journal' });
    const empty = () => new Setting(box).setName('Its journal').setDesc('After a conversation goes quiet, it writes down what it noticed from its own area of work. Nothing yet.');
    void this.plugin.bots.journalHeadlines(bot, 5).then((lines) => {
      if (!lines.length) {
        empty();
        return;
      }
      for (const line of lines) {
        const s = new Setting(box).setName(line.title).setDesc(`${line.day} · ${line.time}`);
        s.addExtraButton((b) => b.setIcon('notebook-pen').setTooltip('Open the day in its journal').onClick(() => void this.openPath(line.path)));
      }
    });
  }

  private filesSection(root: HTMLElement, bot: Bot): void {
    this.heading(root, 'Files');
    const open = (label: string, path: string, icon: string) => {
      const s = new Setting(root).setName(label).setDesc(path);
      s.addExtraButton((b) => b.setIcon(icon).setTooltip('Open').onClick(() => void this.openPath(path)));
    };
    open('Its note', bot.file, 'file-text');
    open('What it keeps', bot.memoryFile, 'brain');
    const newest = this.plugin.bots.conversationNotes(bot)[0];
    if (newest) open('Its conversation', newest.path, 'messages-square');
    else new Setting(root).setName('Its conversation').setDesc(`${this.plugin.archiveFolder()}/, one note a day, from the first message on.`);
  }

  private async openPath(path: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      await this.app.workspace.getLeaf('tab').openFile(file);
      return;
    }
    new Notice(`${path} is not there yet.`);
  }
}
