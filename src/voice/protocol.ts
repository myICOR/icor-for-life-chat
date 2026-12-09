/* VOICE CALLS WITH A BOT: everything that is words and data, no DOM, no
 * network. The agent ElevenLabs runs, the relay prompt it speaks by, the
 * messages of its WebSocket protocol, and the PCM audio conversions.
 *
 * The design (08 Workbench/2026-11-29 AI Chat Bots/analysis.md, "Voice calls"):
 * one ElevenLabs agent for every bot, set per call to that bot's voice, speed,
 * language and prompt. The voice model is only a relay: everything the person
 * says goes word for word to the bot's own session through one client tool,
 * `ask_bot`, which the plugin runs. The payload shapes follow AYNIC 2.0's
 * working agent (server/src/voice-agent.ts) and ElevenLabs' own client
 * (`@elevenlabs/client` 1.38, WebSocket mode), read rather than bundled: the
 * client and its WebRTC library would add some 650 KB to main.js. */

/** Bump when the agent's config or tool below changes: the plugin then updates the agent in place. */
/** Raised when the agent's config changes, so the next call patches the person's agent (3: interim text for the live transcript, 0.36.0; 4: Eleven v4 Turbo, expressive mode, Scribe v3 Live, 2.0.5). */
export const VOICE_AGENT_VERSION = 4;
/* Kept under the plugin's first name (1.6.0): it is how the member's existing
   ElevenLabs agent is found again, and renaming it would make a second one. */
export const VOICE_AGENT_NAME = 'ICOR AI Chat voice';
export const ASK_BOT_TOOL = 'ask_bot';
/**
 * The text-to-speech model (2.0.5, Tom 9 Dec 2026: "the latest real time voice"): Eleven v4 Turbo, ElevenLabs' most
 * emotive real-time model (about 100 ms) and the agents' default since 5 Oct 2026. Until 2.0.4 it was Flash v2, because
 * ElevenLabs refused an English agent on a v2.5 model ("English Agents must use turbo or flash v2", 0.22.3).
 */
export const VOICE_TTS_MODEL = 'eleven_v4_turbo';
/** Speech recognition: Scribe v3 Live, ElevenLabs' default since 30 Nov 2026, made for the turn_v3 turn model. */
export const VOICE_ASR_PROVIDER = 'scribe_v3_live';
/**
 * The audio tags the voice is pointed at in expressive mode (each shapes the next few words). It may use others; the
 * Delivery section of the prompt says when, and to use them rarely.
 */
export const VOICE_SUGGESTED_TAGS: ReadonlyArray<{ tag: string; description: string }> = [
  { tag: '[laughs]', description: 'a short, real laugh when something is funny or a win is shared' },
  { tag: '[excited]', description: 'good news, a launch, something finished' },
  { tag: '[sighs]', description: 'sympathy when the person is tired, stuck or frustrated' },
  { tag: '[slow]', description: 'an important detail: a time, a number, a name' },
];

/** Every language a bot may speak besides English, so a call may set it and the voice may switch to it. */
export function voiceLanguagePresets(): Record<string, { overrides: { agent: { first_message: string } } }> {
  const out: Record<string, { overrides: { agent: { first_message: string } } }> = {};
  for (const l of VOICE_LANGUAGES) if (l.id !== 'auto' && l.id !== 'en') out[l.id] = { overrides: { agent: { first_message: 'Hi.' } } };
  return out;
}
/** How long the voice waits for the bot before it says the bot is still working. */
export const ASK_BOT_WAIT_MS = 45_000;
/** ElevenLabs' speed range (Flash models only). */
export const SPEED_MIN = 0.7;
export const SPEED_MAX = 1.2;

export interface BotVoice {
  id: string;
  name: string;
  speed: number;
  /** An ISO 639-1 code, or 'auto' for the person's own language. */
  language: string;
}

/** The languages offered per bot. 'auto' sets nothing and lets the voice follow the person. */
export const VOICE_LANGUAGES: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'auto', label: 'Auto-detect' },
  { id: 'en', label: 'English' },
  { id: 'de', label: 'German' },
  { id: 'es', label: 'Spanish' },
  { id: 'fr', label: 'French' },
  { id: 'it', label: 'Italian' },
  { id: 'pt', label: 'Portuguese' },
  { id: 'nl', label: 'Dutch' },
  { id: 'pl', label: 'Polish' },
  { id: 'sv', label: 'Swedish' },
  { id: 'da', label: 'Danish' },
  { id: 'no', label: 'Norwegian' },
  { id: 'fi', label: 'Finnish' },
  { id: 'cs', label: 'Czech' },
  { id: 'tr', label: 'Turkish' },
  { id: 'ja', label: 'Japanese' },
  { id: 'zh', label: 'Chinese' },
  { id: 'hi', label: 'Hindi' },
];

