/* THE SETTINGS TAB, on the ICOR kit's settings page (1.7.0, the INKLINER settings pass).
 *
 * Page order: the header ("ICOR Agents · Talk with your bots about your notes."), "Start here" (the AI engine block,
 * then Model and Thinking), Conversations, Bots, Phone (and "Away from home"), Voice calls, Connectors, Keys, Saved
 * conversations, and the folded Advanced last (programs, permissions, folders, your own key, the phone's port).
 * The rows and their words come from `definitions.ts`; the engine, phone, voice and connector sections write
 * elsewhere (localStorage, voice.json, the keychain) and draw themselves.
 *
 * TWO RENDER PATHS, ONE PAGE. Obsidian 1.13 and newer draw a tab from `getSettingDefinitions()` and index only
 * those for the settings search; `display()` is not called there. The kit's `searchableSettings` (kit 1.1.4) gives
 * both: one definition draws the kit's page, and every setting follows as an ordinary definition, with the page's
 * name and subline and the control Obsidian draws in a search result (`searchRows` in definitions.ts). In the tab only
 * the page shows; the kit's CSS hides Obsidian's rows. Before 1.13, `display()` draws the same page. A change from a
 * search result and from the page goes through the same `setControlValue`. Nothing here touches `document` or
 * `window`: Obsidian 1.16 draws phone settings in their own document, so everything goes through the element. */

import { FuzzySuggestModal, Menu, Modal, Platform, PluginSettingTab, Setting, setIcon, setTooltip, ItemView, Scope } from 'obsidian';
import type { App } from 'obsidian';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME, PLUGIN_ID } from '../constants';
import type IcorChatPlugin from '../main';
import { availableProviders, providerFor } from '../provider/registry';
import { controlKeys, searchRows, settingDefinitions } from './definitions';
import type { ControlDefinition, DefinitionInput, GroupDefinition, GroupId } from './definitions';
import { EngineSettingsSection } from './EngineSection';
import { VoiceSettingsSection } from './VoiceSection';
import { ConnectorsSection } from './ConnectorsSection';
import { KeysSection } from './KeysSection';
import { LinearInboxSection } from './LinearInboxSection';
import { PhoneSettingsSection } from './PhoneSection';
import { browserFindings } from '../web/openers';
import {
  advanced, folderPicker, group, header, openObsidianTab, searchableSettings, select, setRow, settingsPage, toggleRow, useObsidian,
  type KitObsidian,
} from '../icor-kit';
import { HEADER_LINKS, PLUGIN_LEDE, PLUGIN_TITLE, TERMINAL_ID, retentionOptions } from './copy';

/* The 1.13 shapes, derived from the class rather than imported by name: `SettingDefinitionItem` is `@since 1.13.0`,
   and the manifest gate convicts a named import newer than the floor. */
type Definitions = ReturnType<PluginSettingTab['getSettingDefinitions']>;

/** Obsidian's FuzzySuggestModal is abstract in its types; the kit sets the three methods it needs on the instance. */
useObsidian({ Setting, Modal, setIcon, setTooltip, Menu, Platform, ItemView, Scope: Scope as unknown as KitObsidian['Scope'], FuzzySuggestModal: FuzzySuggestModal as unknown as KitObsidian['FuzzySuggestModal'] });

export class ChatSettingsTab extends PluginSettingTab {
  private readonly engineSection: EngineSettingsSection;
  private readonly voiceSection: VoiceSettingsSection;
  private readonly connectorsSection: ConnectorsSection;
  private readonly keysSection: KeysSection;
  private readonly linearSection: LinearInboxSection;
  private readonly phoneSection: PhoneSettingsSection;

  constructor(app: App, private readonly plugin: IcorChatPlugin) {
    super(app, plugin);
    this.engineSection = new EngineSettingsSection(app, {
      detections: () => plugin.detections,
      authSource: () => plugin.authSource(),
      signInFailed: () => plugin.signInFailed,
      subscriptionFound: () => plugin.detectedProviders().some((p) => plugin.detections[p.id]?.signedIn !== false),
      pairedWith: () => plugin.phoneClient?.host()?.name ?? null,
      installPage: () => providerFor('claude')?.installation.page ?? 'https://claude.com/claude-code',
      install: () => plugin.installRuntime('claude'),
      signIn: () => plugin.signInRuntime(),
      recheck: () => plugin.refreshDetections(),
      usageRows: () => plugin.usage.rows(),
      redraw: () => this.redraw(),
    });
    this.voiceSection = new VoiceSettingsSection(plugin);
    this.connectorsSection = new ConnectorsSection(plugin);
    this.keysSection = new KeysSection(plugin);
    this.linearSection = new LinearInboxSection(plugin);
    this.phoneSection = new PhoneSettingsSection(plugin);
  }

  private input(): DefinitionInput {
    return {
      settings: this.plugin.settings,
      catalog: this.plugin.settingsModelCatalog,
      defaultArchiveFolder: this.plugin.defaultArchiveFolder(),
      providers: availableProviders().map((p) => ({ id: p.id, displayName: p.displayName })),
      detections: this.plugin.detections,
      browser: browserFindings(this.app),
      installations: Object.fromEntries(availableProviders().map((p) => [p.id, p.installation])),
    };
  }

