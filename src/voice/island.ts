/* THE CALL ISLAND (0.36.0; floating, 2.0.6). Feedback, 2026-11-30: "what if we
 * would add the notch overlay? especially if in a call?" While a call is on, a
 * small black island floats above every app and every desktop: the bot's face,
 * its name, what the call is doing and for how long, the words being spoken,
 * and four buttons: voice and speed, the transcript, mute, hang up.
 *
 * Tom, 9 Dec 2026: "can we make the voice change and talking speed and live
 * transcription accessible through the nodge? also can we make it floating so
 * I could move it around and it stays on top even if I minimize Obsidian?"
 * So since 2.0.6 the person drags it anywhere (a double-click puts it back at
 * the top centre), it opens where they left it, and under the pill it shows
 * one panel at a time: the live transcript, or the voice and speed.
 *
 * Obsidian's desktop app hands plugins Electron's `remote` module, so this is
 * an ordinary frameless, transparent, always-on-top window of Obsidian's own:
 * no helper app, no signing. It has no parent window, so minimizing or hiding
 * Obsidian's window leaves it on screen, and nothing here hides it on blur.
 * Where `remote` is missing (mobile, a future Obsidian), `CallIsland.open`
 * returns null and the call goes on in the chat.
 *
 * The page is a data URL (islandModel.ts); it gets text only through
 * `textContent` and talks back by changing its title, so it needs no Node and
 * no preload. A drag is the page asking for a new top left, frame by frame
 * (the page's own pointer events rather than a native drag region: a drag
 * region swallows the double-click that brings the island home). */

import { Platform } from 'obsidian';
import { isIslandWindow, type CallLine } from './protocol';
import type { CallPhase } from './call';
import {
  ISLAND_WIDTH, clampOnto, homePlace, islandLine, islandPage, islandSize, parseIslandCommand, placeIsland,
  type IslandDisplay, type IslandPanel, type IslandPlace,
} from './islandModel';

/** The parts of Electron's `remote` this uses, typed loosely (it is not in the plugin's types). */
interface Bounds { x: number; y: number; width: number; height: number }
interface RemoteWindow {
  setAlwaysOnTop(flag: boolean, level?: string): void;
  setVisibleOnAllWorkspaces(flag: boolean, opts?: Record<string, boolean>): void;
  setBounds(b: Bounds): void;
  getBounds(): Bounds;
  loadURL(url: string): Promise<void>;
  showInactive(): void;
  destroy(): void;
  isDestroyed(): boolean;
  getTitle(): string;
  webContents: { executeJavaScript(code: string): Promise<unknown>; on(event: string, cb: (...args: unknown[]) => void): void; getURL(): string };
}
interface RemoteDisplay { id: number; bounds: Bounds }
interface Remote {
  BrowserWindow: (new (opts: Record<string, unknown>) => RemoteWindow) & { getAllWindows(): RemoteWindow[] };
  screen: {
    getCursorScreenPoint(): { x: number; y: number };
    getDisplayNearestPoint(p: { x: number; y: number }): RemoteDisplay;
    getAllDisplays?(): RemoteDisplay[];
  };
}

function remote(): Remote | null {
  try {
    const req = (window as unknown as { require?: (id: string) => unknown }).require;
    const electron = req?.('electron') as { remote?: Remote } | undefined;
    const r = electron?.remote;
    return r && typeof r.BrowserWindow === 'function' && r.screen ? r : null;
  } catch {
    return null;
  }
}

const asDisplay = (d: RemoteDisplay): IslandDisplay => ({ id: d.id, bounds: { ...d.bounds } });

export interface IslandSetup {
  botName: string;
  /** The bot's still face, the inside of a 100 box (faceIconSvg). */
  faceSvg: string;
  /** Its colour, for the ring that shows it speaking. */
  colour: string;
  /** Where the person left it last time; null for the top centre. */
  place: IslandPlace | null;
  /** The transcript was open when the last call ended. */
  transcriptOpen: boolean;
  /** The person's ElevenLabs voices, for the voice list. */
  voices: ReadonlyArray<{ id: string; name: string }>;
  voiceId: string;
  speed: number;
  onMute(): void;
  onHangUp(): void;
  onVoice(id: string): void;
  onSpeed(speed: number): void;
  /** Dragged somewhere (null: put back at the top centre). */
  onPlace(place: IslandPlace | null): void;
  onTranscript(open: boolean): void;
}

