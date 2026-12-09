/* The plugin's own vocabulary. Nothing here imports any provider SDK: this is
 * the shape the view consumes, and each provider's normaliser is a translator
 * INTO it. `provider/types.ts` is the seam those translators sit behind. */

import type { ProviderId } from '../provider/types';

export type PermissionModeName =
  | 'default'
  | 'plan'
  | 'acceptEdits'
  | 'bypassPermissions';

/* The reasoning-effort levels this plugin offers, and they are a SUBSET of the
 * SDK's on purpose. The SDK also accepts 'max', which its own docs mark as
 * select-models-only and session-scoped; offering it on a model that does not
 * carry it would put a control in the composer that silently downgrades, which
 * is the same defect class as a label that is technically true and practically
 * useless. The four below are the levels the persisted `effortLevel` setting
 * accepts, so every one of them survives a reload. */
export type EffortName = 'low' | 'medium' | 'high' | 'xhigh';

/** One row of the SDK's own model catalogue. Never assembled locally. */
export interface ModelChoice {
  /** The id passed to the CLI. */
  value: string;
  /** The provider's own display name. The composer never invents one. */
  displayName: string;
  description: string;
  supportedEffortLevels: EffortName[] | null;
}

/** One choice on a `tool-question`. `description` is the trade-off line. */
export interface ToolQuestionOption {
  label: string;
  /** What the choice means, in the runtime's own words. Empty when it sent none. */
  description: string;
}

/** One question the runtime put to the member, with the choices it offered. */
export interface ToolQuestion {
  /** The full question text. It is also the KEY the answer is filed under. */
  question: string;
  /** The short chip over the card. Empty when the runtime sent none. */
  header: string;
  /** True when more than one choice may be taken. */
  multiSelect: boolean;
  options: ToolQuestionOption[];
}

/** One image the user attached to a turn. The renderer rebuilds a data URL. */
export interface TurnImage {
  name: string;
  mediaType: string;
  /** Raw base64, no `data:` prefix. The same payload the SDK's image block took. */
  data: string;
  /** A sent video (1.8.0-test.18): a URL that plays it, live only (a blob of the file); `data` is then its still, if any. */
  video?: string;
}

/** One context chip on a sent turn. The label is what the chip says. */
export interface TurnContext {
  /** `wip` and `tasks` only arrive on turns stored before 0.17.0. */
  kind: 'active' | 'note' | 'folder' | 'tag' | 'property' | 'wip' | 'tasks' | 'linked';
  label: string;
  count: number;
  /** For a single note, so the chip opens it. Null for a group. */
  path: string | null;
}

/** Where a run of events belongs: the main thread, or one subagent's transcript. */
export type StreamId = string | null;

export interface TurnUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  totalTokens: number;
  costUsd: number;
}

export interface RateLimitFacts {
  /** Only ever set from a provider rate_limit_event. Never computed locally. */
  window: 'five_hour' | 'seven_day' | 'seven_day_opus' | 'seven_day_sonnet' | 'overage' | 'unknown';
  utilization: number | null;
  resetsAt: number | null;
  status: 'allowed' | 'allowed_warning' | 'rejected';
}

export type ToolStatus = 'running' | 'done' | 'failed' | 'awaiting-approval';

/** One step of the bot's list: what it is, its words while it runs ("Reading the notes"), where it stands. */
export interface StepItem {
  text: string;
  active: string;
  status: 'pending' | 'active' | 'done';
}

