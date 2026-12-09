/* CONNECTORS (0.42.0). Feedback, 2026-11-30: "all bots should have access to all
 * connectors, but their skills and purpose will tell them what they should
 * use. and we need a settings page to see all the available connectors and
 * to easily add new connectors ... inside the chat a box appears where I can
 * simply and safely paste my API key into it and the bots store them
 * properly without ever seeing it."
 *
 * A connector is an MCP server. Bots on Claude Code already get every one
 * the person's Claude Code has (their own settings, the vault's .mcp.json,
 * their Claude account). The ones added here are the plugin's own: what they
 * are (a name, an address or a command, where the key goes) is kept in
 * connectors.json in the plugin's folder; the key itself only in Obsidian's
 * keychain (Settings, General, Keychain). At the start of every bot's
 * session, and at once in a chat that is running when one is added, the
 * plugin hands them to Claude Code with the key filled in. The key never
 * passes through a conversation: the bot asks for it with a box in the chat,
 * the person pastes it there, and the bot only hears whether it was saved. */

import { PLUGIN_ID } from '../constants';
import { macKeychainName } from './macKeychain';

export type ConnectorKind = 'http' | 'stdio';
/** Where the key goes: an `Authorization: Bearer` header, a header of its own name, an environment variable of the command, or nowhere. */
export type KeyPlace = 'bearer' | 'header' | 'env' | 'none';

export interface Connector {
  /** The name the bots see (its tools are named after it). */
  name: string;
  kind: ConnectorKind;
  /** For an online connector (http). */
  url?: string;
  /** For one that runs on this computer (stdio). */
  command?: string;
  args?: string[];
  key: { place: KeyPlace; name?: string };
  /** Where to get the key, as the bot or the person wrote it. */
  hint?: string;
  addedAt: number;
  /** Signed in by OAuth (1.8.0-test.7): the access token is the bearer key, renewed from the refresh token in the keychain. */
  auth?: 'oauth';
  /** The server's own icon as a data URL, read once when it was connected (never fetched to draw). */
  icon?: string;
  /** The service it reaches as the bot named it ("Linear"), when its name says whose it is ("Linear · Forge"). 1.8.0-test.13. */
  service?: string;
  /** The bot it was added for (its id), when a bot asked for it in its chat. 1.8.0-test.13. */
  owner?: string;
  /** Which bots may use it: every bot (also when unset: a connector from before 1.8.0-test.13), or these bot ids (none: empty). */
  bots?: 'all' | string[];
  /** Where its key is kept: Obsidian's keychain (also when unset), the Mac Keychain, or both. 1.8.0-test.13. */
  keyStore?: KeyStore;
}

/* CONNECTORS PER BOT (1.8.0-test.13, ICOR-38, feedback: "every bot? I think we should rather set it up per bot. maybe we
 * want different bots with different jobs access linear for different reasons?"). A connector a bot asks for in its
 * chat belongs to that bot and is named for it ("Linear · Forge"), so one service can be added once per bot, each with
 * its own key and so its own identity there. In the settings the person picks which bots may use each one: none, some
 * or every bot. One added before stays with every bot until it is changed. Kept in connectors.json (the plugin's
 * settings), never in a bot's note. A session gets only its own bot's connectors; a group room gives each member its
 * own when it answers. */

/** Where a connector's key is kept. */
export type KeyStore = 'obsidian' | 'mac' | 'both';

export function keyStoreOf(c: Pick<Connector, 'keyStore'>): KeyStore {
  return c.keyStore === 'mac' || c.keyStore === 'both' ? c.keyStore : 'obsidian';
}

/** Which bots may use a connector: 'all', or a list of bot ids (empty: none). */
export function connectorBots(c: Pick<Connector, 'bots'>): 'all' | string[] {
  return Array.isArray(c.bots) ? c.bots.filter((b) => typeof b === 'string') : 'all';
}

/** Whether a chat of this bot gets the connector. A chat without a bot gets only the ones every bot may use. */
export function usableBy(c: Pick<Connector, 'bots'>, botId: string | null): boolean {
  const bots = connectorBots(c);
  return bots === 'all' || (botId !== null && bots.includes(botId));
}

/** A connector a bot asks for is named for it: "Linear · Forge". One already named for it stays as it is. */
export function perBotName(service: string, botName: string): string {
  const s = service.trim();
  const b = botName.trim();
  if (!b || connectorSlug(s).endsWith(`-${connectorSlug(b)}`) || connectorSlug(s) === connectorSlug(b)) return s;
  return `${s} · ${b}`;
}

