/* THE "CONNECTORS" SETTINGS SECTION (0.42.0): every connector the bots
 * have, and adding one with its key in a password field. Keys go into
 * Obsidian's keychain and are never shown again, only whether one is kept. */

import { Modal, Notice, Setting, setIcon } from 'obsidian';
import type IcorChatPlugin from '../main';
import { connectorProblem, connectorWhere } from '../connectors/connectors';
import { codexConnectorNames, domainFor, fromClaudeAccount } from '../connectors/logos';
import type { Connector, ConnectorKind, KeyPlace } from '../connectors/connectors';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME } from '../constants';

const STATUS_WORDS: Record<string, string> = {
  connected: 'Connected',
  failed: 'Failed to connect',
  'needs-auth': 'Needs signing in',
  pending: 'Connecting',
  disabled: 'Off',
};

export class ConnectorsSection {
  constructor(private readonly plugin: IcorChatPlugin) {}

  /** The names of Codex's own connectors, read from its config (desktop only; nothing but the names). */
  private codexNames(): string[] {
    try {
      const req = (window as unknown as { require?: (id: string) => unknown }).require;
      const fs = req?.('fs') as { readFileSync(p: string, enc: string): string; existsSync(p: string): boolean } | undefined;
      const file = `${this.plugin.homeDir}/.codex/config.toml`;
      if (!fs?.existsSync(file)) return [];
      return codexConnectorNames(fs.readFileSync(file, 'utf8'));
    } catch {
      return [];
    }
  }

