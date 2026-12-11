/* COMMENT THREADS ON THE NOTE (2.2.0): the words of each open thread marked quietly, and a small mark in the margin
 * with how many messages the thread has. A click on that mark opens the thread (ThreadPopover.ts).
 *
 * Live Preview and source: a CodeMirror field holds the marks and moves them with every edit, so typing never loses
 * them; a layer in the editor's scroller holds the margin marks. When a note opens, or its threads change, the words
 * are found again in its text (threads.ts, findAnchor). Once the person stops typing, each thread's anchor follows its
 * words, so a later visit finds them even after the note was edited elsewhere.
 *
 * Reading view: the CSS Custom Highlight API lights the words (nothing is added to the page's text) and a layer in
 * the view's scroller holds the margin marks; they are found again when the page draws more of itself.
 *
 * Quiet: a dotted underline in a neutral grey, never the marker colour (INKLINE allows one marker per view). Nothing
 * is written into the note. */

import { StateEffect, StateField } from '@codemirror/state';
import type { Extension, Range as CmRange } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view';
import type { DecorationSet, PluginValue, ViewUpdate } from '@codemirror/view';
import { MarkdownView, editorInfoField, setIcon } from 'obsidian';
import type { App } from 'obsidian';
import { anchorAt, findAnchor, locateInTexts, needsRoom, occurrenceIndex, placeChips } from './threads';
import type { CommentThread, CommentThreads } from './threads';

/** One thread's mark: where its words are now, and what its margin mark says. */
export interface MarkSpec {
  id: string;
  from: number;
  to: number;
}

const setMarks = StateEffect.define<MarkSpec[]>();

const markFor = (id: string): Decoration => Decoration.mark({ class: 'aic-cmt-mark', attributes: { 'data-thread': id }, inclusive: false, id });

/** The marks of an editor, moved with every change (a mark whose words were all deleted goes). */
const marksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    let next = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setMarks)) continue;
      const ranges: Array<CmRange<Decoration>> = e.value
        .filter((m) => m.to > m.from && m.to <= tr.state.doc.length)
        .sort((a, b) => a.from - b.from || a.to - b.to)
        .map((m) => markFor(m.id).range(m.from, m.to));
      next = Decoration.set(ranges, true);
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** The marks an editor holds now, in order. */
export function marksOf(view: EditorView): MarkSpec[] {
  const out: MarkSpec[] = [];
  const deco = view.state.field(marksField, false);
  if (!deco) return out;
  const it = deco.iter();
  while (it.value) {
    const id = (it.value.spec as { id?: string }).id;
    if (id) out.push({ id, from: it.from, to: it.to });
    it.next();
  }
  return out;
}

/** What the marks ask of the plugin. */
export interface MarksHost {
  /** The thread behind a mark. */
  thread(id: string): CommentThread | null;
  /** The margin mark was clicked: open the thread beside it. */
  open(id: string, chip: HTMLElement): void;
}

/** A margin mark: a speech bubble and the number of messages; a button. */
function makeChip(layer: HTMLElement, t: CommentThread, host: MarksHost): HTMLElement {
  const chip = layer.createEl('button', { cls: 'aic-cmt-chip', type: 'button' });
  chip.dataset.thread = t.id;
  setIcon(chip.createSpan({ cls: 'aic-cmt-chip__icon' }), 'message-square');
  chip.createSpan({ cls: 'aic-cmt-chip__count' });
  paintChip(chip, t);
  chip.addEventListener('mousedown', (ev) => ev.preventDefault());
  chip.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    host.open(t.id, chip);
  });
  return chip;
}

function paintChip(chip: HTMLElement, t: CommentThread): void {
  const n = t.messages.length;
  chip.querySelector('.aic-cmt-chip__count')?.setText(String(n));
  chip.toggleClass('is-waiting', t.state === 'waiting');
  const what = t.state === 'waiting' ? `waiting for ${t.chatLabel}` : 'answered';
  chip.setAttr('aria-label', `Comment thread, ${n} ${n === 1 ? 'message' : 'messages'}, ${what}. Open it`);
}

