/* WHAT A BOT SEES AND DOES IN OBSIDIAN ITSELF. Claude Code runs beside
 * Obsidian, not in it: it reads and writes the vault's files, but it could not
 * tell which note the person has in front of them, nor put one there. Feedback,
 * 2026-11-29, after a voice call: "the bot doesn't see what actually is going
 * on inside Obsidian in real time and it seems it doesn't have the right
 * tools" (0.23.0: on_screen, open_note). Then Holista's own request after a
 * brainstorm call, 08 Workbench/2026-11-29 AI Chat Bots/request-canvas-
 * awareness.md (0.24.0): the selected cards of a canvas, where the cursor is,
 * unsaved edits, showing a place, editing a board, Obsidian's link index,
 * commands, notices and which plugins are on.
 *
 * The canvas, a PDF's page and a view's state are not public API: every read
 * of them is guarded and falls back to saying it is not known. */

import { FileView, MarkdownView, Notice, TFile, normalizePath } from 'obsidian';
import type { App, WorkspaceLeaf } from 'obsidian';
import type { ObsidianBridge, ShowInput } from '../provider/types';
import { applyCanvasActions, describeCanvas, newCanvasId } from './canvasData';
import type { Box, CanvasAction, CanvasData, CanvasNodeData } from './canvasData';

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/* ---------------------------------------------------------- the canvas */

/** The parts of Obsidian's canvas this file uses. Not public API. */
interface CanvasLike {
  nodes: Map<string, { getData?: () => CanvasNodeData }>;
  selection: Set<{ getData?: () => CanvasNodeData; id?: string }>;
  getData(): CanvasData;
  setData?(data: CanvasData): void;
  importData?(data: CanvasData, clear?: boolean): void;
  pushHistory?(data: CanvasData): void;
  history?: { data?: unknown[] };
  requestSave?(pushHistory?: boolean): void;
  getViewportBBox?(): Box;
  deselectAll?(): void;
  select?(node: unknown): void;
  selectOnly?(node: unknown): void;
  zoomToSelection?(): void;
  zoomToFit?(): void;
  zoomToBbox?(box: Box): void;
}

function canvasOf(leaf: WorkspaceLeaf | null): CanvasLike | null {
  const view = leaf?.view as unknown as { getViewType?: () => string; canvas?: unknown } | undefined;
  if (!view || view.getViewType?.() !== 'canvas') return null;
  const c = view.canvas as CanvasLike | undefined;
  return c && typeof c.getData === 'function' && c.nodes instanceof Map ? c : null;
}

function selectedIds(c: CanvasLike): string[] {
  try {
    return [...c.selection].map((n) => n.getData?.().id ?? n.id ?? '').filter(Boolean);
  } catch {
    return [];
  }
}

