/* The plugin's own connectors on disk (connectors.json, no keys) and their
 * keys in Obsidian's keychain. Nothing here ever returns a key to a view or
 * a bot: `servers()` is read only when a session starts or is updated, and
 * goes straight to Claude Code. */

import { Events } from 'obsidian';
import type { App } from 'obsidian';
import { secretStorageOf } from '../engine/secrets';
import { configFor, connectorProblem, parseConnectors, secretIdFor } from './connectors';
import type { Connector, ConnectorConfig, SeenConnector } from './connectors';

export class ConnectorStore extends Events {
  private list: Connector[] = [];
  /** What the last chat's Claude Code reported, by name: its own and the person's connectors, with their state. */
  private seen: SeenConnector[] = [];
  private seenAt = 0;

  constructor(private readonly app: App, private readonly path: string) {
    super();
  }

  async load(): Promise<void> {
    try {
      const adapter = this.app.vault.adapter;
      if (!(await adapter.exists(this.path))) return;
      const text = await adapter.read(this.path);
      this.list = parseConnectors(text);
      const raw = JSON.parse(text) as { seen?: unknown; seenAt?: unknown };
      if (Array.isArray(raw.seen)) this.seen = raw.seen.filter((s): s is SeenConnector => !!s && typeof (s as SeenConnector).name === 'string');
      if (typeof raw.seenAt === 'number') this.seenAt = raw.seenAt;
    } catch {
      this.list = [];
    }
  }

  private async save(): Promise<void> {
    await this.app.vault.adapter.write(this.path, JSON.stringify({ connectors: this.list, seen: this.seen, seenAt: this.seenAt }, null, 2));
    this.trigger('changed');
  }

  get all(): readonly Connector[] {
    return this.list;
  }

  get lastSeen(): { list: readonly SeenConnector[]; at: number } {
    return { list: this.seen, at: this.seenAt };
  }

  /** Whether this Obsidian has a keychain to keep keys in (1.11.4 and newer). */
  get canKeepKeys(): boolean {
    return secretStorageOf(this.app) !== null;
  }

  /** Whether a key is kept for the connector (never the key). */
  hasKey(name: string): boolean {
    return !!secretStorageOf(this.app)?.getSecret(secretIdFor(name))?.trim();
  }

  /** Add or replace a connector, its key into the keychain. Returns a problem in words, or null. */
  async add(c: Connector, key: string): Promise<string | null> {
    const others = this.list.filter((x) => x.name !== c.name).map((x) => x.name);
    const problem = connectorProblem(c, others);
    if (problem) return problem;
    if (c.key.place !== 'none') {
      const store = secretStorageOf(this.app);
      if (!store) return 'This Obsidian has no keychain to keep the key in. Update Obsidian (1.11.4 or newer).';
      if (!key.trim()) return 'Paste the key first.';
      store.setSecret(secretIdFor(c.name), key.trim());
    }
    this.list = [...this.list.filter((x) => x.name !== c.name), c];
    await this.save();
    return null;
  }

  /** A connector out, and its key blanked in the keychain. */
  async remove(name: string): Promise<void> {
    secretStorageOf(this.app)?.setSecret(secretIdFor(name), '');
    this.list = this.list.filter((x) => x.name !== name);
    await this.save();
  }

  /** Every connector with its key filled in, for Claude Code; one that needs a key it does not have is left out. */
  servers(): Record<string, ConnectorConfig> {
    const store = secretStorageOf(this.app);
    const out: Record<string, ConnectorConfig> = {};
    for (const c of this.list) {
      const cfg = configFor(c, c.key.place === 'none' ? null : (store?.getSecret(secretIdFor(c.name)) ?? null));
      if (cfg) out[c.name] = cfg;
    }
    return out;
  }

  /** What a session's Claude Code reported at its start: kept so the settings can show every connector the bots have. */
  noteSeen(list: SeenConnector[]): void {
    if (!list.length) return;
    const same = list.length === this.seen.length && list.every((s, i) => s.name === this.seen[i]?.name && s.status === this.seen[i]?.status);
    this.seenAt = Date.now();
    if (same) return;
    this.seen = list;
    void this.save();
  }
}
