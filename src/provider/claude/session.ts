/* One live conversation: one query() in streaming-input mode, for the life of
 * the tab.
 *
 * Streaming input rather than a query per turn, because the control channel is
 * only open in that mode: interrupt(), setModel() and setPermissionMode() mid
 * turn all require it, and a queued message can be handed over without tearing
 * the process down and resuming it.
 *
 * WHAT A MID-TURN MESSAGE DOES, measured 2026-09-04 against SDK 0.3.226 and
 * the installed CLI with `tools/followup-entry.ts` (haiku, a 30-number counting
 * task, a second message pushed 1.5 s after the first text block opened):
 *
 *   sent #1 -> system/init -> thinking -> text-open
 *   sent #2 (mid-turn)
 *   ... the first turn runs to its end untouched ...
 *   assistant text (all 30 numbers) -> result/success  (turn-end #1)
 *   system/init (same session id) -> thinking -> assistant text "PINEAPPLE"
 *   -> result/success                                   (turn-end #2)
 *
 * So the CLI QUEUES a second user message and answers it as its own turn
 * after the running one ends. It is not merged into the running turn, it does
 * not interrupt it, and the queued message is not echoed back as a `user`
 * frame. The queued turn announces itself with a fresh `system/init`. The
 * composer therefore says "Queue" while a turn runs, Enter never stops
 * anything, and the view keeps the composer busy across the turn boundary
 * Before this the send pill BECAME the Stop control mid-turn, so Enter on a
 * follow-up interrupted the work the follow-up was about.
 *
 * SECOND MEASUREMENT, same day, in the live vault (opus, a turn running Bash
 * and Glob calls, the follow-up pushed while a tool was running): the running
 * turn ANSWERED the follow-up itself and exactly ONE result arrived. So the
 * CLI hands a queued message to the model at its next call when there is one,
 * and only opens a separate turn when the running turn had no further model
 * call to give it to. The plugin cannot tell the two apart at a turn boundary,
 * which is why model/followups.ts treats every turn end as idle and re-arms on
 * the first signal of a turn the CLI starts on its own.
 *
 * THE SECOND SOURCE OF PLAN USAGE (2026-09-06). The wire's rate_limit_event
 * names ONE window per event, so a strip that shows the 5-hour and the 7-day
 * window together needs every window at once. SDK 0.3.226 carries a control
 * request for exactly that, the structured data behind `/usage`, under a
 * method the SDK itself names as experimental:
 * `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`. It is called
 * once after the session's init and once after every turn end, through
 * feature detection and a try/catch: on a runtime that lacks it, refuses it,
 * or changes its shape, NOTHING is emitted and the strip carries whatever the
 * wire events measured. Its utilization is a PERCENT (0 to 100, per the SDK's
 * own type) where the wire event's is a fraction (0 to 1); it is divided by
 * 100 here so one fact type carries both. The endpoint reports no status
 * word, so the window keeps the status the wire last gave it, else `allowed`.
 * Not yet measured against a live session; the guard is the measurement. */