  /** While the page is open: draw it again when a detection run finishes (Codex found, Claude Code installed). */
  private offDetections: (() => void) | null = null;

  override hide(): void {
    this.offDetections?.();
    this.offDetections = null;
    this.engineSection.discardDraft();
    this.voiceSection.discard();
    this.phoneSection.discard();
    super.hide();
  }

  /* ------------------------------------------------ 1.13: declarative */

  /** Obsidian 1.13 and newer: the page, and every setting beside it for the settings search (kit 1.1.4). In the tab
   *  only the page shows; a search result is Obsidian's own row, read and written through the setters below. */
  override getSettingDefinitions(): Definitions {
    return searchableSettings(this, {
      name: PLUGIN_TITLE,
      draw: (el: HTMLElement) => this.drawPage(el),
      rows: searchRows(this.input(), Platform.isDesktopApp),
    }) as Definitions;
  }

  override getControlValue(key: string): unknown {
    const v = (this.plugin.settings as unknown as Record<string, string | number | boolean | undefined>)[key];
    // Days to keep is a number on disk and a choice in the search result.
    return key === 'archiveRetentionDays' ? String(typeof v === 'number' ? v : 0) : v;
  }

  /** One setting, from the page or a search result: stored, then saved (which repaints every open chat). */
  override async setControlValue(key: string, value: unknown): Promise<void> {
    const v = key === 'archiveRetentionDays' ? Math.max(0, Math.trunc(Number(value)) || 0) : value;
    Object.assign(this.plugin.settings, { [key]: v });
    await this.plugin.saveSettings();
  }

  /* ----------------------------------------- < 1.13: imperative fallback */

  override display(): void {
    this.containerEl.empty();
    this.drawPage(this.containerEl);
  }

  /** The page again, in place: Obsidian's rows for the search (1.13+) stay where they are. */
  private redraw(): void {
    const root = this.containerEl;
    if (!root.isConnected) return;
    Array.from(root.children).find((c) => c.classList.contains('ik-set'))?.remove();
    this.drawPage(root);
  }

  /* --------------------------------------------------------------- the page */

  /** The page, into the tab. Never empties it: on Obsidian 1.13+ the search's own rows are there too. */
  private drawPage(root: HTMLElement): void {
    this.phoneSection.discard();
    this.voiceSection.discard();
    /* What detection found decides the engine block, the Codex chip and "Engine for new chats". Detection runs on its
       own; a page drawn before it finished showed neither until it was opened again (1.7.4). */
    this.offDetections?.();
    this.offDetections = this.plugin.onDetections(() => this.redraw());
    root.addClass('aic-settings');
    const page = settingsPage(root, PLUGIN_ID);
    page.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    const input = this.input();
    const groups = new Map(settingDefinitions(input).map((g) => [g.id, g] as [GroupId, GroupDefinition]));
    const rows = (id: GroupId, into: HTMLElement) => { for (const item of groups.get(id)?.items ?? []) if (item.shown !== false) this.row(into, item); };

    const terminal = this.terminalDep();
    header(page, {
      title: PLUGIN_TITLE, lede: PLUGIN_LEDE, icon: 'bot', place: 'var(--ik-place-refine, var(--color-orange))',
      version: this.plugin.manifest.version, links: HEADER_LINKS,
      ...(terminal ? { deps: [terminal] } : {}),
    });

    // Start here: the engine block, then the choices that change every answer
    const start = group(page, { name: 'Start here' });
    const engineHost = start.el.createDiv({ cls: 'aic-set-engine' });
    start.el.insertBefore(engineHost, start.body);
    this.engineSection.renderBlock(engineHost);
    rows('start', start.body);

    const talk = group(page, { name: groups.get('conversations')?.heading ?? 'Conversations' });
    /* The Web viewer note goes under the browser row itself, drawn right after it: since 1.8.0-test.12 that row is no
       longer the group's last (Claude in Chrome follows), and the note sat under the wrong setting (1.8.0-test.12.1). */
    for (const item of groups.get('conversations')?.items ?? []) {
      if (item.shown === false) continue;
      this.row(talk.body, item);
      if ('key' in item.control && item.control.key === 'webBrowser') this.browserWarning(talk.body, input);
    }

    const bots = group(page, { name: groups.get('bots')?.heading ?? 'Bots' });
    rows('bots', bots.body);

    const phone = group(page, { name: groups.get('phone')?.heading ?? 'Phone' });
    if (Platform.isDesktopApp) rows('phone', phone.body);
    const away = page.createDiv({ cls: 'aic-set-away' });
    this.phoneSection.render(phone.body, away);
    if (!phone.body.childElementCount || !phone.body.querySelector('.setting-item')) phone.el.remove();

    this.voiceSection.render(page.createDiv({ cls: 'aic-set-voice' }));
    this.connectorsSection.render(page.createDiv({ cls: 'aic-set-connectors' }));
    this.keysSection.render(page.createDiv({ cls: 'aic-set-keys' }));
    this.linearSection.render(page.createDiv({ cls: 'aic-set-linear' }));

    const saved = group(page, { name: groups.get('saved')?.heading ?? 'Saved conversations' });
    rows('saved', saved.body);

    // Advanced, folded and last
    const adv = advanced(page, { pluginId: PLUGIN_ID, sub: 'Programs, permissions, folders and keys' });
    for (const id of ['adv-programs', 'adv-permissions', 'adv-folders'] as const) {
      const g = groups.get(id);
      if (!g || (id === 'adv-programs' && !Platform.isDesktopApp)) continue;
      rows(id, group(adv.body, { name: g.heading }).body);
    }
    this.engineSection.renderAdvanced(adv.body);
    this.phoneSection.renderAdvanced(adv.body);
  }

