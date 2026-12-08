/* THE OBSIDIAN TOOLS FOR CODEX (0.44.0). Claude Code runs the Obsidian tools
 * in-process; Codex is a separate program that only reaches MCP servers by a
 * command or an address. So each Codex chat gets the very same tool server
 * (obsidianTools.ts, same tools, same words) behind a small HTTP endpoint on
 * 127.0.0.1, at a path with a random token only that chat's Codex is told.
 * Requests from a browser (an Origin header) or for another host are refused,
 * so a web page cannot reach it. JSON in, JSON out: the streamable-HTTP shape
 * of MCP without the stream, which is all a tool call needs. */

// Types only: the module itself is imported when the first Codex chat starts (desktop).
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { obsidianServer } from '../claude/obsidianTools';
import type { ObsidianBridge } from '../types';

type Id = string | number;

/** One chat's end of the endpoint: messages in from HTTP, answers back by id. */
class HttpTransport implements Transport {
  onmessage?: (message: JSONRPCMessage) => void;
  onclose?: () => void;
  onerror?: (error: Error) => void;
  private waiting = new Map<Id, (m: JSONRPCMessage) => void>();

  async start(): Promise<void> {}

  async send(message: JSONRPCMessage): Promise<void> {
    const id = (message as { id?: Id }).id;
    if (id === undefined) return;
    const w = this.waiting.get(id);
    if (w) {
      this.waiting.delete(id);
      w(message);
    }
  }

  async close(): Promise<void> {
    for (const w of this.waiting.values()) w({ jsonrpc: '2.0', id: 0, error: { code: -32000, message: 'The chat closed.' } });
    this.waiting.clear();
    this.onclose?.();
  }

  /** A message from Codex; a request resolves with its answer, a notification at once with null. */
  deliver(message: JSONRPCMessage): Promise<JSONRPCMessage | null> {
    const id = (message as { id?: Id }).id;
    const method = (message as { method?: string }).method;
    if (id === undefined || !method) {
      this.onmessage?.(message);
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.onmessage?.(message);
    });
  }
}

/** One endpoint: a message in, its answer (null for a notification), and how to take it down. */
interface Entry { deliver: (message: JSONRPCMessage) => Promise<JSONRPCMessage | null>; close: () => Promise<void> }

let server: Server | null = null;
let port = 0;
let starting: Promise<void> | null = null;
const entries = new Map<string, Entry>();

function token(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function ensureServer(): Promise<void> {
  if (server) return;
  if (starting) return starting;
  starting = (async () => {
    // Required, not imported: Obsidian's window loads Node modules through require (desktop only).
    const http = require('node:http') as typeof import('node:http');
    const srv = http.createServer((req, res) => void handle(req, res));
    await new Promise<void>((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = srv.address();
    port = typeof addr === 'object' && addr ? addr.port : 0;
    server = srv;
  })();
  try {
    await starting;
  } finally {
    starting = null;
  }
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const end = (status: number, body?: unknown) => {
    res.writeHead(status, body === undefined ? {} : { 'Content-Type': 'application/json' });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  // Never from a browser, never for another host: no page can reach these tools.
  if (req.headers.origin || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')) return end(403);
  const m = /^\/mcp\/([a-f0-9]{48})\/?$/.exec(req.url ?? '');
  const entry = m ? entries.get(m[1]!) : undefined;
  if (!entry) return end(404);
  if (req.method === 'GET') return end(405);
  if (req.method === 'DELETE') return end(200);
  if (req.method !== 'POST') return end(405);
  let raw = '';
  for await (const chunk of req) {
    raw += String(chunk);
    if (raw.length > 4_000_000) return end(413);
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return end(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  }
  const batch = Array.isArray(body);
  const messages = (batch ? body : [body]) as JSONRPCMessage[];
  const answers = (await Promise.all(messages.map((msg) => entry.deliver(msg)))).filter((a): a is JSONRPCMessage => a !== null);
  if (!answers.length) return end(202);
  return end(200, batch ? answers : answers[0]);
}

/** The Obsidian tools for one Codex chat: its address, and how to take it down when the chat ends. */
export async function serveObsidianTools(bridge: ObsidianBridge): Promise<{ url: string; close: () => Promise<void> }> {
  await ensureServer();
  const key = token();
  const transport = new HttpTransport();
  const instance = obsidianServer(bridge).instance;
  await instance.connect(transport);
  const close = async () => {
    entries.delete(key);
    try {
      await instance.close();
    } catch {
      // Already closed.
    }
    if (!entries.size && server) {
      server.close();
      server = null;
    }
  };
  entries.set(key, { deliver: (m) => transport.deliver(m), close });
  return { url: `http://127.0.0.1:${port}/mcp/${key}`, close };
}

/**
 * Any other MCP endpoint for one Codex chat, on the same server and with the same rules (127.0.0.1, a random path,
 * no browser): the Codex browser's guarded endpoint (1.8.0-test.15, src/browser/guardedBrowser.ts).
 */
export async function serveMcpHandler(
  deliver: (message: JSONRPCMessage) => Promise<JSONRPCMessage | null>,
  onClose: () => Promise<void>,
): Promise<{ url: string; close: () => Promise<void> }> {
  await ensureServer();
  const key = token();
  const close = async () => {
    entries.delete(key);
    try {
      await onClose();
    } catch {
      // Already closed.
    }
    if (!entries.size && server) {
      server.close();
      server = null;
    }
  };
  entries.set(key, { deliver, close });
  return { url: `http://127.0.0.1:${port}/mcp/${key}`, close };
}
