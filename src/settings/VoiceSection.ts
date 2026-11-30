/* THE "VOICE CALLS" SETTINGS SECTION: call a bot and talk to it.
 *
 * Optional, off until switched on. ElevenLabs is the provider: the person's
 * own API key, kept where the own-key engine keeps keys (never in data.json,
 * never shown again); one agent in their account, made here by Set up; and
 * their voices as cards, each with its preview and the faces of the bots that
 * speak with it. Clicking a card makes it the default voice. Like the engine
 * section it is its own class, outside `settingDefinitions()`, because what it
 * keeps is not a ChatSettings row (voice.json and the keychain). */

import { Notice, Setting, setIcon } from 'obsidian';
import type IcorChatPlugin from '../main';
import { BotFace } from '../bots/faceView';
import { GET_KEY_URL, VoiceSetupError } from '../voice/elevenlabs';

export class VoiceSettingsSection {
  private draft = '';
  private faces: BotFace[] = [];
  private audio: HTMLAudioElement | null = null;

  constructor(private readonly plugin: IcorChatPlugin) {}

  discard(): void {
    this.draft = '';
    this.audio?.pause();
    this.audio = null;
    for (const f of this.faces) f.destroy();
    this.faces = [];
  }

  render(container: HTMLElement): void {
    for (const f of this.faces) f.destroy();
    this.faces = [];
    container.empty();
    const voice = this.plugin.voice;
    const state = voice.state;

    new Setting(container)
      .setName('Voice calls')
      .setDesc('Call a bot and talk to it. The bot does the work in its chat, as if you had typed it; the call is kept in its conversation. Uses your own ElevenLabs account.')
      .addToggle((t) =>
        t.setValue(state.enabled).onChange(async (v) => {
          state.enabled = v;
          await voice.save();
          this.plugin.refreshVoiceUi();
          this.render(container);
        }),
      );
    if (!state.enabled) return;

    new Setting(container).setName('Provider').setDesc('ElevenLabs agents. Others may follow.').addDropdown((d) => d.addOption('elevenlabs', 'ElevenLabs').setValue('elevenlabs').setDisabled(true));

    const keyRow = new Setting(container)
      .setName('ElevenLabs API key')
      .setDesc(`Kept in ${voice.keyPlaceWords()}, never shown again. It needs access to Agents, Voices and Text to speech.`);
    // A block body, never `(k) => keyRow.setDesc(...)`: every Obsidian Setting
    // and component has a `then` method, so returning one from a promise
    // callback makes the promise adopt it, forever. That froze Obsidian
    // whenever this tab opened with voice calls on (0.22.1).
    void voice.readKey().then((k) => {
      keyRow.setDesc(`${k ? 'A key is saved' : 'No key yet'}; kept in ${voice.keyPlaceWords()}, never shown again. It needs access to Agents, Voices and Text to speech.`);
    });
    keyRow.addText((t) => {
      t.inputEl.type = 'password';
      t.setPlaceholder('Paste a new key').onChange((v) => (this.draft = v));
    });
    keyRow.addButton((b) =>
      b.setButtonText('Save key').onClick(async () => {
        if (!this.draft.trim()) return;
        try {
          await voice.writeKey(this.draft);
          this.draft = '';
          new Notice('ElevenLabs key saved.');
          this.render(container);
        } catch (error) {
          new Notice(error instanceof Error ? error.message : String(error));
        }
      }),
    );
    this.renderGetKey(container);

    const ready = state.agentId ? 'Ready: the voice agent is set up in your ElevenLabs account.' : 'Makes one agent in your ElevenLabs account that every bot speaks through.';
    new Setting(container)
      .setName('Set up')
      .setDesc(ready)
      .addButton((b) =>
        b
          .setButtonText(state.agentId ? 'Check again' : 'Set up')
          .setCta()
          .onClick(async () => {
            b.setDisabled(true).setButtonText('Working…');
            try {
              await voice.refreshVoices();
              await voice.ensureAgent();
              new Notice('Voice calls are ready.');
            } catch (error) {
              new Notice(error instanceof VoiceSetupError ? error.message : `Could not set up voice calls: ${error instanceof Error ? error.message : String(error)}`);
            }
            this.render(container);
          }),
      );

    this.renderVoices(container);
  }

