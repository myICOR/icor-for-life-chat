/* The one translator between the Agent SDK's wire types and the plugin's own
 * ChatEvent union. An SDK upgrade touches this file and nothing else.
 *
 * Two rules hold everywhere below:
 *   - An unrecognised message shape yields no events. It never throws. The SDK
 *     is pre-1.0 and adds message types between patch releases; a chat that
 *     dies on an unknown frame is a chat that dies on a Tuesday.
 *   - Tool calls are read from the completed assistant message, never from
 *     partial stream events. A tool whose input arrives in fragments therefore
 *     renders once, complete, instead of repeatedly half-formed. */

import type { ChatEvent, PermissionModeName, RateLimitFacts, StepItem, TurnUsage } from '../../model/types';
import { resultDetail, resultOutput, toolPurpose, toolTarget } from '../tooling';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function usageFrom(msg: Record<string, unknown>): TurnUsage {
  const u = isRecord(msg.usage) ? msg.usage : {};
  const input = num(u.input_tokens);
  const output = num(u.output_tokens);
  const cacheRead = num(u.cache_read_input_tokens);
  const cacheCreate = num(u.cache_creation_input_tokens);
  return {
    inputTokens: input + cacheCreate,
    outputTokens: output,
    cacheReadTokens: cacheRead,
    totalTokens: input + cacheCreate + cacheRead + output,
    costUsd: num(msg.total_cost_usd),
  };
}

function rateLimitFrom(info: Record<string, unknown>): RateLimitFacts {
  const window = str(info.rateLimitType);
  const allowed: RateLimitFacts['window'][] = [
    'five_hour',
    'seven_day',
    'seven_day_opus',
    'seven_day_sonnet',
    'overage',
  ];
  const status = str(info.status);
  return {
    window: allowed.includes(window as RateLimitFacts['window'])
      ? (window as RateLimitFacts['window'])
      : 'unknown',
    utilization: typeof info.utilization === 'number' ? info.utilization : null,
    resetsAt: typeof info.resetsAt === 'number' ? info.resetsAt : null,
    status:
      status === 'allowed_warning' || status === 'rejected' || status === 'allowed'
        ? status
        : 'allowed',
  };
}

const PERMISSION_MODES: PermissionModeName[] = [
  'default',
  'plan',
  'acceptEdits',
  'bypassPermissions',
];

