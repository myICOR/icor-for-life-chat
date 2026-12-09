/* QUOTING PART OF AN ANSWER, AND THE QUIET ROW UNDER A MESSAGE (1.8.0-test.11). The pure half.
 *
 * A quote travels as Markdown: `> ` lines at the top of the person's message, then their words. That one shape is
 * what the bot reads, what the conversation note keeps, what a reload reads back and what the chat draws as quiet
 * quote lines, so nothing has to be remembered beside the message. Beside it goes one hidden line for the bot only
 * (wrapped like every other note the plugin adds), saying the quote is part of its own earlier answer.
 *
 * No Obsidian import: bundled into the pure test surface. */

/** The longest quote kept. A whole answer selected is still a quote, not a paste of the conversation. */
export const QUOTE_MAX = 1200;

/** A selection made ready to quote: whitespace evened out, cut at QUOTE_MAX with an ellipsis. Empty when nothing is left. */
export function cleanQuote(selected: string): string {
  const lines = selected.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim());
  // Blank runs fold to one blank line; blanks at either end go.
  const out: string[] = [];
  for (const l of lines) {
    if (!l && (!out.length || out[out.length - 1] === '')) continue;
    out.push(l);
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  const text = out.join('\n');
  return text.length > QUOTE_MAX ? `${text.slice(0, QUOTE_MAX - 1).trimEnd()}…` : text;
}

/* QUOTE ROWS WITH THEIR REPLIES (2.0.6-comments; Tom, 9 Dec 2026: "If I quote reply something from the chat it gets
   added one after the other with the reply attached to the quote"). Each row in the box is a quote and what the
   person says to it; a comment on a note or canvas is a row too, with the place it came from above its quote.
   The message as it goes, and as the conversation note keeps it:

     > first quote

     the reply to it

     Comment on [[04 Notes/Plan]], under "## The model", lines 12–14:
     > second quote

     Comment: the comment

     ---

     the general message

   The line `---` stands between the last reply and the general message, only when both are there: without it the
   words after the last quote are the general message, as every quoted message before rows had it. */

/** Where a quote was taken from, when not from the chat: a file of the vault and the place in it, in words. */
export interface QuoteSource {
  /** The vault path. */
  path: string;
  /** 'under "## Heading", lines 12–14', 'cards 1a2b ("Title")', 'page 3'; '' when only the file is known. */
  where: string;
}

/** One row of the box: the quoted words, the person's reply to them ('' for none), and where they came from. */
export interface QuoteRow {
  quote: string;
  reply: string;
  source?: QuoteSource | null;
}

/** The words that end the rows and start the general message, when a reply comes before it. */
export const ROWS_END = '---';

/** The link a source line names its file by: the path, without .md for a note (Obsidian's own form). */
export function sourceLink(path: string): string {
  return `[[${path.replace(/\.md$/i, '')}]]`;
}

/** The line above a commented quote: "Comment on [[path]], under "## H", lines 12–14:". */
export function sourceLine(source: QuoteSource): string {
  return `Comment on ${sourceLink(source.path)}${source.where ? `, ${source.where}` : ''}:`;
}

const SOURCE_RE = /^Comment on \[\[([^\]]+)\]\](?:, (.*))?:\s*$/;
const COMMENT_PREFIX = 'Comment: ';

/** A source line read back; the path as the link has it (a note's .md left off). */
export function parseSourceLine(line: string): QuoteSource | null {
  const m = SOURCE_RE.exec(line.trim());
  return m ? { path: m[1]!, where: (m[2] ?? '').trim() } : null;
}

const asQuote = (q: string): string => q.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n');

/** The message as it goes: each row (its source line, its quote, its reply), then the general message. */
export function joinQuoteRows(rows: readonly QuoteRow[], body: string): string {
  const kept = rows.map((r) => ({ ...r, quote: r.quote.trim(), reply: r.reply.trim() })).filter((r) => r.quote);
  const words = body.trim();
  if (!kept.length) return words;
  const blocks = kept.map((r) => {
    const head = r.source ? `${sourceLine(r.source)}\n${asQuote(r.quote)}` : asQuote(r.quote);
    if (!r.reply) return head;
    return `${head}\n\n${r.source ? `${COMMENT_PREFIX}${r.reply}` : r.reply}`;
  });
  const rowsText = blocks.join('\n\n');
  if (!words) return rowsText;
  return kept[kept.length - 1]!.reply ? `${rowsText}\n\n${ROWS_END}\n\n${words}` : `${rowsText}\n\n${words}`;
}

