/* CONNECTORS (0.42.0). Tom, 2026-11-30: "all bots should have access to all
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
