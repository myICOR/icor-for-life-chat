/* One subagent, one workspace tab.
 *
 * Never a same-pane swap and never a modal: Obsidian's own tab chrome carries
 * the wayfinding, and the header block below carries the identity. A view
 * restored after a reload has no live process behind it, so it reads REPLAY
 * with a static faint dot - a record is not a completion event, and never
 * wears the green one. */

import { botFaceIn } from '../bots/faceIn';
import { HELPER_WORD, helperTitle, workedFor } from './SubagentInline';
import { chipTime } from './chipTimes';

export { chipTime, tickChipTimes } from './chipTimes';
import { ItemView, Menu, setIcon, setTooltip } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME, VIEW_TYPE_SUBAGENT } from '../constants';
import { StreamRenderer } from './stream/StreamRenderer';
import { compactNumber, shortDuration } from '../model/format';
import type { SubagentStatus, SubagentTranscript } from '../state/subagents';
import type IcorChatPlugin from '../main';

const STATUS_WORD: Record<SubagentStatus, string> = {
  running: 'RUNNING',
  done: 'DONE',
  failed: 'FAILED',
  orphaned: 'ORPHANED',
  replay: 'REPLAY',
};

const STATUS_TONE: Record<SubagentStatus, string> = {
  running: 'marker',
  done: 'success',
  failed: 'destructive',
  orphaned: 'warning',
  replay: 'faint',
};

export class SubagentView extends ItemView {
  private agentId = '';
  private stream: StreamRenderer | null = null;
  private unsubscribe: (() => void) | null = null;
  private metaEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: IcorChatPlugin) {
    super(leaf);
  }

  override getViewType(): string {
    return VIEW_TYPE_SUBAGENT;
  }

  override getDisplayText(): string {
    const transcript = this.plugin.subagents.get(this.agentId);
    return transcript ? helperTitle(transcript) : 'Helper';
  }

  override getIcon(): string {
    return 'git-branch';
  }

  override getState(): Record<string, unknown> {
    return { agentId: this.agentId };
  }

  override async setState(state: unknown, result: unknown): Promise<void> {
    if (state && typeof state === 'object' && 'agentId' in state) {
      const id = (state as { agentId?: unknown }).agentId;
      if (typeof id === 'string') this.agentId = id;
    }
    await super.setState(state, result as Parameters<ItemView['setState']>[1]);
    this.paint();
  }

  override async onOpen(): Promise<void> {
    this.paint();
  }

  override async onClose(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.stream?.destroy();
  }

  private paint(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass('aic-root');
    root.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    const transcript = this.plugin.subagents.get(this.agentId);

    const header = root.createDiv({ cls: 'aic-sub-header' });
    /* NO BACK BUTTON, and its removal is the fix (feedback, 2026-09-01). The tab
       IS the wayfinding - the header comment above has said so from the start -
       and the chevron's "reveal the chat" behaved as "open another chat" from
       a workspace where the reveal resolved to a fresh leaf. A control that is
       redundant when it works and wrong when it does not has no case left. */
    const kickerRow = header.createDiv({ cls: 'aic-sub-kicker' });
    // A helper's work, never its type: "fork" or "general-purpose" says nothing to a person (1.8.0-test.2).
    kickerRow.createSpan({ cls: 'aic-kicker aic-kicker-wide', text: 'HELPER' });
    kickerRow.createSpan({ cls: 'aic-middot', text: '·' });
    this.statusEl = kickerRow.createSpan({ cls: 'aic-sub-status' });

    const title = header.createDiv({ cls: 'aic-sub-title' });
    title.setText(transcript?.description || 'Subagent transcript');
    this.metaEl = header.createDiv({ cls: 'aic-sub-meta' });

    const body = root.createDiv({ cls: 'aic-stream' });
    const column = body.createDiv({ cls: 'aic-column' });

    if (transcript?.task) {
      // Flat on the ink, never the user well: the well is the user's form, and
      // this prompt was written by the orchestrating agent.
      const task = column.createDiv({ cls: 'aic-task' });
      task.createDiv({ cls: 'aic-kicker', text: 'TASK' });
      task.createDiv({ cls: 'aic-task-body', text: transcript.task });
    }

    this.stream = new StreamRenderer(this.app, this, column, '', {
      onApproval: () => undefined,
      // A subagent's rows wear the face of the bot it is nested under.
      face: (wrap, size, state, still) => {
        const bot = this.plugin.bots.byId(this.plugin.subagents.get(this.agentId)?.botId ?? null);
        return bot ? botFaceIn(this.app, wrap, bot, size, state, still) : null;
      },
      renderHost: this.plugin.renderHostFor(),
    });

    if (!transcript) {
      column.createDiv({
        cls: 'aic-error',
        text: 'This transcript is no longer in memory. Reopen it from the conversation.',
      });
      this.paintStatus('replay');
      return;
    }

    for (const event of transcript.events) this.stream.apply(event);
    /* A stored log has no turn-end, so a finished run must be settled by the
       replayer. A RUNNING one is left live: its settle arrives with its
       close signal below. */
    if (transcript.status !== 'running') this.stream.settleReplay();
    if (this.stream.isEmpty && !transcript.task) {
      // Honest emptiness beats a blank pane: some runs forward no text at all.
      this.stream.note('This run forwarded no transcript. Its result went to the main conversation.');
    }
    this.paintStatus(transcript.status);
    this.paintMeta(transcript);

    this.unsubscribe?.();
    this.unsubscribe = this.plugin.subagents.subscribe(this.agentId, (event, current) => {
      if (event) this.stream?.apply(event);
      // The close signal is the null emission; the log itself never ends.
      if (!event && current.status !== 'running') this.stream?.settleReplay();
      this.paintStatus(current.status);
      this.paintMeta(current);
    });
  }

  private paintStatus(status: SubagentStatus): void {
    const el = this.statusEl;
    if (!el) return;
    el.empty();
    const dot = el.createSpan({ cls: `aic-dot aic-dot-${STATUS_TONE[status]}` });
    // Only a live process pulses. A record holds still.
    if (status !== 'running') dot.addClass('aic-dot-static');
    el.createSpan({ cls: 'aic-kicker', text: STATUS_WORD[status] });
  }

  private paintMeta(transcript: SubagentTranscript): void {
    const el = this.metaEl;
    if (!el) return;
    el.empty();
    const end = transcript.endedAt ?? Date.now();
    const parts: string[] = [shortDuration(end - transcript.startedAt)];
    if (transcript.tokens > 0) parts.push(`${compactNumber(transcript.tokens)} TOK`);
    if (transcript.toolCalls > 0) parts.push(`${transcript.toolCalls} TOOLS`);
    parts.forEach((part, i) => {
      if (i > 0) el.createSpan({ cls: 'aic-middot', text: '·' });
      el.createSpan({ text: part });
    });
  }
}

