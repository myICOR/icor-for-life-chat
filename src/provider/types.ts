import type { Lookup, Capture, RangeRead } from '../obsidian/icor';
/* THE PROVIDER SEAM. The one interface the view talks to, and the one every
 * agent runtime implements.
 *
 * Why it exists (Axon's study, 2026-09-04, decision c0x): the plugin's
 * event vocabulary in `model/types.ts` never knew a wire format, and the
 * Claude normaliser was already the only translator - three quarters of a
 * provider abstraction by accident. The missing quarter was that the view
 * constructed the Claude session, the Claude session store and the Claude
 * PATH resolver by name. This file is the quarter. Nothing below imports a
 * provider SDK; `test/hygiene.test.mjs` proves the view never reaches past
 * it, so a second provider is a second folder under `provider/`, not a
 * second view.
 *
 * Two rules every implementation inherits:
 *   - A fact the provider cannot measure is reported as absent (`null`), never
 *     guessed. `Detection.signedIn` is null for a runtime that cannot say;
 *     `models()` returns an empty list rather than a hand-typed one.
 *   - The view's own vocabulary is the contract. A provider that cannot express
 *     something in `ChatEvent` degrades to fewer events, never to a new kind
 *     the renderer has to learn per provider. */

import type { ConnectorConfig } from '../connectors/connectors';
import type { CanvasAction } from '../obsidian/canvasData';
import type { ChatEvent, EffortName, ModelChoice, PermissionModeName, ToolQuestion } from '../model/types';

/* One id per RUNTIME, never per protocol. Two runtimes are in the build:
 * Claude Code, the one the plugin was built on, and Codex, measured against
 * a real signed-in recording and offered as Alpha. The four Agent Client
 * Protocol runtimes (Gemini CLI, Copilot CLI, OpenCode, Qwen Code) joined on
 * 2026-09-04 and left on 2026-09-06 (feedback, on Axon's audit): three of them had
 * never been measured against their agent, and a runtime nobody can test is
 * a runtime nobody can maintain. A manifest or a note written on one of them
 * still names it, and the reader keeps the name as a string so the session
 * is refused in that runtime's words rather than resumed on Claude. */
export type ProviderId = 'claude' | 'codex';

export const PROVIDER_IDS: readonly ProviderId[] = ['claude', 'codex'];

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === 'string' && (PROVIDER_IDS as readonly string[]).includes(value);
}

/**
 * How the session is signed in, in the plugin's own words rather than any one
 * runtime's. `'subscription'` is a claude.ai sign-in (a Pro/Max plan or the
 * Console's own OAuth); `'api-key'` is a literal key (env var, `--api-key`,
 * or a project/org credential) with no claude.ai account behind it.
 * `'unknown'` is a live session's honest default until its own init message
 * has answered - and a runtime that never reports the fact at all, forever.
 * Remote Control (`src/remoteControl/`) is the first consumer: it needs
 * `'subscription'`, and reads `'unknown'` as "not disqualified", never as a
 * silent pass - the same measured-or-absent rule `Detection.signedIn`
 * already keeps.
 */
export type AuthSource = 'subscription' | 'api-key' | 'unknown';

/** What a provider found on this machine. Every field is a measurement or null. */
export interface Detection {
  found: boolean;
  path: string | null;
  version: string | null;
  /** Null when the runtime has no way to report it without starting a session. */
  signedIn: boolean | null;
  /** One sentence the settings tab can print: where to install, or what was found. */
  hint: string;
}

/** The host the provider is asked to find its runtime in. */
export interface DetectEnvironment {
  platform: 'darwin' | 'win32' | 'linux';
  home: string;
  path: string;
  /** Extra PATH entries the user typed, already split. */
  extra: string[];
  /** An explicit executable path from settings; empty means search. */
  configured: string;
}

export type ApprovalChoice = 'deny' | 'allow-once' | 'allow-always';

/**
 * The desktop auth-truth line, computed rather than left to whichever call
 * site needs it next (`chat-mobile-engine-spec-v1.md` section 4, Felix,
 * 2026-09-06). Lives here, not in `provider/claude/authSource.ts`, because
 * `ChatView.ts` and `SettingsTab.ts` both show it and neither is allowed to
 * import anything from `provider/claude/` (the hygiene gate that keeps the
 * Agent SDK behind one seam). `AuthSource` already lived here for the same
 * reason.
 *
 * Four states, and every one is a real, measured fact rather than a guess:
 * - `not-found`: `Detection.found === false` for Claude Code. Not the same
 *   claim as "not signed in" - `Detection.signedIn` is ALWAYS null for
 *   Claude (only a live session can ever know that), so this function never
 *   says "not signed in" for a fact it cannot see. The Providers section
 *   already carries the install row for this case; this state exists so the
 *   engine line never goes silent instead of lying.
 * - `unknown`: Claude Code is on the machine but no session in this
 *   Obsidian session has connected yet, so `apiKeySource` has never arrived.
 * - `subscription` / `api-key`: read straight from `ProviderSession.authSource`
 *   once a session's `system`/`init` message has answered it.
 */
