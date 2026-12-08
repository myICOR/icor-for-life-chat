/* The person's API keys (1.8.0-test.34, ICOR-81): what each is in keys.json (no key), the key itself only in Obsidian's
 * keychain. Nothing here hands a key to a view, a note or a bot's words: `envFor` is read only when a chat's process
 * starts, and goes straight into that process's environment. Every value kept is also handed to the masker
 * (src/safety/knownSecrets.ts), so it is hidden wherever it would show. */

import { Events } from 'obsidian';
import type { App } from 'obsidian';
import { secretStorageOf } from '../engine/secrets';
import { setKnownSecrets } from '../safety/knownSecrets';
import { EARLIER_KEYS, accessText, keyAccessId, keyBots, keyEnvFor, keyProblem, keySecretId, keyTail, keyValueProblem, keysFile, keysNote, parseAccess, parseKeys, withAccess } from './keys';
import type { ApiKey } from './keys';

export class ApiKeyStore extends Events {
  private list: ApiKey[] = [];
  /** Other values to hide beside the keys here (the connectors' keys), asked for on every refresh. */
  private extra: () => Array<{ value: string; label: string }> = () => [];

  constructor(private readonly app: App, private readonly path: string) {
    super();
  }

  /** The connectors' keys are hidden by value too (they are in the keychain beside these). */
  alsoHide(fn: () => Array<{ value: string; label: string }>): void {
    this.extra = fn;
    this.refreshMask();
  }

  async load(): Promise<void> {
    try {
      const adapter = this.app.vault.adapter;
      this.list = (await adapter.exists(this.path)) ? parseKeys(await adapter.read(this.path)) : [];
    } catch {
      this.list = [];
    }
    // Who may use each key, Codex and its variable come from the keychain only, never from the file (security review).
    this.list = this.list.map((k) => withAccess(k, parseAccess(this.secretValue(keyAccessId(k.name)))));
    // The keys the plugin kept before show up as soon as their keychain entry holds one; no bot may use them until chosen.
    let added = false;
    for (const e of EARLIER_KEYS) {
      if (this.list.some((k) => k.secretId === e.secretId)) continue;
      if (!this.secretValue(e.secretId)) continue;
      const taken = this.list.some((k) => k.env === e.env || k.name.toLowerCase() === e.name.toLowerCase());
      if (taken) continue;
      this.list.push({ ...e, bots: [], addedAt: Date.now() });
      added = true;
    }
    if (added) await this.save();
    else this.refreshMask();
  }

  private async save(): Promise<void> {
    const store = secretStorageOf(this.app);
    for (const k of this.list) store?.setSecret(keyAccessId(k.name), accessText(k));
    await this.app.vault.adapter.write(this.path, keysFile(this.list));
    this.refreshMask();
    this.trigger('changed');
  }

  /** Every value kept, to the masker, under its variable. Read fresh from the keychain (it may be changed there too). */
  refreshMask(): void {
    const mine = this.list.map((k) => ({ value: this.secretValue(k.secretId) ?? '', label: `$${k.env}` }));
    let others: Array<{ value: string; label: string }> = [];
    try {
      others = this.extra();
    } catch {
      others = [];
    }
    setKnownSecrets([...mine, ...others]);
  }

  private secretValue(secretId: string): string | null {
    const v = secretStorageOf(this.app)?.getSecret(secretId)?.trim() ?? '';
    return v || null;
  }

  get all(): readonly ApiKey[] {
    return this.list;
  }

  /** Whether this Obsidian has a keychain to keep keys in (1.11.4 and newer). */
  get canKeepKeys(): boolean {
    return secretStorageOf(this.app) !== null;
  }

  get(name: string): ApiKey | null {
    return this.list.find((k) => k.name === name) ?? null;
  }

  /** Whether a value is kept for it (never the value). */
  hasKey(name: string): boolean {
    const k = this.get(name);
    return !!(k && this.secretValue(k.secretId));
  }

