/* THE SETTINGS, AS DATA. One table, two renderers, no Obsidian import.
 *
 * Obsidian 1.13 renders a settings tab from `getSettingDefinitions()` and
 * indexes it for settings search; older versions call `display()`. This
 * plugin's floor is 1.7.2, so both paths exist - and two hand-written
 * renderings of the same fifteen settings is a drift waiting to happen: the
 * effort dropdown once listed three rungs while the composer offered four,
 * and the two disagreed for weeks because nothing tied them together.
 *
 * So the settings are declared ONCE, here, as plain data with no Obsidian
 * types. `SettingsTab.ts` maps this table onto the declarative API for 1.13
 * and walks the same table with `new Setting()` for the fallback. The table is
 * asserted headless: every persisted key appears exactly once, the option sets
 * match the composer's.
 *
 * The shapes below mirror Obsidian's `SettingDefinition*` types structurally
 * so the mapping in SettingsTab is one-to-one, but they are NOT imported from
 * 'obsidian': those names are `@since 1.13.0`, and the manifest gate rightly
 * convicts any named import newer than the declared floor. A structural twin
 * is honest about what it is - data a 1.7.2 build never hands to the app. */

import type { ChatSettings } from '../model/settings';
import type { ModelChoice } from '../model/types';
import type { Detection, ProviderId } from '../provider/types';
import { isProviderId } from '../provider/types';
import { ALPHA_NOTE, providerMaturity } from '../provider/registry';
import { browserNote, browserOptions } from '../web/browser';
import type { BrowserFindings } from '../web/browser';

export type SettingKey = keyof ChatSettings;

export type ControlSpec =
  | { type: 'toggle'; key: SettingKey }
  | { type: 'text'; key: SettingKey; placeholder?: string }
  /* A vault folder: a text field that suggests the vault's folders as you
     type, and a button that opens a folder picker. Empty is a real value. */
  | { type: 'folder'; key: SettingKey; placeholder?: string }
  | { type: 'textarea'; key: SettingKey; placeholder?: string; rows?: number }
  | { type: 'dropdown'; key: SettingKey; options: Record<string, string> }
  | { type: 'number'; key: SettingKey; min?: number; step?: number };

export interface ControlDefinition {
  name: string;
  desc?: string;
  control: ControlSpec;
}

/** A line of plugin-voice text between rows. No key, nothing persisted. */
export interface NoteDefinition {
  name: string;
  desc: string;
  note: true;
}

/* A ROW OF BUTTONS, nothing persisted. `install` hands the vendor's one-line
   install to the member (a terminal pane or the clipboard, never run by the
   plugin: Obsidian forbids a plugin installing its own dependencies, and the
   vault's rule is that a runtime is started by the user); `recheck` reruns
   detection after the member has. */
export interface ActionDefinition {
  name: string;
  desc: string;
  actions: Array<{ label: string; icon: string; run: 'install' | 'recheck' | 'page'; provider: ProviderId }>;
}

export type ItemDefinition = ControlDefinition | NoteDefinition | ActionDefinition;

export function isAction(item: ItemDefinition): item is ActionDefinition {
  return 'actions' in item;
}

export interface GroupDefinition {
  /** Two-digit index, kept from the imperative tab so the sections still read as a numbered list. */
  index: string;
  heading: string;
  items: ItemDefinition[];
}

export interface DefinitionInput {
  settings: ChatSettings;
  /** The provider's own catalogue, empty until a session has answered. */
  catalog: readonly ModelChoice[];
  /** Where archives go when the folder setting is empty. */
  defaultArchiveFolder: string;
  /** Every runtime this build knows, in registry order. */
  providers?: ReadonlyArray<{ id: ProviderId; displayName: string }>;
  /** What detection found per runtime; absent while it has not run. */
  detections?: Partial<Record<ProviderId, Detection | null>>;
  /** What was found for the browser setting: the core Web viewer and the Chrome extension helper; absent while it has not run. */
  browser?: BrowserFindings;
  /** Each runtime's install line and page, for the rows of runtimes not found. */
  installations?: Partial<Record<ProviderId, { command: string; page: string }>>;
}

