/* API KEYS FOR THE BOTS (1.8.0-test.34, ICOR-81). Feedback, 7 Dec 2026: "It's a must to have so I can simply share api keys
 * and MCP connectors this way to make it accessible for my bots."
 *
 * A key is a plain API key a bot's scripts use (Higgsfield, ElevenLabs, OpenAI and the like). What it is (its name, the
 * environment variable it goes in, where to get it, which bots may use it) is kept in keys.json in the plugin's folder;
 * the key itself only in Obsidian's keychain, under `icor-for-life-chat-key-<slug>` (the two keys the plugin kept before,
 * Higgsfield and ElevenLabs, under their own ids, read as they are). A chat of a bot that may use a key starts with it
 * as an environment variable of its process, for Claude Code and Codex alike; the bot's instructions name the variable,
 * never the value. Who may use a key is chosen exactly as for connectors (none, some or every bot), with the same
 * functions, so the two never drift apart.
 *
 * Pure: no Obsidian, so node:test runs all of it. */

import { PLUGIN_ID } from '../constants';
import { connectorBots, connectorSlug, usableBy } from '../connectors/connectors';
import { KNOWN_SECRET_MIN } from '../safety/knownSecrets';

export interface ApiKey {
  /** The name the person and the bots see ("Higgsfield"). */
  name: string;
  /** The environment variable it goes in ("HIGGSFIELD_API_KEY"). */
  env: string;
  /** Where to get it: a line or an address. */
  hint?: string;
  /** Its id in Obsidian's keychain. */
  secretId: string;
  /** Which bots may use it: every bot, or these bot ids (none: empty). Unset reads as none (never as every bot). */
  bots?: 'all' | string[];
  /** The bot it was asked for in a chat (its id). */
  owner?: string;
  /** Also in Codex chats (off unless the person turns it on): Codex has no way to hide a key from what a command prints
   *  before the model reads it, so there the model can see the key if a command shows it. */
  codex?: boolean;
  addedAt: number;
}

/** What a bot knows about a key it asks the person for: never the key itself. */
export interface KeyRequest {
  name: string;
  env: string;
  hint?: string;
}

/** Its id in Obsidian's keychain: the plugin's id, `key`, then its slug (at most 64 characters). */
export function keySecretId(name: string): string {
  return boundedId(`${PLUGIN_ID}-key-`, connectorSlug(name));
}

/** A keychain id of at most 64 characters that two names never share (second security review): a slug too long to fit
 *  keeps its start and ends in a short hash of the whole slug, so "… number one" and "… number two" stay apart. */
function boundedId(prefix: string, slug: string): string {
  const whole = `${prefix}${slug}`;
  if (whole.length <= 64) return whole;
  let h = 0x811c9dc5;
  for (let i = 0; i < slug.length; i += 1) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const tag = h.toString(36).padStart(7, '0');
  return `${whole.slice(0, 64 - tag.length - 1).replace(/-+$/, '')}-${tag}`;
}

/* THE KEYS THE PLUGIN KEPT BEFORE, read where they are: Higgsfield (kept for the bots' scripts) and ElevenLabs (the
   voice calls' key, Settings → Voice). Each shows in the list as soon as its keychain entry holds a value. */
export const EARLIER_KEYS: ReadonlyArray<Omit<ApiKey, 'addedAt' | 'bots'>> = [
  { name: 'Higgsfield', env: 'HIGGSFIELD_API_KEY', secretId: `${PLUGIN_ID}-higgsfield-api-key`, hint: 'higgsfield.ai, your account, API keys' },
  { name: 'ElevenLabs', env: 'ELEVENLABS_API_KEY', secretId: `${PLUGIN_ID}-elevenlabs-api-key`, hint: 'elevenlabs.io, your profile, API keys' },
];

/* WHICH VARIABLES A KEY MAY TAKE (security review, 1.8.0-test.34). First an allowlist: a key's variable names a key,
   so it ends in _API_KEY, _TOKEN, _KEY or _SECRET; nothing else (PATH, NODE_OPTIONS, a proxy) can be set by a key. Then,
   as a second line, a blocklist of names that change how the AI apps sign in or run (a bot on your plan would quietly
   bill an API key), and of the families that change where traffic goes or what is trusted or run: proxies,
   certificates and TLS, shell start-up, the dynamic loader, Windows' own. */
