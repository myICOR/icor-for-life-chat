/* A SHELL COMMAND THAT ONLY LOOKS, INSIDE THE VAULT, NEEDS NO CLICK (1.3.0).
 *
 * The release check, 2026-12-02 (F8): asked "Which projects do I have, and
 * which goal does each one serve?", the bot listed the project notes with a
 * shell command, and a new member met Deny / Allow once / Always allow before
 * the answer. Claude Code's own Read, Grep and Glob run without asking in Ask
 * mode; a shell command that does no more than they do should not ask either.
 *
 * So this answers one question, conservatively: is this command certain to
 * only list or read files in the vault? Anything it cannot prove says no, and
 * the person is asked as before. What it allows:
 *
 *   - Only these programs, by bare name: listing (ls, find, tree, du, stat,
 *     file, pwd, basename, dirname, realpath), reading named files (cat, head,
 *     tail, wc, nl, grep without recursion) and filters (sort, uniq, cut, tr,
 *     echo, printf), joined by |, &&, || or ;. And cd into a vault folder.
 *   - No redirection, no $ or backtick expansion, no subshells, no background,
 *     no globs beyond *, no ~. Nothing that writes or runs another program:
 *     find's -exec and -delete, sort -o, uniq's output file, tail -f.
 *   - Every path stays in the vault, and none is hidden: no .env, no
 *     Obsidian's config folder (its plugins' data.json files hold keys), no
 *     .icor-for-life. These stay behind a click, as Read and Grep keep them
 *     (secrets.ts). Content is never read recursively; names may be listed.
 *
 * Pure: no Node, no Obsidian, so node:test measures it. */

type Token = { word: string } | { op: string };

/** Marks around a loop variable in a word: quoted ("$f") and bare ($f, which the shell splits on spaces). */
const QUOTED = '\u0001';
const BARE = '\u0002';
/** Marks around a command substitution's own text, $( … ) (1.5.7): checked as a command of its own. */
const SUB_OPEN = '\u0003';
const SUB_CLOSE = '\u0004';
/** Marks around a brace list, {a,b} (1.5.7): written out as one word per item. */
const BR_OPEN = '\u0005';
const BR_CLOSE = '\u0006';
const anyMark = (w: string): boolean => [QUOTED, BARE, SUB_OPEN, SUB_CLOSE, BR_OPEN, BR_CLOSE].some((m) => w.includes(m));

/** The text of a $( … ) starting at `at`, quotes and nested parentheses respected; null when it is not one or never closes. */
function substitution(command: string, at: number): { inner: string; len: number } | null {
  if (!command.startsWith('$(', at) || command.startsWith('$((', at)) return null;
  let depth = 1;
  for (let j = at + 2; j < command.length; j++) {
    const d = command[j]!;
    if (d === '\\') { j++; continue; }
    if (d === "'") {
      const end = command.indexOf("'", j + 1);
      if (end < 0) return null;
      j = end;
      continue;
    }
    if (d === '"') {
      let k = j + 1;
      for (; k < command.length && command[k] !== '"'; k++) if (command[k] === '\\') k++;
      if (k >= command.length) return null;
      j = k;
      continue;
    }
    if (d === '(') depth++;
    if (d === ')' && --depth === 0) return { inner: command.slice(at + 2, j), len: j + 1 - at };
  }
  return null;
}

/** A word with its brace lists written out: 2026-12-0{8,9}.md is two words. At most 200. */
function expandBraces(word: string): string[] {
  const open = word.indexOf(BR_OPEN);
  if (open < 0) return [word];
  const close = word.indexOf(BR_CLOSE, open);
  if (close < 0) return [];
  const head = word.slice(0, open);
  const tail = word.slice(close + 1);
  const out = word.slice(open + 1, close).split(',').flatMap((item) => expandBraces(`${head}${item}${tail}`));
  return out.length > 200 ? [] : out;
}