/** The rows at the top of a message and the general message after them; the inverse of joinQuoteRows. */
export function splitQuoteRows(text: string): { rows: QuoteRow[]; body: string } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const n = lines.length;
  const isQuote = (k: number): boolean => k < n && /^>/.test(lines[k]!);
  // A row starts at a quote line, or at a source line right above one.
  const rowStart = (k: number): boolean => isQuote(k) || (k + 1 < n && parseSourceLine(lines[k]!) !== null && isQuote(k + 1));
  const rows: QuoteRow[] = [];
  let i = 0;
  while (i < n && !lines[i]!.trim()) i += 1;
  while (i < n && rowStart(i)) {
    let source: QuoteSource | null = null;
    if (!isQuote(i)) {
      source = parseSourceLine(lines[i]!);
      i += 1;
    }
    const q: string[] = [];
    while (isQuote(i)) {
      q.push(/^>\s?(.*)$/.exec(lines[i]!)?.[1] ?? '');
      i += 1;
    }
    const row: QuoteRow = { quote: q.join('\n').trim(), reply: '', ...(source ? { source } : {}) };
    rows.push(row);
    const after: string[] = [];
    let ended: 'next' | 'sep' | 'end' = 'end';
    while (i < n) {
      const line = lines[i]!;
      if (!line.trim()) {
        after.push('');
        i += 1;
        continue;
      }
      if (rowStart(i) && (after.length === 0 || after[after.length - 1] === '')) {
        ended = 'next';
        break;
      }
      if (line.trim() === ROWS_END) {
        ended = 'sep';
        i += 1;
        break;
      }
      after.push(line);
      i += 1;
    }
    const said = after.join('\n').trim();
    const reply = (t: string): string => (row.source && t.startsWith(COMMENT_PREFIX) ? t.slice(COMMENT_PREFIX.length).trim() : t);
    if (ended === 'next') {
      row.reply = reply(said);
      continue;
    }
    if (ended === 'sep') {
      row.reply = reply(said);
      return { rows: rows.filter((r) => r.quote), body: lines.slice(i).join('\n').trim() };
    }
    // The last row and nothing after a line ---: its words are the general message, unless they are a comment's.
    if (row.source && said.startsWith(COMMENT_PREFIX)) {
      row.reply = reply(said);
      return { rows, body: '' };
    }
    return { rows: rows.filter((r) => r.quote), body: said };
  }
  if (!rows.length) return { rows: [], body: text };
  return { rows: rows.filter((r) => r.quote), body: lines.slice(i).join('\n').trim() };
}

/** The message as it goes: each quote as `> ` lines, a blank line between quotes, then the person's words. */
export function joinQuotes(quotes: readonly string[], body: string): string {
  return joinQuoteRows(quotes.map((quote) => ({ quote, reply: '' })), body);
}

/**
 * The quotes at the top of a message and the words after them. Only `>` lines at the very top count (a quote further
 * down is the person's own Markdown); a blank line between two quote blocks separates them.
 */
export function splitQuotes(text: string): { quotes: string[]; body: string } {
  const { rows, body } = splitQuoteRows(text);
  if (!rows.length) return { quotes: [], body: text };
  return { quotes: rows.map((r) => r.quote), body };
}

/** What the bot is told beside a quoted message, never shown to the person (it is wrapped as hidden). */
export function quoteNote(count: number, bot: string | null): string {
  const whose = bot ? `your (${bot}'s) earlier answer` : 'your earlier answer';
  return count === 1
    ? `The lines starting with ">" at the top of this message are a part of ${whose} that the person selected and quoted. Their message is about that part.`
    : `The ${count} quotes (lines starting with ">") at the top of this message are parts of ${whose} that the person selected and quoted. Their message is about those parts.`;
}