function viewportOf(c: CanvasLike): Box | null {
  try {
    return c.getViewportBBox?.() ?? null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------- the workspace */

function fileOf(leaf: WorkspaceLeaf): TFile | null {
  const view = leaf.view;
  return view instanceof FileView && view.file instanceof TFile ? view.file : null;
}

/** The leaves in the main area that show a file, most recently used first. */
function fileLeaves(app: App): WorkspaceLeaf[] {
  const out: WorkspaceLeaf[] = [];
  app.workspace.iterateRootLeaves((leaf) => {
    if (fileOf(leaf)) out.push(leaf);
  });
  const time = (l: WorkspaceLeaf): number => (l as unknown as { activeTime?: number }).activeTime ?? 0;
  return out.sort((a, b) => time(b) - time(a));
}

/** What the person is looking at: the active leaf when it shows a file, else the file leaf used last (the chat itself is never "in front"). */
function frontLeaf(app: App): WorkspaceLeaf | null {
  const active = app.workspace.getMostRecentLeaf();
  if (active && fileOf(active)) return active;
  return fileLeaves(app)[0] ?? null;
}

function resolveFile(app: App, raw: string): TFile | null {
  const wanted = raw.trim().replace(/^\[\[|\]\]$/g, '').split('|')[0]?.trim() ?? '';
  if (!wanted) return null;
  const byPath = app.vault.getAbstractFileByPath(normalizePath(wanted));
  if (byPath instanceof TFile) return byPath;
  return app.metadataCache.getFirstLinkpathDest(wanted.replace(/#.*$/, ''), '');
}

function leafFor(app: App, file: TFile): WorkspaceLeaf | null {
  return fileLeaves(app).find((l) => fileOf(l)?.path === file.path) ?? null;
}

async function bringToFront(app: App, leaf: WorkspaceLeaf): Promise<void> {
  await app.workspace.revealLeaf(leaf);
  app.workspace.setActiveLeaf(leaf, { focus: true });
}

/** Opens a file: the tab it is already in, else a new tab, or beside the current one. */
async function openFile(app: App, file: TFile, how: { newTab?: boolean; beside?: boolean } = {}): Promise<WorkspaceLeaf> {
  const open = how.newTab || how.beside ? null : leafFor(app, file);
  let leaf = open;
  if (!leaf) {
    if (how.beside) {
      const front = frontLeaf(app);
      if (front) app.workspace.setActiveLeaf(front, { focus: false });
      leaf = app.workspace.getLeaf('split', 'vertical');
    } else {
      leaf = app.workspace.getLeaf('tab');
    }
    await leaf.openFile(file);
  }
  await bringToFront(app, leaf);
  return leaf;
}

/** The headings above a line, outermost first: "## Plan > ### This week". */
function headingPath(app: App, file: TFile, line: number): string {
  const headings = app.metadataCache.getFileCache(file)?.headings ?? [];
  const stack: Array<{ level: number; text: string }> = [];
  for (const h of headings) {
    if (h.position.start.line > line) break;
    while (stack.length && (stack[stack.length - 1]?.level ?? 0) >= h.level) stack.pop();
    stack.push({ level: h.level, text: h.heading });
  }
  return stack.map((h) => `${'#'.repeat(h.level)} ${h.text}`).join(' > ');
}

function viewState(leaf: WorkspaceLeaf): string {
  try {
    const state = JSON.stringify(leaf.getViewState().state ?? {});
    const eph = JSON.stringify((leaf as unknown as { getEphemeralState?: () => unknown }).getEphemeralState?.() ?? {});
    return `state ${clip(state, 400)}${eph && eph !== '{}' ? `, view ${clip(eph, 300)}` : ''}`;
  } catch {
    return 'state not known';
  }
}

/** A note in an editor: where the cursor is, what is selected, and whether it has edits not saved yet. */
async function describeNote(app: App, view: MarkdownView, file: TFile): Promise<string[]> {
  const lines: string[] = [];
  const editor = view.editor;
  const cursor = editor.getCursor();
  const under = headingPath(app, file, cursor.line);
  lines.push(`Cursor: line ${cursor.line + 1}${under ? `, under ${under}` : ''}${view.getMode?.() === 'preview' ? ' (reading view)' : ''}.`);
  const selected = editor.getSelection();
  if (selected.trim()) {
    const from = editor.getCursor('from').line + 1;
    const to = editor.getCursor('to').line + 1;
    lines.push(`Selected (line ${from === to ? from : `${from}-${to}`}): "${clip(selected.trim(), 3000)}"`);
  }
  try {
    const saved = await app.vault.cachedRead(file);
    if (saved !== editor.getValue()) lines.push('It has edits not saved yet: read_open gives the text as it is on screen.');
  } catch {
    // Nothing to compare with.
  }
  return lines;
}

/** A PDF's page and the text selected in it, when the viewer says. */
function describePdf(leaf: WorkspaceLeaf): string[] {
  const lines: string[] = [];
  try {
    const viewer = (leaf.view as unknown as { viewer?: { child?: { pdfViewer?: { pdfViewer?: { currentPageNumber?: number; pagesCount?: number } } } } }).viewer;
    const pdf = viewer?.child?.pdfViewer?.pdfViewer;
    if (pdf?.currentPageNumber) lines.push(`Page ${pdf.currentPageNumber}${pdf.pagesCount ? ` of ${pdf.pagesCount}` : ''}.`);
    const doc = leaf.view.containerEl.ownerDocument;
    const sel = doc.getSelection();
    if (sel && sel.toString().trim() && leaf.view.containerEl.contains(sel.anchorNode)) lines.push(`Selected: "${clip(sel.toString().trim(), 3000)}"`);
  } catch {
    lines.push('The page is not known.');
  }
  return lines;
}

/** A canvas: its cards, what is selected, what is in view. */
function describeOpenCanvas(c: CanvasLike, all: boolean): string {
  try {
    return describeCanvas(c.getData(), selectedIds(c), viewportOf(c), all);
  } catch {
    return 'The board could not be read.';
  }
}

/* ------------------------------------------------------------- bridge */

export function obsidianBridge(app: App): ObsidianBridge {
  const findCanvas = async (path?: string): Promise<{ c: CanvasLike; file: TFile } | string> => {
    if (path) {
      const file = resolveFile(app, path);
      if (!file) return `There is no canvas at "${path}".`;
      if (file.extension !== 'canvas') return `${file.path} is not a canvas.`;
      const leaf = leafFor(app, file) ?? (await openFile(app, file));
      const c = canvasOf(leaf);
      return c ? { c, file } : `${file.path} is open but its board could not be reached.`;
    }
    const leaf = frontLeaf(app);
    const c = canvasOf(leaf);
    const file = leaf ? fileOf(leaf) : null;
    return c && file ? { c, file } : 'No canvas is in front. Name the canvas, or open it first.';
  };

  return {
    async onScreen(): Promise<string> {
      const leaf = frontLeaf(app);
      const file = leaf ? fileOf(leaf) : null;
      const lines = [`Vault: ${app.vault.getName()}`];
      if (!leaf || !file) {
        lines.push('In front: nothing (the chat, or an empty tab).');
      } else {
        const type = leaf.view.getViewType();
        lines.push(`In front: ${file.path} (${type})`);
        if (leaf.view instanceof MarkdownView) lines.push(...(await describeNote(app, leaf.view, file)));
        else if (canvasOf(leaf)) lines.push(describeOpenCanvas(canvasOf(leaf) as CanvasLike, false));
        else if (type === 'pdf') lines.push(...describePdf(leaf));
        else lines.push(`View ${viewState(leaf)}`);
      }
      const others = fileLeaves(app).filter((l) => l !== leaf);
      lines.push(others.length ? `Other open tabs: ${others.map((l) => `${fileOf(l)?.path} (${l.view.getViewType()})`).join('; ')}` : 'Other open tabs: none');
      // Views of plugins that are open beside the notes (the Planner, the Journal, a dashboard), with what they say they show.
      const side: string[] = [];
      app.workspace.iterateAllLeaves((l) => {
        if (fileOf(l)) return;
        const t = l.view.getViewType();
        if (['empty', 'file-explorer', 'search', 'tag', 'bookmarks', 'outline', 'backlink', 'outgoing-link', 'all-properties', 'file-properties'].includes(t) || t.startsWith('icor-chat')) return;
        side.push(`${t}: ${viewState(l)}`);
      });
      if (side.length) lines.push(`Other views open: ${side.slice(0, 6).join(' | ')}`);
      return lines.join('\n');
    },

    async openNote(raw: string, newTab: boolean): Promise<string> {
      const file = resolveFile(app, raw);
      if (!file) return `There is no note or file at "${raw.trim()}". Use its path in the vault, for example "04 Notes/Name.md".`;
      await openFile(app, file, { newTab });
      return `Opened ${file.path} in Obsidian; it is in front now.`;
    },

    async readOpen(path?: string): Promise<string> {
      const file = path ? resolveFile(app, path) : (() => {
        const l = frontLeaf(app);
        return l ? fileOf(l) : null;
      })();
      if (!file) return path ? `There is no note or file at "${path}".` : 'Nothing is in front.';
      const leaf = leafFor(app, file);
      const c = leaf ? canvasOf(leaf) : null;
      if (c) return `${file.path}, as on screen:\n${describeOpenCanvas(c, true)}`;
      if (leaf?.view instanceof MarkdownView) {
        const text = leaf.view.editor.getValue();
        const saved = await app.vault.cachedRead(file).catch(() => text);
        return `${file.path}, as in the editor${saved === text ? '' : ' (with edits not saved yet)'}:\n\n${clip(text, 60_000)}`;
      }
      if (file.extension === 'md' || file.extension === 'canvas' || file.extension === 'base') return `${file.path} (not open, from disk):\n\n${clip(await app.vault.cachedRead(file), 60_000)}`;
      return `${file.path} is a ${file.extension} file; open it to see it, or read it from disk.`;
    },

    async show(input: ShowInput): Promise<string> {
      const file = resolveFile(app, input.path);
      if (!file) return `There is no note or file at "${input.path}".`;
      const leaf = await openFile(app, file, { beside: input.beside === true });
      const c = canvasOf(leaf);
      if (c) {
        const ids = (input.cards ?? []).filter((id) => c.nodes.has(id));
        if (!ids.length) {
          c.zoomToFit?.();
          return `${file.path} is in front${input.cards?.length ? `; no card ${input.cards.join(', ')} on it` : ''}.`;
        }
        try {
          c.deselectAll?.();
          for (const id of ids) c.select?.(c.nodes.get(id));
          c.zoomToSelection?.();
        } catch {
          return `${file.path} is in front; the cards could not be selected.`;
        }
        return `${file.path} is in front, with ${ids.join(', ')} selected and in view.`;
      }
      if (!(leaf.view instanceof MarkdownView)) return `${file.path} is in front.`;
      const editor = leaf.view.editor;
      let line = input.line ? input.line - 1 : -1;
      let to = input.toLine ? input.toLine - 1 : -1;
      if (input.heading) {
        const want = input.heading.replace(/^#+\s*/, '').trim().toLowerCase();
        const headings = app.metadataCache.getFileCache(file)?.headings ?? [];
        const i = headings.findIndex((h) => h.heading.trim().toLowerCase() === want);
        const h = headings[i] ?? headings.find((x) => x.heading.toLowerCase().includes(want));
        if (!h) return `${file.path} is in front, but it has no heading "${input.heading}".`;
        line = h.position.start.line;
        const next = headings.slice(headings.indexOf(h) + 1).find((x) => x.level <= h.level);
        if (to < 0) to = (next ? next.position.start.line : editor.lineCount()) - 1;
      }
      if (line < 0) return `${file.path} is in front.`;
      line = Math.min(line, editor.lineCount() - 1);
      to = Math.max(line, Math.min(to < 0 ? line : to, editor.lineCount() - 1));
      if (input.select) editor.setSelection({ line, ch: 0 }, { line: to, ch: editor.getLine(to).length });
      else editor.setCursor({ line, ch: 0 });
      editor.scrollIntoView({ from: { line, ch: 0 }, to: { line: to, ch: 0 } }, true);
      return `${file.path} is in front at line ${line + 1}${input.select ? `, lines ${line + 1}-${to + 1} selected` : ''}.`;
    },

    async canvasEdit(path: string | undefined, actions: readonly CanvasAction[]): Promise<string> {
      const found = await findCanvas(path);
      if (typeof found === 'string') return found;
      const { c, file } = found;
      let result;
      try {
        result = applyCanvasActions(c.getData(), actions, { selected: selectedIds(c), viewport: viewportOf(c), newId: () => newCanvasId() });
      } catch (error) {
        return `The board could not be read: ${error instanceof Error ? error.message : String(error)}`;
      }
      try {
        if (result.changed) {
          const steps = c.history?.data?.length ?? -1;
          if (typeof c.setData === 'function') c.setData(result.data);
          else if (typeof c.importData === 'function') c.importData(result.data, true);
          else return 'This Obsidian has no way to change the board in place; nothing was changed.';
          /* Exactly one step on the board's own undo. Measured on Obsidian 1.15:
             requestSave() records a step at once and another when its timer
             fires, so one edit took two undos; setData may record one itself.
             So: a step only if setData did not, then a save that records none. */
          if ((c.history?.data?.length ?? -1) === steps) c.pushHistory?.(c.getData());
          c.requestSave?.(false);
        }
        const select = result.select?.filter((id) => c.nodes.has(id)) ?? [];
        if (select.length) {
          c.deselectAll?.();
          for (const id of select) c.select?.(c.nodes.get(id));
        }
        if (result.zoom === 'all') c.zoomToFit?.();
        else if (result.zoom && result.zoom.length) {
          c.deselectAll?.();
          for (const id of result.zoom) c.select?.(c.nodes.get(id));
          c.zoomToSelection?.();
        } else if (select.length) c.zoomToSelection?.();
      } catch (error) {
        return `The board did not take the change: ${error instanceof Error ? error.message : String(error)}`;
      }
      return [`${file.path}:`, ...result.report].join('\n');
    },

    links(path: string): string {
      const file = resolveFile(app, path);
      if (!file) return `There is no note at "${path}".`;
      const resolved = app.metadataCache.resolvedLinks;
      const back = Object.entries(resolved).filter(([, to]) => to[file.path]).map(([from]) => from).sort();
      const out = Object.keys(resolved[file.path] ?? {}).sort();
      const missing = Object.keys(app.metadataCache.unresolvedLinks[file.path] ?? {}).sort();
      const cache = app.metadataCache.getFileCache(file);
      const aliases = cache?.frontmatter?.aliases as unknown;
      const tags = [...new Set([...(cache?.tags ?? []).map((t) => t.tag), ...((cache?.frontmatter?.tags as unknown[] | undefined) ?? []).map((t) => `#${String(t)}`)])];
      const lines = [`${file.path}`];
      lines.push(`Linked from (${back.length}): ${back.slice(0, 80).join('; ') || 'nothing'}`);
      lines.push(`Links to (${out.length}): ${out.slice(0, 80).join('; ') || 'nothing'}`);
      if (missing.length) lines.push(`Links to notes that do not exist yet: ${missing.join('; ')}`);
      if (Array.isArray(aliases) && aliases.length) lines.push(`Aliases: ${aliases.join(', ')}`);
      if (tags.length) lines.push(`Tags: ${tags.join(' ')}`);
      const headings = cache?.headings ?? [];
      if (headings.length) lines.push(`Headings: ${headings.slice(0, 40).map((h) => `${'#'.repeat(h.level)} ${h.heading}`).join(' | ')}`);
      return lines.join('\n');
    },

    plugins(): string {
      const p = (app as unknown as { plugins?: { enabledPlugins?: Set<string>; manifests?: Record<string, { name: string; version: string }> } }).plugins;
      const on = [...(p?.enabledPlugins ?? new Set<string>())].sort().map((id) => {
        const m = p?.manifests?.[id];
        return m ? `${m.name} (${id}) ${m.version}` : id;
      });
      const core = (app as unknown as { internalPlugins?: { plugins?: Record<string, { enabled?: boolean }> } }).internalPlugins?.plugins ?? {};
      const coreOn = Object.entries(core).filter(([, v]) => v.enabled).map(([id]) => id).sort();
      return [`Community plugins on (${on.length}): ${on.join('; ') || 'none'}`, `Core plugins on: ${coreOn.join(', ') || 'not known'}`].join('\n');
    },

    notify(text: string, seconds = 6): string {
      new Notice(clip(text, 400), Math.max(2, Math.min(30, seconds)) * 1000);
      return 'Shown.';
    },

    commands(query: string): string {
      const list = (app as unknown as { commands?: { listCommands?: () => Array<{ id: string; name: string }> } }).commands?.listCommands?.() ?? [];
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const hits = list.filter((c) => words.every((w) => `${c.id} ${c.name}`.toLowerCase().includes(w))).slice(0, 40);
      return hits.length ? hits.map((c) => `${c.id}: ${c.name}`).join('\n') : `No command matches "${query}".`;
    },

    async runCommand(id: string): Promise<string> {
      const commands = (app as unknown as { commands?: { executeCommandById?: (id: string) => boolean; commands?: Record<string, unknown> } }).commands;
      if (!commands?.commands?.[id]) return `There is no command ${id}. Find it with commands first.`;
      const ran = commands.executeCommandById?.(id) ?? false;
      return ran ? `Ran ${id}.` : `${id} did not run here (it may need a note in front, or the right view).`;
    },

    closeTab(path: string): string {
      const file = resolveFile(app, path);
      if (!file) return `There is no note or file at "${path}".`;
      const leaves = fileLeaves(app).filter((l) => fileOf(l)?.path === file.path);
      for (const l of leaves) l.detach();
      return leaves.length ? `Closed ${leaves.length} tab${leaves.length === 1 ? '' : 's'} with ${file.path}; the file is unchanged.` : `${file.path} was not open.`;
    },
  };
}
