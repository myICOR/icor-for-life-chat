/* Tool vocabulary that is the PLUGIN'S, not any provider's.
 *
 * What a call was for, what to show on its row, how to bound its result: none
 * of that depends on which agent runs the tool. Claude Code and Codex both
 * send a Bash command with a description and a Read with a path,
 * and the sentence the row prints has to be the same sentence whichever of
 * them sent it. So the rules live here, above the provider seam, and every
 * provider's normaliser imports them. Nothing in this file knows a wire
 * format: it takes a tool name and its input record and gives words back. */

import { connectorToolLabel } from '../connectors/toolApps';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

/** The argument of a tool call worth showing on the row: one line, no JSON dump. */
export function toolTarget(name: string, input: Record<string, unknown>): string {
  const first = (...keys: string[]): string | null => {
    for (const k of keys) {
      const v = str(input[k]);
      if (v) return v;
    }
    return null;
  };
  switch (name) {
    case 'Bash':
      return first('command') ?? '';
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'NotebookEdit':
      return first('file_path', 'notebook_path') ?? '';
    case 'Glob':
    case 'Grep':
      return first('pattern') ?? '';
    case 'WebFetch':
    case 'WebSearch':
      return first('url', 'query') ?? '';
    case 'Task':
    case 'Agent':
      return first('description', 'subagent_type') ?? '';
    case 'TodoWrite':
      return '';
    case 'SendMessage':
      return first('summary', 'to') ?? '';
    default:
      return first('description', 'path', 'file_path', 'command', 'query', 'pattern', 'url') ?? '';
  }
}

/* THE PURPOSE LINE: what the call did, said once, in words a person reads.
 *
 * The row used to print the tool's raw argument, and for Bash that is the
 * shell command. In this vault every command begins with `cd "/Users/example/My
 * Life Folder - TR" &&`, so a run of ten rows read identically for sixty
 * characters and the part that differed was the part the pane cut off. A
 * user scanning what the agent actually did learned nothing without opening
 * every row. The CLI already carries the answer: every Bash call arrives with
 * a `description` the model wrote for exactly this purpose, and every other
 * tool's argument is a path, a pattern or a query that a verb turns into a
 * sentence. Deterministic, therefore a script; the raw argument survives as
 * `target` and is what the row opens onto. */

