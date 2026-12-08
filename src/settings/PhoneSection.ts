/* The phone's settings (1.1.0), on the ICOR kit's settings page since 1.7.0: see the class below. */

import { Modal, Notice, Platform, Setting } from 'obsidian';
import qrcode from 'qrcode-generator';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME } from '../constants';
import type IcorChatPlugin from '../main';
import { PAIRING_TTL_MS } from '../phone/protocol';
import { TAILSCALE_LINKS, desktopDownloadLink } from '../phone/tailscale';
import { confirmInPlace, group, link, numberField, setRow, toggleRow } from '../icor-kit';
import { COPY } from './copy';

function when(ms: number | null): string {
  if (ms === null) return 'not yet';
  const mins = Math.round((Date.now() - ms) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

function el<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  return parent.createEl(tag, { cls, ...(text !== undefined ? { text } : {}) });
}

/* THE PHONE (1.1.0; on the ICOR kit's settings page since 1.7.0). On a computer: the switch that lets a paired phone
 * reach this computer, pairing with a code, the paired phones with Revoke, and Tailscale as the optional way in
 * from away from home ("Away from home", its own group), with where to get it and how to switch it off again. On a
 * phone: the computer it is paired with, a test, and Unpair. The port is in Advanced. */
export class PhoneSettingsSection {
  private off: (() => void) | null = null;
  /** The phone's last connection test, in full: what answered, or why each way in failed. */
  private lastTest: { ok: boolean; text: string } | null = null;
  private testing = false;
  private rows: HTMLElement | null = null;
  private away: HTMLElement | null = null;

  constructor(private readonly plugin: IcorChatPlugin) {}

  discard(): void {
    this.off?.();
    this.off = null;
  }

  /** Draws the phone rows into `body` (the "Phone" group's card) and "Away from home" into `after`. */
  render(body: HTMLElement, after: HTMLElement): void {
    this.rows = el(body, 'div', 'aic-set-sub');
    this.away = after;
    this.paint();
  }

  private paint(): void {
    const rows = this.rows, away = this.away;
    if (!rows || !away || !rows.isConnected) return;
    this.discard();
    rows.empty();
    away.empty();
    if (Platform.isDesktopApp) this.renderComputer(rows, away);
    else this.renderPhone(rows);
  }

  /* ------------------------------------------------------------ computer */

  private renderComputer(rows: HTMLElement, away: HTMLElement): void {
    const host = this.plugin.phoneHost;
    if (!host) return;
    this.off = host.onChange(() => this.paint());
    const s = host.settings;

    const status = !s.on ? 'Off' : host.running ? 'On' : host.error ? `Not running: ${host.error}` : 'Starting…';
    toggleRow<Setting>(rows, {
      ...COPY.phoneReach,
      sub: s.on ? `${status}. Works while this computer is on and Obsidian is open.` : COPY.phoneReach.sub,
      info: 'Your phone becomes a window onto your bots here: this computer does the work, on your own plan. Messages are encrypted end to end; nothing goes through a server of ours. Your login never leaves this computer.',
      value: s.on,
      onChange: async (v) => { await host.setOn(v); this.paint(); },
    });
    if (!s.on) return;

    setRow<Setting>(rows, COPY.phonePair).addButton((b) => {
      b.setButtonText('Show the code');
      b.buttonEl.addClass('ik-btn');
      b.onClick(() => new PairModal(this.plugin).open());
    });

    for (const d of host.pairedPhones()) {
      const row = setRow<Setting>(rows, { name: d.name || 'Phone', sub: `Paired. Last seen ${when(d.lastSeen)}.` });
      row.addButton((b) => {
        b.setButtonText('Revoke');
        b.buttonEl.addClass('ik-btn', 'ik-btn--ghost', 'ik-btn--sm');
        confirmInPlace(b.buttonEl, {
          ask: `${d.name || 'This phone'} can no longer reach this computer.`,
          confirm: 'Revoke',
          run: () => {
            host.revoke(d.id);
            new Notice(`${d.name || 'The phone'} can no longer reach this computer.`);
            this.paint();
          },
        });
      });
    }

    this.renderTailscale(away);
  }

  private renderTailscale(away: HTMLElement): void {
    const host = this.plugin.phoneHost;
    if (!host) return;
    const ts = host.tailscale();
    const s = host.settings;
    const g = group(away, {
      name: 'Away from home',
      lede: 'At home your phone uses your Wi-Fi. Away, it needs Tailscale.',
      info: 'Tailscale is a free app that links your own devices privately. It only connects your phone to your computer; the rest of your internet stays as it is.',
    });

    if (!ts.installed) {
      const steps = el(g.body, 'ol', 'ik-set-steps aic-set-steps');
      const one = el(steps, 'li', 'ik-set-steps__step', 'Install Tailscale on this computer: ');
      link(one, { text: process.platform === 'darwin' ? 'Mac App Store' : 'Download', href: desktopDownloadLink(process.platform) });
      one.appendText(', then sign in.');
      const two = el(steps, 'li', 'ik-set-steps__step', 'Install it on your phone: ');
      link(two, { text: 'App Store', href: TAILSCALE_LINKS.appStore });
      two.appendText(' or ');
      link(two, { text: 'Google Play', href: TAILSCALE_LINKS.googlePlay });
      two.appendText('. Sign in with the same account and allow the VPN when asked.');
      el(steps, 'li', 'ik-set-steps__step', 'Come back here: the switch for Tailscale appears.');
      return;
    }

    if (!ts.address) {
      setRow<Setting>(g.body, { name: 'Tailscale isn\'t connected', sub: 'Open Tailscale on this computer and connect, then come back.' });
      return;
    }

    toggleRow<Setting>(g.body, {
      ...COPY.tailscale,
      sub: s.tailscale ? `On, at ${ts.address}. Off stops it at once.` : COPY.tailscale.sub,
      info: 'Open ICOR Agents on your phone once at home so it learns this way in. Keep Tailscale connected on the phone. To remove it, switch this off, then quit or uninstall Tailscale; Holista changes nothing in Tailscale.',
      value: s.tailscale,
      onChange: (v) => { host.setTailscale(v); this.paint(); },
    });
  }

  /** The port, in Advanced (a computer only). */
  renderAdvanced(into: HTMLElement): void {
    const host = this.plugin.phoneHost;
    if (!Platform.isDesktopApp || !host) return;
    const g = group(into, { name: 'Phone' });
    numberField(setRow<Setting>(g.body, COPY.port), {
      value: host.settings.port, min: 1024, max: 65535, label: COPY.port.name,
      onChange: async (port) => {
        if (Number.isInteger(port) && port !== host.settings.port) await host.setPort(port);
      },
    });
  }

  /* --------------------------------------------------------------- phone */

  private renderPhone(rows: HTMLElement): void {
    const client = this.plugin.phoneClient;
    if (!client) return;
    const host = client.host();
    if (!host) {
      setRow<Setting>(rows, {
        name: 'Pair with your computer',
        sub: 'Your computer does the work; this phone shows the chat, live.',
        info: 'On your computer: open the ICOR Agents settings, turn on "Let my phone reach this computer", press Show the code and point this phone\'s camera at it. Open the link in Obsidian.',
      });
      return;
    }
    const runTest = async (): Promise<void> => {
      this.testing = true;
      this.paint();
      try {
        const hello = await client.hello();
        this.lastTest = { ok: true, text: `${hello.name} answered ${client.via === 'tailscale' ? 'through Tailscale' : 'on your home network'}.` };
      } catch (error) {
        this.lastTest = { ok: false, text: error instanceof Error ? error.message : String(error) };
      }
      this.testing = false;
      this.paint();
    };
    // Right after pairing, or when the settings open, the connection is tried once on its own.
    if (!this.lastTest && !this.testing) rows.win.setTimeout(() => void runTest(), 0);
    const state = this.testing ? 'Testing the connection…'
      : this.lastTest ? this.lastTest.text
        : client.state === 'live' ? `Connected ${client.via === 'tailscale' ? 'through Tailscale' : 'on your home network'}.`
          : client.state === 'unreachable' ? 'Not reachable right now.' : 'Not checked yet.';
    const ways = host.routes.map((r) => (r.kind === 'tailscale' ? 'Tailscale' : 'home network')).filter((v, i, a) => a.indexOf(v) === i);
    const tips = this.lastTest && !this.lastTest.ok
      ? 'Check: ICOR Agents and "Let my phone reach this computer" are on there; Obsidian may use the local network (iPhone: Settings, Privacy & Security); both on one Wi-Fi, or Tailscale on both.'
      : `Ways in: ${ways.join(' and ')}.${ways.includes('Tailscale') ? '' : ' Away from home, this phone needs Tailscale: switch it on in the computer\'s settings.'}`;
    const row = setRow<Setting>(rows, { name: `Paired with ${host.name}`, sub: state, info: tips });
    row.descEl.toggleClass('is-bad', !!this.lastTest && !this.lastTest.ok);
    row.addButton((b) => {
      b.setButtonText('Test');
      b.buttonEl.addClass('ik-btn', 'ik-btn--ghost', 'ik-btn--sm');
      b.setDisabled(this.testing);
      b.onClick(() => void runTest());
    });
    row.addButton((b) => {
      b.setButtonText('Unpair');
      b.buttonEl.addClass('ik-btn', 'ik-btn--ghost', 'ik-btn--sm');
      confirmInPlace(b.buttonEl, {
        ask: `Unpair from ${host.name}?`,
        confirm: 'Unpair',
        run: () => {
          client.unpair();
          this.plugin.phoneLinkChanged();
          new Notice(`Unpaired from ${host.name}. Revoke this phone in the computer's settings too.`);
          this.paint();
        },
      });
    });
  }
}

/** The pairing code: a QR code with a one-time link, good for ten minutes. */
class PairModal extends Modal {
  constructor(private readonly plugin: IcorChatPlugin) {
    super(plugin.app);
  }

  override onOpen(): void {
    const host = this.plugin.phoneHost;
    this.modalEl.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    this.modalEl.addClass('aic-modal', 'aic-pair-modal');
    this.titleEl.setText('Pair your phone');
    if (!host) return;
    const { offer, link } = host.newPairing();
    const el = this.contentEl;
    if (!offer.routes.length) {
      el.createDiv({ cls: 'aic-settings-note', text: 'This computer is not on a home network or Tailscale right now, so a phone could not reach it. Connect to Wi-Fi and try again.' });
      return;
    }
    const steps = el.createEl('ol', { cls: 'aic-phone-steps' });
    steps.createEl('li', { text: 'Make sure this vault is on your phone (synced) with ICOR Agents turned on there.' });
    steps.createEl('li', { text: 'Point your phone\'s camera at the code and open the link in Obsidian.' });
    steps.createEl('li', { text: 'When your phone asks to find devices on your local network, allow it.' });
    drawQr(el.createDiv({ cls: 'aic-pair-qr' }), link);
    el.createDiv({
      cls: 'aic-settings-note',
      text: `The code works once, for ${Math.round(PAIRING_TTL_MS / 60_000)} minutes. Whoever scans it can use your bots, so show it only to your own phone.`,
    });
    new Setting(el).addButton((b) => b.setButtonText('Copy the link instead').onClick(async () => {
      await navigator.clipboard.writeText(link);
      new Notice('Copied. Open it on your phone, for example from a note to yourself.');
    }));
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}

/** Draw a QR code as one SVG path, no markup strings. */
function drawQr(parent: HTMLElement, text: string): void {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const margin = 4;
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
    }
  }
  const size = n + margin * 2;
  const svg = parent.createSvg('svg', { attr: { viewBox: `0 0 ${size} ${size}`, width: '260', height: '260', 'shape-rendering': 'crispEdges', role: 'img', 'aria-label': 'Pairing code' } });
  svg.createSvg('rect', { attr: { width: String(size), height: String(size), fill: '#ffffff' } });
  svg.createSvg('path', { attr: { d, fill: '#000000' } });
}
