/* A helper chip's time, and its running clock (1.8.0-test.8). No Obsidian import: the tests drive it. */

import { HELPER_WORD, workedFor } from '../state/subagents';
import type { SubagentTranscript } from '../state/subagents';

/** A chip's state and time: "working · 40 s". For a continued helper, this round's time (1.8.0-test.8). */
export function chipTime(t: Pick<SubagentTranscript, 'status' | 'startedAt' | 'endedAt'>, now = Date.now()): string {
  return `${HELPER_WORD[t.status].toLowerCase()} · ${workedFor((t.endedAt ?? now) - t.startedAt)}`;
}

/**
 * The working chips' times, moved on in place (1.8.0-test.8): the tray is not redrawn, so a click on a chip is never
 * lost to a redraw. Returns whether a chip is still working (and its time still runs).
 */
export function tickChipTimes(el: HTMLElement, get: (agentId: string) => SubagentTranscript | null, now = Date.now()): boolean {
  let running = false;
  for (const chip of Array.from(el.querySelectorAll<HTMLElement>('.aic-agent-chip[data-agent-id]'))) {
    const t = get(chip.dataset.agentId ?? '');
    if (!t) continue;
    if (t.status === 'running') running = true;
    const time = chip.querySelector('.aic-agent-time');
    if (time) time.textContent = chipTime(t, now);
  }
  return running;
}