export class Normalizer {
  /** Message id of the assistant turn currently streaming, for block keys. */
  private streamingMessageId: string | null = null;
  /** The session's own model, so modelUsage can be read for the main loop. */
  private sessionModel: string | null = null;
  /** The working directory, so a purpose line can show a vault-relative path. A replay has no init message to say it, so the reader passes it in (1.4.0). */
  private cwd: string;
  /** Tool-use ids known to be Task spawns, so their results close a subagent. */
  private readonly taskSpawns = new Set<string>();
  /** Background tasks (not subagents) the CLI has started and not yet ended. */
  private readonly backgroundTasks = new Set<string>();
  /** Bash calls sent to the background whose end has not been read yet (1.8.0-test.21): a stored notification ends them once. */
  private readonly backgroundCalls = new Set<string>();
  /* SUBAGENTS THAT RUN IN THE BACKGROUND (1.8.0). The Agent tool answers at once
     for these ("Async agent launched"), the parent's turn goes on and ends, and
     the subagent ends later with its own task_notification. Until 1.8.0 the
     spawn tool's result closed every subagent, so a background one read DONE
     the moment it started and its chip left with the next message. */
  private readonly backgroundSpawns = new Set<string>();
  /** The CLI's task id for a spawn, to the tool-use id the subagent is known by. Kept after it ends: a helper can be continued. */
  private readonly taskToSpawn = new Map<string, string>();
  /* A HELPER CAN BE CONTINUED (1.8.0-test.8). Measured on the CLI of SDK 0.3.226: SendMessage to a helper that
     reported answers {"success":true,"message":"… resumed it in the background …","resumedAgentId":"<task id>"},
     the CLI sends task_started again with the SAME task id and the SendMessage's tool-use id, the helper's new
     messages arrive tagged with its ORIGINAL spawn id, and its end is a second task_notification under the
     SendMessage's tool-use id. To a helper still at work the answer is "Message queued for delivery … at its next
     tool round". */
  /** What each helper was sent to do, by spawn id: a continued helper's row and chip say it again. */
  private readonly spawnDescription = new Map<string, string>();
  /** A helper's own name (the Agent tool's `name`), which SendMessage may use instead of its id. */
  private readonly spawnByName = new Map<string, string>();
  /** SendMessage calls not answered yet: whom they were for and what they said. */
  private readonly sends = new Map<string, { to: string; message: string }>();
  /** The call that continued a helper, to the helper: its notification and anything tagged with it are that helper's. */
  private readonly viaToSpawn = new Map<string, string>();
  /** Calls made inside a helper, to that helper: a background command it starts is a row in ITS work, not in the chat. */
  private readonly callStream = new Map<string, string>();
  /* A HELPER THIS READER NEVER SAW, CONTINUED (1.8.0-test.9, Asana "a continued helper's chip shows 0 s, a stale view,
     then disappears"). In a long session the reader is often younger than the helper: the session was started again
     (a reload, a switch of app or model, a restart after an error) and the helper was read back, not watched. Then
     the CLI's task_started for the SendMessage names a task this reader does not know. It is a continuation all the
     same: it opens under the SendMessage's id (the chat adopts it by its task id), runs in the background, and the
     SendMessage's own answer ("resumed it in the background") is NOT its end. Before, that answer closed it at once:
     the chip read "done · 0 s", its view stood still, and once seen the chip left while the helper worked on. */
  private readonly unknownContinued = new Set<string>();

  constructor(cwd = '') {
    this.cwd = cwd;
  }
  /**
   * How many content blocks of a given assistant message have already arrived.
   *
   * The CLI does not deliver one assistant message as one frame. Measured on
   * 2.1.x: a message whose content is [thinking, text] arrives as TWO frames of
   * one block each, both carrying the same `message.id`, and each frame's own
   * `content` array restarts at 0. The array position inside a frame is
   * therefore NOT the block's identity, while the stream's `content_block`
   * index - which is message-wide - is. Without this cursor the text block was
   * `msg:1` on the streaming path and `msg:0` on the final path, the streamed
   * node never received its own `text-final`, and the reply rendered twice:
   * once raw, once as a card. Frames are disjoint slices of one message, in
   * order, which is what makes a running count the right cursor; a CLI that
   * ever re-sent a block already delivered would need a different rule here.
   */
  private readonly blocksSeen = new Map<string, number>();

  /** Translate one SDK message. Never throws; unknown shapes return []. */
  normalize(raw: unknown): ChatEvent[] {
    try {
      return this.dispatch(raw);
    } catch {
      return [];
    }
  }

  private dispatch(raw: unknown): ChatEvent[] {
    if (!isRecord(raw)) return [];
    const parent = str(raw.parent_tool_use_id);
    /* Work tagged with a spawn this reader never saw, while exactly one helper it never saw is continued: that
       helper's (the CLI tags a continued helper's work with its ORIGINAL spawn id). */
    if (parent !== null && this.unknownContinued.size === 1 && !this.viaToSpawn.has(parent) && !this.taskSpawns.has(parent) && !this.spawnDescription.has(parent)) {
      const only = [...this.unknownContinued][0];
      if (only && only !== parent) this.viaToSpawn.set(parent, only);
    }
    // A continued helper's work is its own, whichever of its calls the CLI tags it with.
    const stream = parent !== null ? this.viaToSpawn.get(parent) ?? parent : null;
    switch (raw.type) {
      case 'system':
        return this.system(raw, stream);
      case 'stream_event':
        return this.partial(raw, stream);
      case 'assistant':
        return this.assistant(raw, stream);
      case 'user':
        return this.user(raw, stream);
      case 'result':
        return this.result(raw);
      case 'rate_limit_event': {
        const info = isRecord(raw.rate_limit_info) ? raw.rate_limit_info : null;
        return info ? [{ kind: 'rate-limit', facts: rateLimitFrom(info), stream: null }] : [];
      }
      default:
        return [];
    }
  }