/** The hidden note for a message with rows: what the quotes are, which words answer which, what a comment asks. */
export function rowsNote(rows: readonly QuoteRow[], bot: string | null): string {
  const fromChat = rows.filter((r) => !r.source).length;
  const comments = rows.filter((r) => r.source).length;
  const replies = rows.some((r) => r.reply.trim());
  const out: string[] = [];
  if (fromChat) out.push(quoteNote(fromChat, bot).replace(/ Their message is about (that part|those parts)\.$/, ''));
  if (comments) {
    out.push(comments === 1
      ? 'A quote under a line "Comment on [[…]]" is from that file in the vault, at the place the line names: the person selected it there and commented on it. The words after "Comment:" are their comment. Find that place in the file before you act on it, and change the file only as the comment asks.'
      : `The ${comments} quotes under a line "Comment on [[…]]" are from those files in the vault, at the places the lines name: the person selected them there and commented on each. The words after "Comment:" are their comments. Find each place in its file before you act on it, and change a file only as its comment asks.`);
  }
  if (replies) out.push(`The words under each quote are the person's reply to that quote${rows.length > 1 ? ', in order' : ''}; words after a line "${ROWS_END}" are their general message.`);
  else if (fromChat && !comments) out.push(`Their message is about ${fromChat === 1 ? 'that part' : 'those parts'}.`);
  return out.join(' ');
}

/** Folded for matching: one space for any run of whitespace, Markdown marks left out, lower case. */
export function foldForMatch(text: string): string {
  return text.replace(/[*_`~]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

export interface TextPoint {
  /** Which of the texts. */
  node: number;
  /** The offset inside it. */
  offset: number;
}

/**
 * Where a quote is in a run of text nodes (an answer's words as the page has them), as a start and an end point;
 * null when it is not there. Whitespace and Markdown marks are matched loosely, so a quote taken from rendered text
 * (where a list's bullet or a line break became a space) is found again.
 */
export function locateQuote(texts: readonly string[], quote: string): { start: TextPoint; end: TextPoint } | null {
  const want = foldForMatch(quote.replace(/…$/, ''));
  if (!want) return null;
  // The folded text of every node, and for every folded character the node and offset it came from.
  const map: TextPoint[] = [];
  let folded = '';
  let lastSpace = true;
  texts.forEach((t, node) => {
    for (let offset = 0; offset < t.length; offset += 1) {
      const ch = t[offset]!;
      if (/[*_`~]/.test(ch)) continue;
      if (/\s/.test(ch)) {
        if (lastSpace) continue;
        folded += ' ';
        map.push({ node, offset });
        lastSpace = true;
        continue;
      }
      folded += ch.toLowerCase();
      map.push({ node, offset });
      lastSpace = false;
    }
  });
  /* Two nodes meet without a space both where a sentence goes on in bold and where a list item ends and the next
     begins; the quote was read off the page with a line break at the second. So first as the page joins them, then
     with every space left out. */
  const at = folded.indexOf(want);
  if (at < 0) {
    // The words with no spaces at all, for quotes taken across block edges the page joined without one.
    const squash = (s: string): string => s.replace(/ /g, '');
    const target = squash(want);
    const keep: number[] = [];
    let flat = '';
    for (let k = 0; k < folded.length; k += 1) {
      if (folded[k] === ' ') continue;
      flat += folded[k];
      keep.push(k);
    }
    const hit = flat.indexOf(target);
    if (hit < 0) return null;
    const s = map[keep[hit]!]!;
    const e = map[keep[hit + target.length - 1]!]!;
    return { start: s, end: { node: e.node, offset: e.offset + 1 } };
  }
  const s = map[at]!;
  const e = map[at + want.length - 1]!;
  return { start: s, end: { node: e.node, offset: e.offset + 1 } };
}

/**
 * A message's time as people say it: "just now", "4 minutes ago", "2 hours ago", "yesterday at 14:05", or the date
 * and time after that. Nothing when the time is unknown.
 */
