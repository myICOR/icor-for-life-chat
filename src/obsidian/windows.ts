/* EVERY OBSIDIAN WINDOW, FOR THE BOTS' TOOLS (2.0.5). The tools looked only at
 * the main window: `iterateRootLeaves` walks the main area alone, and
 * `getLeaf('tab')` opens beside the active leaf, which is the chat itself once
 * the person types in it. Feedback, 9 Dec 2026: Tom keeps his bots' chats in a
 * pop-out window, a canvas in that window's right group. open_note opened four
 * more copies of the canvas next to the chat, on_screen described the main
 * window, and read_open read the canvas from disk.
 *
 * So one finder for every leaf in every window: which window it is in, which
 * tab group, whether it is the tab that group shows, and when it was used last.
 * "In front" is the leaf used last in whichever window, never a chat; a new tab
 * goes beside the chat, never on top of it.
 *
 * `activeTime`, a split's `direction`, a tab group's `currentTab` and
 * `workspace.floatingSplit` are not public API: each read is guarded and falls
 * back to the tree's own order. */

import { FileView, TFile } from 'obsidian';
import type { App, WorkspaceLeaf } from 'obsidian';

export interface WindowInfo {
  /** The main window, or a pop-out's WorkspaceWindow. */
  key: unknown;
  main: boolean;
  /** "Main window", "Window 2 (bots)". */
  label: string;
  /** The window, for focus; null when it cannot be told. */
  win: Window | null;
  /** When a leaf in it was used last. */
  time: number;
}

export interface GroupInfo {
  key: unknown;
  window: WindowInfo;
  sidebar: 'left' | 'right' | null;
  /** "", "left group", "group 2", "right sidebar". */
  label: string;
  leaves: WorkspaceLeaf[];
  /** The tab the group shows. */
  current: WorkspaceLeaf | null;
  time: number;
}

export interface TabInfo {
  leaf: WorkspaceLeaf;
  window: WindowInfo;
  group: GroupInfo;
  /** The vault path it shows, also for a tab not loaded yet (a deferred one). */
  path: string | null;
  chat: boolean;
  time: number;
  /** The tab its group shows (not one behind it). */
  shown: boolean;
}

export interface Layout {
  windows: WindowInfo[];
  groups: GroupInfo[];
  tabs: TabInfo[];
  info(leaf: WorkspaceLeaf | null | undefined): TabInfo | undefined;
}

interface Node {
  parent?: Node | null;
  children?: unknown[];
  direction?: string;
  currentTab?: number;
  win?: Window;
}

const timeOf = (l: WorkspaceLeaf): number => (l as unknown as { activeTime?: number }).activeTime ?? 0;

/** Ours: a bot's chat, a group, a helper, the Bots tab. Never "in front", never a place to open a note on top of. */
export function isChatLeaf(leaf: WorkspaceLeaf): boolean {
  try {
    return typeOf(leaf).startsWith('icor-chat');
  } catch {
    return false;
  }
}

export function typeOf(leaf: WorkspaceLeaf): string {
  return leaf.view?.getViewType?.() ?? leaf.getViewState?.().type ?? 'empty';
}

/** The file a leaf's view has open, when it is loaded. */
export function fileOf(leaf: WorkspaceLeaf): TFile | null {
  const view = leaf.view;
  return view instanceof FileView && view.file instanceof TFile ? view.file : null;
}

/** The path a leaf shows: its view's file, or, for a tab Obsidian has not loaded yet, the file in its state. */
export function pathOf(leaf: WorkspaceLeaf): string | null {
  const file = fileOf(leaf);
  if (file) return file.path;
  try {
    if ((leaf as unknown as { isDeferred?: boolean }).isDeferred) {
      const f = (leaf.getViewState().state as { file?: unknown } | undefined)?.file;
      return typeof f === 'string' && f ? f : null;
    }
  } catch {
    // Not known.
  }
  return null;
}