  render(container: HTMLElement): void {
    container.empty();
    const store = this.plugin.connectors;
    container.createDiv({
      cls: 'setting-item-description aic-conn__intro',
      text: 'Connectors give your bots tools for other services. Every bot can use every connector; its role and skills tell it which to use. A bot can also ask you for a key in its chat, with a box you paste it into.',
    });

    /* WHAT THE BOTS HAVE (0.43.0): one row per connector with its logo, the
       engine it reaches the bots through, where it comes from and how it
       stands. Claude Code's come from the last chat's start; Codex's from its
       own config (names only); the ones added here and the Obsidian tools
       reach the bots on both engines (Codex since 0.44.0). A bot on your own
       key has none: that engine has only the vault. */
    const seen = store.lastSeen;
    const mine = new Map(store.all.map((c) => [c.name, c]));
    type Row = { name: string; engines: Set<string>; from: string; status: string; url?: string };
    const rows = new Map<string, Row>();
    const row = (name: string): Row => {
      const r = rows.get(name) ?? { name, engines: new Set<string>(), from: '', status: '' };
      rows.set(name, r);
      return r;
    };
    for (const s of seen.list) {
      const r = row(s.name);
      r.engines.add('Claude Code');
      // The Obsidian tools reach Codex chats too (0.44.0).
      if (s.name === 'obsidian') r.engines.add('Codex');
      r.from = s.name === 'obsidian' ? 'this plugin' : mine.has(s.name) ? 'added here' : fromClaudeAccount(s.name) ? 'your Claude account' : 'Claude Code';
      r.status = STATUS_WORDS[s.status] ?? s.status;
    }
    for (const c of store.all) {
      const r = row(c.name);
      r.engines.add('Claude Code');
      r.engines.add('Codex');
      r.from = 'added here';
      r.url = c.url;
      if (!r.status) r.status = 'From the next chat';
    }
    for (const name of this.codexNames()) {
      const r = row(name);
      r.engines.add('Codex');
      if (!r.from) r.from = 'Codex';
      if (!r.status) r.status = 'In Codex chats';
    }
    new Setting(container).setName('What your bots have').setDesc(rows.size
      ? `${seen.list.length ? `As your last chat started (${new Date(seen.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}). ` : ''}A bot uses the connectors of the engine it runs on: the ones added here and the Obsidian tools reach both Claude Code and Codex; a bot on your own key has only the vault.`
      : 'Shown after your next chat with a bot on Claude Code starts.').setHeading();
    const list = container.createDiv({ cls: 'aic-conn__list' });
    for (const r of [...rows.values()].sort((a, b) => (a.name === 'obsidian' ? -1 : b.name === 'obsidian' ? 1 : a.name.localeCompare(b.name)))) {
      const el = list.createDiv({ cls: `aic-conn__row is-${r.status.toLowerCase().replace(/[^a-z]+/g, '-')}` });
      const logo = el.createSpan({ cls: 'aic-conn__logo' });
      setIcon(logo, r.name === 'obsidian' ? 'gem' : 'plug');
      {
        void this.plugin.logos.logo(r.name === 'obsidian' ? 'obsidian.md' : domainFor(r.name, r.url)).then((src) => {
          if (!src) return;
          logo.empty();
          logo.createEl('img', { attr: { src, alt: '', width: 18, height: 18 } });
        });
      }
      el.createSpan({ cls: 'aic-conn__name', text: r.name === 'obsidian' ? 'Obsidian (built in)' : r.name.replace(/^plugin:[^:]+:/, '').replace(/^claude[._ -]?ai[._ ]+/i, '') });
      const engines = el.createSpan({ cls: 'aic-conn__engines' });
      for (const e of r.engines) engines.createSpan({ cls: 'ik-chip aic-conn__engine', text: e });
      el.createSpan({ cls: 'aic-conn__from', text: r.from });
      el.createSpan({ cls: 'aic-conn__status', text: r.status });
    }

    // The ones added here: what they reach, whether a key is kept, and remove.
    new Setting(container).setName('Added here').setDesc(store.canKeepKeys
      ? "Their keys are in Obsidian's keychain (Settings, General, Keychain), never in a file or a note."
      : 'This Obsidian has no keychain: connectors that need a key need Obsidian 1.11.4 or newer.').setHeading();
    if (!store.all.length) container.createDiv({ cls: 'setting-item-description aic-conn__empty', text: 'None yet.' });
    for (const c of store.all) {
      const keyLine = c.key.place === 'none' ? 'no key needed' : store.hasKey(c.name) ? 'key kept' : 'key missing';
      new Setting(container).setName(c.name).setDesc(`${connectorWhere(c)} · ${keyLine}`)
        .addExtraButton((b) => b.setIcon('key-round').setTooltip('Replace the key').onClick(() => new ConnectorModal(this.plugin, c, () => this.render(container)).open()))
        .addExtraButton((b) => b.setIcon('trash-2').setTooltip(`Remove ${c.name}`).onClick(() => void store.remove(c.name).then(() => {
          new Notice(`${c.name} removed, and its key with it.`);
          this.render(container);
        })));
    }
    new Setting(container).addButton((b) => b.setButtonText('Add a connector').setCta().onClick(() => new ConnectorModal(this.plugin, null, () => this.render(container)).open()));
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
      new Setting(el).setName('Key').setDesc("Kept in Obsidian's keychain. You will not see it here again, and no bot ever does.").addText((t) => {
        t.inputEl.type = 'password';
        t.inputEl.autocomplete = 'off';
        t.setPlaceholder('Paste the key').onChange((v) => (this.key = v));
      });
    }
    const status = el.createDiv({ cls: 'setting-item-description aic-conn__problem' });
    new Setting(el).addButton((b) => b.setButtonText(this.existing ? 'Save the key' : 'Add').setCta().onClick(() => void this.save(status)));
  }

  private async save(status: HTMLElement): Promise<void> {
    const c: Connector = this.existing ?? {
      name: this.name.trim(),
      kind: this.kind,
      ...(this.kind === 'http' ? { url: this.url.trim() } : { command: this.command.trim(), args: this.args.trim() ? this.args.trim().split(/\s+/) : [] }),
      key: { place: this.place, ...(this.keyName.trim() ? { name: this.keyName.trim() } : {}) },
      addedAt: Date.now(),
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
    new Notice(`${c.name} saved. Bots get it in their next chat.`);
    this.close();
    this.done();
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}
