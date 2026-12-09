# Changelog

All notable changes to ICOR AI Chat. Versions follow [Semantic Versioning](https://semver.org/).

## [2.0.8] - 2026-12-09

- **Calls never pick a voice ElevenLabs refuses.** Voice Library voices whose owner turned on live moderation can't be used by agents; they're left out of the voice list and never picked as the default, and a default picked before is picked again.
- **If a bot's own voice is refused, the call goes on** with a voice calls may use, and a notice names the bot and says to pick another voice in its settings.
- **No wrong microphone notice.** When a call ended while the microphone was starting (ElevenLabs refused the voice, or you hung up), a second notice said the microphone couldn't be read. It no longer does; and when Obsidian really may not use the microphone, the notice says exactly where to allow it.

## [2.0.6] - 2026-12-09

- **No more flickering in Context while a bot works.** The Session panel redrew itself on every step of a turn; it now changes only when the bot's state does (Working, Needs you, Stopped, Idle), and the week's chart no longer blinks empty.
- **The three dots in the Bots list no longer sit on the time**: the time steps aside while they show.

## [2.0.5] - 2026-12-09

- **Voice calls sound more alive.** The voice runs on Eleven v4 Turbo, ElevenLabs' most emotive real-time model, with expressive mode on: it can laugh at a shared win, sound pleased about good news, sigh with you when you are tired, and slow down for a time or a number, rarely, and never inside the bot's facts. Your agent at ElevenLabs is updated by itself on your next call.
- **It listens with Scribe v3 Live**, ElevenLabs' newest speech recognition, made for the turn-taking the calls already use.
- **The transcript shows words only**: the sounds the voice makes (a sigh, a laugh) shape how it speaks and never appear in the chat or the saved conversation.
- **Your bots see and use every Obsidian window**, not only the main one. With a chat in its own window, a bot now sees the note or canvas you used last, wherever it is, every window's open tabs, and the cards you selected on a canvas there. It reads and edits an open canvas or note live in any window, unsaved changes and selection included.
- **Opening a note that is already open brings that tab to the front**, in whichever window it is, instead of opening another copy. A note that is not open yet opens beside the chat, never in the chat's own tab group on top of it: in the main window when the chat has a window of its own.
- **Closing a note's tabs closes every copy, in every window**, and the bot says how many it closed.
- The chat's context (the note or canvas it sends with your message) follows a note or canvas in a popped-out window too.

## [2.0.4] - 2026-12-09

- **A session with history opens on its history, never on the welcome of an empty chat.** Opening a bot's session (a nested session from the Bots list, or a tab that comes back with Obsidian) showed the face, Call, the vault line and the three starters for a few seconds, and only then the conversation, so it looked empty. While its messages are read the chat now shows the quiet shape of a conversation (no starters, no buttons), and the conversation replaces it.
- **Long sessions open much faster.** Reading a session no longer reads the work of every helper it ever ran, only of the helpers in the messages the chat shows (a session with 240 helpers: 6.5 s down to under half a second).
- **A session you opened before in this window opens at once** when nothing was said in it since: the last few conversations read are kept in memory, against their file's size and time, and read again when they changed.

## [2.0.3] - 2026-12-09

- **Slack and other apps that need a registered app now connect with one short step and a browser sign-in.** Slack lets only apps registered in your workspace sign in, and asking for it used to end in "Connection failed" with no browser. Now "Connect an app" shows a card instead: for Slack, one button creates the Slack app from a prefilled manifest; you paste its Client ID and sign in in your browser. For any other such app (Asana, GitHub) the card shows the exact redirect address to register, with Copy. The Client ID, and a secret if you give one, are kept in Obsidian's keychain with the sign-in, never in a note.
- **A bot that adds an app with a sign-in now opens the sign-in** instead of saving a connector that cannot work. The plugin asks the server first; when it wants a sign-in you get a Sign in button in the chat, or the card above, and the bot is told plainly what you need to do.
- **Sign in under Settings, Connectors** signs one of the plugin's own connectors in the same way.
- If the app you set up before stops signing in (deleted, a new Client ID), the card comes back with what the server said, instead of a dead end.
- The browser tab after a sign-in no longer says it worked before Obsidian knows; it sends you back to Obsidian to see.
- The Slack app made from the prefilled settings has Slack's MCP access turned on, so it works right after you create it (checked with a real Slack workspace: sign-in without a secret, 33 Slack tools).

## [2.0.2] - 2026-12-08

- ICOR kit 1.15.0: clean for the directory's source and CSS scan (Obsidian's createEl, no unnecessary type assertions, no text-decoration-color, clip-path, column-gap or :has in the settings look); nothing behaves differently
- Node's modules (files, programs, the local ports) load only on a computer, once, when the plugin starts; on a phone or tablet they are never loaded
- Timers, elements and tooltips go through Obsidian's own helpers, so they work in a popped-out window too
- "Quote the selected words" has no default hotkey any more; set one in Settings → Hotkeys
- A voice call needs the browser's audio worklet; where it cannot load, the call says so and hangs up instead of falling back to an outdated audio path
- Updated dependencies: no known advisories in what the plugin ships
- README "What it touches" names every program, file outside the vault, system fact and local port it uses on a computer
- Links in answers are underlined by a thin line in their own colour; nothing else looks different

