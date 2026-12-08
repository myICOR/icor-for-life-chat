/* WHAT RUNS IN THE BACKGROUND (1.8.0-test.17, ICOR-57, feedback: "a major flaw").
 *
 * A bot's helpers (the Agent tool, Codex's collab agents) and its background commands (Bash with
 * `run_in_background`) outlive the turn that started them. The chat showed them only as rows inside that turn, and
 * a reload of the plugin (the "Resumed" divider) lost every sign of them. This is the list the "Running" row at the
 * top of a chat draws from: one item per helper or background command of ONE session, fed by the same events the
 * conversation draws (normalize.ts reads them from the SDK's task_started / task_progress / task_updated /
 * task_notification system messages, and from the Agent and Bash tool calls), kept per session by the plugin
 * (BackgroundRegistry) and written to the plugin's folder, so a reload brings the row back. What a reload stopped
 * says "stopped"; it never vanishes and it never pretends to run.
 *
 * Pure: no Obsidian, no DOM, no clock it does not get. */

import type { ChatEvent } from '../model/types';
import { commandGist } from '../provider/tooling';

export type WorkState = 'running' | 'waiting' | 'done' | 'failed' | 'stopped';

export interface WorkItem {
  /** The helper's spawn id (the chat's agent id), or the background command's tool call (else `task:<task id>`). */
  id: string;
  kind: 'helper' | 'command';
  /** Its short name: the Agent tool's `description`, the Bash call's `description`. */
  title: string;
  /** What it was asked (a helper's prompt) or what it runs (a command). */
  prompt: string;
  state: WorkState;
  startedAt: number;
  endedAt: number | null;
  /** The newest word on it: a progress summary, its outcome, why it stopped. */
  latest: string;
  /** The CLI's task id, when it said one. */
  taskId: string | null;
  /** It outlives the turn that started it. A foreground helper still running at the turn's end did not finish. */
  background: boolean;
  /** The plugin load that started it: one from an earlier load was stopped by the reload. */
  loadId: string;
  /** When a finished chip leaves (set when the bot's next reply is shown). Null: it stays. */
  retireAt: number | null;
}

export interface WorkSnapshot {
  v: 1;
  savedAt: number;
  items: WorkItem[];
}

/** A finished chip is seen for at least this long, even when the bot's report follows at once. */
export const LINGER_MS = 6000;

/** What a reload leaves of a running item. */
export const STOPPED_BY_RELOAD = 'Stopped when ICOR Agents reloaded';

/* A WAKE-UP WITH NOTHING TO SAY (ICOR-57). A finished background task wakes the bot for a turn of its own; when it has
   nothing for the person the CLI's model answers with a stock line, and the chat drew it as a reply. These are those
   lines, whole: a reply that only says one of them is no reply. */
const NO_OP_REPLIES = [
  'no response requested',
  'no response needed',
  'no response required',
  'no response',
  'no reply needed',
  'no reply requested',
  'no reply',
  'nothing to add',
  'nothing to report',
  'nothing further',
  'nothing new',
  'no action needed',
  'no action required',
  'no further action needed',
];