  private system(raw: Record<string, unknown>, stream: string | null): ChatEvent[] {
    if (raw.subtype === 'init') {
      const mode = str(raw.permissionMode);
      this.sessionModel = str(raw.model);
      this.cwd = str(raw.cwd) ?? '';
      return [
        {
          kind: 'session',
          provider: 'claude',
          sessionId: str(raw.session_id) ?? '',
          model: str(raw.model) ?? '',
          cwd: str(raw.cwd) ?? '',
          permissionMode: PERMISSION_MODES.includes(mode as PermissionModeName)
            ? (mode as PermissionModeName)
            : 'default',
          slashCommands: Array.isArray(raw.slash_commands)
            ? raw.slash_commands.filter((c): c is string => typeof c === 'string')
            : [],
          contextWindow: null,
          mcpServers: Array.isArray(raw.mcp_servers)
            ? raw.mcp_servers.flatMap((m) => (isRecord(m) && typeof m.name === 'string' ? [{ name: m.name, status: str(m.status) ?? 'unknown' }] : []))
            : [],
          stream: null,
        },
      ];
    }
    // The CLI publishes the subagent lifecycle first-party, so nothing here
    // infers it from a tool name. Measured on 2.1.251: the spawn tool is called
    // `Agent`, not `Task`, which is exactly the kind of thing a name-sniffing
    // implementation gets wrong one release later.
    if (raw.subtype === 'task_started') {
      const agentId = str(raw.tool_use_id) ?? str(raw.task_id);
      if (!agentId) return [];
      // The spawn tool_use arrives FIRST and already carries subagent_type,
      // description and prompt, so whichever signal lands first owns the open
      // and the other is dropped. Measured: without this the same agent opened
      // twice, once per signal.
      if (this.taskSpawns.has(agentId)) return this.learnTaskId(raw, agentId, stream);
      /* The same task again under another call: a helper that reported, continued (SendMessage). A real resume:
         the CLI started its task. */
      const known = this.taskToSpawn.get(str(raw.task_id) ?? '');
      if (known && known !== agentId) return this.resume(known, agentId, str(raw.prompt) ?? this.sends.get(agentId)?.message ?? '');
      /* A SendMessage starting a task this reader does not know: a helper read back before this session, continued
         (1.8.0-test.9). In the background, ended only by its own notification. */
      if (this.sends.has(agentId)) {
        this.taskSpawns.add(agentId);
        this.backgroundSpawns.add(agentId);
        this.unknownContinued.add(agentId);
        const send = this.sends.get(agentId);
        return [
          {
            kind: 'subagent-start',
            agentId,
            agentType: str(raw.subagent_type) ?? 'agent',
            description: str(raw.description) ?? '',
            task: str(raw.prompt) ?? send?.message ?? '',
            stream,
          },
          { kind: 'subagent-update', agentId, background: true, stream },
          ...this.learnTaskId(raw, agentId, stream),
        ];
      }
      /* NOT EVERY TASK IS A SUBAGENT (2026-09-06). A Bash call sent with
         `run_in_background` and a task the CLI starts on its own both arrive
         as task_started with a task_type and no subagent_type. Opening a
         subagent for those put a "bot" tab on a shell command; they are rows
         in the tool list, and this event is what keeps such a row running
         until its notification lands. A subagent is one the CLI names as one. */
      if (str(raw.subagent_type) === null) {
        this.backgroundTasks.add(agentId);
        return [this.taskUpdate(raw, 'running', stream)];
      }
      this.taskSpawns.add(agentId);
      return [
        {
          kind: 'subagent-start',
          agentId,
          agentType: str(raw.subagent_type) ?? 'agent',
          description: str(raw.description) ?? '',
          task: str(raw.prompt) ?? '',
          stream,
        },
        ...this.learnTaskId(raw, agentId, stream),
      ];
    }
    /* A foreground subagent sent to the background (Ctrl+B, Query.backgroundTasks),
       or one that started there: the CLI says so on its task. */
    if (raw.subtype === 'task_updated') {
      const patch = isRecord(raw.patch) ? raw.patch : null;
      const agentId = this.taskToSpawn.get(str(raw.task_id) ?? '');
      if (!patch || !agentId || patch.is_backgrounded !== true) return [];
      return this.markBackground(agentId, stream);
    }
    /* The level signal: every live background task after a change. A spawn
       whose task is in it runs in the background. */
    if (raw.subtype === 'background_tasks_changed') {
      const out: ChatEvent[] = [];
      for (const task of Array.isArray(raw.tasks) ? raw.tasks : []) {
        const agentId = isRecord(task) ? this.taskToSpawn.get(str(task.task_id) ?? '') : undefined;
        if (agentId) out.push(...this.markBackground(agentId, stream));
      }
      return out;
    }
    if (raw.subtype === 'task_notification') {
      const helper = this.helperFor(str(raw.tool_use_id), str(raw.task_id));
      if (helper) return this.helperEnd(helper, raw.status === 'completed');
      const agentId = str(raw.tool_use_id) ?? str(raw.task_id);
      if (!agentId) return [];
      if (!this.taskSpawns.has(agentId)) {
        // A background task ending, or a task nothing opened: either way it
        // is a row's end, never a subagent's.
        this.backgroundTasks.delete(agentId);
        this.backgroundCalls.delete(agentId);
        const status = raw.status === 'completed' ? 'completed' : raw.status === 'stopped' ? 'stopped' : 'failed';
        return [this.taskUpdate(raw, status, stream)];
      }
      this.taskSpawns.delete(agentId);
      this.backgroundSpawns.delete(agentId);
      return [{ kind: 'subagent-end', agentId, ok: raw.status === 'completed', stream }];
    }
    if (raw.subtype === 'task_progress') {
      // Progress on a background task keeps its row's summary current.
      // Subagent progress is not shown here: the subagent tab carries it.
      const agentId = str(raw.tool_use_id) ?? str(raw.task_id);
      if (!agentId || !this.backgroundTasks.has(agentId)) return [];
      return [this.taskUpdate(raw, 'running', stream)];
    }
    if (raw.subtype === 'compact_boundary') {
      const meta = isRecord(raw.compact_metadata) ? raw.compact_metadata : {};
      return [
        {
          kind: 'compact-boundary',
          preTokens: num(meta.pre_tokens),
          postTokens: typeof meta.post_tokens === 'number' ? meta.post_tokens : null,
          stream,
        },
      ];
    }
    return [];
  }