/** `path` with the vault prefix removed, so a row reads the way the file tree does. */
export function relativeTo(path: string, cwd: string): string {
  if (!cwd) return path;
  const root = cwd.endsWith('/') ? cwd : `${cwd}/`;
  return path.startsWith(root) ? path.slice(root.length) : path;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

/* THE OBSIDIAN TOOLS IN WORDS (1.4.0, the release check's R2-17: the step
 * list showed "mcp__obsidian__links" and "mcp__obsidian__open_note"). */
function obsidianPurpose(name: string, input: Record<string, unknown>, path: () => string | null): string | null {
  const m = /^mcp__obsidian__(.+)$/.exec(name);
  if (!m) return null;
  const where = path();
  const bare = where ? where.replace(/\.md$/i, '') : null;
  switch (m[1]) {
    case 'on_screen': return 'Looked at what is on screen';
    case 'open_note': return bare ? `Opened ${bare}` : 'Opened the note';
    case 'read_open': return bare ? `Read ${bare} as it is open` : 'Read the open note';
    case 'show': return bare ? `Showed it in ${bare}` : 'Showed it in the note';
    case 'canvas_edit': return bare ? `Changed the canvas ${bare}` : 'Changed the canvas';
    case 'links': return bare ? `Looked up the links of ${bare}` : 'Looked up links';
    case 'plugins': return 'Checked which plugins are on';
    case 'notify': return 'Showed a notice';
    case 'commands': return 'Looked up Obsidian commands';
    case 'run_command': return 'Ran an Obsidian command';
    case 'close_tab': return bare ? `Closed the tab of ${bare}` : 'Closed a tab';
    case 'ask_bot': {
      const bot = str(input.bot);
      return bot ? `Asked ${bot}` : 'Asked another bot';
    }
    case 'message_bot': {
      const bot = str(input.bot);
      const session = str(input.session);
      return bot ? `Messaged ${bot}${session ? ` · ${session}` : ''}` : 'Messaged another bot';
    }
    case 'track_promise': {
      const what = str(input.what);
      return str(input.keep) ? 'Kept a promise' : what ? `Promised: ${what.length > 60 ? `${what.slice(0, 59)}…` : what}` : 'Recorded a promise';
    }
    case 'add_connector': return 'Asked you for a connector';
    case 'add_key': return 'Asked you for an API key';
    case 'start_nested_session': return 'Started a nested session';
    case 'set_session_goal': return 'Changed the goal of this session';
    default: return `Used Obsidian (${words(m[1]!)})`;
  }
}

/** A connector's tool, mcp__<server>__<tool>, as words: "Asana · Get task" (1.8.0-test.7; it was "Used Claude ai asana (get task)"). */
function connectorPurpose(name: string): string | null {
  return connectorToolLabel(name);
}

function words(id: string): string {
  return id.replace(/[-_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().trim();
}

/** The CLI's own helper types, which name no one. */
const GENERIC_HELPER = new Set(['general-purpose', 'fork', 'explore', 'plan', 'claude', 'agent', 'subagent']);

export function toolPurpose(name: string, input: Record<string, unknown>, cwd: string): string {
  try {
    const first = (...keys: string[]): string | null => {
      for (const k of keys) {
        const v = str(input[k]);
        if (v && v.trim()) return v.trim();
      }
      return null;
    };
    const path = (): string | null => {
      const p = first('file_path', 'notebook_path', 'path');
      return p ? relativeTo(p, cwd) : null;
    };
    switch (name) {
      case 'Bash': {
        // The model's own words for it; else the command itself, short and readable (1.8.0-test.21, ICOR-68).
        const gist = commandGist(first('command') ?? '', cwd);
        return first('description') ?? (gist ? `Ran ${gist}` : 'Ran a command');
      }
      case 'Read':
        return path() ? `Read ${path()}` : 'Read a file';
      case 'Write':
        return path() ? `Wrote ${path()}` : 'Wrote a file';
      case 'Edit':
      case 'MultiEdit':
      case 'NotebookEdit':
        return path() ? `Edited ${path()}` : 'Edited a file';
      case 'Glob': {
        const pattern = first('pattern');
        return pattern ? `Searched files matching ${pattern}` : 'Searched files';
      }
      case 'Grep': {
        const pattern = first('pattern');
        const where = path();
        if (!pattern) return 'Searched the vault';
        // The vault itself is "the vault", not its folder on this computer (1.4.0).
        const inVault = !where || where === '.' || (cwd !== '' && where.replace(/\/+$/, '') === cwd.replace(/\/+$/, ''));
        return inVault ? `Searched the vault for ${pattern}` : `Searched for ${pattern} in ${where}`;
      }
      case 'WebFetch': {
        const url = first('url');
        return url ? `Fetched ${hostOf(url)}` : 'Fetched a page';
      }
      case 'WebSearch': {
        const query = first('query');
        return query ? `Searched the web for ${query}` : 'Searched the web';
      }
      case 'Task':
      case 'Agent': {
        /* A built-in type ("general-purpose", "fork", "Explore") says nothing to a person: it is "a helper", as on its
           chip (1.8.0-test.21, ICOR-68). A subagent of the person's own keeps its name. */
        const named = first('subagent_type');
        const who = named && !GENERIC_HELPER.has(named.toLowerCase()) ? named : null;
        const what = first('description');
        if (who && what) return `Sent ${who} to ${what}`;
        if (who) return `Sent ${who} on a task`;
        if (what) return `Sent a helper to ${what}`;
        return 'Sent a helper on a task';
      }
      case 'TodoWrite':
        return 'Updated the plan';
      /* Until its answer says who got it: a helper continued or written to is named then (1.8.0-test.8). */
      case 'SendMessage':
        return 'Sent a message';
      case 'AskUserQuestion':
        return 'Asked a question';
      case 'Skill': {
        const skill = first('skill', 'name', 'command');
        return skill ? `Used the ${skill.replace(/^\//, '')} skill` : 'Used a skill';
      }
      case 'ToolSearch':
        return 'Got its tools ready';
      default: {
        const own = obsidianPurpose(name, input, path);
        if (own) return own;
        return first('description') ?? connectorPurpose(name) ?? `Used ${name}`;
      }
    }
  } catch {
    return `Used ${name}`;
  }
}

/**
 * A purpose for a call that arrived WITHOUT one: a transcript stored by a
 * build before 0.6, or an approval event a producer forgot to label. It is
 * built from the row's target through the same table, so a Read still reads
 * as "Read <path>"; a Bash target is the command, not a description, so it
 * reads "Ran <the command, short>" rather than pretending the command is prose.
 */
export function fallbackPurpose(name: string, target: string): string {
  const key: Record<string, string> = {
    Read: 'file_path', Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path',
    NotebookEdit: 'notebook_path', Glob: 'pattern', Grep: 'pattern', Bash: 'command',
    WebFetch: 'url', WebSearch: 'query', Task: 'description', Agent: 'description',
  };
  const field = key[name];
  return toolPurpose(name, field && target ? { [field]: target } : {}, '');
}

/* A COMMAND, SHORT AND READABLE (1.8.0-test.21, ICOR-68). A Bash call that came without a description (Codex never
 * sends one; a model sometimes leaves it out) read "Ran a command" on every row, and a helper's work was a column of
 * identical lines. Its gist: the shell wrapper Codex puts around it gone (`/bin/zsh -lc '...'`), the leading
 * `cd <somewhere> &&` gone (every command in a vault starts with one), the first real piece of what is left, the
 * vault's own folder said as the file tree says it, one line, at most 48 characters. Empty for an empty command. */
const GIST_MAX = 48;

export function commandGist(command: string, cwd = ''): string {
  let c = command.trim();
  const wrapped = /^(?:\S*\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(c);
  // Inside the wrapper's quotes, a quote is written '"'"' (or '\''): one quote again.
  if (wrapped) c = (wrapped[1] === "'" ? wrapped[2]!.replace(/'"'"'|'\\''/g, "'") : wrapped[2]!).trim();
  const pieces = topLevelPieces(c).filter((p) => p !== '');
  const real = pieces.find((p) => !/^cd(\s|$)/.test(p)) ?? pieces[0] ?? '';
  let gist = real.replace(/\s+/g, ' ').trim();
  const root = cwd.replace(/\/+$/, '');
  // The vault's own folder as the file tree says it; only a whole path (a vault2 beside it stays), never the root.
  if (root) gist = gist.replace(new RegExp(`${escapeRegExp(root)}(?=/|["'\\s]|$)/?`, 'g'), (m) => (m.endsWith('/') ? '' : '.'));
  return gist.length > GIST_MAX ? `${gist.slice(0, GIST_MAX - 1).trimEnd()}…` : gist;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A shell command's pieces at the top level: split at ;, &&, ||, | and newlines outside quotes. */
function topLevelPieces(command: string): string[] {
  const out: string[] = [];
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote) { if (c === quote) quote = null; else if (c === '\\' && quote === '"') i++; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '\\') { i++; continue; }
    // A redirection (2>&1, &>) is part of its piece, not a split.
    if (c === '&' && (command[i - 1] === '>' || command[i + 1] === '>')) continue;
    if (c === ';' || c === '\n' || c === '|' || c === '&') {
      out.push(command.slice(start, i).trim());
      if ((c === '|' || c === '&') && command[i + 1] === c) i++;
      start = i + 1;
    }
  }
  out.push(command.slice(start).trim());
  return out;
}

/* The result body the opened row shows. Bounded, because a `cat` of a large
 * file is a legitimate tool result and an unbounded copy of it in every
 * transcript.json would be the archive growing by the size of the vault. The
 * cut is announced in the text itself so a reader never mistakes the end of
 * the cap for the end of the output. */
export const RESULT_OUTPUT_CAP = 4000;

export function resultOutput(content: unknown): string {
  let text = '';
  if (typeof content === 'string') {
    text = content;
  } else if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const part of content) {
      if (isRecord(part) && part.type === 'text') {
        const t = str(part.text);
        if (t) parts.push(t);
      }
    }
    text = parts.join('\n');
  }
  if (text.length <= RESULT_OUTPUT_CAP) return text;
  const more = text.length - RESULT_OUTPUT_CAP;
  return `${text.slice(0, RESULT_OUTPUT_CAP)}\n[... ${more} more characters]`;
}

/** A one-line gloss of a tool result. Never the whole payload. */
export function resultDetail(content: unknown): string {
  if (typeof content === 'string') return firstLine(content);
  if (!Array.isArray(content)) return '';
  for (const part of content) {
    if (isRecord(part) && part.type === 'text') {
      const text = str(part.text);
      if (text) return firstLine(text);
    }
  }
  return '';
}

function firstLine(text: string): string {
  const line = text.split('\n', 1)[0] ?? '';
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
}

/* A VAULT TOOL'S DOCUMENTED "NOTHING FOUND" (1.6.1, run 3's R3-38). Claude
 * Code reports any non-zero exit as a failed step ("Exit code 2" before the
 * output), and the step list drew a ×. But _System/Tools/find-entity.py exits
 * 2 when no note has that name: its documented "create it" answer, with its
 * JSON printed. The step did its job. When the command's last piece is such a
 * tool and its exit is that documented code, the step is done. */
const NOTHING_FOUND: ReadonlyArray<{ tool: RegExp; codes: readonly number[] }> = [
  { tool: /(?:^|\/)_System\/Tools\/find-entity\.py$/, codes: [2] },
];

/** The last piece of a shell command: after the last ;, &&, || or | outside quotes. */
function lastPiece(command: string): string {
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote) { if (c === quote) quote = null; else if (c === '\\' && quote === '"') i++; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '\\') { i++; continue; }
    if (c === ';' || c === '\n' || c === '|' || c === '&') {
      start = i + 1;
      if ((c === '|' || c === '&') && command[i + 1] === c) { start = i + 2; i++; }
    }
  }
  return command.slice(start).trim();
}

/** Whether a failed shell step is a vault tool's documented "nothing found": find-entity.py exiting 2. */
export function isDocumentedNothingFound(command: string, output: string): boolean {
  const code = /^Exit code (\d+)/.exec(output.trim());
  if (!code) return false;
  const exit = Number(code[1]);
  const words = lastPiece(command).split(/\s+/).map((w) => w.replace(/^["']|["']$/g, ''));
  return NOTHING_FOUND.some((n) => n.codes.includes(exit) && words.some((w) => n.tool.test(w)));
}
