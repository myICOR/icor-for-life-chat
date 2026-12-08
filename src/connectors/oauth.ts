/* SIGN IN TO A CONNECTED APP (1.8.0-test.7, feedback: "connect an MCP server for a
 * third-party tool by clicking and signing in, as Claude Desktop does").
 *
 * The MCP authorization flow for a remote server (MCP spec 2025-06-18,
 * "Authorization"), step by step, with nothing of Obsidian in it so the whole
 * flow runs in the tests against a local server:
 *   1. Discovery: the server's protected-resource metadata (RFC 9728), from
 *      the `WWW-Authenticate` header of a 401 or the well-known address; then
 *      its authorization server's metadata (RFC 8414, or OpenID's).
 *   2. Dynamic client registration (RFC 7591): the plugin registers itself as
 *      a public client with a loopback redirect (RFC 8252).
 *   3. The sign-in: the authorization URL with PKCE (S256) and `state`, opened
 *      in the person's browser; the code comes back to the loopback address.
 *   4. The code for tokens at the token endpoint (the verifier, the resource).
 * Tokens are handed back to the caller, which keeps them in Obsidian's
 * keychain only; nothing here writes anything anywhere. */

/** One HTTP exchange; the plugin passes Obsidian's requestUrl, the tests Node's fetch. */
export interface HttpRequest {
  url: string;
  method: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
}
export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
}
export type Http = (req: HttpRequest) => Promise<HttpResponse>;

export interface AuthServerMeta {
  issuer?: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  scopes_supported?: string[];
  code_challenge_methods_supported?: string[];
}

export interface Discovery {
  /** The MCP server's address, as the resource the tokens are for. */
  resource: string;
  /** Where the authorization server's metadata came from. */
  authServer: string;
  meta: AuthServerMeta;
  /** The scopes the resource names, when it names any. */
  scopes: string[];
}

export interface ClientInfo {
  client_id: string;
  client_secret?: string;
  redirect_uri: string;
}

export interface Tokens {
  access_token: string;
  refresh_token?: string;
  token_type?: string;
  /** Milliseconds since the epoch, when the server said how long the token lives. */
  expires_at?: number;
  scope?: string;
}

/** What is kept in the keychain for a connector signed in this way (never in a note or data.json). */
export interface OAuthGrant {
  tokens: Tokens;
  client: ClientInfo;
  token_endpoint: string;
  resource: string;
}

function header(res: HttpResponse, name: string): string {
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(res.headers)) if (k.toLowerCase() === want) return v;
  return '';
}

function json<T>(res: HttpResponse): T | null {
  try {
    return JSON.parse(res.text) as T;
  } catch {
    return null;
  }
}

/** `resource_metadata="https://…"` out of a `WWW-Authenticate: Bearer …` header. */
export function resourceMetadataUrl(wwwAuthenticate: string): string | null {
  const m = /resource_metadata\s*=\s*"([^"]+)"/i.exec(wwwAuthenticate) ?? /resource_metadata\s*=\s*([^\s,]+)/i.exec(wwwAuthenticate);
  return m ? m[1]! : null;
}

/** The well-known addresses to try for a URL: the path-suffixed one first (RFC 9728 §3.1, RFC 8414 §3.1), then the root. */
export function wellKnown(url: string, name: string): string[] {
  const u = new URL(url);
  const path = u.pathname.replace(/\/+$/, '');
  const out = [];
  if (path && path !== '/') out.push(`${u.origin}/.well-known/${name}${path}`);
  out.push(`${u.origin}/.well-known/${name}`);
  return out;
}