export type AuthTruthState =
  | { kind: 'not-found' }
  | { kind: 'unknown' }
  | { kind: 'subscription' }
  | { kind: 'api-key' };

/** `found` is `Detection.found` for Claude Code, or `undefined` before
 * detection has run at all (settings tab, first paint). */
export function describeAuthTruth(found: boolean | undefined, authSource: AuthSource): AuthTruthState {
  if (found === false) return { kind: 'not-found' };
  if (authSource === 'subscription') return { kind: 'subscription' };
  if (authSource === 'api-key') return { kind: 'api-key' };
  return { kind: 'unknown' };
}

/** The words for `AuthTruthState`, exactly once, so Settings and the chat
 * header can never say something different for the same fact. */
export function authTruthLine(state: AuthTruthState): string {
  switch (state.kind) {
    case 'subscription':
      return 'Signed in through Claude Code: subscription';
    case 'api-key':
      return 'Signed in through Claude Code: API key (billed per use)';
    case 'not-found':
      return "Claude Code is not signed in on this computer. Install it under Settings → Providers, then run `claude` in a terminal to sign in.";
    case 'unknown':
      return 'Signed in through Claude Code. Send a message to see whether it is your subscription or an API key.';
  }
}

/**
 * The member's answer to a `tool-question`.
 *
 * `answers` is keyed by the question TEXT, because that is the key the runtime
 * files it under; a multi-select answer is one string, the labels already
 * joined by `joinChoices`. `response` is free text the member typed instead
 * of, or beside, a choice. See `provider/questions.ts` for the measurement
 * both shapes come from.
 */
export interface QuestionAnswer {
  answers: Record<string, string>;
  response?: string;
}

export interface PendingApproval {
  toolUseId: string;
  toolName: string;
  target: string;
  /** What the call would DO, in one sentence. See `toolPurpose`. */
  purpose?: string;
  title: string;
  /* SET ONLY ON A QUESTION. The runtime is not asking whether it may run
   * something, it is asking the member to choose, so the view draws a card
   * with the choices on it instead of the three-button approval card and the
   * answer travels back through `ProviderSession.answerQuestion`. Absent on
   * every ordinary permission request and on every provider that has no such
   * surface. */
  questions?: ToolQuestion[];
  resolve: (choice: ApprovalChoice) => void;
}

/** One image on its way to the model, already base64 and already type-checked. */
export interface SessionImage {
  mediaType: string;
  data: string;
}

