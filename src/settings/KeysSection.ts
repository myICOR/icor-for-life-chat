/* THE "KEYS" SETTINGS SECTION (1.8.0-test.34, ICOR-81): the API keys the bots' scripts use, each kept only in
 * Obsidian's keychain. The list shows a key's name, its variable, where to get it, its last four characters and who
 * may use it; the menu chooses the bots (exactly as for connectors), replaces the key or removes it. A key is pasted
 * into a password field that is emptied at once, and is never shown again. */

import { Modal, Notice, Setting } from 'obsidian';
import type { EventRef } from 'obsidian';
import { group, list } from '../icor-kit';
import type IcorChatPlugin from '../main';
import { accessLabel } from '../connectors/connectors';
import { envNameFor, envNameProblem, keyProblem, keySecretId, keyValueProblem } from '../keys/keys';
import type { ApiKey } from '../keys/keys';
import { COPY } from './copy';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME } from '../constants';

export class KeysSection {
  private host: HTMLElement | null = null;
  private listening: EventRef | null = null;

  constructor(private readonly plugin: IcorChatPlugin) {}

  /** Draws "Keys" into `into`, and again on every change (also a key a bot just asked for in a chat). */
  render(into: HTMLElement): void {
    this.host = into;
    if (!this.listening) {
      this.listening = this.plugin.keys.on('changed', () => {
        if (this.host?.isConnected) this.paint();
      });
    }
    this.paint();
  }

  private paint(): void {
    const container = this.host;
    if (!container) return;
    container.empty();
    const store = this.plugin.keys;
    const g = group(container, {
      name: COPY.keys.name,
      lede: COPY.keys.sub,
      info: store.canKeepKeys
        ? 'Each key is kept in Obsidian\'s keychain on this device, never in a file or a note. A bot that may use one has it as a variable of its own chat (HIGGSFIELD_API_KEY). In Claude Code chats it shows as [secret hidden] wherever it would appear. Codex chats get a key only when you turn that on for it: there the AI sees what a command prints, the key too if a command shows it.'
        : 'This Obsidian has no keychain: keys need Obsidian 1.11.4 or newer.',
    });
    g.body.createDiv({ cls: 'setting-item-description aic-set-keys__codex', text: 'In Codex chats the AI sees what a command prints, so a key goes there only when you turn it on for that key.' });
    const bots = this.plugin.bots.bots.map((b) => ({ id: b.id, name: b.name }));
    list(g.body, {
      items: store.all.map((k) => ({
        name: k.name,
        sub: [`$${k.env}`, store.hasKey(k.name) ? store.tail(k.name) : 'key missing', k.codex ? 'also in Codex chats' : 'not in Codex chats', k.hint ?? ''].filter(Boolean).join(' · '),
        status: accessLabel({ bots: store.botsOf(k.name) }, bots),
        icon: 'key-round',
        menu: [
          { label: 'Choose the bots that may use it…', run: () => new KeyBotsModal(this.plugin, k.name, () => this.paint()).open() },
          k.codex
            ? { label: 'Keep it out of Codex chats', run: () => void store.setCodex(k.name, false).then(() => { this.paint(); }) }
            : { label: 'Also in Codex chats (the AI sees what a command prints)', run: () => void store.setCodex(k.name, true).then(() => { this.paint(); }) },
          { label: 'Replace the key', run: () => new KeyModal(this.plugin, k, () => this.paint()).open() },
          { label: 'Remove', run: () => void store.remove(k.name).then(() => { new Notice(`The ${k.name} key is removed from Obsidian's keychain.`); this.paint(); }) },
        ],
      })),
      add: { label: 'Add a key', run: () => new KeyModal(this.plugin, null, () => this.paint()).open() },
      empty: { title: 'No keys yet', action: { label: 'Add a key', run: () => new KeyModal(this.plugin, null, () => this.paint()).open() } },
    });
  }
}

/** Add a key, or replace one's value: its name, variable and where to get it, then the key in a password field. */
class KeyModal extends Modal {
  private name: string;
  private env: string;
  private hint: string;
  private envTouched = false;
  private value = '';

  constructor(private readonly plugin: IcorChatPlugin, private readonly existing: ApiKey | null, private readonly done: () => void) {
    super(plugin.app);
    this.name = existing?.name ?? '';
    this.env = existing?.env ?? '';
    this.hint = existing?.hint ?? '';
  }

