/* The bridge (src/obsidian/bridge.ts) as tools Claude Code can call: an MCP
 * server that lives in the plugin, so they run inside Obsidian with no
 * process of their own.
 *
 * Two kinds. The ones that only look, open, show or tell run without asking,
 * so a voice call (which cannot click Allow) can use them: OBSIDIAN_TOOLS.
 * The ones that change something follow the chat's permission mode like
 * Claude Code's own edits: canvas_edit changes a board, run_command can do
 * anything a command does. */

import { goalFromTool } from '../../bots/sessions';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import * as z from 'zod/mini';
import type { ObsidianBridge } from '../types';
import type { CanvasAction } from '../../obsidian/canvasData';

export const OBSIDIAN_SERVER = 'obsidian';
const name = (t: string) => `mcp__${OBSIDIAN_SERVER}__${t}`;
/** Allowed without asking: they look, open, show or tell, and change nothing. */
export const OBSIDIAN_TOOLS: readonly string[] = ['on_screen', 'open_note', 'read_open', 'show', 'links', 'plugins', 'notify', 'commands', 'close_tab'].map(name);
/** A bot's way to message another bot or a nested session (1.8.0-test.10); allowed without asking (it only reaches the person's own bots). */
export const MESSAGE_BOT_TOOL = name('message_bot');
/** Every bot's way to ask for a new connector's key: it only shows the person a box, so it is allowed without asking. */
export const ADD_CONNECTOR_TOOL = name('add_connector');
/** Every bot's way to ask for an API key (1.8.0-test.34, ICOR-81): it only shows the person a box, so it is allowed without asking. */
export const ADD_KEY_TOOL = name('add_key');
/** The session's goal, changed or cleared when the person asks (1.8.0-test.7): only this session's own goal, so allowed without asking. */
export const SET_GOAL_TOOL = name('set_session_goal');

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
// Loaded with the session, not found through a tool search first: the first open in a call took 20 s that way (0.23.1).
const now = { alwaysLoad: true };

const action = z.object({
  op: z.enum(['add_text', 'add_note', 'add_link', 'update_text', 'color', 'move', 'connect', 'group', 'remove', 'select', 'zoom']),
  text: z.optional(z.string()),
  path: z.optional(z.string()),
  url: z.optional(z.string()),
  id: z.optional(z.string()),
  ids: z.optional(z.array(z.string())),
  from: z.optional(z.string()),
  to: z.optional(z.string()),
  label: z.optional(z.string()),
  near: z.optional(z.string()),
  color: z.optional(z.string()),
  x: z.optional(z.number()),
  y: z.optional(z.number()),
  width: z.optional(z.number()),
  height: z.optional(z.number()),
});

type RawAction = z.infer<typeof action>;

/** The loose tool input as the typed actions, or a sentence saying which one is missing what. */
export function toCanvasActions(raw: readonly RawAction[]): CanvasAction[] | string {
  const out: CanvasAction[] = [];
  for (const [i, a] of raw.entries()) {
    const need = (what: string) => `Action ${i + 1} (${a.op}) needs ${what}.`;
    switch (a.op) {
      case 'add_text':
        if (!a.text) return need('text');
        out.push({ op: 'add_text', text: a.text, near: a.near, color: a.color });
        break;
      case 'add_note':
        if (!a.path) return need('path');
        out.push({ op: 'add_note', path: a.path, near: a.near, color: a.color });
        break;
      case 'add_link':
        if (!a.url) return need('url');
        out.push({ op: 'add_link', url: a.url, near: a.near, color: a.color });
        break;
      case 'update_text':
        if (!a.id || a.text === undefined) return need('id and text');
        out.push({ op: 'update_text', id: a.id, text: a.text });
        break;
      case 'color':
        if (!a.ids?.length || !a.color) return need('ids and color');
        out.push({ op: 'color', ids: a.ids, color: a.color });
        break;
      case 'move':
        if (!a.id || a.x === undefined || a.y === undefined) return need('id, x and y');
        out.push({ op: 'move', id: a.id, x: a.x, y: a.y, width: a.width, height: a.height });
        break;
      case 'connect':
        if (!a.from || !a.to) return need('from and to');
        out.push({ op: 'connect', from: a.from, to: a.to, label: a.label });
        break;
      case 'group':
        if (!a.ids?.length) return need('ids');
        out.push({ op: 'group', ids: a.ids, label: a.label });
        break;
      case 'remove':
        if (!a.ids?.length) return need('ids');
        out.push({ op: 'remove', ids: a.ids });
        break;
      case 'select':
        out.push({ op: 'select', ids: a.ids ?? [] });
        break;
      case 'zoom':
        out.push({ op: 'zoom', ids: a.ids });
        break;
    }
  }
  return out;
}

