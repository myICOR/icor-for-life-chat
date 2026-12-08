/* Thin wrappers over the SDK's own session layer. There is no conversation
 * store of our own, because the SDK publishes one and deleting a subsystem
 * beats writing one.
 *
 * Every read is scoped to a directory, without exception. `listSessions()` with
 * no `dir` reads sessions across every project on the machine, which is both a
 * privacy leak and a category error: the plugin is a window onto THIS vault. */

import {
  listSessions, getSessionInfo, forkSession, renameSession, deleteSession, getSessionMessages, listSubagents, getSubagentMessages,
  resolveSettings,
} from '@anthropic-ai/claude-agent-sdk';

import { nodeModules } from '../../desktop/node';

import { Normalizer, userTextOf } from './normalize';
import { spliceHelper } from './helperRounds';
import type { SessionReplay, SessionStore, SessionSummary } from '../types';
import type { ChatEvent } from '../../model/types';

export type { SessionSummary } from '../types';

function titleOf(info: {
  customTitle?: string;
  summary?: string;
  firstPrompt?: string;
  sessionId: string;
}): string {
  const candidate = info.customTitle || info.summary || info.firstPrompt || '';
  const cleaned = candidate.replace(/\s+/g, ' ').trim();
  if (!cleaned) return `Session ${info.sessionId.slice(0, 6)}`;
  return cleaned.length > 72 ? `${cleaned.slice(0, 69)}...` : cleaned;
}

/** Recent conversations for this vault, newest first. Never machine-wide. */
export async function listVaultSessions(dir: string, limit = 12): Promise<SessionSummary[]> {
  if (!dir) return [];
  try {
    // includeProgrammatic must stay ON. Every session this plugin creates is a
    // programmatic one (the SDK entrypoint), so filtering them out would hide
    // the plugin's own history from itself - measured 0 vs 3 on a live vault.
    const infos = await listSessions({ dir, limit, includeProgrammatic: true });
    return infos
      .map((info) => ({
        sessionId: info.sessionId,
        title: titleOf(info),
        lastModified: info.lastModified,
        createdAt: info.createdAt ?? null,
      }))
      .sort((a, b) => b.lastModified - a.lastModified);
  } catch {
    // A vault with no history yet is the common case, not an error.
    return [];
  }
}

/**
 * The model the CLI will actually use for this vault, resolved from the same
 * settings cascade the CLI reads (managed, user, project, local) - WITHOUT
 * starting a session.
 *
 * This exists because the composer's model trigger read the word MODEL on a
 * fresh pane, which is a placeholder wearing a control's clothes: the model
 * that will answer is a knowable fact before any query runs, and the
 * directive is that the trigger shows the actual model, never a stand-in. Null
 * is a real answer - no settings tier names a model, so the choice belongs to
 * the account tier and only a live session can report it. Null is never
 * substituted with a guess.
 */
export async function resolvedDefaultModel(cwd: string): Promise<string | null> {
  try {
    const resolved = await resolveSettings({ cwd });
    const model = resolved.effective.model;
    return typeof model === 'string' && model.trim() ? model.trim() : null;
  } catch {
    // resolveSettings is marked alpha; a moved or renamed API must degrade to
    // the fallback label, never to a broken pane.
    return null;
  }
}

/**
 * When a stored conversation was CREATED, or null.
 *
 * The one honest source for a resumed session's start time. Null is a real
 * answer and the caller must treat it as one: a record with no creation time
 * leaves the readout absent rather than substituting the moment the user
 * reopened the thread.
 */
export async function sessionCreatedAt(sessionId: string, dir: string): Promise<number | null> {
  if (!dir) return null;
  try {
    const info = await getSessionInfo(sessionId, { dir });
    return typeof info?.createdAt === 'number' ? info.createdAt : null;
  } catch {
    return null;
  }
}

export async function sessionExists(sessionId: string, dir: string): Promise<boolean> {
  try {
    if ((await getSessionInfo(sessionId, { dir })) !== undefined) return true;
    /* A session whose first message carries a picture or a large file has no summary the SDK can read from its
       head, and was taken for gone ("no longer on disk", 1.8.0-test.6). Its messages are the proof. */
    return (await getSessionMessages(sessionId, { dir, limit: 1 })).length > 0;
  } catch {
    return false;
  }
}