  private partial(raw: Record<string, unknown>, stream: string | null): ChatEvent[] {
    const event = isRecord(raw.event) ? raw.event : null;
    if (!event) return [];
    switch (event.type) {
      case 'message_start': {
        const message = isRecord(event.message) ? event.message : null;
        this.streamingMessageId = message ? str(message.id) : null;
        return [];
      }
      case 'content_block_start': {
        const block = isRecord(event.content_block) ? event.content_block : null;
        const id = this.blockId(num(event.index));
        if (!block || !id) return [];
        if (block.type === 'text') return [{ kind: 'text-open', blockId: id, stream }];
        if (block.type === 'thinking' || block.type === 'redacted_thinking') {
          return [{ kind: 'thinking-open', blockId: id, stream }];
        }
        return [];
      }
      case 'content_block_delta': {
        const delta = isRecord(event.delta) ? event.delta : null;
        const id = this.blockId(num(event.index));
        if (!delta || !id) return [];
        if (delta.type === 'text_delta') {
          const text = str(delta.text);
          return text ? [{ kind: 'text-delta', blockId: id, text, stream }] : [];
        }
        if (delta.type === 'thinking_delta') {
          const text = str(delta.thinking);
          return text ? [{ kind: 'thinking-delta', blockId: id, text, stream }] : [];
        }
        return [];
      }
      default:
        return [];
    }
  }