export type ChatEventBody =
  | {
      kind: 'session';
      /** Which runtime answered. Named by the provider's own normaliser, never inferred. */
      provider: ProviderId;
      sessionId: string;
      model: string;
      cwd: string;
      permissionMode: PermissionModeName;
      slashCommands: string[];
      contextWindow: number | null;
      /** The connectors (MCP servers) the runtime loaded, with how each stands; absent where it does not say. */
      mcpServers?: Array<{ name: string; status: string }>;
    }
  /* The turn as the user sent it, PICTURES INCLUDED.
   *
   * The images used to stop at the composer: they were handed to the session
   * and never to the renderer, so a pasted screenshot previewed while it was
   * being composed and then vanished the moment it was sent. The conversation
   * showed the question and not the thing the question was about, which reads
   * as a message that failed to send. They travel on the event because the
   * event is what the stream renders. */
  | {
      kind: 'user-turn';
      text: string;
      contextNote: string | null;
      /* Where that note IS, so the pill can open it. The event carried only the
       * basename, which is enough to print a label and not enough to do
       * anything with it - so the one reference to that note in the whole
       * conversation was a dead end. Null when there was no context. */
      contextPath: string | null;
      images: TurnImage[];
      /* True when this message was sent while a turn was running, so the CLI
         holds it for the next turn. Optional: 0.5.x transcripts carry no flag. */
      queued?: boolean;
      /* Everything ELSE the message carried: notes named with `[[`, notes and
         groups picked from the `+` menu. One chip each above the words. A
         single note keeps its path so its chip can open it; a group keeps a
         count so the chip can say how much it stands for. Optional because a
         0.5.x transcript never wrote it, and a replay must not lose the turn. */
      contexts?: TurnContext[];
      /* The turn's transcript index as a string, so the well can carry a pin
         control that the pin tray recognises. Optional for the same reason
         `contexts` is: older transcripts never wrote it. */
      key?: string;
      /* Who handed this message over when the person did not type it: another
         ICOR plugin through api.relay (1.4.2). The well says so above the words. */
      via?: string;
      /* A turn the plugin started by itself (2.0.7: the goal's "Keep going"): `text` is a quiet line, never a well. */
      quiet?: boolean;
    }
  | { kind: 'text-open'; blockId: string }
  | { kind: 'text-delta'; blockId: string; text: string }
  | { kind: 'text-final'; blockId: string; text: string }
  | { kind: 'thinking-open'; blockId: string }
  | { kind: 'thinking-delta'; blockId: string; text: string }
  | { kind: 'thinking-final'; blockId: string; text: string }
  | {
      kind: 'tool-call';
      toolUseId: string;
      name: string;
      /** The raw argument: the command, the path, the pattern. What the row OPENS onto. */
      target: string;
      /* WHAT WAS DONE, in one plain sentence, and it is what the row SHOWS.
       * "Read 05 Contacts/People/maren-okafor.md", "Ran Open the
       * demo note in Obsidian". A row that printed the shell command said what
       * the agent typed and never what it meant; every Bash row in a session
       * began with the same cd and the part that differed was the part cut
       * off. Derived by `toolPurpose`, a script: two people given the same
       * input cannot disagree about it. */
      purpose: string;
      input: Record<string, unknown>;
      /** When the call started (ms), as stored: a replay's row shows its real time (1.8.0-test.15). Absent live. */
      at?: number;
    }
  | {
      kind: 'tool-result';
      toolUseId: string;
      ok: boolean;
      /** The first line, for a tooltip. */
      detail: string;
      /** The result body, capped at `RESULT_OUTPUT_CAP` characters. The opened row reads it. */
      output: string;
      /** When the result came (ms), as stored (1.8.0-test.15). Absent live. */
      at?: number;
    }
  /* `purpose` is optional here only because two producers exist: the live
   * broker, which knows the input and can derive it, and a stored transcript
   * from before 0.6, which cannot. The renderer falls back to the name. */
  | { kind: 'tool-approval'; toolUseId: string; name: string; target: string; purpose?: string }
  /* A QUESTION, not a permission ask. The runtime is not asking whether it may
   * run something; it is asking the member to choose. It arrives on the same
   * wire as an approval (see `provider/questions.ts` for the measurement) and
   * is settled by the same `tool-approval-resolved`, but it renders as a card
   * with the choices on it rather than as three buttons over a tool row.
   * Added 2026-09-15. */
  | { kind: 'tool-question'; toolUseId: string; questions: ToolQuestion[] }
  | { kind: 'tool-approval-resolved'; toolUseId: string; allowed: boolean }
  | {
      kind: 'subagent-start';
      agentId: string;
      agentType: string;
      description: string;
      /** The prompt the orchestrating agent wrote, when the CLI reports it. */
      task: string;
      /** When it began, for a replayed helper (ms). Live events leave it out: now is the time. */
      at?: number;
    }
  | { kind: 'subagent-end'; agentId: string; ok: boolean; at?: number }
  /* THE BOT'S OWN STEP LIST (1.8.0-test.9, feedback: "show the bot's steps, as Claude Desktop does"). The whole list as
   * it stands now, every time it changes: Claude's TodoWrite `todos`, Codex's `turn/plan/updated` plan. `key` is the
   * call or turn that said it. One card per turn shows the latest. */
  | { kind: 'steps'; key: string; steps: StepItem[] }
  /* WHAT THE CLI SAYS ABOUT A SUBAGENT AFTER IT OPENED (1.8.0). `background`:
   * it runs in the background, so its spawn tool's result ("launched") and the
   * end of the parent's turn are not its end; only its own task notification
   * is. `taskId`: the CLI's id for it, which is what stops it (Query.stopTask). */
  | { kind: 'subagent-update'; agentId: string; background?: boolean; taskId?: string }
  /* A HELPER CONTINUED (1.8.0-test.8, Asana "a continued helper disappears from the chat"). The bot wrote to a
   * helper that had reported (Claude: SendMessage, and the CLI answered "resumed"; Codex: the helper's thread took
   * a new turn) and it works again: a new round of the SAME helper. `agentId` is the helper as the chat knows it
   * (its spawn's tool-use id); `via` is the call that continued it, whose row says so; `task` is what it was
   * asked this time. Its round ends with its next notification. Only ever made from a real resume, never guessed. */
  | { kind: 'subagent-resume'; agentId: string; via: string; task: string; description: string; at?: number }
  /* A message to a helper that is still at work (the CLI: "queued for delivery at its next tool round"): no new
   * chip and no new round, the words go into its work where it will read them. */
  | { kind: 'subagent-message'; agentId: string; via: string; text: string; description: string; at?: number }
  /* A BACKGROUND TASK that is not a subagent: a Bash call the model sent with
   * `run_in_background`, or a task the CLI started on its own. Its tool
   * result arrives at once ("Command running in background") and the real
   * end arrives later as a task notification, so the row that shows it needs
   * a second signal. `toolUseId` names the row when the CLI reports one;
   * `taskId` is the CLI's own id and is what a row is created under when no
   * tool call opened it. Added 2026-09-06. */
  | {
      kind: 'task-update';
      toolUseId: string | null;
      taskId: string;
      status: 'running' | 'completed' | 'failed' | 'stopped';
      description: string;
      taskType: string;
      /** The CLI's own summary of the outcome, or a progress line. Empty when it sent none. */
      summary: string;
      outputFile: string;
      /** When it was said (ms), as stored (1.8.0-test.21): a replayed background step ends at its notification. */
      at?: number;
    }
  | { kind: 'compact-boundary'; preTokens: number; postTokens: number | null }
  | { kind: 'rate-limit'; facts: RateLimitFacts }
  /* A RESUMED conversation's own start, read back from the stored session
   * record. It exists because `session` arrives on a resume too, and stamping
   * that moment would print the time the user REOPENED the thread under a label
   * that says the thread began then. `startedAt` is null when the record does
   * not carry one, and null means the readout is absent - never a substitute. */
  | { kind: 'session-restored'; startedAt: number | null }
  /* A message sent while a turn ran was handed to the AI (1.8.0-test.7): the
     CLI's command_lifecycle "started" for it, or Codex taking it into the
     running turn (turn/steer) or starting its turn. `key` is the well's key. */
  | { kind: 'user-delivered'; key: string }
  | {
      kind: 'turn-end';
      usage: TurnUsage;
      /** From the provider's own modelUsage record, or null. Never a guess. */
      contextWindow: number | null;
      /** What this conversation holds now, when the provider says it apart from its running totals (Codex: the last turn's usage). */
      contextTokens?: number;
      durationMs: number;
      isError: boolean;
      text: string;
    }
  | { kind: 'aborted' }
  | { kind: 'error'; message: string };

