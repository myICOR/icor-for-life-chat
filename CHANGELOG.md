# Changelog

Notable changes per release. Older releases are described in their commit
messages (`git log --grep='^0\.'`) and on the GitHub releases page.

## 0.45.1

One tab per bot (Tom, 2026-11-30: "if I leave obsidian and come back and open a bot, it can happen that several tabs of the same chats are opened").

- **Opening a bot finds its tab even when Obsidian has not loaded it yet.** Obsidian restores tabs in the background without loading them, and opening a bot missed those, so each click made another tab of the same chat. The same for a mention sent to a bot and for its Stop.
- **Two quick clicks open one tab**, not two.
- **Extra tabs from before close on their own** when Obsidian starts: one tab per bot stays (the one with a reply running, else the one in front). A tab with a reply running is never closed.

## 0.45.0

Bots on Codex can do what bots on Claude Code do (Tom, 2026-11-30: "Yes, do it", to bringing Codex up to Claude Code's level for bots).

- **Its role, memory and skills as real instructions.** A bot on Codex gets them as Codex's developer instructions, no longer pasted in front of your first message.
- **The Obsidian tools on Codex.** Seeing what is in front, opening and showing notes, working on a canvas, and for the lead `ask_bot`; any bot can also ask for a connector's key with the box. The same tools as on Claude Code, served to Codex on this computer only, at a private address no web page can reach. They run without asking, as on Claude Code.
- **Connectors added in AI Chat on Codex**, with their keys from Obsidian's keychain, for that chat only; Codex's own connectors stay as they are. A connector's tool call asks you on the usual card (Deny, Allow once, Always allow). The Connectors section shows the Codex chip on them.
- **Journal, call recaps and drafted roles on Codex.** The runs without tools now work there too, in a throwaway read-only thread.
- A connector added from a Codex chat is saved and comes with the next chat (Claude Code takes it into the running one).

## 0.44.0

Choose where a web link opens, and open an artifact's page (Tom, 2026-11-30: "add settings to let the user choose internal or external browser and to see if a chrome extension is available").

- **Browser for web pages**, in the settings under Conversations: where a web link in a chat reply opens. Your system browser (the default), Obsidian's Web viewer, or Chrome. Before this, a link went wherever Obsidian sent it. Only http and https links; anything else is left to Obsidian.
- **What was found**, in a line under it: whether the Web viewer is on, and whether the helper for the Chrome extension is installed. "Installed" means the helper's file is in Chrome's usual folder; it does not show that the extension is added to Chrome or signed in. On a Mac and on Linux the folder is checked; on Windows and for other browsers it says not checked. A choice that cannot open the link (the Web viewer is off, no helper) falls back to your system browser and says so.
- **Open artifact**, a new command: with an artifact note (a note of type `artifact`) in front, it opens the page named in the note's `entry`, `index.html` by default, in your system browser. The page has to be an HTML file inside the note's own folder. The Web viewer cannot show it: its address bar turns a `file://` address into a web search.

## 0.43.0

Connectors you can recognise, and the engine they come through (Tom, 2026-11-30: "pull the tool logos to make it visually more representative and also through what LLM it was connected").

- **Logos.** Each connector in the Connectors section, and in the key box in the chat, shows its service's own icon. It is fetched once from the service's own website (never through a third-party icon service) and kept in the plugin's folder; a connector whose service is not known shows a plain plug, never a guessed site.
- **Which engine.** Each row says which engine brings it to your bots: Claude Code (your own, those from your Claude account, and the ones added here) or Codex (from its own setup). A bot uses the connectors of the engine it runs on; a bot on your own key has only the vault.
- **Where it comes from**, now naming your Claude account for the ones you connected there, with their plain names (Notion, Slack, Granola).

## 0.42.0

Connectors for every bot, and a safe way to add one (Tom, 2026-11-30: "all bots should have access to all connectors, but their skills and purpose will tell them what they should use. and we need a settings page to see all the available connectors and to easily add new connectors ... a box appears where I can simply and safely paste my API key ... without ever seeing it").

- **Every bot has every connector.** Bots on Claude Code already got every connector your Claude Code has (your own settings, the vault's `.mcp.json`, your Claude account). Connectors added in AI Chat now join them for every bot. A bot's role and skills decide what it uses; its tools still ask first as its mode says.
- **A key box in the chat.** When you ask a bot to connect a service that needs a key, it asks with a box in the chat: you paste the key there, it goes straight into Obsidian's keychain (Settings, General, Keychain), and the connector works in that chat at once and in every chat after. The bot only hears whether it worked; the key is never in the conversation, a note, a log or the plugin's files.
- **A Connectors section in the settings**: every connector your bots have, as your last chat started, with whether it is connected, failed or needs signing in, and where it comes from; the ones added in AI Chat, with whether their key is kept, a way to replace the key and a way to remove them (the key goes with it); and Add a connector, with the key in a password field.
- Connector addresses must be https (or on this computer); a connector that needs a key and has none is left out rather than started without it.

## 0.41.0

A new bot from one sentence, a clear Claude Code check, and a request to another bot you can follow and stop (Tom: "build the missing features").

- **Describe it, draft its role.** New bot (the + in the Bots tab) now offers two ways: describe the bot in a sentence and let it draft its role, which you read and change before you create it; or let your lead ask you in its chat, as before. The draft is written to the bot ("You ..."), short, asks before anything that sends, deletes, publishes or pays, and invents nothing about you. The face is picked from the role.
- **Is Claude Code here?** The New bot dialog says plainly whether Claude Code is found (and its version). When it is not, the Bots tab says so at the top, with How to install.
- **A request to another bot shows where it is.** The card in the lead's chat shows Waiting, Working, Needs you, then Answered, Stopped or Failed, and has a Stop that ends the other bot's turn in its own chat; what it wrote so far stays there.
- A new bot's role starts right after its properties, with no blank line first.

## 0.40.0

Each bot says what it may do and when it calls you (Tom: "build the missing features").

- **What it may do**, on each bot's page: Ask first, Edit on its own, Plan only, or Full access. Its chats start in that mode; a bot without one starts as the settings say. A researcher can stay read-only while a note-keeper edits without asking. Stored as `permission` on the bot's note.
- **Notify me**, on each bot's page: Always, Only when it needs me (the default) or Never. While Obsidian is in the background, a system notice says when the bot needs your OK or has a question, and with Always also when it answered. Secrets in the text are masked; a click brings Obsidian and the chat to the front. Stored as `notify` on the bot's note.
- The bot type in the schema gains the two fields and their values.

## 0.39.0

The composer gets the same look as the rest of the chat (Tom, 2026-11-30: "the composer box needs to get the same treatment").

- **The composer is a card like the messages above it**: the same surface and corner, and a quiet edge that still lights up while you type in it.
- **Its pickers are soft chips** (engine, mode, model, effort): a light fill and no ring, so the row reads as quiet choices, not a row of boxes. They keep a fill and still agree with each other in size and shape.
- **Bots show your files in the chat.** A bot now knows it can show an image, a PDF, a video, a recording, a canvas or a note from the vault inside its answer with an embed. (Embeds from the vault already rendered; images from the web stay links, so nothing is fetched without a click.)

## 0.38.0

What your bots used (Tom: "build the missing features").

- **Usage, kept.** Every finished turn adds one line to `usage.jsonl` in the plugin's own folder: the day, the bot, the engine, the model, the tokens in and out, and the cache reads. Nothing goes into your notes or the schema.
- **Cost only where it is real.** A dollar figure is kept only for a billed turn whose engine reported one (an API key, or your own key). A turn on your subscription shows its tokens and says it cost nothing extra; where the sign-in is not known, it says no cost was reported. Never a guessed number.
- **A Usage section on each bot's page**: the last seven days as small bars, today last, and the week's totals in words.
- **One overview of all bots**: the bar-chart button in the Bots tab, or the command Show usage this week. The week by day, then one line per bot. Cache reads are shown apart, because counted in they would swell the totals many times over.

## 0.37.0

Who needs you, what you have not read, and faces that look at you (Tom, 2026-11-30: "build the missing features"; "look at the mouse position if the user gets close to the bot face(s)").

- **Needs you, on top.** A bot that waits on you (a question, an OK) moves into a Needs you group at the top of the Bots tab, with a count, and goes back to its place when you have answered. The lead stays in its own card.
- **A count on the robot.** The AI chat icon in the ribbon shows how many bots need you, so it shows from anywhere in Obsidian ("1 needs you" when you hover it).
- **Unread that lasts.** Each bot shows how many replies you have not seen, as a number, and the count survives a restart of Obsidian. A reply the lead asked for through `ask_bot`, or one said in a call, does not count: it was not for you to read.
- **A "New" line.** A chat with replies you have not seen opens with a New line just above the first of them; it stays while you read and goes when you write.
- **Faces look at you.** When the pointer comes near a face at ease, it turns to look at it, and goes back to its own glances when the pointer leaves or rests. The big faces in an empty chat and on a bot's page now move too, so they can.

## 0.36.0

Calls you can follow and keep (Tom, 2026-11-30: "during a call I'd like to see the ongoing live transcript between me and the bot", "a summary currently doesn't get created and added to the conversation feed", and "what if we would add the notch overlay? especially if in a call?").

- **A live transcript in the call.** Under the call bar, both sides of the call line by line as it is spoken: the words still being spoken show lighter with a small pulsing dot until the line lands, and a line the voice was cut off in is corrected in place. It follows the newest words unless you scroll up to read, and folds away with one click.
- **Fixed: a call now gets its recap.** When a call ends, the bot writes a short recap in its own words (what you covered, what you decided, what is still open and who holds it), from the call's words and what its chat actually did during the call, never inventing anything. The recap lands in the chat as a call card with the transcript folded under it, and in that day's conversation note with the transcript in a folded quote. Your next message to the bot takes the recap along, so the bot knows what the call was about, and the card stays in its place when the chat is reopened.
- **The call at the top of the screen.** During a call on the desktop, a small black island sits at the top centre of the screen, round the notch on a Mac: the bot's face (with a ring while it speaks), what the call is doing and for how long, the words being spoken, mute and hang up. It stays above every app and every desktop, so you can follow and end a call while Obsidian is behind other windows. It is a window of Obsidian's own; no extra app. Setting: Call at the top of the screen (on).
- The voice agent in your ElevenLabs account is updated on the next call so it sends the words as they are spoken.

## 0.35.0

Twenty work shapes and faces that float (Tom, 2026-11-30: "with the combination of shadows we can make it even more bobbly? also add 20 more shapes that represent different work areas like the speech buble does").

- **Twenty shapes for work areas**, each readable at a glance like the chat bubble: mail (inbox, email), day (planning), coin (finance), care (health), home, case (business, clients), idea, loupe (research), pen (writing), camera (photos, video), cup (goals, wins), cog (tech, automation), cap (learning), tree (nature, garden), weight (fitness), balloon (travel), price (shopping, sales), guard (security, legal), chart (data, reports) and laptop (code). A few carry a faint inner line that turns with the face: an envelope's flap, a calendar's header, a coin's rim, a camera's lens.
- **Roles pick them.** A new bot's role suggests the shape for its work (an inbox bot gets mail, a planner gets day), and the lead's role names them. Bots that wore an old picture (calendar, magnifier, piggy bank, house) now wear the matching work shape. A bot with no shape of its own keeps the one its name picked.
- **Faces float.** At ease, a face drifts up and down on its own beat and squashes a little at the bottom like something soft. Its shadow widens and darkens as it comes down and draws in and pales as it rises. A second small glint sits beside the shine, as on a bubble.
- **Fixed:** in 0.33.0 and 0.34.0, a paper-coloured filled face on a light theme was meant to keep a faint edge but did not, because a stray selector ran into a comment. A test now catches that.

## 0.34.0

Faces with depth (Tom, 2026-11-30, choosing from mock-ups: lit from above and a shadow; cheeks were tried and dropped as "too childish").

- **Light on filled faces**: soft light from the top left, shade at the bottom right and a small shine. Both sit on the face's dome and travel round with it as it turns toward where it looks, and the shine narrows as the turn foreshortens it (Tom: "it should properly move based on the 3D shape of the face moving"). It is clipped to the face's own line, so it follows every morph too.
- **A shadow under each face**, so it sits on the page (softer on a light theme).
- **Each is its own setting** (Light on filled faces, Shadow under faces), both on by default, with Filled or Outline. The faces on the chat tabs stay plain: at tab size the extras would only blur them.

## 0.33.0

Filled or outline faces (Tom, 2026-11-30: "could we get the option to switch from filled to outline versions?").

- **Bot faces: Filled or Outline**, a new setting under the chat settings. Filled is how faces look today: a shape in the bot's colour with dark eyes. Outline draws each bot as a line in its colour with its eyes in the same colour. It switches everywhere at once: the Bots tab, the chats, the voice cards and the faces on the chat tabs.
- **A paper-coloured bot stays visible on a light theme**: filled, it keeps a faint edge; as an outline, it draws in the text colour.

## 0.32.0

The bots' faces become ICOR's own (Tom, 2026-11-30, on whether the faces sat too close to another product's: "redesign it according to your recommendations").

- **Shapes made of ICOR's circles.** Every bot shape is now drawn from the circles of the ICOR Venn that Holista wears. There are fourteen: dot, lens (where two circles meet), duo, stack, trio, venn, five, six, row, arc, bloom, blot (an ink blot), stroke (a marker stroke) and chat. Holista keeps her four-leaf clover.
- **Nothing to redo.** A bot that wore a shape from 0.27 to 0.31 (blob, pebble, squircle, pill, tablet, wedge, hexagon, gem, cloud, flower, trefoil, peanut, puff, teardrop, bean, ghost) or an older picture now wears the nearest circle shape, without its note changing. Roles suggest the new shapes, and the lead's role names them.
- **Eyes are ellipses**, upright and about twice as tall as wide (Tom's "vertical elipses"), no longer capsules.
- **Our own motion.** A blink closes in 90 ms, rests, lifts a hair past open over 160 ms and settles. Blinks come every 3 to 7.5 seconds, now and then twice. Glances hold 1.5 to 4.4 seconds and land on a softer spring.

## 0.31.2

- **Licence:** from this version on, PolyForm Shield 1.0.0, held by Paperless Movement, S.L. (source available: use it for anything, change it for your own use, no competing product or service). Earlier versions stay under the MIT License.
- Changes contributed from outside before this version keep their MIT notice in NOTICE-mit.md.

## 0.31.1

- **The lead a vault starts with is Holista** (Tom, 2026-11-30: "in the demo vault it's still called Larry instead of Holista. update it so it's the latest defaults for the plugins"). In a vault without a lead, the Bots tab offers "Meet Holista, your lead" and makes her with the four-leaf clover face (and the marker colour, as every lead without one of its own). A vault's existing lead is left as it is: a lead is renamed on its page, never switched. Her role now names soft shapes that exist (pebble, bean, chat, teardrop, cloud) as face examples, not the old pictures. Comments and examples say Holista.

## 0.31.0

INKLINER step 5: AI Chat on the INKLINE plugin kit (Tom approved the INKLINER plan's step 5; audit in 08 Workbench/2026-11-30 INKLINER Obsidian audit). A visual move only: every feature works as before.

- **The kit, bundled.** `vendor/ik-kit.css` (INKLINE 2.1.2) opens `styles.css`, copied as is. Send and the bot page's "Talk to" are the kit's marker button. Send shows its ↵ key. Stop and every icon button are the kit's icon button. The runtime, mode, model and effort pickers are kit small buttons. Context chips, agent chips and tags are kit chips.
- **One marker per view.** The marker is Send in the chat and "Talk to" on a bot's page, and nothing else. The caret, link and pin icons, underlines, the settings index, a question's check and the thinking line are text or quiet ink. A focused composer gets a strong neutral edge. Selected shapes and voices are a fill, not an orange border. A bot at work, its trail and a finished tab's dot are the AI's teal; a bot that needs you is amber. The keyboard ring is the one exception (1.5px; on paper the deeper marker so it reads).
- **Type on the scale.** No mono labels and no uppercase: chips, meta, kickers and readouts are 12px body type in sentence case, with tabular figures. Text is 13.5, reading 15 and titles 22, and the display and hand faces are gone from the view. Mono is kept for code only (tool targets and output).
- **Tokens.** Every `--aic-*` colour is an alias of an INKLINER `--ik-*` token with an Obsidian fallback. The plugin's own palette and room split are gone, and no raw hex is left (one named constant, the ink of a bot's eyes).
- **Settings and the bot page in the kit's voice.** Section heads are sentence case. Obsidian's own setting buttons (Replace with an image, Show shapes, the settings actions) are drawn as the kit's small button, so they read on paper too. Colour swatches are round under the theme's squircle corners.
- **Mode tone as a dot.** Auto-accept shows an amber dot, Bypass a red dot and ring, and Plan a quiet fill, not coloured washes.
- **A new test, `test/kit.test.mjs`.** It checks the bundled kit is the vendored copy, no raw hex, sizes on the scale, no mono labels, one marker button per view, and the marker nowhere else. The four-room style test now measures the new rules. The status strip measures fractional widths, so the proportional face never drops its figures.
- **Known:** the lead bot is still filled in the marker (Tom, 0.28.3), and the colour picker offers the marker as a swatch. A bot's face is the bot's colour, not UI chrome.

## 0.30.2

- **The sign-in is an icon, not a line** (Tom, 2026-11-30: "it's not disappearing and looks like the interface is broken"). "Signed in through Claude Code. Send a message to see…" no longer sits above every chat. A key icon in the chat's header carries a dot in INKLINE's status colours. Green is your subscription. Amber is an API key, billed per use. Grey is not known until the first message. Red means Claude Code is not set up. Blue is the own-key engine. Hover for the words, or click for them in a small card; Escape or a click elsewhere closes it. The dot changes as soon as the first message tells which sign-in answers.

## 0.30.1

- **The composer fits a narrow pane** (Tom, 2026-11-30: "if width is too small the UI should adapt the tighter space dynamically"). The runtime, mode, model and effort pickers overlapped and cut their words in half when the chat was narrow. Now they adapt in steps. A label that does not fit ends in "…" inside its pill. Below about 440px each picker says its short name ("Claude", "Opus", "Default", "Med"). Then the pickers wrap onto a second line. Below about 300px they take the whole width, with + and Send on the line under them. Nothing overlaps or scrolls at any width.

## 0.30.0

- **The lead asks the other bots in their own chats** (Tom, 2026-11-30: "could the main session Holista have the other bot sessions as nested sessions? ... or at least Holista could send requests to the nested sessions related to my requests"). The lead bot has a new Obsidian tool, `ask_bot`. When a request is in another bot's field, it sends a request into that bot's own chat, which opens in the background if it is not open. The bot works on it with its own memory, skills, journal and tools, and its answer comes back to the lead. You see the request and the answer as a card in the lead's chat, the exchange in the other bot's chat, and a line in both conversation notes. A bot still busy after four minutes finishes in its own chat, and the card fills in when it does. Only the lead can ask, so bots never ask each other in circles. The quick helpers (subagents) stay for small pieces that need none of that.

## 0.29.1

- **The journal is written.** The chats reach Claude Code through a wrapper that loads it only when needed, and that wrapper did not pass on the look back, so no bot could write its journal. It does now; a test guards it.

## 0.29.0

A journal and a field of work for every bot (Tom, 2026-11-30: "does each bot has it's own journal too? so they pro actively note down insights from within their area of expertise" ... "after each conversation", and "those bots should also have a assigned set of skills from within the vault front loaded").

- **Each bot keeps a journal.** Ten minutes after a conversation goes quiet, or when its tab closes, the bot looks back at what was said since it last did. It writes what is worth keeping from its own area of work (something it noticed, a pattern, a risk, an idea, a follow-up) into `09 AI/Bots/<Name>/Journal/YYYY-MM-DD <Name> journal.md`. Each entry is linked to the conversation it came from. It writes nothing when nothing is worth keeping, and never repeats its recent entries. The look back is one turn without tools on the same Claude Code as the chat, and a notice says when it wrote. It needs Claude Code; a bot on Codex or an own key keeps no journal yet.
- **"What it noticed"** on a bot's page lists its newest entries; each opens its day.
- **Its skills, loaded in full.** On a bot's page, tick the vault skills that are its field of work (its `skills` property). Their full text travels with its instructions, so it acts on them at once when you ask for something in its field. It can still use every other skill by name. A change applies the next time its chat opens.
- A renamed bot's journal notes take its new name.
- The schema has a new type, `bot-journal`.

## 0.28.3

- **The lead bot is the four-leaf clover** (Tom: "the default shape for our main bot Holista should be the four leaf glover version"). A lead without a shape of its own, or with the old crown, wears the clover, filled and turning like every face. A new lead starts with it, and the lead's shape picker offers it.
- **The lead bot wears the marker** (Tom, 2026-11-30: "make default orchestrator bot INKLINE accent color"). Without a colour of its own, the lead bot is INKLINE's accent, #FF5A2D, on its face and its tab. Its page says so, and the marker is also a swatch. No other bot gets it by name. On a marker face, the work trail and the needs-you ring are paper so they still show.

## 0.28.2

- **The colour swatches show their colours.** Obsidian's own button style painted them grey and square; they are round, in their colours, six to a row, and the chosen one is ringed.
- **Sleeping bot tabs show their face and name too.** A chat tab Obsidian has not loaded yet showed a ghost and "icor-chat-view". Once the bots are read, each such tab gets its bot's face and name (a plain chat its own icon and "AI chat"), without loading the chat.

## 0.28.1

- **A bot's tab keeps its face after a restart.** Obsidian draws a tab it has not loaded yet from the icon it saved, before the plugin has read any bot, so those tabs showed a ghost. Every bot's face icon is now kept in the vault's local storage and registered first thing at load, and every bot's icon is ready as soon as the bots are read.

## 0.28.0

Colour and a turning head (Tom, 2026-11-30: "let me also pick colors and switch from outline to filled color, which would need different eye color, like black. And also make the move in 3D in the directions the eyes are looking", and "the small icon for the tab with the bot chat shows a static version of the bot shape and color").

- **Filled faces.** A bot is its shape filled in its colour, with ink eyes (INKLINE's ink with a touch of the colour). A marker ring shows only when it needs you.
- **Pick a colour** on a bot's page from twelve swatches (orange, red, pink, purple, blue, sky, teal, green, yellow, brown, slate, paper) or any colour. It is the bot note's new `color` property. Without one, the name picks a colour. Holista is paper.
- **A head that turns in 3D.** In the Bots sidebar the whole face turns toward where it looks: the shape is a gently domed plate seen in perspective, so the side turning away shortens and the front slides round. The eyes ride on it, and the face rolls a little. Still faces rest in a pose of their own.
- **The bot's face on its tab.** A bot's chat tab shows its still face in its colour instead of the robot icon, so you tell bots apart at a glance. A bot with a picture keeps the plain icon.
- The thought cloud and the work trail are finer, to sit with the bolder faces.

## 0.27.0

Shapes (Tom, 2026-11-30, on a four-lobed Holista from the INKLINE work: "I like better than the venn diagram version. for all the others, I'd like similar shapes").

- **Holista is four round lobes** with soft notches between them, a bold outline and two capsule eyes, replacing the Venn knot.
- **Every bot wears a soft shape** from one family: blob, pebble, squircle, pill, tablet, wedge, hexagon, gem, cloud, flower, trefoil, peanut, puff, teardrop, bean, ghost and chat. The shape picker on a bot's page shows these. A bot with no shape set gets one picked by its name, as the page says.
- **Old picture shapes carry over.** A bot that wore a crown, a megaphone or another picture before wears the soft shape nearest to it (a megaphone becomes chat), without its note being changed. New bots get a soft shape suggested from their role. The pictures stay only for the moment a working face turns into what it works on.
- **A bolder line**, about 6.5% of the face as in the Holista picture, and eyes a little wider.

## 0.26.0

Eyes (Tom, 2026-11-30: "vertical elipses … optimize our bots to have better look too"): simple shapes, expressive eyes, motion that says what the bot is doing.

- **Upright capsule eyes for every bot**, Holista included: about two and a half times as tall as wide, with round ends and no pupils, and more space between them. A bot that chose `dot`, `wide`, `small` or `square` eyes keeps them.
- **Glances instead of drifting.** In the Bots sidebar an idle face looks somewhere, holds it for a moment and looks again, often back to the middle. Each glance lands on a spring with a small overshoot, so it reads as a look rather than a slide.
- **A head that turns.** Both eyes slide across the face together and lean into the look. The eye on the side the face turns to narrows and moves less, as if it went round the head. Working, a face follows the marker the same way. Thinking, it looks up toward its thought cloud.
- **Blinks** come at uneven moments: shut fast, a beat closed, a small rebound past open, and now and then twice. Still faces (details page, chat, call bar, mentions) show the same capsules without moving.

## 0.25.1

- **Eyes without pupils** (Tom, 2026-11-29: "dont add pupils (black dots) into the eyes"). The glint added in 0.25.0 is gone: drawn in the page colour, it read as a black pupil on a dark theme. The eyes keep their depth by narrowing as they turn.

## 0.25.0

Faces (Tom, 2026-11-29: "the animated image of the bot should only show in the left sidebar … in other places just a static icon styled version … increase eye size and make them elliptic rather than dots with a 3D movement animation").

- **Alive in the sidebar, an icon everywhere else.** Only the Bots sidebar moves a face. The details page, the chat header, the call bar, a mention card and the voice cards show the bot as a still icon: its line and eyes, nothing moving or morphing.
- **Larger oval eyes** for every bot that has not chosen its own: about 1.6 times the old size, oval instead of round dots, with room between them on every shape.
- **Depth without WebGL.** In the sidebar the eyes wander slowly even at rest, each face on its own beat; an eye turned aside narrows as a sphere would, a glint lags behind it, and now and then they blink. SVG transforms in the one animation loop the faces already share, so no three.js (about 600 KB and a WebGL context per face).
- **Holista's face** is the four-lobed ICOR Venn (the `holista` shape, as in the lessons and films); pick it for any bot on its page.
- With a canvas in front, each message also says how many cards the board has, so a bot never guesses "the only card".

## 0.24.0

A bot that sees the board and works on it with you (Holista's own request after a brainstorm call, 08 Workbench/2026-11-29 AI Chat Bots/request-canvas-awareness.md: "Tom asked me which card he had selected on a canvas, and I could not tell him").

- **The canvas, seen.** With a canvas in front, `on_screen` and every message say which cards are selected (id, what each says or points to, where), what is in view and how big the board is. Messages used to carry the last note's selection instead, even with a board in front.
- **The canvas, worked on.** `canvas_edit` adds text, note and link cards beside the selection (or in view), changes their text and colour, moves, connects with labels, groups, removes, selects and zooms, all through the open board: each change appears at once, is one step on the board's undo, and saves like a change by hand. It follows the chat's permission mode, like Claude Code's own edits.
- **Where you are in a note.** Without a selection, messages and `on_screen` say the cursor's line and the headings it is under; `on_screen` also says when a note has edits not saved yet, and `read_open` reads the note as it is on screen.
- **Showing, not just opening.** `show` scrolls to a heading or line and can select it (a heading selects its section), opens beside the current note, or selects cards on a board and brings them into view. `close_tab` closes a tab and leaves the file alone.
- **What Obsidian knows.** `links` (backlinks, links, unresolved links, aliases, tags, headings, from Obsidian's own index), `plugins` (what is on, with versions), `commands` and `run_command` (the command palette; running asks first), `notify` (a notice in Obsidian), and for other views (a PDF's page and selection, the Planner, the Journal, Bases, dashboards) whatever they say they show.
- **The voice keeps no misheard names:** it no longer greets the person by a name speech recognition made up.

## 0.23.1

Found in the first calls with the renamed lead (Tom, 2026-11-29).

- **The voice reads words, not markup:** `[[links]]` are read as their names and list dashes are left out. A bot's answer used to reach the voice as "from [[Autohaus …]] - The PDF …".
- **Opening a note in a call is quick:** the Obsidian tools load with the session. The first `open_note` used to wait about 20 seconds while Claude Code searched for the tool.
- **A rename reaches every conversation of the bot:** a note whose `bot` names it but resolved to another note of the same name (a vault with an older `Larry.md`) is renamed and relinked too, and the bot's speaker lines follow.

## 0.23.0

Bots that see Obsidian, bots you can rename, and calls that tell the truth (Tom, 2026-11-29, after a call: "the bot doesn't see what actually is going on inside Obsidian in real time and it seems it doesn't have the right tools"; "rename Larry to Holista and give it a woman's voice").

- **Every message failed with `spawn ENOEXEC`** when a broken npm install of Claude Code came first on PATH: a text file named `claude` that only says "claude native binary not installed". Detection now passes over a file that cannot run (it reads the first bytes: a Mach-O or ELF program, a Windows program, or a `#!` script) and finds the working install, for Claude Code and Codex alike. A path set in settings that cannot run says so.
- **A bot sees and acts in Obsidian.** Two tools the plugin runs inside Obsidian, allowed without asking so they work in a call: `on_screen` (the note in front, the open tabs, the selected text) and `open_note` (puts a note or file in front of the person, in its tab or a new one, never over the chat). Every chat gets them; a bot is told to use them and never to say a note is open unless `open_note` said so.
- **The voice tells the truth.** A turn that failed or ended without an answer used to reach the voice as "Done.", and the voice said "It's open". Now it hears that nothing was done, and why.
- **Rename a bot for real.** Changing the name on its details page renames its note, its memory, its folder and its conversation notes through Obsidian, so every `[[Larry]]` becomes `[[Holista]]`; its session, its face and the tabs open on it follow.
- **A conversational default voice.** Set up no longer makes the first voice in the account the default (that was a movie-trailer voice); it picks one labelled conversational, then natural or warm ones.
- **The voice you pick is the voice you preview.** On a bot's page the play button kept playing the default voice after a pick, and the line under it still named the default: the dropdown kept focus, so the page never redrew. It follows the pick now.
- `main.js` grows by about 100 KB for the tools (zod/mini, not full zod).

## 0.22.3

- **Voice calls start** (Tom, 2026-11-29: "I've added the elevenlabs key, but a call is not working"). Three things stopped them, each checked against ElevenLabs with a real call:
  - Set up failed with "English Agents must use turbo or flash v2": the agent's main language is English, so its voice model is now Flash v2. Every other language a bot may speak is a language preset, which ElevenLabs runs on Flash v2.5 by itself, so a bot set to German still starts. A bot on Auto-detect follows the person's language through ElevenLabs' language detection.
  - The call's address carried an extra `source` that made ElevenLabs refuse the connection; the signed address is now used as it is.
  - The first message carried a `source_info` ElevenLabs does not know, and it closed the call (1008); it is gone.
- Set up keeps the `ask_bot` tool as soon as ElevenLabs makes it, so a failed step no longer leaves another one in the account. The agent version is 2: an existing agent is updated in place.

## 0.22.2

- **The API keys link looks like a link** in every theme: underlined, in the text colour. In INKLINE it read as plain text.

## 0.22.1

- **The settings tab no longer freezes Obsidian with voice calls on** (Tom, 2026-11-29: "if I click settings in the community plugins for AI Chat obsidian freezes"). The key row's description was set from a promise callback that returned the Setting row; every Obsidian Setting has a chaining `then` method, so the promise kept adopting the row in an endless microtask loop. The callback now returns nothing, and a test (`test/thenable.test.mjs`) keeps every `.then` callback in the UI code to a block body. Present since voice calls arrived in 0.19; it showed only once voice calls were switched on.
- **Where to get an ElevenLabs key, one click away** (Tom, 2026-11-29). Under the key field in Voice calls: sign in or make a free account and open **API keys** (a link to ElevenLabs' page), create a key with access to agents, voices and text to speech, then paste it and save. ElevenLabs shows a key only once.

## 0.22.0

Bots and conversations as objects (Tom, 2026-11-29: "the name of the bot … needs to be a link to the bot object", "saved conversations should store proper links", "Yes, merge them").

- **A bot is a note named after it:** `09 AI/Bots/Larry/Larry.md`, `type: bot`, with name, description, face, section, lead, model, voice, voice speed and voice language as flat properties, and the role as the body. `[[Larry]]` anywhere links to it. Its memory is `Larry memory.md` beside it, linked to it.
- **One kind of conversation note, in one place:** `type: conversation` in the conversations folder (`09 AI/Conversations/YYYY/MM/`). A bot's day is `YYYY-MM-DD Larry conversation.md` with `bot: "[[Larry]]"`; a chat without a bot is `YYYY-MM-DD HHmm <title>.md`, still resumable from its `session_ids`. Its manifest and transcript live in a hidden `.sessions/` folder beside the notes.
- **Links in every conversation:** the bot's name, what you named with `@` (notes and bots), and under each answer a "Worked on:" line with the notes it read or changed. They show in backlinks and the graph.
- **The settings say what is kept:** a bot's conversation always; chats without a bot when "Save chats without a bot" is on (still off by default), and only those are deleted after the days you set.
- **Moved once, on the first start:** a bot folder from 0.21 (`BOT.md`, `Memory.md`, `Conversation/`) becomes the new files through Obsidian's own rename, so links follow; nested `models` and `voice` become flat properties. Saved chats from before stay where they are, resumable and swept as before.
- The bots are told to write bot names and the notes they mean as `[[links]]`, and the lead makes new bots in the new shape.

## 0.21.0

Morphing faces (Tom, 2026-11-29), from AYNIC 2.0's line that becomes its subject.

- **A working bot's face becomes what it works on:** a book while it reads, a magnifier while it searches, a nib while it edits, a page while it writes, the people while a helper runs, a clipboard for tests and tasks, a signpost for git, a gear for a build, a compass for the web, a tray for mail, a calendar for meetings. An outside tool says its subject in its name; an unknown one is a puzzle piece.
- **The line eases there point by point and never breaks:** every shape has the same 192 points, and the goal is started where it moves the line least, so it doesn't twist. The eyes go while it is another shape, the marker keeps lapping it, and the face comes home with its eyes when the bot speaks again.
- In every face of that bot at once: the Bots tab, its chat, its details and the call bar. Small faces and reduced motion change at once instead of easing.

## 0.20.1

- **The arrow keys move through the / and @ list again** (Tom, 2026-11-29: "I cannot select using arrow keys"). Each press redrew the list, and a mouse pointer resting over it took the highlight back at once. Now only a real mouse move changes the highlight, the arrows mark the next row without redrawing the list, and the marked row is scrolled into view.

## 0.20.0

Mentions (Tom, 2026-11-29): bring a bot into any chat by naming it.

- **`@` lists your bots** above your notes, with their line. Picking one writes `@Name` (or `@"Social Media"` for a name with a space).
- **A message that names a bot goes to that bot's own conversation**, not to the chat you typed in: "↪ From Larry's chat: …", with the last eight turns of that chat. Its tab is used when open, or opened in the background without taking your focus, and its one conversation is resumed first. Naming two bots asks both.
- **The answer comes back as a card** in the chat you asked from: who you asked, your words, and the answer's first part, with a button to open the bot's chat. The bot of that chat hears the answer with your next message, and both bots' conversation notes keep it.
- **One hop, asked by you.** A message handed over never routes again, and bots never start talking to each other on their own.

## 0.19.0

Voice calls (Tom, 2026-11-29): call a bot and talk to it, through your own ElevenLabs account.

- **Settings, Voice calls:** switch it on, save your ElevenLabs API key (kept in the keychain or the env file, never in data.json), and **Set up** makes one agent in your ElevenLabs account. Your voices show as cards, each with a preview and the faces of the bots that speak with it; click one to make it the default.
- **Per bot**, on its details page: voice, speed (0.7 to 1.2) and language (Auto-detect or a fixed one), kept as `voice:` in its `BOT.md`.
- **The call:** a phone button in the bot's chat (and **Call this bot** in the command palette). A call bar shows the bot's face listening, thinking and speaking, the last words said, mute and hang up. The Bots tab says who is on a call.
- **One brain:** the voice model only relays. Each request goes word for word into the bot's chat as a message marked 🎙, the bot answers with one to three spoken sentences, `---`, then the details for the screen, and the voice says the first part. After 45 seconds the voice says the bot is still working and speaks the answer when it comes; an approval the bot needs is asked on the screen. The rules come from AYNIC's call post-mortem.
- **Kept:** the whole call goes into the day's conversation note when it ends.
- **No new dependency.** ElevenLabs' WebSocket protocol is spoken directly (`src/voice/`), so voice adds about 25 KB, not the 650 KB their client library with WebRTC would.

## 0.18.7

- **Folder pickers show folders like the picture picker shows pictures:** a folder icon, the folder's name and the folder it sits in, in INKLINE's shared picker row (`.ink-pick`). Both ways of choosing the saved-conversations folder use it: the folder button's list and the suggestions while you type. The row is drawn by one helper (`src/view/pickRow.ts`) for the next pickers too.

## 0.18.6

- The picture picker shows pictures (Tom): each row is the picture itself, its name without the extension, the folder it is in, and its type as a badge (PNG, JPG, SVG), newest first. It uses INKLINE's shared picker row (1.14.5).

## 0.18.5

- **"/" lists the commands before you send anything** (Tom, 2026-11-29: "with / nothing gets listed"). The list used to arrive with the session's first answer, so a new or resumed tab showed nothing. Now:
  - your vault's skills (`09 AI/Skills`) are listed at once;
  - a new tab offers the last full list Claude Code reported (its built-in commands such as /goal and /loop, and every skill), kept beside the settings;
  - a resumed tab asks its session for the list as soon as it starts (measured: 150 commands in under a second);
  - the session's own list replaces it as soon as it reports.

## 0.18.4

- **Open bots in the main window or the right sidebar** (Tom, 2026-11-29): a new setting under Conversations, **Open bots in**, decides where a bot's chat opens when you click it in the Bots tab. A tab in the main window stays the default. This is the sixteenth setting; the settings-count test says so.

## 0.18.3

- **The lead stays the lead** (Tom, 2026-11-29). The bot a vault starts with (Larry) is the lead for good: rename him, change his face, rewrite his role, but no switch makes another bot the lead, and he can't be hidden. More bots are optional; Larry alone is enough. The details page's Lead switch and the menu's **Make lead** are gone.

## 0.18.2

Larry first (Tom, 2026-11-29).

- **Larry, your lead, is there from the start.** An ICOR for Life vault ships him in `09 AI/Bots/Larry/`; in any other vault the Bots tab's **Meet Larry, your lead** makes him, role written.
- **New bots are made by the lead.** The Bots tab's **+** (and **New bot** in the command palette, and **New bot in this section** on a heading) opens Larry's chat with the request typed in: he asks a few questions, then writes the new bot's files. **New bot from a form** is still in the command palette.
- **A bot's tab shows only its own conversation.** The list of other recent sessions no longer lands in a bot's empty chat, and the tab's title row says the bot's name from the start.
- **The form's text box is a text box:** the name and "What it does" take the dialog's full width, and the buttons sit in the dialog's own button row under the fields.

## 0.18.1

- **The Bots tab shows up before your first bot.** A vault with a Bots folder (ICOR for Life ships `09 AI/Bots/`) gets the tab beside Files, where **Create your lead bot** starts you off, and the ribbon menu always offers **Bots**.

## 0.18.0

Bots (Tom, 2026-11-29): a chat with a name, a face, a role and a memory, and one conversation that never ends.

- **The Bots tab**, in the left sidebar beside Files: the lead on top with a star, then Pinned, your sections and No section. Each row shows the bot's face, its last line (or why it needs you), the day and an unread dot. Click a bot to open its chat as a tab, or bring the open one forward. Right-click to pin, move, rename, hide, make it the lead or open its details; drag rows and section headings to reorder.
- **Faces** from AYNIC 2.0: each bot is one line with two eyes, its shape picked from its name or chosen from about sixty. A face moves only while its bot works (the marker laps the line), thinks or needs you (the line pulses into the marker), and stays still with reduced motion. A picture of your own can take its place.
- **Details** in the right sidebar: name, line, lead, pinned, section, face or picture, the model per engine, and the role.
- **Bots are files** in `09 AI/Bots/<Bot>/` (in other vaults `AI/Bots/`): `BOT.md` (the body is the role), `Memory.md` and the conversation, one note a day, `YYYY-MM-DD <Bot> conversation.md`. A bot's role and memory are added to the session after the vault's own instructions; Codex gets them ahead of the first message.
- **The lead** is the bot you talk to first and the one that makes new bots. Every other bot is available to it as a helper (a Claude Code subagent), so it can hand over a piece of work without waking that bot's own conversation. The ribbon menu and **Talk to the lead bot** open it.
- **A new bot** needs a name and one line; its first chat is a short interview, after which it writes its own role.
- **Conversations in ICOR for Life go to `09 AI/Conversations/`** by default, beside the AI's other records. A vault that already saved into `11 Databases/AI Sessions/` keeps it.

## 0.17.7

- Your own page, `AboutMe.md`, travels with every chat: who you are, how you write and what you believe, so the answers sound like you. It is read-only for the assistant: neither write tool will change it, it tells you what to add instead.
- The skills are read from `09 AI/Skills`, where they live since the AI's folder holds them; a vault that still has `_System/Skills` keeps working.

## 0.17.6

- The Workbench layout: the note-reading tool's example path is `02 My Life/Topics/example.md`, so the model is not shown a folder the vault no longer has. Conversations are still saved in the vault's Databases folder, now `11 Databases/AI Sessions`, found by name as before.

## 0.17.5

Saving conversations is your choice (Tom, 2026-11-26).

- **Off by default.** A conversation is written into the vault only after
  you turn on **Save conversations in the vault** in the settings, under
  Saved conversations. A vault that already turned it on keeps saving.
- **Pick the folder.** The folder field suggests your vault's folders as you
  type, and the folder button beside it opens a list of every folder.
- **In an ICOR for Life vault the default is `05 Databases/AI Sessions/`.**
  The vault is recognised by its `_System/schema.json` and the folder by its
  name (`NN Databases`), so it is found on a phone too. Any other vault
  saves in `AI Sessions/`, and a 2.x vault that already has
  `06 AI Team/AI Sessions/` keeps using it. Conversations saved earlier stay
  where they are and still resume from their note.

## 0.17.4

- The display name is now ICOR AI Chat (it was ICOR for Life - AI Chat). The plugin id stays `icor-for-life-chat`, so installed vaults, settings and hotkeys carry on unchanged.

## 0.17.3

The robot lives in the ribbon on the left (Tom, 2026-11-23: every plugin's
launcher moves to Obsidian's own ribbon).

- **No more robot under the logo.** The icon in the file explorer's row of
  icons is gone. The robot in the ribbon opens the same menu: start a
  conversation, or pick up a recent one. Like any ribbon icon, you can move
  or hide it in Settings, Appearance, Ribbon menu, and **New conversation**
  in the command palette still opens one.

## 0.17.2

Ready for the Obsidian community directory's review.

- **Replies can no longer reach the network on their own, and keys stay out
  of reach** (the security fixes of 0.17.0's `fix/untrusted-output`, now in
  this line): an image, frame, video or sound in a reply loads only from the
  vault or after a click; the agent cannot read keys files (`**/.env`,
  `**/.env.*`) or Obsidian's settings folder; secrets are masked in every
  archived file.
- The composer resets its height by clearing it rather than by setting a
  fixed value (the directory's review refuses fixed inline styles).

## 0.17.1

ICOR for Life 3.0's folders (Tom, 2026-11-23: the stages contract). The top
folders are grouped by stage: Input (`00 Daily Notes`, `01 Inbox`), Control
(`02 Inner World`, `03 Outer World`, `04 Assets`, `05 Databases`) and Output
(`06 Planner`); Refine has no folder.

- **"Save as note" goes to your Daily notes folder.** The folder Obsidian's
  Daily notes setting names, else `00 Daily Notes/` when the vault has it,
  else the vault root, as `YYYY/MM/YYYYMMDDHHmm.md` as before. A 2.x vault's
  `00 Daily Scratchpad/` keeps working while it exists, and a Daily notes
  setting that still names it moves to `00 Daily Notes/` once only that
  folder is there. Folders are matched by their full name, never by the
  number in front.
- **The vault's structure is read from `folders`, grouped by stage.**
  `_System/schema.json` now calls its folder list `folders` and adds
  `stages`; with your own API key the model is told the folders under their
  stage. A schema that still says `rooms` reads the same way.
- **Folders, not rooms.** Nothing the chat shows or tells the model says
  "room" any more, and the example path the model is given is
  `02 Inner World/...`.
- Unchanged: the 2.x places a vault may still use keep working, read only:
  your keys in `06 AI Team/AI Team Knowledge/.env` and conversations in
  `06 AI Team/AI Sessions/`.

## 0.17.0

A general-purpose chat that works from what is in your vault (Tom,
2026-11-20: "a chat bot experience right into Obsidian for anyone who wants
to have it all in one place"). The ICOR for Life vault no longer has a
`06 AI Team` room, and the plugin no longer looks for one.

- **Its instructions come from your vault, and only from there.** The chat
  reads `AGENTS.md` at the vault root (or `CLAUDE.md`), the skills in
  `_System/Skills/<name>/SKILL.md`, and the structure in
  `_System/schema.json`. A vault set up before `_System/` existed is read
  from `.agents/skills/` (and `.claude/skills/`) and
  `.icor-for-life/schema.json`, through Obsidian's file adapter because
  Obsidian does not index dot folders. Claude Code and Codex read the same
  files themselves; with your own API key the plugin now sends them as the
  instructions, and `read_note` can open a skill, the schema or a template.
  The empty chat lists what it found, for example
  `AGENTS.md · 9 skills · schema, 19 types`.
- **The AI team is gone.** No more `06 AI Team/Agents` roster, team strip,
  Team Insights tab, one-click team setup, last-sessions and open-tasks
  block, "remember this", WiP deliverable and capture-as-task actions, the
  WiP and Open tasks pickers in the `+` menu, the `/close-session` command,
  or the life snapshot line.
- **No more ICOR card format.** Replies come back as plain Markdown,
  rendered as they stream. The plugin no longer adds an instruction of its
  own to Claude Code's system prompt, and the open-decisions badge went with
  the cards.
- **Your keys in an env file live in `.icor-for-life/.env`.** A vault that
  keeps them in `06 AI Team/AI Team Knowledge/.env` keeps working: the
  plugin reads that file when the new one has no key and writes to
  whichever of the two exists. A stored setting naming the old default reads
  as the new one.
- **Conversations are archived in `AI Sessions/`**, unless the settings name
  another folder; a vault that already has `06 AI Team/AI Sessions/` keeps
  using it. The archive no longer writes a session line into a WiP folder's
  README.
- **Fifteen settings instead of twenty-five.** Gone: Structured replies, Team
  strip, Vault layout and the eight statusline switches (the statusline shows
  the same five readouts it showed by default). A `data.json` that still
  carries them reads without them.
- **Smaller.** `main.js` 1,962,063 to 1,283,559 bytes (852 KB to 374 KB
  gzipped), `styles.css` 151,272 to 114,950 bytes. The embedded starter team
  (`src/team/bundle.ts`, 610 KB) and `npm run embed:team` are gone.
- Unchanged: Claude Code, Codex and your own key (Anthropic, OpenRouter) with
  the same models, permission modes, approvals and questions, subagents,
  pinned prompts, context from the open note and the notes you mention,
  continue in the terminal, Remote Control, save as note, resume from the
  archive.

### Security
- **A reply can no longer send your notes anywhere by itself.** A prompt
  injection hidden in a note or a web page could make the model write an
  image whose address carried vault text; rendered, the image was fetched
  the moment the reply appeared. Remote images in a reply now show as a link
  you can click, raw HTML shows as text (bare `<kbd>`, `<br>` and similar
  still format), and code is left exactly as it was. Copy still gives you the
  reply as it was written.
- **The assistant no longer reads keys without asking.** Keys files
  (`.env`, wherever they are) and the vault's config folder (other plugins'
  settings hold tokens there) are off limits to Claude Code's Read, Grep and
  Glob unless you allow it.
- **Archived conversations mask secrets.** Strings shaped like keys and
  tokens (`sk-…`, `ghp_…`, `Bearer …`, `API_KEY=…`) are masked before
  `conversation.md`, `transcript.json` and subagent files are written.

## 0.16.3

- **"Save as note" is unchanged for you; its fields are now tested.** A saved
  reply still carries `source: icor-chat` and `session_ids`, which is how it
  finds its conversation to resume, and what it writes has not changed. A
  test now holds both fields to valid YAML. The quality check that calls them
  invented is the Scaffold's, so that part is fixed there.

## 0.16.2

- **"Save as note" names the capture `YYYYMMDDHHmm`, the Scaffold's
  quick-capture name.** Since 0.16.1 the reply went to
  `00 Daily Scratchpad/YYYY/MM/` named `YYYY-MM-DD-HHmmss.md`, with `-2`
  on a collision, a name the Scaffold's check does not accept for a
  quick capture. It is now named by the minute of your local time, for
  example `202609261530.md`, and a second save in the same minute gets
  `202609261530 2.md` (a space, then the number), as the ICOR for Life
  Scratchpad plugin writes it. The folder and the local day are
  unchanged. A vault with no Daily Scratchpad room still gets the note at
  the vault root, named by the reply's first words (#7). This builds on
  Ian Slattery's (@ipslatte) fix in #2, which moved the note into
  `YYYY/MM/` and onto your local day.

## 0.16.1

- **A session no longer crashes on archive when the WiP room's README was
  in it.** A file lying directly in `03 WiP/`, most often the room's own
  `README.md` attached or written during the session, was taken for a work
  folder, and the archive then tried to write `03 WiP/README.md/README.md`
  and failed with ENOTDIR. A name that carries a file extension is never
  treated as a work folder now. Thanks to Andrejs Gailis (@dzhejs) for the
  fix (#4, closes #3), and to Olivier Van Biervliet for reporting the
  crash.
- **"Save as note" files the reply as a quick capture in `YYYY/MM/`.** In
  a vault with a Daily Scratchpad room, the reply was written to the root
  of `00 Daily Scratchpad/`, named by its first words and dated by the UTC
  day, all three of which the Scaffold's check reports. It now goes to
  `00 Daily Scratchpad/YYYY/MM/YYYY-MM-DD-HHmmss.md`, named and dated by
  the moment in your own local day, and the year and month folders are
  created when they are missing. A vault with no Daily Scratchpad room
  still gets the note at the vault root, named by the reply's first words.
  Thanks to Ian Slattery (@ipslatte) for the fix (#2, closes #1).

## 0.16.0

- Relicensed under MIT. Releases before 0.16.0 remain under the ICOR for Life
  Source-Available License (Code) v1.0.

## 0.15.1

- **Fourteen controls now state their own height instead of taking
  Obsidian's.** The three approval pills, the mode pills, the provider
  buttons, the question card's Send, the Team Insights chips, the code
  keycap and the remove button on a context chip each say how tall they
  are: 24px for a control standing in a row, 22px for the code keycap
  because it is inline type in a sentence rather than a control, and 18px
  for the small remove disc. They used to compute to 30px, which is
  Obsidian's bare `button` rule and not a size this plugin ever chose, so
  controls that agree on paper drew at two different sizes and the question
  card's Send sat at 17px beside pills at 30px.
- **Rows grow to their content instead of clipping it.** A row in the
  context picker holds a note's name and its path, two lines of content in
  a box that was cut to 30px and centred in it, so the text hung out of the
  row at the top and the bottom. The Team Insights session rows and the
  history rows carried the same cut. Each row's text still truncates with
  an ellipsis where it has to; what stopped is the row itself being cut.
- **The cell that holds a screenshot you paste into a message stated no
  height.** Under Obsidian's bare-button rule it computed to 30px in the
  test fixture in all four rooms while holding a 150px picture; it now
  grows to the picture, capped at 240 by 180 as before. Measured in the
  fixture, not yet confirmed on a live vault. Found by Iris while
  reviewing the question card Holger Schwan reported in 0.14.0.
- **The gate counts the controls now rather than listing them.** A test
  fails the build if any button under a plugin root computes to a height
  the stylesheet never stated, checked in dark and light on both the stock
  theme and INKLINE, with the context picker's modal swept as a root of its
  own because Obsidian paints a modal outside the pane. A named list of
  fourteen would have repeated the mistake that produced it.
- **CONTRIBUTING describes the flow this repository actually has.** Changes
  land as direct commits on `main`, because pull requests are disabled
  here, and the contribution rights grant now names the act of contributing
  through any channel instead of the one door that is not there. The
  release section is unchanged.
- **The lockfile agrees with the manifest about which version this is.**
  `package-lock.json` was left at 0.14.0 when 0.15.0 was cut, so the
  repository stated two different versions of itself. Version string only,
  no dependency moves.

## 0.15.0

- **A conversation now starts knowing where your life stands.** When you
  send the first message of a chat, the plugin reads the life snapshot your
  vault's own script writes (`.icor-for-life/scripts/snapshot.json`) and
  puts it in front of that message, so the team answers the six everyday
  questions from the file: your goals, the projects you put in focus, this
  week's priorities, today's highlight, your key elements, and the topics
  that have had your attention. It used to walk the folders and guess, on
  every single conversation.
- **The plugin reads that file, and never writes it and never runs the
  script.** It checks the file's schema before trusting a field, and a file
  from a newer script is refused rather than half-read.
- **A snapshot that is old, absent or incomplete says so, in one fixed
  sentence.** Old: the team names the date it is answering from and the
  command for a fresh one. Absent: it says the snapshot has not been made on
  this device, gives you the line to run, and offers to read the folders
  instead. It never answers the six questions from memory and never reads a
  missing file as an empty life. Incomplete: it answers what is there and
  names what is missing in the file's own words.
- **One line in the chat header says which of those four states you are in**,
  beside the engine line that was already there. No new panel, no new tab.
- **Every conversation gets the block, not just the first one in the tab.**
  Starting a new conversation in a pane that has already sent once, and
  editing the very first message of a chat (which starts the tab over rather
  than forking it), both count as new conversations and both get the snapshot
  in front of their first message. Resuming an archived thread gets the
  **current** snapshot rather than the one the thread was given on the day it
  started, because a snapshot is as old as its thread.
- **The week's items are called priorities and the day's is the daily
  highlight**, following the naming ruling of 2026-09-15, so one word does
  not carry both a Planner task and a My Life goal.
- **The README says what the snapshot read means for you**, under "What it
  touches": which file is read, that it is per device because Obsidian Sync
  skips dot folders, and that on the own API key engine the brief travels to
  the provider with the first message the same way pinned note context does.

## 0.14.0

- **A question from the team is now a question you can answer.** When the
  team asks a multiple-choice clarifying question, the pane draws the
  questions it asked: one card per question, the choices as rows, a field
  for an answer that is not on the list, and one Send for the whole stack,
  so an early click cannot settle the rest. It used to draw a bare
  permission card over Allow once, Always allow and Deny, with the
  questions nowhere on screen and no way to answer them. Reported by
  Holger Schwan.
- **A long FINDINGS claim opens like every other card row.** A claim too
  long to fit now carries the chevron, takes a tab stop, and opens to show
  the rest of the sentence. It used to clip with an ellipsis and no way to
  reach what was cut. Reported by Daniel Piatk.
- **Team Insights no longer reads a Codex session as one in which no
  specialist ran.** A runtime that cannot report its subagents now says so
  on its own session row, and that session leaves the agent ranking and
  its denominator instead of sitting in them carrying a zero. The number
  of excluded sessions is printed beside the ranking. Sessions archived
  before this release get the same treatment from their manifest, so no
  archive is rewritten. Reported by Antonio Bradley.
- **What Codex cannot tell you yet.** The Codex provider forwards no
  subagent boundary, so a Codex session carries no specialist detail
  anywhere in Team Insights and its tool calls all read as the main
  thread. This is a missing measurement, not a measurement of zero, and
  the plugin now says so rather than drawing a number it did not measure.
  What it would take to fix is written in `docs/architecture.md`, section
  "The AI team layer".
- **The key-storage and network disclosure is back in the README**, under
  "Where your keys live": the two keychain ids, that keys in Obsidian's
  keychain stay on the device and Obsidian Sync does not carry them, the
  env file and its two variables, and that the plugin reads only the
  backend you chose and never the other one. `SECURITY.md` now describes
  the own-key engine as well, engine by engine, including which two hosts
  the plugin talks to on your own key and that nothing is proxied through
  myICOR.
- **Known: iOS below 16.4 cannot load the plugin bundle.** The Claude
  Agent SDK the plugin bundles contains regex lookbehind literals, which
  the JavaScript engine on those versions rejects when the bundle is
  parsed. This has been true since 0.13.0, the first release that ran on
  mobile at all, and is not new in 0.14.0. Desktop, and iOS and iPadOS
  16.4 or newer, are unaffected.

## 0.13.0

- **Keys move to Obsidian secret storage.** The own-key engine's Anthropic
  and OpenRouter keys live in Obsidian's keychain (Settings, General,
  Keychain; Obsidian 1.11.4 or newer) under
  `icor-for-life-chat-anthropic-api-key` and
  `icor-for-life-chat-openrouter-api-key`, or, by choice, in an env file in
  the vault (default `06 AI Team/AI Team Knowledge/.env`, variables
  `ANTHROPIC_API_KEY` and `OPENROUTER_API_KEY`). One dropdown picks the
  place; the plugin reads that place only. The settings tab says where each
  key is and moves it between the two on a button. The paste field is
  write-only and empties after Save; no key is ever shown back. A key left
  in the pre-release local-storage record is moved into the keychain on
  load. README section "Where your keys live" carries the ids, the file
  format and the account and network disclosures.
- **Minimum Obsidian version is now 1.8.7** (was 1.7.2 for 0.12.0 and
  0.12.1, which keep that floor in `versions.json`). The own-key engine's
  per-device settings are kept with `App.loadLocalStorage` and
  `App.saveLocalStorage`, both added in Obsidian 1.8.7 and called at load.
  The keychain needs 1.11.4; below that the env file is the only backend and
  the settings tab says so.
