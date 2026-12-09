/* The plugin's own connectors on disk (connectors.json, no keys) and their
 * keys in Obsidian's keychain. Nothing here ever returns a key to a view or
 * a bot: `servers()` is read only when a session starts or is updated, and
 * goes straight to Claude Code. */

import { Events } from 'obsidian';
import type { App } from 'obsidian';
import { secretStorageOf } from '../engine/secrets';
import { clientSecretIdFor, configFor, connectorBots, connectorProblem, connectorSlug, connectorsNote, grantIdFor, keyStoreOf, parseConnectors, secretIdFor, serverNamesFor, usableBy } from './connectors';
import { MacKeychain, macKeychainName } from './macKeychain';
import type { KeyStore } from './connectors';
import { needsRefresh, refresh } from './oauth';
import type { ClientInfo, Http, OAuthGrant } from './oauth';
import type { Connector, ConnectorConfig, SeenConnector } from './connectors';

export class ConnectorStore extends Events {
  private list: Connector[] = [];
  /** What the last chat's Claude Code reported, by name: its own and the person's connectors, with their state. */
  private seen: SeenConnector[] = [];
  private seenAt = 0;

  /** Keys kept in the Mac Keychain, read once at load and on every change (servers() is read without waiting). */
  private readonly macKeys = new Map<string, string>();

  constructor(private readonly app: App, private readonly path: string, readonly mac: MacKeychain = new MacKeychain(null)) {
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
    await this.readMacKeys();
  }

