/* THE RUNNING ROW (1.8.0-test.17, ICOR-57). A calm line at the top of a chat, under the session's goal and above the
 * pinned message, while anything of this session runs in the background: one chip per helper or background command,
 * its short name, how long it has run, its state. Finished chips stay until the bot's next reply is shown. Zero height
 * when there is nothing. INKLINE: quiet greys, chips radius 6, no accent (the marker stays for the one thing a view
 * is about), the running dot breathes in paper, never spins. */

import { Menu, setTooltip } from 'obsidian';
import type { WorkItem, WorkState } from '../state/background';
import { WORK_WORD } from '../state/background';
import { workedFor } from '../state/subagents';

const TONE: Record<WorkState, string> = {
  running: 'marker',
  waiting: 'warning',
  done: 'success',
  failed: 'destructive',
  stopped: 'faint',
};

/** How long it ran, in its chip: the running time while it runs, its whole time once it is over. */
export function runTime(item: Pick<WorkItem, 'startedAt' | 'endedAt'>, now = Date.now()): string {
  return workedFor((item.endedAt ?? now) - item.startedAt);
}

/** The words after its name: "running · 40 s", "done · 1 min 30 s". */
export function chipWords(item: Pick<WorkItem, 'state' | 'startedAt' | 'endedAt'>, now = Date.now()): string {
  return `${WORK_WORD[item.state]} · ${runTime(item, now)}`;
}

/** How many chips fit before the rest fold into "+n": by the row's width, so a sidebar never gets a cramped cluster. */
export function chipsThatFit(width: number): number {
  if (width <= 0) return 4;
  // One line, never a wrapped cluster: a chip takes about 210 px with its time; the label and "+n" take the rest.
  return Math.max(1, Math.min(5, Math.floor((width - 120) / 210)));
}

export interface RunningRowOptions {
  /** A chip was clicked: open its work, or its card. */
  onOpen: (item: WorkItem, chip: HTMLElement) => void;
  now?: number;
}

export function renderRunningRow(el: HTMLElement, items: readonly WorkItem[], opts: RunningRowOptions): void {
  el.empty();
  el.toggleClass('is-empty', items.length === 0);
  if (!items.length) return;
  const now = opts.now ?? Date.now();
  const live = items.filter((i) => i.state === 'running' || i.state === 'waiting');
  const label = el.createSpan({ cls: 'aic-running__label', text: live.length ? 'Running' : 'Finished' });
  label.setAttr('aria-hidden', 'true');
  const list = el.createDiv({ cls: 'aic-running__chips' });
  list.setAttr('role', 'list');
  list.setAttr('aria-label', live.length ? `${live.length} running in the background` : 'Finished in the background');
  // The live ones first (newest last), then the finished ones: what still runs is what the row is for.
  const ordered = [...live, ...items.filter((i) => !live.includes(i))];
  const fit = chipsThatFit(el.clientWidth);
  const shown = ordered.length > fit ? ordered.slice(0, Math.max(1, fit)) : ordered;
  const rest = ordered.slice(shown.length);
  for (const item of shown) {
    const chip = list.createEl('button', { cls: `aic-running__chip is-${item.state}`, type: 'button' });
    chip.dataset.workId = item.id;
    chip.setAttr('role', 'listitem');
    const dot = chip.createSpan({ cls: `aic-dot aic-dot-${TONE[item.state]}` });
    if (item.state !== 'running') dot.addClass('aic-dot-static');
    chip.createSpan({ cls: 'aic-running__name', text: item.title });
    chip.createSpan({ cls: 'aic-running__time', text: chipWords(item, now) });
    const kind = item.kind === 'helper' ? 'Helper' : 'Background command';
    setTooltip(chip, `${kind}: ${item.title}${item.latest ? `\n${item.latest}` : ''}`);
    chip.setAttr('aria-label', `${kind} ${item.title}, ${chipWords(item, now)}. Open`);
    chip.addEventListener('click', () => opts.onOpen(item, chip));
  }
  if (rest.length) {
    const more = list.createEl('button', { cls: 'aic-running__chip aic-running__more', type: 'button', text: `+${rest.length}` });
    more.setAttr('aria-label', `${rest.length} more in the background: choose one`);
    more.addEventListener('click', (ev) => {
      const menu = new Menu();
      for (const item of rest) menu.addItem((i) => i.setTitle(`${item.title} · ${chipWords(item)}`).onClick(() => opts.onOpen(item, more)));
      menu.showAtMouseEvent(ev);
    });
  }
}

