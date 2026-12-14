import type { App } from 'obsidian';

/** Only unsent entries live in device storage. After a reload the person chooses
 * whether to retry, so an interrupted turn cannot launch a duplicate action. */
export interface Waiting<T> { id: string; text: string; payload: T }
export class Outbox<T> {
  private readonly key: string;
  constructor(private readonly app: App, key: string) { this.key = 'icor-chat-queue-v1:' + key; }

  read(): Waiting<T>[] {
    const data: unknown = this.app.loadLocalStorage(this.key);
    if (!Array.isArray(data)) return [];
    return data.filter((value: unknown): value is Waiting<T> => {
      const x = value as Partial<Waiting<T>> | null;
      return !!x && typeof x.id === 'string' && typeof x.text === 'string' && !!x.payload;
    });
  }

  update(entry: Waiting<T>, remove = false): void {
    const list = this.read();
    const at = list.findIndex((e) => e.id === entry.id);
    if (remove) {
      if (at >= 0) list.splice(at, 1);
    } else if (at < 0) list.push(entry);
    else list[at] = entry;
    this.app.saveLocalStorage(this.key, list.length ? list : null);
  }
}