/** Fork up to a message: this is both "fork a conversation" and "rewind". */
export async function forkVaultSession(
  sessionId: string,
  dir: string,
  upToMessageId?: string,
): Promise<string | null> {
  try {
    const result = await forkSession(sessionId, {
      dir,
      ...(upToMessageId ? { upToMessageId } : {}),
    });
    return result.sessionId ?? null;
  } catch {
    return null;
  }
}

export async function renameVaultSession(sessionId: string, dir: string, title: string): Promise<void> {
  try {
    await renameSession(sessionId, title, { dir });
  } catch {
    // A rename that fails is cosmetic; it never blocks the conversation.
  }
}

export async function deleteVaultSession(sessionId: string, dir: string): Promise<void> {
  await deleteSession(sessionId, { dir });
}

/**
 * Read a stored session's messages so a resumed conversation shows its own
 * history.
 *
 * Without this a resumed tab opens blank while the model behind it still
 * remembers everything, which is the worst shape a gap can take: nothing looks
 * broken, so the user trusts an empty transcript. The messages come back in
 * the same shape the live stream uses, so they go through the same Normalizer
 * and the same renderer rather than a second one that could drift.
 *
 * `cap` bounds the newest slice we replay. A very old conversation is not worth
 * unbounded DOM, and a replay that silently drops the beginning would be the
 * same lie in a smaller size, so the caller is told what it did not get.
 */
export interface RawSessionReplay {
  messages: unknown[];
  /** Messages that existed before the slice we returned. */
  omitted: number;
}

export async function readSessionMessages(
  sessionId: string,
  dir: string,
  cap = 400,
): Promise<RawSessionReplay> {
  try {
    const all = await getSessionMessages(sessionId, {
      dir,
      // Subagent spawns and compact boundaries are system messages; without
      // them a replayed transcript loses the shape of its own turns.
      includeSystemMessages: true,
    });
    if (all.length <= cap) return { messages: all, omitted: 0 };
    return { messages: all.slice(all.length - cap), omitted: all.length - cap };
  } catch {
    return { messages: [], omitted: 0 };
  }
}

/**
 * The same messages, already translated: the view never learns the wire
 * shape. One Normalizer per read, so replayed tool pairing and subagent
 * bookkeeping cannot collide with the live session that takes over after.
 */
export async function readSessionReplay(sessionId: string, dir: string, cap = 400): Promise<SessionReplay> {
  const { messages, omitted } = await readSessionMessages(sessionId, dir, cap);
  const normalizer = new Normalizer(dir);
  const entries = messages.map((raw) => ({
    spoken: userTextOf(raw),
    events: stampReplayed(normalizer.normalize(raw), raw),
    // The chain-entry uuid every stored SDK message carries; forkSession
    // takes it as `upToMessageId` (inclusive).
    messageId: typeof (raw as { uuid?: unknown }).uuid === 'string' ? (raw as { uuid: string }).uuid : null,
    at: storedAt(raw),
  }));
  await spliceHelpers(sessionId, dir, entries);
  return { entries, omitted };
}

/**
 * CLAUDE'S HELPERS COME BACK WITH THEIR WORK (1.8.0-test.5): each helper's own transcript is read (the SDK keeps it
 * beside the session), tagged with the tool use that started it, and follows the helper's opening as a live run sends
 * it; its first and last message give its real duration.
 *
 * A CONTINUED HELPER COMES BACK ROUND BY ROUND (1.8.0-test.8). Its file holds every round, one after the other; the
 * SDK's reader walks back from its last message and stops at the first attachment line, so it handed back only the
 * last round, and the helper's first row showed the work of its last. The file is read whole here (the SDK's reader
 * stays the fallback), cut where each continuation's message to it arrived, and each round follows the row that
 * started it: the spawn, then each SendMessage that resumed it. Each round's time is its own.
 */
async function spliceHelpers(sessionId: string, dir: string, entries: Array<{ events: ChatEvent[] }>): Promise<void> {
  let ids: string[] = [];
  try {
    ids = await listSubagents(sessionId, { dir });
  } catch {
    return;
  }
  for (const agent of ids) {
    let raws: unknown[] = [];
    try {
      raws = await getSubagentMessages(sessionId, agent, { dir });
    } catch {
      raws = [];
    }
    const file = readHelperFile(sessionId, dir, agent);
    const parent = file?.parent ?? raws.map((r) => (r as { parent_tool_use_id?: unknown }).parent_tool_use_id).find((v): v is string => typeof v === 'string');
    if (!parent) continue;
    if (file && file.records.length) raws = file.records.map((r) => ({ ...(r as Record<string, unknown>), parent_tool_use_id: parent }));
    spliceHelper(parent, raws, entries, dir);
  }
}

