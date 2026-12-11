/* CONNECT AN APP (1.8.0-test.7, feedback: "connect an MCP server for a third-party
 * tool by clicking and signing in, as Claude Desktop does").
 *
 * A short list of apps whose MCP server lets a program sign in on its own
 * (OAuth with dynamic client registration, checked against each server on
 * 3 Dec 2026), the apps that do not yet (said plainly, with what works instead),
 * and a field for any server's address. Signing in opens the browser; the
 * sign-in comes back to this computer, the tokens go into Obsidian's keychain,
 * and every chat gets the app. What each AI app can use is said under the list.
 *
 * 2.0.2: an app that lets only registered apps sign in (Slack, Asana, GitHub)
 * is one short step more, not a dead end: the "Needs an app of your own" card
 * (registerAppCard.ts) takes the person's own app and signs in with it. */

import { Modal, setIcon } from 'obsidian';
import type { App } from 'obsidian';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME } from '../constants';
import { paintAppLogo } from './appLogo';
import { renderRegisterAppCard } from './registerAppCard';
import type { ClientInfo, RegisteredAppNeed } from '../connectors/oauth';

export interface KnownApp {
  name: string;
  /** The key a bundled logo is filed under. */
  logoKey: string;
  url: string;
  /** Can be connected by signing in here: on its own (dynamic client registration), or with an app of the person's own. */
  signIn: boolean;
  /** Signing in needs an app the person registers there first (2.0.2). */
  ownApp?: boolean;
  /** What works instead, said beside it. */
  instead?: string;
}

/* Checked on 3 Dec 2026 against each server's own OAuth metadata (RFC 9728, RFC 8414), again on 8 Dec 2026: the five
   with a registration endpoint can be connected by signing in; Slack, Asana and GitHub need an app the person registers
   with them first, which the card then takes (2.0.2); ElevenLabs is added with its API key. */
export const KNOWN_APPS: readonly KnownApp[] = [
  { name: 'Notion', logoKey: 'notion', url: 'https://mcp.notion.com/mcp', signIn: true },
  { name: 'Linear', logoKey: 'linear', url: 'https://mcp.linear.app/mcp', signIn: true },
  { name: 'Todoist', logoKey: 'todoist', url: 'https://ai.todoist.net/mcp', signIn: true },
  { name: 'ClickUp', logoKey: 'clickup', url: 'https://mcp.clickup.com/mcp', signIn: true },
  { name: 'Granola', logoKey: 'granola', url: 'https://mcp.granola.ai/mcp', signIn: true },
  { name: 'Slack', logoKey: 'slack', url: 'https://mcp.slack.com/mcp', signIn: true, ownApp: true },
  { name: 'Asana', logoKey: 'asana', url: 'https://mcp.asana.com/v2/mcp', signIn: true, ownApp: true, instead: 'Or connect Asana in your Claude account (Settings, Connectors): Claude chats here get it.' },
  { name: 'GitHub', logoKey: 'github', url: 'https://api.githubcopilot.com/mcp/', signIn: true, ownApp: true, instead: 'Or add GitHub with a token: ask your bot to add the GitHub connector.' },
  { name: 'ElevenLabs', logoKey: 'elevenlabs', url: 'https://api.elevenlabs.io/mcp', signIn: false, instead: 'ElevenLabs lets only registered apps sign in. Add it with its API key: ask your bot to add the ElevenLabs connector.' },
];

export type ConnectStep = 'discover' | 'register' | 'browser' | 'tokens' | 'icon';

export const STEP_WORDS: Record<ConnectStep, string> = {
  discover: 'Finding where to sign in…',
  register: 'Introducing ICOR Agents to the app…',
  browser: 'Finish signing in in your browser: the sign-in opened there, where your accounts are. Then come back here.',
  tokens: 'Signed in. Keeping the access in Obsidian\'s keychain…',
  icon: 'Reading the app\'s own icon…',
};

export class ConnectAppModal extends Modal {
  private status!: HTMLElement;
  private busy = false;

  constructor(
    app: App,
    private readonly connect: (name: string, url: string, onStep: (step: ConnectStep) => void, client?: ClientInfo | null) => Promise<string | RegisteredAppNeed | null>,
    private readonly connected: (url: string) => boolean,
    private readonly openUrl: (url: string) => void,
    /** Start signing in to this one at once (a connector's Sign in in the settings). */
    private readonly start?: { name: string; url: string },
  ) {
    super(app);
  }

