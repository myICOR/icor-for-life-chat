/* THE SESSION MENU (1.8.0-test.24, ICOR-73): one menu for a session, from the Bots tab (right-click a session row or
 * the bot's row for its main chat) and from the header's switcher (right-click a row, or its dots). Open, Pin P,
 * Rename R, Archive A, Delete D; the keys are shown quietly at the right and work while the menu is open. Delete is in
 * the text colour (INKLINERL: red is not a state here); it asks first only while the session runs. */

import { sessionKind } from '../bots/tree';
import { Menu, Platform } from 'obsidian';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME } from '../constants';
import { menuActionOfKey, sessionMenu } from '../bots/sessionList';
import type { SessionAction } from '../bots/sessionList';
import { parseKey } from '../bots/sessions';
import type IcorChatPlugin from '../main';
import { winOf } from './dom';

export interface SessionMenuAt { x: number; y: number }

/** Show the menu for a session key (a bot's id for its main chat, `<bot>#<id>` for a nested session). */
export function showSessionMenu(plugin: IcorChatPlugin, key: string, at: SessionMenuAt, after?: (action: SessionAction) => void, docOf?: Document, onHidden?: () => void): Menu | null {
  const k = parseKey(key);
  if (!k.bot) return null;
  const main = k.nested === null;
  const n = k.nested ? plugin.bots.nested(k.bot, k.nested) : null;
  const items = sessionMenu({ main, pinned: plugin.bots.isPinned(key), archived: plugin.bots.isArchived(key), closed: typeof n?.closedAt === 'number', project: !!n && sessionKind(n) === 'project' });
  const menu = new Menu();
  const doc = docOf ?? activeDocument;
  const run = (id: SessionAction): void => {
    void plugin.sessionAction(key, id);
    after?.(id);
  };
  /* With Obsidian's native menus (macOS, Appearance → Native menus) a title is plain text and the OS draws the menu: the
     key caps cannot be drawn, and the OS's own type-to-select already runs Open, Pin, Rename, Archive and Delete by
     their first letters. */
  const native = isNativeMenus(plugin);
  for (const it of items) {
    if (it.id === 'delete') menu.addSeparator();
    menu.addItem((i) => {
      if (native) i.setTitle(it.title);
      else {
        const title = winOf(doc).createFragment();
        const row = title.createSpan({ cls: 'aic-menu-row' });
        row.createSpan({ cls: 'aic-menu-row__title', text: it.title });
        row.createSpan({ cls: 'aic-menu-row__key ik-key', text: it.key });
        i.setTitle(title);
      }
      i.setIcon(it.icon).onClick(() => run(it.id));
    });
  }
  const dom = (menu as unknown as { dom?: HTMLElement }).dom;
  dom?.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
  dom?.addClass('aic-session-menu');
  /* The keys while the menu is open: before Obsidian's own handling, so P never types into a field behind it. */
  const onKey = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.key === 'Enter') return;
    const id = menuActionOfKey(items, e.key);
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    menu.hide();
    run(id);
  };
  /* Obsidian keeps one hide callback per menu: every clean-up goes in this one, and a caller's own goes through `onHidden`. */
  if (!native) doc.addEventListener('keydown', onKey, true);
  menu.onHide(() => {
    doc.removeEventListener('keydown', onKey, true);
    onHidden?.();
  });
  menu.showAtPosition(at, doc);
  return menu;
}

/** Whether Obsidian draws its menus natively (the OS menu, plain-text titles). */
function isNativeMenus(plugin: IcorChatPlugin): boolean {
  const vault = plugin.app.vault as unknown as { getConfig?: (k: string) => unknown };
  return Platform.isMacOS && vault.getConfig?.('nativeMenus') === true;
}
