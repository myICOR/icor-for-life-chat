/* The phone's side of the phone window: what it keeps about the computer it
 * is paired with, and how it talks to it.
 *
 * Every request is sealed under the device's key and sent with Obsidian's
 * own `requestUrl`, which on a phone goes through the app itself rather than
 * the web view, so the home network and Tailscale addresses are reachable.
 * The routes are tried in order; the one that answered last is tried first
 * next time, so at home the home network wins and away from home Tailscale
 * does. Nothing here is kept in the vault: the pairing lives in this
 * device's local storage, like the API key does. */

import { mergeRoutes, type PairedHost, type PairingOffer, type PhoneBot, type PhoneMethod, type PhoneResponse, type Route, type Envelope } from './protocol';
import { newId, seal, unseal } from './seal';

export const HOST_STORAGE_KEY = 'icor-for-life-chat-phone-host';
/** The computer's bots as it last listed them, with the computer they came from. */
export const BOTS_STORAGE_KEY = 'icor-for-life-chat-phone-bots';

/** The two things the client needs from Obsidian, passed in so it can be tested without it. */
export interface ClientPorts {
  load(key: string): unknown;
  save(key: string, value: unknown): void;
  /** Obsidian's `requestUrl`, reduced to what is used. */
  post(url: string, body: string): Promise<{ status: number; text: string }>;
  get(url: string): Promise<{ status: number; text: string }>;
  deviceName(): string;
}

export type LinkState = 'unpaired' | 'connecting' | 'live' | 'unreachable';

/** Methods that change something: a retry reuses the request id, and "seen before" means it arrived. */
const MUTATING: ReadonlySet<PhoneMethod> = new Set(['send', 'approve', 'answer', 'stop']);

export class NotPairedError extends Error {}

/** The computer answered, and its answer was no: not a network problem, so not retried. */
export class AnsweredError extends Error {}

function isPairedHost(v: unknown): v is PairedHost {
  const o = v as PairedHost | null;
  return !!o && typeof o.hostId === 'string' && typeof o.key === 'string' && typeof o.deviceId === 'string' && Array.isArray(o.routes);
}

export class PhoneClient {
  private current: Route | null = null;
  private stateValue: LinkState;
  private readonly listeners = new Set<(s: LinkState) => void>();

  constructor(private readonly ports: ClientPorts) {
    this.stateValue = this.host() ? 'connecting' : 'unpaired';
  }

  host(): PairedHost | null {
    const raw = this.ports.load(HOST_STORAGE_KEY);
    return isPairedHost(raw) ? raw : null;
  }

  get state(): LinkState {
    return this.stateValue;
  }

  /** The route the last answer came over: "home" or "tailscale". */
  get via(): Route['kind'] | null {
    return this.current?.kind ?? null;
  }

