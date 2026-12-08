/* WHICH APP A TOOL COMES FROM (1.8.0-test.7, feedback: "Asana · Get task" instead
 * of "Used Claude ai asana (get task)").
 *
 * A connector's tool reaches the plugin as `mcp__<server>__<tool>`, with the
 * server named the way Claude Code names it: `claude_ai_Asana` for a connector
 * of the person's Claude account, `plugin_vercel_vercel` for a Claude Code
 * plugin's, `Todoist` for one they added. This turns that into the app as people
 * say it, the tool in words, and the key the bundled logos are filed under.
 * Pure: no DOM, no network. */

export interface McpToolParts {
  /** The server as the CLI names it: `claude_ai_Asana`. */
  server: string;
  /** The app as people say it: `Asana`, `Todoist Automations`, `Google Calendar`. */
  app: string;
  /** The key a bundled logo is filed under: `asana`, `todoist`, `google`. */
  logoKey: string;
  /** The tool in words, first letter up: `Get task`. */
  tool: string;
  /** The plugin's own Obsidian tools: not an app the person connected. */
  builtIn: boolean;
}

/* Names whose casing words alone get wrong. */
const CASING: Record<string, string> = {
  clickup: 'ClickUp', github: 'GitHub', gitlab: 'GitLab', elevenlabs: 'ElevenLabs', hubspot: 'HubSpot',
  wisprflow: 'Wispr Flow', openrouter: 'OpenRouter', bigquery: 'BigQuery', vidiq: 'vidIQ', youtube: 'YouTube',
  gmail: 'Gmail', inkline: 'INKLINE', paypal: 'PayPal', 'claude in chrome': 'Claude in Chrome', 'computer use': 'Computer use', 'google calendar': 'Google Calendar', 'google drive': 'Google Drive',
};

/* Apps whose logo is another app's: Gmail and Google Calendar wear Google's. */
const LOGO_OF: Record<string, string> = {
  gmail: 'google', 'google-calendar': 'google', 'google-drive': 'google', 'google-docs': 'google', 'google-sheets': 'google',
  'todoist-automations': 'todoist', 'todoist-comms': 'todoist',
  // Claude in Chrome wears Chrome's mark (1.8.0-test.15, ICOR-15), not a "C".
  'claude-in-chrome': 'chrome', 'claude-for-chrome': 'chrome',
};

/** The server part of a connector name, without "claude.ai" or a Claude Code plugin's prefix. */
export function bareServer(server: string): string {
  return server
    .replace(/^claude[._ -]?ai[._ -]+/i, '')
    .replace(/^plugin[_:]([^_:]+)[_:]/i, '')
    .trim();
}

function words(id: string): string {
  return id.replace(/[-_.]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim();
}

/** The app as people say it: `claude_ai_Todoist_Automations` → `Todoist Automations`. */
export function appName(server: string): string {
  // Not split at capitals: "ClickUp" and "GitHub" are one word each.
  const said = bareServer(server).replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim();
  const known = CASING[said.toLowerCase()];
  if (known) return known;
  return said
    .split(' ')
    .map((w) => CASING[w.toLowerCase()] ?? (w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}

/** The key a logo is filed under: lower-case, hyphened, and the family's when the app is one of a family. */
export function logoKeyFor(server: string): string {
  const key = bareServer(server).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (LOGO_OF[key]) return LOGO_OF[key];
  if (key.startsWith('google-')) return 'google';
  return key;
}

/** `mcp__claude_ai_Asana__get_task` → Asana, Get task. Null for a tool that is not a connector's. */
export function mcpToolParts(name: string): McpToolParts | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  if (!m) return null;
  const server = m[1]!;
  const app = appName(server);
  const logoKey = logoKeyFor(server);
  // "notion-search" for Notion, "clickup_get_task" for ClickUp: the app's name is not part of what the tool does.
  let tool = words(m[2]!).toLowerCase();
  const first = logoKey.split('-')[0] ?? '';
  for (const prefix of [app.toLowerCase(), first]) {
    if (prefix && tool.startsWith(`${prefix} `)) {
      tool = tool.slice(prefix.length + 1);
      break;
    }
  }
  tool = tool.charAt(0).toUpperCase() + tool.slice(1);
  return { server, app, logoKey, tool, builtIn: server === 'obsidian' };
}

/** The row's words for a connector's tool: `Asana · Get task`. Null when it is not one. */
export function connectorToolLabel(name: string): string | null {
  const p = mcpToolParts(name);
  if (!p || p.builtIn) return null;
  return `${p.app} · ${p.tool}`;
}
