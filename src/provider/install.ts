/* Offering a runtime's install to the member, without installing anything.
 *
 * Obsidian's directory policy forbids a plugin installing its own
 * dependencies, and the vault's own rule is that a runtime is started by the
 * user, never by an agent. So the plugin hands the vendor's one-line install
 * to the member and stops: into a terminal pane when the ICOR for Life
 * Terminal plugin is here, otherwise onto the clipboard, and the vendor's
 * page opens either way. The member presses Enter; `Check again` then reruns
 * detection.
 *
 * ICOR Terminal is reached through its public api only (1.4.2):
 * `api.newTerminal({text, cwd})` opens a shell pane, waits for the prompt and
 * types the line the way a paste does, never with an Enter. So the member
 * reads the exact command sitting after their prompt and presses Enter
 * themselves. Without that api (an older Terminal, or none), the line rides
 * the clipboard with a Notice saying so. */

import { Notice } from 'obsidian';
import type { App } from 'obsidian';
import type { Provider } from './types';

const TERMINAL_PLUGIN_ID = 'icor-for-life-terminal';

/* ICOR TERMINAL, THROUGH ITS PUBLIC API ONLY (1.4.2, the suite's
 * consolidation): `app.plugins.plugins["icor-for-life-terminal"].api.newTerminal({text, cwd})`
 * opens a terminal pane with the line typed after the prompt, never with an
 * Enter. Without it (no Terminal, or one from before its api), the line goes
 * on the clipboard. No private method and no command id of Terminal's is used. */
interface TerminalApi {
  newTerminal?: (opts: { text?: string; cwd?: string }) => unknown;
}

function terminalApi(app: App): TerminalApi | null {
  const plugins = (app as unknown as { plugins?: { plugins?: Record<string, unknown> } }).plugins?.plugins;
  const api = (plugins?.[TERMINAL_PLUGIN_ID] as { api?: unknown } | undefined)?.api;
  return api && typeof api === 'object' && typeof (api as TerminalApi).newTerminal === 'function' ? api : null;
}

/** True when ICOR Terminal can open a pane with a line typed in it. */
export function terminalPluginPresent(app: App): boolean {
  return terminalApi(app) !== null;
}

export type InstallRoute = 'typed' | 'clipboard';

/**
 * Put the install line where the member can run it. Returns the route taken,
 * so the caller's words match what happened: `typed` when the line sits after
 * the prompt of a new terminal pane, `terminal` when a pane opened and the line
 * is on the clipboard, `clipboard` when there is no terminal plugin at all.
 */
export async function offerInstall(app: App, provider: Provider, cwd?: string): Promise<InstallRoute> {
  const { command, page } = provider.installation;
  return offerLine(app, command, cwd, {
    typed: `${provider.displayName}: the install command is typed into the terminal pane. Read it, then press Enter.`,
    clipboard: `${provider.displayName}: install command copied. Paste it into a terminal and press Enter.`,
    uncopied: `${provider.displayName}: run this in a terminal: ${command}`,
  }, page);
}

/**
 * Put `claude` in front of the member to sign in (1.3.0, the first-run
 * setup). Claude Code's own first run asks for the account and opens the
 * browser; the plugin never sees the sign-in.
 */
export async function offerSignIn(app: App, cwd?: string): Promise<InstallRoute> {
  return offerLine(app, 'claude', cwd, {
    typed: 'Claude Code: "claude" is typed into the terminal pane. Click into it, press Enter, and sign in with your Claude account in the browser.',
    clipboard: '"claude" is copied. Open a terminal, paste it, press Enter, and sign in with your Claude account in the browser.',
    uncopied: 'Open a terminal, type claude, press Enter, and sign in with your Claude account in the browser.',
  }, null);
}

/**
 * Put `claude` in front of the member to sign a connector in, or try it again (1.7.0): Claude Code's own /mcp does
 * it, and the plugin never sees the sign-in.
 */
export async function offerConnectorSignIn(app: App, name: string, cwd?: string): Promise<InstallRoute> {
  return offerLine(app, 'claude', cwd, {
    typed: `"claude" is typed into the terminal pane. Press Enter, type /mcp, pick ${name} and sign in or reconnect.`,
    clipboard: `"claude" is copied. Paste it into a terminal, press Enter, type /mcp, pick ${name} and sign in or reconnect.`,
    uncopied: `Open a terminal, type claude, press Enter, then type /mcp, pick ${name} and sign in or reconnect.`,
  }, null);
}

interface LineWords {
  typed: string;
  clipboard: string;
  uncopied: string;
}

/** One line for the member to run: typed into a terminal pane when ICOR Terminal can, else on the clipboard; a page opens beside it when given. */
async function offerLine(app: App, command: string, cwd: string | undefined, words: LineWords, page: string | null): Promise<InstallRoute> {
  let copied = false;
  try {
    await navigator.clipboard.writeText(command);
    copied = true;
  } catch {
    copied = false;
  }
  const api = terminalApi(app);
  if (api?.newTerminal) {
    let typed = false;
    try {
      typed = (await api.newTerminal({ text: command, cwd })) !== false;
    } catch {
      typed = false;
    }
    if (typed) {
      new Notice(words.typed, 12000);
      if (page) window.open(page, '_blank');
      return 'typed';
    }
  }
  new Notice(copied ? words.clipboard : words.uncopied, 12000);
  if (page) window.open(page, '_blank');
  return 'clipboard';
}