/**
 * A helper's whole file, as the CLI wrote it: `<config>/projects/<the folder>/<session>/subagents/agent-<id>.jsonl`,
 * its messages in the order written, and the tool use that started it (its `.meta.json`). Null when it cannot be
 * found or read; the SDK's reader is then what there is.
 */
function readHelperFile(sessionId: string, dir: string, agentId: string): { records: unknown[]; parent: string | null } | null {
  try {
    const { fs: { existsSync, readdirSync, readFileSync }, os: { homedir }, path: paths } = nodeModules();
    const join = (...parts: string[]): string => paths.join(...parts);
    const name = `agent-${agentId}.jsonl`;
    const roots = [process.env.CLAUDE_CONFIG_DIR, join(homedir(), '.claude')].filter((r): r is string => typeof r === 'string' && r.length > 0);
    let path: string | null = null;
    for (const root of roots) {
      const projects = join(root, 'projects');
      const guess = join(projects, dir.replace(/[^a-zA-Z0-9]/g, '-'), sessionId, 'subagents', name);
      if (existsSync(guess)) { path = guess; break; }
      if (!existsSync(projects)) continue;
      for (const folder of readdirSync(projects)) {
        const p = join(projects, folder, sessionId, 'subagents', name);
        if (existsSync(p)) { path = p; break; }
      }
      if (path) break;
    }
    if (!path) return null;
    const records: unknown[] = [];
    const seen = new Set<string>();
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let rec: unknown;
      try { rec = JSON.parse(line); } catch { continue; }
      if (!rec || typeof rec !== 'object') continue;
      const { type, uuid } = rec as { type?: unknown; uuid?: unknown };
      if ((type !== 'user' && type !== 'assistant') || typeof uuid !== 'string' || seen.has(uuid)) continue;
      seen.add(uuid);
      records.push(rec);
    }
    let parent: string | null = null;
    try {
      const meta: unknown = JSON.parse(readFileSync(path.replace(/\.jsonl$/, '.meta.json'), 'utf8'));
      const id = meta && typeof meta === 'object' ? (meta as { toolUseId?: unknown }).toolUseId : null;
      parent = typeof id === 'string' ? id : null;
    } catch {
      parent = null;
    }
    return { records, parent };
  } catch {
    return null;
  }
}

/** A replayed helper's start and end carry the stored message's own time, so its duration is real (1.8.0-test.5). */
/** A stored message's own time (ms), or null when it carries none. */
export function storedAt(raw: unknown): number | null {
  const stamp = (raw as { timestamp?: unknown } | null)?.timestamp;
  const at = typeof stamp === 'string' ? Date.parse(stamp) : typeof stamp === 'number' ? stamp : NaN;
  return Number.isFinite(at) ? at : null;
}

function stampReplayed(events: ChatEvent[], raw: unknown): ChatEvent[] {
  const at = storedAt(raw);
  if (at === null) return events;
  // A tool's call and its result too (1.8.0-test.15): a replayed row showed "0 ms", now the time between the two.
  return events.map((e) => (e.kind === 'subagent-start' || e.kind === 'subagent-end' || e.kind === 'subagent-resume' || e.kind === 'subagent-message' || e.kind === 'tool-call' || e.kind === 'tool-result' || e.kind === 'task-update' ? { ...e, at } : e));
}

/** The Claude provider's session store, scoped to a directory on every call. */
export const claudeStore: SessionStore = {
  list: (cwd, limit) => listVaultSessions(cwd, limit),
  createdAt: (sessionId, cwd) => sessionCreatedAt(sessionId, cwd),
  exists: (sessionId, cwd) => sessionExists(sessionId, cwd),
  read: (sessionId, cwd, cap) => readSessionReplay(sessionId, cwd, cap),
  fork: (sessionId, cwd, upToMessageId) => forkVaultSession(sessionId, cwd, upToMessageId),
  rename: (sessionId, cwd, title) => renameVaultSession(sessionId, cwd, title),
  delete: (sessionId, cwd) => deleteVaultSession(sessionId, cwd),
};
