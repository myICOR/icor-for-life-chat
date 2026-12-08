# ICOR Agents

**Beta.** ICOR for Life 3.0 is in beta: it shows how the ICOR methodology works in Obsidian, and it will change as we learn. An update can bring breaking changes; before a breaking update touches your notes, ICOR for Life tells you what changes, makes a backup and waits for your OK.

**Works best with the ICOR for Life folder.** ICOR Agents is part of the ICOR for Life suite, and it is built for the free ICOR for Life folder: the scaffold with the folders, the schema, the templates and the AI instructions the plugins share. Get it at [myicor.com/obsidian](https://myicor.com/obsidian). In a vault without that folder, some features won't find what they expect, and things may not work as this README describes.

**Holista and your other bots, right beside your notes.**

Ask a question next to the note you are working on, and get an answer from a
model that already knows which note is open and which lines you selected.

Part of the [ICOR for Life](https://myicor.com/obsidian) suite.

## What it is for

Copying a note into a chat window strips the context that made it worth
asking about. You paste the paragraph and lose the project it belongs to, the
person it is about and the six other notes that would have changed the
answer.

This is a window onto a model that is already in your vault. It reads your
vault's own instructions, so it behaves the way your vault says, not the way
a plugin decided. Anyone who wants a chat next to their notes can use it.

**The plugin is a window, not a second brain.** Behaviour and context rules
live in your vault's own files. The plugin sends no instructions of its own.

## What it reads

Everything the chat knows about how to work comes from the vault:

- **`AGENTS.md`** at the vault root (or `CLAUDE.md` when there is no
  `AGENTS.md`): the principles and where things live.
- **`AboutMe.md`** beside it: who you are, how you write and what you believe.
  Read-only for the assistant.
- **Skills**, one folder each in `09 AI/Skills/<name>/SKILL.md`: how to do a
  piece of work, step by step. A vault that still has `_System/Skills/` keeps
  working, and the copies in `.agents/skills/` and `.claude/skills/` count too.
- **`_System/schema.json`** (in older vaults `.icor-for-life/schema.json`):
  the top folders grouped by stage (Input, Control, Output; Refine has no
  folder), every type of note, its folder, its fields, the values a field
  allows and which type a link points to.
- **The note you have open**, the text you selected, and the notes you name
  with `[[`, `@` or the `+` menu.

The ICOR for Life vault ships all three files. In any other vault the chat
works with whatever is there, and with none of them it is a plain chat with
your notes as context. The empty chat lists what it found, for example
`AGENTS.md · 9 skills · schema, 19 types`.

Claude Code and Codex read `AGENTS.md`, `CLAUDE.md` and their skill folders
themselves, because they run with your vault as their working folder. With
your own API key, the plugin reads the three files (through Obsidian's file
adapter, which also reaches the older hidden folders Obsidian does not index)
and sends them as the instructions with every message; the model reads a
skill's full text when it needs it.

## Bots

**A bot is a chat with a name, a face, a role and a memory, and one
conversation that never ends.** The Bots tab sits in the left sidebar beside
Files, Search and Bookmarks. Click a bot and its chat opens as a tab, or the
tab that already has it comes forward.

- **The lead** sits on top with a star. You talk to it first. It knows your
  other bots, can hand a piece of its work to one of them as a helper, and is
  the one that makes new bots. There is one lead.
- **Pinned, your sections, No section.** Right-click a bot (or use the dots on
  hover) to pin it, move it, rename it, hide it or open its details. Drag rows
  and section headings to reorder them.
- **Faces.** Each bot is one line with two eyes, its shape picked from its name
  or chosen on its details page. It moves only while the bot works, thinks or
  needs you, and stays still with reduced motion. While it works, the line
  becomes what it works on (a book while it reads, a magnifier while it
  searches, a nib while it edits) and comes home when it speaks. Use a
  picture of your own instead if you like.
- **Details** opens in the right sidebar: name, line, lead, pinned, section,
  face or picture, the model per engine, and the role.
- **A new bot** starts with a name and one line; in its first chat it asks a
  few questions and writes its own role.
- **Mention a bot** with `@` in any chat (the list shows your bots above your
  notes). The message goes to that bot's own conversation, with the last turns
  of the chat you asked from; its tab opens in the background if it was
  closed. A card in your chat shows who you asked and, when it comes, the
  answer, and the bot of your chat hears it with your next message. Bots never
  start talking to each other on their own: a mention is you asking.

**Every bot is an object in your vault.** In an ICOR for Life vault the bots
live in `09 AI/Bots/` (in any other vault in `AI/Bots/`), one folder each:

- `<Name>.md`, `type: bot`: name, description, face, section, lead, model,
  voice, voice speed and voice language as properties; the body is the role
  in plain words. Because the note is named after the bot, `[[Holista]]`
  anywhere links to it, and what changes on it is what every AI reads next.
  It still reads like a Claude Code subagent file, so other tools can use the
  same bot.
- `<Name> memory.md`: what only this bot keeps, linked to it. The vault's
  `09 AI/Memory.md` is shared by every bot.

**Every conversation is an object too**, `type: conversation`, in one place:
`09 AI/Conversations/YYYY/MM/` (the folder the settings name). A bot's is one
note a day, `YYYY-MM-DD <Bot> conversation.md`, with `bot: "[[Holista]]"`, always
kept. A chat without a bot is one note, `YYYY-MM-DD HHmm <title>.md`, when you
switch saving on. In both, the bot's name, the notes you named with `@` and the
notes the answer read or changed (a "Worked on:" line under it) are links, so
they show in the backlinks and the graph and you can click through. Bots from
0.21 and earlier (`BOT.md`, `Memory.md`, `Conversation/`) are moved to this
shape on the first start, through Obsidian, so links to them follow.

The engine's own session is resumed when you come back. When it cannot be
(another computer, a reset), the bot carries on from its memory and the end of
its conversation notes, and says so. Each bot that works is a session on your
own plan, so a bot you are not talking to costs nothing.

## Voice calls

**Call a bot and talk to it.** Optional, and off until you switch it on in
the settings (Voice calls) with your own ElevenLabs API key.

- **Set up** makes one agent in your ElevenLabs account that every bot speaks
  through. Each call sets it to that bot's voice, speed and language.
- **The voice only relays.** What you say goes, word for word, into the bot's
  own chat as a message marked 🎙, and the bot does the work there with its
  role, memory and tools, as if you had typed it. Its answer is spoken: one to
  three sentences, the details stay in the chat. Work that takes longer than
  45 seconds is spoken when it is done; an approval the bot needs is asked on
  the screen.
- **The call** has its bar on top of the bot's chat: its face listens, thinks
  and speaks, the last words said, mute and hang up. When it ends, the whole
  call is written into the day's conversation note.
- **Voices** are your ElevenLabs voices, as cards with a preview and the faces
  of the bots that use each one. Each bot can have its own voice, speed (0.7
  to 1.2, ElevenLabs' range) and language on its details page; they are kept
  on its note as `voice`, `voice_id`, `voice_speed` and `voice_language`.
- **Costs** are ElevenLabs' agent minutes on your account. Your Claude plan is
  used only for the bot's work, as when you type.

The key is kept where the own-key engine keeps its keys (Obsidian's keychain
or the env file), never in the plugin's settings file. The call uses the
microphone through Obsidian's own permission.

## Before you start

**You need the Claude Code command line tool**, installed and signed in on
this machine. This is the one thing that trips people up:

- The **Claude desktop app** is not the same thing.
- **claude.ai** in a browser is not the same thing.

The plugin has no API key field on this engine. It finds the `claude` program
already on your machine and talks to that. If it is not installed, nothing
happens, and that is far and away the most common reason a fresh install
appears to do nothing.

Desktop Obsidian 1.8.7 or newer. Mobile cannot run a local program, so this
engine is desktop only. Your own API key runs on a phone or tablet too; see
"Where your keys live".

Optionally, the Codex command line tool as a second engine.

## Getting started

1. Install the Claude Code command line tool and sign in.
2. Enable the plugin and open the chat pane from the robot in the ribbon on
   the left (or **New conversation** in the command palette).
3. Ask something about the note you have open.

## Use from your phone

Your phone becomes a window onto your bots. Your computer does the work, on
your own plan and with your own sign-in; Obsidian on your phone shows the same
conversation, live, and can send, approve, answer and stop.

1. On your computer: Settings, ICOR Agents, **Use from your phone**, turn on
   "Let my phone reach this computer".
2. Click **Show the code** and point your phone's camera at it. Open the link
   in Obsidian. When the phone asks to find devices on your local network,
   allow it.
3. Open a bot on the phone.

At home the phone reaches your computer over your Wi-Fi. Away from home it
needs Tailscale, a free app that links your own devices privately: the
settings show where to get it, and a switch turns it on and off for ICOR Agents.
Your computer has to be on, with Obsidian open.

**What crosses the network:** only your own messages and your bots' answers,
between your phone and your computer, encrypted end to end with a key that
only travelled in the code on your screen. Your Claude or ChatGPT login never
leaves your computer, and nothing goes through a server of ours. Each phone
can be revoked in the settings.

## Continue on your phone with Remote Control

Hand a conversation to Claude's own app on your phone and pick it up there.
From that point permissions follow your own command line tool's settings
rather than this plugin's.

## Safety

- **Permission mode starts at Ask.** Every tool call that wants a decision
  gets one, from you.
- **Bypass is never a saved default.** It is a choice you make for one
  conversation, never a setting that quietly stays on.
- **Sessions are scoped to this vault.** The plugin does not go looking at
  your other projects.

## Where your keys live

One setting decides whether keys stay on this device or follow the vault.
Most people need nothing here: on the default engine there is no key at all,
because your command line tool is already signed in.

If you pick **My own API key** under *Settings, AI engine on this device*,
two things change:

- **You need an account** at Anthropic (`console.anthropic.com`) or
  OpenRouter (`openrouter.ai`), and a key from there. Use is billed to
  that account.
- **The plugin talks to the internet itself.** Your messages, the notes
  you attach and tool results go over HTTPS to `api.anthropic.com` or
  `openrouter.ai`, and nowhere else. Nothing goes to myICOR.

The key lives where you choose:

- **Obsidian's keychain** (the default; Obsidian 1.11.4 or newer; see
  *Settings, General, Keychain*). Keys in Obsidian's keychain stay on
  this device. Obsidian Sync does not carry them; enter the key once per
  device. Any plugin in the vault can read any keychain entry, which is
  why this plugin's entries carry its name:
  `icor-for-life-chat-anthropic-api-key` and
  `icor-for-life-chat-openrouter-api-key`.
- **An env file in the vault**, by default `.icor-for-life/.env`, as
  `ANTHROPIC_API_KEY=` and `OPENROUTER_API_KEY=`. A vault set up before
  November 2026 (ICOR for Life 2.x) keeps its keys in
  `06 AI Team/AI Team Knowledge/.env`; the
  plugin reads that file too when the new one has no key, and writes to
  whichever of the two exists. Keep the file out of anything that syncs or
  publishes your vault.

The plugin reads only the place you chose. The settings tab shows where
each key is and can move it. No key is ever shown back.

## Settings

Plumbing only, by design, and few of them: where the program is, which
model, how hard it thinks, the default permission mode, whether the open note
travels with a message, where a bot's chat opens (a tab in the main window or
the right sidebar), and whether conversations are saved, where and for how
long. Saving is off until you turn it on. Pick the folder with the folder
field or its folder button; left empty, an ICOR for Life vault saves in
`09 AI/Conversations/` (or `11 Databases/AI Sessions/` if it already saved
there), any other vault in `AI Sessions/`, and a 2.x vault that already has
`06 AI Team/AI Sessions/` keeps using it.

There is no prompt box, because your vault already has one: its `AGENTS.md`.

## What it touches

- **Runs the command line tool you already installed**, in your vault folder.
- **Reads and writes notes in your vault**, with your permission, the same as
  you would.
- **Keeps conversations** as notes in a folder you choose, by year and month
  (in an ICOR for Life vault `09 AI/Conversations/`): every bot conversation,
  and your other chats once you turn saving on. A saved chat's resume data
  sits beside them in a hidden `.sessions/` folder.
- **Writes your bots' files** in the Bots folder: their note when you change
  one in the Bots tab or its details, and moves bots from before 0.22 to
  their new files once.
- **Saves a reply as a note** when you ask, in your Daily notes folder as
  `YYYY/MM/YYYYMMDDHHmm.md`: the folder Obsidian's Daily notes setting names,
  else `00 Daily Notes/` when the vault has it, else the vault root. A 2.x
  vault's `00 Daily Scratchpad/` keeps working while it exists.
- **Reads your vault's `AGENTS.md`, skills and schema**, never writes them
  (see "What it reads").
- **Keeps your API keys** (Settings → Keys) only in Obsidian's keychain on
  this device. What each key is (its name, its variable, which bots may use
  it) is in `keys.json` in the plugin's folder, never the key. A bot that may
  use a key gets it as an environment variable of its own chat only; the
  plugin's own local connectors start with those variables empty. In Claude
  Code chats a key is hidden from every tool's output before the AI reads it.
  Codex chats get a key only when you turn that on for it, because there the
  AI sees what a command prints. Connectors and hooks from your own Claude
  Code or Codex settings are started by those apps and see the chat's
  environment.
- **Shows files from a Workbench folder's hidden `.work/`** in a chat and in
  a conversation note, read straight from the file: nothing is copied or
  moved. No other hidden folder is shown: never Obsidian's own folder,
  `.icor-for-life/` or an AI app's settings. Open shows pictures, films and
  sounds inside Obsidian, opens PDF, Markdown, text, CSV and JSON with their
  app, and only shows anything else in its folder; it never runs a file.
- **Before a breaking update** changes your notes, it tells you what changes,
  makes a backup in `.icor-for-life/backups/` and waits for your OK.

**On your computer (never on a phone or tablet), it also reaches outside the
vault, because Claude Code and Codex are programs there:**

- **Starts programs** (Node's `child_process`): `claude` and `codex` with your
  vault as their folder; `ffmpeg`, `ffprobe` and `whisper-cli` for a video you
  drop in; `npx @playwright/mcp` for the browser in a Codex chat, when you turn
  it on; macOS's `/usr/bin/security` for a connector key you keep in the Mac
  Keychain; a terminal window (`osascript`, `cmd` or your Linux terminal) for
  Remote Control; `open -a "Google Chrome"` when you choose Chrome for links.
  Never a shell line it made up, and never a file from your vault.
- **Reads files outside the vault** (Node's `fs`): finds the programs above on
  your `PATH` and in the usual install folders; reads Claude Code's own
  session files in `~/.claude/` (or `CLAUDE_CONFIG_DIR`) and Codex's
  `~/.codex/config.toml`; looks whether Tailscale and Chrome's helper are
  installed. It writes outside the vault only in the system's temporary
  folder (the stills of a video, the files of a Linear comment), and removes
  a video's work files when done.
- **Reads this computer's facts** (Node's `os` and the environment): your home
  folder, the system, `PATH` and the variables the two programs need (handed
  to them, with your keys added only for the chat that may use them); the
  computer's name and its network addresses, only for "Use from your phone".
  The bundled Claude Agent SDK reads the same kind of facts to start Claude
  Code.
- **Opens local ports** (Node's `http`): the phone window's port, when you
  turn it on; a one-time `127.0.0.1` address while you sign in to a
  connector; a `127.0.0.1` address that gives a Codex chat the Obsidian tools.
- **Uses the clipboard** only when you click Copy (a command, a link, a
  message, the phone's pairing link).
- **Lists the notes in your vault** (Obsidian's own file list) for the `@` and
  `[[` pickers, the folder pickers, your bots and their conversations.
- **Code that compiles code**: the bundled Claude Agent SDK carries
  `new Function` / `Function(...)` inside its own bundled libraries (the JSON
  schema validator of its MCP server, and polyfills). The plugin's own code
  never evaluates a string as code.

**The plugin itself makes no network calls on the default engine.** Your
command line tool (Claude Code or Codex) talks to its own service under your
own account. The plugin never downloads or installs code: updates come only
through Obsidian.

**Network access the plugin makes itself, only for what you turn on or ask for:**

- **Your own API key** (the engine on phones and tablets): your messages go
  to the service you chose (Anthropic or OpenRouter).
- **Voice calls**: to ElevenLabs, with your ElevenLabs key.
- **Connectors you add**: signing in to the service (OAuth) and its own icon,
  from that service's address.
- **Linear inbox** for a bot you connect to Linear: its notifications and the
  files of a comment, from Linear, with that bot's key.
- **A phone paired to your computer**: the phone talks only to your computer.

**Network access, only when you turn it on:** "Use from your phone" opens a
port on your computer (27183 unless you change it) that answers only on your
home network, and on Tailscale when you switch that on. It never answers on a
public address. Every request is encrypted and must come from a phone you
paired. The plugin never runs or changes Tailscale; it only looks for its
address.

## Good to know

- **Desktop, plus phones and tablets on your own API key.**
- **Beta.** If something looks off, open an issue.

## Support

What myICOR supports: the plugin as published in a tagged release, on the
current version, installed from that release. Bugs go to this repo's issues,
security reports to the process in `SECURITY.md`.

What the community maintains: anything marked community-maintained, including
community source adapters. We review it before it is merged. We do not support
it, we cannot promise it keeps working, and it can be disabled or removed in
any release.

What is yours: your own changes, your fork, your local patch. Please reproduce
the problem on a clean install of the current release before reporting it.

## Part of the ICOR for Life suite

ICOR Agents is one of the plugins of [ICOR for Life](https://myicor.com/obsidian): your life and work in Obsidian as plain markdown, organised by ICOR (Input, Control, Output, Refine). Each plugin works on its own. Together they work best, because they share one structure for your notes, one look and one place for your AI.

- [ICOR Objects](https://github.com/myICOR/icor-for-life-objects): your notes as connected objects, each of the right type in its folder.
- [ICOR Journal](https://github.com/myICOR/icor-for-life-journal): your journal entries as a calm journal you can browse.
- [ICOR Planner](https://community.obsidian.md/plugins/icor-for-life-planner): your week on one board, with tasks, starred email and calendars.
- **ICOR Agents** (this plugin): a chat panel and bots that work from your vault.
- [ICOR Connect](https://community.obsidian.md/plugins/icor-for-life-connect): your myICOR membership inside your vault.
- [ICOR Canvases](https://community.obsidian.md/plugins/icor-for-life-canvases): ink, nested canvases, and where every note sits on them.
- [ICOR Focus](https://community.obsidian.md/plugins/icor-for-life-focus): a map of where your attention goes.
- [ICOR Outliner](https://community.obsidian.md/plugins/icor-for-life-outliner): lists that behave like an outline.
- [ICOR PDF Annotation](https://community.obsidian.md/plugins/icor-for-life-pdf-annotation): highlights on a PDF as notes in your vault.
- [ICOR Scratchpad](https://community.obsidian.md/plugins/icor-for-life-scratchpad): a floating scratchpad behind a shortcut you pick.
- [ICOR SQLite Viewer](https://github.com/myICOR/icor-for-life-sqlite-viewer): the SQLite databases in your vault, read-only, with dashboards.
- [ICOR Terminal](https://community.obsidian.md/plugins/icor-for-life-terminal): a real terminal inside your vault.
- [ICOR Interface](https://community.obsidian.md/plugins/icor-for-life-interface): the vault's look in one place, drawn by the INKLINE theme.

They are made for the ICOR for Life vault, which sets up the folders, the note types and the AI they share. Get it, and learn the ICOR way, at [myicor.com/obsidian](https://myicor.com/obsidian).

## Licence

Source available, not open source: this plugin is under the [PolyForm Shield License 1.0.0](LICENSE), held by Paperless Movement, S.L. (myICOR).

In plain words:

- **Use it for anything**: privately, at work, in your business, free of charge.
- **Change it** for your own use, and share your changes with the people you help.
- **Don't build a competing product or service on it**: no plugin, app, suite, course or coaching service, free or paid, that does what ICOR for Life or myICOR does. Coaching and setting up ICOR for Life for others is part of the myICOR membership.

Versions released before 0.31.2 stay under the MIT License, as they were published.
Releases before 0.16.0 stay under the ICOR for Life Source-Available License (Code) v1.0 they were published with.
Changes contributed from outside before 0.31.2 keep their MIT notice; see `NOTICE-mit.md`.

The licence covers the code only. "ICOR", "ICOR for Life", "myICOR" and
"Paperless Movement" are trademarks of Paperless Movement, S.L.; a fork needs
its own plugin id and name. See `TRADEMARK.md`.

Contributions are welcome as pull requests under the same terms as the
project, the PolyForm Shield License 1.0.0, with a DCO sign-off on every
commit. See `CONTRIBUTING.md`.

Bundled third-party components keep their own licences; see
`THIRD-PARTY-NOTICES.md`.
The built `main.js` also contains `@anthropic-ai/claude-agent-sdk`,
Copyright (c) Anthropic PBC, which is not under this licence; forks that
redistribute `main.js` redistribute it on Anthropic's terms.