export class CallIsland {
  /**
   * CLOSE ANY CALL WINDOW LEFT ON SCREEN (feedback, 2026-11-30: "I'm stuck in a
   * call… it's still talking to me"). A call window belongs to the chat that
   * opened it; when AI Chat is reloaded under a call that chat is gone and
   * nothing would close it. Run when AI Chat starts and when it stops: no
   * call outlives either. Returns how many it closed.
   */
  static sweep(): number {
    const r = remote();
    if (!r || typeof r.BrowserWindow.getAllWindows !== 'function') return 0;
    let closed = 0;
    for (const win of r.BrowserWindow.getAllWindows()) {
      try {
        if (win.isDestroyed() || !isIslandWindow(win.webContents.getURL(), win.getTitle())) continue;
        win.destroy();
        closed++;
      } catch {
        // Gone while we looked.
      }
    }
    return closed;
  }

  private win: RemoteWindow | null;
  private ready = false;
  private queued: Record<string, unknown> | null = null;
  private ops: unknown[][] = [];
  private pushAt = 0;
  private pushTimer = 0;
  private panel: IslandPanel;
  private transcriptOpen: boolean;
  /** The top the person chose: an open panel near the bottom of a screen lifts the window, closing it lets it back down. */
  private anchor: { x: number; y: number };

