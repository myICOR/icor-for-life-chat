/* The bots of this vault, read from their folders and kept current.
 *
 * The files are the truth: every change the Bots tab or the details page makes
 * is written to a bot's note, `<Name>/<Name>.md` (or the Bots folder's
 * README.md for the order of the sections), and the registry reads the folder
 * again when a file under it changes, whoever changed it. What a bot is DOING
 * (working, needs you) and which session it holds on this computer are the
 * only things kept here.
 *
 * Its conversation is a `conversation` note a day in the conversations folder,
 * with every other conversation, found by the `bot` link in its frontmatter.
 * A folder from before 0.22 (BOT.md, Memory.md, Conversation/) is moved once,
 * through Obsidian's own rename, so every link to those files follows. */

import { Events, Notice, normalizePath, parseYaml, TFile, TFolder } from 'obsidian';
import type { App, TAbstractFile } from 'obsidian';
import {
  BOTS_README, LEAD_DESCRIPTION, LEAD_NAME, LEAD_ROLE, LEGACY_BOT_FILE, LEGACY_CONVERSATION_FOLDER, LEGACY_MEMORY_FILE,
  botFileName, botFolderName, botFrom, isTemporaryBotName, botsRootFor, legacyBotFields, legacyMemoryLine, memoryFileName, newBotFile, newMemoryFile, replaceBody,
  splitFrontmatter, suggestFace, botsFromComputer, readFrontmatter, repairFrontmatter,
} from './format';
import type { Bot } from './format';
import type { PhoneBot } from '../phone/protocol';
import { RECENT_JOURNAL_CHARS, journalFolder, journalHeadings, journalNoteHead, journalPath, renderJournalEntries } from './journal';
import type { JournalEntry } from './journal';
import { byDay, conversationNoteHead, conversationNotePath, dayOf, linkMentions, renderTurns } from './conversation';
import { CARD_CAP, EXCHANGE_CAP, budgetLeft, sameCardContent, sameParty, cardsFor, exchangesBetween, newCardId, openJobsFor, raiseBudget, readExchanges, threadMessages, threadRoot } from './botMessages';
import type { Step } from '../state/steps';
import { PLEDGE_CAP, newPledgeId, openPledgesBy } from './promises';
import type { Pledge } from './promises';
import type { CardKind, Exchange, ExchangeState, ExchangeStore, Party, PersonCard } from './botMessages';
import { lastPersonLine, parseGroupNote, nestedKey, nestedNotePath, nestedUnder, readStore, groupNotePath, groupKey, sessionId, sessionKeyOfNote, sessionNoteHead, sessionNameFromMessage, uniqueName, NEW_SESSION_NAME, NEW_GROUP_NAME } from './sessions';
import type { NestedSession, Group, SessionStoreData, SessionKind, Claim } from './sessions';
import { placementProblem, projectOf, releaseAll, sessionKind } from './tree';
import { archivedSessions, isSessionArchived, isSessionPinned, listedNested, listedTree, namesToTrash, removeSession, restoreSession, sessionNotePaths, setSessionArchived, switcherRows, toggleSessionPin } from './sessionList';
import type { RemovedSession, SwitchRow } from './sessionList';
import { sessionStateOf } from '../state/sessionState';
import type { LoggedTurn } from './conversation';
import { maskSecrets } from '../safety/secrets';
import type { FaceState } from './faceView';
import type { CallRecord } from '../voice/protocol';

/** What a bot is doing right now, as its open chat reports it. */
export interface BotActivity {
  state: FaceState;
  /** Why it needs you, when it does. */
  reason?: string;
  /** The face shape of what it works on right now (src/bots/work.ts), or none. */
  subject?: string | null;
  /** How its last turn ended when not well (1.8.0-test.18): the person stopped it, or an error. Cleared by the next turn. */
  outcome?: 'stopped' | 'failed' | null;
  /** When its current turn began (ms), while it works (1.8.0-test.18): "Working · 2 min". */
  since?: number | null;
}

/** The session a bot holds on this computer, per runtime. */
export interface BotSession {
  provider: string;
  sessionId: string;
}

const README_TEXT = `Your bots, one folder each. A bot is its note, \`<Name>/<Name>.md\` (\`type: bot\`: name, description, face, voice and model as properties; the body is its role in plain words), and \`<Name> memory.md\` (what only it keeps). Its one ongoing conversation is in the conversations folder, one note a day, linked to it by its \`bot\` property. One bot is the lead (lead: true): it opens first and is the only one that makes new bots.

Any AI can be a bot: read its note, its memory and the end of its last conversation note, then answer as that bot.
`;

const today = (): string => dayOf(Date.now());

export class BotRegistry extends Events {
  bots: Bot[] = [];
  sections: string[] = [];
  /** The last line of each bot's conversation, for the Bots tab. */
  readonly lastLines = new Map<string, { text: string; at: number }>();
  readonly activity = new Map<string, BotActivity>();
  /** When each session last did anything this load (2.1.0): the promise watch and the sessions board read it. */
  readonly lastActive = new Map<string, number>();
  /** Replies the person has not seen, by bot id: kept across restarts in bot-state.json (0.37.0). */
  private unreadCounts: Record<string, number> = {};
  /** Each session's last finished step (2.1.4): the Bots list shows it under a working or finished session. Kept across restarts. */
  readonly lastSteps = new Map<string, Step>();
  /** When the person last saw each bot's chat. */
  private seenAt: Record<string, number> = {};
  /** The count a chat had when it was marked read, for the chat to place its "new" line once. */
  private readonly justRead = new Map<string, number>();
  /** Bots on a voice call right now. */
  readonly onCall = new Set<string>();
  sessions: Record<string, BotSession> = {};
  private loaded = false;
  private readonly migrating = new Set<string>();
  private reloadTimer: number | null = null;
  /** True while a rename moves the bot's files: the half-moved state is never read. */
  private renaming = false;
  /**
   * On a paired phone, the computer's bots (src/phone/client.ts cachedBots):
   * the Bots tab lists these instead of this device's copy of the folder,
   * which Sync may not have caught up with. Null: this device's own folder.
   */
  private canon: PhoneBot[] | null = null;

  constructor(private readonly app: App, private readonly sessionsPath: string, private readonly conversationsRoot: () => string) {
    super();
  }

  /** How a note links to a bot: its shortest unique link text. */
  linkText(bot: Bot, from = ''): string {
    const file = this.app.vault.getAbstractFileByPath(bot.file);
    return file instanceof TFile ? this.app.metadataCache.fileToLinktext(file, from, true) : bot.id;
  }

  /** How a note links to any file in the vault, or null when there is none at that path. */
  linkTo(path: string, from = ''): string | null {
    const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
    return file instanceof TFile ? this.app.metadataCache.fileToLinktext(file, from, true) : null;
  }

  /** The Bots folder of this vault, vault-relative. */
  get root(): string {
    const top = this.app.vault.getRoot().children.filter((c): c is TFolder => c instanceof TFolder).map((f) => f.name);
    return normalizePath(botsRootFor(top));
  }

  get lead(): Bot | null {
    return this.bots.find((b) => b.lead && !b.hidden) ?? null;
  }

  byId(id: string | null | undefined): Bot | null {
    return id ? this.bots.find((b) => b.id === id) ?? null : null;
  }

  /** On a paired phone: the computer's bots, listed from now on; null goes back to this device's folder. */
  setCanon(list: PhoneBot[] | null): void {
    if (JSON.stringify(list) === JSON.stringify(this.canon)) return;
    this.canon = list;
    if (this.loaded) void this.reload();
  }

  /** Read every bot and start following changes under the Bots folder. */
  async start(register: (ref: ReturnType<App['vault']['on']>) => void): Promise<void> {
    await this.loadSessions();
    await this.loadNested();
    await this.loadExchanges();
    await this.loadCalls();
    await this.loadState();
    const touched = (path: string, old?: string) => {
      const root = this.root;
      if (path.startsWith(`${root}/`) || path === root || (old && old.startsWith(`${root}/`))) this.scheduleReload();
    };
    register(this.app.vault.on('create', (f) => { touched(f.path); this.noteTouched(f); }));
    register(this.app.vault.on('modify', (f) => { touched(f.path); this.noteTouched(f); }));
    register(this.app.vault.on('delete', (f) => touched(f.path)));
    register(this.app.vault.on('rename', (f, old) => touched(f.path, old)));
    await this.reload();
  }

  private scheduleReload(): void {
    if (this.renaming) return;
    if (this.reloadTimer !== null) window.clearTimeout(this.reloadTimer);
    this.reloadTimer = window.setTimeout(() => {
      this.reloadTimer = null;
      void this.reload();
    }, 250);
  }