/** Step 1: where to sign in for this MCP server. Throws in words when the server does not say. */
export async function discover(http: Http, serverUrl: string): Promise<Discovery> {
  let prmUrl: string | null = null;
  try {
    const probe = await http({
      url: serverUrl,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ICOR Agents', version: '1' } } }),
    });
    if (probe.status === 401) prmUrl = resourceMetadataUrl(header(probe, 'www-authenticate'));
    else if (probe.status >= 200 && probe.status < 300) throw new Error('This server answers without a sign-in: add it with Connect, no account needed.');
  } catch (error) {
    if (error instanceof Error && /without a sign-in/.test(error.message)) throw error;
    // Not reachable this way: the well-known address still may be.
  }
  let resource = serverUrl;
  let authServers: string[] = [];
  let scopes: string[] = [];
  for (const url of prmUrl ? [prmUrl] : wellKnown(serverUrl, 'oauth-protected-resource')) {
    const res = await http({ url, method: 'GET', headers: { Accept: 'application/json' } }).catch(() => null);
    const prm = res && res.status === 200 ? json<{ resource?: string; authorization_servers?: string[]; scopes_supported?: string[] }>(res) : null;
    if (prm?.authorization_servers?.length) {
      authServers = prm.authorization_servers;
      if (prm.resource) resource = prm.resource;
      scopes = prm.scopes_supported ?? [];
      break;
    }
  }
  // An older server (MCP 2025-03-26) is its own authorization server.
  if (!authServers.length) authServers = [new URL(serverUrl).origin];
  for (const as of authServers) {
    for (const url of [...wellKnown(as, 'oauth-authorization-server'), ...wellKnown(as, 'openid-configuration')]) {
      const res = await http({ url, method: 'GET', headers: { Accept: 'application/json' } }).catch(() => null);
      const meta = res && res.status === 200 ? json<AuthServerMeta>(res) : null;
      if (meta?.authorization_endpoint && meta.token_endpoint) return { resource, authServer: url, meta, scopes };
    }
  }
  throw new Error('This server does not say where to sign in (no OAuth metadata). Add it with a key instead.');
}

/** Step 2: the plugin registers itself with the authorization server as a public client. */
export async function register(http: Http, meta: AuthServerMeta, redirectUri: string, clientName = 'ICOR Agents'): Promise<ClientInfo> {
  if (!meta.registration_endpoint) throw new Error('This app does not let new programs register (no dynamic client registration). It cannot be connected by signing in yet.');
  const res = await http({
    url: meta.registration_endpoint,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_name: clientName,
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
  });
  const body = json<{ client_id?: string; client_secret?: string; error_description?: string; error?: string }>(res);
  if (res.status < 200 || res.status >= 300 || !body?.client_id) throw new Error(`The app refused the registration: ${body?.error_description ?? body?.error ?? `HTTP ${res.status}`}`);
  return { client_id: body.client_id, ...(body.client_secret ? { client_secret: body.client_secret } : {}), redirect_uri: redirectUri };
}

function base64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A PKCE pair (RFC 7636, S256) and a state, from the platform's own random source. */
export async function pkce(): Promise<{ verifier: string; challenge: string; state: string }> {
  const c = crypto;
  const verifier = base64url(c.getRandomValues(new Uint8Array(32)));
  const digest = new Uint8Array(await c.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge: base64url(digest), state: base64url(c.getRandomValues(new Uint8Array(16))) };
}

