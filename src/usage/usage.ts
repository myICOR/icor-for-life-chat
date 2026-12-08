/* USAGE OVER TIME (0.38.0). The request was for the findings' item 3: "what did
 * Holista use this week?" One row per finished turn goes into the plugin's
 * own data folder (usage.jsonl), never into the vault's schema: the day, the
 * bot, the engine, the model, the tokens in and out, the cache reads, and a
 * cost only where the engine reported one for a billed turn. A turn on a
 * subscription records its tokens and no cost: it cost nothing extra, and a
 * number nobody measured is absent, never a guess. Cache reads are kept apart
 * from the totals, because counted in they swell them many times over. */

export type UsageBilling = 'subscription' | 'billed' | 'unknown';

export interface UsageRow {
  /** When the turn ended (ms). */
  at: number;
  /** YYYY-MM-DD, local. */
  day: string;
  /** The bot's id, or null for a chat with no bot. */
  bot: string | null;
  engine: string;
  model: string | null;
  input: number;
  output: number;
  cacheRead: number;
  /** Dollars, only where the engine reported them for a billed turn; else null. */
  cost: number | null;
  billing: UsageBilling;
}

const dayOf = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

/** A finished turn as a row: the cost is kept only for a billed turn that reported one. */
export function usageRow(input: {
  at: number; bot: string | null; engine: string; model: string | null;
  inputTokens: number; outputTokens: number; cacheReadTokens: number; reportedCostUsd: number | null; billing: UsageBilling;
}): UsageRow {
  const cost = input.billing === 'billed' && typeof input.reportedCostUsd === 'number' && input.reportedCostUsd > 0 ? input.reportedCostUsd : null;
  return {
    at: input.at,
    day: dayOf(input.at),
    bot: input.bot,
    engine: input.engine,
    model: input.model || null,
    input: n(input.inputTokens),
    output: n(input.outputTokens),
    cacheRead: n(input.cacheReadTokens),
    cost,
    billing: input.billing,
  };
}

/** A row worth keeping: something was used. */
export const worthRecording = (row: UsageRow): boolean => row.input + row.output + row.cacheRead > 0 || row.cost !== null;

/** The rows in a usage.jsonl text; a broken line is skipped, never fatal. */
export function parseUsage(text: string): UsageRow[] {
  const out: UsageRow[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as Partial<UsageRow>;
      if (typeof r.at !== 'number' || typeof r.day !== 'string') continue;
      out.push({
        at: r.at, day: r.day, bot: typeof r.bot === 'string' ? r.bot : null, engine: String(r.engine ?? 'unknown'), model: typeof r.model === 'string' ? r.model : null,
        input: n(r.input), output: n(r.output), cacheRead: n(r.cacheRead), cost: typeof r.cost === 'number' ? r.cost : null,
        billing: r.billing === 'subscription' || r.billing === 'billed' ? r.billing : 'unknown',
      });
    } catch {
      // A line half written when Obsidian closed: skipped.
    }
  }
  return out;
}

export interface UsageTotals { turns: number; input: number; output: number; cacheRead: number; cost: number | null; billedTurns: number; subscriptionTurns: number }

const empty = (): UsageTotals => ({ turns: 0, input: 0, output: 0, cacheRead: 0, cost: null, billedTurns: 0, subscriptionTurns: 0 });

function add(t: UsageTotals, r: UsageRow): void {
  t.turns += 1;
  t.input += r.input;
  t.output += r.output;
  t.cacheRead += r.cacheRead;
  if (r.cost !== null) t.cost = (t.cost ?? 0) + r.cost;
  if (r.billing === 'billed') t.billedTurns += 1;
  if (r.billing === 'subscription') t.subscriptionTurns += 1;
}

/** The last `days` days, ending today: one total per day (oldest first), one per bot, and all of them. */
export function summarise(rows: readonly UsageRow[], opts: { days?: number; now?: number; bot?: string | null } = {}): {
  days: Array<{ day: string; totals: UsageTotals }>;
  byBot: Array<{ bot: string | null; totals: UsageTotals }>;
  all: UsageTotals;
} {
  const count = opts.days ?? 7;
  const now = opts.now ?? Date.now();
  const days: string[] = [];
  for (let i = count - 1; i >= 0; i--) days.push(dayOf(now - i * 86400000));
  const inRange = new Set(days);
  const perDay = new Map(days.map((d) => [d, empty()]));
  const perBot = new Map<string | null, UsageTotals>();
  const all = empty();
  for (const r of rows) {
    if (!inRange.has(r.day)) continue;
    if (opts.bot !== undefined && r.bot !== opts.bot) continue;
    add(perDay.get(r.day)!, r);
    const b = perBot.get(r.bot) ?? empty();
    add(b, r);
    perBot.set(r.bot, b);
    add(all, r);
  }
  return {
    days: days.map((day) => ({ day, totals: perDay.get(day)! })),
    byBot: [...perBot.entries()].map(([bot, totals]) => ({ bot, totals })).sort((a, b) => b.totals.input + b.totals.output - (a.totals.input + a.totals.output)),
    all,
  };
}

/** Tokens the way people read them: 840, 12.4k, 1.2M. */
export function tokens(v: number): string {
  if (v < 1000) return String(v);
  if (v < 1_000_000) return `${(v / 1000).toFixed(v < 10_000 ? 1 : 0)}k`;
  return `${(v / 1_000_000).toFixed(1)}M`;
}

/** What a total cost, in words that never guess: dollars only where reported; a subscription costs nothing extra. */
export function costWords(t: UsageTotals): string {
  if (t.cost !== null) {
    const dollars = t.cost < 0.01 ? '< $0.01' : `$${t.cost.toFixed(2)}`;
    return t.subscriptionTurns ? `${dollars} billed; the rest on your subscription, nothing extra` : `${dollars} billed`;
  }
  if (t.turns === 0) return 'Nothing used';
  if (t.subscriptionTurns === t.turns) return 'On your subscription: nothing extra';
  if (t.billedTurns) return 'Billed per use; the engine reported no cost';
  return 'No cost reported';
}
