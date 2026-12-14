import { compatible, VaultReview, reviewVault, interruptedReview } from './vault/compatibility';
import { invalidateSkills } from './vault/vaultContext';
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

import { BotPost } from './bots/post';
import { openInSystemBrowser } from './web/openers';
import { SessionsBoardView, VIEW_TYPE_SESSIONS_BOARD } from './view/SessionsBoardView';
import { nestedKey, parseKey, sessionName, uniqueName } from './bots/sessions';
import type { SessionKind } from './bots/sessions';
import { PlaceSessionModal, SortSessionsModal } from './view/PlaceSessionModal';
import { claim as claimIn, claimScope, kindLabel, placeNew, release as releaseClaim, routeMessage, sessionKind, teamOfParty, teamParty } from './bots/tree';
import type { Group, NestedSession } from './bots/sessions';
import { completionProblems, replyText, resolveTarget, sameParty, threadGist } from './bots/botMessages';
import type { Party } from './bots/botMessages';
import type { PostBox } from './bots/post';
import type { MessageBotOptions } from './provider/types';
import { inRoom, runGroupMember } from './bots/groupRunner';
import { deleteNeedsConfirm } from './bots/sessionList';
import type { SessionAction } from './bots/sessionList';
import { ConfirmModal } from './view/ConfirmModal';
import { SessionSwitcher } from './view/SessionSwitcher';
import { CallIsland } from './voice/island';
import { hangUpAll } from './voice/call';
import { botTabIconId, paintSleepingTabs, registerBotTabIcon, restoreBotTabIcons } from './bots/tabIcon';
import { botIdOfViewState, botOfKey, extraBotTabs } from './bots/tabs';
import { FileSystemAdapter, Menu, Notice, Platform, Plugin, TFile, normalizePath, requestUrl } from 'obsidian';
import { sessionStateOf, statusCounts } from './state/sessionState';
import { PhoneHost } from './phone/host';
import { PhoneClient } from './phone/client';
import { PAIR_ACTION, offerFromParams } from './phone/protocol';
import type { WorkspaceLeaf, WorkspaceParent } from 'obsidian';
import { keyLabel } from './view/stream/quotes';
import type { ComposerDraft } from './view/stream/quotes';
import { CommentController } from './comments/CommentController';
import { CommentThreads } from './comments/threads';
/* No Node module is imported at module scope on purpose (2026-09-06, mobile
 * hardening; 2.0.2): this file is the plugin's entry point, loaded on every
 * platform including Obsidian mobile, which has no Node runtime at all.
 * `onload()` loads them first thing on the computer (desktop/node.ts), and the
 * Claude Code and Codex runtimes after them (provider/registry.ts). */
import { loadNode, nodeModules, nodeOrNull } from './desktop/node';
import { UsageLog } from './usage/store';
import { ConnectorStore } from './connectors/store';
import { ApiKeyStore } from './keys/store';
import { updateGuard, type BreakingChange, type UpdateGuard } from './icor-kit';
import { isConversationNote, renderHiddenEmbeds } from './view/hiddenEmbeds';
import { LinearInbox, POLL_MS } from './linear/poller';
import { MacKeychain, nodeSecurityRunner } from './connectors/macKeychain';
import { LogoCache } from './connectors/logoCache';
import { UsageModal } from './usage/view';
import { BOT_SESSIONS_FILE, INK_PLUGIN_ATTR, INK_PLUGIN_NAME, VIEW_TYPE_BOTS, VIEW_TYPE_BOT_DETAILS, VIEW_TYPE_CHAT, VIEW_TYPE_GROUP, VIEW_TYPE_SUBAGENT } from './constants';
import { GroupView } from './view/GroupView';
import { BotRegistry } from './bots/registry';
import type { Bot } from './bots/format';
import { newBotName } from './bots/format';
import { VoiceService } from './voice/elevenlabs';
import { BotsView } from './view/BotsView';
import { BotDetailsView } from './view/BotDetailsView';
import { SubagentView } from './view/SubagentView';
import { SubagentBus } from './state/subagents';
import { botsNavItem } from './bots/navItem';
import { contextHost, navChanged as navChangedOf, nameSleepingTabs, type ContextPartHandle } from './icor-kit';
import { startSessionPart } from './view/SessionPart';
import type { NavItem } from './icor-kit';
import { BackgroundRegistry } from './state/background';
import { ReplyActionRegistry } from './view/actions';
import type { RenderHost } from './view/stream/StreamRenderer';

import { availableProviders, loadRuntimes, missingProviderMessage, providerFor, providerMaturity } from './provider/registry';
import { catalogFor, parseCatalogCache, settingsCatalog, withCatalog } from './model/catalogCache';
import type { CatalogCache } from './model/catalogCache';
import { needsAdoption } from './view/leafRoute';
import { providerFromFrontmatter, resumableSessionId } from './archive/resume';
import { plainAge, winOf } from './view/dom';
import { recentWithin } from './model/recentSessions';
import type { RecentRow } from './model/recentSessions';
import { ConnectAppModal } from './view/ConnectAppModal';
import type { ConnectStep } from './view/ConnectAppModal';
import { FIXED_REDIRECT_PORT, iconFromInitialize, needsRegisteredApp, serverAccess, signIn } from './connectors/oauth';
import type { ClientInfo, Http, RegisteredAppNeed, ServerAccess } from './connectors/oauth';
import type { Connector } from './connectors/connectors';
import { connectorSlug } from './connectors/connectors';
import { appName } from './connectors/toolApps';
import { fixedLoopbackRedirector, loopbackRedirector } from './connectors/loopback';
import { SessionHost } from './view/sessionHost';
import { ChatView } from './view/ChatView';
import { friendlyModelName } from './model/format';
import { routeChatLeaf } from './view/leafRoute';
import { terminalHoldsSession, terminalLeafFor } from './view/handoff';
import { ChatSettingsTab } from './settings/SettingsTab';
import { DEFAULT_SETTINGS, archiveRoot, pathSettingKey, settingsFrom } from './model/settings';
import { detectAiFolder, detectDatabasesRoom } from './vault/databases';
import { ARCHIVE_FOLDER_LEGACY, ARCHIVE_SUBFOLDER_DATABASES } from './constants';
import { offerConnectorSignIn, offerInstall, offerSignIn } from './provider/install';
import type { ChatSettings } from './model/settings';
import type { ModelChoice } from './model/types';
import type { AuthSource, DetectEnvironment, Detection, Provider, ProviderId } from './provider/types';
import { isProviderId } from './provider/types';
import { splitExtraPath } from './provider/extraPath';
import { openPageInBrowser, openWebLink } from './web/openers';
import { openArtifact } from './obsidian/bridge';
import { handoverText } from './archive/handover';
import { parseHeldSessions } from './remoteControl/held';
import { OWN_KEY_STORAGE_KEY, effectiveBackend, effectiveEngine, loadOwnKeySettings, migratePlaintextKeys, secretStorageOf } from './engine';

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
const INK_RIBBON_TOOLTIP = 'ICOR Agents';
const RIBBON_MENU_CLASS = 'aic-menu';

/** What AI Chat can do on this device, for other plugins (api.capabilities). */
export interface SuiteCapabilities {
  ready: boolean;
  seesPictures: boolean;
  engine: 'subscription' | 'own-key' | 'phone';
}

/** Where the Codex model last picked in the plugin is kept on this computer. */
const CODEX_MODEL_KEY = 'icor-chat-codex-model';

/** The breaking changes of Holista AI's updates, newest last (ICOR kit 1.12.3's update guard). None yet. */
export const BREAKING_CHANGES: BreakingChange[] = [];

export default class IcorChatPlugin extends Plugin {
  /** Context's Session part (test.23, ICOR-71). */
  sessionPart: ContextPartHandle | null = null;
  override settings: ChatSettings = { ...DEFAULT_SETTINGS };
  /**
   * THE SUITE'S DOOR IN (1.4.0, the ICOR for Life 3.0 suite contract): other
   * ICOR plugins, Focus and Canvases first, reach AI Chat here as
   * `app.plugins.plugins["icor-for-life-chat"].api`. They feature-detect each
   * method and hide their AI buttons when it is missing; AI Chat needs none
   * of them. openWith never sends: the person reads the prompt and presses
   * Send themselves.
   */
  readonly api = {
    version: '1.1',
    openWith: (opts: { bot?: string; prompt?: string; notes?: string[] }): Promise<boolean> => this.openWith(opts ?? {}),
    isReady: (): boolean => this.isReady(),
    /* 1.1 (the suite's consolidation, 2 Dec 2026): what ICOR Ink's "To text"
       needs, so it stops reaching into this plugin's own methods. */
    relay: (opts: { prompt: string; notes?: string[]; bot?: string }): Promise<string> => this.relayFromSuite(opts ?? { prompt: '' }),
    capabilities: (): SuiteCapabilities => this.capabilities(),
    /* 1.8.0-test.19 (ICOR-67): the Holista AI row and its bots in ICOR Interface's App navigation (bots/navItem.ts);
       1.8.0-test.22 (ICOR-72): each bot's own face and its sessions, the group rooms, opened in a new tab on ⌘-click. */
    navItem: (): NavItem | null => (this.bots ? this.navItemNow() : null),
  };
  /** The App navigation's item (kit 1.6.1): the bots with their faces and sessions, and the rooms. */
  private navItemNow(): NavItem {
    const bots = this.bots;
    return botsNavItem({
      bots: bots.bots,
      activity: (key) => bots.activity.get(key),
      open: (id) => { if (id) void this.openBot(id); },
      nestedOf: (bot) => bots.listedNestedOf(bot),
      groups: bots.groups,
      membersOf: (group) => bots.membersOf(group),
      touchedAt: (key) => bots.touchedAt(key),
      // The still face its tab wears (registered with the bots, bots/tabIcon.ts); a bot with a picture has none.
      faceIcon: (b) => { const bot = bots.byId(b.id); return bot ? botTabIconId(bot) : null; },
      faceSrc: (b) => {
        const bot = bots.byId(b.id);
        const file = bot?.avatar ? this.app.vault.getAbstractFileByPath(bot.avatar) : null;
        return file instanceof TFile ? this.app.vault.getResourcePath(file) : null;
      },
      openNested: (bot, id) => { void this.openNested(bot, id); },
      openGroup: (id) => { void this.openGroup(id); },
    });
  }

