/* Writing a session back into the vault.
 *
 * The archive is the part of this plugin that outlives the plugin: a note a
 * human can read, and a manifest complete enough that the conversation can be
 * resumed from the folder alone.
 *
 * SINCE 0.22 A SAVED CHAT IS A CONVERSATION OBJECT, the same kind of note a
 * bot's day is (src/bots/conversation.ts): `<root>/YYYY/MM/YYYY-MM-DD HHmm
 * <title>.md`, `type: conversation`, the notes it named and worked on as
 * links. The machine parts (the manifest, transcript.json, the helpers'
 * transcripts) live in `<root>/.sessions/<folder>/`, which Obsidian does not
 * index, so the conversations folder holds only notes. Folders written before
 * 0.22 stay where they are, still resumable and still swept.
 *
 * The manifest carries EVERY session
 * id the conversation ever had rather than only the current one - a fork or a
 * resume mints a new id, and a folder that records only the latest becomes
 * unresumable the moment the thread was forked once.
 *
 * Rewritten in full after every completed turn. Cheap, idempotent, and a crash
 * costs the last turn instead of the session. */

import { normalizePath } from 'obsidian';
import type { App } from 'obsidian';
import type { ChatEvent } from '../model/types';
import type { ProviderId } from '../provider/types';
import type { SubagentTranscript } from '../state/subagents';
import {
  ARCHIVE_SCHEMA, MANIFEST_FILE, LEGACY_MANIFEST_FILE, expiredFolders, folderName,
  isOurManifest, looksLikeOurArchive, shortId,
} from './naming';
import type { ArchiveManifest } from './naming';
import { withoutImageBytes } from './redact';
import { maskSecrets, maskSecretsDeep } from '../safety/secrets';
import { chatNotePath, renderChatNote } from '../bots/conversation';
import type { LoggedTurn } from '../bots/conversation';
import { sessionIdsFromFrontmatter } from './resume';

/** Where the machine parts of the saved chats live, inside the conversations folder. */
export const SESSIONS_SUBFOLDER = '.sessions';

export interface ArchiveInput {
  title: string;
  startedAt: number;
  sessionIds: string[];
  cwd: string;
  provider: ProviderId;
  model: string | null;
  permissionMode: string;
  turns: LoggedTurn[];
  events: ChatEvent[];
  subagents: SubagentTranscript[];
  tokens: number;
  pluginVersion: string;
  sdkVersion: string;
  /** The archive folder a cross-runtime continuation started from. */
  continuedFrom?: string;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function subagentFileName(transcript: SubagentTranscript): string {
  const safe = transcript.agentType.replace(/[^a-z0-9-]+/gi, '-').toLowerCase() || 'agent';
  return `${safe}-${transcript.agentId.replace(/[^a-z0-9]/gi, '').slice(0, 8)}.md`;
}

function renderSubagent(transcript: SubagentTranscript): string {
  const lines: string[] = [
    '---',
    `agent: ${JSON.stringify(transcript.agentType)}`,
    `status: ${transcript.status}`,
    `started: ${iso(transcript.startedAt)}`,
    '---',
    '',
    `# ${transcript.agentType}`,
    '',
    transcript.task ? `> ${transcript.task.replace(/\n/g, '\n> ')}` : '',
    '',
  ];
  for (const event of transcript.events) {
    if (event.kind === 'text-final' && event.text.trim()) {
      lines.push(event.text.trim(), '');
    } else if (event.kind === 'tool-call') {
      // What was done, in words, when the call carries it; the raw form
      // otherwise, so a transcript from before 0.6 still renders.
      lines.push(event.purpose ? `- ${event.purpose}` : `- \`${event.name}\` ${event.target}`.trimEnd());
    } else if (event.kind === 'subagent-resume' || event.kind === 'subagent-message') {
      // A continued helper (1.8.0-test.8): what it was asked next, where its new work begins.
      const said = event.kind === 'subagent-resume' ? event.task : event.text;
      lines.push(event.kind === 'subagent-resume' ? '## Asked next' : '## Written to it while it worked', '', said.trim() ? `> ${said.trim().replace(/\n/g, '\n> ')}` : '', '');
    }
  }
  return lines.join('\n');
}

export interface ArchiveVault {
  /** The note a saved chat already has, found by a session id in its frontmatter, wherever it was moved. */
  noteForSession(sessionId: string): string | null;
  /** Write a note (create or replace), through Obsidian so it is indexed at once. */
  writeNote(path: string, text: string): Promise<void>;
  /** `@path` mentions as links. */
  linkify(text: string, from: string): string;
}

export class ArchiveWriter {
  constructor(
    private readonly app: App,
    private readonly root: string,
    private readonly vault?: ArchiveVault,
  ) {}

