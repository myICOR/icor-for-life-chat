/* WORK FROM LINEAR (1.8.0-test.14, ICOR-40, step 1: no server). Feedback (4 Dec 2026): "forge doesn't seem to be set up
 * with webhooks. so there is no way to mention the bot from within a task so it would get to work here?"
 *
 * While Obsidian runs, the plugin checks each Linear-connected bot's own Linear inbox about once a minute, with that
 * bot's own Linear connector (connectors per bot, 1.8.0-test.13) and its key, through Linear's GraphQL API. A
 * mention, an assignment or a delegation opens the bot's chat for that work in the background (the issue's nested
 * session when one carries the issue's id in its name, else the main chat), with the issue, the comment and its files.
 * The bot's answer there is posted on the issue as the bot's own comment (its key, so as itself), and the notification
 * is marked read. Nothing happens while Obsidian is closed; it catches up from the last check when it opens. It never
 * acts on a notification older than the bot's connector, and never twice on one.
 *
 * Pure: which connector is a bot's own Linear, the queries, reading Linear's answers, what is work, the marked message
 * the chat draws as "From Linear: ICOR-40 · <title>", and the record kept in linear-inbox.json. The poller
 * (./poller.ts) does the asking and the delivering. */

import type { Connector } from '../connectors/connectors';
import type { NestedSession } from '../bots/sessions';

/* Kept here, not imported: the chat's renderer reads this module, and connectors.ts brings the Mac Keychain (Node) with it. */
const connectorSlug = (name: string): string => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const connectorBots = (c: Pick<Connector, 'bots'>): 'all' | string[] => (Array.isArray(c.bots) ? c.bots.filter((b) => typeof b === 'string') : 'all');

/* ------------------------------------------------------------ connectors */

/** Whether a connector reaches Linear: its service or name says so ("Linear", "Linear · Forge"). */
export function isLinearConnector(c: Pick<Connector, 'name' | 'service' | 'url'>): boolean {
  const slug = connectorSlug(c.service ?? c.name);
  return slug === 'linear' || slug.startsWith('linear-');
}

/**
 * A bot's OWN Linear connector: one added for it (its owner), or one only it may use. A Linear connector every bot may
 * use is the person's (their identity in Linear), so no bot reads its inbox as its own.
 */
export function ownLinearConnector(list: readonly Connector[], botId: string): Connector | null {
  const linear = list.filter((c) => isLinearConnector(c) && c.kind === 'http' && !!c.url && c.key.place !== 'none');
  const owned = linear.find((c) => c.owner === botId && connectorBots(c) !== 'all' && (connectorBots(c) as string[]).includes(botId));
  if (owned) return owned;
  return linear.find((c) => {
    const bots = connectorBots(c);
    return bots !== 'all' && bots.length === 1 && bots[0] === botId;
  }) ?? null;
}

/** Linear's GraphQL address for a connector: Linear's own API for Linear's MCP server, else `<origin>/graphql` (a test server). */
export function graphqlEndpoint(c: Pick<Connector, 'url'>): string | null {
  try {
    const u = new URL((c.url ?? '').trim());
    if (/(^|\.)linear\.app$/i.test(u.hostname)) return 'https://api.linear.app/graphql';
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname))) return null;
    return `${u.origin}/graphql`;
  } catch {
    return null;
  }
}

/** The Authorization header for a key: a personal API key as it is (Linear's rule), an OAuth token as Bearer. */
export function authHeader(key: string): string {
  const k = key.trim().replace(/^Bearer\s+/i, '');
  return /^lin_api_/.test(k) ? k : `Bearer ${k}`;
}

/** Files are fetched with the bot's key only from Linear's own upload host or the connector's own server, never elsewhere. */
export function fileHostAllowed(url: string, endpoint: string): boolean {
  try {
    const u = new URL(url);
    const e = new URL(endpoint);
    if (u.hostname === 'uploads.linear.app' && u.protocol === 'https:') return true;
    return u.origin === e.origin && e.hostname !== 'api.linear.app';
  } catch {
    return false;
  }
}

/* --------------------------------------------------------------- queries */

/** The bot's newest notifications (25), with the issue and the comment each is about. One request a minute per bot. */
export const NOTIFICATIONS_QUERY = `query IcorInbox {
  notifications(first: 25, orderBy: createdAt) {
    nodes {
      id type createdAt readAt archivedAt
      actor { id name displayName }
      ... on IssueNotification {
        issue { id identifier title description url attachments { nodes { title url } } }
        comment { id body url parent { id } user { name displayName } }
      }
    }
  }
}`;

export const MARK_READ_MUTATION = `mutation IcorMarkRead($id: String!, $readAt: DateTime!) {
  notificationUpdate(id: $id, input: { readAt: $readAt }) { success }
}`;

