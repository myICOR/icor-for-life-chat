/* A CONTINUED HELPER, READ BACK ROUND BY ROUND (1.8.0-test.8). Pure: no SDK, no file system, so the tests drive it
 * with a recorded session and a recorded helper file. `store.ts` reads the files and calls it. */

import { Normalizer } from './normalize';
import type { ChatEvent } from '../../model/types';

/** One helper's stored messages into the replay, round by round. Pure: the tests drive it with a recorded file. */
export function spliceHelper(parent: string, raws: unknown[], entries: Array<{ events: ChatEvent[] }>, dir = ''): void {
  const entry = entries.find((e) => e.events.some((ev) => ev.kind === 'subagent-start' && ev.agentId === parent));
  if (!entry) return;
  const timeOf = (r: unknown): number => {
    const t = (r as { timestamp?: unknown }).timestamp;
    return typeof t === 'string' ? Date.parse(t) : typeof t === 'number' ? t : NaN;
  };
  // Where its rounds begin and end in the conversation: its spawn, each resume, each end, in order.
  const opens: Array<{ entry: { events: ChatEvent[] }; ev: ChatEvent & { at?: number } }> = [];
  const ends: Array<ChatEvent & { at?: number }> = [];
  for (const e of entries) {
    for (const ev of e.events) {
      if ((ev.kind === 'subagent-start' || ev.kind === 'subagent-resume') && ev.agentId === parent) opens.push({ entry: e, ev });
      if (ev.kind === 'subagent-end' && ev.agentId === parent) ends.push(ev);
    }
  }
  // Each continuation's round starts at the message to it that came with the resume (the file's own prompt line).
  const starts: number[] = [0];
  let from = 1;
  for (const open of opens.slice(1)) {
    const at = open.ev.at ?? NaN;
    let cut = -1;
    for (let i = from; i < raws.length; i += 1) {
      if (!isPrompt(raws[i])) continue;
      if (!Number.isFinite(at) || timeOf(raws[i]) >= at - RESUME_SLACK_MS) {
        cut = i;
        break;
      }
    }
    if (cut === -1) break;
    starts.push(cut);
    from = cut + 1;
  }
  const already = entries.some((e) => e.events.some((ev) => ev.stream === parent));
  const helper = new Normalizer(dir);
  // Later rounds first, so the places found for the earlier ones stay where they are.
  for (let k = starts.length - 1; k >= 0; k -= 1) {
    const slice = raws.slice(starts[k], k + 1 < starts.length ? starts[k + 1] : raws.length);
    const times = slice.map(timeOf).filter(Number.isFinite);
    const open = opens[k];
    if (!open) continue;
    if (k === 0 && times.length) open.ev.at = Math.min(open.ev.at ?? Infinity, ...times);
    const end = ends[k];
    // Its end is the later of its own last message and the moment its result came back to the bot.
    if (end && times.length) end.at = Math.max(end.at ?? 0, ...times);
    // Already in the stream (some CLIs forward it): nothing to add.
    if (already) continue;
    // A message to it while it worked is shown where it came; the one that started a round is the round's own.
    const kid: ChatEvent[] = [];
    slice.forEach((r, i) => {
      if (i === 0 || !isPrompt(r)) {
        if (i === 0 && isPrompt(r)) return;
        // Each step at its stored time (1.8.0-test.21, ICOR-68): its row's time is from its call to its result.
        const at = timeOf(r);
        kid.push(...helper.normalize(r).map((ev) => (Number.isFinite(at) && TIMED.has(ev.kind) ? { ...ev, at } as ChatEvent : ev)));
        return;
      }
      const text = promptText(r);
      if (text) kid.push({ kind: 'subagent-message', agentId: parent, via: `${parent}:said:${i + (starts[k] ?? 0)}`, text, description: '', stream: parent });
    });
    const events = kid.filter((ev) => ev.kind !== 'turn-end' && ev.kind !== 'aborted' && ev.kind !== 'session').map((ev) => ({ ...ev, stream: parent }));
    const at = open.entry.events.indexOf(open.ev);
    open.entry.events.splice(at + 1, 0, ...events);
  }
}

/** The events whose stored time is a step's start or end. */
const TIMED = new Set<ChatEvent['kind']>(['tool-call', 'tool-result', 'task-update']);

/** How much earlier than the resume's answer the helper's file may have its message (measured: about 1 ms). */
const RESUME_SLACK_MS = 5000;

/** A message TO the helper (its task, a continuation, words while it worked), not a tool answering it. */
function isPrompt(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || (raw as { type?: unknown }).type !== 'user') return false;
  const content = (raw as { message?: { content?: unknown } }).message?.content;
  if (typeof content === 'string') return content.trim().length > 0;
  return Array.isArray(content) && content.some((b) => b && typeof b === 'object' && (b as { type?: unknown }).type === 'text')
    && !content.some((b) => b && typeof b === 'object' && (b as { type?: unknown }).type === 'tool_result');
}

/** Its words, without the CLI's "The coordinator sent a message while you were working:" in front. */
function promptText(raw: unknown): string {
  const content = (raw as { message?: { content?: unknown } }).message?.content;
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content) ? content.map((b) => (b && typeof b === 'object' && typeof (b as { text?: unknown }).text === 'string' ? (b as { text: string }).text : '')).join('\n') : '';
  return text.replace(/^The coordinator sent a message while you were working:\s*/i, '').trim();
}
