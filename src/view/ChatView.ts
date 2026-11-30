/* One tab, one conversation. The view owns its DOM and its session and nothing
 * else; it never imports a provider SDK, only the Provider seam that wraps
 * whichever runtime answers. */

import { FileView, ItemView, MarkdownView, Menu, Notice, Platform, TFile, normalizePath, setIcon, setTooltip } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import { registerBotTabIcon } from '../bots/tabIcon';
import { QUIET_MS, parseReflection, reflectionPrompt, worthReflecting } from '../bots/journal';
import { VIEW_TYPE_CHAT } from '../constants';
import { TERMINAL_VIEW_TYPE, handoffUnavailableReason, terminalHoldsSession, terminalInstalled, terminalLeafFor, terminalState } from './handoff';
import { remoteControlDisplayName } from '../remoteControl/displayName';
import { remoteControlCommandLine } from '../remoteControl/command';
import type { CommandPlatform } from '../remoteControl/command';
import { remoteControlEligibility } from '../remoteControl/disqualifiers';
import type { Eligibility } from '../remoteControl/disqualifiers';
import { launchRemoteControlTerminal } from '../remoteControl/launch';
import { realLaunchPorts } from '../remoteControl/adapters';
import { heldSessionsHas } from '../remoteControl/held';
import { handoffActionPaint, paneHeaderTarget, remoteControlActionPaint } from './paneActions';
import type { ActionPaint, RemoteControlPaintState } from './paneActions';
import { iconButton } from './dom';
import { isSessionId } from '../model/sessionId';
import { ChatStore } from '../state/store';
import { StreamRenderer } from './stream/StreamRenderer';
import type { Composer } from './composer/Composer';
import type { Statusline } from './composer/Statusline';
import { buildPane } from './pane';
import { renderChipTray } from './SubagentView';
import { ArchiveWriter } from '../archive/writer';
import type { ArchiveVault } from '../archive/writer';
import { sessionIdsFromFrontmatter } from '../archive/resume';
import { FACT_VISIBILITY } from '../model/settings';
import { SDK_VERSION } from '../constants';
import {
  listFolders, listProperties, listTags, readContext, resolveFolder, resolveProperty, resolveTag,
  resolveWikilink, selectionRangeLabel, withContext, linkedFromNote, linksToNote,
} from './context';
import type { NoteContext } from './context';
import { baseOf, contextPickId, folderOf, previewText } from '../model/context';
import type { ContextPick, ContextRef } from '../model/context';
import { linkedIdParts } from '../model/context';
import { wikilinksIn } from './composer/mention';
import { ContextModal, contextIcon } from './ContextModal';
import { renderPinTray } from './PinTray';
import { isPinned, pinFirstPrompt, pinsFromState, pinsToState, togglePin, unpin } from '../model/pins';
import type { PinnedPrompt } from '../model/pins';
import type { TrayChip } from './composer/Composer';
import { cliModule, missingProviderMessage, providerFor } from '../provider/registry';
import { launchModelFor } from '../model/catalogCache';
import { captureFolders, captureFrontmatter, capturePath, dailyNotesFolderOf, scratchFolder, uniquePath } from '../model/scratchpad';
import { localDate } from '../model/format';
import { approvalEvent } from '../provider/questions';
import { isProviderId } from '../provider/types';
import type { Provider, ProviderId, ProviderSession, SessionHooks, SessionStore } from '../provider/types';
import { authTruthLine, describeAuthTruth } from '../provider/types';
import { splitExtraPath } from '../provider/extraPath';
import {
  BACKEND_LABEL, DEFAULT_MODEL_FOR, MOBILE_TOOLS, MODEL_PROVIDER_NAMES, WriteApprovalGate,
  anthropicModelDisplayName, createModelProvider, effectiveBackend, loadOwnKeySettings, missingKeyMessage,
  readProviderKey, resolveTransports, runOwnKeyTurn, secretStorageOf,
} from '../engine';
import type { EngineChoice, EngineMessage, OwnKeyHooks, OwnKeySettings } from '../engine';
import { renderEngineStatus } from './EngineStatus';
import { EMPTY_VAULT_CONTEXT, readVaultContext, vaultContextParts, vaultSystemPrompt } from '../vault/vaultContext';
import type { VaultContext } from '../vault/vaultContext';
import { vaultToolsContextFor } from './ownKeyVault';
import type { ChatEvent, EffortName, PermissionModeName, TurnContext, TurnImage } from '../model/types';
import { NO_FOLLOW_UPS, followUpSent, selfStartedTurn, turnAborted, turnEnded } from '../model/followups';
import type { FollowUpState } from '../model/followups';
import { applyStatusBarClearance } from './statusbar';
import type { Attachment } from './composer/Composer';
import type IcorChatPlugin from '../main';
import type { ActionTarget } from './stream/StreamRenderer';
import { bindActions } from './actions';
import type { Bot } from '../bots/format';
import { BOT_PERMISSIONS } from '../bots/format';
import { maskSecrets } from '../safety/secrets';
import { RECENT_CAP, assignedSkills, botInstructions, firstMessagePreamble, leadAgents } from '../bots/instructions';
import type { LeadAgent } from '../bots/instructions';
import type { LoggedTurn } from '../bots/conversation';
import { touchedPaths } from '../bots/conversation';
import { BotFace } from '../bots/faceView';
import type { FaceState } from '../bots/faceView';
import { VoiceCall } from '../voice/call';
import type { CallPhase } from '../voice/call';
import { obsidianBridge } from '../obsidian/bridge';
import { ASK_BOT_WAIT_MS, renderCall, spokenPart, spokenRequest, voiceReply } from '../voice/protocol';
import { answerNote, botMentionsIn, botRef, handOverText } from '../bots/mentions';
import { shapeOfTool } from '../bots/work';
import type { CallLine, CallRecord } from '../voice/protocol';
import { CallIsland } from '../voice/island';
import { connectorProblem, connectorWhere } from '../connectors/connectors';
import { domainFor } from '../connectors/logos';
import type { Connector } from '../connectors/connectors';
import type { ConnectorRequest } from '../provider/types';
import { usageRow } from '../usage/usage';
import type { UsageBilling } from '../usage/usage';
import { botColour, botShape, faceIconSvg } from '../bots/face';
import { callContext, callLength, callRecapPrompt, cleanRecap, splitCallContext } from '../voice/protocol';
import type { ReplyAction, ReplyActionContext } from './actions';

/** The newest slice of a stored conversation painted on resume. */
const REPLAY_CAP = 400;
/** How much of the session file the archive reads back. */
const ARCHIVE_READ_CAP = 5000;
/** The plain state a session shows while handed off to a terminal running Remote Control. */
/** One line of the conversation as this tab heard it, in order. */
interface TranscriptEntry {
  role: 'user' | 'assistant';
  text: string;
  /** Monotonic position in the conversation. */
  index: number;
  at: number;
}

/** How long the lead waits for a bot it asked (ask_bot) before leaving it to finish in its own chat. */
const ASK_OTHER_WAIT_MS = 4 * 60 * 1000;

const REMOTE_CONTROL_BANNER_TEXT =
  'This chat is open in a terminal with Remote Control. Continue it in the Claude app on your phone, or bring it back here.';