  /** How to get a key, with the page one click away: the three steps ElevenLabs asks for. */
  private renderGetKey(container: HTMLElement): void {
    const box = container.createDiv({ cls: 'aic-voice-getkey' });
    const steps = box.createEl('ol');
    const first = steps.createEl('li');
    first.appendText('Sign in to ElevenLabs, or make a free account, and open ');
    const link = first.createEl('a', { text: 'API keys', href: GET_KEY_URL });
    link.setAttr('target', '_blank');
    link.setAttr('rel', 'noopener');
    first.appendText(' in its dashboard.');
    steps.createEl('li', { text: 'Create an API key with access to agents, voices and text to speech; the others can stay off.' });
    steps.createEl('li', { text: 'Copy it, paste it above and save it. ElevenLabs shows a key only once.' });
  }

  /** The voices as cards: name, a few traits, a preview, the bots that use it; the default marked. */
  private renderVoices(container: HTMLElement): void {
    const voice = this.plugin.voice;
    const state = voice.state;
    new Setting(container)
      .setName('Voices')
      .setDesc(state.voices.length ? 'Click a card to make it the default voice. Each bot can have its own on its details page.' : 'Set up loads your voices.')
      .addExtraButton((b) =>
        b.setIcon('refresh-cw').setTooltip('Load the voices again').onClick(async () => {
          try {
            await voice.refreshVoices();
          } catch (error) {
            new Notice(error instanceof Error ? error.message : String(error));
          }
          this.render(container);
        }),
      );
    if (!state.voices.length) return;
    const grid = container.createDiv({ cls: 'aic-voice-grid' });
    const bots = this.plugin.bots.bots;
    for (const v of state.voices) {
      const card = grid.createDiv({ cls: 'aic-voice-card' });
      card.setAttr('role', 'button');
      card.setAttr('tabindex', '0');
      if (v.id === state.defaultVoiceId) card.addClass('is-default');
      const top = card.createDiv({ cls: 'aic-voice-card__top' });
      const users = bots.filter((b) => (b.voice?.id ?? state.defaultVoiceId) === v.id);
      const faces = top.createDiv({ cls: 'aic-voice-card__bots' });
      for (const b of users.slice(0, 4)) {
        const f = faces.createDiv({ cls: 'aic-voice-card__face', attr: { 'aria-label': b.name, title: b.name } });
        this.faces.push(new BotFace(f, { name: b.name, shape: b.face, eyes: b.eyes, color: b.color, lead: b.lead }, 22, 'idle', undefined, { still: true }));
      }
      if (v.previewUrl) {
        const play = top.createEl('button', { cls: 'clickable-icon aic-voice-card__play', attr: { 'aria-label': `Play ${v.name}` } });
        setIcon(play, 'play');
        play.addEventListener('click', (e) => {
          e.stopPropagation();
          this.audio?.pause();
          this.audio = new Audio(v.previewUrl ?? '');
          void this.audio.play();
        });
      }
      card.createDiv({ cls: 'aic-voice-card__name', text: v.name });
      if (v.traits) card.createDiv({ cls: 'aic-voice-card__traits', text: v.traits });
      if (v.id === state.defaultVoiceId) card.createDiv({ cls: 'aic-voice-card__tag ik-chip', text: 'Default' });
      const choose = async () => {
        state.defaultVoiceId = v.id;
        state.defaultVoiceName = v.name;
        await voice.save();
        this.render(container);
      };
      card.addEventListener('click', () => void choose());
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          void choose();
        }
      });
    }
  }
}