function bare(text: string): string {
  return text.trim().toLowerCase().replace(/^[\s([*_`"']+|[\s)\].!*_`"']+$/g, '').replace(/\s+/g, ' ');
}

/** A reply that says nothing: empty, or only a stock "No response requested." line. */
export function isNoOpReply(text: string): boolean {
  const b = bare(text);
  return b === '' || NO_OP_REPLIES.includes(b);
}

/** A reply worth showing and keeping: words, and not a no-op line. */
export function isShownReply(text: string): boolean {
  return !isNoOpReply(text);
}

/** Text written so far that could still turn out to be a no-op line: hold it back until it is whole. */
export function mayBecomeNoOp(partial: string): boolean {
  const b = partial.trim().toLowerCase().replace(/^[\s([*_`"']+/, '').replace(/\s+/g, ' ');
  if (b === '') return true;
  if (b.length > 40) return false;
  const cut = b.replace(/[\s)\].!*_`"']+$/, '');
  return NO_OP_REPLIES.some((p) => p.startsWith(cut));
}

function firstLine(text: string, max = 60): string {
  const line = text.trim().split('\n')[0]?.trim() ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function isFinished(state: WorkState): boolean {
  return state === 'done' || state === 'failed' || state === 'stopped';
}

/** The background work of one session. */
export class BackgroundWork {
  private readonly items = new Map<string, WorkItem>();
  /** Approvals asked inside a helper, to that helper: it waits for the person until they are answered. */
  private readonly asks = new Map<string, string>();
  private readonly listeners = new Set<() => void>();

  constructor(readonly loadId: string) {}

  /** One event's effect. Returns whether the row changed. Only a live session's events: a replay is history. */
  apply(event: ChatEvent, now = Date.now()): boolean {
    const changed = this.route(event, now);
    if (changed) this.emit();
    return changed;
  }

  private route(event: ChatEvent, now: number): boolean {
    switch (event.kind) {
      case 'subagent-start': {
        // A helper's own helpers are its work, not the chat's.
        if (event.stream !== null || this.items.has(event.agentId)) return false;
        this.items.set(event.agentId, {
          id: event.agentId,
          kind: 'helper',
          title: event.description.trim() || firstLine(event.task) || 'A helper',
          prompt: event.task,
          state: 'running',
          startedAt: event.at ?? now,
          endedAt: null,
          latest: '',
          taskId: null,
          background: false,
          loadId: this.loadId,
          retireAt: null,
        });
        return true;
      }
      case 'subagent-update': {
        const item = this.items.get(event.agentId);
        if (!item) return false;
        if (event.taskId) item.taskId = event.taskId;
        if (event.background === true) item.background = true;
        return false;
      }
      case 'subagent-resume': {
        const item = this.items.get(event.agentId);
        if (!item) {
          this.items.set(event.agentId, {
            id: event.agentId,
            kind: 'helper',
            title: event.description.trim() || firstLine(event.task) || 'A helper',
            prompt: event.task,
            state: 'running',
            startedAt: event.at ?? now,
            endedAt: null,
            latest: '',
            taskId: null,
            background: true,
            loadId: this.loadId,
            retireAt: null,
          });
          return true;
        }
        Object.assign(item, { state: 'running', startedAt: event.at ?? now, endedAt: null, retireAt: null, background: true, loadId: this.loadId, latest: '' });
        if (event.task.trim()) item.prompt = event.task;
        return true;
      }
      case 'subagent-end': {
        const item = this.items.get(event.agentId);
        if (!item || isFinished(item.state)) return false;
        item.state = event.ok ? 'done' : 'failed';
        item.endedAt = event.at !== undefined && event.at >= item.startedAt ? event.at : now;
        return true;
      }
      case 'tool-approval':
      case 'tool-question': {
        const item = event.stream !== null ? this.items.get(event.stream) : undefined;
        if (!item || item.state !== 'running') return false;
        this.asks.set(event.toolUseId, item.id);
        item.state = 'waiting';
        item.latest = event.kind === 'tool-question' ? 'Waiting for your answer' : 'Waiting for your OK';
        return true;
      }
      case 'tool-approval-resolved': {
        const id = this.asks.get(event.toolUseId);
        if (!id) return false;
        this.asks.delete(event.toolUseId);
        const item = this.items.get(id);
        if (!item || item.state !== 'waiting') return false;
        if ([...this.asks.values()].includes(id)) return false;
        item.state = 'running';
        item.latest = '';
        return true;
      }
      case 'tool-call': {
        // A background command opened by the bot itself: its row from the call, before the CLI's task says it.
        if (event.stream !== null || event.name !== 'Bash' || event.input.run_in_background !== true) return false;
        if (this.items.has(event.toolUseId)) return false;
        const description = typeof event.input.description === 'string' ? event.input.description.trim() : '';
        const command = typeof event.input.command === 'string' ? event.input.command : event.target;
        this.items.set(event.toolUseId, {
          id: event.toolUseId,
          kind: 'command',
          // The same words as its row in the conversation (1.8.0-test.21, ICOR-68).
          title: description || (event.purpose.startsWith('Ran ') ? event.purpose.slice(4) : '') || commandGist(command) || event.purpose || 'A command',
          prompt: command,
          state: 'running',
          startedAt: event.at ?? now,
          endedAt: null,
          latest: '',
          taskId: null,
          background: true,
          loadId: this.loadId,
          retireAt: null,
        });
        return true;
      }
      case 'task-update': {
        if (event.stream !== null) return false;
        const id = event.toolUseId ?? `task:${event.taskId}`;
        let item = this.items.get(id) ?? [...this.items.values()].find((i) => i.taskId === event.taskId && i.kind === 'command');
        if (!item) {
          if (event.status !== 'running') return false;
          item = {
            id,
            kind: 'command',
            title: event.description.trim() || (event.taskType ? `A ${event.taskType.replace(/_/g, ' ')} task` : 'A background task'),
            prompt: event.description,
            state: 'running',
            startedAt: now,
            endedAt: null,
            latest: '',
            taskId: event.taskId || null,
            background: true,
            loadId: this.loadId,
            retireAt: null,
          };
          this.items.set(id, item);
          return true;
        }
        if (event.taskId) item.taskId = event.taskId;
        if (event.status === 'running') {
          if (isFinished(item.state)) return false;
          const before = item.latest;
          if (event.summary) item.latest = event.summary;
          return before !== item.latest;
        }
        if (isFinished(item.state)) return false;
        item.state = event.status === 'completed' ? 'done' : event.status === 'stopped' ? 'stopped' : 'failed';
        item.endedAt = now;
        item.latest = event.summary || (event.status === 'stopped' ? 'Stopped before it finished' : item.latest);
        return true;
      }
      case 'turn-end':
      case 'aborted':
        // A helper that ran in the foreground and is still running when its turn closed never finished.
        return event.stream === null ? this.stopWhere((i) => !i.background, 'Stopped with the turn that started it', now) : false;
      case 'error':
        return event.stream === null ? this.stopWhere(() => true, 'Stopped: the session ended with an error', now) : false;
      default:
        return false;
    }
  }

  private stopWhere(match: (i: WorkItem) => boolean, why: string, now: number): boolean {
    let changed = false;
    for (const item of this.items.values()) {
      if (isFinished(item.state) || !match(item)) continue;
      item.state = 'stopped';
      item.endedAt = now;
      item.latest = why;
      changed = true;
    }
    return changed;
  }

  /** The session ended (the tab closed for good, a new conversation): nothing of it runs any more. */
  endAll(why: string, now = Date.now()): void {
    if (this.stopWhere(() => true, why, now)) this.emit();
  }

  /** The bot's next reply is shown: the finished chips have been seen with it, and go (after LINGER_MS at the least). */
  replyShown(now = Date.now()): void {
    let changed = false;
    for (const item of this.items.values()) {
      if (!isFinished(item.state) || item.retireAt !== null) continue;
      item.retireAt = Math.max(now, (item.endedAt ?? now) + LINGER_MS);
      changed = true;
    }
    if (changed) this.emit();
  }

  /** The person sent a message: finished chips go now. */
  userSent(now = Date.now()): void {
    let changed = false;
    for (const item of this.items.values()) {
      if (!isFinished(item.state)) continue;
      if (item.retireAt === null || item.retireAt > now) {
        item.retireAt = now;
        changed = true;
      }
    }
    this.prune(now);
    if (changed) this.emit();
  }

  /** Drop what has left the row for good. */
  prune(now = Date.now()): void {
    for (const [id, item] of this.items) if (item.retireAt !== null && item.retireAt <= now) this.items.delete(id);
  }

  /** What the row shows now, oldest first. */
  visible(now = Date.now()): WorkItem[] {
    return [...this.items.values()]
      .filter((i) => i.retireAt === null || i.retireAt > now)
      .sort((a, b) => a.startedAt - b.startedAt);
  }

  /** The soonest a chip leaves on its own, for the row's timer; null when none will. */
  nextRetire(now = Date.now()): number | null {
    let next: number | null = null;
    for (const i of this.items.values()) if (i.retireAt !== null && i.retireAt > now && (next === null || i.retireAt < next)) next = i.retireAt;
    return next;
  }

  get(id: string): WorkItem | null {
    return this.items.get(id) ?? null;
  }

  /** Still running or waiting. */
  live(): WorkItem[] {
    return [...this.items.values()].filter((i) => !isFinished(i.state));
  }

  get size(): number {
    return this.items.size;
  }

  snapshot(now = Date.now()): WorkSnapshot {
    this.prune(now);
    return { v: 1, savedAt: now, items: [...this.items.values()].map((i) => ({ ...i })) };
  }

  /**
   * What was saved, back. An item that was running under an earlier load of the plugin was stopped by the reload
   * (its process went with it): it reads "stopped", with why, and stays until the bot's next reply or the person's
   * next message, like any finished chip.
   */
  restore(snapshot: WorkSnapshot | null | undefined, now = Date.now()): void {
    if (!snapshot || snapshot.v !== 1 || !Array.isArray(snapshot.items)) return;
    for (const raw of snapshot.items) {
      if (!raw || typeof raw.id !== 'string' || this.items.has(raw.id)) continue;
      const item: WorkItem = { ...raw };
      if (item.retireAt !== null && item.retireAt <= now) continue;
      if (!isFinished(item.state) && item.loadId !== this.loadId) {
        item.state = 'stopped';
        item.endedAt = snapshot.savedAt >= item.startedAt ? snapshot.savedAt : now;
        item.latest = STOPPED_BY_RELOAD;
      }
      this.items.set(item.id, item);
    }
    this.emit();
  }

  /** Take another tracker's items (a chat's work from before it knew its session key). */
  absorb(other: BackgroundWork): void {
    for (const item of other.items.values()) if (!this.items.has(item.id)) this.items.set(item.id, item);
    for (const [k, v] of other.asks) this.asks.set(k, v);
    this.emit();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of [...this.listeners]) fn();
  }
}

export interface RegistryIO {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  /** At unload there is no time to wait: written at once when the platform can. */
  writeSync?(text: string): void;
  /** Runs `fn` after `ms` (the window's timer in Obsidian); returns what cancels it. */
  later(fn: () => void, ms: number): () => void;
}

/**
 * Every session's background work, by the session's key (the bot, `bot#nested`, `chat:<session>`), for the plugin's
 * lifetime, written to the plugin's folder whenever it changes, so a reload brings the rows back.
 */
export class BackgroundRegistry {
  private readonly work = new Map<string, BackgroundWork>();
  private saved: Record<string, WorkSnapshot> = {};
  private timer: (() => void) | null = null;
  private frozen = false;

  constructor(readonly loadId: string, private readonly io: RegistryIO, private readonly delayMs = 400) {}

  async load(): Promise<void> {
    try {
      const text = await this.io.read();
      const data = text ? (JSON.parse(text) as { sessions?: Record<string, WorkSnapshot> }) : null;
      this.saved = data && typeof data.sessions === 'object' && data.sessions ? data.sessions : {};
    } catch {
      this.saved = {};
    }
    // A session already asked for before the file was read gets what it saved.
    for (const [key, w] of this.work) {
      const snap = this.saved[key];
      delete this.saved[key];
      if (snap) w.restore(snap);
    }
  }

  /** This session's work, restored from the file the first time it is asked for. */
  for(key: string): BackgroundWork {
    let w = this.work.get(key);
    if (w) return w;
    w = new BackgroundWork(this.loadId);
    const snap = this.saved[key];
    delete this.saved[key];
    if (snap) w.restore(snap);
    w.onChange(() => this.scheduleSave());
    this.work.set(key, w);
    return w;
  }

  /** A chat's work from before it had a key, filed under the key it has now. */
  adopt(key: string, scratch: BackgroundWork): BackgroundWork {
    const w = this.for(key);
    if (w !== scratch) w.absorb(scratch);
    return w;
  }

  /** Everything still running, in every session: what a reload would stop. */
  running(): Array<{ key: string; item: WorkItem }> {
    const out: Array<{ key: string; item: WorkItem }> = [];
    for (const [key, w] of this.work) for (const item of w.live()) out.push({ key, item });
    return out;
  }

  private text(now = Date.now()): string {
    const sessions: Record<string, WorkSnapshot> = { ...this.saved };
    for (const [key, w] of this.work) {
      const snap = w.snapshot(now);
      if (snap.items.length) sessions[key] = snap;
      else delete sessions[key];
    }
    return JSON.stringify({ v: 1, sessions }, null, 1);
  }

  scheduleSave(): void {
    if (this.frozen) return;
    this.timer?.();
    this.timer = this.io.later(() => {
      this.timer = null;
      void this.io.write(this.text()).catch(() => undefined);
    }, this.delayMs);
  }

  /**
   * The plugin goes: written now, as it stands, before the chats close (their closing would mark their work stopped
   * "with the chat", and the reload is the truer reason). Nothing is written after.
   */
  freeze(): void {
    if (this.frozen) return;
    this.timer?.();
    this.timer = null;
    const text = this.text();
    this.frozen = true;
    if (this.io.writeSync) {
      try {
        this.io.writeSync(text);
        return;
      } catch {
        // Fall through to the async write.
      }
    }
    void this.io.write(text).catch(() => undefined);
  }

  get isFrozen(): boolean {
    return this.frozen;
  }
}

/** A state in a person's words, for a chip. */
export const WORK_WORD: Record<WorkState, string> = {
  running: 'running',
  waiting: 'waiting',
  done: 'done',
  failed: 'failed',
  stopped: 'stopped',
};
