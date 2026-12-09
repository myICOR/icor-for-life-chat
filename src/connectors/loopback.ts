/* WHERE A SIGN-IN COMES BACK (1.8.0-test.7): a one-time address on this
 * computer, http://127.0.0.1:<port>/callback (RFC 8252, a loopback redirect).
 * It listens only on 127.0.0.1, takes one answer, and closes; after five
 * minutes it gives up. Desktop only: Node's http module is loaded when the
 * first sign-in starts. */

type NodeHttp = typeof import('node:http');
type Server = ReturnType<NodeHttp['createServer']>;
import type { Redirector } from './oauth';
import { nodeModules } from '../desktop/node';

const PAGE = '<!doctype html><meta charset="utf-8"><title>Back to Obsidian</title><body style="font:15px system-ui;padding:40px;background:#111;color:#eee">Your answer reached Obsidian. Go back to Obsidian to see whether the sign-in worked; you can close this tab.</body>';

export async function loopbackRedirector(timeoutMs = 5 * 60_000, httpModule?: NodeHttp): Promise<Redirector> {
  // From desktop/node.ts, loaded on the computer only (2.0.2). The tests pass theirs.
  const http = httpModule ?? nodeModules().http;
  let resolveUrl: (url: string) => void = () => undefined;
  let rejectUrl: (error: Error) => void = () => undefined;
  const got = new Promise<string>((resolve, reject) => {
    resolveUrl = resolve;
    rejectUrl = reject;
  });
  // Closed before anyone waited: no unhandled rejection.
  got.catch(() => undefined);
  const server: Server = http.createServer((req, res) => {
    const url = req.url ?? '';
    if (!url.startsWith('/callback')) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE);
    resolveUrl(`http://127.0.0.1${url}`);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  // The main window's timer: a network wait, tied to no view (the tests give Node a `window` for it).
  const timer = window.setTimeout(() => rejectUrl(new Error('The sign-in took too long (five minutes). Try again.')), timeoutMs);
  let closed = false;
  return {
    uri: `http://127.0.0.1:${port}/callback`,
    wait: () => got,
    close: () => {
      if (closed) return;
      closed = true;
      window.clearTimeout(timer);
      rejectUrl(new Error('The sign-in was closed.'));
      server.close();
      server.closeAllConnections?.();
    },
  };
}

/* THE FIXED ADDRESS FOR A REGISTERED APP (2.0.2): http://localhost:<port>/callback, the one address an app the person
 * registered (Slack's, from its manifest) knows. A browser may take localhost to 127.0.0.1 or to ::1, so it listens on
 * both, each on this computer only (never on every interface), takes one answer, and closes both. Five minutes, then it
 * gives up. When another program holds the port it says so in words. */
export async function fixedLoopbackRedirector(opts: { port: number; timeoutMs?: number; httpModule?: NodeHttp }): Promise<Redirector> {
  // From desktop/node.ts, loaded on the computer only. The tests pass theirs.
  const http = opts.httpModule ?? nodeModules().http;
  let resolveUrl: (url: string) => void = () => undefined;
  let rejectUrl: (error: Error) => void = () => undefined;
  const got = new Promise<string>((resolve, reject) => {
    resolveUrl = resolve;
    rejectUrl = reject;
  });
  got.catch(() => undefined);
  const handler = (req: { url?: string }, res: { writeHead(status: number, headers?: Record<string, string>): { end(body?: string): void } }): void => {
    const url = req.url ?? '';
    if (!url.startsWith('/callback')) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE);
    resolveUrl(`http://localhost${url}`);
  };
  const listen = (server: Server, port: number, host: string): Promise<void> => new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const v4: Server = http.createServer(handler);
  try {
    await listen(v4, opts.port, '127.0.0.1');
  } catch (error) {
    v4.close();
    const code = (error as { code?: string }).code;
    if (code === 'EADDRINUSE') throw new Error(`Another program on this computer is using port ${opts.port}, which the sign-in comes back to. Close it (or wait a minute) and try again.`);
    throw error instanceof Error ? error : new Error(String(error));
  }
  const address = v4.address();
  const port = typeof address === 'object' && address ? address.port : opts.port;
  // ::1 too, on the same port; a computer without IPv6 has only 127.0.0.1, which is fine.
  let v6: Server | null = http.createServer(handler);
  try {
    await listen(v6, port, '::1');
  } catch (error) {
    v6.close();
    v6 = null;
    const code = (error as { code?: string }).code;
    if (code === 'EADDRINUSE') {
      v4.close();
      throw new Error(`Another program on this computer is using port ${port}, which the sign-in comes back to. Close it (or wait a minute) and try again.`);
    }
  }
  const timer = window.setTimeout(() => rejectUrl(new Error('The sign-in took too long (five minutes). Try again.')), opts.timeoutMs ?? 5 * 60_000);
  let closed = false;
  return {
    uri: `http://localhost:${port}/callback`,
    wait: () => got,
    close: () => {
      if (closed) return;
      closed = true;
      window.clearTimeout(timer);
      rejectUrl(new Error('The sign-in was closed.'));
      for (const s of [v4, v6]) {
        if (!s) continue;
        s.close();
        s.closeAllConnections?.();
      }
    },
  };
}
