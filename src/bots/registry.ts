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

import { Events, normalizePath, parseYaml, TFile, TFolder } from 'obsidian';
import type { App } from 'obsidian';
import {
  BOTS_README, LEAD_DESCRIPTION, LEAD_NAME, LEAD_ROLE, LEGACY_BOT_FILE, LEGACY_CONVERSATION_FOLDER, LEGACY_MEMORY_FILE,
  botFileName, botFolderName, botFrom, botsRootFor, legacyBotFields, legacyMemoryLine, memoryFileName, newBotFile, newMemoryFile, replaceBody,
  splitFrontmatter, suggestFace,
} from './format';
import type { Bot } from './format';
import { RECENT_JOURNAL_CHARS, journalFolder, journalHeadings, journalNoteHead, journalPath, renderJournalEntries } from './journal';
import type { JournalEntry } from './journal';
import { byDay, conversationNoteHead, conversationNotePath, dayOf, lastLine, linkMentions, renderTurns } from './conversation';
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
  /** Replies the person has not seen, by bot id: kept across restarts in bot-state.json (0.37.0). */
  private unreadCounts: Record<string, number> = {};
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

  /** Read every bot and start following changes under the Bots folder. */
  async start(register: (ref: ReturnType<App['vault']['on']>) => void): Promise<void> {
    await this.loadSessions();
    await this.loadCalls();
    await this.loadState();
    const touched = (path: string, old?: string) => {
      const root = this.root;
      if (path.startsWith(`${root}/`) || path === root || (old && old.startsWith(`${root}/`))) this.scheduleReload();
    };
    register(this.app.vault.on('create', (f) => touched(f.path)));
    register(this.app.vault.on('modify', (f) => touched(f.path)));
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
        if (!(this.app.vault.getAbstractFileByPath(`${child.path}/${botFileName(child.name)}`) instanceof TFile)) await this.migrate(child);
        const file = this.app.vault.getAbstractFileByPath(`${child.path}/${botFileName(child.name)}`);
        if (!(file instanceof TFile)) continue;
        const text = await this.app.vault.cachedRead(file);
        const { yaml, body } = splitFrontmatter(text);
        let fm: Record<string, unknown> | null = null;
        try {
          fm = yaml ? (parseYaml(yaml) as Record<string, unknown> | null) : null;
        } catch {
          fm = null; // A broken frontmatter still shows the bot, by its folder's name.
        }
        bots.push(botFrom(child.name, child.path, fm, body));
      }
      const readme = this.app.vault.getAbstractFileByPath(`${root.path}/${BOTS_README}`);
      if (readme instanceof TFile) {
        const fm: Record<string, unknown> | undefined = this.app.metadataCache.getFileCache(readme)?.frontmatter;
        const raw = fm?.sections;
        if (Array.isArray(raw)) sections = raw.filter((s): s is string => typeof s === 'string' && !!s.trim());
      }
    }
    this.bots = bots;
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
        await fm.processFrontMatter(file, (front: Record<string, unknown>) => { front.name = name; });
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
    if (patch.lead === true) {
      for (const other of this.bots) if (other.id !== bot.id && other.lead) await this.writeFields(other, { lead: null });
    }
    await this.writeFields(bot, patch);
    await this.reload();
  }

  private async writeFields(bot: Bot, patch: Record<string, unknown>): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(bot.file);
    if (!(file instanceof TFile)) return;
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === undefined || (v === false && (k === 'lead' || k === 'hidden'))) delete fm[k];
        else fm[k] = v;
      }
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
      const raw: unknown = this.app.metadataCache.getFileCache(f)?.frontmatter?.bot;
      if (typeof raw !== 'string') continue;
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
    return { text: lastLine(await this.app.vault.cachedRead(newest)) || bot.description, at: newest.stat.mtime };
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

  /* ------------------------------------------------------------- activity */

  /** What a bot is doing; `unread` adds one reply the person has not seen. */
  setActivity(id: string, activity: BotActivity, unread = false): void {
    const before = this.activity.get(id);
    if (before?.state === activity.state && before.reason === activity.reason && (before.subject ?? null) === (activity.subject ?? null) && !unread) return;
    this.activity.set(id, activity);
    if (unread) {
      this.unreadCounts[id] = (this.unreadCounts[id] ?? 0) + 1;
      void this.saveState();
    }
    this.trigger('activity', id);
  }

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
      const raw = JSON.parse(await adapter.read(this.statePath)) as { unread?: unknown; seenAt?: unknown };
      const nums = (v: unknown): Record<string, number> => {
        const out: Record<string, number> = {};
        if (v && typeof v === 'object') for (const [k, n] of Object.entries(v as Record<string, unknown>)) if (typeof n === 'number' && n > 0) out[k] = n;
        return out;
      };
      this.unreadCounts = nums(raw.unread);
      this.seenAt = nums(raw.seenAt);
    } catch {
      this.unreadCounts = {};
      this.seenAt = {};
    }
  }

  private async saveState(): Promise<void> {
    try {
      await this.app.vault.adapter.write(this.statePath, JSON.stringify({ unread: this.unreadCounts, seenAt: this.seenAt }));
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
