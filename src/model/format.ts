/* Number and time voices. Pure, and shared by the DOM helpers and the facts
 * builder so a duration reads the same everywhere it appears. */

const UNITS: Array<[number, string]> = [
  [86_400_000, 'D'],
  [3_600_000, 'H'],
  [60_000, 'M'],
];

/** `NOW` / `4M` / `2H` / `1D`, the age voice. */
export function shortAge(ms: number): string {
  if (ms < 60_000) return 'NOW';
  for (const [size, suffix] of UNITS) {
    if (ms >= size) return `${Math.floor(ms / size)}${suffix}`;
  }
  return 'NOW';
}

/**
 * How long ago, in words a member reads at a glance (1.5.2, run 3's R3-23:
 * "1M" in the sessions list read as a month or a million): `just now`,
 * `1 min ago`, `3 hours ago`, `yesterday`, `4 days ago`, `2 weeks ago`.
 */
export function plainAge(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  const weeks = Math.floor(days / 7);
  return weeks < 9 ? `${weeks} weeks ago` : `${Math.floor(days / 30)} months ago`;
}

/**
 * A duration, quiet and in lower case (1.8.0-test.21, ICOR-68, INKLINERL: "1.2 s", never "1MS"): `0.4 s`, `3.2 s`,
 * `1 min 4 s`, `2 h 5 min`. Under a tenth of a second reads `0.1 s`, never "0 ms": a step that ran took some time.
 */
export function shortDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 59_950) return `${Math.max(0.1, Math.round(ms / 100) / 10).toFixed(1)} s`;
  return wholeDuration(Math.round(ms / 1000) * 1000);
}

/** Whole seconds and up: `0 s`, `41 s`, `1 min 4 s`, `2 h 5 min`. A running clock's voice. */
export function wholeDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

/**
 * THE TIME ON A STEP'S ROW (1.8.0-test.21, ICOR-68). Measured from its call to its result (a background step: to its
 * task notification). While it runs it counts up in whole seconds from the first second; once it is over it is the
 * final duration. Empty when it is not known: no start (a replay that stored no times), an end before or at its
 * start (both stamped at one moment, which is a missing measurement, not a step that took nothing).
 */
export function stepTime(startedAt: number, finishedAt: number | null, now: number): string {
  if (!Number.isFinite(startedAt)) return '';
  if (finishedAt === null) {
    const ran = now - startedAt;
    return Number.isFinite(ran) && ran >= 1000 ? wholeDuration(ran) : '';
  }
  const took = finishedAt - startedAt;
  return Number.isFinite(took) && took > 0 ? shortDuration(took) : '';
}

/**
 * What a step's row says for its time now (1.8.0-test.21, ICOR-68): a background step at work "running · 12 s" (its
 * end is its task notification, so it is never "done" at its first result); any other step its live count while it
 * runs and its final time after; nothing when the time is not known.
 */
export function stepTimeWords(row: { status: string; background: boolean; startedAt: number; finishedAt: number | null }, now: number): string {
  const running = row.status === 'running';
  // Over with no end stamped (a step settled at the turn's end, a background step read back): no time.
  if (!running && row.finishedAt === null) return '';
  const time = stepTime(row.startedAt, running ? null : row.finishedAt, now);
  if (running && row.background) return time ? `running · ${time}` : 'running';
  return time;
}

export function compactNumber(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}K`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

/** Home-shortened for display. The copied string is always the original. */
export function displayPath(path: string, home: string): string {
  return home && path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

/**
 * The own-key engine's per-reply cost line (`chat-mobile-engine-spec-v1.md`
 * section 3/4, `StreamRenderer.appendOwnKeyCostLine`). "about 0.004 USD" for
 * a fraction of a cent, "about 0.02 USD" once cent precision stops losing
 * the figure. `null` (an unpriced model, or nothing the wire reported)
 * renders NOTHING - the caller never calls this for null, and this function
 * never turns one into a string, because "about 0.00 USD" would be the
 * exact invented number `engine/cost.ts`'s own price table refuses to
 * produce.
 */
export function ownKeyCostLine(costUsd: number): string {
  const rounded = costUsd < 0.01 ? costUsd.toFixed(4) : costUsd.toFixed(2);
  return `about ${rounded} USD`;
}

/** `YYYY-MM-DD` in the machine's own day, the way the vault dates everything. */
export function localDate(now = Date.now()): string {
  const d = new Date(now);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** A model id in words: claude-opus-5-5 is "Opus 5.5". Anything else stays as it is. */
export function friendlyModelName(id: string): string {
  const m = /^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/i.exec(id.trim());
  if (!m) return id;
  const family = m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1).toLowerCase();
  return `${family} ${m[2]}${m[3] ? `.${m[3]}` : ''}${m[4] ? ' (1M)' : ''}`;
}
