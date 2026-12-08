/* THE LAUNCHER MENU OPENS AT ONCE (1.8.0-test.33).
 *
 * The menu lists each runtime's recent sessions. Codex answers `thread/list`
 * in about a second (measured 6 Dec 2026: 920 ms and 960 ms, an empty list
 * both times, the shared service already running), and the menu waited for
 * it: the ribbon and ICOR Interface's "Holista AI" row opened it 1.3 s late.
 *
 * Now every runtime gets a short wait. A list that answers inside it is used
 * as it is; a slower one is replaced by what it answered last time (or
 * nothing on the very first open), and its answer, when it comes, is kept for
 * the next open. Pure: the caller owns the cache. */

export interface RecentRow {
  sessionId: string;
  title: string;
  lastModified: number;
}

/** How long the menu waits for a runtime's list before it shows what it has. */
export const RECENT_WAIT_MS = 40;

const LATE = Symbol('late');

/**
 * One runtime's recent sessions for the menu: the fresh list if it comes within `waitMs`, else the cached one.
 * The fresh list always lands in `cache` when it comes, also after the wait; a failed list keeps the cache.
 */
export async function recentWithin<T extends RecentRow>(
  key: string,
  load: () => Promise<T[]>,
  cache: Map<string, T[]>,
  waitMs: number = RECENT_WAIT_MS,
): Promise<T[]> {
  const fresh = load().then(
    (rows) => {
      cache.set(key, rows);
      return rows;
    },
    () => cache.get(key) ?? [],
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof LATE>((resolve) => {
    timer = setTimeout(() => resolve(LATE), waitMs);
  });
  const first = await Promise.race([fresh, late]);
  if (timer !== undefined) clearTimeout(timer);
  return first === LATE ? (cache.get(key) ?? []) : first;
}
