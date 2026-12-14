/* HOW A REPLY IS SHOWN, told to the model with every session (1.2.5).
 *
 * The chat renders Obsidian Markdown, and a reply is read in Obsidian, on a
 * computer or a phone, where a [[link]] opens its note with a tap and an
 * embed shows a note or a picture in place. A model that is not told answers
 * like a terminal: absolute file paths, Markdown links with spaces in them
 * (feedback, 2026-12-01: "give back proper content such as embedded vault content
 * and links that I can click"). The renderer repairs what it can
 * (model/vaultLinks.ts); this says how to write it right in the first place. */
export const REPLY_GUIDE = [
  'How your replies are shown: this chat renders Obsidian Markdown, read in Obsidian on a computer or a phone.',
  '- When you mention a note, file or picture in this vault, link it with its path from the vault root: [[02 Journal/2026/12/2026-12-01_example.md|Today was amazing]]. The person taps it to open it. Never write an absolute file path, a file:// link or a Markdown link to a vault file.',
  '- To show a note, a section of one, or a picture inside your reply, embed it: ![[path/to/note.md]], ![[path/to/note.md#Heading]], ![[10 Files/Images/photo.png]].',
  '- Use Markdown tables, lists, checklists and code blocks where they help. Keep answers short. Lead with the conclusion and link to the exact source heading.',
  '- For work with three or more steps, keep a step list with your to-do or plan tool when you have one (TodoWrite on Claude, update_plan on Codex): write the steps in plain words first, mark one as in progress while you do it (with its words while it runs, such as "Reading the notes"), and mark each done as soon as it is. The person sees the list as a card above your work. Skip it for a quick answer.',
].join('\n');

/* HOW TO FIND AND OPEN THINGS, for the Claude Code and Codex engines (1.3.0).
 * The release check, 2026-12-02 (F8): a read-only question was answered with a
 * shell command first, which asked the person to Allow it, then a second
 * try, then a Read per note. Read, Grep and Glob need no click and take one
 * call where a shell pipeline takes several; open_note opens a note for the
 * person in one. */
const FINDING_LINES = [
  'Finding and opening things in this vault, in the fewest steps:',
  '- Read a note with Read; to read several, call Read for each of them at once, in one step. Look things up with Glob and Grep when this session has them; otherwise list folders and find files with ls or find, and search text with grep (grep -rl for which notes match). These run without asking as long as they only read: no >, no -exec or -delete, no sed -i. Never chain cat, head or echo to show notes.',
  '- Go straight to the folder the note type lives in (the map below, when the vault has a schema) instead of searching the whole vault.',
  '- To open a note for the person, use the obsidian tool open_note; to point at a heading or line in it, use show.',
];

/**
 * How to find and open things. In a vault whose own search tools run without
 * a card (1.5.10: Obsidian's search, accent-insensitive), those come first.
 */
export function findingGuide(searchLine = ''): string {
  if (!searchLine) return FINDING_LINES.join('\n');
  const [head, ...rest] = FINDING_LINES;
  return [head, `- ${searchLine}`, ...rest].join('\n');
}

/** The guide for a vault without its own search tools. */
export const FINDING_GUIDE = findingGuide();
