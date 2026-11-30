/* CONVERSATIONS, AS OBJECTS (0.22): one kind of note for every conversation,
 * with a bot or without, in the conversations folder (`09 AI/Conversations`
 * in ICOR for Life), by year and month. `type: conversation`, its date, and
 * for a bot `bot: "[[Holista]]"`, so the bot, the notes it was asked about and
 * the notes it worked on are all links: in the backlinks, in the graph, and
 * for the next AI that reads it.
 *
 * A bot's conversation never ends: one note per day, `YYYY-MM-DD Holista
 * conversation.md` (never after the day alone, so `[[YYYY-MM-DD]]` still
 * reaches the daily note). A plain chat is one note, `YYYY-MM-DD HHmm <title>.md`.
 * Both are appended to as the chat goes and never rewritten. No H1: the file
 * name is the title. Pure. */

export interface LoggedTurn {
  role: 'user' | 'assistant';
  text: string;
  at: number;
  /** Link texts of the notes this answer read or changed. */
  touched?: string[];
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** The local calendar day of a time, as YYYY-MM-DD. */
export function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function timeOf(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const safeName = (s: string, fallback: string): string => s.replace(/[\\/:*?"<>|#^[\]]+/g, ' ').replace(/\s+/g, ' ').trim() || fallback;

/** A bot's note for one day, vault-relative. */
export function conversationNotePath(root: string, botName: string, day: string): string {
  const [y, m] = day.split('-');
  return `${root}/${y}/${m}/${day} ${safeName(botName, 'Bot')} conversation.md`;
}

/** A plain chat's note, named after when it started and its first words. */
export function chatNotePath(root: string, startedAt: number, title: string): string {
  const day = dayOf(startedAt);
  const [y, m] = day.split('-');
  const d = new Date(startedAt);
  return `${root}/${y}/${m}/${day} ${pad(d.getHours())}${pad(d.getMinutes())} ${safeName(title, 'Chat').slice(0, 60).trim()}.md`;
}

export interface NoteHead {
  day: string;
  provider: string;
  /** `[[Holista]]` for a bot's note; null for a plain chat. */
  botLink: string | null;
  /** A plain chat's sessions, so the note can resume it. */
  sessionIds?: readonly string[];
}

/** The frontmatter of a new conversation note. */
export function conversationNoteHead(h: NoteHead): string {
  const lines = ['---', 'type: conversation', `date: ${h.day}`];
  if (h.botLink) lines.push(`bot: ${JSON.stringify(h.botLink)}`);
  lines.push(`provider: ${h.provider}`);
  if (!h.botLink) {
    lines.push('source: icor-chat');
    lines.push(`session_ids: [${(h.sessionIds ?? []).map((s) => JSON.stringify(s)).join(', ')}]`);
  }
  lines.push(`created: ${h.day}`, '---', '');
  return lines.join('\n');
}

/**
 * The notes and bots a message names with @ (the composer's mention syntax,
 * `@path` or `@"a path"`), as links. `resolve` answers the link text for a
 * path or a bot's name, or null to leave it as it was.
 */
export function linkMentions(text: string, resolve: (raw: string) => string | null): string {
  return text.replace(/(^|\s)@(?:"([^"]+)"|([^\s"@]+))/g, (whole, lead: string, quoted?: string, bare?: string) => {
    const raw = (quoted ?? bare ?? '').replace(/[.,;:!?)]+$/, '');
    const trail = (bare ?? '').slice(raw.length);
    const link = raw ? resolve(raw) : null;
    return link ? `${lead}[[${link}]]${quoted ? '' : trail}` : whole;
  });
}

export interface RenderOptions {
  /** The bot's link text (`Holista`), or null for a plain chat (the assistant is "AI"). */
  botLink: string | null;
  linkify: (text: string) => string;
}