import { query, AbortError } from '@anthropic-ai/claude-agent-sdk';
import type { McpServerConfig, Options, Query, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { ADD_CONNECTOR_TOOL, ADD_KEY_TOOL, MESSAGE_BOT_TOOL, TRACK_PROMISE_TOOL, OBSIDIAN_SERVER, OBSIDIAN_TOOLS, SET_GOAL_TOOL, AGENT_SESSION_TOOLS, obsidianServer } from './obsidianTools';
import { Normalizer } from './normalize';
import { toolPurpose, toolTarget } from '../tooling';
import { launchPermissions } from './launch';
import { browserGuardHooks, keyGuardHooks, mergeHooks, unwrapKeyGuard, wrapForKeys } from './browserGuard';
import { serversWithoutKeys } from '../keyEnv';
import { ApprovalBroker, toPermissionAnswer } from './permissions';
import { answeredInput, parseQuestions } from '../questions';
import type {
  ApprovalChoice, AuthSource, ProviderSession, QuestionAnswer, SessionConfig, SessionHooks,
  SessionImage,
} from '../types';
import type { EffortName, ModelChoice, PermissionModeName, RateLimitFacts } from '../../model/types';
import { usageEvents } from './usage';
import { authSourceFromApiKeySource } from './authSource';
import { pluginWriteDeny, secretReadDeny, sharedConfigWriteDeny } from '../../safety/secrets';
import { PLUGIN_ID } from '../../constants';
import { SEARCH_REDIRECT, VAULT_SEARCH, bashAllowRules, isWordSearch, shellDecision, vaultSearchTools } from '../../safety/readOnlyShell';
import { nodeModules } from '../../desktop/node';

export type { SessionConfig, SessionHooks, SessionImage } from '../types';

/** The message body: a bare string without images, blocks with them. */
function userContent(text: string, images: SessionImage[]): unknown {
  if (!images.length) return text;
  const blocks: unknown[] = images.map((img) => ({
    type: 'image',
    source: { type: 'base64', media_type: img.mediaType, data: img.data },
  }));
  if (text) blocks.push({ type: 'text', text });
  return blocks;
}

/**
 * What the Claude session launches with: the executable the provider found
 * and the environment the child inherits. Resolved by `claudeProvider.open`
 * from the neutral `SessionConfig`, never by the view, because which file is
 * the runtime is a fact about THIS provider.
 */
export interface ClaudeLaunch {
  cliPath: string;
  env: Record<string, string>;
}

/** A push queue the SDK can consume as the prompt stream. */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  private readonly buffer: SDKUserMessage[] = [];
  private waiting: ((value: IteratorResult<SDKUserMessage>) => void) | null = null;
  private ended = false;

  push(message: SDKUserMessage): void {
    if (this.ended) return;
    const waiter = this.waiting;
    if (waiter) {
      this.waiting = null;
      waiter({ value: message, done: false });
      return;
    }
    this.buffer.push(message);
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    const waiter = this.waiting;
    if (waiter) {
      this.waiting = null;
      // A done:true result's value is never read; the iterator contract
      // types it optional, so no cast is needed to hand back undefined.
      waiter({ value: undefined, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: (): Promise<IteratorResult<SDKUserMessage>> => {
        const queued = this.buffer.shift();
        if (queued) return Promise.resolve({ value: queued, done: false });
        if (this.ended) {
          return Promise.resolve({ value: undefined as unknown as SDKUserMessage, done: true });
        }
        return new Promise((resolve) => {
          this.waiting = resolve;
        });
      },
    };
  }
}

export class ChatSession implements ProviderSession {
  /* Deliberately NOT an Options.abortController.
   *
   * Obsidian runs the plugin in a renderer, where AbortController is the DOM
   * one. Handing that signal to the SDK puts it in front of Node's `events`,
   * which rejects a cross-realm signal outright:
   *   TypeError: The "eventTargets" argument must be an instance of
   *   EventEmitter or EventTarget. Received an instance of AbortSignal
   * The SDK builds its own controller when the option is omitted, so the stop
   * path here is interrupt() plus closing the generator, and this signal is
   * only ever used for our own listeners. Found by driving the real plugin;
   * every headless test passed with the option set. */
  private readonly abortController = new AbortController();
  private readonly input = new InputQueue();
  private readonly normalizer = new Normalizer();
  private readonly broker: ApprovalBroker;
  /** The mode the session runs in now: the launch mode, then each switch the CLI took (1.5.8: Ask mode answers shell reads itself). */
  private mode: PermissionModeName;
  /** The tools the CLI said this session has, from its init message; null until then. */
  private toolNames: string[] | null = null;
  /** Whether the bot has run the vault's Obsidian search in this session (1.5.11): after that, grep is its fallback. */
  private searchTried = false;
  /** How often a word search was turned back to it; after two, grep runs anyway, so a bot is never stuck. */
  private searchRedirects = 0;
  private handle: Query | null = null;
  /** The Obsidian tools' server as started, kept so a connector added later never drops it. */
  private obsidianInstance: ReturnType<typeof obsidianServer> | null = null;

  /** A connector just added, into this running session: the dynamic set is the connectors plus the Obsidian tools. */
  async setConnectors(servers: Record<string, McpServerConfig>): Promise<string | null> {
    const handle = this.handle;
    if (!handle) return null;
    try {
      const result = await handle.setMcpServers({ ...serversWithoutKeys(servers, this.config.keyEnv), ...(this.obsidianInstance ? { [OBSIDIAN_SERVER]: this.obsidianInstance } : {}) });
      const errors = Object.entries(result.errors ?? {});
      return errors.length ? errors.map(([n, e]) => `${n}: ${e}`).join('; ') : null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }
  /**
   * How one server stands once it has had time to connect (1.8.0-test.13, ICOR-2): asked again for up to `waitMs`
   * while it says "pending", so the bot is told its tools or why it failed, not "still starting".
   */
  async connectorStatus(server: string, waitMs = 10_000): Promise<{ status: string; tools: string[]; error?: string } | null> {
    const handle = this.handle;
    if (!handle) return null;
    const until = Date.now() + waitMs;
    for (;;) {
      try {
        const all = await handle.mcpServerStatus();
        const hit = all.find((s) => s.name === server);
        if (hit && (hit.status !== 'pending' || Date.now() >= until)) {
          return { status: hit.status, tools: (hit.tools ?? []).map((t) => t.name), ...(hit.error ? { error: hit.error } : {}) };
        }
        if (!hit && Date.now() >= until) return null;
      } catch {
        return null;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 500));
    }
  }
  private pump: Promise<void> | null = null;
  private disposed = false;
  /** The status word the wire last gave each window; the usage report carries none. */
  private readonly wireStatus = new Map<RateLimitFacts['window'], RateLimitFacts['status']>();
  private usageInFlight = false;
  /** Read off the system/init message's own `apiKeySource`; `'unknown'` until it arrives. */
  private _authSource: AuthSource = 'unknown';

  constructor(
    private readonly config: SessionConfig,
    private readonly launch: ClaudeLaunch,
    private readonly hooks: SessionHooks,
  ) {
    this.mode = config.permissionMode;
    this.broker = new ApprovalBroker(hooks.onApprovalRequest, hooks.onApprovalSettled);
  }

  get aborted(): boolean {
    return this.abortController.signal.aborted;
  }

  get authSource(): AuthSource {
    return this._authSource;
  }

  start(): void {
    if (this.handle || this.disposed) return;
    try {
      this.handle = query({ prompt: this.input, options: this.buildOptions() });
    } catch (error) {
      // A launch that throws must reach the user. Before this the view sat on
      // Stop forever with the reason only in the developer console.
      this.fail(error);
      return;
    }
    this.pump = this.consume(this.handle);
  }

  /* One user turn, with any images the composer collected.
   *
   * A message with no images keeps the plain STRING content it always had.
   * That is not tidiness: the string and the single-text-block array are not
   * interchangeable everywhere downstream, and the string form is the one this
   * plugin's whole transcript path has been exercised against. Images switch
   * it to the block array, which is the only form that can carry them, and the
   * text block goes LAST so the question reads after the picture it is about. */
  /** The messages sent, by the uuid they carry, to the well each belongs to (1.8.0-test.7). */
  private readonly sentKeys = new Map<string, string>();

  send(text: string, images: SessionImage[] = [], opts: { key?: string } = {}): void {
    if (this.disposed) return;
    this.start();
    if (!this.handle) return;
    try {
      /* A uuid on every message: the CLI names it again in command_lifecycle
         ("queued", "started", "completed"), and "started" is the moment a
         message sent mid-turn is handed to the AI (measured 3 Dec 2026, SDK
         0.3.226: the queued message starts at the running turn's next model
         call). The well's QUEUED mark comes off then, not at the turn's end. */
      const uuid = window.crypto?.randomUUID?.();
      if (uuid && opts.key !== undefined) this.sentKeys.set(uuid, opts.key);
      this.input.push({
        type: 'user',
        message: { role: 'user', content: userContent(text, images) },
        parent_tool_use_id: null,
        ...(uuid ? { uuid } : {}),
      } as SDKUserMessage);
    } catch (error) {
      this.fail(error);
    }
  }

  /* The provider's own model catalogue, or an empty list when the CLI is too
   * old to answer. Empty is reported as empty and never backfilled with a
   * guess: a picker offering models this build cannot actually select is
   * worse than a picker that says it has nothing to offer yet. */
  /* The command list without waiting for the first message: the CLI answers
     on the control channel once the process is up (a resumed tab starts it
     at open). Empty when it cannot say. */
  async supportedCommands(): Promise<string[]> {
    try {
      const rows = await this.handle?.supportedCommands();
      if (!Array.isArray(rows)) return [];
      return rows.map((row) => String(row.name ?? '')).filter(Boolean);
    } catch {
      return [];
    }
  }

  async supportedModels(): Promise<ModelChoice[]> {
    try {
      const rows = await this.handle?.supportedModels();
      if (!Array.isArray(rows)) return [];
      return rows.map((row) => ({
        value: String(row.value ?? ''),
        displayName: String(row.displayName ?? row.value ?? ''),
        description: String(row.description ?? ''),
        supportedEffortLevels: Array.isArray(row.supportedEffortLevels)
          ? row.supportedEffortLevels.filter((l): l is EffortName =>
              l === 'low' || l === 'medium' || l === 'high' || l === 'xhigh')
          : null,
      })).filter((row) => row.value !== '');
    } catch {
      return [];
    }
  }

  private fail(error: unknown): void {
    this.hooks.onEvent({
      kind: 'error',
      message: error instanceof Error ? error.message : String(error),
      stream: null,
    });
  }

  answerApproval(toolUseId: string, choice: ApprovalChoice): void {
    this.broker.answer(toolUseId, choice);
  }

  answerQuestion(toolUseId: string, answer: QuestionAnswer): void {
    this.broker.answerQuestion(toolUseId, answer);
  }

  /** Stop the turn without tearing the session down. */
  async interrupt(): Promise<void> {
    // The turn stops; the session goes on and asks again in its next turn (1.8.0-test.13).
    this.broker.cancelPending();
    try {
      await this.handle?.interrupt();
    } catch {
      // An interrupt on a process that already exited is not an error here.
    }
  }

  /** Close the stream so the SDK runs its own teardown and kills the child. */
  private async endStream(): Promise<void> {
    const handle = this.handle;
    this.handle = null;
    try {
      await handle?.return(undefined);
    } catch {
      // Returning an already-finished generator is not an error here.
    }
  }

  /* Switch the running session's mode, and REPORT a refusal rather than eat it.
   *
   * This used to be a bare try/empty-catch, and the empty catch was the whole
   * bug behind "Bypass does not bypass". The CLI refuses the switch outright
   * with `Cannot set permission mode to bypassPermissions because the session
   * was not launched with --dangerously-skip-permissions`, the catch swallowed
   * it, and the composer went on showing BYPASS over a session still running in
   * ask mode - a control that lies, which is worse than a control that is
   * missing. Measured against the real CLI on 2026-08-31: switching into bypass
   * from a session launched without the flag throws every time; the same switch
   * on a session launched WITH it succeeds and the tool then actually runs.
   *
   * Resolves true when the mode is live, false when the provider refused. The
   * caller owns what the user is told; this function owns only the truth. */
  async setPermissionMode(mode: PermissionModeName): Promise<boolean> {
    if (!this.handle) return false;
    try {
      await this.handle.setPermissionMode(mode);
      this.mode = mode;
      return true;
    } catch (error) {
      this.hooks.onModeRefused?.(
        mode,
        error instanceof Error ? error.message : String(error),
      );
      return false;
    }
  }

  async setModel(model: string): Promise<void> {
    try {
      await this.handle?.setModel(model || undefined);
    } catch {
      // Same.
    }
  }

  /** Tear everything down: no orphaned process, no pending promise, no listener. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.broker.close();
    this.input.end();
    if (!this.abortController.signal.aborted) this.abortController.abort();
    void this.endStream();
  }

  /** Resolves when the message pump has finished. Used by tests and unload. */
  async drain(): Promise<void> {
    await this.pump?.catch(() => undefined);
  }

  private async consume(handle: Query): Promise<void> {
    try {
      for await (const message of handle) {
        if (this.disposed) break;
        this.hooks.onRawMessage?.(message);
        const delivered = deliveredKey(message, this.sentKeys);
        if (delivered !== null) this.hooks.onEvent({ kind: 'user-delivered', key: delivered, stream: null });
        if (message.type === 'system' && message.subtype === 'init') {
          this._authSource = authSourceFromApiKeySource(message.apiKeySource);
          // The tools this session has, so a refusal names only those (1.5.9).
          const tools = (message as { tools?: unknown }).tools;
          if (Array.isArray(tools)) this.toolNames = tools.filter((t): t is string => typeof t === 'string');
        }
        for (const event of this.normalizer.normalize(message)) {
          if (event.kind === 'tool-call' && event.name === 'Bash' && typeof event.input?.command === 'string' && event.input.command.includes(VAULT_SEARCH.replace('python3 ', ''))) {
            this.searchTried = true;
          }
          if (event.kind === 'rate-limit' && event.facts.window !== 'unknown') {
            this.wireStatus.set(event.facts.window, event.facts.status);
          }
          this.hooks.onEvent(event);
          if (event.kind === 'session' || event.kind === 'turn-end') void this.refreshUsage(handle);
        }
      }
    } catch (error) {
      // Teardown is not an event. dispose() aborts the controller on purpose,
      // and a view that is already gone must not be told its turn was stopped.
      if (this.disposed) {
        return;
      }
      if (error instanceof AbortError || this.abortController.signal.aborted) {
        this.hooks.onEvent({ kind: 'aborted', stream: null });
      } else {
        this.hooks.onEvent({
          kind: 'error',
          message: error instanceof Error ? error.message : String(error),
          stream: null,
        });
      }
    } finally {
      this.broker.close();
    }
  }

  /* Every plan window at once, from the SDK's usage report. See the head of
     this file: experimental, feature-detected, and silent when absent. */
  private async refreshUsage(handle: Query): Promise<void> {
    if (this.usageInFlight || this.disposed) return;
    const fn = (handle as unknown as Record<string, unknown>).usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
    if (typeof fn !== 'function') return;
    this.usageInFlight = true;
    try {
      const report = (await (fn as () => Promise<unknown>).call(handle)) as Record<string, unknown> | null;
      if (this.disposed) return;
      for (const event of usageEvents(report, this.wireStatus)) this.hooks.onEvent(event);
    } catch {
      // A refused or reshaped report is not an event; the wire still measures.
    } finally {
      this.usageInFlight = false;
    }
  }

  private buildOptions(): Options {
    const { config, launch } = this;
    const options: Options = {
      cwd: config.cwd,
      /* THE STEP LIST (1.8.0-test.9). Claude Code's TodoWrite is what the chat draws as the bot's steps; the CLI of
         SDK 0.3.226 offers its Task* tools instead unless told otherwise (measured: tools list with and without). A
         person's own setting wins. */
      env: { ...launch.env, CLAUDE_CODE_ENABLE_TASKS: launch.env.CLAUDE_CODE_ENABLE_TASKS ?? 'false' },
      pathToClaudeCodeExecutable: launch.cliPath,
      includePartialMessages: true,
      forwardSubagentText: true,
      // No system prompt of our own. The CLI preset plus the vault's own
      // CLAUDE.md / AGENTS.md and .claude/skills (loaded because settingSources
      // is left at its default, which includes 'project') is the entire
      // instruction surface.
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      canUseTool: async (toolName, input, ctx) => {
        const toolUseId = ctx.toolUseID ?? `${toolName}:${ctx.requestId}`;
        /* A QUESTION COMES DOWN THIS SAME WIRE. AskUserQuestion is a tool
           whose permission check always answers `ask`, so the questions arrive
           here as an ordinary permission request and the answer goes back as
           the allowed call's own input. There is no `request_user_dialog` for
           it; that was measured, not assumed, and the measurement is written
           out in `provider/questions.ts`. */
        const questions = parseQuestions(toolName, input);
        if (questions) {
          const answer = await this.broker.requestQuestion(
            {
              toolUseId,
              toolName,
              target: toolTarget(toolName, input),
              purpose: toolPurpose(toolName, input, config.cwd),
              title: ctx.title ?? 'A question for you',
              questions,
            },
            ctx.signal,
          );
          // No answer is not a refusal to grant a permission; it is a question
          // nobody answered, and the turn has to be told which of the two it
          // was rather than being left to time out on the CLI's park deadline.
          if (!answer) {
            return { behavior: 'deny', message: 'The user did not answer the question.' };
          }
          return { behavior: 'allow', updatedInput: answeredInput(input, answer) };
        }
        /* A SHELL COMMAND THAT ONLY LISTS OR READS THE VAULT (1.3.0) runs
           without asking, as Read, Grep and Glob do. In Ask mode (1.5.8) a
           command the check cannot prove is a read, and that shows no sign of
           writing, running code, reaching out or leaving the vault, is refused
           without a card and the bot told to use Read, Grep or Glob; only a
           risky one asks. Other modes ask as before (src/safety/readOnlyShell.ts). */
        // A chat with keys runs each command behind an exit trap (keysBefore): every check reads the command as the bot wrote it.
        const asWritten = toolName === 'Bash' ? { ...input, command: unwrapKeyGuard(input.command) } : input;
        /* What runs: in a chat with keys always the trapped command, also if the CLI handed over the input without the
           hook's change (second review: not measured yet), so an allowed command never runs without the trap. */
        const keyed = toolName === 'Bash' && Object.keys(config.keyEnv ?? {}).length > 0 && typeof asWritten.command === 'string';
        const runs = keyed ? { ...input, command: wrapForKeys(asWritten.command as string) } : input;
        if (toolName === 'Bash') {
          const rules = vaultBashRules(config.cwd);
          const base = config.cwd.replace(/\/+$/, '');
          const { existsSync } = nodeModules().fs;
          const search = vaultSearchTools({ search: existsSync(`${base}/_System/Tools/in-obsidian.py`), findEntity: existsSync(`${base}/_System/Tools/find-entity.py`) }, rules);
          // The first search across folders by words goes through Obsidian's own search instead (1.5.11).
          if (search.search && !this.searchTried && this.searchRedirects < 2 && isWordSearch(asWritten.command)) {
            this.searchRedirects += 1;
            return { behavior: 'deny', message: SEARCH_REDIRECT };
          }
          const decision = shellDecision(asWritten.command, config.cwd, config.configDir ?? '', rules, this.mode, this.toolNames, search);
          if (decision.behavior === 'allow') return { behavior: 'allow', updatedInput: runs };
          if (decision.behavior === 'refuse') return { behavior: 'deny', message: decision.message };
        }
        const choice = await this.broker.request(
          {
            toolUseId,
            toolName,
            target: toolTarget(toolName, asWritten),
            purpose: toolPurpose(toolName, asWritten, config.cwd),
            title: ctx.title ?? `Claude wants to run ${toolName}`,
          },
          ctx.signal,
        );
        // A command behind the exit trap saves no "always allow" rule: the rule would be made from the trap, not the command.
        const trapped = keyed || asWritten.command !== input.command;
        return toPermissionAnswer(choice, runs, trapped ? undefined : ctx.suggestions);
      },
    };
    /* Keys files, other plugins' settings and Obsidian's config are never read
       without asking: Claude Code's Read, Grep and Glob run unprompted in Ask
       mode, and the working folder is the vault (src/safety/secrets.ts). */
    options.disallowedTools = [...secretReadDeny(config.configDir), ...pluginWriteDeny(config.configDir, PLUGIN_ID), ...sharedConfigWriteDeny()];
    /* THE STEP LIST (1.8.0-test.9): TodoWrite only writes the bot's own list, so it never asks. Measured on the CLI
       2.1.333 the plugin finds on PATH: without it in the allowed tools the session has neither TodoWrite nor the
       Task* list tools, whatever CLAUDE_CODE_ENABLE_TASKS says; with it and the switch below, TodoWrite is there. */
    options.allowedTools = [...(options.allowedTools ?? []), 'TodoWrite'];
    /* A BOT'S OWN WORDS, after Claude Code's: its role and memory come from
       its files in the vault, never from the plugin (src/bots/). A plain chat
       sends none. The lead also gets every other bot as a helper. */
    if (config.instructions) options.systemPrompt = { type: 'preset', preset: 'claude_code', append: config.instructions };
    if (config.agents && Object.keys(config.agents).length) options.agents = config.agents;
    /* Obsidian itself: what is open, and opening a note. Allowed without asking, because they only look and open. */
    if (config.obsidian) {
      this.obsidianInstance = obsidianServer(config.obsidian);
      options.mcpServers = { ...(options.mcpServers ?? {}), [OBSIDIAN_SERVER]: this.obsidianInstance };
      options.allowedTools = [...(options.allowedTools ?? []), ...OBSIDIAN_TOOLS, ...(config.obsidian.messageBot ? [MESSAGE_BOT_TOOL] : []), ...(config.obsidian.trackPromise ? [TRACK_PROMISE_TOOL] : []), ...(config.obsidian.addConnector ? [ADD_CONNECTOR_TOOL] : []), ...(config.obsidian.addKey ? [ADD_KEY_TOOL] : []), ...(config.obsidian.setSessionGoal ? [SET_GOAL_TOOL] : []), ...(config.obsidian.startAgentSession ? AGENT_SESSION_TOOLS : [])];
    }
    /* THE PLUGIN'S CONNECTORS (0.42.0), keys filled in, beside the person's
       own from Claude Code's settings and their Claude account. Their tools
       ask first like any other, as the mode says. */
    if (config.connectors && Object.keys(config.connectors).length) {
      options.mcpServers = { ...serversWithoutKeys(config.connectors, config.keyEnv), ...(options.mcpServers ?? {}) };
    }
    /* CLAUDE IN CHROME (1.8.0-test.12, feedback: "this is a big flaw and we need to add this capabilities to the plugin!!").
       The CLI's own --chrome switch (measured on the bundled 2.1.226 and on 2.1.333: "Enable Claude in Chrome
       integration") gives the session the extension's tools through the helper the extension installs. The tools ask
       first like any other, as the mode says; Chrome asks per site on its side too. */
    if (config.chrome) {
      options.extraArgs = { ...(options.extraArgs ?? {}), chrome: null };
      /* THE BOT STOPS BEFORE A SECRET (1.8.0-test.15, ICOR-35): a step that would read a password or token field is
         denied, and secrets a page shows are hidden before the model reads them, in every mode (browserGuard.ts). */
      options.hooks = mergeHooks(options.hooks, browserGuardHooks());
    }
    /* THE PERSON'S KEYS (1.8.0-test.34, ICOR-81): every tool's output has them hidden before the model reads it. On
       every session, also one without keys of its own: a key can show in a file another bot's script wrote. */
    options.hooks = mergeHooks(options.hooks, keyGuardHooks({ hasKeys: Object.keys(config.keyEnv ?? {}).length > 0, mode: () => this.mode }));
    /* FINDABLE BY NAME (1.8.0-test.13, ICOR-37). Measured on the CLI 2.1.333: a session the SDK starts registers in
       ~/.claude/sessions/<pid>.json under a name made from the folder ("my-icor-for-life-4c", nameSource "derived"),
       and that name is what ListAgents shows and SendMessage takes. The CLI's own --name sets it (nameSource "user"),
       also when a session is resumed; the SDK's `title` sets it only for a new session. */
    if (config.sessionName?.trim()) options.extraArgs = { ...(options.extraArgs ?? {}), name: config.sessionName.trim() };
    if (config.model) options.model = config.model;
    if (config.effort) options.effort = config.effort;
    if (config.resumeSessionId) options.resume = config.resumeSessionId;
    if (this.hooks.onStderr) options.stderr = this.hooks.onStderr;
    // The launch permissions are decided in one pure place; see launch.ts for
    // why the flag is armed regardless of the mode, and what it does not do.
    const guards = launchPermissions(config.permissionMode);
    options.permissionMode = guards.permissionMode;
    options.allowDangerouslySkipPermissions = guards.allowDangerouslySkipPermissions;
    return options;
  }
}

/* THE VAULT'S OWN ALLOW RULES (1.3.1): Claude Code's project settings, read
   fresh for each question so an edit counts at once. Claude Code applies them
   to a command on its own; a chained command reaches canUseTool, where each
   piece may be one of them (src/safety/readOnlyShell.ts). */
function vaultBashRules(cwd: string): string[] {
  const read = (name: string): string | null => {
    try {
      return nodeModules().fs.readFileSync(`${cwd.replace(/\/+$/, '')}/.claude/${name}`, 'utf8');
    } catch {
      return null;
    }
  };
  return [...bashAllowRules(read('settings.json')), ...bashAllowRules(read('settings.local.json'))];
}


/** The well a command_lifecycle "started" names (and forgets it), or null for any other message (1.8.0-test.7). */
export function deliveredKey(message: unknown, sent: Map<string, string>): string | null {
  if (!message || typeof message !== 'object') return null;
  const m = message as { type?: unknown; state?: unknown; command_uuid?: unknown };
  if (m.type !== 'command_lifecycle' || m.state !== 'started' || typeof m.command_uuid !== 'string') return null;
  const key = sent.get(m.command_uuid);
  if (key === undefined) return null;
  sent.delete(m.command_uuid);
  return key;
}
