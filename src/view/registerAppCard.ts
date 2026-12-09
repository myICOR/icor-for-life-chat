/* NEEDS AN APP OF YOUR OWN (2.0.2). Feedback (8 Dec 2026): "connection with slack failed. no browser opened. if this
 * is an issue with the ICOR Agents plugin, we need to fix it so it works easier out of the box."
 *
 * Slack (and Asana, GitHub, any server without dynamic client registration) lets only apps registered with it sign in.
 * That is one short step, not a failure: this card says why in one sentence, makes the app for Slack from a prefilled
 * manifest (or shows the redirect URL to register, with Copy), takes the app's Client ID and an optional secret, and
 * signs in in the browser. The Client ID and secret go into Obsidian's keychain with the sign-in, never a note. Drawn in
 * the plugin's own key-box look: no colour of its own, the one primary action marked by its key. Used in "Connect an
 * app" and in the chat's box when a bot asks for such a server. */

import { setIcon } from 'obsidian';
import { slackManifestUrl } from '../connectors/oauth';
import type { RegisteredAppNeed } from '../connectors/oauth';

export interface RegisterAppActions {
  /** Signs in with this app: null when connected, else the problem in words. */
  signIn(client: { client_id: string; client_secret?: string }, say: (text: string) => void): Promise<string | null>;
  /** Opens an address in the person's browser. */
  openUrl(url: string): void;
  /** After a sign-in that worked. */
  onConnected?(): void;
  /** Another way, when there is one ("Or connect it in your Claude account…"). */
  instead?: string;
}

/** The one sentence on why. */
export function registerAppWhy(need: Pick<RegisteredAppNeed, 'serverName' | 'slack'>): string {
  return need.slack
    ? 'Slack only lets apps registered in your workspace sign in. Create one once, it takes a minute.'
    : `${need.serverName} only lets apps registered with it sign in. Register one there once with the address below.`;
}

export function renderRegisterAppCard(parent: HTMLElement, need: RegisteredAppNeed, actions: RegisterAppActions): HTMLElement {
  const card = parent.createDiv({ cls: 'aic-appcard' });
  card.createDiv({ cls: 'aic-appcard__title', text: 'Needs an app of your own' });
  if (need.problem) card.createDiv({ cls: 'aic-appcard__why', text: `The app you set up before did not sign in (${need.problem}). Create or pick the app again and paste its Client ID.` });
  card.createDiv({ cls: 'aic-appcard__why', text: registerAppWhy(need) });

  const step = card.createDiv({ cls: 'aic-appcard__step' });
  if (need.slack) {
    const make = step.createEl('button', { cls: 'ik-btn ik-btn--sm', type: 'button', text: 'Create the Slack app' });
    setIcon(make.createSpan({ cls: 'aic-appcard__out', attr: { 'aria-hidden': 'true' } }), 'arrow-up-right');
    make.addEventListener('click', () => actions.openUrl(slackManifestUrl(need.redirectUri, need.scopes)));
    step.createDiv({ cls: 'aic-appcard__note', text: 'Pick your workspace and create it. Then copy the Client ID from Basic Information and paste it here.' });
  } else {
    step.createDiv({ cls: 'aic-appcard__label', text: 'Redirect URL to register' });
    const line = step.createDiv({ cls: 'aic-appcard__line' });
    line.createEl('code', { cls: 'aic-appcard__uri', text: need.redirectUri });
    const copy = line.createEl('button', { cls: 'ik-btn ik-btn--sm ik-btn--ghost', type: 'button', text: 'Copy' });
    copy.addEventListener('click', () => {
      void navigator.clipboard.writeText(need.redirectUri).then(
        () => {
          copy.setText('Copied');
        },
        () => {
          copy.setText('Select and copy it');
        },
      );
    });
    if (need.scopes.length) step.createDiv({ cls: 'aic-appcard__note', text: `Scopes it asks for: ${need.scopes.join(', ')}.` });
  }

  const id = card.createEl('input', { cls: 'aic-appcard__input', attr: { type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: 'Client ID', 'aria-label': `Client ID of your ${need.serverName} app` } });
  const secret = card.createEl('input', {
    cls: 'aic-appcard__input',
    attr: { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: need.slack ? 'Client secret (not needed with the app above)' : 'Client secret (only if the app has one)', 'aria-label': `Client secret of your ${need.serverName} app, optional` },
  });
  card.createDiv({ cls: 'aic-appcard__note', text: 'Both are kept in Obsidian\'s keychain, never in a note.' });
  const row = card.createDiv({ cls: 'aic-appcard__row' });
  const go = row.createEl('button', { cls: 'ik-btn ik-btn--sm', type: 'button', text: 'Sign in' });
  go.createSpan({ cls: 'ik-key', text: '↵', attr: { 'aria-hidden': 'true' } });
  const status = card.createDiv({ cls: 'aic-appcard__status', attr: { role: 'status', 'aria-live': 'polite' } });
  if (actions.instead) card.createDiv({ cls: 'aic-appcard__note', text: actions.instead });

  let busy = false;
  const run = async (): Promise<void> => {
    if (busy) return;
    const clientId = id.value.trim();
    if (!clientId) {
      status.setText('Paste the app\'s Client ID first.');
      id.focus();
      return;
    }
    busy = true;
    card.addClass('is-busy');
    try {
      const clientSecret = secret.value.trim();
      const problem = await actions.signIn({ client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}) }, (text) => status.setText(text));
      if (problem) {
        status.setText(problem);
        return;
      }
      secret.value = '';
      card.addClass('is-done');
      status.setText(`${need.serverName} is connected.`);
      actions.onConnected?.();
    } finally {
      busy = false;
      card.removeClass('is-busy');
    }
  };
  go.addEventListener('click', () => void run());
  for (const input of [id, secret]) {
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.isComposing) {
        ev.preventDefault();
        void run();
      }
    });
  }
  return card;
}
