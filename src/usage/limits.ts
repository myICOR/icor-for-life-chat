/* SPENDING LIMITS FOR YOUR OWN API KEY (1.0.5). Feedback, 2026-12-01: "whenever we
 * add API tokens for AI access, we need an easy to access usage information,
 * and token costs indicator + usage limits that are independent of what is
 * set on the provider's monthly limits, so we ensure the user won't spend too
 * much." The limits are the plugin's own: a day and a month, in dollars,
 * counted from what each billed reply cost (usage.jsonl), and checked before
 * every reply and between the rounds of one. They hold whatever the provider
 * allows. A model with no known price is refused while a limit is on: a limit
 * that cannot count is no limit. */

import type { UsageRow } from './usage';

export interface SpendLimits {
  /** Dollars a day; 0 means no daily limit. */
  dailyUsd: number;
  /** Dollars a calendar month; 0 means no monthly limit. */
  monthlyUsd: number;
}

export const DEFAULT_SPEND_LIMITS: SpendLimits = { dailyUsd: 2, monthlyUsd: 20 };

export interface Spend {
  /** Billed dollars today, local day. */
  today: number;
  /** Billed dollars this calendar month. */
  month: number;
  /** Billed turns this month that reported no cost: spent, but not counted. */
  unpricedTurns: number;
}

const two = (n: number): string => String(n).padStart(2, '0');
const dayOf = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

/** What the billed turns cost today and this month. Subscription turns cost nothing extra and are not counted. */
export function spendFrom(rows: readonly UsageRow[], now = Date.now()): Spend {
  const today = dayOf(now);
  const month = today.slice(0, 7);
  const out: Spend = { today: 0, month: 0, unpricedTurns: 0 };
  for (const r of rows) {
    if (r.billing !== 'billed' || !r.day.startsWith(month)) continue;
    if (r.cost === null) {
      out.unpricedTurns += 1;
      continue;
    }
    out.month += r.cost;
    if (r.day === today) out.today += r.cost;
  }
  return out;
}

export const limitsOn = (l: SpendLimits): boolean => l.dailyUsd > 0 || l.monthlyUsd > 0;

/** Dollars the way people read them: $0.42, < $0.01, $12.00. */
export function dollars(v: number): string {
  if (v > 0 && v < 0.01) return '< $0.01';
  return `$${v.toFixed(2)}`;
}

export type LimitVerdict =
  | { ok: true; leftUsd: number | null; warning: string | null }
  | { ok: false; message: string };

const WARN_AT = 0.8;

/** May the next reply go out, how much is left for it, and is it close. */
export function checkLimits(spend: Spend, limits: SpendLimits): LimitVerdict {
  if (limits.dailyUsd > 0 && spend.today >= limits.dailyUsd) {
    return { ok: false, message: `You reached your daily spending limit: ${dollars(spend.today)} of ${dollars(limits.dailyUsd)} today. It starts again tomorrow, or raise it under Settings, AI engine on this device.` };
  }
  if (limits.monthlyUsd > 0 && spend.month >= limits.monthlyUsd) {
    return { ok: false, message: `You reached your monthly spending limit: ${dollars(spend.month)} of ${dollars(limits.monthlyUsd)} this month. It starts again next month, or raise it under Settings, AI engine on this device.` };
  }
  const left: number[] = [];
  if (limits.dailyUsd > 0) left.push(limits.dailyUsd - spend.today);
  if (limits.monthlyUsd > 0) left.push(limits.monthlyUsd - spend.month);
  let warning: string | null = null;
  if (limits.dailyUsd > 0 && spend.today >= limits.dailyUsd * WARN_AT) warning = `${dollars(spend.today)} of your ${dollars(limits.dailyUsd)} daily limit used.`;
  else if (limits.monthlyUsd > 0 && spend.month >= limits.monthlyUsd * WARN_AT) warning = `${dollars(spend.month)} of your ${dollars(limits.monthlyUsd)} monthly limit used.`;
  return { ok: true, leftUsd: left.length ? Math.min(...left) : null, warning };
}

/** One line for under a reply and for the usage view: today and the month against their limits. */
export function spendLine(spend: Spend, limits: SpendLimits): string {
  const part = (label: string, used: number, limit: number): string => (limit > 0 ? `${label} ${dollars(used)} of ${dollars(limit)}` : `${label} ${dollars(used)}, no limit`);
  return `${part('Today', spend.today, limits.dailyUsd)} · ${part('this month', spend.month, limits.monthlyUsd)}`;
}

/** The words for a model whose price the plugin does not know, while a limit is on. */
export function unpricedModelMessage(model: string): string {
  return `The plugin does not know what ${model} costs, so your spending limit could not count it. Choose another model under Settings, AI engine on this device, or set both limits to 0 to turn them off.`;
}