  private constructor(private readonly r: Remote, win: RemoteWindow, private readonly setup: IslandSetup, at: { x: number; y: number }) {
    this.win = win;
    this.anchor = at;
    this.transcriptOpen = setup.transcriptOpen;
    this.panel = setup.transcriptOpen ? 'transcript' : 'none';
    win.webContents.on('page-title-updated', (_e: unknown, title: unknown) => {
      if (typeof title === 'string') this.command(title);
    });
    this.push({ panel: this.panel, voices: setup.voices.map((v) => ({ id: v.id, name: v.name })), voice: setup.voiceId, speed: setup.speed });
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(islandPage(setup))}`).then(() => {
      this.ready = true;
      win.showInactive();
      this.flush();
    });
  }

  /** The island for a call, or null where Obsidian cannot open a window of its own. */
  static open(setup: IslandSetup): CallIsland | null {
    const r = remote();
    if (!r) return null;
    try {
      // On the screen the pointer is on (the one the person is looking at), unless they left it somewhere.
      const current = asDisplay(r.screen.getDisplayNearestPoint(r.screen.getCursorScreenPoint()));
      const displays = typeof r.screen.getAllDisplays === 'function' ? r.screen.getAllDisplays().map(asDisplay) : [current];
      const size = islandSize(setup.transcriptOpen ? 'transcript' : 'none');
      const at = placeIsland(setup.place, displays, current, size);
      const win = new r.BrowserWindow({
        x: at.x,
        y: at.y,
        width: size.width,
        height: size.height,
        show: false,
        frame: false,
        transparent: true,
        hasShadow: false,
        resizable: false,
        // The page moves it (a drag asks for a new place); the system never does.
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        focusable: false,
        skipTaskbar: true,
        acceptFirstMouse: true,
        alwaysOnTop: true,
        enableLargerThanScreen: true,
        backgroundColor: '#00000000',
        title: 'Call',
        ...(Platform.isMacOS ? { type: 'panel' } : {}),
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, javascript: true },
      });
      // Above the menu bar, on every desktop and over full-screen apps; no parent, so Obsidian minimized or hidden leaves it.
      win.setAlwaysOnTop(true, 'screen-saver');
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      win.setBounds({ x: at.x, y: at.y, ...size });
      return new CallIsland(r, win, setup, { x: at.x, y: at.y });
    } catch (error) {
      console.warn('[icor-for-life-chat] the call island could not open', error);
      return null;
    }
  }

  /* ------------------------------------------------------------ from the page */

  private command(title: string): void {
    const c = parseIslandCommand(title);
    if (!c) return;
    switch (c.kind) {
      case 'mute':
        this.setup.onMute();
        return;
      case 'end':
        this.setup.onHangUp();
        return;
      case 'voice':
        this.setup.onVoice(c.id);
        return;
      case 'speed':
        this.setup.onSpeed(c.speed);
        return;
      case 'transcript':
        this.transcriptOpen = this.panel !== 'transcript';
        this.setup.onTranscript(this.transcriptOpen);
        this.show(this.transcriptOpen ? 'transcript' : 'none');
        return;
      case 'settings':
        this.show(this.panel === 'settings' ? (this.transcriptOpen ? 'transcript' : 'none') : 'settings');
        return;
      case 'move':
        this.moveTo(c.x, c.y, false);
        return;
      case 'moved':
        this.moveTo(c.x, c.y, true);
        return;
      case 'home': {
        const display = this.displayOf();
        if (!display) return;
        const home = homePlace(display, ISLAND_WIDTH);
        this.anchor = home;
        this.setBounds(clampOnto(home, islandSize(this.panel), display));
        this.setup.onPlace(null);
        return;
      }
    }
  }

  /** One panel under the pill, or none: the window grows before a panel shows and shrinks after it went. */
  private show(panel: IslandPanel): void {
    if (panel === this.panel) return;
    const growing = islandSize(panel).height > islandSize(this.panel).height;
    this.panel = panel;
    if (growing) {
      this.fit();
      this.push({ panel });
    } else {
      this.push({ panel });
      window.setTimeout(() => this.fit(), 160);
    }
  }

  /** The window at the person's place, at the size of what is open, wholly on its screen. */
  private fit(): void {
    const display = this.displayOf(this.anchor);
    const size = islandSize(this.panel);
    const at = display ? clampOnto(this.anchor, size, display) : this.anchor;
    this.setBounds({ ...at });
  }

  private moveTo(x: number, y: number, done: boolean): void {
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    const size = islandSize(this.panel);
    if (!done) {
      this.setBounds({ x, y });
      return;
    }
    // Let go: pulled wholly onto the screen it is on, and remembered for the next call.
    const displays = this.displays();
    const current = this.displayOf({ x, y });
    if (!current) return;
    const at = placeIsland({ x, y }, displays, current, size);
    this.anchor = { x: at.x, y: at.y };
    this.setBounds({ x: at.x, y: at.y });
    this.setup.onPlace({ x: at.x, y: at.y, displayId: at.displayId });
  }

  private setBounds(at: { x: number; y: number }): void {
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    try {
      win.setBounds({ x: Math.round(at.x), y: Math.round(at.y), ...islandSize(this.panel) });
    } catch {
      // Closing.
    }
  }

  private displays(): IslandDisplay[] {
    try {
      const all = this.r.screen.getAllDisplays?.();
      if (all?.length) return all.map(asDisplay);
    } catch {
      // Asked while a screen was unplugged.
    }
    const one = this.displayOf();
    return one ? [one] : [];
  }

  /** The display under a point of the island (its pill's centre), or the one it is on now. */
  private displayOf(at?: { x: number; y: number }): IslandDisplay | null {
    try {
      const b = at ?? this.win?.getBounds();
      if (!b) return null;
      return asDisplay(this.r.screen.getDisplayNearestPoint({ x: Math.round(b.x + ISLAND_WIDTH / 2), y: Math.round(b.y + 40) }));
    } catch {
      return null;
    }
  }

  /* ------------------------------------------------------------ to the page */

  phase(phase: CallPhase, time: string, muted: boolean): void {
    this.push({ phase, time, muted });
  }

  /** The words in the pill: the newest line, or the words still being spoken. */
  words(who: CallLine['who'] | null, text: string, draft: boolean): void {
    this.push({ who, text: who ? islandLine(who, text) : text, draft });
  }

  /** A line of the transcript, new or changed (`draft`: words still being spoken). */
  line(id: string, who: CallLine['who'], text: string, draft: boolean): void {
    this.ops.push(['put', id, who, islandLine(who, text), draft]);
    this.push({});
  }

  /** A line that went (a draft replaced by its final line). */
  drop(id: string): void {
    this.ops.push(['del', id]);
    this.push({});
  }

  /** The voice and speed the call uses now, and a line under them. */
  voiceState(voiceId: string, speed: number, note?: string): void {
    this.push({ voice: voiceId, speed, ...(note !== undefined ? { note } : {}) });
  }

  private push(patch: Record<string, unknown>): void {
    this.queued = { ...(this.queued ?? {}), ...patch };
    if (!this.ready || this.pushTimer) return;
    // At most about eight updates a second: each one is a call across to the window.
    const wait = Math.max(0, this.pushAt + 120 - Date.now());
    this.pushTimer = window.setTimeout(() => this.flush(), wait);
  }

  private flush(): void {
    this.pushTimer = 0;
    const win = this.win;
    const patch = this.queued;
    const ops = this.ops;
    this.queued = null;
    this.ops = [];
    if (!win || (!patch && !ops.length) || win.isDestroyed()) return;
    this.pushAt = Date.now();
    const all = { ...(patch ?? {}), ...(ops.length ? { ops } : {}) };
    void win.webContents.executeJavaScript(`window.__aic && window.__aic(${JSON.stringify(all)})`).catch(() => undefined);
  }

  close(): void {
    window.clearTimeout(this.pushTimer);
    const win = this.win;
    this.win = null;
    try {
      if (win && !win.isDestroyed()) win.destroy();
    } catch {
      // Already gone.
    }
  }
}
