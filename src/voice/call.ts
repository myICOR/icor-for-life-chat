/* ONE VOICE CALL WITH ONE BOT: the microphone in, the voice out, and
 * ElevenLabs' WebSocket in between. The voice model only relays: when it
 * calls `ask_bot`, the handler runs the request in the bot's own chat and the
 * answer goes back as the tool's result (protocol.ts).
 *
 * Plain browser APIs only (WebSocket, getUserMedia, Web Audio), so the call
 * needs no library and works wherever Obsidian runs them. The microphone is
 * read through an AudioWorklet loaded from a small blob (every Obsidian this
 * plugin supports has one; the deprecated ScriptProcessor fallback left in
 * 2.0.2), resampled to the agent's rate and sent in
 * quarter-second chunks; the voice is queued as it arrives and cut off at
 * once when the person talks over it. */

import {
  ASK_BOT_TOOL, audioChunk, voiceReply, contextualUpdate, callSoFar, floatToPcm16Base64, initiationMessage, parseIncoming, pcm16Base64ToFloat, pong, resample,
  sampleRateOf, toolResult, userMessage, isModeratedVoiceRefusal,
} from './protocol';
import type { BotVoice, CallLine, CallSetup } from './protocol';

/** `switching`: a new voice or speed is being connected mid-call (2.0.6). */
export type CallPhase = 'connecting' | 'listening' | 'thinking' | 'speaking' | 'switching' | 'ended';

export interface CallHandlers {
  phase(phase: CallPhase): void;
  line(line: CallLine): void;
  /** Words still being spoken (null clears them): the live transcript shows them until the final line lands. */
  draft(who: CallLine['who'], text: string | null): void;
  /** A line already shown was corrected (the voice was cut off, or its words were fixed). */
  changed(line: CallLine): void;
  /** Run the request in the bot's chat; resolves with what the voice should say. */
  askBot(request: string): Promise<string>;
  error(message: string): void;
  ended(lines: CallLine[], startedAt: number, endedAt: number): void;
  /** ElevenLabs refused the voice (live moderation, 2.0.8): true when the chat calls again with another voice. */
  voiceRefused?(): boolean;
  /** Where to allow the microphone on this system (Obsidian's Platform, which this file does not import). */
  microphoneHelp?(): string;
}

const WORKLET = `class AicVoiceCapture extends AudioWorkletProcessor {
  process(inputs) { const ch = inputs[0] && inputs[0][0]; if (ch) this.port.postMessage(ch.slice(0)); return true; }
}
registerProcessor('aic-voice-capture', AicVoiceCapture);`;

/** Quarter-second chunks, as ElevenLabs' own client sends them. */
const CHUNK_SECONDS = 0.25;

/** Every call this copy of AI Chat has going: all are hung up when it stops. */
const liveCalls = new Set<VoiceCall>();

/** Hang up every call still on (AI Chat is stopping or being reloaded). Returns how many. */
export function hangUpAll(): number {
  const calls = [...liveCalls];
  for (const call of calls) call.hangUp();
  liveCalls.clear();
  return calls.length;
}

export class VoiceCall {
  readonly lines: CallLine[] = [];
  startedAt = Date.now();
  conversationId = '';
  private socket: WebSocket | null = null;
  private stream: MediaStream | null = null;
  private inCtx: AudioContext | null = null;
  private outCtx: AudioContext | null = null;
  private sources: AudioBufferSourceNode[] = [];
  private playAt = 0;
  private pending: Float32Array[] = [];
  private pendingLength = 0;
  private inputRate = 16000;
  private outputRate = 16000;
  private muted = false;
  private over = false;
  private busy = 0;
  private lastInterruption = -1;
  private nodes: AudioNode[] = [];
  /** The socket in use has said who it is (its metadata came): only then may it be swapped for another voice. */
  private live = false;
  /** A new voice or speed waiting for the voice to finish what it is saying. */
  private switchTo: { voice: BotVoice; url: string } | null = null;
  /** The socket in use was opened mid-call for a new voice: it is told the call so far. */
  private resumed = false;

  constructor(private readonly signedUrl: string, private setup: CallSetup, private readonly on: CallHandlers) {}

  /** The voice and speed the call speaks with now. */
  get voice(): BotVoice {
    return this.setup.voice;
  }

