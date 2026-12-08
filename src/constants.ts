/* Names that cross module boundaries. Nothing here computes. */

export const PLUGIN_ID = 'icor-for-life-chat';

/**
 * The declaration every root this plugin owns carries. The ICOR for Life - INKLINE
 * theme reads it and stands its own element-level
 * control skins down inside the subtree, at ZERO specificity, so the plugin's
 * controls stop having to out-rank the host on every property forever.
 *
 * It is an opt-in, never a substitute: the plugin ships to vaults running other
 * themes, and a control that is only correct under one theme is not correct.
 * Every control rule in styles.css is stated at (0,3,0) whether this attribute
 * is honoured or not, and `test/computed-style.test.mjs` measures that with the
 * attribute absent.
 */
export const INK_PLUGIN_ATTR = 'data-ink-plugin';
export const INK_PLUGIN_NAME = 'icor-for-life-chat';

/* THE RENAME STOPPED HERE, and stopping was the decision.
 *
 * `PLUGIN_ID` and `INK_PLUGIN_NAME` moved with the plugin's name because they
 * are its IDENTITY and `test/manifest.test.mjs` ties all three to one string.
 * The four below did not, because they are not names - they are keys other
 * files are already written under:
 *
 *   - The view types are stored in the user's `workspace.json`. Changing one
 *     leaves every saved layout pointing at a view type that no longer exists,
 *     so a rename would silently close the user's open chat tabs.
 *   - `ARCHIVE_SCHEMA` and the `source: icor-chat` frontmatter marker are
 *     written into every session note already on disk, and `resumableSessionId`
 *     reads that exact marker back. Changing it would make every conversation
 *     the user has ever archived unresumable, with nothing on screen to say so.
 *
 * A display name is free to change; a key that something has already been
 * written under is not. If these ever do need to move it is a migration, not a
 * find-and-replace. */
export const VIEW_TYPE_CHAT = 'icor-chat-view';
export const VIEW_TYPE_SUBAGENT = 'icor-chat-subagent-view';
/** A group: several bots in one conversation, each answering from its own context (1.8.0-test.3). */
export const VIEW_TYPE_GROUP = 'icor-chat-group-view';
/** The Bots tab in the left sidebar, and a bot's details in the right one. */
export const VIEW_TYPE_BOTS = 'icor-chat-bots-view';
export const VIEW_TYPE_BOT_DETAILS = 'icor-chat-bot-details-view';
/** Which session each bot holds on this computer, beside data.json. */
export const BOT_SESSIONS_FILE = 'bot-sessions.json';

/** The SDK version this build is compiled and tested against. Pre-1.0: pinned exactly. */
export const SDK_VERSION = '0.3.226';

/** Where conversations are saved when the settings name no folder and the vault is not an ICOR for Life vault. */
export const ARCHIVE_FOLDER_DEFAULT = 'AI Sessions';
/** The subfolder of an ICOR for Life vault's Databases room that conversations are saved in by default
 * (feedback, 2026-11-26: "if ICOR for Life scaffold is installed, it should be placed in the /databases folder"). */
export const ARCHIVE_SUBFOLDER_DATABASES = 'AI Sessions';
/** Where conversations go in an ICOR for Life vault's AI folder (`09 AI/Conversations`). */
export const ARCHIVE_SUBFOLDER_AI = 'Conversations';
/** Where 0.16 and older archived them in an ICOR for Life 2.x vault; kept while the folder exists.
 * Read only, matched by the full name: 3.0's `06 Planner` shares only the number. */
export const ARCHIVE_FOLDER_LEGACY = '06 AI Team/AI Sessions';
