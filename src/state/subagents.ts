/* The subagent bus.
 *
 * A subagent's transcript arrives on the main stream, tagged with the tool-use
 * id that spawned it (Options.forwardSubagentText), so there is no file to tail
 * and no sidecar to discover. The bus keeps one append-only log per agent id
 * and lets a view attach to it later - which is what makes "click the chip,
 * open the transcript in its own tab" a lookup rather than a re-read. */

import type { ChatEvent } from '../model/types';

export type SubagentStatus = 'running' | 'done' | 'failed' | 'orphaned' | 'replay';

export interface SubagentTranscript {
  agentId: string;
  agentType: string;
  description: string;
  /** The prompt the orchestrating agent wrote. Not the user's words. */
  task: string;
  status: SubagentStatus;
  startedAt: number;
  endedAt: number | null;
  events: ChatEvent[];
  /** When its transcript was first opened. Null while the chip still has a job. */
  openedAt: number | null;
  /** The session this subagent belongs to, for archive and replay. */
  sessionId: string | null;
  tokens: number;
  toolCalls: number;
  /** Finished text blocks this agent produced. Half of its activity share. */
  textBlocks: number;
  /** The chat that started it (one per open conversation), so one chat's turn end never touches another's subagents. */
  owner: string | null;
  /** The bot it is nested under: the bot of the chat that started it. Null in a chat without a bot. */
  botId: string | null;
  /** It runs in the background: it outlives the turn that started it and ends with its own notification. */
  background: boolean;
  /** The CLI's task id for it, which is what stops it (Query.stopTask). Null until the CLI says. */
  taskId: string | null;
  /* ITS ROUNDS (1.8.0-test.8). A helper that reported can be continued: each time is a round of the same helper,
     its work added to the same log. The first round is its start; `startedAt`/`endedAt` above are the LATEST
     round's, so its chip and its time say how long this round has worked, not since it was first sent. */
  rounds: SubagentRound[];
}

export interface SubagentRound {
  /** The call that continued it (null for its first round, which its spawn started). */
  via: string | null;
  /** What it was asked this round. */
  task: string;
  startedAt: number;
  endedAt: number | null;
  /** Where this round's work begins in `events`. */
  firstEvent: number;
}

type Listener = (event: ChatEvent | null, transcript: SubagentTranscript) => void;

export class SubagentBus {
  private readonly transcripts = new Map<string, SubagentTranscript>();
  private readonly listeners = new Map<string, Listener[]>();

  open(input: {
    agentId: string;
    agentType: string;
    description: string;
    task: string;
    sessionId: string | null;
    owner?: string | null;
    botId?: string | null;
    /** A replayed helper's real start (from its thread), so its duration is its own, not the replay's. */
    startedAt?: number;
  }): SubagentTranscript {
    const existing = this.transcripts.get(input.agentId);
    if (existing) return existing;
    const transcript: SubagentTranscript = {
      ...input,
      startedAt: input.startedAt ?? Date.now(),
      owner: input.owner ?? null,
      botId: input.botId ?? null,
      background: false,
      taskId: null,
      status: 'running',
      endedAt: null,
      openedAt: null,
      events: [],
      tokens: 0,
      toolCalls: 0,
      textBlocks: 0,
      rounds: [],
    };
    transcript.rounds.push({ via: null, task: input.task, startedAt: transcript.startedAt, endedAt: null, firstEvent: 0 });
    this.transcripts.set(input.agentId, transcript);
    return transcript;
  }

  /** Another id for a helper: the call that continued it, or a spawn a fresh reader took for a new helper. */
  private readonly aliases = new Map<string, string>();

  private resolve(agentId: string): string {
    return this.aliases.get(agentId) ?? agentId;
  }

  /**
   * A helper that reported works again (1.8.0-test.8): a new round of the same helper. It reads as working, its chip
   * comes back (not opened yet) with this round's time, and what it was asked this time goes into its work, where
   * its new work follows. Only a helper this bus knows, and only one that is not at work already: then the words
   * are a message to it, not a second round. Returns whether a round opened.
   */
  resume(agentId: string, input: { via: string; task: string; at?: number }): boolean {
    const transcript = this.transcripts.get(this.resolve(agentId));
    if (!transcript) return false;
    if (input.via !== transcript.agentId) this.aliases.set(input.via, transcript.agentId);
    if (transcript.status === 'running') {
      this.message(transcript.agentId, { via: input.via, text: input.task, at: input.at });
      return false;
    }
    const at = input.at ?? Date.now();
    transcript.status = 'running';
    transcript.background = true;
    transcript.startedAt = at;
    transcript.endedAt = null;
    transcript.openedAt = null;
    transcript.rounds.push({ via: input.via, task: input.task, startedAt: at, endedAt: null, firstEvent: transcript.events.length });
    this.append(transcript.agentId, { kind: 'subagent-resume', agentId: transcript.agentId, via: input.via, task: input.task, description: transcript.description, at, stream: transcript.agentId });
    return true;
  }

