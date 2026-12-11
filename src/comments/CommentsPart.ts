/* COMMENTS, ICOR Agents' part of Context for the note in front (2.2.0). Its comment threads, open ones first, each with
 * its first words and its state (waiting for the bot, answered, words changed); a click goes to the place and opens
 * the thread. The resolved ones follow, folded under their own heading. With none yet, a line says how to start one. */

import { TFile } from 'obsidian';
import { contextPart, kitGroup, kitNote, kitRow, type ContextPartHandle } from '../icor-kit';
import type IcorChatPlugin from '../main';
import { findAnchor, threadFirstWords, threadStateWords } from './threads';
import type { CommentThread } from './threads';

export function startCommentsPart(plugin: IcorChatPlugin, go: (t: CommentThread) => void): ContextPartHandle | null {
  const store = plugin.commentThreads;
  if (!store) return null;
  const part = contextPart(plugin, {
    id: 'chat-comments',
    label: 'Comments',
    views: ['markdown'],
    order: 40,
    applies: (ctx) => ctx.file?.extension === 'md',
    label2: (ctx) => {
      const n = ctx.file ? store.openFor(ctx.file.path).length : 0;
      return n ? `Comments · ${n} open` : 'Comments';
    },
    title: (ctx) => `Comments on ${ctx.file?.basename ?? 'this note'}`,
    render: async (el, ctx) => {
      const file = ctx.file ? plugin.app.vault.getAbstractFileByPath(ctx.file.path) : null;
      if (!(file instanceof TFile)) return;
      const all = store.forPath(file.path);
      if (!all.length) {
        kitNote(el, 'No comments on this note yet. Select words and press Comment: the thread shows here and on the note.');
        return;
      }
      const text = await plugin.app.vault.cachedRead(file);
      const open = all.filter((t) => t.state !== 'resolved');
      const done = all.filter((t) => t.state === 'resolved');
      const row = (rows: HTMLElement, t: CommentThread): void => {
        const found = !t.gone && findAnchor(text, t.anchor) !== null;
        kitRow(rows, {
          id: `comment:${t.id}`,
          title: threadFirstWords(t, 80),
          sub: `${threadStateWords(t, found)} · ${t.chatLabel}`,
          glyph: { icon: t.state === 'resolved' ? 'check' : found ? 'message-square' : 'message-square-dashed' },
          meta: String(t.messages.length),
          onOpen: () => go(t),
          hints: '↵:go to it;esc:back',
        });
      };
      if (open.length) {
        const g = kitGroup(el, { id: 'chat-comments-open', title: 'Open', count: open.length, icon: 'message-square', open: true });
        for (const t of open) row(g.rows, t);
      }
      if (done.length) {
        const g = kitGroup(el, { id: 'chat-comments-resolved', title: 'Resolved', count: done.length, icon: 'check', open: false });
        for (const t of done) row(g.rows, t);
      }
    },
  });
  return part;
}