/* `seen`: when the event reached the plugin, live (ms), stamped once where the session hands it over (1.8.0-test.21,
 * ICOR-68). A helper's work is kept and drawn again when its view opens; drawn with "now" as each step's start and end,
 * every row read "0 ms". Its real times are when its call and its result came. Absent on a replay and on old events. */
export type ChatEvent = ChatEventBody & { stream: StreamId; seen?: number };

export type ChatStatus = 'idle' | 'streaming' | 'error';

export interface SubagentState {
  agentId: string;
  agentType: string;
  description: string;
  status: 'running' | 'done' | 'failed' | 'orphaned';
  startedAt: number;
  endedAt: number | null;
  /** It runs in the background: the end of a turn does not end it. */
  background?: boolean;
}

export interface ChatState {
  sessionId: string | null;
  status: ChatStatus;
  model: string | null;
  permissionMode: PermissionModeName;
  /** Cumulative for the conversation; the SDK's result totals are running totals. */
  usage: TurnUsage | null;
  contextWindow: number | null;
  contextTokens: number | null;
  /** The provider's LATEST rate-limit event, whichever window it named. */
  rateLimits: RateLimitFacts | null;
  /* EVERY WINDOW the provider has measured this session, keyed by window
     (2026-09-06). The events name one window each and the strip used to keep
     only the last, so the 7-day figure vanished the moment a 5-hour one
     arrived. Still never computed locally: a window is here because an event
     named it. `unknown` is never stored. */
  rateLimitWindows: Partial<Record<RateLimitFacts['window'], RateLimitFacts>>;
  subagents: Record<string, SubagentState>;
  slashCommands: string[];
  turnStartedAt: number | null;
  /**
   * When the conversation began, and it has exactly one writer: the `session`
   * event on a fresh session, or the stored record on a resumed one. Never
   * `Date.now()` at plugin load, never at view open, never at first render.
   */
  sessionStartedAt: number | null;
  /**
   * True once this tab has been pointed at a stored conversation. It exists so
   * the later `session` event cannot stamp the reopen time over an absent
   * original start: on a resumed thread the start is the record's or it is
   * nothing.
   */
  resumed: boolean;
  lastUpdatedAt: number | null;
  lastError: string | null;
}

export function emptyState(): ChatState {
  return {
    sessionId: null,
    status: 'idle',
    model: null,
    permissionMode: 'default',
    usage: null,
    contextWindow: null,
    contextTokens: null,
    rateLimits: null,
    rateLimitWindows: {},
    subagents: {},
    slashCommands: [],
    turnStartedAt: null,
    sessionStartedAt: null,
    resumed: false,
    lastUpdatedAt: null,
    lastError: null,
  };
}
