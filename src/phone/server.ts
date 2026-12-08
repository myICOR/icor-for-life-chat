/* The computer's side of the phone window: a small HTTP server inside
 * Obsidian on the desktop. Off until the person turns it on.
 *
 * It answers only on the home network, and on Tailscale when that switch is
 * on; a connection that arrived on any other address (a public one) is
 * dropped before anything is read. `GET /hello` says which computer this is
 * and nothing else. `POST /rpc` carries sealed requests from paired phones
 * only: a request that does not open under a paired phone's key, or that
 * was seen before, or whose time is off, is refused.
 *
 * Desktop only: `node:http` and `node:os` come from desktop/node.ts inside the
 * functions, never at the top of the file, so the plugin still loads on a phone. */

import { nodeModules } from '../desktop/node';
import {
  ReplayGuard,
  routesFor,
  servesOn,
  type Envelope,
  type Hello,
  type PairedDevice,
  type PhoneMethod,
  type PhoneRequest,
  type Route,
} from './protocol';
import { seal, unseal } from './seal';

// Types only: `node:http` itself comes from desktop/node.ts, loaded on the computer.
type IncomingMessage = import('node:http').IncomingMessage;
type Server = import('node:http').Server;
type ServerResponse = import('node:http').ServerResponse;

/** A request body can carry pictures; anything larger than this is refused. */
const MAX_BODY_BYTES = 30 * 1024 * 1024;

export interface HostPorts {
  hello(): Hello;
  /** The paired phones, pending ones included. */
  devices(): PairedDevice[];
  /** A phone's request was accepted: remember it was seen, and its name. */
  touch(deviceId: string, name: string | undefined): void;
  tailscaleOn(): boolean;
  /** Answer one request. Throw an Error with words for the phone when it can't be done. */
  handle(method: PhoneMethod, params: Record<string, unknown>, deviceId: string): Promise<unknown>;
}

/** This computer's IPv4 addresses on its network interfaces, loopback left out. */
export function localAddresses(): string[] {
  const { os } = nodeModules();
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal) out.push(a.address);
    }
  }
  return out;
}

/** The routes a phone can use to reach this computer right now. */
export function currentRoutes(port: number, tailscaleOn: boolean): Route[] {
  return routesFor(localAddresses(), port, tailscaleOn);
}

/** The computer's name as people say it. */
export function computerName(): string {
  const { os } = nodeModules();
  // Only the machine's own name: "My-MacBook.fritz.box" or ".local" becomes "My MacBook".
  const raw = os.hostname().split('.')[0]!.replace(/[-_]+/g, ' ').trim();
  return raw || 'My computer';
}

export class PhoneServer {
  private server: Server | null = null;
  private readonly guard = new ReplayGuard();
  private listening = false;

  constructor(
    private readonly port: number,
    private readonly ports: HostPorts,
  ) {}

  get isListening(): boolean {
    return this.listening;
  }

  /** Start listening on all interfaces; each connection is checked against the address it arrived on. */
  start(): Promise<void> {
    if (this.server) return Promise.resolve();
    const server = nodeModules().http.createServer((req, res) => void this.serve(req, res));
    server.keepAliveTimeout = 30_000;
    server.requestTimeout = 60_000;
    this.server = server;
    return new Promise((resolve, reject) => {
      server.once('error', (error) => {
        this.server = null;
        this.listening = false;
        reject(error);
      });
      server.listen(this.port, '0.0.0.0', () => {
        this.listening = true;
        resolve();
      });
    });
  }

  stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.listening = false;
    if (!server) return Promise.resolve();
    return new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  }

  private async serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const local = req.socket.localAddress ?? '';
    if (!servesOn(local, this.ports.tailscaleOn())) {
      req.socket.destroy();
      return;
    }
    try {
      const path = (req.url ?? '/').split('?')[0];
      if (req.method === 'GET' && path === '/hello') return this.json(res, 200, this.ports.hello());
      if (req.method === 'POST' && path === '/rpc') return await this.rpc(req, res);
      return this.json(res, 404, { error: 'not found' });
    } catch (error) {
      console.warn('[icor-for-life-chat] the phone window could not answer', error);
      if (!res.headersSent) this.json(res, 500, { error: 'failed' });
    }
  }

  private async rpc(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readBody(req);
    if (body === null) return this.json(res, 413, { error: 'too large' });
    let env: Envelope;
    try {
      env = JSON.parse(body) as Envelope;
    } catch {
      return this.json(res, 400, { error: 'bad request' });
    }
    const device = this.ports.devices().find((d) => d.id === env.d);
    if (!device || typeof env.iv !== 'string' || typeof env.c !== 'string') return this.json(res, 401, { error: 'not paired' });
    let request: PhoneRequest;
    try {
      request = await unseal<PhoneRequest>(device.key, env);
    } catch {
      return this.json(res, 401, { error: 'not paired' });
    }
    if (!this.guard.accept(request.id, request.t)) return this.json(res, 409, { error: 'seen before or clock off' });
    this.ports.touch(device.id, request.n);
    let answer: unknown;
    try {
      const result = await this.ports.handle(request.m, request.p ?? {}, device.id);
      answer = { id: request.id, ok: true, result };
    } catch (error) {
      answer = { id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    return this.json(res, 200, await seal(device.key, answer));
  }

  private json(res: ServerResponse, status: number, value: unknown): void {
    const text = JSON.stringify(value);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(text),
    });
    res.end(text);
  }
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        over = true;
        req.destroy();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!over) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (error) => {
      if (!over) reject(error);
    });
  });
}
