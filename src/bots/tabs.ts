/**
 * ONE TAB PER BOT (feedback, 2026-11-30: "several tabs of the same chats").
 *
 * Obsidian restores background tabs without loading them: the leaf holds a
 * placeholder, not the chat view, until the tab is shown. Finding a bot's tab
 * by its loaded view missed every sleeping one, so opening the bot made a new
 * tab each time. A tab is matched by its saved state instead, which a
 * sleeping tab and a loaded one both carry.
 */

/** The bot a chat tab's saved state names, or null for a plain chat or another view. */
export function botIdOfViewState(viewState: unknown, chatViewType: string): string | null {
  if (!viewState || typeof viewState !== 'object') return null;
  const { type, state } = viewState as { type?: unknown; state?: unknown };
  if (type !== chatViewType || !state || typeof state !== 'object') return null;
  const bot = (state as { bot?: unknown }).bot;
  if (typeof bot !== 'string' || !bot) return null;
  // A nested session's tab is its own (1.8.0-test.3): `<bot>#<session>`.
  const nested = (state as { nested?: unknown }).nested;
  return typeof nested === 'string' && nested ? `${bot}#${nested}` : bot;
}

export interface BotTab {
  /** The bot it talks to. */
  bot: string;
  /** Loaded, not a sleeping placeholder. */
  loaded: boolean;
  /** The tab in front, or the one last used. */
  active: boolean;
  /** A turn is running in it. */
  busy: boolean;
}

/**
 * The extra tabs to close when one bot has several (made by earlier builds):
 * for each bot the tab to keep is the busy one, else the active one, else a
 * loaded one, else the first. A tab with a turn running is never closed, so
 * two busy tabs of one bot both stay. Returns indexes into `tabs`.
 */
export function extraBotTabs(tabs: readonly BotTab[]): number[] {
  const byBot = new Map<string, number[]>();
  tabs.forEach((tab, i) => {
    const list = byBot.get(tab.bot) ?? [];
    list.push(i);
    byBot.set(tab.bot, list);
  });
  const extra: number[] = [];
  for (const list of byBot.values()) {
    if (list.length < 2) continue;
    const rank = (i: number): number => {
      const t = tabs[i];
      if (!t) return 0;
      return (t.busy ? 8 : 0) + (t.active ? 4 : 0) + (t.loaded ? 2 : 0);
    };
    let keep = list[0] ?? 0;
    for (const i of list) if (rank(i) > rank(keep)) keep = i;
    for (const i of list) if (i !== keep && !tabs[i]?.busy) extra.push(i);
  }
  return extra.sort((a, b) => a - b);
}

/** The bot a tab key names: `holista#q1-ideas` → `holista` (1.8.0-test.7: a bot's sessions share its one tab). */
export function botOfKey(key: string): string {
  return key.split('#')[0] ?? key;
}