  /** Its last four characters, for the list; never more. */
  tail(name: string): string {
    const k = this.get(name);
    return k ? keyTail(this.secretValue(k.secretId)) : '';
  }

  /** Add a key, or replace one's value (same name). A problem in words, or null. */
  async add(spec: Omit<ApiKey, 'secretId' | 'addedAt'> & { secretId?: string; addedAt?: number }, value: string): Promise<string | null> {
    const store = secretStorageOf(this.app);
    if (!store) return 'This Obsidian has no keychain to keep the key in. Update Obsidian (1.11.4 or newer).';
    const before = this.get(spec.name.trim());
    const others = this.list.filter((k) => k !== before);
    const k: ApiKey = {
      name: spec.name.trim(),
      env: spec.env.trim(),
      ...(spec.hint?.trim() ? { hint: spec.hint.trim() } : {}),
      secretId: before?.secretId ?? spec.secretId ?? keySecretId(spec.name),
      // Asked again for a key it has: who may use it stays as the person set it.
      bots: before ? keyBots(before) : keyBots(spec),
      ...(before?.owner ?? spec.owner ? { owner: before?.owner ?? spec.owner } : {}),
      // In Codex chats only when the person turned it on (never from a bot's request).
      ...(before?.codex === true ? { codex: true } : {}),
      addedAt: before?.addedAt ?? spec.addedAt ?? Date.now(),
    };
    const problem = keyProblem(k, others) ?? keyValueProblem(value);
    if (problem) return problem;
    try {
      store.setSecret(k.secretId, value.trim());
    } catch (error) {
      return `Obsidian's keychain did not take it: ${error instanceof Error ? error.message : String(error)}`;
    }
    this.list = before ? this.list.map((x) => (x === before ? k : x)) : [...this.list, k];
    await this.save();
    return null;
  }

  /** A new value for a key that is kept. */
  async replace(name: string, value: string): Promise<string | null> {
    const k = this.get(name);
    if (!k) return 'That key is no longer here.';
    return this.add(k, value);
  }

  /** Which bots may use it: 'all', or these bot ids (none: an empty list). */
  async setBots(name: string, bots: 'all' | string[]): Promise<void> {
    if (!this.get(name)) return;
    this.list = this.list.map((x) => (x.name === name ? { ...x, bots: bots === 'all' ? 'all' : [...new Set(bots)] } : x));
    await this.save();
  }

  /** Also in Codex chats, where the model can see what a command prints (off unless the person turns it on). */
  async setCodex(name: string, on: boolean): Promise<void> {
    if (!this.get(name)) return;
    this.list = this.list.map((x) => (x.name === name ? { ...x, codex: on } : x));
    await this.save();
  }

  botsOf(name: string): 'all' | string[] {
    const k = this.get(name);
    return k ? keyBots(k) : [];
  }

  /** A key out, and its value blanked in the keychain. */
  async remove(name: string): Promise<void> {
    const k = this.get(name);
    if (!k) return;
    secretStorageOf(this.app)?.setSecret(k.secretId, '');
    secretStorageOf(this.app)?.setSecret(keyAccessId(k.name), '');
    this.list = this.list.filter((x) => x !== k);
    await this.save();
  }

  /** The environment a chat of this bot starts with. Read only to start a process. */
  envFor(botId: string | null, provider: string | null = null): Record<string, string> {
    this.refreshMask();
    return keyEnvFor(this.list, botId, (k) => this.secretValue(k.secretId), provider);
  }

  /** Every variable a key goes in (never a value): kept out of the processes a chat starts that are not the bot. */
  envNames(): string[] {
    return this.list.map((k) => k.env);
  }

  /** What a bot's session is told about its keys: variables and names, never a value. */
  noteFor(botId: string | null, provider: string | null = null): string {
    return keysNote(this.list, botId, (k) => !!this.secretValue(k.secretId), provider);
  }
}
