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

/** The message as it goes: each quote as `> ` lines, a blank line between quotes, then the person's words. */
export function joinQuotes(quotes: readonly string[], body: string): string {
  const blocks = quotes.map((q) => q.trim()).filter(Boolean).map((q) => q.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n'));
  const words = body.trim();
  if (!blocks.length) return words;
  return words ? `${blocks.join('\n\n')}\n\n${words}` : blocks.join('\n\n');
}

/**
 * The quotes at the top of a message and the words after them. Only `>` lines at the very top count (a quote further
 * down is the person's own Markdown); a blank line between two quote blocks separates them.
 */
export function splitQuotes(text: string): { quotes: string[]; body: string } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const quotes: string[] = [];
  let current: string[] | null = null;
  let i = 0;
  for (; i < lines.length; i += 1) {
    const line = lines[i]!;
    const m = /^>\s?(.*)$/.exec(line);
    if (m) {
      current ??= [];
      current.push(m[1] ?? '');
      continue;
    }
    if (!line.trim() && current) {
      quotes.push(current.join('\n').trim());
      current = null;
      continue;
    }
    if (!line.trim() && !quotes.length) continue;
    break;
  }
  if (current) quotes.push(current.join('\n').trim());
  const kept = quotes.filter(Boolean);
  if (!kept.length) return { quotes: [], body: text };
  return { quotes: kept, body: lines.slice(i).join('\n').trim() };
}

/** What the bot is told beside a quoted message, never shown to the person (it is wrapped as hidden). */
export function quoteNote(count: number, bot: string | null): string {
  const whose = bot ? `your (${bot}'s) earlier answer` : 'your earlier answer';
  return count === 1
    ? `The lines starting with ">" at the top of this message are a part of ${whose} that the person selected and quoted. Their message is about that part.`
    : `The ${count} quotes (lines starting with ">") at the top of this message are parts of ${whose} that the person selected and quoted. Their message is about those parts.`;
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
