/* THE SETTINGS PAGE'S WORDS AND STATES (1.7.0), with no Obsidian import, so the tests hold them to the INKLINER
 * rules: a label of two to four words, a subline of one line (at most 70 characters), an "i" of at most 240, and no
 * jargon outside Advanced. The rows of `definitions.ts` carry their own words; this file has the rest: the header,
 * the engine block, the phone, voice and connector words, and the pure functions that pick a block's state. */

import type { Detection } from '../provider/types';

export const PLUGIN_TITLE = 'ICOR Agents';
export const PLUGIN_LEDE = 'Talk with your bots about your notes.';
export const HEADER_LINKS = [
  { label: 'How it works', href: 'https://myicor.com/obsidian' },
  { label: 'What\'s new', href: 'https://github.com/myICOR/icor-for-life-chat/releases' },
];
export const TERMINAL_ID = 'icor-for-life-terminal';

/** A row's words: `adv` marks one inside Advanced, where technical words may stand. */
export interface Words { name: string; sub?: string; info?: string; adv?: boolean }

export const COPY = {
  engine: { name: 'AI engine', info: 'Holista answers with your own Claude plan through Claude Code on this computer. Nothing is billed per message, and your sign-in never leaves this computer.' },
  engineChoice: { name: 'Engine', sub: 'Your Claude plan, or your own key billed per message.' },
  ownKeyProvider: { name: 'Key from', sub: 'Which service your own key is for.' },
  ownKeyModel: { name: 'Model for your key', sub: 'The model your own key answers with.' },
  spent: { name: 'Spent with your key', sub: 'Counting…' },
  dailyLimit: { name: 'Daily limit', sub: 'No answer goes out once today has cost this much. 0: none.' },
  monthlyLimit: { name: 'Monthly limit', sub: 'The same for the month, apart from your provider\'s own.' },
  keysWhere: { name: 'Where keys are kept', sub: 'Obsidian\'s keychain on this device, or a file in the vault.', adv: true },
  envFile: { name: 'Key file', sub: 'A file in the vault, one key per line.', adv: true, info: 'One variable per line as name=value. Holista rewrites only its own lines and leaves the rest as it was.' },
  maxTokens: { name: 'Longest answer', sub: 'The most an own-key answer may write, in tokens.', adv: true },
  // Phone
  phoneReach: { name: 'Let my phone reach this computer', sub: 'Use your bots from your phone; this computer does the work.' },
  phonePair: { name: 'Pair a phone', sub: 'Scan a code with your phone\'s camera. One code per phone.' },
  tailscale: { name: 'Also through Tailscale', sub: 'Reach this computer from anywhere, not only at home.' },
  port: { name: 'Port', sub: 'Change it only when another app uses this one.', adv: true, info: 'Pair your phone again after changing it.' },
  // Voice
  voiceOn: { name: 'Voice calls', sub: 'Call a bot and talk to it. Uses your ElevenLabs account.' },
  voiceDefault: { name: 'Voices', sub: 'Click a card to make it the default voice.' },
  // Connectors
  connectors: { name: 'Connectors', sub: 'Tools your bots can use in other services.' },
  // Keys (1.8.0-test.34, ICOR-81)
  keys: { name: 'Keys', sub: 'Keys your bots\' scripts use for other services.' },
} satisfies Record<string, Words>;

/** The words that never stand outside Advanced or an "i" (INKLINER's list, as the kit's `jargonIn`). */
export const JARGON = ['env', 'data.json', 'keychain id', 'CLI', 'PATH', 'runtime', 'schema', '_System', 'IMAP', 'TLS', 'iCal', 'ICS', 'webcal', 'client ID', 'SVG', 'JSON', 'Electron', 'WebGL', 'DOM', 'pty', 'MCP', 'API'];

/** The jargon words a text uses, matched as whole words. */
export function jargonUsed(text: string): string[] {
  return JARGON.filter((w) => new RegExp(`(^|[^A-Za-z_.])${w.replace(/[.]/g, '\\.')}($|[^A-Za-z_])`).test(text));
}

/* ─── the engine block ──────────────────────────────────────────────────────────────────────────────────────────── */

export type BlockState = 'off' | 'checking' | 'on' | 'error' | 'partial';
export type EngineAction = 'test' | 'install' | 'signin' | 'recheck' | null;

export interface EngineInput {
  desktop: boolean;
  /** The member's choice on this device. */
  choice: 'claude-code' | 'own-key';
  claude?: Detection | null;
  codex?: Detection | null;
  /** What the last session said it signed in with. */
  authSource?: 'subscription' | 'api-key' | 'unknown';
  /** A turn failed for want of a sign-in. */
  signInFailed?: boolean;
  /** Whether a key for the own-key provider is saved; null while it is read. */
  keySaved?: boolean | null;
  keyProvider?: string;
  /** On a phone: the paired computer's name. */
  pairedWith?: string | null;
}

