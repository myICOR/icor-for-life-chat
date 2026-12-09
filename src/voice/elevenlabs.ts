/* ELEVENLABS, FOR VOICE CALLS: the key, the agent, the voices.
 *
 * The key is the person's own, kept where the own-key engine keeps its keys
 * (Obsidian's keychain, or the vault's env file when that is the chosen
 * place), never in data.json and never shown again. Everything else voice
 * needs to remember (the agent and tool this plugin made in the person's
 * account, the voice list) is in `voice.json` beside data.json: it is not a
 * setting a person picks, it is what ElevenLabs answered.
 *
 * The REST calls go through Obsidian's `requestUrl`, which has no CORS, so
 * the same code runs on the desktop and on a phone. */

import { requestUrl, normalizePath } from 'obsidian';
import type { App } from 'obsidian';
import { effectiveBackend, loadOwnKeySettings, readEnvKey, secretStorageOf, writeEnvKey } from '../engine';
import { VOICE_AGENT_NAME, VOICE_AGENT_VERSION, askBotToolConfig, pickDefaultVoice, voiceAgentConfig, voiceRefusedByAgents } from './protocol';
import { islandPlaceFrom, type IslandPlace } from './islandModel';

const API = 'https://api.elevenlabs.io';
/** Where a person makes an API key in their ElevenLabs account. */
export const GET_KEY_URL = 'https://elevenlabs.io/app/api/api-keys';
/** The keychain id (Obsidian's rule: lowercase letters, digits, dashes) and the env-file name. */
export const ELEVENLABS_SECRET_ID = 'icor-for-life-chat-elevenlabs-api-key';
export const ELEVENLABS_ENV_KEY = 'ELEVENLABS_API_KEY';

export interface VoiceInfo {
  id: string;
  name: string;
  /** A few words from its labels: "warm, middle aged, British". */
  traits: string;
  previewUrl: string | null;
}

export interface VoiceState {
  /** Voice calls are switched on. */
  enabled: boolean;
  /** The voice a bot without its own voice uses. */
  defaultVoiceId: string;
  defaultVoiceName: string;
  agentId: string;
  toolId: string;
  agentVersion: number;
  voices: VoiceInfo[];
  voicesAt: number;
  /** Where the person left the call island (2.0.6); null: the top centre. Kept here, not in the settings: it is where they put it, not a choice on the settings page. */
  islandPlace: IslandPlace | null;
  /** The island's transcript was open when the last call ended (2.0.6). */
  islandTranscript: boolean;
}

export const EMPTY_VOICE_STATE: VoiceState = {
  enabled: false, defaultVoiceId: '', defaultVoiceName: '', agentId: '', toolId: '', agentVersion: 0, voices: [], voicesAt: 0, islandPlace: null, islandTranscript: false,
};

export class VoiceSetupError extends Error {}

export class VoiceService {
  state: VoiceState = { ...EMPTY_VOICE_STATE };

  constructor(private readonly app: App, private readonly statePath: string) {}

  /* ---------------------------------------------------------- the state */

  async load(): Promise<void> {
    try {
      const adapter = this.app.vault.adapter;
      if (!(await adapter.exists(this.statePath))) return;
      const raw = JSON.parse(await adapter.read(this.statePath)) as Partial<VoiceState>;
      const s = { ...EMPTY_VOICE_STATE };
      if (typeof raw.enabled === 'boolean') s.enabled = raw.enabled;
      for (const k of ['defaultVoiceId', 'defaultVoiceName', 'agentId', 'toolId'] as const) if (typeof raw[k] === 'string') s[k] = raw[k];
      if (typeof raw.agentVersion === 'number') s.agentVersion = raw.agentVersion;
      if (Array.isArray(raw.voices)) s.voices = raw.voices.filter((v): v is VoiceInfo => !!v && typeof v.id === 'string' && typeof v.name === 'string');
      if (typeof raw.voicesAt === 'number') s.voicesAt = raw.voicesAt;
      s.islandPlace = islandPlaceFrom(raw.islandPlace);
      if (typeof raw.islandTranscript === 'boolean') s.islandTranscript = raw.islandTranscript;
      this.state = s;
    } catch {
      this.state = { ...EMPTY_VOICE_STATE };
    }
  }