export interface SessionConfig {
  provider: ProviderId;
  /** The explicit executable path from settings; empty means the provider searches. */
  cliPath: string;
  cwd: string;
  /** Where to look for the runtime, and what the child inherits. */
  detect: DetectEnvironment;
  model: string;
  effort: EffortName;
  permissionMode: PermissionModeName;
  resumeSessionId: string | null;
  /** The vault's config folder (Vault#configDir), which no assistant reads without asking. */
  configDir?: string;
  /** The plugin's own version, for a runtime that identifies its client on a handshake. */
  pluginVersion?: string;
  /**
   * Desktop auth truth (`chat-mobile-engine-spec-v1.md` section 4). Off by
   * default: the Claude child's spawn env is stripped of `ANTHROPIC_API_KEY`,
   * `ANTHROPIC_AUTH_TOKEN` and `CLAUDE_CODE_OAUTH_TOKEN` so it falls back to
   * whatever sign-in Claude Code itself keeps on the machine - normally the
   * member's subscription. True re-allows those three through, for a member
   * who has deliberately set Claude Code up with an API key instead. Read
   * only by the Claude provider; every other provider ignores it.
   */
  allowEnvApiKey?: boolean;
  /**
   * A bot's own instructions (its role and memory, src/bots/instructions.ts),
   * added after the runtime's own. Absent for a plain chat, which keeps the
   * rule that the plugin sends no instructions of its own.
   */
  instructions?: string;
  /** Helpers the session may hand work to: the lead bot gets every other bot here. */
  agents?: Record<string, { description: string; prompt: string; model?: string }>;
  /** What the session may see and do in Obsidian itself: its open notes, and opening one (src/obsidian/bridge.ts). */
  obsidian?: ObsidianBridge;
  /** The plugin's own connectors, keys filled in (src/connectors/): every bot gets them, beside the person's own. */
  connectors?: Record<string, ConnectorConfig>;
  /** Claude in Chrome (1.8.0-test.12): the session starts with the Chrome extension's tools, so a bot can open,
   *  read and click pages in the person's own Chrome, with Chrome's own site permissions. Claude Code only. */
  chrome?: boolean;
  /** A browser for a chat whose app has none it can use here (1.8.0-test.15, ICOR-35): Codex gets Playwright's MCP
   *  server in a Chrome window of its own (an empty profile), behind the plugin's endpoint that asks before each step
   *  and hides secrets. Off by default. Codex only; Claude Code has Claude in Chrome (`chrome`). */
  browser?: boolean;
  /** Computer use where the app offers it (1.8.0-test.15, ICOR-35): Codex's Computer Use app, every tool asking
   *  first. Off by default. Claude Code does not offer its computer use to apps like this one, so it is ignored there. */
  computerUse?: boolean;
  /** The API keys this chat's bot may use (Settings → Keys, 1.8.0-test.34, ICOR-81), by variable: added to the
   *  environment of this chat's own runtime process only, never to a prompt, a helper or the shared Codex service. */
  keyEnv?: Record<string, string>;
  /** The name other Claude sessions on this computer see this one by ("Holista · Main", "Scout · Shed window
   *  install"), for ListAgents and SendMessage (1.8.0-test.13, ICOR-37). Claude Code only. */
  sessionName?: string;
}

/** Obsidian as it is right now, for a runtime that runs beside it (src/obsidian/bridge.ts). */
/** message_bot's own choices (2.1.0). */
export interface MessageBotOptions {
  /** Work handed over: it stays open until the other side reports it finished. */
  handover?: boolean;
  /** The message this one answers or follows up: it joins that thread. */
  replyTo?: string | null;
  /** With replyTo on work handed to you: the one completion report. */
  done?: boolean;
  /** What the person must decide or know: a card in the chat they work in. */
  forPerson?: string | null;
  forwardRequest?: string | null;
}

export interface ObsidianBridge {
  /** What is in front (a note's cursor, heading and selection; a canvas's selected cards and view; a PDF's page; another view's state) and the open tabs. */
  onScreen(): Promise<string>;
  /** Opens a note or file of the vault; says what it did, or why it could not. */
  openNote(path: string, newTab: boolean): Promise<string>;
  /** An open note as it is in the editor, unsaved edits included; a canvas as its cards and lines; else the file. */
  readOpen(path?: string, range?: RangeRead): Promise<string>;
  lookup?(input: Lookup): Promise<string>;
  capture?(input: Capture): Promise<string>;
  /** Puts a place in front: a heading or line of a note (scrolled to, optionally selected), or cards of a canvas; optionally beside the current one. */
  show(input: ShowInput): Promise<string>;
  /** Edits a canvas through its open view, so each change appears and nothing unsaved is lost. */
  canvasEdit(path: string | undefined, actions: readonly CanvasAction[]): Promise<string>;
  /** Obsidian's own link index for a note: backlinks, outgoing and unresolved links, aliases, tags, headings. */
  links(path: string): string;
  /** The community and core plugins that are on, with versions. */
  plugins(): string;
  /** A notice in Obsidian, for a few seconds. */
  notify(text: string, seconds?: number): string;
  /** Obsidian commands whose name or id contains the words. */
  commands(query: string): string;
  /** Runs one command by its id. */
  runCommand(id: string): Promise<string>;
  /** Closes the tabs showing a file; the file stays. */
  closeTab(path: string): string;
  /**
   * Every bot's chat but a group's (1.8.0-test.10; the lead's ask_bot before): sends a message into another bot's
   * chat or a nested session (its session, memory, skills and journal). Since 2.1.0 it returns at once ("delivered");
   * the answer comes into the sender's chat later as a message of its own.
   */
  messageBot?(bot: string, session: string | null, text: string, opts?: MessageBotOptions): Promise<string>;
  /** A promise this session makes or keeps (2.1.0): "I'll report when…", tracked until its report comes. */
  trackPromise?(p: { what: string; dueInMinutes: number | null; bot: string | null; session: string | null; keep: string | null }): Promise<string>;
  /**
   * A bot starts a named nested session of its own (1.8.0-test.3): the plugin
   * makes the record, opens the session in the background with the brief as
   * its first message, and gives back what it made. The only way a session
   * comes to exist.
   */
  startNestedSession?(name: string, brief: string): Promise<string>;
  /**
   * AGENT PROJECTS AND TASKS (2.3.0): a bot starts an Agent Project (an area of work, under its main chat) or an Agent
   * Task (one piece of work with an end, under a project). A task gets its brief as work handed over, and its
   * completion report closes it. Gives back exactly what was made.
   */
  startAgentSession?(kind: 'project' | 'task', name: string, brief: string, opts: { project?: string | null; serves?: string | null; owner?: string | null }): Promise<string>;
  /** Hold or let go of something the project shares with its tasks (2.3.0): a version number, a test vault. */
  claim?(name: string, note: string, release: boolean): Promise<string>;
  /**
   * The session's goal, changed or cleared by the bot when the person asks
   * (1.8.0-test.7). The person sets it once with /goal; after that only the bot
   * changes it. Null clears it. Gives back what the goal is now.
   */
  setSessionGoal?(goal: string | null): Promise<string>;
  /**
   * Every bot (0.42.0): asks the person for a new connector's key with a box
   * in the chat, keeps it in Obsidian's keychain and gives back only whether
   * it was saved, never the key.
   */
  addConnector?(spec: ConnectorRequest): Promise<string>;
  /**
   * Every chat (1.8.0-test.34, ICOR-81): asks the person for an API key with a box in the chat, keeps it in Obsidian's
   * keychain for this bot and gives back only whether it was saved, its name and its variable, never the key.
   */
  addKey?(spec: KeyRequest): Promise<string>;
}

