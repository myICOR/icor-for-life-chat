/* The computer's switchboard for the phone window: whether it is on, on which
 * port, whether Tailscale may be used, and which phones are paired. All of
 * it lives in THIS computer's local storage, never in the vault and never in
 * `data.json`, which Sync carries to other devices: a laptop that syncs the
 * same vault does not start serving because the desktop does, and a
 * device's key is never copied anywhere. */

import { DEFAULT_PHONE_PORT, liveDevices, pairingLink, touchDevice, type Hello, type PairedDevice, type PairingOffer, type PhoneBot } from './protocol';
import { PhoneServer, computerName, currentRoutes, localAddresses } from './server';
import { answer, type HubPorts, type MirrorSource } from './mirror';
import { forgetKey, newId, newKey } from './seal';
import { tailscaleStatus, type TailscaleStatus } from './tailscale';

const SERVE_KEY = 'icor-for-life-chat-phone-serve';
const DEVICES_KEY = 'icor-for-life-chat-phone-devices';

export interface ServeSettings {
  on: boolean;
  port: number;
  tailscale: boolean;
  hostId: string;
}

export interface HostDeps {
  load(key: string): unknown;
  save(key: string, value: unknown): void;
  version: string;
  bots(): PhoneBot[];
  source(botId: string): Promise<MirrorSource>;
  /** The vault's name: two vaults on one computer must not answer to the same name. */
  vault?(): string;
}

function readServe(raw: unknown): ServeSettings {
  const o = (raw ?? {}) as Partial<ServeSettings>;
  return {
    on: o.on === true,
    port: typeof o.port === 'number' && o.port >= 1024 && o.port <= 65535 ? o.port : DEFAULT_PHONE_PORT,
    tailscale: o.tailscale === true,
    hostId: typeof o.hostId === 'string' && o.hostId ? o.hostId : newId(9),
  };
}

export class PhoneHost {
  private server: PhoneServer | null = null;
  /** The port actually listened on: the chosen one, or the next free one when another vault or app has it. */
  private activePort: number | null = null;
  private lastError: string | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: HostDeps) {}

  get settings(): ServeSettings {
    const raw = this.deps.load(SERVE_KEY);
    const s = readServe(raw);
    // The computer's id is made once and kept, so a paired phone always knows it.
    if ((raw as Partial<ServeSettings> | null)?.hostId !== s.hostId) this.deps.save(SERVE_KEY, s);
    return s;
  }

  private saveSettings(next: ServeSettings): void {
    this.deps.save(SERVE_KEY, next);
    this.changed();
  }

  /** Something the settings tab shows changed: a phone was seen, the server started. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    for (const fn of [...this.listeners]) fn();
  }

  get running(): boolean {
    return this.server?.isListening ?? false;
  }

  get error(): string | null {
    return this.lastError;
  }

  devices(): PairedDevice[] {
    const raw = this.deps.load(DEVICES_KEY);
    const list = Array.isArray(raw) ? (raw as PairedDevice[]).filter((d) => d && typeof d.id === 'string' && typeof d.key === 'string') : [];
    return liveDevices(list);
  }

  private saveDevices(list: PairedDevice[]): void {
    this.deps.save(DEVICES_KEY, list);
  }

  /** Paired phones only: pairing codes that are still waiting are left out. */
  pairedPhones(): PairedDevice[] {
    return this.devices().filter((d) => d.lastSeen !== null);
  }

  tailscale(): TailscaleStatus {
    return tailscaleStatus(localAddresses());
  }

  /** Start serving when the switch is on. Called at load and whenever the switch changes. */
  async apply(): Promise<void> {
    const s = this.settings;
    if (!s.on) {
      await this.stop();
      return;
    }
    if (this.server?.isListening) return;
    this.saveSettingsQuiet(s);
    /* A second vault open in the same Obsidian, or another app, may hold the
       port already. The next free one is used instead: the code a phone scans
       carries the port, so nothing else has to know. */
    let lastError: unknown = null;
    for (let port = s.port; port < s.port + 10; port++) {
      const server = new PhoneServer(port, {
        hello: () => this.hello(),
        devices: () => this.devices(),
        touch: (id, name) => this.touch(id, name),
        tailscaleOn: () => this.settings.tailscale,
        handle: (method, params) => answer(this.hub(), method, params),
      });
      try {
        await server.start();
        this.server = server;
        this.activePort = port;
        this.lastError = null;
        this.changed();
        return;
      } catch (error) {
        lastError = error;
        if ((error as { code?: string }).code !== 'EADDRINUSE') break;
      }
    }
    this.server = null;
    this.activePort = null;
    const code = (lastError as { code?: string } | null)?.code;
    this.lastError = code === 'EADDRINUSE' ? `Ports ${s.port} to ${s.port + 9} are all taken by other apps. Pick another port.` : lastError instanceof Error ? lastError.message : String(lastError);
    this.changed();
  }

  private saveSettingsQuiet(s: ServeSettings): void {
    this.deps.save(SERVE_KEY, s);
  }

  /** The port phones reach now. */
  get port(): number {
    return this.activePort ?? this.settings.port;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.activePort = null;
    if (server) await server.stop();
    this.changed();
  }

  async setOn(on: boolean): Promise<void> {
    this.saveSettings({ ...this.settings, on });
    await this.apply();
  }

  async setPort(port: number): Promise<void> {
    this.saveSettings({ ...this.settings, port });
    await this.stop();
    await this.apply();
  }

  /** The Tailscale switch: whether the phone window also answers on this computer's Tailscale address. Takes effect at once. */
  setTailscale(on: boolean): void {
    this.saveSettings({ ...this.settings, tailscale: on });
  }

  /** "My MacBook · My Vault": the computer, and which of its vaults answers. */
  private name(): string {
    const vault = this.deps.vault?.().trim();
    return vault ? `${computerName()} · ${vault}` : computerName();
  }

  hello(): Hello & { routes: ReturnType<typeof currentRoutes> } {
    const s = this.settings;
    return { app: 'icor-ai-chat', hostId: s.hostId, name: this.name(), version: this.deps.version, routes: currentRoutes(this.port, s.tailscale) };
  }

  /** A new one-time pairing code for one phone, and the link its QR code carries. */
  newPairing(): { offer: PairingOffer; link: string } {
    const s = this.settings;
    const device: PairedDevice = { id: newId(9), name: '', key: newKey(), createdAt: Date.now(), lastSeen: null };
    // One waiting code at a time: an older one that was never used goes.
    this.saveDevices([...this.devices().filter((d) => d.lastSeen !== null), device]);
    const offer: PairingOffer = { hostId: s.hostId, name: this.name(), deviceId: device.id, key: device.key, routes: currentRoutes(this.port, s.tailscale) };
    return { offer, link: pairingLink(offer) };
  }

  revoke(id: string): void {
    const list = this.devices();
    const gone = list.find((d) => d.id === id);
    if (gone) forgetKey(gone.key);
    this.saveDevices(list.filter((d) => d.id !== id));
    this.changed();
  }

  private touch(id: string, name: string | undefined): void {
    const before = this.devices().find((d) => d.id === id);
    this.saveDevices(touchDevice(this.devices(), id, name));
    // The settings tab repaints when a phone pairs, not on every request.
    if (before && before.lastSeen === null) this.changed();
  }

  private hub(): HubPorts {
    return {
      hello: () => this.hello(),
      bots: () => this.deps.bots(),
      source: (botId) => this.deps.source(botId),
    };
  }
}
