/* A BOT'S FACE ON ITS TAB (0.28.1). A bot's chat tab shows the bot's still
 * face in its colour (Tom, 2026-11-30: "the small icon for the tab with the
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
export function botTabIconId(bot: Pick<Bot, 'name' | 'face' | 'color' | 'eyes' | 'avatar'>): string | null {
  if (bot.avatar) return null;
  return `aic-bot-face-${hash([bot.name, bot.face ?? '', bot.color ?? '', bot.eyes ?? ''].join('|')).toString(36)}`;
}

/** Registers the bot's face as an icon (and keeps it for the next start); returns its id, or null for a bot with a picture. */
export function registerBotTabIcon(app: App, bot: Bot): string | null {
  const id = botTabIconId(bot);
  if (!id) return null;
  const svg = faceIconSvg(bot.name, bot.face, bot.color, bot.eyes);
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
