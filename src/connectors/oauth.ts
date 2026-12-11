/* SIGN IN TO A CONNECTED APP (1.8.0-test.7, feedback: "connect an MCP server for a
 * third-party tool by clicking and signing in, as Claude Desktop does").
 *
 * The MCP authorization flow for a remote server (MCP spec 2025-06-18,
 * "Authorization"), step by step, with nothing of Obsidian in it so the whole
 * flow runs in the tests against a local server:
 *   1. Discovery: the server's protected-resource metadata (RFC 9728), from
 *      the `WWW-Authenticate` header of a 401 or the well-known address; then
 *      its authorization server's metadata (RFC 8414, or OpenID's).
 *   2. Who the plugin is to the authorization server, in the order the MCP
 *      spec (2025-11-25) gives: a client the person registered themselves (or
 *      one built in), a Client ID Metadata Document when the server takes one
 *      and we host one, dynamic client registration (RFC 7591) as a public
 *      client with a loopback redirect (RFC 8252), and otherwise
 *      `NeedsRegisteredApp`: what the person needs to register an app of
 *      their own, so the plugin can ask for it in one short step (2.0.2).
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
  /** The server takes a URL as client_id: a Client ID Metadata Document (MCP 2025-11-25). */
  client_id_metadata_document_supported?: boolean;
  token_endpoint_auth_methods_supported?: string[];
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

/* A REGISTERED APP, WHEN THE SERVER HAS NO DYNAMIC REGISTRATION (2.0.2). Feedback (8 Dec 2026): "connection with slack
 * failed. no browser opened." Slack's MCP server lets only apps registered with it sign in. The person registers one
 * once (for Slack from a prefilled manifest), pastes its Client ID here, and signs in in the browser like any other app.
 * A registered app needs one stable address to come back to: this one, on this computer only. */

/** The port the sign-in of a registered app comes back to. Fixed, because the app's redirect URL must match exactly. */
export const FIXED_REDIRECT_PORT = 38917;
/** The redirect URL a registered app is given: localhost (Slack counts it as a desktop redirect with PKCE on). */
export const FIXED_REDIRECT_URI = `http://localhost:${FIXED_REDIRECT_PORT}/callback`;

/**
 * Public clients built into the plugin, by authorization server (its issuer, or its origin). Empty: there is no ICOR
 * Agents app in Slack's Marketplace yet. Only a client id ever goes here, never a secret.
 */
export const BUILT_IN_CLIENTS: Readonly<Record<string, { client_id: string }>> = {};

/**
 * The address of ICOR Agents' Client ID Metadata Document, for servers that take one. TODO: host the document (its
 * client_id is its own URL, its redirect_uris the fixed loopback above) and set it here. Until then servers that only
 * take a metadata document go on to registration or to the person's own app.
 */
export const CLIENT_METADATA_DOCUMENT_URL: string | null = null;

/** Everything the "needs an app of your own" card needs. */
export interface RegisteredAppNeed {
  /** The app as people say it ("Slack"). */
  serverName: string;
  /** The MCP server's address as it was given. */
  serverUrl: string;
  /** The resource the tokens are for. */
  resource: string;
  /** The authorization server: its issuer, or its origin. A client the person registered is kept under it. */
  authServer: string;
  /** The scopes the resource (or the authorization server) lists. */
  scopes: string[];
  /** The exact redirect URL to register. */
  redirectUri: string;
  /** Slack: a prefilled manifest can make the app. */
  slack: boolean;
  /** The app kept from before did not sign in (deleted, or its Client ID changed): what the server said. */
  problem?: string;
}

/** The server lets only a registered app sign in, and the plugin has none for it: the person registers their own. */
export class NeedsRegisteredApp extends Error {
  constructor(readonly need: RegisteredAppNeed) {
    super(`${need.serverName} lets only apps registered with it sign in. Create an app of your own there once, then sign in with its Client ID.`);
    this.name = 'NeedsRegisteredApp';
  }
}

/** Whether an error is the "needs an app of your own" one (also across bundles, where instanceof may not hold). */
export function needsRegisteredApp(error: unknown): RegisteredAppNeed | null {
  if (error instanceof NeedsRegisteredApp) return error.need;
  const e = error as { name?: unknown; need?: unknown } | null;
  return e && e.name === 'NeedsRegisteredApp' && e.need && typeof e.need === 'object' ? (e.need as RegisteredAppNeed) : null;
}

