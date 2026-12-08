/* A REPLY, FORMATTED WHILE IT IS WRITTEN (1.8.0).
 *
 * Feedback, 3 Dec 2026: "while the chat is writing, it shows unformatted text and
 * only get's formatted after the text output is complete. can we make it
 * properly formatted during output? I don't want to lose the continues
 * writing/the way it currently appears one line after the other."
 *
 * The text that has arrived is cut into its blocks (a paragraph, a list, a
 * table, a fenced code block …). A block that is finished is rendered once,
 * by Obsidian's own renderer, and never again; only the last, unfinished one
 * is rendered again as it grows, with what is half-typed closed or held back
 * FOR DISPLAY ONLY, so half a bold word never shows its asterisks and a table
 * never shows its pipes. When the reply is complete it is rendered whole, as
 * before, which is the same markup: nothing changes on screen.
 *
 * Everything here is pure text work, so it is tested without a window. */

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?: |$)/;
const TABLE_ROW = /^ {0,3}\|/;
const TABLE_RULE = /^ {0,3}\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

export interface StreamBlocks {
  /** Finished blocks, in order: each is rendered once and never again. */
  done: string[];
  /** The last block, still being written ('' when the text ends between blocks). */
  open: string;
}

/**
 * Cut the text into top-level blocks. A blank line ends a block, except inside
 * a fenced code block, and except between the items of one list (a list whose
 * items are a blank line apart is still one list, and so is an item's indented
 * continuation). A block is finished only once the NEXT block has begun: until
 * then the blank line after it could still be followed by more of it.
 */
export function splitBlocks(source: string): StreamBlocks {
  const lines = source.split('\n');
  const blocks: string[][] = [];
  let cur: string[] = [];
  let fence: string | null = null;
  let pendingBlank = 0;   // blank lines seen after `cur`, not yet attributed
  const isList = (b: string[]): boolean => b.length > 0 && LIST_ITEM.test(b[0]!);
  for (const line of lines) {
    if (fence !== null) {
      cur.push(line);
      const m = FENCE.exec(line);
      if (m && m[1]![0] === fence[0] && m[1]!.length >= fence.length && line.trim() === m[1]) fence = null;
      continue;
    }
    if (line.trim() === '') {
      if (cur.length > 0) pendingBlank += 1;
      continue;
    }
    if (pendingBlank > 0 && cur.length > 0) {
      // After a blank line: the same list goes on with another item or an indented continuation; anything else starts a new block.
      const continues = isList(cur) && (LIST_ITEM.test(line) || /^(?: {2,}|\t)/.test(line));
      if (continues) for (let i = 0; i < pendingBlank; i += 1) cur.push('');
      else {
        blocks.push(cur);
        cur = [];
      }
    }
    pendingBlank = 0;
    cur.push(line);
    const m = FENCE.exec(line);
    if (m) fence = m[1]!;
  }
  if (cur.length > 0) blocks.push(cur);
  const text = blocks.map((b) => b.join('\n'));
  if (text.length === 0) return { done: [], open: '' };
  return { done: text.slice(0, -1), open: text[text.length - 1]! };
}

/**
 * The unfinished block as it should be SHOWN: what is half-typed is closed or
 * held back. Never what is kept or copied: the reply's own text is untouched.
 *  - a table's first rows are held back until its rule row (| --- |) is
 *    complete, so a table is a table from its first appearance;
 *  - an open code fence is closed;
 *  - on the last line: an unfinished embed, picture or link is held back until
 *    it is whole, and an unclosed `**`, `*`, `_`, `~~` or backtick is closed.
 */