/** Between the text and the first margin mark, and from the last one to the pane's edge. */
const CHIP_INSET = 10;
const CHIP_EDGE = 6;

interface ChipPlace {
  id: string;
  top: number;
  /** The line (or a row on the page) it belongs to: the marks of one line stand side by side. */
  line: number;
}

/**
 * Draw the marks of one layer: made or repainted, measured, set side by side per line right of the text. Returns how
 * much room the widest line of marks needs, for the text column to make room when the margin is too narrow.
 */
function layChips(layer: HTMLElement, chips: Map<string, HTMLElement>, places: readonly ChipPlace[], host: MarksHost, base: number, maxRight: number): number {
  const keep = new Set<string>();
  const byLine = new Map<number, Array<{ p: ChipPlace; chip: HTMLElement }>>();
  for (const p of places) {
    const t = host.thread(p.id);
    if (!t) continue;
    keep.add(p.id);
    let chip = chips.get(p.id);
    if (!chip) {
      chip = makeChip(layer, t, host);
      chips.set(p.id, chip);
    } else paintChip(chip, t);
    byLine.set(p.line, [...(byLine.get(p.line) ?? []), { p, chip }]);
  }
  for (const [id, chip] of chips) {
    if (keep.has(id)) continue;
    chip.remove();
    chips.delete(id);
  }
  let need = 0;
  for (const row of byLine.values()) {
    const widths = row.map((r) => r.chip.offsetWidth || 34);
    const lefts = placeChips(widths, base, maxRight);
    need = Math.max(need, widths.reduce((a, w) => a + w, 0) + 4 * (widths.length - 1) + CHIP_INSET + CHIP_EDGE);
    row.forEach((r, i) => r.chip.setCssStyles({ top: `${Math.round(r.p.top)}px`, left: `${Math.round(lefts[i]!)}px` }));
  }
  return need;
}

/* ------------------------------------------------------------ the editor */

class ChipLayer implements PluginValue {
  private readonly layer: HTMLElement;
  private chips = new Map<string, HTMLElement>();
  private persistTimer: number | null = null;

  constructor(private readonly view: EditorView, private readonly marks: CommentMarks) {
    this.layer = view.scrollDOM.createDiv({ cls: 'aic-cmt-layer' });
    this.layer.setAttr('aria-label', 'Comment threads');
    marks.attach(view);
    this.measure();
  }

  update(u: ViewUpdate): void {
    const fieldChanged = u.startState.field(marksField, false) !== u.state.field(marksField, false);
    if (u.docChanged) this.schedulePersist();
    if (fieldChanged || u.docChanged || u.viewportChanged || u.geometryChanged || u.heightChanged) this.measure();
  }

  private schedulePersist(): void {
    const win = this.view.dom.ownerDocument.defaultView ?? window;
    if (this.persistTimer !== null) win.clearTimeout(this.persistTimer);
    this.persistTimer = win.setTimeout(() => {
      this.persistTimer = null;
      this.marks.persist(this.view);
    }, 1500);
  }

  measure(): void {
    this.view.requestMeasure({
      key: this,
      read: (view) => {
        const scroll = view.scrollDOM.getBoundingClientRect();
        const content = view.contentDOM.getBoundingClientRect();
        const places: ChipPlace[] = marksOf(view).map((m) => {
          const block = view.lineBlockAt(m.from);
          const top = block.top + view.documentTop - scroll.top + view.scrollDOM.scrollTop;
          return { id: m.id, top: top + Math.max(0, (block.height > 40 ? 24 : block.height) - 22) / 2, line: view.state.doc.lineAt(m.from).number };
        });
        const base = content.right - scroll.left + view.scrollDOM.scrollLeft + CHIP_INSET;
        const maxRight = view.scrollDOM.scrollLeft + view.scrollDOM.clientWidth - CHIP_EDGE;
        return { places, base, maxRight, margin: scroll.left + view.scrollDOM.clientWidth - content.right };
      },
      write: ({ places, base, maxRight, margin }) => {
        const need = layChips(this.layer, this.chips, places, this.marks, base, maxRight);
        // A margin too narrow for the marks: the text gives up a little room, so no mark ever covers a word.
        const tight = this.view.scrollDOM.hasClass('aic-cmt-tight');
        const want = needsRoom(margin, need, tight);
        if (want !== tight) this.view.scrollDOM.toggleClass('aic-cmt-tight', want);
      },
    });
  }

