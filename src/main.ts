/* ICOR AI Chat - a chat panel inside the vault.
 *
 * The plugin is a window, not a second brain: it hosts an agent runtime's
 * session (Claude Code or Codex, behind the Provider seam) whose working
 * directory is the vault, so the vault's own AGENTS.md, CLAUDE.md and skill
 * folders are what the model reads. On the own-key engine the plugin hands
 * the same files over itself (src/vault/vaultContext.ts). It contributes no
 * instructions of its own.
 *
 * Independent implementation from a behavioural specification; no code is
 * inherited from any other repository. */

import { CallIsland } from './voice/island';
import { hangUpAll } from './voice/call';
import { paintSleepingTabs, registerBotTabIcon, restoreBotTabIcons } from './bots/tabIcon';
import { botIdOfViewState, extraBotTabs } from './bots/tabs';
import { FileSystemAdapter, Menu, Notice, Platform, Plugin, TFile, normalizePath } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
/* `node:os` is NOT imported at module scope on purpose (2026-09-06, mobile
 * hardening): this file is the plugin's entry point, loaded on every
 * platform including Obsidian mobile, which has no Node runtime at all. A
 * top-of-file `import` would `require('node:os')` the instant the plugin
 * loads; the `get homeDir()` getter below defers that call and never makes
 * it off the desktop, where `Platform.isDesktopApp` guards it. */
import { UsageLog } from './usage/store';
import { ConnectorStore } from './connectors/store';
import { LogoCache } from './connectors/logoCache';
import { UsageModal } from './usage/view';
import { BOT_SESSIONS_FILE, INK_PLUGIN_ATTR, INK_PLUGIN_NAME, VIEW_TYPE_BOTS, VIEW_TYPE_BOT_DETAILS, VIEW_TYPE_CHAT, VIEW_TYPE_SUBAGENT } from './constants';
import { BotRegistry } from './bots/registry';
import { VoiceService } from './voice/elevenlabs';
import { BotsView, NewBotModal } from './view/BotsView';
import { BotDetailsView } from './view/BotDetailsView';
import { SubagentView } from './view/SubagentView';
import { SubagentBus } from './state/subagents';
import { ReplyActionRegistry } from './view/actions';
import type { RenderHost } from './view/stream/StreamRenderer';

import { availableProviders, missingProviderMessage, providerFor, providerMaturity } from './provider/registry';
import { catalogFor, parseCatalogCache, withCatalog } from './model/catalogCache';
import type { CatalogCache } from './model/catalogCache';
import { needsAdoption } from './view/leafRoute';
import { providerFromFrontmatter, resumableSessionId } from './archive/resume';
import { shortAge } from './view/dom';
import { ChatView } from './view/ChatView';
import { routeChatLeaf } from './view/leafRoute';
import { terminalHoldsSession, terminalLeafFor } from './view/handoff';
import { ChatSettingsTab } from './settings/SettingsTab';
import { DEFAULT_SETTINGS, archiveRoot, pathSettingKey, settingsFrom } from './model/settings';
import { detectAiFolder, detectDatabasesRoom } from './vault/databases';
import { ARCHIVE_FOLDER_LEGACY, ARCHIVE_SUBFOLDER_DATABASES } from './constants';
import { offerInstall } from './provider/install';
import type { ChatSettings } from './model/settings';
import type { ModelChoice } from './model/types';
import type { AuthSource, DetectEnvironment, Detection, Provider, ProviderId } from './provider/types';
import { splitExtraPath } from './provider/extraPath';
import { artifactEntryPath } from './web/artifact';
import { openPageInBrowser, openWebLink } from './web/openers';
import { handoverText } from './archive/handover';
import { parseHeldSessions } from './remoteControl/held';
import { OWN_KEY_STORAGE_KEY, effectiveBackend, loadOwnKeySettings, migratePlaintextKeys, secretStorageOf } from './engine';

/* The file-explorer BLOCK this plugin used to inject above the file tree - a
 * whole panel section, not an icon. It is gone for good; the name survives
 * only so an upgrade that happens while Obsidian is running can sweep the node
 * the previous build left behind, which would otherwise sit there unstyled -
 * its CSS went with it. (The icon in the explorer's tool-button row, 0.16 to
 * 0.17.1, needs no sweep: the build that made it removes it on unload.) */
const RETIRED_LAUNCHER_CLASS = 'aic-launcher';

/** Recent conversations offered in the launcher menu. */
const RIBBON_SESSION_LIMIT = 6;

/** The launcher's tooltip and its menu's token-carrier class. */
const INK_RIBBON_TOOLTIP = 'AI chat';
const RIBBON_MENU_CLASS = 'aic-menu';

export default class IcorChatPlugin extends Plugin {
  override settings: ChatSettings = { ...DEFAULT_SETTINGS };
  /** One bus per vault: a subagent transcript outlives the chip that opened it. */
  readonly subagents = new SubagentBus();
  /* EVERY ACTION A REPLY OFFERS, from one list. The view registers the
     built-ins (copy, insert, save, edit and resend, regenerate); anything
     else registers here and the bar draws them all alike. */
  readonly replyActions = new ReplyActionRegistry();

  /* WHAT EACH RUNTIME'S DETECTION FOUND, refreshed at load and whenever a
   * path setting changes. Cached because the settings tab and the launcher
   * menu are synchronous surfaces and a detection runs a process. A runtime
   * absent from this map has not been looked for yet; one mapped to
   * `found: false` was looked for and is not there. The two are different
   * answers and the settings tab prints them differently. */
  detections: Partial<Record<ProviderId, Detection>> = {};

  /**
   * The desktop auth truth (`chat-mobile-engine-spec-v1.md` §4), as the LAST
   * value any open chat tab's Claude session has reported. In memory only -
   * never written to `data.json`, never refreshed on its own: "nothing in
   * the plugin stores or refreshes any Claude sign-in" is the spec's own
   * rule, and a persisted value would be a stale guess the moment the
   * member changes how Claude Code is signed in on this machine outside
   * Obsidian entirely. Settings reads this for its own line; a chat tab's
   * OWN header line reads its own session directly instead
   * (`ChatView.refreshEngineStatus`), never this shared value, since a
   * second open conversation could be running under a different sign-in.
   */
  lastClaudeAuthSource: AuthSource = 'unknown';

  /** Called by a `ChatView` the moment its own Claude session answers
   * `apiKeySource`. See `lastClaudeAuthSource`'s own doc for why this is the
   * one thing about a Claude sign-in the plugin remembers at all. */
  noteClaudeAuthSource(source: AuthSource): void {
    this.lastClaudeAuthSource = source;
  }

  /* THE PROVIDER'S OWN MODEL CATALOGUE, cached the first time a session
   * reports it, and empty until then.
   *
   * It lives on the plugin rather than on the view because the SETTINGS TAB
   * needs it and has no session to ask. The settings tab used to carry a
   * hand-typed list - Haiku, Sonnet, Opus - which is exactly the invented
   * catalogue the composer's own header forbids, and it aged the way an
   * invented list always ages: the day Fable shipped, the picker could not
   * offer it and nothing in the build could notice. Empty stays EMPTY and the
   * tab says so; it is never backfilled with a guess. */
  modelCatalog: ModelChoice[] = [];

