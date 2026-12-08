/* THE "CONNECTORS" SETTINGS SECTION (0.42.0): every connector the bots
 * have, and adding one with its key in a password field. Keys go into
 * Obsidian's keychain and are never shown again, only whether one is kept. */

import { Modal, Notice, Setting } from 'obsidian';
import type { EventRef } from 'obsidian';
import { empty, group, list, setRow } from '../icor-kit';
import { CONNECTOR_STATUS, COPY, connectorPiles, friendlyConnector } from './copy';
import type { ConnectorRow } from './copy';
import type IcorChatPlugin from '../main';
import { KEY_STORE_CHOICES, accessLabel, connectorBots, connectorProblem, connectorWhere, keyStoreNote, keyStoreOf } from '../connectors/connectors';
import { macKeychainName } from '../connectors/macKeychain';
import { codexConnectorNames, fromClaudeAccount } from '../connectors/logos';
import { appName, logoKeyFor } from '../connectors/toolApps';
import { paintAppLogo } from '../view/appLogo';
import type { Connector, ConnectorKind, KeyPlace, KeyStore } from '../connectors/connectors';

/** Where a key is kept, as a list line says it. */
const KEY_STORE_WORDS: Record<KeyStore, string> = { obsidian: "Obsidian's keychain", mac: 'the Mac Keychain', both: "Obsidian's keychain and the Mac Keychain" };
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME } from '../constants';

export class ConnectorsSection {
  private host: HTMLElement | null = null;

  constructor(private readonly plugin: IcorChatPlugin) {}

  /** The names of Codex's own connectors, read from its config (desktop only; nothing but the names). */
  private codexNames(win: Window): string[] {
    try {
      const req = (win as unknown as { require?: (id: string) => unknown }).require;
      const fs = req?.('fs') as { readFileSync(p: string, enc: string): string; existsSync(p: string): boolean } | undefined;
      const file = `${this.plugin.homeDir}/.codex/config.toml`;
      if (!fs?.existsSync(file)) return [];
      return codexConnectorNames(fs.readFileSync(file, 'utf8'));
    } catch {
      return [];
    }
  }

  /** Every connector the bots have, with where it comes from and how it stands. */
  private rows(win: Window): ConnectorRow[] {
    const store = this.plugin.connectors;
    const mine = new Set(store.all.map((c) => c.name));
    const rows = new Map<string, ConnectorRow>();
    for (const s of store.lastSeen.list) {
      const from = s.name === 'obsidian' ? 'Built in' : mine.has(s.name) ? 'Added here' : fromClaudeAccount(s.name) ? 'Your Claude account' : 'Claude Code';
      const status = (['connected', 'failed', 'needs-auth', 'pending', 'disabled'] as const).find((x) => x === s.status) ?? 'pending';
      rows.set(s.name, { id: s.name, name: friendlyConnector(s.name), from, status });
    }
    for (const c of store.all) if (!rows.has(c.name)) rows.set(c.name, { id: c.name, name: friendlyConnector(c.name), from: 'Added here', status: 'later' });
    for (const n of this.codexNames(win)) if (!rows.has(n)) rows.set(n, { id: n, name: friendlyConnector(n), from: 'Codex', status: 'codex' });
    return [...rows.values()];
  }

  /** Draws "Connectors" into `into`, and again on every change (1.8.0-test.13: also a change made in a chat or
   *  elsewhere, such as a connector a bot just added, while the settings are open). */
  render(into: HTMLElement): void {
    this.host = into;
    if (!this.listening) {
      this.listening = this.plugin.connectors.on('changed', () => {
        if (this.host?.isConnected) this.paint();
      });
    }
    this.paint();
  }

  private listening: EventRef | null = null;

