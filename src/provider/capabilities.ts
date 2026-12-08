/* WHAT EACH AI APP CAN DO HERE, in one place (1.8.0-test.3).
 *
 * Feedback, 3 Dec 2026 (09 AI/Decisions.md): the plugin is open to every AI app,
 * with features locked by what each can do, greyed out with one line naming
 * the app that has them; never a brand lock ("I can always say 'works best
 * with Claude'"). The interface reads its locks from this table, the bots'
 * instructions say what they can start from it, and the comparison table for
 * members is generated from it (tools/provider-features.mjs). */

export type Support = 'yes' | 'partly' | 'no';
/** Why a feature is missing or partial: the app itself lacks it, the plugin has not built it, or it is built and not tested. */
export type Why = 'the app' | 'not built' | 'untested';

export interface Capability {
  support: Support;
  /** A few words for a member. */
  note: string;
  /** For "no" and "partly": where the gap is. */
  why?: Why;
}

export type Feature =
  | 'chat' | 'vault tools' | 'bots' | 'subagents' | 'nested sessions' | 'bot starts a nested session'
  | 'group sessions' | 'switch in a session' | 'images' | 'voice' | 'background tasks' | 'effort levels';

export const FEATURES: readonly Feature[] = ['chat', 'vault tools', 'bots', 'subagents', 'nested sessions', 'bot starts a nested session', 'group sessions', 'switch in a session', 'images', 'voice', 'background tasks', 'effort levels'];

/** The apps a member can connect, as the composer names them. */
export const APPS: ReadonlyArray<{ id: 'claude' | 'codex' | 'own-key'; name: string }> = [
  { id: 'claude', name: 'Claude (Claude Code)' },
  { id: 'codex', name: 'ChatGPT (Codex)' },
  { id: 'own-key', name: 'Your own API key (phone and tablet)' },
];

export const CAPABILITIES: Readonly<Record<'claude' | 'codex' | 'own-key', Readonly<Record<Feature, Capability>>>> = {
  claude: {
    chat: { support: 'yes', note: 'on your Claude plan' },
    'vault tools': { support: 'yes', note: 'read, write, Obsidian tools' },
    bots: { support: 'yes', note: 'role, memory, skills, journal' },
    subagents: { support: 'yes', note: 'helpers you can follow in the chat' },
    'nested sessions': { support: 'yes', note: 'named, resumable' },
    'bot starts a nested session': { support: 'yes', note: 'start_nested_session tool' },
    'group sessions': { support: 'yes', note: 'each bot in its own session' },
    'switch in a session': { support: 'yes', note: 'model live; another app takes over with the conversation' },
    images: { support: 'yes', note: 'pictures you send' },
    voice: { support: 'yes', note: 'calls with your bots' },
    'background tasks': { support: 'yes', note: 'shown until they end' },
    'effort levels': { support: 'yes', note: 'from the next message' },
  },
  codex: {
    chat: { support: 'yes', note: 'on your ChatGPT plan' },
    'vault tools': { support: 'yes', note: 'read, write, Obsidian tools' },
    bots: { support: 'yes', note: 'role, memory, skills, journal' },
    subagents: { support: 'partly', note: 'Codex\'s own helpers, shown as chips; Codex offers its helper tool in some conversations only', why: 'the app' },
    'nested sessions': { support: 'yes', note: 'named, resumable' },
    'bot starts a nested session': { support: 'yes', note: 'start_nested_session tool' },
    'group sessions': { support: 'yes', note: 'each bot in its own session' },
    'switch in a session': { support: 'yes', note: 'model live; another app takes over with the conversation' },
    images: { support: 'yes', note: 'pictures you send' },
    voice: { support: 'partly', note: 'calls run through your lead', why: 'untested' },
    'background tasks': { support: 'partly', note: 'helpers yes; shell tasks are not shown as running', why: 'not built' },
    'effort levels': { support: 'yes', note: 'from the next message' },
  },
  'own-key': {
    chat: { support: 'yes', note: 'billed to your key' },
    'vault tools': { support: 'partly', note: 'read and write notes; no Obsidian tools', why: 'not built' },
    bots: { support: 'yes', note: 'role, memory, skills' },
    subagents: { support: 'no', note: 'works best with Claude', why: 'the app' },
    'nested sessions': { support: 'no', note: 'no resumable sessions', why: 'the app' },
    'bot starts a nested session': { support: 'no', note: 'no tool for it', why: 'not built' },
    'group sessions': { support: 'no', note: 'not on the phone yet', why: 'not built' },
    'switch in a session': { support: 'partly', note: 'model only', why: 'not built' },
    images: { support: 'yes', note: 'pictures you send' },
    voice: { support: 'no', note: 'calls run on the computer', why: 'not built' },
    'background tasks': { support: 'no', note: 'none', why: 'the app' },
    'effort levels': { support: 'no', note: 'set by the model', why: 'the app' },
  },
};

/** Whether an app does a feature (yes or partly). */
export function can(app: string, feature: Feature): boolean {
  const row = (CAPABILITIES as Record<string, Record<Feature, Capability> | undefined>)[app];
  return !!row && row[feature].support !== 'no';
}

/** The line a locked feature shows: what is missing, and who has it. */
export function lockLine(app: string, feature: Feature): string | null {
  if (can(app, feature)) return null;
  const has = APPS.filter((a) => a.id !== app && can(a.id, feature)).map((a) => a.name.split(' (')[0]);
  return has.length ? `${feature[0]!.toUpperCase()}${feature.slice(1)}: with ${has.join(' or ')} (works best with Claude)` : null;
}

/** The comparison table for members, as Markdown. */
export function featureTable(): string {
  const head = `| Feature | ${APPS.map((a) => a.name).join(' | ')} |`;
  const rule = `| --- | ${APPS.map(() => '---').join(' | ')} |`;
  const rows = FEATURES.map((f) => `| ${f[0]!.toUpperCase()}${f.slice(1)} | ${APPS.map((a) => {
    const c = CAPABILITIES[a.id][f];
    return `${c.support}: ${c.note}${c.why ? ` (${c.why})` : ''}`;
  }).join(' | ')} |`);
  return [head, rule, ...rows].join('\n');
}