  override onOpen(): void {
    this.modalEl.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    this.modalEl.addClass('aic-modal');
    this.titleEl.setText(this.existing ? `The ${this.existing.name} key` : 'Add a key');
    const el = this.contentEl;
    if (!this.existing) {
      let envInput: HTMLInputElement | null = null;
      new Setting(el).setName('Name').setDesc('The service the key is for.').addText((t) => t.setPlaceholder('Higgsfield').setValue(this.name).onChange((v) => {
        this.name = v;
        if (!this.envTouched && envInput) {
          this.env = envNameFor(v);
          envInput.value = this.env;
        }
      }));
      new Setting(el).setName('Variable').setDesc('The name scripts read it by: capital letters, digits and _.').addText((t) => {
        envInput = t.inputEl;
        t.inputEl.setAttr('spellcheck', 'false');
        t.setPlaceholder('HIGGSFIELD_API_KEY').setValue(this.env).onChange((v) => {
          this.envTouched = true;
          this.env = v;
        });
      });
      new Setting(el).setName('Where to get it').setDesc('A line or an address, for you later.').addText((t) => t.setValue(this.hint).onChange((v) => (this.hint = v)));
    }
    new Setting(el).setName('Key').setDesc('You will not see it here again, and no bot ever does.').addText((t) => {
      t.inputEl.type = 'password';
      t.inputEl.autocomplete = 'off';
      t.inputEl.setAttr('spellcheck', 'false');
      t.setPlaceholder('Paste the key').onChange((v) => (this.value = v));
    });
    const status = el.createDiv({ cls: 'setting-item-description aic-conn__problem' });
    new Setting(el).addButton((b) => b.setButtonText(this.existing ? 'Save the key' : 'Add').setCta().onClick(() => void this.save(status)));
  }

  private async save(status: HTMLElement): Promise<void> {
    const store = this.plugin.keys;
    const value = this.value;
    this.value = '';
    if (this.existing) {
      const problem = await store.replace(this.existing.name, value);
      if (problem) {
        status.setText(problem);
        return;
      }
      new Notice(`The ${this.existing.name} key is replaced. Chats that use it take it when they are idle.`);
    } else {
      const name = this.name.trim();
      const env = this.env.trim() || envNameFor(name);
      const problem = keyProblem({ name, env, secretId: keySecretId(name) }, store.all) ?? envNameProblem(env) ?? keyValueProblem(value);
      if (problem) {
        status.setText(problem);
        return;
      }
      // Added here: no bot may use it until the person chooses (never every bot by accident).
      const failed = await store.add({ name, env, ...(this.hint.trim() ? { hint: this.hint.trim() } : {}), bots: [] }, value);
      if (failed) {
        status.setText(failed);
        return;
      }
      new Notice(`The ${name} key is saved. Choose the bots that may use it.`);
    }
    this.close();
    this.done();
    if (!this.existing) {
      const added = this.plugin.keys.get(this.name.trim());
      if (added) new KeyBotsModal(this.plugin, added.name, this.done).open();
    }
  }

  override onClose(): void {
    this.value = '';
    this.contentEl.empty();
  }
}

/* WHICH BOTS MAY USE A KEY: every bot, or the ones switched on (none is fine: it stays here, unused). Saved at once;
 * an open chat takes the change into its process when it is idle. */
class KeyBotsModal extends Modal {
  constructor(private readonly plugin: IcorChatPlugin, private readonly name: string, private readonly done: () => void) {
    super(plugin.app);
  }

  override onOpen(): void {
    this.modalEl.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    this.modalEl.addClass('aic-modal');
    this.titleEl.setText(`Who may use ${this.name}`);
    this.paint();
  }

  private paint(): void {
    const el = this.contentEl;
    el.empty();
    const store = this.plugin.keys;
    const k = store.get(this.name);
    if (!k) {
      el.createDiv({ cls: 'setting-item-description', text: 'That key is no longer here.' });
      return;
    }
    const bots = store.botsOf(this.name);
    const save = async (next: 'all' | string[]): Promise<void> => {
      await store.setBots(this.name, next);
      this.paint();
      this.done();
    };
    el.createDiv({ cls: 'setting-item-description', text: `A chat of a bot that may use it has it as $${k.env}; in a group each bot gets its own when it answers.` });
    new Setting(el).setName('Every bot').setDesc('Also the bots you add later.').addToggle((t) => t.setValue(bots === 'all').onChange((on) => void save(on ? 'all' : (k.owner ? [k.owner] : []))));
    for (const b of this.plugin.bots.bots) {
      const on = bots === 'all' || bots.includes(b.id);
      new Setting(el).setName(b.name).setDesc(k.owner === b.id ? 'Asked for by this bot' : '').addToggle((t) => {
        t.setValue(on).setDisabled(bots === 'all').onChange((v) => {
          const now = bots === 'all' ? [] : bots;
          void save(v ? [...now, b.id] : now.filter((x) => x !== b.id));
        });
      });
    }
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}