/** 14:05, for a line in a bot's conversation note. */
function hhmm(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export class ChatView extends ItemView {
  private readonly store = new ChatStore();
  private stream: StreamRenderer | null = null;
  private composer: Composer | null = null;
  private session: ProviderSession | null = null;
  /* WHICH RUNTIME THIS TAB TALKS TO. Fixed for the life of the conversation:
   * the session id, the store and the mode vocabulary all belong to the
   * provider, so a mid-conversation switch would be a resume into a runtime
   * that never had the session. Chosen from settings at construction, read
   * back from leaf state on a reopen. */
  private provider: ProviderId;
  private column: HTMLElement | null = null;
  private scroller: HTMLElement | null = null;
  private statusline: Statusline | null = null;
  private context: NoteContext | null = null;
  private contextPinned = true;
  /* WHAT THE NEXT MESSAGE CARRIES besides the open note: notes and groups
   * picked from the `+` menu. Per message, like the images - sent once and
   * cleared. Notes named with `[[` in the text are added at send time, so
   * typing a link and picking a note from the menu end in the same place. */
  private refs: ContextRef[] = [];
  /** The last sent turn's group refs, so a chip in the transcript can open its list. */
  private readonly sentGroups = new Map<string, ContextRef>();
  private lastMarkdownView: MarkdownView | null = null;
  private lastFileLeaf: WorkspaceLeaf | null = null;
  private resumeSessionId: string | null = null;
  private tick: number | null = null;
  /** The conversation as this tab heard it: the archive and the pins read it. */
  private readonly transcript: TranscriptEntry[] = [];
  /* THE PINS. The first prompt is pinned by the plugin, the rest by the user,
   * and the list lives on the leaf state so a reopened tab keeps it. `pinsEl`
   * is rung 0; `openPins` is which rows are unfolded, owned here so a repaint
   * never folds a pin the user just opened. */
  private pins: PinnedPrompt[] = [];
  private readonly openPins = new Set<string>();
  private pinsEl: HTMLElement | null = null;
  private readonly blockIndex = new Map<string, number>();
  private turnCounter = 0;
  /** One catalogue fetch per session; a resumed tab re-asks on its own init. */
  private modelCatalogLoaded = false;
  /* THE MODEL PICKED BEFORE THE SESSION EXISTS. `changeModel` used to reach
     only a live session, so a pick made before the first message went
     nowhere and the launch took the settings value: the same defect the
     permission mode had, in the model's clothes (Tom, 2026-09-06). The
     picker writes here; the launcher reads here. Cleared when the runtime
     changes, since a model id means something to one runtime. */
  private chosenModel: string | null = null;
  private readonly taskPrompts = new Map<string, string>();
  private chipTray: HTMLElement | null = null;
  private startedAt = Date.now();
  /**
   * A message to send the moment the pane is open: the handover text of a
   * conversation CONTINUED from another runtime's archive. One shot; never
   * persisted in the leaf state, or a reload would send it twice.
   */
  private handover: string | null = null;
  /** The archive folder this conversation continued from, for the manifest. */
  private continuedFrom: string | null = null;
  /* THE HAND-OFF TO THE TERMINAL. One header action, repainted whenever the
     answer to "can this pane be handed over" changes; one in-flight resume,
     so the swap back and the launcher can both ask for the same thread
     without starting it twice. */
  private handoffAction: HTMLElement | null = null;
  /* THE HAND-OFF TO REMOTE CONTROL. A different shape from the terminal
     hand-off above: this pane keeps its OWN copy of the session id and stays
     open, showing a plain state, instead of swapping its leaf away. Read
     back from leaf state so a reopened tab keeps the banner rather than
     silently reappearing over a session an external terminal still holds. */
  private remoteControlAction: HTMLElement | null = null;
  private remoteControlHandedOff = false;
  /* THE PANE'S OWN COPY OF THE THREE HEADER ACTIONS (Tom, 2026-09-07): Obsidian
     hides `.view-header` entirely in a sidebar, and a chat opens in the right
     sidebar by default (`leafRoute.ts`), so the host icons above are
     unreachable there without ever being disabled or hidden BY THIS PLUGIN -
     the host hides their container. `paneHeaderEl` is a second row, painted
     inside `.aic-root` itself (never inside the host header, so a theme that
     hides the header cannot hide this too), shown only while
     `paneHeaderTargetNow()` says 'in-pane' - see `trackPaneHeaderVisibility`.
     Each in-pane button is painted by the exact same call that paints its
     host twin, in `paintHandoffAction`/`paintRemoteControlAction` below, so
     the two can never show a different label for the same state. */
  private paneHeaderEl: HTMLElement | null = null;
  private handoffActionInPane: HTMLElement | null = null;
  private remoteControlActionInPane: HTMLElement | null = null;
  /** The id handed off, kept even after `dispose()` clears the session's own. */
  private remoteControlSessionId: string | null = null;
  private resuming: { id: string; done: Promise<void> } | null = null;
  /** Every provider session id this tab has held, oldest first. */
  private readonly sessionIds: string[] = [];
  private readonly events: ChatEvent[] = [];
  private archiving = false;
  /* THE MODE THIS TAB IS IN, which is not the same thing as the mode SETTINGS
   * start new tabs in.
   *
   * `ensureSession` used to launch with `settings.defaultPermissionMode`
   * directly, so a mode picked in the composer BEFORE the first message was
   * dropped on the floor: the picker called `setPermissionMode` on a session
   * that did not exist yet, nothing remembered the choice, and the session then
   * launched in the settings mode. Combined with the CLI's refusal to enter
   * bypass at runtime without the launch flag, that is the whole of "clicking
   * Bypass does not bypass". The picker writes here; the launcher reads here. */
  private permissionMode: PermissionModeName;
  /* FOLLOW-UPS the CLI is holding. Pure bookkeeping in model/followups.ts,
     measured behaviour at the top of provider/claude/session.ts. */
  private followUps: FollowUpState = NO_FOLLOW_UPS;
  /** Repaints the status-bar clearance when the window or the bar changes size. */
  private clearanceObserver: ResizeObserver | null = null;
  /* THE FINISH BADGE on this leaf's tab header, set when a turn ends out of
   * sight and cleared when the leaf is looked at again. Held as the element
   * the class went on, so the clear never has to find it. */
  private badgedTab: HTMLElement | null = null;
  /* THE OWN-KEY ENGINE (`chat-mobile-engine-spec-v1.md` §3/§4, Felix,
   * 2026-09-06). Fixed for the life of this tab, the same way `provider` is:
   * chosen at construction, never switched mid-conversation. `engine` is
   * ORTHOGONAL to `provider` - the own-key engine is not a `ProviderId`
   * (Mack's own-key facade in `src/engine/` is a deliberately separate seam
   * from `src/provider/`) - so a tab on the own-key engine still carries a
   * `provider` value nothing ever opens; `ensureSession()` is simply never
   * called for one. */
  private readonly engine: EngineChoice;
  /** The running message list `runOwnKeyTurn` reads and returns; empty until
   * the first message. Never touched when `engine !== 'own-key'`. */
  private ownKeyHistory: EngineMessage[] = [];
  /** "Write tools ask once per session" (spec §5): one gate for the whole
   * conversation, not one per call - the same object every turn reuses. */
  private readonly ownKeyWriteGate = new WriteApprovalGate();
  /** The running turn's abort controller, for Stop. Null when idle. */
  private ownKeyAbort: AbortController | null = null;
  /** Serialises own-key turns sent while one is already running - the
   * software equivalent of the CLI's own mid-turn queue (§5.1 of the
   * composer note above `paintTail`), since a raw API call has no queue of
   * its own to hold a follow-up in. */
  private ownKeyChain: Promise<void> = Promise.resolve();
  /** Rung above the pins; painted by `renderEngineStatus`. Null until `onOpen`. */
  private engineStatusEl: HTMLElement | null = null;
  /** What the vault says about itself (AGENTS.md, skills, schema), read on
   * open and again before the first own-key message of a conversation. */
  private vaultContext: VaultContext = EMPTY_VAULT_CONTEXT;
  /* THE BOT this tab talks to, by its folder's name in the Bots folder; null
     for a plain chat. A bot has one ongoing conversation: its id rides the
     leaf state with the session id, and its words go into its own notes. */
  private botId: string | null = null;
  /** The bot's instructions and the lead's helpers, read from its files before the session starts. */
  private botContext: { instructions: string; agents: Record<string, LeadAgent> | null } | null = null;
  /** Codex takes no extra instructions: the bot's words travel ahead of the first message instead. */
  private botPreambleOwed = false;
  /** How many transcript entries are already in the bot's conversation notes. */
  private botLogged = 0;
  /** Up to where the bot has looked back at this conversation for its journal, and the quiet timer before the next look. */
  private reflected = 0;
  private reflectTimer: number | null = null;
  /** How many events the bot's notes have looked at for what it worked on. */
  private botEventsLogged = 0;
  private botFace: BotFace | null = null;
  /* A VOICE CALL WITH THIS TAB'S BOT (src/voice/). The voice relays: each
     request it passes on is sent here like a typed message (marked 🎙), and
     the answer goes back to be spoken. `voiceWait` is the request in flight. */
  private call: VoiceCall | null = null;
  private callAction: HTMLElement | null = null;
  private callActionInPane: HTMLElement | null = null;
  private callBar: HTMLElement | null = null;
  private callFace: BotFace | null = null;
  /** The call at the top of the screen, while one is on (the Call at the top of the screen setting). */
  private island: CallIsland | null = null;
  /** Set when the tab closes: a call still starting stops there. */
  private closing = false;
  private callTimer: number | null = null;
  private voiceWait: { before: number; resolve: (spoken: string) => void; timer: number; late: boolean } | null = null;
  /* MENTIONS (0.20). `relayWaiters`: messages handed to this tab's bot from
     another chat, answered in turn. `mentionNotes`: what mentioned bots
     answered, told to this tab's bot with the next message. */
  private readonly relayWaiters: Array<{ before: number; resolve: (answer: string) => void }> = [];
  private mentionNotes: string[] = [];

  constructor(leaf: WorkspaceLeaf, private readonly plugin: IcorChatPlugin) {
    super(leaf);
    this.permissionMode = plugin.settings.defaultPermissionMode;
    this.provider = plugin.settings.defaultProvider;
    /* Mobile has no Node runtime and so no Claude Code / Codex child process
     * to spawn at all - the radio in Settings offers only "My own API key"
     * there (`EngineSection.ts`) and this constructor honours that even if
     * a stale desktop choice is sitting in local storage from before the
     * device changed. Desktop reads the member's own radio, defaulting to
     * Claude Code the way every pane before this feature did. */
    this.engine = Platform.isDesktopApp ? loadOwnKeySettings(this.app).engine : 'own-key';
  }

  /** The runtime behind this tab. Never a Claude type: the seam is the whole contract. */
  private get runtime(): Provider | null {
    return providerFor(this.provider);
  }

  /** The runtime's session record, or null for a protocol without one.
   * Always null on the own-key engine: it has no `ProviderId` runtime
   * behind it, so `this.provider`'s store would be a stranger's - a Claude
   * or Codex session list this conversation never wrote a line into. */
  private get sessionStore(): SessionStore | null {
    if (this.engine === 'own-key') return null;
    return this.runtime?.store ?? null;
  }

  /** The runtime this pane needs, or the words for why it cannot be had. */
  private requireRuntime(): Provider | null {
    const runtime = this.runtime;
    if (runtime) return runtime;
    this.store.apply({ kind: 'error', message: missingProviderMessage(this.provider), stream: null });
    return null;
  }

  /** The own-key engine's model, in words - `anthropicModelDisplayName` when
   * the price table names it, the raw id otherwise (always true for
   * OpenRouter, whose free-text model field this table never carries). */
  private ownKeyModelLabel(settings: OwnKeySettings): string {
    const model = settings.model.trim() || DEFAULT_MODEL_FOR[settings.provider];
    return settings.provider === 'anthropic' ? (anthropicModelDisplayName(model) ?? model) : model;
  }

  /**
   * The one line above the pins (`chat-mobile-engine-spec-v1.md` §4's "one
   * line ... in the chat header"): which engine this conversation runs on,
   * and for Claude Code, the desktop auth truth. Repainted after `onOpen`
   * and again the moment a Claude session's `system`/`init` message answers
   * `authSource` (see `onEvent`'s `'session'` case).
   */
  private refreshEngineStatus(): void {
    /* AN ICON, NOT A LINE (Tom, 2026-11-30: "it's not disappearing and looks
       like the interface is broken. if needed, add an icon with a color
       indicator and if hovered or clicked show a tool tip"). The words live
       in the tooltip and in a small card on click; the dot says the state:
       green subscription, amber API key (billed per use), grey not known
       until the first message, red no Claude Code, blue the own-key engine. */
    if (this.engineStatusEl) renderEngineStatus(this.engineStatusEl, null);
    const text = this.engineLine();
    const status = this.engineState();
    for (const btn of [this.authAction, this.authActionInPane]) {
      if (!btn) continue;
      btn.dataset.status = status;
      btn.addClass('aic-auth-dot');
      btn.setAttr('aria-label', text);
      setTooltip(btn, text);
    }
    if (this.authPop) this.authPop.setText(text);
  }

  /**
   * One row for the usage overview (0.38.0): this turn's tokens, and a cost
   * only for a billed turn that reported one. Claude Code on a subscription
   * also reports a dollar figure, but it is what the turn would have cost on
   * the API, not what was spent: it is left out.
   */
  private recordUsage(inputTokens: number, outputTokens: number, cacheReadTokens: number, reportedCostUsd: number | null, ownKeyModel: string | null = null): void {
    let billing: UsageBilling = 'unknown';
    if (this.engine === 'own-key') billing = 'billed';
    else if (this.provider === 'claude') {
      const kind = describeAuthTruth(this.plugin.detections.claude?.found, this.session?.authSource ?? 'unknown').kind;
      billing = kind === 'subscription' ? 'subscription' : kind === 'api-key' ? 'billed' : 'unknown';
    }
    // The model the session says it ran, else the one it was started with.
    const model = this.engine === 'own-key' ? ownKeyModel : (this.store.state.model ?? launchModelFor(this.chosenModel, this.plugin.modelFor(this.provider)) ?? null);
    void this.plugin.usage.append(usageRow({
      at: Date.now(), bot: this.botId, engine: this.engine === 'own-key' ? 'own-key' : this.provider, model,
      inputTokens, outputTokens, cacheReadTokens, reportedCostUsd, billing,
    }));
  }

  /** The sign-in's state as one of INKLINE's status names, for the dot. */
  private engineState(): 'positive' | 'caution' | 'negative' | 'info' | 'neutral' {
    if (this.engine === 'own-key') return 'info';
    const state = describeAuthTruth(this.plugin.detections.claude?.found, this.session?.authSource ?? 'unknown');
    return state.kind === 'subscription' ? 'positive' : state.kind === 'api-key' ? 'caution' : state.kind === 'not-found' ? 'negative' : 'neutral';
  }

  private authAction: HTMLElement | null = null;
  private authActionInPane: HTMLElement | null = null;
  private authPop: HTMLElement | null = null;

  /** A click shows the same words as the tooltip in a small card under the icon; a click anywhere else, or Escape, closes it. */
  private toggleAuthPop(anchor: HTMLElement): void {
    if (this.authPop) {
      this.closeAuthPop();
      return;
    }
    const pop = activeDocument.body.createDiv({ cls: 'aic-auth-pop', attr: { role: 'status' } });
    pop.setText(this.engineLine());
    const r = anchor.getBoundingClientRect();
    pop.setCssProps({ '--aic-pop-top': `${Math.round(r.bottom + 6)}px`, '--aic-pop-right': `${Math.round(activeWindow.innerWidth - r.right)}px` });
    this.authPop = pop;
    const close = (ev: Event) => {
      if (ev instanceof KeyboardEvent && ev.key !== 'Escape') return;
      if (ev instanceof MouseEvent && (pop.contains(ev.target as Node) || anchor.contains(ev.target as Node))) return;
      this.closeAuthPop();
    };
    this.authPopClose = close;
    window.setTimeout(() => {
      activeDocument.addEventListener('mousedown', close, true);
      activeDocument.addEventListener('keydown', close, true);
    }, 0);
  }

  private authPopClose: ((ev: Event) => void) | null = null;

  private closeAuthPop(): void {
    this.authPop?.remove();
    this.authPop = null;
    if (this.authPopClose) {
      activeDocument.removeEventListener('mousedown', this.authPopClose, true);
      activeDocument.removeEventListener('keydown', this.authPopClose, true);
      this.authPopClose = null;
    }
  }

  /** Which engine this conversation runs on, and for Claude Code the desktop auth truth. */
  private engineLine(): string {
    if (this.engine === 'own-key') {
      const settings = loadOwnKeySettings(this.app);
      return `My own key engine: ${MODEL_PROVIDER_NAMES[settings.provider]}, ${this.ownKeyModelLabel(settings)}.`;
    }
    // This TAB's own truth only - never a value borrowed from another open
    // conversation, which could be running with a different sign-in.
    const found = this.plugin.detections.claude?.found;
    const state = describeAuthTruth(found, this.session?.authSource ?? 'unknown');
    return authTruthLine(state);
  }

  /**
   * What the vault says about itself, re-read through the adapter (a hidden
   * folder fires no vault event, so this is a read, never a subscription).
   * The empty state shows what was found.
   */
  private async refreshVaultContext(): Promise<void> {
    this.vaultContext = await readVaultContext(this.app.vault.adapter);
    if (this.stream?.isEmpty) this.stream.renderEmptyVault(vaultContextParts(this.vaultContext));
    this.refreshSlashCommands();
  }

  /* WHAT "/" LISTS. The runtime's own list once its session reports it (or
     the last list it reported, kept by the plugin, before then), plus the
     vault's skills, which are read here and need no session. Own-key has
     no runtime commands: its list is the skills alone. */
  private sessionCommands: string[] = [];
  private refreshSlashCommands(): void {
    const runtime = this.engine === 'own-key' ? [] : this.sessionCommands.length ? this.sessionCommands : this.plugin.commandsFor(this.provider);
    this.composer?.setSlashCommands([...runtime, ...this.vaultContext.skills.map((s) => s.name)]);
  }

  /** The runtime's command list, asked for as soon as its process is up. */
  private async loadSessionCommands(): Promise<void> {
    const names = (await this.session?.supportedCommands?.()) ?? [];
    if (!names.length) return;
    this.sessionCommands = names;
    void this.plugin.rememberCommands(this.provider, names);
    this.refreshSlashCommands();
  }

  override getViewType(): string {
    return VIEW_TYPE_CHAT;
  }

  override getDisplayText(): string {
    return this.bot?.name ?? 'AI chat';
  }

  override getIcon(): string {
    return this.tabIcon ?? (this.botId ? 'bot' : 'messages-square');
  }

  /** The icon registered for this bot's tab: its still face, shape and colour (null: the plain bot icon). */
  private tabIcon: string | null = null;

  /**
   * The tab shows the bot's own still face in its colour, so a bot's chat is
   * found by its look (Tom, 2026-11-30). A bot with a picture keeps the plain
   * icon. The icon id carries the face's look, so a change draws anew.
   */
  private paintTabIcon(): void {
    const bot = this.bot;
    const id = bot ? registerBotTabIcon(this.app, bot) : null;
    if (id === this.tabIcon) return;
    this.tabIcon = id;
    const leaf = this.leaf as unknown as { updateHeader?: () => void; tabHeaderInnerIconEl?: HTMLElement };
    if (typeof leaf.updateHeader === 'function') leaf.updateHeader();
    else if (leaf.tabHeaderInnerIconEl) setIcon(leaf.tabHeaderInnerIconEl, this.getIcon());
  }

  /** The bot this tab talks to, as its files say now; null for a plain chat. */
  get bot(): Bot | null {
    return this.plugin.bots.byId(this.botId);
  }

  /** The bot's id, for the router that opens one tab per bot. */
  get heldBotId(): string | null {
    return this.botId;
  }

  /** A turn is running: such a tab is never closed as a duplicate. */
  get isBusy(): boolean {
    return this.store.state.status === 'streaming';
  }

  /**
   * Both hand-offs, also in the pane's own "More options" menu - a keyboard
   * user, or anyone whose theme buries the header icons some other way,
   * still has a path (Tom, 2026-09-07, fix step 2). Same paint objects the
   * header icons use, so a disabled row here names the exact same reason a
   * disabled icon would have shown.
   */
  override onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu(menu, source);
    const handoffPaint = handoffActionPaint(this.handoffReason());
    menu.addItem((item) => {
      item.setTitle(handoffPaint.label).setIcon(handoffPaint.icon).setDisabled(handoffPaint.disabled);
      if (!handoffPaint.disabled) item.onClick(() => void this.continueInTerminal());
    });
    if (Platform.isDesktopApp && this.plugin.settings.remoteControl) {
      const rcPaint = remoteControlActionPaint(this.remoteControlPaintStateNow());
      menu.addItem((item) => {
        item.setTitle(rcPaint.label).setIcon(rcPaint.icon).setDisabled(rcPaint.disabled);
        if (!rcPaint.disabled) item.onClick(() => this.onRemoteControlAction());
      });
    }
  }

  override async onOpen(): Promise<void> {
    /* The pane skeleton comes from `buildPane`, which the computed-style
       fixture calls too. This method used to build the tree while the fixture
       built a replica, so the census assertion that guards rung order and the
       statusline's nesting could not fail against THIS file: undoing that
       nesting here left the suite 144/144 green. One function, one tree. */
    const pane = buildPane(this.contentEl, {
      composer: {
        streaming: false,
        mode: this.permissionMode,
        // The model setting is Claude's: a Claude id handed to another runtime
        // is a request it cannot honour and a label that lies (seen live as
        // OPUS on a Codex pane, 2026-09-04).
        model: this.plugin.modelFor(this.provider),
        effort: this.plugin.settings.effort,
        provider: this.provider,
        // A resumed pane is already a conversation; a fresh one may still choose.
        providerLocked: this.resumeSessionId !== null,
        // The own-key engine has no runtime picker, no permission modes and
        // no reasoning effort - see `ComposerState.hideRuntimeControls`'s own doc.
        hideRuntimeControls: this.engine === 'own-key',
      },
      callbacks: {
        onSubmit: (text, attachments) => void this.submit(text, attachments),
        onStop: () => void this.stop(),
        onModeChange: (mode) => void this.changeMode(mode),
        onModelChange: (model) => void this.changeModel(model),
        onEffortChange: (effort) => this.changeEffort(effort),
        onNotice: (message) => new Notice(message),
        readPreview: (path) => this.readPreview(path),
        onAddContext: (pick) => this.addPick(pick),
        onProviderChange: (provider) => this.changeProvider(provider),
      },
      facts: () => FACT_VISIBILITY,
    });
    this.scroller = pane.scroller;
    this.column = pane.column;
    this.pinsEl = pane.pins;
    this.chipTray = pane.chipTray;
    this.composer = pane.composer;
    this.statusline = pane.statusline;
    this.engineStatusEl = pane.engineStatus;
    this.refreshEngineStatus();

    this.stream = new StreamRenderer(this.app, this, this.column, '', {
      onApproval: (toolUseId, choice) => {
        // A stale button after the hand-off (Vex L1): `disablePendingApprovals`
        // greys these out the moment a hand-off paints, but a click that
        // still lands here must say so rather than silently no-op. Scoped to
        // the hand-off specifically - a null session for any OTHER reason
        // keeps the original silent no-op, unchanged.
        if (!this.session && this.remoteControlHandedOff) {
          new Notice('Decide this in the terminal - the session moved to Remote Control.');
          return;
        }
        this.session?.answerApproval(toolUseId, choice);
      },
      onQuestion: (toolUseId, answer) => {
        if (!this.session && this.remoteControlHandedOff) {
          new Notice('Answer this in the terminal - the session moved to Remote Control.');
          return;
        }
        this.session?.answerQuestion?.(toolUseId, answer);
      },
      onOpenContextGroup: (label) => {
        const ref = this.sentGroups.get(label);
        if (ref) new ContextModal(this.app, ref).open();
      },
      onTogglePin: (key, text) => this.togglePinFor(key, text),
      actionsFor: (target) => this.actionsFor(target),
      renderHost: {
        openFile: (path) => void this.openPath(path),
        openWebLink: (url) => void this.plugin.openWebLink(url),
      },
    });
    this.registerBuiltInActions();
    this.composer?.setProviders(this.plugin.detectedProviders());
    this.composer?.setModeDetail(this.runtime?.modeLabel?.(this.permissionMode) ?? null);
    if (!this.runtime) this.requireRuntime();
    this.stream.renderEmptyState();
    this.renderBotIntro();
    this.renderPins();
    /* Not awaited: the pane opens on the vault's own timing, and the empty
       state names what the vault holds when the adapter answers. */
    void this.refreshVaultContext();
    void this.fillResumeRows();
    this.registerEvent(this.plugin.bots.on('renamed', (from: unknown, to: unknown) => {
      if (typeof from === 'string' && typeof to === 'string' && from === this.botId) {
        this.botId = to;
        this.paintTabIcon();
        this.app.workspace.requestSaveLayout();
      }
    }));
    this.registerEvent(this.plugin.bots.on('changed', () => this.onBotsChanged()));
    this.paintTabIcon();
    this.paintMentionBots();
    /* THE IN-PANE ROW FIRST, so it is the first child of `.aic-root` and the
       host actions' click handlers exist by the time either surface can
       reach them. `pane.root` (== `this.contentEl`) is emptied and rebuilt
       once, by `buildPane` above, and never again for the life of this view -
       prepending here is stable for the pane's whole lifetime. */
    this.paneHeaderEl = pane.root.createDiv({ cls: 'aic-pane-header' });
    pane.root.prepend(this.paneHeaderEl);
    // The sign-in, as an icon with a coloured dot (the words in its tooltip), first in both rows.
    this.authAction = this.addAction('key-round', 'Sign-in', (ev) => this.toggleAuthPop(ev.currentTarget as HTMLElement));
    this.authActionInPane = iconButton(this.paneHeaderEl, 'key-round', 'Sign-in', (ev) => this.toggleAuthPop(ev.currentTarget as HTMLElement));
    this.refreshEngineStatus();
    this.handoffAction = this.addAction('terminal', 'Continue in the terminal', () => void this.continueInTerminal());
    this.handoffActionInPane = iconButton(
      this.paneHeaderEl, 'terminal', 'Continue in the terminal', () => void this.continueInTerminal(),
    );
    this.paintHandoffAction();
    this.remoteControlAction = this.addAction('smartphone', 'Continue on your phone', () => void this.onRemoteControlAction());
    this.remoteControlActionInPane = iconButton(
      this.paneHeaderEl, 'smartphone', 'Continue on your phone', () => void this.onRemoteControlAction(),
    );
    this.paintRemoteControlAction();
    this.paintCallButton();
    this.trackPaneHeaderVisibility();
    /* LANDING BACK FROM THE TERMINAL. `Back to chat` swaps the leaf with
       `{ resumeSessionId, provider }` and nothing else, and the pane used to
       land on its home screen with the id stored and nothing replayed. A swap
       that arrives after the layout is ready is a hand-off (or the launcher,
       which resumes again and finds the same thread in flight); a pane
       restored at Obsidian start is not, and it waits for a click, because a
       CLI process is started by the user and never by a restore. */
    if (this.resumeSessionId && !this.session && this.app.workspace.layoutReady) {
      void this.resume(this.resumeSessionId);
    }
    /* A CONTINUATION sends its handover as the first message, once, and only
       into an empty pane: a runtime that never saw the thread gets the words
       of it, never its session id. */
    if (this.handover && !this.session && !this.resumeSessionId) {
      const text = this.handover;
      this.handover = null;
      window.setTimeout(() => void this.submit(text), 0);
    }
    /* The trigger shows the ACTUAL model from pane open. With no plugin
       override, the name comes from the CLI's own settings cascade - the same
       files the session will read - so the face and the behaviour cannot
       disagree. The composer applies it only while nothing truer is known. */
    if (!this.plugin.modelFor(this.provider) && this.runtime) {
      void this.runtime.defaultModel(this.plugin.vaultPath).then((model) => {
        if (model) this.composer?.presetModel(model);
      });
    }
    void this.offerCatalog();

    this.store.subscribe((event) => this.onEvent(event));
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', (leaf) => {
        const view = leaf?.view;
        if (view instanceof MarkdownView) this.lastMarkdownView = view;
        // The note, canvas or PDF the person looks at last, wherever this chat is (0.24.0).
        if (leaf && view instanceof FileView && leaf.getRoot() === this.app.workspace.rootSplit) this.lastFileLeaf = leaf;
        if (leaf === this.leaf) {
          this.clearFinishBadge();
          this.seeBot();
        }
        this.refreshContext();
      }),
    );
    this.registerDomEvent(window, 'focus', () => {
      if (this.isBeingLookedAt()) {
        this.clearFinishBadge();
        this.seeBot();
      }
    });
    this.registerEvent(this.app.workspace.on('file-open', () => this.refreshContext()));
    this.registerDomEvent(document, 'selectionchange', () => this.refreshContext());
    const current = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (current) this.lastMarkdownView = current;
    this.refreshContext();
    this.trackStatusBar();
    this.loadMentionFiles();
    this.composer?.setContextSources({
      notes: () => this.mentionFiles(),
      folders: () => listFolders(this.app),
      tags: () => listTags(this.app),
      properties: () => listProperties(this.app),
      linked: () => this.linkedNoteFacts(),
    });
    /* The vault changes under an open chat: a note created while the pane is
       up must be mentionable without reopening it. Rename and delete matter for
       the same reason, and a stale path in the list is a mention that resolves
       to nothing. */
    this.registerEvent(this.app.vault.on('create', () => this.loadMentionFiles()));
    this.registerEvent(this.app.vault.on('delete', () => this.loadMentionFiles()));
    this.registerEvent(this.app.vault.on('rename', () => this.loadMentionFiles()));
    this.focusComposer();
  }

  /* -------------------------------------------------------------- actions */

  /* THE BUILT-IN ACTIONS, registered through the same registry any other
     part of the plugin uses, so the bar has one code path. Registering
     replaces by id, so a second view opening does not double them. */
  private registerBuiltInActions(): void {
    const reg = this.plugin.replyActions;
    const builtins: ReplyAction[] = [
      {
        id: 'copy', icon: 'copy', label: 'Copy',
        run: async (ctx) => {
          await navigator.clipboard.writeText(ctx.text);
          new Notice('Copied.');
        },
      },
      {
        id: 'insert-at-cursor', icon: 'text-cursor-input', label: 'Insert at cursor',
        when: (ctx) => ctx.role === 'assistant',
        run: (ctx) => ctx.view.insertAtCursor(ctx.text),
      },
      {
        id: 'save-as-note', icon: 'file-plus', label: 'Save as note',
        when: (ctx) => ctx.role === 'assistant',
        run: (ctx) => ctx.view.saveAsNote(ctx.text),
      },
      {
        id: 'edit-resend', icon: 'pencil-line', label: 'Edit and resend',
        when: (ctx) => ctx.role === 'user' && ctx.key !== null,
        run: (ctx) => ctx.view.editAndResend(ctx.key ?? '', ctx.text),
      },
      {
        id: 'regenerate', icon: 'refresh-cw', label: 'Regenerate', section: 'more',
        when: (ctx) => ctx.role === 'assistant',
        run: (ctx) => ctx.view.regenerate(),
      },
    ];
    for (const action of builtins) reg.register(action);
  }

  /** The registry's applicable actions, bound to one block of this view. */
  private actionsFor(target: ActionTarget) {
    const ctx: ReplyActionContext = {
      app: this.app,
      plugin: this.plugin,
      view: this,
      blockId: target.blockId,
      text: target.text,
      el: target.el,
      role: target.role,
      key: target.key,
    };
    return bindActions(this.plugin.replyActions, ctx);
  }

  /**
   * The reply's words at the caret of the note the user was last in. That
   * view is remembered, not looked up: while the user is clicking in this
   * pane the active view IS this pane, which is the same trap the context
   * tray fell into on day one.
   */
  insertAtCursor(text: string): void {
    const view = this.lastMarkdownView;
    if (!view || !view.file || !this.app.workspace.getLeavesOfType('markdown').some((l) => l.view === view)) {
      new Notice('Open a note first: there is no editor to insert into.');
      return;
    }
    view.editor.replaceSelection(text);
    new Notice(`Inserted into ${view.file.basename}.`);
  }

  /**
   * The reply as its own note. A quick capture in the vault's Daily notes
   * folder (Obsidian's Daily notes setting, else `00 Daily Notes` when the
   * vault has it; see `scratchFolder`): `YYYY/MM/YYYYMMDDHHmm.md` (` 2` on a
   * same-minute collision), named and dated by the moment in the machine's
   * own day (issue #1). Else the vault root, named by the reply's first words.
   * Stamped with the session so the note can find its conversation.
   */
  async saveAsNote(text: string): Promise<void> {
    const now = Date.now();
    const exists = (path: string): boolean => this.app.vault.getAbstractFileByPath(path) !== null;
    const isFolder = (path: string): boolean => {
      const found = this.app.vault.getAbstractFileByPath(path);
      return found !== null && !(found instanceof TFile);
    };
    const target = scratchFolder(await this.dailyNotesSetting(), isFolder);
    // The folder, its year and its month may not exist yet; createFolder throws on one that does.
    if (target) for (const folder of captureFolders(now, target)) if (!exists(folder)) await this.app.vault.createFolder(folder);
    const path = normalizePath(target ? capturePath(now, exists, target) : uniquePath(slugOf(text) || 'reply', exists));
    const sessionId = this.store.state.sessionId ?? this.resumeSessionId ?? '';
    const frontmatter = captureFrontmatter(localDate(now), sessionId);
    const file = await this.app.vault.create(path, `${frontmatter}${text.trim()}\n`);
    await this.app.workspace.getLeaf(true).openFile(file);
    new Notice(`Saved as ${file.basename}.`);
  }

  /** Obsidian's Daily notes folder, read from its settings file; '' when there is none. */
  private async dailyNotesSetting(): Promise<string> {
    try {
      return dailyNotesFolderOf(await this.app.vault.adapter.read(normalizePath(`${this.app.vault.configDir}/daily-notes.json`)));
    } catch {
      return '';
    }
  }

  /* EDIT AND RESEND, which is a REWIND when the runtime can do one.
   *
   * The conversation is forked up to the message before the one being
   * edited, this tab moves onto the fork, the history above is repainted from
   * the fork's own record, and the old words land in the composer to be
   * changed. The original thread stays on disk untouched. A runtime whose
   * store cannot fork gets the honest fallback: the words come back to the
   * composer and go out as the next turn, and a notice says the thread was
   * not rewound. */
  async editAndResend(key: string, text: string): Promise<void> {
    if (this.store.state.status === 'streaming') {
      new Notice('Wait for the running turn to finish, or stop it, before editing.');
      return;
    }
    const rewound = await this.rewindBefore(key);
    if (rewound === 'unsupported') new Notice('This runtime cannot fork a conversation. The edit goes out as a new turn.');
    this.composer?.setText(text);
    this.focusComposer();
  }

  /** The last reply again: rewind to before the last prompt and send it once more. */
  async regenerate(): Promise<void> {
    if (this.store.state.status === 'streaming') {
      new Notice('Wait for the running turn to finish, or stop it, before regenerating.');
      return;
    }
    const last = [...this.transcript].reverse().find((t) => t.role === 'user');
    if (!last) return;
    const rewound = await this.rewindBefore(String(last.index));
    if (rewound === 'unsupported') new Notice('This runtime cannot fork a conversation. The prompt goes out as a new turn.');
    await this.submit(last.text);
  }

  /**
   * Move this tab onto a fork that ends just before the user turn `key`.
   * Returns what happened, because the caller's notice depends on it:
   * `rewound` (the tab is on a fork, history repainted), `fresh` (the edited
   * turn was the first one, so the tab is simply a new conversation), or
   * `unsupported` (no fork on this runtime; nothing changed).
   */
  private async rewindBefore(key: string): Promise<'rewound' | 'fresh' | 'unsupported'> {
    const store = this.sessionStore;
    const sessionId = this.store.state.sessionId ?? this.resumeSessionId;
    if (!store?.fork || !sessionId) return 'unsupported';
    const ordinal = this.transcript.filter((t) => t.role === 'user' && t.index < Number(key)).length;
    let forkId: string | null = null;
    if (ordinal > 0) {
      /* The provider's own message ids, read back from its record: the k-th
         spoken entry is the turn being edited, and the entry before it is
         where the fork stops (inclusive on the runtime's side). */
      const { entries } = await store.read(sessionId, this.plugin.vaultPath, ARCHIVE_READ_CAP);
      let seen = 0;
      let cutAt = -1;
      for (let i = 0; i < entries.length; i += 1) {
        if (entries[i]?.spoken === null) continue;
        if (seen === ordinal) { cutAt = i - 1; break; }
        seen += 1;
      }
      const before = cutAt >= 0 ? entries[cutAt]?.messageId ?? null : null;
      if (cutAt >= 0 && !before) return 'unsupported';
      forkId = await store.fork(sessionId, this.plugin.vaultPath, before ?? undefined);
      if (!forkId) return 'unsupported';
    }
    this.session?.dispose();
    this.session = null;
    this.resetConversation();
    if (forkId) {
      await this.resume(forkId);
      this.stream?.note('Rewound: the turns above are the fork, the original thread is unchanged.');
      return 'rewound';
    }
    this.resumeSessionId = null;
    this.stream?.renderEmptyState();
    this.stream?.renderEmptyVault(vaultContextParts(this.vaultContext));
    return 'fresh';
  }

  /** Everything this tab remembers about one conversation, cleared for the next. */
  private resetConversation(): void {
    this.stopTicking();
    this.transcript.length = 0;
    this.blockIndex.clear();
    this.turnCounter = 0;
    this.events.length = 0;
    this.botEventsLogged = 0;
    this.sessionIds.length = 0;
    this.sentGroups.clear();
    this.taskPrompts.clear();
    this.refs = [];
    this.pins = [];
    this.openPins.clear();
    this.followUps = NO_FOLLOW_UPS;
    this.startedAt = Date.now();
    this.resumeSessionId = null;
    this.store.state = { ...this.store.state, sessionId: null, status: 'idle', usage: null, contextTokens: null, subagents: {}, turnStartedAt: null, resumed: false, sessionStartedAt: null };
    this.plugin.subagents.retireFinished();
    this.stream?.reset();
    this.renderPins();
    this.renderChips();
    this.composer?.setStreaming(false);
  }

  /** A bot chat starts in the bot's own mode (its permission on its page), when it has one and nothing runs yet. */
  private applyBotMode(): void {
    const permission = this.bot?.permission;
    if (!permission || this.session) return;
    const mode = BOT_PERMISSIONS.find(([k]) => k === permission)?.[2];
    if (!mode) return;
    this.permissionMode = mode;
    this.composer?.setMode(mode);
  }

  /* NOTIFICATIONS (0.40.0, findings item 4): while Obsidian is in the
     background, a system notice when the bot needs you, and, if its page
     says Always, when it answered. Off for a bot set to Never. The words are
     masked for secrets and short; a click brings Obsidian and the chat up. */
  private notifyAboutBot(kind: 'need' | 'done', text: string): void {
    const bot = this.bot;
    if (!bot || document.hasFocus() || typeof Notification === 'undefined') return;
    if (bot.notify === 'never' || (kind === 'done' && bot.notify !== 'always')) return;
    const first = maskSecrets(text.replace(/\s+/g, ' ').trim());
    const body = kind === 'need' ? first : (first.length > 140 ? `${first.slice(0, 139)}…` : first) || 'Answered.';
    try {
      const n = new Notification(kind === 'need' ? `${bot.name} needs you` : `${bot.name} answered`, { body, silent: kind === 'done' });
      n.onclick = () => {
        try {
          const remote = (window as unknown as { require?: (id: string) => { remote?: { getCurrentWindow?: () => { show(): void; focus(): void } } } }).require?.('electron').remote;
          const win = remote?.getCurrentWindow?.();
          win?.show();
          win?.focus();
        } catch {
          // Not desktop: the notice still says which bot.
        }
        window.focus();
        void this.app.workspace.revealLeaf(this.leaf);
        n.close();
      };
    } catch {
      // Notifications not allowed here: the Bots tab and the ribbon still show it.
    }
  }

  /* ------------------------------------------------------- the new line */

  /* NEW (0.37.0): a chat with replies the person has not seen opens on a
     "New" line just above the first of them, and the line stays while they
     read; it goes when they write. A turn that ends unseen while the chat
     is open marks where it started; after a restart the count kept by the
     registry says how many turns from the end are new. */
  private newLine: HTMLElement | null = null;
  /** A turn ended unseen: the line goes under the message it answered, unless one is already up. */
  private noteUnseenTurn(): void {
    if (this.newLine?.isConnected) return;
    const well = Array.from(this.contentEl.querySelectorAll<HTMLElement>('.aic-user')).pop();
    if (well) this.placeNewLine(well);
  }

  /** The person sees the chat: the count goes; a "New" line from the count, when none is placed yet. */
  private seeBot(): void {
    if (!this.botId) return;
    const registry = this.plugin.bots;
    if (!this.newLine?.isConnected) {
      const n = registry.unreadCount(this.botId);
      if (n > 0) this.placeNewLineFromEnd(n);
    }
    registry.markRead(this.botId);
  }

  /** The line above the n-th turn from the end (a turn starts at the person's message). */
  private placeNewLineFromEnd(n: number): void {
    const wells = Array.from(this.contentEl.querySelectorAll<HTMLElement>('.aic-user'));
    const well = wells[wells.length - n];
    if (well) this.placeNewLine(well, true);
  }

  private placeNewLine(well: HTMLElement, before = false): void {
    this.newLine?.remove();
    const line = createDiv({ cls: 'aic-new-line', attr: { role: 'separator', 'aria-label': 'New replies' } });
    line.createSpan({ text: 'New' });
    if (before) well.before(line);
    else well.after(line);
    this.newLine = line;
  }

  /* ------------------------------------------------------- finish signals */

  /** True when the user can see this pane and the window has their attention. */
  private isBeingLookedAt(): boolean {
    if (!document.hasFocus()) return false;
    if (!this.containerEl.isShown()) return false;
    return this.app.workspace.getActiveViewOfType(ChatView) === this;
  }

  /**
   * A turn ended while the user was elsewhere. The tab gets a dot; the chime
   * plays only when the user switched it on. Nothing happens while the pane
   * is being looked at: a signal for something already in view is noise.
   */
  private signalFinish(): void {
    if (this.isBeingLookedAt()) return;
    if (this.plugin.settings.finishBadge) this.setFinishBadge();
    if (this.plugin.settings.finishChime) playChime();
  }

  private setFinishBadge(): void {
    const header = (this.leaf as unknown as { tabHeaderEl?: HTMLElement }).tabHeaderEl;
    if (!header) return;
    header.addClass('aic-tab-done');
    this.badgedTab = header;
  }

  private clearFinishBadge(): void {
    this.badgedTab?.removeClass('aic-tab-done');
    this.badgedTab = null;
  }

  /* ------------------------------------------------------- the terminal */

  /** Why the hand-off is off right now, or null when it is on. */
  handoffReason(): string | null {
    return handoffUnavailableReason(this.provider, this.heldSessionId, terminalInstalled(this.app));
  }

  /**
   * Applies ONE computed descriptor to whichever concrete element is handed
   * in - the host's `addAction` icon, or this pane's own button. Neither
   * caller below re-derives icon/label/disabled; both paint the same object,
   * which is the whole guarantee that the two surfaces cannot say different
   * things about the same state (Tom, 2026-09-07).
   */
  private paintAction(el: HTMLElement | null, paint: ActionPaint, offClass: string): void {
    if (!el) return;
    setIcon(el, paint.icon);
    el.setAttr('aria-label', paint.label);
    el.setAttr('aria-disabled', paint.disabled ? 'true' : 'false');
    el.toggleClass(offClass, paint.disabled);
    setTooltip(el, paint.label);
  }

  private paintHandoffAction(): void {
    const paint = handoffActionPaint(this.handoffReason());
    this.paintAction(this.handoffAction, paint, 'aic-handoff-off');
    this.paintAction(this.handoffActionInPane, paint, 'aic-handoff-off');
  }

  /**
   * Wait for the running turn to settle, with a ceiling. Resolves true when
   * the pane is idle, false when the ceiling passed with the turn still
   * running (the swap is then refused; a live SDK writer must never overlap
   * the CLI's).
   */
  private awaitIdle(ceilingMs: number): Promise<boolean> {
    if (this.store.state.status !== 'streaming') return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        unsubscribe();
        resolve(false);
      }, ceilingMs);
      const unsubscribe = this.store.subscribe((event) => {
        if (event.kind !== 'turn-end' && event.kind !== 'aborted' && event.kind !== 'error') return;
        window.clearTimeout(timer);
        unsubscribe();
        resolve(true);
      });
    });
  }

  /**
   * Contract section 2. The SDK writer is gone before the CLI writer starts:
   * interrupt, wait, dispose, archive once so the record is current, then
   * swap this leaf to the terminal with the way back in its state.
   */
  async continueInTerminal(): Promise<void> {
    const reason = this.handoffReason();
    if (reason) {
      new Notice(reason === 'Install ICOR Terminal'
        ? 'Install and enable ICOR Terminal to continue a conversation in a terminal pane.'
        : reason);
      return;
    }
    const sessionId = this.heldSessionId;
    if (!sessionId) return;
    if (this.store.state.status === 'streaming') {
      await this.session?.interrupt();
      const idle = await this.awaitIdle(10_000);
      if (!idle) {
        new Notice('The turn is still running; try again once it has stopped.');
        return;
      }
    }
    this.session?.dispose();
    this.session = null;
    await this.archive();
    await this.leaf.setViewState({
      type: TERMINAL_VIEW_TYPE,
      active: true,
      state: terminalState(sessionId, this.plugin.vaultPath, this.provider) as unknown as Record<string, unknown>,
    });
  }

  /* ------------------------------------------------------ remote control */

  /**
   * The disqualifier check, read fresh every time: `authSource` off the LIVE
   * session (`'unknown'` until its own init message has answered - never
   * guessed either way before then), the env this pane's own child process
   * would inherit, and the version `detect()` already cached for this
   * runtime this session (`plugin.detections`, refreshed at load and on path
   * changes - never re-parsed here).
   */
  private remoteControlEligibilityNow(): Eligibility {
    return remoteControlEligibility({
      authSource: this.session?.authSource ?? 'unknown',
      childEnv: process.env,
      cliVersion: this.plugin.detections.claude?.version ?? null,
    });
  }

  private remoteControlPlatform(): CommandPlatform {
    return Platform.isWin ? 'win32' : Platform.isMacOS ? 'darwin' : 'linux';
  }

  /**
   * The note this pane is attached to right now, or null. "Started from a
   * note" is read at the moment the member clicks, as the note the pane's own
   * context-awareness would otherwise attach to the next message - the same
   * signal `submit()` already reads, not a second, separately-tracked origin.
   */
  private remoteControlNoteTitle(): string | null {
    return this.context?.basename ?? null;
  }

  /** Remote Control's current state, as `remoteControlActionPaint` reads it. */
  private remoteControlPaintStateNow(): RemoteControlPaintState {
    if (this.remoteControlHandedOff) return { kind: 'handed-off' };
    const sessionId = this.heldSessionId;
    if (!sessionId) return { kind: 'no-session' };
    const { enabled, reasons } = this.remoteControlEligibilityNow();
    return enabled ? { kind: 'eligible' } : { kind: 'ineligible', reasons };
  }

  /** True while "Continue on your phone" would act right now - not handed off, and eligible. */
  canContinueOnPhoneNow(): boolean {
    if (!Platform.isDesktopApp || !this.plugin.settings.remoteControl) return false;
    return this.remoteControlPaintStateNow().kind === 'eligible';
  }

  /** True while this pane shows the Remote Control hand-off banner (the phone side is live). */
  isHandedOffToPhone(): boolean {
    return this.remoteControlHandedOff;
  }

  private paintRemoteControlAction(): void {
    const applicable = Platform.isDesktopApp && this.plugin.settings.remoteControl;
    this.remoteControlAction?.toggleClass('aic-rc-hidden', !applicable);
    this.remoteControlActionInPane?.toggleClass('aic-rc-hidden', !applicable);
    if (!applicable) return;

    const paint = remoteControlActionPaint(this.remoteControlPaintStateNow());
    this.paintAction(this.remoteControlAction, paint, 'aic-rc-off');
    this.paintAction(this.remoteControlActionInPane, paint, 'aic-rc-off');
  }

  private onRemoteControlAction(): void {
    if (this.remoteControlHandedOff) void this.bringItBack();
    else void this.continueOnPhone();
  }

  /** A terminal emulator on PATH, found the same way every executable in this
   * plugin is; null when none is (`launchRemoteControlTerminal` then copies
   * instead of guessing at a binary name). Linux only - darwin and win32
   * spawn a fixed, always-present system binary (`osascript`, `cmd`). */
  private linuxTerminalPath(): string | null {
    // First statement: `cliModule()` is a `require()` of `node:fs`, and a
    // phone has neither a PATH to search nor a terminal to open.
    if (!Platform.isDesktopApp) return null;
    try {
      return cliModule().resolveExecutable('x-terminal-emulator', '', {
        platform: 'linux',
        home: this.plugin.homeDir,
        path: process.env.PATH ?? '',
        extra: [],
      });
    } catch {
      return null;
    }
  }

  /**
   * Hand this conversation to a real interactive terminal running Remote
   * Control, so the member's phone shows the same chat under their own
   * Claude account. Up to disposal this mirrors `continueInTerminal`'s own
   * contract (interrupt, wait, dispose, archive); the difference starts
   * there - this pane keeps its leaf and shows a plain state rather than
   * swapping away, because a member can still read (never send into) the
   * transcript here while the phone side is live.
   */
  async continueOnPhone(): Promise<void> {
    if (!Platform.isDesktopApp) {
      new Notice('Remote Control opens a terminal on desktop only.');
      return;
    }
    if (!this.plugin.settings.remoteControl) return;
    const sessionId = this.heldSessionId;
    if (!sessionId) {
      new Notice('Send a message first: a fresh pane has no session to hand over.');
      return;
    }
    const { enabled, reasons } = this.remoteControlEligibilityNow();
    if (!enabled) {
      new Notice(reasons.join(' '));
      return;
    }
    // Vex M1/command-build entry: the id is about to ride into a real
    // command line and a real terminal window - refuse a shape that is not
    // what Claude Code itself ever mints rather than build a command around it.
    if (!isSessionId(sessionId)) {
      new Notice('This conversation has no valid session id to hand off.');
      return;
    }
    if (this.store.state.status === 'streaming') {
      await this.session?.interrupt();
      const idle = await this.awaitIdle(10_000);
      if (!idle) {
        new Notice('The turn is still running; try again once it has stopped.');
        return;
      }
    }
    const platform = this.remoteControlPlatform();
    const displayName = remoteControlDisplayName(this.app.vault.getName(), this.remoteControlNoteTitle(), platform);
    const commandLine = remoteControlCommandLine(
      this.plugin.pathFor(this.provider),
      displayName,
      sessionId,
      platform,
    );
    const linuxTerminalPath = platform === 'linux' ? this.linuxTerminalPath() : null;

    // The SDK writer must be gone before the terminal's CLI writer starts -
    // the same rule `continueInTerminal` keeps, section 4 of the hand-off
    // contract generalised past its one terminal.
    this.session?.dispose();
    this.session = null;
    // Vex NEW-1 (LOW, 2026-09-07 re-verification): the sync half of the hold
    // must land before archive()'s await, not after - otherwise a resume()
    // from a second pane landing inside archive()'s disk-write latency sees
    // an empty registry and slips through. `holdForRemoteControl` below still
    // runs post-archive to persist the hold to disk; this line only closes
    // the in-memory window.
    this.plugin.remoteControlHeld.add(sessionId);
    await this.archive();

    this.remoteControlHandedOff = true;
    this.remoteControlSessionId = sessionId;
    // The cross-pane guard (Vex H1): this id is now live in an external
    // terminal, so `resume()` on every OTHER pane must refuse it starting
    // now, not after this async write settles - `Set.add` is synchronous,
    // the awaited part is only the on-disk persistence surviving a reload.
    await this.plugin.holdForRemoteControl(sessionId);
    this.app.workspace.requestSaveLayout();
    this.paintRemoteControlAction();
    // Any row still awaiting a decision has nowhere left to send it (Vex L1):
    // the SDK session it would have answered was just disposed above.
    this.stream?.disablePendingApprovals();
    this.stream?.renderHandoffBanner({
      text: REMOTE_CONTROL_BANNER_TEXT,
      buttonLabel: 'Bring it back',
      onClick: () => void this.bringItBack(),
    });

    await launchRemoteControlTerminal(
      { commandLine, cwd: this.plugin.vaultPath, platform, isDesktopApp: true, linuxTerminalPath },
      {
        ...realLaunchPorts(this.app),
        // The terminal never actually opened (Flint MEDIUM - a denied macOS
        // Automation grant is the traced case): undo the hand-off this
        // function already painted rather than leave the pane claiming a
        // hand-off nothing is running. Fires asynchronously, after this
        // function has returned - the same `bringItBack` a member would
        // press themselves is the correct recovery, because nothing ever
        // reached the terminal for a second writer to fight with.
        onSpawnFailure: () => void this.bringItBack(),
      },
    );
  }

  /**
   * Read-only: paint this pane as showing a session Remote Control (or
   * another pane's read of it) already holds, without ever calling
   * `ensureSession`/`start` - the guard in `resume()` and the restore branch
   * in `setState()` both funnel here, so "a held session shows the banner
   * instead of resuming" is one code path, not two that can drift.
   */
  private async showHandoffReadOnly(sessionId: string): Promise<void> {
    this.remoteControlHandedOff = true;
    this.remoteControlSessionId = sessionId;
    await this.replay(sessionId);
    this.paintRemoteControlAction();
    this.stream?.renderHandoffBanner({
      text: REMOTE_CONTROL_BANNER_TEXT,
      buttonLabel: 'Bring it back',
      onClick: () => void this.bringItBack(),
    });
  }

  /** Resumes the same session id headless again; the transcript is shared, so any phone messages come along. */
  async bringItBack(): Promise<void> {
    const sessionId = this.remoteControlSessionId ?? this.heldSessionId;
    if (!sessionId) return;
    this.remoteControlHandedOff = false;
    this.remoteControlSessionId = null;
    // The registry's one clear path (Vex H1): from this line on, any other
    // pane's `resume()` is free to take this id again.
    await this.plugin.releaseRemoteControlHold(sessionId);
    this.stream?.renderHandoffBanner(null);
    this.app.workspace.requestSaveLayout();
    this.paintRemoteControlAction();
    await this.resume(sessionId);
  }

  /* OBSIDIAN'S STATUS BAR IS MEASURED, never assumed away.
   *
   * It is painted over the bottom-right of the window, so in a right sidebar it
   * covers the bottom of this pane. The clearance is the real overlap between
   * the two rectangles and it is re-taken whenever either can have changed: the
   * pane resizing, and the workspace relaying out. Zero is a real answer - a
   * main-area tab that the bar does not reach pays nothing. */
  private trackStatusBar(): void {
    const measure = (): void => { applyStatusBarClearance(this.contentEl, this.app.workspace.containerEl.doc); };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      this.clearanceObserver = new ResizeObserver(() => measure());
      this.clearanceObserver.observe(this.contentEl);
    }
    this.registerEvent(this.app.workspace.on('resize', measure));
    this.registerEvent(this.app.workspace.on('layout-change', measure));
  }

  /**
   * Which surface should paint the three actions right now, in the exact
   * shape `paneActions.ts`'s pure `paneHeaderTarget` decides: `sideSplit` is
   * this leaf's structural home (`getRoot()` is the left or right sidedock,
   * true before layout has run once), `hostHeaderHidden` is a live read of
   * the host's own `.view-header` (catches a theme that hides it some other
   * way, sidebar or not). Read fresh on every call - never cached, because
   * both facts can change under a pane that never closes (dragged out of the
   * sidebar, a theme swapped mid-session).
   */
  private paneHeaderTargetNow() {
    const root = this.leaf.getRoot();
    const { leftSplit, rightSplit } = this.app.workspace;
    const sideSplit = root === leftSplit || root === rightSplit;
    const viewHeader = this.containerEl.querySelector(':scope > .view-header');
    const hostHeaderHidden = viewHeader !== null && window.getComputedStyle(viewHeader).display === 'none';
    return paneHeaderTarget({ sideSplit, hostHeaderHidden });
  }

  /**
   * The in-pane row shows only while the host header is unreachable - never
   * both at once (Tom, 2026-09-07: "no duplicates" when the host header IS
   * visible). The host's own icons need no matching toggle here: Obsidian's
   * `display: none` on a hidden `.view-header` already removes them from
   * view AND from the tab order, so there is nothing to duplicate on that
   * side - only this pane's own row needs a conditional.
   */
  private paintPaneHeaderVisibility(): void {
    const inPane = this.paneHeaderTargetNow() === 'in-pane';
    this.paneHeaderEl?.toggleClass('is-hidden', !inPane);
  }

  /** Measured at layout time and on every `layout-change`, per the brief's own check list. */
  private trackPaneHeaderVisibility(): void {
    this.paintPaneHeaderVisibility();
    this.registerEvent(this.app.workspace.on('layout-change', () => this.paintPaneHeaderVisibility()));
  }

  /**
   * Put the caret where the user is about to type. onOpen runs during
   * setViewState, and revealing the leaf afterwards takes focus back, so the
   * focus has to land after the reveal - opening a chat and finding the caret
   * nowhere is the difference between a usable surface and a broken one.
   */
  focusComposer(): void {
    this.composer?.focus();
    window.setTimeout(() => this.composer?.focus(), 0);
  }

  /**
   * The view's own claim that a conversation lives here. The leaf router reads
   * it to decide reveal-vs-reuse-vs-create: a pane the user has merely typed
   * into is unoccupied (reuse only reveals or resumes, never clears), but a
   * pane whose session object exists is busy becoming a conversation even
   * before the session event names it.
   */
  /** The session this pane holds or is resuming, for the leaf router. */
  get heldSessionId(): string | null {
    return this.store.state.sessionId ?? this.resumeSessionId;
  }

  get occupied(): boolean {
    return this.session !== null || this.store.state.sessionId !== null || this.resumeSessionId !== null;
  }

  /** The leaf carries the session id, so a reopened tab resumes its own thread. */
  override getState(): Record<string, unknown> {
    return {
      resumeSessionId: this.store.state.sessionId ?? this.resumeSessionId,
      provider: this.provider,
      ...(this.botId ? { bot: this.botId } : {}),
      pins: pinsToState(this.pins),
      ...(this.continuedFrom ? { continuedFrom: this.continuedFrom } : {}),
      ...(this.remoteControlHandedOff
        ? { remoteControlHandedOff: true, remoteControlSessionId: this.remoteControlSessionId }
        : {}),
    };
  }

  /* CHOOSING THE RUNTIME, allowed only while there is nothing to resume: a
     session id means something to exactly one runtime, and the composer
     trigger goes dark the moment a session exists. */
  private changeProvider(provider: ProviderId): void {
    this.adoptProvider(provider);
  }

  /**
   * THE PANE TAKES A RUNTIME, from the composer trigger or from the launcher
   * revealing an empty pane for "Start new session with X" (Tom, 2026-09-06:
   * that click used to land on the empty Claude pane and stay on Claude).
   * Refused, with false, once anything to resume exists: a session id means
   * something to exactly one runtime.
   */
  adoptProvider(provider: ProviderId): boolean {
    if (this.session || this.resumeSessionId || this.store.state.sessionId) return false;
    const changed = this.provider !== provider;
    this.provider = provider;
    if (changed) this.chosenModel = null;
    this.composer?.setProvider(provider);
    this.composer?.setModeDetail(this.runtime?.modeLabel?.(this.permissionMode) ?? null);
    this.sessionCommands = [];
    this.refreshSlashCommands();
    const runtime = this.runtime;
    if (!this.plugin.modelFor(provider) && runtime) {
      void runtime.defaultModel(this.plugin.vaultPath).then((model) => {
        if (model && this.provider === provider) this.composer?.presetModel(model);
      });
    }
    void this.offerCatalog();
    this.app.workspace.requestSaveLayout();
    return true;
  }

  /* THE MENU HAS A LIST BEFORE THE SESSION DOES. The runtime's pre-launch
     listing, else the last list it reported (kept by the plugin), handed to
     the composer only while it is still the pane's runtime and no session
     has answered with something truer. */
  private async offerCatalog(): Promise<void> {
    const provider = this.provider;
    const models = await this.plugin.preLaunchCatalog(provider);
    if (!models.length || this.provider !== provider || this.modelCatalogLoaded) return;
    this.composer?.setModelCatalog(models);
  }

  override async setState(state: unknown, result: unknown): Promise<void> {
    let arrivedId: string | null = null;
    if (state && typeof state === 'object' && 'resumeSessionId' in state) {
      // Vex M1: a restored leaf's own state is not member-editable text the
      // way an archived note's frontmatter is, but it is still an entry point
      // a session id reaches without ever passing through `quotePosix` until
      // the command is actually built - the same rejection behaviour as a
      // missing id, never a guess at repairing a malformed one.
      const id = (state as { resumeSessionId?: unknown }).resumeSessionId;
      if (isSessionId(id)) {
        this.resumeSessionId = id;
        arrivedId = id;
      }
    }
    if (state && typeof state === 'object' && 'provider' in state) {
      // Read before any resume: a session id only means something to the
      // runtime that minted it.
      const id = (state as { provider?: unknown }).provider;
      if (isProviderId(id)) {
        this.provider = id;
      } else if (typeof id === 'string' && id) {
        /* A workspace saved on a runtime this build no longer carries (the
           ACP four left on 2026-09-06). The session id it holds belongs to
           that runtime, so it is dropped rather than resumed on the default,
           and the pane says whose it was. */
        this.resumeSessionId = null;
        arrivedId = null;
        new Notice(missingProviderMessage(id));
      }
    }
    if (state && typeof state === 'object' && 'bot' in state) {
      const id = (state as { bot?: unknown }).bot;
      if (typeof id === 'string' && id && !this.botId) {
        this.botId = id;
        this.applyBotMode();
        this.renderBotIntro();
        this.paintCallButton();
        this.paintTabIcon();
      }
    }
    if (state && typeof state === 'object' && 'handover' in state) {
      const text = (state as { handover?: unknown }).handover;
      if (typeof text === 'string' && text.trim()) this.handover = text;
    }
    if (state && typeof state === 'object' && 'continuedFrom' in state) {
      const folder = (state as { continuedFrom?: unknown }).continuedFrom;
      if (typeof folder === 'string' && folder) this.continuedFrom = folder;
    }
    if (state && typeof state === 'object' && 'remoteControlHandedOff' in state) {
      const handedOff = (state as { remoteControlHandedOff?: unknown }).remoteControlHandedOff === true;
      const heldId = (state as { remoteControlSessionId?: unknown }).remoteControlSessionId;
      if (handedOff && isSessionId(heldId)) {
        this.remoteControlHandedOff = true;
        this.remoteControlSessionId = heldId;
      }
    }
    if (state && typeof state === 'object' && 'pins' in state) {
      /* Read back before the replay runs, so the replay finds pins already
         there and leaves the first-prompt rule alone: the stored tray is the
         user's, including a first prompt they chose to unpin. */
      this.pins = pinsFromState((state as { pins?: unknown }).pins);
      this.renderPins();
    }
    await super.setState(state, result as Parameters<ItemView['setState']>[1]);
    // A pane restored still handed off to Remote Control repaints its history
    // and its banner - READ ONLY - rather than starting a second live writer
    // on a session an external terminal may still hold. `showHandoffReadOnly`
    // (`replay` alone, never `ensureSession`/`start`) is the one path this and
    // `resume()`'s own cross-pane guard both use.
    if (this.remoteControlHandedOff && this.remoteControlSessionId && this.stream
      && !this.session && this.app.workspace.layoutReady) {
      await this.showHandoffReadOnly(this.remoteControlSessionId);
    // The view is already open (the stream exists) and a thread arrived by
    // state: the hand-off's way back. See the note in onOpen for the rule.
    } else if (arrivedId && this.stream && !this.session && this.app.workspace.layoutReady) {
      await this.resume(arrivedId);
    }
  }

  override async onClose(): Promise<void> {
    this.closing = true;
    this.closeAuthPop();
    // Closing the tab ends the conversation: the bot looks back at it now rather than after the quiet.
    if (this.reflectTimer !== null) void this.reflect();
    this.call?.hangUp();
    this.clearFinishBadge();
    this.stopTicking();
    this.clearanceObserver?.disconnect();
    this.clearanceObserver = null;
    this.statusline?.dispose();
    this.composer?.dispose();
    this.pinsEl?.empty();
    this.pinsEl = null;
    this.session?.dispose();
    this.session = null;
    this.stream?.destroy();
    this.store.dispose();
  }

  /* THE VAULT'S OWN NOTES, for the @ picker. Markdown only: the reference is
   * handed to the CLI to read, and offering a PNG would be offering a mention
   * that cannot be read back as text. */
  private loadMentionFiles(): void {
    this.composer?.setMentionFiles(this.mentionFiles());
  }

  /* Each note with the link text Obsidian itself would write for it, so a
     `[[` pick types the shortest unambiguous form and not a full path where a
     name would do. Read from the cache; this runs on every vault change. */
  private mentionFiles(): Array<{ path: string; basename: string; linktext: string; folder: string }> {
    return this.app.vault.getMarkdownFiles().map((f) => ({
      path: f.path,
      basename: f.basename,
      linktext: this.app.metadataCache.fileToLinktext(f, ''),
      folder: folderOf(f.path),
    }));
  }

  /** The opening of a note for the picker's glance. Cached read, frontmatter off. */
  private async readPreview(path: string): Promise<string> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return '';
    return previewText(await this.app.vault.cachedRead(file));
  }

  /* ------------------------------------------------------ context refs */

  /** The open note and its link counts, for the `Linked notes` rows. Null with no note open. */
  private linkedNoteFacts(): { path: string; basename: string; from: number; to: number } | null {
    const ctx = readContext(this.app, this.lastMarkdownView, this.liveFileLeaf());
    if (!ctx) return null;
    return {
      path: ctx.path,
      basename: ctx.basename,
      from: linkedFromNote(this.app, ctx.path).length,
      to: linksToNote(this.app, ctx.path).length,
    };
  }

  /** Put text at the caret and focus the field. The close-session command's whole job. */
  insertIntoComposer(text: string): void {
    this.composer?.insert(text);
  }

  /** Every provider session id this tab has held. A deliverable records them. */
  sessionIdsHeld(): string[] {
    return [...this.sessionIds];
  }


  /** A `+` menu pick, resolved into the notes it stands for. Public: a reply action pins a folder through it. */
  addPick(pick: ContextPick): void {
    if (pick.kind === 'active') {
      const ctx = readContext(this.app, this.lastMarkdownView, this.liveFileLeaf());
      if (!ctx) {
        new Notice('No note is open.');
        return;
      }
      /* The open note is already the tray's first chip while it is pinned;
         re-pinning it is the whole answer when it was dismissed. When it is
         pinned, the pick is a no-op that says so rather than a second chip. */
      if (this.contextPinned && this.plugin.settings.contextAwareness) {
        new Notice(`${ctx.basename} is already in context.`);
        return;
      }
      this.contextPinned = true;
      this.refreshContext();
      return;
    }
    const ref = this.resolvePick(pick);
    if (!ref) return;
    if (this.refs.some((r) => r.id === ref.id)) {
      new Notice(`${ref.label} is already in context.`);
      return;
    }
    if (ref.paths.length === 0) {
      new Notice(`${ref.label} holds no notes.`);
      return;
    }
    this.refs.push(ref);
    this.refreshContext();
  }

  /** The ref for a pick, paths resolved NOW. Null only for a pick that resolves to nothing. */
  private resolvePick(pick: ContextPick): ContextRef | null {
    const id = contextPickId(pick);
    switch (pick.kind) {
      case 'active':
        return null;
      case 'note':
        return { kind: 'note', id, label: baseOf(pick.path), detail: folderOf(pick.path), paths: [pick.path] };
      case 'folder':
        return { kind: 'folder', id, label: baseOf(pick.path), detail: pick.path, paths: resolveFolder(this.app, pick.path) };
      case 'tag':
        return { kind: 'tag', id, label: id, detail: '', paths: resolveTag(this.app, pick.tag) };
      case 'property':
        return { kind: 'property', id, label: id, detail: pick.key, paths: resolveProperty(this.app, pick.key, pick.value) };
      case 'linked': {
        const name = baseOf(pick.path);
        const from = pick.direction === 'from';
        return {
          kind: 'linked',
          id,
          label: from ? `Linked from ${name}` : `Links to ${name}`,
          detail: pick.path,
          paths: from ? linkedFromNote(this.app, pick.path) : linksToNote(this.app, pick.path),
        };
      }
    }
  }

  /** A group re-resolved at send time: a note created since the pick is in. */
  private refreshRef(ref: ContextRef): ContextRef {
    switch (ref.kind) {
      case 'folder':
        return { ...ref, paths: resolveFolder(this.app, ref.id) };
      case 'tag':
        return { ...ref, paths: resolveTag(this.app, ref.id) };
      case 'property': {
        const colon = ref.id.indexOf(': ');
        if (colon === -1) return ref;
        return { ...ref, paths: resolveProperty(this.app, ref.id.slice(0, colon), ref.id.slice(colon + 2)) };
      }
      case 'linked': {
        const parts = linkedIdParts(ref.id);
        if (!parts) return ref;
        return { ...ref, paths: parts.direction === 'from' ? linkedFromNote(this.app, parts.path) : linksToNote(this.app, parts.path) };
      }
      default:
        return ref;
    }
  }

  /** The notes a message names with `[[...]]`, as refs, deduped against the list. */
  private linkedRefs(text: string): ContextRef[] {
    const out: ContextRef[] = [];
    const seen = new Set(this.refs.map((r) => r.id));
    for (const target of wikilinksIn(text)) {
      const file = resolveWikilink(this.app, target, '');
      if (!file || seen.has(file.path)) continue;
      seen.add(file.path);
      out.push({ kind: 'note', id: file.path, label: file.basename, detail: folderOf(file.path), paths: [file.path] });
    }
    return out;
  }

  private removeRef(id: string): void {
    this.refs = this.refs.filter((r) => r.id !== id);
    this.refreshContext();
  }

  private chipFor(ref: ContextRef): TrayChip {
    const group = ref.kind !== 'note';
    return {
      icon: contextIcon(ref.kind),
      label: ref.label,
      ...(group ? { count: ref.paths.length } : {}),
      onOpen: () => {
        if (group) new ContextModal(this.app, ref).open();
        else void this.openPath(ref.id);
      },
      onDismiss: () => this.removeRef(ref.id),
    };
  }

  /** Recent conversations for THIS vault only. Never machine-wide. */
  private async fillResumeRows(): Promise<void> {
    // A bot has one conversation; the runtime's list of other sessions is not its.
    if (this.botId) return;
    const sessions = (await this.sessionStore?.list(this.plugin.vaultPath, 6)) ?? [];
    /* Asked again after the wait: a bot's tab learns it is one (setState) a
       moment after it opens, and the list must not land in it. */
    if (this.botId || !this.stream || !this.stream.isEmpty) return;
    this.stream.renderResumeRows(sessions, (sessionId) => void this.resume(sessionId));
  }

  /** Resume a prior session. A session id that no longer exists says so. */
  async resume(sessionId: string): Promise<void> {
    // The same thread asked for twice (the hand-off's setState and the
    // launcher's own call) is one resume, never a Notice.
    if (this.resuming && this.resuming.id === sessionId) return this.resuming.done;
    if (this.session) {
      if (this.heldSessionId === sessionId) return;
      new Notice('This tab already has a conversation. Open a new tab to resume another.');
      return;
    }
    /* THE GUARD (contract section 4): an id a terminal pane holds is never
       resumed here. Two live writers fork the session file silently. */
    if (this.provider === 'claude' && terminalHoldsSession(this.app, sessionId)) {
      const held = terminalLeafFor(this.app, sessionId);
      if (held) await this.app.workspace.revealLeaf(held);
      new Notice('This session is open in a terminal pane');
      return;
    }
    /* THE SAME GUARD FOR REMOTE CONTROL (Vex H1): an id the plugin-level
       registry says is live in an external terminal is never resumed from a
       DIFFERENT pane either - the recent-sessions picker on a fresh, empty
       pane calls this directly, bypassing `main.ts`'s own dedup entirely.
       Shown read-only instead of just refused: a member reaching for this
       thread from a second pane sees the same "it's on your phone" banner
       the original pane shows, not a dead end. */
    if (this.provider === 'claude' && heldSessionsHas(this.plugin.remoteControlHeld, sessionId)) {
      await this.showHandoffReadOnly(sessionId);
      return;
    }
    const done = (async (): Promise<void> => {
    const store = this.sessionStore;
    if (!store || !(await store.exists(sessionId, this.plugin.vaultPath))) {
      this.store.apply({
        kind: 'error',
        message: 'That conversation is no longer on disk. It may have been deleted or archived.',
        stream: null,
      });
      return;
    }
    this.resumeSessionId = sessionId;
    /* The ORIGINAL start, read back from the stored record, BEFORE the live
       session event arrives. A resumed thread that stamped its start at the
       moment it was reopened would print a plausible number with no event
       behind it, which is the 2026-08-29 defect in a different costume. A
       record that carries no creation time leaves the readout absent. */
    this.store.apply({
      kind: 'session-restored',
      startedAt: await store.createdAt(sessionId, this.plugin.vaultPath),
      stream: null,
    });
    await this.replay(sessionId);
    // What the replay painted is already in the bot's notes.
    this.botLogged = this.transcript.length;
    this.reflected = this.transcript.length;
    this.botEventsLogged = this.events.length;
    if (this.botId) await this.prepareBot(false);
    const session = this.ensureSession();
    if (session) {
      session.start();
      // A resumed tab's process is up now: "/" can list its commands before anything is sent.
      void this.loadSessionCommands();
    }
    })();
    this.resuming = { id: sessionId, done };
    try {
      await done;
    } finally {
      if (this.resuming?.id === sessionId) this.resuming = null;
    }
  }

  /**
   * Paint a resumed conversation's own history before the live session opens.
   *
   * The provider hands the stored messages back already translated into the
   * plugin's own events, through the same normaliser the live stream uses:
   * one grammar, one code path, no second implementation to drift. The
   * provider uses a fresh normaliser per read, so the replay's tool pairing
   * and subagent bookkeeping cannot collide with the live session after.
   */
  private async replay(sessionId: string): Promise<void> {
    const store = this.sessionStore;
    const { entries, omitted } = store
      ? await store.read(sessionId, this.plugin.vaultPath, REPLAY_CAP)
      : { entries: [], omitted: 0 };
    if (entries.length === 0) {
      this.stream?.note('This conversation has no stored history. Send a message to continue it.');
      return;
    }
    if (omitted > 0) {
      this.stream?.note(`Showing the last ${entries.length} messages. ${omitted} earlier ones are in the session file.`);
    }
    for (const entry of entries) {
      const said = entry.spoken !== null ? splitCallContext(entry.spoken) : null;
      for (const call of said?.calls ?? []) this.paintCallCard(call);
      const spoken = said && said.rest ? said.rest : null;
      if (spoken !== null) {
        const key = String(this.turnCounter);
        this.stream?.appendUserWell(spoken, null, [], null, [], key);
        this.transcript.push({ role: 'user', text: spoken, index: this.turnCounter, at: Date.now() });
        // The first replayed prompt is the conversation's first prompt, and
        // it is pinned by the same rule a live one is: only into an empty tray.
        this.pins = pinFirstPrompt(this.pins, { key, text: spoken, index: this.turnCounter });
        this.turnCounter += 1;
      }
      for (const event of entry.events) {
        this.events.push(event);
        this.routeSubagent(event);
        if (event.kind === 'text-final' && event.stream === null && event.text.trim()) {
          this.transcript.push({
            role: 'assistant',
            text: event.text,
            index: this.indexForBlock(event.blockId),
            at: Date.now(),
          });
        }
        if (event.stream === null) this.stream?.apply(event);
      }
    }
    // Nothing in a replay is live: a subagent that was running when the
    // transcript was written is not running now.
    this.plugin.subagents.orphanRunning();
    this.renderChips();
    // The wells exist now, so the stored pins can light their controls.
    this.renderPins();
    // Replies that were new when this chat was opened: the "New" line above the first of them.
    if (this.botId) {
      const n = this.plugin.bots.takeJustRead(this.botId) || this.plugin.bots.unreadCount(this.botId);
      if (n > 0) this.placeNewLineFromEnd(n);
    }
    // Calls since the last message, not yet sent along with one, come last.
    if (this.botId) for (const call of this.plugin.bots.callsFor(this.botId)) this.paintCallCard(call);
    this.stream?.sealReplay();
    this.scrollToEnd();
  }

  /* ----------------------------------------------------------------- pins */

  /** The user clicked a well's pin control: pin it, or unpin it. */
  private togglePinFor(key: string, text: string): void {
    const index = Number(key);
    if (!Number.isFinite(index)) return;
    this.pins = togglePin(this.pins, { key, text, index });
    this.renderPins();
  }

  /**
   * Repaint rung 0 and every well's pinned state from the one list. Also
   * asks the workspace to persist the leaf, because the pins ride the leaf
   * state and Obsidian only writes that when told a view's state changed.
   */
  private renderPins(): void {
    if (this.pinsEl) {
      renderPinTray(this.pinsEl, this.pins, {
        open: this.openPins,
        onToggleOpen: (key) => {
          if (this.openPins.has(key)) this.openPins.delete(key);
          else this.openPins.add(key);
          this.renderPins();
        },
        onUnpin: (key) => {
          this.pins = unpin(this.pins, key);
          this.openPins.delete(key);
          this.renderPins();
        },
        onJump: (key) => this.stream?.scrollToWell(key),
      });
    }
    for (const entry of this.transcript) {
      if (entry.role !== 'user') continue;
      const key = String(entry.index);
      this.stream?.setPinned(key, isPinned(this.pins, key));
    }
    this.app.workspace.requestSaveLayout();
  }

  /* -------------------------------------------------------------- context */

  /** The last file leaf, while it is still open. */
  private liveFileLeaf(): WorkspaceLeaf | null {
    const leaf = this.lastFileLeaf;
    if (!leaf || !(leaf.view instanceof FileView) || leaf.getRoot() !== this.app.workspace.rootSplit) return null;
    return leaf;
  }

  private refreshContext(): void {
    const refChips = this.refs.map((ref) => this.chipFor(ref));
    if (!this.plugin.settings.contextAwareness || !this.contextPinned) {
      this.composer?.renderTray(refChips);
      this.context = null;
      return;
    }
    const next = readContext(this.app, this.lastMarkdownView, this.liveFileLeaf());
    this.context = next;
    if (!next) {
      this.composer?.renderTray(refChips);
      return;
    }
    const range = selectionRangeLabel(next);
    this.composer?.renderTray([
      {
        icon: 'eye',
        label: next.basename,
        ...(next.selection && range ? { detail: range } : {}),
        onDismiss: () => {
          this.contextPinned = false;
          this.refreshContext();
        },
      },
      ...refChips,
    ]);
  }

  /* ------------------------------------------------------- block indexes */

  /** One monotonic position per rendered block, assigned once. */
  private indexForBlock(blockId: string): number {
    const existing = this.blockIndex.get(blockId);
    if (existing !== undefined) return existing;
    const index = this.turnCounter;
    this.turnCounter += 1;
    this.blockIndex.set(blockId, index);
    return index;
  }

  private async openPath(path: string): Promise<void> {
    const vault = this.plugin.vaultPath;
    const relative = path.startsWith(vault) ? path.slice(vault.length + 1) : path;
    const file = this.app.vault.getAbstractFileByPath(relative);
    if (file instanceof TFile) {
      await this.app.workspace.getLeaf(true).openFile(file);
      return;
    }
    this.revealPath(path);
  }

  private revealPath(path: string): void {
    // Electron only; the plugin is desktop-only for exactly this class of reason.
    const shell = (window as unknown as { require?: (m: string) => { shell?: { showItemInFolder?: (p: string) => void } } })
      .require?.('electron')?.shell;
    if (shell?.showItemInFolder) shell.showItemInFolder(path);
    else new Notice(`Could not reveal ${path}`);
  }

  /* -------------------------------------------------------------- turning */

  private ensureSession(): ProviderSession | null {
    if (this.session) return this.session;
    const settings = this.plugin.settings;
    /* The provider finds its own runtime. The view hands over where to look
       and what the child should inherit; a launch that cannot find the
       executable throws a message the user can act on, shown as an error
       event rather than swallowed into a pane stuck on Stop. */
    const config = {
      provider: this.provider,
      cliPath: this.plugin.pathFor(this.provider),
      cwd: this.plugin.vaultPath,
      configDir: this.app.vault.configDir,
      detect: {
        platform: Platform.isWin ? 'win32' as const : Platform.isMacOS ? 'darwin' as const : 'linux' as const,
        home: this.plugin.homeDir,
        path: process.env.PATH ?? '',
        extra: splitExtraPath(settings.extraPath),
        configured: this.plugin.pathFor(this.provider),
      },
      model: launchModelFor(this.chosenModel, this.plugin.modelFor(this.provider)),
      effort: settings.effort,
      // This tab's mode, which the composer may already have changed.
      permissionMode: this.permissionMode,
      resumeSessionId: this.resumeSessionId,
      pluginVersion: this.plugin.manifest.version,
      // Desktop auth truth (chat-mobile-engine-spec-v1.md section 4). Read
      // only by the Claude provider's spawn path; every other field above
      // this one already existed. Felix: `this.session?.authSource` (once a
      // session has connected) is the fact to show in Settings and the chat
      // header - see `provider/claude/authSource.ts`.
      allowEnvApiKey: settings.allowEnvApiKey,
      ...(this.botContext ? { instructions: this.botContext.instructions } : {}),
      ...(this.botContext?.agents ? { agents: this.botContext.agents } : {}),
      // The lead also reaches the other bots' own chats (ask_bot, 0.30.0); only the lead, so bots never ask each other in circles.
      // Every chat may ask for a connector's key with a box (0.42.0).
      obsidian: {
        ...obsidianBridge(this.app),
        ...(this.bot?.lead ? { askBot: (name: string, request: string) => this.askOtherBot(name, request) } : {}),
        addConnector: (spec: ConnectorRequest) => this.askForConnector(spec),
      },
      // Every bot gets every connector (Tom: "their skills and purpose will tell them what they should use").
      connectors: this.plugin.connectors.servers(),
    };
    const hooks: SessionHooks = {
        onEvent: (event) => this.store.apply(event),
        onApprovalRequest: (request) => this.store.apply(approvalEvent(request)),
        onApprovalSettled: (toolUseId, choice) =>
          this.store.apply({
            kind: 'tool-approval-resolved',
            toolUseId,
            allowed: choice !== 'deny',
            stream: null,
          }),
        onModeRefused: (mode: PermissionModeName, message: string) => {
          // The provider's own words. A refusal the user cannot see is a
          // control that lies, which is what this replaced.
          new Notice(`Could not switch to ${mode}: ${message}`);
        },
      };
    const runtime = this.requireRuntime();
    if (!runtime) return null;
    try {
      this.session = runtime.open(config, hooks);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.store.apply({ kind: 'error', message, stream: null });
      return null;
    }
    return this.session;
  }

  private async submit(text: string, attachments: Attachment[] = [], opts: { relayed?: boolean } = {}): Promise<void> {
    // The conversation goes on: no looking back yet.
    this.clearReflection();
    // The person writes: what was new has been read.
    if (!opts.relayed) {
      this.newLine?.remove();
      this.newLine = null;
    }
    /* A MESSAGE THAT NAMES A BOT goes to that bot's own chat, not to this
       one's session. A message handed over from another chat never routes
       again: a mention is one hop, asked by the person. */
    if (!opts.relayed && this.plugin.bots) {
      const named = botMentionsIn(text, this.plugin.bots.bots).filter((b) => b.id !== this.botId);
      if (named.length) {
        this.composer?.setStreaming(false);
        await this.sendMentions(text, named);
        return;
      }
    }
    if (this.remoteControlHandedOff) {
      // Two live writers on one session file fork it silently; the terminal's
      // CLI is the only writer while this pane is handed off.
      new Notice('This chat is open in a terminal with Remote Control. Bring it back before sending here.');
      this.composer?.setStreaming(false);
      return;
    }
    /* Read before any of the turn's bookkeeping, and only while the block is
       still owed: once it has travelled, a send never waits on the adapter
       again. Both engines pass through here, so neither needs its own read. */
    if (this.engine === 'own-key') return this.submitOwnKey(text, attachments);
    if (this.botId && !this.session) await this.prepareBot(this.resumeSessionId === null && this.store.state.sessionId === null);
    const session = this.ensureSession();
    if (!session) {
      this.composer?.setStreaming(false);
      return;
    }
    // Read now, not at the last selection change: a canvas selection fires none (0.24.0).
    this.refreshContext();
    const ctx = this.plugin.settings.contextAwareness && this.contextPinned ? this.context : null;
    const index = this.turnCounter;
    this.turnCounter += 1;
    this.transcript.push({ role: 'user', text, index, at: Date.now() });
    // Finished subagent chips dismiss on the next send.
    this.plugin.subagents.retireFinished();
    this.renderChips();
    const images: TurnImage[] = attachments.map((a) => ({
      name: a.name,
      mediaType: a.mediaType,
      data: a.data,
    }));
    /* THE MESSAGE'S CONTEXT, assembled once. Groups are re-resolved so the
       count the chip shows is the count the model gets; links in the text
       become note refs; the open note stays first because it always was. */
    const refs = [...this.refs.map((r) => this.refreshRef(r)), ...this.linkedRefs(text)];
    this.refs = [];
    const contexts: TurnContext[] = [];
    if (ctx) contexts.push({ kind: 'active', label: ctx.basename, count: 1, path: ctx.path });
    for (const ref of refs) {
      if (ref.kind !== 'note') this.sentGroups.set(ref.label, ref);
      contexts.push({
        kind: ref.kind,
        label: ref.label,
        count: ref.paths.length,
        path: ref.kind === 'note' ? ref.id : null,
      });
    }
    /* A SEND WHILE A TURN RUNS IS A FOLLOW-UP, never a stop (Tom, 2026-09-04).
       The CLI queues it and answers it as the next turn, so it enters the
       stream now, marked QUEUED, and the mark leaves when its turn begins. */
    const queued = this.store.state.status === 'streaming';
    if (queued) this.followUps = followUpSent(this.followUps);
    this.store.apply({
      kind: 'user-turn',
      text,
      contextNote: ctx ? ctx.basename : null,
      contextPath: ctx ? ctx.path : null,
      images,
      contexts,
      queued,
      key: String(index),
      stream: null,
    });
    /* The first prompt of a fresh conversation is pinned on send. The pin
       carries the words as typed, never the preamble the model receives: the
       tray answers "what did I ask", and the open note was not asked. */
    this.pins = pinFirstPrompt(this.pins, { key: String(index), text, index });
    this.renderPins();
    this.refreshContext();
    let outgoing = this.takeMentionNotes(withContext(text, ctx, refs));
    // Calls since the last message go along with this one: the bot learns of them, and a replay draws them here.
    if (this.botId) {
      const calls = this.plugin.bots.callsFor(this.botId);
      if (calls.length) {
        outgoing = `${calls.map(callContext).join('\n')}\n\n${outgoing}`;
        void this.plugin.bots.takeCalls(this.botId);
      }
    }
    if (this.botPreambleOwed && this.botContext) {
      this.botPreambleOwed = false;
      session.send(firstMessagePreamble(this.botContext.instructions, outgoing), images);
    } else {
      session.send(outgoing, images);
    }
    this.scrollToBottom();
  }

  /**
   * The own-key engine's `submit()`. Everything up to "send it" is the SAME
   * bookkeeping the Claude/Codex path does - the transcript entry, the
   * context refs, the pin, the `user-turn` event - because the view's
   * vocabulary does not change with the engine; only what answers it does.
   * Kept as its own method rather than a branch inside `submit()` because
   * the two paths diverge completely at the one line that matters (`session.send`
   * vs `runOwnKeyTurnNow`), and a single method trying to hold both reads
   * worse than two short ones.
   */
  private async submitOwnKey(text: string, attachments: Attachment[]): Promise<void> {
    if (attachments.length > 0) {
      // The own-key engine's own message shape (`EngineContentPart`) has no
      // image block at all - not a mobile-only limit, true on every
      // platform this engine runs on today (spec §6).
      new Notice('Images are not supported yet with your own API key.');
    }
    const ctx = this.plugin.settings.contextAwareness && this.contextPinned ? this.context : null;
    const index = this.turnCounter;
    this.turnCounter += 1;
    this.transcript.push({ role: 'user', text, index, at: Date.now() });
    const refs = [...this.refs.map((r) => this.refreshRef(r)), ...this.linkedRefs(text)];
    this.refs = [];
    const contexts: TurnContext[] = [];
    if (ctx) contexts.push({ kind: 'active', label: ctx.basename, count: 1, path: ctx.path });
    for (const ref of refs) {
      if (ref.kind !== 'note') this.sentGroups.set(ref.label, ref);
      contexts.push({
        kind: ref.kind,
        label: ref.label,
        count: ref.paths.length,
        path: ref.kind === 'note' ? ref.id : null,
      });
    }
    // Same rule as the Claude path: a send while a turn runs is a follow-up,
    // marked QUEUED, and answered as its own turn once the running one ends
    // (`ownKeyChain` below is what actually holds it).
    const queued = this.store.state.status === 'streaming';
    if (queued) this.followUps = followUpSent(this.followUps);
    this.store.apply({
      kind: 'user-turn',
      text,
      contextNote: ctx ? ctx.basename : null,
      contextPath: ctx ? ctx.path : null,
      images: [],
      contexts,
      queued,
      key: String(index),
      stream: null,
    });
    this.pins = pinFirstPrompt(this.pins, { key: String(index), text, index });
    this.renderPins();
    this.refreshContext();
    this.scrollToBottom();

    const prompt = this.takeMentionNotes(withContext(text, ctx, refs));
    this.ownKeyChain = this.ownKeyChain.then(() => {
      return this.runOwnKeyTurnNow(prompt);
    });
    await this.ownKeyChain;
  }

  /** One own-key model-API round trip (`runOwnKeyTurn`'s whole tool loop),
   * chained by `submitOwnKey` so two sends never race the same history. */
  private async runOwnKeyTurnNow(prompt: string): Promise<void> {
    const settings = loadOwnKeySettings(this.app);
    /* The key comes from the ONE backend the member chose (secrets.ts):
     * Obsidian's keychain, or the env file in the vault. Never the other
     * one as a fallback - a fallback is how a misconfiguration hides until
     * it bills the wrong account. The error names the backend so a key
     * sitting in the other place is found rather than retyped. */
    const hosts = { store: secretStorageOf(this.app), env: this.app.vault.adapter, envFilePath: settings.envFilePath };
    const backend = effectiveBackend(settings.secretsBackend, hosts.store);
    let apiKey = '';
    try {
      apiKey = await readProviderKey(hosts, backend, settings.provider);
    } catch (error) {
      this.store.apply({
        kind: 'error',
        message: `Could not read the API key from ${BACKEND_LABEL[backend]}: ${error instanceof Error ? error.message : 'unknown error'}`,
        stream: null,
      });
      return;
    }
    if (!apiKey) {
      this.store.apply({ kind: 'error', message: missingKeyMessage(settings.provider, backend), stream: null });
      return;
    }
    const provider = createModelProvider(settings.provider, apiKey, resolveTransports());
    const model = settings.model.trim() || DEFAULT_MODEL_FOR[settings.provider];
    /* THE VAULT'S OWN WORDS are this engine's whole system prompt, re-read
     * before every turn so an edit to AGENTS.md or a skill counts at once.
     * The Claude Code and Codex engines read the same files themselves from
     * their working directory; this engine has no runtime underneath it, so
     * the plugin hands them over (`src/vault/vaultContext.ts`). */
    await this.refreshVaultContext();
    let system = vaultSystemPrompt(this.vaultContext, MOBILE_TOOLS.map((tool) => tool.name));
    if (this.botId) {
      if (!this.botContext) await this.prepareBot(this.ownKeyHistory.length === 0);
      if (this.botContext) system = `${system}\n\n${this.botContext.instructions}`;
    }
    const controller = new AbortController();
    this.ownKeyAbort = controller;
    this.composer?.setStreaming(true);
    const hooks: OwnKeyHooks = {
      onEvent: (event) => this.store.apply(event),
      onApprovalRequest: (request) => this.store.apply(approvalEvent(request)),
      onApprovalSettled: (toolUseId, choice) =>
        this.store.apply({ kind: 'tool-approval-resolved', toolUseId, allowed: choice !== 'deny', stream: null }),
    };
    try {
      const result = await runOwnKeyTurn(
        this.ownKeyHistory,
        prompt,
        {
          provider,
          toolCtx: vaultToolsContextFor(this.app, () => this.lastMarkdownView),
          system,
          model,
          maxTokens: settings.maxTokens,
        },
        hooks,
        this.ownKeyWriteGate,
        controller.signal,
      );
      this.ownKeyHistory = result.history;
      this.stream?.appendOwnKeyCostLine(result.cost.estimatedUsd);
      this.recordUsage(result.cost.inputTokens, result.cost.outputTokens, 0, result.cost.estimatedUsd, typeof model === 'string' ? model : null);
    } finally {
      if (this.ownKeyAbort === controller) this.ownKeyAbort = null;
    }
  }

  /** Stop the turn that runs here (a Stop on an ask_bot card in the lead's chat). */
  stopTurn(): void {
    void this.stop();
  }

  private async stop(): Promise<void> {
    if (this.engine === 'own-key') {
      this.ownKeyAbort?.abort();
      return;
    }
    await this.session?.interrupt();
  }

  /** Ask the SDK what it can run, once per session. Empty stays empty. */
  private async loadModelCatalog(): Promise<void> {
    if (this.modelCatalogLoaded) return;
    this.modelCatalogLoaded = true;
    const models = await this.session?.supportedModels();
    if (models && models.length) {
      this.composer?.setModelCatalog(models);
      // The settings tab has no session to ask, so the plugin holds the answer.
      this.plugin.modelCatalog = models;
      // And the next pane offers it before its own session exists.
      void this.plugin.rememberCatalog(this.provider, models);
    }
  }

  /**
   * The tab's mode. Remembered whether or not a session exists yet.
   *
   * With no session this is the whole job: the choice is stored and the session
   * launches in it. With one running the provider is asked, and a refusal is
   * put back on screen - the composer chip returns to the mode that is actually
   * live, because a chip reading BYPASS over an ask-mode session is the defect
   * this method used to have.
   */
  private async changeMode(mode: PermissionModeName): Promise<void> {
    const previous = this.permissionMode;
    this.permissionMode = mode;
    if (!this.session) return;
    const ok = await this.session.setPermissionMode(mode);
    if (ok) {
      this.composer?.setModeDetail(this.runtime?.modeLabel?.(mode) ?? null);
      return;
    }
    this.permissionMode = previous;
    this.composer?.setMode(previous);
  }

  private async changeModel(model: string): Promise<void> {
    // With no session this is the whole job: the pick is stored and the
    // session launches with it as its model flag.
    this.chosenModel = model;
    await this.session?.setModel(model);
  }

  private changeEffort(effort: EffortName): void {
    // Effort is a launch option; it applies to the next session in this tab.
    this.plugin.settings.effort = effort;
    void this.plugin.saveSettings();
  }

  /* ------------------------------------------------------------ rendering */

  private onEvent(event: ChatEvent): void {
    this.events.push(event);
    this.routeSubagent(event);
    // The assistant's own words enter the transcript before the block renders.
    if (event.kind === 'text-final' && event.stream === null && event.text.trim()) {
      this.transcript.push({
        role: 'assistant',
        text: event.text,
        index: this.indexForBlock(event.blockId),
        at: Date.now(),
      });
    }
    if (event.stream === null) this.stream?.apply(event);
    if (event.kind === 'user-turn') this.composer?.setStreaming(true);
    if (event.kind === 'session' && event.stream === null && event.mcpServers?.length) this.plugin.connectors.noteSeen(event.mcpServers);
    if (event.kind === 'turn-end' && event.stream === null) this.recordUsage(event.usage.inputTokens, event.usage.outputTokens, event.usage.cacheReadTokens, event.usage.costUsd);
    /* A TURN END IS IDLE, whatever was queued. The CLI either answered the
       follow-up inside this turn (measured under a tool loop) or is about to
       open a turn for it (measured under plain text); the plugin cannot tell
       which at this moment, and a composer held on Stop for a second result
       that never comes is the defect seen live on 2026-09-04. If a queued turn
       does follow, its first signal below re-arms the busy state. */
    if (event.kind === 'turn-end') {
      this.settleTurn();
      this.composer?.setStreaming(false);
      this.signalFinish();
    }
    if (event.kind === 'aborted' || event.kind === 'error') {
      this.followUps = turnAborted();
      this.composer?.setStreaming(false);
    }
    if (
      event.stream === null &&
      (event.kind === 'thinking-open' || event.kind === 'text-open' || event.kind === 'tool-call')
    ) {
      this.turnSignal();
    }
    if (event.kind === 'session') this.paintHandoffAction();
    if (event.kind === 'session') this.paintRemoteControlAction();
    if (event.kind === 'session') {
      // The provider's own command list. The composer's placeholder has always
      // promised "/ runs commands"; this is what finally keeps the promise.
      if (event.slashCommands.length) {
        this.sessionCommands = event.slashCommands;
        void this.plugin.rememberCommands(this.provider, event.slashCommands);
      }
      this.refreshSlashCommands();
      // A session exists: the runtime is a fact now, and the trigger says so.
      this.composer?.lockProvider();
    }
    if (event.kind === 'session' && event.provider === 'claude') {
      // The `system`/`init` message that produced THIS `session` event is
      // the same one `ChatSession` reads `apiKeySource` off of
      // (`provider/claude/session.ts`'s `consume()`), synchronously, before
      // the normaliser ever emits this event - so `this.session.authSource`
      // is already the answer by the time this line runs.
      const source = this.session?.authSource;
      if (source) {
        this.plugin.noteClaudeAuthSource(source);
        this.refreshEngineStatus();
      }
    }
    if (event.kind === 'session' && event.model) {
      this.composer?.setModel(event.model);
      /* The catalogue is asked for ONCE the session has answered, because the
         control channel does not exist before that. It is fetched here rather
         than at construction for the same reason the model label is: no
         session, no catalogue, and no invented list in the meantime. */
      void this.loadModelCatalog();
    }
    if (event.kind === 'user-turn') this.startTicking();
    if (event.kind === 'aborted' || event.kind === 'error') this.stopTicking();
    if (event.kind === 'turn-end') this.stopTicking();
    if (event.kind === 'session' && event.sessionId && !this.sessionIds.includes(event.sessionId)) {
      this.sessionIds.push(event.sessionId);
    }
    if (event.kind === 'turn-end' || event.kind === 'aborted' || event.kind === 'error') {
      this.plugin.subagents.orphanRunning();
      this.renderChips();
      void this.archive();
    }
    this.trackBot(event);
    this.statusline?.render(this.store.state);
    this.scrollToBottom();
  }

  /* ----------------------------------------------------------------- bots */

  /** The bot's words for this session, read from its files. `fresh`: no working session to resume. */
  private async prepareBot(fresh: boolean): Promise<void> {
    const bot = this.bot;
    if (!bot) return;
    const registry = this.plugin.bots;
    const memory = await registry.readMemory(bot);
    const recent = fresh ? await registry.readRecent(bot, RECENT_CAP) : '';
    // Its assigned skills, whole (the vault's list may not be read yet when a bot tab opens).
    const skills: Array<{ name: string; path: string; text: string }> = [];
    if (bot.skills.length) {
      const vault = this.vaultContext.skills.length ? this.vaultContext : await readVaultContext(this.app.vault.adapter);
      for (const s of assignedSkills(bot.skills, vault.skills)) {
        try {
          skills.push({ name: s.name, path: s.path, text: await this.app.vault.adapter.read(s.path) });
        } catch {
          // A skill that cannot be read is left out; the bot still has its name in the vault's list.
        }
      }
    }
    const instructions = botInstructions({ bot, memory, recent, others: registry.bots.filter((b) => b.id !== bot.id), conversations: this.plugin.archiveFolder(), skills });
    const agents = bot.lead && this.engine !== 'own-key' && this.provider === 'claude' ? leadAgents(bot, registry.bots) : null;
    this.botContext = { instructions, agents };
    // Codex takes a bot's words as developer instructions since 0.44.0, so nothing goes in front of the first message any more.
    this.botPreambleOwed = false;
  }

  /** What the bot is doing, for the Bots tab and its face here; its words, into its notes. */
  private trackBot(event: ChatEvent): void {
    const id = this.botId;
    if (!id) return;
    const registry = this.plugin.bots;
    if (event.kind === 'session' && event.sessionId && this.engine !== 'own-key') {
      void registry.rememberSession(id, { provider: this.provider, sessionId: event.sessionId });
    }
    if (event.stream !== null) return;
    switch (event.kind) {
      case 'tool-call':
        // The face becomes what it works on: a book while it reads, a magnifier while it searches.
        registry.setActivity(id, { state: 'work', subject: shapeOfTool(event.name, event.target) });
        break;
      case 'tool-approval-resolved':
        registry.setActivity(id, { state: 'work', subject: registry.activity.get(id)?.subject ?? null });
        break;
      case 'user-turn':
      case 'text-open':
        // Its own words: the face comes home.
        registry.setActivity(id, { state: 'work', subject: null });
        break;
      case 'thinking-open':
        registry.setActivity(id, { state: 'think' });
        break;
      case 'tool-approval':
        registry.setActivity(id, { state: 'need', reason: event.purpose || event.name });
        this.notifyAboutBot('need', `Needs your OK: ${event.purpose || event.name}`);
        this.voiceNeedsYou(event.purpose || event.name);
        break;
      case 'tool-question':
        registry.setActivity(id, { state: 'need', reason: 'A question for you' });
        this.notifyAboutBot('need', 'Has a question for you');
        this.voiceNeedsYou('a question');
        break;
      case 'turn-end':
      case 'aborted':
        {
          /* A reply counts as unread only when it was for the person: not an
             answer the lead asked for (ask_bot) and not one said in a call. */
          const forThePerson = this.relayWaiters.length === 0 && !this.voiceWait;
          const unseen = event.kind === 'turn-end' && forThePerson && !this.isBeingLookedAt();
          if (unseen) {
            this.noteUnseenTurn();
            this.notifyAboutBot('done', event.kind === 'turn-end' ? event.text : '');
          }
          registry.setActivity(id, { state: 'idle' }, unseen);
        }
        void this.logBotTurns();
        this.scheduleReflection();
        this.voiceAnswered();
        this.relayAnswered();
        break;
      case 'error':
        registry.setActivity(id, { state: 'sad', reason: 'Something went wrong' });
        void this.logBotTurns();
        this.voiceAnswered(event.message);
        this.relayAnswered();
        break;
      default:
        return;
    }
    const now = registry.activity.get(id);
    this.botFace?.setState(now?.state ?? 'idle');
    this.botFace?.setSubject(now?.state === 'work' ? (now.subject ?? null) : null);
    if (this.call) this.callFace?.setSubject(now?.state === 'work' ? (now.subject ?? null) : null);
  }

  /* ------------------------------------------------------------ journal */

  /** A turn ended: once the conversation stays quiet for QUIET_MS, the bot looks back at it (src/bots/journal.ts). */
  private scheduleReflection(): void {
    this.clearReflection();
    if (!this.botId || this.engine === 'own-key' || !this.runtime?.reflect) return;
    this.reflectTimer = window.setTimeout(() => void this.reflect(), QUIET_MS);
  }

  private clearReflection(): void {
    if (this.reflectTimer === null) return;
    window.clearTimeout(this.reflectTimer);
    this.reflectTimer = null;
  }

  /**
   * The bot looks back at what was said since it last did, without tools, and
   * writes what is worth keeping into its own journal; nothing worth keeping,
   * nothing written. Everything it needs is taken first, so it also runs for
   * a tab that is closing.
   */
  private async reflect(): Promise<void> {
    this.clearReflection();
    const bot = this.bot;
    const runtime = this.runtime;
    const turns = this.transcript.slice(this.reflected).map((t) => ({ role: t.role, text: t.text }));
    this.reflected = this.transcript.length;
    if (!bot || !runtime?.reflect || !worthReflecting(turns)) return;
    const config = this.oneShotConfig();
    const registry = this.plugin.bots;
    try {
      const { system, prompt } = reflectionPrompt(bot, turns, await registry.recentJournal(bot));
      const entries = parseReflection(await runtime.reflect(config, system, prompt));
      if (!entries.length) return;
      await registry.appendJournal(bot, entries, Date.now());
      new Notice(`${bot.name} noted ${entries.length === 1 ? 'an insight' : `${entries.length} insights`} in its journal.`);
    } catch (error) {
      console.warn(`[icor-for-life-chat] ${bot.name} could not write its journal`, error);
    }
  }

  /** What a one-shot run without tools needs (the journal, a call's recap); `model` overrides the chat's. */
  private oneShotConfig(model?: string) {
    const settings = this.plugin.settings;
    return {
      cliPath: this.plugin.pathFor(this.provider),
      cwd: this.plugin.vaultPath,
      detect: {
        platform: Platform.isWin ? 'win32' as const : Platform.isMacOS ? 'darwin' as const : 'linux' as const,
        home: this.plugin.homeDir,
        path: process.env.PATH ?? '',
        extra: splitExtraPath(settings.extraPath),
        configured: this.plugin.pathFor(this.provider),
      },
      model: model ?? launchModelFor(this.chosenModel, this.plugin.modelFor(this.provider)),
      allowEnvApiKey: settings.allowEnvApiKey,
    };
  }

  /** New turns into the bot's conversation notes, one note per day, appended. */
  private async logBotTurns(): Promise<void> {
    const bot = this.bot;
    if (!bot) return;
    const fresh = this.transcript.slice(this.botLogged);
    if (fresh.length === 0) return;
    this.botLogged = this.transcript.length;
    const turns: LoggedTurn[] = fresh.map((t) => ({ role: t.role, text: t.text, at: t.at }));
    // What it read or changed on the way, as links under its answer.
    const worked = touchedPaths(this.events.slice(this.botEventsLogged), this.plugin.vaultPath, [bot.file, bot.memoryFile])
      .filter((p) => !p.startsWith(`${this.plugin.archiveFolder()}/`))
      .map((p) => this.plugin.bots.linkTo(p))
      .filter((l): l is string => !!l);
    this.botEventsLogged = this.events.length;
    const last = [...turns].reverse().find((t) => t.role === 'assistant');
    if (last && worked.length) last.touched = worked;
    try {
      await this.plugin.bots.appendConversation(bot, turns, this.engine === 'own-key' ? 'own-key' : this.provider);
    } catch (error) {
      new Notice(`Could not save ${bot.name}'s conversation: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /* -------------------------------------------------------------- mentions */

  /** The bots `@` can name in this tab: every bot but this tab's own. */
  private paintMentionBots(): void {
    const bots = this.plugin.bots?.bots ?? [];
    this.composer?.setMentionBots(
      bots.filter((b) => !b.hidden && b.id !== this.botId).map((b) => ({ name: b.name, description: b.description, ref: botRef(b.name) })),
    );
  }

  /** What mentioned bots answered, ahead of the next message to this tab's bot. */
  private takeMentionNotes(prompt: string): string {
    if (!this.mentionNotes.length) return prompt;
    const notes = this.mentionNotes.join('\n');
    this.mentionNotes = [];
    return `${notes}\n\n${prompt}`;
  }

  /**
   * The person named bots: each gets the message in its own chat (opened in
   * the background when closed), with the last turns of this one. A card here
   * shows who was asked and, when it comes, the answer.
   */
  private async sendMentions(text: string, bots: Bot[]): Promise<void> {
    const origin = this.bot;
    const from = origin ? `${origin.name}'s chat` : 'a chat';
    const recent = this.transcript.slice(-8).map((t) => ({ role: t.role, text: t.text }));
    const provider = this.engine === 'own-key' ? 'own-key' : this.provider;
    if (origin) void this.plugin.bots.appendBlock(origin, `**You** · ${hhmm(Date.now())}\n\n${text.trim()}\n`, Date.now(), provider);
    for (const bot of bots) {
      const card = this.renderMentionCard(bot, text);
      const message = handOverText({ from, text, recent, fromBotName: origin?.name ?? null });
      try {
        const answer = (await this.plugin.relayToBot(bot.id, message)).trim() || 'Done.';
        this.paintMentionAnswer(card, bot, answer);
        this.mentionNotes.push(answerNote(bot.name, answer));
        if (origin) void this.plugin.bots.appendBlock(origin, `> **${bot.name}** answered in their own chat: ${answer.split('\n')[0] ?? ''}\n`, Date.now(), provider);
      } catch (error) {
        this.paintMentionAnswer(card, bot, null, error instanceof Error ? error.message : String(error));
      }
    }
  }

  /**
   * The lead asks another bot in its own chat (the ask_bot tool): the request
   * shows here as a card and goes into that bot's chat through the same relay
   * as a mention, and its answer comes back as the tool's result. A bot that
   * takes longer than ASK_OTHER_WAIT_MS is left to finish in its own chat.
   */
  private async askOtherBot(name: string, request: string): Promise<string> {
    const origin = this.bot;
    const registry = this.plugin.bots;
    const key = name.replace(/^@|^\[\[|\]\]$/g, '').split('|')[0]!.trim().toLowerCase();
    const others = registry.bots.filter((b) => b.id !== origin?.id && !b.hidden);
    const bot = others.find((b) => b.id.toLowerCase() === key || b.name.toLowerCase() === key);
    if (!bot) return `There is no other bot called "${name}". The bots are: ${others.map((b) => b.name).join(', ') || 'none yet'}.`;
    if (!request.trim()) return 'The request is empty: write what you need from the bot.';
    const card = this.renderMentionCard(bot, request);
    const provider = this.engine === 'own-key' ? 'own-key' : this.provider;
    const message = handOverText({ from: origin ? `${origin.name}, your lead` : 'the lead', text: request, recent: [], fromBotName: origin?.name ?? null });
    // Block-bodied callbacks only: a concise one returning a component froze Obsidian once (test/thenable.test.mjs).
    const answer: Promise<{ a: string } | { error: string }> = this.plugin.relayToBot(bot.id, message).then(
      (a) => {
        return { a: a.trim() || 'Done.' };
      },
      (error: unknown) => {
        return { error: error instanceof Error ? error.message : String(error) };
      },
    );
    const waited = await Promise.race([answer, new Promise<null>((resolve) => window.setTimeout(() => resolve(null), ASK_OTHER_WAIT_MS))]);
    if (waited === null) {
      const el = card.querySelector('.aic-mention__answer');
      if (el instanceof HTMLElement) el.setText(`${bot.name} is still working on it in its own chat…`);
      void answer.then((late) => {
        if ('error' in late) this.paintMentionAnswer(card, bot, null, late.error);
        else this.paintMentionAnswer(card, bot, late.a);
      });
      return `${bot.name} is still working on it in its own chat. Tell the person it will answer there, and go on.`;
    }
    if ('error' in waited) {
      this.paintMentionAnswer(card, bot, null, waited.error);
      return `${bot.name} could not be asked: ${waited.error}`;
    }
    this.paintMentionAnswer(card, bot, waited.a);
    if (origin) void registry.appendBlock(origin, `> **${bot.name}** answered in their own chat: ${waited.a.split('\n')[0] ?? ''}\n`, Date.now(), provider);
    return `${bot.name} answered in its own chat:\n\n${waited.a}`;
  }

  private renderMentionCard(bot: Bot, text: string): HTMLElement {
    const card = this.stream?.block('aic-mention') ?? this.contentEl.createDiv({ cls: 'aic-mention' });
    const head = card.createDiv({ cls: 'aic-mention__head' });
    const faceEl = head.createDiv({ cls: 'aic-mention__face' });
    new BotFace(faceEl, { name: bot.name, shape: bot.face, eyes: bot.eyes, color: bot.color, lead: bot.lead }, 28, 'work', undefined, { still: true });
    head.createDiv({ cls: 'aic-mention__to', text: `To ${bot.name}` });
    const open = head.createEl('button', { cls: 'clickable-icon aic-mention__open', attr: { 'aria-label': `Open ${bot.name}'s chat` } });
    setIcon(open, 'arrow-up-right');
    open.addEventListener('click', () => void this.plugin.openBot(bot.id));
    /* ITS STATE AND A STOP (0.41.0, findings item 7): Waiting until the
       bot starts, then Working or Needs you as its own chat shows, then
       Answered, Stopped or Failed. Stop ends its turn in its own chat. */
    const state = head.createSpan({ cls: 'aic-mention__state ik-chip', text: 'Waiting' });
    const stop = head.createEl('button', { cls: 'ik-btn ik-btn--sm aic-mention__stop', text: 'Stop' });
    const registry = this.plugin.bots;
    const ref = registry.on('activity', (id: unknown) => {
      if (id !== bot.id || !card.hasClass('is-open')) return;
      const s = registry.activity.get(bot.id)?.state;
      if (s === 'work' || s === 'think') state.setText('Working');
      else if (s === 'need') state.setText('Needs you');
    });
    this.mentionCards.set(card, { stopped: false, done: () => registry.offref(ref) });
    card.addClass('is-open');
    stop.addEventListener('click', () => {
      const m = this.mentionCards.get(card);
      if (m) m.stopped = true;
      stop.disabled = true;
      state.setText('Stopping…');
      this.plugin.stopBot(bot.id);
    });
    card.createDiv({ cls: 'aic-mention__asked', text: text.trim() });
    card.createDiv({ cls: 'aic-mention__answer is-pending', text: `${bot.name} is on it…` });
    this.scrollToBottom();
    return card;
  }

  /**
   * A KEY BOX IN THE CHAT (0.42.0). A bot asked for a connector: the card
   * says what it is and where it reaches, and has a password field the person
   * pastes the key into. Save keeps it in Obsidian's keychain and adds the
   * connector to this chat at once (and to every chat that starts); the bot
   * gets back only whether it worked. The key is never put into the
   * conversation, a note or a log, and the field is emptied right away.
   */
  private askForConnector(spec: ConnectorRequest): Promise<string> {
    return new Promise((resolve) => {
      const connector: Connector = {
        name: spec.name.trim(),
        kind: spec.kind,
        ...(spec.kind === 'http' ? { url: (spec.url ?? '').trim() } : { command: (spec.command ?? '').trim(), args: spec.args ?? [] }),
        key: { place: spec.keyPlace, ...(spec.keyName ? { name: spec.keyName.trim() } : {}) },
        ...(spec.hint ? { hint: spec.hint.trim() } : {}),
        addedAt: Date.now(),
      };
      const problem = connectorProblem(connector, this.plugin.connectors.all.filter((c) => c.name !== connector.name).map((c) => c.name));
      if (problem) {
        resolve(`The connector cannot be added: ${problem}`);
        return;
      }
      const card = this.stream?.block('aic-keybox') ?? this.contentEl.createDiv({ cls: 'aic-keybox' });
      const head = card.createDiv({ cls: 'aic-keybox__head' });
      const icon = head.createSpan({ cls: 'aic-keybox__icon' });
      setIcon(icon, 'plug');
      // Its logo, from the service's own address (0.43.0).
      void this.plugin.logos.logo(domainFor(connector.name, connector.url)).then((src) => {
        if (!src) return;
        icon.empty();
        icon.createEl('img', { attr: { src, alt: '', width: 16, height: 16 } });
      });
      head.createSpan({ cls: 'aic-keybox__title', text: `Connect ${connector.name}` });
      card.createDiv({ cls: 'aic-keybox__where', text: connectorWhere(connector) });
      const needsKey = connector.key.place !== 'none';
      let input: HTMLInputElement | null = null;
      if (needsKey) {
        if (connector.hint) card.createDiv({ cls: 'aic-keybox__hint', text: connector.hint });
        input = card.createEl('input', { cls: 'aic-keybox__input', attr: { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'Paste the key here', 'aria-label': `Key for ${connector.name}` } });
        card.createDiv({ cls: 'aic-keybox__note', text: "It goes straight into Obsidian's keychain. No bot sees it, and it is never written into the chat or a note." });
      } else {
        card.createDiv({ cls: 'aic-keybox__note', text: 'It needs no key.' });
      }
      const row = card.createDiv({ cls: 'aic-keybox__row' });
      const save = row.createEl('button', { cls: 'ik-btn ik-btn--sm ik-btn--marker', text: needsKey ? 'Save key and connect' : 'Connect' });
      const cancel = row.createEl('button', { cls: 'ik-btn ik-btn--sm', text: 'Not now' });
      const status = card.createDiv({ cls: 'aic-keybox__status' });
      const finish = (text: string, answer: string) => {
        if (input) input.value = '';
        input?.remove();
        row.remove();
        status.setText(text);
        card.addClass('is-done');
        resolve(answer);
      };
      cancel.addEventListener('click', () => finish('Not connected.', `The person chose not to connect ${connector.name} now.`));
      save.addEventListener('click', () => void (async () => {
        const key = input?.value ?? '';
        const problem = await this.plugin.connectors.add(connector, key);
        if (problem) {
          status.setText(problem);
          return;
        }
        // Claude Code takes it into this chat at once; another engine from its next chat.
        if (!this.session?.setConnectors) {
          finish(`Saved. Every bot gets ${connector.name} from its next chat.`, `${connector.name} is saved; its tools come with the next chat (this engine loads connectors when a chat starts). The key is kept in Obsidian's keychain; you never see it.`);
          return;
        }
        const failed = await this.session.setConnectors(this.plugin.connectors.servers());
        finish(failed ? `Saved. It did not connect yet: ${failed}` : `Connected. Every bot can use ${connector.name} now.`,
          failed ? `${connector.name} was saved, but it did not connect: ${failed}` : `${connector.name} is connected and its tools can be used now. The key is kept in Obsidian's keychain; you never see it.`);
      })());
      input?.focus();
      this.scrollToBottom();
    });
  }

  /** Each open ask_bot card: whether it was stopped, and how to stop listening for its bot's state. */
  private readonly mentionCards = new WeakMap<HTMLElement, { stopped: boolean; done: () => void }>();

  private paintMentionAnswer(card: HTMLElement, bot: Bot, answer: string | null, error?: string): void {
    const el = card.querySelector('.aic-mention__answer');
    if (!(el instanceof HTMLElement)) return;
    const m = this.mentionCards.get(card);
    m?.done();
    card.removeClass('is-open');
    card.querySelector('.aic-mention__stop')?.remove();
    card.querySelector('.aic-mention__state')?.setText(m?.stopped ? 'Stopped' : answer === null ? 'Failed' : 'Answered');
    card.toggleClass('is-stopped', m?.stopped === true);
    el.removeClass('is-pending');
    el.empty();
    if (m?.stopped && (!answer || answer === 'Done.')) {
      el.setText(`You stopped ${bot.name}. What it did so far is in its own chat.`);
      return;
    }
    if (answer === null) {
      el.addClass('is-error');
      el.setText(`${bot.name} could not be asked: ${error ?? 'unknown reason'}`);
      return;
    }
    el.createSpan({ cls: 'aic-mention__who', text: `${bot.name}: ` });
    const first = answer.split(/\n\s*-{3,}\s*\n/)[0] ?? answer;
    el.createSpan({ text: first.length > 600 ? `${first.slice(0, 599)}…` : first });
    this.scrollToBottom();
  }

  /** A message handed over from another chat: sent here, answered back. */
  relay(text: string): Promise<string> {
    return new Promise((resolve) => {
      this.relayWaiters.push({ before: this.transcript.length, resolve });
      void this.submit(text, [], { relayed: true });
    });
  }

  private relayAnswered(): void {
    const w = this.relayWaiters.shift();
    if (!w) return;
    w.resolve(this.transcript.slice(w.before).filter((t) => t.role === 'assistant').map((t) => t.text).join('\n\n'));
  }

  /* ---------------------------------------------------------- voice calls */

  /** The call button, in the view header and in the pane's own row: only for a bot, only with voice calls on. */
  paintCallButton(): void {
    const show = this.botId !== null && this.plugin.voice.state.enabled;
    if (show && !this.callAction) {
      this.callAction = this.addAction('phone', 'Call', () => void this.toggleCall());
      if (this.paneHeaderEl) this.callActionInPane = iconButton(this.paneHeaderEl, 'phone', 'Call', () => void this.toggleCall());
    }
    for (const el of [this.callAction, this.callActionInPane]) {
      if (!el) continue;
      el.toggleClass('is-hidden', !show);
      const label = this.call ? 'Hang up' : `Call ${this.bot?.name ?? 'this bot'}`;
      el.setAttr('aria-label', label);
      setIcon(el, this.call ? 'phone-off' : 'phone');
    }
  }

  /** Start a call with this tab's bot, or end the one that is on. */
  async toggleCall(): Promise<void> {
    if (this.call) {
      this.call.hangUp();
      return;
    }
    const bot = this.bot;
    const voice = this.plugin.voice;
    if (!bot || !voice.state.enabled) return;
    let url: string;
    try {
      url = await voice.signedUrl();
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error));
      return;
    }
    /* The tab closed while the call's address was being fetched (closed by
       hand, or AI Chat reloaded): no call starts from a tab that is gone, or
       it would talk on with no way to hang it up. */
    if (this.closing || this.call) return;
    const botVoice = bot.voice ?? { id: voice.state.defaultVoiceId, name: voice.state.defaultVoiceName, speed: 1, language: 'auto' };
    const call = new VoiceCall(url, { botName: bot.name, botLine: bot.description, voice: botVoice, firstMessage: `Hi, it's ${bot.name}.` }, {
      phase: (phase) => this.paintCallPhase(phase),
      line: (line) => this.paintCallLine(line),
      draft: (who, text) => this.paintCallDraft(who, text),
      changed: (line) => this.paintCallLine(line),
      askBot: (request) => this.askFromCall(request),
      error: (message) => new Notice(message),
      ended: (lines, startedAt, endedAt) => void this.callEnded(lines, startedAt, endedAt),
    });
    this.call = call;
    this.plugin.bots.setOnCall(bot.id, true);
    this.renderCallBar();
    if (this.plugin.settings.callIsland && Platform.isDesktopApp) {
      this.island = CallIsland.open({
        botName: bot.name,
        faceSvg: faceIconSvg(bot.name, bot.face, bot.color, bot.eyes, bot.lead),
        colour: botColour(bot.name, bot.color, botShape(bot.name, bot.face, bot.lead), bot.lead),
        onMute: () => this.toggleCallMute(),
        onHangUp: () => this.call?.hangUp(),
      });
    }
    this.paintCallButton();
    await call.connect();
  }

  /** A request the voice passed on: sent here like a typed one, answered back to be spoken. */
  private askFromCall(request: string): Promise<string> {
    return new Promise((resolve) => {
      const before = this.transcript.length;
      const timer = window.setTimeout(() => {
        if (!this.voiceWait) return;
        this.voiceWait.late = true;
        resolve("I'm still working on that. I'll tell you as soon as it's done.");
      }, ASK_BOT_WAIT_MS);
      this.voiceWait = { before, resolve, timer, late: false };
      void this.submit(spokenRequest(request));
    });
  }

  /** The bot finished: its answer to the voice, or, when the voice moved on, said as soon as it is ready. */
  private voiceAnswered(error?: string): void {
    const wait = this.voiceWait;
    if (!wait) return;
    this.voiceWait = null;
    window.clearTimeout(wait.timer);
    const answer = this.transcript.slice(wait.before).filter((t) => t.role === 'assistant').map((t) => t.text).join('\n\n');
    // Never "Done." for a turn that did nothing: the voice said "It's open" for a request that failed (0.23.0).
    const spoken = voiceReply(spokenPart(answer), error);
    if (!wait.late) wait.resolve(spoken);
    else this.call?.announce(spoken);
  }

  /** The bot is waiting for an OK on the screen: the voice says so instead of going quiet. */
  private voiceNeedsYou(reason: string): void {
    const wait = this.voiceWait;
    if (!wait || wait.late) return;
    wait.late = true;
    window.clearTimeout(wait.timer);
    wait.resolve(`I need your OK on the screen first: ${reason}.`);
  }

  private renderCallBar(): void {
    this.callBar?.remove();
    this.callFace?.destroy();
    const bot = this.bot;
    if (!bot) return;
    /* The call: its bar (face, name, status, mute, hang up) and under it the
       live transcript, both sides, each line as it is spoken (0.36.0, Tom:
       "during a call I'd like to see the ongoing live transcript between me
       and the bot"). */
    const box = createDiv({ cls: 'aic-call' });
    this.contentEl.prepend(box);
    this.callBar = box;
    const bar = box.createDiv({ cls: 'aic-call-bar' });
    const faceEl = bar.createDiv({ cls: 'aic-call-bar__face' });
    this.callFace = new BotFace(faceEl, { name: bot.name, shape: bot.face, eyes: bot.eyes, color: bot.color, lead: bot.lead }, 40, 'rest', undefined, { still: true });
    const text = bar.createDiv({ cls: 'aic-call-bar__text' });
    text.createDiv({ cls: 'aic-call-bar__name', text: bot.name });
    text.createDiv({ cls: 'aic-call-bar__status', text: 'Connecting…' });
    const mute = bar.createEl('button', { cls: 'clickable-icon aic-call-bar__mute', attr: { 'aria-label': 'Mute' } });
    setIcon(mute, 'mic');
    mute.addEventListener('click', () => this.toggleCallMute());
    const end = bar.createEl('button', { cls: 'aic-call-bar__end', attr: { 'aria-label': 'Hang up' } });
    setIcon(end, 'phone-off');
    end.addEventListener('click', () => this.call?.hangUp());
    const live = box.createDiv({ cls: 'aic-call-live' });
    const toggle = live.createEl('button', { cls: 'aic-call-live__toggle', attr: { 'aria-expanded': 'true' } });
    setIcon(toggle.createSpan({ cls: 'aic-call-live__chev' }), 'chevron-down');
    toggle.createSpan({ text: 'Transcript' });
    const list = live.createDiv({ cls: 'aic-call-live__list', attr: { role: 'log', 'aria-live': 'polite', 'aria-label': 'Live transcript' } });
    list.createDiv({ cls: 'aic-call-live__empty', text: 'What you and the bot say shows here as it is spoken.' });
    toggle.addEventListener('click', () => {
      const open = !live.hasClass('is-closed');
      live.toggleClass('is-closed', open);
      toggle.setAttr('aria-expanded', String(!open));
    });
    this.callLines = new WeakMap();
    const started = Date.now();
    this.callTimer = window.setInterval(() => {
      const s = Math.floor((Date.now() - started) / 1000);
      box.setAttr('data-time', `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
      this.paintCallPhase(null);
    }, 1000);
  }

  /** Mute or unmute, from the bar or the island: both show it. */
  private toggleCallMute(): void {
    if (!this.call) return;
    this.call.setMuted(!this.call.isMuted);
    const mute = this.callBar?.querySelector<HTMLElement>('.aic-call-bar__mute');
    if (mute) {
      setIcon(mute, this.call.isMuted ? 'mic-off' : 'mic');
      mute.setAttr('aria-label', this.call.isMuted ? 'Unmute' : 'Mute');
      mute.toggleClass('is-on', this.call.isMuted);
    }
    this.paintCallPhase(null);
  }

  private callPhase: CallPhase = 'connecting';
  private paintCallPhase(phase: CallPhase | null): void {
    if (phase) this.callPhase = phase;
    const bar = this.callBar;
    if (!bar) return;
    const words: Record<CallPhase, string> = { connecting: 'Connecting…', listening: 'Listening', thinking: 'Working on it', speaking: 'Speaking', ended: 'Call ended' };
    const time = bar.getAttr('data-time');
    bar.querySelector('.aic-call-bar__status')?.setText(time ? `${words[this.callPhase]} · ${time}` : words[this.callPhase]);
    this.island?.phase(this.callPhase, time ?? '', this.call?.isMuted ?? false);
    const face: Record<CallPhase, FaceState> = { connecting: 'rest', listening: 'idle', thinking: 'think', speaking: 'work', ended: 'rest' };
    this.callFace?.setState(face[this.callPhase]);
  }

  /** Each line of the transcript and its row, so a corrected line repaints where it is. */
  private callLines = new WeakMap<CallLine, HTMLElement>();

  /** A final line: its own row (the draft of that side goes), or, when it was corrected, its row repainted. */
  private paintCallLine(line: CallLine): void {
    const list = this.callBar?.querySelector<HTMLElement>('.aic-call-live__list');
    if (!list) return;
    const known = this.callLines.get(line);
    if (known) {
      known.querySelector('.aic-call-live__text')?.setText(line.text);
      return;
    }
    list.querySelector(`.aic-call-live__row.is-draft[data-who="${line.who}"]`)?.remove();
    const row = this.callRow(list, line.who);
    row.querySelector('.aic-call-live__text')?.setText(line.text);
    this.callLines.set(line, row);
    this.island?.words(line.who, line.text, false);
  }

  /** Words still being spoken: one lighter row per side at the end, replaced by the final line. */
  private paintCallDraft(who: CallLine['who'], text: string | null): void {
    const list = this.callBar?.querySelector<HTMLElement>('.aic-call-live__list');
    if (!list) return;
    let row = list.querySelector<HTMLElement>(`.aic-call-live__row.is-draft[data-who="${who}"]`);
    if (text === null) {
      row?.remove();
      return;
    }
    row ??= this.callRow(list, who, true);
    row.querySelector('.aic-call-live__text')?.setText(text);
    this.island?.words(who, text, true);
    if (row !== list.lastElementChild && row.nextElementSibling?.hasClass('is-draft') !== true) list.appendChild(row);
    this.stickCallList(list);
  }

  private callRow(list: HTMLElement, who: CallLine['who'], draft = false): HTMLElement {
    list.querySelector('.aic-call-live__empty')?.remove();
    // A final line goes before any draft still being spoken, so the live words stay last.
    const firstDraft = list.querySelector('.aic-call-live__row.is-draft');
    const row = createDiv({ cls: `aic-call-live__row is-${who}${draft ? ' is-draft' : ''}`, attr: { 'data-who': who } });
    row.createDiv({ cls: 'aic-call-live__who', text: who === 'you' ? 'You' : (this.bot?.name ?? 'Bot') });
    row.createDiv({ cls: 'aic-call-live__text' });
    const near = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    if (!draft && firstDraft) list.insertBefore(row, firstDraft);
    else list.appendChild(row);
    if (near) this.stickCallList(list);
    return row;
  }

  /** Keep the newest words in view, unless the person scrolled up to read. */
  private stickCallList(list: HTMLElement): void {
    if (list.scrollHeight - list.scrollTop - list.clientHeight < 80) list.scrollTop = list.scrollHeight;
  }

  /**
   * The call is over: the bar goes, a card for the call lands in the feed,
   * the bot writes its recap (one run, no tools, from the call's words and
   * what its chat did meanwhile), and the call with its recap goes into the
   * day's conversation note. It is kept until the next message, which takes
   * it along to the bot.
   */
  private async callEnded(lines: CallLine[], startedAt: number, endedAt: number): Promise<void> {
    const bot = this.bot;
    this.call = null;
    if (this.callTimer !== null) window.clearInterval(this.callTimer);
    this.callTimer = null;
    this.callFace?.destroy();
    this.callFace = null;
    this.callBar?.remove();
    this.callBar = null;
    this.island?.close();
    this.island = null;
    this.paintCallButton();
    if (!bot) return;
    this.plugin.bots.setOnCall(bot.id, false);
    if (!lines.some((l) => l.text.trim())) return;
    const record: CallRecord = { startedAt, endedAt, recap: null, lines: lines.map((l) => ({ ...l })) };
    const card = this.paintCallCard(record, true);
    this.scrollToBottom();
    record.recap = await this.writeCallRecap(bot, record);
    if (card) this.fillCallCard(card, record);
    try {
      await this.plugin.bots.addCall(bot.id, record);
      await this.plugin.bots.appendBlock(bot, renderCall(bot.name, lines, startedAt, endedAt, record.recap), startedAt, this.engine === 'own-key' ? 'own-key' : this.provider);
    } catch (error) {
      new Notice(`Could not save the call: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The bot's recap of a call, or null when it could not be written (no engine that runs one-shots, or it failed). */
  private async writeCallRecap(bot: Bot, call: CallRecord): Promise<string | null> {
    const runtime = this.runtime;
    if (!runtime?.reflect) return null;
    const worked = this.transcript.filter((t) => t.at >= call.startedAt).map((t) => ({ role: t.role, text: t.text }));
    const { system, prompt } = callRecapPrompt(bot.name, call.lines, call.startedAt, call.endedAt, worked);
    try {
      // A recap is short work: the quick model when the engine is Claude.
      return cleanRecap(await runtime.reflect(this.oneShotConfig(this.provider === 'claude' ? 'haiku' : undefined), system, prompt));
    } catch (error) {
      console.warn(`[icor-for-life-chat] ${bot.name} could not write the recap of the call`, error);
      return null;
    }
  }

  /** A call in the feed: when and how long, the recap (or that it is being written), and the words, folded. */
  private paintCallCard(call: CallRecord, writing = false): HTMLElement | null {
    const stream = this.stream;
    if (!stream) return null;
    const card = stream.block('aic-call-card');
    const head = card.createDiv({ cls: 'aic-call-card__head' });
    setIcon(head.createSpan({ cls: 'aic-call-card__icon' }), 'phone');
    head.createSpan({ cls: 'aic-call-card__title', text: 'Voice call' });
    const d = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    head.createSpan({ cls: 'aic-call-card__meta', text: `${d(call.startedAt)}–${d(call.endedAt)} · ${callLength(call.startedAt, call.endedAt)}` });
    card.createDiv({ cls: 'aic-call-card__recap' });
    if (writing) card.addClass('is-writing');
    this.fillCallCard(card, call, writing);
    return card;
  }

  private fillCallCard(card: HTMLElement, call: CallRecord, writing = false): void {
    card.toggleClass('is-writing', writing);
    const recap = card.querySelector<HTMLElement>('.aic-call-card__recap');
    if (recap) {
      if (writing) recap.setText(`${this.bot?.name ?? 'The bot'} is writing the recap…`);
      else if (call.recap) void this.stream?.renderMarkdown(recap, call.recap);
      else recap.setText(call.lines.some((l) => l.text.trim()) ? 'No recap this time. The words are below and in the conversation note.' : 'No recap this time. The words are in the conversation note.');
    }
    card.querySelector('.aic-call-card__words')?.remove();
    const said = call.lines.filter((l) => l.text.trim());
    if (!said.length) return;
    const words = card.createEl('details', { cls: 'aic-call-card__words' });
    words.createEl('summary', { text: `Transcript · ${said.length} ${said.length === 1 ? 'line' : 'lines'}` });
    for (const l of said) {
      const row = words.createDiv({ cls: `aic-call-live__row is-${l.who}` });
      row.createDiv({ cls: 'aic-call-live__who', text: l.who === 'you' ? 'You' : (this.bot?.name ?? 'Bot') });
      row.createDiv({ cls: 'aic-call-live__text', text: l.text });
    }
  }

  /** A bot's chat opens on its face and name. */
  private renderBotIntro(): void {
    const bot = this.bot;
    if (!bot || !this.stream) return;
    this.stream.renderBotEmpty((head) => {
      this.botFace?.destroy();
      this.botFace = null;
      const faceEl = head.createDiv({ cls: 'aic-bot-head__face' });
      if (bot.avatar) {
        const file = this.app.vault.getAbstractFileByPath(bot.avatar);
        if (file instanceof TFile) faceEl.createEl('img', { attr: { src: this.app.vault.getResourcePath(file), alt: '' } });
      } else {
        this.botFace = new BotFace(faceEl, { name: bot.name, shape: bot.face, eyes: bot.eyes, color: bot.color, lead: bot.lead }, 72, this.plugin.bots.activity.get(bot.id)?.state ?? 'idle');
      }
      head.createDiv({ cls: 'aic-bot-head__name', text: bot.name });
      if (bot.description) head.createDiv({ cls: 'aic-bot-head__desc', text: bot.description });
      if (!bot.role) head.createDiv({ cls: 'aic-bot-head__hint', text: 'Say hello: it starts by asking what it should take off your plate.' });
      if (this.plugin.voice.state.enabled) {
        const callBtn = head.createEl('button', { cls: 'aic-bot-head__call' });
        setIcon(callBtn.createSpan(), 'phone');
        callBtn.createSpan({ text: `Call ${bot.name}` });
        callBtn.addEventListener('click', () => void this.toggleCall());
      }
    });
    // A chat with no stored session is not replayed: calls since the last message are drawn here instead, once.
    if (!this.plugin.bots.sessions[bot.id] && this.transcript.length === 0 && !this.contentEl.querySelector('.aic-call-card')) {
      for (const call of this.plugin.bots.callsFor(bot.id)) this.paintCallCard(call);
    }
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
    // The view's own title row, which reads getDisplayText only when it is drawn.
    (this as unknown as { titleEl?: HTMLElement }).titleEl?.setText(bot.name);
  }

  /** Words typed into the composer, ready to send or edit (a request handed over by the Bots tab). */
  draft(text: string): void {
    this.composer?.setText(text);
    this.focusComposer();
  }

  private onBotsChanged(): void {
    this.paintMentionBots();
    if (!this.botId) return;
    this.renderBotIntro();
    this.paintCallButton();
    this.paintTabIcon();
  }

  /* ----------------------------------------------------------- follow-ups */

  /** A turn ended: idle, and every QUEUED mark comes off. */
  private settleTurn(): void {
    const next = turnEnded(this.followUps);
    this.followUps = next.state;
    if (next.clearMarks) this.stream?.clearQueued();
  }

  /**
   * The first signal of work while the composer reads idle: the CLI opened a
   * turn of its own, for a message it had queued. The composer goes busy and
   * the clock starts, exactly as if a user turn had begun.
   */
  private turnSignal(): void {
    if (!this.composer || !selfStartedTurn(this.composer.isStreaming)) return;
    this.composer.setStreaming(true);
    this.startTicking();
  }

  /* --------------------------------------------------------- subagents */

  /** Subagent traffic is tagged with the tool-use id that spawned it. */
  private routeSubagent(event: ChatEvent): void {
    if (event.kind === 'subagent-start') {
      this.plugin.subagents.open({
        agentId: event.agentId,
        agentType: event.agentType,
        description: event.description,
        task: event.task || this.taskPrompts.get(event.agentId) || '',
        sessionId: this.store.state.sessionId,
      });
      this.renderChips();
      return;
    }
    if (event.kind === 'subagent-end') {
      this.plugin.subagents.close(event.agentId, event.ok);
      this.renderChips();
      return;
    }
    if (event.kind === 'tool-call' && (event.name === 'Task' || event.name === 'Agent')) {
      const prompt = event.input.prompt;
      if (typeof prompt === 'string') this.taskPrompts.set(event.toolUseId, prompt);
    }
    if (event.stream !== null) {
      this.plugin.subagents.append(event.stream, event);
      this.renderChips();
    }
  }

  private renderChips(): void {
    if (!this.chipTray) return;
    renderChipTray(this.chipTray, this.plugin.subagents.active(), (agentId) => {
      this.plugin.subagents.markOpened(agentId);
      this.renderChips();
      void this.plugin.openSubagent(agentId);
    });
  }

  /* ----------------------------------------------------------- archive */

  /**
   * The whole conversation as the session file has it, falling back to what
   * this tab saw if the file cannot be read. Built with its own Normalizer so
   * it never disturbs the live one.
   */
  private async sessionRecord(): Promise<{ turns: LoggedTurn[]; events: ChatEvent[] }> {
    const sessionId = this.sessionIds[this.sessionIds.length - 1];
    const store = this.sessionStore;
    if (!sessionId || !store) return { turns: [], events: [] };
    const { entries } = await store.read(sessionId, this.plugin.vaultPath, ARCHIVE_READ_CAP);
    if (entries.length === 0) {
      const turns: LoggedTurn[] = this.transcript.map((t) => ({ role: t.role, text: t.text, at: t.at }));
      const last = [...turns].reverse().find((t) => t.role === 'assistant');
      const worked = this.workedOn(this.events);
      if (last && worked.length) last.touched = worked;
      return { turns, events: this.events };
    }
    // The session file keeps no times; the turns this tab saw carry theirs.
    const seen = new Map(this.transcript.map((t) => [`${t.role}\u0000${t.text}`, t.at] as const));
    const at = (role: 'user' | 'assistant', text: string) => seen.get(`${role}\u0000${text}`) ?? 0;
    const turns: LoggedTurn[] = [];
    const events: ChatEvent[] = [];
    for (const entry of entries) {
      if (entry.spoken !== null) turns.push({ role: 'user', text: entry.spoken, at: at('user', entry.spoken) });
      let answer: LoggedTurn | null = null;
      for (const event of entry.events) {
        events.push(event);
        if (event.kind === 'text-final' && event.stream === null && event.text.trim()) {
          answer = { role: 'assistant', text: event.text, at: at('assistant', event.text) };
          turns.push(answer);
        }
      }
      const worked = this.workedOn(entry.events);
      const target = answer ?? [...turns].reverse().find((t) => t.role === 'assistant');
      if (target && worked.length) target.touched = [...new Set([...(target.touched ?? []), ...worked])];
    }
    return { turns, events };
  }

  /** The vault notes a run of events read or changed, as link texts. */
  private workedOn(events: readonly ChatEvent[]): string[] {
    const root = `${this.plugin.archiveFolder()}/`;
    return touchedPaths(events, this.plugin.vaultPath)
      .filter((p) => !p.startsWith(root))
      .map((p) => this.plugin.bots.linkTo(p))
      .filter((l): l is string => !!l);
  }

  /** Where the archive writes notes: through Obsidian, so a saved chat is a note at once. */
  private archiveVault(root: string): ArchiveVault {
    const vault = this.app.vault;
    return {
      noteForSession: (id) => {
        for (const f of vault.getMarkdownFiles()) {
          if (!f.path.startsWith(`${root}/`)) continue;
          const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
          if (fm?.source === 'icor-chat' && sessionIdsFromFrontmatter(fm.session_ids).includes(id)) return f.path;
        }
        return null;
      },
      writeNote: async (path, text) => {
        const existing = vault.getAbstractFileByPath(path);
        if (existing instanceof TFile) {
          await vault.modify(existing, text);
          return;
        }
        const parts = path.split('/').slice(0, -1);
        let at = '';
        for (const part of parts) {
          at = at ? `${at}/${part}` : part;
          if (!vault.getAbstractFileByPath(at)) {
            try {
              await vault.createFolder(at);
            } catch {
              // Made on disk a moment ago; the index catches up.
            }
          }
        }
        await vault.create(path, text);
      },
      linkify: (text, from) => this.plugin.bots.linkify(text, from),
    };
  }

  /** Rewritten in full after every completed turn: idempotent and cheap. */
  private async archive(): Promise<void> {
    // A bot's conversation is kept in its own notes, turn by turn (logBotTurns).
    if (this.botId) return;
    if (!this.plugin.settings.archiveEnabled || this.archiving) return;
    if (this.transcript.length === 0 || this.sessionIds.length === 0) return;
    this.archiving = true;
    try {
      const root = this.plugin.archiveFolder();
      const writer = new ArchiveWriter(this.app, root, this.archiveVault(root));
      // Read the session back rather than archiving this tab's own slice: a
      // second tab on the same conversation sees only its own half, and an
      // archive that records half a conversation is worse than none.
      const record = await this.sessionRecord();
      const first = record.turns.find((t) => t.role === 'user');
      await writer.write({
        title: (first?.text ?? 'Conversation').split('\n')[0]?.slice(0, 72) ?? 'Conversation',
        startedAt: this.startedAt,
        sessionIds: this.sessionIds,
        cwd: this.plugin.vaultPath,
        provider: this.provider,
        model: this.store.state.model,
        permissionMode: this.store.state.permissionMode,
        turns: record.turns,
        events: record.events,
        subagents: this.plugin.subagents.all(),
        tokens: this.store.state.usage?.totalTokens ?? 0,
        ...(this.continuedFrom ? { continuedFrom: this.continuedFrom } : {}),
        pluginVersion: this.plugin.manifest.version,
        sdkVersion: SDK_VERSION,
      });
      await writer.sweep(this.plugin.settings.archiveRetentionDays);
    } catch (error) {
      new Notice(`Could not archive this session: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.archiving = false;
    }
  }

  /** Repaint rung 4 alone. The settings tab calls this when a switch flips. */
  repaintFacts(): void {
    this.statusline?.render(this.store.state);
  }

  /* The elapsed fact is the only thing on screen that changes without an
   * event, so it gets the only interval in the plugin, and only while a turn
   * is actually running. */
  private startTicking(): void {
    if (this.tick !== null) return;
    this.tick = window.setInterval(() => this.statusline?.render(this.store.state), 1000);
    this.registerInterval(this.tick);
  }

  private stopTicking(): void {
    if (this.tick === null) return;
    window.clearInterval(this.tick);
    this.tick = null;
  }

  /**
   * Follow the stream, but never yank a user who has scrolled up to read.
   * The guard is what makes it polite, and it is also why replay cannot use
   * this: after painting a whole history the scroller sits at the top, nowhere
   * near the bottom, so the guard would suppress exactly the scroll that is
   * wanted.
   */
  private scrollToBottom(): void {
    const el = this.scroller;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (nearBottom) window.requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
  }

  /** Land at the end of a resumed conversation: the newest turn is the point. */
  private scrollToEnd(): void {
    const el = this.scroller;
    if (!el) return;
    // Two frames: the first lets the replayed blocks lay out, the second
    // measures a scrollHeight that is finally true.
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
    });
  }
}

/** The first few words of a reply as a file name: lowercase, hyphenated, bounded. */
function slugOf(text: string): string {
  const line = text.split('\n').map((l) => l.replace(/^[#>*\-\s]+/, '').trim()).find((l) => l.length > 0) ?? '';
  return line.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
}

/* TWO QUIET NOTES, 120 ms each, no asset. The Web Audio API is in every
   Electron; a synthesised tone ships no file and cannot go missing. Wrapped
   because an AudioContext can refuse to start without a user gesture, and a
   chime that throws would take the turn's own bookkeeping down with it. */
function playChime(): void {
  try {
    const Ctx = (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const at = ctx.currentTime;
    for (const [i, freq] of [660, 880].entries()) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, at + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.08, at + i * 0.12 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + i * 0.12 + 0.12);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at + i * 0.12);
      osc.stop(at + i * 0.12 + 0.13);
    }
    window.setTimeout(() => void ctx.close(), 600);
  } catch {
    // A chime that cannot play is a chime that stays quiet.
  }
}
