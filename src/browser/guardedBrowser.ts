/* A BROWSER FOR CODEX CHATS (1.8.0-test.15, ICOR-35: "a browser for every harness, Codex included").
 *
 * What Codex has of its own, measured on codex-cli 0.167.2 on a test Mac: Browser, Chrome and Computer Use plugins
 * (openai-bundled), but Browser and Chrome run through the `node_repl` server that ships inside the ChatGPT desktop
 * app; without that app installed, both fail to start ("No such file or directory") and a Codex chat has no browser.
 * So the plugin attaches one, the way any MCP client can: Playwright's MCP server (Microsoft, Apache-2.0), started on
 * this computer for the chat, in a Chrome window of its own with an empty, throw-away profile (`--isolated`): not the
 * person's Chrome, none of their sign-ins.
 *
 * It does not reach Codex directly. Codex gets an address on 127.0.0.1 (the same endpoint the Obsidian tools use),
 * and every message passes through here, which is where the plugin keeps its promises:
 *  - each step asks first, on the chat's own card (Allow once, Allow for this chat, Deny), whatever the mode;
 *  - a step that would read a password or token field is refused before it runs (src/safety/browserSecrets.ts);
 *  - what the browser sends back has secrets hidden before Codex reads it.
 * Off by default (Settings → Conversations → Browser in Codex chats). */

import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { redactToolResult, secretInputRefusal } from '../safety/browserSecrets';

/** The Playwright MCP version the plugin starts, pinned so a chat never runs code nobody has tried. */
export const PLAYWRIGHT_MCP = '@playwright/mcp@0.0.86';

/** The server's name in the chat, so its tools read `mcp__browser__<tool>` and its rows "Browser · Navigate". */
export const BROWSER_SERVER = 'browser';

/** How the browser server is started: npx, the pinned package, Google Chrome in an isolated profile, a visible window. */
export function browserLaunchArgs(): string[] {
  return ['-y', PLAYWRIGHT_MCP, '--isolated', '--browser', 'chrome'];
}

type Id = string | number;

/** The other end of the relay: the browser server's stdin, and what it says. */
export interface RelayChild {
  write(message: JSONRPCMessage): void;
}

/** Asks the person about one step; true when allowed. */
export type StepAsk = (toolName: string, args: Record<string, unknown>) => Promise<boolean>;

function toolError(id: Id, text: string): JSONRPCMessage {
  return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: true } };
}

/**
 * The relay itself, without a process: Codex's messages in (deliver), the browser's out (fromChild). Every tools/call
 * is checked, asked and its answer redacted here; everything else passes. Exported for the tests.
 */
export class BrowserRelay {
  private readonly waiting = new Map<Id, (m: JSONRPCMessage) => void>();
  /** Hidden secrets so far, for the tests and the log. */
  hidden = 0;

  constructor(private readonly child: RelayChild, private readonly ask: StepAsk) {}

  async deliver(message: JSONRPCMessage): Promise<JSONRPCMessage | null> {
    const m = message as { id?: Id; method?: string; params?: Record<string, unknown> };
    if (m.id === undefined || !m.method) {
      this.child.write(message);
      return null;
    }
    const id = m.id;
    let out: JSONRPCMessage = message;
    if (m.method === 'initialize') {
      /* The relay answers over plain HTTP, with no stream back: the browser server must not ask the client
         anything (roots, sampling, elicitation), so it is told the client offers none of that. */
      out = { ...message, params: { ...(m.params ?? {}), capabilities: {} } };
    }
    if (m.method === 'tools/call') {
      const name = typeof m.params?.name === 'string' ? m.params.name : '';
      const args = (m.params?.arguments && typeof m.params.arguments === 'object' ? m.params.arguments : {}) as Record<string, unknown>;
      const full = `mcp__${BROWSER_SERVER}__${name}`;
      const refusal = secretInputRefusal(full, args);
      if (refusal) return toolError(id, refusal);
      let allowed = false;
      try {
        allowed = await this.ask(full, args);
      } catch {
        allowed = false;
      }
      if (!allowed) return toolError(id, 'The person said no to this browser step. Do not try it another way; ask them what to do.');
    }
    const answer = await new Promise<JSONRPCMessage>((resolve) => {
      this.waiting.set(id, resolve);
      this.child.write(out);
    });
    if (m.method === 'tools/call') {
      const a = answer as { result?: unknown };
      if (a.result !== undefined) {
        const red = redactToolResult(a.result);
        this.hidden += red.hidden;
        if (red.hidden) return { ...answer, result: red.result } as JSONRPCMessage;
      }
    }
    return answer;
  }

  /** A message from the browser server: an answer goes to whoever waits for it; its own requests are declined. */
  fromChild(message: JSONRPCMessage): void {
    const m = message as { id?: Id; method?: string };
    if (m.id !== undefined && !m.method) {
      const w = this.waiting.get(m.id);
      if (w) {
        this.waiting.delete(m.id);
        w(message);
      }
      return;
    }
    if (m.id !== undefined && m.method) {
      this.child.write({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Not offered by this client.' } });
    }
  }

  /** The browser server went away: everything still waiting gets an error, never a hang. */
  closeAll(reason: string): void {
    for (const [id, w] of this.waiting) w({ jsonrpc: '2.0', id, error: { code: -32000, message: reason } });
    this.waiting.clear();
  }
}

export interface GuardedBrowserLaunch {
  /** The npx to run, resolved on the person's PATH. */
  npx: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  ask: StepAsk;
  onStderr?: (line: string) => void;
}

/** Starts the browser server for one Codex chat behind the guarded endpoint: its address, and how to stop both. */
export async function serveGuardedBrowser(launch: GuardedBrowserLaunch): Promise<{ url: string; close: () => Promise<void> }> {
  const { serveMcpHandler } = await import('../provider/codex/toolServer');
  const child: ChildProcessWithoutNullStreams = spawn(launch.npx, browserLaunchArgs(), { cwd: launch.cwd, env: launch.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  const relay = new BrowserRelay({ write: (msg) => { if (!child.killed && child.stdin.writable) child.stdin.write(`${JSON.stringify(msg)}\n`); } }, launch.ask);
  let buf = '';
  child.stdout.on('data', (d: Buffer) => {
    buf += d.toString('utf8');
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        relay.fromChild(JSON.parse(line) as JSONRPCMessage);
      } catch {
        // Not a message: a stray log line.
      }
    }
  });
  child.stderr.on('data', (d: Buffer) => launch.onStderr?.(`[browser] ${d.toString('utf8').trim()}`));
  child.on('exit', () => relay.closeAll('The browser closed.'));
  child.on('error', (e) => relay.closeAll(`The browser could not start: ${e.message}`));
  return serveMcpHandler((m) => relay.deliver(m), async () => {
    relay.closeAll('The chat closed.');
    /* npx runs the server as a child of its own: the whole group goes, so no Chrome window is left behind. */
    try { child.stdin.end(); } catch { /* already closed */ }
    try { if (child.pid) process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
    if (!child.killed) child.kill();
  });
}
