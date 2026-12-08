/* THE "VOICE CALLS" SETTINGS SECTION: call a bot and talk to it.
 *
 * Optional, off until switched on. ElevenLabs is the provider: the person's
 * own API key, kept where the own-key engine keeps keys (never in data.json,
 * never shown again); one agent in their account, made here by Set up; and
 * their voices as cards, each with its preview and the faces of the bots that
 * speak with it. Clicking a card makes it the default voice. Like the engine
 * section it is its own class, outside `settingDefinitions()`, because what it
 * keeps is not a ChatSettings row (voice.json and the keychain). */

import { Notice, setIcon } from 'obsidian';
import type { Setting } from 'obsidian';
import { connectBlock, group, secretField, setRow, toggleRow } from '../icor-kit';
import { COPY } from './copy';
import type IcorChatPlugin from '../main';
import { BotFace } from '../bots/faceView';
import { GET_KEY_URL, VoiceSetupError } from '../voice/elevenlabs';

export class VoiceSettingsSection {
  private faces: BotFace[] = [];
  private audio: HTMLAudioElement | null = null;
  private host: HTMLElement | null = null;
  private seq = 0;

  constructor(private readonly plugin: IcorChatPlugin) {}

  discard(): void {
    this.audio?.pause();
    this.audio = null;
    for (const f of this.faces) f.destroy();
    this.faces = [];
  }

  /** Draws "Voice calls" (the ElevenLabs connection block) into `into`, and again on every change. */
  render(into: HTMLElement): void {
    this.host = into;
    this.paint();
  }

  private paint(): void {
    const container = this.host;
    if (!container) return;
    for (const f of this.faces) f.destroy();
    this.faces = [];
    container.empty();
    this.seq += 1;
    const seq = this.seq;
    const voice = this.plugin.voice;
    const state = voice.state;

    const g = group(container, { name: 'Voice calls', lede: 'Call a bot and talk to it; the call is kept in its chat.' });
    g.body.remove();
    const block = connectBlock(g.el, {
      service: 'elevenlabs', name: 'ElevenLabs', logo: 'audio-lines', state: 'checking', status: 'Checking…', action: null,
      token: {
        steps: [{ text: 'Open API keys at ElevenLabs', href: GET_KEY_URL }, 'Create a key that may use Agents, Voices and Text to speech', 'Paste it here'],
        label: 'ElevenLabs API key', placeholder: 'Paste your ElevenLabs key',
        connect: async (v: string) => {
          try {
            await voice.writeKey(v);
            state.enabled = true;
            await voice.save();
            this.plugin.refreshVoiceUi();
            new Notice('ElevenLabs key saved.');
          } catch (error) {
            new Notice(error instanceof Error ? error.message : String(error));
          }
          this.paint();
        },
      },
      foot: { manage: { label: 'Manage keys at ElevenLabs', href: GET_KEY_URL } },
    });

    // A block body, never `(k) => block.setState(...)` returned: every Obsidian Setting has a `then` method, and a
    // promise callback that returns one adopts it forever (it froze Obsidian once, 0.22.1).
    void voice.readKey().then((k) => {
      if (seq !== this.seq) return;
      if (!k) {
        block.setState({ state: 'off', status: 'Not connected · uses your own ElevenLabs account', action: null });
        return;
      }
      const setUp = async (button: string): Promise<void> => {
        block.setState({ state: 'checking', status: `${button}…`, action: null });
        try {
          await voice.refreshVoices();
          await voice.ensureAgent();
          new Notice('Voice calls are ready.');
        } catch (error) {
          new Notice(error instanceof VoiceSetupError ? error.message : `Couldn't set up voice calls: ${error instanceof Error ? error.message : String(error)}`);
        }
        this.paint();
      };
      if (!state.agentId) block.setState({ state: 'partial', status: 'Key saved · set up the voice agent in your account', action: { label: 'Set up', run: () => void setUp('Setting up') } });
      else block.setState({ state: 'on', status: `Ready · the voice agent is set up${state.enabled ? '' : ' · calls are off'}`, action: { label: 'Check again', run: () => void setUp('Checking') } });
      this.renderBody(block.body);
    });
  }

  /** While a key is saved: the switch, the key's Replace, and the voices. */
  private renderBody(body: HTMLElement): void {
    const voice = this.plugin.voice;
    const state = voice.state;
    toggleRow<Setting>(body, {
      ...COPY.voiceOn,
      value: state.enabled,
      onChange: async (v) => {
        state.enabled = v;
        await voice.save();
        this.plugin.refreshVoiceUi();
        this.paint();
      },
    });
    const keyRow = setRow<Setting>(body, { name: 'ElevenLabs key', sub: `Kept in ${voice.keyPlaceWords()}, never shown again.` });
    secretField(keyRow, {
      saved: true, label: 'ElevenLabs API key', placeholder: 'Paste a new key',
      onSave: async (v) => {
        try {
          await voice.writeKey(v);
          new Notice('ElevenLabs key saved.');
        } catch (error) {
          new Notice(error instanceof Error ? error.message : String(error));
        }
        this.paint();
      },
    });
    if (state.enabled) this.renderVoices(body);
  }

  /** The voices as cards: name, a few traits, a preview, the bots that use it; the default marked. */
  private renderVoices(container: HTMLElement): void {
    const voice = this.plugin.voice;
    const state = voice.state;
    setRow<Setting>(container, {
      ...COPY.voiceDefault,
      sub: state.voices.length ? COPY.voiceDefault.sub : 'Set up loads your voices.',
      info: 'Each bot can have its own voice on its details page.',
      stack: state.voices.length > 0,
    }).addExtraButton((b) =>
      b.setIcon('refresh-cw').setTooltip('Load the voices again').onClick(async () => {
        try {
          await voice.refreshVoices();
        } catch (error) {
          new Notice(error instanceof Error ? error.message : String(error));
        }
        this.paint();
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
          const audio = container.createEl('audio', { attr: { src: v.previewUrl ?? '' } });
          audio.detach();
          this.audio = audio;
          void audio.play();
        });
      }
      card.createDiv({ cls: 'aic-voice-card__name', text: v.name });
      if (v.traits) card.createDiv({ cls: 'aic-voice-card__traits', text: v.traits });
      if (v.id === state.defaultVoiceId) card.createDiv({ cls: 'aic-voice-card__tag ik-chip', text: 'Default' });
      const choose = async () => {
        state.defaultVoiceId = v.id;
        state.defaultVoiceName = v.name;
        await voice.save();
        this.paint();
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