  /** Words for a helper still at work: they go into its work, where it will read them. No new round, no new chip. */
  message(agentId: string, input: { via: string; text: string; at?: number }): void {
    const transcript = this.transcripts.get(this.resolve(agentId));
    if (!transcript) return;
    if (input.via !== transcript.agentId) this.aliases.set(input.via, transcript.agentId);
    // Said once: a replay reads the same words from the helper's file and from the bot's call.
    const round = transcript.rounds[transcript.rounds.length - 1];
    const words = input.text.trim();
    if (transcript.events.slice(round?.firstEvent ?? 0).some((e) => e.kind === 'subagent-message' && e.text.trim() === words)) return;
    this.append(transcript.agentId, { kind: 'subagent-message', agentId: transcript.agentId, via: input.via, text: input.text, description: transcript.description, at: input.at, stream: transcript.agentId });
  }

  /**
   * A helper a fresh reader took for a new one (after a reload the live session does not know the helpers read back)
   * is the known helper with the same CLI task id, continued: the new entry goes and its id points at the known one.
   * Returns the known helper's id when it adopted one.
   */
  adoptByTask(agentId: string, taskId: string): string | null {
    const fresh = this.transcripts.get(agentId);
    if (!fresh) return null;
    const known = this.all().find((t) => t !== fresh && t.taskId === taskId && t.owner === fresh.owner);
    if (!known) return null;
    this.transcripts.delete(agentId);
    this.listeners.delete(agentId);
    this.resume(known.agentId, { via: agentId, task: fresh.task, at: fresh.startedAt });
    for (const event of fresh.events) this.append(known.agentId, event);
    return known.agentId;
  }

  /** What the CLI said about it after it opened: it runs in the background, and its task id. */
  update(agentId: string, patch: { background?: boolean; taskId?: string }): void {
    const transcript = this.transcripts.get(this.resolve(agentId));
    if (!transcript) return;
    if (patch.taskId) transcript.taskId = patch.taskId;
    if (patch.background === true && !transcript.background) {
      transcript.background = true;
      }
  }

  append(agentId: string, event: ChatEvent): void {
    const transcript = this.transcripts.get(this.resolve(agentId));
    if (!transcript) return;
    transcript.events.push(event);
    if (event.kind === 'tool-call') transcript.toolCalls += 1;
    if (event.kind === 'text-final' && event.text.trim()) transcript.textBlocks += 1;
    if (event.kind === 'turn-end') transcript.tokens = event.usage.totalTokens;
    this.emit(transcript.agentId, event, transcript);
  }

  close(agentId: string, ok: boolean, at?: number): void {
    const transcript = this.transcripts.get(this.resolve(agentId));
    if (!transcript) return;
    if (transcript.status !== 'running') return;
    transcript.status = ok ? 'done' : 'failed';
    transcript.endedAt = at !== undefined && at >= transcript.startedAt ? at : Date.now();
    /* Its report is news even when its work was looked at while it ran (1.8.0-test.9): the chip stays, "done" with
       the round's real time, until it is opened again or the next message is sent. */
    transcript.openedAt = null;
    this.endRound(transcript);
    this.emit(transcript.agentId, null, transcript);
  }

  private endRound(transcript: SubagentTranscript): void {
    const round = transcript.rounds[transcript.rounds.length - 1];
    if (round && round.endedAt === null) round.endedAt = transcript.endedAt;
  }

  /**
   * A subagent still running when its parent turn closed never completed.
   * Only this chat's (`owner`; without one, every chat's, as before 1.8.0),
   * and not one that runs in the background: that one outlives the turn.
   * `all` is for the end of the conversation itself (a new one, the tab
   * closed, a replay): then nothing of it is live.
   */
  orphanRunning(owner?: string | null, opts: { all?: boolean } = {}): void {
    for (const transcript of this.transcripts.values()) {
      if (transcript.status !== 'running') continue;
      if (owner != null && transcript.owner !== owner) continue;
      if (transcript.background && !opts.all) continue;
      transcript.status = 'orphaned';
      transcript.endedAt = Date.now();
      this.endRound(transcript);
      this.emit(transcript.agentId, null, transcript);
    }
  }

  get(agentId: string): SubagentTranscript | null {
    return this.transcripts.get(this.resolve(agentId)) ?? null;
  }

  all(): SubagentTranscript[] {
    return Array.from(this.transcripts.values()).sort((a, b) => a.startedAt - b.startedAt);
  }

  /**
   * What the tray shows. A finished subagent keeps its chip until its output
   * has been opened once or the parent turn is closed by the next user send,
   * whichever comes first: the green dot is a completion the user is meant to
   * be able to act on, and a chip that vanishes the instant the turn ends is a
   * result nobody could reach. A failed chip stays until it is clicked.
   */
  active(): SubagentTranscript[] {
    return this.all().filter((t) => {
      if (t.status === 'running') return true;
      if (t.status === 'failed') return t.openedAt === null;
      return t.openedAt === null;
    });
  }

  /** The transcript was opened; its chip has done its job. */
  markOpened(agentId: string): void {
    const transcript = this.transcripts.get(this.resolve(agentId));
    if (!transcript || transcript.openedAt !== null) return;
    transcript.openedAt = Date.now();
    this.emit(agentId, null, transcript);
  }

