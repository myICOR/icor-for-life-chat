import { pendingMessage } from './composer/pending';
import { Outbox } from './composer/outbox';
import type { Waiting } from './composer/outbox';
/* One tab, one conversation. The view owns its DOM and its session and nothing
 * else; it never imports a provider SDK, only the Provider seam that wraps
 * whichever runtime answers. */

import { SECRET_STOP_RULE, reachesOutside } from '../safety/browserSecrets';
import { claimsHelper, handoverTurns, stripHidden, switchedFrom, wrapHidden } from '../bots/sessions';
import {
  GOAL_CONTINUE_DELAY_MS, GOAL_REACHED_MS, afterTurn, continueNow, goalCommand, goalContinueMessage, goalContinuePrompt, goalSetNote, goalShort,
  goalOfContinue, goalStartMessage, goalStateDetail, goalStateLabel, goalStatusText, openedGoal, pauseGoal, personWrote, readGoalLine, resumeGoal,
  startGoal, stripGoalLine,
} from '../bots/goal';
import type { GoalRun, GoalVerdict } from '../bots/goal';
import { GoalModal } from './GoalModal';
import { can } from '../provider/capabilities';
import { nestedKey, sessionName } from '../bots/sessions';
import { editInPlace } from './inlineEdit';
import { sessionStateOf } from '../state/sessionState';
import type { SessionState } from '../state/sessionState';
import type { NestedSession } from '../bots/sessions';
import { SubagentInline } from './SubagentInline';
import { PROVIDER_DOMAINS } from './composer/aiLine';
import { botFaceIn } from '../bots/faceIn';
import { FileView, ItemView, MarkdownView, Menu, Modal, Notice, Platform, TFile, normalizePath, setIcon, setTooltip } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import { registerBotTabIcon } from '../bots/tabIcon';
import { newId } from '../phone/seal';
import { PhoneMirror } from '../phone/mirror';
import { splitPreamble } from '../model/contextText';
import { REPLY_GUIDE, findingGuide } from '../model/replyGuide';
import { vaultSearchLine } from '../safety/readOnlyShell';
import type { MirrorSource, TurnPicture } from '../phone/mirror';
import type { EventPage } from '../phone/protocol';
import { QUIET_MS, parseReflection, reflectionPrompt, worthReflecting } from '../bots/journal';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME, VIEW_TYPE_CHAT } from '../constants';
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
import { SessionSwitcher } from './SessionSwitcher';
import { showSessionMenu } from './sessionMenu';
import { iconButton, winOf } from './dom';
import { isSessionId } from '../model/sessionId';
import { ChatStore } from '../state/store';
import { StreamRenderer } from './stream/StreamRenderer';
import { ScrollFollow } from './stream/scrollFollow';
import type { Composer } from './composer/Composer';
import type { Statusline } from './composer/Statusline';
import { buildPane } from './pane';
import { renderChipTray, tickChipTimes } from './SubagentView';
import { chatAtWork } from './sessionHost';
import { routeHelperEvent } from '../state/subagents';
import { BackgroundWork, isShownReply } from '../state/background';
import type { WorkItem } from '../state/background';
import { openWorkCard, renderRunningRow, tickRunningRow } from './RunningRow';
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
import { cliModule, missingProviderMessage, providerFor, providerName } from '../provider/registry';
import { launchModelFor } from '../model/catalogCache';
import { captureFolders, captureFrontmatter, capturePath, dailyNotesFolderOf, schemaDailyFolder, scratchFolder, uniquePath } from '../model/scratchpad';
import { localDate } from '../model/format';
import { approvalEvent } from '../provider/questions';
import { isProviderId } from '../provider/types';
import type { MessageBotOptions, Provider, ProviderId, ProviderSession, SessionHooks, SessionStore } from '../provider/types';
import { authTruthLine, describeAuthTruth } from '../provider/types';
import { splitExtraPath } from '../provider/extraPath';
import {
  BACKEND_LABEL, DEFAULT_MODEL_FOR, MOBILE_TOOLS, MODEL_PROVIDER_NAMES, WriteApprovalGate,
  anthropicModelDisplayName, createModelProvider, effectiveBackend, loadOwnKeySettings, missingKeyMessage,
  readProviderKey, resolveTransports, runOwnKeyTurn, secretStorageOf, effectiveEngine, estimateAnthropicCost,
} from '../engine';
import { checkLimits, limitsOn, spendFrom, spendLine, unpricedModelMessage } from '../usage/limits';
import type { SpendLimits } from '../usage/limits';
import type { SecretsBackend } from '../engine';
import type { EngineChoice, EngineMessage, OwnKeyHooks, OwnKeySettings } from '../engine';
import { renderEngineStatus } from './EngineStatus';
import { starterForKey, startersFor } from '../model/starters';
import { isSignInError, renderSetupCard, setupWords } from './setupCard';
import type { SetupStage } from './setupCard';
import { terminalPluginPresent } from '../provider/install';
import { EMPTY_VAULT_CONTEXT, readVaultContext, schemaMap, vaultContextParts, vaultSystemPrompt } from '../vault/vaultContext';
import type { VaultContext } from '../vault/vaultContext';
import { vaultToolsContextFor } from './ownKeyVault';
import type { ChatEvent, EffortName, PermissionModeName, TurnContext, TurnImage } from '../model/types';
import { NO_FOLLOW_UPS, followUpSent, selfStartedTurn, turnAborted, turnEnded } from '../model/followups';
import type { FollowUpState } from '../model/followups';
import { applyStatusBarClearance } from './statusbar';
import type { Attachment } from './composer/Composer';
import { prepareVideo, removeTempVideo, videoNote } from '../media/video';
import type IcorChatPlugin from '../main';
import type { ActionTarget, StreamFace } from './stream/StreamRenderer';
import { bindActions } from './actions';
import type { Bot } from '../bots/format';
import { BOT_PERMISSIONS, voiceFields } from '../bots/format';
import { maskSecrets } from '../safety/secrets';
import { RECENT_CAP, assignedSkills, botInstructions, firstMessagePreamble, leadAgents } from '../bots/instructions';
import type { LeadAgent } from '../bots/instructions';
import type { LoggedTurn } from '../bots/conversation';
import { workedFiles } from '../bots/conversation';
import { BotFace } from '../bots/faceView';
import type { FaceState } from '../bots/faceView';
import { VoiceCall, microphoneHelp } from '../voice/call';
import type { CallPhase } from '../voice/call';
import { obsidianBridge } from '../obsidian/bridge';
import { inTabArea } from '../obsidian/windows';
import { ASK_BOT_WAIT_MS, clampSpeed, renderCall, spokenPart, spokenRequest, voiceReply } from '../voice/protocol';
import { peerSessionName } from '../bots/sessions';
import { stepWords } from '../state/steps';
import { answersGoBack, budgetCardText, cardAsk, cardKindWord, completionProblems, personCardTitle, kindOf, mentionNote, mentionTargets, openJobsNote, parseDelivered, pinnedText, refFor, replyText, resolveTarget, sameParty, sessionLabel, sideThreadNote, threadCallout, threadGist } from '../bots/botMessages';
import type { DeliveredMessage, MentionTarget, Party } from '../bots/botMessages';
import { parentSpot, projectOf, routeMessage, sessionKind, treeOf } from '../bots/tree';
import { BotTalkView } from './BotTalkView';
import { shapeOfTool } from '../bots/work';
import type { BotVoice, CallLine, CallRecord } from '../voice/protocol';
import { CallIsland } from '../voice/island';
import { KEY_STORE_CHOICES, connectorBots, connectorProblem, connectorWhere, keyStoreNote, keyStoreOf, keyWhere, perBotName, whoCanUse } from '../connectors/connectors';
import { macKeychainName } from '../connectors/macKeychain';
import { keyPickupText, pickupAnswer, pickupText } from '../connectors/pickup';
import { envSignature, envNameFor, envNameProblem, keyProblem, keySecretId } from '../keys/keys';
import type { ConnectorPickup } from '../connectors/pickup';
import { appName, logoKeyFor } from '../connectors/toolApps';
import type { RegisteredAppNeed, ServerAccess } from '../connectors/oauth';
import { renderRegisterAppCard } from './registerAppCard';
import { STEP_WORDS } from './ConnectAppModal';
import { paintAppLogo } from './appLogo';
import type { Connector, KeyStore } from '../connectors/connectors';
import type { ConnectorRequest, KeyRequest } from '../provider/types';
import { usageRow } from '../usage/usage';
import type { UsageBilling } from '../usage/usage';
import { botColour, botShape, faceIconSvg } from '../bots/face';
import { callContext, callLength, callRecapPrompt, cleanRecap, splitCallContext } from '../voice/protocol';
import type { ReplyAction, ReplyActionContext } from './actions';
import { cleanQuote, draftIsEmpty, joinQuoteRows, rowsNote, splitQuoteRows } from './stream/quotes';
import type { QuoteRow } from './stream/quotes';
import { stripCommentMarker } from '../comments/threads';

/** The newest slice of a stored conversation painted on resume. */
const REPLAY_CAP = 400;
/** How much of the session file the archive reads back. */
const ARCHIVE_READ_CAP = 5000;
/** The plain state a session shows while handed off to a terminal running Remote Control. */
/** One line of the conversation as this tab heard it, in order. */
/** How a message is sent: relayed from a call, from the phone, or about parts of an answer (1.8.0-test.11). */
interface PendingInput { files: Attachment[]; opts: SubmitOptions }
interface SubmitOptions {
  card?: boolean;
  snapshot?: { ctx: NoteContext | null; refs: ContextRef[]; mentioned: MentionTarget[] };
  relayed?: boolean;
  phone?: { context: NoteContext | null };
  /** The rows the message carries: parts of answers or of notes, each with the person's reply (2.0.6-comments). */
  quotes?: QuoteRow[];
  /** Set once the rows are in the text: the rows, for the bot's hidden note. */
  quoteRows?: QuoteRow[];
  /** A comment thread's message (2.2.0): never the answer to an open question, never a /goal. */
  comment?: boolean;
}

interface TranscriptEntry {
  role: 'user' | 'assistant';
  text: string;
  /** Monotonic position in the conversation. */
  index: number;
  at: number;
  /** Who handed this message over, when the person did not type it (api.relay). */
  via?: string;
}

/** Numbers the chats that have no session yet, for the comment box's list. */
let viewSeq = 0;

/** How long the lead waits for a bot it asked (ask_bot) before leaving it to finish in its own chat. */

const REMOTE_CONTROL_BANNER_TEXT =
  'This chat is open in a terminal with Remote Control. Continue it in the Claude app on your phone, or bring it back here.';

/** 14:05, for a line in a bot's conversation note. */
/** How much of a conversation travels to another AI app when it takes over (1.8.0-test.3). */
const HANDOVER_CHARS = 40_000;

/** The commands this plugin answers itself (2.0.7), as the slash menu offers them. */
const PLUGIN_COMMANDS: ReadonlyArray<{ name: string; detail: string }> = [
  { name: 'goal', detail: 'Set a goal; the bot works until it is reached. Alone: show it' },
  { name: 'goal clear', detail: 'Clear the goal' },
];