/** The authorization server's key: its issuer, else the origin its metadata came from, without a trailing slash. */
export function authServerKey(d: Pick<Discovery, 'authServer' | 'meta'>): string {
  const issuer = d.meta.issuer?.trim();
  if (issuer) return issuer.replace(/\/+$/, '');
  try {
    return new URL(d.authServer).origin;
  } catch {
    return d.authServer;
  }
}

/** Whether the server is Slack's (its resource or its authorization server is on slack.com). */
export function isSlackServer(d: Pick<Discovery, 'resource' | 'authServer' | 'meta'>): boolean {
  const hosts = [d.resource, d.authServer, d.meta.authorization_endpoint].map((u) => {
    try {
      return new URL(u).hostname;
    } catch {
      return '';
    }
  });
  return hosts.some((h) => h === 'slack.com' || h.endsWith('.slack.com'));
}

/** The scopes to ask for: the resource's, else the authorization server's. */
export function scopesFor(d: Pick<Discovery, 'scopes' | 'meta'>): string[] {
  return d.scopes.length ? d.scopes : (d.meta.scopes_supported ?? []);
}

/** How the plugin will be known to the authorization server, in the MCP spec's order (2025-11-25). */
export type ClientRoute =
  | { via: 'given'; client: ClientInfo }
  | { via: 'built-in'; client: ClientInfo }
  | { via: 'metadata-document'; client: ClientInfo }
  | { via: 'registration' }
  | { via: 'none' };

export function clientRoute(
  d: Pick<Discovery, 'authServer' | 'meta'>,
  given: ClientInfo | null | undefined,
  redirectUri = FIXED_REDIRECT_URI,
  builtIn: Readonly<Record<string, { client_id: string }>> = BUILT_IN_CLIENTS,
  metadataUrl: string | null = CLIENT_METADATA_DOCUMENT_URL,
): ClientRoute {
  if (given?.client_id.trim()) return { via: 'given', client: { ...given, client_id: given.client_id.trim(), redirect_uri: redirectUri } };
  const own = builtIn[authServerKey(d)];
  if (own) return { via: 'built-in', client: { client_id: own.client_id, redirect_uri: redirectUri } };
  if (d.meta.client_id_metadata_document_supported === true && metadataUrl) return { via: 'metadata-document', client: { client_id: metadataUrl, redirect_uri: redirectUri } };
  if (d.meta.registration_endpoint) return { via: 'registration' };
  return { via: 'none' };
}

/** What the person needs to register an app of their own for this server. */
export function registeredAppNeed(d: Discovery, serverName: string, serverUrl: string, redirectUri = FIXED_REDIRECT_URI): RegisteredAppNeed {
  return { serverName, serverUrl, resource: d.resource, authServer: authServerKey(d), scopes: scopesFor(d), redirectUri, slack: isSlackServer(d) };
}

/** PKCE with S256 is required (MCP 2025-11-25): a server that does not say it takes it is refused, in words. */
export function pkceProblem(meta: AuthServerMeta): string | null {
  const methods = meta.code_challenge_methods_supported;
  if (!Array.isArray(methods) || !methods.length) return 'This app does not say it supports PKCE, which a safe sign-in needs. It cannot be connected by signing in.';
  if (!methods.includes('S256')) return 'This app does not support PKCE with S256, which a safe sign-in needs. It cannot be connected by signing in.';
  return null;
}

/* THE SLACK APP, FROM A PREFILLED MANIFEST (2.0.2). Slack makes an app from a manifest passed in the address
   (https://api.slack.com/apps?new_app=1&manifest_json=…, Slack's manifest docs). PKCE on makes it a public client: no
   secret is needed, and the localhost redirect counts as a desktop one, which may ask for user scopes only. */

/** A read-and-search set, when the server lists no scopes. */
export const SLACK_DEFAULT_SCOPES: readonly string[] = [
  'search:read.public', 'search:read.private', 'search:read.im', 'search:read.mpim', 'search:read.files', 'search:read.users',
  'channels:history', 'groups:history', 'im:history', 'mpim:history',
  'channels:read', 'groups:read', 'im:read', 'mpim:read', 'users:read', 'files:read', 'canvases:read', 'chat:write',
];

