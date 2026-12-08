/* THE LINEAR INBOX POLLER (1.8.0-test.14, ICOR-40). About once a minute while Obsidian runs: for each bot with its own
 * Linear connector and the check on, ask Linear for its newest notifications (one request), pick the unread
 * mentions, assignments and delegations since the last check (never older than the connector), and for each: record
 * it as taken (so it is never done twice, also after a crash), fetch its files, open the bot's chat in the background
 * with it, wait for the answer, post the answer on the issue as the bot (its key), and mark the notification read.
 * One piece of work at a time per bot; a failing bot waits longer each time (a minute, doubling, at most 15 minutes,
 * or Linear's own Retry-After). Everything it touches comes in through `InboxDeps`, so the tests drive it whole. */

import type { Connector } from '../connectors/connectors';
import type { NestedSession } from '../bots/sessions';
import type { Http } from '../connectors/oauth';
import {
  COMMENT_MUTATION, MARK_READ_MUTATION, NOTIFICATIONS_QUERY, authHeader, backoffMs, fileHostAllowed, fileLinks, graphqlEndpoint,
  graphqlErrors, linearText, linkedSession, ownLinearConnector, parseNotifications, pickWork, readInboxState, safeFileName, sinceFor,
  trimResults, HANDLED_CAP,
} from './inbox';
import type { InboxResult, InboxState, LinearWork } from './inbox';

export const POLL_MS = 60_000;
/** At most this many pieces of work are taken per bot per check (the rest come with the next one). */
export const PER_CHECK = 3;
/** A failed delivery is tried again at most this many times in all. */
export const MAX_ATTEMPTS = 3;

export interface InboxDeps {
  bots(): ReadonlyArray<{ id: string; name: string }>;
  connectors(): readonly Connector[];
  /** A connector's key, for the inbox only (never to a view or a bot). */
  keyFor(name: string): string | null;
  http: Http;
  /** Fetch a file with these headers and keep it on this computer; its path, or null. */
  fetchFile(url: string, headers: Record<string, string>, folder: string, name: string): Promise<string | null>;
  nested(botId: string): readonly NestedSession[];
  /** Open the bot's chat (its nested session, or its main chat) in the background with the text; its answer. */
  deliver(botId: string, nestedId: string | null, text: string): Promise<string>;
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  now(): number;
  /** Something changed for a view to repaint (a result, a check). */
  changed?(notificationId: string | null): void;
}

export class LinearInbox {
  private state: InboxState = { bots: {}, results: {} };
  private loaded = false;
  private checking = false;
  /** Per bot: failures in a row and the earliest next check (in memory: a reload checks at once). */
  private readonly wait = new Map<string, { failures: number; next: number }>();
  /** Per bot: the work it is answering now, one at a time. */
  private readonly queues = new Map<string, Promise<void>>();

  constructor(private readonly deps: InboxDeps) {}

  async load(): Promise<void> {
    try {
      const text = await this.deps.read();
      this.state = readInboxState(text ? JSON.parse(text) : null);
    } catch {
      this.state = { bots: {}, results: {} };
    }
    this.loaded = true;
  }

  private async save(): Promise<void> {
    this.state.results = trimResults(this.state.results);
    await this.deps.write(JSON.stringify(this.state, null, 2));
  }

  /** The bots whose own Linear inbox can be checked, with their connector and whether the check is on. */
  inboxes(): Array<{ id: string; name: string; connector: Connector; on: boolean; lastCheck: number | null; problem: string | null }> {
    const list = this.deps.connectors();
    const out = [];
    for (const b of this.deps.bots()) {
      const c = ownLinearConnector(list, b.id);
      if (!c) continue;
      const s = this.state.bots[b.id];
      out.push({ id: b.id, name: b.name, connector: c, on: !s?.off, lastCheck: s?.lastCheck ?? null, problem: s?.problem ?? null });
    }
    return out;
  }

