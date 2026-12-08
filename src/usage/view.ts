/* Usage on screen (0.38.0): the week by day as small bars, the totals in
 * words, and in the overview one line per bot. Tokens in and out make the
 * bars; cache reads are named apart and never added in. Dollars only where an
 * engine reported them for a billed turn. */

import { Modal, setIcon } from 'obsidian';
import type { App } from 'obsidian';
import { costWords, summarise, tokens } from './usage';
import { checkLimits, dollars, limitsOn, spendFrom, spendLine } from './limits';
import type { SpendLimits } from './limits';
import type { UsageRow, UsageTotals } from './usage';

const WEEKDAY = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function totalsLine(t: UsageTotals): string {
  if (!t.turns) return 'Nothing used';
  const parts = [`${t.turns} ${t.turns === 1 ? 'turn' : 'turns'}`, `${tokens(t.input)} in`, `${tokens(t.output)} out`];
  if (t.cacheRead) parts.push(`${tokens(t.cacheRead)} read from cache`);
  return parts.join(' · ');
}

/** The week by day: one bar a day (tokens in and out), today last, each with its numbers on hover. */
export function renderWeek(el: HTMLElement, rows: readonly UsageRow[], bot?: string | null): UsageTotals {
  const s = summarise(rows, { days: 7, bot });
  const chart = el.createDiv({ cls: 'aic-usage__week', attr: { role: 'img', 'aria-label': `Tokens over the last 7 days: ${totalsLine(s.all)}` } });
  const peak = Math.max(1, ...s.days.map((d) => d.totals.input + d.totals.output));
  for (const d of s.days) {
    const used = d.totals.input + d.totals.output;
    const col = chart.createDiv({ cls: 'aic-usage__day' });
    const bar = col.createDiv({ cls: 'aic-usage__bar' });
    bar.setCssProps({ '--h': `${Math.round((used / peak) * 100)}%` });
    bar.toggleClass('is-empty', used === 0);
    col.setAttr('title', `${d.day}: ${totalsLine(d.totals)}`);
    const [y, m, dd] = d.day.split('-').map(Number);
    col.createDiv({ cls: 'aic-usage__label', text: WEEKDAY[new Date(y!, m! - 1, dd).getDay()] ?? '' });
  }
  const sum = el.createDiv({ cls: 'aic-usage__sum' });
  sum.createDiv({ cls: 'aic-usage__line', text: totalsLine(s.all) });
  sum.createDiv({ cls: 'aic-usage__cost', text: costWords(s.all) });
  return s.all;
}

/** All bots over the week: the chart, then one line per bot (and plain chats). */
export class UsageModal extends Modal {
  constructor(
    app: App,
    private readonly rows: () => Promise<UsageRow[]>,
    private readonly nameOf: (id: string) => string,
    private readonly limits?: () => SpendLimits,
  ) {
    super(app);
  }

  override onOpen(): void {
    this.modalEl.addClass('aic-usage-modal');
    this.contentEl.addClass('aic-usage');
    this.titleEl.setText('Usage this week');
    void this.rows().then((rows) => this.draw(rows));
  }

  private draw(rows: UsageRow[]): void {
    const el = this.contentEl;
    el.empty();
    this.drawSpending(el, rows);
    renderWeek(el, rows);
    const s = summarise(rows, { days: 7 });
    if (!s.byBot.length) {
      el.createDiv({ cls: 'aic-usage__empty', text: 'Nothing recorded yet. Each finished turn adds a line from now on.' });
      return;
    }
    const list = el.createDiv({ cls: 'aic-usage__bots' });
    for (const { bot, totals } of s.byBot) {
      const row = list.createDiv({ cls: 'aic-usage__bot' });
      const name = row.createDiv({ cls: 'aic-usage__bot-name' });
      setIcon(name.createSpan({ cls: 'aic-usage__bot-icon' }), bot ? 'bot' : 'messages-square');
      name.createSpan({ text: bot ? this.nameOf(bot) : 'Chats without a bot' });
      row.createDiv({ cls: 'aic-usage__bot-line', text: totalsLine(totals) });
      row.createDiv({ cls: 'aic-usage__bot-cost', text: costWords(totals) });
    }
    el.createDiv({ cls: 'aic-usage__note', text: 'Tokens in and out make the bars. Cache reads are shown apart: counted in, they would swell the totals many times over. A dollar figure appears only where the engine reported one for a turn that was billed.' });
  }

  /* SPENDING ON YOUR OWN API KEY, first: what today and the month cost
     against the plugin's own limits. A subscription costs nothing extra and
     is not counted here. */
  private drawSpending(el: HTMLElement, rows: UsageRow[]): void {
    const limits = this.limits?.();
    if (!limits) return;
    const spend = spendFrom(rows);
    const box = el.createDiv({ cls: 'aic-usage__spend' });
    box.createDiv({ cls: 'aic-usage__spend-title', text: 'Spending with your API key' });
    box.createDiv({ cls: 'aic-usage__spend-line', text: spendLine(spend, limits) });
    const verdict = checkLimits(spend, limits);
    const state = !verdict.ok ? verdict.message : verdict.warning ?? (limitsOn(limits) ? 'Within your limits.' : 'No spending limit is set. Set one under Settings, AI engine on this device.');
    box.createDiv({ cls: 'aic-usage__spend-state', text: state });
    if (limitsOn(limits)) {
      const bar = (label: string, used: number, limit: number): void => {
        if (limit <= 0) return;
        const row = box.createDiv({ cls: 'aic-usage__meter', attr: { role: 'meter', 'aria-label': `${label}: ${dollars(used)} of ${dollars(limit)}`, 'aria-valuemin': '0', 'aria-valuemax': String(limit), 'aria-valuenow': String(Math.min(used, limit)) } });
        row.createSpan({ cls: 'aic-usage__meter-label', text: label });
        const track = row.createDiv({ cls: 'aic-usage__meter-track' });
        track.createDiv({ cls: 'aic-usage__meter-fill' }).setCssProps({ '--w': `${Math.min(100, Math.round((used / limit) * 100))}%` });
      };
      bar('Today', spend.today, limits.dailyUsd);
      bar('This month', spend.month, limits.monthlyUsd);
    }
    if (spend.unpricedTurns) box.createDiv({ cls: 'aic-usage__spend-state', text: `${spend.unpricedTurns} ${spend.unpricedTurns === 1 ? 'reply' : 'replies'} this month reported no cost and are not counted.` });
    box.createDiv({ cls: 'aic-usage__note', text: "The limits are the plugin's own, counted on this device from what each reply cost, and they hold whatever your provider allows. On a subscription nothing extra is spent." });
  }
}
