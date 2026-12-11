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
import { toCanvasActions } from '../../obsidian/canvasData';

export const OBSIDIAN_SERVER = 'obsidian';
const name = (t: string) => `mcp__${OBSIDIAN_SERVER}__${t}`;
/** Allowed without asking: they look, open, show or tell, and change nothing. */
export const OBSIDIAN_TOOLS: readonly string[] = ['on_screen', 'open_note', 'read_open', 'show', 'links', 'plugins', 'notify', 'commands', 'close_tab'].map(name);
/** A bot's way to message another bot or a nested session (1.8.0-test.10); allowed without asking (it only reaches the person's own bots). */
export const MESSAGE_BOT_TOOL = name('message_bot');
/** Promises a bot makes and keeps (2.1.0): tracked, so nothing it said it would do is lost. */
export const TRACK_PROMISE_TOOL = name('track_promise');
/** Every bot's way to ask for a new connector's key: it only shows the person a box, so it is allowed without asking. */
export const ADD_CONNECTOR_TOOL = name('add_connector');
/** Every bot's way to ask for an API key (1.8.0-test.34, ICOR-81): it only shows the person a box, so it is allowed without asking. */
export const ADD_KEY_TOOL = name('add_key');
/** The session's goal, changed or cleared by the bot (2.0.7: also once it is reached): only this session's own goal, so allowed without asking. */
export const SET_GOAL_TOOL = name('set_session_goal');
/** Agent Projects and Tasks (2.3.0): they only make the plugin's own records and open a session, so allowed without asking. */
export const AGENT_SESSION_TOOLS: readonly string[] = ['start_agent_project', 'start_agent_task', 'start_nested_session', 'claim'].map(name);

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
// Loaded with the session, not found through a tool search first: the first open in a call took 20 s that way (0.23.1).
const now = { alwaysLoad: true };

const side = z.optional(z.enum(['top', 'right', 'bottom', 'left']));
const place = z.object({
  right_of: z.optional(z.string()),
  left_of: z.optional(z.string()),
  below: z.optional(z.string()),
  above: z.optional(z.string()),
  gap: z.optional(z.number()),
  align: z.optional(z.enum(['start', 'center', 'end'])),
});

const action = z.object({
  op: z.enum(['add_text', 'add_note', 'add_link', 'update_text', 'color', 'move', 'connect', 'group', 'grid', 'align', 'remove', 'select', 'zoom']),
  text: z.optional(z.string()),
  path: z.optional(z.string()),
  url: z.optional(z.string()),
  id: z.optional(z.string()),
  ids: z.optional(z.array(z.string())),
  from: z.optional(z.string()),
  to: z.optional(z.string()),
  label: z.optional(z.string()),
  near: z.optional(z.string()),
  place: z.optional(place),
  color: z.optional(z.string()),
  x: z.optional(z.number()),
  y: z.optional(z.number()),
  width: z.optional(z.number()),
  height: z.optional(z.number()),
  fromSide: side,
  toSide: side,
  columns: z.optional(z.number()),
  gap: z.optional(z.number()),
  align: z.optional(z.enum(['top', 'center', 'bottom'])),
  axis: z.optional(z.enum(['x', 'y'])),
});

/** The loose tool input as the typed actions (in canvasData.ts since 2.0.7, so the tests reach it without the SDK). */
export { toCanvasActions };