## [2.0.1] - 2026-12-08

- **The Bots tab is in the left sidebar again**, as a tab beside ICOR Interface's navigation, where members keep their bots. A new vault gets it there with the navigation still in front, and a Bots tab you moved somewhere else stays where you put it. 2.0.0 opened it in the right sidebar and moved a left Bots tab to the right the first time you opened it; neither happens any more.

## [2.0.0] - 2026-12-08

The ICOR for Life 3.0 launch version, and the first under the new name: ICOR Holista AI is now **ICOR Agents**, with Holista still leading your bots. Your settings, keys, bots and conversations carry over untouched.

- **Keys for your bots**: API keys kept in Obsidian's keychain, each reaching only the bots you allow, and hidden wherever a chat shows output.
- **Files from `.work/`**: pictures, films, sounds and documents from a Workbench folder's hidden `.work/` show and open in the chat.
- **A security review**: keys stay in the keychain, a failed command's output is hidden too, files open only through the right app, and no bot writes the vault's hooks or servers.
- **Closing a running chat works again**: turning the plugin off or reloading it while Claude Code runs ends the process cleanly.
- **ICOR kit 1.14.0**: the folder's descriptions name ICOR Agents too.

## [1.0.2] - 2026-11-30

### Changed
- The light on the faces moves with them again, as before 0.45.2: the shine travels round the domed face, narrows as it turns and tilts with it. Tom found the fixed lamp of 0.45.2 stiff ("no longer organical at all anymore and it was better before").

## [1.0.1] - 2026-11-30

### Changed
- The README has a section on the ICOR for Life suite: what each plugin does, where to get it, and that they work best together.
- The description starts with what you do with it, as the Obsidian Community directory asks.
- An older Obsidian is only offered versions that can still be downloaded.

## [1.0.0] - 2026-11-30

The first public release under the PolyForm Shield License 1.0.0 (see `LICENSE`).

ICOR AI Chat is a chat panel in your vault. It works from your vault's own AGENTS.md, skills and schema, reads the note you have open and the notes you mention, runs on Claude Code, Codex or your own API key, and can file each conversation back as a note. Part of the ICOR for Life suite.

Versions before 1.0.0 were published under earlier licences and stay under them: the MIT License from 0.16.0, and the ICOR for Life Source-Available License (Code) v1.0 before that. Their history is not part of this repository.

### Thanks

Fixes and features contributed from outside before 1.0.0 are part of this release and keep their MIT notice in `NOTICE-mit.md`:

- Ian Slattery (@ipslatte): a fix (#2).
- Andrejs Gailis (@dzhejs): a fix (#4).