  override onOpen(): void {
    this.modalEl.addClass('aic-connect-modal');
    this.modalEl.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    this.titleEl.setText('Connect an app');
    const { contentEl } = this;
    contentEl.createDiv({ cls: 'aic-connect__lede', text: 'Sign in once, and every bot can use the app. Your sign-in is kept in Obsidian\'s keychain, never in a note.' });
    const list = contentEl.createDiv({ cls: 'aic-connect__list' });
    for (const known of KNOWN_APPS) {
      const row = list.createEl('button', { cls: 'aic-connect__row', type: 'button' });
      paintAppLogo(row.createSpan({ cls: 'aic-connect__logo' }), known.name, known.logoKey);
      const main = row.createSpan({ cls: 'aic-connect__main' });
      main.createSpan({ cls: 'aic-connect__name', text: known.name });
      const already = this.connected(known.url);
      main.createSpan({ cls: 'aic-connect__sub', text: already ? 'Connected' : known.ownApp ? 'Sign in with an app of your own' : known.signIn ? 'Sign in' : 'Needs another way' });
      if (already) row.addClass('is-connected');
      if (!known.signIn) row.addClass('is-other');
      const end = row.createSpan({ cls: 'aic-connect__end' });
      setIcon(end, already ? 'check' : known.signIn ? 'log-in' : 'info');
      row.addEventListener('click', () => {
        if (!known.signIn) {
          this.say(known.instead ?? 'This app cannot be connected by signing in yet.');
          return;
        }
        void this.run(known.name, known.url, known.instead);
      });
    }
    this.cardHost = contentEl.createDiv({ cls: 'aic-connect__card' });
    const own = contentEl.createDiv({ cls: 'aic-connect__own' });
    own.createDiv({ cls: 'aic-connect__label', text: 'Or paste a server\'s address' });
    const line = own.createDiv({ cls: 'aic-connect__line' });
    const input = line.createEl('input', { cls: 'aic-connect__input', attr: { type: 'url', placeholder: 'https://mcp.example.com/mcp', spellcheck: 'false', 'aria-label': 'MCP server address' } });
    const go = line.createEl('button', { cls: 'ik-btn ik-btn--sm', type: 'button', text: 'Connect' });
    go.createSpan({ cls: 'ik-key', text: '↵', attr: { 'aria-hidden': 'true' } });
    const fromInput = (): void => {
      const url = input.value.trim();
      if (!url) return;
      let name = 'App';
      try {
        const host = new URL(url).hostname.replace(/^(www|mcp|api|ai)\./, '');
        name = host.split('.')[0] ?? 'App';
        name = name.charAt(0).toUpperCase() + name.slice(1);
      } catch {
        this.say('That is not a web address.');
        return;
      }
      void this.run(name, url);
    };
    go.addEventListener('click', fromInput);
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.isComposing) {
        ev.preventDefault();
        fromInput();
      }
    });
    this.status = contentEl.createDiv({ cls: 'aic-connect__status', attr: { role: 'status', 'aria-live': 'polite' } });
    contentEl.createDiv({
      cls: 'aic-connect__who',
      text: 'Works best with Claude: Claude Code chats get a new app at once. Codex gets it from its next chat. Your own API key cannot use apps.',
    });
    contentEl.createDiv({ cls: 'aic-connect__keys', text: '↵ connect · esc close' });
    if (this.start) void this.run(this.start.name, this.start.url, KNOWN_APPS.find((k) => k.url === this.start?.url)?.instead);
  }

  private say(text: string): void {
    this.status.setText(text);
  }

  private cardHost!: HTMLElement;

  private async run(name: string, url: string, instead?: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.modalEl.addClass('is-busy');
    this.cardHost.empty();
    try {
      const problem = await this.connect(name, url, (step) => this.say(STEP_WORDS[step]));
      if (problem && typeof problem === 'object') {
        // One short step, not a failure: the person's own app, then the same sign-in in the browser.
        this.say('');
        this.showOwnApp(name, url, problem, instead);
      } else if (problem) this.say(problem);
      else {
        this.say(`${name} is connected. Every bot can use it now.`);
        window.setTimeout(() => this.close(), 1500);
      }
    } finally {
      this.busy = false;
      this.modalEl.removeClass('is-busy');
    }
  }

  /** The "Needs an app of your own" card, in place of a failure (2.0.2). */
  private showOwnApp(name: string, url: string, need: RegisteredAppNeed, instead?: string): void {
    this.cardHost.empty();
    renderRegisterAppCard(this.cardHost, need, {
      openUrl: this.openUrl,
      ...(instead ? { instead } : {}),
      signIn: async (client, say) => {
        const result = await this.connect(name, url, (step) => say(STEP_WORDS[step]), { ...client, redirect_uri: need.redirectUri });
        if (result && typeof result === 'object') return 'The app was not taken. Check the Client ID and try again.';
        return result;
      },
      onConnected: () => {
        this.say(`${name} is connected. Every bot can use it now.`);
        window.setTimeout(() => this.close(), 1500);
      },
    });
    this.cardHost.querySelector<HTMLInputElement>('.aic-appcard__input')?.focus();
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}
