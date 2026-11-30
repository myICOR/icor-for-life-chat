/* A connector as Codex's config takes it (0.44.0): an online one by its
 * address and headers, one on this computer by its command, arguments and
 * variables. Pure, so the tests read it. */

import type { ConnectorConfig } from '../../connectors/connectors';

/** A name Codex accepts as a key of `mcp_servers`: letters, digits, dashes and underscores. */
export function codexKey(name: string): string {
  return name.trim().replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'connector';
}

export function codexServerConfig(c: ConnectorConfig): Record<string, unknown> {
  if (c.type === 'http') return { url: c.url, ...(c.headers && Object.keys(c.headers).length ? { http_headers: c.headers } : {}) };
  return { command: c.command, ...(c.args?.length ? { args: c.args } : {}), ...(c.env && Object.keys(c.env).length ? { env: c.env } : {}) };
}