export function showable(open: string): string {
  if (!open) return '';
  const lines = open.split('\n');
  // A fenced code block still open: close it, and leave its inside alone.
  let fence: string | null = null;
  for (const line of lines) {
    const m = FENCE.exec(line);
    if (!m) continue;
    if (fence === null) fence = m[1]!;
    else if (m[1]![0] === fence[0] && m[1]!.length >= fence.length && line.trim() === m[1]) fence = null;
  }
  if (fence !== null) return `${open}\n${fence}`;
  // A table: nothing of it shows until its rule row is a complete line.
  const first = lines.findIndex((l) => TABLE_ROW.test(l));
  if (first !== -1 && lines.slice(first).every((l) => TABLE_ROW.test(l) || l.trim() === '')) {
    const rule = lines[first + 1];
    const ruleDone = rule !== undefined && TABLE_RULE.test(rule) && lines.length > first + 2;
    if (!ruleDone) return lines.slice(0, first).join('\n');
    /* The row being typed, completed for display: its missing cells and closing pipes are added, so it is a row of
       the table from its first letter on and grows cell by cell. Without them Obsidian drew "| C" as a line of text
       under the table (seen in the real app, 1.8.0-test.2). A row with nothing in it yet waits. */
    const last = lines[lines.length - 1]!;
    if (!/\S/.test(last.replace(/\|/g, ''))) return lines.slice(0, -1).join('\n');
    const cellsOf = (row: string): number => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').length;
    const want = cellsOf(lines[first]!);
    const typed = last.trimEnd();
    const have = cellsOf(typed);
    const closed = typed.endsWith('|') ? typed : `${typed} |`;
    const missing = Math.max(0, want - have);
    return [...lines.slice(0, -1), closed + ' |'.repeat(missing)].join('\n');
  }
  const head = lines.slice(0, -1);
  const last = closeInline(lines[lines.length - 1]!);
  return [...head, last].join('\n');
}

/** One line with its half-typed inline marks held back or closed. */
export function closeInline(line: string): string {
  let s = line;
  // An embed, a picture or a link that is not whole yet: hold it back from where it starts.
  const cuts = [
    /!\[\[[^\]]*\]?$/,                 // ![[embed…   or ![[embed]
    /!\[[^\]]*(\]\([^)]*)?$/,          // ![alt…  or ![alt](url…
    /\[\[[^\]]*\]?$/,                  // [[wikilink…
    /\[[^\][]*\]\([^)]*$/,             // [text](url…
  ];
  for (const re of cuts) {
    const m = re.exec(s);
    if (!m) continue;
    // A link's words are worth showing while its address arrives; the rest waits.
    const words = /^\[([^\][]*)\]\(/.exec(m[0]);
    s = s.slice(0, m.index) + (words ? words[1]! : m[0].startsWith('[[') ? m[0].slice(2).replace(/\]$/, '').split('|').pop()! : '');
    break;
  }
  // Inline code first: what is inside backticks is not emphasis.
  const ticks = (s.match(/`/g) ?? []).length;
  if (ticks % 2 === 1) {
    if (s.endsWith('`')) return s.slice(0, -1);
    return `${s}\``;
  }
  const outside = s.replace(/`[^`]*`/g, (m) => ' '.repeat(m.length));
  for (const mark of ['**', '~~']) {
    const count = outside.split(mark).length - 1;
    if (count % 2 === 0) continue;
    // The mark was just typed and nothing follows it yet: hold it back. Else close it.
    s = s.endsWith(mark) ? s.slice(0, -mark.length) : `${s.replace(/\s+$/, '')}${mark}`;
  }
  // A single * or _ that opened emphasis (not a list bullet, not inside a word like snake_case).
  const bare = s.replace(/`[^`]*`/g, (m) => ' '.repeat(m.length)).replace(/\*\*|~~/g, '  ').replace(/^ {0,3}[-*+] /, '   ');
  for (const mark of ['*', '_']) {
    const opens = mark === '*' ? /(^|[^*\w])\*(?=\S)/g : /(^|[^_\w])_(?=\S)/g;
    // No lookbehind (older iPhones have none): the character before the mark is matched and not counted.
    const closes = mark === '*' ? /\S\*(?!\w)/g : /\S_(?!\w)/g;
    const o = (bare.match(opens) ?? []).length, c = (bare.match(closes) ?? []).length;
    if (o > c) s = `${s.replace(/\s+$/, '')}${mark}`;
    else if (bare.endsWith(mark) && (bare.split(mark).length - 1) % 2 === 1) s = s.slice(0, -1);
  }
  return s;
}

/** What to draw for the text so far: the finished blocks, and the unfinished one as it should be shown. */
export function streamView(source: string): { done: string[]; open: string } {
  const { done, open } = splitBlocks(source);
  return { done, open: showable(open) };
}