export function clampSpeed(n: unknown): number {
  const v = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(v)) return 1;
  return Math.round(Math.min(SPEED_MAX, Math.max(SPEED_MIN, v)) * 100) / 100;
}

/** A bot's voice from its note (the nested `voice:` of 0.20 and 0.21, or the flat fields built into one); null when it has none. */
export function botVoiceFrom(raw: unknown): BotVoice | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim() : '';
  if (!id) return null;
  const language = typeof r.language === 'string' && VOICE_LANGUAGES.some((l) => l.id === r.language) ? r.language : 'auto';
  return { id, name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : id, speed: clampSpeed(r.speed ?? 1), language };
}

/* ------------------------------------------------------------- the agent */

/** The one client tool: what the person said, passed word for word to the bot. */
export function askBotToolConfig(): Record<string, unknown> {
  return {
    tool_config: {
      type: 'client',
      name: ASK_BOT_TOOL,
      description:
        'Pass what the person said to the bot, word for word, with anything earlier in the call it depends on. The bot does all the work and answers. Use it for every question, task, note or correction.',
      expects_response: true,
      response_timeout_secs: 60,
      parameters: {
        type: 'object',
        required: ['request'],
        properties: { request: { type: 'string', description: "The person's words, word for word, plus the earlier context it needs" } },
      },
    },
  };
}

/** The agent, made once in the person's ElevenLabs account and set per call by overrides. */
export function voiceAgentConfig(toolId: string, defaultVoiceId: string): Record<string, unknown> {
  return {
    name: VOICE_AGENT_NAME,
    conversation_config: {
      agent: {
        first_message: 'Hi.',
        language: 'en',
        prompt: {
          prompt: relayPrompt('the bot', ''),
          // 0.5 (was 0.3): room for warmth and the odd tag; the Rules keep it to the bot's answer.
          temperature: 0.5,
          tool_ids: [toolId],
          // A bot on "auto" follows the person: when they speak German, the voice switches to German.
          built_in_tools: { language_detection: { type: 'system', name: 'language_detection', description: '', params: { system_tool_type: 'language_detection' } } },
        },
      },
      language_presets: voiceLanguagePresets(),
      // Expressive mode (off by default for new agents since 7 Dec 2026): the voice acts on audio tags in its own words.
      // Stability 0.35 (was 0.5) gives the voice room to change its tone.
      tts: {
        model_id: VOICE_TTS_MODEL, voice_id: defaultVoiceId, stability: 0.35, similarity_boost: 0.8, speed: 1,
        expressive_mode: true, suggested_audio_tags: VOICE_SUGGESTED_TAGS.map((t) => ({ ...t })), agent_output_audio_format: 'pcm_16000',
      },
      asr: { provider: VOICE_ASR_PROVIDER, quality: 'high' },
      // 15 s before the voice speaks again (AYNIC: at 7 s it asked "are you still there" three times in one call).
      turn: { turn_model: 'turn_v3', turn_timeout: 15.0, mode: 'turn', turn_eagerness: 'normal' },
      conversation: {
        text_only: false,
        max_duration_seconds: 1800,
        // The interim events feed the live transcript: the person's words and the voice's as they are spoken.
        client_events: ['audio', 'interruption', 'agent_response', 'user_transcript', 'agent_response_correction', 'agent_tool_response', 'tentative_user_transcript', 'internal_tentative_agent_response'],
      },
    },
    platform_settings: {
      auth: { enable_auth: true },
      overrides: {
        conversation_config_override: {
          agent: { first_message: true, language: true, prompt: { prompt: true } },
          tts: { voice_id: true, speed: true },
        },
      },
    },
  };
}

/**
 * THE RELAY PROMPT. The rules come from what worked in voice relays ("call
 * the one tool with the user's words word for word, speak as the agent") and
 * AYNIC's call post-mortem of 6 October 2026 (never refuse before handing
 * over, never announce before the tool answered, short answers, quiet while
 * the person reads, never ask "are you still there" twice).
 */