  private get sessionsRoot(): string {
    return normalizePath(`${this.root}/${SESSIONS_SUBFOLDER}`);
  }

  private async ensureFolder(path: string): Promise<void> {
    const adapter = this.app.vault.adapter;
    const parts = normalizePath(path).split('/');
    let current = '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!(await adapter.exists(current))) await adapter.mkdir(current);
    }
  }

  /**
   * The machine folder already holding this session, if there is one.
   *
   * A conversation's archive is identified by its SESSION, never by the tab
   * that happened to write it. Two tabs on one session used to mint two
   * folders, each holding only the slice that tab had seen: measured on disk as
   * three folders for one session id, two messages each. Reusing the existing
   * folder keeps one conversation in one place, and keeps its name stable even
   * though a later tab would have titled it differently.
   */
  private async folderForSession(sessionId: string): Promise<{ name: string; manifest: ArchiveManifest } | null> {
    const adapter = this.app.vault.adapter;
    if (!(await adapter.exists(this.sessionsRoot))) return null;
    const suffix = `_${shortId(sessionId)}`;
    const listing = await adapter.list(this.sessionsRoot);
    for (const path of listing.folders) {
      const name = path.split('/').pop() ?? '';
      if (!looksLikeOurArchive(name) || !name.endsWith(suffix)) continue;
      // Name shape alone is not proof. Only a folder carrying our own manifest
      // for this same session is ours to overwrite.
      const manifest = await this.readManifest(path);
      if (manifest?.sessionIds.includes(sessionId)) return { name, manifest };
    }
    return null;
  }

  /** Write (or rewrite) the whole session: its note and its machine folder. Returns the note's vault path. */
  async write(input: ArchiveInput): Promise<string> {
    const primary = input.sessionIds[input.sessionIds.length - 1] ?? '';
    const found = await this.folderForSession(primary);
    const name = found?.name ?? folderName(input.startedAt, input.title, primary);
    const folder = normalizePath(`${this.sessionsRoot}/${name}`);
    await this.ensureFolder(folder);
    const adapter = this.app.vault.adapter;

    // The note keeps its place once it has one, even after the person moved or renamed it.
    const earlier = input.sessionIds.map((id) => this.vault?.noteForSession(id) ?? null).find((p): p is string => !!p);
    const recorded = found?.manifest.files.conversation;
    const note = normalizePath(
      earlier ?? (recorded && recorded.includes('/') && (await adapter.exists(recorded)) ? recorded : chatNotePath(this.root, input.startedAt, input.title)),
    );

    const subagentFiles: string[] = [];
    if (input.subagents.length > 0) {
      await this.ensureFolder(`${folder}/subagents`);
      for (const transcript of input.subagents) {
        const file = subagentFileName(transcript);
        await adapter.write(`${folder}/subagents/${file}`, maskSecrets(renderSubagent(transcript)));
        subagentFiles.push(`subagents/${file}`);
      }
    }

    // Secrets never reach the archive: every file is masked on its way in.
    const text = maskSecrets(renderChatNote(input, (t) => this.vault?.linkify(t, note) ?? t));
    if (this.vault) {
      await this.vault.writeNote(note, text);
    } else {
      await this.ensureFolder(note.slice(0, note.lastIndexOf('/')));
      await adapter.write(note, text);
    }
    await adapter.write(
      `${folder}/transcript.json`,
      JSON.stringify({ events: maskSecretsDeep(withoutImageBytes(input.events)) }, null, 2),
    );

    const manifest: ArchiveManifest = {
      schema: ARCHIVE_SCHEMA,
      pluginVersion: input.pluginVersion,
      sdkVersion: input.sdkVersion,
      provider: input.provider,
      title: input.title,
      startedAt: iso(input.startedAt),
      endedAt: iso(Date.now()),
      vaultPath: input.cwd,
      sessionIds: input.sessionIds,
      resume: {
        sessionId: primary,
        cwd: input.cwd,
        model: input.model,
        permissionMode: input.permissionMode,
        provider: input.provider,
      },
      files: {
        transcript: 'transcript.json',
        // Since 0.22 the note's vault path; a folder written before says 'conversation.md', beside the manifest.
        conversation: note,
        subagents: subagentFiles,
      },
      counts: {
        messages: input.turns.length,
        subagents: input.subagents.length,
        tokens: input.tokens,
      },
      ...(input.continuedFrom ? { continued_from: input.continuedFrom } : {}),
    };
    await adapter.write(`${folder}/${MANIFEST_FILE}`, JSON.stringify(manifest, null, 2));
    return note;
  }