/** Every leaf in every window, sidebars included, with its window and tab group. */
export function layoutOf(app: App): Layout {
  const ws = app.workspace as unknown as App['workspace'] & { floatingSplit?: Node; leftSplit?: unknown; rightSplit?: unknown; rootSplit?: Node };
  const mainWin: WindowInfo = { key: ws.rootSplit, main: true, label: 'Main window', win: ws.rootSplit?.win ?? null, time: 0 };
  const windows: WindowInfo[] = [mainWin];
  const groups: GroupInfo[] = [];
  const tabs: TabInfo[] = [];
  const byLeaf = new Map<WorkspaceLeaf, TabInfo>();
  const pops = ws.floatingSplit?.children ?? [];

  const windowFor = (leaf: WorkspaceLeaf): { w: WindowInfo; sidebar: 'left' | 'right' | null } => {
    let root: unknown = null;
    let container: unknown = null;
    try {
      root = leaf.getRoot();
    } catch {
      // A leaf being closed.
    }
    if (root && root === ws.leftSplit) return { w: mainWin, sidebar: 'left' };
    if (root && root === ws.rightSplit) return { w: mainWin, sidebar: 'right' };
    try {
      container = leaf.getContainer();
    } catch {
      // Not known.
    }
    if (root === ws.rootSplit || container === ws.rootSplit || (!container && !root)) return { w: mainWin, sidebar: null };
    const key = container ?? root;
    let w = windows.find((x) => x.key === key);
    if (!w) {
      const win = (key as Node).win ?? (leaf.view?.containerEl as unknown as { win?: Window } | undefined)?.win ?? leaf.view?.containerEl?.ownerDocument?.defaultView ?? null;
      w = { key, main: false, label: '', win, time: 0 };
      windows.push(w);
    }
    return { w, sidebar: null };
  };

  app.workspace.iterateAllLeaves((leaf) => {
    const { w, sidebar } = windowFor(leaf);
    const parent = (leaf as unknown as Node).parent ?? null;
    let g = groups.find((x) => x.key === parent && x.window === w);
    if (!g) {
      g = { key: parent, window: w, sidebar, label: '', leaves: [], current: null, time: 0 };
      groups.push(g);
    }
    g.leaves.push(leaf);
    const t: TabInfo = { leaf, window: w, group: g, path: pathOf(leaf), chat: isChatLeaf(leaf), time: timeOf(leaf), shown: false };
    g.time = Math.max(g.time, t.time);
    w.time = Math.max(w.time, t.time);
    tabs.push(t);
    byLeaf.set(leaf, t);
  });

  // Pop-outs in Obsidian's own order when it says, numbered from 2: the main window is the first.
  const rank = (w: WindowInfo): number => (w.main ? -1 : pops.indexOf(w.key) < 0 ? 1000 + windows.indexOf(w) : pops.indexOf(w.key));
  windows.sort((a, b) => rank(a) - rank(b));

  for (const g of groups) {
    const parent = g.key as Node | null;
    const i = parent?.currentTab;
    const atIndex = typeof i === 'number' ? parent?.children?.[i] : undefined;
    g.current = (g.leaves.find((l) => l === atIndex) ?? [...g.leaves].sort((a, b) => timeOf(b) - timeOf(a))[0]) ?? null;
    if (g.current) {
      const t = byLeaf.get(g.current);
      if (t) t.shown = true;
    }
  }

  windows.forEach((w, n) => {
    if (w.main) return;
    const inIt = tabs.filter((t) => t.window === w);
    const name = inIt.some((t) => t.chat)
      ? 'bots'
      : (() => {
          const recent = [...inIt].sort((a, b) => b.time - a.time)[0];
          return recent?.path ? (recent.path.split('/').pop() ?? '').replace(/\.md$/, '') : '';
        })();
    w.label = `Window ${n + 1}${name ? ` (${name.length > 40 ? `${name.slice(0, 39)}…` : name})` : ''}`;
  });

  for (const w of windows) {
    const area = groups.filter((g) => g.window === w && !g.sidebar);
    if (area.length === 2) {
      const [a, b] = area as [GroupInfo, GroupInfo];
      const pa = (a.key as Node | null)?.parent;
      const dir = pa && pa === (b.key as Node | null)?.parent ? pa.direction : undefined;
      if (dir === 'vertical') [a.label, b.label] = ['left group', 'right group'];
      else if (dir === 'horizontal') [a.label, b.label] = ['top group', 'bottom group'];
      else [a.label, b.label] = ['group 1', 'group 2'];
    } else if (area.length > 2) {
      area.forEach((g, n) => (g.label = `group ${n + 1}`));
    }
  }
  for (const g of groups) if (g.sidebar) g.label = `${g.sidebar} sidebar`;

  return { windows, groups, tabs, info: (leaf) => (leaf ? byLeaf.get(leaf) : undefined) };
}

/** Where a tab is, in words: "Main window", "Window 2 (bots), right group", "Main window, right sidebar". */
export function whereText(t: TabInfo | GroupInfo): string {
  const g = 'group' in t ? t.group : t;
  return `${g.window.label}${g.label ? `, ${g.label}` : ''}`;
}

/** What the person is looking at: the file tab used last, in any window; a chat is never in front. */
export function frontTab(layout: Layout): TabInfo | null {
  return layout.tabs.filter((t) => t.path && !t.chat).sort((a, b) => b.time - a.time || Number(b.shown) - Number(a.shown))[0] ?? null;
}

/** Every tab that shows a path, in every window: the shown one first, then the one used last. */
export function tabsShowing(layout: Layout, path: string): TabInfo[] {
  return layout.tabs.filter((t) => t.path === path).sort((a, b) => Number(b.shown) - Number(a.shown) || b.time - a.time);
}

/** The chat a tool call came from: the one given, else the chat used last. */
export function chatTab(layout: Layout, chat: WorkspaceLeaf | null | undefined): TabInfo | null {
  return layout.info(chat) ?? layout.tabs.filter((t) => t.chat).sort((a, b) => b.time - a.time)[0] ?? null;
}

export type Placement =
  | { kind: 'group'; group: GroupInfo }
  | { kind: 'split'; beside: WorkspaceLeaf }
  | { kind: 'default' };

/**
 * WHERE A NEW TAB GOES: beside the chat, never in the chat's own tab group on top of it.
 *   1. The chat lives in a pop-out or a sidebar (or is not known): the main window's tab group used last.
 *   2. The chat is a tab in the main window: another tab group of the main window, the one used last.
 *   3. Nothing else fits: a split beside the chat.
 */
export function placeNewTab(layout: Layout, chat: TabInfo | null): Placement {
  const recent = (gs: GroupInfo[]): GroupInfo | undefined => [...gs].sort((a, b) => b.time - a.time)[0];
  const area = (w: WindowInfo): GroupInfo[] => layout.groups.filter((g) => g.window === w && !g.sidebar && g !== chat?.group);
  // The main window first (its tab area, never the chat's group), then another group of the chat's own window.
  const order = [layout.windows.find((w) => w.main), chat?.window].filter((w): w is WindowInfo => !!w);
  for (const w of order) {
    const g = recent(area(w));
    if (g) return { kind: 'group', group: g };
  }
  return chat ? { kind: 'split', beside: chat.leaf } : { kind: 'default' };
}

/** A leaf in the tab area of any window, the main one or a pop-out: not in a sidebar. */
export function inTabArea(app: App, leaf: WorkspaceLeaf): boolean {
  try {
    const root = leaf.getRoot();
    return root !== app.workspace.leftSplit && root !== app.workspace.rightSplit;
  } catch {
    return false;
  }
}
