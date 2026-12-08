/* THE PHONE WINDOW (1.1.0). Feedback, 2026-12-01: "ok, then let's build this now!"
 *
 * The person's own computer runs the bots on their own plan: the unmodified
 * Claude Code or Codex, signed in there. Obsidian on the phone is a window
 * onto the same conversation, live. The phone never calls a model vendor,
 * and no login, token or cookie ever leaves the computer.
 *
 * The wire is plain HTTP to an address on the person's own network (the home
 * network, or Tailscale when they switch it on), and every request and answer
 * is sealed with AES-GCM under a key that only ever travelled inside the QR
 * code shown on the computer's screen. Nothing on the wire can be read,
 * changed or replayed by anyone else on the same Wi-Fi.
 *
 * This file is pure: no Obsidian, no Node, no WebCrypto. The pieces with side
 * effects (the server, the client, the sealing) build on it. */

import type { Bot } from '../bots/format';

/** The port the computer listens on unless the person picks another. */
export const DEFAULT_PHONE_PORT = 27183;

/** How long a phone's request for new events waits on the computer before it answers "nothing yet". */
export const POLL_WAIT_MS = 20_000;

/** A sealed request older or newer than this is refused: it may be a replay. */
export const MAX_CLOCK_SKEW_MS = 5 * 60_000;

/** A pairing code shown on screen is good for this long, and only once. */
export const PAIRING_TTL_MS = 10 * 60_000;

/** A phone not seen for this long has to pair again. */
export const DEVICE_IDLE_MS = 30 * 24 * 60 * 60_000;

/** What `GET /hello` answers, unsealed: enough to know the right computer answered, nothing secret. */
export interface Hello {
  app: 'icor-ai-chat';
  hostId: string;
  name: string;
  version: string;
}

/** The body of every `POST /rpc`, and of every answer to one. */
export interface Envelope {
  /** The paired device. Absent on an answer. */
  d?: string;
  /** The nonce, base64url. */
  iv: string;
  /** The sealed JSON, base64url. */
  c: string;
}

export type PhoneMethod =
  | 'hello'
  | 'bots'
  | 'open'
  | 'events'
  | 'send'
  | 'approve'
  | 'answer'
  | 'stop';

/** What is inside a sealed request. */
export interface PhoneRequest {
  /** Unique per request: a second request with the same id is a replay and is refused. */
  id: string;
  /** When the phone sent it, ms since the epoch. */
  t: number;
  m: PhoneMethod;
  p: Record<string, unknown>;
  /** The phone's own name, sent on every request so the device list can show it. */
  n?: string;
}

/** What is inside a sealed answer. `id` echoes the request, so an answer can't be swapped for another. */
export type PhoneResponse =
  | { id: string; ok: true; result: unknown }
  | { id: string; ok: false; error: string };

/** One bot, as the phone lists it. */
export interface PhoneBot {
  id: string;
  name: string;
  lead: boolean;
  /**
   * The whole bot as the computer reads it: name, face, colour, picture,
   * section, order (1.2.7). The phone's Bots tab shows these, not its own
   * copy of the Bots folder, which Sync may not have caught up with (feedback,
   * 2026-12-02: "the Mac would be canon"). A computer before 1.2.7 sends
   * only the three fields above.
   */
  bot?: Bot;
}

/** A conversation's events from `after` on. `gen` changes when the computer started the conversation over. */
export interface EventPage {
  gen: string;
  next: number;
  events: unknown[];
  streaming: boolean;
}

/* --------------------------------------------------------------- base64 */

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Bytes to base64url, no padding. Written out so the phone and the computer share one encoder. */
export function toB64u(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]! + B64[n & 63]!;
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i]! << 16;
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!;
  } else if (rest === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]!;
  }
  return out;
}

/** base64url (or plain base64) back to bytes. Throws on a character that is neither. */
export function fromB64u(text: string): Uint8Array<ArrayBuffer> {
  const clean = text.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const out = new Uint8Array(new ArrayBuffer(Math.floor((clean.length * 3) / 4)));
  let bits = 0;
  let value = 0;
  let o = 0;
  for (const ch of clean) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error('not base64');
    value = (value << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (value >> bits) & 255;
    }
  }
  return out.slice(0, o);
}

/* ------------------------------------------------------------ addresses */

export type AddressKind = 'home' | 'tailscale' | 'other';

/** Which network an IPv4 address of this computer belongs to. Tailscale hands out 100.64.0.0/10. */
export function addressKind(ip: string): AddressKind {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.replace(/^::ffff:/, ''));
  if (!m) return 'other';
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 100 && b >= 64 && b <= 127) return 'tailscale';
  if (a === 10) return 'home';
  if (a === 172 && b >= 16 && b <= 31) return 'home';
  if (a === 192 && b === 168) return 'home';
  return 'other';
}

/** A route the phone can try, in the order it should try them. */
export interface Route {
  kind: 'home' | 'tailscale';
  url: string;
}