export function obsidianServer(bridge: ObsidianBridge): ReturnType<typeof createSdkMcpServer> {
  const messageBot = bridge.messageBot?.bind(bridge);
  const startNested = bridge.startNestedSession?.bind(bridge);
  const addConnector = bridge.addConnector?.bind(bridge);
  const addKey = bridge.addKey?.bind(bridge);
  const setGoal = bridge.setSessionGoal?.bind(bridge);
  return createSdkMcpServer({
    name: OBSIDIAN_SERVER,
    version: '2.0.0',
    tools: [
      tool(
        'on_screen',
        'What the person sees in Obsidian right now, in every Obsidian window (the main one and pop-outs). In front: the tab they used last, wherever it is. For a note: the cursor line, the heading it is under, the selected text, and whether it has edits not saved yet. For a canvas: every selected card (id, what it says or points to, where), what is in view, how many cards. For a PDF: the page and selected text. For other views (Planner, Journal, Bases, dashboards): what they say they show. Plus every window\'s tab groups and the tabs in them, with the cards selected on a canvas on show. Call it whenever they say "this", "here", "the card", or ask about what they see.',
        {},
        async () => text(await bridge.onScreen()),
        now,
      ),
      tool(
        'open_note',
        'Open a note or file of the vault in Obsidian, in front of the person: the tab it is already in, in any window, brought to front; else a new tab beside the chat, never on top of it. new_tab: true opens another tab even when it is open. Give its path in the vault, for example "04 Notes/Eye exam invoice.md", or its name. Never say something is open unless this said so.',
        { path: z.string(), new_tab: z.optional(z.boolean()) },
        async (args) => text(await bridge.openNote(args.path, args.new_tab === true)),
        now,
      ),
      tool(
        'read_open',
        'An open note as it is in the editor right now, edits not saved yet included; a canvas as all its cards and lines (ids, text, positions). Without a path, what is in front. It reads the open tab in any window. Use it instead of reading the file when the note is open.',
        { path: z.optional(z.string()) },
        async (args) => text(await bridge.readOpen(args.path)),
        now,
      ),
      tool(
        'show',
        'Show the person a place: open the note (or beside the current one with beside: true) and scroll to a heading or line; select: true highlights it (a heading selects its whole section). For a canvas, give card ids in cards to select them and bring them into view. Use it for "show me", "where is", "go to".',
        {
          path: z.string(),
          heading: z.optional(z.string()),
          line: z.optional(z.number()),
          to_line: z.optional(z.number()),
          select: z.optional(z.boolean()),
          beside: z.optional(z.boolean()),
          cards: z.optional(z.array(z.string())),
        },
        async (a) => text(await bridge.show({ path: a.path, heading: a.heading, line: a.line, toLine: a.to_line, select: a.select, beside: a.beside, cards: a.cards })),
        now,
      ),
      tool(
        'canvas_edit',
        'Work on a canvas board through its open view, so the person sees each change appear and nothing they have not saved is lost (one step on the board\'s undo). Without path, the canvas in front. Actions, in order: add_text {text, near?, color?}, add_note {path, near?}, add_link {url, near?}, update_text {id, text} (a group\'s label too), color {ids, color: "1"-"6" or "#hex"}, move {id, x, y, width?, height?}, connect {from, to, label?}, group {ids, label?}, remove {ids}, select {ids}, zoom {ids?}. near is a card id or "selection" or "view"; new cards go beside it, stacked. New cards are selected afterwards. Read the board first with on_screen or read_open for ids.',
        { path: z.optional(z.string()), actions: z.array(action) },
        async (args) => {
          const actions = toCanvasActions(args.actions);
          return text(typeof actions === 'string' ? actions : await bridge.canvasEdit(args.path, actions));
        },
        now,
      ),
      tool(
        'links',
        'Obsidian\'s own link index for a note: what links to it, what it links to, links to notes that do not exist yet, its aliases, tags and headings. Use it for "what links here" and "what is connected to"; it knows aliases and unresolved links that a text search misses.',
        { path: z.string() },
        async (args) => text(bridge.links(args.path)),
        now,
      ),
      tool('plugins', 'The community plugins and core plugins that are on in this vault, with versions. Check before relying on an optional plugin.', {}, async () => text(bridge.plugins()), now),
      tool(
        'notify',
        'Show the person a short notice in Obsidian (a toast) for a few seconds: a long job done, a reminder. Not for answers; those go in the chat.',
        { text: z.string(), seconds: z.optional(z.number()) },
        async (args) => text(bridge.notify(args.text, args.seconds)),
        now,
      ),
      tool('commands', 'Find Obsidian commands (the command palette) whose name or id contains the words, with their ids, for run_command.', { query: z.string() }, async (args) => text(bridge.commands(args.query)), now),
      tool(
        'run_command',
        'Run an Obsidian command by its id (from commands), as if the person picked it in the command palette: a new daily note, a template, a view, a plugin\'s own command. It acts in the note or view in front.',
        { id: z.string() },
        async (args) => text(await bridge.runCommand(args.id)),
        now,
      ),
      tool('close_tab', 'Close every tab that shows a note or file, in every window, and say how many. The file itself is not touched.', { path: z.string() }, async (args) => text(bridge.closeTab(args.path)), now),
      ...(messageBot
        ? [
            tool(
              'message_bot',
              'Send a message to another of the person\'s bots, or to a nested session (another bot\'s or one of yours): it is delivered into that conversation, worked on there with its own memory, skills and tools, and its answer comes back as this tool\'s result. The person sees the message and the answer in both chats. Use it when the person asks you to tell or ask another bot or session something, and on your own to hand over work that belongs to another bot or to another of your nested sessions; a mention with @ is only a pointer and sends nothing. Give bot (its name or id) and, for a nested session, session (its name or id). Write text so it stands on its own: what is needed, for whom, what to send back. Never say you told or asked a bot unless this returned, and report only what it returned.',
              { bot: z.string(), session: z.optional(z.string()), text: z.string() },
              async (args) => text(await messageBot(args.bot, args.session ?? null, args.text)),
              now,
            ),
          ]
        : []),
      ...(startNested
        ? [
            tool(
              'start_nested_session',
              'Start a nested session of yours: a separate conversation of yours, with your memory and skills, for one longer piece of work that needs its own focus (it can last for weeks). Give it a name that says what it narrows down to ("AI Chat plugin work") and a first brief written so it stands on its own. It opens in the background and shows under you in the person\'s Bots list. The result says exactly what was made; only report what it says.',
              { name: z.string(), brief: z.string() },
              async (args) => text(await startNested(args.name, args.brief)),
              now,
            ),
          ]
        : []),
      ...(setGoal
        ? [
            tool(
              'set_session_goal',
              'Change or clear the goal of this session (the gold bar on top of the chat), only when the person asks you to. The person sets a goal once with /goal; after that you are the only one who changes it. Give the whole new goal in goal (it replaces the old one), or clear: true to remove it. The result says what the goal is now; report only that.',
              { goal: z.optional(z.string()), clear: z.optional(z.boolean()) },
              async (args) => {
                const next = goalFromTool(args);
                return text('refuse' in next ? next.refuse : await setGoal(next.goal));
              },
              now,
            ),
          ]
        : []),
      ...(addConnector
        ? [
            tool(
              'add_connector',
              'Add a connector (an MCP server) for you, when the person wants a service connected and it needs their key. It is yours: it is named for you ("Linear · Forge"), so the same service can have its own key, and so its own identity, for each bot; the person can let other bots use it in the settings. A box appears in the chat where the person pastes the key themselves; it goes straight into Obsidian\'s keychain and you never see it, so never ask them to write a key in the chat, and never write one yourself. Give what you know from the service\'s own docs: kind "http" with its https address, or "stdio" with the command that starts it; where the key goes (key_place "bearer" for an Authorization: Bearer header, "header" with key_name for a header of its own, "env" with key_name for a variable of the command, "none" when it needs no key); and in hint where the person gets the key. For an online server that signs in with OAuth instead of a key (Slack, Notion, Linear and the like), give key_place "none": the plugin asks the server first and signs the person in in their browser itself, and when the server lets only registered apps sign in (Slack) it shows a card where the person makes their own app first; you are told which. You get back whether it was saved and connected, its tools and where its key is kept (by name, never the key); if your turn is already over when the person connects it, the chat tells you in a message, and you check it and carry on.',
              {
                name: z.string(),
                kind: z.enum(['http', 'stdio']),
                url: z.optional(z.string()),
                command: z.optional(z.string()),
                args: z.optional(z.array(z.string())),
                key_place: z.enum(['bearer', 'header', 'env', 'none']),
                key_name: z.optional(z.string()),
                hint: z.optional(z.string()),
              },
              async (args) => text(await addConnector({ name: args.name, kind: args.kind, url: args.url, command: args.command, args: args.args, keyPlace: args.key_place, keyName: args.key_name, hint: args.hint })),
              now,
            ),
          ]
        : []),
      ...(addKey
        ? [
            tool(
              'add_key',
              'Ask the person for an API key your scripts need (Higgsfield, ElevenLabs, OpenAI and the like), the key counterpart of add_connector. A box appears in the chat where the person pastes the key themselves; it goes straight into Obsidian\'s keychain and you never see it, so never ask them to write a key in the chat, and never write one yourself. It is yours: from then on your chats have it as an environment variable, and the person can let other bots use it in the settings. Give name (the service, "Higgsfield"), env (the variable your scripts read, capital letters and _ only, "HIGGSFIELD_API_KEY"), and in hint where the person gets the key. You get back whether it was saved, its name and its variable, never the key. A running chat gets the variable when its session starts again: the chat does that when your turn ends and tells you, so end your turn when it says so.',
              { name: z.string(), env: z.string(), hint: z.optional(z.string()) },
              async (args) => text(await addKey({ name: args.name, env: args.env, ...(args.hint ? { hint: args.hint } : {}) })),
              now,
            ),
          ]
        : []),
    ],
  });
}