export const COMMENT_MUTATION = `mutation IcorComment($issueId: String!, $body: String!, $parentId: String) {
  commentCreate(input: { issueId: $issueId, body: $body, parentId: $parentId }) { success comment { id url } }
}`;

/* ------------------------------------------------------- Linear's answers */

export type WorkKind = 'mention' | 'assignment' | 'delegation';

/** What a notification type means for the bot: a mention, an assignment, a delegation, or nothing to act on. */
export function workKind(type: string): WorkKind | null {
  if (/delegat/i.test(type)) return 'delegation';
  if (/assignedtoyou/i.test(type)) return 'assignment';
  if (/mention$/i.test(type)) return 'mention';
  return null;
}

export interface LinearWork {
  /** The notification's id (marked read when answered). */
  id: string;
  type: string;
  kind: WorkKind;
  createdAt: number;
  read: boolean;
  actor: string | null;
  issue: { id: string; identifier: string; title: string; description: string; url: string; attachments: Array<{ title: string; url: string }> };
  comment: { id: string; body: string; url: string | null; parentId: string | null; author: string | null } | null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const ms = (v: unknown): number => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : 0;
};

/** Linear's answer to NOTIFICATIONS_QUERY, read as work; anything without an issue, archived, or not work is left out. */
export function parseNotifications(json: unknown): LinearWork[] {
  const nodes = (json as { data?: { notifications?: { nodes?: unknown } } } | null)?.data?.notifications?.nodes;
  if (!Array.isArray(nodes)) return [];
  const out: LinearWork[] = [];
  for (const n of nodes) {
    const r = (n ?? {}) as Record<string, unknown>;
    const kind = workKind(str(r.type));
    const issue = (r.issue ?? null) as Record<string, unknown> | null;
    if (!kind || !issue || !str(r.id) || !str(issue.id) || r.archivedAt) continue;
    const c = (r.comment ?? null) as Record<string, unknown> | null;
    const actor = (r.actor ?? null) as Record<string, unknown> | null;
    const user = (c?.user ?? null) as Record<string, unknown> | null;
    const atts = ((issue.attachments as { nodes?: unknown } | undefined)?.nodes ?? []) as unknown[];
    out.push({
      id: str(r.id),
      type: str(r.type),
      kind,
      createdAt: ms(r.createdAt),
      read: !!r.readAt,
      actor: str(actor?.name) || str(actor?.displayName) || null,
      issue: {
        id: str(issue.id),
        identifier: str(issue.identifier) || str(issue.id),
        title: str(issue.title),
        description: str(issue.description),
        url: str(issue.url),
        attachments: Array.isArray(atts) ? atts.map((a) => ({ title: str((a as Record<string, unknown>)?.title), url: str((a as Record<string, unknown>)?.url) })).filter((a) => a.url) : [],
      },
      comment: c && str(c.id) ? {
        id: str(c.id),
        body: str(c.body),
        url: str(c.url) || null,
        parentId: str((c.parent as Record<string, unknown> | null)?.id) || null,
        author: str(user?.name) || str(user?.displayName) || null,
      } : null,
    });
  }
  return out;
}

/** Linear's GraphQL error codes in an answer (RATELIMITED, AUTHENTICATION_ERROR…), empty when none. */
export function graphqlErrors(json: unknown): string[] {
  const errors = (json as { errors?: unknown } | null)?.errors;
  if (!Array.isArray(errors)) return [];
  return errors.map((e) => {
    const r = (e ?? {}) as { message?: unknown; extensions?: { code?: unknown } };
    return str(r.extensions?.code) || str(r.message) || 'error';
  });
}

/** How far back a check looks when it catches up: a little before the last check (clocks differ), never before the bot's connector. */
export const OVERLAP_MS = 5 * 60_000;
/** A catch-up never reaches further back than this (two weeks closed: the oldest is left to the person). */
export const CATCH_UP_MAX_MS = 14 * 24 * 60 * 60_000;

export function sinceFor(lastCheck: number | null, connectorAddedAt: number, now: number): number {
  const floor = Math.max(connectorAddedAt || 0, now - CATCH_UP_MAX_MS);
  return lastCheck ? Math.max(lastCheck - OVERLAP_MS, floor) : floor;
}

/**
 * The work to act on now, oldest first: unread, newer than `since`, not acted on before. One that failed and is to be
 * tried again (`retry`) is taken however old, as long as it is newer than `floor` (the bot's connector).
 */