function hhmm(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Counts the chats opened in this window, for each one's name on the subagent bus. */
let chatSeq = 0;

export class ChatView extends ItemView implements MirrorSource {
  private readonly store = new ChatStore();
  private stream: StreamRenderer | null = null;
  private composer: Composer | null = null;
  private session: ProviderSession | null = null;
  /** What this chat's session signed in with (the settings' engine block reads it, 1.7.0). */
  get authSourceNow(): 'subscription' | 'api-key' | 'unknown' {
    const a = this.session?.authSource;
    return a === 'subscription' || a === 'api-key' ? a : 'unknown';
  }
  /* WHICH RUNTIME THIS TAB TALKS TO. Fixed for the life of the conversation:
   * the session id, the store and the mode vocabulary all belong to the
   * provider, so a mid-conversation switch would be a resume into a runtime
   * that never had the session. Chosen from settings at construction, read
   * back from leaf state on a reopen. */
  private provider: ProviderId;
  private column: HTMLElement | null = null;
  /** Follows the newest words only while you are at the bottom; the way back when you are not (2.3.1, ICOR-86). */
  private follow: ScrollFollow | null = null;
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
  /** The keys the running session started with, as a fingerprint (never a value): a change restarts it when idle (ICOR-81). */
  private keySignature = '';
  /** A key the bot asked for was saved while its turn ran: once the turn ends the session restarts with it and the bot is told. */
  private keyPickup: { name: string; env: string } | null = null;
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
     permission mode had, in the model's clothes (feedback, 2026-09-06). The
     picker writes here; the launcher reads here. Cleared when the runtime
     changes, since a model id means something to one runtime. */
  private chosenModel: string | null = null;
  private readonly taskPrompts = new Map<string, string>();
  private chipTray: HTMLElement | null = null;
  /** The Running row at the top (1.8.0-test.17). */
  private runningEl: HTMLElement | null = null;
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
  /* THE PANE'S OWN COPY OF THE THREE HEADER ACTIONS (feedback, 2026-09-07): Obsidian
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
  /* THE PHONE WINDOW (1.1.0). On the computer: a phone follows this chat's
     events by position, and `mirrorGen` changes when the conversation starts
     over so the phone starts over too. On the phone: `mirror` keeps this pane
     in step with the same bot's chat on the paired computer, and nothing in
     this pane then runs a session, writes a note or records usage. */
  private mirrorGen = newId(6);
  private readonly mirrorListeners = new Set<() => void>();
  private mirror: PhoneMirror | null = null;
  private mirrorLive = false;
  private mirrorDetail: string | null = null;
  /** When this phone last sent a message the computer has not yet started a turn for. */
  private mirrorSentAt: number | null = null;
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
  private engine: EngineChoice;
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
  /** The first-run setup card (1.3.0, F9), in the stream while Claude Code is missing or not signed in. */
  private setupEl: HTMLElement | null = null;
  /** A turn here failed because Claude Code is not signed in. */
  private signInNeeded = false;
  /* THE BOT this tab talks to, by its folder's name in the Bots folder; null
     for a plain chat. A bot has one ongoing conversation: its id rides the
     leaf state with the session id, and its words go into its own notes. */
  private botId: string | null = null;
  /** A nested session of the bot (1.8.0-test.3): its own conversation and SDK session, the same bot and memory. Null for the bot's main chat. */
  private nestedId: string | null = null;
  /** The group this chat answers in, when it is a member's session of a group. */
  private groupId: string | null = null;
  /** This chat's name on the subagent bus (1.8.0): its turn ends and resets touch only its own subagents. */
  private readonly subagentOwner = `chat-${++chatSeq}`;
  /** A helper's work, shown in this panel in place of the conversation while it is open. */
  private helperView: SubagentInline | null = null;
  /** The conversation between this chat and another bot or session (1.8.0-test.10). */
  private talkView: BotTalkView | null = null;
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
  /** The island's id for each transcript line, so a corrected line changes in place there too (2.0.6). */
  private islandIds = new WeakMap<CallLine, string>();
  private islandSeq = 0;
  /** Set when the tab closes: a call still starting stops there. */
  private closing = false;
  private callTimer: number | null = null;
  private voiceWait: { before: number; resolve: (spoken: string) => void; timer: number; late: boolean } | null = null;
  /* MENTIONS (0.20). `relayWaiters`: messages handed to this tab's bot from
     another chat, answered in turn. `mentionNotes`: what mentioned bots
     answered, told to this tab's bot with the next message. */
  private readonly relayWaiters: Array<{ before: number; resolve: (answer: string) => void; reject: (error: Error) => void }> = [];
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
    this.engine = this.preferredEngine();
  }

  /** The subscription when one is found here, else this device's choice (`effectiveEngine`). */
  private preferredEngine(): EngineChoice {
    const subscriptionFound = this.plugin.detectedProviders().some((p) => this.plugin.detections[p.id]?.signedIn !== false);
    return effectiveEngine(loadOwnKeySettings(this.app).engine, { desktop: Platform.isDesktopApp, subscriptionFound });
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
  /** The starter prompts under a fresh conversation's empty state (1.5.0). Only the box is filled; nothing is sent. */
  private paintStarters(): void {
    if (!this.stream) return;
    this.stream.renderStarters(startersFor(this.bot ? { lead: this.bot.lead === true } : null), (prompt) => this.draft(prompt));
    this.stream.setStartersHidden((this.composer?.text ?? '').trim().length > 0);
  }

  /** 1 to 3 in the empty box while the starters show: that starter, into the box. */
  private pickStarterByKey(ev: KeyboardEvent): boolean {
    if (!this.contentEl.querySelector('.aic-starters:not(.is-hidden)')) return false;
    const starter = starterForKey(ev.key, { alt: ev.altKey, ctrl: ev.ctrlKey, meta: ev.metaKey, shift: ev.shiftKey }, true, startersFor(this.bot ? { lead: this.bot.lead === true } : null));
    if (!starter) return false;
    this.draft(starter.prompt);
    return true;
  }

  /** Which step the setup card is at, or null when this chat needs none. */
  private setupStage(): SetupStage | null {
    if (!Platform.isDesktopApp || this.mirror || this.engine === 'own-key' || this.provider !== 'claude') return null;
    const found = this.plugin.detections.claude?.found;
    if (found === false) return 'install';
    if (found === true && this.signInNeeded) return 'signin';
    return null;
  }

  /** Show, move or remove the first-run setup card (1.3.0, F9). */
  private paintSetup(): void {
    const stage = this.setupStage();
    if (!stage || !this.column) {
      this.setupEl?.remove();
      this.setupEl = null;
      return;
    }
    if (!this.setupEl || !this.setupEl.isConnected) this.setupEl = this.column.createDiv();
    else if (stage === 'signin') this.column.appendChild(this.setupEl);
    const platform = Platform.isWin ? 'win32' : Platform.isMacOS ? 'darwin' : 'linux';
    renderSetupCard(this.setupEl, setupWords(stage, platform, terminalPluginPresent(this.app)), {
      install: () => void this.plugin.installRuntime('claude'),
      signIn: () => void this.plugin.signInRuntime(),
      check: async () => {
        await this.plugin.refreshDetections();
        if (this.plugin.detections.claude?.found !== true) {
          new Notice('Claude Code is not found yet. When the install has finished, check again.', 8000);
          return;
        }
        if (this.signInNeeded) {
          // A fresh session reads the new sign-in; the one that failed may not.
          this.signInNeeded = false;
          this.plugin.signInFailed = false;
          if (this.store.state.status !== 'streaming') {
            this.session?.dispose();
            this.session = null;
          }
          this.paintSetup();
          new Notice('Claude Code is ready. Send your message again.', 6000);
        } else new Notice('Claude Code is ready. Write your first message.', 6000);
      },
      openSettings: () => this.openOwnSettings(),
    });
    if (stage === 'signin') this.scrollToBottom();
  }

  /** How to find and open things, with the vault's type-to-folder map when it has a schema (1.3.0). */
  private findingGuide(): string {
    const schema = this.vaultContext.schema;
    const map = schema ? schemaMap(schema.text, schema.path, true) : null;
    const guide = findingGuide(vaultSearchLine(this.vaultContext.searchTools ?? null));
    return map ? `${guide}\n\n${map}` : guide;
  }

  private refreshEngineStatus(): void {
    /* AN ICON, NOT A LINE (feedback, 2026-11-30: "it's not disappearing and looks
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
    if (this.mirror) return this.mirrorLive ? 'positive' : 'negative';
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
    if (this.mirror) return this.mirrorLine();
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
    // The plugin's own commands first (2.0.7), with what they do; the runtime's own /goal is this one.
    this.composer?.setSlashCommands([...PLUGIN_COMMANDS.map((c) => c.name), ...runtime, ...this.vaultContext.skills.map((s) => s.name)], PLUGIN_COMMANDS);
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
    const n = this.nested;
    return n ? `${this.bot?.name ?? 'Bot'} · ${n.name}` : (this.bot?.name ?? 'Agents');
  }

  /* ---------------------------------------- the tab's header (1.8.0-test.3) */

  /** The bot in the tab's header: its face, moving with what it does, its name, and the session as the switcher's button. */
  private tabHead: { el: HTMLElement; face: { setState(s: FaceState): void; destroy(): void } | null; title: HTMLElement; pin: HTMLElement; name: HTMLElement; session: HTMLButtonElement } | null = null;

  /**
   * Draw (or redraw) the bot's identity in the tab's header. Only a bot's chat has one.
   *
   * ON THE GRID (1.8.0-test.24, ICOR-73; INKLINERL rules 14, 19, 20): one line, centred in Obsidian's own header height
   * (--header-height): the face (20 px), the name in the text colour, then the session as a quiet button with a
   * chevron that opens the switcher. It stands after Obsidian's back and forward arrows with room (12 px), never under
   * them, and ends in "…" before it reaches the action icons at the right. No aria-label on the block: Obsidian shows a
   * tooltip for one, and in test.23 that tooltip covered the pin row under the header.
   */
  private paintTabHead(): void {
    const bot = this.bot;
    const header = this.containerEl.querySelector<HTMLElement>(':scope > .view-header');
    if (!bot || !header) return;
    if (!this.tabHead) {
      const el = winOf(this.containerEl).createDiv({ cls: 'aic-tabhead' });
      el.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
      header.addClass('has-aic-tabhead');
      const faceWrap = el.createDiv({ cls: 'aic-tabhead__face' });
      faceWrap.setAttr('aria-hidden', 'true');
      const face = botFaceIn(this.app, faceWrap, bot, 20, (this.plugin.bots.activity.get(this.activityKey ?? bot.id)?.state ?? 'idle'), false);
      const name = el.createDiv({ cls: 'aic-tabhead__name' });
      /* THE NAME IS EDITED IN PLACE (1.8.0-test.27, ICOR-77): a click or ↵ on it, ↵ or leaving it renames the bot,
         its folder and both notes (registry.rename), esc keeps the old name. No dialog. */
      name.setAttr('tabindex', '0');
      name.setAttr('role', 'button');
      name.addEventListener('click', (e) => {
        if (name.isContentEditable) return;
        e.preventDefault();
        e.stopPropagation();
        this.editBotName();
      });
      name.addEventListener('keydown', (e) => {
        if (name.isContentEditable || e.key !== 'Enter') return;
        e.preventDefault();
        this.editBotName();
      });
      const session = el.createEl('button', { cls: 'aic-tabhead__session', attr: { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' } });
      const pin = session.createSpan({ cls: 'aic-tabhead__pin' });
      pin.setAttr('aria-hidden', 'true');
      setIcon(pin, 'pin');
      const title = session.createSpan({ cls: 'aic-tabhead__title' });
      const chev = session.createSpan({ cls: 'aic-tabhead__chev' });
      chev.setAttr('aria-hidden', 'true');
      setIcon(chev, 'chevron-down');
      session.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.openSessionSwitcher(true);
      });
      session.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const key = this.heldBotId;
        if (key) showSessionMenu(this.plugin, key, { x: e.clientX, y: e.clientY }, undefined, session.ownerDocument);
      });
      this.tabHead = { el, face, title, pin, name, session };
      this.placeTabHead();
      this.register(() => {
        this.tabHead?.face?.destroy();
        this.tabHead?.el.remove();
        header.removeClass('has-aic-tabhead');
        this.tabHead = null;
      });
    }
    const n = this.nested;
    const key = this.heldBotId ?? bot.id;
    if (!this.tabHead.name.isContentEditable) this.tabHead.name.setText(bot.name);
    this.tabHead.name.setAttr('aria-label', `${bot.name}: rename`);
    this.tabHead.title.setText(n ? (n.group ? `Group · ${n.name.replace(/^Group · /, '')}` : n.name) : 'Main chat');
    this.tabHead.pin.toggleClass('is-hidden', !this.plugin.bots.isPinned(key));
    this.tabHead.session.toggleClass('is-nested', !!n);
  }

  /** Put the bot's name in its chat's head into edit (a new bot opens like this; the Bots tab's Rename too). */
  editBotName(): void {
    this.paintTabHead();
    const el = this.tabHead?.name;
    const bot = this.bot;
    if (!el || !bot || el.isContentEditable) return;
    editInPlace(el, {
      initial: bot.name,
      placeholder: 'Name your bot',
      done: (value, cancelled) => {
        const now = this.bot;
        if (cancelled || !now || !value || value === now.name) {
          if (now) el.setText(now.name);
          return;
        }
        void this.plugin.bots.rename(now, value).catch((error: unknown) => {
          el.setText(this.bot?.name ?? now.name);
          new Notice(error instanceof Error ? error.message : String(error));
        });
      },
    });
  }

  /** Rename this tab's nested session in place, in the head (the session menu's Rename). The main chat has no name to change. */
  editSessionName(): void {
    this.paintTabHead();
    const head = this.tabHead;
    const n = this.nested;
    const bot = this.bot;
    if (!head || !n || !bot || n.group || head.el.querySelector('.aic-tabhead__title-edit')) return;
    const field = head.el.createSpan({ cls: 'aic-tabhead__title aic-tabhead__title-edit' });
    head.session.after(field);
    head.session.addClass('is-hidden');
    editInPlace(field, {
      initial: n.name,
      placeholder: 'Name this session',
      done: (value, cancelled) => {
        field.remove();
        head.session.removeClass('is-hidden');
        const name = cancelled ? null : sessionName(value);
        if (name && name !== n.name) void this.plugin.bots.renameNested(bot.id, n.id, name);
        else head.session.focus();
      },
    });
  }

  /** The header's session switcher, for this tab's bot (also the command "Switch session"). */
  openSessionSwitcher(toggle = false): void {
    const bot = this.bot;
    if (!bot) return;
    if (toggle && SessionSwitcher.isOpen) {
      SessionSwitcher.closeAny();
      return;
    }
    const anchor = this.tabHead?.session.isConnected && this.tabHead.session.offsetParent !== null ? this.tabHead.session : null;
    SessionSwitcher.open(this.plugin, bot, this.heldBotId, anchor);
  }

  /**
   * The bot and session stand in whichever top row the person can see (ICOR-55).
   * Obsidian hides `.view-header` in a sidebar, so there the one element moves
   * to the left of the pane's own row (`.aic-pane-header`), beside the
   * actions; in the main area it sits in the host header as before. One
   * element, moved, never copied: the face's motion and the goal mark follow.
   */
  private placeTabHead(): void {
    const el = this.tabHead?.el;
    const header = this.containerEl.querySelector<HTMLElement>(':scope > .view-header');
    if (!el || !header) return;
    if (this.paneHeaderEl && this.paneHeaderTargetNow() === 'in-pane') {
      if (el.parentElement !== this.paneHeaderEl) this.paneHeaderEl.prepend(el);
      this.paneHeaderEl.addClass('has-aic-tabhead');
      return;
    }
    this.paneHeaderEl?.removeClass('has-aic-tabhead');
    if (el.parentElement === header) return;
    const titleBox = header.querySelector<HTMLElement>('.view-header-title-container');
    if (titleBox) titleBox.before(el);
    else header.prepend(el);
  }

  override getIcon(): string {
    return this.tabIcon ?? (this.botId ? 'bot' : 'messages-square');
  }

  /** The icon registered for this bot's tab: its still face, shape and colour (null: the plain bot icon). */
  private tabIcon: string | null = null;

  /**
   * The tab shows the bot's own still face in its colour, so a bot's chat is
   * found by its look (feedback, 2026-11-30). A bot with a picture keeps the plain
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
    // A nested session is its own tab: keyed `<bot>#<session>`, so opening the bot never lands on it, and it is never closed as the bot's duplicate.
    return this.botId && this.nestedId ? nestedKey(this.botId, this.nestedId) : this.botId;
  }

  /** The AI app this chat runs on. */
  get app_(): ProviderId {
    return this.provider;
  }

  /** The model this chat's session runs on, as it reported it; else the one it was asked to start with. */
  get liveModel(): string | null {
    return this.store.state.model ?? this.chosenModel;
  }

  /** Start this chat's next session on this model (a nested session takes its bot's model when it has none of its own). */
  useModel(model: string | null): void {
    if (!model || this.session) return;
    this.chosenModel = model;
  }

  /** The nested session this tab holds, as the plugin's record has it; null for the bot's main chat. */
  get nested(): NestedSession | null {
    return this.botId && this.nestedId ? this.plugin.bots.nested(this.botId, this.nestedId) : null;
  }

  /** Where this chat's face, unread count and status live: the bot, or `<bot>#<session>` for a nested session. */
  private get activityKey(): string | null {
    return this.heldBotId;
  }

  /** A turn is running: such a tab is never closed as a duplicate. */
  get isBusy(): boolean {
    return this.store.state.status === 'streaming';
  }

  /**
   * Both hand-offs, also in the pane's own "More options" menu - a keyboard
   * user, or anyone whose theme buries the header icons some other way,
   * still has a path (feedback, 2026-09-07, fix step 2). Same paint objects the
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

  /* ONE CHAT, ONE TAB; CLOSING A TAB NEVER STOPS A SESSION (1.8.0-test.7, feedback).
     A view whose session is still at work when its tab closes, or when the
     bot's tab is turned to another of its sessions, is not torn down: it is
     PARKED in the plugin's session host (view/sessionHost.ts) with its session,
     its stream and its helpers running, and keeps writing its notes. Opening
     the session again attaches the same view to the tab (WorkspaceLeaf.open),
     the live state and a turn still streaming included. Only Stop, or quitting
     Obsidian, ends a turn. A parked view lets go of itself once its work is
     done: that is the conversation's real end. */
  parked = false;
  private built = false;
  private releasing = false;

  /** What the host files this view under: the bot or nested session, else the plain chat's session. */
  get hostKey(): string | null {
    const sid = this.store.state.sessionId ?? this.resumeSessionId;
    return this.heldBotId ?? (sid ? `chat:${sid}` : null);
  }

  /** Still at work: a turn running, a question for the person, or a helper not finished. */
  get atWork(): boolean {
    if (!this.session || this.mirror) return false;
    /* A command still running in the background is work too (1.8.0-test.9): its notice wakes the bot for another
       turn. A view let go before that was gone when the bot carried on, and a tab opened on it showed a replay that
       ended in a still "thinking" while the session worked on out of sight. */
    return chatAtWork(this.isBusy || (this.stream?.hasBackgroundWork() ?? false), this.plugin.subagents.activeFor(this.subagentOwner));
  }

  /** The tab this view is shown in now (a parked view moving to another tab takes it). */
  adoptLeaf(leaf: WorkspaceLeaf): void {
    (this as unknown as { leaf: WorkspaceLeaf }).leaf = leaf;
  }

  /* Obsidian unloads a view before onClose when its tab closes or shows
     another view. A view at work is parked instead: its registrations, its
     components and its session stay. */
  override unload(): void {
    if (!this.releasing && !this.plugin.unloading && this.built && this.hostKey && this.atWork) {
      this.parked = true;
      this.plugin.host.park(this.hostKey, this);
      return;
    }
    super.unload();
  }

  /** Back in a tab: the same view, its stream and its live state as they are. */
  private reattach(): void {
    this.parked = false;
    (this as unknown as { titleEl?: HTMLElement }).titleEl?.setText(this.getDisplayText());
    this.paintTabHead();
    this.paintTabIcon();
    this.paintGoal();
    this.composer?.setSimple(this.plugin.settings.simpleMode === true);
    this.seeBot();
    // The working row as live: the face back in its loop, or no row when the turn ended out of sight (1.8.0-test.9).
    this.stream?.resyncWorking(this.isBusy);
    this.composer?.setStreaming(this.isBusy);
    this.renderChips();
    this.scrollToEnd();
  }

  /** The work of a parked view is done: the conversation ends for real (the bot looks back at it now) and the view lets go. */
  releaseFromHost(): void {
    if (this.releasing) return;
    this.releasing = true;
    const key = this.hostKey;
    if (key) this.plugin.host.forget(key, this);
    this.parked = false;
    // A view no tab shows leaves no element behind in one.
    if (this.leaf.view !== this) this.containerEl.detach();
    void this.teardown().finally(() => super.unload());
  }

  private maybeRelease(event: ChatEvent): void {
    if (!this.parked || this.releasing) return;
    if (event.kind !== 'turn-end' && event.kind !== 'aborted' && event.kind !== 'error' && event.kind !== 'task-update') return;
    // After this event's own work (the notes, the archive) has started.
    window.setTimeout(() => { if (this.parked && !this.atWork) this.releaseFromHost(); }, 0);
  }

  override async onOpen(): Promise<void> {
    if (this.built) {
      this.reattach();
      return;
    }
    this.built = true;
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
        hideRuntimeControls: this.engine === 'own-key' || this.mirror !== null,
        showDetails: this.plugin.settings.showComposerDetails,
        simple: this.plugin.settings.simpleMode === true,
      },
      callbacks: {
        canSubmit: () => {
          if (!this.remoteControlHandedOff) return true;
          new Notice('Bring the chat back from Remote Control before sending.');
          return false;
        },
        onSubmit: (text, attachments, rows) => { this.scrollToEnd(); void this.submit(text, attachments, { quotes: rows }); },
        onStop: () => void this.stop(),
        onModeChange: (mode) => void this.changeMode(mode),
        onModelChange: (model) => void this.changeModel(model),
        onEffortChange: (effort) => this.changeEffort(effort),
        onNotice: (message) => new Notice(message),
        readPreview: (path) => this.readPreview(path),
        onAddContext: (pick) => this.addPick(pick),
        onProviderChange: (provider) => this.changeProvider(provider),
        onProviderSwitch: (provider) => this.switchProvider(provider),
        onDetailsChange: (show) => {
          this.plugin.settings.showComposerDetails = show;
          void this.plugin.saveSettings();
        },
        onConnectApp: () => this.plugin.openConnectApp(),
        onSimpleChange: (simple) => {
          this.plugin.settings.simpleMode = simple;
          void this.plugin.saveSettings();
        },
        onTextChange: (text) => this.stream?.setStartersHidden(text.trim().length > 0),
        onEmptyKey: (ev) => this.pickStarterByKey(ev),
        // Escape in the box denies a waiting OK before it stops anything (1.8.0-test.18).
        approvalWaiting: () => this.stream?.hasPendingApproval() === true,
        onDenyApproval: () => void this.stream?.denyPendingApproval(),
      },
      facts: () => FACT_VISIBILITY,
    });
    this.follow?.destroy();
    this.follow = new ScrollFollow(pane.scroller, pane.column, pane.dock);
    this.register(() => { this.follow?.destroy(); this.follow = null; });
    this.anchorToBottomOnResize(pane.scroller);
    this.column = pane.column;
    this.pinsEl = pane.pins;
    this.chipTray = pane.chipTray;
    this.runningEl = pane.running;
    this.watchRunningWidth(pane.running);
    this.composer = pane.composer;
    const { metaEl, factsEl } = pane.composer;
    const inspect = metaEl.createEl('button', { cls: 'aic-context-btn', type: 'button', attr: { 'aria-label': 'Message context', 'aria-haspopup': 'dialog' } });
    setIcon(inspect.createSpan(), 'layers');
    inspect.createSpan({ text: 'Context' });
    setTooltip(inspect, 'Message context');
    metaEl.insertBefore(inspect, factsEl);
    inspect.onclick = () => {
      const modal = new Modal(this.app);
      modal.modalEl.addClass('aic-message-context');
      modal.titleEl.setText('Message context');
      this.describeContext(modal.contentEl);
      modal.open();
    };
    this.paintProviderLogo();
    this.helperView = new SubagentInline(pane.root, pane.scroller, {
      app: this.app,
      owner: this,
      bus: this.plugin.subagents,
      renderHost: this.plugin.renderHostFor(),
      botName: () => this.bot?.name ?? null,
      face: (wrap, size, state, still) => {
        const bot = this.plugin.bots.byId(this.botId);
        return bot ? botFaceIn(this.app, wrap, bot, size, state, still) : null;
      },
      openInTab: (agentId) => void this.plugin.openSubagent(agentId),
    });
    this.talkView = new BotTalkView(pane.root, pane.scroller, {
      app: this.app,
      owner: this,
      party: (p) => this.partyInfo(p),
      face: (wrap, bot, size) => this.partyFace(wrap, bot, size),
      between: (a, b) => this.plugin.bots.exchangesBetween(a, b),
      subscribe: (fn) => {
        const ref = this.plugin.bots.on('exchange', fn);
        return () => this.plugin.bots.offref(ref);
      },
    });
    // A Linear answer posted or failed: the card's footer says so at once.
    const onLinear = (): void => this.stream?.paintLinearFooters();
    this.plugin.linearListeners.add(onLinear);
    this.register(() => this.plugin.linearListeners.delete(onLinear));
    this.statusline = pane.statusline;
    this.engineStatusEl = pane.engineStatus;
    this.refreshEngineStatus();

    this.stream = new StreamRenderer(this.app, this, this.column, '', {
      following: () => this.follow?.following !== false,
      // The bot that answers here, as a face: beside "thinking", and on the rows of the subagents it sends.
      face: (wrap, size, state, still) => {
        const bot = this.plugin.bots.byId(this.botId);
        return bot ? botFaceIn(this.app, wrap, bot, size, state, still) : null;
      },
      onOpenSubagent: (agentId) => this.helperView?.open(agentId),
      // Bots messaging each other (1.8.0-test.10): who a bot or session is, its face, the record, the two chats' conversation.
      party: (p) => this.partyInfo(p),
      partyFace: (wrap, bot, size) => this.partyFace(wrap, bot, size),
      // The other session's live state on a "Handed to" line (1.8.0-test.18).
      partyState: (p) => this.partyState(p),
      exchange: (id) => {
        const e = this.plugin.bots.exchange(id);
        return e ? { state: e.state, answer: e.answer } : null;
      },
      onOpenTalk: (other, exchangeId, from) => this.openTalk(other, exchangeId, from),
      // Retry on a failed side thread (1.8.0-test.25): the same message to the same bot again.
      onRetryExchange: (id) => this.retryExchange(id),
      // A card from a bot-to-bot thread settled by the person (2.1.0).
      onSettleCard: (id, choice, answer) => this.plugin.post.settle(id, choice, answer),
      // Work from Linear (1.8.0-test.14, ICOR-40): what became of the answer, for the card's footer.
      linearResult: (id) => this.plugin.linearInbox?.result(id) ?? null,
      // A queued message goes now: the current step stops (the Stop path) and the message, still queued, is next (1.8.0-test.7).
      onSendNow: () => void this.stop(),
      queueWaits: () => this.engine === 'own-key',
      // A connected app's own icon, kept when it was connected (never fetched to draw a row).
      toolLogo: (server) => this.plugin.connectors.iconFor(server),
      onApproval: (toolUseId, choice) => {
        if (this.mirror) {
          this.mirror.approve(toolUseId, choice).catch((e: unknown) => new Notice(`Not sent to your computer: ${e instanceof Error ? e.message : String(e)}`));
          return;
        }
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
      /* QUOTE AND REPLY, ONE WAY (2.0.6-comments; reply at the words since 2.1.7): a message's "Quote and reply", the
         bar over selected words and the command open a small box at the words; Enter there adds the quote and the reply
         to the message box as one row. Nothing is sent until the person sends; several rows go together. */
      onReply: (text, at) => this.quoteAndReply(text, at),
      onQuote: (quote, reply) => this.composer?.addQuote({ quote, reply }),
      onOpenSource: (src) => void this.plugin.comments?.openSource(src),
      /* COMMENT THREADS (2.2.0): a comment's turn is one folded row; its answer is kept with its thread. */
      commentThread: (id) => this.plugin.commentThreads?.get(id) ?? null,
      onCommentAnswered: (id, text) => {
        const store = this.plugin.commentThreads;
        if (!store) return;
        if (text.trim()) store.answer(id, text);
        else store.unanswered(id);
      },
      onCommentReply: (id, words) => void this.plugin.comments?.replyIn(id, words),
      onCommentResolve: (id, resolve) => (resolve ? this.plugin.comments?.resolve(id) : this.plugin.comments?.reopen(id)),
      onCommentGoTo: (id) => {
        const t = this.plugin.commentThreads?.get(id);
        if (t) void this.plugin.comments?.goTo(t);
      },
      botName: () => this.bot?.name ?? null,
      quoteKey: () => this.plugin.commandKey('quote-selection'),
      onQuestionState: (open) => this.composer?.setPlaceholder(open ? 'Type your answer, or ask something else' : null),
      onQuestion: (toolUseId, answer) => {
        if (this.mirror) {
          this.mirror.answerQuestion(toolUseId, answer).catch((e: unknown) => new Notice(`Not sent to your computer: ${e instanceof Error ? e.message : String(e)}`));
          return;
        }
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
      onTogglePin: (key, text, index) => this.togglePinFor(key, text, index),
      actionsFor: (target) => this.actionsFor(target),
      renderHost: {
        openFile: (path) => void this.openPath(path),
        openWebLink: (url) => void this.plugin.openWebLink(url),
        openBotLink: (target) => {
          const bot = this.plugin.botForLink(target);
          if (!bot) return false;
          void this.plugin.openBot(bot.id);
          return true;
        },
      },
    });
    this.registerBuiltInActions();
    /* LISTENING COMES FIRST, before anything below can fail: on a phone a
       runtime call further down threw, and the chat never heard the
       computer's events (an iPhone, 2026-12-01: sends stuck on Queue). */
    this.store.subscribe((event) => this.onEvent(event));
    this.composer?.setProviders(this.plugin.detectedProviders(), this.plugin.missingProviders());
    this.composer?.setModeDetail(this.runtime?.modeLabel?.(this.permissionMode) ?? null);
    if (!this.runtime) this.requireRuntime();
    /* A SESSION WITH HISTORY NEVER OPENS ON THE WELCOME (2.0.4): its shape shows while its messages are read. */
    if (this.historyPending) this.stream.renderLoading();
    else this.stream.renderEmptyState();
    this.renderBotIntro();
    if (!this.historyPending) this.paintStarters();
    this.renderPins();
    this.paintSetup();
    this.register(this.plugin.onDetections(() => {
      this.paintSetup();
      this.refreshEngineStatus();
    }));
    /* Not awaited: the pane opens on the vault's own timing, and the empty
       state names what the vault holds when the adapter answers. */
    void this.refreshVaultContext();
    void this.fillResumeRows();
    // The bots known (after a start-up replay): faces and names on the lines between bots, drawn again (1.8.0-test.10).
    this.registerEvent(this.plugin.bots.on('changed', () => {
      if (this.plugin.bots.isLoaded) this.stream?.refreshParties();
    }));
    // An answer that came after message_bot stopped waiting: drawn under its line (1.8.0-test.10).
    this.registerEvent(this.plugin.bots.on('exchange', () => {
      for (const e of this.plugin.bots.exchangeData.exchanges.slice(-40)) {
        if (e.state !== 'waiting') this.stream?.settleExchange(e.id, e.state, e.answer ?? '');
      }
      this.paintCards();
    }));
    this.registerEvent(this.plugin.bots.on('renamed', (from: unknown, to: unknown) => {
      if (typeof from === 'string' && typeof to === 'string' && from === this.botId) {
        this.botId = to;
        this.paintTabIcon();
        this.app.workspace.requestSaveLayout();
      }
    }));
    this.registerEvent(this.plugin.bots.on('changed', () => this.onBotsChanged()));
    // Session states (1.8.0-test.18): the "Handed to" lines follow the other session, the tab follows this one.
    this.registerEvent(this.plugin.bots.on('activity', () => {
      this.stream?.refreshPartyStates();
      this.paintTabState();
    }));
    this.paintTabIcon();
    this.paintTabState();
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
    // A terminal and Remote Control are a computer's: on a phone or tablet these two buttons only led to a copied command.
    if (Platform.isDesktopApp) {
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
    }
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
    this.restoreWithWindow();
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
    if (Platform.isDesktopApp && !this.plugin.modelFor(this.provider) && this.runtime) {
      void this.runtime.defaultModel(this.plugin.vaultPath).then((model) => {
        if (model) this.composer?.presetModel(model);
      });
    }
    void this.offerCatalog();
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', (leaf) => {
        const view = leaf?.view;
        if (view instanceof MarkdownView) this.lastMarkdownView = view;
        // The note, canvas or PDF the person looks at last, wherever this chat is (0.24.0), in any window (2.0.5).
        if (leaf && view instanceof FileView && inTabArea(this.app, leaf)) this.lastFileLeaf = leaf;
        if (leaf === this.leaf && !this.parked) {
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
    // A file opened into a tab that is already active fires no leaf change; the next frame has its view.
    this.registerEvent(this.app.workspace.on('file-open', () => {
      this.refreshContext();
      window.requestAnimationFrame(() => this.refreshContext());
    }));
    /* 2.1.2: a drag selection fires dozens of selectionchange events, in every open chat. The context is read once the
       selection rests (200 ms), not on each of them, so the quote bar never waits behind it. */
    let selTimer: number | null = null;
    this.registerDomEvent(document, 'selectionchange', () => {
      if (selTimer !== null) window.clearTimeout(selTimer);
      selTimer = window.setTimeout(() => { selTimer = null; this.refreshContext(); }, 200);
    });
    this.register(() => { if (selTimer !== null) window.clearTimeout(selTimer); });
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
    // With no key the chat says so before the first send, not after it.
    if (this.engine === 'own-key') void this.ownKeyProblem().then((problem) => { if (problem && !this.mirror && !this.plugin.phoneClient?.host()) this.showKeyCard(problem); });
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
        /* QUOTE AND REPLY (2.0.6-comments): the answer goes into the box as a row, its reply field open. The same
           as the bar over selected words and the command; nothing is sent until the person sends. */
        id: 'quote-reply', icon: 'reply', label: 'Quote and reply', section: 'more',
        when: (ctx) => ctx.role === 'assistant',
        run: (ctx) => ctx.view.quoteAndReply(ctx.text, ctx.el),
      },
      {
        id: 'insert-at-cursor', icon: 'text-cursor-input', label: 'Insert at cursor', section: 'more',
        when: (ctx) => ctx.role === 'assistant',
        run: (ctx) => ctx.view.insertAtCursor(ctx.text),
      },
      {
        id: 'save-as-note', icon: 'file-plus', label: 'Save as note', section: 'more',
        when: (ctx) => ctx.role === 'assistant',
        run: (ctx) => ctx.view.saveAsNote(ctx.text),
      },
      {
        id: 'edit-resend', icon: 'pencil-line', label: 'Edit and resend',
        when: (ctx) => ctx.role === 'user' && ctx.key !== null,
        run: (ctx) => ctx.view.editAndResend(ctx.key ?? '', ctx.text),
      },
      {
        /* TRY AGAIN (1.8.0-test.11): on the person's last message, the answer to it once more. The row shows it only
           there; a long press on an older one says why it is not offered. */
        id: 'retry', icon: 'rotate-ccw', label: 'Try again',
        when: (ctx) => ctx.role === 'user' && ctx.key !== null,
        run: (ctx) => {
          const last = [...ctx.view.transcriptKeys()].pop();
          if (last !== ctx.key) {
            new Notice('Only your last message can be tried again.');
            return;
          }
          return ctx.view.regenerate();
        },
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
   * folder (Obsidian's Daily notes setting, else `01 Daily Notes` when the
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
    const target = scratchFolder(await this.dailyNotesSetting(), isFolder, schemaDailyFolder(this.vaultContext.schema?.text));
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

  /** The keys of the person's messages, in order. */
  transcriptKeys(): string[] {
    return this.transcript.filter((t) => t.role === 'user').map((t) => String(t.index));
  }

  /** A whole message quoted: the reply box opens at it, and Enter there adds it to the box as a row (2.1.7). */
  quoteAndReply(text: string, at?: HTMLElement): void {
    const quote = cleanQuote(splitQuoteRows(text).body || text);
    if (!quote) return;
    // The reply box at the message; where there is none to open, the quote goes into the box as it is.
    if (at && this.stream?.replyTo(quote, at)) return;
    this.composer?.addQuote(quote);
  }

  /** The keyboard way to quote (the command, 1.8.0-test.11): words selected in an answer go to the top of the box. */
  quoteSelection(): boolean {
    if (!this.stream?.quoteSelection()) return false;
    return true;
  }

  /** Whether words in an answer of this chat are selected: the command is offered only then. */
  hasQuotableSelection(): boolean {
    return this.stream?.hasQuotableSelection() ?? false;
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
    this.paintStarters();
    return 'fresh';
  }

  /** Everything this tab remembers about one conversation, cleared for the next. */
  private resetConversation(): void {
    this.stopTicking();
    this.talkView?.close();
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
    // A new conversation: nothing of the old one is live, its background subagents included.
    this.plugin.subagents.orphanRunning(this.subagentOwner, { all: true });
    this.plugin.subagents.retireFinished(this.subagentOwner);
    this.work.endAll('Stopped: a new conversation started');
    this.work.userSent();
    this.stream?.reset();
    this.renderPins();
    this.renderChips();
    this.composer?.setStreaming(false);
    this.mirrorGen = newId(6);
    for (const fn of [...this.mirrorListeners]) fn();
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
      const n = registry.unreadCount(this.activityKey ?? this.botId);
      if (n > 0) this.placeNewLineFromEnd(n);
    }
    registry.markRead(this.activityKey ?? this.botId);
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
    if (this.parked) return;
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
   * things about the same state (feedback, 2026-09-07).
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
    // First statement: `cliModule()` needs Node (loaded on the computer only), and a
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
   * both at once (feedback, 2026-09-07: "no duplicates" when the host header IS
   * visible). The host's own icons need no matching toggle here: Obsidian's
   * `display: none` on a hidden `.view-header` already removes them from
   * view AND from the tab order, so there is nothing to duplicate on that
   * side - only this pane's own row needs a conditional.
   */
  private paintPaneHeaderVisibility(): void {
    const inPane = this.paneHeaderTargetNow() === 'in-pane';
    this.paneHeaderEl?.toggleClass('is-hidden', !inPane);
    this.placeTabHead();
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
    if (this.parked) return;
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
      ...(this.nestedId ? { nested: this.nestedId } : {}),
      ...(this.groupId ? { group: this.groupId } : {}),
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
  /** The icon of the AI app this chat runs on, for the composer's collapsed line (fetched once, kept with the connector logos). */
  private paintProviderLogo(): void {
    const provider = this.provider;
    const domain = PROVIDER_DOMAINS[provider];
    if (!domain || !this.plugin.logos) return;
    void this.plugin.logos.logo(domain).then((src) => {
      if (this.provider === provider) this.composer?.setProviderLogo(provider, src);
    });
  }

  private changeProvider(provider: ProviderId): void {
    this.adoptProvider(provider);
  }

  /**
   * THE PANE TAKES A RUNTIME, from the composer trigger or from the launcher
   * revealing an empty pane for "Start new session with X" (feedback, 2026-09-06:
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
    this.paintProviderLogo();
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

  /** The apps found on this computer, offered again once detection has finished. */
  refreshProviders(): void {
    this.composer?.setProviders(this.plugin.detectedProviders(), this.plugin.missingProviders());
  }

  /** The nested session's record wins over the tab's saved app and session. Returns the session id to resume, if it changed. */
  adoptNestedRecord(): string | null {
    if (!this.nestedId || !this.botId || this.session || this.store.state.sessionId) return null;
    const n = this.plugin.bots.nested(this.botId, this.nestedId);
    if (!n?.sessionId || !isSessionId(n.sessionId) || !n.provider || !isProviderId(n.provider)) return null;
    if (n.sessionId === this.resumeSessionId && n.provider === this.provider) return null;
    if (n.provider !== this.provider) {
      // Its model is the new app's too: a Codex session read "Opus 5.5" beside the Codex icon (1.8.0-test.6).
      this.chosenModel = null;
      this.modelCatalogLoaded = false;
      this.composer?.setModelCatalog([]);
      this.composer?.setModel(this.plugin.modelFor(n.provider) || '');
    }
    this.provider = n.provider;
    this.composer?.setProvider(n.provider);
    void this.offerCatalog();
    this.paintProviderLogo();
    this.resumeSessionId = n.sessionId;
    return n.sessionId;
  }

  /** After the bots are read at start: a nested tab restored before its record was known reopens its real session. */
  async adoptNestedRecordAndResume(): Promise<void> {
    // Its tab says the session's name again (it read only the bot's while the records were unknown).
    if (this.nestedId) {
      (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
      (this as unknown as { titleEl?: HTMLElement }).titleEl?.setText(this.getDisplayText());
      this.paintTabHead();
    }
    const id = this.adoptNestedRecord();
    if (id && this.stream && this.app.workspace.layoutReady) await this.resume(id);
    // The records are read: a tab with no session to resume is an empty chat, with its welcome (2.0.4).
    else if (!this.resuming && (this.app.workspace.layoutReady || !this.resumeSessionId)) this.settleHistory();
  }

  /**
   * THE CONVERSATIONS RESUME (1.8.0-test.6). A tab restored while the window opens (a start, a reload of the vault)
   * showed an empty chat and waited; the person's next message then went on in the session with none of its history
   * on screen. Once the layout is ready its history is painted from the stored session; the process itself still
   * starts only with the person's next message, as before.
   */
  private restoreWithWindow(): void {
    if (this.app.workspace.layoutReady || this.restoreQueued) return;
    this.restoreQueued = true;
    this.app.workspace.onLayoutReady(() => {
      this.restoreQueued = false;
      const id = this.adoptNestedRecord() ?? this.resumeSessionId;
      if (!id || this.session || !this.stream || this.transcript.length > 0 || this.remoteControlHandedOff) {
        // A nested record still unknown waits for the bots (adoptNestedRecordAndResume); anything else settles now.
        if (!(this.nestedId && !this.plugin.bots.isLoaded)) this.settleHistory();
        return;
      }
      void this.resume(id, { start: false });
    });
  }

  private restoreQueued = false;

  /** A session with history is on its way into this tab: the stream shows its shape, not the welcome (2.0.4). */
  private historyPending = false;

  /**
   * THE TAB KNOWS IT HAS HISTORY BEFORE IT HAS READ IT (2.0.4). Called before the view opens (a session opened from
   * the Bots list) or the moment its state names a session (a tab restored with the window): the welcome of an
   * empty chat never shows over a conversation that is still being read.
   */
  expectHistory(): void {
    if (this.session || this.transcript.length > 0) return;
    this.historyPending = true;
    // Only into a stream with nothing in it: never under a note or an error already shown.
    if (this.stream && this.stream.isEmpty && !this.column?.querySelector('.aic-note, .aic-error')) this.stream.renderLoading();
  }

  /** The history came, or turned out not to come: the loading shape gives way, to the welcome when nothing was drawn. */
  private settleHistory(): void {
    if (!this.historyPending) return;
    this.historyPending = false;
    if (!this.stream?.isLoading) return;
    this.stream.renderEmptyState();
    this.stream.renderEmptyVault(vaultContextParts(this.vaultContext));
    this.renderBotIntro();
    this.paintStarters();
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
        // The composer was made with the default app's model; a tab restored on another app shows that app's (1.8.0-test.6).
        const moved = id !== this.provider;
        if (moved) this.composer?.setModel(this.plugin.modelFor(id) || '');
        this.provider = id;
        if (moved) void this.offerCatalog();
        /* The composer says the app the conversation really runs on (1.8.0-test.2): a reopened chat on Codex showed
           "Claude" beside Codex's model, because only a choice in the composer ever told it. */
        this.composer?.setProvider(id);
        this.paintProviderLogo();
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
        const nested = (state as { nested?: unknown }).nested;
        if (typeof nested === 'string' && nested) this.nestedId = nested;
        const group = (state as { group?: unknown }).group;
        if (typeof group === 'string' && group) this.groupId = group;
        this.botId = id;
        this.applyBotMode();
        this.renderBotIntro();
        this.paintCallButton();
        this.paintTabIcon();
        this.startMirror();
      }
    }
    /* A NESTED SESSION'S RECORD IS ITS TRUTH (1.8.0-test.5): a tab saved before its session moved to another AI
       (Stop and switch) came back empty on its old app. The record's app and session win over the tab's. */
    arrivedId = this.adoptNestedRecord() ?? arrivedId;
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
    /* Before anything is awaited, so no frame shows the welcome: a session id means history to read; so does a
       nested session whose record is not read yet (the bots are read a moment after the window opens). */
    if (!this.session && !this.remoteControlHandedOff
      && (arrivedId || this.resumeSessionId || (this.nestedId && !this.plugin.bots.isLoaded))) this.expectHistory();
    if (state && typeof state === 'object' && 'pins' in state) {
      /* Read back before the replay runs, so the replay finds pins already
         there and leaves the first-prompt rule alone: the stored tray is the
         user's, including a first prompt they chose to unpin. */
      this.pins = pinsFromState((state as { pins?: unknown }).pins);
      this.renderPins();
    }
    this.restoreQueue();
    this.takeDraft();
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
    } else {
      this.restoreWithWindow();
    }
  }

  override async onClose(): Promise<void> {
    // Parked: the session goes on without a tab; only the tab's own marks go.
    if (this.parked) {
      this.clearFinishBadge();
      return;
    }
    await this.teardown();
  }

  private async teardown(): Promise<void> {
    this.closing = true;
    this.keepDraft();
    for (const q of this.heldPerson.splice(0)) q.cancel(true);
    for (const release of this.heldTurns.splice(0)) release();
    this.relayFailed('Chat closed');
    this.cancelGoalTimers();
    if (this.chipTick !== null) window.clearTimeout(this.chipTick);
    this.chipTick = null;
    this.helperView?.close();
    this.talkView?.close();
    // The tab closes: its session ends, and with it every subagent it still ran.
    this.plugin.subagents.orphanRunning(this.subagentOwner, { all: true });
    // Not when the plugin goes: the registry kept it as it stood, and the reload is what stopped it.
    if (!this.plugin.background.isFrozen) this.work.endAll('Stopped when the chat closed');
    if (this.runningTick !== null) window.clearTimeout(this.runningTick);
    this.runningTick = null;
    this.runningResize?.disconnect();
    this.mirror?.dispose();
    this.mirror = null;
    this.mirrorListeners.clear();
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
  async resume(sessionId: string, opts: { start?: boolean } = {}): Promise<void> {
    // The same thread asked for twice (the hand-off's setState and the
    // launcher's own call) is one resume, never a Notice.
    if (this.resuming && this.resuming.id === sessionId) return this.resuming.done;
    if (this.session) {
      this.settleHistory();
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
      this.settleHistory();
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
      this.settleHistory();
      return;
    }
    this.expectHistory();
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
    // The conversation exists: its app is switched (with a hand-over), not chosen afresh.
    this.composer?.lockProvider();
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
    // Restored with the window: its history is shown, and its process starts with the person's next message.
    if (opts.start === false) return;
    if (this.botId) await this.prepareBot(false);
    if (!this.session) await this.refreshVaultContext();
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
      this.settleHistory();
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
    // A whole history drawn is not news: the jump button counts only what comes in after it.
    const done = this.follow?.hush();
    try {
      await this.replayEntries(sessionId);
    } finally {
      done?.();
    }
  }

  private async replayEntries(sessionId: string): Promise<void> {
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
      // Each stored message drawn at its own time (1.8.0-test.11: "19 minutes ago" under it).
      this.stream?.setClock(entry.at ?? null, true);
      // What the plugin added for the AI (a hand-over, a goal) is not the person's words: a replay shows what they typed.
      const said = entry.spoken !== null ? splitCallContext(stripHidden(entry.spoken)) : null;
      // Where a hand-over came in, the replay shows the switch as the line the person saw live.
      const switched = entry.spoken !== null ? switchedFrom(entry.spoken) : null;
      if (switched && entry.spoken !== null) {
        // The part before the switch, from the hand-over: what was said there, as it was said.
        for (const t of handoverTurns(entry.spoken, this.bot?.name ?? this.botId ?? 'The assistant')) {
          if (t.role === 'user') {
            this.stream?.appendUserWell(t.text, null, [], null, [], String(this.turnCounter));
            this.transcript.push({ role: 'user', text: t.text, index: this.turnCounter, at: Date.now() });
            this.turnCounter += 1;
          } else {
            this.stream?.apply({ kind: 'text-final', blockId: `handover-${this.turnCounter}-${t.text.length}`, text: t.text, stream: null });
            this.transcript.push({ role: 'assistant', text: t.text, index: this.turnCounter - 1, at: Date.now() });
          }
        }
        this.stream?.note(`Switched to ${switched}`);
      }
      for (const call of said?.calls ?? []) this.paintCallCard(call);
      // The CLI's own note that a turn was stopped (Stop, Send now) is not the person's words (1.8.0-test.7).
      const spoken = said && said.rest && !/^\[Request interrupted by user[^\]]*\]$/.test(said.rest.trim()) ? said.rest : null;
      // The goal's own "Keep going" (2.0.7): a quiet line, as it was live.
      const continued = entry.spoken !== null ? goalOfContinue(entry.spoken) : null;
      if (continued !== null) this.stream?.note(goalContinueMessage(goalShort(continued)));
      if (spoken !== null) {
        const key = String(this.turnCounter);
        // The note the message was about goes back to being its chip; the words are the message.
        const split = splitPreamble(spoken);
        const noteName = split.path ? split.path.split('/').pop()!.replace(/\.(md|canvas)$/, '') : null;
        this.stream?.appendUserWell(split.body, noteName, [], split.path, [], key);
        this.transcript.push({ role: 'user', text: split.body, index: this.turnCounter, at: Date.now() });
        // The first replayed prompt is the conversation's first prompt, and
        // it is pinned by the same rule a live one is: only into an empty tray.
        this.pins = pinFirstPrompt(this.pins, { key, text: split.body, index: this.turnCounter });
        this.turnCounter += 1;
      }
      for (const event of entry.events) {
        // A goal's end line, read back: not shown, not kept (2.0.7).
        if (event.kind === 'text-final' && event.stream === null) event.text = stripGoalLine(event.text);
        this.events.push(event);
        this.routeSubagent(event);
        if (event.kind === 'text-final' && event.stream === null && isShownReply(event.text)) {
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
    this.stream?.setClock(null);
    // Nothing in a replay is live: a subagent that was running when the
    // transcript was written is not running now.
    this.plugin.subagents.orphanRunning(this.subagentOwner, { all: true });
    /* Helpers of an earlier conversation are not news (1.8.0-test.4): they sat as a strip of chips reading "0 s"
       (their times are the replay's). Their rows in the conversation still open their work. */
    this.plugin.subagents.retireFinished(this.subagentOwner);
    this.renderChips();
    // The wells exist now, so the stored pins can light their controls.
    this.renderPins();
    // Replies that were new when this chat was opened: the "New" line above the first of them.
    if (this.botId) {
      const key = this.activityKey ?? this.botId;
      const n = this.plugin.bots.takeJustRead(key) || this.plugin.bots.unreadCount(key);
      if (n > 0) this.placeNewLineFromEnd(n);
    }
    // Calls since the last message, not yet sent along with one, come last.
    if (this.botId) for (const call of this.plugin.bots.callsFor(this.botId)) this.paintCallCard(call);
    // What bot-to-bot threads left for the person and they have not settled (2.1.0): after the history, kept across restarts.
    this.paintCards();
    this.stream?.sealReplay();
    // Drawn: the loading shape is gone (a replay with nothing to show ends on the welcome, as before).
    this.settleHistory();
    this.scrollToEnd();
  }

  /* ----------------------------------------------------------------- pins */

  /** The user clicked a well's pin control: pin it, or unpin it. */
  private togglePinFor(key: string, text: string, index: number): void {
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
      // A message from another bot shows as who sent it and its words, not its wrapping (1.8.0-test.12.1).
      renderPinTray(this.pinsEl, this.pins.map((p) => ({ ...p, text: pinnedText(p.text) })), {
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
    // Answers can be pinned too (1.8.0-test.11).
    for (const key of this.stream?.answerKeys() ?? []) this.stream?.setPinned(key, isPinned(this.pins, key));
    this.app.workspace.requestSaveLayout();
  }

  /* -------------------------------------------------------------- context */

  /**
   * The file in front: the main area's most recent tab when it shows a file,
   * else the last file tab this chat saw, while it is still open. Asked fresh
   * each time (1.5.2, run 3's R3-23: a canvas opened into a tab that was still
   * loading never reached the remembered leaf, and the chip kept the note
   * from before).
   */
  private liveFileLeaf(): WorkspaceLeaf | null {
    const recent = this.app.workspace.getMostRecentLeaf();
    if (recent && recent !== this.leaf && recent.view instanceof FileView && recent.view.file && inTabArea(this.app, recent)) {
      this.lastFileLeaf = recent;
      return recent;
    }
    const leaf = this.lastFileLeaf;
    if (!leaf || !(leaf.view instanceof FileView) || !inTabArea(this.app, leaf)) return null;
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
    const keyEnv = this.plugin.keys.envFor(this.botId, this.provider);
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
      // How a reply is shown (links, embeds) goes to every session, ahead of a bot's own words.
      instructions: [REPLY_GUIDE, this.findingGuide(), this.botContext?.instructions, this.botId ? this.plugin.connectors.noteFor(this.botId) : '', this.plugin.keys.noteFor(this.botId, this.provider), reachesOutside(settings) ? SECRET_STOP_RULE : ''].filter(Boolean).join('\n\n'),
      /* THE BOT'S API KEYS (ICOR-81): the ones it may use, as variables of this chat's own process only. The
         instructions above name the variables, never a value. */
      keyEnv,
      /* FINDABLE BY NAME (1.8.0-test.13, ICOR-37): other Claude sessions on this computer list this one as
         "<Bot> · <session>" (ListAgents, SendMessage), not as the vault's folder name. */
      ...(this.bot ? { sessionName: peerSessionName(this.bot.name, this.nested?.name ?? null) } : {}),
      ...(this.botContext?.agents ? { agents: this.botContext.agents } : {}),
      /* Every bot's chat but a group's messages another bot or a nested session (message_bot, 1.8.0-test.10; the lead's
         ask_bot before). A chat answering a bot's message cannot message on, so bots never ask each other in circles.
         Every chat may ask for a connector's key with a box (0.42.0). */
      obsidian: {
        // This chat's own tab, so a note the bot opens goes beside it, never on top of it (2.0.5).
        ...obsidianBridge(this.app, { pending: () => this.plugin.post.pending(this.selfParty()), chatLeaf: () => this.leaf, pageBrowser: this.plugin.pageBrowser }),
        ...(this.botId && !this.groupId ? { messageBot: (bot: string, session: string | null, text: string, o?: MessageBotOptions) => this.messageBot(bot, session, text, o) } : {}),
        // Promises it makes and keeps (2.1.0): tracked until their report comes.
        ...(this.botId && !this.groupId ? { trackPromise: (p: { what: string; dueInMinutes: number | null; bot: string | null; session: string | null; keep: string | null }) => this.trackPromise(p) } : {}),
        // A bot starts a named nested session of its own (1.8.0-test.3); a group's member session does not.
        ...(this.botId && !this.groupId ? { startNestedSession: (name: string, brief: string) => this.plugin.startNestedSessionFor(this.botId!, name, brief, this.nested?.name ?? null) } : {}),
        // Agent Projects and Tasks (2.3.0): started from the main chat, a project or a task; a project's tasks share its claims.
        ...(this.botId && !this.groupId ? {
          startAgentSession: (kind: 'project' | 'task', name: string, brief: string, o: { project?: string | null; serves?: string | null }) => this.plugin.startAgentSessionFor(this.botId!, kind, name, brief, o, this.nested?.id ?? null),
          claim: (name: string, note: string, release: boolean) => this.plugin.claimFor(this.botId!, this.nested?.id ?? null, name, note, release),
        } : {}),
        addConnector: (spec: ConnectorRequest) => this.askForConnector(spec),
        addKey: (spec: KeyRequest) => this.askForKey(spec),
        // Only the bot changes or clears the goal once it is set, when the person asks (1.8.0-test.7).
        setSessionGoal: (goal: string | null) => this.setGoalByBot(goal),
      },
      // Only this bot's connectors and the ones every bot may use (1.8.0-test.13, ICOR-38).
      connectors: this.plugin.connectors.serversFor(this.botId),
      chrome: this.plugin.settings.chromeInChats,
      // A browser for Codex and computer use (1.8.0-test.15, ICOR-35): each off until the person turns it on.
      browser: this.plugin.settings.browserInCodex,
      computerUse: this.plugin.settings.computerUse,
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
      this.keySignature = envSignature(keyEnv);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.store.apply({ kind: 'error', message, stream: null });
      return null;
    }
    return this.session;
  }

  /**
   * EVERY SEND ENDS IN AN ANSWER OR A VISIBLE ERROR (feedback, 2026-12-01: on the
   * iPad a message went out and nothing happened, no error). The callers fire
   * this with `void`, so a throw anywhere below used to vanish: no event, no
   * error line, the composer stuck, and a relay waiting forever. Now it lands
   * in the chat as an error, which also settles a waiting relay.
   */
  private freezeInput(text: string, opts: SubmitOptions): void {
    if (opts.snapshot) return;
    if (opts.card || opts.relayed || opts.phone) {
      opts.snapshot = { ctx: opts.phone ? this.phoneContext(opts.phone.context) : null, refs: [], mentioned: [] };
      return;
    }
    this.refreshContext();
    const ctx = this.plugin.settings.contextAwareness && this.contextPinned ? this.context : null;
    const refs = [...this.refs.map((r) => this.refreshRef(r)), ...this.linkedRefs(text)];
    opts.snapshot = { ctx: ctx ? { ...ctx } : null, refs, mentioned: this.mentionedIn(text) };
    this.refs = [];
    this.refreshContext();
  }

  private preparing = false;

  private async submit(text: string, attachments: Attachment[] = [], opts: SubmitOptions = {}, fromQueue = false): Promise<void> {
    try {
      if (!opts.relayed && !opts.card && !opts.phone && !opts.comment && !opts.quotes?.length && !attachments.length && this.stream?.answerOpenQuestion(text.trim())) {
        this.composer?.setStreaming(true);
        return;
      }
      this.freezeInput(text, opts);
      if (!opts.relayed && !this.mirror && (this.isBusy || this.preparing || this.answeringBot > 0 || (!fromQueue && this.heldPerson.length > 0)) && !goalCommand(text)) {
        await this.enqueuePerson(text, attachments, opts);
        return;
      }
      this.preparing = true;
      try {
        await this.prepareVideos(attachments);
        await this.submitTurn(text, attachments, opts);
      } finally {
        this.preparing = false;
        window.setTimeout(() => this.releaseHeldTurn(), 0);
      }
    } catch (error) {
      if (opts.card) throw error;
      if (opts.relayed) this.relayFailed(String(error));
      if (opts.snapshot && !opts.relayed) {
        this.queueRow(text, attachments, opts, true);
      }
      console.warn('[icor-for-life-chat] a send failed', error);
      this.composer?.setStreaming(false);
      this.store.apply({ kind: 'error', message: `The message could not be sent: ${error instanceof Error ? error.message : String(error)}`, stream: null });
    }
  }

  /* A VIDEO GOES AS WHAT A MODEL READS (1.8.0-test.9): stills, a contact sheet, a transcript, made here on send with
     the computer's own ffmpeg and whisper. A pasted video's temp file goes once that is done. */
  private async prepareVideos(attachments: Attachment[]): Promise<void> {
    const videos = attachments.filter((a) => a.video?.ffmpeg && !a.video.prepared);
    if (!videos.length) return;
    this.composer?.setStreaming(true);
    const notice = new Notice(videos.length === 1 ? 'Turning the video into pictures and words…' : `Turning ${videos.length} videos into pictures and words…`, 0);
    try {
      for (const a of videos) {
        const v = a.video;
        if (!v?.ffmpeg) continue;
        v.prepared = await prepareVideo(v.path, v.ffmpeg, v.durationSec, this.plugin.homeDir);
      }
    } finally {
      notice.hide();
      for (const a of attachments) if (a.video?.temp) removeTempVideo(a.video.path);
    }
  }

  /**
   * A SESSION NAMED BY ITS FIRST MESSAGE (1.8.0-test.27, ICOR-77): a nested session started at once is "New session"
   * until the person's first message, whose first words become its name, before anything is written under it.
   */
  private async nameFromFirstMessage(text: string, opts: SubmitOptions): Promise<void> {
    if (opts.relayed || !this.botId || !this.nestedId || !this.nested?.autoName) return;
    const named = await this.plugin.bots.nameNestedFromMessage(this.botId, this.nestedId, text);
    if (!named) return;
    this.paintTabHead();
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
    (this as unknown as { titleEl?: HTMLElement }).titleEl?.setText(this.getDisplayText());
  }

  private async submitTurn(text: string, attachments: Attachment[], opts: SubmitOptions): Promise<void> {
    /* A MESSAGE ABOUT PART OF AN ANSWER (1.8.0-test.11): the quotes go first as `> ` lines, the person's words under
       them. That is what the chat draws, what the note keeps and what a reload reads back; the bot is also told, in a
       hidden line, that the quote is part of its own answer. */
    const rows = (opts.quotes ?? []).filter((r) => r.quote.trim());
    if (rows.length) {
      text = joinQuoteRows(rows, text);
      opts = { ...opts, quotes: [], quoteRows: rows };
    }
    this.freezeInput(text, opts);
    /* /goal AS IN CLAUDE CODE (2.0.7, feedback 9 Dec 2026): `/goal <words>` sets or replaces the goal and starts the
       work, `/goal clear` (stop, off…) clears it at once, `/goal` alone shows it. The person's, at any time. */
    const goalCmd = !opts.relayed && !opts.quoteRows && !opts.comment && attachments.length === 0 ? goalCommand(text) : null;
    if (goalCmd) {
      this.composer?.setStreaming(this.isBusy);
      this.composer?.setText('');
      if (goalCmd.kind === 'show') {
        this.showGoal();
        return;
      }
      if (goalCmd.kind === 'clear') {
        const was = this.currentGoal();
        if (!was) {
          new Notice('No goal set.');
          return;
        }
        await this.setGoal(null);
        this.stream?.note(`Goal cleared: ${goalShort(was)}`);
        return;
      }
      await this.startGoalWork(goalCmd.goal, opts);
      return;
    }
    /* The person writes: a paused goal works again, and its count of automatic continues starts over (2.0.7). */
    if (!opts.relayed && this.goalRun) {
      this.goalRun = personWrote(this.goalRun);
      this.paintGoal();
    }
    // On the phone, the paired computer answers: the message goes there, and its chat comes back here.
    if (this.mirror && !opts.relayed) return this.submitToComputer(text, attachments);
    await this.nameFromFirstMessage(text, opts);
    // The conversation goes on: no looking back yet.
    this.clearReflection();
    // The person writes: what was new has been read.
    if (!opts.relayed) {
      this.newLine?.remove();
      this.newLine = null;
    }
    /* A MENTION IS A REFERENCE, NOT A SEND (1.8.0-test.10, feedback). A message that names another bot or a nested
       session with @ goes to this chat like any other; the mention travels with it as a pointer (which bot or
       session, its name and id), and the bot reaches out itself with message_bot when the person asks it to. */
    const { ctx, refs, mentioned } = opts.snapshot!;
    if (this.remoteControlHandedOff) {
      if (opts.card) throw new Error('Remote Control is active');
      // Two live writers on one session file fork it silently; the terminal's
      // CLI is the only writer while this pane is handed off.
      new Notice('This chat is open in a terminal with Remote Control. Bring it back before sending here.');
      this.composer?.setStreaming(false);
      if (opts.relayed) this.relayFailed('this chat is open in a terminal with Remote Control');
      return;
    }
    /* Detection can finish after a restored pane was built: a conversation
       that has not begun picks its engine again, so a subscription found a
       moment late still comes first. */
    if (this.transcript.length === 0 && !this.session && this.ownKeyHistory.length === 0) this.engine = this.preferredEngine();
    /* Read before any of the turn's bookkeeping, and only while the block is
       still owed: once it has travelled, a send never waits on the adapter
       again. Both engines pass through here, so neither needs its own read. */
    if (this.engine === 'own-key') return this.submitOwnKey(text, attachments, opts);
    if (this.botId && !this.session) await this.prepareBot(this.resumeSessionId === null && this.store.state.sessionId === null);
    // The vault's own words (and its search tools) are read before a session starts, so they reach it (1.5.11).
    if (!this.session) await this.refreshVaultContext();
    const session = this.ensureSession();
    if (!session) {
      this.composer?.setStreaming(false);
      if (!opts.relayed && !opts.card) this.queueRow(text, attachments, opts, true);
      if (opts.card) throw new Error('No session');
      // ensureSession put its reason in the chat as an error, which settles a waiting relay.
      return;
    }
    // Read now, not at the last selection change: a canvas selection fires none (0.24.0).
    this.refreshContext();
    // A message from the phone carries the phone's own open note, not this computer's.
    /* A MESSAGE FROM ANOTHER BOT (1.8.0-test.25, ICOR-74) is a side thread: it carries no open note of the person's
       and none of the notes meant for the person's next message. */
    const fromBot = opts.relayed === true && parseDelivered(text) !== null;
    const index = this.turnCounter;
    this.turnCounter += 1;
    this.transcript.push({ role: 'user', text, index, at: Date.now(), ...(this.nextTurnVia ? { via: this.nextTurnVia } : {}) });
    // Finished subagent chips dismiss on the next send.
    this.plugin.subagents.retireFinished(this.subagentOwner);
    this.work.userSent();
    this.renderChips();
    // What the chat shows: the pictures, and one still of each video. What the model gets adds the video's stills.
    const images: TurnImage[] = shownImages(attachments);
    const video = videoExtras(attachments);
    /* THE MESSAGE'S CONTEXT, assembled once. Groups are re-resolved so the
       count the chip shows is the count the model gets; links in the text
       become note refs; the open note stays first because it always was. */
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
    /* A SEND WHILE A TURN RUNS IS A FOLLOW-UP, never a stop (feedback, 2026-09-04).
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
      ...this.takeVia(),
      stream: null,
    });
    /* The first prompt of a fresh conversation is pinned on send. The pin
       carries the words as typed, never the preamble the model receives: the
       tray answers "what did I ask", and the open note was not asked. */
    if (!fromBot) this.pins = pinFirstPrompt(this.pins, { key: String(index), text: stripCommentMarker(text), index });
    this.renderPins();
    this.refreshContext();
    let outgoing = fromBot ? this.takeHandover(text) : this.takeHandover(this.takeMentionNotes(withContext(text, ctx, refs)));
    // Work other bots handed this session and it has not reported finished (2.1.0): told with every message, restarts included.
    const self = this.selfParty();
    if (self && !fromBot) this.plugin.post.begin(self);
    const jobs = self ? this.plugin.bots.openJobsFor(self).filter((j) => !(fromBot && parseDelivered(text)?.id === j.id)) : [];
    if (jobs.length) outgoing = `${outgoing}\n\n${wrapHidden(openJobsNote(jobs, (p) => this.plugin.post.nameOf(p)))}`;
    if (mentioned.length) outgoing = `${outgoing}\n\n${wrapHidden(mentionNote(mentioned))}`;
    // The person writes after this bot answered another bot: that side thread was not theirs (1.8.0-test.25).
    if (!opts.relayed && this.sideThreads.length) {
      outgoing = `${outgoing}\n\n${wrapHidden(sideThreadNote(this.sideThreads))}`;
      this.sideThreads = [];
    }
    if (opts.quoteRows?.length) outgoing = `${outgoing}\n\n${wrapHidden(rowsNote(opts.quoteRows, this.bot?.name ?? null))}`;
    // Calls since the last message go along with this one: the bot learns of them, and a replay draws them here.
    if (this.botId) {
      const calls = this.plugin.bots.callsFor(this.botId);
      if (calls.length) {
        outgoing = `${calls.map(callContext).join('\n')}\n\n${outgoing}`;
        void this.plugin.bots.takeCalls(this.botId);
      }
    }
    if (video.note) outgoing = `${outgoing}\n\n${video.note}`;
    const modelImages = [...modelPictures(attachments), ...video.images];
    if (this.botPreambleOwed && this.botContext) {
      this.botPreambleOwed = false;
      session.send(firstMessagePreamble(this.botContext.instructions, outgoing), modelImages, { key: String(index) });
    } else {
      session.send(outgoing, modelImages, { key: String(index) });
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
  private async submitOwnKey(text: string, attachments: Attachment[], opts: SubmitOptions): Promise<void> {
    // Pictures travel as image blocks (1.0.4); before that they were dropped with a notice.
    const images: TurnImage[] = shownImages(attachments);
    const video = videoExtras(attachments);
    const { ctx, refs, mentioned } = opts.snapshot!;
    const index = this.turnCounter;
    this.turnCounter += 1;
    this.transcript.push({ role: 'user', text, index, at: Date.now(), ...(this.nextTurnVia ? { via: this.nextTurnVia } : {}) });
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
      images,
      contexts,
      queued,
      key: String(index),
      ...this.takeVia(),
      stream: null,
    });
    this.pins = pinFirstPrompt(this.pins, { key: String(index), text, index });
    this.renderPins();
    this.refreshContext();
    this.scrollToBottom();

    let typed = opts.relayed ? text : this.takeHandover(this.takeMentionNotes(withContext(text, ctx, refs)));
    if (mentioned.length) typed += '\n' + mentionNote(mentioned);
    const prompt = video.note ? `${typed}\n\n${video.note}` : typed;
    const modelImages = [...modelPictures(attachments), ...video.images];
    /* A turn that failed must not stop the ones after it: a rejected chain
       skips every later `.then`, and each send after the first failure did
       nothing at all. The failure itself is shown by `submit`. */
    const turn = this.ownKeyChain.then(() => {
      return this.runOwnKeyTurnNow(prompt, modelImages);
    });
    this.ownKeyChain = turn.catch(() => undefined);
    await turn;
  }

  /** One own-key model-API round trip (`runOwnKeyTurn`'s whole tool loop),
   * chained by `submitOwnKey` so two sends never race the same history. */
  private async runOwnKeyTurnNow(prompt: string, images: TurnImage[] = []): Promise<void> {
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
      const message = missingKeyMessage(settings.provider, backend);
      this.store.apply({ kind: 'error', message, stream: null });
      this.showKeyCard(message);
      return;
    }
    this.keyCard?.remove();
    this.keyCard = null;
    const provider = createModelProvider(settings.provider, apiKey, resolveTransports());
    const model = settings.model.trim() || DEFAULT_MODEL_FOR[settings.provider];
    /* THE SPENDING LIMITS, before anything is sent (usage/limits.ts). */
    const limits: SpendLimits = { dailyUsd: settings.dailyLimitUsd, monthlyUsd: settings.monthlyLimitUsd };
    const spend = spendFrom(await this.plugin.usage.rows());
    const verdict = checkLimits(spend, limits);
    if (!verdict.ok) {
      this.store.apply({ kind: 'error', message: verdict.message, stream: null });
      return;
    }
    if (limitsOn(limits) && settings.provider === 'anthropic' && estimateAnthropicCost(model, 0, 0, 0) === null) {
      this.store.apply({ kind: 'error', message: unpricedModelMessage(model), stream: null });
      return;
    }
    /* THE VAULT'S OWN WORDS are this engine's whole system prompt, re-read
     * before every turn so an edit to AGENTS.md or a skill counts at once.
     * The Claude Code and Codex engines read the same files themselves from
     * their working directory; this engine has no runtime underneath it, so
     * the plugin hands them over (`src/vault/vaultContext.ts`). */
    await this.refreshVaultContext();
    let system = `${vaultSystemPrompt(this.vaultContext, MOBILE_TOOLS.map((tool) => tool.name))}\n\n${REPLY_GUIDE}`;
    if (this.botId) {
      await this.prepareBot(this.ownKeyHistory.length === 0);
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
          images: images.map((i) => ({ mediaType: i.mediaType, data: i.data })),
          budgetUsd: verdict.leftUsd,
        },
        hooks,
        this.ownKeyWriteGate,
        controller.signal,
      );
      this.ownKeyHistory = result.history;
      // What this reply cost, and where today and the month stand against the limits.
      const spent = result.cost.estimatedUsd ?? 0;
      const after = { ...spend, today: spend.today + spent, month: spend.month + spent };
      this.stream?.appendOwnKeyCostLine(result.cost.estimatedUsd, spendLine(after, limits), () => this.plugin.showUsage());
      this.recordUsage(result.cost.inputTokens, result.cost.outputTokens, 0, result.cost.estimatedUsd, typeof model === 'string' ? model : null);
    } finally {
      if (this.ownKeyAbort === controller) this.ownKeyAbort = null;
      this.composer?.setStreaming(false);
    }
  }

  /** Why the own-key engine cannot answer on this device, or null when a key is there. */
  private async ownKeyProblem(): Promise<string | null> {
    const settings = loadOwnKeySettings(this.app);
    const hosts = { store: secretStorageOf(this.app), env: this.app.vault.adapter, envFilePath: settings.envFilePath };
    const backend: SecretsBackend = effectiveBackend(settings.secretsBackend, hosts.store);
    try {
      return (await readProviderKey(hosts, backend, settings.provider)) ? null : missingKeyMessage(settings.provider, backend);
    } catch (error) {
      return `Could not read the API key from ${BACKEND_LABEL[backend]}: ${error instanceof Error ? error.message : 'unknown error'}`;
    }
  }

  /** The card that says this chat needs a key, and opens the settings where it goes. One at a time. */
  private keyCard: HTMLElement | null = null;

  private showKeyCard(message: string): void {
    this.keyCard?.remove();
    const card = this.stream?.block('aic-keybox') ?? this.contentEl.createDiv({ cls: 'aic-keybox' });
    this.keyCard = card;
    const head = card.createDiv({ cls: 'aic-keybox__head' });
    setIcon(head.createSpan({ cls: 'aic-keybox__icon' }), 'key-round');
    if (!Platform.isDesktopApp) {
      // On a phone the first way in is the person's own computer, on their own plan; a key is the second.
      head.createSpan({ cls: 'aic-keybox__title', text: 'Pair this phone with your computer' });
      card.createDiv({ cls: 'aic-keybox__where', text: 'Your bots answer here from your computer, on your own plan. On your computer, in the ICOR Agents settings under Phone: turn on Let my phone reach this computer, press Show the code, and scan it with this phone\'s camera.' });
      card.createDiv({ cls: 'aic-keybox__note', text: `Or answer here with your own API key: ${message}` });
    } else {
      head.createSpan({ cls: 'aic-keybox__title', text: 'This chat needs an API key' });
      card.createDiv({ cls: 'aic-keybox__where', text: message });
      card.createDiv({ cls: 'aic-keybox__note', text: 'Without one, nothing can answer here.' });
    }
    const row = card.createDiv({ cls: 'aic-keybox__row' });
    const open = row.createEl('button', { cls: 'ik-btn ik-btn--sm', text: 'Open settings' });
    open.addEventListener('click', () => this.openOwnSettings());
    this.scrollToBottom();
  }

  private openOwnSettings(): void {
    const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
    if (!setting) return;
    setting.open();
    setting.openTabById(this.plugin.manifest.id);
  }

  /** Stop the turn that runs here (a Stop on an ask_bot card in the lead's chat). */
  stopTurn(): void {
    void this.stop();
  }

  /** The person pressed Stop (or Escape) in this turn (1.8.0-test.18): its end reads "Stopped by you", not an error. */
  private stopRequested = false;

  private async stop(): Promise<void> {
    // Stop and Esc pause a goal at work (2.0.7): no automatic continue after this turn; the bar offers Resume.
    if (this.isBusy || this.goalTimer !== null) this.pauseGoalOnStop();
    if (this.isBusy) {
      this.stopRequested = true;
      this.stream?.markStopRequested();
    }
    if (this.mirror) {
      await this.mirror.stop().catch(() => undefined);
      return;
    }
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
    this.plugin.rememberModel(this.provider, model);
    await this.session?.setModel(model);
  }

  private changeEffort(effort: EffortName): void {
    // Effort is a launch option. A running conversation is resumed with it (1.8.0-test.3): the same session, its history kept, from the next message.
    this.plugin.settings.effort = effort;
    void this.plugin.saveSettings();
    const id = this.store.state.sessionId;
    if (this.session && id && this.store.state.status !== 'streaming') {
      this.session.dispose();
      this.session = null;
      this.resumeSessionId = id;
    }
  }

  /* ------------------------------------- no helper reported that did not run */

  /** A helper really started in the turn now running. */
  private turnSpawned = false;

  /**
   * THE PLUGIN'S OWN GUARD (1.8.0-test.4). A bot on Codex ran a shell command
   * and answered "The helper named two tools …". When an answer says a helper
   * or subagent ran and none started in that turn, a quiet line under it says
   * so; the plugin knows, because a real helper always opens with an event.
   */
  private guardHelperClaims(event: ChatEvent): void {
    if (event.stream !== null) return;
    if (event.kind === 'user-turn') this.turnSpawned = false;
    if (event.kind === 'subagent-start' || event.kind === 'subagent-resume' || event.kind === 'subagent-message') this.turnSpawned = true;
    if (event.kind !== 'turn-end' || this.turnSpawned) return;
    /* Only this turn's words, and not where a helper of this chat ran before: "the helper counted 60" about an
       earlier helper is true (1.8.0-test.5: the note stood under such an answer). */
    const lastUser = this.transcript.map((t) => t.role).lastIndexOf('user');
    const said = this.transcript.slice(lastUser + 1).filter((t) => t.role === 'assistant').map((t) => t.text).join('\n');
    const helpedBefore = this.plugin.subagents.all().some((t) => t.owner === this.subagentOwner)
      || this.transcript.slice(0, lastUser).some((t) => t.role === 'assistant' && claimsHelper(t.text));
    if (!helpedBefore && claimsHelper(said)) this.stream?.note('No helper was started in this turn: this answer came from the bot itself.');
  }

  /* ------------------------------------------------- switching the AI app */

  /** The conversation so far, for the next app to read with the next message. Null when there is nothing to hand over. */
  private handoverOwed: string | null = null;
  /** An app picked while an answer is being written: it takes over when the turn ends. */
  private switchAfterTurn: ProviderId | null = null;

  /**
   * ANOTHER AI APP TAKES OVER THIS CONVERSATION (1.8.0-test.3). A session
   * belongs to the app that made it, so the new app starts its own session
   * and reads what was said so far (this chat's own transcript, the last part
   * when it is long) with the next message; the bot's note, memory and skills
   * come as always. A quiet line in the chat and in the conversation note marks
   * the switch. While an answer is being written, it waits for the turn's end.
   */
  switchProvider(provider: ProviderId): void {
    if (provider === this.provider) return;
    if (this.store.state.status === 'streaming') {
      /* AN ANSWER IS BEING WRITTEN (1.8.0-test.4): the person chooses. "Stop and switch" ends the answer now and
         switches; "Switch when done" waits for its end. */
      this.switchAfterTurn = provider;
      const card = this.stream?.block('aic-switch-card');
      if (card) {
        card.createSpan({ cls: 'aic-switch-card__text', text: `Switch to ${providerName(provider)}?` });
        const now = card.createEl('button', { cls: 'ik-btn ik-btn--sm', type: 'button', text: 'Stop and switch' });
        const later = card.createEl('button', { cls: 'ik-btn ik-btn--sm aic-switch-card__later', type: 'button', text: 'Switch when done' });
        now.addEventListener('click', () => {
          card.remove();
          this.stopTurn();
        });
        later.addEventListener('click', () => {
          card.empty();
          card.createSpan({ cls: 'aic-switch-card__text', text: `Switching to ${providerName(provider)} when this answer is done.` });
        });
        this.scrollToBottom();
      }
      return;
    }
    const was = this.liveModel;
    const from = `${providerName(this.provider)}${was && was !== 'default' ? ` (${this.plugin.modelLabel(this.provider, was)})` : ''}`;
    const turns = this.transcript.filter((t) => t.text.trim());
    this.session?.dispose();
    this.session = null;
    this.resumeSessionId = null;
    this.store.state = { ...this.store.state, sessionId: null };
    this.provider = provider;
    this.chosenModel = null;
    this.composer?.setProvider(provider);
    this.paintProviderLogo();
    this.sessionCommands = [];
    this.refreshSlashCommands();
    if (turns.length) {
      let text = turns.map((t) => `${t.role === 'user' ? 'You' : (this.bot?.name ?? 'The assistant')}: ${stripHidden(t.text).trim()}`).join('\n\n');
      if (text.length > HANDOVER_CHARS) text = `(the earlier part is left out)\n\n${text.slice(text.length - HANDOVER_CHARS)}`;
      // Wrapped, so a replay of the new app's session never shows it as the person's words (1.8.0-test.5).
      this.handoverOwed = wrapHidden(
        `This conversation ran on ${from} until now and continues here on ${providerName(provider)}. What was said so far, so you carry on from it ` +
        `(only the words travelled: tool results, reasoning and pictures did not):\n\n---\n${text}\n---`,
      );
    }
    const modelName = this.plugin.modelNameFor(provider);
    const line = `Switched to ${providerName(provider)}${modelName ? ` · ${modelName}` : ''}`;
    this.stream?.note(line);
    const bot = this.bot;
    const nested = this.nested;
    if (bot && nested) void this.plugin.bots.appendNestedLine(bot, nested, `> ${line} · ${hhmm(Date.now())}\n`, provider);
    else if (bot && !this.nestedId) void this.plugin.bots.appendBlock(bot, `> ${line} · ${hhmm(Date.now())}\n`, Date.now(), provider);
    if (bot) void this.prepareBot(false);
  }

  /** The conversation so far, ahead of the first message to a new app; and the session's goal, once after it changes. */
  private takeHandover(prompt: string): string {
    let out = prompt;
    if (this.goalOwed) {
      out = `${this.goalOwed}\n\n${out}`;
      this.goalOwed = null;
    }
    const h = this.handoverOwed;
    if (!h) return out;
    this.handoverOwed = null;
    return `${h}\n\n${out}`;
  }

  /* --------------------------------------------- the session's goal (/goal) */

  /** What the AI hears with the next message after the goal changed. */
  private goalOwed: string | null = null;
  private goalEl: HTMLElement | null = null;
  /** The goal at work in this chat (2.0.7): working, paused or reached, and the automatic continues it used. */
  private goalRun: GoalRun | null = null;
  /** A goal set before a plain chat has a session id to keep it under: held here, saved once it has one. */
  private goalUnsaved: string | null = null;
  /** What this turn's last line said about the goal. */
  private goalVerdict: GoalVerdict | null = null;
  /** The automatic continue, due shortly after a turn's end. */
  private goalTimer: number | null = null;
  /** "Reached" shows for a moment, then the goal clears itself. */
  private goalReachedTimer: number | null = null;

  /** The key the goal is kept under: the bot, `<bot>#<session>`, or this chat's own session id for a plain chat. */
  private get goalKey(): string | null {
    return this.activityKey ?? (this.store.state.sessionId ? `chat:${this.store.state.sessionId}` : null);
  }

  /** The goal as it stands: kept with the session, or (a plain chat before its first answer) held here. */
  private currentGoal(): string | null {
    const key = this.goalKey;
    return key ? this.plugin.bots.goal(key) : this.goalUnsaved;
  }

  /** The run of the goal that is set. A goal found set with no run here (the chat was just opened) waits: nothing runs yet. */
  private syncGoalRun(): GoalRun | null {
    const goal = this.currentGoal();
    if (!goal) this.goalRun = null;
    else if (!this.goalRun || this.goalRun.goal !== goal) this.goalRun = openedGoal(goal);
    return this.goalRun;
  }

  private cancelGoalTimers(): void {
    if (this.goalTimer !== null) window.clearTimeout(this.goalTimer);
    if (this.goalReachedTimer !== null) window.clearTimeout(this.goalReachedTimer);
    this.goalTimer = null;
    this.goalReachedTimer = null;
  }

  /** Set, replace or clear the session's goal (the person's: /goal, the bar, its dialog). The AI is told with the next message. */
  async setGoal(goal: string | null): Promise<boolean> {
    this.cancelGoalTimers();
    const key = this.goalKey;
    if (key) await this.plugin.bots.setGoal(key, goal);
    else this.goalUnsaved = goal;
    this.goalRun = goal ? startGoal(goal) : null;
    this.goalOwed = wrapHidden(goal ? goalSetNote(goal) : 'The person cleared the goal of this session. Stop working toward it, and leave out the goal line from now on.');
    this.paintGoal();
    return true;
  }

  /** `/goal <words>` (or Save in the goal's dialog): the goal set or replaced, and the work starts on it at once, as the person's message. */
  private async startGoalWork(goal: string, opts: SubmitOptions = {}): Promise<void> {
    await this.setGoal(goal);
    await this.nameFromFirstMessage(goal, opts);
    await this.submitTurn(goalStartMessage(goal), [], opts);
  }

  /** `/goal` alone: the goal and where it stands, in full in its dialog; a hint when there is none. */
  private showGoal(): void {
    const run = this.syncGoalRun();
    if (!run) {
      const key = this.goalKey;
      new Notice(goalStatusText(null, key ? this.plugin.bots.lastGoalReached(key) : null), 8000);
      return;
    }
    this.openGoalModal(false);
  }

  private openGoalModal(edit: boolean): void {
    const run = this.syncGoalRun();
    if (!run) return;
    const detail = goalStateDetail(run);
    const next = run.phase === 'working' && run.note ? ` Next: ${run.note}` : '';
    new GoalModal(this.app, {
      goal: run.goal,
      status: `${[goalStateLabel(run), detail].filter(Boolean).join(' · ')}${next}`,
      edit,
      onSave: (goal) => void this.startGoalWork(goal),
      onClear: () => void this.clearGoalByPerson(),
      onResume: run.phase === 'paused' ? () => this.resumeGoalWork() : null,
    }).open();
  }

  /** The bar's ✕, the dialog's Clear goal: as /goal clear. */
  private async clearGoalByPerson(): Promise<void> {
    const was = this.currentGoal();
    if (!was) return;
    await this.setGoal(null);
    this.stream?.note(`Goal cleared: ${goalShort(was)}`);
  }

  /** The bar's Resume: a paused goal works again, with a fresh count, and goes on now when nothing runs. */
  private resumeGoalWork(): void {
    const run = this.syncGoalRun();
    if (!run || run.phase !== 'paused') return;
    this.goalRun = resumeGoal(run);
    this.paintGoal();
    this.scheduleGoalContinue(0);
  }

  /** The bot's set_session_goal tool: the goal changed or cleared; the result is what it is now. */
  private async setGoalByBot(goal: string | null): Promise<string> {
    const key = this.goalKey;
    if (!key) return 'This chat has no session to keep a goal for yet.';
    this.cancelGoalTimers();
    await this.plugin.bots.setGoal(key, goal);
    this.goalRun = goal ? (this.goalRun?.goal === goal ? this.goalRun : startGoal(goal)) : null;
    this.paintGoal();
    return goal ? `The goal of this session is now: ${goal}` : 'The goal of this session is cleared.';
  }

  /** The person pressed Stop or Esc: a goal at work pauses (the bar offers Resume). */
  private pauseGoalOnStop(): void {
    if (this.goalRun?.phase !== 'working') return;
    if (this.goalTimer !== null) window.clearTimeout(this.goalTimer);
    this.goalTimer = null;
    this.goalRun = pauseGoal(this.goalRun, 'stopped');
    this.paintGoal();
  }

  /** An answer is complete: its goal line is read and leaves the shown text (2.0.7). */
  private readGoalVerdict(event: ChatEvent): void {
    if (event.kind !== 'text-final' || event.stream !== null) return;
    const read = readGoalLine(event.text);
    if (!read.verdict) return;
    this.goalVerdict = read.verdict;
    event.text = read.text;
  }

  /** A turn ended (2.0.7): the goal is reached, paused, or the work goes on by itself. */
  private goalAfterTurn(event: ChatEvent): void {
    if (event.stream !== null || this.mirror) return;
    if (event.kind !== 'turn-end' && event.kind !== 'aborted' && event.kind !== 'error') return;
    const verdict = this.goalVerdict;
    this.goalVerdict = null;
    this.syncGoalRun();
    const { run, step } = afterTurn(this.goalRun, {
      verdict,
      error: event.kind === 'error' || (event.kind === 'turn-end' && event.isError),
      stopped: event.kind === 'aborted',
    });
    this.goalRun = run;
    if (step.do === 'reached') this.goalReached(step.why);
    else if (step.do === 'continue') this.scheduleGoalContinue();
    this.paintGoal();
  }

  /** The automatic continue, shortly after the turn's end: a message the person sent meanwhile goes first. */
  private scheduleGoalContinue(delay = GOAL_CONTINUE_DELAY_MS): void {
    if (this.goalTimer !== null) window.clearTimeout(this.goalTimer);
    this.goalTimer = window.setTimeout(() => {
      this.goalTimer = null;
      const { run, send } = continueNow(this.goalRun, {
        busy: this.isBusy || this.composer?.isStreaming === true,
        needsPerson: this.stream?.hasOpenQuestion() === true || this.stream?.hasPendingApproval() === true,
        personWaiting: this.heldTurns.length > 0,
      });
      this.goalRun = run;
      this.paintGoal();
      if (send && run) void this.sendGoalContinue(run);
    }, delay);
  }

  /** "Keep going toward the goal": the plugin's own turn, a quiet line in the chat, never the person's words. */
  private async sendGoalContinue(run: GoalRun): Promise<void> {
    const line = `${goalContinueMessage(goalShort(run.goal))} (${run.continues} of ${run.cap})`;
    const prompt = this.takeHandover(wrapHidden(goalContinuePrompt(run.goal)));
    const index = this.turnCounter;
    const turn: ChatEvent = { kind: 'user-turn', text: line, quiet: true, contextNote: null, contextPath: null, images: [], contexts: [], key: String(index), stream: null };
    if (this.engine === 'own-key') {
      this.turnCounter += 1;
      this.store.apply(turn);
      const next = this.ownKeyChain.then(() => {
        return this.runOwnKeyTurnNow(prompt);
      });
      this.ownKeyChain = next.catch(() => undefined);
      await next;
      return;
    }
    const session = this.ensureSession();
    if (!session) {
      this.goalRun = pauseGoal(run, 'error');
      this.paintGoal();
      return;
    }
    this.turnCounter += 1;
    this.store.apply(turn);
    session.send(prompt, [], { key: String(index) });
    this.scrollToBottom();
  }

  /** Reached: "Reached" with the why for a moment, a line in the chat, then the goal clears itself (kept as the last goal reached). */
  private goalReached(why: string): void {
    const run = this.goalRun;
    if (!run) return;
    if (this.goalTimer !== null) window.clearTimeout(this.goalTimer);
    this.goalTimer = null;
    this.stream?.note(why ? `Goal reached: ${why}` : 'Goal reached');
    if (this.goalReachedTimer !== null) window.clearTimeout(this.goalReachedTimer);
    this.goalReachedTimer = window.setTimeout(() => {
      this.goalReachedTimer = null;
      if (this.goalRun?.phase !== 'reached' || this.goalRun.goal !== run.goal) return;
      const key = this.goalKey;
      if (key) void this.plugin.bots.goalReached(key, why);
      else this.goalUnsaved = null;
      this.goalRun = null;
      this.goalOwed = wrapHidden('The goal of this session was reached and is cleared. Leave out the goal line from now on.');
      // On record in the conversation note too, after the answer that reached it.
      const bot = this.bot;
      const nested = this.nested;
      const provider = this.engine === 'own-key' ? 'own-key' : this.provider;
      const entry = `> Goal reached: ${goalShort(run.goal, 200)}${why ? ` (${why})` : ''} · ${hhmm(Date.now())}\n`;
      if (bot && nested) void this.plugin.bots.appendNestedLine(bot, nested, entry, provider);
      else if (bot && !this.nestedId) void this.plugin.bots.appendBlock(bot, entry, Date.now(), provider);
      this.paintGoal();
    }, GOAL_REACHED_MS);
  }

  /** The goal bar on top of the session (its text, its state, edit and ✕), and the gold mark in the tab's header. */
  private paintGoal(): void {
    // The session's key may be known now: its Running row with it (restored after a reload).
    this.renderRunning();
    const run = this.syncGoalRun();
    const goal = run?.goal ?? null;
    const root = this.contentEl.querySelector<HTMLElement>('.aic-root') ?? this.contentEl;
    if (!run || !goal) {
      this.goalEl?.remove();
      this.goalEl = null;
    } else {
      if (!this.goalEl) {
        this.goalEl = winOf(root).createDiv({ cls: 'aic-goal' });
        // Above the Running row (1.8.0-test.17), which is above the pins.
        const pins = root.querySelector(':scope > .aic-running') ?? root.querySelector(':scope > .aic-pins');
        if (pins) pins.before(this.goalEl);
        else root.prepend(this.goalEl);
      }
      const el = this.goalEl;
      el.empty();
      el.toggleClass('is-paused', run.phase === 'paused');
      el.toggleClass('is-reached', run.phase === 'reached');
      setIcon(el.createSpan({ cls: 'aic-goal__icon' }), run.phase === 'reached' ? 'check' : 'target');
      const body = el.createDiv({ cls: 'aic-goal__body' });
      // Two lines, then "…"; a click opens the whole goal, with where it stands (1.8.0-test.7).
      const text = body.createEl('button', { cls: 'aic-goal__text', type: 'button', text: goal });
      text.setAttr('aria-label', `Goal: ${goal}. Read it in full`);
      setTooltip(text, 'The goal of this session. Click to read it in full.');
      text.addEventListener('click', () => this.openGoalModal(false));
      const detail = goalStateDetail(run);
      if (detail) body.createDiv({ cls: 'aic-goal__detail', text: detail });
      const state = el.createSpan({ cls: 'aic-goal__state', text: goalStateLabel(run) });
      if (run.phase === 'working' && run.note) setTooltip(state, `Next: ${run.note}`);
      state.setAttr('aria-live', 'polite');
      if (run.phase === 'paused') {
        const resume = el.createEl('button', { cls: 'ik-btn ik-btn--sm aic-goal__resume', type: 'button', text: 'Resume' });
        resume.addEventListener('click', () => this.resumeGoalWork());
      }
      if (run.phase !== 'reached') {
        const edit = el.createEl('button', { cls: 'clickable-icon aic-goal__edit', type: 'button', attr: { 'aria-label': 'Edit the goal' } });
        setIcon(edit, 'pencil');
        setTooltip(edit, 'Edit the goal');
        edit.addEventListener('click', () => this.openGoalModal(true));
      }
      const clear = el.createEl('button', { cls: 'clickable-icon aic-goal__clear', type: 'button', attr: { 'aria-label': 'Clear the goal' } });
      setIcon(clear, 'x');
      setTooltip(clear, 'Clear the goal (/goal clear)');
      clear.addEventListener('click', () => void this.clearGoalByPerson());
    }
    if (this.tabHead) {
      this.tabHead.el.querySelector('.aic-tabhead__goal')?.remove();
      if (goal) {
        const mark = this.tabHead.el.createSpan({ cls: 'aic-tabhead__goal' });
        setIcon(mark, 'target');
        setTooltip(mark, `Goal: ${goal}`);
        mark.setAttr('aria-label', `Goal: ${goal}`);
      }
    }
  }

  /* ------------------------------------------------------------ rendering */

  private onEvent(event: ChatEvent): void {
    // When it came (1.8.0-test.21, ICOR-68): a step's time is from its call to its result, also drawn again later.
    if (typeof event.seen !== 'number') event.seen = Date.now();
    if (this.mirror) {
      this.onMirrorEvent(event);
      return;
    }
    // The goal's end line is read and leaves the answer before anything shows or keeps it (2.0.7).
    this.readGoalVerdict(event);
    this.guardHelperClaims(event);
    this.events.push(event);
    for (const fn of [...this.mirrorListeners]) fn();
    this.routeSubagent(event);
    // The Running row: what runs in the background, from the live session only (a replay is history).
    this.work.apply(event);
    // The assistant's own words enter the transcript before the block renders. A no-op wake-up is not words (ICOR-57).
    if (event.kind === 'text-final' && event.stream === null && isShownReply(event.text)) {
      this.transcript.push({
        role: 'assistant',
        text: event.text,
        index: this.indexForBlock(event.blockId),
        at: Date.now(),
      });
    }
    if (event.stream === null) this.stream?.apply(event);
    // The bot's reply is shown: finished chips have been seen with it and leave the row.
    if (event.kind === 'text-final' && event.stream === null && isShownReply(event.text)) this.work.replyShown();
    /* NOT SIGNED IN (1.3.0, F9): the turn's own words say so; the setup card
       comes back at its sign-in step, under the message that failed. */
    if (event.stream === null && ((event.kind === 'error' && isSignInError(event.message)) || (event.kind === 'turn-end' && event.isError && isSignInError(event.text)))) {
      this.signInNeeded = true;
      this.plugin.signInFailed = true;
      this.paintSetup();
    } else if (event.stream === null && event.kind === 'turn-end' && !event.isError) this.plugin.signInFailed = false;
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
    if (event.stream === null && ['turn-end', 'error', 'aborted'].includes(event.kind)) {
      const self = this.selfParty();
      if (self) this.plugin.post.end(self);
      window.setTimeout(() => this.releaseHeldTurn(), 0);
    }
    // A goal set before this plain chat had a session id is kept with it now (2.0.7).
    if (event.kind === 'session' && this.goalUnsaved && this.goalKey) {
      const goal = this.goalUnsaved;
      this.goalUnsaved = null;
      void this.plugin.bots.setGoal(this.goalKey, goal);
    }
    if (event.kind === 'session' && event.sessionId && !this.sessionIds.includes(event.sessionId)) {
      this.sessionIds.push(event.sessionId);
    }
    if ((event.kind === 'turn-end' || event.kind === 'aborted' || event.kind === 'error') && event.stream === null && this.switchAfterTurn) {
      // An app picked while the answer was being written takes over now that it is done.
      const next = this.switchAfterTurn;
      this.switchAfterTurn = null;
      window.setTimeout(() => this.switchProvider(next), 0);
    }
    if (event.kind === 'turn-end' && event.stream === null && this.session) {
      // A key saved or changed during the turn: the session takes it now that the turn is over (ICOR-81).
      window.setTimeout(() => {
        if (!this.isBusy && this.session) this.refreshKeys();
      }, 0);
    }
    if (event.kind === 'turn-end' || event.kind === 'aborted' || event.kind === 'error') {
      // A subagent in the background outlives the turn; an error ends the session, and with it everything it ran.
      this.plugin.subagents.orphanRunning(this.subagentOwner, { all: event.kind === 'error' });
      this.renderChips();
      void this.archive();
    }
    this.trackBot(event);
    this.goalAfterTurn(event);
    this.maybeRelease(event);
    this.statusline?.render(this.store.state);
    // A new turn follows only while you are at the bottom (2.3.1, ICOR-86): a bot's message, a held follow-up or a
    // goal's next step never pulls you down from what you read. Your own message took you down when you sent it.
    this.scrollToBottom();
  }

  /* ----------------------------------------------------------------- bots */

  /** The bot's words for this session, read from its files. `fresh`: no working session to resume. */
  private contextInfo: Array<readonly [string, string]> = [];

  private describeContext(body: HTMLElement): void {
    this.refreshContext();
    const active = this.contextPinned && this.plugin.settings.contextAwareness ? this.context : null;
    const own = this.engine === 'own-key';
    const prompt = [REPLY_GUIDE, own ? vaultSystemPrompt(this.vaultContext, MOBILE_TOOLS.map((t) => t.name)) : this.findingGuide(), this.botContext?.instructions].filter(Boolean).join('\n\n');
    body.empty();
    const row = (label: string, value: string) => {
      const line = body.createDiv({ cls: 'aic-context-row' });
      line.createSpan({ text: label });
      line.createSpan({ text: value });
    };
    const runtime = own ? 'API key' : this.provider === 'claude' ? 'Claude Code' : 'Codex';
    row('Session', runtime + (this.session ? ' · Active' : this.resumeSessionId ? ' · Resuming' : ' · New'));
    row('Base instructions', prompt.length.toLocaleString() + ' characters');
    for (const [label, value] of this.contextInfo) row(label, value);
    row('Active note', active?.path ?? 'None');
    if (active?.selection) row('Selection', active.selection.split('\n').length + ' lines · ' + active.selection.length.toLocaleString() + ' characters');
    for (const ref of this.refs) row(ref.label, ref.paths.length + (ref.paths.length === 1 ? ' path' : ' paths'));
    const self = this.selfParty();
    row('Open handovers', String(self ? this.plugin.bots.openJobsFor(self).length : 0));
    for (const text of [
      ...(active?.selection && active.selection.length > 12000 ? ['Selection shortened to 12,000 characters'] : []),
      ...(this.refs.flatMap((r) => r.paths).length > 12 ? ['First 12 paths attached. Additional paths listed within 2,400 characters, then deferred.'] : []),
      ...(own && (this.vaultContext.about?.text.length ?? 0) > 24000 ? ['Profile shortened to 24,000 characters'] : []),
    ]) body.createDiv({ text });
    if (this.botId && !this.botContext) body.createDiv({ text: 'Bot instructions will be read when the session opens.' });
    if (active?.selection) body.createEl('blockquote', { text: active.selection.slice(0, 220) });
    if (active) body.createEl('button', { text: 'Remove active note' }).onclick = () => { this.contextPinned = false; this.describeContext(body); };
    const sizes = body.createEl('details');
    sizes.createEl('summary', { text: 'How context is counted' });
    sizes.createEl('p', { text: 'Base instructions take ' + new TextEncoder().encode(prompt).length.toLocaleString() + ' bytes. ' +
      (own ? 'Tool definitions add ' + JSON.stringify(MOBILE_TOOLS).length.toLocaleString() + ' characters.' : 'The provider counts runtime tools and connectors separately.') });
  }

  private async prepareBot(fresh: boolean): Promise<void> {
    const bot = this.bot;
    if (!bot) return;
    const registry = this.plugin.bots;
    const memory = await registry.readMemory(bot);
    const nested = this.nested;
    const recent = fresh ? (nested ? await registry.readNestedRecent(bot, nested, RECENT_CAP) : await registry.readRecent(bot, RECENT_CAP)) : '';
    const index = bot.skills.length ? await readVaultContext(this.app.vault.adapter) : this.vaultContext;
    const skills = assignedSkills(bot.skills, index.skills);
    this.contextInfo = [
      ['Memory', memory.length > 8000 ? `Shortened from ${memory.length.toLocaleString()} characters · recent facts retained` : memory.length.toLocaleString() + ' characters'],
      ['Recent history', recent.length ? recent.length.toLocaleString() + ' characters' : 'None'],
      ...skills.map((s) => ['On demand', s.path] as const),
      ...bot.skills.filter((name) => !assignedSkills([name], skills).length).map((name) => ['Missing skill', name] as const),
    ];
    const instructions = botInstructions({
      bot, memory, recent, desktop: this.engine !== 'own-key', others: registry.bots.filter((b) => b.id !== bot.id), conversations: this.plugin.archiveFolder(), skills,
      // What this chat really can do (1.8.0-test.3): a bot never claims a session or a helper it has no tool for.
      session: nested ? { name: nested.name, group: nested.group ? registry.group(nested.group)?.name ?? null : null } : null,
      canStartSessions: can(this.engine === 'own-key' ? 'own-key' : this.provider, 'bot starts a nested session') && !nested?.group,
      nestedSessions: registry.nestedOf(bot.id).map((n) => n.name),
      canStartHelpers: can(this.engine === 'own-key' ? 'own-key' : this.provider, 'subagents'),
      canMessageBots: this.engine !== 'own-key' && !nested?.group,
      sessionsByBot: Object.fromEntries(registry.bots.map((b) => [b.id, registry.nestedOf(b.id).filter((n) => !n.group && (!nested || b.id === bot.id)).map((n) => n.name)])),
      // 2.3.0: what this chat is in the bot's tree, and the tree.
      canStartAgentSessions: can(this.engine === 'own-key' ? 'own-key' : this.provider, 'bot starts a nested session') && !nested?.group,
      place: nested && !nested.group ? (() => {
        const all = registry.sessionData.nested;
        const proj = projectOf(all, nested);
        const kind = sessionKind(nested);
        return {
          kind, project: proj?.name ?? null, serves: nested.serves ?? null,
          ...(nested.team ? { team: registry.group(nested.team)?.name ?? nested.team } : {}),
          ...(kind === 'project' ? { tasks: all.filter((t) => (nested.team ? t.team === nested.team : t.bot === nested.bot && !t.team) && sessionKind(t) === 'task' && t.parent === nested.id && !t.closedAt).map((t) => t.name) } : {}),
        };
      })() : null,
      tree: (() => {
        const t = treeOf(registry.sessionData.nested, { bot: bot.id }, (n) => registry.isArchived(nestedKey(n.bot, n.id)));
        return { projects: t.projects.map((p) => ({ name: p.session.name, tasks: p.tasks.map((x) => x.name) })), loose: t.loose.map((x) => x.name) };
      })(),
    });
    const agents = bot.lead && this.engine !== 'own-key' && this.provider === 'claude' ? leadAgents(bot, registry.bots) : null;
    this.botContext = { instructions, agents };
    // Codex takes a bot's words as developer instructions since 0.44.0, so nothing goes in front of the first message any more.
    this.botPreambleOwed = false;
  }

  /** Tool calls not finished yet, for the step their result completes (2.1.4). */
  private readonly openSteps = new Map<string, { name: string; input: Record<string, unknown>; purpose: string }>();

  /** What the bot is doing, for the Bots tab and its face here; its words, into its notes. */
  private trackBot(event: ChatEvent): void {
    const id = this.activityKey;
    if (!id || !this.botId) return;
    const registry = this.plugin.bots;
    if (event.kind === 'session' && event.sessionId && this.engine !== 'own-key') {
      // A nested session keeps its own SDK session in the plugin's record; the bot's main session is never touched by it.
      if (this.nestedId) void registry.rememberNested(this.botId, this.nestedId, { provider: this.provider, sessionId: event.sessionId });
      else void registry.rememberSession(id, { provider: this.provider, sessionId: event.sessionId });
      // The tab keeps the session it now runs (after a switch of the AI too), so a restart reopens this one.
      this.app.workspace.requestSaveLayout();
    }
    if (event.stream !== null) return;
    switch (event.kind) {
      case 'tool-call':
        // The face becomes what it works on: a book while it reads, a magnifier while it searches.
        registry.setActivity(id, { state: 'work', subject: shapeOfTool(event.name, event.target) });
        this.openSteps.set(event.toolUseId, { name: event.name, input: event.input, purpose: event.purpose });
        break;
      case 'tool-result': {
        // What it got done, in a few words, for its row in the Bots list (2.1.4).
        const call = this.openSteps.get(event.toolUseId);
        if (call) {
          this.openSteps.delete(event.toolUseId);
          registry.setLastStep(id, { text: stepWords(call.name, call.input, call.purpose, event.output, event.ok), at: Date.now(), ok: event.ok });
        }
        break;
      }
      case 'tool-approval-resolved':
        registry.setActivity(id, { state: 'work', subject: registry.activity.get(id)?.subject ?? null });
        break;
      case 'user-turn':
      case 'text-open':
        if (event.kind === 'user-turn') this.stopRequested = false;
        // Its own words: the face comes home.
        registry.setActivity(id, { state: 'work', subject: null });
        break;
      case 'thinking-open':
        registry.setActivity(id, { state: 'think' });
        break;
      case 'tool-approval':
        registry.setActivity(id, { state: 'need', reason: event.purpose || event.name });
        // No tab shows it: said in a notice too, and nothing is approved until the person opens it.
        if (this.parked) new Notice(`${this.bot?.name ?? 'A bot'}${this.nested ? ` (${this.nested.name})` : ''} is waiting for you: ${event.purpose || event.name}. Open it from the Bots list.`);
        this.notifyAboutBot('need', `Needs your OK: ${event.purpose || event.name}`);
        this.voiceNeedsYou(event.purpose || event.name);
        this.showRelayAsk();
        break;
      case 'tool-question':
        registry.setActivity(id, { state: 'need', reason: 'A question for you' });
        if (this.parked) new Notice(`${this.bot?.name ?? 'A bot'}${this.nested ? ` (${this.nested.name})` : ''} has a question for you. Open it from the Bots list.`);
        this.notifyAboutBot('need', 'Has a question for you');
        this.voiceNeedsYou('a question');
        this.showRelayAsk();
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
          // How it ended, for the rows and the tab (1.8.0-test.18): stopped by the person, an error, or nothing to say.
          // A turn the person stopped often ends as an error on the wire (the CLI's "interrupted"): it reads stopped.
          const outcome = event.kind === 'aborted' || this.stopRequested ? 'stopped' : event.isError ? 'failed' : null;
          this.stopRequested = false;
          registry.setActivity(id, { state: 'idle', outcome }, unseen);
        }
        void this.logBotTurns();
        this.scheduleReflection();
        this.voiceAnswered();
        this.relayAnswered();
        this.turnToken += 1;
        window.setTimeout(() => this.releaseHeldTurn(), 0);
        break;
      case 'error':
        registry.setActivity(id, { state: 'sad', reason: event.message || 'Something went wrong', outcome: 'failed' });
        void this.logBotTurns();
        this.voiceAnswered(event.message);
        this.relayFailed(event.message);
        this.turnToken += 1;
        window.setTimeout(() => this.releaseHeldTurn(), 0);
        break;
      default:
        return;
    }
    const now = registry.activity.get(id);
    this.botFace?.setState(now?.state ?? 'idle');
    this.tabHead?.face?.setState(now?.state ?? 'idle');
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
    // A comment thread's marker is for the chat, not the conversation note (2.2.0).
    const turns: LoggedTurn[] = fresh.map((t) => ({ role: t.role, text: t.role === 'user' ? stripCommentMarker(t.text) : t.text, at: t.at, ...(t.via ? { via: t.via } : {}) }));
    // What it changed and what it only read on the way, as links under its answer (1.4.3).
    const worked = this.workedOn(this.events.slice(this.botEventsLogged), [bot.file, bot.memoryFile]);
    this.botEventsLogged = this.events.length;
    const last = [...turns].reverse().find((t) => t.role === 'assistant');
    // The side threads this turn sent, folded, before its answer (1.8.0-test.25); with no answer to carry them, on their own.
    const threads = this.pendingThreadNotes;
    this.pendingThreadNotes = [];
    if (last && threads.length) last.threads = threads;
    else for (const c of threads) void this.noteExchange(c);
    if (last && worked.changed.length) last.changed = worked.changed;
    if (last && worked.read.length) last.read = worked.read;
    try {
      const nested = this.nested;
      if (nested) await this.plugin.bots.appendNestedConversation(bot, nested, turns, this.engine === 'own-key' ? 'own-key' : this.provider);
      else if (!this.nestedId) await this.plugin.bots.appendConversation(bot, turns, this.engine === 'own-key' ? 'own-key' : this.provider);
    } catch (error) {
      new Notice(`Could not save ${bot.name}'s conversation: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /* -------------------------------------------------------------- mentions */

  /** The bots and nested sessions `@` can name in this tab: every bot but this tab's own, and every nested session but this one. */
  private paintMentionBots(): void {
    const registry = this.plugin.bots;
    if (!registry) return;
    const self = this.selfParty();
    const items: Array<{ name: string; description: string; ref: string; session?: boolean }> = [];
    for (const b of registry.bots) {
      if (b.hidden) continue;
      if (b.id !== this.botId || (self && self.session)) items.push({ name: b.name, description: b.id === this.botId ? 'Your main chat' : b.description, ref: refFor(b.name) });
    }
    for (const b of registry.bots) {
      if (b.hidden) continue;
      for (const n of registry.nestedOf(b.id)) {
        if (n.group || (self && sameParty(self, { bot: b.id, session: n.id }))) continue;
        const label = sessionLabel(b, n);
        items.push({ name: label, description: '', ref: refFor(label), session: true });
      }
    }
    this.composer?.setMentionBots(items);
  }

  /** This chat as one side of a message between bots: its bot, and its nested session if it is one. Null in a plain chat. */
  private selfParty(): Party | null {
    return this.botId ? { bot: this.botId, session: this.nested?.id ?? null } : null;
  }

  /** The bots and nested sessions a message names with @ (never this chat itself). */
  private mentionedIn(text: string): MentionTarget[] {
    const registry = this.plugin.bots;
    if (!registry || !text.includes('@')) return [];
    return mentionTargets(text, registry.bots, registry.sessionData.nested, this.selfParty());
  }

  /** What mentioned bots answered, and answers that came late, ahead of the next message to this tab's bot. */
  private takeMentionNotes(prompt: string): string {
    if (!this.mentionNotes.length) return prompt;
    const notes = this.mentionNotes.join('\n');
    this.mentionNotes = [];
    return `${notes}\n\n${prompt}`;
  }

  /** This chat answers a message from another bot right now. */
  private answeringBot = 0;
  /** The bot messages this chat is answering now, innermost last (2.1.0): a message_bot from such a turn joins its thread. */
  private answering: DeliveredMessage[] = [];
  /** The bots this chat answered in side threads since the person last wrote (1.8.0-test.25). */
  private sideThreads: string[] = [];
  /** Side threads this turn sent, as note callouts, waiting for the turn to be written to the note (1.8.0-test.25). */
  private pendingThreadNotes: string[] = [];
  /** Which turn this is, counted at each turn's end: a callout joins the turn it was sent in, never a later one. */
  private turnToken = 0;
  /** Bot messages held until this chat is idle (1.8.0-test.25). */
  private heldTurns: Array<() => void> = [];
  /** The person's messages held while this chat answers another bot (2.1.0): shown at once, and they go before any
   *  bot message that waits here. */
  private heldPerson: Array<{ editing: () => boolean; run: () => void; drop: () => void; cancel: (preserve?: boolean) => void }> = [];

  private queueRow(text: string, files: Attachment[], opts: SubmitOptions, failed = false, finish?: () => void, reject?: (err: Error) => void, restored?: Waiting<PendingInput>): void {
    const outbox = !opts.card && this.draftKey ? new Outbox<PendingInput>(this.app, this.draftKey) : null;
    const pending = restored ?? { id: crypto.randomUUID(), text, payload: { files, opts } };
    const persist = (remove = false): void => {
      try { outbox?.update(pending, remove); }
      catch { new Notice('This queued message could not be saved on this device. Keep this tab open.'); }
    };
    if (!restored) persist();
    const { row, editing } = pendingMessage(this.contentEl.querySelector<HTMLElement>('.aic-dock') ?? this.contentEl, {
      text, status: restored ? 'Unsent' : failed ? 'Send failed' : 'Queued', readOnly: !!opts.card,
      labels: [...(opts.snapshot?.refs ?? []).map((r) => r.label), ...files.map((f) => f.name)],
      onChange: (value) => { pending.text = value; persist(); },
      onRetry: failed ? () => { entry.drop(); entry.run(); } : undefined,
      onCancel: () => { entry.cancel(); this.releaseHeldTurn(); },
      onResume: () => this.releaseHeldTurn(),
    });
    const entry = {
      editing,
      run: () => {
        if (!pending.text.trim() && !files.length && !opts.quotes?.length) { persist(true); finish?.(); this.releaseHeldTurn(); return; }
        void this.submit(pending.text, files, opts, !failed).then(() => { persist(true); finish?.(); }, reject);
      },
      drop: () => row.remove(),
      cancel: (preserve = false) => { if (!preserve) persist(true); this.heldPerson = this.heldPerson.filter((x) => x !== entry); row.remove(); reject?.(new Error('Cancelled')); },
    };
    if (!failed) this.heldPerson.push(entry);
  }

  private enqueuePerson(text: string, files: Attachment[], opts: SubmitOptions): Promise<void> {
    return new Promise((resolve, reject) => this.queueRow(text, files, opts, false, resolve, opts.card ? reject : () => resolve()));
  }
  /** A turn ended with follow-ups queued in the CLI: bot messages wait a moment, so the CLI's own next turn (the
   *  person's) starts first and a bot's message is never read into it. */
  private followUpGraceUntil = 0;

  /** The next held turn, once nothing runs: the person's first, then the bots'. */
  private releaseHeldTurn(): void {
    if (this.preparing || this.isBusy || this.composer?.isStreaming === true || this.closing) return;
    if (this.heldPerson[0]?.editing()) return;
    const person = this.heldPerson.shift();
    if (person) {
      person.drop();
      person.run();
      return;
    }
    if (!this.heldTurns.length) return;
    const wait = this.followUpGraceUntil - Date.now();
    if (wait > 0) {
      window.setTimeout(() => this.releaseHeldTurn(), wait + 50);
      return;
    }
    this.heldTurns.shift()?.();
  }

  /** A note for this chat's bot, told with its next message (the post's word on a failure or a stopped thread). */
  tellBot(note: string): void {
    this.mentionNotes.push(note);
  }

  /** The person's answer on a card, sent here as their own message (2.1.3): a turn of its own, or queued. */
  async sendAsPerson(text: string): Promise<void> {
    if (this.closing || this.engine === 'own-key' || this.mirror) throw new Error('No desktop destination');
    await this.submit(text, [], { card: true });
  }

  /**
   * THE BOT MESSAGES ANOTHER BOT OR A NESTED SESSION (message_bot, 1.8.0-test.10; never waits since 2.1.0). The post
   * records it and hands it over, and the tool returns "delivered" at once: this chat goes on, and the answer comes
   * into it later as a message of its own. A thread carries THREAD_BUDGET messages, then the person is asked.
   */
  private async messageBot(botName: string, sessionName: string | null, text: string, opts: MessageBotOptions = {}): Promise<string> {
    const registry = this.plugin.bots;
    const origin = this.bot;
    const from = this.selfParty();
    if (!origin || !from) return 'Only a bot can message another bot.';
    if (!text.trim()) return 'The message is empty: write what you need from the bot.';
    const inThread = this.answering[this.answering.length - 1] ?? null;
    const reId = opts.replyTo?.trim() || null;
    const re = reId ? registry.exchange(reId) : null;
    if (reId && !re) return `There is no message "${reId}" to reply to. Leave reply_to out to start a new thread.`;
    let to: Party;
    if (opts.done) {
      if (!re) return 'done: true needs reply_to: the id of the work that was handed to you.';
      if (re.kind !== 'handover' || !sameParty(re.to, from)) return 'Only work handed over to this session (handover) can be reported finished from here.';
      if (re.state === 'done') return 'That work is already reported finished.';
      // A report names its evidence (2.1.1): a bare "Done." is refused, and the work stays open.
      const problems = completionProblems(text);
      if (problems.length) return `Not sent: a completion report needs its substance, and ${problems.join('; ')}. The work stays open. Write what was done, the evidence (links, notes, versions, commits, test results) and what is still open, then send it again with done: true.`;
      to = re.from;
    } else if (/^\s*parent\s*$/i.test(botName) && !sessionName) {
      // "parent" (2.3.0): a task's project, else its main chat; a project's main chat.
      const me = this.nested ? registry.nested(this.nested.bot, this.nested.id) : null;
      if (!me) return 'This is a main chat: it has no parent to report to. Message a bot by its name.';
      to = parentSpot(registry.sessionData.nested, me);
    } else {
      const target = resolveTarget({ bot: botName, session: sessionName }, registry.bots, registry.sessionData.nested);
      if (typeof target === 'string') return target;
      to = { bot: target.bot.id, session: target.session?.id ?? null };
    }
    if (sameParty(from, to)) return 'That is this conversation itself: answer here.';
    /* WHO MAY MESSAGE WHOM (2.3.0): between bots, main chat to main chat; within a bot, along its tree. A completion
       report and an answer in a thread always go back where the work came from. */
    let passNotes: Party[] = [];
    if (!opts.done && !re) {
      const route = routeMessage(registry.sessionData.nested, from, to, { bot: (id) => registry.byId(id)?.name ?? id, session: (n) => n.name });
      if ('refuse' in route) return `Not sent. ${route.refuse}`;
      passNotes = route.notes;
    }
    const toName = this.plugin.post.nameOf(to);
    // Answering a bot's request: the answer goes back by itself.
    if (inThread && !opts.done && answersGoBack(inThread.kind) && sameParty(inThread.from, to)) {
      return `Your answer goes back to ${toName} by itself: write it in your reply, not with message_bot.`;
    }
    const thread = re ? (re.thread ?? re.id) : inThread ? (inThread.thread ?? inThread.id) : null;
    const kind = kindOf(opts);
    const reOf = re?.id ?? inThread?.id ?? null;
    // The thread's limit: the message waits for the person (a completion report always goes).
    if (thread && kind !== 'done' && registry.budgetLeft(thread) <= 0) {
      const root = registry.threadRoot(thread);
      const n = registry.threadMessages(thread).length;
      await this.plugin.post.card({
        kind: 'budget', thread, to: root?.from ?? from, from,
        text: budgetCardText(this.plugin.post.nameOf(from), toName, n, threadGist(root?.request ?? text, 80), threadGist(text, 160)),
        held: { from, to, text: text.trim(), kind, re: reOf },
      });
      return `This thread has carried ${n} messages, its limit. The person was asked in their chat whether you keep going; your message is held and goes only if they say so. Stop messaging about it now.`;
    }
    const id = await this.plugin.post.send({ from, to, text, kind, re: reOf, thread, forPerson: opts.forPerson ?? null, forwardRequest: opts.forwardRequest ?? null });
    // The main chats it passes see it go by, without a turn of their own.
    for (const main of passNotes) this.plugin.post.passNote(main, `${this.plugin.post.nameOf(from)} messaged ${toName} (message ${id}): ${threadGist(text, 200)}`);
    const target = this.plugin.post.target(to);
    if (target) {
      const toLink = `[[${target.bot.id}]]${target.session ? ` · ${target.session.name}` : ''}`;
      const turn = this.store.state.status === 'streaming' ? this.turnToken : -1;
      this.keepThreadNote(threadCallout({ dir: 'to', other: toLink, self: `[[${origin.id}]]`, request: text.trim(), answer: null, state: 'waiting', at: Date.now() }), turn);
    }
    return replyText({ id, to, state: 'delivered', text: '' }, toName);
  }

  /** track_promise (2.1.0): a promise this session makes, or keeps with its report. */
  private async trackPromise(p: { what: string; dueInMinutes: number | null; bot: string | null; session: string | null; keep: string | null }): Promise<string> {
    const registry = this.plugin.bots;
    const self = this.selfParty();
    if (!self) return 'Only a bot can make a promise here.';
    if (!p.what.trim()) return 'Say what you promise (or, with keep, your report).';
    if (p.keep) {
      const pl = registry.pledge(p.keep.trim());
      if (!pl || !sameParty(pl.by, self)) return `There is no promise "${p.keep}" of this session. Its open promises: ${registry.openPledgesBy(self).map((x) => `${x.id} "${threadGist(x.what, 60)}"`).join(', ') || 'none'}.`;
      if (pl.state !== 'open') return 'That promise is already closed.';
      if (pl.exchange) return `That promise is work handed to you: report it with message_bot (reply_to "${pl.exchange}", done: true), so it reaches who handed it over.`;
      await registry.closePledge(pl.id, 'kept', p.what.trim());
      await this.plugin.post.card({ kind: 'finished', thread: pl.id, to: pl.to ?? self, from: self, text: p.what.trim() });
      return `Promise ${pl.id} is kept; the person sees your report as a finished card.`;
    }
    let to: Party | null = null;
    if (p.bot) {
      const target = resolveTarget({ bot: p.bot, session: p.session }, registry.bots, registry.sessionData.nested);
      if (typeof target === 'string') return target;
      to = { bot: target.bot.id, session: target.session?.id ?? null };
    }
    const due = p.dueInMinutes !== null && Number.isFinite(p.dueInMinutes) && p.dueInMinutes > 0 ? Date.now() + p.dueInMinutes * 60000 : null;
    const pl = await registry.addPledge({ by: self, to, what: p.what.trim(), due, exchange: null });
    return `Promise ${pl.id} is recorded${due ? `, due in ${Math.round(p.dueInMinutes!)} min` : ''}. Keep it with track_promise (keep "${pl.id}", what: your report) when it is done.`;
  }

  /** A sent side thread for the note: with this turn when it is still running (under the person's message), else now. */
  private keepThreadNote(callout: string, turn: number): void {
    if (turn === this.turnToken && this.store.state.status === 'streaming') this.pendingThreadNotes.push(callout);
    else void this.noteExchange(callout);
  }

  /** Retry on a failed side thread (1.8.0-test.25): the same message to the same bot or session, under the same id.
   *  False when it cannot be sent again from here (the line goes back to failed). */
  private retryExchange(id: string): boolean {
    const e = this.plugin.bots.exchange(id);
    const from = this.selfParty();
    if (!e || !from || !this.bot || !sameParty(e.from, from)) return false;
    // Already on its way again (another tab retried it): its answer settles this line too.
    if (e.state === 'waiting') return true;
    if (!this.plugin.post.target(e.to)) return false;
    void this.plugin.post.retry(e);
    return true;
  }

  /** One line about a message between bots into this chat's conversation note (the main chat's or the nested session's). */
  private async noteExchange(line: string): Promise<void> {
    const bot = this.bot;
    if (!bot) return;
    const provider = this.engine === 'own-key' ? 'own-key' : this.provider;
    try {
      if (this.nested) await this.plugin.bots.appendNestedLine(bot, this.nested, line, provider);
      else await this.plugin.bots.appendBlock(bot, line, Date.now(), provider);
    } catch {
      // The exchange is still in the plugin's record and in both sessions.
    }
  }

  /** The live state of a bot's main chat or a nested session, for a "Handed to" line (1.8.0-test.18). */
  private partyState(p: Party): SessionState | null {
    const info = this.partyInfo(p);
    if (!info) return null;
    const key = info.party.session ? nestedKey(info.party.bot, info.party.session) : info.party.bot;
    return sessionStateOf(this.plugin.bots.activity.get(key));
  }

  /* THE TAB WEARS THE SESSION'S STATE (1.8.0-test.18): a thin ring while it works, a dot while it needs you, a × after
     an error or a stop; nothing when done. A class on Obsidian's own tab header, drawn by the stylesheet. */
  private paintTabState(): void {
    const header = (this.leaf as unknown as { tabHeaderEl?: HTMLElement }).tabHeaderEl;
    if (!header) return;
    const key = this.activityKey ?? this.botId;
    const state = key ? sessionStateOf(this.plugin.bots.activity.get(key)) : this.composer?.isStreaming ? 'working' : 'done';
    for (const s of ['working', 'needs-you', 'failed', 'stopped'] as const) header.toggleClass(`aic-tab-${s}`, state === s);
  }

  /** A bot or nested session by what a line knows of it (an id or a name): its name as the lines say it, its colour, its ids. */
  private partyInfo(p: Party): { name: string; color: string | null; party: Party } | null {
    const registry = this.plugin.bots;
    const hit = resolveTarget({ bot: p.bot, session: p.session }, registry.bots, registry.sessionData.nested);
    if (typeof hit === 'string') {
      // A bot hidden or gone since: its name as it was written.
      const bot = registry.byId(p.bot);
      return bot ? { name: p.session ? `${bot.name} · ${p.session}` : bot.name, color: bot.color ?? null, party: p } : null;
    }
    return { name: hit.session ? sessionLabel(hit.bot, hit.session) : hit.bot.name, color: hit.bot.color ?? null, party: { bot: hit.bot.id, session: hit.session?.id ?? null } };
  }

  private partyFace(wrap: HTMLElement, bot: string, size: number): StreamFace | null {
    const b = this.plugin.bots.byId(bot) ?? this.plugin.bots.bots.find((x) => x.name.toLowerCase() === bot.toLowerCase()) ?? null;
    return b ? botFaceIn(this.app, wrap, b, size, 'idle', true) : null;
  }

  /** The conversation between this chat and another bot or session, opened from a "Messaged" or "Message from" line. */
  /**
   * THE CARDS FOR THE PERSON (2.1.0): what bot-to-bot threads that began in this chat need from the person, or what
   * they should know, until they settle it. "Open the exchange" shows the two bots' whole conversation.
   */
  private paintCards(): void {
    const self = this.selfParty();
    if (!self || !this.stream) return;
    const registry = this.plugin.bots;
    const cards = registry.cardsFor(self).map((c) => {
      const root = registry.threadRoot(c.thread);
      const other = !sameParty(c.from, self) ? c.from : root && !sameParty(root.to, self) ? root.to : (c.held?.to ?? c.from);
      const ask = cardAsk(c.text);
      return {
        id: c.id, draft: c.draft, kind: c.kind, from: c.from, text: ask.question ? ask.text : c.text, title: personCardTitle(c.kind, this.plugin.post.nameOf(c.from)), other,
        kindWord: cardKindWord(c.kind, c.text), question: c.kind === 'for-you' && ask.question, options: ask.options,
        fromName: this.plugin.post.nameOf(c.from), also: (c.alsoFrom ?? []).map((p) => this.plugin.post.nameOf(p)),
        // Waiting since before this chat was opened: drawn late (the bots load after the chat), never counted as new.
        old: c.at < (this.follow?.since ?? 0),
      };
    });
    this.stream.paintCards(cards);
    this.stream.paintJobs(this.plugin.post, registry.exchangeData.exchanges.filter((e) => sameParty(e.from, self)));
  }

  private openTalk(other: Party, focusId: string | null, from: HTMLElement | null): void {
    const self = this.selfParty();
    if (!self || !this.talkView) return;
    this.talkView.open(self, other, focusId, from);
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
      const store = this.plugin.connectors;
      const bot = this.bot;
      /* PER BOT (1.8.0-test.13, ICOR-38): a bot's chat adds the connector for that bot, named for it ("Linear · Forge"),
         so the same service can be added once per bot with its own key. A chat without a bot adds one for every bot. */
      const service = spec.name.trim();
      const name = bot ? perBotName(service, bot.name) : service;
      const before = store.get(name);
      const connector: Connector = {
        name,
        kind: spec.kind,
        ...(spec.kind === 'http' ? { url: (spec.url ?? '').trim() } : { command: (spec.command ?? '').trim(), args: spec.args ?? [] }),
        key: { place: spec.keyPlace, ...(spec.keyName ? { name: spec.keyName.trim() } : {}) },
        ...(spec.hint ? { hint: spec.hint.trim() } : {}),
        addedAt: Date.now(),
        ...(name !== service ? { service } : {}),
        ...(this.botId ? { owner: this.botId } : {}),
        // Asked again for a connector it has: who may use it stays as the person set it.
        bots: before ? connectorBots(before) : this.botId ? [this.botId] : 'all',
        keyStore: before ? keyStoreOf(before) : 'obsidian',
      };
      const problem = connectorProblem(connector, store.all.filter((c) => c.name !== connector.name).map((c) => c.name));
      if (problem) {
        resolve(`The connector cannot be added: ${problem}`);
        return;
      }
      const plainBox = (): void => {
      const card = this.stream?.block('aic-keybox') ?? this.contentEl.createDiv({ cls: 'aic-keybox' });
      const head = card.createDiv({ cls: 'aic-keybox__head' });
      const icon = head.createSpan({ cls: 'aic-keybox__icon' });
      // Its bundled mark, else its first letter: nothing is downloaded (1.8.0-test.15, ICOR-15).
      paintAppLogo(icon, appName(service), logoKeyFor(service));
      head.createSpan({ cls: 'aic-keybox__title', text: `Connect ${connector.name}` });
      card.createDiv({ cls: 'aic-keybox__where', text: connectorWhere(connector) });
      const needsKey = connector.key.place !== 'none';
      let input: HTMLInputElement | null = null;
      let keyStore: KeyStore = keyStoreOf(connector);
      if (needsKey) {
        if (connector.hint) card.createDiv({ cls: 'aic-keybox__hint', text: connector.hint });
        input = card.createEl('input', { cls: 'aic-keybox__input', attr: { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'Paste the key here', 'aria-label': `Key for ${connector.name}` } });
        /* WHERE THE KEY IS KEPT (1.8.0-test.13, ICOR-34): Obsidian's keychain (the default), the Mac Keychain under its
           name, or both; the note under it says the trade-off. */
        const keep = card.createDiv({ cls: 'aic-keybox__keep' });
        keep.createSpan({ cls: 'aic-keybox__keep-label', text: 'Keep the key in' });
        const select = keep.createEl('select', { cls: 'dropdown aic-keybox__keep-select', attr: { 'aria-label': `Where to keep the key for ${connector.name}` } });
        for (const [value, label] of KEY_STORE_CHOICES) {
          const option = select.createEl('option', { text: label, attr: { value } });
          if (value !== 'obsidian' && !store.mac.available) option.disabled = true;
        }
        select.value = keyStore;
        const note = card.createDiv({ cls: 'aic-keybox__note' });
        const paintNote = (): void => note.setText(keyStoreNote(keyStore, connector.name, store.mac.available));
        paintNote();
        select.addEventListener('change', () => {
          keyStore = select.value === 'mac' || select.value === 'both' ? select.value : 'obsidian';
          paintNote();
        });
      } else {
        card.createDiv({ cls: 'aic-keybox__note', text: 'It needs no key.' });
      }
      const row = card.createDiv({ cls: 'aic-keybox__row' });
      const save = row.createEl('button', { cls: 'ik-btn ik-btn--sm', text: needsKey ? 'Save key and connect' : 'Connect' });
      // Its key makes it the primary action, not a colour (INKLINER, 1.4.0).
      save.createSpan({ cls: 'ik-key', text: '↵', attr: { 'aria-hidden': 'true' } });
      input?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && !ev.isComposing) {
          ev.preventDefault();
          save.click();
        }
      });
      const cancel = row.createEl('button', { cls: 'ik-btn ik-btn--sm', text: 'Not now' });
      const status = card.createDiv({ cls: 'aic-keybox__status' });
      const finish = (text: string, answer: string) => {
        if (input) input.value = '';
        input?.remove();
        card.querySelector('.aic-keybox__keep')?.remove();
        row.remove();
        status.setText(text);
        card.addClass('is-done');
        resolve(answer);
      };
      cancel.addEventListener('click', () => finish('Not connected.', `The person chose not to connect ${connector.name} now.`));
      save.addEventListener('click', () => void (async () => {
        const key = input?.value ?? '';
        const saved: Connector = { ...connector, keyStore };
        const problem = await store.add(saved, key);
        if (problem) {
          status.setText(problem);
          return;
        }
        const who = whoCanUse(saved, this.plugin.bots.bots);
        const server = store.serverNameFor(this.botId, saved.name);
        const base = { name: saved.name, server, tools: [] as string[], where: keyWhere(saved, macKeychainName), who: `${who} it` };
        let pickup: ConnectorPickup;
        // Claude Code takes it into this chat at once; another engine from its next chat.
        if (!this.session?.setConnectors) {
          pickup = { ...base, state: 'later' };
          finish(`Saved. ${who} it from the next chat.`, pickupAnswer(pickup));
        } else {
          const failed = await this.session.setConnectors(store.serversFor(this.botId));
          const stand = failed ? null : ((await this.session.connectorStatus?.(server)) ?? null);
          const reason = failed ?? (stand && stand.status !== 'connected' ? stand.error ?? `it says "${stand.status}"` : null);
          pickup = reason ? { ...base, state: 'failed', reason } : { ...base, state: 'connected', tools: stand?.tools ?? [] };
          finish(reason ? `Saved. It did not connect yet: ${reason}` : `Connected. ${who} ${saved.name} now.`, pickupAnswer(pickup));
        }
        /* THE BOT CARRIES ON (ICOR-2): while its add_connector call still waits, the answer above reaches it. When that
           call is over (its turn ended, or it ran out of time while the person found the key), the chat tells it. */
        if (!this.isBusy) void this.submit(pickupText(pickup), [], { relayed: true });
      })());
      input?.focus();
      this.scrollToBottom();
      };
      /* A SERVER THAT ASKS FOR A SIGN-IN IS SIGNED IN, NOT SAVED AS PLAIN (2.0.2). Feedback (8 Dec 2026): a bot added
         Slack's MCP server with no key; it was saved as a plain connector, Claude Code then tried a registration of its
         own ("does not support dynamic client registration") and failed with no browser. Now an online server without a
         key is asked first: one that answers 401 with OAuth metadata gets the plugin's own sign-in, or the "Needs an app
         of your own" card when it lets only registered apps sign in. */
      if (connector.kind === 'http' && connector.key.place === 'none') {
        void this.plugin.serverAccess(connector.url ?? '', appName(service)).then(
          (access) => {
            if (access.kind === 'sign-in') this.signInBox(connector, service, access, resolve);
            else plainBox();
          },
          () => {
            plainBox();
          },
        );
        return;
      }
      plainBox();
    });
  }

  /**
   * The chat's box for a server that asks for a sign-in (2.0.2): Sign in opens the browser through the plugin's own
   * flow, or the "Needs an app of your own" card takes the person's app first. The connector is the bot's like any
   * other ("Slack · Forge"); its tokens and the app's Client ID stay in Obsidian's keychain. When the person has a step
   * to take first, the bot hears so at once; once it is connected, the chat tells it (THE BOT CARRIES ON).
   */
  private signInBox(connector: Connector, service: string, access: Extract<ServerAccess, { kind: 'sign-in' }>, resolve: (answer: string) => void): void {
    const store = this.plugin.connectors;
    const label = appName(service);
    const url = connector.url ?? '';
    const saved: Connector = { ...connector, auth: 'oauth', key: { place: 'bearer' } };
    let answered = false;
    const answer = (text: string): void => {
      if (answered) return;
      answered = true;
      resolve(text);
    };
    const card = this.stream?.block('aic-keybox') ?? this.contentEl.createDiv({ cls: 'aic-keybox' });
    const head = card.createDiv({ cls: 'aic-keybox__head' });
    paintAppLogo(head.createSpan({ cls: 'aic-keybox__icon' }), label, logoKeyFor(service));
    head.createSpan({ cls: 'aic-keybox__title', text: `Connect ${connector.name}` });
    card.createDiv({ cls: 'aic-keybox__where', text: connectorWhere(connector) });
    const body = card.createDiv({ cls: 'aic-keybox__body' });
    const status = card.createDiv({ cls: 'aic-keybox__status' });
    const connected = async (): Promise<void> => {
      const who = whoCanUse(saved, this.plugin.bots.bots);
      const server = store.serverNameFor(this.botId, saved.name);
      const base = { name: saved.name, server, tools: [] as string[], where: `Its sign-in is kept in Obsidian's keychain.`, who: `${who} it` };
      let pickup: ConnectorPickup;
      if (!this.session?.setConnectors) {
        pickup = { ...base, state: 'later' };
        status.setText(`Signed in. ${who} it from the next chat.`);
      } else {
        // The plugin handed it to every running chat as it was saved; this one asks how it stands.
        const stand = (await this.session.connectorStatus?.(server)) ?? null;
        const reason = stand && stand.status !== 'connected' ? stand.error ?? `it says "${stand.status}"` : null;
        pickup = reason ? { ...base, state: 'failed', reason } : { ...base, state: 'connected', tools: stand?.tools ?? [] };
        status.setText(reason ? `Signed in. It did not connect yet: ${reason}` : `Connected. ${who} ${saved.name} now.`);
      }
      body.empty();
      card.addClass('is-done');
      answer(pickupAnswer(pickup));
      if (!this.isBusy) void this.submit(pickupText(pickup), [], { relayed: true });
      this.scrollToBottom();
    };
    const ownApp = (need: RegisteredAppNeed): void => {
      body.empty();
      status.setText('');
      renderRegisterAppCard(body, need, {
        openUrl: (address) => this.plugin.openInBrowser(address),
        signIn: async (client, say) => {
          const result = await this.plugin.connectApp(label, url, signInSteps(say, body, () => this.plugin.lastSignInUrl), { client: { ...client, redirect_uri: need.redirectUri }, connector: saved });
          if (result && typeof result === 'object') return 'The app was not taken. Check the Client ID and try again.';
          return result;
        },
        onConnected: () => void connected(),
      });
      answer(`${label} needs the person to create ${need.slack ? 'a Slack app' : `an app of their own with ${label}`} first: it lets only registered apps sign in (no dynamic client registration), so it was not saved as a plain connector. A card is shown in the chat: ${need.slack ? 'one button makes the Slack app from a prefilled manifest' : `it shows the redirect URL to register there (${need.redirectUri})`}; they paste its Client ID and sign in in the browser. Tell them so in one line and end your turn; when they have signed in, the chat tells you.`);
      this.scrollToBottom();
    };
    if (access.need) {
      ownApp(access.need);
      return;
    }
    body.createDiv({ cls: 'aic-keybox__note', text: `${label} asks you to sign in. Your browser opens; the sign-in is kept in Obsidian's keychain, never in a note.` });
    const row = body.createDiv({ cls: 'aic-keybox__row' });
    const go = row.createEl('button', { cls: 'ik-btn ik-btn--sm', text: 'Sign in' });
    go.createSpan({ cls: 'ik-key', text: '↵', attr: { 'aria-hidden': 'true' } });
    const cancel = row.createEl('button', { cls: 'ik-btn ik-btn--sm', text: 'Not now' });
    cancel.addEventListener('click', () => {
      body.empty();
      status.setText('Not connected.');
      card.addClass('is-done');
      answer(`The person chose not to sign in to ${connector.name} now.`);
    });
    let busy = false;
    go.addEventListener('click', () => void (async () => {
      if (busy) return;
      busy = true;
      try {
        // 2.2.1: the sign-in opens in the default browser; "Copy link" beside it, for another browser.
        const result = await this.plugin.connectApp(label, url, signInSteps((t) => status.setText(t), status, () => this.plugin.lastSignInUrl), { connector: saved });
        if (result && typeof result === 'object') ownApp(result);
        else if (result) status.setText(result);
        else await connected();
      } finally {
        busy = false;
      }
    })());
    go.focus();
    this.scrollToBottom();
  }

  /**
   * A KEY BOX IN THE CHAT (1.8.0-test.34, ICOR-81), the key counterpart of the connector's. A bot asked for an API key
   * its scripts need: the card names the key and its variable, and has a password field the person pastes it into.
   * Save keeps it in Obsidian's keychain for this bot (a chat without a bot: for every bot); the bot gets back only
   * whether it was saved, never the key, and the field is emptied right away. A key reaches a chat's process only when
   * it starts, so the chat starts its session again (the conversation kept) once the turn is over, and tells the bot.
   */
  private askForKey(spec: KeyRequest): Promise<string> {
    return new Promise((resolve) => {
      const store = this.plugin.keys;
      const name = (spec.name ?? '').trim();
      const env = (spec.env ?? '').trim() || envNameFor(name);
      const before = store.get(name);
      const others = store.all.filter((k) => k !== before);
      const problem = keyProblem({ name, env, secretId: before?.secretId ?? keySecretId(name) }, others) ?? envNameProblem(env);
      if (problem) {
        resolve(`The key cannot be added: ${problem}`);
        return;
      }
      if (!store.canKeepKeys) {
        resolve('The key cannot be added: this Obsidian has no keychain to keep it in (Obsidian 1.11.4 or newer has one). Tell the person.');
        return;
      }
      const card = this.stream?.block('aic-keybox') ?? this.contentEl.createDiv({ cls: 'aic-keybox' });
      const head = card.createDiv({ cls: 'aic-keybox__head' });
      setIcon(head.createSpan({ cls: 'aic-keybox__icon' }), 'key-round');
      head.createSpan({ cls: 'aic-keybox__title', text: `The ${name} key` });
      card.createDiv({ cls: 'aic-keybox__where', text: `$${env}` });
      const hint = (spec.hint ?? '').trim();
      if (hint) card.createDiv({ cls: 'aic-keybox__hint', text: hint });
      const input = card.createEl('input', { cls: 'aic-keybox__input', attr: { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'Paste the key here', 'aria-label': `The ${name} key` } });
      // A chat without a bot gives it to no bot: the person chooses in Settings → Keys (security review, 1.8.0-test.34).
      const owner = this.bot && this.botId ? this.bot.name : null;
      const who = before ? 'Who may use it stays as you set it' : owner ? `Only ${owner} may use it` : 'No bot may use it until you choose one in Settings → Keys';
      const codexWord = this.provider === 'codex' && !before?.codex ? ' Codex chats get it only when you turn that on in Settings → Keys: there the AI can see what a command prints.' : '';
      card.createDiv({ cls: 'aic-keybox__note', text: `Kept in Obsidian's keychain on this device, never in a note. ${who}.${codexWord}` });
      const row = card.createDiv({ cls: 'aic-keybox__row' });
      const save = row.createEl('button', { cls: 'ik-btn ik-btn--sm', text: 'Save key' });
      save.createSpan({ cls: 'ik-key', text: '↵', attr: { 'aria-hidden': 'true' } });
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && !ev.isComposing) {
          ev.preventDefault();
          save.click();
        }
      });
      const cancel = row.createEl('button', { cls: 'ik-btn ik-btn--sm', text: 'Not now' });
      const status = card.createDiv({ cls: 'aic-keybox__status' });
      const finish = (text: string, answer: string) => {
        input.value = '';
        input.remove();
        row.remove();
        status.setText(text);
        card.addClass('is-done');
        resolve(answer);
      };
      cancel.addEventListener('click', () => finish('Not saved.', `The person chose not to add the ${name} key now.`));
      save.addEventListener('click', () => void (async () => {
        const value = input.value;
        input.value = '';
        const failed = await store.add({ name, env, ...(hint ? { hint } : {}), bots: before ? store.botsOf(name) : this.botId ? [this.botId] : [], ...(this.botId ? { owner: this.botId } : {}) }, value);
        if (failed) {
          status.setText(failed);
          return;
        }
        // Only when this chat will really have it: a key this chat's bot may use, on this app.
        if (!(env in store.envFor(this.botId, this.provider))) {
          finish(`Saved. ${who}.`, `The person saved the ${name} key, but this chat does not get it (${owner ? 'Codex chats get a key only when the person turns that on' : 'no bot may use it until the person chooses one'}). Tell the person, and do not ask for it again.`);
          return;
        }
        this.keyPickup = { name, env };
        finish(`Saved as $${env}. ${who}.`, `The person saved the ${name} key. It is set as $${env} once this chat's session starts again, which the chat does when your turn ends; it then tells you. End your turn now and carry on after that message. You never see the key: use it only as $${env}.`);
        // The turn already over (the bot's call timed out while the person found the key): start again at once.
        if (!this.isBusy) this.applyKeys();
      })());
      input.focus();
      this.scrollToBottom();
    });
  }

  /** A key was added, changed or taken from a bot (ICOR-81): a running session takes it when it is idle. */
  refreshKeys(): void {
    if (!this.session) return;
    if (envSignature(this.plugin.keys.envFor(this.botId, this.provider)) === this.keySignature && !this.keyPickup) return;
    if (!this.isBusy) this.applyKeys();
  }

  /** The session starts again with the keys it should have (the conversation kept), and a bot that asked for one is told. */
  private applyKeys(): void {
    const pickup = this.keyPickup;
    const changed = envSignature(this.plugin.keys.envFor(this.botId, this.provider)) !== this.keySignature;
    if (!changed && !pickup) return;
    this.keyPickup = null;
    const id = this.store.state.sessionId;
    if (changed && this.session && id) {
      this.session.dispose();
      this.session = null;
      this.resumeSessionId = id;
    }
    if (pickup) void this.submit(keyPickupText(pickup.name, pickup.env), [], { relayed: true });
  }

  /* ------------------------------------------------- the phone window */

  /** On the phone, with a paired computer: this bot's chat follows the computer's from now on. */
  private startMirror(): void {
    if (Platform.isDesktopApp || this.mirror || !this.botId) return;
    const client = this.plugin.phoneClient;
    if (!client?.host()) return;
    this.mirror = new PhoneMirror(client, this.botId, {
      reset: () => {
        this.resetConversation();
        // The pane starts over as an empty chat does, with the bot's face, until the computer's events draw over it.
        this.stream?.renderEmptyState();
        this.renderBotIntro();
        this.paintStarters();
      },
      apply: (event) => this.store.apply(event as ChatEvent),
      linkChanged: (live, detail) => {
        if (live === this.mirrorLive && detail === this.mirrorDetail) return;
        this.mirrorLive = live;
        this.mirrorDetail = detail;
        this.refreshEngineStatus();
      },
    });
    this.registerDomEvent(document, 'visibilitychange', () => {
      if (document.visibilityState === 'visible') this.mirror?.poke();
    });
    // The computer chooses the runtime, mode, model and effort: the phone shows none of those pickers, nor the computer's usage readout.
    this.composer?.setRuntimeControlsHidden(true);
    this.contentEl.addClass('aic-is-mirror');
    this.refreshEngineStatus();
    this.mirror.begin();
  }

  /** The phone was paired or unpaired: follow the computer now, or stop following it. */
  phoneLinkChanged(): void {
    this.mirror?.dispose();
    this.mirror = null;
    this.mirrorLive = false;
    this.mirrorDetail = null;
    this.composer?.setRuntimeControlsHidden(this.engine === 'own-key');
    this.contentEl.removeClass('aic-is-mirror');
    this.startMirror();
    this.refreshEngineStatus();
  }

  private mirrorLine(): string {
    const client = this.plugin.phoneClient;
    const name = client?.host()?.name ?? 'your computer';
    if (this.mirrorLive) {
      const via = client?.via === 'tailscale' ? 'through Tailscale' : 'on your home network';
      return `${name} runs this bot on your own plan. Live ${via}.`;
    }
    return this.mirrorDetail ? `Connecting to ${name}: ${this.mirrorDetail}` : `Connecting to ${name}…`;
  }

  /** What a pane on the phone does with an event from the computer: draw it, nothing else. */
  private onMirrorEvent(event: ChatEvent): void {
    if (event.kind === 'text-final' && event.stream === null) event.text = stripGoalLine(event.text);
    this.events.push(event);
    this.routeSubagent(event);
    if (event.kind === 'text-final' && event.stream === null && isShownReply(event.text)) {
      this.transcript.push({ role: 'assistant', text: event.text, index: this.indexForBlock(event.blockId), at: Date.now() });
    }
    if (event.stream === null) this.stream?.apply(event);
    if (event.kind === 'user-turn') {
      this.mirrorSentAt = null;
      this.composer?.setStreaming(true);
      this.startTicking();
    }
    if (event.kind === 'turn-end' || event.kind === 'aborted' || event.kind === 'error') {
      this.composer?.setStreaming(false);
      this.stopTicking();
    }
    if (event.kind === 'session' && event.model) this.composer?.setModel(event.model);
    this.statusline?.render(this.store.state);
    // A new turn follows only while you are at the bottom (2.3.1, ICOR-86): a bot's message, a held follow-up or a
    // goal's next step never pulls you down from what you read. Your own message took you down when you sent it.
    this.scrollToBottom();
  }

  /** The phone's send: to the computer, whose chat answers and comes back through the mirror. */
  private async submitToComputer(text: string, attachments: Attachment[]): Promise<void> {
    const mirror = this.mirror;
    if (!mirror) return;
    this.refreshContext();
    const context = this.plugin.settings.contextAwareness && this.contextPinned ? this.context : null;
    const images: TurnPicture[] = modelPictures(attachments);
    const video = videoExtras(attachments);
    images.push(...video.images);
    if (video.note) text = `${text}\n\n${video.note}`;
    this.composer?.setStreaming(true);
    const sentAt = Date.now();
    this.mirrorSentAt = sentAt;
    try {
      await mirror.send(text, images, context);
      mirror.poke();
      /* The computer took the message; its turn comes back as events. If none
         arrives, the box must not stay on Queue for good: it frees itself and
         says so, and the message stays in the computer's chat. */
      window.setTimeout(() => {
        if (this.mirrorSentAt !== sentAt || this.mirror !== mirror) return;
        this.mirrorSentAt = null;
        this.composer?.setStreaming(false);
        new Notice('Your computer took the message, but no answer has come back to this phone yet. It is in the chat on your computer.');
      }, 45_000);
    } catch (error) {
      this.mirrorSentAt = null;
      this.composer?.setStreaming(false);
      this.draft(text);
      new Notice(`Not sent: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The phone's open note, only when that note is in this vault too. */
  private phoneContext(raw: NoteContext | null): NoteContext | null {
    if (!raw || typeof raw.path !== 'string') return null;
    const file = this.app.vault.getAbstractFileByPath(normalizePath(raw.path));
    if (!(file instanceof TFile)) return null;
    return {
      path: file.path,
      basename: file.basename,
      selection: typeof raw.selection === 'string' ? raw.selection.slice(0, 20_000) : null,
      fromLine: typeof raw.fromLine === 'number' ? raw.fromLine : null,
      toLine: typeof raw.toLine === 'number' ? raw.toLine : null,
      ...(raw.kind === 'canvas' ? { kind: 'canvas' as const } : {}),
    };
  }

  /* The computer's side, called by the phone window's hub (`phone/mirror.ts`). */

  mirrorPage(gen: string, after: number): EventPage {
    const from = gen === this.mirrorGen ? Math.max(0, Math.min(after, this.events.length)) : 0;
    return { gen: this.mirrorGen, next: this.events.length, events: this.events.slice(from), streaming: this.store.state.status === 'streaming' };
  }

  onMirrorChange(fn: () => void): () => void {
    this.mirrorListeners.add(fn);
    return () => this.mirrorListeners.delete(fn);
  }

  sendFromPhone(text: string, images: TurnPicture[], context: unknown): void {
    if (!text.trim() && !images.length) return;
    const attachments: Attachment[] = images.map((i, n) => ({ id: `phone-${Date.now()}-${n}`, name: i.name, mediaType: i.mediaType, data: i.data, previewUrl: `data:${i.mediaType};base64,${i.data}` }));
    this.scrollToEnd();
    void this.submit(text, attachments, { phone: { context: (context as NoteContext | null) ?? null } });
  }

  approveFromPhone(toolUseId: string, choice: string): void {
    if (choice !== 'deny' && choice !== 'allow-once' && choice !== 'allow-always') return;
    this.session?.answerApproval(toolUseId, choice);
  }

  answerFromPhone(toolUseId: string, answer: unknown): void {
    const a = answer as { answers?: unknown } | null;
    if (!a || typeof a.answers !== 'object' || a.answers === null) return;
    this.session?.answerQuestion?.(toolUseId, answer as { answers: Record<string, string> });
  }

  /** A message handed over from another chat, or from another plugin (`via` names it): sent here, answered back. */
  relay(text: string, via?: string): Promise<string> {
    // A message from another bot (1.8.0-test.10): a side thread of its own.
    if (this.closing) return Promise.reject(new Error('Chat closed'));
    const delivered = parseDelivered(text);
    const fromBot = delivered !== null;
    /* A SIDE THREAD NEVER JOINS A RUNNING TURN (1.8.0-test.25, ICOR-74): the app would read it in the middle of the
       person's turn and mix it into their answer. It waits until this chat is idle, and behind every message the
       person queued here (2.1.0), then runs as a turn of its own. */
    if (fromBot && (this.preparing || this.answeringBot > 0 || this.isBusy || this.composer?.isStreaming === true || this.heldPerson.length > 0)) {
      return new Promise((resolve, reject) => {
        this.heldTurns.push(() => {
          this.relay(text, via).then(resolve, reject);
        });
      });
    }
    if (delivered) {
      this.answeringBot += 1;
      this.answering.push(delivered);
    }
    // The person's next message is told this exchange was a side thread between bots, even one still being answered.
    if (delivered) this.sideThreads.push(delivered.fromSessionName ? `${delivered.fromName} (${delivered.fromSessionName})` : delivered.fromName);
    return new Promise((resolve, reject) => {
      const done = (): void => {
        if (!delivered) return;
        this.answeringBot = Math.max(0, this.answeringBot - 1);
        const at = this.answering.indexOf(delivered);
        if (at >= 0) this.answering.splice(at, 1);
      };
      this.relayWaiters.push({
        before: this.transcript.length,
        resolve: (answer) => {
          done();
          resolve(answer);
        },
        reject: (error) => {
          done();
          reject(error);
        },
      });
      this.nextTurnVia = via ?? null;
      void this.submit(text, [], { relayed: true });
    });
  }

  /** Who hands over the next message (api.relay); taken by the turn it labels. */
  private nextTurnVia: string | null = null;

  private takeVia(): { via?: string } {
    const via = this.nextTurnVia;
    this.nextTurnVia = null;
    return via ? { via } : {};
  }

  /* A handed-over message opens this tab in the background, so an OK or a
     question asked here was never seen and the asking chat waited forever.
     While a relay waits, the tab comes forward to ask. */
  private showRelayAsk(): void {
    if (!this.relayWaiters.length) return;
    void this.app.workspace.revealLeaf(this.leaf);
    new Notice(`${this.bot?.name ?? 'A bot'} needs your answer in its chat.`);
  }

  /** The handed-over message failed here: the asking chat hears why instead of waiting forever. */
  private relayFailed(reason: string): void {
    const w = this.relayWaiters.shift();
    if (!w) return;
    w.reject(new Error(reason));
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
  /** One call after a refused voice runs on the default voice (2.0.8). */
  private voiceFallbackOnce = false;
  private voiceRetried = false;

  /* A VOICE ELEVENLABS REFUSES (2.0.8, Tom's call on 9 Dec 2026): a Voice Library voice with live moderation on. The
     call starts again at once with a voice calls may use, and a calm notice names the bot and where to pick another.
     The default itself is picked again first when it was the refused one. Once per call, so it never loops. */
  private voiceRefused(botName: string, refusedId: string): boolean {
    if (this.voiceRetried) { this.voiceRetried = false; return false; }
    const voice = this.plugin.voice;
    this.voiceRetried = true;
    void (async () => {
      if (voice.state.defaultVoiceId === refusedId) {
        voice.state.defaultVoiceId = '';
        await voice.refreshVoices().catch(() => undefined);
      }
      if (!voice.state.defaultVoiceId || voice.state.defaultVoiceId === refusedId) {
        this.voiceRetried = false;
        new Notice(`ElevenLabs does not let calls use this voice (live moderation), and no other voice was found. Pick a voice for ${botName} in its settings, then call again.`);
        return;
      }
      new Notice(`ElevenLabs does not let calls use ${botName}'s voice (its owner turned on live moderation). This call uses ${voice.state.defaultVoiceName || 'another voice'}; pick a voice for ${botName} in its settings.`, 9000);
      this.voiceFallbackOnce = true;
      window.setTimeout(() => void this.toggleCall(), 300);
    })();
    return true;
  }

  async toggleCall(): Promise<void> {
    // A call the person starts (not the one retry after a refused voice) may retry once again.
    if (!this.voiceFallbackOnce) this.voiceRetried = false;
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
    const fallback = { id: voice.state.defaultVoiceId, name: voice.state.defaultVoiceName, speed: 1, language: 'auto' };
    // 2.0.8: after ElevenLabs refused the bot's own voice, this call goes on with the default voice once.
    const botVoice = this.voiceFallbackOnce ? { ...fallback, speed: bot.voice?.speed ?? 1, language: bot.voice?.language ?? 'auto' } : (bot.voice ?? fallback);
    this.voiceFallbackOnce = false;
    const call = new VoiceCall(url, { botName: bot.name, botLine: bot.description, voice: botVoice, firstMessage: `Hi, it's ${bot.name}.` }, {
      phase: (phase) => this.paintCallPhase(phase),
      line: (line) => this.paintCallLine(line),
      draft: (who, text) => this.paintCallDraft(who, text),
      changed: (line) => this.paintCallLine(line),
      askBot: (request) => this.askFromCall(request),
      error: (message) => new Notice(message),
      ended: (lines, startedAt, endedAt) => void this.callEnded(lines, startedAt, endedAt),
      voiceRefused: () => this.voiceRefused(bot.name, botVoice.id),
      microphoneHelp: () => microphoneHelp(Platform.isMacOS ? 'mac' : Platform.isWin ? 'win' : 'other'),
    });
    this.call = call;
    this.plugin.bots.setOnCall(bot.id, true);
    this.renderCallBar();
    if (this.plugin.settings.callIsland && Platform.isDesktopApp) {
      const state = voice.state;
      this.islandIds = new WeakMap();
      this.island = CallIsland.open({
        botName: bot.name,
        faceSvg: faceIconSvg(bot.name, bot.face, bot.color, bot.eyes, bot.lead),
        colour: botColour(bot.name, bot.color, botShape(bot.name, bot.face, bot.lead), bot.lead),
        place: state.islandPlace,
        transcriptOpen: state.islandTranscript,
        voices: state.voices.map((v) => ({ id: v.id, name: v.traits ? `${v.name} · ${v.traits}` : v.name })),
        voiceId: botVoice.id,
        speed: clampSpeed(botVoice.speed),
        onMute: () => this.toggleCallMute(),
        onHangUp: () => this.call?.hangUp(),
        onVoice: (id) => void this.changeCallVoice({ id }),
        onSpeed: (speed) => void this.changeCallVoice({ speed }),
        onPlace: (place) => {
          state.islandPlace = place;
          void voice.save().catch(() => undefined);
        },
        onTranscript: (open) => {
          state.islandTranscript = open;
          void voice.save().catch(() => undefined);
        },
      });
      this.island?.voiceState(botVoice.id, clampSpeed(botVoice.speed), `Saved to ${bot.name}'s voice; it changes in this call.`);
    }
    this.paintCallButton();
    await call.connect();
  }

  /**
   * A NEW VOICE OR SPEED FROM THE ISLAND (2.0.6). Saved to the bot's voice on
   * its note (`voice_id`, `voice`, `voice_speed`, as its settings page does),
   * then the call switches to it at once: a fresh address for the call, and
   * the call moves over when the voice has finished its sentence. When no
   * address can be had, the choice is kept for the next call and the island
   * says so.
   */
  private async changeCallVoice(change: { id?: string; speed?: number }): Promise<void> {
    const bot = this.bot;
    const call = this.call;
    const voice = this.plugin.voice;
    if (!bot || !call) return;
    const now = call.voice;
    const id = change.id ?? now.id;
    const next: BotVoice = { id, name: voice.voiceName(id), speed: clampSpeed(change.speed ?? now.speed), language: now.language };
    if (next.id === now.id && next.speed === now.speed) return;
    this.island?.voiceState(next.id, next.speed, 'Switching voice…');
    try {
      await this.plugin.bots.update(bot, voiceFields(next));
    } catch (error) {
      new Notice(`Could not save the voice: ${error instanceof Error ? error.message : String(error)}`);
    }
    let url: string;
    try {
      url = await voice.signedUrl();
    } catch {
      this.island?.voiceState(next.id, next.speed, 'Saved. It changes from the next call.');
      return;
    }
    if (this.call !== call) return;
    call.switchVoice(next, url);
    this.island?.voiceState(next.id, next.speed, `Saved to ${bot.name}'s voice; it changes in this call.`);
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
       live transcript, both sides, each line as it is spoken (0.36.0, feedback:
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
    const words: Record<CallPhase, string> = { connecting: 'Connecting…', listening: 'Listening', thinking: 'Working on it', speaking: 'Speaking', switching: 'Switching voice…', ended: 'Call ended' };
    const time = bar.getAttr('data-time');
    bar.querySelector('.aic-call-bar__status')?.setText(time ? `${words[this.callPhase]} · ${time}` : words[this.callPhase]);
    this.island?.phase(this.callPhase, time ?? '', this.call?.isMuted ?? false);
    const face: Record<CallPhase, FaceState> = { connecting: 'rest', listening: 'idle', thinking: 'think', speaking: 'work', switching: 'think', ended: 'rest' };
    this.callFace?.setState(face[this.callPhase]);
  }

  /** Each line of the transcript and its row, so a corrected line repaints where it is. */
  private callLines = new WeakMap<CallLine, HTMLElement>();

  /** A final line: its own row (the draft of that side goes), or, when it was corrected, its row repainted. */
  private paintCallLine(line: CallLine): void {
    // The island's transcript gets the same lines, from the same events (2.0.6).
    if (this.island) {
      let id = this.islandIds.get(line);
      if (!id) {
        id = `l${++this.islandSeq}`;
        this.islandIds.set(line, id);
        this.island.drop(`d-${line.who}`);
      }
      this.island.line(id, line.who, line.text, false);
    }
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
    if (text === null) this.island?.drop(`d-${who}`);
    else this.island?.line(`d-${who}`, who, text, true);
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
    // The tab's header shows the bot whether or not the stream has its empty state to draw; the goal sits on top.
    if (bot) this.paintTabHead();
    this.paintGoal();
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
      /* THE RUNTIME CHECK, HERE (1.8.0-test.27, ICOR-77): what the New bot dialog said up front is said in the chat's
         empty state, only while Claude Code is not known to be there. Not found at all is the setup card's to say. */
      if (Platform.isDesktopApp && this.provider === 'claude' && this.engine !== 'own-key' && !this.setupStage()) {
        const status = this.plugin.claudeStatus();
        if (status.found !== true) {
          const check = head.createDiv({ cls: 'aic-bot-head__check' });
          setIcon(check.createSpan({ cls: 'aic-bot-head__check-icon' }), 'loader');
          check.createSpan({ text: status.line });
        }
      }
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
    (this as unknown as { titleEl?: HTMLElement }).titleEl?.setText(this.getDisplayText());
    this.paintTabHead();
  }

  /* THE BOX'S DRAFT GOES WITH ITS SESSION (2.0.6-comments): its words and its quote rows, with their replies, are
     kept by the plugin when this view ends (its tab shows another session, or closes), and given back when a view
     opens on the same session. A tab in the background keeps its box as it is. */
  private get draftKey(): string | null {
    return this.heldBotId ?? this.hostKey;
  }

  private restoreQueue(): void {
    if (this.draftKey && !this.contentEl.querySelector('.aic-pending')) {
      for (const entry of new Outbox<PendingInput>(this.app, this.draftKey).read()) {
        this.queueRow(entry.text, entry.payload.files, entry.payload.opts, true, undefined, undefined, entry);
      }
    }
  }

  private keepDraft(): void {
    const key = this.draftKey;
    const d = this.composer?.draft();
    if (!key || !d) return;
    if (draftIsEmpty(d)) this.plugin.drafts.delete(key);
    else this.plugin.drafts.set(key, d);
  }

  private takeDraft(): void {
    const key = this.draftKey;
    const d = key ? this.plugin.drafts.get(key) : undefined;
    if (!key || !d || !this.composer) return;
    this.plugin.drafts.delete(key);
    this.composer.restoreDraft(d);
  }

  /* COMMENTS ON OPEN CONTENT (2.0.6-comments). A comment the person sends from a note or a canvas goes like a typed
     message, through the same send: while a turn runs it is queued for the next one, as a typed message is. */
  /** Who this chat is, for the comment box's "To:" list; null when it cannot take a comment (a phone's mirror). */
  get commentKey(): string | null {
    return this.draftKey ?? (this.commentSeq ??= `view:${++viewSeq}`);
  }

  private commentSeq: string | null = null;

  /** Send these rows now (or queued behind the running turn), with no other words. */
  async sendComment(rows: QuoteRow[]): Promise<void> {
    await this.submit('', [], { quotes: rows });
  }

  /** A comment thread's message, its marker first (2.2.0): sent now, or queued behind the running turn. */
  async sendCommentText(text: string): Promise<void> {
    await this.submit(text, [], { comment: true });
  }

  /** The comment threads' rows say what became of them (an answer, a resolve somewhere else). */
  refreshCommentThreads(): void {
    this.stream?.refreshCommentThreads();
  }

  /** A comment thread's row, unfolded and in view. */
  revealCommentThread(id: string): void {
    this.stream?.revealCommentThread(id);
  }

  /** Put a row, its reply written, into this chat's box to be sent with others. */
  addCommentRow(row: QuoteRow): void {
    this.composer?.addQuote(row);
  }

  /** Words typed into the composer, ready to send or edit (a request handed over by the Bots tab). */
  draft(text: string): void {
    this.composer?.setText(text);
    this.focusComposer();
  }

  private onBotsChanged(): void {
    // A renamed session or bot: the tab's header follows.
    if (this.tabHead) this.paintTabHead();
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
    if (next.clearMarks) {
      this.stream?.clearQueued();
      this.followUpGraceUntil = Date.now() + 1500;
    }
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

  /** Subagent traffic is tagged with the tool-use id that spawned it. The rules are `routeHelperEvent`'s (state/subagents.ts). */
  private routeSubagent(event: ChatEvent): void {
    if (event.kind === 'tool-call' && (event.name === 'Task' || event.name === 'Agent')) {
      const prompt = event.input.prompt;
      if (typeof prompt === 'string') this.taskPrompts.set(event.toolUseId, prompt);
    }
    const { chips, show } = routeHelperEvent(this.plugin.subagents, event, {
      owner: this.subagentOwner,
      botId: this.botId,
      sessionId: this.store.state.sessionId,
      taskPrompt: (id) => this.taskPrompts.get(id) ?? '',
    });
    if (show) this.stream?.apply(show);
    if (chips) this.renderChips();
  }

  private renderChips(): void {
    this.renderRunning();
    if (!this.chipTray) return;
    /* The helpers' chips moved to the Running row at the top (1.8.0-test.17), with the background commands: one place
       for what runs, never two. The tray under the composer stays empty. */
    const chips: ReturnType<typeof this.plugin.subagents.activeFor> = [];
    renderChipTray(this.chipTray, chips, (agentId) => {
      // Step into its work in this panel (1.8.0-test.2); "Open in a tab" is there for whoever wants the tab.
      this.helperView?.open(agentId);
      this.renderChips();
    });
    /* A WORKING HELPER'S TIME RUNS (1.8.0-test.8). The tray was drawn only when the helper sent something, so a helper
       thinking quietly (a continued one, minutes long) showed a time that stood still. */
    if (this.chipTick !== null) window.clearTimeout(this.chipTick);
    const tick = (): void => {
      this.chipTick = null;
      if (!this.chipTray || !tickChipTimes(this.chipTray, (id) => this.plugin.subagents.get(id))) return;
      this.chipTick = window.setTimeout(tick, 1000);
    };
    this.chipTick = chips.some((t) => t.status === 'running') ? window.setTimeout(tick, 1000) : null;
  }

  private chipTick: number | null = null;

  /* ------------------------------------------------------- running row */

  /** This chat's background work before it knew its session key; filed under the key once it does. */
  private scratchWork: BackgroundWork | null = null;
  private watchedWork: BackgroundWork | null = null;
  private runningTick: number | null = null;
  private runningResize: ResizeObserver | null = null;
  private runningWidth = 0;

  /** This session's background work: the plugin keeps it (it outlives this view, a closed tab and a reload). */
  private get work(): BackgroundWork {
    const key = this.hostKey;
    let work: BackgroundWork;
    if (key) {
      work = this.scratchWork ? this.plugin.background.adopt(key, this.scratchWork) : this.plugin.background.for(key);
      this.scratchWork = null;
    } else {
      work = this.scratchWork ??= new BackgroundWork(this.plugin.background.loadId);
    }
    if (this.watchedWork !== work) {
      this.watchedWork = work;
      this.register(work.onChange(() => this.renderRunning()));
    }
    return work;
  }

  private watchRunningWidth(el: HTMLElement): void {
    const RO = (el.win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    if (!RO) return;
    const observer = new RO(() => {
      // Redrawn when the chips that fit change, never on every pixel.
      const w = el.clientWidth;
      if (Math.abs(w - this.runningWidth) < 40) return;
      this.runningWidth = w;
      this.renderRunning();
    });
    observer.observe(el.parentElement ?? el);
    this.runningResize = observer;
  }

  private renderRunning(): void {
    const el = this.runningEl;
    if (!el || this.mirror) return;
    const work = this.work;
    const items = work.visible();
    renderRunningRow(el, items, { onOpen: (item, chip) => this.openWork(item, chip) });
    this.runningWidth = el.clientWidth;
    if (this.runningTick !== null) window.clearTimeout(this.runningTick);
    this.runningTick = null;
    const live = items.some((i) => i.state === 'running' || i.state === 'waiting');
    const next = work.nextRetire();
    if (!live && next === null) return;
    const tick = (): void => {
      this.runningTick = null;
      const now = Date.now();
      // A finished chip whose time is up leaves: the row is drawn again without it.
      if (next !== null && next <= now) {
        work.prune(now);
        this.renderRunning();
        return;
      }
      const still = tickRunningRow(el, (id) => work.get(id), now);
      if (still || next !== null) this.runningTick = window.setTimeout(tick, still ? 1000 : Math.max(250, next! - now));
    };
    this.runningTick = window.setTimeout(tick, live ? 1000 : Math.max(250, next! - Date.now()));
  }

  /** A chip clicked: a helper this chat watched opens its work here; anything else shows its card. */
  private openWork(item: WorkItem, chip: HTMLElement): void {
    if (item.kind === 'helper' && this.plugin.subagents.get(item.id) && this.helperView) {
      this.helperView.open(item.id);
      return;
    }
    openWorkCard(chip, item);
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
      const turns: LoggedTurn[] = this.transcript.map((t) => ({ role: t.role, text: t.text, at: t.at, ...(t.via ? { via: t.via } : {}) }));
      const last = [...turns].reverse().find((t) => t.role === 'assistant');
      const worked = this.workedOn(this.events);
      if (last && worked.changed.length) last.changed = worked.changed;
      if (last && worked.read.length) last.read = worked.read;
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
        if (event.kind === 'text-final' && event.stream === null && isShownReply(event.text)) {
          answer = { role: 'assistant', text: event.text, at: at('assistant', event.text) };
          turns.push(answer);
        }
      }
      const worked = this.workedOn(entry.events);
      const target = answer ?? [...turns].reverse().find((t) => t.role === 'assistant');
      if (target && worked.changed.length) target.changed = [...new Set([...(target.changed ?? []), ...worked.changed])];
      if (target && worked.read.length) target.read = [...new Set([...(target.read ?? []), ...worked.read])];
    }
    return { turns, events };
  }

  /** The vault notes a run of events changed, and the ones it only read, as link texts (1.4.3). */
  private workedOn(events: readonly ChatEvent[], skip: readonly string[] = []): { changed: string[]; read: string[] } {
    const root = `${this.plugin.archiveFolder()}/`;
    const { changed, read } = workedFiles(events, this.plugin.vaultPath, skip);
    const links = (paths: readonly string[]) => paths
      .filter((p) => !p.startsWith(root))
      .map((p) => this.plugin.bots.linkTo(p))
      .filter((l): l is string => !!l);
    return { changed: links(changed), read: links(read) };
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
        subagents: this.plugin.subagents.all().filter((t) => t.owner === null || t.owner === this.subagentOwner),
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
  /** The Simple chip follows the setting (1.8.0-test.7); the steps themselves follow a class on the body. */
  syncSimpleMode(): void {
    this.composer?.setSimple(this.plugin.settings.simpleMode === true);
  }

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
    this.follow?.follow();
  }

  /* THE CONVERSATION MOVES WITH THE BOX. When the pane gets shorter (a phone's
     keyboard coming up, the box growing as you write), the bottom of the
     conversation stays where it was on screen and the rest moves up, rather
     than the newest messages slipping under the keyboard (an iPhone,
     2026-12-01). It gets taller again the same way. */
  private anchorToBottomOnResize(el: HTMLElement): void {
    if (typeof ResizeObserver === 'undefined') return;
    let last = el.clientHeight;
    const observer = new ResizeObserver(() => {
      const now = el.clientHeight;
      const delta = last - now;
      const was = last;
      last = now;
      // A pane hidden for a moment (no height) is not a resize; and reading further up, what you read stays put (ICOR-86).
      if (delta === 0 || now === 0 || was === 0) return;
      if (this.follow?.following === false) return;
      el.scrollTop += delta;
    });
    observer.observe(el);
    this.register(() => observer.disconnect());
  }

  /** Land at the end of a resumed conversation: the newest turn is the point. */
  /** The connectors as they are now, into this chat's running session (a signed-in app, a renewed access). */
  async refreshConnectors(): Promise<void> {
    if (this.session?.setConnectors) await this.session.setConnectors(this.plugin.connectors.serversFor(this.botId));
  }

  /** The newest message in view: after the tab shows this session (1.8.0-test.7). */
  showLatest(): void {
    this.scrollToEnd();
  }

  private scrollToEnd(): void {
    this.follow?.jump();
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

/* ------------------------------------------------------------ videos (1.8.0-test.9) */

/** What the chat shows of a message's attachments: its pictures, and one still of each video that has one. */
export function shownImages(attachments: readonly Attachment[]): TurnImage[] {
  /* A video goes with a URL that plays it (1.8.0-test.18, feedback: a sent video no longer played): its still was all the
     message kept, so the chat and the lightbox showed a picture of it. A video without a still still shows, as a player. */
  return attachments
    .filter((a) => (a.data && a.mediaType) || a.video?.src)
    .map((a) => ({ name: a.name, mediaType: a.mediaType, data: a.data, ...(a.video?.src ? { video: a.video.src } : {}) }));
}

/** The pictures the model gets as they are: everything but the videos (theirs come from `videoExtras`). */
function modelPictures(attachments: readonly Attachment[]): TurnImage[] {
  return attachments.filter((a) => !a.video && a.data && a.mediaType).map((a) => ({ name: a.name, mediaType: a.mediaType, data: a.data }));
}

/** Each video's stills and contact sheet as pictures, and the words about it (its path, length, transcript). */
export function videoExtras(attachments: readonly Attachment[]): { images: TurnImage[]; note: string } {
  const images: TurnImage[] = [];
  const notes: string[] = [];
  for (const a of attachments) {
    const v = a.video;
    if (!v) continue;
    const p = v.prepared;
    for (const img of p?.images ?? []) images.push({ name: `${a.name}, ${img.name}`, mediaType: 'image/jpeg', data: img.data });
    notes.push(videoNote({ name: a.name, path: v.temp ? '(pasted, not kept)' : v.path, durationSec: v.durationSec, frames: p?.frames ?? 0, interval: p?.interval ?? 0, sheet: p?.sheet ?? false, transcript: p?.transcript ?? null, ffmpeg: v.ffmpeg !== null }));
  }
  return { images, note: notes.join('\n\n') };
}

/** A sign-in's steps in words, with "Copy link" beside the step that waits in the browser (2.2.1). */
export function signInSteps(say: (text: string) => void, host: HTMLElement, link: () => string | null): (step: keyof typeof STEP_WORDS) => void {
  return (step) => {
    say(STEP_WORDS[step]);
    const url = link();
    if (step === 'browser' && url) signInCopyLink(host, url);
  };
}

/** "Copy link" beside a sign-in that waits in the browser (2.2.1): for another browser, or when nothing opened. */
export function signInCopyLink(host: HTMLElement, url: string): void {
  host.querySelector('.aic-signin-copy')?.remove();
  const b = host.createEl('button', { cls: 'aic-signin-copy ik-btn ik-btn--sm ik-btn--ghost', type: 'button', text: 'Copy link' });
  setTooltip(b, 'Copy the sign-in link, to open it in another browser');
  b.addEventListener('click', () => {
    void navigator.clipboard.writeText(url).then(() => {
      b.setText('Copied');
      window.setTimeout(() => b.setText('Copy link'), 1500);
    });
  });
}