/** What a bot knows about an API key it wants the person to add: never the key itself. */
export interface KeyRequest {
  name: string;
  /** The environment variable it goes in ("HIGGSFIELD_API_KEY"). */
  env: string;
  /** Where the person gets the key, in a line. */
  hint?: string;
}

/** What a bot knows about a connector it wants the person to add: never the key itself. */
export interface ConnectorRequest {
  name: string;
  kind: 'http' | 'stdio';
  url?: string;
  command?: string;
  args?: string[];
  keyPlace: 'bearer' | 'header' | 'env' | 'none';
  keyName?: string;
  /** Where the person gets the key, in a line. */
  hint?: string;
}

export interface ShowInput {
  path: string;
  heading?: string;
  line?: number;
  toLine?: number;
  select?: boolean;
  beside?: boolean;
  cards?: readonly string[];
}

export interface SessionHooks {
  onEvent: (event: ChatEvent) => void;
  onApprovalRequest: (request: PendingApproval) => void;
  onApprovalSettled: (toolUseId: string, choice: ApprovalChoice) => void;
  onStderr?: (line: string) => void;
  /** Every wire frame before normalisation. Measurement tools only. */
  onRawMessage?: (raw: unknown) => void;
  /** The provider refused a mid-session mode switch, in its own words. */
  onModeRefused?: (mode: PermissionModeName, message: string) => void;
}

/** One live conversation with one runtime process behind it. */
export interface ProviderSession {
  start(): void;
  /** `opts.key`: the message's well, named again in the `user-delivered` event when the AI takes it (1.8.0-test.7). */
  send(text: string, images?: SessionImage[], opts?: { key?: string }): void;
  interrupt(): Promise<void>;
  answerApproval(toolUseId: string, choice: ApprovalChoice): void;
  /* Answer a question card. Absent on a runtime with no question surface -
   * Codex has none and declines such a request in words - so the view checks
   * for it before it draws a card that could be answered. */
  answerQuestion?(toolUseId: string, answer: QuestionAnswer): void;
  /** True only when the provider confirmed the switch. */
  setPermissionMode(mode: PermissionModeName): Promise<boolean>;
  /** The plugin's connectors into the running session (a connector just added); a problem in words, or null. */
  setConnectors?(servers: Record<string, ConnectorConfig>): Promise<string | null>;
  /** How one MCP server of the running session stands and its tools' names (1.8.0-test.13, ICOR-2); null when unknown. */
  connectorStatus?(server: string): Promise<{ status: string; tools: string[]; error?: string } | null>;
  setModel(model: string): Promise<void>;
  /** The provider's own catalogue, or an empty list. Never assembled locally. */
  supportedModels(): Promise<ModelChoice[]>;
  /** The runtime's own command list (built-in commands and skills), as soon as the process is up. */
  supportedCommands?(): Promise<string[]>;
  dispose(): void;
  /** Resolves when the message pump has finished. Tests and unload. */
  drain(): Promise<void>;
  readonly aborted: boolean;
  /**
   * Where THIS session's credential came from, once the runtime has said -
   * absent until then, and absent forever for a provider that never learns
   * one. Settings and the chat header read this to show the desktop auth
   * truth (`chat-mobile-engine-spec-v1.md` section 4); nothing computes it
   * from anything but the runtime's own report.
   */
  readonly authSource?: AuthSource;
}