/** The command as words and operators, or null when it uses anything this check does not read. */
export function shellTokens(command: string): Token[] | null {
  const out: Token[] = [];
  let word = '';
  let inWord = false;
  let i = 0;
  const push = () => {
    if (inWord) out.push({ word });
    word = '';
    inWord = false;
  };
  const expands = (at: number) => command[at] === '$' && /[A-Za-z0-9_{(@*#?!$-]/.test(command[at + 1] ?? '');
  /* A LOOP'S OWN VARIABLE, $f or ${f} (1.5.1, run 3's R3-17): kept as a mark
     the loop check fills in with each value, quoted or not. Every other
     expansion is still refused. */
  const varRef = (at: number): { name: string; len: number } | null => {
    const m = /^\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})/.exec(command.slice(at));
    return m ? { name: (m[1] ?? m[2])!, len: m[0].length } : null;
  };
  if (anyMark(command)) return null;
  while (i < command.length) {
    const c = command[i]!;
    if (c === "'") {
      const end = command.indexOf("'", i + 1);
      if (end < 0) return null;
      word += command.slice(i + 1, end);
      inWord = true;
      i = end + 1;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      for (; j < command.length && command[j] !== '"'; j++) {
        const d = command[j]!;
        const ref = varRef(j);
        if (ref) {
          word += `${QUOTED}${ref.name}${QUOTED}`;
          j += ref.len - 1;
          continue;
        }
        const inner = substitution(command, j);
        if (inner) {
          word += `${SUB_OPEN}${inner.inner}${SUB_CLOSE}`;
          j += inner.len - 1;
          continue;
        }
        if (command.startsWith('$?', j)) {
          word += `${SUB_OPEN}true${SUB_CLOSE}`;
          j += 1;
          continue;
        }
        if (d === '`' || expands(j)) return null;
        if (d === '\\' && j + 1 < command.length) {
          word += command[j + 1];
          j++;
          continue;
        }
        word += d;
      }
      if (j >= command.length) return null;
      inWord = true;
      i = j + 1;
      continue;
    }
    if (c === '\\') {
      if (i + 1 >= command.length || command[i + 1] === '\n') return null;
      word += command[i + 1];
      inWord = true;
      i += 2;
      continue;
    }
    if (c === ' ' || c === '\t') {
      push();
      i++;
      continue;
    }
    if (c === '\n') {
      push();
      out.push({ op: ';' });
      i++;
      continue;
    }
    if (c === '|' || c === '&' || c === ';') {
      push();
      const two = command.slice(i, i + 2);
      if (two === '||' || two === '&&') {
        out.push({ op: two });
        i += 2;
        continue;
      }
      if (c === '&') return null; // background, or &> redirection
      out.push({ op: c });
      i++;
      continue;
    }
    /* Errors thrown away or merged (2>/dev/null, 2>&1): models add these by
       habit, and neither writes anything. Every other redirection is refused. */
    if (c === '>' && inWord && word === '2') {
      const rest = command.slice(i + 1);
      const quiet = /^(\/dev\/null|&1)(?=$|[\s|;&])/.exec(rest);
      if (quiet) {
        word = '';
        inWord = false;
        i += 1 + quiet[1]!.length;
        continue;
      }
    }
    const ref = varRef(i);
    if (ref) {
      word += `${BARE}${ref.name}${BARE}`;
      inWord = true;
      i += ref.len;
      continue;
    }
    const inner = substitution(command, i);
    if (inner) {
      word += `${SUB_OPEN}${inner.inner}${SUB_CLOSE}`;
      inWord = true;
      i += inner.len;
      continue;
    }
    // $? (the last exit status) is a value only printing may use, like a $( … ) (1.5.11).
    if (command.startsWith('$?', i)) {
      word += `${SUB_OPEN}true${SUB_CLOSE}`;
      inWord = true;
      i += 2;
      continue;
    }
    /* A BRACE LIST, {a,b} (1.5.7, R3-35: 2026-12-0{8,9}.md): kept as a mark
       and written out later. Braces that are not a plain list still refuse. */
    if (c === '{') {
      const close = command.indexOf('}', i + 1);
      const list = close > i ? command.slice(i + 1, close) : '';
      if (/^[^{}\s'"$`\\,]*(?:,[^{}\s'"$`\\,]*)+$/.test(list)) {
        word += `${BR_OPEN}${list}${BR_CLOSE}`;
        inWord = true;
        i = close + 1;
        continue;
      }
    }
    /* A GLOB CLASS INSIDE A NAME, 2026-12-0[89]*.md (1.5.8): letters, digits
       and - only, and never at the start of a name, where it could reach a
       hidden file. */
    if (c === '[' && inWord && !word.endsWith('/')) {
      const close = command.indexOf(']', i + 1);
      const cls = close > i ? command.slice(i + 1, close) : '';
      if (/^!?[A-Za-z0-9-]+$/.test(cls)) {
        word += `[${cls}]`;
        i = close + 1;
        continue;
      }
    }
    // Redirection, expansion, subshells, braces and other glob classes: not read here.
    if ('<>`(){}[]?'.includes(c) || expands(i)) return null;
    if (c === '~' && !inWord) return null;
    if (c === '#' && !inWord) break; // a comment to the end
    word += c;
    inWord = true;
    i++;
  }
  push();
  return out;
}

const LISTING = new Set(['ls', 'find', 'tree', 'du', 'stat', 'file', 'pwd', 'basename', 'dirname', 'realpath']);
const READING = new Set(['cat', 'head', 'tail', 'wc', 'nl', 'grep', 'egrep', 'fgrep', 'rg', 'awk', 'jq']);
const FILTERS = new Set(['sort', 'uniq', 'cut', 'tr', 'echo', 'printf', 'true']);

const FIND_ACTIONS = /^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/;

/** A path as the vault sees it, from the folder `cwd` (vault-relative) a command runs in; . and .. collapsed; null when it climbs out of the vault. */
function insideVault(path: string, root: string, cwd = ''): string | null {
  const cleanRoot = root.replace(/\/+$/, '');
  let rel = path;
  if (rel.startsWith('/')) {
    if (rel !== cleanRoot && !rel.startsWith(`${cleanRoot}/`)) return null;
    rel = rel.slice(cleanRoot.length);
  } else if (cwd) rel = `${cwd}/${rel}`;
  const parts: string[] = [];
  for (const part of rel.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join('/');
}

/** A word that names something private: a hidden file or folder, a keys file, the config folder. */
function privateWord(word: string, configDir: string): boolean {
  const lower = word.toLowerCase();
  if (/\.env|\.icor-for-life|\.ssh|\.aws|\.netrc|\.git\b/.test(lower)) return true;
  const dir = configDir.replace(/^\.\//, '').replace(/\/+$/, '').toLowerCase();
  return dir.length > 0 && lower.includes(dir);
}

function hiddenPath(rel: string): boolean {
  return rel.split('/').some((p) => p.startsWith('.'));
}

/** grep's patterns, which are text to match, not files: never path-checked. */
function grepPatterns(args: string[]): Set<number> {
  const at = new Set<number>();
  let explicit = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '-e' || a === '--regexp') {
      at.add(i + 1);
      explicit = true;
      i++;
    } else if (/^-e./.test(a) || a.startsWith('--regexp=')) {
      at.add(i);
      explicit = true;
    }
  }
  if (!explicit) {
    const first = args.findIndex((a) => !a.startsWith('-'));
    if (first >= 0) at.add(first);
  }
  return at;
}

/** awk's program: after its flags (-F x, -v name=value), the first word; text, not a file. */
function awkProgram(args: string[]): Set<number> {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '-F' || a === '-v') { i++; continue; }
    if (a.startsWith('-')) continue;
    return new Set([i]);
  }
  return new Set();
}