export function obsidianServer(bridge: ObsidianBridge): ReturnType<typeof createSdkMcpServer> {
  const messageBot = bridge.messageBot?.bind(bridge);
  const trackPromise = bridge.trackPromise?.bind(bridge);
  const startNested = bridge.startNestedSession?.bind(bridge);
  const startAgent = bridge.startAgentSession?.bind(bridge);
  const claim = bridge.claim?.bind(bridge);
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
        'Work on a canvas board through its open view, so the person sees each change appear and nothing they have not saved is lost (one step on the board\'s undo). Without path, the canvas in front. Actions, in order: add_text {text, width?}, add_note {path}, add_link {url}, each with place?, near?, color?; update_text {id, text} (a group\'s label too); color {ids, color: "1"-"6" or "#hex", "" or "none" clears it}; move {id, x, y, width?, height?}; connect {from, to, label?, fromSide?, toSide?} (top, right, bottom or left; left out, they follow where the cards are); group {ids, label?, place?}; grid {ids, columns, gap? (40), x?, y?, align?: top|center|bottom (center)}: cards in columns with equal gaps, from x,y or where they are; align {ids, axis: x|y, to: start|center|end}: lines up edges or centres (center: on the biggest card\'s centre); remove {ids}; select {ids}; zoom {ids?}. place: {right_of|left_of|below|above: id, gap? (40), align?: start|center|end (start: the top or left edge)}; without it, near (a card id, "selection" or "view") stacks new cards beside it. A card made earlier in this call is "#n" (its action number). Text cards are sized to their text, and the answer gives each size. It warns about cards that overlap and lines that pass through a card: fix those with move, grid or align. New cards are selected afterwards. Read the board first with on_screen or read_open for ids.',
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
              'Send a message to another of the person\'s bots, or to a nested session (another bot\'s or one of yours). It returns at once with "delivered": the message is worked on in that conversation, with its own memory, skills and tools, and its answer comes into this chat later as a message of its own, so carry on meanwhile and never wait for it. Use it when the person asks you to tell or ask another bot or session something, and on your own to hand over work that belongs to another bot or to another of your nested sessions; a mention with @ is only a pointer and sends nothing. Give bot (its name or id) and, for one of its Agent Projects or Tasks, session (its name or id); bot "parent" reaches your project (from a task) or your main chat (from a project). Who you can reach follows the tree: between bots, main chat to main chat (only a main chat reaches into another bot\'s projects and tasks; a project or task reaches another bot\'s main chat); within yours, a task reaches its project and your main chat, a project its own tasks and your main chat, and your main chat everything. A message that may not go is refused with what to do instead. Write text so it stands on its own: what is needed, for whom, what to send back. handover: true for work to be done (not a question): it stays open until the other side reports it finished. reply_to: the id of a message you are answering or following up, so it stays in one thread. done: true with reply_to, once, when you finish work that was handed to you: what was done, its evidence (links, notes or files, versions, commits, test results) and what is still open; a bare "Done." is refused and the work stays open. for_person: one or two lines the person must decide or know (a question only they can answer, a blocker, a change to anything live, a finished result): shown to them as a card in their chat. Never say you told or asked a bot unless this returned, and report only what it returned.',
              {
                bot: z.string(),
                session: z.optional(z.string()),
                text: z.string(),
                handover: z.optional(z.boolean()),
                reply_to: z.optional(z.string()),
                done: z.optional(z.boolean()),
                for_person: z.optional(z.string()),
              },
              async (args) => text(await messageBot(args.bot, args.session ?? null, args.text, { handover: args.handover === true, replyTo: args.reply_to ?? null, done: args.done === true, forPerson: args.for_person ?? null })),
              now,
            ),
          ]
        : []),
      ...(trackPromise
        ? [
            tool(
              'track_promise',
              'Record a promise you make, so it is not lost: whenever you say you will do or report something later ("I\'ll report when the tests pass", "I\'ll check back after the build"), to the person or to another bot or session. Give what (what you will do or report), due_in_minutes when there is a time, and bot / session when it is owed to another bot or session (leave them out for the person). It returns the promise\'s id. While it is open you are reminded of it if you go quiet, and the person is told if you stay quiet. To keep it, call again with keep: its id and what: your report (shown to the person as a finished card). Work handed to you with message_bot is already tracked: report that with message_bot done: true instead.',
              { what: z.string(), due_in_minutes: z.optional(z.number()), bot: z.optional(z.string()), session: z.optional(z.string()), keep: z.optional(z.string()) },
              async (args) => text(await trackPromise({ what: args.what, dueInMinutes: args.due_in_minutes ?? null, bot: args.bot ?? null, session: args.session ?? null, keep: args.keep ?? null })),
              now,
            ),
          ]
        : []),
      ...(startAgent
        ? [
            tool(
              'start_agent_project',
              'Start an Agent Project of yours: a conversation of its own for an area of work with a goal, lasting weeks (a product, a launch, a client), with your memory and skills, under your main chat. Give it a name that says what it covers ("ICOR for Life plugin suite"), a first brief that stands on its own, and in serves the person\'s own Project note it serves (its name or path), when there is one. Its tasks go under it (start_agent_task). It opens in the background and shows under you in the Bots list. Report only what the result says.',
              { name: z.string(), brief: z.string(), serves: z.optional(z.string()) },
              async (args) => text(await startAgent('project', args.name, args.brief, { serves: args.serves ?? null })),
              now,
            ),
            tool(
              'start_agent_task',
              'Start an Agent Task: a conversation of its own for one piece of work with an end (a feature, a fix, a piece of research), under an Agent Project. Give it a name that says what it does ("ICOR Agents: comment threads"), a brief that stands on its own (what is needed, what done looks like), and project: the Agent Project it belongs to (else it goes under the project you are in, or the one your task is under, or right under your main chat for a small one). The brief reaches it as work handed over; it ends with one completion report (message_bot done: true), which closes the task and comes back to whoever started it. Report only what the result says.',
              { name: z.string(), brief: z.string(), project: z.optional(z.string()), owner: z.optional(z.string()) },
              async (args) => text(await startAgent('task', args.name, args.brief, { project: args.project ?? null, owner: args.owner ?? null })),
              now,
            ),
            // The older name (1.8.0-test.3) still works: it starts an Agent Project.
            tool(
              'start_nested_session',
              'The older name of start_agent_project: starts an Agent Project of yours. Prefer start_agent_project, and start_agent_task for one piece of work with an end.',
              { name: z.string(), brief: z.string() },
              async (args) => text(await startAgent('project', args.name, args.brief, {})),
              now,
            ),
          ]
        : startNested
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
      ...(claim
        ? [
            tool(
              'claim',
              'Hold something your Agent Project shares with its tasks, so two of them never use it at once: a version number before you tag it ("ICOR Agents 2.3.1"), a test vault while you measure in it ("the Demo vault"), a release. One session holds a thing at a time; when another holds it, the result says who, and you ask that session or your project. release: true lets it go when you are done (a task lets go of all it holds when it closes). Without name, it lists what the project holds now.',
              { name: z.optional(z.string()), note: z.optional(z.string()), release: z.optional(z.boolean()) },
              async (args) => text(await claim(args.name ?? '', args.note ?? '', args.release === true)),
              now,
            ),
          ]
        : []),
      ...(setGoal
        ? [
            tool(
              'set_session_goal',
              'Change or clear the goal of this session (the gold bar on top of the chat): when the person asks you to, or clear it once it is reached or can no longer be reached. The person sets, replaces and clears goals themselves with /goal at any time. Give the whole new goal in goal (it replaces the old one), or clear: true to remove it. The result says what the goal is now; report only that.',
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