/* THE RUNTIME DROPDOWN OFFERS ONLY WHAT WAS FOUND, plus the stored choice so
 * the picker can always show its own value. A runtime that detection has
 * not seen is not offered: "not found" is a real answer (Axon's detection
 * honesty gate, Lex's condition on 2026-09-04), and a dropdown naming a
 * runtime that cannot launch is the same lie as an invented model list. */
export function providerOptions(input: DefinitionInput): Record<string, string> {
  const options: Record<string, string> = {};
  for (const p of input.providers ?? [{ id: 'claude' as const, displayName: 'Claude Code' }]) {
    const found = input.detections?.[p.id]?.found;
    if (found === true || found === undefined && p.id === 'claude') options[p.id] = p.displayName;
  }
  /* The stored choice is a string from disk. `settingsFrom` already folds a
     retired runtime back to Claude, so this is belt and braces: an id the
     build does not declare is never a dropdown row. */
  const stored = input.settings.defaultProvider;
  if (isProviderId(stored) && !(stored in options)) {
    const named = (input.providers ?? []).find((p) => p.id === stored);
    options[stored] = named ? named.displayName : stored;
  }
  return options;
}

/** One line per runtime saying what detection found, in the runtime's own words. */
function detectionNote(input: DefinitionInput, id: ProviderId, displayName: string): NoteDefinition {
  const d = input.detections?.[id];
  const desc = d === undefined
    ? `${displayName}: looking for it.`
    : d === null
      ? `${displayName}: detection has not run.`
      : d.hint;
  // Every runtime but Claude Code is Alpha, and the settings row says so first.
  const prefix = providerMaturity(id) === 'alpha' ? `${ALPHA_NOTE} ` : '';
  return { name: displayName, desc: `${prefix}${desc}`, note: true };
}

/* THE INSTALL ROW, only for a runtime detection did not find. A runtime that
   is here needs no install button; a runtime that is not here gets the
   vendor's line, the vendor's page, and a way to check again once it is. */
function installRow(input: DefinitionInput, id: ProviderId, displayName: string): ActionDefinition | null {
  const d = input.detections?.[id];
  if (!d || d.found) return null;
  const install = input.installations?.[id];
  return {
    name: `Install ${displayName}`,
    desc: install
      ? `Not found on this machine. Install puts the vendor's one-line install (${install.command}) into a terminal pane or onto the clipboard and opens ${install.page}; nothing is installed by the plugin. Press Enter there, then Check again.`
      : 'Not found on this machine. Install it, then Check again.',
    actions: [
      { label: 'Install', icon: 'download', run: 'install', provider: id },
      { label: 'Check again', icon: 'refresh-cw', run: 'recheck', provider: id },
    ],
  };
}

/** The rows one runtime contributes to the Providers group: its note, its install row when missing, its path. */
export function runtimeRows(input: DefinitionInput, id: ProviderId, displayName: string, pathKey: SettingKey, pathDesc: string, placeholder: string): ItemDefinition[] {
  const rows: ItemDefinition[] = [detectionNote(input, id, displayName)];
  const install = installRow(input, id, displayName);
  if (install) rows.push(install);
  rows.push({ name: `${displayName} location`, desc: pathDesc, control: { type: 'text', key: pathKey, placeholder } });
  return rows;
}


export function isNote(item: ItemDefinition): item is NoteDefinition {
  return 'note' in item;
}

/* THE MODEL LIST IS THE PROVIDER'S, never this file's. It was a hand-typed
 * `{haiku, sonnet, opus}` once, which is the invented catalogue the composer's
 * own header rules out, and it aged the way invented lists do: Fable shipped
 * and the picker could not offer it. Empty stays empty and the row says so. */