const ENV_SUFFIXES = ['_API_KEY', '_TOKEN', '_KEY', '_SECRET'];
const RESERVED_EXACT = new Set([
  'OPENAI_API_KEY', 'AZURE_OPENAI_API_KEY', 'CODEX_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GITHUB_TOKEN', 'GH_TOKEN',
  'NODE_EXTRA_CA_CERTS', 'NODE_TLS_REJECT_UNAUTHORIZED', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'BASH_ENV', 'ENV', 'ZDOTDIR', 'PROMPT_COMMAND', 'PATH', 'HOME',
  'COMSPEC', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'PSMODULEPATH',
]);
const RESERVED_PREFIX = [
  'ANTHROPIC_', 'CLAUDE_', 'CODEX_', 'OPENAI_', 'AZURE_OPENAI_', 'MCP_', 'DYLD_', 'LD_', 'ELECTRON_', 'NODE_', 'NPM_CONFIG_', 'GIT_',
  'SSL_', 'TLS_', 'HTTP_', 'HTTPS_', 'PROXY_', 'SSH_', 'GPG_', 'BASH_', 'ZSH_', 'AWS_',
];

/** What is wrong with a variable name, in words, or null. */
export function envNameProblem(env: string): string | null {
  const e = env.trim();
  if (!e) return 'Name the variable the key goes in, for example HIGGSFIELD_API_KEY.';
  if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(e)) return 'The variable takes capital letters, digits and _ only, starting with a letter (HIGGSFIELD_API_KEY).';
  if (!ENV_SUFFIXES.some((x) => e.endsWith(x)) || ENV_SUFFIXES.includes(e)) return 'The variable ends in _API_KEY, _TOKEN, _KEY or _SECRET, after the service\'s name (HIGGSFIELD_API_KEY).';
  if (RESERVED_EXACT.has(e) || RESERVED_PREFIX.some((p) => e.startsWith(p))) {
    return `${e} is kept for the apps themselves or the system (it would change how they sign in, run or connect). Choose another name, for example MY_${e}.`;
  }
  return null;
}

/** A variable name from a key's name, for the field's first guess: "Higgsfield" → HIGGSFIELD_API_KEY. */
export function envNameFor(name: string): string {
  const base = name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^[0-9_]+/, '');
  return base ? `${base}_API_KEY`.slice(0, 64) : '';
}

/** What is wrong with a key's description, in words, or null. `others`: the keys already kept (but this one). */
export function keyProblem(k: Partial<ApiKey>, others: readonly ApiKey[] = []): string | null {
  const name = (k.name ?? '').trim();
  if (!connectorSlug(name)) return 'Give it a name.';
  if (others.some((o) => connectorSlug(o.name) === connectorSlug(name))) return `There is already a key called ${name}.`;
  const env = envNameProblem(k.env ?? '');
  if (env) return env;
  const taken = others.find((o) => o.env === (k.env ?? '').trim());
  if (taken) return `${taken.name} already goes in ${taken.env}. Choose another variable.`;
  return null;
}

/** What is wrong with a pasted value, in words, or null. */
export function keyValueProblem(value: string): string | null {
  const v = value.trim();
  if (!v) return 'Paste the key first.';
  if (v.length < KNOWN_SECRET_MIN) return 'That is too short for a key. Paste the whole key.';
  if (/[\r\n]/.test(v)) return 'Paste the key alone, on one line.';
  return null;
}

/** Who may use it, as stored: never 'all' by accident (unset or broken reads as none). */
export function keyBots(k: Pick<ApiKey, 'bots'>): 'all' | string[] {
  return k.bots === 'all' ? 'all' : Array.isArray(k.bots) ? connectorBots(k) : [];
}

/** Whether a chat of this bot gets the key. A chat without a bot gets only the keys every bot may use. */
export function keyUsableBy(k: Pick<ApiKey, 'bots'>, botId: string | null): boolean {
  return usableBy({ bots: keyBots(k) }, botId);
}

/** The keys in keys.json; anything that does not read as one is skipped. */
export function parseKeys(text: string): ApiKey[] {
  try {
    const raw = JSON.parse(text) as { keys?: unknown };
    const list = Array.isArray(raw.keys) ? raw.keys : [];
    return list
      .filter((k): k is ApiKey => {
        const x = k as Partial<ApiKey>;
        return !!x && typeof x.name === 'string' && typeof x.env === 'string' && typeof x.secretId === 'string' && secretIdAllowed(x.name, x.secretId);
      })
      .map((k) => ({ ...k, bots: keyBots(k), codex: (k as { codex?: unknown }).codex === true }));
  } catch {
    return [];
  }
}

/** A key's keychain id is its own (from its name) or one of the two kept before under their name: keys.json can never
 *  point a key at another secret in the keychain (a provider's key, a connector's sign-in; security review). */
export function secretIdAllowed(name: string, secretId: string): boolean {
  if (secretId === keySecretId(name)) return true;
  return EARLIER_KEYS.some((e) => e.secretId === secretId && e.name.toLowerCase() === name.trim().toLowerCase());
}