export function relativeTime(at: number | null | undefined, now: number): string {
  if (!at || !Number.isFinite(at) || at <= 0) return '';
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return m === 1 ? '1 minute ago' : `${m} minutes ago`;
  const h = Math.round(m / 60);
  const then = new Date(at);
  const today = new Date(now);
  const sameDay = then.toDateString() === today.toDateString();
  if (sameDay || h < 6) return h === 1 ? '1 hour ago' : `${h} hours ago`;
  const pad = (n: number): string => String(n).padStart(2, '0');
  const clock = `${pad(then.getHours())}:${pad(then.getMinutes())}`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (then.toDateString() === yesterday.toDateString()) return `yesterday at ${clock}`;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const date = `${then.getDate()} ${months[then.getMonth()]}${then.getFullYear() === today.getFullYear() ? '' : ` ${then.getFullYear()}`}`;
  return `${date} at ${clock}`;
}

/** The full date and time, for the time's tooltip. */
export function fullTime(at: number): string {
  const d = new Date(at);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** An Obsidian hotkey as its keys read on this computer: ⌥⌘Q on a Mac, Ctrl+Alt+Q elsewhere. */
export function keyLabel(hotkey: { modifiers: readonly string[]; key: string } | null | undefined, mac: boolean): string | null {
  if (!hotkey?.key) return null;
  // A Mac reads ⌃⌥⇧⌘; elsewhere Ctrl+Alt+Shift, with Mod as Ctrl.
  const order = mac ? ['Ctrl', 'Alt', 'Shift', 'Mod', 'Meta'] : ['Mod', 'Ctrl', 'Meta', 'Alt', 'Shift'];
  const mods = [...hotkey.modifiers].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const key = hotkey.key.length === 1 ? hotkey.key.toUpperCase() : hotkey.key;
  if (mac) {
    const sign: Record<string, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Mod: '⌘', Meta: '⌘' };
    return `${mods.map((m) => sign[m] ?? '').join('')}${key}`;
  }
  const word: Record<string, string> = { Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Mod: 'Ctrl', Meta: 'Win' };
  return [...mods.map((m) => word[m] ?? m), key].join('+');
}

/* THE BOX'S DRAFT (2.0.6-comments): its words and its rows, kept when the chat's tab shows another session and
   given back when it shows this one again. */
export interface ComposerDraft {
  text: string;
  rows: QuoteRow[];
}

/** Nothing worth keeping: no words, no rows. */
export function draftIsEmpty(d: ComposerDraft | null | undefined): boolean {
  return !d || (!d.text.trim() && !d.rows.some((r) => r.quote.trim()));
}

/** A copy that shares nothing with the box (a row edited later never changes a kept draft). */
export function copyDraft(d: ComposerDraft): ComposerDraft {
  return { text: d.text, rows: d.rows.map((r) => ({ quote: r.quote, reply: r.reply, ...(r.source ? { source: { ...r.source } } : {}) })) };
}

/**
 * A row added to the box: the same words from the same place again open the row that is there (its reply is kept, a
 * new reply is added under it), anything else goes last. Returns the rows and the index of the row to open.
 */
export function addQuoteRow(rows: readonly QuoteRow[], row: QuoteRow): { rows: QuoteRow[]; index: number } {
  const quote = row.quote.trim();
  const next = rows.map((r) => ({ ...r }));
  if (!quote) return { rows: next, index: -1 };
  const at = next.findIndex((r) => r.quote === quote && (r.source?.path ?? null) === (row.source?.path ?? null) && (r.source?.where ?? null) === (row.source?.where ?? null));
  if (at >= 0) {
    const extra = row.reply.trim();
    if (extra && !next[at]!.reply.includes(extra)) next[at]!.reply = next[at]!.reply.trim() ? `${next[at]!.reply.trim()}\n${extra}` : extra;
    return { rows: next, index: at };
  }
  next.push({ quote, reply: row.reply.trim(), ...(row.source ? { source: { ...row.source } } : {}) });
  return { rows: next, index: next.length - 1 };
}

/** A quote on one line for its row: whitespace evened out, cut with … */
export function rowLine(quote: string, max = 120): string {
  const flat = quote.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}