  async reload(): Promise<void> {
    const root = this.app.vault.getAbstractFileByPath(this.root);
    const bots: Bot[] = [];
    let sections: string[] = [];
    if (root instanceof TFolder) {
      for (const child of [...root.children]) {
        if (!(child instanceof TFolder)) continue;
        // A phone that follows a computer only reads: a half-synced folder is not migrated here.
        if (!this.canon && !(this.app.vault.getAbstractFileByPath(`${child.path}/${botFileName(child.name)}`) instanceof TFile)) await this.migrate(child);
        const file = this.app.vault.getAbstractFileByPath(`${child.path}/${botFileName(child.name)}`);
        if (!(file instanceof TFile)) continue;
        const text = await this.app.vault.cachedRead(file);
        const { yaml, body } = splitFrontmatter(text);
        // A plain value that breaks YAML is read as if quoted (2.0.7); a frontmatter that still
        // breaks shows the bot by its folder's name.
        const fm = readFrontmatter(yaml, parseYaml);
        bots.push(botFrom(child.name, child.path, fm, body));
      }
      const readme = this.app.vault.getAbstractFileByPath(`${root.path}/${BOTS_README}`);
      if (readme instanceof TFile) {
        const fm: Record<string, unknown> | undefined = this.app.metadataCache.getFileCache(readme)?.frontmatter;
        const raw = fm?.sections;
        if (Array.isArray(raw)) sections = raw.filter((s): s is string => typeof s === 'string' && !!s.trim());
      }
    }
    this.bots = this.canon ? botsFromComputer(this.canon, bots, root instanceof TFolder ? root.path : this.root) : bots;
    this.sections = sections;
    for (const bot of bots) this.lastLines.set(bot.id, await this.readLastLine(bot));
    this.loaded = true;
    this.trigger('changed');
  }