  async save(): Promise<void> {
    await this.app.vault.adapter.write(normalizePath(this.statePath), JSON.stringify(this.state, null, 2));
  }

  /* ------------------------------------------------------------ the key */

  private keyPlace(): { backend: 'secret-storage' | 'env-file'; envFilePath: string } {
    const own = loadOwnKeySettings(this.app);
    return { backend: effectiveBackend(own.secretsBackend, secretStorageOf(this.app)), envFilePath: own.envFilePath };
  }

  async readKey(): Promise<string> {
    const { backend, envFilePath } = this.keyPlace();
    if (backend === 'secret-storage') return (secretStorageOf(this.app)?.getSecret(ELEVENLABS_SECRET_ID) ?? '').trim();
    return (await readEnvKey(this.app.vault.adapter, envFilePath, ELEVENLABS_ENV_KEY)).trim();
  }

  async writeKey(value: string): Promise<void> {
    const { backend, envFilePath } = this.keyPlace();
    if (backend === 'secret-storage') {
      const store = secretStorageOf(this.app);
      if (!store) throw new VoiceSetupError('This Obsidian has no keychain; choose the env file under the AI engine settings.');
      store.setSecret(ELEVENLABS_SECRET_ID, value.trim());
      return;
    }
    await writeEnvKey(this.app.vault.adapter, envFilePath, ELEVENLABS_ENV_KEY, value.trim());
  }

  /** Where the key lives, in words; never the key. */
  keyPlaceWords(): string {
    const { backend, envFilePath } = this.keyPlace();
    return backend === 'secret-storage' ? 'Obsidian\'s keychain' : `the env file ${envFilePath}`;
  }

  /* ------------------------------------------------------------ the API */