  /** The next user send closes the parent turn: this chat's finished chips leave the tray. */
  retireFinished(owner?: string | null): void {
    const now = Date.now();
    for (const transcript of this.transcripts.values()) {
      if (owner != null && transcript.owner !== owner) continue;
      if (transcript.status !== 'running' && transcript.openedAt === null) {
        transcript.openedAt = now;
      }
    }
  }

  /** The chips of one chat (`owner`), or of every chat. */
  activeFor(owner: string | null): SubagentTranscript[] {
    return this.active().filter((t) => owner == null || t.owner === owner);
  }

  subscribe(rawId: string, listener: Listener): () => void {
    const agentId = this.resolve(rawId);
    const list = this.listeners.get(agentId) ?? [];
    list.push(listener);
    this.listeners.set(agentId, list);
    return () => {
      const current = this.listeners.get(agentId);
      if (!current) return;
      const i = current.indexOf(listener);
      if (i !== -1) current.splice(i, 1);
    };
  }

  private emit(agentId: string, event: ChatEvent | null, transcript: SubagentTranscript): void {
    for (const listener of (this.listeners.get(agentId) ?? []).slice()) listener(event, transcript);
  }

  clear(): void {
    this.transcripts.clear();
    this.listeners.clear();
    this.aliases.clear();
  }
}

/** A subagent's state in a person's words. */
export const HELPER_WORD: Record<SubagentStatus, string> = {
  running: 'Working',
  done: 'Done',
  failed: 'Failed',
  orphaned: 'Stopped',
  replay: 'Earlier',
};

/** How long it has worked, at a glance: "40 s", "6 min", "1 h 12 min". */
export function workedFor(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  // Minutes and seconds, never rounded (1.8.0-test.10: 98 s read "1 min").
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

/**
 * What a helper's head says for one of its rounds (1.8.0-test.8): its state and how long that round worked. The
 * latest round is the helper's own state; an earlier one is over, and ran from its start to its end.
 */
export function roundState(t: Pick<SubagentTranscript, 'status' | 'startedAt' | 'endedAt' | 'rounds'>, index: number, now = Date.now()): { status: SubagentStatus; ms: number; round: number } {
  const last = t.rounds.length - 1;
  const round = index >= 0 && index <= last ? index : Math.max(0, last);
  const r = t.rounds[round];
  if (!r || round === last) return { status: t.status, ms: (t.endedAt ?? now) - t.startedAt, round };
  return { status: 'done', ms: (r.endedAt ?? t.rounds[round + 1]?.startedAt ?? now) - r.startedAt, round };
}

export interface HelperRouteContext {
  /** The chat the event came from: its helpers are its own. */
  owner: string | null;
  botId: string | null;
  sessionId: string | null;
  /** The prompt the spawn call carried, when its start event has none. */
  taskPrompt: (agentId: string) => string;
}

/**
 * One event's effect on the helpers of a chat. Returns whether its chips changed, and an event the conversation should
 * draw that did not come down the wire itself (a helper read back and continued after a reload: its row).
 *
 * A helper's own traffic is tagged with the tool use that spawned it. A continued helper (1.8.0-test.8) is the same
 * helper again: a new round, its chip back with this round's time; a message to one still at work goes into its work.
 */
export function routeHelperEvent(bus: SubagentBus, event: ChatEvent, ctx: HelperRouteContext): { chips: boolean; show: ChatEvent | null } {
  switch (event.kind) {
    case 'subagent-start':
      bus.open({
        agentId: event.agentId,
        agentType: event.agentType,
        description: event.description,
        task: event.task || ctx.taskPrompt(event.agentId),
        sessionId: ctx.sessionId,
        owner: ctx.owner,
        botId: ctx.botId,
        startedAt: event.at,
      });
      return { chips: true, show: null };
    case 'subagent-update': {
      bus.update(event.agentId, { background: event.background, taskId: event.taskId });
      /* A helper read back before this session started, continued now: the live reader does not know it and took it
         for a new one. The bus knows it by its task id; the new entry goes and the known helper works again. */
      const known = event.taskId ? bus.adoptByTask(event.agentId, event.taskId) : null;
      const t = known ? bus.get(known) : null;
      if (!t) return { chips: false, show: null };
      const round = t.rounds[t.rounds.length - 1];
      return { chips: true, show: { kind: 'subagent-resume', agentId: t.agentId, via: event.agentId, task: round?.task ?? '', description: t.description, stream: null } };
    }
    case 'subagent-resume':
      bus.resume(event.agentId, { via: event.via, task: event.task, at: event.at });
      return { chips: true, show: null };
    case 'subagent-message':
      bus.message(event.agentId, { via: event.via, text: event.text, at: event.at });
      return { chips: false, show: null };
    case 'subagent-end':
      bus.close(event.agentId, event.ok, event.at);
      return { chips: true, show: null };
    default:
      if (event.stream === null) return { chips: false, show: null };
      bus.append(event.stream, event);
      return { chips: true, show: null };
  }
}