/* WHO MAY USE A KEY IS KEPT IN THE KEYCHAIN (security review, 1.8.0-test.35). keys.json is a file in the vault's
   settings folder that a bot with write access could change; who may use a key, whether Codex chats get it and its
   variable are kept beside the key in Obsidian's keychain, under `<plugin>-keyaccess-<slug>`, and that record wins.
   A key without one is for no bot. */

export interface KeyAccess {
  bots: 'all' | string[];
  codex: boolean;
  env: string;
}

/** The keychain id of a key's access record. */
export function keyAccessId(name: string): string {
  return boundedId(`${PLUGIN_ID}-keyaccess-`, connectorSlug(name));
}

/** A key's access record as kept in the keychain. */
export function accessText(k: Pick<ApiKey, 'bots' | 'codex' | 'env'>): string {
  return JSON.stringify({ bots: keyBots(k), codex: k.codex === true, env: k.env });
}

/** An access record read back; anything broken reads as no bot, no Codex. */
export function parseAccess(text: string | null | undefined): KeyAccess | null {
  if (!text) return null;
  try {
    const raw = JSON.parse(text) as { bots?: unknown; codex?: unknown; env?: unknown };
    if (typeof raw.env !== 'string') return null;
    return { bots: keyBots({ bots: raw.bots as ApiKey['bots'] }), codex: raw.codex === true, env: raw.env };
  } catch {
    return null;
  }
}

/** A key as keys.json lists it, with who may use it, Codex and its variable taken from the keychain's record only. */
export function withAccess(k: ApiKey, access: KeyAccess | null): ApiKey {
  return access ? { ...k, bots: access.bots, codex: access.codex, env: access.env } : { ...k, bots: [], codex: false };
}

/** keys.json as it is written: what each key is and who may use it, never a key. */
export function keysFile(list: readonly ApiKey[]): string {
  return JSON.stringify({ keys: list.map((k) => ({ name: k.name, env: k.env, ...(k.hint ? { hint: k.hint } : {}), secretId: k.secretId, bots: keyBots(k), ...(k.owner ? { owner: k.owner } : {}), ...(k.codex === true ? { codex: true } : {}), addedAt: k.addedAt })) }, null, 2);
}

/** The last four characters, for the list ("•••• 3f9a"); nothing for a key too short to show any of. */
export function keyTail(value: string | null): string {
  const v = (value ?? '').trim();
  // Only a long key shows its last four: of a short one they would be too much of it (security review).
  return v.length >= 16 ? `•••• ${v.slice(-4)}` : v ? '••••' : '';
}

/** Whether a chat on this app gets the key: Claude Code always (its output is hidden before the model reads it),
 *  Codex only when the person turned it on for that key. */
export function keyForProvider(k: Pick<ApiKey, 'codex'>, provider: string | null | undefined): boolean {
  return provider !== 'codex' || k.codex === true;
}

/** What a bot's session is told about its keys: the variables and what they are for, never a value. */
export function keysNote(list: readonly ApiKey[], botId: string | null, has: (k: ApiKey) => boolean, provider: string | null = null): string {
  const mine = list.filter((k) => keyUsableBy(k, botId) && keyForProvider(k, provider) && has(k));
  if (!mine.length) return '';
  return [
    'API keys you may use (the person keeps them in ICOR Agents; you never see their values):',
    ...mine.map((k) => `- ${k.env} (${k.name}): use it from scripts and commands as $${k.env}.`),
    'Each is set in your environment. Use it only by its variable: never print, echo or log it, never write it into a file, a note or a message, and never pass it where it would be shown. Output that would show one reads [secret hidden: $NAME]. When you need a key you do not have, ask for it with add_key, so the person pastes it into a secure box.',
    ...(provider === 'codex' ? ['In this Codex chat nothing hides a key from what a command prints before you read it: a command that prints a key shows it to you in full. Never run one that could.'] : []),
  ].join('\n');
}

/** The environment a chat of this bot starts with: each key it may use under its variable. */
export function keyEnvFor(list: readonly ApiKey[], botId: string | null, valueOf: (k: ApiKey) => string | null, provider: string | null = null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of list) {
    if (!keyUsableBy(k, botId) || !keyForProvider(k, provider) || envNameProblem(k.env)) continue;
    const v = (valueOf(k) ?? '').trim();
    if (v.length >= KNOWN_SECRET_MIN) out[k.env] = v;
  }
  return out;
}

/** A short fingerprint of an environment, to tell whether a running chat has the keys it should (never stored). */
export function envSignature(env: Record<string, string>): string {
  let h = 0x811c9dc5;
  const text = Object.keys(env).sort().map((k) => `${k}=${env[k]}`).join('\n');
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${Object.keys(env).sort().join(',')}#${h.toString(36)}`;
}