/* awk that only reads and prints (1.5.6): no system(), no pipes or
   redirections inside the program, no getline from a command, no output
   files. Any of those, or a program read from a file (-f), asks. */
const AWK_UNSAFE = /system\s*\(|getline|[|>]|\bclose\s*\(|\bfflush\b|\bENVIRON\b/;

/** jq's filter, the first word that is not a flag: text, not a file. */
function jqFilter(args: string[]): Set<number> {
  const first = args.findIndex((a) => !a.startsWith('-'));
  return first >= 0 ? new Set([first]) : new Set();
}

/** sed's script, the first word that is not a flag: text, not a file. */
function sedScript(args: string[]): Set<number> {
  const first = args.findIndex((a) => !a.startsWith('-'));
  return first >= 0 ? new Set([first]) : new Set();
}

/* sed only printing lines (1.5.5, R3-32: `sed -n '1,40p' note.md`): line
   addresses and p, or q. No s, w, W, e, r, no -i, -f or -e: those change,
   write, run or read other files. */
const SED_ADDR = String.raw`(?:\d+|\$|/(?:[^/\\]|\\.)*/)`;
const SED_PRINT = new RegExp(String.raw`^\s*(?:${SED_ADDR}(?:\s*,\s*(?:${SED_ADDR}|\+\d+))?)?\s*!?\s*[pdq=]\s*$`);

/** find's name filters (-path, -name and the like): text to match names by, not files to read. */
const FIND_FILTERS = new Set(['-path', '-ipath', '-name', '-iname', '-wholename', '-iwholename', '-regex', '-iregex', '-lname', '-ilname', '-newermt']);
function findFilters(args: string[]): Set<number> {
  const at = new Set<number>();
  args.forEach((a, i) => { if (FIND_FILTERS.has(a)) at.add(i + 1); });
  return at;
}

/** Names-only output: a recursive grep that prints file names or counts, never lines. */
const NAMES_ONLY = (f: string) => (!f.startsWith('--') && /^-[A-Za-z]*[lLcq]/.test(f)) || /^--(files-with-matches|files-without-match|count|quiet|silent)$/.test(f);
const RECURSIVE = (f: string) => (!f.startsWith('--') && /^-[A-Za-z]*[rR]/.test(f)) || /^--(recursive|dereference-recursive)$/.test(f);

/** One simple command (program and its words): true when it only lists or reads inside the vault. */
function simpleIsReadOnly(words: string[], root: string, configDir: string, cwds: readonly string[] = ['']): boolean {
  const [name, ...args] = words;
  if (!name || name.includes('/') || name.includes('=')) return false;
  // A variable no loop of this command set is never read: its value is unknown.
  if (words.some((w) => anyMark(w))) return false;
  /* `date` prints today (1.6.2, R3-39). Only bare or with +format words: any
     other argument can set the clock (date 0101…, date -s) or read a file's
     time (date -r), so that still asks. */
  if (name === 'date') return args.every((a) => a.startsWith('+'));
  if (!LISTING.has(name) && !READING.has(name) && !FILTERS.has(name) && name !== 'sed') return false;
  const isGrep = name === 'grep' || name === 'egrep' || name === 'fgrep';
  const patterns = isGrep || name === 'rg' ? grepPatterns(args)
    : name === 'sed' ? sedScript(args)
      : name === 'awk' ? awkProgram(args)
        : name === 'jq' ? jqFilter(args)
          : name === 'find' ? findFilters(args)
            // basename's second word is a suffix to cut (.md), not a file.
            : name === 'basename' ? new Set(args.map((a, i) => (i > 0 && !a.startsWith('-') ? i : -1)).filter((i) => i > 0).slice(0, 1))
              : new Set<number>();
  if (privateWord(name, configDir)) return false;
  const operands: string[] = [];
  const flags: string[] = [];
  for (const [i, a] of args.entries()) {
    if (patterns.has(i)) continue; // text to match, not a file
    if (name === 'awk' && i > 0 && (args[i - 1] === '-F' || args[i - 1] === '-v')) continue; // a separator or a variable, not a file
    if (/^--exclude(-dir)?=/.test(a)) continue; // leaving something out reads nothing
    if (privateWord(a, configDir)) return false;
    if (a.startsWith('-') && a !== '-') flags.push(a);
    else operands.push(a);
  }
  // Every word that is not a flag or a pattern is treated as a path: in the vault, and not hidden.
  for (const w of [...operands, ...flags.flatMap((f) => (f.includes('=') ? [f.slice(f.indexOf('=') + 1)] : []))]) {
    if (w === '-') continue;
    // From every folder the command may run in (see isReadOnlyVaultCommand's cd).
    for (const cwd of cwds) {
      const rel = insideVault(w, root, cwd);
      if (rel === null || hiddenPath(rel)) return false;
    }
  }
  switch (name) {
    case 'sed': {
      if (flags.some((f) => !/^-[nEr]+$/.test(f) && !/^--(quiet|silent|regexp-extended)$/.test(f))) return false;
      const at = [...patterns][0];
      const script = at === undefined ? undefined : args[at];
      return script !== undefined && SED_PRINT.test(script);
    }
    case 'find':
      return !args.some((a) => FIND_ACTIONS.test(a));
    case 'tree':
      return !flags.some((f) => f === '-o' || f.startsWith('--output'));
    case 'grep':
    case 'egrep':
    case 'fgrep': {
      /* Patterns never come from a file. Through whole folders: lines from a
         folder below the top of the vault (1.5.6, R3-34: `grep -rn x "07
         Planner/README.md"`); at the top, only names or counts (grep -rl), so
         a search of the whole vault never prints a line of Obsidian's
         settings or a keys file there. */
      if (flags.some((f) => (!f.startsWith('--') && /^-[A-Za-z]*[fd]/.test(f)) || /^--(file|directories|devices)/.test(f))) return false;
      if (!flags.some(RECURSIVE) || flags.some(NAMES_ONLY)) return true;
      const paths = operands.filter((o) => o !== '-');
      return paths.length > 0 && paths.every((o) => cwds.every((c) => (insideVault(o, root, c) ?? '') !== ''));
    }
    case 'rg':
      /* ripgrep leaves hidden files and folders out by itself; asking it to
         look in them (-u, --hidden, --no-ignore) or to run a preprocessor
         (--pre) asks first. */
      return !flags.some((f) => /^-[A-Za-z]*u/.test(f) && !f.startsWith('--') || /^--(hidden|no-ignore|pre|search-zip|follow|files-from|file)/.test(f) || /^-[A-Za-z]*[zLf]/.test(f) && !f.startsWith('--'));
    case 'awk': {
      if (flags.some((f) => f === '-f' || f.startsWith('-f') && !f.startsWith('-F') || f.startsWith('--'))) return false;
      const at = [...patterns][0];
      const program = at === undefined ? undefined : args[at];
      return program !== undefined && !AWK_UNSAFE.test(program);
    }
    case 'jq':
      return !flags.some((f) => /^--(rawfile|slurpfile|from-file|args|jsonargs)/.test(f) || f === '-f');
    case 'tail':
    case 'head':
      return !flags.some((f) => (!f.startsWith('--') && /^-[A-Za-z]*[fF]/.test(f)) || f.startsWith('--follow') || f === '--retry');
    case 'sort':
      return !flags.some((f) => (!f.startsWith('--') && /^-[A-Za-z]*o/.test(f)) || /^--(output|compress-program|files0-from)/.test(f));
    case 'uniq':
      return operands.length <= 1;
    default:
      return true;
  }
}

/**
 * The vault's own Bash allow rules, from Claude Code's project settings
 * (`.claude/settings.json` and `.claude/settings.local.json`): `Bash(python3
 * _System/Tools/find-entity.py:*)` and the like. Claude Code honours them for
 * a command on its own; a command chained with others reaches the plugin, and
 * the plugin honours them piece by piece (1.3.1). Unreadable text gives none.
 */
export function bashAllowRules(settingsText: string | null | undefined): string[] {
  if (!settingsText) return [];
  try {
    const parsed = JSON.parse(settingsText) as { permissions?: { allow?: unknown } };
    const allow = parsed.permissions?.allow;
    if (!Array.isArray(allow)) return [];
    return allow
      .filter((r): r is string => typeof r === 'string')
      .map((r) => /^Bash\((.+)\)$/.exec(r.trim())?.[1]?.trim() ?? '')
      .filter((r) => r.length > 0 && r !== '*' && r !== ':*');
  } catch {
    return [];
  }
}

/** Whether one simple command, as words, is covered by one of the vault's Bash allow rules. */
function allowedByVault(words: string[], rules: readonly string[], root: string): boolean {
  if (!rules.length) return false;
  // A tool named by its full path is the same tool: rules are written from the vault root.
  const base = `${root.replace(/\/+$/, '')}/`;
  /* python3 -B (no cache files) and its other harmless flags run the same
     tool: the vault's rule is written without them (1.5.11). Never -c. */
  const plain = /^python3?$/.test(words[0] ?? '') ? [words[0]!, ...words.slice(1).filter((w, i) => !(i < 3 && /^-[BuEsIq]+$/.test(w)))] : words;
  const line = plain.map((w) => (w.startsWith(base) ? w.slice(base.length) : w)).join(' ');
  return rules.some((rule) => {
    if (rule.endsWith(':*')) {
      const prefix = rule.slice(0, -2).trim();
      return line === prefix || line.startsWith(`${prefix} `);
    }
    if (rule.includes('*')) {
      const re = new RegExp(`^${rule.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
      return re.test(line);
    }
    return line === rule;
  });
}

/** One word with the loop variable `name` set to `value`; a bare $name splits on spaces as the shell would. */
function fillWord(word: string, name: string, value: string): string[] {
  const quoted = word.split(`${QUOTED}${name}${QUOTED}`).join(value);
  if (!quoted.includes(`${BARE}${name}${BARE}`)) return [quoted];
  return quoted.split(`${BARE}${name}${BARE}`).join(value).split(/\s+/).filter((w) => w.length > 0);
}

/** One simple command, the operators around it (|, &&, || or ;), and the loop values it runs with. */
interface Segment {
  words: string[];
  before: string | null;
  after: string | null;
  bindings: Record<string, string>;
}

/**
 * `for NAME in WORDS; do …; done`, written out once per word (1.5.1, run 3's
 * R3-17: a bot showed four notes with `for f in …; do echo; cat "$f"; done`).
 * Each pass is then checked like any other command, with the loop's value
 * known (a $( … ) inside it is checked with it too). Null for a loop this
 * cannot read (no `in`, no `do` or `done`, a value that is itself a variable
 * or a command, a loop inside a loop, a cd inside the loop), and for `do` or
 * `done` on their own.
 */
function unrollLoops(segs: readonly Segment[]): Segment[] | null {
  const out: Segment[] = [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    const w = s.words;
    if (w[0] === 'do' || w[0] === 'done') return null;
    if (w[0] !== 'for') {
      out.push(s);
      continue;
    }
    const name = w[1] ?? '';
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || w[2] !== 'in') return null;
    const values = w.slice(3);
    if (values.some((v) => anyMark(v))) return null;
    const start = segs[i + 1];
    if (!start || start.words[0] !== 'do') return null;
    const body: Segment[] = start.words.length > 1 ? [{ ...start, words: start.words.slice(1) }] : [];
    let j = i + 2;
    for (; j < segs.length; j++) {
      const t = segs[j]!;
      if (t.words.length === 1 && t.words[0] === 'done') break;
      if (t.words[0] === 'for' || t.words[0] === 'do' || t.words[0] === 'done') return null;
      body.push(t);
    }
    if (j >= segs.length || body.length === 0 || body.some((b) => b.words[0] === 'cd')) return null;
    for (const value of values) {
      for (const cmd of body) {
        out.push({ ...cmd, words: cmd.words.flatMap((x) => fillWord(x, name, value)), bindings: { ...cmd.bindings, [name]: value } });
      }
    }
    i = j;
  }
  return out;
}

/** The $( … ) texts in a word, in order. */
function substitutions(word: string): string[] {
  const out: string[] = [];
  let at = word.indexOf(SUB_OPEN);
  while (at >= 0) {
    const end = word.indexOf(SUB_CLOSE, at);
    if (end < 0) return out;
    out.push(word.slice(at + 1, end));
    at = word.indexOf(SUB_OPEN, end);
  }
  return out;
}

/* A COMMAND INSIDE A COMMAND, $( … ) (1.5.7, R3-35: printf "%s | " "$(basename
   "$f" .md)"). It is checked as a command of its own, from the same folders and
   with the same loop values, and its output may only be printed: by echo or
   printf. Anything that is not reading inside it, or its output used as a
   path or a program, asks. */
const PRINTERS = new Set(['echo', 'printf']);

/**
 * The check itself, for a command and for each $( … ) inside it: true only
 * when every piece is certain to list or read inside the vault.
 */
function checkCommand(command: string, root: string, configDir: string, allowRules: readonly string[], startCwds: readonly string[], bindings: Record<string, string>, depth: number): boolean {
  if (depth > 3) return false;
  const tokens = shellTokens(command);
  if (!tokens || !tokens.length) return false;
  const bind = (word: string): string[] => Object.entries(bindings).reduce<string[]>((ws, [n, v]) => ws.flatMap((x) => fillWord(x, n, v)), [word]);
  const segs: Segment[] = [];
  let current: string[] = [];
  let before: string | null = null;
  const close = (after: string | null): void => {
    segs.push({ words: current.flatMap(expandBraces).flatMap(bind), before, after, bindings });
  };
  for (const t of tokens) {
    if ('op' in t) {
      if (!current.length) return false;
      close(t.op);
      before = t.op;
      current = [];
    } else current.push(t.word);
  }
  if (!current.length) return false;
  close(null);
  if (segs.some((s) => s.words.length === 0)) return false;
  const unrolled = unrollLoops(segs);
  if (!unrolled) return false;
  const hasOr = segs.some((s) => s.after === '||');
  let cwds: string[] = [...startCwds];
  for (const s of unrolled) {
    if (s.words[0] === 'cd') {
      if (hasOr || s.before === '|' || s.after === '|') return false;
      const args = s.words.slice(1);
      const to = args[0];
      if (args.length !== 1 || to === undefined || to.startsWith('-') || anyMark(to) || privateWord(to, configDir)) return false;
      const next = cwds.map((c) => insideVault(to, root, c));
      if (next.some((n) => n === null || hiddenPath(n))) return false;
      const moved = next as string[];
      cwds = [...new Set(s.after === '&&' ? moved : [...cwds, ...moved])];
      continue;
    }
    let words = s.words;
    if (words.some((w) => w.includes(SUB_OPEN))) {
      if (!PRINTERS.has(words[0] ?? '') || (words[0] ?? '').includes(SUB_OPEN)) return false;
      for (const w of words) for (const inner of substitutions(w)) {
        if (!checkCommand(inner, root, configDir, allowRules, cwds, s.bindings, depth + 1)) return false;
      }
      // What it prints is not read as a path: only its words around it are.
      words = words.map((w) => (w.includes(SUB_OPEN) ? 'output' : w));
    }
    const atRoot = cwds.length === 1 && cwds[0] === '';
    if (!simpleIsReadOnly(words, root, configDir, cwds) && !(atRoot && allowedByVault(words, allowRules, root))) return false;
  }
  return true;
}

/**
 * True only when `command` is certain to list or read files inside the vault
 * at `root` and nothing more, or each of its pieces is one the vault's own
 * Claude Code settings allow (`allowRules`, from bashAllowRules). `configDir`
 * is Obsidian's config folder (Vault#configDir), whose files stay behind a click.
 *
 * CD MOVES THE FOLDER LATER PATHS ARE READ FROM (1.5.5, R3-32). Every folder a
 * command may run in is kept: after `cd x && …` only x; after `cd x; …` both,
 * since a cd that fails leaves the folder as it was. A cd in a pipe, beside ||,
 * or outside the vault is refused. Brace lists are written out and $( … ) is
 * checked as a command of its own (1.5.7).
 */
export function isReadOnlyVaultCommand(command: unknown, root: string, configDir = '', allowRules: readonly string[] = []): boolean {
  if (typeof command !== 'string' || !command.trim() || !root.startsWith('/')) return false;
  return checkCommand(command, root, configDir, allowRules, [''], {}, 0);
}

/* ─── Ask mode: run, refuse without a card, or ask (1.5.8) ─────────────────
 *
 * Run 3 found five read shapes one after another (R3-17, 32, 34, 35, 36): an
 * allow-list of reads always lags the model. So in Ask mode a shell command
 * gets one of three answers. A command the check above proves is a read
 * runs. One that clearly writes, deletes, moves, installs, runs code, uses
 * the network or leaves the vault asks the person: that is where their OK
 * matters. Anything else is refused without a card, and the bot is told to
 * read with its own tools, which it then does. Nothing new runs on its own:
 * a refusal is never weaker than a card. Other modes keep the card. */

/**
 * What the bot is told when a shell read is refused in Ask mode, naming only
 * the tools this session has (1.5.9, R3-37: the hint named Glob, which a
 * Claude Code build with search built into its shell does not offer, and the
 * bot then could not list a folder). Without Glob or Grep it says how to list
 * and search with the shell commands that run without asking. `tools` is the
 * session's own list from its start, or null before it is known.
 */
export function askModeReadHint(tools: readonly string[] | null, search: VaultSearchTools | null = null): string {
  const has = (t: string) => tools?.includes(t) === true;
  const named = ['Read', 'Grep', 'Glob'].filter((t) => t === 'Read' || has(t));
  const list = named.length === 1 ? named[0]! : `${named.slice(0, -1).join(', ')} or ${named[named.length - 1]!}`;
  const out = [`In Ask mode, read notes with ${list} instead of this shell command.`];
  // The vault's own search first, when it has it and allows it (1.5.10).
  const line = vaultSearchLine(search);
  if (line) out.push(line);
  if (!has('Glob')) out.push('To list a folder or find files, use ls or find on their own (no -exec, no -delete): they run without asking.');
  if (!has('Grep')) out.push('To search text, use grep on its own (grep -rl to find which notes match): it runs without asking.');
  return out.join(' ');
}

/** The hint before the session has said which tools it has. */
export const ASK_MODE_READ_HINT = askModeReadHint(null);

export type ShellDecision = { behavior: 'allow' } | { behavior: 'refuse'; message: string } | { behavior: 'ask' };

/** Programs whose use is a reason to ask: they write, delete, move, install, run code, reach the network or change the system. */
const RISKY = new Set([
  'rm', 'rmdir', 'mv', 'cp', 'mkdir', 'touch', 'ln', 'chmod', 'chown', 'chgrp', 'tee', 'dd', 'truncate', 'install', 'unlink', 'shred', 'trash', 'patch',
  'curl', 'wget', 'ssh', 'scp', 'sftp', 'rsync', 'nc', 'ncat', 'telnet', 'ftp', 'mail', 'sendmail',
  'python', 'python3', 'python2', 'node', 'deno', 'bun', 'ruby', 'perl', 'php', 'osascript', 'bash', 'sh', 'zsh', 'fish', 'eval', 'exec', 'source', 'sudo', 'su', 'env',
  'npm', 'npx', 'pnpm', 'yarn', 'pip', 'pip3', 'brew', 'apt', 'apt-get', 'port', 'gem', 'cargo', 'go', 'make',
  'git', 'open', 'kill', 'killall', 'pkill', 'launchctl', 'defaults', 'crontab', 'xargs', 'sqlite3', 'obsidian', 'osascript', 'shortcuts',
]);

/** The command with what single quotes hold blanked out, and double quotes kept only for the $( … ) and `…` in them. */
function codeOnly(command: string): string {
  let out = '';
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (c === '\\') { out += '  '; i++; continue; }
    if (c === "'") {
      const end = command.indexOf("'", i + 1);
      if (end < 0) return out;
      out += ' ';
      i = end;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      let kept = ' ';
      for (; j < command.length && command[j] !== '"'; j++) {
        if (command[j] === '\\') { j++; continue; }
        const inner = command[j] === '$' ? substitution(command, j) : null;
        if (inner) { kept += ` ${inner.inner} `; j += inner.len - 1; continue; }
        if (command[j] === '`') {
          const end = command.indexOf('`', j + 1);
          if (end < 0) break;
          kept += ` ${command.slice(j + 1, end)} `;
          j = end;
        }
      }
      out += kept;
      i = j;
      continue;
    }
    out += c;
  }
  return out;
}

/** Whether a command shows a sign of writing, running code, reaching out or leaving the vault at `root`. */
export function shellLooksRisky(command: string, root: string, allowRules: readonly string[] = []): boolean {
  const code = codeOnly(command).replace(/\b2>\s*\/dev\/null|\b2>&1|&?>\s*\/dev\/null/g, ' ');
  if (/>|<\(/.test(code)) return true; // a redirection into a file, or a process substitution
  /* A piece the vault's own allow-list covers (python3 _System/Tools/in-obsidian.py
     search …) is the vault's to allow, not a sign of risk (1.5.11): only the
     other pieces are looked at. */
  const tokens = shellTokens(command);
  if (tokens) {
    const pieces: string[][] = [[]];
    for (const t of tokens) {
      if ('op' in t) pieces.push([]);
      else pieces[pieces.length - 1]!.push(t.word);
    }
    const looked = pieces.filter((p) => p.length && !allowedByVault(p, allowRules, root));
    // A $( … ) inside a piece is looked into as well: echo "$(rm -rf x)" is a reason to ask.
    const wordsOf = (p: string[]): string[] => p.flatMap((w) => [w, ...substitutions(w).flatMap((inner) => inner.split(/[\s;&|()`$]+/))]);
    if (looked.some((p) => wordsOf(p).some((w) => RISKY.has(w)))) return true;
  } else {
    const words = code.split(/[\s;&|()`$]+/).filter(Boolean);
    if (words.some((w) => RISKY.has(w))) return true;
  }
  if (/\bsed\b[^;&|]*\s-[A-Za-z]*i/.test(code) || /\s-(exec|execdir|ok|okdir|delete|fprint\w*|fls)\b/.test(code)) return true;
  // A cd that leaves the vault: an absolute path elsewhere, the home folder, or straight up from the top.
  const base = root.replace(/\/+$/, '');
  for (const m of command.matchAll(/(?:^|[;&|]\s*)cd\s+(?:"([^"]*)"|'([^']*)'|(\S+))/g)) {
    const to = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!to || to.startsWith('~') || to === '-') return true;
    if (to.startsWith('/') && to !== base && !to.startsWith(`${base}/`)) return true;
    if (m.index === 0 && (to === '..' || to.startsWith('../'))) return true;
  }
  return false;
}

/**
 * The answer to a shell command: run it (a proven read), refuse it without a
 * card and tell the bot to use its read tools (Ask mode, no sign of risk), or
 * ask the person (a sign of risk, or a mode other than Ask).
 */
export function shellDecision(command: unknown, root: string, configDir: string, allowRules: readonly string[], mode: string, tools: readonly string[] | null = null, search: VaultSearchTools | null = null): ShellDecision {
  if (isReadOnlyVaultCommand(command, root, configDir, allowRules)) return { behavior: 'allow' };
  if (mode !== 'default' || typeof command !== 'string') return { behavior: 'ask' };
  return shellLooksRisky(command, root, allowRules) ? { behavior: 'ask' } : { behavior: 'refuse', message: askModeReadHint(tools, search) };
}

/* ─── The vault's own search tools (1.5.10) ───────────────────────────────
 * ICOR for Life vaults ship `_System/Tools/in-obsidian.py search`, which goes
 * through Obsidian's own search (accent-insensitive: "Zoe Cafe" finds "Zoë
 * Café", names first), and `find-entity.py` for a note by its name. A bot
 * should use them before grep, but only where they run without a card: the
 * file is in the vault and the vault's own allow-list covers it. */

export const VAULT_SEARCH = 'python3 _System/Tools/in-obsidian.py search';
export const VAULT_FIND_ENTITY = 'python3 _System/Tools/find-entity.py';

export interface VaultSearchTools {
  search: boolean;
  findEntity: boolean;
}

/** Which of the two the vault has and allows, from whether each file exists and the vault's Bash allow rules. */
export function vaultSearchTools(exists: { search: boolean; findEntity: boolean }, allowRules: readonly string[]): VaultSearchTools {
  return {
    search: exists.search && allowedByVault([...VAULT_SEARCH.split(' '), 'words'], allowRules, '/'),
    findEntity: exists.findEntity && allowedByVault([...VAULT_FIND_ENTITY.split(' '), 'name'], allowRules, '/'),
  };
}

/** The lines that send a bot to the vault's search tools first, or '' when it has neither. */
export function vaultSearchLine(tools: VaultSearchTools | null): string {
  if (!tools || (!tools.search && !tools.findEntity)) return '';
  const parts: string[] = [];
  if (tools.search) parts.push(`To find notes by what they say, run \`${VAULT_SEARCH} "<words>"\``);
  if (tools.findEntity) parts.push(`${tools.search ? 'to' : 'To'} find a note by its name, \`${VAULT_FIND_ENTITY} "<name>"\``);
  const both = tools.search && tools.findEntity;
  return `${parts.join('; ')} (${both ? 'both are accent-insensitive and run' : 'it is accent-insensitive and runs'} without asking). Fall back to grep only when Obsidian is closed.`;
}

/* SEARCH THROUGH OBSIDIAN FIRST, AT THE TOOL (1.5.11). Guidance alone did not
   move the bot: in the run-3 vault it searched with grep -rli every time. So
   the first search across folders by words in a session (grep, egrep, fgrep
   with -r, or rg) is turned back with this, when the vault's own search tool
   runs without a card; once the bot has run it, grep runs again as before. */
export const SEARCH_REDIRECT = `To find notes by what they say, run \`${VAULT_SEARCH} "<words>"\` instead: it goes through Obsidian's own search (accent-insensitive, names first) and runs without asking. If it fails, grep runs again.`;

/** Whether a command searches across folders by words: grep -r and its kin, or rg. */
export function isWordSearch(command: unknown): boolean {
  if (typeof command !== 'string') return false;
  const tokens = shellTokens(command);
  if (!tokens) return /\b(grep|egrep|fgrep)\s+-[A-Za-z]*[rR]|\brg\s/.test(command);
  let words: string[] = [];
  const seg = (ws: string[]): boolean => {
    const [name, ...args] = ws;
    if (name === 'rg') return true;
    if (name !== 'grep' && name !== 'egrep' && name !== 'fgrep') return false;
    return args.some((a) => RECURSIVE(a));
  };
  for (const t of tokens) {
    if ('op' in t) {
      if (seg(words)) return true;
      words = [];
    } else words.push(t.word);
  }
  return seg(words);
}
