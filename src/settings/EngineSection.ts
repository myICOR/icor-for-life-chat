/* THE AI ENGINE BLOCK (1.7.0, the INKLINER settings pass; before it, "00 · AI engine on this device").
 *
 * One connection block at the top of "Start here" that says whether Holista is ready: "Ready · your Claude plan
 * through Claude Code 2.1.333", "Not set up" with the steps, or what went wrong with its fix as the one button. The
 * choice between the member's plan and their own key is a segmented control in the block; the own key is a pasted
 * secret with "Get a key from Anthropic ↗". Where keys are kept, the key file, each key's place and the longest
 * answer sit in Advanced (`renderAdvanced`).
 *
 * Everything this section reads and writes is `OwnKeySettings` (`src/engine/credentials.ts`): per device, in
 * `app.saveLocalStorage`, never in `data.json`, so "Your key stays on this device" is true of the storage. The keys
 * themselves live in Obsidian's keychain or the key file, never here. THE KEY IS NEVER SHOWN BACK: the field is a
 * password field emptied on save; afterwards only "•••• saved on this device" and Replace show. */

import { Notice, Platform } from 'obsidian';
import type { App, Setting } from 'obsidian';
import {
  ANTHROPIC_PRICES, BACKEND_LABEL, BACKEND_OPTIONS, DEFAULT_MODEL_FOR, GET_KEY_URL_FOR, MODEL_PROVIDER_IDS,
  MODEL_PROVIDER_NAMES, SECRETS_BACKENDS, effectiveBackend, isModelProviderId, isSecretsBackend, keyPresence,
  keyStatusLine, loadOwnKeySettings, missingKeyMessage, moveProviderKey, otherBackend, presentIn, readProviderKey,
  resolveTransports, saveOwnKeySettings, secretStorageOf, testProviderKey, writeProviderKey, vaultPathRefusal,
} from '../engine';
import type { KeyHosts, ModelProviderId, OwnKeySettings, SecretsBackend } from '../engine';
import { spendFrom, spendLine } from '../usage/limits';
import type { UsageRow } from '../usage/usage';
import type { Detection, ProviderId } from '../provider/types';
import { connectBlock, group, link, numberField, secretField, segmented, select, setRow, type ConnectBlock } from '../icor-kit';
import { COPY, ENGINE_ACTION_LABEL, engineView } from './copy';

/** The billing notice, from the spec: always shown with the own key, never collapsed, never dismissed. */
export const OWN_KEY_NOTICE: readonly string[] = [
  'This is a different kind of use.',
  'With your own key, every message is billed by the provider you choose, per use.',
  'It is not included in, and separate from, a Claude Pro or Max subscription.',
  'Your key stays on this device. myICOR never sees it.',
];

/** What the block needs from the plugin, as functions so the section stays testable and never holds stale state. */
export interface EngineHost {
  detections(): Partial<Record<ProviderId, Detection>>;
  authSource(): 'subscription' | 'api-key' | 'unknown';
  signInFailed(): boolean;
  /** Whether Claude Code or Codex is found here: then chats on a computer use the plan. */
  subscriptionFound(): boolean;
  /** On a phone: the computer it is paired with. */
  pairedWith(): string | null;
  installPage(): string;
  install(): Promise<void>;
  signIn(): Promise<void>;
  recheck(): Promise<void>;
  usageRows(): Promise<UsageRow[]>;
  /** Draw the whole settings page again. */
  redraw(): void;
}

export class EngineSettingsSection {
  private testing = false;
  private testResult: { ok: boolean; message: string } | null = null;
  private moving = false;
  /* Each draw gets a number; an async read that finishes after a newer draw compares it and paints nothing. */
  private seq = 0;

  constructor(private readonly app: App, private readonly host: EngineHost) {}

  /** Called from the tab's `hide()`: a test result is about this visit only. */
  discardDraft(): void {
    this.testResult = null;
  }

  private hosts(settings: OwnKeySettings): KeyHosts {
    return { store: secretStorageOf(this.app), env: this.app.vault.adapter, envFilePath: settings.envFilePath };
  }

  private save(next: OwnKeySettings, redraw = true): void {
    saveOwnKeySettings(this.app, next);
    if (redraw) this.host.redraw();
  }

  /* ─── the block ──────────────────────────────────────────────────────────────────────────────────────────────── */

