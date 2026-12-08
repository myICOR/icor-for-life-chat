/* A yes-or-no question in a small dialog (1.8.0-test.24): deleting a session that is still at work asks first. The
 * button is in the text colour (INKLINERL: no red); Cancel is the default and esc closes. */

import { Modal } from 'obsidian';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME } from '../constants';
import type IcorChatPlugin from '../main';

export class ConfirmModal extends Modal {
  private answer = false;
  private resolve: ((ok: boolean) => void) | null = null;

  constructor(plugin: IcorChatPlugin, private readonly heading: string, private readonly body: string, private readonly yes: string) {
    super(plugin.app);
  }

  ask(): Promise<boolean> {
    return new Promise((resolve) => {
      this.resolve = resolve;
      this.open();
    });
  }

  override onOpen(): void {
    this.titleEl.setText(this.heading);
    this.modalEl.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    this.modalEl.addClass('aic-modal');
    this.contentEl.createEl('p', { text: this.body });
    const buttons = this.contentEl.createDiv({ cls: 'modal-button-container' });
    const cancel = buttons.createEl('button', { cls: 'ik-btn', text: 'Cancel' });
    cancel.addEventListener('click', () => this.close());
    buttons.createEl('button', { cls: 'ik-btn', text: this.yes }).addEventListener('click', () => {
      this.answer = true;
      this.close();
    });
    window.setTimeout(() => cancel.focus(), 0);
  }

  override onClose(): void {
    this.contentEl.empty();
    this.resolve?.(this.answer);
    this.resolve = null;
  }
}
