/* "WORK FROM LINEAR" IN THE SETTINGS (1.8.0-test.14, ICOR-40): one row per bot with its own Linear connector, a toggle
 * that turns its inbox check off or on, and when it last checked. Shown only when a bot has one. */

import { empty, group, toggleRow } from '../icor-kit';
import type { Setting } from 'obsidian';
import { checkedWords } from '../linear/inbox';
import type IcorChatPlugin from '../main';

export class LinearInboxSection {
  private host: HTMLElement | null = null;
  private listening = false;

  constructor(private readonly plugin: IcorChatPlugin) {}

  render(into: HTMLElement): void {
    this.host = into;
    if (!this.listening) {
      this.listening = true;
      const repaint = (): void => {
        if (this.host?.isConnected) this.paint();
      };
      this.plugin.linearListeners.add(repaint);
      this.plugin.connectors.on('changed', repaint);
    }
    this.paint();
  }

  private paint(): void {
    const container = this.host;
    if (!container) return;
    container.empty();
    const inboxes = this.plugin.linearInbox.inboxes();
    if (!inboxes.length) return;
    const g = group(container, {
      name: 'Work from Linear',
      lede: 'A mention, an assignment or a delegation in Linear opens the bot\'s chat on it.',
      info: 'While Obsidian is open, each bot with its own Linear connector checks its own Linear inbox about once a minute, with its own key. The work opens in the issue\'s nested session (one whose name has the issue\'s id) or the main chat, in the background. The bot\'s answer is posted on the issue as its own comment and the notification is marked read. After Obsidian was closed it catches up; it never acts on anything older than the bot\'s connector.',
    });
    if (!inboxes.length) empty(g.body, { title: 'No bot has its own Linear connector', text: 'Ask a bot to connect Linear in its chat.' });
    const now = Date.now();
    for (const b of inboxes) {
      const sub = b.on ? (b.problem ? `${checkedWords(b.lastCheck, now)} · ${b.problem}` : `${checkedWords(b.lastCheck, now)} · with ${b.connector.name}`) : `Off · ${b.connector.name}`;
      toggleRow<Setting>(g.body, {
        name: `${b.name} checks Linear`,
        sub: sub.length > 110 ? `${sub.slice(0, 109)}…` : sub,
        value: b.on,
        onChange: (v) => void this.plugin.linearInbox.setOn(b.id, v),
      });
    }
  }
}