/**
 * The name each connector of a session goes to Claude Code under. Its tools are called after it (mcp__<name>__…), so
 * a bot's own "Linear · Forge" goes as "Linear" and its Linear tools keep their names; only when two connectors of one
 * session reach the same service does each go under its own full name, as a slug ("linear-forge").
 */
export function serverNamesFor(list: readonly Connector[]): Map<string, string> {
  const base = (c: Connector): string => (c.service ?? c.name).trim();
  const count = new Map<string, number>();
  for (const c of list) count.set(connectorSlug(base(c)), (count.get(connectorSlug(base(c))) ?? 0) + 1);
  const out = new Map<string, string>();
  for (const c of list) {
    const shared = (count.get(connectorSlug(base(c))) ?? 0) > 1;
    out.set(c.name, shared ? connectorSlug(c.name) : base(c));
  }
  return out;
}

/** Who may use a connector, in words for the settings: "Every bot", "No bot", "Forge", "Forge and Holista", "3 bots". */
export function accessLabel(c: Pick<Connector, 'bots'>, bots: ReadonlyArray<{ id: string; name: string }>): string {
  const b = connectorBots(c);
  if (b === 'all') return 'Every bot';
  const names = b.map((id) => bots.find((x) => x.id === id)?.name ?? id);
  if (!names.length) return 'No bot';
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.length} bots`;
}

/** Where a key is kept, by name and never the key, for the bot and the box. */
export function keyWhere(c: Pick<Connector, 'name' | 'keyStore' | 'key'>, macName: (n: string) => string): string {
  if (c.key.place === 'none') return 'It needs no key.';
  const mac = `the Mac Keychain as "${macName(c.name)}" (a script reads it with: security find-generic-password -s "${macName(c.name)}" -w)`;
  switch (keyStoreOf(c)) {
    case 'mac': return `Its key is kept in ${mac}.`;
    case 'both': return `Its key is kept in Obsidian's keychain and in ${mac}.`;
    default: return "Its key is kept in Obsidian's keychain.";
  }
}

/** What a bot's session is told about its connectors: their names and where each key lives, never a key. */
export function connectorsNote(list: readonly Connector[], botId: string | null, macName: (n: string) => string): string {
  const mine = list.filter((c) => usableBy(c, botId));
  if (!mine.length) return '';
  const names = serverNamesFor(mine);
  const lines = mine.map((c) => `- ${c.name}${names.get(c.name) !== c.name ? ` (its tools: mcp__${names.get(c.name)}__…)` : ''}. ${keyWhere(c, macName)}`);
  return ['Connectors the person added for you in ICOR Agents (you never see their keys, and never ask for one in the chat):', ...lines].join('\n');
}

/** The keychain id of a signed-in connector's grant (tokens, client): never in a note or data.json. */
export function grantIdFor(name: string): string {
  return `${PLUGIN_ID}-oauth-${connectorSlug(name)}`.slice(0, 64);
}

/**
 * The keychain id of an app the person registered themselves with an authorization server (2.0.2): its Client ID and,
 * when they gave one, its secret, kept for the next sign-in there. Never in a note or data.json.
 */
