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
import { ADD_CONNECTOR_TOOL, ASK_BOT_TOOL, OBSIDIAN_SERVER, OBSIDIAN_TOOLS, obsidianServer } from './obsidianTools';
import { Normalizer } from './normalize';
import { toolPurpose, toolTarget } from '../tooling';
import { launchPermissions } from './launch';
import { ApprovalBroker, toPermissionAnswer } from './permissions';
import { answeredInput, parseQuestions } from '../questions';
import type {
  ApprovalChoice, AuthSource, ProviderSession, QuestionAnswer, SessionConfig, SessionHooks,
  SessionImage,
} from '../types';
import type { EffortName, ModelChoice, PermissionModeName, RateLimitFacts } from '../../model/types';
import { usageEvents } from './usage';
import { authSourceFromApiKeySource } from './authSource';
import { secretReadDeny } from '../../safety/secrets';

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
  private handle: Query | null = null;
  /** The Obsidian tools' server as started, kept so a connector added later never drops it. */
  private obsidianInstance: ReturnType<typeof obsidianServer> | null = null;

  /** A connector just added, into this running session: the dynamic set is the connectors plus the Obsidian tools. */
  async setConnectors(servers: Record<string, McpServerConfig>): Promise<string | null> {
    const handle = this.handle;
    if (!handle) return null;
    try {
      const result = await handle.setMcpServers({ ...servers, ...(this.obsidianInstance ? { [OBSIDIAN_SERVER]: this.obsidianInstance } : {}) });
      const errors = Object.entries(result.errors ?? {});
      return errors.length ? errors.map(([n, e]) => `${n}: ${e}`).join('; ') : null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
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
  send(text: string, images: SessionImage[] = []): void {
    if (this.disposed) return;
    this.start();
    if (!this.handle) return;
    try {
      this.input.push({
        type: 'user',
        message: { role: 'user', content: userContent(text, images) },
        parent_tool_use_id: null,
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
    this.broker.close();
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
        if (message.type === 'system' && message.subtype === 'init') {
          this._authSource = authSourceFromApiKeySource(message.apiKeySource);
        }
        for (const event of this.normalizer.normalize(message)) {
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
      env: launch.env,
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
        const choice = await this.broker.request(
          {
            toolUseId,
            toolName,
            target: toolTarget(toolName, input),
            purpose: toolPurpose(toolName, input, config.cwd),
            title: ctx.title ?? `Claude wants to run ${toolName}`,
          },
          ctx.signal,
        );
        return toPermissionAnswer(choice, input, ctx.suggestions);
      },
    };
    /* Keys files, other plugins' settings and Obsidian's config are never read
       without asking: Claude Code's Read, Grep and Glob run unprompted in Ask
       mode, and the working folder is the vault (src/safety/secrets.ts). */
    options.disallowedTools = secretReadDeny(config.configDir);
    /* A BOT'S OWN WORDS, after Claude Code's: its role and memory come from
       its files in the vault, never from the plugin (src/bots/). A plain chat
       sends none. The lead also gets every other bot as a helper. */
    if (config.instructions) options.systemPrompt = { type: 'preset', preset: 'claude_code', append: config.instructions };
    if (config.agents && Object.keys(config.agents).length) options.agents = config.agents;
    /* Obsidian itself: what is open, and opening a note. Allowed without asking, because they only look and open. */
    if (config.obsidian) {
      this.obsidianInstance = obsidianServer(config.obsidian);
      options.mcpServers = { ...(options.mcpServers ?? {}), [OBSIDIAN_SERVER]: this.obsidianInstance };
      options.allowedTools = [...(options.allowedTools ?? []), ...OBSIDIAN_TOOLS, ...(config.obsidian.askBot ? [ASK_BOT_TOOL] : []), ...(config.obsidian.addConnector ? [ADD_CONNECTOR_TOOL] : [])];
    }
    /* THE PLUGIN'S CONNECTORS (0.42.0), keys filled in, beside the person's
       own from Claude Code's settings and their Claude account. Their tools
       ask first like any other, as the mode says. */
    if (config.connectors && Object.keys(config.connectors).length) {
      options.mcpServers = { ...config.connectors, ...(options.mcpServers ?? {}) };
    }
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
