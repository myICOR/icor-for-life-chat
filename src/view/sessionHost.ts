/* THE SESSION HOST (1.8.0-test.7, feedback: "closing a tab must not stop a session").
 *
 * The plugin's own list of chats that are at work with no tab showing them: a
 * tab closed mid-turn, a bot's tab turned to another of its sessions, a nested
 * session a bot started in the background. Each is filed under its key (the
 * bot, `bot#nested`, or `chat:<session>`), keeps its session, its stream and
 * its helpers running, and is attached to a tab again when the person opens it.
 * It knows nothing of Obsidian: what it holds only has to attach, release and
 * say whether it is still at work. */

export interface Hosted {
  /** Still working: a turn, a question for the person, a helper. */
  readonly atWork: boolean;
  /** The work is done and no tab shows it: end the conversation for real and let go. */
  releaseFromHost(): void;
}

export class SessionHost<T extends Hosted = Hosted> {
  private readonly held = new Map<string, T>();

  /** File a view at work under its key. A second one under the same key lets the first go (never two writers). */
  park(key: string, view: T): void {
    const before = this.held.get(key);
    this.held.set(key, view);
    if (before && before !== view) before.releaseFromHost();
  }

  /** The view at work under this key, taken out to be shown in a tab; null when there is none. */
  take(key: string): T | null {
    const view = this.held.get(key) ?? null;
    if (view) this.held.delete(key);
    return view;
  }

  /** The view at work under this key, left where it is (to send it a message). */
  peek(key: string): T | null {
    return this.held.get(key) ?? null;
  }

  /** A view let go of itself. Only that view is forgotten, never a newer one under its key. */
  forget(key: string, view: T): void {
    if (this.held.get(key) === view) this.held.delete(key);
  }

  has(key: string): boolean {
    return this.held.has(key);
  }

  keys(): string[] {
    return [...this.held.keys()];
  }

  get size(): number {
    return this.held.size;
  }

  /** Obsidian quits or the plugin goes: every view is let go. */
  releaseAll(): void {
    const all = [...this.held.values()];
    this.held.clear();
    for (const view of all) view.releaseFromHost();
  }
}

/**
 * Whether a chat is still at work, for the host (1.8.0-test.8): a turn running, or a helper of it whose chip still
 * has a job - one working (a continued one included), or one that finished while no tab showed it and whose
 * result has not been seen. Such a view stays parked with its live state, so a tab opened on it later shows the
 * chip as it is, not a replay that has forgotten it.
 */
export function chatAtWork(busy: boolean, chips: ReadonlyArray<{ status: string; openedAt: number | null }>): boolean {
  return busy || chips.some((t) => t.status === 'running' || t.openedAt === null);
}