  async readManifest(folder: string): Promise<ArchiveManifest | null> {
    const adapter = this.app.vault.adapter;
    // The current name first, then the legacy one, so an older folder still reads.
    for (const file of [MANIFEST_FILE, LEGACY_MANIFEST_FILE]) {
      const path = `${folder}/${file}`;
      if (!(await adapter.exists(path))) continue;
      try {
        const parsed: unknown = JSON.parse(await adapter.read(path));
        if (isOurManifest(parsed)) return parsed;
      } catch {
        return null;
      }
    }
    return null;
  }

  /**
   * Delete only folders that match our own name shape AND carry our own
   * manifest, with the note a manifest names when that note is still a saved
   * chat of the same session. Anything a person parked in this folder is
   * never touched.
   */
  async sweep(retentionDays: number, now = Date.now()): Promise<string[]> {
    if (retentionDays <= 0) return [];
    const adapter = this.app.vault.adapter;
    const doomed: string[] = [];
    for (const base of [this.root, this.sessionsRoot]) {
      if (!(await adapter.exists(base))) continue;
      const listing = await adapter.list(base);
      const candidates: Array<{ name: string; endedAt: number; manifest: ArchiveManifest }> = [];
      for (const folderPath of listing.folders) {
        const name = folderPath.split('/').pop() ?? '';
        if (!looksLikeOurArchive(name)) continue;
        const manifest = await this.readManifest(folderPath);
        if (!manifest) continue;
        candidates.push({ name, endedAt: Date.parse(manifest.endedAt) || 0, manifest });
      }
      for (const name of expiredFolders(candidates, retentionDays, now)) {
        const manifest = candidates.find((c) => c.name === name)?.manifest;
        const note = manifest?.files.conversation;
        if (manifest && note && note.includes('/') && (await this.isOwnNote(note, manifest.sessionIds))) await adapter.remove(note);
        await adapter.rmdir(`${base}/${name}`, true);
        doomed.push(name);
      }
    }
    return doomed;
  }

  /** A note is the sweep's to delete only while it is still a saved chat of one of these sessions. */
  private async isOwnNote(path: string, sessionIds: readonly string[]): Promise<boolean> {
    const adapter = this.app.vault.adapter;
    if (!(await adapter.exists(path))) return false;
    const text = await adapter.read(path);
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
    if (!/^source:\s*icor-chat\s*$/m.test(fm)) return false;
    const ids = sessionIdsFromFrontmatter(/^session_ids:\s*(.*)$/m.exec(fm)?.[1] ?? '');
    return ids.some((id) => sessionIds.includes(id));
  }
}