export function modelOptions(input: DefinitionInput): Record<string, string> {
  const options: Record<string, string> = { '': 'CLI default' };
  for (const row of input.catalog) {
    // 'default' is the CLI default under the provider's own name for it, and
    // this picker already carries that choice as the empty string.
    if (row.value === 'default') continue;
    options[row.value] = row.displayName;
  }
  /* A model the user already picked, on a build whose catalogue has not
     arrived. Without this the dropdown snaps to 'CLI default' and the next
     save writes that back - a tab that loses the setting by being opened. */
  const stored = input.settings.model;
  if (stored && !(stored in options)) options[stored] = stored;
  return options;
}

export function settingDefinitions(input: DefinitionInput): GroupDefinition[] {
  return [
    {
      index: '01', heading: 'Providers',
      items: [
        {
          name: 'Runtime for new conversations',
          desc: 'The agent runtime a new conversation opens with. A conversation keeps its runtime for life. Only runtimes found on this machine are offered.',
          control: { type: 'dropdown', key: 'defaultProvider', options: providerOptions(input) },
        },
        ...runtimeRows(input, 'claude', 'Claude Code', 'cliPath',
          'Leave empty to find it automatically. Obsidian launched from the Dock does not inherit a login shell, so the plugin repairs PATH before looking.',
          '/usr/local/bin/claude'),
        ...runtimeRows(input, 'codex', 'Codex', 'codexPath',
          'The Codex CLI, signed in with `codex login` in a terminal. The plugin never signs in for you and holds no key. Leave empty to find it automatically.',
          '/usr/local/bin/codex'),
        {
          name: 'Extra PATH entries',
          desc: 'One directory per line, searched after your own PATH.',
          control: { type: 'textarea', key: 'extraPath', rows: 3 },
        },
        {
          name: 'Let Claude Code use an API key from my environment',
          desc: 'Off by default: Claude Code launches with any ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or ' +
            'CLAUDE_CODE_OAUTH_TOKEN removed from what it inherits, so it falls back to your own Claude Code ' +
            'sign-in - normally your subscription. Turn this on only if you have set Claude Code up with an API ' +
            'key on purpose; the chat header shows which one it actually used once a conversation has run.',
          control: { type: 'toggle', key: 'allowEnvApiKey' },
        },
        {
          name: 'Model',
          desc: input.catalog.length === 0
            ? 'The full list arrives once a conversation has run: the models come from Claude Code itself, never from a list kept here.'
            : undefined,
          control: { type: 'dropdown', key: 'model', options: modelOptions(input) },
        },
        {
          name: 'Reasoning effort',
          /* Four rungs, matching the composer exactly. It listed three, so a
             user who picked Extra in the composer came back to a dropdown with
             no such option, and a picker that cannot show its own stored value
             is a picker that quietly rewrites it. */
          control: { type: 'dropdown', key: 'effort', options: { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra' } },
        },
        {
          name: 'Default permission mode',
          desc: 'New conversations start here. Ask is the safe one; Bypass runs every tool without asking.',
          /* Bypass is offered and is still not the shipped default. Withholding
             it here only forced a Bypass user to re-pick it in every tab. */
          control: {
            type: 'dropdown', key: 'defaultPermissionMode',
            options: { plan: 'Plan', default: 'Ask (recommended)', acceptEdits: 'Auto-accept edits', bypassPermissions: 'Bypass - no prompts at all' },
          },
        },
      ],
    },
    {
      index: '02', heading: 'Conversations',
      items: [
        { name: 'Context awareness', desc: 'Send the note you have open and the text you have selected.', control: { type: 'toggle', key: 'contextAwareness' } },
        {
          name: 'Continue chats on your phone (Remote Control)',
          desc: 'Shows a button on every chat that opens it in a terminal with Remote Control on, so the same chat appears in the Claude app on your phone under your own Claude account. With the ICOR Terminal plugin installed, the command is typed and waits for Enter; without it, the terminal that opens runs the command right away. Once handed off, permission prompts come from your own Claude Code, on desktop and phone, not from this plugin. Needs a Claude Pro, Max, Team or Enterprise plan (Team and Enterprise need the owner\'s Remote Control toggle turned on) and Claude Code signed in with your Claude account, not an API key.',
          control: { type: 'toggle', key: 'remoteControl' },
        },
        { name: 'Mark the tab when a turn finishes', desc: 'A dot on the chat tab when a turn ends while you are looking elsewhere. It clears when you come back.', control: { type: 'toggle', key: 'finishBadge' } },
        { name: 'Chime when a turn finishes', desc: 'Two quiet notes when a turn ends while you are looking elsewhere. Off by default.', control: { type: 'toggle', key: 'finishChime' } },
        {
          name: 'Open bots in',
          desc: 'Where a bot\'s chat opens when you click it in the Bots tab.',
          control: { type: 'dropdown', key: 'botsOpenIn', options: { main: 'A tab in the main window', sidebar: 'The right sidebar' } },
        },
        {
          name: 'Browser for web pages',
          desc: 'Where a web link in a chat reply opens. A choice that cannot open it falls back to your system browser, and says so.',
          control: { type: 'dropdown', key: 'webBrowser', options: browserOptions(input.settings.webBrowser, input.browser) },
        },
        { name: 'Browsers found', desc: browserNote(input.browser), note: true },
        {
          name: 'Bot faces',
          desc: 'Filled: each bot is a shape in its colour with dark eyes. Outline: a line in its colour, eyes in the same colour.',
          control: { type: 'dropdown', key: 'botFaceLook', options: { filled: 'Filled', outline: 'Outline' } },
        },
        { name: 'Light on filled faces', desc: 'Soft light from the top left, shade at the bottom right and a small shine that turns with the face, so a filled face looks round.', control: { type: 'toggle', key: 'botFaceLight' } },
        { name: 'Call at the top of the screen', desc: 'During a voice call, a small black island at the top of the screen (round the notch on a Mac) shows the bot, what it is doing, the words being spoken, mute and hang up, above every app. Desktop only.', control: { type: 'toggle', key: 'callIsland' } },
        { name: 'Shadow under faces', desc: 'A soft shadow under each face, so it sits on the page.', control: { type: 'toggle', key: 'botFaceShadow' } },
      ],
    },
    {
      index: '03', heading: 'Saved conversations',
      items: [
        {
          name: 'Folder for conversations',
          desc: `Where every conversation is kept as a note, by year and month: a bot's, one note a day, and your saved chats. Pick a folder or type its path. Empty uses ${input.defaultArchiveFolder}.`,
          control: { type: 'folder', key: 'archiveFolder', placeholder: input.defaultArchiveFolder },
        },
        {
          name: 'Save chats without a bot',
          desc: 'A bot\'s conversation is always kept. This also keeps every other chat as a note after each reply, with links to the notes it named and worked on, so you can read it later and resume it. Off by default.',
          control: { type: 'toggle', key: 'archiveEnabled' },
        },
        { name: 'Keep saved chats for', desc: 'Number of days, for chats without a bot. A bot\'s conversation is never deleted. Zero keeps everything.', control: { type: 'number', key: 'archiveRetentionDays', min: 0, step: 1 } },
      ],
    },
  ];
}

/** Every persisted key the table covers, in order. The coverage gate reads this. */
export function controlKeys(groups: readonly GroupDefinition[]): SettingKey[] {
  const keys: SettingKey[] = [];
  for (const g of groups) for (const item of g.items) if (!isNote(item) && !isAction(item)) keys.push(item.control.key);
  return keys;
}

/** A non-negative whole number of days, or a message saying why not. */
export function validateRetention(value: unknown): string | undefined {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
  return Number.isFinite(n) && n >= 0 && Number.isInteger(n) ? undefined : 'Use zero or a whole number of days.';
}