/** Step 3: the address the person signs in at. */
export function authorizationUrl(d: Discovery, client: ClientInfo, p: { challenge: string; state: string }): string {
  const u = new URL(d.meta.authorization_endpoint);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', client.client_id);
  u.searchParams.set('redirect_uri', client.redirect_uri);
  u.searchParams.set('code_challenge', p.challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('state', p.state);
  u.searchParams.set('resource', d.resource);
  const scopes = d.scopes.length ? d.scopes : (d.meta.scopes_supported ?? []);
  if (scopes.length) u.searchParams.set('scope', scopes.join(' '));
  return u.toString();
}

function tokensFrom(res: HttpResponse, before?: Tokens): Tokens {
  const body = json<{ access_token?: string; refresh_token?: string; token_type?: string; expires_in?: number; scope?: string; error?: string; error_description?: string }>(res);
  if (res.status < 200 || res.status >= 300 || !body?.access_token) throw new Error(`The app gave no access: ${body?.error_description ?? body?.error ?? `HTTP ${res.status}`}`);
  const refresh = body.refresh_token ?? before?.refresh_token;
  return {
    access_token: body.access_token,
    ...(refresh ? { refresh_token: refresh } : {}),
    ...(body.token_type ? { token_type: body.token_type } : {}),
    ...(typeof body.expires_in === 'number' ? { expires_at: Date.now() + body.expires_in * 1000 } : {}),
    ...(body.scope ? { scope: body.scope } : {}),
  };
}

function form(fields: Record<string, string | undefined>): string {
  return Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v!)}`).join('&');
}

/** Step 4: the code for tokens. */
export async function exchange(http: Http, d: Discovery, client: ClientInfo, code: string, verifier: string): Promise<Tokens> {
  const res = await http({
    url: d.meta.token_endpoint,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form({ grant_type: 'authorization_code', code, redirect_uri: client.redirect_uri, client_id: client.client_id, client_secret: client.client_secret, code_verifier: verifier, resource: d.resource }),
  });
  return tokensFrom(res);
}

/** A fresh access token from the refresh token. */
export async function refresh(http: Http, grant: OAuthGrant): Promise<Tokens> {
  if (!grant.tokens.refresh_token) throw new Error('The sign-in has run out and cannot be renewed: connect the app again.');
  const res = await http({
    url: grant.token_endpoint,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form({ grant_type: 'refresh_token', refresh_token: grant.tokens.refresh_token, client_id: grant.client.client_id, client_secret: grant.client.client_secret, resource: grant.resource }),
  });
  return tokensFrom(res, grant.tokens);
}

/** Whether a token wants renewing: it ends within the margin (5 minutes). */
export function needsRefresh(t: Tokens, now = Date.now(), marginMs = 5 * 60_000): boolean {
  return typeof t.expires_at === 'number' && t.expires_at - now < marginMs;
}

/** The redirect's answer: the code when its state is ours, else the error in words. */
export function readRedirect(url: string, state: string): { code: string } | { error: string } {
  const u = new URL(url, 'http://127.0.0.1');
  const err = u.searchParams.get('error');
  if (err) return { error: u.searchParams.get('error_description') ?? err };
  if (u.searchParams.get('state') !== state) return { error: 'The sign-in came back for another request (state did not match).' };
  const code = u.searchParams.get('code');
  return code ? { code } : { error: 'The sign-in came back without a code.' };
}

/** Where the sign-in comes back to, and the wait for it. The plugin's is a loopback port on this computer. */
export interface Redirector {
  readonly uri: string;
  /** Resolves with the full redirect URL it received; rejects on timeout or close. */
  wait(): Promise<string>;
  close(): void;
}

/** The whole flow: discovery, registration, sign-in in the browser, tokens. */
export async function signIn(opts: {
  http: Http;
  serverUrl: string;
  redirector: Redirector;
  openBrowser: (url: string) => void;
  onStep?: (step: 'discover' | 'register' | 'browser' | 'tokens') => void;
}): Promise<OAuthGrant & { authServer: string }> {
  const { http, serverUrl, redirector } = opts;
  try {
    opts.onStep?.('discover');
    const d = await discover(http, serverUrl);
    opts.onStep?.('register');
    const client = await register(http, d.meta, redirector.uri);
    const p = await pkce();
    opts.onStep?.('browser');
    opts.openBrowser(authorizationUrl(d, client, p));
    const back = readRedirect(await redirector.wait(), p.state);
    if ('error' in back) throw new Error(back.error);
    opts.onStep?.('tokens');
    const tokens = await exchange(http, d, client, back.code, p.verifier);
    return { tokens, client, token_endpoint: d.meta.token_endpoint, resource: d.resource, authServer: d.authServer };
  } finally {
    redirector.close();
  }
}

/* THE SERVER'S OWN ICON (MCP 2025-11-25 `serverInfo.icons`): read once from
   its answer to initialize, right after the sign-in. A data URL is kept as it
   is; an https icon on the server's own site is fetched once, now, while the
   person is connecting it. Nothing is ever fetched to draw a row. */
export function iconFromInitialize(text: string): string | null {
  // The answer may come as an event stream: the JSON is on a data: line.
  const raw = text.trim().startsWith('{') ? text : (text.split('\n').find((l) => l.startsWith('data:'))?.slice(5).trim() ?? '');
  try {
    const body = JSON.parse(raw) as { result?: { serverInfo?: { icons?: Array<{ src?: string; mimeType?: string }> } } };
    const icons = body.result?.serverInfo?.icons ?? [];
    const pick = icons.find((i) => i.src?.startsWith('data:image/')) ?? icons.find((i) => i.src?.startsWith('https://'));
    return pick?.src ?? null;
  } catch {
    return null;
  }
}
