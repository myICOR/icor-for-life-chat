/* EDITED IN PLACE, NO DIALOG (1.8.0-test.27, ICOR-77).
 *
 * Feedback, 5 Dec 2026: "creating new notes or journal entries and probably also other content should never show an upfront
 * panel like those. it blocks quick capture start." A bot's name in its chat's head, a session's name, a section's
 * name in the Bots list: the text itself becomes editable. ↵ or leaving it commits, esc puts the old text back. One
 * commit per edit, never two (↵ then the blur it causes). */

export interface InlineEditOptions {
  /** The text it starts with (selected, so typing replaces it). */
  initial: string;
  /** Shown while it is empty. */
  placeholder?: string;
  /** Called once with the text as it was left (trimmed, on one line); `cancelled` after esc. */
  done: (value: string, cancelled: boolean) => void;
}

/** Make `el` editable in place now, focused with its text selected. Returns a function that ends the edit (as esc). */
export function editInPlace(el: HTMLElement, opts: InlineEditOptions): () => void {
  const doc = el.ownerDocument;
  el.setText(opts.initial);
  el.contentEditable = 'true';
  el.spellcheck = false;
  el.addClass('aic-inline-edit');
  if (opts.placeholder) el.dataset.placeholder = opts.placeholder;
  el.setAttr('role', 'textbox');
  el.setAttr('aria-label', opts.placeholder ?? 'Name');
  let over = false;
  const finish = (cancelled: boolean): void => {
    if (over) return;
    over = true;
    el.removeEventListener('keydown', onKey);
    el.removeEventListener('blur', onBlur);
    el.removeEventListener('paste', onPaste);
    el.contentEditable = 'false';
    el.removeClass('aic-inline-edit');
    el.removeAttribute('role');
    el.removeAttribute('aria-label');
    const value = cancelled ? opts.initial : (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    el.setText(cancelled ? opts.initial : value);
    opts.done(value, cancelled);
  };
  const onKey = (e: KeyboardEvent): void => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(false);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(true);
    }
  };
  const onBlur = (): void => finish(false);
  // Plain text only: a pasted line keeps no formatting and no line breaks.
  const onPaste = (e: ClipboardEvent): void => {
    e.preventDefault();
    const text = (e.clipboardData?.getData('text/plain') ?? '').replace(/\s+/g, ' ');
    const sel = doc.getSelection();
    if (!sel?.rangeCount) return;
    const r = sel.getRangeAt(0);
    r.deleteContents();
    const node = doc.createTextNode(text);
    r.insertNode(node);
    r.setStartAfter(node);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  };
  el.addEventListener('keydown', onKey);
  el.addEventListener('blur', onBlur);
  el.addEventListener('paste', onPaste);
  el.focus();
  const range = doc.createRange();
  range.selectNodeContents(el);
  const sel = doc.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  return () => finish(true);
}
