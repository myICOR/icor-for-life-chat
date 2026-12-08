/* WHERE A SIGN-IN COMES BACK (1.8.0-test.7): a one-time address on this
 * computer, http://127.0.0.1:<port>/callback (RFC 8252, a loopback redirect).
 * It listens only on 127.0.0.1, takes one answer, and closes; after five
 * minutes it gives up. Desktop only: Node's http module is loaded when the
 * first sign-in starts. */

type NodeHttp = typeof import('node:http');
type Server = ReturnType<NodeHttp['createServer']>;
import type { Redirector } from './oauth';

const PAGE = '<!doctype html><meta charset="utf-8"><title>Signed in</title><body style="font:15px system-ui;padding:40px;background:#111;color:#eee">You are signed in. You can close this tab and go back to Obsidian.</body>';

export async function loopbackRedirector(timeoutMs = 5 * 60_000, httpModule?: NodeHttp): Promise<Redirector> {
  // Required, not imported: Obsidian's window loads Node modules through require (desktop only). The tests pass theirs.
  const http = httpModule ?? ((window as unknown as { require: (id: string) => unknown }).require('node:http') as NodeHttp);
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
  // Plain timers: this also runs in the tests, outside a window.
  const timer = setTimeout(() => rejectUrl(new Error('The sign-in took too long (five minutes). Try again.')), timeoutMs);
  let closed = false;
  return {
    uri: `http://127.0.0.1:${port}/callback`,
    wait: () => got,
    close: () => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      rejectUrl(new Error('The sign-in was closed.'));
      server.close();
      server.closeAllConnections?.();
    },
  };
}
