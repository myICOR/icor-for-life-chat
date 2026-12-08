/* THE GOAL, TO READ (1.8.0-test.7, feedback). The gold bar shows two lines of the
 * session's goal; a click opens it here in full, wrapped and readable. It is
 * read only: the person set it once with /goal, and the bot changes or clears
 * it when asked (its set_session_goal tool). */

import { Modal, setIcon } from 'obsidian';
import type { App } from 'obsidian';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME } from '../constants';

export class GoalModal extends Modal {
  constructor(app: App, private readonly goal: string, private readonly botName: string | null) {
    super(app);
  }

  override onOpen(): void {
    this.modalEl.addClass('aic-goal-modal');
    this.modalEl.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    this.titleEl.empty();
    setIcon(this.titleEl.createSpan({ cls: 'aic-goal-modal__icon' }), 'target');
    this.titleEl.createSpan({ text: 'Goal of this session' });
    const body = this.contentEl.createDiv({ cls: 'aic-goal-modal__text' });
    for (const para of this.goal.split(/\n{2,}/)) body.createEl('p', { text: para });
    this.contentEl.createDiv({
      cls: 'aic-goal-modal__how',
      text: `To change or clear it, ask ${this.botName ?? 'the AI'} in the chat.`,
    });
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}