export interface SessionSummary {
  sessionId: string;
  title: string;
  lastModified: number;
  createdAt: number | null;
}

/**
 * A stored conversation, already in the plugin's own vocabulary.
 *
 * The provider does the translation, because the stored shape is the
 * provider's wire format and the view must never learn one. Each entry is one
 * stored message: the user's own words when it was the user typing, and the
 * events the message produces when replayed through the provider's normaliser.
 */
export interface ReplayEntry {
  /** The user's own words, or null when the message was not a person typing. */
  spoken: string | null;
  events: ChatEvent[];
  /**
   * The provider's own id for this stored message, when it has one. It is
   * what `SessionStore.fork` takes as `upToMessageId`, so "edit and resend"
   * can rewind to the message before the one being edited. Null for a
   * provider whose store carries no ids, and the view then forks whole.
   */
  messageId?: string | null;
  /** When the message was written (ms), when the store keeps it: a replay shows "19 minutes ago" under it. */
  at?: number | null;
}

export interface SessionReplay {
  entries: ReplayEntry[];
  /** Messages that existed before the slice returned. Told, never hidden. */
  omitted: number;
}

/** The provider's own record of past conversations, scoped to one directory. */
export interface SessionStore {
  /** Recent conversations for `cwd`, newest first. Never machine-wide. */
  list(cwd: string, limit: number): Promise<SessionSummary[]>;
  createdAt(sessionId: string, cwd: string): Promise<number | null>;
  exists(sessionId: string, cwd: string): Promise<boolean>;
  read(sessionId: string, cwd: string, cap: number): Promise<SessionReplay>;
  fork?(sessionId: string, cwd: string, upToMessageId?: string): Promise<string | null>;
  rename?(sessionId: string, cwd: string, title: string): Promise<void>;
  delete?(sessionId: string, cwd: string): Promise<void>;
}

/**
 * How a member gets the runtime onto the machine. The plugin never runs it:
 * Obsidian's policy forbids a plugin installing its own dependencies, and the
 * vault's rule is that a runtime is started by the user, never by an agent.
 * The plugin hands the line to a terminal pane or to the clipboard and opens
 * the vendor's page; the user presses Enter.
 */
export interface RuntimeInstall {
  /** The vendor's documented one-line install. */
  command: string;
  /** The vendor's own setup page. */
  page: string;
}

export interface Provider {
  readonly id: ProviderId;
  readonly displayName: string;
  /** The vendor's install line and page, for a runtime that was not found. */
  readonly installation: RuntimeInstall;
  /** One-time host preparation before any session can launch. Optional. */
  install?(): void;
  detect(env: DetectEnvironment): Promise<Detection>;
  models(cwd: string): Promise<ModelChoice[]>;
  defaultModel(cwd: string): Promise<string | null>;
  /**
   * Open a session. May throw a user-facing Error when the runtime cannot be
   * found; the caller shows the words, because a launch that fails silently
   * is a pane that sits on Stop forever.
   */
  open(config: SessionConfig, hooks: SessionHooks): ProviderSession;
  /** Null for a provider whose protocol has no session list. */
  readonly store: SessionStore | null;
  /**
   * The runtime's own words for one of the plugin's four modes, shown beside
   * ours so the mode chip never claims a name the process does not carry.
   * Absent when the runtime uses the same four names (Claude).
   */
  modeLabel?(mode: PermissionModeName): string | null;
  /** Release anything shared across sessions (a service process). Plugin unload. */
  dispose?(): void;
  /**
   * One question answered with text only, no tools and no session kept: a
   * bot looking back at a conversation for its journal. Absent for a runtime
   * that cannot do it, and the bot then keeps no journal there.
   */
  reflect?(config: Pick<SessionConfig, 'cliPath' | 'cwd' | 'detect' | 'model' | 'allowEnvApiKey'>, system: string, prompt: string): Promise<string>;
}
