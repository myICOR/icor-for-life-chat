/* SESSION, Holista AI's part of Context (1.8.0-test.23, ICOR-71; spec "design - Agenda and Context sidebar").
 * With a chat in front, Context shows the bot it talks to: where the session stands (working, needs you, idle), then
 * what it runs on, its files and its week; "All details" opens the full Bot details page (who it is, its face, how it
 * runs, its role, skills, journal) as a tab in the main area, where its fields have room. The old Bot details tab in the
 * right sidebar closes itself once this part is there; "Details" in the Bots tab opens the bot's chat with its Session. */
import type IcorChatPlugin from '../main';
import { VIEW_TYPE_BOT_DETAILS, VIEW_TYPE_CHAT, VIEW_TYPE_GROUP } from '../constants';
import { TFile, Notice } from 'obsidian';
import { contextPart, kitGroup, kitNote, kitRow, type ContextCtx, type ContextPartHandle } from '../icor-kit';
import { renderWeek } from '../usage/view';
import { winOf } from './dom';

/** The session's state in words, from the bot's activity (pure). */
export function sessionWords(state: string | undefined | null): string {
  if (state === 'work' || state === 'think') return 'Working';
  if (state === 'need') return 'Needs you';
  if (state === 'error') return 'Stopped';
  return 'Idle';
}

/** The bot a chat in front talks to (its view's state), or null for a room or no chat. */
export function botOf(ctx: Pick<ContextCtx, 'view' | 'viewType'>): string | null {
  if (ctx.viewType !== VIEW_TYPE_CHAT) return null;
  const v = ctx.view as { getState?(): Record<string, unknown> } | null;
  const id = v?.getState?.().bot;
  return typeof id === 'string' && id ? id : null;
}

export function startSessionPart(plugin: IcorChatPlugin): ContextPartHandle {
  const openPath = async (path: string) => {
    const f = plugin.app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile) { await plugin.app.workspace.getLeaf('tab').openFile(f); return; }
    new Notice(`${path} is not there yet.`);
  };
  let lastRows: Awaited<ReturnType<typeof plugin.usage.rows>> | null = null;
  const part = contextPart(plugin, {
    id: 'chat-session', label: 'Session', views: [VIEW_TYPE_CHAT, VIEW_TYPE_GROUP], order: 10, replaces: [VIEW_TYPE_BOT_DETAILS],
    label2: (ctx) => { const b = plugin.bots.byId(botOf(ctx)); return b ? `Session · ${b.name}` : 'Session'; },
    title: (ctx) => plugin.bots.byId(botOf(ctx))?.name ?? 'Session',
    render: (el, ctx) => {
      if (ctx.viewType === VIEW_TYPE_GROUP) { kitNote(el, 'An Agent Team of several bots: each bot\'s session shows with its own chat, and the team\'s projects and tasks are under the team in the Bots list.'); return; }
      const id = botOf(ctx);
      const bot = plugin.bots.byId(id);
      if (!id || !bot) { kitNote(el, 'Holista without a bot: pick a bot to see its session here.'); return; }
      const now = kitGroup(el, { id: 'chat-session-now', title: bot.lead ? `${bot.name} · Lead` : bot.name, icon: 'bot' });
      kitRow(now.rows, { id: 'session:state', title: 'Session', meta: sessionWords(plugin.bots.activity.get(id)?.state), glyph: 'none', kind: 'line' });
      kitRow(now.rows, { id: 'session:model', title: 'Model', meta: bot.models.claude ?? bot.models.codex ?? 'The engine\'s default', glyph: 'none', kind: 'line' });
      const files = kitGroup(el, { id: 'chat-session-files', title: 'Files' });
      const fileRow = (key: string, title: string, path: string, icon: string) => kitRow(files.rows, { id: `session:${key}`, title, sub: path, glyph: { icon }, path, onOpen: () => void openPath(path), hints: '↵:open;esc:back' });
      fileRow('note', 'Its note', bot.file, 'file-text');
      fileRow('memory', 'What it keeps', bot.memoryFile, 'brain');
      const newest = plugin.bots.conversationNotes(bot)[0];
      if (newest) fileRow('conversation', 'Its conversation', newest.path, 'messages-square');
      const week = kitGroup(el, { id: 'chat-session-week', title: 'This week' });
      const box = week.rows.createDiv({ cls: 'aic-usage aic-session-usage' });
      // The week as it was last read, drawn at once (no empty chart for a moment), then read again.
      if (lastRows) renderWeek(box, lastRows, bot.id);
      // Read again: drawn only when the week looks different (2.1.5), so switching to the chat never redraws the bars.
      void plugin.usage.rows().then((rows) => {
        lastRows = rows;
        const next = winOf(box).createDiv();
        renderWeek(next, rows, bot.id);
        if (next.innerHTML !== box.innerHTML) box.replaceChildren(...Array.from(next.childNodes));
      });
      kitRow(el, { id: 'session:details', title: 'All details', glyph: { icon: 'settings-2' }, kind: 'add', hints: '↵:open;esc:back',
        onOpen: () => void plugin.app.workspace.getLeaf('tab').setViewState({ type: VIEW_TYPE_BOT_DETAILS, active: true, state: { bot: id } }) });
    },
  });
  /* NO FLICKER WHILE A BOT WORKS (hotfix, Tom 9 Dec 2026: "while the ICOR Agents bots are working there is always a
     flickering of the right sidebar context"): a bot's activity fires on every step of a turn (thinking, each tool,
     each piece of text), and every one redrew the whole panel, the week's chart included, which comes back a moment
     later. The panel only shows the state as one of four words, so it redraws when that word changes; other changes
     (a bot edited, a journal written) come together into one redraw. */
  const shown = new Map<string, string>();
  const stateChanged = (): boolean => {
    let changed = false;
    for (const b of plugin.bots.bots) {
      const words = sessionWords(plugin.bots.activity.get(b.id)?.state);
      if (shown.get(b.id) !== words) { shown.set(b.id, words); changed = true; }
    }
    return changed;
  };
  stateChanged();
  let timer: number | null = null;
  const again = () => {
    if (timer !== null) return;
    timer = window.setTimeout(() => { timer = null; part.refresh(); }, 400);
  };
  plugin.register(() => { if (timer !== null) window.clearTimeout(timer); });
  plugin.registerEvent(plugin.bots.on('changed', again));
  plugin.registerEvent(plugin.bots.on('journal', again));
  plugin.registerEvent(plugin.bots.on('activity', () => { if (stateChanged()) again(); }));
  return part;
}