/** The chip tray below the composer: active-only, zero height when empty. */
export function renderChipTray(
  el: HTMLElement,
  transcripts: SubagentTranscript[],
  onOpen: (agentId: string) => void,
): void {
  el.empty();
  el.toggleClass('is-empty', transcripts.length === 0);
  /* NEVER A GROWING STRIP (1.8.0-test.4): the working ones each have a chip; of the finished ones the newest two do,
     and the rest fold into one chip that lists them. */
  const running = transcripts.filter((t) => t.status === 'running');
  const finished = transcripts.filter((t) => t.status !== 'running');
  const folded = finished.length > 2 ? finished.slice(0, finished.length - 2) : [];
  if (folded.length) {
    const more = el.createEl('button', { cls: 'aic-agent-chip ik-chip aic-agent-chip--more', type: 'button' });
    more.createSpan({ cls: 'aic-agent-name', text: `${folded.length} more ${folded.length === 1 ? 'helper' : 'helpers'}, done` });
    more.setAttr('aria-label', `${folded.length} more helpers, done: choose one to see its work`);
    more.addEventListener('click', (ev) => {
      const menu = new Menu();
      for (const t of folded) menu.addItem((i) => i.setTitle(`${helperTitle(t)} · ${HELPER_WORD[t.status].toLowerCase()} · ${workedFor((t.endedAt ?? Date.now()) - t.startedAt)}`).onClick(() => onOpen(t.agentId)));
      menu.showAtMouseEvent(ev);
    });
  }
  for (const transcript of [...running, ...finished.slice(folded.length)]) {
    const chip = el.createEl('button', { cls: 'aic-agent-chip ik-chip', type: 'button' });
    chip.dataset.agentId = transcript.agentId;
    const dot = chip.createSpan({ cls: `aic-dot aic-dot-${STATUS_TONE[transcript.status]}` });
    if (transcript.status !== 'running') dot.addClass('aic-dot-static');
    // What it was sent to do, in the parent's few words (1.8.0); its type when it gave none. Its type stays in the tooltip.
    const what = helperTitle(transcript);
    chip.createSpan({ cls: 'aic-agent-name', text: what });
    // Its state and how long, in a person's words; never its type (feedback, 1.8.0-test.2: "'fork' makes no sense to a P1 user").
    chip.createSpan({ cls: 'aic-agent-time', text: chipTime(transcript) });
    setTooltip(chip, `${what}: see its work`);
    chip.setAttr('aria-label', `See the work of ${what}, ${HELPER_WORD[transcript.status].toLowerCase()}`);
    chip.addEventListener('click', () => onOpen(transcript.agentId));
    void setIcon;
  }
}