  /** A turn here failed because Claude Code is not signed in; cleared by the next good turn or Check again. */
  signInFailed = false;
  /** One bus per vault: a subagent transcript outlives the chip that opened it. */
  readonly subagents = new SubagentBus();
  /** Messages between bots (2.1.0): delivered without waiting, answered back, cards for the person. */
  readonly post = new BotPost(this);
  /** Chats at work with no tab showing them (1.8.0-test.7): closing a tab never stops a session. */
  readonly host = new SessionHost<ChatView>();
  /* WHAT RUNS IN THE BACKGROUND, per session (1.8.0-test.17, ICOR-57): the "Running" row's list, kept for the plugin's
     lifetime and written to the plugin's folder, so a reload brings it back (what the reload stopped, as stopped). */
  /** Comments on open notes, canvases and PDFs, sent to a chat (2.0.6-comments). */
  comments: CommentController | null = null;
  /** Comment threads on notes (2.2.0), kept in the plugin's own comment-threads.json; never in the note. */
  commentThreads: CommentThreads | null = null;
  /** Each session's unsent box (its words and quote rows), kept while no view shows it (2.0.6-comments). */
  readonly drafts = new Map<string, ComposerDraft>();
  readonly background = new BackgroundRegistry(`${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, {
    read: async () => {
      const file = this.backgroundFile;
      return (await this.app.vault.adapter.exists(file)) ? this.app.vault.adapter.read(file) : null;
    },
    write: (text) => this.app.vault.adapter.write(this.backgroundFile, text),
    writeSync: (text) => {
      const node = nodeOrNull();
      if (!node) throw new Error('no sync write here');
      const { fs, path } = node;
      fs.writeFileSync(path.join(this.vaultPath, this.backgroundFile), text);
    },
    later: (fn, ms) => {
      const t = window.setTimeout(fn, ms);
      return () => window.clearTimeout(t);
    },
  });

  private get backgroundFile(): string {
    return normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/background-work.json`);
  }
  /** The plugin is going: a view that closes now ends its session instead of being parked. */
  unloading = false;

  override unload(): void {
    // Written as it stands before the chats close: what runs now was stopped by this reload, and says so after it.
    this.background.freeze();
    this.unloading = true;
    this.host.releaseAll();
    super.unload();
  }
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
  /** Each runtime's recent sessions as its list answered last (1.8.0-test.33): the launcher menu shows these when a list is slow. */
  private recentSessions = new Map<string, RecentRow[]>();
  /** The list asked for and not answered yet, per runtime: a hover and the menu share it (1.8.0-test.33). */
  private recentLoads = new Map<string, Promise<RecentRow[]>>();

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
   * model can be chosen before the first message of a new session (feedback,
   * 2026-09-06). Measured data only: written when a session's own catalogue
   * call answers, never seeded. Its own file rather than a setting, because a
   * setting is something the user chose and this is something the runtime
   * said. See model/catalogCache.ts. */
  private catalogCache: CatalogCache = {};

  /* THE LAST COMMAND LIST EACH RUNTIME REPORTED (its built-in commands and
   * skills), beside data.json, so "/" lists them before a new tab's session
   * has said anything (feedback, 2026-11-29: "/ lists nothing"). Measured only:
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
  /** The person's API keys for the bots (Settings → Keys, 1.8.0-test.34, ICOR-81). */
  keys!: ApiKeyStore;
  /** Connector logos, fetched once from each service's own address (src/connectors/logos.ts). */
  logos!: LogoCache;
  /** Each Linear-connected bot's own Linear inbox, checked about once a minute (1.8.0-test.14, ICOR-40). */
  linearInbox!: LinearInbox;

  /* VOICE CALLS (src/voice/): the ElevenLabs key, agent and voices. Off
     until switched on in the settings. Set in onload. */
  voice!: VoiceService;
  /** The phone window (1.1.0): on a computer, what serves its bots to a paired phone; null on a phone. */
  phoneHost: PhoneHost | null = null;
  /** The phone window on a phone or tablet: the paired computer; null on a computer. */
  phoneClient: PhoneClient | null = null;
  /** The ICOR kit's update guard (kit 1.12.3): a breaking update waits for the person's OK. */
  guard!: UpdateGuard;

  /** The comment threads (2.2.0), read from comment-threads.json beside the plugin; every change is written back. */
  private async loadCommentThreads(): Promise<CommentThreads> {
    const path = normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/comment-threads.json`);
    const adapter = this.app.vault.adapter;
    let saved: unknown = null;
    try {
      if (await adapter.exists(path)) saved = JSON.parse(await adapter.read(path));
    } catch {
      saved = null;
    }
    // Writes go one after another, the last one winning: a burst of changes never interleaves.
    let chain: Promise<void> = Promise.resolve();
    return new CommentThreads(saved, (data) => {
      const json = JSON.stringify(data, null, 2);
      chain = chain.then(() => adapter.write(path, json)).catch(() => undefined);
    });
  }

  override async onload(): Promise<void> {
    const changed = (f: { path: string }, old?: string) => {
      if (/skills\//i.test(f.path + (old ?? ''))) invalidateSkills(this.app.vault.adapter);
    };
    this.registerEvent(this.app.vault.on('modify', changed));
    this.registerEvent(this.app.vault.on('create', changed));
    this.registerEvent(this.app.vault.on('delete', changed));
    this.registerEvent(this.app.vault.on('rename', changed));
    /* THE UPDATE GUARD (ICOR kit 1.12.3, 1.8.0-test.34): before anything reads or writes, it reads the last version
       that ran. A breaking update waits for the person's OK, with a backup first; no change is listed yet. */
    this.guard = updateGuard(this, { changes: BREAKING_CHANGES, views: [VIEW_TYPE_CHAT, VIEW_TYPE_GROUP, VIEW_TYPE_BOTS, VIEW_TYPE_BOT_DETAILS] });
    await this.guard.check();
    this.addCommand({ id: 'review-folder', name: 'Review folder compatibility', callback: () => { new VaultReview(this.app).open(); } });
    this.app.workspace.onLayoutReady(() => {
      const adapter = this.app.vault.adapter;
      void adapter.exists('_System/schema.json').then(async (installed) => {
        if (!installed) return;
        const plan = await reviewVault(adapter);
        if (plan.changes.length || plan.issues.length || await interruptedReview(adapter)) {
          const note = new Notice('ICOR Agents · Folder review available. Chat remains available.', 10000);
          note.noticeEl.createEl('button', { text: 'Review' }).onclick = () => { note.hide(); new VaultReview(this.app).open(); };
        }
      });
    });
    /* Node's modules and the two runtimes (Claude Code, Codex), on the computer only, before anything reaches for
       them; on a phone or tablet both answer with nothing and the own-key engine is what there is (2.0.2). */
    if (await loadNode()) await loadRuntimes();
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
    if (Platform.isDesktopApp && nodeOrNull()) {
      // Each runtime prepares the host once, before anything can launch a
      // query (the Claude provider installs the renderer AbortSignal shim here).
      for (const provider of availableProviders()) provider.install?.();
    }
    void this.refreshDetections();

    // A connector's key in Obsidian's keychain, the Mac Keychain, or both (1.8.0-test.13, ICOR-34).
    this.connectors = new ConnectorStore(this.app, normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/connectors.json`), new MacKeychain(nodeSecurityRunner(Platform.isMacOS, Platform.isDesktopApp)));
    // The person's API keys (1.8.0-test.34, ICOR-81): keys.json beside connectors.json, the keys in Obsidian's keychain.
    this.keys = new ApiKeyStore(this.app, normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/keys.json`));
    void this.keys.load();
    void this.connectors.load().then(() => {
      // The connectors' keys are hidden by value too, wherever they would show.
      this.keys.alsoHide(() => this.connectors.all.map((c) => ({ value: this.connectors.keyForInbox(c.name) ?? '', label: `the key for ${c.name}` })));
      return this.refreshSignIns();
    });
    this.registerEvent(this.connectors.on('changed', () => this.keys.refreshMask()));
    // A key added, changed or taken from a bot: open chats take it when idle.
    this.registerEvent(this.keys.on('changed', () => this.pushKeysToChats()));
    /* A conversation note in reading view shows files from hidden folders (`.work/`) as the chat does (1.8.0-test.34,
       ICOR-84): only in notes of `type: conversation`, every other note is left as Obsidian draws it. */
    this.registerMarkdownPostProcessor((el, ctx) => {
      if (isConversationNote(ctx.frontmatter)) renderHiddenEmbeds(el, this.app, ctx.sourcePath, { chat: false });
    });
    // A signed-in app's access is renewed before it runs out (1.8.0-test.7).
    this.registerInterval(window.setInterval(() => void this.refreshSignIns(), 10 * 60_000));
    this.logos = new LogoCache(this.app, normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/connector-logos.json`));
    this.usage = new UsageLog(this.app, normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/usage.jsonl`));
    await this.background.load();
    this.bots = new BotRegistry(this.app, normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/${BOT_SESSIONS_FILE}`), () => this.archiveFolder());
    this.linearInbox = this.makeLinearInbox();
    this.voice = new VoiceService(this.app, normalizePath(`${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/voice.json`));
    await this.voice.load();
    this.commentThreads = await this.loadCommentThreads();
    this.setUpPhoneWindow();
    this.registerView(VIEW_TYPE_CHAT, (leaf) => new ChatView(leaf, this));
    this.registerView(VIEW_TYPE_SUBAGENT, (leaf) => new SubagentView(leaf, this));
    this.registerView(VIEW_TYPE_GROUP, (leaf) => new GroupView(leaf, this));
    this.registerView(VIEW_TYPE_BOTS, (leaf) => new BotsView(leaf, this));
    this.registerView(VIEW_TYPE_BOT_DETAILS, (leaf) => new BotDetailsView(leaf, this));
    this.registerView(VIEW_TYPE_SESSIONS_BOARD, (leaf) => new SessionsBoardView(leaf, this));
    // test.23 (ICOR-71): Context in the right sidebar. Holista AI hosts it only when no other ICOR plugin does, and adds
    // its Session part (the bot details, beside the bot's chat); the old Bot details tab closes once the part is there
    contextHost(this);
    this.sessionPart = startSessionPart(this);

    this.addCommand({ id: 'open-bots', name: 'Open bots', callback: () => void this.revealBots() });
    // Every session of every bot, what it does and what it promised (2.1.0).
    this.addCommand({ id: 'open-sessions-board', name: 'Open the sessions board', callback: () => void this.revealBoard() });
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
    /* SWITCH SESSION (1.8.0-test.24, ICOR-73): the header's switcher from the keyboard, for the bot's chat in front (or
       the chat tab used last). No default key. */
    this.addCommand({
      id: 'switch-session',
      name: 'Switch session',
      checkCallback: (checking) => {
        const view = [this.activeChatView(), ...this.chatViews()].find((v) => v?.heldBotId) ?? null;
        if (!view) return false;
        if (!checking) view.openSessionSwitcher();
        return true;
      },
    });
    /* STOP ALL BOTS (1.8.0-test.18, plan §5): every chat at work stops its turn, in a tab or in the background. No
       default key; the person may give it one in Obsidian's hotkeys. */
    this.addCommand({
      id: 'stop-all-bots',
      name: 'Stop all bots',
      checkCallback: (checking) => {
        const busy = this.chatViews().filter((v) => v.isBusy);
        if (!busy.length) return false;
        if (!checking) {
          for (const v of busy) v.stopTurn();
          new Notice(busy.length === 1 ? 'Stopped 1 bot.' : `Stopped ${busy.length} bots.`);
        }
        return true;
      },
    });
    this.addCommand({ id: 'open-artifact', name: 'Open artifact', callback: () => void this.openArtifact() });
    this.addCommand({ id: 'show-usage', name: 'Show usage this week', callback: () => this.showUsage() });
    /* NO DIALOG FIRST (1.8.0-test.27, ICOR-77): the form went; a blank bot is made at once and named in its chat's head. */
    this.addCommand({ id: 'new-blank-bot', name: 'New blank bot', callback: () => void this.newBot() });
    this.addCommand({
      id: 'new-group',
      name: 'New Agent Team',
      callback: () => void this.newGroup([this.activeChatView(), ...this.chatViews()].find((v) => v?.bot)?.bot?.id ?? null),
    });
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

    /* QUOTE THE SELECTED WORDS (1.8.0-test.11): words selected in a bot's answer go to the top of the message box as
       a quote. A command with no default key (the directory's rule: a default can clash with a key the person or
       another plugin already uses); the person sets one in Obsidian's Hotkeys, and the bar's tooltip then names it.
       Offered only while words in an answer are selected. */
    this.addCommand({
      id: 'quote-selection',
      name: 'Quote and reply to the selected words',
      checkCallback: (checking) => {
        const view = this.quotableChat();
        if (!view) return false;
        if (!checking) view.quoteSelection();
        return true;
      },
    });

    /* COMMENT ON THE SELECTION (2.0.6-comments): words in a note, cards on a canvas or words in a PDF, sent to a chat
       with their place. A command with no default key, an item in the editor's menu, and a button by the selection. */
    this.comments = new CommentController(this);
    this.comments.register();

    /* THE HAND-OFF TO THE TERMINAL (contract: icor-terminal/docs/handoff.md).
       Enabled only when the active chat can be handed over; the reason it
       cannot is on the header action's own label. Renamed 2026-09-07 (feedback):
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
       (feedback, 2026-09-07, sidebar fix step 2): a sidebar hides the header icon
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
     * is this plugin's only one (feedback, 2026-11-23): the icon that also sat in
     * the file explorer's tool-button row is gone, and a member reorders or
     * hides the robot in Settings, Appearance, Ribbon menu like any other
     * plugin's icon. It is not the only route: `open-chat` is a command, so
     * the palette and a hotkey always reach a conversation. Obsidian removes
     * the icon on unload. */
    const ribbon = this.addRibbonIcon('bot', INK_RIBBON_TOOLTIP, (evt) =>
      void this.openLauncherMenu({ x: evt.clientX, y: evt.clientY }));
    /* 1.8.0-test.33: a pointer on its way to the robot asks for the recent sessions, so a slow list (Codex) has
       answered by the click and the menu shows it fresh. One question per runtime at a time; the answers only land in the cache. */
    this.registerDomEvent(ribbon, 'pointerenter', () => this.warmRecentSessions());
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
    /* The App navigation's bot rows follow (1.8.0-test.19, the nav contract): one event per change, after the paint. */
    const navChanged = () => navChangedOf(this.app, this.manifest.id);
    this.registerEvent(this.bots.on('activity', navChanged));
    this.registerEvent(this.bots.on('changed', navChanged));
    // 1.8.0-test.22: a new message in a session's notes reorders the navigation's sessions (the newest first).
    this.registerEvent(this.bots.on('touched', navChanged));
    /* THE STATUS BAR COUNT (1.8.0-test.18, plan §5): "1 needs you · 2 working", across every bot, nested session and
       group; nothing when nothing waits or works. A click opens the Bots tab. Desktop only (a phone has no status bar). */
    if (Platform.isDesktopApp) {
      const status = this.addStatusBarItem();
      status.addClass('aic-status-count', 'mod-clickable');
      status.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
      status.addEventListener('click', () => void this.revealBots());
      const paintStatus = () => {
        const states = [...(this.bots?.activity.values() ?? [])].map((a) => sessionStateOf(a));
        const { text, need } = statusCounts(states);
        status.setText(text);
        status.toggleClass('is-need', need > 0);
        status.toggleClass('is-empty', !text);
        status.setAttr('aria-label', text ? `${text}. Open the bots.` : '');
      };
      this.registerEvent(this.bots.on('activity', paintStatus));
      this.registerEvent(this.bots.on('changed', paintStatus));
      paintStatus();
    }

    // An in-place upgrade from a build that injected into the file tree
    // leaves its node behind, and its stylesheet is gone.
    this.app.workspace.onLayoutReady(() => {
      this.sweepRetiredLauncher();
      void this.bringPanesOutOfDrawers().then(() => this.startBots()).then(() => this.startLinearInbox()).then(() => this.startPromiseWatch());
    });
  }

  /**
   * THE PROMISE WATCH (2.1.0): sessions that owe something carry on after a reload (once the bots and their records
   * are read), and once a minute what went quiet is nudged, what stays quiet is shown to the person, and long jobs are
   * flagged. On a computer only: a phone runs no sessions of its own.
   */
  private startPromiseWatch(): void {
    if (!Platform.isDesktopApp) return;
    this.registerInterval(window.setTimeout(() => void this.post.resumeAfterLoad(), 30_000));
    this.registerInterval(window.setInterval(() => void this.post.tick(), 60_000));
  }

  /**
   * ON A PHONE, A CHAT OR A BOT'S DETAILS SAVED IN A SIDEBAR MOVES TO A TAB.
   * paneLeaf and botLeaf open new ones full screen there, but a layout saved
   * by an earlier build (or synced from a computer) still holds chats in the
   * right drawer, and revealing one would bring the drawer and its strip of
   * note back. Each is moved once, at layout-ready, before anything has run
   * in it: its view state goes to a new main tab and the drawer leaf closes
   * first, so no session ever has two panes. The Bots tab stays in the left
   * drawer: it is a navigator, like Files.
   */
  private async bringPanesOutOfDrawers(): Promise<void> {
    if (!Platform.isPhone) return;
    const ws = this.app.workspace;
    for (const type of [VIEW_TYPE_CHAT, VIEW_TYPE_BOT_DETAILS]) {
      for (const leaf of ws.getLeavesOfType(type)) {
        if (leaf.getRoot() === ws.rootSplit) continue;
        const state = leaf.getViewState();
        leaf.detach();
        await ws.getLeaf('tab').setViewState({ ...state, active: false });
      }
    }
  }

  override onunload(): void {
    SessionSwitcher.closeAny();
    for (const trash of [...this.pendingTrash]) void trash();
    this.background.freeze();
    this.unloading = true;
    this.host.releaseAll();
    void this.phoneHost?.stop();
    // No call outlives AI Chat: the chats hang up as they close, and this catches any call or call window left.
    hangUpAll();
    CallIsland.sweep();
    // A runtime with a shared service process releases it here.
    for (const provider of availableProviders()) provider.dispose?.();
    this.sweepRetiredLauncher();
    this.subagents.clear();
    document.body.removeClass('aic-faces-outline', 'aic-faces-light', 'aic-faces-shadow');
  }

  /* ------------------------------------------------------- connected apps */

  /** HTTP for the sign-in, through Obsidian (no browser CORS in the way). */
  private readonly oauthHttp: Http = async (req) => {
    const r = await requestUrl({ url: req.url, method: req.method, ...(req.headers ? { headers: req.headers } : {}), ...(req.body !== undefined ? { body: req.body } : {}), throw: false });
    let text = '';
    try {
      text = r.text;
    } catch {
      text = '';
    }
    return { status: r.status, headers: r.headers, text };
  };

  /** "Connect an app", from a chat's button or its + menu (1.8.0-test.7). */
  openConnectApp(start?: { name: string; url: string; connector?: Connector }): void {
    const connector = start?.connector;
    new ConnectAppModal(
      this.app,
      (name, url, onStep, client) => this.connectApp(name, url, onStep, { client, ...(connector ? { connector } : {}) }),
      (url) => this.connectors.all.some((c) => c.url === url && c.auth === 'oauth'),
      (url) => this.openInBrowser(url),
      start ? { name: start.name, url: start.url } : undefined,
    ).open();
  }

  /**
   * An address in the person's own browser (a sign-in, Slack's "Create an app"). 2.2.1 (Tom, 11 Dec 2026: "all those auth
   * requests open in obsidian native browser rather than in chrome where I have the proper logins"): `window.open` went
   * to Obsidian's Web viewer, where the person is signed in to nothing and an app's browser extension is missing; it is
   * the system's default browser now, always, whatever the "Browser for web pages" setting says. The last sign-in
   * address is kept for the card's "Copy link".
   */
  openInBrowser(url: string): void {
    this.lastSignInUrl = url;
    openInSystemBrowser(url);
  }

  /** The address the last sign-in opened, for "Copy link" (2.2.1). */
  lastSignInUrl: string | null = null;

  /**
   * Sign in to an app's MCP server and add it (connectors/oauth.ts): for every bot, or as `connector` says (a bot's own,
   * from add_connector). The tokens, and an app the person registered (`client`), go into the keychain only.
   * Returns null when it is connected, a problem in words, or what the person needs to register an app of their own
   * (2.0.2: Slack and the other apps with no dynamic client registration).
   */
  async connectApp(
    name: string,
    url: string,
    onStep: (step: ConnectStep) => void,
    opts: { client?: ClientInfo | null; connector?: Partial<Connector> & { name: string } } = {},
  ): Promise<string | RegisteredAppNeed | null> {
    if (!Platform.isDesktopApp) return 'Signing in to an app works on a computer. Connect it there; your phone uses the same chats.';
    try {
      const grant = await signIn({
        http: this.oauthHttp,
        serverUrl: url,
        serverName: name,
        client: opts.client ?? null,
        clientFor: (authServer) => this.connectors.clientFor(authServer),
        redirectorFor: (kind) => (kind === 'fixed' ? fixedLoopbackRedirector({ port: FIXED_REDIRECT_PORT }) : loopbackRedirector()),
        openBrowser: (address) => this.openInBrowser(address),
        onStep,
      });
      // An app the person registered is kept for the next sign-in there (another bot's, or after a sign-out).
      if (grant.via === 'given') this.connectors.keepClient(grant.clientKey, grant.client);
      onStep('icon');
      const icon = await this.serverIcon(url, grant.tokens.access_token);
      let unique = opts.connector?.name ?? name;
      if (!opts.connector) {
        const taken = this.connectors.all.filter((c) => c.url !== url).map((c) => c.name);
        for (let n = 2; taken.includes(unique); n += 1) unique = `${name} ${n}`;
      }
      const problem = await this.connectors.addSignedIn({ addedAt: Date.now(), ...opts.connector, name: unique, kind: 'http', url, key: { place: 'bearer' }, auth: 'oauth', ...(icon ? { icon } : {}) }, grant);
      if (problem) return problem;
      await this.pushConnectorsToChats();
      return null;
    } catch (error) {
      const need = needsRegisteredApp(error);
      if (need) return need;
      const message = error instanceof Error ? error.message : String(error);
      // The app kept from before no longer works (deleted, a new Client ID): offer the card again instead of a dead end.
      if (!opts.client) {
        const again = await this.keptAppFailed(url, name).catch(() => null);
        if (again) return { ...again, problem: message.replace(/[.\s]+$/, '') };
      }
      return message;
    }
  }

  /** The card's need when this server signs in only with an app the person registered and one is kept for it (2.0.2). */
  private async keptAppFailed(url: string, name: string): Promise<RegisteredAppNeed | null> {
    const access = await serverAccess(this.oauthHttp, url, name, () => null);
    if (access.kind !== 'sign-in' || !access.need) return null;
    return this.connectors.clientFor(access.need.authServer) ? access.need : null;
  }

  /** Whether a server added without a key asks for a sign-in, and how (add_connector, 2.0.2). */
  async serverAccess(url: string, name: string): Promise<ServerAccess> {
    if (!Platform.isDesktopApp) return { kind: 'plain' };
    return serverAccess(this.oauthHttp, url, name, (authServer) => this.connectors.clientFor(authServer));
  }

  /** The server's own icon from its answer to initialize: a data URL as it is, an https icon on its own site fetched once now. */
  private async serverIcon(url: string, token: string): Promise<string | null> {
    try {
      const res = await this.oauthHttp({
        url, method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ICOR Agents', version: this.manifest.version } } }),
      });
      const src = iconFromInitialize(res.text);
      if (!src) return null;
      if (src.startsWith('data:image/')) return src;
      if (new URL(src).hostname !== new URL(url).hostname) return null;
      const img = await requestUrl({ url: src, method: 'GET', throw: false });
      const type = (img.headers['content-type'] ?? '').split(';')[0]!.trim();
      if (img.status !== 200 || !/^image\//.test(type) || img.arrayBuffer.byteLength > 200_000) return null;
      const bytes = new Uint8Array(img.arrayBuffer);
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      return `data:${type};base64,${btoa(bin)}`;
    } catch {
      return null;
    }
  }

  /** Every chat view there is: the ones in tabs and the ones at work in the background (1.8.0-test.18). */
  chatViews(): ChatView[] {
    const views = new Set<ChatView>();
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) if (leaf.view instanceof ChatView) views.add(leaf.view);
    for (const key of this.host.keys()) {
      const v = this.host.peek(key);
      if (v) views.add(v);
    }
    return [...views];
  }

  /** Every running chat takes the connectors as they are now (Claude Code at once; Codex from its next chat). */
  async pushConnectorsToChats(): Promise<void> {
    for (const v of this.chatViews()) await v.refreshConnectors();
  }

  /** A key added, changed or taken from a bot: each open chat takes it into its process when it is idle (ICOR-81). */
  pushKeysToChats(): void {
    for (const v of this.chatViews()) v.refreshKeys();
  }

  private async refreshSignIns(): Promise<void> {
    if (!this.connectors.all.some((c) => c.auth === 'oauth')) return;
    const { failed, renewed } = await this.connectors.refreshSignIns(this.oauthHttp);
    if (failed.length) new Notice(`Sign in to ${failed.join(', ')} again: the access ran out (Connect an app, in a chat's + menu).`);
    if (renewed) await this.pushConnectorsToChats();
  }

  /** The week's usage, all bots (0.38.0). */
  showUsage(): void {
    const limits = (): { dailyUsd: number; monthlyUsd: number } => {
      const s = loadOwnKeySettings(this.app);
      return { dailyUsd: s.dailyLimitUsd, monthlyUsd: s.monthlyLimitUsd };
    };
    new UsageModal(this.app, () => this.usage.rows(), (id) => this.bots.byId(id)?.name ?? id, limits).open();
  }

  /** Filled or outline faces and their light and shadow, everywhere at once (faces, tab icons, settings): one class on the body the styles read. */
  applyFaceLook(): void {
    const body = document.body, s = this.settings;
    body.toggleClass('aic-faces-outline', s.botFaceLook === 'outline');
    body.toggleClass('aic-faces-light', s.botFaceLight);
    body.toggleClass('aic-faces-shadow', s.botFaceShadow);
    // Simple mode hides the working steps by a class, so switching back shows every one of them, live and replayed (1.8.0-test.7).
    body.toggleClass('aic-simple', s.simpleMode === true);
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
    if (provider === 'claude') return this.settings.model;
    /* A NEW CODEX SESSION STARTS ON A MODEL THE PERSON'S PLAN HAS (1.8.0-test.4): the one last picked in the plugin,
       else the first of the list Codex itself reported (model-catalog.json), never Codex's own default from its config
       file, which may not be on the plan (gpt-6.1-sol was not, on ChatGPT). */
    const picked = this.app.loadLocalStorage(CODEX_MODEL_KEY) as unknown;
    const listed = catalogFor(this.catalogCache, 'codex') ?? [];
    if (typeof picked === 'string' && picked && (listed.length === 0 || listed.some((m) => m.value === picked))) return picked;
    return listed[0]?.value ?? '';
  }

  /** The model a new session on this app starts on, in words ("GPT-6-Luna", "Opus 5.5"); null when it is the app's own default. */
  modelNameFor(provider: ProviderId): string | null {
    const id = this.modelFor(provider);
    if (!id || id === 'default') return null;
    return this.modelLabel(provider, id);
  }

  /** A model id in words, from the app's own list when it has it. */
  modelLabel(provider: ProviderId, id: string): string {
    const row = catalogFor(this.catalogCache, provider)?.find((m) => m.value === id);
    return row?.displayName ?? friendlyModelName(id);
  }

  /** The person picked a model in a Codex chat: new Codex sessions start on it. */
  rememberModel(provider: ProviderId, model: string): void {
    if (provider === 'codex' && model) this.app.saveLocalStorage(CODEX_MODEL_KEY, model);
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

  /** What the settings tab's Model dropdown offers: live, else the last list on disk. */
  get settingsModelCatalog(): ModelChoice[] {
    return settingsCatalog(this.modelCatalog, this.catalogCache);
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

  /** Put `claude` in front of the member to sign in (the first-run setup). The plugin never sees the sign-in. */
  async signInRuntime(): Promise<void> {
    await offerSignIn(this.app, this.vaultPath);
  }

  /** Put `claude` in front of the member to sign a connector in or try it again, in Claude Code's own /mcp (1.7.0). */
  async signInConnector(name: string): Promise<void> {
    /* 2.0.2: one of the plugin's own online connectors is signed in by the plugin (its browser sign-in, or the "Needs an
       app of your own" card), never by Claude Code's /mcp, which cannot sign in where there is no dynamic registration. */
    const own = this.connectors.all.find((c) => c.name === name || (c.service ?? '') === name || connectorSlug(c.name) === name);
    if (own?.kind === 'http' && own.url && (own.auth === 'oauth' || own.key.place === 'none')) {
      this.openConnectApp({ name: appName(own.service ?? own.name), url: own.url, connector: own });
      return;
    }
    await offerConnectorSignIn(this.app, name, this.vaultPath);
  }

  /** What the open chats' sessions signed in with: an API key wins (it costs money), then the plan, else unknown (1.7.0). */
  authSource(): 'subscription' | 'api-key' | 'unknown' {
    let seen: 'subscription' | 'api-key' | 'unknown' = 'unknown';
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
      const a = (leaf.view as { authSourceNow?: 'subscription' | 'api-key' | 'unknown' }).authSourceNow;
      if (a === 'api-key') return a;
      if (a === 'subscription') seen = a;
    }
    return seen;
  }

  /** Called after every detection run: open chats repaint their setup card (1.3.0). */
  private readonly detectionListeners = new Set<() => void>();
  onDetections(fn: () => void): () => void {
    this.detectionListeners.add(fn);
    return () => this.detectionListeners.delete(fn);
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
    await this.detectAll();
    for (const fn of [...this.detectionListeners]) {
      try {
        fn();
      } catch {
        // A view that cannot repaint is not a reason for detection to fail.
      }
    }
  }

  private async detectAll(): Promise<void> {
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
    // Chats opened before the apps were found offer every app found now (1.8.0-test.6: a reloaded chat listed only Claude).
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
      if (leaf.view instanceof ChatView) leaf.view.refreshProviders();
    }
  }

  /** The runtimes detection actually found, Claude first. Never a guess. */
  detectedProviders(): Array<{ id: ProviderId; displayName: string; alpha: boolean }> {
    return availableProviders()
      .filter((p) => this.detections[p.id]?.found === true)
      .map((p) => ({ id: p.id, displayName: p.displayName, alpha: providerMaturity(p.id) === 'alpha' }));
  }

  /** The apps the plugin supports that were not found here, each with the reason, for a greyed row. */
  missingProviders(): Array<{ id: ProviderId; displayName: string; reason: string }> {
    return availableProviders()
      .filter((p) => this.detections[p.id] && this.detections[p.id]?.found !== true)
      .map((p) => ({ id: p.id, displayName: p.displayName, reason: 'not found on this computer' }));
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

  /** One runtime's recent sessions, asked once at a time (a hover and the menu share the answer under way). */
  private loadRecent(runtime: Provider): Promise<RecentRow[]> {
    const store = runtime.store;
    if (!store) return Promise.resolve([]);
    const under = this.recentLoads.get(runtime.id);
    if (under) return under;
    const load = store.list(this.vaultPath, RIBBON_SESSION_LIMIT).finally(() => this.recentLoads.delete(runtime.id));
    this.recentLoads.set(runtime.id, load);
    return load;
  }

  /** Ask every detected runtime for its recent sessions and keep the answers for the launcher menu (no menu shown). */
  private warmRecentSessions(): void {
    for (const runtime of this.detectedRuntimes()) {
      void this.loadRecent(runtime).then((rows) => this.recentSessions.set(runtime.id, rows), () => undefined);
    }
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
    /* 1.8.0-test.33: the menu no longer waits for a slow list (Codex takes about a second): each runtime gets
       RECENT_WAIT_MS, all at once, and a later answer is kept for the next open (recentWithin). */
    const recent: Array<{ runtime: Provider; sessionId: string; title: string; lastModified: number }> = [];
    const lists = await Promise.all(ordered.map((runtime) => (runtime.store ? recentWithin(runtime.id, () => this.loadRecent(runtime), this.recentSessions) : Promise.resolve([]))));
    ordered.forEach((runtime, i) => {
      for (const s of lists[i] ?? []) recent.push({ runtime, sessionId: s.sessionId, title: s.title, lastModified: s.lastModified });
    });
    recent.sort((a, b) => b.lastModified - a.lastModified);
    for (const session of recent.slice(0, RIBBON_SESSION_LIMIT)) {
      const suffix = ordered.length > 1 ? `  ·  ${session.runtime.displayName}` : '';
      menu.addItem((item) =>
        item
          .setTitle(`${session.title}  ·  ${plainAge(Date.now() - session.lastModified)}${suffix}`)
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

  /** "Open artifact" (2.0.10): the artifact note's page inside Obsidian, the system browser only when no view shows .html (obsidian/bridge.ts). */
  async openArtifact(): Promise<void> {
    await openArtifact(this.app, this.app.workspace.getActiveFile(), { browser: this.pageBrowser });
  }

  /** A web page of the vault (its vault path) in the system browser: the fallback when no view in Obsidian shows .html. Desktop only. */
  readonly pageBrowser = async (path: string): Promise<boolean> => (this.vaultPath ? openPageInBrowser(`${this.vaultPath}/${path}`) : false);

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
  /** The chat whose answer holds the selected words, for the quote command (1.8.0-test.11). */
  quotableChat(): ChatView | null {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
      if (leaf.view instanceof ChatView && leaf.view.hasQuotableSelection()) return leaf.view;
    }
    return null;
  }

  /** A command's key as it reads on this computer (the person's own binding first, else the default), or null. */
  commandKey(id: string): string | null {
    const full = `${this.manifest.id}:${id}`;
    const hm = (this.app as unknown as { hotkeyManager?: { getHotkeys?: (id: string) => Array<{ modifiers: string[]; key: string }> | undefined; getDefaultHotkeys?: (id: string) => Array<{ modifiers: string[]; key: string }> | undefined } }).hotkeyManager;
    const own = hm?.getHotkeys?.(full);
    const keys = own ?? hm?.getDefaultHotkeys?.(full) ?? [];
    return keyLabel(keys[0] ?? null, Platform.isMacOS);
  }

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
      return nodeModules().os.homedir();
    } catch {
      return '';
    }
  }

  /** True when the vault already keeps conversations where 0.16 and older put them. */
  get legacyArchiveDetected(): boolean {
    return this.app.vault.getAbstractFileByPath(ARCHIVE_FOLDER_LEGACY) !== null;
  }

  /** The ICOR for Life vault's Databases room (`11 Databases`), or null in any other vault. */
  get databasesGroup(): string | null {
    return detectDatabasesRoom(this.app);
  }

  /** Where conversations are saved right now. */
  archiveFolder(): string {
    return archiveRoot(this.settings, this.legacyArchiveDetected, this.databasesGroup, detectAiFolder(this.app), this.databasesArchiveExists);
  }

  /** True when an ICOR for Life vault already saved conversations into `<Databases>/AI Sessions`. */
  private get databasesArchiveExists(): boolean {
    const databases = this.databasesGroup;
    return databases !== null && this.app.vault.getAbstractFileByPath(`${databases}/${ARCHIVE_SUBFOLDER_DATABASES}`) !== null;
  }

  defaultArchiveFolder(): string {
    return archiveRoot({ ...this.settings, archiveFolder: '' }, this.legacyArchiveDetected, this.databasesGroup, detectAiFolder(this.app), this.databasesArchiveExists);
  }

  /* THE CHAT OPENS IN THE RIGHT SIDEBAR, beside the planner tray - feedback,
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

  /* ------------------------------------------------------ where panes open */

  /**
   * A new leaf for a chat or a bot's details. On a computer it is a tab in
   * the right sidebar (the fallback a split, so a click never lands nowhere).
   * ON A PHONE IT IS A TAB IN THE MAIN AREA, full screen: Obsidian's phone
   * sidebar is a drawer that covers five sixths of the screen and leaves the
   * note behind it showing in a strip at the edge, with its floating buttons
   * and canvas controls. A chat in that drawer read as a broken screen on
   * an iPhone (2026-12-01), and a swipe closed it mid-sentence.
   */
  private paneLeaf(): WorkspaceLeaf {
    if (Platform.isPhone) return this.app.workspace.getLeaf('tab');
    return this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf('split');
  }

  /**
   * A new leaf for a bot's conversation: the member's choice (Settings,
   * Conversations), a tab in the main window or the right sidebar. A phone
   * always takes the tab, for the reason paneLeaf gives.
   */
  private botLeaf(): WorkspaceLeaf {
    if (this.settings.botsOpenIn === 'sidebar' && !Platform.isPhone) {
      return this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf('tab');
    }
    return this.app.workspace.getLeaf('tab');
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
    // A chat whose tab was closed while it worked is at work still: it comes back as it is (1.8.0-test.7).
    const parked = resumeSessionId ? this.host.take(`chat:${resumeSessionId}`) : null;
    if (parked) {
      const leaf = this.paneLeaf();
      parked.adoptLeaf(leaf);
      await leaf.open(parked);
      (leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
      await this.app.workspace.revealLeaf(leaf);
      this.app.workspace.setActiveLeaf(leaf, { focus: true });
      return;
    }
    const leaves = this.app.workspace
      .getLeavesOfType(VIEW_TYPE_CHAT)
      .map((leaf) => {
        const view = leaf.view;
        const facts =
          view instanceof ChatView
            // A bot's tab is its one conversation: never taken for a new plain chat (1.5.11), even before it resumes.
            ? { sessionId: view.heldSessionId, occupied: view.occupied || view.heldBotId !== null }
            : { sessionId: null, occupied: true };
        return { leaf, facts };
      });
    const route = routeChatLeaf(leaves, resumeSessionId ?? null);

    let leaf: WorkspaceLeaf | null;
    if (route.kind === 'create-right') {
      /* A new TAB in the right sidedock (split: false); on a phone a tab in
         the main area (paneLeaf). getRightLeaf is typed
         nullable; the fallback is the old centre tab rather than a swallowed
         click, because an open that silently does nothing is worse than one
         that lands in the wrong place. */
      leaf = this.paneLeaf();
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
       stayed on Claude (feedback, 2026-09-06, with a screenshot). Adoption is the
       pane's own guarded path, and a pane that turned occupied between the
       route and the reveal refuses it, in which case a fresh leaf is minted
       after all: the click never lands on the wrong runtime. */
    if (view instanceof ChatView && needsAdoption(route.kind, resumeSessionId ?? null) && !view.adoptProvider(wanted)) {
      const fresh = this.paneLeaf();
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
  /* ------------------------------------------------- work from Linear */

  /** The plugin's own folder, for its files beside data.json. */
  private get ownDir(): string {
    return normalizePath(this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`);
  }

  /** Who repaints when the Linear inbox changes (the settings, a chat's "From Linear" card). */
  readonly linearListeners = new Set<(notificationId: string | null) => void>();

  private makeLinearInbox(): LinearInbox {
    const file = `${this.ownDir}/linear-inbox.json`;
    return new LinearInbox({
      bots: () => this.bots.bots.filter((b) => !b.hidden).map((b) => ({ id: b.id, name: b.name })),
      connectors: () => this.connectors.all,
      keyFor: (name) => this.connectors.keyForInbox(name),
      http: this.oauthHttp,
      fetchFile: (url, headers, folder, name) => this.keepLinearFile(url, headers, folder, name),
      nested: (botId) => this.bots.nestedOf(botId),
      deliver: async (botId, nestedId, text) => {
        const view = nestedId ? await this.openNested(botId, nestedId, { focus: false }) : await this.botChatView(botId);
        if (!view) throw new Error('its chat could not be opened');
        const bot = this.bots.byId(botId);
        const issue = /issue="([^"]*)"/.exec(text)?.[1] ?? 'Linear';
        new Notice(`${bot?.name ?? 'A bot'} has work from Linear: ${issue}`);
        return view.relay(text);
      },
      read: async () => ((await this.app.vault.adapter.exists(file)) ? this.app.vault.adapter.read(file) : null),
      write: (text) => this.app.vault.adapter.write(file, text),
      now: () => Date.now(),
      changed: (id) => {
        for (const fn of this.linearListeners) fn(id);
      },
    });
  }

  /** A file of a Linear comment, kept on this computer (the system's temporary folder, never the vault) for the bot to read. */
  private async keepLinearFile(url: string, headers: Record<string, string>, folder: string, name: string): Promise<string | null> {
    if (!Platform.isDesktopApp) return null;
    const r = await requestUrl({ url, method: 'GET', headers, throw: false });
    if (r.status >= 400) return null;
    const bytes = r.arrayBuffer;
    if (!bytes || bytes.byteLength > 20 * 1024 * 1024) return null;
    const { os, path, fs } = nodeModules();
    const dir = path.join(os.tmpdir(), 'icor-holista-linear', folder.replace(/[^A-Za-z0-9_-]/g, '-'));
    await fs.promises.mkdir(dir, { recursive: true });
    const out = path.join(dir, name);
    await fs.promises.writeFile(out, new Uint8Array(bytes));
    return out;
  }

  /** The check, about once a minute while Obsidian runs, from when the bots are read (desktop only: a phone has no bot sessions). */
  private startLinearInbox(): void {
    if (!Platform.isDesktopApp) return;
    void this.linearInbox.load().then(() => this.linearInbox.tick());
    this.registerInterval(window.setInterval(() => void this.linearInbox.tick(), POLL_MS));
  }

  /** This plugin's settings tab, opened. */
  openOwnSettings(): void {
    const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
    setting?.open();
    setting?.openTabById(this.manifest.id);
  }

  private async startBots(): Promise<void> {
    try {
      await this.bots.start((ref) => this.registerEvent(ref));
    } finally {
      /* Also when reading the bots failed (2.0.4): a nested tab waiting for its record shows the loading shape, and
         this is what ends it, with its history or with the welcome. */
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
        if (leaf.view instanceof ChatView) void leaf.view.adoptNestedRecordAndResume();
      }
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_GROUP)) {
      if (leaf.view instanceof GroupView) leaf.view.repaintIfMissing();
    }
    // Every bot's face as an icon, now and whenever a bot changes, so tabs asleep can show it too.
    const icons = () => {
      for (const bot of this.bots.bots) registerBotTabIcon(this.app, bot);
      paintSleepingTabs(this.app, VIEW_TYPE_CHAT, (id) => this.bots.byId(id), (bot, nested) => this.bots.nested(bot, nested)?.name ?? null);
      // 1.8.0-test.20: the other views' tabs asleep after a reload or an update say their names, not their view types.
      nameSleepingTabs(this.app, {
        [VIEW_TYPE_BOTS]: { title: 'Bots', icon: 'bot' },
        [VIEW_TYPE_GROUP]: { title: 'Group', icon: 'users' },
        [VIEW_TYPE_SUBAGENT]: { title: 'Helper', icon: 'git-branch' },
        [VIEW_TYPE_BOT_DETAILS]: (st) => {
          const bot = typeof st.bot === 'string' ? this.bots.byId(st.bot) : null;
          return { title: bot ? `${bot.name}: details` : 'Bot details', icon: 'bot' };
        },
      });
    };
    icons();
    this.followComputerBots();
    this.closeExtraBotTabs();
    this.registerEvent(this.bots.on('changed', icons));
    /* A vault with bots, or with a Bots folder waiting for its first one (an
       ICOR for Life vault ships `09 AI/Bots/`), gets the tab once. */
    const hasFolder = this.app.vault.getAbstractFileByPath(this.bots.root) !== null;
    if ((this.bots.bots.length || hasFolder) && this.app.workspace.getLeavesOfType(VIEW_TYPE_BOTS).length === 0) {
      await this.newBotsLeaf().setViewState({ type: VIEW_TYPE_BOTS, active: false });
      this.keepNavInFront();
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

  /**
   * THE BOTS TAB (2.0.1): a Bots tab already open anywhere (where the member put it) is shown; otherwise a new tab
   * opens in the left sidebar, beside ICOR Interface's app navigation (Tom, 8 Dec 2026: the bots belong on the left).
   * The 1.8.0-test.29 move to the right sidebar is gone: a Bots tab on the left stays there. This path never touches
   * the ribbon.
   */
  /** The sessions board (2.1.0), in a tab of its own. */
  async revealBoard(): Promise<void> {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VIEW_TYPE_SESSIONS_BOARD)[0] ?? null;
    if (!leaf) {
      leaf = ws.getLeaf('tab');
      await leaf.setViewState({ type: VIEW_TYPE_SESSIONS_BOARD, active: true });
    }
    await ws.revealLeaf(leaf);
  }

  async revealBots(): Promise<void> {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VIEW_TYPE_BOTS)[0] ?? null;
    if (!leaf) {
      leaf = this.newBotsLeaf();
      await leaf.setViewState({ type: VIEW_TYPE_BOTS, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
  }

  /**
   * A new, empty leaf for the Bots list: a new tab in the left sidebar, after the app navigation's tab group's last
   * tab when ICOR Interface's navigation is there, else Obsidian's own new left tab. Should it ever hand back a leaf
   * that already holds a view (another plugin's, a note), that leaf is left alone and the list opens in a new
   * main-area tab instead, so no other view is ever replaced.
   */
  private newBotsLeaf(): WorkspaceLeaf {
    const ws = this.app.workspace;
    const nav = ws.getLeavesOfType('icor-app-nav').find((l) => l.getRoot() === ws.leftSplit);
    const group = (nav as unknown as { parent?: WorkspaceParent & { children?: unknown[] } } | undefined)?.parent;
    let side: WorkspaceLeaf | null = null;
    if (group && Array.isArray(group.children)) side = ws.createLeafInParent(group, group.children.length);
    else side = ws.getLeftLeaf(false);
    if (side && side.view.getViewType() === 'empty') return side;
    return ws.getLeaf('tab');
  }

  /**
   * The app navigation stays the tab in front of the left sidebar when the Bots tab is made there without being
   * asked for (a vault's first start): a new tab in a tab group becomes its shown tab.
   */
  private keepNavInFront(): void {
    const ws = this.app.workspace;
    const nav = ws.getLeavesOfType('icor-app-nav').find((l) => l.getRoot() === ws.leftSplit);
    const group = (nav as unknown as { parent?: { selectTab?: (leaf: WorkspaceLeaf) => void } } | undefined)?.parent;
    if (nav && group && typeof group.selectTab === 'function') group.selectTab(nav);
  }

  /**
   * A BOT'S ONE CONVERSATION, as a tab in the main area: the tab that has it
   * is shown; otherwise a new tab resumes the session the bot holds on this
   * computer, or starts fresh and carries on from its notes.
   */
  /**
   * The bot a note link names, or null. The link is resolved like Obsidian
   * does; when the note isn't on this device (a phone Sync hasn't caught up
   * with), its name is matched against the bots listed, by id or name.
   */
  botForLink(target: string): Bot | null {
    const path = target.split('|')[0]?.split('#')[0]?.trim() ?? '';
    if (!path) return null;
    const file = this.app.metadataCache.getFirstLinkpathDest(path, '');
    if (file) return this.bots.bots.find((b) => b.file === file.path) ?? null;
    const name = (path.split('/').pop() ?? path).replace(/\.md$/i, '').toLowerCase();
    return this.bots.bots.find((b) => b.id.toLowerCase() === name || b.name.toLowerCase() === name) ?? null;
  }

  async openBot(id: string, draft?: string, opts: { newTab?: boolean } = {}): Promise<void> {
    /* Two clicks before the first tab exists would make two tabs: the second
       waits for the first and then finds its tab. */
    const pending = this.openingBots.get(id);
    if (pending) await pending.catch(() => undefined);
    const opening = this.openBotOnce(id, draft, opts.newTab === true);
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

  /** Every tab that shows one of a bot's sessions (its main chat or a nested one): one tab per bot (1.8.0-test.7). */
  private tabsOfBot(botId: string): WorkspaceLeaf[] {
    return this.botLeaves().filter((leaf) => {
      const key = leaf.view instanceof ChatView ? leaf.view.heldBotId : botIdOfViewState(leaf.getViewState(), VIEW_TYPE_CHAT);
      return key !== null && botOfKey(key) === botId;
    });
  }

  /**
   * ONE CHAT, ONE TAB (1.8.0-test.7, feedback): all the sessions of one bot share its
   * one tab; picking a session shows it there. What the tab showed is parked
   * when it is still at work (ChatView.unload) and keeps running; a session
   * parked earlier comes back as it is, a turn still streaming included.
   * `background`: the person goes on seeing what they see, the session runs
   * without a tab (a nested session a bot started).
   */
  private async sessionInTab(botId: string, nestedId: string | null, opts: { focus?: boolean; draft?: string; background?: boolean; newTab?: boolean } = {}): Promise<ChatView | null> {
    const key = nestedId ? nestedKey(botId, nestedId) : botId;
    const shown = await this.botView(key);
    if (shown) {
      if (opts.focus !== false && !opts.background) {
        await this.app.workspace.revealLeaf(shown.leaf);
        this.app.workspace.setActiveLeaf(shown.leaf, { focus: true });
      }
      if (opts.draft) shown.view.draft(opts.draft);
      else if (opts.focus !== false && !opts.background) shown.view.focusComposer();
      this.bots.markRead(key);
      return shown.view;
    }
    const tab = this.tabsOfBot(botId)[0] ?? null;
    if (opts.background) {
      const held = this.host.peek(key);
      if (held) return held;
      /* A MESSAGE WAKES AN IDLE NESTED SESSION (1.8.0-test.13, ICOR-37): it runs its turn in the session host, with no
         tab of its own, also when its bot has no tab open; it shows as unread in the Bots list when it is done. */
      if (tab || nestedId) return this.spawnInBackground(botId, nestedId);
    }
    // The model of the bot's main chat, for a new nested session on the same app.
    const mainModel = nestedId ? ((await this.botView(botId))?.view ?? this.host.peek(botId))?.liveModel ?? null : null;
    const mainApp = nestedId ? ((await this.botView(botId))?.view ?? this.host.peek(botId))?.app_ ?? null : null;
    const before = this.app.workspace.getMostRecentLeaf();
    /* ⌘-click in the App navigation (1.8.0-test.22): a session not on screen opens in a new tab in the main area; one
       already shown is brought to front where it is, never twice */
    const leaf = opts.newTab && !opts.background ? this.app.workspace.getLeaf('tab') : (tab ?? this.botLeaf());
    await leaf.loadIfDeferred();
    let view: ChatView;
    const parked = this.host.take(key);
    if (parked) {
      parked.adoptLeaf(leaf);
      await leaf.open(parked);
      view = parked;
    } else {
      const { state, resumeSessionId } = await this.sessionState(botId, nestedId);
      view = new ChatView(leaf, this);
      // Known before the view opens: a session with history shows its shape at once, never the empty welcome (2.0.4).
      if (resumeSessionId) view.expectHistory();
      await leaf.open(view);
      await view.setState(state, { history: false });
      if (resumeSessionId) await view.resume(resumeSessionId);
      else if (nestedId && mainApp === state.provider) view.useModel(mainModel);
    }
    (leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
    this.app.workspace.requestSaveLayout();
    if (opts.background) {
      if (before && before !== leaf) this.app.workspace.setActiveLeaf(before, { focus: true });
    } else if (opts.focus !== false) {
      await this.app.workspace.revealLeaf(leaf);
      this.app.workspace.setActiveLeaf(leaf, { focus: true });
    }
    if (opts.draft) view.draft(opts.draft);
    else if (opts.focus !== false && !opts.background) view.focusComposer();
    if (!opts.background) {
      view.showLatest();
      this.bots.markRead(key);
    }
    return view;
  }

  /** A bot's session at work with no tab (its tab shows another of its sessions): made, parked, and resumed. */
  private async spawnInBackground(botId: string, nestedId: string | null): Promise<ChatView> {
    const key = nestedId ? nestedKey(botId, nestedId) : botId;
    const leaf = this.tabsOfBot(botId)[0] ?? this.app.workspace.getMostRecentLeaf() ?? this.app.workspace.getLeaf(false);
    const { state, resumeSessionId } = await this.sessionState(botId, nestedId);
    const view = new ChatView(leaf, this);
    view.parked = true;
    this.host.park(key, view);
    // Not shown anywhere: its element stays out of the tab it was made with (seen live: it stood under the bot's chat).
    view.containerEl.detach();
    view.load();
    await view.onOpen();
    await view.setState(state, { history: false });
    view.containerEl.detach();
    if (resumeSessionId) await view.resume(resumeSessionId);
    return view;
  }

  /** What a bot's session opens with: its app and the stored session to resume, when there is one on this computer. */
  private async sessionState(botId: string, nestedId: string | null): Promise<{ state: Record<string, unknown> & { provider: ProviderId }; resumeSessionId: string | null }> {
    let resumeSessionId: string | null = null;
    let provider: ProviderId = this.settings.defaultProvider;
    if (nestedId) {
      const n = this.bots.nested(botId, nestedId);
      const runtime = n?.provider ? providerFor(n.provider) : null;
      if (n?.sessionId && runtime && this.detections[runtime.id]?.found === true && runtime.store
        && (await runtime.store.exists(n.sessionId, this.vaultPath)) && !terminalHoldsSession(this.app, n.sessionId)) {
        resumeSessionId = n.sessionId;
        provider = runtime.id;
      } else {
        // A new nested session runs on the app its bot's main chat runs on (its own session, the same app), unless it already has one.
        const app = n?.provider ?? this.bots.sessions[botId]?.provider ?? null;
        if (app && isProviderId(app) && this.detections[app]?.found !== false) provider = app;
      }
      const state = { bot: botId, nested: nestedId, provider, ...(resumeSessionId ? { resumeSessionId } : {}), ...(n?.group ? { group: n.group } : {}) };
      return { state, resumeSessionId };
    }
    const held = this.bots.sessions[botId];
    const runtime = held ? providerFor(held.provider) : null;
    if (held && runtime && this.detections[runtime.id]?.found === true) {
      const exists = runtime.store ? await runtime.store.exists(held.sessionId, this.vaultPath) : false;
      if (exists && !terminalHoldsSession(this.app, held.sessionId)) {
        resumeSessionId = held.sessionId;
        provider = runtime.id;
      }
    }
    return { state: resumeSessionId ? { bot: botId, provider, resumeSessionId } : { bot: botId, provider }, resumeSessionId };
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
        // One tab per bot, nested sessions included (1.8.0-test.7): the others close, their sessions stay in the list.
        bot: botOfKey(view?.heldBotId ?? botIdOfViewState(leaf.getViewState(), VIEW_TYPE_CHAT) ?? ''),
        loaded: view !== null,
        active: leaf === recent,
        busy: view?.isBusy ?? false,
      };
    });
    for (const i of extraBotTabs(tabs)) leaves[i]?.detach();
  }

  private async openBotOnce(id: string, draft?: string, newTab = false): Promise<void> {
    const bot = this.bots.byId(id);
    if (!bot) {
      new Notice('That bot is no longer in the bots folder.');
      return;
    }
    await this.sessionInTab(id, null, { focus: true, newTab, ...(draft ? { draft } : {}) });
    this.bots.markRead(id);
  }

  /**
   * A NEW BOT GOES THROUGH THE LEAD (feedback, 2026-11-29): its chat opens with the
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

  /**
   * A NEW BOT AT ONCE (1.8.0-test.27, ICOR-77; feedback, 5 Dec 2026: "it blocks quick capture start"). No dialog: the bot is
   * made as "New bot" ("New bot 2" when taken), its folder and both notes as 09 AI/Bots/README.md says, its chat opens
   * with its name in edit in the head, and with no role yet it interviews you there. The first bot of a vault is the
   * lead the same way (registry.create makes the first one the lead).
   */
  async newBot(section: string | null = null): Promise<string | null> {
    const id = await this.bots.create({ name: newBotName(this.bots.bots.map((b) => b.id)), description: '', section });
    await this.openBot(id);
    const shown = await this.botView(id);
    if (shown) window.setTimeout(() => shown.view.editBotName(), 50);
    return id;
  }

  /** Rename a bot in place: its chat opens with the name in edit in the head (the Bots tab's Rename). */
  async renameBotInPlace(id: string): Promise<void> {
    await this.openBot(id);
    const shown = await this.botView(id);
    if (shown) window.setTimeout(() => shown.view.editBotName(), 50);
  }

  /** Holista, made in a vault that has no lead yet, and her chat opened. */
  /**
   * Open a chat with a prompt ready in the box and notes attached (api.openWith).
   * `bot` is a bot's id, name or note; left out, the lead (else a plain chat).
   * Never sends. Resolves true when the box holds the prompt.
   */
  async openWith(opts: { bot?: string; prompt?: string; notes?: string[] }): Promise<boolean> {
    const prompt = typeof opts.prompt === 'string' ? opts.prompt : '';
    const wanted = typeof opts.bot === 'string' && opts.bot.trim() ? opts.bot.trim() : null;
    const bot = wanted ? (this.bots.byId(wanted) ?? this.botForLink(wanted)) : this.bots.lead;
    if (wanted && !bot) new Notice(`There is no bot called ${wanted}. The prompt is in a plain chat instead.`);
    let view: ChatView | null = null;
    if (bot) {
      await this.openBot(bot.id, prompt || undefined);
      view = (await this.botView(bot.id))?.view ?? null;
    } else {
      await this.openChat();
      view = this.activeChatView();
      if (view && prompt) view.draft(prompt);
    }
    if (!view) return false;
    for (const raw of Array.isArray(opts.notes) ? opts.notes : []) {
      if (typeof raw !== 'string') continue;
      const file = this.app.vault.getAbstractFileByPath(normalizePath(raw)) ?? this.app.metadataCache.getFirstLinkpathDest(raw, '');
      if (file instanceof TFile) view.addPick({ kind: 'note', path: file.path });
    }
    view.focusComposer();
    return true;
  }

  /** Whether a message sent now can be answered (api.isReady). */
  isReady(): boolean {
    return this.capabilities().ready;
  }

  /**
   * What this device can do for another plugin (api.capabilities). `engine`:
   * your own plan through Claude Code on a computer, your own API key (on a
   * phone or tablet without a paired computer, or by choice), or a phone
   * paired with a computer. `ready`: a message sent now can be answered, as
   * far as can be known without sending one (a wrong own key shows only then).
   * `seesPictures`: a bot can open a picture by its path in the vault.
   */
  capabilities(): SuiteCapabilities {
    if (!Platform.isDesktopApp) {
      if (this.phoneClient?.host()) return { ready: true, seesPictures: false, engine: 'phone' };
      return { ready: true, seesPictures: this.canSeeImages(), engine: 'own-key' };
    }
    const subscription = this.detectedProviders().length > 0;
    const engine = effectiveEngine(loadOwnKeySettings(this.app).engine, { desktop: true, subscriptionFound: subscription }) === 'own-key' ? 'own-key' : 'subscription';
    if (engine === 'own-key') return { ready: true, seesPictures: this.canSeeImages(), engine };
    return { ready: this.detections.claude?.found === true && !this.signInFailed, seesPictures: true, engine };
  }

  /**
   * Send a request to a bot in the background and answer with its reply
   * (api.relay). The bot's chat shows it as a request handed over, not as
   * something the person typed. Rejects in plain words when it cannot run.
   */
  async relayFromSuite(opts: { prompt: string; notes?: string[]; bot?: string }): Promise<string> {
    const prompt = typeof opts.prompt === 'string' ? opts.prompt.trim() : '';
    if (!prompt) throw new Error('There is nothing to send.');
    const caps = this.capabilities();
    if (caps.engine === 'phone') throw new Error('On a phone paired with your computer, ask your bot in its chat. Sending in the background works on the computer.');
    if (!caps.ready) throw new Error('Your AI is not ready yet. Open ICOR Agents: it shows how to set up Claude Code and sign in.');
    const wanted = typeof opts.bot === 'string' && opts.bot.trim() ? opts.bot.trim() : null;
    const bot = wanted ? (this.bots.byId(wanted) ?? this.botForLink(wanted)) : this.bots.lead;
    if (!bot) throw new Error(wanted ? `There is no bot called ${wanted}.` : 'There is no lead bot yet. Open ICOR Agents and meet your lead first.');
    const notes = (Array.isArray(opts.notes) ? opts.notes : []).filter((n): n is string => typeof n === 'string' && n.trim().length > 0);
    const text = notes.length ? `${prompt}\n\nThe notes and files this is about, in the vault:\n${notes.map((n) => `- ${n.trim()}`).join('\n')}` : prompt;
    return this.relayToBot(bot.id, text, 'another ICOR plugin');
  }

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
    this.host.peek(id)?.stopTurn();
  }

  /**
   * Whether a picture sent to a bot reaches the model. Other plugins ask
   * before they hand a bot a picture (ICOR Ink's To text). Every engine
   * carries pictures now: Claude Code and Codex always did, and the own-key
   * engine (the only one on a phone or tablet) since 1.0.4. Whether the
   * chosen model can read them is the model's own matter.
   */
  canSeeImages(): boolean {
    return true;
  }

  /* ------------------------------------------------------ nested sessions */

  /**
   * Open a bot's nested session: its tab when it has one, else a new tab that
   * resumes its own SDK session from the plugin's record. `focus` false opens
   * it in the background (a session the bot started).
   */
  async openNested(botId: string, nestedId: string, opts: { focus?: boolean; draft?: string; newTab?: boolean } = {}): Promise<ChatView | null> {
    const bot = this.bots.byId(botId);
    const n = this.bots.nested(botId, nestedId);
    if (!bot || !n) {
      new Notice('That nested session is no longer in the list.');
      return null;
    }
    // In the bot's one tab (1.8.0-test.7); a session the bot started runs in the background without taking the tab.
    return this.sessionInTab(botId, nestedId, { focus: opts.focus !== false, background: opts.focus === false, newTab: opts.newTab === true, ...(opts.draft ? { draft: opts.draft } : {}) });
  }

  /** Open a group: its tab when one is open (made the active tab), else a new one. */
  async openGroup(id: string, _newTab = false): Promise<void> {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_GROUP)) {
      if ((leaf.getViewState().state as { group?: unknown } | undefined)?.group === id) {
        await this.app.workspace.revealLeaf(leaf);
        this.app.workspace.setActiveLeaf(leaf, { focus: true });
        return;
      }
    }
    const leaf = this.app.workspace.getLeaf('tab');
    await leaf.setViewState({ type: VIEW_TYPE_GROUP, active: true, state: { group: id } });
    await this.app.workspace.revealLeaf(leaf);
  }

  /**
   * A ROOM AT ONCE (1.8.0-test.27, ICOR-77): no dialog. It opens as "New group" with the bot you are in as its lead
   * (else the lead bot); the others are added from the room's head, and its first message gives it its name.
   */
  async newGroup(fromBot: string | null = null): Promise<void> {
    const lead = (fromBot ? this.bots.byId(fromBot) : null) ?? this.bots.lead;
    if (!lead) {
      new Notice('A group needs a bot first: make one with the + above your bots.');
      return;
    }
    const group = await this.bots.createUnnamedGroup(lead.id);
    await this.openGroup(group.id);
  }

  /* ------------------------------------------- the session menu (1.8.0-test.24, ICOR-73) */

  /** One action of the session menu or the switcher on a session key (a bot's id is its main chat). */
  async sessionAction(key: string, action: SessionAction): Promise<void> {
    const k = parseKey(key);
    const bot = k.bot ? this.bots.byId(k.bot) : null;
    if (!bot) return;
    const n = k.nested ? this.bots.nested(bot.id, k.nested) : null;
    if (k.nested && !n) return;
    if (action === 'open') {
      if (n) await this.openNested(bot.id, n.id);
      else await this.openBot(bot.id);
    } else if (action === 'pin') {
      const on = await this.bots.togglePinned(key);
      new Notice(on ? `Pinned "${n ? n.name : `${bot.name} · Main chat`}".` : 'Unpinned.', 2500);
    } else if (action === 'rename' && n) {
      // Renamed in place, in the session's head (1.8.0-test.27): no dialog.
      const view = await this.openNested(bot.id, n.id);
      if (view) window.setTimeout(() => view.editSessionName(), 50);
    } else if (action === 'newtask' && n) {
      if (n.team) await this.newTeamSession(n.team, 'task', n.id, bot.id);
      else await this.newNestedSession(bot.id, 'task', n.id);
    } else if (action === 'place' && n) {
      new PlaceSessionModal(this, bot, n).open();
    } else if (action === 'archive' && n && typeof n.closedAt === 'number') {
      await this.bots.reopenTask(bot.id, n.id);
      new Notice(`Reopened the Agent Task "${n.name}".`, 2500);
    } else if (action === 'archive' && n) {
      const on = !this.bots.isArchived(key);
      await this.bots.setArchived(key, on);
      if (on) this.undoNotice(`Archived "${n.name}". It is under Archived in the Bots tab.`, () => void this.bots.setArchived(key, false));
      else new Notice(`Restored "${n.name}".`, 2500);
    } else if (action === 'delete' && n) {
      await this.deleteSession(bot.id, n.id);
    }
  }

  /** A notice with an Undo button; `onUndo` runs when it is pressed before the notice goes. `onGone` after it went without. */
  private undoNotice(text: string, onUndo: () => void, onGone?: () => void, ms = 8000): void {
    if (this.unloading) {
      onGone?.();
      return;
    }
    const frag = winOf(activeDocument).createFragment();
    const row = frag.createDiv({ cls: 'aic-undo-notice' });
    row.createSpan({ text });
    const undo = row.createEl('button', { cls: 'ik-btn ik-btn--sm', text: 'Undo' });
    const notice = new Notice(frag, 0);
    let done = false;
    const finish = (undone: boolean): void => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      notice.hide();
      if (undone) onUndo();
      else onGone?.();
    };
    const timer = window.setTimeout(() => finish(false), ms);
    undo.addEventListener('click', (e) => {
      e.stopPropagation();
      finish(true);
    });
  }

  /**
   * Delete a nested session (a main chat never): asked first only while it runs; it stops, its tab turns to the main
   * chat, it leaves the record, and its day notes go to Obsidian's trash when the Undo notice goes (Undo keeps all).
   */
  async deleteSession(botId: string, nestedId: string): Promise<void> {
    const bot = this.bots.byId(botId);
    const n = this.bots.nested(botId, nestedId);
    if (!bot || !n) return;
    const key = nestedKey(botId, nestedId);
    if (deleteNeedsConfirm(sessionStateOf(this.bots.activity.get(key)))) {
      const ok = await new ConfirmModal(this, `Delete "${n.name}"?`, `${bot.name} is still at work in this session. Deleting it stops it and moves its notes to the trash.`, 'Delete').ask();
      if (!ok) return;
    }
    const shown = await this.botView(key);
    if (shown) {
      shown.view.stopTurn();
      await this.sessionInTab(botId, null, { focus: false });
    }
    const parked = this.host.take(key);
    if (parked) {
      parked.stopTurn();
      parked.releaseFromHost();
    }
    const removed = await this.bots.deleteNested(botId, nestedId);
    if (!removed) return;
    const trash = async (): Promise<void> => {
      this.pendingTrash.delete(trash);
      for (const f of this.bots.nestedNotes(bot, n)) {
        try {
          await this.app.fileManager.trashFile(f);
        } catch (e) {
          console.error('ICOR Agents: a session note could not go to the trash', e);
        }
      }
    };
    this.pendingTrash.add(trash);
    this.undoNotice(`Deleted "${n.name}".`, () => {
      this.pendingTrash.delete(trash);
      void this.bots.restoreNested(removed).then((ok) => {
        if (!ok) new Notice(`"${n.name}" could not come back: a session with its name was made meanwhile. Its notes stay where they are.`);
      });
    }, () => void trash());
  }

  /** The person starts a team's project, or a task under one (2.3.0): owned by the project's bot, else the lead. */
  async newTeamSession(team: string, kind: SessionKind, parent: string | null, ownerId: string | null = null): Promise<void> {
    if (!await compatible(this.app.vault.adapter)) { new VaultReview(this.app).open(); return; }
    const group = this.bots.group(team);
    if (!group) return;
    const owner = this.bots.byId(ownerId ?? group.lead);
    if (!owner) return;
    const names = this.bots.sessionData.nested.filter((n) => n.bot === owner.id).map((n) => n.name);
    const n = await this.bots.createNested(owner, uniqueName(kind === 'task' ? 'New task' : 'New project', names), 'person', undefined, true, { kind, team, ...(kind === 'task' && parent ? { parent } : {}) });
    const view = await this.openNested(owner.id, n.id);
    view?.focusComposer();
  }

  /** Sort a bot's sessions into Agent Projects and Agent Tasks (2.3.0): one dialog, a first guess for each. */
  sortSessions(botId: string): void {
    const bot = this.bots.byId(botId);
    if (bot) new SortSessionsModal(this, bot).open();
  }

  /** Deletes whose notes go to the trash when their Undo notice goes; done at once if the plugin unloads first. */
  private readonly pendingTrash = new Set<() => Promise<void>>();

  /**
   * The person starts a nested session under a bot (1.8.0-test.27, ICOR-77): at once, as "New session", no dialog. Its
   * first message gives it its name (its first words, up to six); it can be renamed in place any time.
   */
  async newNestedSession(botId: string, kind: SessionKind = 'project', parent: string | null = null): Promise<void> {
    if (!await compatible(this.app.vault.adapter)) { new VaultReview(this.app).open(); return; }
    const bot = this.bots.byId(botId);
    if (!bot) return;
    const n = await this.bots.createUnnamedNested(bot, { kind, ...(kind === 'task' && parent ? { parent } : {}) });
    const view = await this.openNested(bot.id, n.id);
    view?.focusComposer();
  }

  /**
   * The bot starts a nested session (its start_nested_session tool): the
   * record is made here, the session opens in the background with the brief
   * as its first message, and the bot is told exactly what was made. This
   * result is the only thing the bot may report.
   */
  async startNestedSessionFor(botId: string, rawName: string, brief: string, from: string | null): Promise<string> {
    if (!await compatible(this.app.vault.adapter)) return 'Review folder compatibility before starting a nested session.';
    const bot = this.bots.byId(botId);
    if (!bot) return 'No session was started: the bot is no longer in the bots folder.';
    const name = sessionName(rawName);
    if (!name) return 'No session was started: give it a short name (up to 80 characters) that says what it narrows down to.';
    if (!brief.trim()) return 'No session was started: write a first brief for it.';
    const n = await this.bots.createNested(bot, name, 'bot');
    const view = await this.openNested(bot.id, n.id, { focus: false });
    if (!view) return `The session "${name}" was recorded but could not be opened. The person can open it from the Bots list.`;
    const opening = `${from ? `From your session "${from}"` : 'From your main chat'}: ${brief.trim()}`;
    void view.relay(opening).catch(() => undefined);
    return `Started the nested session "${name}". It is working on the brief in the background and shows under ${bot.name} in the Bots list.`;
  }

  /**
   * AGENT PROJECTS AND TASKS (2.3.0): a bot starts an Agent Project (under its main chat) or an Agent Task (under a
   * project: the one named, else the project it asks from, else its task's project, else right under its main chat).
   * A project gets its brief as its first message; a task gets it as work handed over, so it stays open until its
   * completion report, which closes it and comes back to the session that started it. The result says what was made.
   */
  async startAgentSessionFor(botId: string, kind: SessionKind, rawName: string, brief: string, opts: { project?: string | null; serves?: string | null }, fromId: string | null): Promise<string> {
    if (!await compatible(this.app.vault.adapter)) return 'Review folder compatibility before starting a project or task.';
    const what = kindLabel(kind);
    const bot = this.bots.byId(botId);
    if (!bot) return `No ${what} was started: the bot is no longer in the bots folder.`;
    const name = sessionName(rawName);
    if (!name) return `No ${what} was started: give it a short name (up to 80 characters) that says what it ${kind === 'task' ? 'does' : 'covers'}.`;
    if (!brief.trim()) return `No ${what} was started: write a first brief for it.`;
    const from = fromId ? this.bots.nested(botId, fromId) : null;
    // Inside a team's project or task, its tasks are the team's (2.3.0, round 3).
    if (from?.team) return this.startTeamSessionFor(from.team, kind, rawName, brief, { project: opts.project ?? null, owner: null }, from);
    const placed = placeNew(this.bots.sessionData.nested, botId, kind, from, opts.project?.trim() || null);
    if ('refuse' in placed) return `No ${what} was started. ${placed.refuse}`;
    // The person's own Project it serves, when the bot named one that exists.
    let serves: string | null = null;
    let servesNote = '';
    if (kind === 'project' && opts.serves?.trim()) {
      const link = opts.serves.trim().replace(/^\[\[|\]\]$/g, '').split('|')[0]!.replace(/\.md$/i, '');
      const file = this.app.metadataCache.getFirstLinkpathDest(link, '');
      if (file) serves = file.path;
      else servesNote = ` There is no note called "${opts.serves.trim()}", so it serves no project yet.`;
    }
    const n = await this.bots.createNested(bot, name, 'bot', undefined, false, { kind, ...(placed.parent ? { parent: placed.parent } : {}), ...(serves ? { serves } : {}) });
    const parent = placed.parent ? this.bots.nested(botId, placed.parent) : null;
    const where = parent ? `under the Agent Project "${parent.name}"` : `under ${bot.name}'s main chat`;
    if (kind === 'task') {
      // The brief as work handed over: tracked until the task's completion report, which closes it.
      const by = { bot: botId, session: fromId };
      const id = await this.post.send({ from: by, to: { bot: botId, session: n.id }, text: brief.trim(), kind: 'handover', re: null, thread: null });
      await this.bots.setHandover(botId, n.id, id);
      return `Started the Agent Task "${name}" ${where}. Its brief went to it as work handed over (message ${id}); it reports back here with done when it is finished, and then it closes. It shows in the Bots list.`;
    }
    const view = await this.openNested(bot.id, n.id, { focus: false });
    if (!view) return `The Agent Project "${name}" was recorded but could not be opened. The person can open it from the Bots list.`;
    const opening = `${from ? `From your ${kindLabel(sessionKind(from)).replace('Agent ', '').toLowerCase()} "${from.name}"` : 'From your main chat'}: ${brief.trim()}`;
    void view.relay(opening).catch(() => undefined);
    return `Started the Agent Project "${name}" ${where}${serves ? `, serving [[${serves.replace(/\.md$/i, '')}]]` : ''}. It is working on the brief in the background and shows under ${bot.name} in the Bots list.${servesNote}`;
  }

  /* ------------------------------------------------ Agent Teams (2.3.0, round 3) */

  /** A team's member by name or id, else its lead. */
  private teamOwner(group: Group, who: string | null): Bot | null {
    const norm = (s: string): string => s.trim().toLowerCase().replace(/^@|^\[\[|\]\]$/g, '');
    const members = group.bots.map((id) => this.bots.byId(id)).filter((b): b is Bot => !!b);
    if (!who?.trim()) return this.bots.byId(group.lead);
    return members.find((b) => norm(b.id) === norm(who) || norm(b.name) === norm(who)) ?? null;
  }

  /**
   * A TEAM'S PROJECTS AND TASKS (2.3.0): each one belongs to one owner bot of the team (the lead when none is named)
   * and is that bot's own conversation, marked as the team's. It reports to the team's chat. Started from the team's
   * chat (its lead), from a team project (a task under it), or by the person from the Bots list.
   */
  async startTeamSessionFor(groupId: string, kind: SessionKind, rawName: string, brief: string, opts: { project?: string | null; owner?: string | null }, from: NestedSession | null): Promise<string> {
    if (!await compatible(this.app.vault.adapter)) return 'Review folder compatibility before starting a project or task.';
    const what = kindLabel(kind);
    const group = this.bots.group(groupId);
    if (!group) return `No ${what} was started: that team is gone.`;
    const name = sessionName(rawName);
    if (!name) return `No ${what} was started: give it a short name (up to 80 characters).`;
    if (!brief.trim()) return `No ${what} was started: write a first brief for it.`;
    if (kind === 'project' && from) return 'An Agent Project of a team is started from the team\'s own chat, not from inside one of its projects.';
    const owner = this.teamOwner(group, opts.owner ?? (from ? from.bot : null));
    if (!owner) return `No ${what} was started: "${opts.owner}" is not in the team ${group.name}. Its bots are: ${group.bots.map((id) => this.bots.byId(id)?.name ?? id).join(', ')}.`;
    let parent: string | null = null;
    if (kind === 'task') {
      const pool = this.bots.sessionData.nested.filter((n) => n.team === group.id && sessionKind(n) === 'project');
      if (opts.project?.trim()) {
        const norm = (s: string): string => s.trim().toLowerCase();
        const p = pool.find((x) => norm(x.id) === norm(opts.project!) || norm(x.name) === norm(opts.project!));
        if (!p) return `No ${what} was started. The team has no Agent Project called "${opts.project}". Its projects are: ${pool.map((x) => `"${x.name}"`).join(', ') || 'none yet'}.`;
        parent = p.id;
      } else if (from) parent = sessionKind(from) === 'project' ? from.id : from.parent ?? null;
    }
    const n = await this.bots.createNested(owner, name, 'bot', undefined, false, { kind, team: group.id, ...(parent ? { parent } : {}) });
    const under = parent ? this.bots.sessionData.nested.find((x) => x.team === group.id && x.id === parent) : null;
    const by = from ? { bot: from.bot, session: from.id } : teamParty(group.id);
    if (kind === 'task') {
      const id = await this.post.send({ from: by, to: { bot: owner.id, session: n.id }, text: brief.trim(), kind: 'handover', re: null, thread: null });
      await this.bots.setHandover(owner.id, n.id, id);
      return `Started the team's Agent Task "${name}", owned by ${owner.name}${under ? `, under the team's project "${under.name}"` : ''}. Its brief went to it as work handed over (message ${id}); it reports back with done, and then it closes.`;
    }
    const view = await this.openNested(owner.id, n.id, { focus: false });
    if (!view) return `The team's Agent Project "${name}" was recorded but could not be opened.`;
    void view.relay(`From the Agent Team "${group.name}": ${brief.trim()}`).catch(() => undefined);
    return `Started the team's Agent Project "${name}", owned by ${owner.name}. It works on the brief in the background and shows under the team in the Bots list.`;
  }

  /** The team's chat sends a message (its lead, with message_bot): from the team, along the same rules. */
  async teamMessage(groupId: string, botName: string, sessionName: string | null, text: string, opts: MessageBotOptions = {}): Promise<string> {
    const registry = this.bots;
    const group = registry.group(groupId);
    if (!group) return 'That team is gone.';
    if (!text.trim()) return 'The message is empty.';
    const from = teamParty(group.id);
    const re = opts.replyTo?.trim() ? registry.exchange(opts.replyTo.trim()) : null;
    if (opts.replyTo?.trim() && !re) return `There is no message "${opts.replyTo}" to reply to.`;
    let to: Party;
    if (opts.done) {
      if (!re || re.kind !== 'handover' || !sameParty(re.to, from)) return 'Only work handed over to this team can be reported finished from here.';
      const problems = completionProblems(text);
      if (problems.length) return `Not sent: a completion report needs its substance, and ${problems.join('; ')}.`;
      to = re.from;
    } else {
      // The team's own projects and tasks by name, then any bot.
      const norm = (s: string): string => s.trim().toLowerCase();
      const mine = registry.sessionData.nested.find((n) => n.team === group.id && (norm(n.name) === norm(sessionName ?? botName) || norm(n.id) === norm(sessionName ?? botName)));
      if (mine) to = { bot: mine.bot, session: mine.id };
      else {
        const target = resolveTarget({ bot: botName, session: sessionName }, registry.bots, registry.sessionData.nested);
        if (typeof target === 'string') return target;
        to = { bot: target.bot.id, session: target.session?.id ?? null };
      }
      if (!re) {
        const route = routeMessage(registry.sessionData.nested, from, to, { bot: (id) => (teamOfParty({ bot: id }) ? registry.group(teamOfParty({ bot: id })!)?.name ?? id : registry.byId(id)?.name ?? id), session: (n) => n.name });
        if ('refuse' in route) return `Not sent. ${route.refuse}`;
      }
    }
    const kind = opts.done ? 'done' : opts.handover ? 'handover' : 'ask';
    const id = await this.post.send({ from, to, text, kind, re: re?.id ?? null, thread: re ? (re.thread ?? re.id) : null, forPerson: opts.forPerson ?? null, forwardRequest: opts.forwardRequest ?? null });
    return replyText({ id, to, state: 'delivered', text: '' }, this.post.nameOf(to));
  }

  /** Notes for a team's lead, told with its next turn in the team's chat. */
  private readonly teamNotes = new Map<string, string[]>();

  /** A team's chat as a place messages are delivered to (2.3.0): its lead answers there, in the team's own session. */
  teamBox(groupId: string): PostBox {
    return {
      relay: (text: string): Promise<string> => inRoom(groupId, async () => {
        const group = this.bots.group(groupId);
        if (!group) throw new Error('that team is gone');
        const lead = this.bots.byId(group.lead);
        if (!lead) throw new Error('the team has no lead');
        const notes = this.teamNotes.get(groupId) ?? [];
        this.teamNotes.delete(groupId);
        const n = await this.bots.groupSessionOf(group, lead);
        const at = Date.now();
        const view = this.app.workspace.getLeavesOfType(VIEW_TYPE_GROUP).map((l) => l.view).find((v): v is GroupView => v instanceof GroupView && v.teamId === groupId) ?? null;
        const card = view?.showIncoming(text) ?? null;
        const answer = (await runGroupMember(this, group, lead, n, `${notes.length ? `${notes.join('\n')}\n\n` : ''}${text}`, view && card ? (r) => view.askApproval(card, lead, r) : undefined, { lead: true })).trim();
        await this.bots.appendGroup(group, `> **Message to the team** · ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}: ${threadGist(text, 400)}\n\n**[[${lead.id}]]** · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}\n\n${answer}\n`, Date.now());
        if (card) await view!.paintIncomingAnswer(card, lead, answer);
        return answer;
      }),
      tellBot: (note: string): void => {
        this.teamNotes.set(groupId, [...(this.teamNotes.get(groupId) ?? []), note]);
      },
      sendAsPerson: async (text: string): Promise<void> => {
        await this.openGroup(groupId);
          const view = this.app.workspace.getLeavesOfType(VIEW_TYPE_GROUP).map((l) => l.view).find((v): v is GroupView => v instanceof GroupView && v.teamId === groupId);
          if (!view) throw new Error('Team unavailable');
          await view.sendFromCard(text);
      },
    };
  }

  /** claim (2.3.0): hold or let go of something a project shares with its tasks; without a name, what it holds now. */
  async claimFor(botId: string, sessionIdOf: string | null, name: string, note: string, release: boolean): Promise<string> {
    const self = sessionIdOf ? this.bots.nested(botId, sessionIdOf) : null;
    const scope = claimScope(this.bots.sessionData.nested, self);
    if (!scope) return 'Only an Agent Project and its tasks hold things for each other; this chat is not in a project.';
    const scopeKey = nestedKey(scope.bot, scope.id);
    const list = this.bots.claimsOf(scopeKey);
    const holderName = (key: string): string => {
      const k = parseKey(key);
      const n = k.bot && k.nested ? this.bots.nested(k.bot, k.nested) : null;
      return n ? `"${n.name}"` : key;
    };
    if (!name.trim()) return list.length ? `"${scope.name}" holds: ${list.map((c) => `"${c.name}" for ${holderName(c.holder)}${c.note ? ` (${c.note})` : ''}`).join('; ')}.` : `"${scope.name}" holds nothing right now.`;
    const me = nestedKey(botId, sessionIdOf!);
    const r = release ? releaseClaim(list, name, me) : claimIn(list, { name, holder: me, note: note.trim(), at: Date.now() }, holderName);
    if ('refuse' in r) return r.refuse;
    await this.bots.setClaims(scopeKey, r.claims);
    return release ? `Let go of "${name.trim()}".` : `You hold "${name.trim()}" in "${scope.name}" until you let it go (claim with release: true), or until this task closes.`;
  }

  async relayToBot(id: string, message: string, via?: string): Promise<string> {
    return (await this.botChatView(id)).relay(message, via);
  }

  /** A bot's chat on this computer: the open one, or one opened in the background with its conversation resumed. */
  async botChatView(id: string): Promise<ChatView> {
    const bot = this.bots.byId(id);
    if (!bot) throw new Error('that bot is no longer in the bots folder');
    // Its main chat: in its tab, parked at work, or opened without taking the person's focus.
    const view = (await this.botView(id))?.view ?? this.host.peek(id) ?? (await this.sessionInTab(id, null, { focus: false, background: true }));
    if (!view) throw new Error(`${bot.name}'s chat could not be opened`);
    return view;
  }

  /* ------------------------------------------------------ the phone window */

  private setUpPhoneWindow(): void {
    if (Platform.isDesktopApp) {
      this.phoneHost = new PhoneHost({
        load: (key) => this.app.loadLocalStorage(key) as unknown,
        save: (key, value) => this.app.saveLocalStorage(key, value),
        version: this.manifest.version,
        bots: () => this.bots.bots.map((b) => ({ id: b.id, name: b.name, lead: this.bots.lead?.id === b.id, bot: b })),
        source: (botId) => this.botChatView(botId),
        vault: () => this.app.vault.getName(),
      });
      this.app.workspace.onLayoutReady(() => void this.phoneHost?.apply());
    } else {
      this.phoneClient = new PhoneClient({
        load: (key) => this.app.loadLocalStorage(key) as unknown,
        save: (key, value) => this.app.saveLocalStorage(key, value),
        post: async (url, body) => {
          const r = await requestUrl({ url, method: 'POST', contentType: 'application/json', body, throw: false });
          return { status: r.status, text: r.text };
        },
        get: async (url) => {
          const r = await requestUrl({ url, method: 'GET', throw: false });
          return { status: r.status, text: r.text };
        },
        deviceName: () => (Platform.isTablet ? 'Tablet' : Platform.isIosApp ? 'iPhone' : 'Android phone'),
      });
    }
    this.registerObsidianProtocolHandler(PAIR_ACTION, (params) => void this.acceptPairing(params));
  }

  /** The QR code from the computer's settings, opened on the phone. */
  private async acceptPairing(params: Record<string, string | undefined>): Promise<void> {
    const client = this.phoneClient;
    if (!client) {
      new Notice('This link pairs a phone. Scan the code with your phone\'s camera instead.');
      return;
    }
    const offer = offerFromParams(params);
    if (!offer) {
      new Notice('That pairing link is incomplete. Make a new one in the ICOR Agents settings on your computer.');
      return;
    }
    client.pair(offer);
    this.phoneLinkChanged();
    new Notice(`Paired with ${offer.name.replace(/\+/g, ' ')}.`, 4000);
    // The result of the first try shows in the settings, where it can be read in full and tried again.
    const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
    setting?.open();
    setting?.openTabById(this.manifest.id);
  }

  /** Every open chat follows the computer, or stops following it. */
  phoneLinkChanged(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
      if (leaf.view instanceof ChatView) leaf.view.phoneLinkChanged();
    }
    // The Bots tab drops its "pair this phone" line, and lists the computer's bots.
    this.bots.trigger('changed');
    this.refreshComputerBots();
  }

  /**
   * A PAIRED PHONE LISTS THE COMPUTER'S BOTS (1.2.7). Feedback, 2026-12-02: "bots
   * are not syncing. on my phone is one additional bot with different image
   * than is on my local machine which would be canon". The phone read its
   * own copy of the Bots folder, which Sync fills in its own time. Now the
   * list, names, faces and pictures come from the computer that runs them,
   * kept for when it can't be reached, and asked again when the phone comes
   * back to Obsidian or reaches the computer.
   */
  private followComputerBots(): void {
    const client = this.phoneClient;
    if (!client) return;
    this.refreshComputerBots();
    const off = client.onState((s) => {
      if (s === 'live') this.refreshComputerBots();
    });
    this.register(off);
    this.registerDomEvent(document, 'visibilitychange', () => {
      if (document.visibilityState === 'visible') this.refreshComputerBots();
    });
  }

  private refreshComputerBots(): void {
    const client = this.phoneClient;
    if (!client) return;
    this.bots.setCanon(client.cachedBots());
    if (!client.host()) return;
    void client.refreshBots().then(
      (list) => this.bots.setCanon(list),
      () => undefined, // Not reachable now: the last list stays.
    );
  }

  /** A bot's details, in the right sidebar (on a phone, a tab: paneLeaf). */
  async openBotDetails(id: string): Promise<void> {
    // test.23: with Context there, a bot's details are its Session beside its chat
    const host = (window as unknown as { icorContext?: { owner: string | null } }).icorContext;
    if (this.sessionPart && host?.owner && !Platform.isMobile) {
      await this.openBot(id);
      this.sessionPart.show({ open: true, title: this.bots.byId(id)?.name ?? '' });
      return;
    }
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_BOT_DETAILS)[0] ?? null;
    if (leaf?.view instanceof BotDetailsView) {
      leaf.view.showBot(id);
    } else {
      leaf = this.paneLeaf();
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
    // The Bots tab redraws in its compact or full form.
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_BOTS)) (leaf.view as { render?: () => void }).render?.();
    // A changed path or PATH entry changes what detection finds.
    void this.refreshDetections();
    /* The readout strip is repainted only on an event and on the one-second
       tick, and the tick runs ONLY while a turn is streaming. Without this a
       readout switched on from settings would not appear until the next
       message, which reads exactly like the switch not working. */
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
      const view = leaf.view;
      if (view instanceof ChatView) {
        view.repaintFacts();
        view.syncSimpleMode();
      }
    }
  }

}