  private blockId(index: number): string | null {
    return this.streamingMessageId ? `${this.streamingMessageId}:${index}` : null;
  }

  private assistant(raw: Record<string, unknown>, stream: string | null): ChatEvent[] {
    const message = isRecord(raw.message) ? raw.message : null;
    if (!message) return [];
    const messageId = str(message.id) ?? this.streamingMessageId ?? '';
    const content = Array.isArray(message.content) ? message.content : [];
    // Where this frame's blocks sit in the MESSAGE, not in the frame.
    const offset = this.blocksSeen.get(messageId) ?? 0;
    this.blocksSeen.set(messageId, offset + content.length);
    const out: ChatEvent[] = [];
    content.forEach((blockRaw, index) => {
      if (!isRecord(blockRaw)) return;
      const blockId = `${messageId}:${offset + index}`;
      if (blockRaw.type === 'text') {
        out.push({ kind: 'text-final', blockId, text: str(blockRaw.text) ?? '', stream });
      } else if (blockRaw.type === 'thinking') {
        out.push({ kind: 'thinking-final', blockId, text: str(blockRaw.thinking) ?? '', stream });
      } else if (blockRaw.type === 'tool_use') {
        const id = str(blockRaw.id);
        const name = str(blockRaw.name) ?? 'tool';
        if (!id) return;
        const input = isRecord(blockRaw.input) ? blockRaw.input : {};
        if (stream !== null) this.callStream.set(id, stream);
        out.push({
          kind: 'tool-call',
          toolUseId: id,
          name,
          target: toolTarget(name, input),
          purpose: toolPurpose(name, input, this.cwd),
          input,
          stream,
        });
        // Fallback for a CLI that does not publish task_started: open the
        // subagent from the spawn tool itself. Guarded so the first-party
        // event, when it arrives, does not open a second one.
        if ((name === 'Task' || name === 'Agent') && !this.taskSpawns.has(id)) {
          this.taskSpawns.add(id);
          out.push({
            kind: 'subagent-start',
            agentId: id,
            agentType: str(input.subagent_type) ?? 'agent',
            description: str(input.description) ?? '',
            task: str(input.prompt) ?? '',
            stream,
          });
        }
        if (name === 'Task' || name === 'Agent') {
          this.spawnDescription.set(id, str(input.description) ?? '');
          const own = str(input.name);
          if (own) this.spawnByName.set(own, id);
        }
        if (name === 'SendMessage') this.sends.set(id, { to: str(input.to) ?? '', message: str(input.message) ?? '' });
        if (name === 'Bash' && input.run_in_background === true) this.backgroundCalls.add(id);
        // The bot's step list, as it stands now (1.8.0-test.9): the card shows it.
        if (name === 'TodoWrite') {
          const steps = stepsFromTodos(input.todos);
          if (steps) out.push({ kind: 'steps', key: id, steps, stream });
        }
        // The model asked for the background in so many words.
        if ((name === 'Task' || name === 'Agent') && input.run_in_background === true) out.push(...this.markBackground(id, stream));
      }
    });
    return out;
  }

  /** The CLI's task id for a subagent: kept for the level signal, and told once so the task can be stopped. */
  private learnTaskId(raw: Record<string, unknown>, agentId: string, stream: string | null): ChatEvent[] {
    const taskId = str(raw.task_id);
    if (!taskId || this.taskToSpawn.has(taskId)) return [];
    this.taskToSpawn.set(taskId, agentId);
    return [{ kind: 'subagent-update', agentId, taskId, stream }];
  }

  /** The task id a launch answer names, when nothing said it before. */
  private learnLaunchId(spawnId: string, content: unknown, structured: unknown, stream: string | null): ChatEvent[] {
    const fromResult = isRecord(structured) ? str(structured.agentId) : null;
    const taskId = fromResult ?? /\bagentId:\s*([A-Za-z0-9_-]+)/.exec(resultOutput(content))?.[1] ?? null;
    if (!taskId || this.taskToSpawn.has(taskId)) return [];
    this.taskToSpawn.set(taskId, spawnId);
    return [{ kind: 'subagent-update', agentId: spawnId, taskId, stream }];
  }

