/* THE SETTINGS, AS DATA. One table, no Obsidian import.
 *
 * Every persisted ChatSettings key has exactly one row here, with its words: a label of two to four words, a subline
 * of one line and, when more must be said, an "i" (1.7.0, the INKLINER settings pass). `SettingsTab.ts` draws the
 * rows on the ICOR kit's settings page, group by group, in the order below; the hygiene test holds the table to every
 * key, and test/settings-page.test.mjs holds its words to the rules (no jargon outside Advanced). The engine block,
 * the phone, voice calls and connectors write elsewhere (localStorage, voice.json, the keychain), so they are their
 * own sections, not rows here. */

import { REACH_BY_PROVIDER } from '../provider/codex/reach';
import type { ChatSettings } from '../model/settings';
import type { ModelChoice } from '../model/types';
import type { Detection, ProviderId } from '../provider/types';
import { isProviderId } from '../provider/types';
import { ALPHA_NOTE, providerMaturity } from '../provider/registry';
import { browserOptions } from '../web/browser';
import type { BrowserFindings } from '../web/browser';
import { COPY, retentionOptions } from './copy';

export type SettingKey = keyof ChatSettings;

export type ControlSpec =
  | { type: 'toggle'; key: SettingKey }
  | { type: 'text'; key: SettingKey; placeholder?: string }
  /* A vault folder: the kit's folder picker. Empty is a real value (the default). */
  | { type: 'folder'; key: SettingKey; placeholder?: string }
  | { type: 'textarea'; key: SettingKey; placeholder?: string; rows?: number }
  | { type: 'dropdown'; key: SettingKey; options: Record<string, string> }
  /* Days to keep: a select with Forever (0), a month, three months, a year, and the stored number. */
  | { type: 'days'; key: SettingKey };

/** A row: a label of two to four words, a one-line subline (at most 70 characters), an "i" for the rest. */
export interface ControlDefinition {
  name: string;
  sub?: string;
  info?: string;
  control: ControlSpec;
  /** Shown only when this says so (a choice with one option is no choice). */
  shown?: boolean;
}

export type ItemDefinition = ControlDefinition;

/* THE GROUPS, in the page's order (1.7.0, the INKLINER settings pass). "start" sits under the engine block; "phone"
   above the phone section; the `adv` ones inside the folded Advanced. Voice calls and connectors are their own
   sections, drawn between "phone" and "saved". */
export type GroupId = 'start' | 'conversations' | 'bots' | 'phone' | 'saved' | 'adv-programs' | 'adv-permissions' | 'adv-folders';

export interface GroupDefinition {
  id: GroupId;
  heading: string;
  lede?: string;
  adv?: boolean;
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
  /** Each runtime's install line and page. */
  installations?: Partial<Record<ProviderId, { command: string; page: string }>>;
}

/* THE ENGINE CHOICE OFFERS ONLY WHAT WAS FOUND, plus the stored choice so the picker can always show its own value.
 * A runtime that detection has not seen is not offered: "not found" is a real answer, and a choice naming an engine
 * that cannot start is the same lie as an invented model list. */
export function providerOptions(input: DefinitionInput): Record<string, string> {
  const options: Record<string, string> = {};
  for (const p of input.providers ?? [{ id: 'claude' as const, displayName: 'Claude Code' }]) {
    const found = input.detections?.[p.id]?.found;
    if (found === true || found === undefined && p.id === 'claude') options[p.id] = providerMaturity(p.id) === 'alpha' ? `${p.displayName} (alpha)` : p.displayName;
  }
  const stored = input.settings.defaultProvider;
  if (isProviderId(stored) && !(stored in options)) {
    const named = (input.providers ?? []).find((p) => p.id === stored);
    options[stored] = named ? named.displayName : stored;
  }
  return options;
}

/* THE MODEL LIST IS THE PROVIDER'S, never this file's. Empty stays empty and the "i" says so. */
export function modelOptions(input: DefinitionInput): Record<string, string> {
  const options: Record<string, string> = { '': 'Automatic' };
  for (const row of input.catalog) {
    // 'default' is the automatic choice under the provider's own name for it, already offered as ''.
    if (row.value === 'default') continue;
    options[row.value] = row.displayName;
  }
  /* A model the member already picked, on a build whose catalogue has not arrived: without this the picker snaps to
     Automatic and the next save writes that back - a tab that loses the setting by being opened. */
  const stored = input.settings.model;
  if (stored && !(stored in options)) options[stored] = stored;
  return options;
}

