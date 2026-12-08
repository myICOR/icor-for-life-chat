/* A bot's face, drawn where the chat names the bot (1.8.0): beside "thinking"
 * while it thinks or works, and in the icon's place on a "sent a subagent"
 * row. The same face as the Bots tab draws (bots/faceView.ts), or the bot's
 * own picture when it has one; a picture holds still, so its states are a
 * class on its wrapper. */

import { TFile } from 'obsidian';
import type { App } from 'obsidian';
import { BotFace } from './faceView';
import type { FaceState } from './faceView';
import type { Bot } from './format';

export interface FaceHandle {
  setState(state: FaceState): void;
  /** What the bot works on, as a shape (bots/work.ts); null brings the face home. A picture has none. */
  setSubject?(shape: string | null): void;
  destroy(): void;
}

export function botFaceIn(app: App, wrap: HTMLElement, bot: Bot, size: number, state: FaceState, still: boolean): FaceHandle {
  if (bot.avatar) {
    const file = app.vault.getAbstractFileByPath(bot.avatar);
    if (file instanceof TFile) {
      wrap.addClass('has-avatar');
      wrap.createEl('img', { cls: 'aic-bots__avatar', attr: { src: app.vault.getResourcePath(file), alt: bot.name, width: size, height: size } });
      const paint = (s: FaceState): void => wrap.toggleClass('is-working', !still && (s === 'work' || s === 'think'));
      paint(state);
      return { setState: paint, destroy: () => wrap.empty() };
    }
  }
  const face = new BotFace(wrap, { name: bot.name, shape: bot.face, eyes: bot.eyes, color: bot.color, lead: bot.lead }, size, state, bot.name, { still });
  return { setState: (s) => face.setState(s), setSubject: (shape) => face.setSubject(shape), destroy: () => face.destroy() };
}