  /** The keys of connectors kept in the Mac Keychain, into memory for servers(). */
  private async readMacKeys(): Promise<void> {
    for (const c of this.list) {
      if (keyStoreOf(c) === 'obsidian' || c.key.place === 'none') continue;
      const key = await this.mac.get(c.name);
      if (key) this.macKeys.set(c.name, key);
      else this.macKeys.delete(c.name);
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
    const c = this.list.find((x) => x.name === name);
    return !!(c ? this.keyOf(c) : secretStorageOf(this.app)?.getSecret(secretIdFor(name))?.trim());
  }

  /** A connector by its name. */
  get(name: string): Connector | null {
    return this.list.find((x) => x.name === name) ?? null;
  }

  /** Its key from where it is kept (Obsidian's keychain first when it is in both); null when none is kept. */
  private keyOf(c: Connector): string | null {
    const where = keyStoreOf(c);
    const fromObsidian = where !== 'mac' ? (secretStorageOf(this.app)?.getSecret(secretIdFor(c.name))?.trim() ?? '') : '';
    if (fromObsidian) return fromObsidian;
    const fromMac = where !== 'obsidian' ? (this.macKeys.get(c.name) ?? '') : '';
    return fromMac || null;
  }

  /**
   * A connector's key for the plugin's own Linear inbox check (1.8.0-test.14, ICOR-40): it asks Linear for the bot's
   * notifications and posts the bot's answer with it. Never handed to a view, a bot or a note.
   */
  keyForInbox(name: string): string | null {
    const c = this.get(name);
    return c ? this.keyOf(c) : null;
  }

  /** Put a key where the connector keeps it, and nowhere else. A problem in words, or null. */
  private async placeKey(name: string, key: string, where: KeyStore): Promise<string | null> {
    const k = key.trim();
    if (where !== 'mac') {
      const store = secretStorageOf(this.app);
      if (!store) return 'This Obsidian has no keychain to keep the key in. Update Obsidian (1.11.4 or newer), or keep it in the Mac Keychain.';
    }
    if (where !== 'obsidian') {
      if (!this.mac.available) return 'The Mac Keychain is only on a Mac.';
      const problem = await this.mac.set(name, k);
      if (problem) return problem;
      this.macKeys.set(name, k);
    } else if (this.macKeys.has(name)) {
      await this.mac.remove(name);
      this.macKeys.delete(name);
    }
    const store = secretStorageOf(this.app);
    if (where === 'mac') store?.setSecret(secretIdFor(name), '');
    else store?.setSecret(secretIdFor(name), k);
    return null;
  }

  /** Add or replace a connector, its key where it is to be kept (Obsidian's keychain unless it says otherwise). Returns a problem in words, or null. */
  async add(c: Connector, key: string): Promise<string | null> {
    const others = this.list.filter((x) => x.name !== c.name).map((x) => x.name);
    const problem = connectorProblem(c, others);
    if (problem) return problem;
    if (c.key.place !== 'none') {
      if (!key.trim()) return 'Paste the key first.';
      const placed = await this.placeKey(c.name, key, keyStoreOf(c));
      if (placed) return placed;
    }
    this.list = [...this.list.filter((x) => x.name !== c.name), c];
    await this.save();
    return null;
  }

  /**
   * Keep a connector's key somewhere else (ICOR-34): it is moved or copied from where it is now, never pasted again.
   * Returns a problem in words, or null.
   */
  async setKeyStore(name: string, where: KeyStore): Promise<string | null> {
    const c = this.get(name);
    if (!c) return 'That connector is no longer here.';
    if (keyStoreOf(c) === where) return null;
    if (c.key.place !== 'none') {
      const key = this.keyOf(c);
      if (!key) return 'It has no key yet to move: paste one first.';
      const placed = await this.placeKey(c.name, key, where);
      if (placed) return placed;
    }
    this.list = this.list.map((x) => (x.name === name ? { ...x, keyStore: where } : x));
    await this.save();
    return null;
  }

  /** Which bots may use a connector: 'all', or these bot ids (none: an empty list). */
  async setBots(name: string, bots: 'all' | string[]): Promise<void> {
    if (!this.get(name)) return;
    this.list = this.list.map((x) => (x.name === name ? { ...x, bots: bots === 'all' ? 'all' : [...new Set(bots)] } : x));
    await this.save();
  }

  /** The bots a connector is for, as stored. */
  botsOf(name: string): 'all' | string[] {
    const c = this.get(name);
    return c ? connectorBots(c) : [];
  }

  /**
   * A connector signed in by OAuth (1.8.0-test.7): its access token is its
   * key, its grant (refresh token, client) is kept beside it in the keychain.
   * Nothing of it goes into connectors.json but its name, address and icon.
   */
  async addSignedIn(c: Connector, grant: OAuthGrant): Promise<string | null> {
    const store = secretStorageOf(this.app);
    if (!store) return 'This Obsidian has no keychain to keep the sign-in in. Update Obsidian (1.11.4 or newer).';
    const problem = await this.add({ ...c, auth: 'oauth', key: { place: 'bearer' } }, grant.tokens.access_token);
    if (problem) return problem;
    store.setSecret(grantIdFor(c.name), JSON.stringify(grant));
    return null;
  }

  /** The app the person registered with this authorization server (2.0.2), from the keychain; null when none. */
  clientFor(authServer: string): ClientInfo | null {
    try {
      const raw = secretStorageOf(this.app)?.getSecret(clientSecretIdFor(authServer)) ?? '';
      if (!raw) return null;
      const c = JSON.parse(raw) as Partial<ClientInfo>;
      return typeof c.client_id === 'string' && c.client_id ? { client_id: c.client_id, ...(c.client_secret ? { client_secret: c.client_secret } : {}), redirect_uri: c.redirect_uri ?? '' } : null;
    } catch {
      return null;
    }
  }

  /** Keep the app the person registered (its Client ID, and its secret when they gave one) in the keychain only. */
  keepClient(authServer: string, client: ClientInfo): string | null {
    const store = secretStorageOf(this.app);
    if (!store) return 'This Obsidian has no keychain to keep the app in. Update Obsidian (1.11.4 or newer).';
    store.setSecret(clientSecretIdFor(authServer), JSON.stringify({ client_id: client.client_id, ...(client.client_secret ? { client_secret: client.client_secret } : {}), redirect_uri: client.redirect_uri }));
    return null;
  }

  /** A connected app's own icon, by the MCP server name its tools carry (mcp__<name>__…). */
  iconFor(server: string): string | null {
    const slug = connectorSlug(server.replace(/_/g, '-'));
    return this.list.find((c) => connectorSlug(c.name) === slug || connectorSlug(c.service ?? '') === slug)?.icon ?? null;
  }

  /** Signed-in connectors whose access is about to run out get a fresh token; says which could not be renewed. */
  async refreshSignIns(http: Http, now = Date.now()): Promise<{ failed: string[]; renewed: number }> {
    const store = secretStorageOf(this.app);
    if (!store) return { failed: [], renewed: 0 };
    const failed: string[] = [];
    let renewed = 0;
    for (const c of this.list.filter((x) => x.auth === 'oauth')) {
      let grant: OAuthGrant | null = null;
      try {
        grant = JSON.parse(store.getSecret(grantIdFor(c.name)) ?? '') as OAuthGrant;
      } catch {
        grant = null;
      }
      if (!grant?.tokens || !needsRefresh(grant.tokens, now)) continue;
      try {
        const tokens = await refresh(http, grant);
        if (keyStoreOf(c) === 'obsidian') store.setSecret(secretIdFor(c.name), tokens.access_token);
        else await this.placeKey(c.name, tokens.access_token, keyStoreOf(c));
        store.setSecret(grantIdFor(c.name), JSON.stringify({ ...grant, tokens }));
        renewed += 1;
      } catch {
        failed.push(c.name);
      }
    }
    return { failed, renewed };
  }

  /** A connector out, and its key removed everywhere it was kept: Obsidian's keychain and the Mac Keychain. */
  async remove(name: string): Promise<void> {
    secretStorageOf(this.app)?.setSecret(grantIdFor(name), '');
    secretStorageOf(this.app)?.setSecret(secretIdFor(name), '');
    await this.mac.remove(name);
    this.macKeys.delete(name);
    this.list = this.list.filter((x) => x.name !== name);
    await this.save();
  }

  /**
   * The connectors a chat of this bot gets, keys filled in, for Claude Code (1.8.0-test.13: only its own bot's, and
   * the ones every bot may use; a chat without a bot only those). One that needs a key it does not have is left out.
   */
  serversFor(botId: string | null): Record<string, ConnectorConfig> {
    const mine = this.list.filter((c) => usableBy(c, botId));
    const names = serverNamesFor(mine);
    const out: Record<string, ConnectorConfig> = {};
    for (const c of mine) {
      const cfg = configFor(c, c.key.place === 'none' ? null : this.keyOf(c));
      if (cfg) out[names.get(c.name) ?? c.name] = cfg;
    }
    return out;
  }

  /** The name a connector's tools go under in a chat of this bot (mcp__<name>__…). */
  serverNameFor(botId: string | null, name: string): string {
    return serverNamesFor(this.list.filter((c) => usableBy(c, botId))).get(name) ?? name;
  }

  /** The connectors a bot's session is told about: names and where each key lives, never a key. */
  noteFor(botId: string | null): string {
    return connectorsNote(this.list, botId, macKeychainName);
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