/** Turns as text to append: who and when on one line, the words under it, then what the answer worked on. */
export function renderTurns(turns: readonly LoggedTurn[], opts: RenderOptions): string {
  const out: string[] = [];
  const speaker = opts.botLink ? `[[${opts.botLink}]]` : 'AI';
  for (const t of turns) {
    const text = t.text.trim();
    if (!text) continue;
    const who = `**${t.role === 'user' ? 'You' : speaker}**`;
    out.push(t.at > 0 ? `${who} · ${timeOf(t.at)}` : who, '', t.role === 'user' ? opts.linkify(text) : text, '');
    if (t.role === 'assistant' && t.touched?.length) {
      out.push(`Worked on: ${[...new Set(t.touched)].map((l) => `[[${l}]]`).join(' · ')}`, '');
    }
  }
  return out.join('\n');
}

export interface ChatNoteInput {
  startedAt: number;
  provider: string;
  sessionIds: readonly string[];
  turns: readonly LoggedTurn[];
  subagents: ReadonlyArray<{ agentType: string; description: string; status: string }>;
}

/** A saved chat's whole note: a conversation object with its sessions, so it can resume, and its helpers on one line. */
export function renderChatNote(input: ChatNoteInput, linkify: (text: string) => string = (t) => t): string {
  const head = conversationNoteHead({ day: dayOf(input.startedAt), provider: input.provider, botLink: null, sessionIds: input.sessionIds });
  const lines = [head + renderTurns(input.turns, { botLink: null, linkify })];
  if (input.subagents.length > 0) {
    lines.push(`Helpers: ${input.subagents.map((t) => `${t.agentType} (${t.description || 'task'}, ${t.status})`).join(' · ')}`, '');
  }
  return lines.join('\n');
}

/** Turns grouped by the day they happened on, in order. */
export function byDay(turns: readonly LoggedTurn[]): Array<{ day: string; turns: LoggedTurn[] }> {
  const out: Array<{ day: string; turns: LoggedTurn[] }> = [];
  for (const t of turns) {
    const day = dayOf(t.at);
    const last = out[out.length - 1];
    if (last && last.day === day) last.turns.push(t);
    else out.push({ day, turns: [t] });
  }
  return out;
}

/** The last words of a conversation, for the Bots tab's second line. */
export function lastLine(noteText: string): string {
  const body = noteText.replace(/^---[\s\S]*?\n---\s*\n/, '');
  const lines = body
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^\*\*[^*]+\*\*( · \d{2}:\d{2})?$/.test(l) && !l.startsWith('Worked on:') && !l.startsWith('Helpers:') && !l.startsWith('>'));
  const line = lines[lines.length - 1] ?? '';
  return line.replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, '$2').replace(/[*_`#>[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
}

/** The tools that read or change one file, and where each keeps its path. */
const FILE_TOOLS: Record<string, readonly string[]> = {
  Read: ['file_path', 'path'], Edit: ['file_path'], MultiEdit: ['file_path'], Write: ['file_path'], NotebookEdit: ['notebook_path'],
  read_note: ['path'], write_note: ['path'], edit_note: ['path'],
};

export interface ToolCallLike {
  kind: string;
  name?: string;
  target?: string;
  input?: Record<string, unknown>;
}

/**
 * The vault files a run of events read or changed, vault-relative, in the
 * order first touched, once each. A path outside the vault, a hidden one
 * (`.obsidian/`, `.claude/`) and the ones in `skip` are left out.
 */
export function touchedPaths(events: readonly ToolCallLike[], vaultPath: string, skip: readonly string[] = []): string[] {
  const base = vaultPath.replace(/\\/g, '/').replace(/\/+$/, '');
  const out: string[] = [];
  for (const e of events) {
    if (e.kind !== 'tool-call' || !e.name) continue;
    const keys = FILE_TOOLS[e.name];
    if (!keys) continue;
    let raw = '';
    for (const k of keys) {
      const v = e.input?.[k];
      if (typeof v === 'string' && v.trim()) {
        raw = v.trim();
        break;
      }
    }
    raw = (raw || e.target || '').replace(/\\/g, '/');
    if (!raw) continue;
    let rel = raw;
    if (raw.startsWith('/')) {
      if (!base || !raw.startsWith(`${base}/`)) continue;
      rel = raw.slice(base.length + 1);
    }
    rel = rel.replace(/^\.\//, '');
    if (!rel || rel.split('/').some((part) => part.startsWith('.') || part === '..')) continue;
    if (skip.includes(rel) || out.includes(rel)) continue;
    out.push(rel);
  }
  return out;
}
