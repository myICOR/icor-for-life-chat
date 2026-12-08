/* A BOT'S FACE ON ITS TAB (0.28.1). A bot's chat tab shows the bot's still
 * face in its colour (feedback, 2026-11-30: "the small icon for the tab with the
 * bot chat shows a static version of the bot shape and color"). Obsidian
 * draws a tab it has not loaded yet from the icon id it saved with the
 * layout, before the plugin has read any bot, so every face icon is also
 * kept in this vault's local storage and registered again first thing at
 * load: a tab still asleep after a restart shows its bot's face, not a ghost. */

import { addIcon } from 'obsidian';
import type { App } from 'obsidian';
import { faceIconSvg, hash } from './face';
import type { Bot } from './format';

const KEY = 'icor-chat-bot-icons';
/** Enough for every bot and the looks it had lately; older ones go first. */
const KEEP = 80;

function stored(app: App): Record<string, string> {
  const raw: unknown = app.loadLocalStorage(KEY);
  return raw && typeof raw === 'object' ? (raw as Record<string, string>) : {};
}

/** The icon id for a bot's look: it changes when the face does, so a tab draws the new one. Null for a bot with a picture. */
export function botTabIconId(bot: Pick<Bot, 'name' | 'face' | 'color' | 'eyes' | 'avatar' | 'lead'>): string | null {
  if (bot.avatar) return null;
  return `aic-bot-face-${hash([bot.name, bot.face ?? '', bot.color ?? '', bot.eyes ?? '', bot.lead ? 'lead' : ''].join('|')).toString(36)}`;
}

/** Registers the bot's face as an icon (and keeps it for the next start); returns its id, or null for a bot with a picture. */
export function registerBotTabIcon(app: App, bot: Bot): string | null {
  const id = botTabIconId(bot);
  if (!id) return null;
  const svg = faceIconSvg(bot.name, bot.face, bot.color, bot.eyes, bot.lead);
  addIcon(id, svg);
  const all = stored(app);
  if (all[id] !== svg) {
    delete all[id];
    all[id] = svg;
    const ids = Object.keys(all);
    for (const old of ids.slice(0, Math.max(0, ids.length - KEEP))) delete all[old];
    app.saveLocalStorage(KEY, all);
  }
  return id;
}

/** Every face icon kept from before, registered again: call it first thing at load. */
export function restoreBotTabIcons(app: App): void {
  for (const [id, svg] of Object.entries(stored(app))) if (id.startsWith('aic-bot-face-') && typeof svg === 'string') addIcon(id, svg);
}

/**
 * Chat tabs Obsidian has not loaded yet (it defers background tabs): each
 * one that talks to a bot gets the bot's face and name in its header, and a
 * plain chat its own icon and title, without loading the chat. The
 * placeholder's `icon` and `title` are not public API, so this does nothing
 * when they are not there.
 */
export function paintSleepingTabs(app: App, viewType: string, botById: (id: string) => Bot | null, nestedName?: (bot: string, nested: string) => string | null): void {
  app.workspace.iterateAllLeaves((leaf) => {
    const lazy = leaf as unknown as { isDeferred?: boolean; updateHeader?: () => void };
    if (!lazy.isDeferred || leaf.view.getViewType() !== viewType) return;
    const view = leaf.view as unknown as { icon?: unknown; title?: unknown; state?: { bot?: unknown; nested?: unknown } };
    if (typeof view.icon !== 'string') return;
    const id = typeof view.state?.bot === 'string' ? view.state.bot : null;
    const bot = id ? botById(id) : null;
    const icon = bot ? (registerBotTabIcon(app, bot) ?? 'bot') : id ? 'bot' : 'messages-square';
    // A sleeping nested session's tab says its name too, as it does awake (1.8.0-test.5).
    const nested = id && typeof view.state?.nested === 'string' && nestedName ? nestedName(id, view.state.nested) : null;
    const title = `${bot?.name ?? (id ?? 'Agents')}${nested ? ` · ${nested}` : ''}`;
    if (view.icon === icon && view.title === title) return;
    view.icon = icon;
    if (typeof view.title === 'string') view.title = title;
    lazy.updateHeader?.();
  });
}