  /** Once per subagent: it runs in the background. */
  private markBackground(agentId: string, stream: string | null): ChatEvent[] {
    if (!this.taskSpawns.has(agentId) || this.backgroundSpawns.has(agentId)) return [];
    this.backgroundSpawns.add(agentId);
    return [{ kind: 'subagent-update', agentId, background: true, stream }];
  }

  /** The helper a notification or a message is about: by the call that continued it, its spawn, or its task id. */
  private helperFor(toolUseId: string | null, taskId: string | null): string | null {
    if (toolUseId && this.viaToSpawn.has(toolUseId)) return this.viaToSpawn.get(toolUseId) ?? null;
    if (toolUseId && this.spawnDescription.has(toolUseId)) return toolUseId;
    if (toolUseId && this.taskSpawns.has(toolUseId)) return toolUseId;
    if (taskId && this.taskToSpawn.has(taskId)) return this.taskToSpawn.get(taskId) ?? null;
    return null;
  }

  /** A helper's round is over. Once: a second notice of the same end (a replayed one) changes nothing. */
  private helperEnd(agentId: string, ok: boolean): ChatEvent[] {
    if (!this.taskSpawns.has(agentId)) return [];
    this.taskSpawns.delete(agentId);
    this.backgroundSpawns.delete(agentId);
    this.unknownContinued.delete(agentId);
    return [{ kind: 'subagent-end', agentId, ok, stream: null }];
  }

  /** A helper that reported works again: a new round of it, in the background, until its next notification. */
  private resume(agentId: string, via: string, task: string): ChatEvent[] {
    if (this.viaToSpawn.get(via) === agentId) return [];
    this.viaToSpawn.set(via, agentId);
    const description = this.spawnDescription.get(agentId) ?? '';
    if (this.taskSpawns.has(agentId)) {
      // Still at work by our count (its end never came): the words go to it, no second chip.
      return [{ kind: 'subagent-message', agentId, via, text: task, description, stream: null }];
    }
    this.taskSpawns.add(agentId);
    this.backgroundSpawns.add(agentId);
    return [{ kind: 'subagent-resume', agentId, via, task, description, stream: null }];
  }

  /**
   * SendMessage's answer. A helper of this conversation that reported and is resumed opens again; one still at work
   * gets the words in its work. A failed send, or one to anything else (another session, the main conversation, a
   * name nobody here has), opens nothing.
   */
  private sendAnswered(id: string, ok: boolean, content: unknown, structured: unknown): ChatEvent[] {
    const send = this.sends.get(id);
    if (!send) return [];
    this.sends.delete(id);
    if (!ok) return [];
    const answer = isRecord(structured) ? structured : parseJsonObject(resultOutput(content));
    if (!answer || answer.success === false) return [];
    const message = str(answer.message) ?? '';
    const resumedId = str(answer.resumedAgentId);
    const agentId = (resumedId ? this.taskToSpawn.get(resumedId) : undefined)
      ?? this.taskToSpawn.get(send.to) ?? this.spawnByName.get(send.to) ?? (this.spawnDescription.has(send.to) ? send.to : undefined);
    // The call itself opened it (a helper this reader never saw, continued): nothing more to say.
    if (!agentId || agentId === id) return [];
    if (resumedId || /\bresum(ed|ing)\b/i.test(message)) return this.resume(agentId, id, send.message);
    if (/\b(queued|delivered|will (read|see) it)\b/i.test(message)) {
      this.viaToSpawn.set(id, agentId);
      return [{ kind: 'subagent-message', agentId, via: id, text: send.message, description: this.spawnDescription.get(agentId) ?? '', stream: null }];
    }
    return [];
  }