export interface SlackManifest {
  display_information: { name: string; description: string };
  oauth_config: { redirect_urls: string[]; scopes: { user: string[] }; pkce_enabled: true };
  settings: { org_deploy_enabled: false; is_mcp_enabled: true };
}

export function slackManifest(redirectUri: string, scopes: readonly string[]): SlackManifest {
  return {
    display_information: { name: 'ICOR Agents', description: 'Lets your bots in ICOR Agents (Obsidian) read and write in Slack as you.' },
    oauth_config: { redirect_urls: [redirectUri], scopes: { user: [...(scopes.length ? scopes : SLACK_DEFAULT_SCOPES)] }, pkce_enabled: true },
    // Live test, 9 Dec 2026: without it Slack's MCP server answers "App is not enabled for Slack MCP server access".
    settings: { org_deploy_enabled: false, is_mcp_enabled: true },
  };
}

/** The address that opens Slack's "Create an app" with the manifest filled in. */
export function slackManifestUrl(redirectUri: string, scopes: readonly string[]): string {
  return `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(slackManifest(redirectUri, scopes)))}`;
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
  if (!meta.registration_endpoint) throw new Error('This app does not let new programs register (no dynamic client registration). Sign in with an app of your own registered there.');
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
  const scopes = scopesFor(d);
  if (scopes.length) u.searchParams.set('scope', scopes.join(' '));
  return u.toString();
}

interface TokenFields { access_token?: string; refresh_token?: string; token_type?: string; expires_in?: number; scope?: string }

/**
 * The token endpoint's answer. Slack's (2.0.2) comes as HTTP 200 with `ok: false` and its error on a failure, and its
 * user token may sit under `authed_user` rather than at the top; both are read the same way.
 */
export function tokensFrom(res: HttpResponse, before?: Tokens): Tokens {
  const body = json<TokenFields & { ok?: boolean; error?: string; error_description?: string; authed_user?: TokenFields }>(res);
  if (body?.ok === false) throw new Error(`The app gave no access: ${body.error_description ?? body.error ?? 'it said no'}`);
  const user = body?.authed_user;
  // A user token under authed_user wins over a bot token at the top (Slack's oauth.v2.access shape).
  const t: TokenFields | undefined = user?.access_token && (!body?.access_token || body.token_type === 'bot') ? user : body ?? undefined;
  if (res.status < 200 || res.status >= 300 || !t?.access_token) throw new Error(`The app gave no access: ${body?.error_description ?? body?.error ?? `HTTP ${res.status}`}`);
  const refresh = t.refresh_token ?? before?.refresh_token;
  return {
    access_token: t.access_token,
    ...(refresh ? { refresh_token: refresh } : {}),
    ...(t.token_type ? { token_type: t.token_type } : {}),
    ...(typeof t.expires_in === 'number' ? { expires_at: Date.now() + t.expires_in * 1000 } : {}),
    ...(t.scope ? { scope: t.scope } : {}),
  };
}

/** A form body; a field without a value (an absent or empty secret) is left out. */
function form(fields: Record<string, string | undefined>): string {
  return Object.entries(fields).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v!)}`).join('&');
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

/** An error the app's sign-in sent back, in words that say whose it is (2.2.1); the plugin's own errors as they are. */
export function appRefusal(app: string, back: { error: string; fromApp?: boolean }): string {
  if (!back.fromApp) return back.error;
  const said = back.error.replace(/[.\s]+$/, '');
  return `${app} stopped the sign-in and said: "${said}". This comes from ${app}, not from ICOR Agents: check that this account may use ${app}'s connection for AI apps (its plan and its settings), then connect again.`;
}