  private async call(path: string, method = 'GET', body?: unknown): Promise<Record<string, unknown>> {
    const key = await this.readKey();
    if (!key) throw new VoiceSetupError('Add your ElevenLabs API key first.');
    const res = await requestUrl({
      url: `${API}${path}`,
      method,
      headers: { 'xi-api-key': key, 'content-type': 'application/json' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      throw: false,
    });
    let json: unknown = null;
    try {
      json = res.json;
    } catch {
      json = null;
    }
    if (res.status >= 400) {
      const detail = (json as { detail?: { message?: string } | string } | null)?.detail;
      const words = typeof detail === 'string' ? detail : detail?.message ?? `HTTP ${res.status}`;
      if (res.status === 401 || res.status === 403) throw new VoiceSetupError(`ElevenLabs refused the key (${words}).`);
      throw new VoiceSetupError(`ElevenLabs: ${String(words).slice(0, 240)}`);
    }
    return (json ?? {}) as Record<string, unknown>;
  }

  /** The person's voices (their own and saved ones first), with a preview each. */
  async refreshVoices(): Promise<VoiceInfo[]> {
    const out: VoiceInfo[] = [];
    let token: string | null = null;
    for (let page = 0; page < 5; page++) {
      const q = new URLSearchParams({ page_size: '100' });
      if (token) q.set('next_page_token', token);
      const res = await this.call(`/v2/voices?${q.toString()}`);
      const voices = Array.isArray(res.voices) ? (res.voices as Array<Record<string, unknown>>) : [];
      for (const v of voices) {
        /* 2.0.8 (Tom's call, 9 Dec 2026: "Voices with live moderation enabled cannot be used for agents"): a Voice
           Library voice whose owner turned on live moderation is refused by every ElevenLabs agent, so it is never
           offered for calls and never picked by itself. */
        if (voiceRefusedByAgents(v)) continue;
        const labels = (v.labels && typeof v.labels === 'object' ? Object.values(v.labels as Record<string, unknown>) : []).filter((x): x is string => typeof x === 'string');
        out.push({
          id: typeof v.voice_id === 'string' ? v.voice_id : '',
          name: typeof v.name === 'string' ? v.name : '',
          traits: labels.slice(0, 3).join(', '),
          previewUrl: typeof v.preview_url === 'string' ? v.preview_url : null,
        });
      }
      token = typeof res.next_page_token === 'string' && res.has_more ? res.next_page_token : null;
      if (!token) break;
    }
    this.state.voices = out.filter((v) => v.id && v.name);
    this.state.voicesAt = Date.now();
    // A default picked before 2.0.8 may be a voice agents refuse: pick again when it is not in the usable list.
    const known = this.state.voices.some((v) => v.id === this.state.defaultVoiceId);
    const pick = this.state.defaultVoiceId && known ? null : pickDefaultVoice(this.state.voices);
    if (pick) {
      this.state.defaultVoiceId = pick.id;
      this.state.defaultVoiceName = pick.name;
    }
    await this.save();
    return this.state.voices;
  }

  voiceName(id: string): string {
    return this.state.voices.find((v) => v.id === id)?.name ?? id;
  }

  /**
   * The agent every call uses, made once in the person's account and kept
   * current: an existing one (from another vault on the same account) is
   * reused by its name, never duplicated, and a version bump updates it.
   */
  async ensureAgent(): Promise<string> {
    const s = this.state;
    if (s.agentId && s.toolId && s.agentVersion === VOICE_AGENT_VERSION) return s.agentId;
    // 2.0.8: also when the default is not a voice calls may use (picked before the refused voices were left out).
    if (!s.voices.length || !s.voices.some((v) => v.id === s.defaultVoiceId)) await this.refreshVoices();
    if (!s.defaultVoiceId) throw new VoiceSetupError('Your ElevenLabs account has no voices to choose from.');
    if (!s.agentId) {
      const found = await this.call(`/v1/convai/agents?search=${encodeURIComponent(VOICE_AGENT_NAME)}&page_size=10`).catch(() => null);
      const hit = Array.isArray(found?.agents)
        ? (found.agents as Array<Record<string, unknown>>).find((a) => a.name === VOICE_AGENT_NAME && !a.archived)
        : undefined;
      if (hit && typeof hit.agent_id === 'string') s.agentId = hit.agent_id;
    }
    let toolId = s.toolId;
    if (toolId) {
      try {
        await this.call(`/v1/convai/tools/${toolId}`, 'PATCH', askBotToolConfig());
      } catch {
        toolId = '';
      }
    }
    if (!toolId) {
      const made = await this.call('/v1/convai/tools', 'POST', askBotToolConfig());
      toolId = typeof made.id === 'string' ? made.id : '';
      // Kept at once, so a failed agent step never leaves another ask_bot tool behind in the account.
      if (toolId) {
        s.toolId = toolId;
        await this.save();
      }
    }
    if (!toolId) throw new VoiceSetupError('ElevenLabs did not make the ask_bot tool.');
    const config = voiceAgentConfig(toolId, s.defaultVoiceId);
    let agentId = s.agentId;
    if (agentId) {
      try {
        await this.call(`/v1/convai/agents/${agentId}`, 'PATCH', config);
      } catch {
        agentId = '';
      }
    }
    if (!agentId) {
      const made = await this.call('/v1/convai/agents/create', 'POST', config);
      agentId = typeof made.agent_id === 'string' ? made.agent_id : '';
    }
    if (!agentId) throw new VoiceSetupError('ElevenLabs did not make the voice agent.');
    s.agentId = agentId;
    s.toolId = toolId;
    s.agentVersion = VOICE_AGENT_VERSION;
    await this.save();
    return agentId;
  }

  /** A signed WebSocket URL for one call (valid for 15 minutes). */
  async signedUrl(): Promise<string> {
    const agentId = await this.ensureAgent();
    const res = await this.call(`/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(agentId)}`);
    const url = typeof res.signed_url === 'string' ? res.signed_url : '';
    if (!url) throw new VoiceSetupError('ElevenLabs gave no address for the call.');
    return url;
  }
}
