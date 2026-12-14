# Changelog

All notable changes to ICOR AI Chat. Versions follow [Semantic Versioning](https://semver.org/).

## [2.4.1] - 2026-12-14

- See the current runtime, model and reasoning effort in one menu. Show details opens direct controls under the composer, even before usage is available.
- Inspect message context in a separate panel. Queued messages sit above the composer in chats and teams. Edit or cancel them without disturbing your draft.

## [2.4.0] - 2026-12-14

- Copy an image from a conversation with a right-click or long press.
- A Team can answer through its lead or let everyone speak. Stop interrupts the current round. Queued corrections can be edited or cancelled independently of the next draft.
- One request collects the work it handed out. Open the progress line for evidence. Retry a failed report without repeating the work. Decisions stay above the composer until accepted or dismissed.
- Message context shows the active selection and deferred material. Assigned skills load by path, recent memory survives shortening, and API-key chats keep the vault rules.
- Desktop chats can look up ICOR records, read a section of a live note and propose a linked capture through the suite. Each capture requires confirmation.
- Review folder compatibility checks conversation properties and stock guidance locally. An approved update makes a verified backup. The same command offers restoration.

## [2.3.1] - 2026-12-14

- **Stay where you read.** Scroll up in a chat to read something, and it stays there while answers stream in and other bots' messages, held follow-ups, a goal's next step or cards arrive. Before, every new turn pulled you to the bottom. At the bottom, the chat follows the newest words as before, also while a long history or an answer lays out.
- **A button back to the newest message.** Away from the bottom, a small button with a down arrow sits above the composer; a click glides to the newest message. When messages came in while you read, it says how many ("2 new"). Your own message always takes you down; so does scrolling back to the end yourself. 44 px on a phone.
- **"Keep going" on a thread's limit.** When two bots have exchanged 8 messages in one thread, the card now says so plainly ("Forge and Funnela have exchanged 8 messages in this thread. Keep going?") and its buttons are **Keep going** (sends the held message; the bots may exchange 8 more) and **Stop here** (holds the thread; the held message is not sent). "Let them go on" read like "let them go".

## [2.3.0] - 2026-12-11

- **Agent Projects and Agent Tasks.** A bot works as one bot on several Agent Projects (an area of work that lasts weeks), with Agent Tasks under them (one piece of work with an end). They replace the flat list of nested sessions: at most three levels, the main chat, a project, a task. A bot starts them itself (start_agent_project, start_agent_task) when a job needs its own focus, and tells you. A task gets its brief as work handed over and closes when it reports done; closed tasks fold into "Done and archived" and can be reopened.
- **The Bots list as a tree.** Under each bot, its projects, each with its tasks one step in, and a quiet glyph for what each is. New Agent Project, New Agent Task, New task in this project, Move to a project…, and "Sort sessions into projects and tasks…" for sessions from before, with a first guess for each.
- **Who talks to whom.** Between bots, main chat to main chat: only a main chat reaches into another bot's projects and tasks, and the main chats a message passes see it go by. Within a bot, a task talks to its project and the main chat; two tasks talk through their project. "parent" reaches the one above.
- **A project holds what its tasks share.** A version number before a tag, a test vault while measuring: a task holds it with the claim tool, one at a time, and lets go when it closes.
- **Agent Teams.** Groups are Agent Teams: the lead speaks for the team in its chat, and the team has projects and tasks of its own, each owned by one of its bots and reporting to the team's chat. Messages to the team are answered there by its lead.
- A project can name the Project of yours it serves; its conversation notes then link to it (`project`), and every project's and task's notes say what they are (`kind`).

## [2.2.2] - 2026-12-11

- **Code blocks you can read and copy.** Every code block in a chat (answers, bot-to-bot threads, cards) has a slim head row with its language and two buttons, always shown: wrap and copy. Text like an email draft wraps by default, code does not and scrolls inside its block; your choice is remembered on this computer. Copy takes the exact text. Blocks are no longer tall with an empty band at the bottom.

## [2.2.0] - 2026-12-11

- **Comments on a note become threads.** A comment you send from words in a note (Live Preview, source or Reading view) starts a thread. In the chat it went to, the comment and the bot's answer are one folded row ("Comment on Plan · Who reviews it? · answered") that opens to the words, the comment and the answer, with Go to the place, a reply field and Resolve. A reply continues the thread in the same chat.
- **The words stay marked on the note.** A quiet dotted underline, and a small mark in the margin with the number of messages. A click on it opens the thread beside it: the words, every message, a reply field, the chat it lives in, and Resolve. The marks move with your edits; a thread whose words were changed or deleted says so and can still be resolved.
- **Resolve** takes the mark off the note. The thread stays in its chat, folded and marked resolved, and can be reopened.
- **Comments in Context.** A Comments part for the note in front lists its open threads first, each with its first words and its state (waiting for the bot, answered, words changed); a click goes to the place and opens the thread. The command "Show the comments on this note" opens it.
- Nothing is written into your note: the threads are kept in the plugin's own comment-threads.json. Canvases and PDFs keep the comment box as before; "Add to chat" still adds a comment to the message without starting a thread.

## [2.1.7] - 2026-12-10

- **Reply where you read.** Quote and reply (the bar over selected words, a message's menu, and the command) now opens a small box right at the words: the quote and a field for your reply. Enter adds both to your message box and closes it; Shift+Enter is a new line, Escape closes without adding. The words stay lit while you write.
- **Quotes wait in the message box as compact rows.** Each shows the quote on one line, "With reply" when you wrote one, and ×. There is nothing to edit there, only to remove; hover a row to see the whole quote and reply. Stack as many as you like: one Enter in the message box sends them all, in order, with anything you write below them.
- A comment on a note added with "Add to chat" shows the same way, with its note's name and "With comment".

## [2.1.6] - 2026-12-09

- **One piece of news, one card.** When another bot passes on news you already have as an open card (a note or a result about the same thing), it joins that card ("Also passed on by Channela") instead of making a new one. In the same chat or thread a card joins when most of its words match; from another chat only when it names the same thing and is recent. A question never swallows news, and warnings stay cards of their own.
- A session with nothing finished on record no longer wears the green "done" mark in the Bots list; its mark is neutral.

## [2.1.5] - 2026-12-09

- **The quote bar goes the moment you click away.** It hides with the selection: a click outside it, an empty selection, or another window in front. A click that leaves the selection as it was (on a button, beside the text) no longer brings it back.
- **The quote bar no longer covers words.** It sits after the end of the selection when nothing follows on that line, else in the space beside the text, level with the selection; only in a narrow chat with no space beside the text does it go above the words.
- **Select while a bot is still writing.** Words you select in an answer that is still coming in stay selected, and the bar stays with them; the rest of the answer catches up as soon as you let go.
- **No flicker when you click into another window or tab.** The context chips under the message box, and the week's chart in Session, are drawn again only when they change.

## [2.1.4] - 2026-12-09

- **See what a session last got done.** In the Bots list and the session switcher, a working session's second line shows its last finished step in a few words ("Tests 1184/1184 passed", "Pushed fix/2.1.3", "Edited Planner.ts") instead of "Working", with a small breathing mark and the time since that step. A session with no new step for 15 minutes reads "no new step" with a dashed mark, so one that stopped moving is seen at once.
- **Each state looks different:** working (a breathing dot), waiting for you (a solid dot and what it needs), waiting on another session (a ring and its name), went quiet with a report owed (a dashed ring), done (a green dot and what it finished). The mark explains itself on hover; with reduced motion it stays still.
- A finished session shows what it finished, not who started it and when.

## [2.1.3] - 2026-12-09

- **A card says what it is.** Every card from the bots starts with one line: Question, Decision, Result, Warning or Note, with its icon explained on hover.
- **Answer a question on the card.** A question shows the answers the bot offered as buttons (Yes / No for a yes-or-no question) and a short reply field. Your answer goes to the bot that asked, as your own message in its chat, and the card closes. "Got it" stays for cards that only inform; a question can still be dismissed without an answer.
- **One question, one card.** When a second bot passes on a question that is already a card, it joins that card ("Also passed on by Channela") instead of making another; it hears your answer too.
- Every button on a card has a label or a tooltip.

## [2.1.2] - 2026-12-09

- **Quote and reply works on every bot text.** Since 2.1.0 a chat also shows bot-to-bot threads (what was asked, the answer, the report), cards for you and call recaps, but only plain answers could be quoted. Selecting words in any of them now raises Quote and reply.
- **The quote bar comes at once.** It shows on the next frame after you let go of the mouse, not after a wait. A selection made with the keyboard still waits until the keys rest.
- **Selecting no longer keeps every chat busy.** A drag fires dozens of selection events; each open chat re-read its context on every one. Now it reads it once the selection rests.

## [2.1.1] - 2026-12-09

- **An answer is only ever the other bot's own words.** When a session's turn ended without words for a message from another bot (an empty turn, or one that only answered something that came in with it, such as a background job's notice), 2.1.0 sent back a made-up "Done.". Now the message goes once more as a turn of its own; if there is still no answer, nothing is made up: handed-over work stays open and is followed up when that session stays quiet, and a question is marked unanswered, with a card for you.
- **A completion report names its evidence.** A report that closes handed-over work (done) must say what was done, something to check it by (a link, a note or file, a version, a commit, a pull request, test results) and what is still open, or that nothing is. A bare "Done." is refused with the reason, and the work stays open. The bots' instructions say so.

## [2.1.0] - 2026-12-09

- **Bots talk to each other without blocking anyone.** A message from one bot or session to another (message_bot) now goes off at once: the sender carries on, and the answer arrives later in its chat as a folded side thread that starts a turn there, or waits its turn. Nothing goes back by itself after an answer, so two bots never answer each other forever.
- **Your messages always come first.** While a session answers another bot, what you type shows at once at the end of the chat ("Next") and goes before any bot message waiting for that session.
- **What concerns you is a card in your chat.** A question only you can answer, a blocker, a change to anything live, a finished result, a message that did not arrive: each shows as a card in the chat where the exchange began, with Open the exchange and Got it. Cards stay until you settle them, also after a restart. The routine back and forth stays folded.
- **Handed-over work is reported back.** Work handed over (handover) stays open after the first answer, and the session it went to is reminded of it with every message until it sends one completion report (done). The report starts a turn in the session that handed it over and shows as a Finished card.
- **A limit on back and forth.** A thread between bots carries 8 messages, then you're asked: Let them go on, or Stop here.
- **Promises are tracked.** When a bot says it will do or report something later, it records the promise (track_promise), and keeps it with its report. A session that owes something and goes quiet for 15 minutes gets a reminder; if it stays quiet, you get a "went quiet" card. After a reload, every session that owes something carries on by itself, and a message the reload cut off is sent again.
- **Long jobs are flagged.** A background test, build or render that runs well past its expected time shows as a card in its chat, so a hung job is seen.
- **The sessions board** (command "Open the sessions board"): every session of every bot, the most pressing first: waiting for you, went quiet, working, waiting on another session, owes a report, done; when it last did anything, and the promise it should keep next.
- Bots start a focused nested session on their own when a job needs one, and say so.

## [2.0.10] - 2026-12-09

- **Open artifact opens the page inside Obsidian.** A web page (`.html`) opens in its own tab through ICOR Interface, and a Markdown dashboard (`.md`) opens as the note. If the page is already open in a tab, in any window, that tab comes to the front instead of a second one.
- **Your browser only when Obsidian can't show the page.** With ICOR Interface off (or its "Open HTML files in Obsidian" off), the page opens in your browser and a notice says: "Opened in your browser: turn on ICOR Interface to open pages inside Obsidian."
- **An artifact without an entry still opens.** It looks for `<note name>.html` beside the note, then `index.html` (artifacts made before today), then shows the note itself when it has something written in it.
- **Bots open pages the same way.** When a bot opens an `.html` file with open_note, it opens in Obsidian through ICOR Interface; with Interface off it goes to your browser with the same notice, and no empty tab is left behind.
- The entry is still checked first: it must be a page or a note in the artifact's own folder, and only a web page ever goes to the browser.

## [2.0.9] - 2026-12-09

- **Quote and reply, one way, and they stack.** "Quote and reply" (in a message's menu, on the bar over selected words, and the command) adds the words to your message box as a row with its own reply field open. Write what you say to that quote, quote the next one, and so on; the box below stays for a general message. Send sends it all in one message, each quote followed by your reply, in order, then the general message, and the chat shows it the same way. Reply no longer sends at once.
- **Each quote is a row**: the quoted words on one line, "With reply" once you said something to it, and ×. Click a row to open or close its reply field; Enter there sends the whole message, Shift+Enter is a new line, Escape closes the field. Every row and its × are reachable with Tab.
- **Your unsent message goes with its session**: switch the bot's tab to another session and back, and the words and quote rows are still there.
- **Comment on what you have open.** Select words in a note (Live Preview, source or Reading view) or in a PDF, or cards on a canvas, and a small Comment button appears beside them (on a canvas, in its own selection bar and its right-click menu). There is also the command "Comment on the selection" and Comment in the editor's right-click menu. The box shows what you selected, a field for your comment, and "To:" with the chat it goes to: the chat you used last, wherever its tab is, else your lead bot. The list shows the chats open now first; your choice is kept for that file.
- **The bot gets the place, not just the words**: the file as a link, the heading and lines in a note, the card ids and titles on a canvas, the page in a PDF, then your selection as a quote and your comment, so it can find and change the right place. Sent while the bot is answering, the comment waits its turn like a typed message.
- **Send, or Add to chat**: Send goes now; Add to chat puts the comment into that chat's message as a quote row with your comment as its reply, so you can gather several before sending. Afterwards the selection is lit faintly for a moment, and a notice says where it went, with a link to the chat. Nothing is written into your note.
- **You can drag the call island anywhere.** It stays on top of every app and desktop, also when Obsidian is minimized, and the next call opens where you left it. Double-click it to put it back at the top centre.
- **Voice, speed and the live transcript from the island.** The transcript button opens the call's words under the island as they are spoken. The voice button lists your ElevenLabs voices with a speed control; a change is saved to the bot's voice and the call switches to it at once, without a new call.
- **/goal works as in Claude Code, and the goal now drives the session.** Type `/goal` and what should be done: the goal is set (or replaces the one before) and the bot starts on it at once. After each answer the plugin checks whether the goal is reached; if not, it tells the bot "Keep going toward the goal" by itself, shown as a quiet line in the chat, until the goal is reached.
- **`/goal clear` clears the goal at once** (also `/goal stop` and `/goal off`); there is no need to ask the bot any more. `/goal` alone shows the goal and where it stands, or the last goal reached when there is none.
- **The bot says where the goal stands** in a last line of its answer, which the plugin reads and leaves out of what you see: "Goal reached: …" or "Goal not reached yet: …". An answer without that line counts as not reached.
- **It keeps going on its own, within limits**: at most 10 automatic continues per goal, then it pauses and says so. It waits while the bot needs you (a permission or a question), lets a message you sent go first, and pauses on an error. Stop or Esc pauses the goal; Resume (or your next message) carries on.
- **When the goal is reached**, the bar shows "Reached" and why for a moment, a "Goal reached" line appears in the chat and in the conversation note, and the goal clears itself. `/goal` alone then shows it as the last goal reached.
- **The gold goal bar shows its state**: Working (with "n of 10" once it continues on its own), Paused (with why and Resume) or Reached, with a pencil to edit the goal and × to clear it. Click the goal to read it in full. The `/` menu offers `/goal` and `/goal clear` with what they do.
- The browser checks in the test suite use only a test browser (Chrome for Testing or Chromium), never your own Google Chrome, close every browser they start even when a check times out, and each check has a time limit.
- **Bots lay out canvases cleanly.** A text card a bot adds or changes is sized to its text as Obsidian draws it, so it no longer runs over the row below; the bot is told each card's size. When the canvas is behind another tab, so Obsidian has not drawn the card, its height is estimated generously from its headings, lines and list items.
- **Bots place cards where they belong**: beside, below, left of or above a card, a set gap apart, aligned to its edge or centre, instead of stacking them in one column in the middle of the view. They can lay cards out in a grid (columns with equal gaps, each row centred) and line up cards' edges or centres.
- **Bots can clear a card's colour**, and choose which sides of two cards a line joins; left to themselves, lines run right to left between neighbours and bottom to top between rows.
- **After each change a bot is told what looks wrong**: cards that overlap and lines that run through a card, by their titles, so it can fix them before you see them.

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
