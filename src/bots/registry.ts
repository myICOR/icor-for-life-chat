/* The bots of this vault, read from their folders and kept current.
 *
 * The files are the truth: every change the Bots tab or the details page makes
 * is written to a bot's BOT.md (or the Bots folder's README.md for the order
 * of the sections), and the registry reads the folder again when a file under
 * it changes, whoever changed it. What a bot is DOING (working, needs you) and
 * which session it holds on this computer are the only things kept here. */

import { Events, normalizePath, parseYaml, TFile, TFolder } from 'obsidian';
import type { App } from 'obsidian';
import {
  BOT_FILE, BOT_MEMORY_FILE, BOTS_README, CONVERSATION_FOLDER, LEAD_DESCRIPTION, LEAD_NAME, LEAD_ROLE,
  botFolderName, botFrom, botsRootFor, newBotFile, newMemoryFile, replaceBody, splitFrontmatter, suggestFace,
} from './format';
import type { Bot } from './format';
import { byDay, conversationNoteHead, conversationNotePath, dayOf, lastLine, renderTurns } from './conversation';
import type { LoggedTurn } from './conversation';
import { maskSecrets } from '../safety/secrets';
import type { FaceState } from './faceView';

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

const README_TEXT = `Your bots, one folder each. A bot is its BOT.md (name, description, face; the body is its role in plain words), its Memory.md (what only it keeps) and its Conversation folder (its one ongoing conversation, one note a day). One bot is the lead (lead: true): it opens first and is the only one that makes new bots.

Any AI can be a bot: read its BOT.md, its Memory.md and the end of its last conversation note, then answer as that bot.
`;

export class BotRegistry extends Events {
  bots: Bot[] = [];
  sections: string[] = [];
  /** The last line of each bot's conversation, for the Bots tab. */
  readonly lastLines = new Map<string, { text: string; at: number }>();
  readonly activity = new Map<string, BotActivity>();
  readonly unread = new Set<string>();
  /** Bots on a voice call right now. */
  readonly onCall = new Set<string>();
  sessions: Record<string, BotSession> = {};
  private loaded = false;
  private reloadTimer: number | null = null;

  constructor(private readonly app: App, private readonly sessionsPath: string) {
    super();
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
      for (const child of root.children) {
        if (!(child instanceof TFolder)) continue;
        const file = this.app.vault.getAbstractFileByPath(`${child.path}/${BOT_FILE}`);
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
  async create(input: { name: string; description: string; section?: string | null }): Promise<string> {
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
    await this.app.vault.create(
      `${folder}/${BOT_FILE}`,
      newBotFile({
        name: input.name.trim() || id,
        description: input.description.trim(),
        face: suggestFace(`${input.name} ${input.description}`) ?? (lead ? 'crown' : null),
        lead,
        section: input.section ?? null,
      }),
    );
    await this.app.vault.create(`${folder}/${BOT_MEMORY_FILE}`, newMemoryFile(input.name.trim() || id));
    await this.reload();
    return id;
  }

  /** Larry, the lead a vault starts with, role written. Returns his id. */
  async createLead(): Promise<string> {
    const id = await this.create({ name: LEAD_NAME, description: LEAD_DESCRIPTION });
    const bot = this.byId(id);
    if (bot) await this.setRole(bot, LEAD_ROLE);
    return id;
  }

  /** Change fields in a bot's BOT.md frontmatter; null removes a field. Making a bot the lead takes it off the other. */
  async update(bot: Bot, patch: Record<string, unknown>): Promise<void> {
    if (patch.lead === true) {
      for (const other of this.bots) if (other.id !== bot.id && other.lead) await this.writeFields(other, { lead: null });
    }
    await this.writeFields(bot, patch);
    await this.reload();
  }

  private async writeFields(bot: Bot, patch: Record<string, unknown>): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(`${bot.folder}/${BOT_FILE}`);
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

  /** The role: the body of BOT.md, its frontmatter untouched. */
  async setRole(bot: Bot, role: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(`${bot.folder}/${BOT_FILE}`);
    if (!(file instanceof TFile)) return;
    await this.app.vault.process(file, (text) => replaceBody(text, role));
    await this.reload();
  }

  /* ----------------------------------------------------------------- read */

  async readMemory(bot: Bot): Promise<string> {
    const file = this.app.vault.getAbstractFileByPath(`${bot.folder}/${BOT_MEMORY_FILE}`);
    return file instanceof TFile ? this.app.vault.cachedRead(file) : '';
  }

  /** The bot's conversation notes, newest first. */
  conversationNotes(bot: Bot): TFile[] {
    const prefix = `${bot.folder}/${CONVERSATION_FOLDER}/`;
    return this.app.vault.getFiles().filter((f) => f.path.startsWith(prefix) && f.extension === 'md').sort((a, b) => b.path.localeCompare(a.path));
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

  /** Append turns to the bot's conversation, one note per day. */
  async appendConversation(bot: Bot, turns: readonly LoggedTurn[], provider: string): Promise<void> {
    for (const { day, turns: dayTurns } of byDay(turns)) {
      const path = normalizePath(conversationNotePath(bot, day));
      const text = maskSecrets(renderTurns(dayTurns, bot.name));
      if (!text.trim()) continue;
      const existing = this.app.vault.getAbstractFileByPath(path);
      if (existing instanceof TFile) {
        await this.app.vault.append(existing, `\n${text}`);
      } else {
        await this.ensureFolder(path.slice(0, path.lastIndexOf('/')));
        await this.app.vault.create(path, `${conversationNoteHead(bot, day, provider)}${text}`);
      }
    }
    this.lastLines.set(bot.id, await this.readLastLine(bot));
    this.trigger('changed');
  }

  /* ------------------------------------------------------------- activity */

  setActivity(id: string, activity: BotActivity, unread = false): void {
    const before = this.activity.get(id);
    if (before?.state === activity.state && before.reason === activity.reason && (before.subject ?? null) === (activity.subject ?? null) && (!unread || this.unread.has(id))) return;
    this.activity.set(id, activity);
    if (unread) this.unread.add(id);
    this.trigger('activity', id);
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
    const path = normalizePath(conversationNotePath(bot, day));
    const body = maskSecrets(text);
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) {
      await this.app.vault.append(existing, `\n${body}`);
    } else {
      await this.ensureFolder(path.slice(0, path.lastIndexOf('/')));
      await this.app.vault.create(path, `${conversationNoteHead(bot, day, provider)}${body}`);
    }
    this.lastLines.set(bot.id, await this.readLastLine(bot));
    this.trigger('changed');
  }

  markRead(id: string): void {
    if (this.unread.delete(id)) this.trigger('activity', id);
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