  private paint(): void {
    const container = this.host;
    if (!container) return;
    container.empty();
    const store = this.plugin.connectors;
    const seen = store.lastSeen;
    const g = group(container, {
      name: COPY.connectors.name,
      lede: COPY.connectors.sub,
      info: 'A connector a bot asks for in its chat is for that bot; under Added here you choose which bots may use each one. One added before stays with every bot until you change it. A bot on your own key has only your vault.',
    });
    const piles = connectorPiles(this.rows(container.win));
    const total = piles.needs.length + piles.ready.length + piles.rest.length;

    if (!total) {
      empty(g.body, { title: 'Shown after your next chat starts', text: 'The connectors your bots have appear here.' });
    }

    // Needs you: each with the one thing that fixes it (H5)
    if (piles.needs.length) {
      const head = setRow<Setting>(g.body, { name: `Needs you (${piles.needs.length})`, sub: 'Sign in once and your bots can use these.' });
      head.settingEl.addClass('aic-set-pile');
      for (const r of piles.needs) {
        const row = setRow<Setting>(g.body, { name: r.name, sub: `${CONNECTOR_STATUS[r.status]} · ${r.from}` });
        this.logo(row.nameEl, r.id);
        row.addButton((b) => {
          b.setButtonText(r.status === 'needs-auth' ? 'Sign in' : 'Try again');
          b.buttonEl.addClass('ik-btn', 'ik-btn--ghost', 'ik-btn--sm');
          b.onClick(() => void this.plugin.signInConnector(r.name));
        });
      }
    }

    // Ready, then the rest folded (H5): one status column, friendly names
    if (piles.ready.length) {
      const ready = setRow<Setting>(g.body, {
        name: `Ready (${piles.ready.length})`,
        sub: seen.list.length ? `As your last chat started, ${new Date(seen.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : 'Your bots can use these.',
        stack: true,
      });
      list(ready.controlEl, { items: piles.ready.map((r) => ({ name: r.name, sub: r.from, status: CONNECTOR_STATUS[r.status], icon: r.id === 'obsidian' ? 'gem' : 'plug' })) });
    }
    if (piles.rest.length) {
      const fold = g.body.createEl('details', { cls: 'aic-set-fold' });
      fold.createEl('summary', { cls: 'aic-set-fold__summary', text: `Starting or elsewhere (${piles.rest.length})` });
      list(fold, { items: piles.rest.map((r) => ({ name: r.name, sub: r.from, status: CONNECTOR_STATUS[r.status], icon: 'plug' })) });
    }

    // Added here: what they reach, whether a key is kept, and the empty state with its action (H11)
    const added = group(container, {
      name: 'Added here',
      info: store.canKeepKeys
        ? 'Their keys are kept in Obsidian\'s keychain on this device, or in the Mac Keychain when you choose it, never in a file or a note, and no bot ever sees them.'
        : 'This Obsidian has no keychain: a connector that needs a key needs Obsidian 1.11.4 or newer.',
    });
    /* PER BOT AND WHERE ITS KEY IS KEPT (1.8.0-test.13, ICOR-38 and ICOR-34): who may use each one (none, some or
       every bot) in its status, where its key is kept in its line; the menu changes both, without pasting the key. */
    const bots = this.plugin.bots.bots.map((b) => ({ id: b.id, name: b.name }));
    list(added.body, {
      items: store.all.map((c) => ({
        name: c.name,
        sub: `${connectorWhere(c)} · ${c.key.place === 'none' ? 'no key needed' : store.hasKey(c.name) ? `key kept in ${KEY_STORE_WORDS[keyStoreOf(c)]}` : 'key missing'}`,
        status: accessLabel(c, bots),
        icon: 'plug',
        menu: [
          { label: 'Choose the bots that may use it…', run: () => new ConnectorBotsModal(this.plugin, c.name, () => this.paint()).open() },
          ...(c.key.place === 'none' ? [] : KEY_STORE_CHOICES.filter(([w]) => w !== keyStoreOf(c) && (w === 'obsidian' || store.mac.available)).map(([w, label]) => ({
            label: `Keep the key in ${label}`,
            run: () => void store.setKeyStore(c.name, w).then((problem) => {
              new Notice(problem ?? `The key for ${c.name} is now kept in ${label}.${w !== 'obsidian' ? ` Scripts read it as "${macKeychainName(c.name)}".` : ''}`);
              this.paint();
            }),
          }))),
          { label: 'Replace the key', run: () => new ConnectorModal(this.plugin, c, () => this.paint()).open() },
          { label: 'Remove', run: () => void store.remove(c.name).then(() => { new Notice(`${c.name} removed, and its key with it, everywhere it was kept.`); void this.plugin.pushConnectorsToChats(); this.paint(); }) },
        ],
      })),
      add: { label: 'Add a connector', run: () => new ConnectorModal(this.plugin, null, () => this.paint()).open() },
      empty: { title: 'No connectors added yet', action: { label: 'Add a connector', run: () => new ConnectorModal(this.plugin, null, () => this.paint()).open() } },
    });
  }

  /** The service's mark in front of its name: the bundled logo, else its first letter. Nothing is downloaded
   *  (1.8.0-test.15, ICOR-15: the page used to fetch each service's icon from its own address). */
  private logo(nameEl: HTMLElement, id: string): void {
    const holder = nameEl.createSpan({ cls: 'aic-conn__logo' });
    nameEl.prepend(holder);
    paintAppLogo(holder, appName(id), logoKeyFor(id));
  }
}

/** Add a connector, or replace one's key: what it is, then the key in a password field. */
class ConnectorModal extends Modal {
  private kind: ConnectorKind;
  private name: string;
  private url: string;
  private command: string;
  private args: string;
  private place: KeyPlace;
  private keyName: string;
  private keyStore: KeyStore;
  private key = '';

  constructor(private readonly plugin: IcorChatPlugin, private readonly existing: Connector | null, private readonly done: () => void) {
    super(plugin.app);
    const c = existing;
    this.kind = c?.kind ?? 'http';
    this.name = c?.name ?? '';
    this.url = c?.url ?? '';
    this.command = c?.command ?? '';
    this.args = (c?.args ?? []).join(' ');
    this.place = c?.key.place ?? 'bearer';
    this.keyName = c?.key.name ?? '';
    this.keyStore = c ? keyStoreOf(c) : 'obsidian';
  }

  override onOpen(): void {
    this.modalEl.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    this.modalEl.addClass('aic-modal');
    this.titleEl.setText(this.existing ? `The key for ${this.existing.name}` : 'Add a connector');
    const el = this.contentEl;
    if (!this.existing) {
      new Setting(el).setName('Name').setDesc('How the bots see it, for example Todoist.').addText((t) => t.setValue(this.name).onChange((v) => (this.name = v)));
      new Setting(el).setName('Where it runs').addDropdown((d) => d.addOption('http', 'Online (an address)').addOption('stdio', 'On this computer (a command)').setValue(this.kind).onChange((v) => {
        this.kind = v as ConnectorKind;
        this.place = this.kind === 'http' ? 'bearer' : 'env';
        this.onClose();
        this.onOpen();
      }));
      if (this.kind === 'http') {
        new Setting(el).setName('Address').setDesc('Its MCP address, from the service\'s docs.').addText((t) => t.setPlaceholder('https://…').setValue(this.url).onChange((v) => (this.url = v)));
      } else {
        new Setting(el).setName('Command').addText((t) => t.setPlaceholder('npx').setValue(this.command).onChange((v) => (this.command = v)));
        new Setting(el).setName('Arguments').setDesc('Separated by spaces.').addText((t) => t.setPlaceholder('-y some-mcp-server').setValue(this.args).onChange((v) => (this.args = v)));
      }
      new Setting(el).setName('Where the key goes').addDropdown((d) => {
        if (this.kind === 'http') d.addOption('bearer', 'Authorization: Bearer').addOption('header', 'A header of its own');
        else d.addOption('env', 'A variable of the command');
        d.addOption('none', 'It needs no key').setValue(this.place).onChange((v) => {
          this.place = v as KeyPlace;
          this.onClose();
          this.onOpen();
        });
      });
      if (this.place === 'header' || this.place === 'env') {
        new Setting(el).setName(this.place === 'header' ? 'Header name' : 'Variable name').addText((t) => t.setPlaceholder(this.place === 'header' ? 'X-API-Key' : 'API_KEY').setValue(this.keyName).onChange((v) => (this.keyName = v)));
      }
    }
    if (this.place !== 'none') {
      new Setting(el).setName('Key').setDesc('You will not see it here again, and no bot ever does.').addText((t) => {
        t.inputEl.type = 'password';
        t.inputEl.autocomplete = 'off';
        t.setPlaceholder('Paste the key').onChange((v) => (this.key = v));
      });
      if (!this.existing) {
        const keep = new Setting(el).setName('Keep the key in').setDesc(keyStoreNote(this.keyStore, this.name || 'this connector', this.plugin.connectors.mac.available));
        keep.addDropdown((d) => {
          for (const [w, label] of KEY_STORE_CHOICES) if (w === 'obsidian' || this.plugin.connectors.mac.available) d.addOption(w, label.charAt(0).toUpperCase() + label.slice(1));
          d.setValue(this.keyStore).onChange((v) => {
            this.keyStore = v === 'mac' || v === 'both' ? v : 'obsidian';
            keep.setDesc(keyStoreNote(this.keyStore, this.name || 'this connector', this.plugin.connectors.mac.available));
          });
        });
      }
    }
    const status = el.createDiv({ cls: 'setting-item-description aic-conn__problem' });
    new Setting(el).addButton((b) => b.setButtonText(this.existing ? 'Save the key' : 'Add').onClick(() => void this.save(status)));
  }

  private async save(status: HTMLElement): Promise<void> {
    const c: Connector = this.existing ?? {
      name: this.name.trim(),
      kind: this.kind,
      ...(this.kind === 'http' ? { url: this.url.trim() } : { command: this.command.trim(), args: this.args.trim() ? this.args.trim().split(/\s+/) : [] }),
      key: { place: this.place, ...(this.keyName.trim() ? { name: this.keyName.trim() } : {}) },
      addedAt: Date.now(),
      keyStore: this.keyStore,
    };
    if (!this.existing) {
      const problem = connectorProblem(c, this.plugin.connectors.all.map((x) => x.name));
      if (problem) {
        status.setText(problem);
        return;
      }
    }
    const problem = await this.plugin.connectors.add(c, this.key);
    this.key = '';
    if (problem) {
      status.setText(problem);
      return;
    }
    new Notice(`${c.name} saved. ${this.existing ? 'Bots that may use it' : 'Every bot'} get${this.existing ? '' : 's'} it in their next chat.`);
    this.close();
    this.done();
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}

/* WHICH BOTS MAY USE A CONNECTOR (1.8.0-test.13, ICOR-38): every bot, or the ones switched on (none is fine: it stays
 * here, unused). Saved at once; running chats take the change into their session. */
class ConnectorBotsModal extends Modal {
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
    const store = this.plugin.connectors;
    const c = store.get(this.name);
    if (!c) {
      el.createDiv({ cls: 'setting-item-description', text: 'That connector is no longer here.' });
      return;
    }
    const bots = connectorBots(c);
    const save = async (next: 'all' | string[]): Promise<void> => {
      await store.setBots(this.name, next);
      await this.plugin.pushConnectorsToChats();
      this.paint();
      this.done();
    };
    el.createDiv({ cls: 'setting-item-description', text: 'A chat of a bot gets only the connectors that bot may use; in a group each bot gets its own when it answers.' });
    new Setting(el).setName('Every bot').setDesc('Also the bots you add later.').addToggle((t) => t.setValue(bots === 'all').onChange((on) => void save(on ? 'all' : (c.owner ? [c.owner] : []))));
    for (const b of this.plugin.bots.bots) {
      const on = bots === 'all' || bots.includes(b.id);
      new Setting(el).setName(b.name).setDesc(c.owner === b.id ? 'Added for this bot' : '').addToggle((t) => {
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
