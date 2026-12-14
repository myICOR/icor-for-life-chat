import { setIcon } from 'obsidian';

interface PendingOptions {
  text: string;
  status: 'Queued' | 'Unsent' | 'Send failed';
  labels?: string[];
  readOnly: boolean;
  onChange: (text: string) => void;
  onCancel: () => void;
  onRetry?: () => void;
  onResume: () => void;
}

/** Keep the composer available for new messages. Hold the head of the queue
 * while it is being edited, even if the previous answer finishes meanwhile. */
export function pendingMessage(dock: HTMLElement, opts: PendingOptions) {
  let queue = dock.querySelector<HTMLElement>(':scope > .aic-queue');
  if (!queue) {
    queue = dock.createDiv({ cls: 'aic-queue', attr: { role: 'group', 'aria-label': 'Pending messages' } });
    dock.insertBefore(queue, dock.querySelector(':scope > .aic-composer'));
  }
  const row = queue.createDiv({ cls: 'aic-pending' });
  const button = (label: string, icon?: string) => {
    const btn = row.createEl('button', { type: 'button', attr: { 'aria-label': label, title: label } });
    if (icon) setIcon(btn, icon);
    return btn;
  };
  const status = row.createSpan({ cls: 'aic-pending-status', text: opts.status });
  if (opts.onRetry) status.addClass('is-unsent');
  const summary = opts.readOnly ? row.createSpan() : button('Edit queued message');
  summary.addClass('aic-pending-summary');
  const detail = summary.createSpan();
  if (opts.labels?.length) summary.createEl('small', { text: opts.labels.join(', ') });
  const field = row.createEl('textarea', { attr: { 'aria-label': 'Queued message', rows: 2 } });
  field.value = opts.text;
  let saved = opts.text;
  const edit = button('Edit queued message', 'pencil');
  const save = button('Save changes', 'check');
  const retry = button('Retry message', 'rotate-cw');
  const cancel = button('Cancel message', 'x');
  const paint = (editing: boolean) => {
    detail.setText(saved || 'Attachment');
    field.hidden = save.hidden = !editing;
    summary.hidden = editing;
    edit.hidden = editing || opts.readOnly;
    retry.hidden = editing || !opts.onRetry;
    const label = editing ? 'Discard changes' : 'Cancel message';
    cancel.setAttr('aria-label', label);
    cancel.title = label;
    row.toggleClass('is-editing', editing);
  };
  const finish = (commit: boolean) => {
    if (commit) saved = field.value;
    else { field.value = saved; opts.onChange(saved); }
    paint(false);
    summary.focus();
    opts.onResume();
  };
  field.oninput = () => opts.onChange(field.value);
  field.onkeydown = (evt) => {
    if (evt.isComposing || (evt.key !== 'Escape' && (evt.key !== 'Enter' || evt.shiftKey))) return;
    evt.preventDefault();
    evt.stopPropagation();
    finish(evt.key === 'Enter');
  };
  if (!opts.readOnly) summary.onclick = edit.onclick = () => { paint(true); field.focus(); };
  save.onclick = () => finish(true);
  retry.onclick = () => opts.onRetry?.();
  cancel.onclick = () => field.hidden ? opts.onCancel() : finish(false);
  paint(false);
  return { row, editing: () => !field.hidden };
}