export function pickWork(list: readonly LinearWork[], since: number, handled: ReadonlySet<string>, retry: ReadonlySet<string> = new Set(), floor = 0): LinearWork[] {
  return list
    .filter((w) => !w.read && !handled.has(w.id) && (w.createdAt > since || (retry.has(w.id) && w.createdAt > floor)))
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** The bot's nested session for an issue: one whose name carries the issue's id ("ICOR-40 Linear inbox"). */
export function linkedSession(nested: readonly NestedSession[], botId: string, identifier: string): NestedSession | null {
  const id = identifier.trim().toLowerCase();
  if (!id) return null;
  const re = new RegExp(`(^|[^a-z0-9])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i');
  return nested.filter((n) => n.bot === botId && !n.group).sort((a, b) => b.createdAt - a.createdAt).find((n) => re.test(n.name)) ?? null;
}

/** The files a comment or an issue's text links: markdown images and links, Linear's uploads first. At most `max`. */
export function fileLinks(markdown: string, max = 5): Array<{ name: string; url: string }> {
  const out: Array<{ name: string; url: string }> = [];
  const seen = new Set<string>();
  for (const m of markdown.matchAll(/!?\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g)) {
    const url = m[2]!;
    if (seen.has(url) || !/uploads\.linear\.app|\/uploads?\//i.test(url)) continue;
    seen.add(url);
    out.push({ name: (m[1] || url.split('/').pop() || 'file').trim(), url });
    if (out.length >= max) break;
  }
  return out;
}

/** A file's name as it may stand on disk. */
export function safeFileName(name: string, i: number): string {
  const clean = name.replace(/[\\/:*?"<>|\n\r\t]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `${String(i + 1).padStart(2, '0')} ${clean || 'file'}`;
}

/* ---------------------------------------------------- the marked message */

const attr = (v: string): string => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, ' ');
const unattr = (v: string): string => v.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const KIND_WORDS: Record<WorkKind, string> = { mention: 'mentioned you', assignment: 'assigned it to you', delegation: 'delegated it to you' };

/**
 * What the bot's chat receives: the work inside a marker (drawn as "From Linear: ICOR-40 · <title>" with the comment
 * quoted, never as the person's words), the issue, the comment, its files, and what happens with the answer.
 */
export function linearText(w: LinearWork, botName: string, files: ReadonlyArray<{ name: string; path: string }>): string {
  const who = w.comment?.author ?? w.actor ?? 'Someone';
  const quote = (w.comment?.body ?? '').trim();
  const lines = [
    `<icor-linear id="${attr(w.id)}" issue="${attr(w.issue.identifier)}" title="${attr(w.issue.title)}" url="${attr(w.comment?.url ?? w.issue.url)}" kind="${w.kind}" from="${attr(who)}">`,
    `${who} ${KIND_WORDS[w.kind]} in Linear, on ${w.issue.identifier} · ${w.issue.title}${w.issue.url ? ` (${w.issue.url})` : ''}.`,
  ];
  if (quote) lines.push('', 'The comment:', ...quote.split('\n').map((l) => `> ${l}`));
  const desc = w.issue.description.trim();
  if (desc) lines.push('', 'The issue:', desc.length > 6000 ? `${desc.slice(0, 6000)}\n(the rest is in Linear)` : desc);
  if (w.issue.attachments.length) lines.push('', 'Linked to the issue:', ...w.issue.attachments.slice(0, 10).map((a) => `- ${a.title || a.url}: ${a.url}`));
  if (files.length) lines.push('', 'Its files, downloaded for you (read them from these paths):', ...files.map((f) => `- ${f.name}: ${f.path}`));
  lines.push(
    '</icor-linear>',
    `(Work from Linear for you, ${botName}. Do what is asked. Your answer in this chat is posted on ${w.issue.identifier} as your own comment in Linear, as you, ${w.comment ? 'in reply to that comment' : 'on the issue'}, and the notification is marked read: so write it for the people on the issue, and do not post it again yourself. Linear is a team tool: keep the person's private notes, opinions and personal details out of it.)`,
  );
  return lines.join('\n');
}

export interface LinearMarker {
  id: string;
  issue: string;
  title: string;
  url: string;
  kind: WorkKind;
  from: string;
  comment: string;
}

/** A turn's text read back as work from Linear (live or from the stored session), or null for anything else. */
export function parseLinear(text: string): LinearMarker | null {
  const m = /^\s*<icor-linear ([^>]*)>\n?([\s\S]*?)\n?<\/icor-linear>/.exec(text);
  if (!m) return null;
  const attrs = new Map<string, string>();
  for (const a of (m[1] ?? '').matchAll(/([a-z-]+)="([^"]*)"/g)) attrs.set(a[1]!, unattr(a[2]!));
  const id = attrs.get('id');
  const issue = attrs.get('issue');
  if (!id || !issue) return null;
  const kind = attrs.get('kind');
  const body = m[2] ?? '';
  const quoted = /\nThe comment:\n((?:> ?[^\n]*\n?)+)/.exec(body);
  return {
    id, issue,
    title: attrs.get('title') ?? '',
    url: attrs.get('url') ?? '',
    kind: kind === 'assignment' || kind === 'delegation' ? kind : 'mention',
    from: attrs.get('from') ?? '',
    comment: quoted ? quoted[1]!.split('\n').map((l) => l.replace(/^> ?/, '')).join('\n').trim() : '',
  };
}

/** The line the chat shows on top: "From Linear: ICOR-40 · <title>". */
export function linearHeadline(p: Pick<LinearMarker, 'issue' | 'title'>): string {
  return `From Linear: ${p.issue}${p.title ? ` · ${p.title}` : ''}`;
}

/** Who did what, under it: "Sam Rivera mentioned Forge", "Sam Rivera assigned it to Forge". */
export function linearByline(p: Pick<LinearMarker, 'from' | 'kind'>, botName: string | null): string {
  const bot = botName ?? 'the bot';
  const who = p.from || 'Someone';
  if (p.kind === 'assignment') return `${who} assigned it to ${bot}`;
  if (p.kind === 'delegation') return `${who} delegated it to ${bot}`;
  return `${who} mentioned ${bot}`;
}

/* ------------------------------------------------------------ the record */

export interface InboxResult {
  state: 'working' | 'answered' | 'failed';
  at: number;
  commentUrl?: string | null;
  reason?: string;
  attempts?: number;
}

export interface BotInbox {
  /** Turned off for this bot in the settings. */
  off?: boolean;
  /** When the last check that Linear answered was sent (ms), for the catch-up. */
  lastCheck?: number;
  /** Notifications acted on (ids), the newest last. */
  handled: string[];
  /** The last problem in words, for the settings. */
  problem?: string | null;
}

export interface InboxState {
  bots: Record<string, BotInbox>;
  results: Record<string, InboxResult>;
}

export const HANDLED_CAP = 300;
export const RESULTS_CAP = 200;

export function readInboxState(raw: unknown): InboxState {
  const out: InboxState = { bots: {}, results: {} };
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as { bots?: unknown; results?: unknown };
  if (r.bots && typeof r.bots === 'object') {
    for (const [id, v] of Object.entries(r.bots as Record<string, unknown>)) {
      const b = (v ?? {}) as Partial<BotInbox>;
      out.bots[id] = {
        ...(b.off === true ? { off: true } : {}),
        ...(typeof b.lastCheck === 'number' && b.lastCheck > 0 ? { lastCheck: b.lastCheck } : {}),
        handled: Array.isArray(b.handled) ? b.handled.filter((x): x is string => typeof x === 'string').slice(-HANDLED_CAP) : [],
        ...(typeof b.problem === 'string' ? { problem: b.problem } : {}),
      };
    }
  }
  if (r.results && typeof r.results === 'object') {
    for (const [id, v] of Object.entries(r.results as Record<string, unknown>)) {
      const x = (v ?? {}) as Partial<InboxResult>;
      if (x.state !== 'working' && x.state !== 'answered' && x.state !== 'failed') continue;
      out.results[id] = { state: x.state, at: typeof x.at === 'number' ? x.at : 0, ...(typeof x.commentUrl === 'string' ? { commentUrl: x.commentUrl } : {}), ...(typeof x.reason === 'string' ? { reason: x.reason } : {}), ...(typeof x.attempts === 'number' ? { attempts: x.attempts } : {}) };
    }
  }
  return out;
}

/** Keep the newest results only. */
export function trimResults(results: Record<string, InboxResult>): Record<string, InboxResult> {
  const entries = Object.entries(results).sort((a, b) => a[1].at - b[1].at);
  return Object.fromEntries(entries.slice(-RESULTS_CAP));
}

/** The footer the chat shows under the work once it is answered or failed. */
export function resultLine(r: InboxResult | null, botName: string | null, issue: string): string | null {
  if (!r) return null;
  if (r.state === 'working') return `${botName ?? 'The bot'} is on it. Its answer goes to ${issue} in Linear.`;
  if (r.state === 'answered') return `Answered on ${issue} in Linear as ${botName ?? 'the bot'} · marked read`;
  return `Not posted to Linear: ${r.reason ?? 'it did not go through'}`;
}

/** How long to wait after failures in a row: a minute, doubling, at most 15 minutes; Linear's own Retry-After wins when longer. */
export function backoffMs(failures: number, retryAfterSeconds: number | null = null): number {
  const base = Math.min(15 * 60_000, 60_000 * 2 ** Math.max(0, failures - 1));
  const told = retryAfterSeconds && retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : 0;
  return Math.max(base, Math.min(told, 60 * 60_000));
}

/** "just now", "3 min ago", "17:42", for the settings. */
export function checkedWords(at: number | null | undefined, now: number): string {
  if (!at) return 'Not checked yet';
  const d = now - at;
  if (d < 90_000) return 'Checked just now';
  if (d < 60 * 60_000) return `Checked ${Math.round(d / 60_000)} min ago`;
  return `Checked ${new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;
}