export interface EngineView { state: BlockState; status: string; action: EngineAction; chips: string[] }

/** The engine block's state, status line, one button and chips, from what is known. Pure. */
export function engineView(i: EngineInput): EngineView {
  const chips: string[] = [];
  if (i.desktop && i.codex !== undefined) chips.push(`Codex · alpha · ${i.codex?.found ? 'found' : 'not found'}`);
  if (!i.desktop && i.pairedWith) return { state: 'on', status: `Ready · ${i.pairedWith} answers, on your own plan`, action: null, chips: [] };
  if (i.choice === 'own-key' || !i.desktop) {
    const who = i.keyProvider ?? 'Anthropic';
    if (i.keySaved === null || i.keySaved === undefined) return { state: 'checking', status: 'Checking your key…', action: null, chips };
    return i.keySaved
      ? { state: 'on', status: `Ready · your own ${who} key, billed per message`, action: 'test', chips }
      : { state: 'off', status: `Not set up · paste your ${who} key`, action: null, chips };
  }
  const c = i.claude;
  if (c === undefined || c === null) return { state: 'checking', status: 'Looking for Claude Code…', action: null, chips };
  if (!c.found) return { state: 'off', status: 'Not set up · Claude Code isn\'t on this computer yet', action: 'recheck', chips };
  const version = c.version ? ` ${c.version}` : '';
  if (i.signInFailed) return { state: 'error', status: 'Claude Code isn\'t signed in. Sign in once with your Claude account.', action: 'signin', chips };
  if (i.authSource === 'api-key') return { state: 'partial', status: `Ready · Claude Code${version} uses a key, billed per message`, action: 'test', chips };
  return { state: 'on', status: `Ready · your Claude plan through Claude Code${version}`, action: 'test', chips };
}

export const ENGINE_ACTION_LABEL: Record<Exclude<EngineAction, null>, string> = {
  test: 'Test',
  install: 'Install Claude Code',
  signin: 'Sign in',
  recheck: 'Check again',
};

/* ─── connectors ────────────────────────────────────────────────────────────────────────────────────────────────── */

const KNOWN_NAMES: Record<string, string> = {
  obsidian: 'Obsidian (built in)',
  'computer-use': 'Computer use',
  'amplitude-eu': 'Amplitude (EU)',
  node_repl: 'Node',
  github: 'GitHub',
  gmail: 'Gmail',
  clickup: 'ClickUp',
  hubspot: 'HubSpot',
  elevenlabs: 'ElevenLabs',
  bigquery: 'BigQuery',
  readwise: 'Readwise',
};

/** A connector's name as a member reads it: no plugin or account prefix, words for ids. Pure. */
export function friendlyConnector(id: string): string {
  const bare = id.replace(/^plugin:[^:]+:/, '').replace(/^claude[._ -]?ai[._ ]+/i, '').trim();
  const known = KNOWN_NAMES[bare.toLowerCase()];
  if (known) return known;
  const words = bare.replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!words) return id;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export type ConnectorStatus = 'connected' | 'failed' | 'needs-auth' | 'pending' | 'disabled' | 'later' | 'codex';
export interface ConnectorRow { id: string; name: string; from: string; status: ConnectorStatus }

export const CONNECTOR_STATUS: Record<ConnectorStatus, string> = {
  connected: 'Ready',
  failed: 'Didn\'t connect',
  'needs-auth': 'Needs signing in',
  pending: 'Connecting',
  disabled: 'Off',
  later: 'From the next chat',
  codex: 'In Codex chats',
};

/** The connectors in three piles: the ones that need the member, the ready ones, and the rest. Pure. */
export function connectorPiles(rows: readonly ConnectorRow[]): { needs: ConnectorRow[]; ready: ConnectorRow[]; rest: ConnectorRow[] } {
  const byName = (a: ConnectorRow, b: ConnectorRow) => (a.id === 'obsidian' ? -1 : b.id === 'obsidian' ? 1 : a.name.localeCompare(b.name));
  const sorted = [...rows].sort(byName);
  return {
    needs: sorted.filter((r) => r.status === 'needs-auth' || r.status === 'failed'),
    ready: sorted.filter((r) => r.status === 'connected'),
    rest: sorted.filter((r) => r.status !== 'needs-auth' && r.status !== 'failed' && r.status !== 'connected'),
  };
}

/* ─── saved chats ───────────────────────────────────────────────────────────────────────────────────────────────── */

/** The choices for how long saved chats are kept: Forever (0), a month, three months, a year, and the stored value. */
export function retentionOptions(stored: number): Array<[string, string]> {
  const options: Array<[string, string]> = [['0', 'Forever'], ['30', '30 days'], ['90', '90 days'], ['365', 'A year']];
  if (!options.some(([v]) => Number(v) === stored)) options.push([String(stored), `${stored} days`]);
  return options;
}