export function clientSecretIdFor(authServer: string): string {
  let host = authServer;
  try {
    const u = new URL(authServer);
    host = `${u.hostname}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    // Not an address: its words, as a slug.
  }
  return `${PLUGIN_ID}-client-${connectorSlug(host)}`.slice(0, 64);
}

/** One MCP server as Claude Code takes it. */
export type ConnectorConfig =
  | { type: 'http'; url: string; headers?: Record<string, string> }
  | { type: 'stdio'; command: string; args?: string[]; env?: Record<string, string> };

/** A connector's name as a lowercase slug: letters, digits and dashes. */
export function connectorSlug(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

/** Its key's id in Obsidian's keychain: the plugin's id, then the connector's slug (at most 64 characters). */
export function secretIdFor(name: string): string {
  return `${PLUGIN_ID}-connector-${connectorSlug(name)}`.slice(0, 64);
}

/** What is wrong with a connector, in words, or null when it can be saved. */
export function connectorProblem(c: Partial<Connector>, taken: readonly string[] = []): string | null {
  const name = (c.name ?? '').trim();
  if (!connectorSlug(name)) return 'Give it a name.';
  if (taken.some((t) => connectorSlug(t) === connectorSlug(name))) return `There is already a connector called ${name}.`;
  if (connectorSlug(name) === 'obsidian') return 'That name is taken by the Obsidian tools.';
  if (c.kind === 'http') {
    try {
      const u = new URL((c.url ?? '').trim());
      if (u.protocol !== 'https:' && !(u.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname))) return 'The address must start with https:// (or http:// on this computer).';
    } catch {
      return 'The address is not a web address.';
    }
  } else if (c.kind === 'stdio') {
    if (!(c.command ?? '').trim()) return 'Give the command that starts it.';
  } else {
    return 'Choose online (an address) or on this computer (a command).';
  }
  const place = c.key?.place ?? 'none';
  if ((place === 'header' || place === 'env') && !/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(c.key?.name ?? '')) return 'Name the header or variable the key goes in.';
  if (place === 'env' && c.kind !== 'stdio') return 'A key in a variable only works for a connector that runs on this computer.';
  if ((place === 'bearer' || place === 'header') && c.kind !== 'http') return 'A key in a header only works for an online connector.';
  return null;
}

/** The server Claude Code gets, with the key in its place (a connector that needs a key and has none is left out). */
export function configFor(c: Connector, key: string | null): ConnectorConfig | null {
  const k = (key ?? '').trim();
  if (c.key.place !== 'none' && !k) return null;
  if (c.kind === 'http') {
    const headers: Record<string, string> = {};
    if (c.key.place === 'bearer') headers.Authorization = `Bearer ${k}`;
    if (c.key.place === 'header' && c.key.name) headers[c.key.name] = k;
    return { type: 'http', url: c.url ?? '', ...(Object.keys(headers).length ? { headers } : {}) };
  }
  const env: Record<string, string> = {};
  if (c.key.place === 'env' && c.key.name) env[c.key.name] = k;
  return { type: 'stdio', command: c.command ?? '', ...(c.args?.length ? { args: c.args } : {}), ...(Object.keys(env).length ? { env } : {}) };
}

/** The connectors in connectors.json; anything that does not read as one is skipped. */
export function parseConnectors(text: string): Connector[] {
  try {
    const raw = JSON.parse(text) as { connectors?: unknown };
    const list = Array.isArray(raw.connectors) ? raw.connectors : [];
    return list.filter((c): c is Connector => {
      const x = c as Partial<Connector>;
      return !!x && typeof x.name === 'string' && (x.kind === 'http' || x.kind === 'stdio') && !!x.key && typeof x.key.place === 'string';
    }).map((c) => {
      // A list of bots that is not one reads as every bot (never as none, which would take a connector away).
      if (c.bots !== undefined && c.bots !== 'all' && !Array.isArray(c.bots)) return { ...c, bots: 'all' as const };
      return c;
    });
  } catch {
    return [];
  }
}

/** What a connector reaches, for a list: its address, or its command. */
export function connectorWhere(c: Connector): string {
  return c.kind === 'http' ? (c.url ?? '') : [c.command, ...(c.args ?? [])].filter(Boolean).join(' ');
}

/** A connector the last chat saw, with how it stood. */
export interface SeenConnector { name: string; status: string }

/** "Forge can use", "Every bot can use": the start of the box's last line and of what the bot is told. */
export function whoCanUse(c: Pick<Connector, 'bots'>, bots: ReadonlyArray<{ id: string; name: string }>): string {
  return `${accessLabel(c, bots)} can use`;
}

/** The three places a key can be kept, as the box and the settings name them. */
export const KEY_STORE_CHOICES: ReadonlyArray<readonly [KeyStore, string]> = [
  ['obsidian', "Obsidian's keychain"],
  ['mac', 'the Mac Keychain'],
  ['both', 'both'],
];

/** The trade-off, in the box and in the settings, for where a key is kept. */
export function keyStoreNote(where: KeyStore, connector: string, macAvailable: boolean): string {
  const mac = `In the Mac Keychain it is "${macKeychainName(connector)}": any script or app running as you can read it there, so a script can use it, and so can anything else you run.`;
  if (where === 'mac') return `${mac} It is not in Obsidian's keychain. No bot sees it in the chat.`;
  if (where === 'both') return `In Obsidian's keychain, and ${mac.charAt(0).toLowerCase()}${mac.slice(1)} No bot sees it in the chat.`;
  return `It goes straight into Obsidian's keychain. No bot sees it, and it is never written into the chat or a note.${macAvailable ? ' Keep it in the Mac Keychain too when a script needs it.' : ''}`;
}
