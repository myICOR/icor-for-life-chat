/* THE LAST FEW REPLAYS, KEPT (2.0.4). Switching between a bot's sessions in its one tab reads each session again from
 * its file, and a long one takes a second (Forge's 340 MB session). A session whose file has not changed since it was
 * read gives the same replay, so the replay is kept against the file's own stamp (its size and its time) and handed
 * back at once. A file that changed (the conversation went on) is read again. Each caller gets its own copy, so a
 * view that changes what it was given never changes what is kept. A replay is small (under 2 MB for 400 messages). */

export class ReplayCache<T> {
  private readonly held = new Map<string, { stamp: string; value: T }>();

  constructor(private readonly size = 6) {}

  /** The value kept under this key for exactly this stamp, as a copy; null when there is none or the stamp moved on. */
  get(key: string, stamp: string | null): T | null {
    if (stamp === null) return null;
    const hit = this.held.get(key);
    if (!hit) return null;
    if (hit.stamp !== stamp) {
      this.held.delete(key);
      return null;
    }
    // The newest used goes last, so the oldest is the first to go.
    this.held.delete(key);
    this.held.set(key, hit);
    return copyOf(hit.value);
  }

  /** Keep a value under its stamp; a key without a stamp keeps nothing. Returns a copy for the caller. */
  set(key: string, stamp: string | null, value: T): T {
    if (stamp === null) return value;
    const kept = copyOf(value);
    if (kept === value) return value;
    this.held.delete(key);
    this.held.set(key, { stamp, value: kept });
    while (this.held.size > this.size) {
      const oldest = this.held.keys().next().value;
      if (oldest === undefined) break;
      this.held.delete(oldest);
    }
    return value;
  }

  /** Forget one key (a session forked, renamed or deleted). */
  drop(key: string): void {
    this.held.delete(key);
  }

  /** The keys kept now, oldest used first. */
  keys(): string[] {
    return [...this.held.keys()];
  }

  get count(): number {
    return this.held.size;
  }
}

/** A deep copy, or the value itself when it cannot be copied (then it is not kept either). */
function copyOf<T>(value: T): T {
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
}