  async connect(): Promise<void> {
    liveCalls.add(this);
    this.on.phase('connecting');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch {
      this.fail(this.on.microphoneHelp?.() ?? microphoneHelp('other'));
      return;
    }
    /* Hung up while the microphone was being asked for (the chat closed, or
       AI Chat was reloaded): the call never starts. Without this the socket
       opened after the end, and nothing was left to close it. */
    if (this.over) {
      this.stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.open(this.signedUrl);
  }

  /** A socket for the call: the first, or one for a new voice. Only the socket in use is listened to. */
  private open(url: string): void {
    // The signed URL as it is: ElevenLabs refuses the handshake when another `source` is added (0.22.3).
    const socket = new WebSocket(url, ['convai']);
    this.socket = socket;
    this.live = false;
    socket.addEventListener('open', () => {
      if (socket === this.socket) socket.send(JSON.stringify(initiationMessage(this.setup)));
    });
    socket.addEventListener('message', (ev: MessageEvent) => {
      if (socket !== this.socket) return;
      let raw: unknown = null;
      try {
        raw = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      void this.handle(raw);
    });
    socket.addEventListener('close', (ev: CloseEvent) => {
      // A socket left behind for a new voice closes quietly.
      if (this.over || socket !== this.socket) return;
      if (this.resumed && !this.live) this.on.error('The new voice could not connect, so the call ended. Your choice is saved for the next call.');
      else if (ev.code !== 1000 && ev.reason && isModeratedVoiceRefusal(ev.reason)) {
        // The chat calls again with a voice calls may use, and says why; else the person is told what to change.
        if (!this.on.voiceRefused?.()) this.on.error(this.moderatedVoiceWords());
      } else if (ev.code !== 1000 && ev.reason) this.on.error(`The call ended: ${ev.reason}`);
      this.finish();
    });
    socket.addEventListener('error', () => {
      if (!this.over && socket === this.socket) this.on.error('The voice connection failed.');
    });
  }

  /**
   * A NEW VOICE OR SPEED, MID-CALL (2.0.6). ElevenLabs sets both when a
   * conversation starts, so the call moves to a new conversation: once the
   * voice has finished what it is saying and no request is with the bot, the
   * socket is closed, a new one opens with the new voice, and it is told the
   * call so far. The microphone, the lines, the timer and the call's end stay
   * the call's own: one call, one record. `url` is a fresh signed address.
   */
  switchVoice(voice: BotVoice, url: string): void {
    if (this.over) return;
    this.switchTo = { voice, url };
    this.maybeSwitch();
  }

  private maybeSwitch(): void {
    const next = this.switchTo;
    if (!next || this.over || !this.live || this.busy > 0 || this.sources.length) return;
    this.switchTo = null;
    const old = this.socket;
    this.socket = null;
    this.stopPlayback();
    this.pending = [];
    this.pendingLength = 0;
    try {
      old?.close(1000, 'Switching voice');
    } catch {
      // Already closed.
    }
    // No greeting on the new connection: the call is already going.
    this.setup = { ...this.setup, voice: next.voice, firstMessage: '' };
    this.lastInterruption = -1;
    this.resumed = true;
    this.on.phase('switching');
    this.open(next.url);
  }

  /** The voice was refused for live moderation: name the bot and where to pick another (2.0.8). */
  private moderatedVoiceWords(): string {
    return `ElevenLabs does not let calls use ${this.setup.voice.name || 'this voice'}: its owner turned on live moderation. Pick another voice for ${this.setup.botName} in its settings (Bots, ${this.setup.botName}, Voice), then call again.`;
  }

  private send(message: unknown): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private async handle(raw: unknown): Promise<void> {
    const e = parseIncoming(raw);
    switch (e.kind) {
      case 'metadata':
        this.conversationId = e.conversationId;
        this.inputRate = sampleRateOf(e.inputFormat);
        this.outputRate = sampleRateOf(e.outputFormat);
        this.live = true;
        // A new voice mid-call hears what was said, so it goes on where the call was.
        if (this.resumed && this.lines.length) this.send(contextualUpdate(callSoFar(this.setup.botName, this.lines)));
        await this.startAudio();
        if (!this.over) this.on.phase(this.busy ? 'thinking' : 'listening');
        this.maybeSwitch();
        return;
      case 'audio':
        if (e.eventId <= this.lastInterruption) return;
        this.play(e.base64);
        return;
      case 'interruption':
        this.lastInterruption = e.eventId;
        this.stopPlayback();
        return;
      case 'userDraft':
        if (e.text.trim()) this.on.draft('you', e.text);
        return;
      case 'agentDraft':
        if (e.text.trim()) this.on.draft('voice', e.text);
        return;
      case 'user':
        this.on.draft('you', null);
        if (e.text.trim()) this.addLine('you', e.text);
        if (!this.busy) this.on.phase('thinking');
        return;
      case 'agent':
        this.on.draft('voice', null);
        if (e.text.trim()) this.addLine('voice', e.text);
        return;
      case 'correction': {
        const last = [...this.lines].reverse().find((l) => l.who === 'voice');
        if (last && e.text.trim()) {
          last.text = e.text;
          this.on.changed(last);
        }
        return;
      }
      case 'tool':
        await this.runTool(e.name, e.callId, e.parameters);
        return;
      case 'ping':
        this.send(pong(e.eventId));
        return;
      case 'error':
        this.on.error(e.message);
        return;
      default:
        return;
    }
  }

  private async runTool(name: string, callId: string, params: Record<string, unknown>): Promise<void> {
    if (name !== ASK_BOT_TOOL) {
      this.send(toolResult(callId, `There is no tool called ${name}.`, true));
      return;
    }
    const request = typeof params.request === 'string' ? params.request.trim() : '';
    if (!request) {
      this.send(toolResult(callId, 'Nothing was asked.', true));
      return;
    }
    this.busy += 1;
    this.on.phase('thinking');
    try {
      const answer = await this.on.askBot(request);
      this.send(toolResult(callId, answer || voiceReply('')));
    } catch (error) {
      this.send(toolResult(callId, `That did not work: ${error instanceof Error ? error.message : String(error)}`, true));
    } finally {
      this.busy -= 1;
      if (!this.busy && !this.over && !this.sources.length) this.on.phase('listening');
      this.maybeSwitch();
    }
  }

  /** A late answer: the bot finished after the voice moved on. The voice says it. */
  announce(text: string): void {
    this.send(userMessage(`(The answer is ready. Say it now, briefly.) ${text}`));
  }

  /** Background for the voice that it does not answer to. */
  tell(text: string): void {
    this.send(contextualUpdate(text));
  }

  private addLine(who: CallLine['who'], text: string): void {
    const line = { who, text, at: Date.now() };
    this.lines.push(line);
    this.on.line(line);
  }

  /* --------------------------------------------------------- microphone */

  private async startAudio(): Promise<void> {
    if (!this.stream || this.inCtx) return;
    const ctx = new AudioContext();
    this.inCtx = ctx;
    const source = ctx.createMediaStreamSource(this.stream);
    this.nodes.push(source);
    const onFrame = (frame: Float32Array) => this.capture(frame, ctx.sampleRate);
    try {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const node = new AudioWorkletNode(ctx, 'aic-voice-capture');
      node.port.onmessage = (ev: MessageEvent<Float32Array>) => onFrame(ev.data);
      source.connect(node);
      this.nodes.push(node);
    } catch {
      /* 2.0.8: the call ended while the microphone was starting (ElevenLabs refused the voice, the person hung up):
         closing the audio made this fail, and the person got a second, wrong notice about the microphone. */
      if (this.over || ctx.state === 'closed') return;
      // Every Obsidian from the plugin's floor (1.8.7) has AudioWorklet; if it still cannot load, say so and end.
      this.on.error('The microphone could not be read here, so the call cannot hear you. Try again, or restart Obsidian.');
      this.hangUp();
    }
  }

  private capture(frame: Float32Array, rate: number): void {
    if (this.over || this.muted) return;
    const chunk = resample(frame, rate, this.inputRate);
    this.pending.push(chunk);
    this.pendingLength += chunk.length;
    if (this.pendingLength < this.inputRate * CHUNK_SECONDS) return;
    const all = new Float32Array(this.pendingLength);
    let at = 0;
    for (const c of this.pending) {
      all.set(c, at);
      at += c.length;
    }
    this.pending = [];
    this.pendingLength = 0;
    this.send(audioChunk(floatToPcm16Base64(all)));
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  /* -------------------------------------------------------------- voice */

  private play(base64: string): void {
    const samples = pcm16Base64ToFloat(base64);
    if (!samples.length) return;
    const ctx = (this.outCtx ??= new AudioContext());
    void ctx.resume();
    const buffer = ctx.createBuffer(1, samples.length, this.outputRate);
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    this.playAt = Math.max(this.playAt, ctx.currentTime + 0.02);
    src.start(this.playAt);
    this.playAt += buffer.duration;
    this.sources.push(src);
    this.on.phase('speaking');
    src.onended = () => {
      this.sources = this.sources.filter((s) => s !== src);
      if (!this.sources.length && !this.over) this.on.phase(this.busy ? 'thinking' : 'listening');
      this.maybeSwitch();
    };
  }

  private stopPlayback(): void {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        // Already stopped.
      }
    }
    this.sources = [];
    this.playAt = 0;
  }

  /* --------------------------------------------------------------- end */

  hangUp(): void {
    if (this.over) return;
    try {
      this.socket?.close(1000, 'The person ended the call');
    } catch {
      // Closing a closed socket.
    }
    this.finish();
  }

  private fail(message: string): void {
    this.on.error(message);
    this.finish();
  }

  private finish(): void {
    liveCalls.delete(this);
    if (this.over) return;
    this.over = true;
    this.switchTo = null;
    this.stopPlayback();
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    this.nodes = [];
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.inCtx?.close();
    void this.outCtx?.close();
    this.on.phase('ended');
    this.on.ended(this.lines, this.startedAt, Date.now());
  }
}

/** Where to allow the microphone, in the words of the system Obsidian runs on (2.0.8; the chat passes Obsidian's Platform). */
export function microphoneHelp(os: 'mac' | 'win' | 'other'): string {
  if (os === 'mac') return 'Obsidian may not use the microphone. Allow it in System Settings, Privacy & Security, Microphone, Obsidian; then quit and reopen Obsidian and call again.';
  if (os === 'win') return 'Obsidian may not use the microphone. Allow it in Settings, Privacy & security, Microphone ("Let desktop apps access your microphone"), then call again.';
  return 'Obsidian may not use the microphone. Allow it in your system\'s privacy settings for the microphone, then call again.';
}