  /**
   * A bot folder from before 0.22, moved to the objects shape: BOT.md becomes
   * `<Name>.md` with `type: bot` and flat properties, Memory.md becomes
   * `<Name> memory.md`, and each note in Conversation/ moves to the
   * conversations folder as a `conversation` linked to the bot. Renamed
   * through Obsidian, so links to the old files follow. A folder without a
   * BOT.md is not a bot and is left alone.
   */
  private async migrate(folder: TFolder): Promise<void> {
    const id = folder.name;
    const legacy = this.app.vault.getAbstractFileByPath(`${folder.path}/${LEGACY_BOT_FILE}`);
    if (!(legacy instanceof TFile) || this.migrating.has(id)) return;
    this.migrating.add(id);
    const named: unknown = this.app.metadataCache.getFileCache(legacy)?.frontmatter?.name;
    const name = typeof named === 'string' && named.trim() ? named.trim() : id;
    const target = `${folder.path}/${botFileName(id)}`;
    try {
      await this.app.fileManager.renameFile(legacy, target);
      const file = this.app.vault.getAbstractFileByPath(target);
      if (file instanceof TFile) {
        await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
          const next: Record<string, unknown> = { type: 'bot', ...fm };
          for (const [k, v] of Object.entries(legacyBotFields(fm, dayOf(legacy.stat.ctime || Date.now())))) {
            if (v === null) delete next[k];
            else next[k] = v;
          }
          for (const k of Object.keys(fm)) delete fm[k];
          Object.assign(fm, next);
        });
      }
      const memory = this.app.vault.getAbstractFileByPath(`${folder.path}/${LEGACY_MEMORY_FILE}`);
      const memoryTarget = `${folder.path}/${memoryFileName(id)}`;
      if (memory instanceof TFile && !this.app.vault.getAbstractFileByPath(memoryTarget)) {
        await this.app.fileManager.renameFile(memory, memoryTarget);
        const moved = this.app.vault.getAbstractFileByPath(memoryTarget);
        if (moved instanceof TFile) {
          // The plugin's own first line names BOT.md; it becomes the new one, which links the bot. A line anyone else wrote stays.
          const before = legacyMemoryLine(name);
          let swapped = false;
          await this.app.vault.process(moved, (text) => {
            if (!text.startsWith(before)) return text;
            swapped = true;
            return newMemoryFile(id, name) + text.slice(before.length);
          });
          if (!swapped) await this.app.fileManager.processFrontMatter(moved, (fm: Record<string, unknown>) => (fm.bot = `[[${id}]]`));
        }
      } else if (!memory) {
        await this.app.vault.create(memoryTarget, newMemoryFile(id, name));
      }
      await this.moveConversations(folder, id, name);
    } catch (error) {
      console.warn(`[icor-for-life-chat] Could not move the bot "${id}" to its new files`, error);
    } finally {
      this.migrating.delete(id);
    }
  }

  private async moveConversations(folder: TFolder, id: string, name: string): Promise<void> {
    const prefix = `${folder.path}/${LEGACY_CONVERSATION_FOLDER}/`;
    const notes = this.app.vault.getFiles().filter((f) => f.path.startsWith(prefix) && f.extension === 'md');
    const root = this.conversationsRoot();
    const link = id === name ? id : `${id}|${name}`;
    for (const note of notes) {
      const day = /^(\d{4}-\d{2}-\d{2})/.exec(note.basename)?.[1] ?? dayOf(note.stat.ctime);
      let path = normalizePath(conversationNotePath(root, name, day));
      if (this.app.vault.getAbstractFileByPath(path)) path = path.replace(/\.md$/, ' (moved).md');
      await this.ensureFolder(path.slice(0, path.lastIndexOf('/')));
      await this.app.fileManager.renameFile(note, path);
      const moved = this.app.vault.getAbstractFileByPath(path);
      if (!(moved instanceof TFile)) continue;
      await this.app.vault.process(moved, (text) => text.replace(new RegExp(`^\\*\\*${escapeRe(name)}\\*\\* · `, 'gm'), `**[[${link}]]** · `));
      await this.app.fileManager.processFrontMatter(moved, (fm: Record<string, unknown>) => {
        const date = typeof fm.date === 'string' ? fm.date : day;
        const provider = fm.provider;
        for (const k of Object.keys(fm)) delete fm[k];
        fm.type = 'conversation';
        fm.date = date;
        fm.bot = `[[${id}]]`;
        if (provider) fm.provider = provider;
        fm.created = date;
      });
    }
    const left = this.app.vault.getAbstractFileByPath(`${folder.path}/${LEGACY_CONVERSATION_FOLDER}`);
    if (left instanceof TFolder && !this.app.vault.getFiles().some((f) => f.path.startsWith(prefix))) {
      try {
        await this.app.fileManager.trashFile(left);
      } catch {
        // An empty folder left behind is harmless.
      }
    }
  }
  get isLoaded(): boolean {
    return this.loaded;
  }

  /* ---------------------------------------------------------------- write */

  private async ensureFolder(path: string): Promise<void> {
    const parts = normalizePath(path).split('/');
    let at = '';
    for (const part of parts) {
      at = at ? `${at}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(at)) await this.app.vault.createFolder(at);
    }
  }

  /** A new bot. The first bot in a vault becomes the lead. Returns its id. */
  async create(input: { name: string; description: string; section?: string | null; role?: string }): Promise<string> {
    const root = this.root;
    await this.ensureFolder(root);
    if (!this.app.vault.getAbstractFileByPath(`${root}/${BOTS_README}`)) {
      await this.app.vault.create(`${root}/${BOTS_README}`, README_TEXT);
    }
    const taken = this.bots.map((b) => b.id);
    const id = botFolderName(input.name, taken);
    const folder = `${root}/${id}`;
    await this.ensureFolder(folder);
    const lead = !this.lead;
    const name = input.name.trim() || id;
    await this.app.vault.create(
      `${folder}/${botFileName(id)}`,
      newBotFile({
        name,
        description: input.description.trim(),
        face: lead ? 'holista' : suggestFace(`${input.name} ${input.description} ${input.role ?? ''}`),
        lead,
        section: input.section ?? null,
        created: today(),
        role: input.role,
      }),
    );
    await this.app.vault.create(`${folder}/${memoryFileName(id)}`, newMemoryFile(id, name));
    await this.reload();
    return id;
  }

  /**
   * A bot renamed for real: its note, its memory and its folder take the new
   * name, and so do its conversation notes named after it (`2026-11-29 Larry
   * conversation.md`). Everything moves through Obsidian, so every `[[Larry]]`
   * becomes `[[Holista]]` (when the vault updates links, the default), and its
   * session, its face's state and the tabs open on it follow. Returns the new id.
   */
  async rename(bot: Bot, to: string): Promise<string> {
    const name = to.replace(/[\\/:*?"<>|#^[\]]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!name) throw new Error('A bot needs a name.');
    if (name === bot.id && name === bot.name) return bot.id;
    const clash = this.bots.find((b) => b.id !== bot.id && (b.id.toLowerCase() === name.toLowerCase() || b.name.toLowerCase() === name.toLowerCase()));
    if (clash) throw new Error(`There is already a bot called ${clash.name}.`);
    const from = bot.id;
    const oldFolder = bot.file.slice(0, bot.file.lastIndexOf('/'));
    const newFolder = `${oldFolder.slice(0, oldFolder.lastIndexOf('/'))}/${name}`;
    if (name.toLowerCase() !== from.toLowerCase() && this.app.vault.getAbstractFileByPath(newFolder)) throw new Error(`${newFolder} already exists.`);
    const fm = this.app.fileManager;
    const move = async (path: string, target: string): Promise<void> => {
      const f = this.app.vault.getAbstractFileByPath(path);
      if (f && path !== target && !this.app.vault.getAbstractFileByPath(target)) await fm.renameFile(f, target);
    };
    // Its notes, and the ones whose `bot` names it but resolves to another note of the same name (a vault with an older Larry.md).
    const notes = [...new Set([...this.conversationNotes(bot), ...this.notesNaming(from)])];
    this.renaming = true;
    try {
      // The note first: its links follow, then the memory and the notes named after the bot.
      await move(bot.file, `${oldFolder}/${botFileName(name)}`);
      await move(bot.memoryFile, `${oldFolder}/${memoryFileName(name)}`);
      const named = new RegExp(`^(\\d{4}-\\d{2}-\\d{2}) ${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} conversation$`);
      for (const note of notes) {
        const m = named.exec(note.basename);
        if (m) await move(note.path, `${note.parent?.path ?? ''}/${m[1]} ${name} conversation.md`);
      }
      // Its journal notes carry its name too; they move with its folder.
      const journalNamed = new RegExp(`^(\\d{4}-\\d{2}-\\d{2}) ${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} journal$`);
      for (const note of this.journalNotes(bot)) {
        const m = journalNamed.exec(note.basename);
        if (m) await move(note.path, `${note.parent?.path ?? ''}/${m[1]} ${name} journal.md`);
      }
      if (newFolder !== oldFolder) await move(oldFolder, newFolder);
      const file = this.app.vault.getAbstractFileByPath(`${newFolder}/${botFileName(name)}`);
      if (file instanceof TFile) {
        /* The old name stays in `aliases` (09 AI/Bots/README.md), so `[[Larry]]` written anywhere still finds the bot;
           a temporary "New bot" is not kept (1.8.0-test.27): it is the next new bot's name. */
        const old = bot.name;
        await fm.processFrontMatter(file, (front: Record<string, unknown>) => {
          front.name = name;
          if (old && old !== name && !isTemporaryBotName(old)) {
            const have = Array.isArray(front.aliases) ? (front.aliases as unknown[]).filter((a): a is string => typeof a === 'string') : typeof front.aliases === 'string' ? [front.aliases] : [];
            front.aliases = [...new Set([...have, old])].filter((a) => a !== name);
          }
        });
        // Every conversation of the bot points at the renamed note, whatever its old link resolved to.
        for (const note of notes) {
          const now = this.app.vault.getAbstractFileByPath(note.path) instanceof TFile ? note : null;
          if (!now) continue;
          const link = this.app.metadataCache.fileToLinktext(file, now.path, true);
          await fm.processFrontMatter(now, (front: Record<string, unknown>) => { front.bot = `[[${link}]]`; });
          await this.app.vault.process(now, (t) => t.replace(new RegExp(`^\\*\\*\\[\\[${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]\\]\\*\\* · `, 'gm'), `**[[${link}]]** · `));
        }
      }
    } finally {
      this.renaming = false;
    }
    if (from !== name) {
      for (const map of [this.lastLines, this.activity] as Array<Map<string, unknown>>) {
        if (map.has(from)) {
          map.set(name, map.get(from));
          map.delete(from);
        }
      }
      if (this.onCall.delete(from)) this.onCall.add(name);
      for (const rec of [this.unreadCounts, this.seenAt]) {
        if (from in rec) {
          rec[name] = rec[from]!;
          delete rec[from];
        }
      }
      void this.saveState();
      const session = this.sessions[from];
      if (session) {
        await this.rememberSession(from, null);
        await this.rememberSession(name, session);
      }
    }
    await this.reload();
    this.trigger('renamed', from, name);
    return name;
  }

  /** Holista, the lead a vault starts with (the clover face, see create), role written. Returns her id. */
  async createLead(): Promise<string> {
    const id = await this.create({ name: LEAD_NAME, description: LEAD_DESCRIPTION });
    const bot = this.byId(id);
    if (bot) await this.setRole(bot, LEAD_ROLE);
    return id;
  }

  /** Change properties on a bot's note; null removes a field. Making a bot the lead takes it off the other. */
  async update(bot: Bot, patch: Record<string, unknown>): Promise<void> {
    try {
      if (patch.lead === true) {
        for (const other of this.bots) if (other.id !== bot.id && other.lead) await this.writeFields(other, { lead: null });
      }
      await this.writeFields(bot, patch);
    } catch (e) {
      // Never fail quietly (2.0.7: a colour pick did nothing and said nothing).
      new Notice(`Could not save ${bot.name}'s note: ${e instanceof Error ? e.message : String(e)}`);
    }
    await this.reload();
  }

  private async writeFields(bot: Bot, patch: Record<string, unknown>): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(bot.file);
    if (!(file instanceof TFile)) return;
    await this.repairNote(file);
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === undefined || (v === false && (k === 'lead' || k === 'hidden'))) delete fm[k];
        else fm[k] = v;
      }
    });
  }

  /**
   * Obsidian refuses to write properties into a frontmatter YAML cannot read. A bot note
   * whose plain value carries a second ": " (written by hand or by an AI) gets only those
   * values quoted first; every other line and the body stay byte for byte.
   */
  private async repairNote(file: TFile): Promise<void> {
    const { yaml } = splitFrontmatter(await this.app.vault.read(file));
    if (yaml === null) return;
    const fixed = repairFrontmatter(yaml, parseYaml);
    if (fixed === null) return;
    await this.app.vault.process(file, (text) => {
      const now = splitFrontmatter(text);
      return now.yaml === yaml ? text.replace(yaml, () => fixed) : text;
    });
  }

  /** New `order` values for several bots at once (a drag), and optionally a new section for one. */
  async reorder(orders: Map<string, number>, moved?: { id: string; section: string | null; pinned: boolean }): Promise<void> {
    for (const [id, order] of orders) {
      const bot = this.byId(id);
      if (!bot) continue;
      const patch: Record<string, unknown> = { order };
      if (moved && moved.id === id) {
        patch.section = moved.section;
        patch.pinned = moved.pinned;
      }
      await this.writeFields(bot, patch);
    }
    await this.reload();
  }

  /** The order of the sections, kept in the Bots folder's README.md. */
  async saveSections(order: string[]): Promise<void> {
    const root = this.root;
    await this.ensureFolder(root);
    let readme = this.app.vault.getAbstractFileByPath(`${root}/${BOTS_README}`);
    if (!(readme instanceof TFile)) readme = await this.app.vault.create(`${root}/${BOTS_README}`, README_TEXT);
    if (!(readme instanceof TFile)) return;
    await this.app.fileManager.processFrontMatter(readme, (fm: Record<string, unknown>) => {
      fm.sections = order;
    });
    this.sections = order;
    this.trigger('changed');
  }

  /** A section is renamed on every bot in it, and in the saved order. */
  async renameSection(from: string, to: string): Promise<void> {
    const name = to.trim();
    if (!name || name === from) return;
    for (const bot of this.bots) if (bot.section === from) await this.writeFields(bot, { section: name });
    await this.saveSections(this.sections.map((s) => (s === from ? name : s)));
    await this.reload();
  }

  /** The role: the body of its note, its properties untouched. */
  async setRole(bot: Bot, role: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(bot.file);
    if (!(file instanceof TFile)) return;
    await this.app.vault.process(file, (text) => replaceBody(text, role));
    await this.reload();
  }

  /* ----------------------------------------------------------------- read */

  async readMemory(bot: Bot): Promise<string> {
    const file = this.app.vault.getAbstractFileByPath(bot.memoryFile);
    return file instanceof TFile ? this.app.vault.cachedRead(file) : '';
  }

  /** The bot's conversation notes, newest first: every note in the conversations folder whose `bot` links to it. */
  conversationNotes(bot: Bot): TFile[] {
    const root = normalizePath(this.conversationsRoot());
    const out: TFile[] = [];
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (!f.path.startsWith(`${root}/`)) continue;
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      const raw: unknown = fm?.bot;
      if (typeof raw !== 'string') continue;
      // A nested session's or a group's note is not the bot's main conversation (1.8.0-test.3).
      if (typeof fm?.session === 'string' && fm.session) continue;
      const link = /^\[\[([^\]|#]+)/.exec(raw.trim())?.[1] ?? raw.trim();
      const dest = this.app.metadataCache.getFirstLinkpathDest(link, f.path);
      if (dest ? dest.path === bot.file : link === bot.id) out.push(f);
    }
    return out.sort((a, b) => b.basename.localeCompare(a.basename));
  }

  /** Conversation notes whose `bot` is written as this name, wherever the link resolves. */
  private notesNaming(id: string): TFile[] {
    const root = normalizePath(this.conversationsRoot());
    return this.app.vault.getMarkdownFiles().filter((f) => {
      if (!f.path.startsWith(`${root}/`)) return false;
      const raw: unknown = this.app.metadataCache.getFileCache(f)?.frontmatter?.bot;
      if (typeof raw !== 'string') return false;
      const link = /^\[\[([^\]|#]+)/.exec(raw.trim())?.[1] ?? raw.trim();
      return link.split('/').pop()?.toLowerCase() === id.toLowerCase();
    });
  }

  /** The end of the conversation so far, for a session that starts fresh. */
  async readRecent(bot: Bot, chars: number): Promise<string> {
    let out = '';
    for (const file of this.conversationNotes(bot)) {
      const body = splitFrontmatter(await this.app.vault.cachedRead(file)).body;
      out = `${body.trim()}\n\n${out}`;
      if (out.length >= chars) break;
    }
    return out.length > chars ? out.slice(out.length - chars) : out;
  }

  private async readLastLine(bot: Bot): Promise<{ text: string; at: number }> {
    const newest = this.conversationNotes(bot)[0];
    if (!newest) return { text: bot.description, at: 0 };
    // The person's own last words, never the bot's (a bot's claim is not a fact the sidebar may print).
    const yours = lastPersonLine(await this.app.vault.cachedRead(newest));
    return { text: yours ? `You: ${yours}` : bot.description, at: newest.stat.mtime };
  }

  /** Append turns to the bot's conversation, one note per day, its name and the notes it names as links. */
  async appendConversation(bot: Bot, turns: readonly LoggedTurn[], provider: string): Promise<void> {
    for (const { day, turns: dayTurns } of byDay(turns)) {
      const path = this.notePath(bot, day);
      const link = this.linkText(bot, path);
      const text = maskSecrets(renderTurns(dayTurns, { botLink: link, linkify: (t) => this.linkify(t, path) }));
      if (!text.trim()) continue;
      const existing = this.app.vault.getAbstractFileByPath(path);
      if (existing instanceof TFile) {
        await this.app.vault.append(existing, `\n${text}`);
      } else {
        await this.ensureFolder(path.slice(0, path.lastIndexOf('/')));
        await this.app.vault.create(path, `${conversationNoteHead({ day, provider, botLink: `[[${link}]]` })}${text}`);
      }
    }
    this.lastLines.set(bot.id, await this.readLastLine(bot));
    this.trigger('changed');
  }

  /* -------------------------------------------------------------- journal */

  /** The bot's journal notes, newest first. */
  journalNotes(bot: Bot): TFile[] {
    const folder = `${normalizePath(journalFolder(bot.folder))}/`;
    return this.app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(folder)).sort((a, b) => b.basename.localeCompare(a.basename));
  }

  /** The end of the bot's journal, newest note last, so it does not write the same insight twice. */
  async recentJournal(bot: Bot, chars = RECENT_JOURNAL_CHARS): Promise<string> {
    let out = '';
    for (const file of this.journalNotes(bot)) {
      const body = splitFrontmatter(await this.app.vault.cachedRead(file)).body.trim();
      out = `${body}\n\n${out}`;
      if (out.length >= chars) break;
    }
    return out.length > chars ? out.slice(out.length - chars) : out.trim();
  }

  /** The newest entries across its journal: day, time and title. */
  async journalHeadlines(bot: Bot, max = 5): Promise<Array<{ day: string; time: string; title: string; path: string }>> {
    const out: Array<{ day: string; time: string; title: string; path: string }> = [];
    for (const file of this.journalNotes(bot)) {
      const day = /^(\d{4}-\d{2}-\d{2})/.exec(file.basename)?.[1] ?? '';
      for (const h of journalHeadings(await this.app.vault.cachedRead(file), day)) out.push({ ...h, path: file.path });
      if (out.length >= max) break;
    }
    return out.slice(0, max);
  }

  /** New entries into the bot's journal note for the day they were written, linked to the conversation they came from. */
  async appendJournal(bot: Bot, entries: readonly JournalEntry[], at: number): Promise<string | null> {
    if (!entries.length) return null;
    const day = dayOf(at);
    const path = normalizePath(journalPath(bot.folder, bot.name, day));
    const conversation = this.conversationNotes(bot).find((f) => f.basename.startsWith(`${day} `));
    const from = conversation ? this.app.metadataCache.fileToLinktext(conversation, path, true) : null;
    const text = maskSecrets(this.linkify(renderJournalEntries(entries, at, from), path));
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) {
      await this.app.vault.append(existing, `\n${text}`);
    } else {
      await this.ensureFolder(path.slice(0, path.lastIndexOf('/')));
      await this.app.vault.create(path, `${journalNoteHead(`[[${this.linkText(bot, path)}]]`, day)}${text}`);
    }
    this.trigger('journal', bot.id);
    return path;
  }

  /** Where a bot's note for a day is: the one it already has that day, else a new one named after it. */
  private notePath(bot: Bot, day: string): string {
    const have = this.conversationNotes(bot).find((f) => f.basename.startsWith(`${day} `));
    return have ? have.path : normalizePath(conversationNotePath(this.conversationsRoot(), bot.name, day));
  }

  /** `@path` and `@Bot` in a message as links to what they name, when it exists. */
  linkify(text: string, from: string): string {
    return linkMentions(text, (raw) => {
      const bot = this.bots.find((b) => b.name.toLowerCase() === raw.toLowerCase() || b.id.toLowerCase() === raw.toLowerCase());
      if (bot) return this.linkText(bot, from);
      const dest = this.app.vault.getAbstractFileByPath(normalizePath(raw)) ?? this.app.metadataCache.getFirstLinkpathDest(raw, from);
      return dest instanceof TFile ? this.app.metadataCache.fileToLinktext(dest, from, dest.extension === 'md') : null;
    });
  }

  /* ------------------------------------------- when each session last changed (1.8.0-test.22, ICOR-72) */

  /** By session key (the bot, `<bot>#<id>`, `group:<id>`): a message in its notes, its start, a new state. In memory;
   *  read once from the conversation notes' times, then kept up to date. The App navigation lists the newest first. */
  private readonly touched = new Map<string, number>();
  private touchedPrimed = false;

  /** When a session last changed (ms), or null when nothing says so. */
  touchedAt(key: string): number | null {
    this.primeTouched();
    return this.touched.get(key) ?? null;
  }

  private touch(key: string, at = Date.now()): boolean {
    if ((this.touched.get(key) ?? -Infinity) >= at) return false;
    this.touched.set(key, at);
    return true;
  }

  private primeTouched(): void {
    if (this.touchedPrimed || !this.loaded) return;
    this.touchedPrimed = true;
    const root = `${normalizePath(this.conversationsRoot())}/`;
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (!f.path.startsWith(root)) continue;
      const key = sessionKeyOfNote(f.basename, this.sessionData, this.bots);
      if (key) this.touch(key, f.stat.mtime);
    }
  }

  /** A conversation note was written: its session changed now (a new message), and the navigation hears it. */
  private noteTouched(f: TAbstractFile): void {
    if (!(f instanceof TFile) || f.extension !== 'md') return;
    if (!f.path.startsWith(`${normalizePath(this.conversationsRoot())}/`)) return;
    const key = sessionKeyOfNote(f.basename, this.sessionData, this.bots);
    if (key && this.touch(key, Math.max(Date.now(), f.stat.mtime))) this.trigger('touched', key);
  }

  /* ------------------------------------------------------------- activity */

  /** What a bot is doing; `unread` adds one reply the person has not seen. */
  setActivity(id: string, activity: BotActivity, unread = false): void {
    this.lastActive.set(id, Date.now());
    const before = this.activity.get(id);
    // A turn's start is kept while it works, so "Working · 2 min" counts from the turn, not from its last tool (1.8.0-test.18).
    const working = activity.state === 'work' || activity.state === 'think' || activity.state === 'need';
    const wasWorking = before?.state === 'work' || before?.state === 'think' || before?.state === 'need';
    if (working && activity.since === undefined) activity = { ...activity, since: wasWorking ? (before?.since ?? Date.now()) : Date.now() };
    if (before?.state === activity.state && before.reason === activity.reason && (before.subject ?? null) === (activity.subject ?? null) && (before.outcome ?? null) === (activity.outcome ?? null) && !unread) return;
    // A new state is shown by its shape only: the navigation's order follows messages and starts, so a row never jumps
    // while it works or waits (the review of 1.8.0-test.22).
    this.activity.set(id, activity);
    if (unread) {
      this.unreadCounts[id] = (this.unreadCounts[id] ?? 0) + 1;
      void this.saveState();
    }
    this.trigger('activity', id);
  }

  /** A session finished a step (2.1.4): its row shows it. Saved now and then, not on every step. */
  setLastStep(id: string, step: Step): void {
    this.lastSteps.set(id, step);
    this.lastActive.set(id, step.at);
    this.trigger('activity', id);
    if (this.stepSave === null) {
      this.stepSave = window.setTimeout(() => {
        this.stepSave = null;
        void this.saveState();
      }, 5000);
    }
  }

  private stepSave: number | null = null;

  /** How many replies of this bot the person has not seen. */
  unreadCount(id: string): number {
    return this.unreadCounts[id] ?? 0;
  }

  /** The bots that wait on the person (a question or an OK), in the order they are listed. */
  needsYou(): Bot[] {
    return this.bots.filter((b) => this.activity.get(b.id)?.state === 'need');
  }

  setOnCall(id: string, on: boolean): void {
    if (on === this.onCall.has(id)) return;
    if (on) this.onCall.add(id);
    else this.onCall.delete(id);
    this.trigger('activity', id);
  }

  /** A block of text (a finished call) into the bot's conversation note for the day it happened. */
  async appendBlock(bot: Bot, text: string, at: number, provider: string): Promise<void> {
    const day = dayOf(at);
    const path = this.notePath(bot, day);
    const body = maskSecrets(text);
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) {
      await this.app.vault.append(existing, `\n${body}`);
    } else {
      await this.ensureFolder(path.slice(0, path.lastIndexOf('/')));
      await this.app.vault.create(path, `${conversationNoteHead({ day, provider, botLink: `[[${this.linkText(bot, path)}]]` })}${body}`);
    }
    this.lastLines.set(bot.id, await this.readLastLine(bot));
    this.trigger('changed');
  }

  /** The person sees the bot's chat: its count goes, and the chat may still place its "new" line from it once. */
  markRead(id: string): void {
    this.seenAt[id] = Date.now();
    const n = this.unreadCounts[id] ?? 0;
    if (!n) return;
    this.justRead.set(id, n);
    delete this.unreadCounts[id];
    void this.saveState();
    this.trigger('activity', id);
  }

  /** How many replies were new when the chat was last marked read, handed over once. */
  takeJustRead(id: string): number {
    const n = this.justRead.get(id) ?? 0;
    this.justRead.delete(id);
    return n;
  }

  private get statePath(): string {
    return this.sessionsPath.replace(/[^/]+$/, 'bot-state.json');
  }

  private async loadState(): Promise<void> {
    try {
      const adapter = this.app.vault.adapter;
      if (!(await adapter.exists(this.statePath))) return;
      const raw = JSON.parse(await adapter.read(this.statePath)) as { unread?: unknown; seenAt?: unknown; steps?: unknown };
      const nums = (v: unknown): Record<string, number> => {
        const out: Record<string, number> = {};
        if (v && typeof v === 'object') for (const [k, n] of Object.entries(v as Record<string, unknown>)) if (typeof n === 'number' && n > 0) out[k] = n;
        return out;
      };
      this.unreadCounts = nums(raw.unread);
      this.seenAt = nums(raw.seenAt);
      if (raw.steps && typeof raw.steps === 'object') {
        for (const [k, v] of Object.entries(raw.steps as Record<string, unknown>)) {
          const st = v as { text?: unknown; at?: unknown; ok?: unknown };
          if (st && typeof st.text === 'string' && typeof st.at === 'number') this.lastSteps.set(k, { text: st.text, at: st.at, ok: st.ok !== false });
        }
      }
    } catch {
      this.unreadCounts = {};
      this.seenAt = {};
    }
  }

  private async saveState(): Promise<void> {
    try {
      await this.app.vault.adapter.write(this.statePath, JSON.stringify({ unread: this.unreadCounts, seenAt: this.seenAt, steps: Object.fromEntries(this.lastSteps) }));
    } catch {
      // Kept for this run.
    }
  }

  /* ---------------------------------------------------------------- calls */

  /** Calls that ended since the person last wrote to the bot, by bot id: drawn in the feed, and sent along with the next message. */
  private calls: Record<string, CallRecord[]> = {};
  private get callsPath(): string {
    return this.sessionsPath.replace(/[^/]+$/, 'bot-calls.json');
  }

  private async loadCalls(): Promise<void> {
    try {
      const adapter = this.app.vault.adapter;
      if (!(await adapter.exists(this.callsPath))) return;
      const raw = JSON.parse(await adapter.read(this.callsPath)) as unknown;
      if (!raw || typeof raw !== 'object') return;
      const out: Record<string, CallRecord[]> = {};
      for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
        if (!Array.isArray(v)) continue;
        out[id] = v.filter((c): c is CallRecord => !!c && typeof c === 'object' && typeof (c as CallRecord).startedAt === 'number' && Array.isArray((c as CallRecord).lines));
      }
      this.calls = out;
    } catch {
      this.calls = {};
    }
  }

  private async saveCalls(): Promise<void> {
    try {
      await this.app.vault.adapter.write(this.callsPath, JSON.stringify(this.calls));
    } catch {
      // Kept for this run; the call itself is in the conversation note either way.
    }
  }

  /** A call that just ended, kept until the next message to the bot (at most the last ten, each at most 200 lines). */
  async addCall(id: string, call: CallRecord): Promise<void> {
    const list = [...(this.calls[id] ?? []), { ...call, lines: call.lines.slice(-200) }].slice(-10);
    this.calls[id] = list;
    await this.saveCalls();
  }

  /** The calls still waiting to go along with a message. */
  callsFor(id: string): readonly CallRecord[] {
    return this.calls[id] ?? [];
  }

  /** The waiting calls, handed over and forgotten: they travel with the message now. */
  async takeCalls(id: string): Promise<CallRecord[]> {
    const list = this.calls[id] ?? [];
    if (!list.length) return [];
    delete this.calls[id];
    await this.saveCalls();
    return list;
  }

  /* ------------------------------------------------------------- sessions */

  private async loadSessions(): Promise<void> {
    try {
      const adapter = this.app.vault.adapter;
      if (!(await adapter.exists(this.sessionsPath))) return;
      const raw = JSON.parse(await adapter.read(this.sessionsPath)) as unknown;
      if (!raw || typeof raw !== 'object') return;
      const out: Record<string, BotSession> = {};
      for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
        const s = v as { provider?: unknown; sessionId?: unknown };
        if (typeof s?.provider === 'string' && typeof s.sessionId === 'string') out[id] = { provider: s.provider, sessionId: s.sessionId };
      }
      this.sessions = out;
    } catch {
      this.sessions = {};
    }
  }

  /* ------------------------------------------- nested sessions and groups */

  /** The plugin's own record of nested sessions and groups: the only thing that makes one exist. */
  sessionData: SessionStoreData = { nested: [], groups: [] };

  private get nestedPath(): string {
    return this.sessionsPath.replace(/[^/]+$/, 'nested-sessions.json');
  }

  private async loadNested(): Promise<void> {
    try {
      const adapter = this.app.vault.adapter;
      this.sessionData = (await adapter.exists(this.nestedPath)) ? readStore(JSON.parse(await adapter.read(this.nestedPath))) : { nested: [], groups: [] };
    } catch {
      this.sessionData = { nested: [], groups: [] };
    }
  }

  private async saveNested(): Promise<void> {
    try {
      await this.app.vault.adapter.write(this.nestedPath, JSON.stringify(this.sessionData, null, 2));
    } catch {
      // Kept for this run.
    }
    this.trigger('changed');
  }

  /** A bot's nested sessions, the newest first. */
  nestedOf(bot: string): NestedSession[] {
    return nestedUnder(this.sessionData, bot);
  }

  nested(bot: string, id: string): NestedSession | null {
    return this.sessionData.nested.find((n) => n.bot === bot && n.id === id) ?? null;
  }

  /** Make a nested session of a bot. The name is required and says what it narrows down to. */
  async createNested(bot: Bot, name: string, startedBy: 'person' | 'bot', group?: string, autoName = false, place: Pick<NestedSession, 'kind' | 'parent' | 'team' | 'serves'> = {}): Promise<NestedSession> {
    const taken = this.sessionData.nested.filter((n) => n.bot === bot.id).map((n) => n.id);
    const n: NestedSession = {
      id: sessionId(name, taken), bot: bot.id, name, provider: null, sessionId: null, createdAt: Date.now(), startedBy, ...(group ? { group } : {}), ...(autoName ? { autoName: true } : {}),
      ...(place.kind ? { kind: place.kind } : {}), ...(place.parent ? { parent: place.parent } : {}), ...(place.team ? { team: place.team } : {}), ...(place.serves ? { serves: place.serves } : {}),
    };
    this.sessionData.nested.push(n);
    this.touch(nestedKey(bot.id, n.id), n.createdAt);
    await this.saveNested();
    return n;
  }

  /* ------------------------------------- Agent Projects and Tasks (2.3.0) */

  /** Make a session a project or a task under a project; a sentence why not, else null. */
  async placeNested(bot: string, id: string, kind: SessionKind, parent: string | null): Promise<string | null> {
    const n = this.nested(bot, id);
    if (!n) return 'That session is no longer in the list.';
    const problem = placementProblem(this.sessionData.nested, n, kind, parent);
    if (problem) return problem;
    n.kind = kind;
    if (kind === 'task' && parent) n.parent = parent;
    else delete n.parent;
    await this.saveNested();
    return null;
  }

  /** The work handed to a task with its brief, when that is this message. */
  taskOfHandover(exchange: string): NestedSession | null {
    return this.sessionData.nested.find((n) => n.handover === exchange) ?? null;
  }

  /** Remember the message that handed a task its work. */
  async setHandover(bot: string, id: string, exchange: string): Promise<void> {
    const n = this.nested(bot, id);
    if (!n) return;
    n.handover = exchange;
    await this.saveNested();
  }

  /** A task reported done: it closes (archived, its claims let go); it can be reopened from the archive. */
  async closeTask(bot: string, id: string): Promise<void> {
    const n = this.nested(bot, id);
    if (!n) return;
    const key = nestedKey(bot, id);
    n.closedAt = Date.now();
    setSessionArchived(this.sessionData, key, true);
    for (const [scope, list] of Object.entries(this.sessionData.claims ?? {})) {
      const kept = releaseAll(list, key);
      if (kept.length) this.sessionData.claims![scope] = kept;
      else delete this.sessionData.claims![scope];
    }
    await this.saveNested();
  }

  /** A closed task back on the list, open again. */
  async reopenTask(bot: string, id: string): Promise<void> {
    const n = this.nested(bot, id);
    if (!n) return;
    delete n.closedAt;
    setSessionArchived(this.sessionData, nestedKey(bot, id), false);
    await this.saveNested();
  }

  /** What a project holds for its tasks. */
  claimsOf(projectKey: string): Claim[] {
    return [...(this.sessionData.claims?.[projectKey] ?? [])];
  }

  async setClaims(projectKey: string, list: Claim[]): Promise<void> {
    if (list.length) (this.sessionData.claims ??= {})[projectKey] = list;
    else if (this.sessionData.claims) delete this.sessionData.claims[projectKey];
    await this.saveNested();
  }

  /** A nested session's SDK session, so it resumes. */
  async rememberNested(bot: string, id: string, session: BotSession): Promise<void> {
    const n = this.nested(bot, id);
    if (!n || (n.sessionId === session.sessionId && n.provider === session.provider)) return;
    n.sessionId = session.sessionId;
    n.provider = session.provider;
    await this.saveNested();
  }

  async renameNested(bot: string, id: string, name: string): Promise<void> {
    const n = this.nested(bot, id);
    if (!n) return;
    if (n.name !== name) n.formerNames = [...new Set([...(n.formerNames ?? []), n.name])].filter((x) => x !== name);
    n.name = name;
    delete n.autoName;
    await this.saveNested();
  }

  /** A session started at once as "New session" (1.8.0-test.27): made under the bot, named by its first message. */
  async createUnnamedNested(bot: Bot, place: Pick<NestedSession, 'kind' | 'parent'> = {}): Promise<NestedSession> {
    const names = this.sessionData.nested.filter((n) => n.bot === bot.id).map((n) => n.name);
    const base = place.kind === 'task' ? 'New task' : place.kind === 'project' ? 'New project' : NEW_SESSION_NAME;
    return this.createNested(bot, uniqueName(base, names), 'person', undefined, true, place);
  }

  /**
   * The person's first message names a session still called "New session" (1.8.0-test.27): its first words, made
   * unique under the bot. Done before the message is written, so its day notes carry the name from the start. Returns
   * the new name, or null when nothing changed.
   */
  async nameNestedFromMessage(bot: string, id: string, text: string): Promise<string | null> {
    const n = this.nested(bot, id);
    if (!n?.autoName) return null;
    const words = sessionNameFromMessage(text);
    if (!words) return null;
    const name = uniqueName(words, this.sessionData.nested.filter((x) => x.bot === bot && x.id !== id).map((x) => x.name));
    n.name = name;
    delete n.autoName;
    await this.saveNested();
    return name;
  }

  /** Take a nested session off the list. Its conversation notes and its SDK session stay where they are. */
  async removeNested(bot: string, id: string): Promise<void> {
    this.sessionData.nested = this.sessionData.nested.filter((n) => !(n.bot === bot && n.id === id));
    await this.saveNested();
  }

  /* ------------------------------------------- pin, archive, delete (1.8.0-test.24, ICOR-73) */

  /** The nested sessions the Bots tab lists under a bot: not archived, pinned first, then the most recent. */
  listedNestedOf(bot: string): NestedSession[] {
    return listedNested(this.sessionData, bot, (k) => this.touchedAt(k));
  }

  /** The Bots tab's rows under a bot in tree order (2.3.0): projects, each followed by its tasks. */
  listedTreeOf(bot: string): Array<{ n: NestedSession; level: 1 | 2 }> {
    return listedTree(this.sessionData, bot, (k) => this.touchedAt(k));
  }

  /** The header's switcher rows for a bot: main chat and nested sessions, pinned first, then the most recent. */
  switcherOf(bot: Bot, current: string | null): SwitchRow[] {
    return switcherRows({ bot: { id: bot.id, name: bot.name }, data: this.sessionData, touchedAt: (k) => this.touchedAt(k), state: (k) => sessionStateOf(this.activity.get(k)), current });
  }

  isPinned(key: string): boolean {
    return isSessionPinned(this.sessionData, key);
  }

  isArchived(key: string): boolean {
    return isSessionArchived(this.sessionData, key);
  }

  /** Pin or unpin a session (a main chat too); returns whether it is pinned now. */
  async togglePinned(key: string): Promise<boolean> {
    const on = toggleSessionPin(this.sessionData, key);
    await this.saveNested();
    return on;
  }

  /** Archive or restore a nested session: off the lists, its notes and its SDK session untouched. */
  async setArchived(key: string, on: boolean): Promise<void> {
    if (setSessionArchived(this.sessionData, key, on)) await this.saveNested();
  }

  /** The archived sessions, the most recently archived first. */
  archived(): Array<{ session: NestedSession; key: string; archivedAt: number }> {
    return archivedSessions(this.sessionData);
  }

  /** Take a nested session out of the record (with its pin, archive mark and goal), for Undo to put back. */
  async deleteNested(bot: string, id: string): Promise<RemovedSession | null> {
    const removed = removeSession(this.sessionData, bot, id);
    if (!removed) return null;
    const key = nestedKey(bot, id);
    this.activity.delete(key);
    this.touched.delete(key);
    await this.saveNested();
    return removed;
  }

  async restoreNested(removed: RemovedSession): Promise<boolean> {
    const ok = restoreSession(this.sessionData, removed);
    if (ok) await this.saveNested();
    return ok;
  }

  /** A deleted nested session's day notes, as files: under its name and former names, none another session of the bot still uses. */
  nestedNotes(bot: Bot, n: NestedSession): TFile[] {
    const root = normalizePath(this.conversationsRoot());
    const files = this.app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(`${root}/`));
    const paths = files.map((f) => f.path);
    const keep = new Set(namesToTrash(n, this.sessionData).flatMap((name) => sessionNotePaths(paths, root, bot.name, name)));
    return files.filter((f) => keep.has(f.path));
  }

  /** A group's member sessions (each member's own session for that room). */
  membersOf(group: string): NestedSession[] {
    return this.sessionData.nested.filter((n) => n.group === group);
  }

  get groups(): Group[] {
    return [...this.sessionData.groups].sort((a, b) => b.createdAt - a.createdAt);
  }

  group(id: string): Group | null {
    return this.sessionData.groups.find((r) => r.id === id) ?? null;
  }

  async createGroup(name: string, bots: string[], lead: string, autoName = false): Promise<Group> {
    const group: Group = { id: sessionId(name, this.sessionData.groups.map((r) => r.id)), name, bots: [lead, ...bots.filter((b) => b !== lead)], lead, createdAt: Date.now(), ...(autoName ? { autoName: true } : {}) };
    this.sessionData.groups.push(group);
    this.touch(groupKey(group.id), group.createdAt);
    await this.saveNested();
    return group;
  }

  /** A room opened at once (1.8.0-test.27): "New group" with one bot, its lead; the others are added from its head. */
  async createUnnamedGroup(lead: string): Promise<Group> {
    return this.createGroup(uniqueName(NEW_GROUP_NAME, this.sessionData.groups.map((g) => g.name)), [lead], lead, true);
  }

  /** A bot joins a room (from the room's head). False when it is there already or no longer exists. */
  async addToGroup(id: string, bot: string): Promise<boolean> {
    const group = this.group(id);
    if (!group || !this.byId(bot) || group.bots.includes(bot)) return false;
    group.bots.push(bot);
    await this.saveNested();
    return true;
  }

  /** The person's first message names a room still called "New group", as it names a session. */
  async nameGroupFromMessage(id: string, text: string): Promise<string | null> {
    const group = this.group(id);
    if (!group?.autoName) return null;
    const words = sessionNameFromMessage(text);
    if (!words) return null;
    group.name = uniqueName(words, this.sessionData.groups.filter((g) => g.id !== id).map((g) => g.name));
    delete group.autoName;
    await this.saveNested();
    return group.name;
  }

  async removeGroup(id: string): Promise<void> {
    this.sessionData.groups = this.sessionData.groups.filter((r) => r.id !== id);
    this.sessionData.nested = this.sessionData.nested.filter((n) => n.group !== id);
    await this.saveNested();
  }

  /** A group member's own session for that group (made the first time it is asked there). */
  async groupSessionOf(group: Group, bot: Bot): Promise<NestedSession> {
    const have = this.sessionData.nested.find((n) => n.bot === bot.id && n.group === group.id);
    return have ?? this.createNested(bot, `Group · ${group.name}`, 'person', group.id);
  }

  /** Where a nested session's note for a day is. */
  private nestedPathFor(bot: Bot, n: NestedSession, day: string): string {
    return normalizePath(nestedNotePath(this.conversationsRoot(), bot.name, n.name, day));
  }

  /** Append turns to a nested session's conversation (one note a day, named after the bot and the session). */
  async appendNestedConversation(bot: Bot, n: NestedSession, turns: readonly LoggedTurn[], provider: string): Promise<void> {
    for (const { day, turns: dayTurns } of byDay(turns)) {
      const path = this.nestedPathFor(bot, n, day);
      const link = this.linkText(bot, path);
      const text = maskSecrets(renderTurns(dayTurns, { botLink: link, linkify: (t) => this.linkify(t, path) }));
      if (!text.trim()) continue;
      const existing = this.app.vault.getAbstractFileByPath(path);
      if (existing instanceof TFile) {
        await this.app.vault.append(existing, `\n${text}`);
      } else {
        await this.ensureFolder(path.slice(0, path.lastIndexOf('/')));
        const started = dayOf(n.createdAt);
        // 2.3.0: a task's parent is its project's conversation (its newest note), else the bot's main chat of the day it began.
        const proj = projectOf(this.sessionData.nested, n);
        const projNote = proj ? this.app.vault.getMarkdownFiles().filter((f) => f.basename.endsWith(` ${bot.name} · ${proj.name} conversation`.replace(/[\\/:*?"<>|#^[\]]/g, '-'))).sort((a, b) => b.basename.localeCompare(a.basename))[0] ?? null : null;
        // A team's project or task: the team's own conversation is its parent when it has no project (2.3.0).
        const team = n.team ? this.group(n.team) : null;
        const teamNote = team && !projNote ? this.app.vault.getMarkdownFiles().filter((f) => f.basename.endsWith(` Group · ${team.name} conversation`.replace(/[\\/:*?"<>|#^[\]]/g, '-'))).sort((a, b) => b.basename.localeCompare(a.basename))[0] ?? null : null;
        const parent = projNote ?? teamNote ?? this.conversationNotes(bot).find((f) => f.basename.startsWith(`${started} `));
        const servesFile = n.serves ? this.app.vault.getAbstractFileByPath(n.serves) : null;
        await this.app.vault.create(path, `${sessionNoteHead({
          day, provider, botLink: `[[${link}]]`, session: n.name,
          parentLink: parent ? `[[${this.app.metadataCache.fileToLinktext(parent, path, true)}]]` : null,
          ...(n.group ? {} : { kind: sessionKind(n) }),
          ...(servesFile instanceof TFile ? { projectLink: `[[${this.app.metadataCache.fileToLinktext(servesFile, path, true)}]]` } : {}),
        })}${text}`);
      }
    }
    this.trigger('changed');
  }

  /** The end of a nested session's own notes, for a fresh start that cannot resume. */
  async readNestedRecent(bot: Bot, n: NestedSession, chars: number): Promise<string> {
    const prefix = `${bot.name} · ${n.name} conversation`.replace(/[\\/:*?"<>|#^[\]]/g, '-');
    const root = `${normalizePath(this.conversationsRoot())}/`;
    const files = this.app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(root) && f.basename.endsWith(prefix)).sort((a, b) => b.basename.localeCompare(a.basename));
    let out = '';
    for (const f of files) {
      out = `${(await this.app.vault.cachedRead(f)).replace(/^---[\s\S]*?\n---\s*\n/, '').trim()}\n\n${out}`;
      if (out.length >= chars) break;
    }
    return out.length > chars ? out.slice(out.length - chars) : out;
  }

  /** What was said in a group, from its notes (the newest days, up to `max` turns). */
  async readGroupTalk(group: Group, max = 40): Promise<Array<{ who: string; text: string }>> {
    const root = normalizePath(this.conversationsRoot());
    const tail = ` Group · ${groupNotePath('', group.name, '2000-01-01').split(' Group · ')[1]}`;
    const files = this.app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(`${root}/`) && f.name.endsWith(tail) && /^\d{4}-\d{2}-\d{2} Group · /.test(f.name))
      .sort((a, b) => a.name.localeCompare(b.name)).slice(-3);
    const out: Array<{ who: string; text: string }> = [];
    for (const f of files) out.push(...parseGroupNote(await this.app.vault.cachedRead(f)));
    return out.slice(-max);
  }

  /** Append a block to a group's note for today (made with its members as links). */
  async appendGroup(group: Group, text: string, at: number): Promise<void> {
    const day = dayOf(at);
    const path = normalizePath(groupNotePath(this.conversationsRoot(), group.name, day));
    const existing = this.app.vault.getAbstractFileByPath(path);
    const body = maskSecrets(this.linkify(text, path));
    if (existing instanceof TFile) {
      await this.app.vault.append(existing, `\n${body}`);
      return;
    }
    await this.ensureFolder(path.slice(0, path.lastIndexOf('/')));
    const links = group.bots.map((id) => this.byId(id)).filter((b): b is Bot => !!b).map((b) => `[[${this.linkText(b, path)}]]`);
    const lead = this.byId(group.lead);
    await this.app.vault.create(path, `${sessionNoteHead({ day, provider: 'mixed', botLink: lead ? `[[${this.linkText(lead, path)}]]` : links[0] ?? '', session: group.name, botLinks: links })}${body}`);
  }

  /** A session's goal (`/goal`), by its key; null when it has none. */
  goal(key: string): string | null {
    return this.sessionData.goals?.[key] ?? null;
  }

  async setGoal(key: string, goal: string | null): Promise<void> {
    const goals = (this.sessionData.goals ??= {});
    if (goal) goals[key] = goal;
    else delete goals[key];
    await this.saveNested();
  }

  /** The goal was reached (2.0.7): it clears, and stays on record as the session's last goal reached. */
  async goalReached(key: string, why: string): Promise<void> {
    const goal = this.sessionData.goals?.[key];
    if (goal) (this.sessionData.goalsReached ??= {})[key] = { goal, why, at: Date.now() };
    if (this.sessionData.goals) delete this.sessionData.goals[key];
    await this.saveNested();
  }

  /** The last goal this session reached, or null. */
  lastGoalReached(key: string): { goal: string; why: string } | null {
    return this.sessionData.goalsReached?.[key] ?? null;
  }

  /** One line into a nested session's note for today (a switch of AI app). */
  async appendNestedLine(bot: Bot, n: NestedSession, line: string, provider: string): Promise<void> {
    await this.appendNestedConversation(bot, n, [], provider);
    const path = this.nestedPathFor(bot, n, dayOf(Date.now()));
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) await this.app.vault.append(existing, `\n${line}`);
  }

  /* ------------------------------------------- bots messaging each other (1.8.0-test.10) */

  /** Every message one bot or session sent another, with its answer: the plugin's record (bot-messages.json). */
  exchangeData: ExchangeStore = { exchanges: [] };

  private get exchangesPath(): string {
    return this.sessionsPath.replace(/[^/]+$/, 'bot-messages.json');
  }

  private async loadExchanges(): Promise<void> {
    try {
      const adapter = this.app.vault.adapter;
      this.exchangeData = (await adapter.exists(this.exchangesPath)) ? readExchanges(JSON.parse(await adapter.read(this.exchangesPath))) : { exchanges: [] };
    } catch {
      this.exchangeData = { exchanges: [] };
    }
  }

  private async saveExchanges(): Promise<void> {
    this.exchangeData.exchanges = this.exchangeData.exchanges.slice(-EXCHANGE_CAP);
    this.exchangeData.cards = (this.exchangeData.cards ?? []).slice(-CARD_CAP);
    this.exchangeData.pledges = (this.exchangeData.pledges ?? []).slice(-PLEDGE_CAP);
    try {
      await this.app.vault.adapter.write(this.exchangesPath, JSON.stringify(this.exchangeData, null, 2));
    } catch {
      // Kept for this run.
    }
    this.trigger('exchange');
  }

  exchange(id: string): Exchange | null {
    return this.exchangeData.exchanges.find((e) => e.id === id) ?? null;
  }

  exchangesBetween(a: Party, b: Party): Exchange[] {
    return exchangesBetween(this.exchangeData, a, b);
  }

  async addExchange(e: Exchange): Promise<void> {
    this.exchangeData.exchanges.push(e);
    await this.saveExchanges();
  }

  /** The answer came (or the message failed): kept, and every chat that shows the exchange hears it. */
  async settleExchange(id: string, state: 'answered' | 'failed', answer: string): Promise<void> {
    const e = this.exchange(id);
    if (!e) return;
    e.state = state;
    e.answer = answer;
    e.answeredAt = Date.now();
    await this.saveExchanges();
  }

  /** A message's state alone (2.1.0): handed-over work answered (`open`) or reported finished (`done`). */
  async setExchangeState(id: string, state: ExchangeState, answer?: string): Promise<void> {
    const e = this.exchange(id);
    if (!e) return;
    e.state = state;
    if (answer !== undefined) {
      e.answer = answer;
      e.answeredAt = Date.now();
    }
    await this.saveExchanges();
  }

  /* Threads, limits and cards for the person (2.1.0). */

  threadOf(id: string): string | null {
    const e = this.exchange(id);
    return e ? (e.thread ?? e.id) : null;
  }

  threadRoot(thread: string): Exchange | null {
    return threadRoot(this.exchangeData, thread);
  }

  threadMessages(thread: string): Exchange[] {
    return threadMessages(this.exchangeData, thread);
  }

  budgetLeft(thread: string): number {
    return budgetLeft(this.exchangeData, thread);
  }

  async raiseBudget(thread: string): Promise<void> {
    raiseBudget(this.exchangeData, thread);
    await this.saveExchanges();
  }

  openJobsFor(p: Party): Exchange[] {
    return openJobsFor(this.exchangeData, p);
  }

  cardsFor(p: Party): PersonCard[] {
    return cardsFor(this.exchangeData, p);
  }

  /** A card for the person in the chat where the thread began; a budget card only once per thread while one is up. */
  async addCard(c: { kind: CardKind; thread: string; to: Party; from: Party; text: string; held?: PersonCard['held'] }): Promise<PersonCard | null> {
    const cards = (this.exchangeData.cards ??= []);
    if (c.kind === 'budget' && cards.some((x) => x.kind === 'budget' && x.thread === c.thread && !x.settled)) return null;
    // The same words from the same bot, not settled yet: one card, not two (a bot asking its question again).
    const gist = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 80);
    if (cards.some((x) => !x.settled && x.kind === c.kind && sameParty(x.from, c.from) && sameParty(x.to, c.to) && gist(x.text) === gist(c.text))) return null;
    /* One question, one card (2.1.3), and one piece of news, one card (2.1.6): a bot passing on a question or news
       that is already an open card joins that card instead of making another one. In the same chat or thread by most
       of their words; in another chat only when it names the same thing and is from the last six hours. */
    if (c.kind === 'for-you' || c.kind === 'finished') {
      const now = Date.now();
      const open = cards.find((x) => {
        if (x.settled || (x.kind !== 'for-you' && x.kind !== 'finished')) return false;
        const near = sameParty(x.to, c.to) || x.thread === c.thread;
        if (!near && now - x.at > 6 * 60 * 60 * 1000) return false;
        return sameCardContent(x, c, near);
      });
      if (open) {
        if (!sameParty(open.from, c.from) && !(open.alsoFrom ?? []).some((p) => sameParty(p, c.from))) {
          open.alsoFrom = [...(open.alsoFrom ?? []), c.from];
          await this.saveExchanges();
        }
        return null;
      }
    }
    const card: PersonCard = { id: newCardId(), kind: c.kind, thread: c.thread, to: c.to, from: c.from, text: c.text, at: Date.now(), settled: false, held: c.held ?? null };
    cards.push(card);
    await this.saveExchanges();
    this.trigger('card', card);
    return card;
  }

  /* Promises (2.1.0, src/bots/promises.ts). */

  get pledges(): Pledge[] {
    return (this.exchangeData.pledges ??= []);
  }

  pledge(id: string): Pledge | null {
    return this.pledges.find((p) => p.id === id) ?? null;
  }

  openPledgesBy(p: Party): Pledge[] {
    return openPledgesBy(this.pledges, p);
  }

  async addPledge(p: { by: Party; to: Party | null; what: string; due: number | null; exchange: string | null }): Promise<Pledge> {
    const pl: Pledge = { id: newPledgeId(), by: p.by, to: p.to, what: p.what, at: Date.now(), due: p.due, state: 'open', exchange: p.exchange, keptAt: null, report: null, nudgedAt: null, staleCarded: false, nudges: 0 };
    this.pledges.push(pl);
    await this.saveExchanges();
    return pl;
  }

  /** A promise kept (its report came) or dropped; a handover's promise by its exchange id. */
  async closePledge(idOrExchange: string, state: 'kept' | 'dropped', report: string | null): Promise<Pledge | null> {
    const pl = this.pledges.find((p) => p.state === 'open' && (p.id === idOrExchange || p.exchange === idOrExchange)) ?? null;
    if (!pl) return null;
    pl.state = state;
    pl.keptAt = Date.now();
    pl.report = report;
    await this.saveExchanges();
    return pl;
  }

  async markPledge(id: string, patch: Partial<Pick<Pledge, 'nudgedAt' | 'staleCarded' | 'nudges'>>): Promise<void> {
    const pl = this.pledge(id);
    if (!pl) return;
    Object.assign(pl, patch);
    await this.saveExchanges();
  }

  card(id: string): PersonCard | null {
    return (this.exchangeData.cards ?? []).find((c) => c.id === id) ?? null;
  }

  async settleCard(id: string): Promise<void> {
    const c = this.card(id);
    if (!c || c.settled) return;
    c.settled = true;
    await this.saveExchanges();
  }

  /** A failed message tried again (1.8.0-test.25): waiting once more, its old reason gone. */
  async reopenExchange(id: string): Promise<void> {
    const e = this.exchange(id);
    if (!e) return;
    e.state = 'waiting';
    e.answer = null;
    e.answeredAt = null;
    await this.saveExchanges();
  }

  /** A nested session's key for activity and tabs. */
  keyOf(bot: string, nested: string | null): string {
    return nested ? nestedKey(bot, nested) : bot;
  }

  async rememberSession(id: string, session: BotSession | null): Promise<void> {
    const before = this.sessions[id];
    if (session && before?.sessionId === session.sessionId && before.provider === session.provider) return;
    if (session) this.sessions[id] = session;
    else delete this.sessions[id];
    try {
      await this.app.vault.adapter.write(this.sessionsPath, JSON.stringify(this.sessions, null, 2));
    } catch {
      // The session is still known for this run; the next open starts fresh and carries on from the notes.
    }
  }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