/** The routes for these addresses: home first (fastest at home), then Tailscale. Tailscale only when it is switched on. */
export function routesFor(addresses: readonly string[], port: number, tailscaleOn: boolean): Route[] {
  const home: Route[] = [];
  const ts: Route[] = [];
  for (const ip of addresses) {
    const kind = addressKind(ip);
    const url = `http://${ip.replace(/^::ffff:/, '')}:${port}`;
    if (kind === 'home') home.push({ kind, url });
    else if (kind === 'tailscale' && tailscaleOn) ts.push({ kind, url });
  }
  return [...home, ...ts];
}

/** Whether a connection that arrived on this local address may be served. Never on a public address. */
export function servesOn(localAddress: string, tailscaleOn: boolean): boolean {
  const kind = addressKind(localAddress);
  return kind === 'home' || (kind === 'tailscale' && tailscaleOn);
}

/* ------------------------------------------------------- replay and time */

/** Remembers recent request ids so a request can't be sent twice. Bounded: old ids fall out once they are too old to pass the clock check anyway. */
export class ReplayGuard {
  private readonly seen = new Map<string, number>();

  /** True the first time an id is offered within the window; false for a repeat or a stale time. */
  accept(id: string, sentAt: number, now = Date.now()): boolean {
    if (!id || !Number.isFinite(sentAt) || Math.abs(now - sentAt) > MAX_CLOCK_SKEW_MS) return false;
    for (const [key, at] of this.seen) {
      if (now - at > 2 * MAX_CLOCK_SKEW_MS) this.seen.delete(key);
      else break;
    }
    if (this.seen.has(id)) return false;
    this.seen.set(id, now);
    return true;
  }
}

/* -------------------------------------------------------------- devices */

/** A phone paired with this computer, as the computer keeps it. Lives in this computer's local storage only, never in the vault. */
export interface PairedDevice {
  id: string;
  /** The phone's name, once it has spoken. Empty while the pairing waits. */
  name: string;
  /** The device's own AES key, base64url. Only ever shown in the QR code. */
  key: string;
  createdAt: number;
  /** Null while the pairing code waits to be used. */
  lastSeen: number | null;
}

/** The devices still worth keeping: unused pairing codes expire after PAIRING_TTL_MS, idle phones after DEVICE_IDLE_MS. */
export function liveDevices(devices: readonly PairedDevice[], now = Date.now()): PairedDevice[] {
  return devices.filter((d) => (d.lastSeen === null ? now - d.createdAt < PAIRING_TTL_MS : now - d.lastSeen < DEVICE_IDLE_MS));
}

/** The device list after a request from `id` was accepted: it is now paired, named and seen. */
export function touchDevice(devices: readonly PairedDevice[], id: string, name: string | undefined, now = Date.now()): PairedDevice[] {
  return devices.map((d) => (d.id === id ? { ...d, lastSeen: now, name: (name ?? '').trim().slice(0, 60) || d.name || 'Phone' } : d));
}

/* -------------------------------------------------------------- pairing */

/** What the QR code carries to the phone. */
export interface PairingOffer {
  hostId: string;
  name: string;
  deviceId: string;
  key: string;
  routes: Route[];
}

export const PAIR_ACTION = 'icor-ai-pair';

/** The `obsidian://` link the QR code holds. The phone's camera opens it in Obsidian, where the plugin catches it. */
export function pairingLink(offer: PairingOffer): string {
  const q = new URLSearchParams({
    h: offer.hostId,
    n: offer.name,
    d: offer.deviceId,
    k: offer.key,
    r: offer.routes.map((r) => `${r.kind === 'tailscale' ? 't' : 'h'}~${r.url}`).join(' '),
  });
  return `obsidian://${PAIR_ACTION}?${q.toString()}`;
}

/** The offer back from the parameters Obsidian hands the plugin, or null when anything needed is missing. */
export function offerFromParams(params: Record<string, string | undefined>): PairingOffer | null {
  const { h, n, d, k, r } = params;
  if (!h || !d || !k || !r) return null;
  try {
    if (fromB64u(k).length !== 32) return null;
  } catch {
    return null;
  }
  const routes: Route[] = [];
  for (const part of r.split(/[ +]/)) {
    const m = /^([ht])~(http:\/\/[^\s]+)$/.exec(part);
    if (m) routes.push({ kind: m[1] === 't' ? 'tailscale' : 'home', url: m[2]! });
  }
  if (!routes.length) return null;
  // A space can arrive as "+" (form encoding), which Obsidian hands over as it is.
  return { hostId: h, name: (n ?? '').replace(/\+/g, ' ').trim() || 'My computer', deviceId: d, key: k, routes };
}

/** What the phone keeps about the computer it is paired with. In the phone's local storage, never the vault. */
export interface PairedHost {
  hostId: string;
  name: string;
  deviceId: string;
  key: string;
  routes: Route[];
  pairedAt: number;
}

/** Merge the routes the computer reports now into what the phone knows: the computer's list wins, in its order. */
export function mergeRoutes(known: readonly Route[], fresh: readonly Route[]): Route[] {
  if (!fresh.length) return [...known];
  const seen = new Set<string>();
  const out: Route[] = [];
  for (const r of [...fresh, ...known]) {
    if (seen.has(r.url)) continue;
    seen.add(r.url);
    out.push(r);
  }
  return out.slice(0, 8);
}