  /** ICOR Terminal, when installed: Continue chats on your phone and Install type their line into it. */
  private terminalDep(): { name: string; on: boolean; turnOn?: () => unknown } | null {
    const plugins = (this.app as App & { plugins?: { manifests?: Record<string, unknown>; enabledPlugins?: Set<string>; enablePluginAndSave?: (id: string) => Promise<unknown> } }).plugins;
    if (!plugins?.manifests?.[TERMINAL_ID]) return null;
    const on = plugins.enabledPlugins?.has(TERMINAL_ID) === true;
    return { name: 'ICOR Terminal', on, turnOn: async () => { await plugins.enablePluginAndSave?.(TERMINAL_ID); this.redraw(); } };
  }

  /** Obsidian's Web viewer is off: say so under the browser row (the last row drawn when this is called), with the button that turns it on (H9). */
  private browserWarning(body: HTMLElement, input: DefinitionInput): void {
    if (input.browser?.webViewer !== false) return;
    const row = body.querySelectorAll('.ik-set-row');
    const last = row[row.length - 1];
    const info = last?.querySelector('.setting-item-info');
    if (!info) return;
    const warn = info.createDiv({ cls: 'aic-set-warn' });
    warn.createSpan({ text: 'Obsidian\'s Web viewer is off.' });
    const b = warn.createEl('button', { cls: 'ik-btn ik-btn--ghost ik-btn--sm', text: 'Turn on Web viewer' });
    b.addEventListener('click', () => {
      const core = (this.app as App & { internalPlugins?: { getPluginById?: (id: string) => { enable?: () => unknown } | null; saveConfig?: () => unknown } }).internalPlugins;
      const viewer = core?.getPluginById?.('webviewer');
      if (viewer?.enable) {
        void Promise.resolve(viewer.enable()).then(() => { core?.saveConfig?.(); }).then(() => { this.redraw(); });
      } else {
        openObsidianTab(this.app, 'plugins');
      }
    });
  }

  /** One row from the table, on the kit, saving through `saveSettings` (which also repaints every open chat). */
  private row(into: HTMLElement, item: ControlDefinition): void {
    const c = item.control;
    const record = this.plugin.settings as unknown as Record<string, string | number | boolean>;
    // The same setter as a search result's control, so a change behaves the same from either place.
    const save = (value: string | number | boolean): Promise<void> => this.setControlValue(c.key, value);
    const words = { name: item.name, ...(item.sub ? { sub: item.sub } : {}), ...(item.info ? { info: item.info } : {}) };
    switch (c.type) {
      case 'toggle':
        toggleRow<Setting>(into, { ...words, value: record[c.key] === true, onChange: (v) => save(v) });
        return;
      case 'text':
        setRow<Setting>(into, words).addText((t) => {
          if (c.placeholder) t.setPlaceholder(c.placeholder);
          t.inputEl.setAttr('spellcheck', 'false');
          t.setValue(String(record[c.key] ?? '')).onChange((v) => void save(v));
        });
        return;
      case 'textarea':
        setRow<Setting>(into, { ...words, stack: true }).addTextArea((t) => {
          t.inputEl.rows = c.rows ?? 3;
          t.inputEl.setAttr('spellcheck', 'false');
          t.setValue(String(record[c.key] ?? '')).onChange((v) => void save(v));
        });
        return;
      case 'dropdown':
        select(setRow<Setting>(into, words), { label: item.name, options: Object.entries(c.options), value: String(record[c.key] ?? ''), onChange: (v) => save(v) });
        return;
      case 'days': {
        const stored = Number(record[c.key] ?? 0);
        select(setRow<Setting>(into, words), { label: item.name, options: retentionOptions(Number.isFinite(stored) ? stored : 0), value: String(stored), onChange: (v) => save(Math.max(0, Math.trunc(Number(v)) || 0)) });
        return;
      }
      case 'folder':
        folderPicker(setRow<Setting>(into, words), {
          app: this.app, value: String(record[c.key] ?? ''), defaultValue: '', emptyText: c.placeholder ? `Default: ${c.placeholder.split('/').pop()}` : 'Default',
          onChange: (p) => save(p),
        });
        return;
    }
  }
}

/** The keys the table persists, exported for the coverage gate. */
export { controlKeys };