  /** Draws the engine block into `into` (the "Start here" group, above its rows). */
  renderBlock(into: HTMLElement): ConnectBlock {
    this.seq += 1;
    const seq = this.seq;
    const settings = loadOwnKeySettings(this.app);
    const desktop = Platform.isDesktopApp;
    const paired = desktop ? null : this.host.pairedWith();
    const choice = desktop ? settings.engine : 'own-key';
    const ownKey = choice === 'own-key' && !paired;
    const provider = settings.provider;
    const who = MODEL_PROVIDER_NAMES[provider];
    const hosts = this.hosts(settings);
    const backend = effectiveBackend(settings.secretsBackend, hosts.store);
    const d = this.host.detections();

    const input = {
      desktop, choice, claude: d.claude ?? undefined, codex: desktop ? (d.codex ?? undefined) : undefined,
      authSource: this.host.authSource(), signInFailed: this.host.signInFailed(),
      keySaved: ownKey ? null : undefined, keyProvider: who, pairedWith: paired,
    } as const;
    const first = engineView(input);
    const block = connectBlock(into, {
      service: 'engine', name: COPY.engine.name, logo: 'sparkles',
      state: first.state, status: first.status, action: null,
      ...(ownKey ? {
        token: {
          steps: [{ text: `Get a key from ${who}`, href: GET_KEY_URL_FOR[provider] }, 'Copy the key', 'Paste it here'],
          label: `${who} key`, placeholder: `Paste your ${who} key`,
          connect: (v: string) => this.saveKey(settings, hosts, backend, v),
        },
      } : {}),
    });
    const card = block.el.querySelector('.ik-set-group__body') as HTMLElement;
    const head = block.el.querySelector('.ik-set-connect__head') as HTMLElement;
    const extra = createDivIn(card, 'aic-set-engine__extra');
    card.insertBefore(extra, head.nextSibling);

    // What else was found: Codex, alpha (H7)
    if (first.chips.length) {
      const chips = createDivIn(extra, 'aic-set-chips');
      for (const c of first.chips) createDivIn(chips, 'ik-chip aic-set-chip').textContent = c;
    }

    // The plan, or the member's own key (H2): a segmented control, on a computer
    if (desktop) {
      const row = setRow<Setting>(extra, COPY.engineChoice);
      segmented(row, {
        label: COPY.engineChoice.name,
        options: [['claude-code', 'My plan'], ['own-key', 'My own key']],
        value: choice,
        onChange: (v) => {
          if (v !== 'claude-code' && v !== 'own-key') return;
          this.testResult = null;
          this.save({ ...settings, engine: v });
        },
      });
    }

    if (ownKey) {
      // The billing notice: cost stays visible, never behind an "i"
      const notice = createDivIn(extra, 'aic-set-notice');
      for (const line of OWN_KEY_NOTICE) createDivIn(notice, 'aic-set-notice__line').textContent = line;
      if (desktop && this.host.subscriptionFound()) createDivIn(notice, 'aic-set-notice__line').textContent = 'Your plan is found on this computer, so chats here use it. The key is for your phone and tablet.';
      const prow = setRow<Setting>(extra, COPY.ownKeyProvider);
      select(prow, {
        label: COPY.ownKeyProvider.name,
        options: MODEL_PROVIDER_IDS.map((id) => [id, MODEL_PROVIDER_NAMES[id]] as [string, string]),
        value: provider,
        onChange: (v) => {
          if (!isModelProviderId(v)) return;
          this.testResult = null;
          this.save({ ...settings, provider: v });
        },
      });
    } else if (desktop && d.claude && !d.claude.found) {
      // Not set up: the steps, each going where it says (H1)
      const steps = createIn(extra, 'ol', 'ik-set-steps aic-set-engine__steps');
      const one = createIn(steps, 'li', 'ik-set-steps__step');
      link(one, { text: 'Install Claude Code', href: this.host.installPage() });
      ghost(one, 'Type it for me', () => void this.host.install());
      const two = createIn(steps, 'li', 'ik-set-steps__step');
      two.appendText('Sign in once with your Claude account');
      ghost(two, 'Sign in', () => void this.host.signIn());
      createIn(steps, 'li', 'ik-set-steps__step').textContent = 'Come back and press Check again';
    }

    const run = this.actionFor(first.action, settings, hosts, backend);
    if (!ownKey) block.setState({ state: first.state, status: first.status, action: run });

    if (ownKey) {
      void keyPresence(hosts, provider).then((presence) => {
        if (seq !== this.seq) return;
        const saved = presentIn(presence, backend);
        const v = engineView({ ...input, keySaved: saved });
        const result = this.testResult;
        if (saved && result && !result.ok) block.setState({ state: 'error', status: result.message, action: { label: 'Try again', run: () => void this.runTest(settings, hosts, backend) } });
        else block.setState({ state: v.state, status: result?.ok ? `Ready · ${result.message}` : v.status, action: this.actionFor(v.action, settings, hosts, backend) });
        if (saved) this.renderOwnKeyBody(block.body, settings, hosts, backend);
      }).catch(() => {
        if (seq !== this.seq) return;
        block.setState({ state: 'error', status: 'Couldn\'t read the key file. Check its place in Advanced.', action: null });
      });
    }
    return block;
  }