  /**
   * A task notification as the stored session keeps it: a user message of `<task-notification>` tags. A replay has no
   * system message for it, so a background helper read back ended nowhere (and the tags showed as the person's words).
   */
  private storedNotification(text: string): ChatEvent[] {
    const tag = (name: string): string | null => {
      const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text);
      return m?.[1]?.trim() || null;
    };
    const helper = this.helperFor(tag('tool-use-id'), tag('task-id'));
    if (helper) return this.helperEnd(helper, tag('status') === 'completed');
    /* A background command's end, as stored (1.8.0-test.21, ICOR-68): its row read back stops running here, at the
       notification's time, rather than standing "running" for good. */
    const toolUseId = tag('tool-use-id');
    if (!toolUseId || !this.backgroundCalls.has(toolUseId)) return [];
    this.backgroundCalls.delete(toolUseId);
    const said = tag('status');
    const status = said === 'completed' ? 'completed' : said === 'stopped' || said === 'killed' ? 'stopped' : 'failed';
    return [{
      kind: 'task-update', toolUseId, taskId: tag('task-id') ?? toolUseId, status, description: '', taskType: '',
      summary: tag('summary') ?? '', outputFile: tag('output-file') ?? '', stream: this.callStream.get(toolUseId) ?? null,
    }];
  }

  private taskUpdate(
    raw: Record<string, unknown>,
    status: 'running' | 'completed' | 'failed' | 'stopped',
    stream: string | null,
  ): ChatEvent {
    // Started inside a helper (measured: a helper's long command arrives as a local_bash task on the main wire).
    const own = this.callStream.get(str(raw.tool_use_id) ?? '');
    if (own) stream = own;
    return {
      kind: 'task-update',
      toolUseId: str(raw.tool_use_id),
      taskId: str(raw.task_id) ?? str(raw.tool_use_id) ?? '',
      status,
      description: str(raw.description) ?? '',
      taskType: str(raw.task_type) ?? '',
      summary: str(raw.summary) ?? '',
      outputFile: str(raw.output_file) ?? '',
      stream,
    };
  }

  private user(raw: Record<string, unknown>, stream: string | null): ChatEvent[] {
    const message = isRecord(raw.message) ? raw.message : null;
    if (!message) return [];
    const content = message.content;
    if (typeof content === 'string' && stream === null && isTaskNotification(content)) return this.storedNotification(content);
    if (!Array.isArray(content)) return [];
    const out: ChatEvent[] = [];
    for (const blockRaw of content) {
      if (isRecord(blockRaw) && blockRaw.type === 'text' && stream === null && isTaskNotification(str(blockRaw.text) ?? '')) {
        out.push(...this.storedNotification(str(blockRaw.text) ?? ''));
        continue;
      }
      if (!isRecord(blockRaw) || blockRaw.type !== 'tool_result') continue;
      const id = str(blockRaw.tool_use_id);
      if (!id) continue;
      const ok = blockRaw.is_error !== true;
      out.push({
        kind: 'tool-result',
        toolUseId: id,
        ok,
        detail: resultDetail(blockRaw.content),
        output: resultOutput(blockRaw.content),
        stream,
      });
      const wasSend = this.sends.has(id);
      if (wasSend) out.push(...this.sendAnswered(id, ok, blockRaw.content, raw.tool_use_result ?? raw.toolUseResult));
      // The helper's own id, from its launch answer ("agentId: …"): a replay has no task_started to say it.
      if (this.spawnDescription.has(id) && ok) out.push(...this.learnLaunchId(id, blockRaw.content, raw.tool_use_result ?? raw.toolUseResult, stream));
      // A SendMessage's answer is never a helper's end, whatever it opened (1.8.0-test.9).
      if (this.taskSpawns.has(id) && !wasSend) {
        /* A background spawn's result is "launched", not "finished": the
           subagent ends with its task_notification. Where the CLI gave no
           earlier sign (no run_in_background in the input, no task update),
           the launch result's own words are the last one. */
        if (ok && !this.backgroundSpawns.has(id) && isAsyncLaunch(blockRaw.content)) out.push(...this.markBackground(id, stream));
        if (this.backgroundSpawns.has(id)) continue;
        this.taskSpawns.delete(id);
        out.push({ kind: 'subagent-end', agentId: id, ok, stream });
      }
    }
    return out;
  }

  private result(raw: Record<string, unknown>): ChatEvent[] {
    // A message never spans a turn boundary, so the cursors die with the turn.
    this.blocksSeen.clear();
    return [
      {
        kind: 'turn-end',
        usage: usageFrom(raw),
        contextWindow: contextWindowFor(raw.modelUsage, this.sessionModel),
        durationMs: num(raw.duration_ms),
        isError: raw.is_error === true,
        text: str(raw.result) ?? '',
        stream: null,
      },
    ];
  }
}

