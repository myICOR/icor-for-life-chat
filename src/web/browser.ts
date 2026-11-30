/* WHERE A WEB LINK IN A CHAT REPLY OPENS, and what was found on this computer
 * to open it with. Pure, with no Obsidian import, so node:test measures every
 * decision here (test/web.test.mjs). `openers.ts` is the one file that touches
 * Obsidian, the shell and the disk; it hands this file the facts and does what
 * this file decides.
 *
 * Three browsers: the system's own, Obsidian's Web viewer (a core plugin, off
 * until the person turns it on) and Chrome. A choice that cannot be honoured
 * falls back to the system browser and says so in a notice: a link must
 * always open, and never somewhere the person did not choose without being
 * told.
 *
 * WHAT DETECTION CAN SAY, AND WHAT IT CANNOT. For Chrome it looks for the
 * native-messaging manifests of the Chrome extension's helper in the folders
 * Chrome itself reads them from (Chrome's native messaging documentation,
 * checked 2026-11-30). A manifest there shows the helper is installed. It
 * does not show the extension is added to Chrome, enabled or signed in, so
 * the words are "installed" and never "connected". Only the two systems whose
 * folders the documentation names are checked (macOS, Linux). Windows keeps
 * the location in the registry, which this file does not read, and other
 * Chromium browsers are not in the documentation's list for this extension:
 * both answer "not checked", never a guess. */

export type WebBrowser = 'internal' | 'system' | 'chrome';
export const WEB_BROWSERS: readonly WebBrowser[] = ['internal', 'system', 'chrome'];

export function isWebBrowser(value: unknown): value is WebBrowser {
  return typeof value === 'string' && (WEB_BROWSERS as readonly string[]).includes(value);
}

/** The helper's manifests, as the two apps that install it name them. Either one is enough. */
export const CHROME_HELPER_MANIFESTS: readonly string[] = [
  'com.anthropic.claude_browser_extension.json',
  'com.anthropic.claude_code_browser_extension.json',
];

export type Platform = 'darwin' | 'linux' | 'win32' | 'other';

export type HelperState = 'installed' | 'not-found' | 'unknown';
export interface ChromeFinding {
  state: HelperState;
  /** The folder the manifest was found in, when installed. */
  where?: string;
}

export interface BrowserFindings {
  /** The core Web viewer plugin: on, off, or null when Obsidian does not say. */
  webViewer: boolean | null;
  chrome: ChromeFinding;
  platform: Platform;
}

/** The folders Chrome reads native-messaging manifests from, user level first. Null where they are not checked. */
export function chromeHostDirs(platform: Platform, home: string): string[] | null {
  if (platform === 'darwin') {
    return [`${home}/Library/Application Support/Google/Chrome/NativeMessagingHosts`, '/Library/Google/Chrome/NativeMessagingHosts'];
  }
  if (platform === 'linux') {
    return [`${home}/.config/google-chrome/NativeMessagingHosts`, '/etc/opt/chrome/native-messaging-hosts'];
  }
  return null;
}

/** Looks for the helper's manifest. `exists` is the disk, passed in; it may throw and this never does. */
export function detectChromeHelper(platform: Platform, home: string, exists: (path: string) => boolean): ChromeFinding {
  const dirs = home ? chromeHostDirs(platform, home) : null;
  if (!dirs) return { state: 'unknown' };
  try {
    for (const dir of dirs) {
      for (const name of CHROME_HELPER_MANIFESTS) {
        if (exists(`${dir}/${name}`)) return { state: 'installed', where: dir };
      }
    }
  } catch {
    return { state: 'unknown' };
  }
  return { state: 'not-found' };
}

/** Whether the core Web viewer is on, from Obsidian's own internal-plugins object. Null when its shape is not the known one. */
export function webViewerState(internalPlugins: unknown): boolean | null {
  try {
    const ip = internalPlugins as {
      plugins?: Record<string, { enabled?: unknown } | undefined>;
      getPluginById?: (id: string) => { enabled?: unknown } | undefined;
    } | null | undefined;
    const entry = ip?.plugins?.['webviewer'] ?? ip?.getPluginById?.('webviewer');
    return typeof entry?.enabled === 'boolean' ? entry.enabled : null;
  } catch {
    return null;
  }
}

/** True when the text holds a control character (a line break, a tab, a NUL, DEL). */
export function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 32 || c === 127) return true;
  }
  return false;
}

/** A web link and nothing else: http or https, one line, returned in its normal form. Anything else is null. */
export function webUrl(raw: string): string | null {
  const text = raw.trim();
  if (!text || hasControlChar(text) || /\s/.test(text) || text.startsWith('-')) return null;
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** The dropdown offers what can open a link now, plus the stored choice so the picker can always show its own value. */
export function browserOptions(stored: WebBrowser, findings: BrowserFindings | undefined): Record<string, string> {
  const options: Record<string, string> = { system: 'My system browser' };
  if (findings?.webViewer === true || stored === 'internal') options['internal'] = "Obsidian's Web viewer";
  if (findings?.chrome.state === 'installed' || stored === 'chrome') options['chrome'] = 'Chrome';
  return options;
}

/** What was found, as one short note under the setting. */
export function browserNote(findings: BrowserFindings | undefined): string {
  if (!findings) return 'Looking for the Web viewer and the Chrome extension helper.';
  const viewer = findings.webViewer === true
    ? 'Obsidian\'s Web viewer: on.'
    : findings.webViewer === false
      ? 'Obsidian\'s Web viewer: off. Turn it on under Settings, Core plugins, Web viewer, then reopen this tab.'
      : 'Obsidian\'s Web viewer: not checked.';
  const chrome = findings.chrome.state === 'installed'
    ? 'Chrome extension helper: installed. That does not show the extension is added to Chrome or signed in.'
    : findings.chrome.state === 'not-found'
      ? 'Chrome extension helper: not found in Chrome\'s usual folders.'
      : 'Chrome extension helper: not checked on this system.';
  return `${viewer} ${chrome}`;
}

export type Opener = 'internal' | 'system' | 'chrome';
export interface Route {
  opener: Opener;
  /** Said to the person when the choice could not be honoured. */
  notice?: string;
}

/** Which opener a link gets for the stored choice and what was found. System is always the way out. */
export function routeWebLink(choice: WebBrowser, desktop: boolean, findings: BrowserFindings | undefined): Route {
  if (!desktop || choice === 'system') return { opener: 'system' };
  if (choice === 'internal') {
    return findings?.webViewer === true
      ? { opener: 'internal' }
      : { opener: 'system', notice: 'Obsidian\'s Web viewer is off, so the link opened in your browser.' };
  }
  if (findings?.platform !== 'darwin') {
    return { opener: 'system', notice: 'Opening a link in Chrome works on a Mac for now, so it opened in your browser.' };
  }
  return findings.chrome.state === 'installed'
    ? { opener: 'chrome' }
    : { opener: 'system', notice: 'The Chrome extension helper was not found, so the link opened in your browser.' };
}