  destroy(): void {
    const win = this.view.dom.ownerDocument.defaultView ?? window;
    if (this.persistTimer !== null) {
      win.clearTimeout(this.persistTimer);
      this.marks.persist(this.view);
    }
    this.layer.remove();
    this.view.scrollDOM.removeClass('aic-cmt-tight');
    this.marks.detach(this.view);
  }
}

/* ------------------------------------------------------------ the marks, for every note */

interface ReadingState {
  view: MarkdownView;
  layer: HTMLElement;
  ranges: Range[] | null;
  timer: number | null;
  scroller: HTMLElement;
  onScroll: () => void;
}

export class CommentMarks implements MarksHost {
  private readonly editors = new Set<EditorView>();
  private readonly reading = new Map<MarkdownView, ReadingState>();
  /** Ids marked on the page now, per note: a thread not among them has words that changed. */
  private readonly shown = new Map<string, Set<string>>();
  private persisting = false;
  readonly extension: Extension;

  constructor(private readonly app: App, private readonly store: CommentThreads, private readonly onOpen: (id: string, chip: HTMLElement) => void) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the ViewPlugin is made per editor and needs this.
    const marks = this;
    this.extension = [marksField, ViewPlugin.define((view) => new ChipLayer(view, marks))];
  }

  thread(id: string): CommentThread | null {
    return this.store.get(id);
  }

  open(id: string, chip: HTMLElement): void {
    this.onOpen(id, chip);
  }

  /** The note an editor shows. */
  private pathOf(view: EditorView): string | null {
    try {
      return view.state.field(editorInfoField, false)?.file?.path ?? null;
    } catch {
      return null;
    }
  }

  /** Whether a thread's words were found where it is shown now; null when its note is not open. */
  isShown(t: CommentThread): boolean | null {
    const set = this.shown.get(t.path);
    return set ? set.has(t.id) : null;
  }

  attach(view: EditorView): void {
    this.editors.add(view);
    // Not while the editor is being made: a moment later.
    (view.dom.ownerDocument.defaultView ?? window).setTimeout(() => this.markEditor(view), 0);
  }

  detach(view: EditorView): void {
    this.editors.delete(view);
  }

  /** The open threads of the editor's note, found again in its text, as its marks. */
  markEditor(view: EditorView): void {
    if (!this.editors.has(view)) return;
    const path = this.pathOf(view);
    if (!path) return;
    const text = view.state.doc.toString();
    const specs: MarkSpec[] = [];
    for (const t of this.store.openFor(path)) {
      if (t.gone) continue;
      const f = findAnchor(text, t.anchor);
      if (f) specs.push({ id: t.id, from: f.from, to: f.to });
    }
    this.shown.set(path, new Set(specs.map((s) => s.id)));
    view.dispatch({ effects: setMarks.of(specs) });
  }

  /** Each mark's words, as they are now, become its thread's anchor. */
  persist(view: EditorView): void {
    if (!this.editors.has(view)) return;
    const text = view.state.doc.toString();
    const path = this.pathOf(view);
    const marks = marksOf(view);
    this.persisting = true;
    try {
      for (const m of marks) this.store.moveAnchor(m.id, anchorAt(text, m.from, m.to));
    } finally {
      this.persisting = false;
    }
    if (path) this.shown.set(path, new Set(marks.map((m) => m.id)));
  }

  /** A note's threads changed (or many, when null): its editors and reading views mark them again. */
  refresh(path: string | null): void {
    if (this.persisting) return;
    for (const v of this.editors) if (path === null || this.pathOf(v) === path) this.markEditor(v);
    this.refreshReading(path);
  }

  /** Scroll an editor or a reading view of the note to the thread's words, and hand back its margin mark. */
  async reveal(t: CommentThread): Promise<HTMLElement | null> {
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const mv = leaf.view instanceof MarkdownView ? leaf.view : null;
      if (mv?.file?.path !== t.path) continue;
      await this.app.workspace.revealLeaf(leaf);
      if (mv.getMode() === 'preview') {
        const st = this.readingState(mv);
        this.drawReading(st);
        this.paintHighlights();
        st.layer.querySelector<HTMLElement>(`[data-thread="${t.id}"]`)?.scrollIntoView({ block: 'center' });
        this.drawReading(st);
        return st.layer.querySelector<HTMLElement>(`[data-thread="${t.id}"]`);
      }
      const cm = (mv.editor as unknown as { cm?: EditorView }).cm;
      if (!cm) return null;
      const m = marksOf(cm).find((x) => x.id === t.id);
      if (m) cm.dispatch({ effects: EditorView.scrollIntoView(m.from, { y: 'center' }) });
      await new Promise((r) => (cm.dom.ownerDocument.defaultView ?? window).setTimeout(r, 120));
      return cm.scrollDOM.querySelector<HTMLElement>(`.aic-cmt-chip[data-thread="${t.id}"]`);
    }
    return null;
  }

  /* ------------------------------------------------------------ Reading view */

  /** Every reading view of the note (or of every note): watched, and marked. */
  refreshReading(path: string | null): void {
    const seen = new Set<MarkdownView>();
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const mv = leaf.view instanceof MarkdownView ? leaf.view : null;
      if (!mv || !mv.file || mv.getMode() !== 'preview') continue;
      seen.add(mv);
      if (path !== null && mv.file.path !== path) continue;
      this.drawReading(this.readingState(mv));
    }
    for (const [mv, st] of this.reading) if (!seen.has(mv)) this.dropReading(mv, st);
    this.paintHighlights();
  }

  private readingState(mv: MarkdownView): ReadingState {
    const had = this.reading.get(mv);
    const scroller = mv.containerEl.querySelector<HTMLElement>('.markdown-reading-view .markdown-preview-view') ?? mv.contentEl;
    if (had && had.scroller === scroller && had.layer.isConnected) return had;
    if (had) this.dropReading(mv, had);
    const layer = scroller.createDiv({ cls: 'aic-cmt-layer is-reading' });
    if (scroller.ownerDocument.defaultView?.getComputedStyle(scroller).position === 'static') scroller.addClass('aic-cmt-host');
    const st: ReadingState = { view: mv, layer, ranges: null, timer: null, scroller, onScroll: () => undefined };
    // The page draws more of itself as it scrolls: the marks are found again a moment after.
    st.onScroll = () => {
      const win = scroller.ownerDocument.defaultView ?? window;
      if (st.timer !== null) win.clearTimeout(st.timer);
      st.timer = win.setTimeout(() => {
        st.timer = null;
        this.drawReading(st);
        this.paintHighlights();
      }, 180);
    };
    scroller.addEventListener('scroll', st.onScroll, { passive: true });
    this.reading.set(mv, st);
    return st;
  }

  private dropReading(mv: MarkdownView, st: ReadingState): void {
    st.scroller.removeEventListener('scroll', st.onScroll);
    if (st.timer !== null) (st.scroller.ownerDocument.defaultView ?? window).clearTimeout(st.timer);
    st.layer.remove();
    st.scroller.removeClass('aic-cmt-host');
    st.scroller.removeClass('aic-cmt-tight');
    this.reading.delete(mv);
  }

  /** The page's words of each open thread, as ranges, and their margin marks. */
  private drawReading(st: ReadingState): void {
    const file = st.view.file;
    st.layer.empty();
    st.ranges = [];
    if (!file) return;
    const root = st.scroller.querySelector<HTMLElement>('.markdown-preview-sizer') ?? st.scroller;
    const doc = root.ownerDocument;
    const nodes: Text[] = [];
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => ((n.parentElement?.closest('.aic-cmt-layer, .frontmatter-container, .metadata-container, .mod-header') ?? null) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
    const texts = nodes.map((n) => n.data);
    const text = st.view.data;
    const scrollRect = st.scroller.getBoundingClientRect();
    // The text's right edge: the sizer's, less its own padding (where the room for the marks goes).
    const box = root.getBoundingClientRect();
    const textRight = box.right - (parseFloat(doc.defaultView?.getComputedStyle(root).paddingRight ?? '0') || 0);
    const shown = this.shown.get(file.path) ?? new Set<string>();
    const placed: Array<{ t: CommentThread; top: number; line: number }> = [];
    for (const t of this.store.openFor(file.path)) {
      if (t.gone) continue;
      const f = findAnchor(text, t.anchor);
      if (!f) {
        shown.delete(t.id);
        continue;
      }
      shown.add(t.id);
      const hit = locateInTexts(texts, text.slice(f.from, f.to), occurrenceIndex(text, text.slice(f.from, f.to), f.from));
      if (!hit) continue;
      const range = doc.createRange();
      try {
        range.setStart(nodes[hit.start.node]!, hit.start.offset);
        range.setEnd(nodes[hit.end.node]!, hit.end.offset);
      } catch {
        continue;
      }
      st.ranges.push(range);
      const r = range.getClientRects()[0] ?? range.getBoundingClientRect();
      placed.push({ t, top: r.top - scrollRect.top + st.scroller.scrollTop, line: Math.round(r.top) });
    }
    this.shown.set(file.path, shown);
    const chips = new Map<string, HTMLElement>();
    const base = textRight - scrollRect.left + CHIP_INSET;
    const need = layChips(st.layer, chips, placed.map((p) => ({ id: p.t.id, top: p.top - 1, line: p.line })), this, base, st.scroller.clientWidth - CHIP_EDGE);
    const tight = st.scroller.hasClass('aic-cmt-tight');
    const want = needsRoom(scrollRect.left + st.scroller.clientWidth - textRight, need, tight);
    if (want !== tight) {
      st.scroller.toggleClass('aic-cmt-tight', want);
      // The text moved: the marks are placed again against it.
      (st.scroller.ownerDocument.defaultView ?? window).requestAnimationFrame(() => this.drawReading(st));
    }
  }

  /** The words of every reading view lit, per window (the CSS Custom Highlight API; skipped without it). */
  private paintHighlights(): void {
    const byWin = new Map<Window, Range[]>();
    for (const st of this.reading.values()) {
      const win = st.scroller.ownerDocument.defaultView;
      if (!win) continue;
      byWin.set(win, [...(byWin.get(win) ?? []), ...(st.ranges ?? [])]);
    }
    const wins = new Set<Window>([window, ...byWin.keys()]);
    for (const win of wins) {
      const w = win as unknown as { CSS?: { highlights?: Map<string, unknown> }; Highlight?: new (...r: Range[]) => unknown };
      const reg = w.CSS?.highlights;
      if (!reg || !w.Highlight) continue;
      const ranges = byWin.get(win) ?? [];
      if (ranges.length) reg.set('aic-cmt', new w.Highlight(...ranges));
      else reg.delete('aic-cmt');
    }
  }

  destroy(): void {
    for (const [mv, st] of this.reading) this.dropReading(mv, st);
    this.paintHighlights();
    for (const v of [...this.editors]) {
      try {
        v.dispatch({ effects: setMarks.of([]) });
      } catch {
        // The editor is gone.
      }
    }
    this.editors.clear();
  }
}