  onState(fn: (s: LinkState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private setState(s: LinkState): void {
    if (s === this.stateValue) return;
    this.stateValue = s;
    for (const fn of this.listeners) fn(s);
  }

  pair(offer: PairingOffer): PairedHost {
    const host: PairedHost = { ...offer, pairedAt: Date.now() };
    this.ports.save(HOST_STORAGE_KEY, host);
    this.ports.save(BOTS_STORAGE_KEY, null);
    this.current = null;
    this.setState('connecting');
    return host;
  }

  unpair(): void {
    this.ports.save(HOST_STORAGE_KEY, null);
    this.ports.save(BOTS_STORAGE_KEY, null);
    this.current = null;
    this.setState('unpaired');
  }

  /**
   * THE COMPUTER'S BOTS, as it last listed them; null before the first list or
   * when it came from another computer. A paired phone shows these in its
   * Bots tab: the computer runs them, so its folder is the one that counts
   * (feedback, 2026-12-02: "the Mac would be canon").
   */
  cachedBots(): PhoneBot[] | null {
    const host = this.host();
    const raw = this.ports.load(BOTS_STORAGE_KEY) as { hostId?: unknown; bots?: unknown } | null;
    if (!host || !raw || raw.hostId !== host.hostId || !Array.isArray(raw.bots)) return null;
    return raw.bots.filter((b): b is PhoneBot => !!b && typeof (b as PhoneBot).id === 'string' && typeof (b as PhoneBot).name === 'string');
  }

  /** Ask the computer for its bots now, and keep the answer for when it can't be reached. */
  async refreshBots(): Promise<PhoneBot[]> {
    const host = this.host();
    const list = await this.call<unknown>('bots');
    if (!host || !Array.isArray(list)) throw new Error('The computer sent no list of bots.');
    this.ports.save(BOTS_STORAGE_KEY, { hostId: host.hostId, bots: list });
    return this.cachedBots() ?? [];
  }

  /** One sealed request over the route that answers now. Asked again once over a fresh route if it fails. */
  async call<T = unknown>(method: PhoneMethod, params: Record<string, unknown> = {}, timeoutMs = 10_000): Promise<T> {
    const host = this.host();
    if (!host) throw new NotPairedError('This phone is not paired with a computer yet.');
    const sharedId = MUTATING.has(method) ? newId() : null;
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const route = this.current ?? (await this.pickRoute(host));
      if (!route) break;
      try {
        return await this.callOn<T>(route, host, method, params, timeoutMs, sharedId ?? newId());
      } catch (error) {
        if (error instanceof NotPairedError || error instanceof AnsweredError) throw error;
        lastError = error instanceof Error ? error : new Error(String(error));
        this.current = null;
      }
    }
    this.setState('unreachable');
    const why = this.lastFailures.length ? this.lastFailures.join('; ') : lastError?.message ?? '';
    throw new Error(`${host.name} can't be reached right now${why ? ` (${why})` : ''}. Is it on, with Obsidian open?`);
  }

  /** Ask every known way in "who are you?" at once; the first in order that answers as this computer wins. */
  private async pickRoute(host: PairedHost): Promise<Route | null> {
    const failures: string[] = [];
    const answers = await Promise.all(
      host.routes.map(async (route) => {
        const where = `${route.kind === 'tailscale' ? 'Tailscale' : 'home network'} ${route.url.replace(/^http:\/\//, '')}`;
        try {
          const reply = await withTimeout(this.ports.get(`${route.url}/hello`), 4_000);
          const hello = JSON.parse(reply.text) as { hostId?: string; name?: string };
          if (reply.status !== 200) failures.push(`${where}: answered ${reply.status}`);
          else if (hello.hostId !== host.hostId) failures.push(`${where}: a different computer or vault answered${hello.name ? ` (${hello.name})` : ''}`);
          else return route;
        } catch (error) {
          failures.push(`${where}: ${error instanceof Error ? error.message : String(error)}`);
        }
        return null;
      }),
    );
    this.lastFailures = failures;
    return answers.find((r): r is Route => r !== null) ?? null;
  }

  /** Why each way in failed the last time none answered: shown in the settings, word for word. */
  lastFailures: string[] = [];

  private async callOn<T>(route: Route, host: PairedHost, method: PhoneMethod, params: Record<string, unknown>, timeoutMs: number, id: string): Promise<T> {
    const env = await seal(host.key, { id, t: Date.now(), m: method, p: params, n: this.ports.deviceName() }, host.deviceId);
    const reply = await withTimeout(this.ports.post(`${route.url}/rpc`, JSON.stringify(env)), timeoutMs);
    if (reply.status === 401) {
      this.setState('unreachable');
      throw new NotPairedError(`This phone is no longer paired with ${host.name}. Pair it again from the computer's settings.`);
    }
    if (reply.status === 409 && MUTATING.has(method)) {
      // The computer had it already: an earlier try arrived and only its answer was lost.
      this.reached(route);
      return undefined as T;
    }
    if (reply.status !== 200) throw new Error(`${host.name} answered ${reply.status}`);
    const answer = await unseal<PhoneResponse>(host.key, JSON.parse(reply.text) as Envelope);
    if (answer.id !== id) throw new Error('the answer did not match the question');
    this.reached(route);
    if (!answer.ok) throw new AnsweredError(answer.error);
    return answer.result as T;
  }

  private reached(route: Route): void {
    this.current = route;
    this.setState('live');
  }

  /** Ask the computer who it is and where it can be reached now; keep its routes. */
  async hello(): Promise<{ name: string; routes: Route[] }> {
    const result = await this.call<{ name: string; routes: Route[] }>('hello', {}, 6_000);
    const host = this.host();
    if (host && result?.routes) this.ports.save(HOST_STORAGE_KEY, { ...host, name: result.name || host.name, routes: mergeRoutes(host.routes, result.routes) });
    return result;
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('no answer in time')), ms);
    p.then(
      (v) => {
        window.clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        window.clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}