  /** Turn the check off or on for a bot (Settings → Work from Linear). */
  async setOn(botId: string, on: boolean): Promise<void> {
    const s = this.state.bots[botId] ?? { handled: [] };
    if (on) delete s.off;
    else s.off = true;
    this.state.bots[botId] = s;
    await this.save();
    this.deps.changed?.(null);
  }

  result(notificationId: string): InboxResult | null {
    return this.state.results[notificationId] ?? null;
  }

  /** One check of every inbox. Never two at once. */
  async tick(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      if (!this.loaded) await this.load();
      for (const inbox of this.inboxes()) {
        if (!inbox.on) continue;
        const w = this.wait.get(inbox.id);
        if (w && w.next > this.deps.now()) continue;
        await this.checkBot(inbox.id, inbox.name, inbox.connector);
      }
    } finally {
      this.checking = false;
    }
  }

  private async post(endpoint: string, key: string, query: string, variables: Record<string, unknown> = {}): Promise<{ status: number; json: unknown; retryAfter: number | null }> {
    const r = await this.deps.http({
      url: endpoint,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader(key) },
      body: JSON.stringify({ query, variables }),
    });
    let json: unknown = null;
    try {
      json = JSON.parse(r.text);
    } catch {
      json = null;
    }
    const ra = Number(r.headers['retry-after'] ?? r.headers['Retry-After'] ?? NaN);
    return { status: r.status, json, retryAfter: Number.isFinite(ra) ? ra : null };
  }

  private fail(botId: string, problem: string, retryAfter: number | null): void {
    const w = this.wait.get(botId) ?? { failures: 0, next: 0 };
    w.failures += 1;
    w.next = this.deps.now() + backoffMs(w.failures, retryAfter);
    this.wait.set(botId, w);
    const s = this.state.bots[botId] ?? { handled: [] };
    s.problem = problem;
    this.state.bots[botId] = s;
  }

  private async checkBot(botId: string, botName: string, c: Connector): Promise<void> {
    const endpoint = graphqlEndpoint(c);
    const key = this.deps.keyFor(c.name);
    if (!endpoint || !key) {
      this.fail(botId, endpoint ? `${c.name} has no key kept.` : `${c.name} has no address Linear answers on.`, null);
      await this.save();
      return;
    }
    const sentAt = this.deps.now();
    let res: Awaited<ReturnType<LinearInbox['post']>>;
    try {
      res = await this.post(endpoint, key, NOTIFICATIONS_QUERY);
    } catch (e) {
      this.fail(botId, `Linear could not be reached (${e instanceof Error ? e.message : String(e)}).`, null);
      await this.save();
      return;
    }
    const errors = graphqlErrors(res.json);
    if (res.status === 429 || errors.includes('RATELIMITED')) {
      this.fail(botId, 'Linear asked to slow down; the next check waits.', res.retryAfter);
      await this.save();
      return;
    }
    if (res.status === 401 || res.status === 403 || errors.some((e) => /AUTH|FORBIDDEN/i.test(e))) {
      this.fail(botId, `Linear did not take ${c.name}'s key.`, null);
      await this.save();
      return;
    }
    if (res.status >= 400 || errors.length) {
      this.fail(botId, `Linear answered with an error (${res.status}${errors.length ? `, ${errors[0]}` : ''}).`, res.retryAfter);
      await this.save();
      return;
    }
    this.wait.delete(botId);
    const s = this.state.bots[botId] ?? { handled: [] };
    const since = sinceFor(s.lastCheck ?? null, c.addedAt, sentAt);
    const handled = new Set(s.handled);
    const retry = new Set(Object.entries(this.state.results).filter(([, r]) => r.state === 'failed' && (r.attempts ?? 1) < MAX_ATTEMPTS).map(([id]) => id));
    const work = pickWork(parseNotifications(res.json), since, handled, retry, c.addedAt).slice(0, PER_CHECK);
    for (const w of work) s.handled = [...s.handled.filter((x) => x !== w.id), w.id].slice(-HANDLED_CAP);
    s.lastCheck = sentAt;
    s.problem = null;
    this.state.bots[botId] = s;
    for (const w of work) this.state.results[w.id] = { state: 'working', at: sentAt, attempts: (this.state.results[w.id]?.attempts ?? 0) + 1 };
    // Taken before anything is done with it: a crash or a reload never does it twice.
    await this.save();
    this.deps.changed?.(null);
    for (const w of work) this.enqueue(botId, () => this.answer(botId, botName, endpoint, key, w));
  }

  private enqueue(botId: string, job: () => Promise<void>): void {
    const before = this.queues.get(botId) ?? Promise.resolve();
    const next = before.then(job, job).catch(() => undefined);
    this.queues.set(botId, next);
  }

  /** Wait for every bot's work in hand (the tests). */
  async idle(): Promise<void> {
    await Promise.all([...this.queues.values()]);
  }

  private async answer(botId: string, botName: string, endpoint: string, key: string, w: LinearWork): Promise<void> {
    const files: Array<{ name: string; path: string }> = [];
    const links = fileLinks(`${w.comment?.body ?? ''}\n${w.issue.description}`);
    for (const [i, f] of links.entries()) {
      if (!fileHostAllowed(f.url, endpoint)) continue;
      try {
        const path = await this.deps.fetchFile(f.url, { Authorization: authHeader(key) }, w.issue.identifier, safeFileName(f.name, i));
        if (path) files.push({ name: f.name, path });
      } catch {
        // A file that does not come is left out; its link is still in the comment.
      }
    }
    const session = linkedSession(this.deps.nested(botId), botId, w.issue.identifier);
    let answer = '';
    try {
      answer = (await this.deps.deliver(botId, session?.id ?? null, linearText(w, botName, files))).trim();
    } catch (e) {
      await this.settle(botId, w, { state: 'failed', reason: `the chat could not answer (${e instanceof Error ? e.message : String(e)})` });
      return;
    }
    if (!answer) {
      await this.settle(botId, w, { state: 'failed', reason: 'the answer was empty' });
      return;
    }
    let commentUrl: string | null = null;
    try {
      const r = await this.post(endpoint, key, COMMENT_MUTATION, { issueId: w.issue.id, body: answer, parentId: w.comment ? (w.comment.parentId ?? w.comment.id) : null });
      const ok = (r.json as { data?: { commentCreate?: { success?: boolean; comment?: { url?: string } } } } | null)?.data?.commentCreate;
      if (r.status >= 400 || !ok?.success) throw new Error(graphqlErrors(r.json)[0] ?? `status ${r.status}`);
      commentUrl = ok.comment?.url ?? null;
    } catch (e) {
      await this.settle(botId, w, { state: 'failed', reason: `Linear did not take the comment (${e instanceof Error ? e.message : String(e)})` });
      return;
    }
    try {
      await this.post(endpoint, key, MARK_READ_MUTATION, { id: w.id, readAt: new Date(this.deps.now()).toISOString() });
    } catch {
      // Posted but not marked read: it is in the handled list, so it is not done again.
    }
    await this.settle(botId, w, { state: 'answered', commentUrl });
  }

  private async settle(botId: string, w: LinearWork, r: Omit<InboxResult, 'at'>): Promise<void> {
    const attempts = this.state.results[w.id]?.attempts ?? 1;
    this.state.results[w.id] = { ...r, at: this.deps.now(), attempts };
    // A failed delivery is tried again with a later check, a few times at most.
    if (r.state === 'failed' && attempts < MAX_ATTEMPTS) {
      const s = this.state.bots[botId];
      if (s) s.handled = s.handled.filter((x) => x !== w.id);
    }
    await this.save();
    this.deps.changed?.(w.id);
  }
}