/** The redirect's answer: the code when its state is ours, else the error in words. */
export function readRedirect(url: string, state: string): { code: string } | { error: string; fromApp?: boolean } {
  const u = new URL(url, 'http://127.0.0.1');
  const err = u.searchParams.get('error');
  if (err) return { error: u.searchParams.get('error_description') ?? err, fromApp: true };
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

/** The whole flow: discovery, who the plugin is to the server, sign-in in the browser, tokens. */
export async function signIn(opts: {
  http: Http;
  serverUrl: string;
  /** The app as people say it, for the "needs an app of your own" card. */
  serverName?: string;
  /** A client the person registered, given now (the card's Client ID and secret). */
  client?: ClientInfo | null;
  /** A client kept from before for this authorization server (the keychain's), once discovery has named it. */
  clientFor?: (authServer: string) => ClientInfo | null;
  /** Where the sign-in comes back: `fixed` for a registered app (one stable address), `any` for a registered-now one. */
  redirectorFor?: (kind: 'fixed' | 'any') => Promise<Redirector>;
  /** One redirector for every route (older callers, and the tests of registration). */
  redirector?: Redirector;
  openBrowser: (url: string) => void;
  onStep?: (step: 'discover' | 'register' | 'browser' | 'tokens') => void;
}): Promise<OAuthGrant & { authServer: string; clientKey: string; via: ClientRoute['via'] }> {
  const { http, serverUrl } = opts;
  let redirector: Redirector | null = opts.redirector ?? null;
  const open = async (kind: 'fixed' | 'any'): Promise<Redirector> => {
    if (!redirector) {
      if (!opts.redirectorFor) throw new Error('No address for the sign-in to come back to.');
      redirector = await opts.redirectorFor(kind);
    }
    return redirector;
  };
  try {
    opts.onStep?.('discover');
    const d = await discover(http, serverUrl);
    const pkceSays = pkceProblem(d.meta);
    if (pkceSays) throw new Error(pkceSays);
    const key = authServerKey(d);
    const given = opts.client ?? opts.clientFor?.(key) ?? null;
    const route = clientRoute(d, given, opts.redirector?.uri ?? FIXED_REDIRECT_URI);
    let client: ClientInfo;
    let r: Redirector;
    if (route.via === 'none') {
      throw new NeedsRegisteredApp(registeredAppNeed(d, opts.serverName ?? new URL(serverUrl).hostname, serverUrl));
    } else if (route.via === 'registration') {
      r = await open('any');
      opts.onStep?.('register');
      client = await register(http, d.meta, r.uri);
    } else {
      r = await open('fixed');
      // The registered app's redirect URL, exactly: the fixed loopback's own address.
      client = { ...route.client, redirect_uri: r.uri };
    }
    const p = await pkce();
    opts.onStep?.('browser');
    opts.openBrowser(authorizationUrl(d, client, p));
    const back = readRedirect(await r.wait(), p.state);
    /* 2.2.1 (found with Superhuman, 11 Dec 2026: its sign-in came back with "An unexpected error occurred", which the box
       showed as if it were ours): an error the app sends back says it is the app's, with what usually causes it. */
    if ('error' in back) throw new Error(appRefusal(opts.serverName ?? new URL(serverUrl).hostname, back));
    opts.onStep?.('tokens');
    const tokens = await exchange(http, d, client, back.code, p.verifier);
    return { tokens, client, token_endpoint: d.meta.token_endpoint, resource: d.resource, authServer: d.authServer, clientKey: key, via: route.via };
  } finally {
    redirector?.close();
  }
}

/** What adding a server with no key would do: save it as it is, or sign in (and how the plugin would be known there). */
export type ServerAccess =
  | { kind: 'plain' }
  | { kind: 'sign-in'; discovery: Discovery; route: ClientRoute['via']; need?: RegisteredAppNeed };

/**
 * Before a server is saved without a key (add_connector, 2.0.2): one that asks for a sign-in (a 401 with OAuth
 * metadata) is not saved as plain, where Claude Code would try a registration of its own and fail, but signed in by the
 * plugin. Anything else (it answers, or says nothing of OAuth, or cannot be reached) is saved as before.
 */
export async function serverAccess(http: Http, serverUrl: string, serverName: string, savedFor?: (authServer: string) => ClientInfo | null): Promise<ServerAccess> {
  let d: Discovery;
  try {
    d = await discover(http, serverUrl);
  } catch {
    return { kind: 'plain' };
  }
  if (pkceProblem(d.meta)) return { kind: 'plain' };
  const route = clientRoute(d, savedFor?.(authServerKey(d)) ?? null).via;
  return route === 'none'
    ? { kind: 'sign-in', discovery: d, route, need: registeredAppNeed(d, serverName, serverUrl) }
    : { kind: 'sign-in', discovery: d, route };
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
