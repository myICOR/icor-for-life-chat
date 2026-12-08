/* Tailscale, the optional way to reach the computer away from home.
 *
 * The plugin never runs Tailscale's command line and never changes its
 * settings. It only looks: is there an address of Tailscale's on this
 * computer (100.64.0.0/10), and is the app installed where it usually is.
 * The switch in the settings only decides whether the phone window also
 * answers on that address. Switching it off closes that door at once;
 * Tailscale itself stays as the person set it up, and is removed the way
 * any app is. */

import { addressKind } from './protocol';
import { nodeModules } from '../desktop/node';

export const TAILSCALE_LINKS = {
  appStore: 'https://apps.apple.com/app/tailscale/id1475387142',
  googlePlay: 'https://play.google.com/store/apps/details?id=com.tailscale.ipn',
  windows: 'https://tailscale.com/download/windows',
  linux: 'https://tailscale.com/download/linux',
  download: 'https://tailscale.com/download',
} as const;

export interface TailscaleStatus {
  /** The app or its command line was found where it is usually installed. */
  installed: boolean;
  /** This computer's Tailscale address, when Tailscale is connected. */
  address: string | null;
}

const INSTALL_PATHS: Record<string, string[]> = {
  darwin: ['/Applications/Tailscale.app', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale'],
  win32: ['C:\\Program Files\\Tailscale\\tailscale.exe', 'C:\\Program Files (x86)\\Tailscale\\tailscale.exe'],
  linux: ['/usr/bin/tailscale', '/usr/sbin/tailscale', '/usr/local/bin/tailscale'],
};

/** The Tailscale address among these, if any. Pure, so it can be tested. */
export function tailscaleAddress(addresses: readonly string[]): string | null {
  return addresses.find((a) => addressKind(a) === 'tailscale') ?? null;
}

/** What this computer shows of Tailscale right now. Desktop only. */
export function tailscaleStatus(addresses: readonly string[]): TailscaleStatus {
  const address = tailscaleAddress(addresses);
  let installed = address !== null;
  if (!installed) {
    try {
      const { existsSync } = nodeModules().fs;
      installed = (INSTALL_PATHS[process.platform] ?? []).some((p) => existsSync(p));
    } catch {
      installed = false;
    }
  }
  return { installed, address };
}

/** The download link for this computer's system. */
export function desktopDownloadLink(platform: string): string {
  if (platform === 'darwin') return TAILSCALE_LINKS.appStore;
  if (platform === 'win32') return TAILSCALE_LINKS.windows;
  if (platform === 'linux') return TAILSCALE_LINKS.linux;
  return TAILSCALE_LINKS.download;
}