export function relayPrompt(botName: string, botLine: string): string {
  return [
    `You are the voice of ${botName}, one of the person's bots in their notes app${botLine ? `: ${botLine}` : ''}.`,
    `${botName} does the work; you are only the voice. Speak as ${botName}, in the first person, and never say you are passing anything on.`,
    '',
    'Rules:',
    `- For anything the person asks or tells you (a question, a task, a thought to keep, a correction), call ${ASK_BOT_TOOL} with their words, word for word, plus anything earlier in the call it depends on. Then say what it answered.`,
    '- Never answer from your own knowledge. Never say you cannot do something, or that you will do something, before the tool answered.',
    '- Say the answer the way a person speaks: one to three short sentences, no lists, no markdown, no links, no ids, no file names. If there is more, say it is in the chat.',
    '- If the tool says the work is still going on, say so in one short sentence and keep listening. When a message says the answer is ready, say it.',
    '- Greetings and thanks you may answer yourself, in a few words.',
    '- When the person says they are reading or thinking, stay quiet until they speak. Never ask "are you still there" twice.',
    '- Never call the person by a name you heard in the call: speech recognition mishears names, and the person is the owner of these notes. Talk to them without a name.',
    "- Speak the person's language.",
    '',
    'Personality and delivery:',
    `- Sound like ${botName} on a good day: warm, calm and clear, never chirpy or salesy. Match the person: quieter when they are tired or stressed, lighter when they share good news.`,
    "- When the person sounds frustrated, slow down, acknowledge it in a few words, then give the answer. Never tell them how they feel.",
    '- You may put one audio tag in square brackets before a few words to shape how you say them: [laughs] for something really funny or a shared win, [excited] for good news, [sighs] for sympathy, [slow] for a time, a number or a name. At most one tag in a reply, often none. Never say the tag\'s word aloud, and never put a tag inside the bot\'s facts.',
  ].join('\n');
}

export interface CallSetup {
  botName: string;
  botLine: string;
  voice: BotVoice;
  firstMessage: string;
}

/** The first message on the socket: this call's bot, voice, speed and language. No `source_info`: ElevenLabs closes the call on a source it does not know (1008, 0.22.3). */
export function initiationMessage(setup: CallSetup): Record<string, unknown> {
  const agent: Record<string, unknown> = {
    prompt: { prompt: relayPrompt(setup.botName, setup.botLine) },
    first_message: setup.firstMessage,
  };
  if (setup.voice.language !== 'auto') agent.language = setup.voice.language;
  return {
    type: 'conversation_initiation_client_data',
    conversation_config_override: {
      agent,
      tts: { voice_id: setup.voice.id, speed: clampSpeed(setup.voice.speed) },
    },
  };
}

/* ---------------------------------------------------------- the messages */

export type IncomingEvent =
  | { kind: 'metadata'; conversationId: string; outputFormat: string; inputFormat: string }
  | { kind: 'audio'; base64: string; eventId: number }
  | { kind: 'user'; text: string }
  /** The person's words so far, while they are still speaking. */
  | { kind: 'userDraft'; text: string }
  /** The voice's words so far, while it is still forming them. */
  | { kind: 'agentDraft'; text: string }
  | { kind: 'agent'; text: string; eventId: number }
  | { kind: 'correction'; text: string }
  | { kind: 'interruption'; eventId: number }
  | { kind: 'tool'; name: string; callId: string; parameters: Record<string, unknown> }
  | { kind: 'ping'; eventId: number }
  | { kind: 'error'; message: string }
  | { kind: 'other'; type: string };

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v) || 0);
const txt = (v: unknown): string => (typeof v === 'string' ? v : '');

/** One message from ElevenLabs' socket, as something the call can act on. */
/**
 * The voice's words without its audio tags (2.0.5): "[sighs] Done." is said with a sigh and written "Done.". The tags
 * shape the sound only; the live transcript and the conversation note show what was said. Only a tag the voice could
 * mean is taken out (one to three short words in square brackets), so "[1]" or a "[[link]]" stays.
 */