  /* THE LAST CATALOGUE EACH RUNTIME REPORTED, on disk beside data.json so a
   * model can be chosen before the first message of a new session (Tom,
   * 2026-09-06). Measured data only: written when a session's own catalogue
   * call answers, never seeded. Its own file rather than a setting, because a
   * setting is something the user chose and this is something the runtime
   * said. See model/catalogCache.ts. */
  private catalogCache: CatalogCache = {};

  /* THE LAST COMMAND LIST EACH RUNTIME REPORTED (its built-in commands and
   * skills), beside data.json, so "/" lists them before a new tab's session
   * has said anything (Tom, 2026-11-29: "/ lists nothing"). Measured only:
   * written when a session reports its list, never seeded. */
  private commandCache: Record<string, string[]> = {};

  commandsFor(provider: string): string[] {
    return this.commandCache[provider] ?? [];
  }

  private get commandCachePath(): string {
    return normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/slash-commands.json`);
  }

  private async loadCommandCache(): Promise<void> {
    try {
      const adapter = this.app.vault.adapter;
      if (!(await adapter.exists(this.commandCachePath))) return;
      const raw = JSON.parse(await adapter.read(this.commandCachePath)) as unknown;
      if (!raw || typeof raw !== 'object') return;
      for (const [provider, list] of Object.entries(raw as Record<string, unknown>)) {
        if (Array.isArray(list)) this.commandCache[provider] = list.filter((n): n is string => typeof n === 'string' && !!n);
      }
    } catch {
      this.commandCache = {};
    }
  }

  async rememberCommands(provider: string, names: readonly string[]): Promise<void> {
    if (!names.length) return;
    const before = this.commandCache[provider] ?? [];
    if (before.length === names.length && before.every((n, i) => n === names[i])) return;
    this.commandCache[provider] = [...names];
    try {
      await this.app.vault.adapter.write(this.commandCachePath, JSON.stringify(this.commandCache, null, 2));
    } catch {
      // Known for this run; the next session reports the list again.
    }
  }

  /* THE CROSS-PANE REMOTE CONTROL REGISTRY (Vex H1, 2026-09-07). One set for
   * the whole vault, not one per `ChatView`: a session `continueOnPhone` hands
   * to an OS-level terminal is not an Obsidian leaf, so no leaf walk can see
   * it the way `view/handoff.ts` sees a Terminal-plugin pane. Persisted to a
   * file beside `data.json` so a reload does not forget a session an external
   * terminal still has open; cleared only by `bringItBack`. See
   * `remoteControl/held.ts` for the pure parsing/lookup this wraps. */
  readonly remoteControlHeld = new Set<string>();

  /* THE BOTS of this vault (src/bots/): one folder each in the AI folder's
     Bots folder, read from their files and kept current. Set in onload. */
  bots!: BotRegistry;
  /** One row per finished turn, in the plugin's own folder (usage.jsonl). */
  usage!: UsageLog;
  /** The plugin's own connectors and what the last chat saw (src/connectors/). */
  connectors!: ConnectorStore;
  /** Connector logos, fetched once from each service's own address (src/connectors/logos.ts). */
  logos!: LogoCache;

  /* VOICE CALLS (src/voice/): the ElevenLabs key, agent and voices. Off
     until switched on in the settings. Set in onload. */
  voice!: VoiceService;

  override async onload(): Promise<void> {
    // A call window an earlier copy of AI Chat left on screen goes first.
    CallIsland.sweep();
    // Before the layout comes back: a bot's tab that is not loaded yet draws its face from these.
    restoreBotTabIcons(this.app);
    // BEFORE loadSettings: `settingsFrom` copies every stored field into
    // memory, and a plaintext key it copied would be written straight back
    // by the next saveSettings. The migration reads and cleans the raw file
    // first, so the settings reader never sees a key at all.
    await this.migrateOwnKeyPlaintext();
    await this.loadSettings();
    this.applyFaceLook();
    await this.loadCatalogCache();
    await this.loadCommandCache();
    await this.loadRemoteControlHeld();
    /* Claude Code and Codex are desktop CLIs, spawned as a child process;
     * neither can exist on mobile, which cannot spawn one. Probing for them
     * there would do nothing useful and would force `provider/registry.ts`
     * to load the Agent SDK / `node:fs` / `node:child_process` the instant
     * the plugin loads - which throws outright on a platform with no Node
     * runtime at all (2026-09-06, mobile hardening; registry.ts carries the
     * lazy-load side of this same fix). `refreshDetections()` carries the
     * same guard so a later re-trigger (settings "Check again") is safe too. */
    if (Platform.isDesktopApp) {
      // Each runtime prepares the host once, before anything can launch a
      // query (the Claude provider installs the renderer AbortSignal shim here).
      for (const provider of availableProviders()) provider.install?.();
    }
    void this.refreshDetections();

    this.connectors = new ConnectorStore(this.app, normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/connectors.json`));
    void this.connectors.load();
    this.logos = new LogoCache(this.app, normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/connector-logos.json`));
    this.usage = new UsageLog(this.app, normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/usage.jsonl`));
    this.bots = new BotRegistry(this.app, normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/${BOT_SESSIONS_FILE}`), () => this.archiveFolder());
    this.voice = new VoiceService(this.app, normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/voice.json`));
    await this.voice.load();
    this.registerView(VIEW_TYPE_CHAT, (leaf) => new ChatView(leaf, this));
    this.registerView(VIEW_TYPE_SUBAGENT, (leaf) => new SubagentView(leaf, this));
    this.registerView(VIEW_TYPE_BOTS, (leaf) => new BotsView(leaf, this));
    this.registerView(VIEW_TYPE_BOT_DETAILS, (leaf) => new BotDetailsView(leaf, this));

    this.addCommand({ id: 'open-bots', name: 'Open bots', callback: () => void this.revealBots() });
    this.addCommand({
      id: 'call-bot',
      name: 'Call this bot',
      checkCallback: (checking) => {
        const view = this.activeChatView();
        if (!this.voice.state.enabled || !view?.heldBotId) return false;
        if (!checking) void view.toggleCall();
        return true;
      },
    });
    this.addCommand({ id: 'new-bot', name: 'New bot', callback: () => void this.newBotViaLead() });
    this.addCommand({ id: 'open-artifact', name: 'Open artifact', callback: () => void this.openArtifact() });
    this.addCommand({ id: 'show-usage', name: 'Show usage this week', callback: () => this.showUsage() });
    this.addCommand({ id: 'new-bot-form', name: 'New bot from a form', callback: () => new NewBotModal(this).open() });
    this.addCommand({
      id: 'talk-to-lead',
      name: 'Talk to the lead bot',
      checkCallback: (checking) => {
        const lead = this.bots.lead;
        if (!lead) return false;
        if (!checking) void this.openBot(lead.id);
        return true;
      },
    });

    this.addCommand({
      id: 'open-chat',
      name: 'New conversation',
      callback: () => void this.openChat(),
    });

    /* THE HAND-OFF TO THE TERMINAL (contract: icor-terminal/docs/handoff.md).
       Enabled only when the active chat can be handed over; the reason it
       cannot is on the header action's own label. Renamed 2026-09-07 (Tom):
       the id, and every hotkey bound to it, is unchanged - only the palette
       words moved to match the other two hand-off commands below. */
    this.addCommand({
      id: 'continue-in-terminal',
      name: 'Continue in the terminal',
      checkCallback: (checking) => {
        const view = this.handoffCandidate();
        if (!view) return false;
        if (!checking) void view.continueInTerminal();
        return true;
      },
    });

    /* THE HAND-OFF TO REMOTE CONTROL, its two directions as two commands
       (Tom, 2026-09-07, sidebar fix step 2): a sidebar hides the header icon
       that offers either one, so a keyboard user needs a path that never
       depended on seeing it. Same eligibility the header icon and the pane
       menu read - `canContinueOnPhoneNow()` / `isHandedOffToPhone()` wrap the
       identical state `paneActions.ts` paints from. */
    this.addCommand({
      id: 'continue-on-phone',
      name: 'Continue on your phone',
      checkCallback: (checking) => {
        const view = this.remoteControlCandidate();
        if (!view) return false;
        if (!checking) void view.continueOnPhone();
        return true;
      },
    });

    this.addCommand({
      id: 'bring-it-back',
      name: 'Bring it back',
      checkCallback: (checking) => {
        const view = this.bringItBackCandidate();
        if (!view) return false;
        if (!checking) void view.bringItBack();
        return true;
      },
    });

    /* Resuming from the archive. The conversation note carries every session id
     * the thread ever had, so the vault itself is a way back into a
     * conversation - not just this session's memory of one. */
    this.addCommand({
      id: 'resume-conversation',
      name: 'Resume this conversation',
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const archived = file ? this.archivedSession(file) : null;
        if (!archived) return false;
        if (!checking) void this.resumeArchived(archived.sessionId, archived.provider);
        return true;
      },
    });

    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        if (!(file instanceof TFile)) return;
        const archived = this.archivedSession(file);
        if (!archived) return;
        /* Resume is offered only by the runtime that had the session, and only
           when that runtime is on this machine. Existence is checked on click,
           because a file menu is built synchronously and a store read is not.
           A runtime this build lacks, or one not found here, is named in a
           disabled row rather than substituted. */
        const owner = providerFor(archived.provider);
        const here = owner !== null && this.detections[owner.id]?.found === true;
        if (owner && here) {
          menu.addItem((item) =>
            item
              .setTitle(`Resume with ${owner.displayName}`)
              .setIcon('bot')
              .onClick(() => void this.resumeArchived(archived.sessionId, archived.provider)),
          );
        }
        if (!here) {
          menu.addItem((item) =>
            // One fact, one sentence: the same words the Notice path speaks (Flint, 2026-09-06).
            item.setTitle(missingProviderMessage(archived.provider)).setIcon('bot').setDisabled(true),
          );
        }
        for (const other of this.detectedRuntimes()) {
          if (other.id === archived.provider) continue;
          menu.addItem((item) =>
            item
              .setTitle(`Continue with ${other.displayName} from this transcript`)
              .setIcon('git-branch')
              .onClick(() => void this.continueWith(file, other.id)),
          );
        }
      }),
    );

    this.addSettingTab(new ChatSettingsTab(this.app, this));

    /* ONE VISIBLE ENTRY POINT: OBSIDIAN'S OWN RIBBON.
     *
     * The ribbon is Obsidian's place for a plugin entry, and since 0.17.2 it
     * is this plugin's only one (Tom, 2026-11-23): the icon that also sat in
     * the file explorer's tool-button row is gone, and a member reorders or
     * hides the robot in Settings, Appearance, Ribbon menu like any other
     * plugin's icon. It is not the only route: `open-chat` is a command, so
     * the palette and a hotkey always reach a conversation. Obsidian removes
     * the icon on unload. */
    const ribbon = this.addRibbonIcon('bot', INK_RIBBON_TOOLTIP, (evt) =>
      void this.openLauncherMenu({ x: evt.clientX, y: evt.clientY }));
    /* How many bots wait on the person (0.37.0, "2 need you"): a small count
       on the robot, so it shows from anywhere in Obsidian. */
    const paintRibbon = () => {
      const n = this.bots?.needsYou().length ?? 0;
      ribbon.toggleClass('aic-ribbon-need', n > 0);
      if (n > 0) ribbon.setAttr('data-need', String(n));
      else ribbon.removeAttribute('data-need');
      ribbon.setAttr('aria-label', n > 0 ? `${INK_RIBBON_TOOLTIP} · ${n} need${n === 1 ? 's' : ''} you` : INK_RIBBON_TOOLTIP);
    };
    this.registerEvent(this.bots.on('activity', paintRibbon));
    this.registerEvent(this.bots.on('changed', paintRibbon));

    // An in-place upgrade from a build that injected into the file tree
    // leaves its node behind, and its stylesheet is gone.
    this.app.workspace.onLayoutReady(() => {
      this.sweepRetiredLauncher();
      void this.startBots();
    });
  }

  override onunload(): void {
    // No call outlives AI Chat: the chats hang up as they close, and this catches any call or call window left.
    hangUpAll();
    CallIsland.sweep();
    // A runtime with a shared service process releases it here.
    for (const provider of availableProviders()) provider.dispose?.();
    this.sweepRetiredLauncher();
    this.subagents.clear();
    document.body.removeClass('aic-faces-outline', 'aic-faces-light', 'aic-faces-shadow');
  }

  /** The week's usage, all bots (0.38.0). */
  showUsage(): void {
    new UsageModal(this.app, () => this.usage.rows(), (id) => this.bots.byId(id)?.name ?? id).open();
  }

  /** Filled or outline faces and their light and shadow, everywhere at once (faces, tab icons, settings): one class on the body the styles read. */
  applyFaceLook(): void {
    const body = document.body, s = this.settings;
    body.toggleClass('aic-faces-outline', s.botFaceLook === 'outline');
    body.toggleClass('aic-faces-light', s.botFaceLight);
    body.toggleClass('aic-faces-shadow', s.botFaceShadow);
  }

  private sweepRetiredLauncher(): void {
    for (const el of Array.from(document.querySelectorAll(`.${RETIRED_LAUNCHER_CLASS}`))) el.remove();
  }

  /* ------------------------------------------------------------ runtimes */

  /**
   * The configured model for a runtime. The `model` setting predates the
   * seam and names a Claude model; every other runtime starts on its own
   * default until it has a setting of its own.
   */
  modelFor(provider: ProviderId): string {
    return provider === 'claude' ? this.settings.model : '';
  }

  /* ------------------------------------------------- the catalogue cache */

  private get catalogCachePath(): string {
    return `${this.app.vault.configDir}/plugins/${this.manifest.id}/model-catalog.json`;
  }

  private async loadCatalogCache(): Promise<void> {
    try {
      const adapter = this.app.vault.adapter;
      if (!(await adapter.exists(this.catalogCachePath))) return;
      this.catalogCache = parseCatalogCache(JSON.parse(await adapter.read(this.catalogCachePath)));
    } catch {
      // An unreadable cache is an absent cache: the menu waits for the session.
      this.catalogCache = {};
    }
  }

  /** A session reported its runtime's catalogue: keep it for the next pane. */
  async rememberCatalog(provider: ProviderId, models: ModelChoice[]): Promise<void> {
    if (!models.length) return;
    this.catalogCache = withCatalog(this.catalogCache, provider, models, new Date());
    try {
      await this.app.vault.adapter.write(this.catalogCachePath, JSON.stringify(this.catalogCache, null, 2));
    } catch {
      // The in-memory copy still serves this Obsidian run.
    }
  }

  /* ------------------------------------------------ remote control registry */

  private get remoteControlHeldPath(): string {
    return `${this.app.vault.configDir}/plugins/${this.manifest.id}/remote-control-held.json`;
  }

  private async loadRemoteControlHeld(): Promise<void> {
    try {
      const adapter = this.app.vault.adapter;
      if (!(await adapter.exists(this.remoteControlHeldPath))) return;
      const ids = parseHeldSessions(JSON.parse(await adapter.read(this.remoteControlHeldPath)));
      for (const id of ids) this.remoteControlHeld.add(id);
    } catch {
      // An unreadable registry is an empty one: no session reads as held that
      // isn't. A session an external terminal genuinely still has open just
      // cannot be brought back with the one-click path until the member does
      // it in the terminal themselves - the safe direction, over a phantom
      // hold that refuses a resume nothing is actually running any more.
    }
  }

  private async saveRemoteControlHeld(): Promise<void> {
    try {
      await this.app.vault.adapter.write(
        this.remoteControlHeldPath,
        JSON.stringify(Array.from(this.remoteControlHeld), null, 2),
      );
    } catch {
      // The in-memory registry still guards this Obsidian run.
    }
  }

  /** `ChatView.continueOnPhone` calls this right after painting the hand-off:
   * this id is now live in an external terminal and must refuse a second
   * writer until `releaseRemoteControlHold` says otherwise. */
  async holdForRemoteControl(sessionId: string): Promise<void> {
    this.remoteControlHeld.add(sessionId);
    await this.saveRemoteControlHeld();
  }

  /** `ChatView.bringItBack` calls this, and only there - the registry's one clear path. */
  async releaseRemoteControlHold(sessionId: string): Promise<void> {
    this.remoteControlHeld.delete(sessionId);
    await this.saveRemoteControlHeld();
  }

  /**
   * THE LIST A PANE CAN OFFER BEFORE ITS SESSION EXISTS. The runtime's own
   * pre-launch listing first (Codex answers from its service; Claude Code
   * has none and answers empty), then the last list that runtime reported
   * in an earlier session. Empty when neither exists, and the menu says so.
   */
  async preLaunchCatalog(provider: ProviderId): Promise<ModelChoice[]> {
    const runtime = providerFor(provider);
    let live: ModelChoice[] = [];
    try {
      live = runtime ? await runtime.models(this.vaultPath) : [];
    } catch {
      live = [];
    }
    if (live.length) {
      void this.rememberCatalog(provider, live);
      return live;
    }
    return catalogFor(this.catalogCache, provider) ?? [];
  }

  /** The configured executable path for a runtime; empty means search. */
  pathFor(provider: ProviderId): string {
    const value = this.settings[pathSettingKey(provider)];
    return typeof value === 'string' ? value : '';
  }

  /**
   * Offer a runtime's install: the vendor's line into a terminal pane or onto
   * the clipboard, and the vendor's page. The plugin installs nothing; see
   * provider/install.ts. The member presses Enter, then checks again.
   */
  async installRuntime(provider: ProviderId): Promise<void> {
    const runtime = providerFor(provider);
    if (!runtime) {
      new Notice(missingProviderMessage(provider));
      return;
    }
    await offerInstall(this.app, runtime, this.vaultPath);
  }

  /** One run without tools on the default engine (a drafted role): its answer, or an error to show. */
  async oneShot(system: string, prompt: string, model?: string): Promise<string> {
    const provider = this.settings.defaultProvider;
    const runtime = providerFor(provider);
    if (!runtime?.reflect) throw new Error(`${runtime?.displayName ?? 'The engine'} cannot draft here. Write the role yourself, or ask your lead.`);
    if (this.detections[provider]?.found === false) throw new Error(`${runtime.displayName} is not found on this computer.`);
    return runtime.reflect({ cliPath: this.pathFor(provider), cwd: this.vaultPath, detect: this.detectEnvironment(provider), model: model ?? (provider === 'claude' ? 'haiku' : this.modelFor(provider)), allowEnvApiKey: this.settings.allowEnvApiKey }, system, prompt);
  }

  /** Whether Claude Code is found on this computer, in words (the first-run check). */
  claudeStatus(): { found: boolean | null; line: string } {
    if (!Platform.isDesktopApp) return { found: false, line: 'Claude Code runs on a computer, not on phones and tablets.' };
    const d = this.detections.claude;
    if (!d) return { found: null, line: 'Looking for Claude Code…' };
    if (d.found) return { found: true, line: `Claude Code found${d.version ? `, version ${d.version}` : ''}. Your bots run on it.` };
    return { found: false, line: 'Claude Code is not found on this computer. Your bots need it (or your own API key in the settings). Install it, then sign in once in a terminal with claude.' };
  }

  private detectEnvironment(provider: ProviderId): DetectEnvironment {
    return {
      platform: Platform.isWin ? 'win32' : Platform.isMacOS ? 'darwin' : 'linux',
      home: this.homeDir,
      path: process.env.PATH ?? '',
      extra: splitExtraPath(this.settings.extraPath),
      configured: this.pathFor(provider),
    };
  }

  /** Run every runtime's detection and remember the answers. */
  async refreshDetections(): Promise<void> {
    /* Neither runtime can be found on mobile - both spawn a child process,
     * and mobile has no process to spawn - so every id reads honestly "not
     * found" without ever loading the Claude/Codex modules (see the note in
     * onload() and in registry.ts). Never a guess: this states a real fact
     * about the platform, the same way `Detection.signedIn: null` states a
     * real fact about what a desktop detection cannot know either. */
    if (!Platform.isDesktopApp) {
      for (const provider of availableProviders()) {
        this.detections[provider.id] = {
          found: false, path: null, version: null, signedIn: null,
          hint: `${provider.displayName} is a desktop app and is not available on phones and tablets.`,
        };
      }
      return;
    }
    await Promise.all(
      availableProviders().map(async (provider) => {
        try {
          this.detections[provider.id] = await provider.detect(this.detectEnvironment(provider.id));
        } catch (error) {
          this.detections[provider.id] = {
            found: false, path: null, version: null, signedIn: null,
            hint: error instanceof Error ? error.message : String(error),
          };
        }
      }),
    );
  }

  /** The runtimes detection actually found, Claude first. Never a guess. */
  detectedProviders(): Array<{ id: ProviderId; displayName: string; alpha: boolean }> {
    return availableProviders()
      .filter((p) => this.detections[p.id]?.found === true)
      .map((p) => ({ id: p.id, displayName: p.displayName, alpha: providerMaturity(p.id) === 'alpha' }));
  }

  private detectedRuntimes(): Provider[] {
    return availableProviders().filter((p) => this.detections[p.id]?.found === true);
  }

  /**
   * CONTINUE ON ANOTHER RUNTIME. The archived note's words become the first
   * message of a NEW session on the chosen runtime, and the new archive
   * records where it came from. Never labelled resume: full tool results,
   * thinking, approvals and the session id chain stay with the runtime that
   * had them (Axon, 2026-09-04).
   */
  private async continueWith(file: TFile, provider: ProviderId): Promise<void> {
    const source = await this.app.vault.read(file);
    const text = handoverText(source, file.basename);
    if (!text) {
      new Notice('This conversation note carries nothing to continue from.');
      return;
    }
    // A folder from before 0.22 is named by its folder; a conversation note since by its own path.
    const folder = file.name === 'conversation.md' ? (file.parent?.path ?? file.path) : file.path;
    await this.openChat(undefined, provider, { handover: text, continuedFrom: folder });
  }

  /** The session AND the runtime that had it: an id only resumes in its own provider. */
  private archivedSession(file: TFile): { sessionId: string; provider: string } | null {
    const cache = this.app.metadataCache.getFileCache(file);
    const frontmatter = cache?.frontmatter;
    if (!frontmatter || frontmatter.source !== 'icor-chat') return null;
    const sessionId = resumableSessionId(frontmatter.session_ids);
    if (!sessionId) return null;
    return { sessionId, provider: providerFromFrontmatter(frontmatter.provider) };
  }

  /* The launcher menu: start a conversation, or pick up one of the recent
   * ones. It takes a POINT rather than an event, so a caller without a cursor
   * (a keypress) can still place it; a menu that lands at 0,0 for keyboard
   * users is a menu that only works for a mouse.
   *
   * Obsidian's own Menu chrome, deliberately. The dropdown carries the plugin's
   * token block and its INKLINE declaration so a theme can skin it, and no
   * treatment of its own - a bespoke popover here would be a design decision
   * this file has no standing to make. */
  private async openLauncherMenu(at: { x: number; y: number }): Promise<void> {
    const menu = new Menu();
    const lead = this.bots.lead;
    if (lead) {
      menu.addItem((item) => item.setTitle(`Talk to ${lead.name}`).setIcon('star').setSection('bots').onClick(() => void this.openBot(lead.id)));
    }
    menu.addItem((item) => item.setTitle('Bots').setIcon('bot').setSection('bots').onClick(() => void this.revealBots()));
    /* One start entry per runtime detection found. With one runtime the entry
       keeps its old name; with two, each names its runtime, and the settings
       default is listed first. */
    const runtimes = this.detectedRuntimes();
    const ordered = [...runtimes].sort((a, b) => (a.id === this.settings.defaultProvider ? -1 : b.id === this.settings.defaultProvider ? 1 : 0));
    if (ordered.length === 0) {
      menu.addItem((item) =>
        item.setTitle('Start new session').setIcon('message-square-plus').onClick(() => void this.openChat()),
      );
    }
    for (const runtime of ordered) {
      menu.addItem((item) =>
        item
          .setTitle(ordered.length === 1 ? 'Start new session' : `Start new session with ${runtime.displayName}`)
          .setIcon('message-square-plus')
          .onClick(() => void this.openChat(undefined, runtime.id)),
      );
    }
    /* Every runtime the build knows and this machine lacks, as one row that
       OFFERS the install rather than a dead entry: clicking it hands the
       vendor's line to a terminal pane or the clipboard and opens the page.
       The plugin installs nothing; the member presses Enter. */
    for (const runtime of availableProviders()) {
      if (this.detections[runtime.id]?.found !== false) continue;
      menu.addItem((item) =>
        item
          .setTitle(`Install ${runtime.displayName}`)
          .setIcon('download')
          .setSection('install')
          .onClick(() => void this.installRuntime(runtime.id)),
      );
    }

    // Each detected runtime's own record; a protocol without a store offers nothing here.
    const recent: Array<{ runtime: Provider; sessionId: string; title: string; lastModified: number }> = [];
    for (const runtime of ordered) {
      const sessions = (await runtime.store?.list(this.vaultPath, RIBBON_SESSION_LIMIT)) ?? [];
      for (const s of sessions) recent.push({ runtime, sessionId: s.sessionId, title: s.title, lastModified: s.lastModified });
    }
    recent.sort((a, b) => b.lastModified - a.lastModified);
    for (const session of recent.slice(0, RIBBON_SESSION_LIMIT)) {
      const suffix = ordered.length > 1 ? `  ·  ${session.runtime.displayName}` : '';
      menu.addItem((item) =>
        item
          .setTitle(`${session.title}  ·  ${shortAge(Date.now() - session.lastModified)}${suffix}`)
          .setIcon('messages-square')
          .setSection('recent')
          .onClick(() => void this.openChat(session.sessionId, session.runtime.id)),
      );
    }

    const dom = (menu as unknown as { dom?: HTMLElement }).dom;
    if (dom) {
      dom.addClass(RIBBON_MENU_CLASS);
      dom.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    }
    menu.showAtPosition(at);
  }

  /** Open a subagent's transcript in its own tab. */
  async openSubagent(agentId: string): Promise<void> {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_SUBAGENT)) {
      const state = leaf.view.getState() as { agentId?: string };
      if (state.agentId === agentId) {
        await this.app.workspace.revealLeaf(leaf);
        return;
      }
    }
    const leaf = this.app.workspace.getLeaf('tab');
    await leaf.setViewState({ type: VIEW_TYPE_SUBAGENT, active: true, state: { agentId } });
    await this.app.workspace.revealLeaf(leaf);
  }


  /** What a rendered block can ask for, shared by both view types. */
  renderHostFor(): RenderHost {
    return { openFile: (path) => void this.openPath(path), openWebLink: (url) => void this.openWebLink(url) };
  }

  /** A web link from a chat reply, opened where the "Browser for web pages" setting says. */
  openWebLink(url: string): Promise<void> {
    return openWebLink(this.app, url, this.settings.webBrowser);
  }

  /** Opens the page of an artifact note (`type: artifact`) in the system browser: the note's folder plus its `entry`. */
  async openArtifact(): Promise<void> {
    const file = this.app.workspace.getActiveFile();
    const fm = file ? this.app.metadataCache.getFileCache(file)?.frontmatter : undefined;
    if (!file || fm?.type !== 'artifact') {
      new Notice('Open an artifact note first (a note with type: artifact).');
      return;
    }
    const entry = artifactEntryPath(file.path, fm.entry);
    if (!entry.ok) {
      new Notice(entry.reason);
      return;
    }
    if (!(await this.app.vault.adapter.exists(entry.path))) {
      new Notice(`The page ${entry.path} is not there.`);
      return;
    }
    if (!this.vaultPath) {
      new Notice('Open artifact needs the desktop app.');
      return;
    }
    await openPageInBrowser(`${this.vaultPath}/${entry.path}`);
  }

  async openPath(path: string): Promise<void> {
    const vault = this.vaultPath;
    const relative = path.startsWith(vault) ? path.slice(vault.length + 1) : path;
    const file = this.app.vault.getAbstractFileByPath(relative);
    if (file instanceof TFile) {
      await this.app.workspace.getLeaf(true).openFile(file);
      return;
    }
    this.revealPath(path);
  }

  revealPath(path: string): void {
    // Electron only; the plugin is desktop-only for exactly this class of reason.
    const shell = (window as unknown as {
      require?: (m: string) => { shell?: { showItemInFolder?: (p: string) => void } };
    }).require?.('electron')?.shell;
    if (shell?.showItemInFolder) shell.showItemInFolder(path);
    else new Notice(`Could not reveal ${path}`);
  }

  /** The chat view that is active, or the first open one. Null with none open. */
  /**
   * The chat pane a hand-off command acts on: the active one when it can be
   * handed over, else the ONE open pane that can. Two candidates and no
   * active one is ambiguous, and an ambiguous command does nothing rather
   * than guessing which conversation leaves the panel.
   */
  handoffCandidate(): ChatView | null {
    const active = this.app.workspace.getActiveViewOfType(ChatView);
    if (active) return active.handoffReason() === null ? active : null;
    const able: ChatView[] = [];
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
      if (leaf.view instanceof ChatView && leaf.view.handoffReason() === null) able.push(leaf.view);
    }
    return able.length === 1 ? able[0] ?? null : null;
  }

  activeChatView(): ChatView | null {
    const active = this.app.workspace.getActiveViewOfType(ChatView);
    if (active) return active;
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
      if (leaf.view instanceof ChatView) return leaf.view;
    }
    return null;
  }

  /**
   * `handoffCandidate`'s own shape, for "Continue on your phone": the active
   * pane when it is eligible right now, else the ONE open pane that is - two
   * eligible panes and no active one is ambiguous, same reasoning as the
   * terminal hand-off above.
   */
  remoteControlCandidate(): ChatView | null {
    const active = this.app.workspace.getActiveViewOfType(ChatView);
    if (active) return active.canContinueOnPhoneNow() ? active : null;
    const able: ChatView[] = [];
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
      if (leaf.view instanceof ChatView && leaf.view.canContinueOnPhoneNow()) able.push(leaf.view);
    }
    return able.length === 1 ? able[0] ?? null : null;
  }

  /** The same shape again, for "Bring it back": the active pane if it is the one handed off, else the one that is. */
  bringItBackCandidate(): ChatView | null {
    const active = this.app.workspace.getActiveViewOfType(ChatView);
    if (active) return active.isHandedOffToPhone() ? active : null;
    const able: ChatView[] = [];
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
      if (leaf.view instanceof ChatView && leaf.view.isHandedOffToPhone()) able.push(leaf.view);
    }
    return able.length === 1 ? able[0] ?? null : null;
  }

  /** The vault's absolute path: the working directory every session runs in. */
  get vaultPath(): string {
    const adapter = this.app.vault.adapter;
    return adapter instanceof FileSystemAdapter ? adapter.getBasePath() : '';
  }

  get homeDir(): string {
    // Off the desktop there is no Claude Code / Codex spawn path to resolve
    // a home directory for, and no Node runtime to ask - see the import note
    // at the top of this file.
    if (!Platform.isDesktopApp) return '';
    try {
      return (require('node:os') as typeof import('node:os')).homedir();
    } catch {
      return '';
    }
  }

  /** True when the vault already keeps conversations where 0.16 and older put them. */
  get legacyArchiveDetected(): boolean {
    return this.app.vault.getAbstractFileByPath(ARCHIVE_FOLDER_LEGACY) !== null;
  }

  /** The ICOR for Life vault's Databases room (`11 Databases`), or null in any other vault. */
  get databasesRoom(): string | null {
    return detectDatabasesRoom(this.app);
  }

  /** Where conversations are saved right now. */
  archiveFolder(): string {
    return archiveRoot(this.settings, this.legacyArchiveDetected, this.databasesRoom, detectAiFolder(this.app), this.databasesArchiveExists);
  }

  /** True when an ICOR for Life vault already saved conversations into `<Databases>/AI Sessions`. */
  private get databasesArchiveExists(): boolean {
    const databases = this.databasesRoom;
    return databases !== null && this.app.vault.getAbstractFileByPath(`${databases}/${ARCHIVE_SUBFOLDER_DATABASES}`) !== null;
  }

  defaultArchiveFolder(): string {
    return archiveRoot({ ...this.settings, archiveFolder: '' }, this.legacyArchiveDetected, this.databasesRoom, detectAiFolder(this.app), this.databasesArchiveExists);
  }

  /* THE CHAT OPENS IN THE RIGHT SIDEBAR, beside the planner tray - Tom,
     before his video: "a new ICOR chat session should open as a new tab in the
     right sidepanel, not in the center main area." The route itself (reveal an
     existing pane / resume into an unoccupied one / create on the right) is a
     pure function in view/leafRoute.ts, decided on the views' own facts, so
     pressing the robot twice reveals one pane instead of minting two. */
  /** Resume an archived session, saying so when its runtime no longer has it. */
  private async resumeArchived(sessionId: string, provider: string): Promise<void> {
    /* A STRING until the registry answers: the note names the runtime that
       had the session, and a note written on a runtime this build no longer
       carries must be refused in that runtime's name, never resumed on Claude. */
    const runtime = providerFor(provider);
    if (!runtime || this.detections[runtime.id]?.found !== true) {
      new Notice(missingProviderMessage(provider));
      return;
    }
    if (runtime.store && !(await runtime.store.exists(sessionId, this.vaultPath))) {
      new Notice(`${runtime.displayName} no longer has this session. Continue from the transcript instead.`);
      return;
    }
    await this.openChat(sessionId, runtime.id);
  }

  async openChat(
    resumeSessionId?: string,
    provider?: string,
    opts: { handover?: string; continuedFrom?: string } = {},
  ): Promise<void> {
    /* The runtime is checked HERE, before a leaf is minted: a pane that
       opens and then says its runtime is missing is a pane the user has to
       close. The id arrives as a string (a note, a manifest, a stored
       default can all name a runtime the build no longer carries) and is
       narrowed by the registry's answer, never by a cast. */
    const asked = provider ?? this.settings.defaultProvider;
    const runtime = providerFor(asked);
    if (!runtime) {
      new Notice(missingProviderMessage(asked));
      return;
    }
    const wanted: ProviderId = runtime.id;
    /* THE GUARD before any resume: an id a terminal pane holds is revealed
       there, never resumed here (two writers fork the session file). */
    if (resumeSessionId && wanted === 'claude' && terminalHoldsSession(this.app, resumeSessionId)) {
      const held = terminalLeafFor(this.app, resumeSessionId);
      if (held) await this.app.workspace.revealLeaf(held);
      new Notice('This session is open in a terminal pane');
      return;
    }
    const leaves = this.app.workspace
      .getLeavesOfType(VIEW_TYPE_CHAT)
      .map((leaf) => {
        const view = leaf.view;
        const facts =
          view instanceof ChatView
            ? { sessionId: view.heldSessionId, occupied: view.occupied }
            : { sessionId: null, occupied: true };
        return { leaf, facts };
      });
    const route = routeChatLeaf(leaves, resumeSessionId ?? null);

    let leaf: WorkspaceLeaf | null;
    if (route.kind === 'create-right') {
      /* A new TAB in the right sidedock (split: false). getRightLeaf is typed
         nullable; the fallback is the old centre tab rather than a swallowed
         click, because an open that silently does nothing is worse than one
         that lands in the wrong place. */
      leaf = this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf('split');
      /* The provider rides the state with the id: a stored session belongs to
         the runtime that minted it, and a fresh tab takes the settings default. */
      await leaf.setViewState({
        type: VIEW_TYPE_CHAT,
        active: true,
        state: resumeSessionId
          ? { resumeSessionId, provider: wanted }
          : { provider: wanted, ...opts },
      });
    } else {
      leaf = route.leaf;
    }
    /* Awaited twice over: revealLeaf's contract is that a deferred view is only
       fully loaded after it resolves, the next lines reach into that view, and
       reveal is also what EXPANDS a collapsed right sidebar - without it the
       open would land in a drawer nobody can see. */
    await this.app.workspace.revealLeaf(leaf);
    let view = leaf.view;
    /* A REUSED PANE TAKES THE RUNTIME IT WAS ASKED FOR. The runtime rode the
       view state only on a fresh leaf; a revealed empty pane kept its own, so
       "Start new session with Codex" landed on the empty Claude pane and
       stayed on Claude (Tom, 2026-09-06, with a screenshot). Adoption is the
       pane's own guarded path, and a pane that turned occupied between the
       route and the reveal refuses it, in which case a fresh leaf is minted
       after all: the click never lands on the wrong runtime. */
    if (view instanceof ChatView && needsAdoption(route.kind, resumeSessionId ?? null) && !view.adoptProvider(wanted)) {
      const fresh = this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf('split');
      await fresh.setViewState({
        type: VIEW_TYPE_CHAT,
        active: true,
        state: resumeSessionId ? { resumeSessionId, provider: wanted } : { provider: wanted, ...opts },
      });
      await this.app.workspace.revealLeaf(fresh);
      view = fresh.view;
      // A fresh leaf resumes through its own state, exactly like create-right.
      resumeSessionId = undefined;
    }
    if (view instanceof ChatView) {
      // A revealed pane that already holds the thread needs no resume; an
      // unoccupied pane being resumed into does.
      /* 'reveal' during a resume only ever returns a pane whose heldSessionId
         already IS this thread, so it needs no resume call - the other two
         routes do: resume() is what replays the archive and starts the
         session, on a fresh pane and a reused one alike. */
      if (resumeSessionId && route.kind !== 'reveal') await view.resume(resumeSessionId);
      view.focusComposer();
    }
  }

  /* ----------------------------------------------------------------- bots */

  /** Read the bots, and give a vault that has some its Bots tab beside Files. */
  private async startBots(): Promise<void> {
    await this.bots.start((ref) => this.registerEvent(ref));
    // Every bot's face as an icon, now and whenever a bot changes, so tabs asleep can show it too.
    const icons = () => {
      for (const bot of this.bots.bots) registerBotTabIcon(this.app, bot);
      paintSleepingTabs(this.app, VIEW_TYPE_CHAT, (id) => this.bots.byId(id));
    };
    icons();
    this.closeExtraBotTabs();
    this.registerEvent(this.bots.on('changed', icons));
    /* A vault with bots, or with a Bots folder waiting for its first one (an
       ICOR for Life vault ships `09 AI/Bots/`), gets the tab once. */
    const hasFolder = this.app.vault.getAbstractFileByPath(this.bots.root) !== null;
    if ((this.bots.bots.length || hasFolder) && this.app.workspace.getLeavesOfType(VIEW_TYPE_BOTS).length === 0) {
      await this.app.workspace.getLeftLeaf(false)?.setViewState({ type: VIEW_TYPE_BOTS, active: false });
    }
  }

  /** Voice was switched on or off: every bot chat shows or hides its call button. */
  refreshVoiceUi(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
      if (leaf.view instanceof ChatView) leaf.view.paintCallButton();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_BOT_DETAILS)) {
      if (leaf.view instanceof BotDetailsView) leaf.view.refresh();
    }
  }

  /** The Bots tab, in the left sidebar. */
  async revealBots(): Promise<void> {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_BOTS)[0] ?? null;
    if (!leaf) {
      leaf = this.app.workspace.getLeftLeaf(false);
      await leaf?.setViewState({ type: VIEW_TYPE_BOTS, active: true });
    }
    if (leaf) await this.app.workspace.revealLeaf(leaf);
  }

  /**
   * A BOT'S ONE CONVERSATION, as a tab in the main area: the tab that has it
   * is shown; otherwise a new tab resumes the session the bot holds on this
   * computer, or starts fresh and carries on from its notes.
   */
  async openBot(id: string, draft?: string): Promise<void> {
    /* Two clicks before the first tab exists would make two tabs: the second
       waits for the first and then finds its tab. */
    const pending = this.openingBots.get(id);
    if (pending) await pending.catch(() => undefined);
    const opening = this.openBotOnce(id, draft);
    this.openingBots.set(id, opening);
    try {
      await opening;
    } finally {
      if (this.openingBots.get(id) === opening) this.openingBots.delete(id);
    }
  }

  private readonly openingBots = new Map<string, Promise<void>>();

  /** The tabs that talk to a bot, asleep or loaded, in workspace order. */
  private botLeaves(id?: string): WorkspaceLeaf[] {
    return this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT).filter((leaf) => {
      const bot = leaf.view instanceof ChatView ? leaf.view.heldBotId : botIdOfViewState(leaf.getViewState(), VIEW_TYPE_CHAT);
      return id === undefined ? bot !== null : bot === id;
    });
  }

  /** A bot's tab with its chat loaded (a sleeping tab is woken), or null when it has none. */
  private async botView(id: string): Promise<{ leaf: WorkspaceLeaf; view: ChatView } | null> {
    for (const leaf of this.botLeaves(id)) {
      await leaf.loadIfDeferred();
      if (leaf.view instanceof ChatView && leaf.view.heldBotId === id) return { leaf, view: leaf.view };
    }
    return null;
  }

  /**
   * Tabs left over from builds that opened a bot twice: one tab per bot
   * stays (the busy one, else the active one, else a loaded one), the rest
   * close. A tab with a turn running is never closed.
   */
  private closeExtraBotTabs(): void {
    const leaves = this.botLeaves();
    const recent = this.app.workspace.getMostRecentLeaf();
    const tabs = leaves.map((leaf) => {
      const view = leaf.view instanceof ChatView ? leaf.view : null;
      return {
        bot: view?.heldBotId ?? botIdOfViewState(leaf.getViewState(), VIEW_TYPE_CHAT) ?? '',
        loaded: view !== null,
        active: leaf === recent,
        busy: view?.isBusy ?? false,
      };
    });
    for (const i of extraBotTabs(tabs)) leaves[i]?.detach();
  }

  private async openBotOnce(id: string, draft?: string): Promise<void> {
    const bot = this.bots.byId(id);
    if (!bot) {
      new Notice('That bot is no longer in the bots folder.');
      return;
    }
    const open = await this.botView(id);
    if (open) {
      await this.app.workspace.revealLeaf(open.leaf);
      this.app.workspace.setActiveLeaf(open.leaf, { focus: true });
      if (draft) open.view.draft(draft);
      else open.view.focusComposer();
      this.bots.markRead(id);
      return;
    }
    const held = this.bots.sessions[id];
    let resumeSessionId: string | null = null;
    let provider: ProviderId = this.settings.defaultProvider;
    const runtime = held ? providerFor(held.provider) : null;
    if (held && runtime && this.detections[runtime.id]?.found === true) {
      const exists = runtime.store ? await runtime.store.exists(held.sessionId, this.vaultPath) : false;
      if (exists && !terminalHoldsSession(this.app, held.sessionId)) {
        resumeSessionId = held.sessionId;
        provider = runtime.id;
      }
    }
    /* Where it opens is the member's choice (Settings, Conversations): a tab
       in the main window, or the right sidebar like a plain chat. */
    const leaf = this.settings.botsOpenIn === 'sidebar'
      ? (this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf('tab'))
      : this.app.workspace.getLeaf('tab');
    await leaf.setViewState({
      type: VIEW_TYPE_CHAT,
      active: true,
      state: resumeSessionId ? { bot: id, provider, resumeSessionId } : { bot: id, provider },
    });
    await this.app.workspace.revealLeaf(leaf);
    const view = leaf.view;
    if (view instanceof ChatView) {
      if (resumeSessionId) await view.resume(resumeSessionId);
      if (draft) view.draft(draft);
      else view.focusComposer();
    }
    this.bots.markRead(id);
  }

  /**
   * A NEW BOT GOES THROUGH THE LEAD (Tom, 2026-11-29): its chat opens with the
   * request typed in, and the lead asks its questions and makes the files.
   * A vault without a lead gets Holista first.
   */
  async newBotViaLead(section?: string | null): Promise<void> {
    let lead = this.bots.lead;
    if (!lead) {
      await this.bots.createLead();
      lead = this.bots.lead;
    }
    if (!lead) return;
    await this.openBot(lead.id, section ? `I'd like a new bot in my ${section} section: ` : "I'd like a new bot: ");
  }

  /** Holista, made in a vault that has no lead yet, and her chat opened. */
  async meetTheLead(): Promise<void> {
    const id = this.bots.lead?.id ?? (await this.bots.createLead());
    await this.openBot(id);
  }

  /**
   * A MENTION: the message goes into the bot's own chat, and its answer comes
   * back. The bot's tab is used when it is open; otherwise one is opened
   * without taking the focus from where the person is typing, and its one
   * conversation is resumed first.
   */
  /** Stop the turn a bot's chat is running (the Stop on an ask_bot card). */
  stopBot(id: string): void {
    for (const leaf of this.botLeaves(id)) {
      if (leaf.view instanceof ChatView) leaf.view.stopTurn();
    }
  }

  async relayToBot(id: string, message: string): Promise<string> {
    const bot = this.bots.byId(id);
    if (!bot) throw new Error('that bot is no longer in the bots folder');
    let view: ChatView | null = (await this.botView(id))?.view ?? null;
    if (!view) {
      const before = this.app.workspace.getMostRecentLeaf();
      const held = this.bots.sessions[id];
      const runtime = held ? providerFor(held.provider) : null;
      let resumeSessionId: string | null = null;
      let provider: ProviderId = this.settings.defaultProvider;
      if (held && runtime && this.detections[runtime.id]?.found === true && runtime.store
        && (await runtime.store.exists(held.sessionId, this.vaultPath)) && !terminalHoldsSession(this.app, held.sessionId)) {
        resumeSessionId = held.sessionId;
        provider = runtime.id;
      }
      const leaf = this.settings.botsOpenIn === 'sidebar'
        ? (this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf('tab'))
        : this.app.workspace.getLeaf('tab');
      await leaf.setViewState({
        type: VIEW_TYPE_CHAT,
        active: false,
        state: resumeSessionId ? { bot: id, provider, resumeSessionId } : { bot: id, provider },
      });
      if (before && before !== leaf) this.app.workspace.setActiveLeaf(before, { focus: true });
      if (leaf.view instanceof ChatView) {
        view = leaf.view;
        if (resumeSessionId) await view.resume(resumeSessionId);
      }
    }
    if (!view) throw new Error(`${bot.name}'s chat could not be opened`);
    return view.relay(message);
  }

  /** A bot's details, in the right sidebar. */
  async openBotDetails(id: string): Promise<void> {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_BOT_DETAILS)[0] ?? null;
    if (leaf?.view instanceof BotDetailsView) {
      leaf.view.showBot(id);
    } else {
      leaf = this.app.workspace.getRightLeaf(false);
      await leaf?.setViewState({ type: VIEW_TYPE_BOT_DETAILS, active: true, state: { bot: id } });
    }
    if (leaf) await this.app.workspace.revealLeaf(leaf);
  }

  /**
   * The suite-wide secrets contract's migration on load (0.13.0): a
   * plaintext provider key found in `data.json` or in the pre-release
   * local-storage record goes into Obsidian's keychain and the field is
   * blanked. Only when the keychain is the effective backend - never the
   * other way round, never into the env file on its own. `data.json` has
   * never carried a key in this plugin (`test/engine-secrets.test.mjs`
   * proves the shape), so the data.json half is the contract's guard and
   * the local-storage half is the one that can ever find something.
   * Nothing here names, logs or shows a value; `migratePlaintextKeys`
   * returns which providers moved and the cleaned record, nothing else.
   */
  private async migrateOwnKeyPlaintext(): Promise<void> {
    const store = secretStorageOf(this.app);
    if (!store) return;
    const settings = loadOwnKeySettings(this.app);
    if (effectiveBackend(settings.secretsBackend, store) !== 'secret-storage') return;
    try {
      const data = migratePlaintextKeys(await this.loadData(), store);
      if (data.cleaned) await this.saveData(data.cleaned);
      const local = migratePlaintextKeys(this.app.loadLocalStorage(OWN_KEY_STORAGE_KEY), store);
      if (local.cleaned) this.app.saveLocalStorage(OWN_KEY_STORAGE_KEY, local.cleaned);
    } catch {
      // A failed migration leaves the record as it was; the settings tab's
      // status lines will say where a key is, and the next load tries again.
    }
  }

  async loadSettings(): Promise<void> {
    // loadData returns untyped JSON; it is treated as a partial of our own
    // settings shape, and every missing field falls back to the default.
    this.settings = settingsFrom(await this.loadData());
    /* A stored Bypass default is HONOURED, and the silent rewrite that used to
       live here is gone.
     *
       It reset the stored mode back to Ask on every launch, on the reasoning
       that Bypass is a per-conversation choice. What it actually produced was a
       setting that could not be set: the user picked it, the tab saved it, and
       the next reload undid it with nothing on screen to say so. A default the
       product refuses to keep should not be offered as a default, and this one
       is worth offering - so it is kept. Ask is still what ships, still what
       `DEFAULT_SETTINGS` says, and still the recommendation in the tab. */
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.applyFaceLook();
    // A changed path or PATH entry changes what detection finds.
    void this.refreshDetections();
    /* The readout strip is repainted only on an event and on the one-second
       tick, and the tick runs ONLY while a turn is streaming. Without this a
       readout switched on from settings would not appear until the next
       message, which reads exactly like the switch not working. */
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
      const view = leaf.view;
      if (view instanceof ChatView) view.repaintFacts();
    }
  }

}