/** The running chips' times, moved on in place (a redraw would eat a click). Returns whether one still runs. */
export function tickRunningRow(el: HTMLElement, get: (id: string) => WorkItem | null, now = Date.now()): boolean {
  let running = false;
  for (const chip of Array.from(el.querySelectorAll<HTMLElement>('.aic-running__chip[data-work-id]'))) {
    const item = get(chip.dataset.workId ?? '');
    if (!item) continue;
    const time = chip.querySelector('.aic-running__time');
    if (time) time.textContent = chipWords(item, now);
    if (item.state === 'running' || item.state === 'waiting') running = true;
  }
  return running;
}

/**
 * The small card a chip opens when the plugin has no view of its work (a background command; a helper from before a
 * reload): its name, its state and time, what it was asked or runs, and the newest word on it.
 */
export function openWorkCard(anchor: HTMLElement, item: WorkItem): () => void {
  const doc = anchor.ownerDocument;
  const root = anchor.closest<HTMLElement>('.aic-root') ?? doc.body;
  // On the document's body: a sidebar's own box would place (and clip) a fixed card as its own.
  doc.body.querySelector(':scope > .aic-running-card')?.remove();
  const card = doc.body.createDiv({ cls: 'aic-running-card' });
  card.setAttr('role', 'dialog');
  card.setAttr('aria-label', item.title);
  const head = card.createDiv({ cls: 'aic-running-card__head' });
  const dot = head.createSpan({ cls: `aic-dot aic-dot-${TONE[item.state]}` });
  if (item.state !== 'running') dot.addClass('aic-dot-static');
  head.createSpan({ cls: 'aic-running-card__title', text: item.title });
  const meta = card.createDiv({ cls: 'aic-running-card__meta', text: `${item.kind === 'helper' ? 'Helper' : 'Background command'} · ${chipWords(item)}` });
  if (item.prompt.trim()) {
    card.createDiv({ cls: 'aic-running-card__label', text: item.kind === 'helper' ? 'Asked' : 'Runs' });
    card.createEl('pre', { cls: 'aic-running-card__prompt', text: item.prompt.length > 1200 ? `${item.prompt.slice(0, 1199)}…` : item.prompt });
  }
  if (item.latest.trim()) {
    card.createDiv({ cls: 'aic-running-card__label', text: item.state === 'running' || item.state === 'waiting' ? 'Latest' : 'Outcome' });
    card.createDiv({ cls: 'aic-running-card__latest', text: item.latest.length > 600 ? `${item.latest.slice(0, 599)}…` : item.latest });
  }
  // Under the chip, inside the chat (fixed: the chat's own box may scroll or clip).
  const a = anchor.getBoundingClientRect();
  const r = root.getBoundingClientRect();
  const width = Math.min(360, Math.max(220, r.width - 24));
  card.style.setProperty('--aic-card-w', `${width}px`);
  card.style.setProperty('--aic-card-x', `${Math.max(r.left + 12, Math.min(a.left, r.right - width - 12))}px`);
  card.style.setProperty('--aic-card-y', `${a.bottom + 6}px`);
  const time = anchor.win.setInterval(() => {
    if (!card.isConnected) return anchor.win.clearInterval(time);
    meta.textContent = `${item.kind === 'helper' ? 'Helper' : 'Background command'} · ${chipWords(item)}`;
  }, 1000);
  const close = (): void => {
    anchor.win.clearInterval(time);
    card.remove();
    doc.removeEventListener('pointerdown', outside, true);
    doc.removeEventListener('keydown', onKey, true);
  };
  const outside = (ev: PointerEvent): void => {
    if (!card.contains(ev.target as Node) && ev.target !== anchor) close();
  };
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') {
      ev.stopPropagation();
      close();
      anchor.focus();
    }
  };
  doc.addEventListener('pointerdown', outside, true);
  doc.addEventListener('keydown', onKey, true);
  return close;
}