/**
 * The model's context window, read from the provider's own per-model usage
 * record. Returns null rather than a guess: a context percentage with an
 * invented denominator is worse than no percentage at all.
 */
export function contextWindowFor(modelUsage: unknown, sessionModel: string | null): number | null {
  if (!isRecord(modelUsage)) return null;
  const entries = Object.entries(modelUsage).filter(
    (pair): pair is [string, Record<string, unknown>] => isRecord(pair[1]),
  );
  if (entries.length === 0) return null;
  const exact = sessionModel ? entries.find(([key]) => key === sessionModel) : undefined;
  const chosen = exact ?? entries[0];
  if (!chosen) return null;
  const window = chosen[1].contextWindow;
  return typeof window === 'number' && window > 0 ? window : null;
}

/**
 * The user's own words in a stored message, or null when there are none.
 *
 * Replay needs this and the live stream does not: live user turns are rendered
 * from the send that created them, so teaching the Normalizer to emit them
 * would double every well in a live conversation. Kept pure and separate for
 * exactly that reason.
 *
 * A user message carrying tool_result blocks is the transport answering a tool
 * call, not a person typing, and never produces a well.
 */
export function userTextOf(raw: unknown): string | null {
  if (!isRecord(raw)) return null;
  if (raw.type !== 'user') return null;
  if (str(raw.parent_tool_use_id) !== null) return null;
  const message = raw.message;
  if (!isRecord(message)) return null;
  const content = message.content;
  if (typeof content === 'string') {
    const text = content.trim();
    // The CLI telling the bot a background task ended is not a person typing (1.8.0-test.8).
    if (isTaskNotification(text)) return null;
    return text.length > 0 ? text : null;
  }
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const block of content) {
    if (!isRecord(block)) continue;
    // The transport answering a tool call is not a person typing.
    if (block.type === 'tool_result') return null;
    if (block.type !== 'text') continue;
    const text = str(block.text);
    if (text && isTaskNotification(text)) continue;
    if (text) parts.push(text);
  }
  const joined = parts.join('\n').trim();
  return joined.length > 0 ? joined : null;
}

/** The CLI's notice that a background task ended, as a stored session keeps it. */
export function isTaskNotification(text: string): boolean {
  return /^\s*<task-notification>/.test(text);
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  const t = text.trim();
  if (!t.startsWith('{')) return null;
  try {
    const v: unknown = JSON.parse(t);
    return isRecord(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * The Agent tool's answer for a subagent it started in the background, as the
 * CLI words it (measured on 2.1.x: "Async agent launched successfully. … The
 * agent is working in the background."). Read only when nothing else on the
 * stream said so first, and only at the start of the result.
 */
export function isAsyncLaunch(content: unknown): boolean {
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((b) => (isRecord(b) && typeof b.text === 'string' ? b.text : '')).join('\n')
      : '';
  return /\b(async agent launched|agent is (working|running) in the background|running in the background)\b/i.test(text.slice(0, 600));
}

/** TodoWrite's `todos` as the step list (1.8.0-test.9). Null when it holds no list. */
export function stepsFromTodos(todos: unknown): StepItem[] | null {
  if (!Array.isArray(todos)) return null;
  const steps: StepItem[] = [];
  for (const t of todos) {
    if (!isRecord(t)) continue;
    const text = (str(t.content) ?? '').trim();
    if (!text) continue;
    const status = t.status === 'completed' ? 'done' : t.status === 'in_progress' ? 'active' : 'pending';
    steps.push({ text, active: (str(t.activeForm) ?? '').trim() || text, status });
  }
  return steps;
}