  private actionFor(a: ReturnType<typeof engineView>['action'], settings: OwnKeySettings, hosts: KeyHosts, backend: SecretsBackend): { label: string; run: () => void } | null {
    if (!a) return null;
    const label = this.testing ? 'Testing…' : ENGINE_ACTION_LABEL[a];
    switch (a) {
      case 'test':
        return settings.engine === 'own-key' || !Platform.isDesktopApp
          ? { label, run: () => void this.runTest(settings, hosts, backend) }
          : { label, run: () => void this.recheck(true) };
      case 'install': return { label, run: () => void this.host.install() };
      case 'signin': return { label, run: () => void this.host.signIn() };
      case 'recheck': return { label, run: () => void this.recheck(false) };
    }
  }

  private async recheck(say: boolean): Promise<void> {
    await this.host.recheck();
    const c = this.host.detections().claude;
    if (say) new Notice(c?.found ? `Claude Code answers${c.version ? `, version ${c.version}` : ''}.` : 'Claude Code isn\'t found on this computer.');
    this.host.redraw();
  }

  /** While the own key is saved: what it has spent, the limits, the model, and Replace. */
  private renderOwnKeyBody(body: HTMLElement, settings: OwnKeySettings, hosts: KeyHosts, backend: SecretsBackend): void {
    body.empty();
    const who = MODEL_PROVIDER_NAMES[settings.provider];
    const keyRow = setRow<Setting>(body, { name: `${who} key`, sub: `Kept in ${BACKEND_LABEL[backend]}, never shown again.` });
    secretField(keyRow, { saved: true, label: `${who} key`, placeholder: `Paste your ${who} key`, onSave: (v) => this.saveKey(settings, hosts, backend, v) });

    const spent = setRow<Setting>(body, COPY.spent);
    const seq = this.seq;
    void this.host.usageRows().then((rows) => {
      if (seq !== this.seq) return;
      spent.setDesc(spendLine(spendFrom(rows), { dailyUsd: settings.dailyLimitUsd, monthlyUsd: settings.monthlyLimitUsd }));
    });
    let current = settings;
    const limit = (words: { name: string; sub: string }, value: number, apply: (n: number) => OwnKeySettings): void => {
      numberField(setRow<Setting>(body, words), {
        value, unit: '$', min: 0, max: 100000, label: `${words.name} in US dollars`,
        onChange: (n) => { current = apply(Math.round(n * 100) / 100); this.save(current, false); },
      });
    };
    limit(COPY.dailyLimit, settings.dailyLimitUsd, (n) => ({ ...current, dailyLimitUsd: n }));
    limit(COPY.monthlyLimit, settings.monthlyLimitUsd, (n) => ({ ...current, monthlyLimitUsd: n }));

    const model = setRow<Setting>(body, COPY.ownKeyModel);
    if (settings.provider === 'anthropic') {
      const stored = settings.model.trim();
      const options: Array<[string, string]> = [['', `Default (${DEFAULT_MODEL_FOR.anthropic})`], ...ANTHROPIC_PRICES.map((r) => [r.prefix, r.displayName] as [string, string])];
      if (stored && !options.some(([v]) => v === stored)) options.push([stored, stored]);
      select(model, { label: COPY.ownKeyModel.name, options, value: stored, onChange: (v) => this.save({ ...current, model: v }) });
    } else {
      model.setDesc(`Any model OpenRouter serves. Empty: ${DEFAULT_MODEL_FOR.openrouter}.`);
      model.addText((t) => {
        t.setPlaceholder(DEFAULT_MODEL_FOR.openrouter);
        t.setValue(settings.model);
        t.onChange((v) => { current = { ...current, model: v }; this.save(current, false); });
      });
    }
  }

  private async saveKey(settings: OwnKeySettings, hosts: KeyHosts, backend: SecretsBackend, value: string): Promise<void> {
    const v = value.trim();
    if (!v) return;
    try {
      await writeProviderKey(hosts, backend, settings.provider, v);
    } catch (error) {
      new Notice(`Couldn't save the key: ${error instanceof Error ? error.message : 'unknown error'}`, 8000);
      return;
    }
    this.testResult = null;
    new Notice(`${MODEL_PROVIDER_NAMES[settings.provider]} key saved on this device.`);
    this.host.redraw();
  }

  private async runTest(settings: OwnKeySettings, hosts: KeyHosts, backend: SecretsBackend): Promise<void> {
    if (this.testing) return;
    this.testing = true;
    this.host.redraw();
    let result: { ok: boolean; message: string };
    try {
      const key = await readProviderKey(hosts, backend, settings.provider);
      result = key
        ? await testProviderKey(settings.provider, key, resolveTransports(), new AbortController().signal)
        : { ok: false, message: missingKeyMessage(settings.provider, backend) };
    } catch (error) {
      result = { ok: false, message: error instanceof Error ? error.message : 'Couldn\'t read the key.' };
    }
    this.testing = false;
    this.testResult = result.ok ? { ok: true, message: `your ${MODEL_PROVIDER_NAMES[settings.provider]} key answered` } : result;
    this.host.redraw();
  }

