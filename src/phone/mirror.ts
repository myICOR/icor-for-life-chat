/* Both ends of one bot's conversation in the phone window.
 *
 * On the computer, `answer` serves a bot's chat: its events from a point on,
 * waiting up to POLL_WAIT_MS for new ones, and the person's sends, OKs,
 * answers and stops. On the phone, `PhoneMirror` keeps a chat pane in step
 * with that: it asks for everything after the last event it has, applies
 * what comes back, and asks again. When the computer started the
 * conversation over (`gen` changed), the pane starts over too. */

import { POLL_WAIT_MS, type EventPage, type PhoneBot, type PhoneMethod } from './protocol';
import type { PhoneClient } from './client';

/* ------------------------------------------------------------- computer */

export interface TurnPicture {
  name: string;
  mediaType: string;
  data: string;
}

/** A bot's chat on the computer, as the phone window needs it. `ChatView` provides it. */
export interface MirrorSource {
  mirrorPage(gen: string, after: number): EventPage;
  onMirrorChange(fn: () => void): () => void;
  /** `context` is the note or canvas the phone has in front, as the phone read it; checked on the computer before use. */
  sendFromPhone(text: string, images: TurnPicture[], context: unknown): void;
  approveFromPhone(toolUseId: string, choice: string): void;
  answerFromPhone(toolUseId: string, answer: unknown): void;
  stopTurn(): void;
}

export interface HubPorts {
  hello(): { name: string; routes: unknown[]; version: string };
  bots(): PhoneBot[];
  /** The bot's chat on this computer, opened in the background when it isn't open. */
  source(botId: string): Promise<MirrorSource>;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function waitForChange(source: MirrorSource, ms: number): Promise<void> {
  return new Promise((resolve) => {
    let off: () => void = () => undefined;
    const timer = window.setTimeout(() => {
      off();
      resolve();
    }, ms);
    off = source.onMirrorChange(() => {
      window.clearTimeout(timer);
      off();
      // A short beat, so a burst of deltas travels as one page.
      window.setTimeout(resolve, 60);
    });
  });
}

/** Answer one request from a paired phone. */
export async function answer(ports: HubPorts, method: PhoneMethod, p: Record<string, unknown>): Promise<unknown> {
  switch (method) {
    case 'hello':
      return ports.hello();
    case 'bots':
      return ports.bots();
    case 'open': {
      const source = await ports.source(str(p.bot));
      return source.mirrorPage('', 0);
    }
    case 'events': {
      const source = await ports.source(str(p.bot));
      const gen = str(p.gen);
      const after = typeof p.after === 'number' ? p.after : 0;
      const first = source.mirrorPage(gen, after);
      if (first.events.length || first.gen !== gen) return first;
      const wait = Math.min(typeof p.wait === 'number' ? p.wait : 0, POLL_WAIT_MS);
      if (wait > 0) await waitForChange(source, wait);
      return source.mirrorPage(gen, after);
    }
    case 'send': {
      const source = await ports.source(str(p.bot));
      const images = Array.isArray(p.images) ? (p.images as TurnPicture[]).filter((i) => i && typeof i.data === 'string') : [];
      source.sendFromPhone(str(p.text), images, p.context ?? null);
      return true;
    }
    case 'approve': {
      const source = await ports.source(str(p.bot));
      source.approveFromPhone(str(p.toolUseId), str(p.choice));
      return true;
    }
    case 'answer': {
      const source = await ports.source(str(p.bot));
      source.answerFromPhone(str(p.toolUseId), p.answer);
      return true;
    }
    case 'stop': {
      const source = await ports.source(str(p.bot));
      source.stopTurn();
      return true;
    }
    default:
      throw new Error('That is not something this computer does.');
  }
}

/* ---------------------------------------------------------------- phone */

/** The chat pane on the phone, as the mirror needs it. */
export interface MirrorTarget {
  /** The computer started over: clear the pane. */
  reset(): void;
  apply(event: unknown): void;
  /** Whether the window is live; `detail` says why not. */
  linkChanged(live: boolean, detail: string | null): void;
}

export class PhoneMirror {
  private gen = '';
  private next = 0;
  private alive = true;
  private delay = 1000;
  private wake: (() => void) | null = null;

  constructor(
    private readonly client: PhoneClient,
    readonly botId: string,
    private readonly target: MirrorTarget,
  ) {}

  /** Load the conversation as the computer has it, then keep it in step. */
  begin(): void {
    void this.run();
  }

  dispose(): void {
    this.alive = false;
    this.wake?.();
  }

  /** The phone came back to the front, or the network changed: ask now rather than after the back-off. */
  poke(): void {
    this.delay = 1000;
    this.wake?.();
  }

  private async run(): Promise<void> {
    let opened = false;
    while (this.alive) {
      try {
        const page = opened
          ? await this.client.call<EventPage>('events', { bot: this.botId, gen: this.gen, after: this.next, wait: POLL_WAIT_MS }, POLL_WAIT_MS + 15_000)
          : await this.client.call<EventPage>('open', { bot: this.botId }, 20_000);
        if (!this.alive) return;
        if (!opened || page.gen !== this.gen) {
          if (!opened) void this.client.hello().catch(() => undefined); // learn the ways in the computer has now
          this.target.reset();
          opened = true;
        }
        for (const e of page.events) this.target.apply(e);
        this.gen = page.gen;
        this.next = page.next;
        this.delay = 1000;
        this.target.linkChanged(true, null);
      } catch (error) {
        if (!this.alive) return;
        this.target.linkChanged(false, error instanceof Error ? error.message : String(error));
        await this.sleep(this.delay);
        this.delay = Math.min(this.delay * 2, 30_000);
      }
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = window.setTimeout(done, ms);
      function done(): void {
        window.clearTimeout(timer);
        resolve();
      }
      this.wake = () => {
        this.wake = null;
        done();
      };
    });
  }

  send(text: string, images: TurnPicture[], context: unknown): Promise<unknown> {
    return this.client.call('send', { bot: this.botId, text, images, context }, 60_000);
  }

  approve(toolUseId: string, choice: string): Promise<unknown> {
    return this.client.call('approve', { bot: this.botId, toolUseId, choice });
  }

  answerQuestion(toolUseId: string, value: unknown): Promise<unknown> {
    return this.client.call('answer', { bot: this.botId, toolUseId, answer: value });
  }

  stop(): Promise<unknown> {
    return this.client.call('stop', { bot: this.botId });
  }
}