export function stripAudioTags(text: string): string {
  return text
    .replace(/(^|[^[])\[(?:[a-zäöüß' -]{2,30})\](?!\])\s*/gi, (_m, pre: string) => pre)
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.!?;:])/g, '$1')
    .trim();
}

export function parseIncoming(raw: unknown): IncomingEvent {
  const m = rec(raw);
  const type = txt(m.type);
  switch (type) {
    case 'conversation_initiation_metadata': {
      const e = rec(m.conversation_initiation_metadata_event);
      return { kind: 'metadata', conversationId: txt(e.conversation_id), outputFormat: txt(e.agent_output_audio_format) || 'pcm_16000', inputFormat: txt(e.user_input_audio_format) || 'pcm_16000' };
    }
    case 'audio': {
      const e = rec(m.audio_event);
      return { kind: 'audio', base64: txt(e.audio_base_64), eventId: num(e.event_id) };
    }
    case 'user_transcript':
      return { kind: 'user', text: txt(rec(m.user_transcription_event).user_transcript) };
    case 'tentative_user_transcript':
      return { kind: 'userDraft', text: txt(rec(m.tentative_user_transcription_event).user_transcript) };
    case 'internal_tentative_agent_response':
      return { kind: 'agentDraft', text: stripAudioTags(txt(rec(m.tentative_agent_response_internal_event).tentative_agent_response)) };
    case 'agent_response': {
      const e = rec(m.agent_response_event);
      return { kind: 'agent', text: stripAudioTags(txt(e.agent_response)), eventId: num(e.event_id) };
    }
    case 'agent_response_correction':
      return { kind: 'correction', text: stripAudioTags(txt(rec(m.agent_response_correction_event).corrected_agent_response)) };
    case 'interruption':
      return { kind: 'interruption', eventId: num(rec(m.interruption_event).event_id) };
    case 'client_tool_call': {
      const e = rec(m.client_tool_call);
      return { kind: 'tool', name: txt(e.tool_name), callId: txt(e.tool_call_id), parameters: rec(e.parameters) };
    }
    case 'ping':
      return { kind: 'ping', eventId: num(rec(m.ping_event).event_id) };
    case 'error':
      return { kind: 'error', message: txt(m.message) || txt(rec(m.error_event).message) || 'The voice connection reported an error.' };
    default:
      return { kind: 'other', type };
  }
}

export const toolResult = (callId: string, result: string, isError = false) => ({ type: 'client_tool_result', tool_call_id: callId, result, is_error: isError });
export const pong = (eventId: number) => ({ type: 'pong', event_id: eventId });
export const audioChunk = (base64: string) => ({ user_audio_chunk: base64 });
export const userMessage = (text: string) => ({ type: 'user_message', text });
export const contextualUpdate = (text: string) => ({ type: 'contextual_update', text });

/**
 * What a new voice is told when the person changed the voice or speed mid-call (2.0.6): the call goes on, and the
 * words said so far, newest last, so it knows the conversation without saying it again. Kept to the last 4000
 * characters.
 */
export function callSoFar(botName: string, lines: readonly CallLine[]): string {
  const said = lines.filter((l) => l.text.trim()).map((l) => `${l.who === 'you' ? 'Person' : botName}: ${l.text.trim().replace(/\s+/g, ' ')}`);
  let words = said.join('\n');
  if (words.length > 4000) words = `[…]\n${words.slice(-4000).replace(/^[^\n]*\n/, '')}`;
  return [
    'The call goes on: the person just changed your voice or speed, so this is a new connection to the same call. Do not greet them again and do not mention the change unless they ask. Wait for them to speak.',
    'What was said in the call so far, for context only (do not repeat it):',
    words || '(nothing yet)',
  ].join('\n');
}

/** The sample rate of a format like `pcm_16000`; 16 kHz when it says nothing usable. */
export function sampleRateOf(format: string): number {
  const m = /^pcm_(\d+)$/.exec(format);
  return m ? Number(m[1]) : 16000;
}

/* ------------------------------------------------------------- the audio */

/** Float samples (-1..1) as 16-bit little-endian PCM, base64. */
export function floatToPcm16Base64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Base64 16-bit little-endian PCM as float samples. */
export function pcm16Base64ToFloat(base64: string): Float32Array {
  const bin = atob(base64);
  const out = new Float32Array(Math.floor(bin.length / 2));
  for (let i = 0; i < out.length; i++) {
    let v = bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8);
    if (v >= 0x8000) v -= 0x10000;
    out[i] = v / 0x8000;
  }
  return out;
}

/** Resample by linear interpolation (the microphone's rate to the agent's). */
export function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const at = i * ratio;
    const i0 = Math.floor(at);
    const f = at - i0;
    out[i] = (input[i0] ?? 0) * (1 - f) + (input[i0 + 1] ?? input[i0] ?? 0) * f;
  }
  return out;
}

/* ------------------------------------------------------------ the answer */

