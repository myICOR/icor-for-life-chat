/* A CONNECTOR'S LOGO (0.43.0, feedback: "pull the tool logos to make it visually
 * more representative"). The service's own icon, fetched once from the
 * service's own address (never through a third-party icon service) and kept
 * as a data URL in connector-logos.json in the plugin's folder. The address
 * is the connector's own when it has one, else a short list of well-known
 * names; an unknown name gets no request and a plain plug, never a guess. */

const KNOWN: Record<string, string> = {
  todoist: 'todoist.com', elevenlabs: 'elevenlabs.io', wisprflow: 'wisprflow.ai', mobbin: 'mobbin.com', openrouter: 'openrouter.ai',
  vercel: 'vercel.com', snowflake: 'snowflake.com', databricks: 'databricks.com', hex: 'hex.tech', amplitude: 'amplitude.com',
  'amplitude-eu': 'amplitude.com', atlassian: 'atlassian.com', jira: 'atlassian.com', confluence: 'atlassian.com', definite: 'definite.app',
  notion: 'notion.so', slack: 'slack.com', github: 'github.com', gitlab: 'gitlab.com', linear: 'linear.app', figma: 'figma.com',
  asana: 'asana.com', hubspot: 'hubspot.com', canva: 'canva.com', gmail: 'mail.google.com', 'google-calendar': 'calendar.google.com',
  'google-drive': 'drive.google.com', intercom: 'intercom.com', klaviyo: 'klaviyo.com', ahrefs: 'ahrefs.com', similarweb: 'similarweb.com',
  supermetrics: 'supermetrics.com', bigquery: 'cloud.google.com', clickup: 'clickup.com', dropbox: 'dropbox.com', heptabase: 'heptabase.com',
  granola: 'granola.ai', readwise: 'readwise.io', zoom: 'zoom.us', supabase: 'supabase.com', stripe: 'stripe.com', airtable: 'airtable.com',
  miro: 'miro.com', descript: 'descript.com', capacities: 'capacities.io', superhuman: 'superhuman.com', resend: 'resend.com',
  sentry: 'sentry.io', cloudflare: 'cloudflare.com', paypal: 'paypal.com', shopify: 'shopify.com', zapier: 'zapier.com',
  vidiq: 'vidiq.com', inkline: 'myicor.com', 'claude-docs': 'claude.ai', firecrawl: 'firecrawl.dev', exa: 'exa.ai', perplexity: 'perplexity.ai', 'node-repl': 'nodejs.org', postgres: 'postgresql.org',
};

/** The name as people would say it: a Claude Code plugin's `plugin:vercel:vercel` or `claude_ai_Gmail` becomes `vercel`, `gmail`. */
export function serviceKey(name: string): string {
  const last = name.split(':').pop() ?? name;
  return last.replace(/^claude[._ -]?ai[._ -]*/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** A connector from the person's Claude account (named "claude.ai Notion" by Claude Code). */
export const fromClaudeAccount = (name: string): boolean => /^claude[._ -]?ai[._ ]/i.test(name);

/** The service's own domain: the connector's address, else a known name, else null (no request). */
export function domainFor(name: string, url?: string): string | null {
  if (url) {
    try {
      const host = new URL(url).hostname.replace(/^(www|mcp|api)\./, '');
      if (host && host !== 'localhost' && !/^[\d.]+$/.test(host)) return host;
    } catch {
      // Not an address: fall back to the name.
    }
  }
  const key = serviceKey(name);
  // "Todoist Automations" is Todoist's: the first word, when it is a known name.
  return KNOWN[key] ?? KNOWN[key.split('-')[0] ?? ''] ?? null;
}

/** The names of the connectors Codex has, from its own config (names only; nothing else is read out of it). */
export function codexConnectorNames(toml: string): string[] {
  const names = new Set<string>();
  for (const m of toml.matchAll(/^\s*\[mcp_servers\.(?:"([^"]+)"|([A-Za-z0-9_-]+))\]\s*$/gm)) names.add(m[1] ?? m[2]!);
  return [...names];
}
