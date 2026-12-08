/* THE MAC KEYCHAIN FOR A CONNECTOR'S KEY (1.8.0-test.13, ICOR-34, feedback: "could we update the connector approach so
 * i can pick if the keys get stored in the obsidian keychain or mac keychain or both from the settings?").
 *
 * A connector's key can be kept in Obsidian's keychain (the default), in the Mac Keychain, or in both. In the Mac
 * Keychain it is a generic password named "ICOR Holista AI · <Connector>", so a script running as the person reads it
 * with `security find-generic-password -s "ICOR Holista AI · <Connector>" -w` without asking again: that is the point,
 * and also the trade-off the box states.
 *
 * Everything goes through macOS's own `security` tool. The key is written through `security -i` on its standard
 * input, never as an argument, so it never shows in the list of running processes. Nothing here hands a key to a view
 * or a bot: the store reads it only to give it to Claude Code. */

import { nodeModules } from '../desktop/node';

/** The account every item is filed under, beside the service name the person and scripts see. */
export const MAC_KEYCHAIN_ACCOUNT = 'icor-holista-ai';

/** The start of every item's service name. A stored identifier, not a label: it keeps the plugin's name from before
 *  1.8.0-test.37 (ICOR Holista AI, now ICOR Agents), so the keys already kept, and the scripts that read them, still
 *  find them. Never rename it. */
export const MAC_KEYCHAIN_SERVICE_PREFIX = 'ICOR Holista AI';

/** The comment on every item, kept as it was so an item written now matches one written before. */
export const MAC_KEYCHAIN_COMMENT = 'Kept by ICOR Holista AI for a connector';

/** The Mac Keychain item's name for a connector: what a script asks for. */
export function macKeychainName(connector: string): string {
  return `${MAC_KEYCHAIN_SERVICE_PREFIX} · ${connector.trim()}`;
}

/** The command a script runs to read the key (named, never the key itself). */
export function macKeychainReadCommand(connector: string): string {
  return `security find-generic-password -s "${macKeychainName(connector)}" -w`;
}

/** One argument for `security -i`, which splits its lines on spaces and takes "…" with \" and \\ inside. */
export function securityQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, '')}"`;
}

/** The line `security -i` reads to add (or update, -U) a connector's key. */
export function addLine(connector: string, key: string): string {
  const name = securityQuote(macKeychainName(connector));
  return `add-generic-password -U -a ${securityQuote(MAC_KEYCHAIN_ACCOUNT)} -s ${name} -l ${name} -j ${securityQuote(MAC_KEYCHAIN_COMMENT)} -w ${securityQuote(key.trim())}\n`;
}

export interface SecurityResult { code: number; stdout: string; stderr: string }
/** Runs /usr/bin/security with arguments and, optionally, a standard input. */
export type SecurityRunner = (args: string[], stdin?: string) => Promise<SecurityResult>;

export class MacKeychain {
  constructor(private readonly run: SecurityRunner | null) {}

  /** Whether this computer has a Mac Keychain to keep keys in. */
  get available(): boolean {
    return this.run !== null;
  }

  /** The key kept for a connector, or null when there is none (or no Mac Keychain). */
  async get(connector: string): Promise<string | null> {
    if (!this.run) return null;
    try {
      const r = await this.run(['find-generic-password', '-a', MAC_KEYCHAIN_ACCOUNT, '-s', macKeychainName(connector), '-w']);
      const key = r.code === 0 ? r.stdout.replace(/\r?\n$/, '').trim() : '';
      return key || null;
    } catch {
      return null;
    }
  }

  /** Keep a key for a connector (replacing one kept before). A problem in words, or null. */
  async set(connector: string, key: string): Promise<string | null> {
    if (!this.run) return 'The Mac Keychain is only on a Mac.';
    if (!key.trim()) return 'There is no key to keep.';
    try {
      const r = await this.run(['-i'], addLine(connector, key));
      if (r.code !== 0 || /error|could not/i.test(r.stderr)) return `The Mac Keychain did not take the key: ${(r.stderr || `code ${r.code}`).trim()}`;
      return null;
    } catch (error) {
      return `The Mac Keychain did not take the key: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  /** Remove a connector's key; nothing kept is fine. */
  async remove(connector: string): Promise<void> {
    if (!this.run) return;
    try {
      await this.run(['delete-generic-password', '-a', MAC_KEYCHAIN_ACCOUNT, '-s', macKeychainName(connector)]);
    } catch {
      // Gone already, or no keychain: nothing to remove.
    }
  }
}

/** The runner on a Mac desktop: /usr/bin/security, loaded only when asked (never on a phone). */
export function nodeSecurityRunner(isMac: boolean, isDesktop: boolean): SecurityRunner | null {
  if (!isMac || !isDesktop) return null;
  return (args, stdin) => new Promise<SecurityResult>((resolve, reject) => {
    const { spawn } = nodeModules().childProcess;
    const child = spawn('/usr/bin/security', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: { toString(enc: string): string }) => (stdout += d.toString('utf8')));
    child.stderr.on('data', (d: { toString(enc: string): string }) => (stderr += d.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
    if (stdin !== undefined) child.stdin.write(stdin);
    child.stdin.end();
  });
}
