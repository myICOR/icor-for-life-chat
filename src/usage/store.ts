/* The usage rows on disk: usage.jsonl in the plugin's own folder, one line a
 * turn, appended. Read whole for the overview; a few hundred bytes a turn. */

import type { App } from 'obsidian';
import { parseUsage, worthRecording } from './usage';
import type { UsageRow } from './usage';

export class UsageLog {
  private cache: UsageRow[] | null = null;
  private listeners = new Set<() => void>();

  constructor(private readonly app: App, private readonly path: string) {}

  async append(row: UsageRow): Promise<void> {
    if (!worthRecording(row)) return;
    const line = `${JSON.stringify(row)}\n`;
    try {
      const adapter = this.app.vault.adapter;
      if (await adapter.exists(this.path)) await adapter.append(this.path, line);
      else await adapter.write(this.path, line);
      this.cache?.push(row);
      for (const fn of this.listeners) fn();
    } catch (error) {
      console.warn('[icor-for-life-chat] could not record usage', error);
    }
  }

  async rows(): Promise<UsageRow[]> {
    if (this.cache) return this.cache;
    try {
      const adapter = this.app.vault.adapter;
      this.cache = (await adapter.exists(this.path)) ? parseUsage(await adapter.read(this.path)) : [];
    } catch {
      this.cache = [];
    }
    return this.cache;
  }

  /** Called after each new row; returns the way to stop listening. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
