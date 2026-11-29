/* WHAT A BOT SEES AND DOES IN OBSIDIAN ITSELF (0.23.0). Claude Code runs
 * beside Obsidian, not in it: it reads and writes the vault's files, but it
 * could not tell which note the person has in front of them, nor put one
 * there. Tom, 2026-11-29, after a voice call: "the bot doesn't see what
 * actually is going on inside Obsidian in real time and it seems it doesn't
 * have the right tools". These two answers come from the running app, at the
 * moment they are asked. */

import { FileView, MarkdownView, TFile, normalizePath } from 'obsidian';
import type { App, WorkspaceLeaf } from 'obsidian';
import type { ObsidianBridge } from '../provider/types';

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function fileOf(leaf: WorkspaceLeaf): TFile | null {
  const view = leaf.view;
  return view instanceof FileView && view.file instanceof TFile ? view.file : null;
}

export function obsidianBridge(app: App): ObsidianBridge {
  return {
    onScreen(): string {
      const front = app.workspace.getActiveFile();
      const tabs: string[] = [];
      let selection = '';
      app.workspace.iterateRootLeaves((leaf) => {
        const f = fileOf(leaf);
        if (f && !tabs.includes(f.path)) tabs.push(f.path);
        if (f && front && f.path === front.path && leaf.view instanceof MarkdownView && !selection) selection = leaf.view.editor.getSelection();
      });
      const lines = [`Vault: ${app.vault.getName()}`];
      lines.push(front ? `In front: ${front.path}` : 'In front: no note (the chat or an empty tab)');
      lines.push(tabs.length ? `Open tabs: ${tabs.map((t) => (front && t === front.path ? `${t} (in front)` : t)).join('; ')}` : 'Open tabs: none');
      if (selection.trim()) lines.push(`Selected in ${front?.path ?? 'the note'}: "${clip(selection.trim(), 1500)}"`);
      return lines.join('\n');
    },

    async openNote(raw: string, newTab: boolean): Promise<string> {
      const wanted = raw.trim().replace(/^\[\[|\]\]$/g, '').split('|')[0]?.trim() ?? '';
      if (!wanted) return 'Nothing to open: give the path of a note or file in the vault.';
      const byPath = app.vault.getAbstractFileByPath(normalizePath(wanted));
      const file = byPath instanceof TFile ? byPath : app.metadataCache.getFirstLinkpathDest(wanted, '');
      if (!file) return `There is no note or file at "${wanted}". Use its path in the vault, for example "04 Notes/Name.md".`;
      // Already open: bring that tab to the front instead of opening it twice.
      let open: WorkspaceLeaf | null = null;
      app.workspace.iterateRootLeaves((leaf) => {
        if (!open && fileOf(leaf)?.path === file.path) open = leaf;
      });
      const leaf: WorkspaceLeaf = (!newTab && open) || app.workspace.getLeaf('tab');
      if (leaf !== open) await leaf.openFile(file);
      await app.workspace.revealLeaf(leaf);
      app.workspace.setActiveLeaf(leaf, { focus: true });
      return `Opened ${file.path} in Obsidian; it is in front now.`;
    },
  };
}