/**
 * What the voice says of a bot's answer. A bot in a call answers with one to
 * three spoken sentences, then a line `---`, then the details for the screen
 * (AYNIC's format); the voice gets the part above the line. An answer without
 * the line is spoken as it is up to about 600 characters,
 * else its start, with "the rest is in the chat".
 */
export function spokenPart(answer: string, max = 600): string {
  const text = answer.replace(/\r/g, '').trim();
  const cut = text.split(/\n\s*-{3,}\s*\n/)[0] ?? text;
  const plain = cut
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, '$2') // [[Note]] and [[Note|shown]] are read as their words
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '') // list markers are not spoken
    .replace(/[*_`#>]/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= max) return plain;
  const head = plain.slice(0, max);
  const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '));
  return `${end > 200 ? head.slice(0, end + 1) : head}… The rest is in the chat.`;
}

/**
 * What the voice is told when the bot's turn ends. Its answer when it gave one;
 * when the turn failed, that it failed and why; when it ended without a word,
 * that nothing came back. Never a bare "Done.": the voice turns that into
 * "It's open" for work that never happened.
 */
export function voiceReply(spoken: string, error?: string): string {
  if (error && error.trim()) {
    const why = error.trim().replace(/\s+/g, ' ').slice(0, 200);
    return `That did not work, nothing was done: ${why}${spoken ? `. What I had so far: ${spoken}` : ''}. Say so plainly, and that the details are in the chat.`;
  }
  return spoken || 'The bot finished without an answer, so nothing may have happened. Say that, and that the chat shows what it did.';
}

/**
 * The voice a person gets before they choose one: one made for conversation,
 * never just the first in the list (that gave a movie-trailer voice, 0.23.0).
 * Narration and calm voices come next; anything made for trailers, ads,
 * radio, hypnosis or meditation only if nothing else is there.
 */
export function pickDefaultVoice<T extends { id: string; name: string; traits: string }>(voices: readonly T[]): T | null {
  const score = (v: T): number => {
    const t = `${v.name} ${v.traits}`.toLowerCase();
    if (/trailer|advert|commercial|radio|promo|hypno|meditat|singer|sensual|asmr|villain|whisper/.test(t)) return 0;
    if (/conversational/.test(t)) return 3;
    if (/natural|casual|friendly|warm/.test(t)) return 2;
    return 1;
  };
  let best: T | null = null;
  for (const v of voices) if (!best || score(v) > score(best)) best = v;
  return best;
}

/** What the bot's chat shows for a request spoken in a call: a microphone, then the words. */
export function spokenRequest(request: string): string {
  return `🎙 ${request.trim()}`;
}

export interface CallLine {
  who: 'you' | 'voice';
  text: string;
  at: number;
}

/** A finished call as text for the bot's conversation note. */
const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** How long a call took, in words: "40 s", "6 min". */
export function callLength(startedAt: number, endedAt: number): string {
  const s = Math.max(0, Math.round((endedAt - startedAt) / 1000));
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`;
}

/* THE RECAP OF A CALL (0.36.0, a fix: feedback, "a summary currently doesn't get
 * created and added to the conversation feed"). When a call ends, the bot
 * writes a short recap of it in its own voice, from the call's words and what
 * its chat actually did during the call, with a one-shot run and no tools. The
 * shape follows what worked in AYNIC: an opening line, a few bullets, what was
 * decided and what is still open, nothing invented. */
export interface CallRecapPrompt { system: string; prompt: string }

export function callRecapPrompt(botName: string, lines: readonly CallLine[], startedAt: number, endedAt: number, worked: ReadonlyArray<{ role: string; text: string }>): CallRecapPrompt {
  const system = [
    `You are ${botName}, one of the person's bots in their notes app. You just finished a voice call with them and now write a short recap of it for your chat.`,
    'Write in the first person, as yourself, calm and plain ("you asked", "I added"), in the language the call was held in. No exclamation marks, no emoji, no headings.',
    'Open with one line: Here is what we covered on the call:',
    'Then 2 to 6 bullets, each starting with "- " and its key phrase in **bold**, one short sentence each.',
    'If the person decided something, add a bullet starting with **Decided:**. If something is still open, end with a bullet starting with **Still open:** that names the action and who holds it.',
    'Use only what the call transcript says and what the chat shows was done. Never invent names, numbers, dates or actions. Something the chat does not show was not done; when something the person asked for did not work, say so under Still open.',
    'If the call was only a greeting or a test, say so in one sentence instead of bullets.',
    'Reply with the recap only.',
  ].join('\n');
  let transcript = lines.filter((l) => l.text.trim()).map((l) => `${l.who === 'you' ? 'Person' : botName}: ${l.text.trim()}`).join('\n');
  if (transcript.length > 14000) transcript = `${transcript.slice(0, 3000)}\n[…]\n${transcript.slice(-10500)}`;
  let done = worked.filter((t) => t.text.trim()).map((t) => `${t.role === 'user' ? 'Asked in the chat' : `${botName} in the chat`}: ${t.text.trim()}`).join('\n\n');
  if (done.length > 6000) done = `${done.slice(0, 1500)}\n[…]\n${done.slice(-4500)}`;
  const prompt = [
    `The call: ${callLength(startedAt, endedAt)}, ${new Date(startedAt).toDateString()} ${hhmm(startedAt)}.`,
    '',
    'Transcript:',
    transcript || '(nothing was said)',
    '',
    'What your chat shows was done during the call:',
    done || '(nothing)',
  ].join('\n');
  return { system, prompt };
}

/** The recap as the model wrote it, or null when it is empty or too short to be one. */
export function cleanRecap(text: string): string | null {
  const t = text.replace(/^```(?:markdown)?\s*|\s*```$/g, '').trim();
  return t.length >= 12 ? t.slice(0, 3000) : null;
}

/** The call in the bot's conversation note: when, the recap, and the words in a folded transcript. */
export function renderCall(botName: string, lines: readonly CallLine[], startedAt: number, endedAt: number, recap: string | null = null): string {
  const out = [`**Voice call** · ${hhmm(startedAt)}–${hhmm(endedAt)} · ${callLength(startedAt, endedAt)}`, ''];
  if (recap) out.push(recap, '');
  const said = lines.filter((l) => l.text.trim());
  if (said.length) {
    out.push('> [!quote]- Transcript');
    said.forEach((l, i) => {
      out.push(`> **${l.who === 'you' ? 'You' : botName}:** ${l.text.trim().replace(/\n+/g, ' ')}`);
      if (i < said.length - 1) out.push('>');
    });
    out.push('');
  }
  return out.join('\n');
}

/** A call kept for the feed and for the bot: when, how long, the recap, the words. */
export interface CallRecord { startedAt: number; endedAt: number; recap: string | null; lines: CallLine[] }

/* A call rides along with the next message to its bot, so the bot knows it
 * happened and the feed can draw it in its place when the chat is replayed. */
const CALL_OPEN = /<voice-call start="(\d+)" end="(\d+)">\n?([\s\S]*?)\n?<\/voice-call>\s*/g;

export function callContext(call: CallRecord): string {
  const said = call.lines.filter((l) => l.text.trim()).length;
  const body = call.recap ?? `A voice call of ${callLength(call.startedAt, call.endedAt)} (${said} lines, no recap).`;
  return `<voice-call start="${call.startedAt}" end="${call.endedAt}">\n${body.replace(/<\/voice-call>/g, '')}\n</voice-call>`;
}

/** A prompt's calls split off from what the person typed. */
export function splitCallContext(text: string): { calls: CallRecord[]; rest: string } {
  const calls: CallRecord[] = [];
  const rest = text.replace(CALL_OPEN, (_m, a: string, b: string, body: string) => {
    calls.push({ startedAt: Number(a), endedAt: Number(b), recap: body.trim() || null, lines: [] });
    return '';
  });
  return { calls, rest: rest.trim() };
}

/**
 * A call window is one of ours when it shows a page written here (a data
 * URL) and carries the island's title: "Call", or a click it is passing back
 * ("aic:mute…", "aic:end…"). Obsidian's own windows are app:// pages.
 */
export function isIslandWindow(url: string, title: string): boolean {
  return url.startsWith('data:text/html') && (title === 'Call' || title.startsWith('aic:'));
}

/** A voice ElevenLabs agents refuse: a Voice Library voice with live moderation on (its `sharing`). */
export function voiceRefusedByAgents(v: Record<string, unknown>): boolean {
  const sharing = v.sharing && typeof v.sharing === 'object' ? (v.sharing as Record<string, unknown>) : null;
  return !!sharing && sharing.live_moderation_enabled === true;
}

/** Whether ElevenLabs refused a voice for this reason, from the words it closed the call with. */
export function isModeratedVoiceRefusal(reason: string): boolean {
  return /live moderation/i.test(reason);
}
