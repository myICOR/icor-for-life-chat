/* THE GOAL, IN FULL (1.8.0-test.7; 2.0.7: the person's own again). The gold bar shows two lines of the session's
 * goal; its text opens it here in full, with where it stands, and the bar's pencil opens it to edit. The person sets,
 * edits and clears the goal at any time (as /goal and /goal clear do); the bot may change it too (set_session_goal). */

import { Modal, setIcon } from 'obsidian';
import type { App } from 'obsidian';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME } from '../constants';

export interface GoalModalOptions {
  goal: string;
  /** Where it stands ("Working · 2 of 10", "Paused: you stopped it."), or null. */
  status: string | null;
  /** Open straight on the field to edit it. */
  edit?: boolean;
  /** Save an edited goal: it replaces the old one and the work goes on with it. */
  onSave(goal: string): void;
  onClear(): void;
  /** Offered while the goal is paused. */
  onResume?: (() => void) | null;
}

export class GoalModal extends Modal {
  constructor(app: App, private readonly opts: GoalModalOptions) {
    super(app);
  }

  override onOpen(): void {
    this.modalEl.addClass('aic-goal-modal');
    this.modalEl.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    this.titleEl.empty();
    setIcon(this.titleEl.createSpan({ cls: 'aic-goal-modal__icon' }), 'target');
    this.titleEl.createSpan({ text: 'Goal of this session' });
    if (this.opts.edit) this.paintEdit();
    else this.paintRead();
  }

  private paintRead(): void {
    const el = this.contentEl;
    el.empty();
    const body = el.createDiv({ cls: 'aic-goal-modal__text' });
    for (const para of this.opts.goal.split(/\n{2,}/)) body.createEl('p', { text: para });
    if (this.opts.status) el.createDiv({ cls: 'aic-goal-modal__how', text: this.opts.status });
    const buttons = el.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { cls: 'ik-btn', text: 'Clear goal' }).addEventListener('click', () => {
      this.close();
      this.opts.onClear();
    });
    buttons.createEl('button', { cls: 'ik-btn', text: 'Edit' }).addEventListener('click', () => this.paintEdit());
    if (this.opts.onResume) {
      const resume = this.opts.onResume;
      buttons.createEl('button', { cls: 'ik-btn', text: 'Resume' }).addEventListener('click', () => {
        this.close();
        resume();
      });
    }
  }

  private paintEdit(): void {
    const el = this.contentEl;
    el.empty();
    const field = el.createEl('textarea', { cls: 'aic-goal-modal__field' });
    field.value = this.opts.goal;
    field.rows = 4;
    field.setAttr('aria-label', 'The goal of this session');
    el.createDiv({ cls: 'aic-goal-modal__how', text: 'Saving replaces the goal, and the work goes on with it.' });
    const buttons = el.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { cls: 'ik-btn', text: 'Cancel' }).addEventListener('click', () => this.close());
    const save = (): void => {
      const next = field.value.trim();
      if (!next) return;
      this.close();
      if (next !== this.opts.goal.trim()) this.opts.onSave(next);
    };
    buttons.createEl('button', { cls: 'ik-btn', text: 'Save' }).addEventListener('click', save);
    field.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
        ev.preventDefault();
        save();
      }
    });
    window.setTimeout(() => {
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    }, 0);
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}