/** What the browser setting's "i" says was found. */
function browserInfo(f: BrowserFindings | undefined): string {
  const tail = 'A choice that can\'t open a page falls back to your system browser, and says so.';
  if (!f) return tail;
  const chrome = f.chrome.state === 'installed' ? ' The Chrome extension helper is installed.' : '';
  return `${tail}${chrome}`;
}

export function settingDefinitions(input: DefinitionInput): GroupDefinition[] {
  const engines = providerOptions(input);
  return [
    {
      id: 'start', heading: 'Start here',
      items: [
        {
          name: 'Engine for new chats',
          sub: 'A new chat starts on this engine and keeps it.',
          info: `Only engines found on this computer are offered. ${ALPHA_NOTE}`,
          control: { type: 'dropdown', key: 'defaultProvider', options: engines },
          shown: Object.keys(engines).length > 1,
        },
        {
          name: 'Model',
          sub: 'New chats start with this model.',
          info: input.catalog.length === 0
            ? 'The list comes from Claude Code itself once a chat has run. Automatic is the model your Claude account picks.'
            : 'Automatic is the model your Claude account picks. A chat can change it in the message box.',
          control: { type: 'dropdown', key: 'model', options: modelOptions(input) },
        },
        {
          name: 'Thinking',
          sub: 'How long Holista thinks before it answers.',
          info: 'Longer thinking gives more careful answers and uses more of your plan. The message box can change it for one chat.',
          /* Four rungs, matching the composer exactly: a picker that cannot show its own stored value rewrites it. */
          control: { type: 'dropdown', key: 'effort', options: { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra' } },
        },
      ],
    },
    {
      id: 'conversations', heading: 'Conversations',
      items: [
        { name: 'Context awareness', sub: 'Send the note you have open and the text you selected.', control: { type: 'toggle', key: 'contextAwareness' } },
        { name: 'Details in the message box', sub: 'The model, thinking time and plan use, under the box.', info: 'Off keeps the box simple. Choose Show details from the runtime menu under the message box.', control: { type: 'toggle', key: 'showComposerDetails' } },
        { name: 'Simple mode', sub: 'Hide the AI\'s working steps: tools, commands, code.', info: 'Answers, questions for your OK, helpers and errors always show. Nothing is lost: off shows every step again. The Simple chip in the message box switches this too.', control: { type: 'toggle', key: 'simpleMode' } },
        { name: 'Mark the tab', sub: 'A dot on the chat tab when an answer is ready.', info: 'Only while you are looking elsewhere. It clears when you come back.', control: { type: 'toggle', key: 'finishBadge' } },
        { name: 'Chime when ready', sub: 'Two quiet notes when an answer is ready.', info: 'Only while you are looking elsewhere.', control: { type: 'toggle', key: 'finishChime' } },
        { name: 'Open bots in', sub: 'Where a bot\'s chat opens from the Bots tab.', control: { type: 'dropdown', key: 'botsOpenIn', options: { main: 'A tab', sidebar: 'Right sidebar' } } },
        { name: 'Browser for links', sub: 'Where a link in an answer opens.', info: browserInfo(input.browser), control: { type: 'dropdown', key: 'webBrowser', options: browserOptions(input.settings.webBrowser, input.browser) } },
        { name: 'Claude in Chrome', sub: 'Bots can open, read and click pages in your Chrome.', info: 'Off until you turn it on. It works in your own Chrome, with your sign-ins (Claude Code chats, the Claude extension). Each step asks first, as your mode says. A bot stops before a password or key and hands over.', control: { type: 'toggle', key: 'chromeInChats' } },
        { name: 'Browser in Codex chats', sub: 'Codex bots can open, read and click pages.', info: 'Off until you turn it on. Codex has no browser here, so the plugin starts a Chrome window with an empty profile (Playwright, needs Node.js). Every step asks first; a bot stops before a password or key. Works best with Claude.', control: { type: 'toggle', key: 'browserInCodex' } },
        { name: 'Computer use', sub: 'Bots can see and use the apps on this computer.', info: `Off until you turn it on. Every step asks first. ${REACH_BY_PROVIDER.computer}`, control: { type: 'toggle', key: 'computerUse' } },
      ],
    },
    {
      id: 'bots', heading: 'Bots',
      items: [
        { name: 'Bots list', sub: 'Big faces with each bot\'s role, or one dense line per row.', info: 'Comfortable shows each bot\'s face large, its role and its last line, and the time. Compact shows one dense line per bot and per session, its state as a small shape.', control: { type: 'dropdown', key: 'botListStyle', options: { comfortable: 'Comfortable', compact: 'Compact' } } },
        { name: 'Bot faces', sub: 'Each bot as a filled shape or as an outline.', control: { type: 'dropdown', key: 'botFaceLook', options: { filled: 'Filled', outline: 'Outline' } } },
        { name: 'Light on faces', sub: 'Soft light and a shine, so a filled face looks round.', control: { type: 'toggle', key: 'botFaceLight' } },
        { name: 'Shadow under faces', sub: 'A soft shadow, so each face sits on the page.', control: { type: 'toggle', key: 'botFaceShadow' } },
        { name: 'Call at the top', sub: 'During a voice call, a small island above every app.', info: 'It shows the bot, what it is doing and the words spoken, with buttons for voice and speed, the transcript, mute and hang up. Drag it anywhere; double-click it to put it back at the top. Computers only.', control: { type: 'toggle', key: 'callIsland' } },
      ],
    },
    {
      id: 'phone', heading: 'Phone',
      items: [
        {
          name: 'Continue chats on your phone',
          sub: 'Pick up a chat in the Claude app on your phone.',
          info: 'Each chat gets a button that hands it to Claude Code with Remote Control on. Needs a Claude Pro, Max, Team or Enterprise plan, signed in with your Claude account. With ICOR Terminal it waits for Enter.',
          control: { type: 'toggle', key: 'remoteControl' },
        },
      ],
    },
    {
      id: 'saved', heading: 'Saved conversations',
      items: [
        { name: 'Save chats without a bot', sub: 'Keep every chat as a note, not only a bot\'s.', info: 'A bot\'s conversation is always kept. A saved chat links to the notes it named and can be picked up again.', control: { type: 'toggle', key: 'archiveEnabled' } },
        { name: 'Keep saved chats for', sub: 'How long chats without a bot are kept.', info: 'A bot\'s conversation is never deleted.', control: { type: 'days', key: 'archiveRetentionDays' } },
      ],
    },
    {
      id: 'adv-programs', heading: 'Programs', adv: true,
      items: [
        { name: 'Claude Code location', sub: 'Empty: found by itself.', info: 'Obsidian started from the Dock does not get your terminal\'s PATH, so Holista repairs it before looking.', control: { type: 'text', key: 'cliPath', placeholder: '/usr/local/bin/claude' } },
        { name: 'Codex location', sub: 'Empty: found by itself. Sign in with codex login.', info: 'Holista never signs in to Codex for you and holds no key.', control: { type: 'text', key: 'codexPath', placeholder: '/usr/local/bin/codex' } },
        { name: 'Extra PATH entries', sub: 'One folder per line, searched after your own PATH.', control: { type: 'textarea', key: 'extraPath', rows: 3 } },
        {
          name: 'Key from my environment',
          sub: 'Use a key set up outside Obsidian, billed per message.',
          info: 'Off: Claude Code starts without ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or CLAUDE_CODE_OAUTH_TOKEN, so it uses your own sign-in. Turn on only if you set up a key on purpose.',
          control: { type: 'toggle', key: 'allowEnvApiKey' },
        },
      ],
    },
    {
      id: 'adv-permissions', heading: 'Permissions', adv: true,
      items: [
        {
          name: 'Ask before changes',
          sub: 'How a new chat asks before it changes your notes.',
          info: 'Ask is the safe one. Plan only plans. Auto-accept edits changes notes without asking. Bypass runs every tool without asking.',
          /* Bypass is offered and is still not the shipped default. */
          control: {
            type: 'dropdown', key: 'defaultPermissionMode',
            options: { plan: 'Plan only', default: 'Ask (recommended)', acceptEdits: 'Auto-accept edits', bypassPermissions: 'Bypass, no prompts' },
          },
        },
      ],
    },
    {
      id: 'adv-folders', heading: 'Folders', adv: true,
      items: [
        {
          name: 'Folder for conversations',
          sub: 'Where chats are kept as notes, by year and month.',
          info: `Empty uses ${input.defaultArchiveFolder}. A bot's conversation is one note a day; saved chats sit beside it.`,
          control: { type: 'folder', key: 'archiveFolder', placeholder: input.defaultArchiveFolder },
        },
      ],
    },
  ];
}

/** Every persisted key the table covers, in order. The coverage gate reads this. */
export function controlKeys(groups: readonly GroupDefinition[]): SettingKey[] {
  const keys: SettingKey[] = [];
  for (const g of groups) for (const item of g.items) keys.push(item.control.key);
  return keys;
}

/** A non-negative whole number of days, or a message saying why not. */
export function validateRetention(value: unknown): string | undefined {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
  return Number.isFinite(n) && n >= 0 && Number.isInteger(n) ? undefined : 'Use zero or a whole number of days.';
}

/* ─── Obsidian 1.13+'s settings search (1.7.3, kit 1.1.4's searchableSettings) ─────────────────────────────────── */

/** One setting as Obsidian's search lists it: the page's name and subline, and the control Obsidian draws in a result. */
export interface SearchRowDef {
  name: string;
  sub?: string;
  aliases?: string[];
  control?: { type: string; key: string } & Record<string, unknown>;
  visible?: boolean;
}

/** The control Obsidian draws for a row in a search result, read and written through the tab's getControlValue and
 *  setControlValue (the same setter the page uses). */
function searchControl(c: ControlSpec, settings: ChatSettings): SearchRowDef['control'] {
  switch (c.type) {
    case 'toggle': return { type: 'toggle', key: c.key };
    case 'text': return { type: 'text', key: c.key, ...(c.placeholder ? { placeholder: c.placeholder } : {}) };
    case 'textarea': return { type: 'textarea', key: c.key };
    case 'dropdown': return { type: 'dropdown', key: c.key, options: c.options };
    case 'folder': return { type: 'folder', key: c.key, ...(c.placeholder ? { placeholder: c.placeholder } : {}) };
    case 'days': return { type: 'dropdown', key: c.key, options: Object.fromEntries(retentionOptions(Number(settings[c.key]) || 0)) };
  }
}

/** Every setting the page shows, for the search: each table row with its control, and the rows the sections draw
 *  (the engine, your own key, the phone, voice calls, connectors) by name. `desktop`: the rows only a computer shows. */
export function searchRows(input: DefinitionInput, desktop: boolean): SearchRowDef[] {
  const rows: SearchRowDef[] = [];
  const named = (w: { name: string; sub?: string }, visible = true, aliases?: string[]): SearchRowDef =>
    ({ name: w.name, ...(w.sub ? { sub: w.sub } : {}), ...(aliases ? { aliases } : {}), visible });
  rows.push(named(COPY.engine, true, ['Claude Code', 'Codex', 'Ready', 'Sign in', 'Install']));
  rows.push(named(COPY.engineChoice, desktop, ['My plan', 'My own key', 'API key', 'Subscription']));
  for (const g of settingDefinitions(input)) {
    if (g.id === 'phone') {
      rows.push(named(COPY.phoneReach, desktop, ['Phone', 'iPhone', 'Android']), named(COPY.phonePair, desktop, ['QR code', 'Pair']));
      rows.push(named(COPY.tailscale, desktop, ['Tailscale', 'Away from home', 'VPN']));
    }
    if (g.id === 'saved') {
      rows.push(named(COPY.voiceOn, true, ['ElevenLabs', 'Voice', 'Call']), named(COPY.voiceDefault, true));
      rows.push(named(COPY.connectors, true, ['Needs you', 'Added here', 'Add a connector']));
      rows.push(named(COPY.keys, true, ['API key', 'Add a key', 'Higgsfield', 'ElevenLabs']));
    }
    const shownHere = !(g.id === 'adv-programs' || g.id === 'phone') || desktop;
    for (const item of g.items) {
      rows.push({
        name: item.name,
        ...(item.sub ? { sub: item.sub } : {}),
        control: searchControl(item.control, input.settings),
        visible: shownHere && item.shown !== false,
      });
    }
  }
  rows.push(named({ name: COPY.spent.name }));
  for (const w of [COPY.ownKeyProvider, COPY.ownKeyModel, COPY.dailyLimit, COPY.monthlyLimit, COPY.keysWhere, COPY.envFile, COPY.maxTokens]) rows.push(named(w));
  rows.push(named(COPY.port, desktop));
  return rows;
}