  /* ─── Advanced ───────────────────────────────────────────────────────────────────────────────────────────────── */

  /** Where keys are kept, the key file, each key's place (with Move), and the longest answer. */
  renderAdvanced(into: HTMLElement): void {
    const settings = loadOwnKeySettings(this.app);
    const hosts = this.hosts(settings);
    const backend = effectiveBackend(settings.secretsBackend, hosts.store);
    const g = group(into, { name: 'Your own key', lede: 'Used on phones and tablets, or when you pick My own key.' });
    const where = setRow<Setting>(g.body, {
      ...COPY.keysWhere,
      ...(hosts.store === null ? { sub: 'A file in the vault: this Obsidian has no keychain.', info: 'Obsidian 1.11.4 and newer keep keys in a keychain on this device.' } : {}),
    });
    const sel = select(where, {
      label: COPY.keysWhere.name,
      options: SECRETS_BACKENDS.map((id) => [id, BACKEND_OPTIONS[id]] as [string, string]),
      value: backend,
      onChange: (v) => { if (isSecretsBackend(v)) this.save({ ...settings, secretsBackend: v }); },
    });
    sel.disabled = hosts.store === null;

    const file = setRow<Setting>(g.body, COPY.envFile);
    file.addText((t) => {
      t.setPlaceholder(settings.envFilePath);
      t.setValue(settings.envFilePath);
      t.inputEl.setAttr('spellcheck', 'false');
      t.onChange((v) => saveOwnKeySettings(this.app, { ...settings, envFilePath: v }));
      // A path outside the vault is refused in the Planner's words; the page then shows the default it fell back to.
      t.inputEl.addEventListener('change', () => {
        const refusal = vaultPathRefusal(t.inputEl.value);
        if (refusal) new Notice(refusal, 8000);
        this.host.redraw();
      });
    });

    const seq = this.seq;
    for (const provider of MODEL_PROVIDER_IDS) {
      const row = setRow<Setting>(g.body, { name: `${MODEL_PROVIDER_NAMES[provider]} key`, sub: 'Checking where it is kept…' });
      void keyPresence(hosts, provider).then((presence) => {
        if (seq !== this.seq) return;
        row.setDesc(keyStatusLine(presence, backend));
        const from = otherBackend(backend);
        if (!presentIn(presence, from)) return;
        row.addButton((b) => {
          b.setButtonText(`Move to ${BACKEND_LABEL[backend]}`);
          b.buttonEl.addClass('ik-btn', 'ik-btn--ghost', 'ik-btn--sm');
          b.setDisabled(this.moving || (backend === 'secret-storage' && hosts.store === null));
          b.onClick(() => void this.runMove(hosts, from, backend, provider));
        });
      }).catch(() => {
        if (seq !== this.seq) return;
        row.setDesc('Couldn\'t read the key file. Check its place above.');
      });
    }

    numberField(setRow<Setting>(g.body, COPY.maxTokens), {
      value: settings.maxTokens, unit: 'tokens', min: 1, max: 1000000, label: COPY.maxTokens.name,
      onChange: (n) => saveOwnKeySettings(this.app, { ...loadOwnKeySettings(this.app), maxTokens: Math.trunc(n) }),
    });
  }

  private async runMove(hosts: KeyHosts, from: SecretsBackend, to: SecretsBackend, provider: ModelProviderId): Promise<void> {
    this.moving = true;
    try {
      const moved = await moveProviderKey(hosts, from, to, provider);
      new Notice(moved ? `${MODEL_PROVIDER_NAMES[provider]} key moved to ${BACKEND_LABEL[to]}.` : `There is no ${MODEL_PROVIDER_NAMES[provider]} key in ${BACKEND_LABEL[from]} to move.`);
    } catch (error) {
      new Notice(`Couldn't move the key: ${error instanceof Error ? error.message : 'unknown error'}`, 8000);
    } finally {
      this.moving = false;
      this.host.redraw();
    }
  }
}

/* Small DOM helpers that draw through the element's own document (phone settings have their own). */
function createIn<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, cls: string): HTMLElementTagNameMap[K] {
  return parent.createEl(tag, { cls });
}
function createDivIn(parent: HTMLElement, cls: string): HTMLDivElement {
  return createIn(parent, 'div', cls);
}
function ghost(parent: HTMLElement, text: string, run: () => void): HTMLButtonElement {
  const b = createIn(parent, 'button', 'ik-btn ik-btn--ghost ik-btn--sm aic-set-inline-btn');
  b.type = 'button';
  b.textContent = text;
  b.addEventListener('click', run);
  return b;
}
