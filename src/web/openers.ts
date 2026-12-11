/* THE ONE FILE THAT OPENS A LINK OR A PAGE for real: Obsidian's Web viewer, the
 * system's browser, Chrome, and the shell's own `openPath` for a vault page
 * when no view in Obsidian shows .html. `browser.ts` and `artifact.ts` decide
 * (pure, measured headless); this file only carries the decision out.
 *
 * `node:fs` and `node:os` come from desktop/node.ts inside the function that
 * runs, on the desktop only, never as a top-of-file import: `manifest.json`
 * declares `isDesktopOnly: false`, so this file is evaluated on Obsidian
 * mobile too, which has no Node runtime (test/mobile-load.test.mjs, the same
 * shape as remoteControl/adapters.ts). The Chrome link goes through that file's
 * `nodeSpawnPort`, so there is one place that starts a process. */

import { Notice, Platform } from 'obsidian';
import type { App } from 'obsidian';
import { nodeSpawnPort } from '../remoteControl/adapters';
import { nodeModules } from '../desktop/node';
import { detectChromeHelper, routeWebLink, webUrl, webViewerState } from './browser';
import type { BrowserFindings, Platform as OsName, WebBrowser } from './browser';

interface ElectronShell {
  openExternal?: (url: string) => Promise<void>;
  openPath?: (path: string) => Promise<string>;
}

function electronShell(): ElectronShell | null {
  const req = (window as unknown as { require?: (m: string) => { shell?: ElectronShell } }).require;
  return req?.('electron')?.shell ?? null;
}

function osName(): OsName {
  if (Platform.isMacOS) return 'darwin';
  if (Platform.isLinux) return 'linux';
  if (Platform.isWin) return 'win32';
  return 'other';
}

/** What this computer and this Obsidian say, for the settings note and for routing. Never throws. */
export function browserFindings(app: App): BrowserFindings {
  const platform = osName();
  const webViewer = webViewerState((app as unknown as { internalPlugins?: unknown }).internalPlugins);
  if (!Platform.isDesktopApp) return { webViewer, chrome: { state: 'unknown' }, platform };
  try {
    const { fs: { existsSync }, os: { homedir } } = nodeModules();
    return { webViewer, chrome: detectChromeHelper(platform, homedir(), (p) => existsSync(p)), platform };
  } catch {
    return { webViewer, chrome: { state: 'unknown' }, platform };
  }
}

/** The system's own browser. `shell.openExternal` rather than `window.open`: with the Web viewer on, Obsidian sends a `window.open` link to the Web viewer. */
export function openInSystemBrowser(url: string): void {
  const shell = Platform.isDesktopApp ? electronShell() : null;
  if (shell?.openExternal) void shell.openExternal(url).catch(() => window.open(url, '_blank'));
  else window.open(url, '_blank');
}

/** Opens a web link where the person chose, falling back to the system browser and saying so. */
export async function openWebLink(app: App, raw: string, choice: WebBrowser): Promise<void> {
  const url = webUrl(raw);
  if (!url) {
    new Notice('Only web links (http or https) open from the chat.');
    return;
  }
  const route = routeWebLink(choice, Platform.isDesktopApp, browserFindings(app));
  if (route.notice) new Notice(route.notice);
  if (route.opener === 'internal') {
    try {
      // The Web viewer's own view type: internal to Obsidian, not public API, so a refusal falls back.
      await app.workspace.getLeaf('tab').setViewState({ type: 'webviewer', state: { url, navigate: true }, active: true });
      return;
    } catch {
      new Notice('The web viewer could not open it, so the link opened in your browser.');
    }
  } else if (route.opener === 'chrome') {
    nodeSpawnPort.spawnDetached('open', ['-a', 'Google Chrome', url], {
      onError: () => {
        new Notice('Chrome could not open it, so the link opened in your browser.');
        openInSystemBrowser(url);
      },
    });
    return;
  }
  openInSystemBrowser(url);
}

/**
 * Opens a page of the vault in the system browser, by its absolute path: the fallback when no view in Obsidian
 * shows .html (2.0.10; src/obsidian/bridge.ts openPage). Desktop only. True when the shell took it.
 */
export async function openPageInBrowser(absolutePath: string): Promise<boolean> {
  const shell = Platform.isDesktopApp ? electronShell() : null;
  if (!shell?.openPath) return false;
  const problem = await shell.openPath(absolutePath);
  if (problem) new Notice(`Could not open the page: ${problem}`);
  return !problem;
}
