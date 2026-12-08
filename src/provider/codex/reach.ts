/* WHAT A CODEX CHAT MAY REACH BEYOND THE VAULT (1.8.0-test.15, ICOR-35 and ICOR-7), as `codex app-server` launch
 * arguments. Each chat owns its own app-server process, so these hold for that chat only and never touch the
 * person's own Codex config. Pure, so the tests read it.
 *
 * Measured on codex-cli 0.167.2 (a test Mac, 4 Dec 2026):
 *  - THE STEP LIST. Codex's plan tool (update_plan, drawn as the chat's step card) is behind `tools.update_plan`,
 *    a table with `enabled`; `-c tools.update_plan={enabled=true}` is accepted (`--strict-config`), a plain `true`
 *    is refused.
 *  - ITS OWN BROWSER. The Browser and Chrome plugins (openai-bundled) run through `node_repl`, which ships inside the
 *    ChatGPT desktop app; without it they fail to start. They are switched off in a Holista chat either way: the
 *    plugin's own browser (src/browser/guardedBrowser.ts) is the one that asks first and hides secrets.
 *  - COMPUTER USE. The Computer Use plugin's server ("Codex Computer Use.app", installed with the Codex app) offers
 *    ten tools (list_apps, get_app_state, click, type_text, set_value, press_key, scroll, drag, select_text,
 *    perform_secondary_action) once it is started by its absolute path; the person's config names it by a path
 *    relative to their Codex folder, which a chat in the vault cannot start. Off unless the person turns it on in
 *    the plugin; on, every one of its tools asks first (`default_tools_approval_mode = "prompt"`).
 *  - A server named in `mcp_servers` without a command makes the whole config invalid ("invalid transport"), so a
 *    server is only switched off by name when the person's own config defines it. */

/** Codex's own browser and computer plugins, by the names `codex plugin list` shows. */
const OWN_BROWSER_PLUGINS = ['browser@openai-bundled', 'chrome@openai-bundled'];
const OWN_COMPUTER_PLUGINS = ['computer-use@openai-bundled', 'unified-computer-use@openai-bundled'];

/** Where Codex keeps its Computer Use app's MCP client, under the Codex folder (CODEX_HOME, else ~/.codex). */
export function codexComputerUseClient(codexHome: string): string {
  return `${codexHome.replace(/\/+$/, '')}/computer-use/Codex Computer Use.app/Contents/SharedSupport/SkyComputerUseClient.app/Contents/MacOS/SkyComputerUseClient`;
}

export interface CodexReach {
  /** The person turned on computer use in the plugin (off by default). */
  computerUse: boolean;
  /** Codex's Computer Use client, when it is installed; null when not found. */
  computerUseClient: string | null;
  /** The servers the person's own Codex config defines (names only). */
  configServers: readonly string[];
}

const toml = (v: string): string => JSON.stringify(v);

/** The extra arguments after `codex app-server` for one chat. */
export function codexReachArgs(reach: CodexReach): string[] {
  const args: string[] = ['-c', 'tools.update_plan={enabled=true}'];
  // Codex's own browser: off in every Holista chat (see above).
  args.push('--disable', 'browser_use', '--disable', 'browser_use_external', '--disable', 'in_app_browser');
  for (const p of OWN_BROWSER_PLUGINS) args.push('-c', `plugins.${toml(p)}.enabled=false`);
  if (reach.configServers.includes('node_repl')) args.push('-c', 'mcp_servers.node_repl.enabled=false');
  const computer = reach.computerUse && reach.computerUseClient !== null;
  if (!computer) {
    args.push('--disable', 'computer_use');
    for (const p of OWN_COMPUTER_PLUGINS) args.push('-c', `plugins.${toml(p)}.enabled=false`);
    if (reach.configServers.includes('computer-use')) args.push('-c', 'mcp_servers.computer-use.enabled=false');
    return args;
  }
  const client = reach.computerUseClient!;
  const dir = client.replace(/\/[^/]+$/, '');
  args.push(
    '-c', `mcp_servers.computer-use.command=${toml(client)}`,
    '-c', 'mcp_servers.computer-use.args=["mcp"]',
    '-c', `mcp_servers.computer-use.cwd=${toml(dir)}`,
    '-c', 'mcp_servers.computer-use.enabled=true',
    '-c', 'mcp_servers.computer-use.default_tools_approval_mode="prompt"',
  );
  return args;
}

/** What each app can do beyond the vault, said plainly for the settings (feedback: "works best with Claude"). */
export const REACH_BY_PROVIDER = {
  browser: 'Claude Code: Claude in Chrome, in your own Chrome. Codex: a separate Chrome window with an empty profile (Playwright), started by the plugin. Your own API key: no browser.',
  computer: 'Codex: its Computer Use app, if the Codex app installed it (Mac). Claude Code: not offered to apps like this one. Your own API key: none.',
} as const;
