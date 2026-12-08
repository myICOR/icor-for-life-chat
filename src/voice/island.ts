/* THE CALL AT THE TOP OF THE SCREEN (0.36.0). Feedback, 2026-11-30: "what if we
 * would add the notch overlay? especially if in a call?" While a call is on,
 * a small black island sits at the top centre of the screen, round the
 * notch on a Mac that has one: the bot's face, its name, what the call is
 * doing and for how long, the words being spoken, mute and hang up. It stays
 * above every app and every desktop, so the call can be followed and ended
 * while Obsidian is behind other windows.
 *
 * Obsidian's desktop app hands plugins Electron's `remote` module, so this is
 * an ordinary frameless, transparent, always-on-top window of Obsidian's own:
 * no helper app, no signing. Where `remote` is missing (mobile, a future
 * Obsidian), `CallIsland.open` returns null and the call goes on in the chat.
 * The page is a data URL written here; it gets text only through `textContent`
 * and talks back by changing its title, so it needs no Node and no preload. */

import { Platform } from 'obsidian';
import { isIslandWindow, type CallLine } from './protocol';
import type { CallPhase } from './call';

/** The parts of Electron's `remote` this uses, typed loosely (it is not in the plugin's types). */
interface RemoteWindow {
  setAlwaysOnTop(flag: boolean, level?: string): void;
  setVisibleOnAllWorkspaces(flag: boolean, opts?: Record<string, boolean>): void;
  setBounds(b: { x: number; y: number; width: number; height: number }): void;
  loadURL(url: string): Promise<void>;
  showInactive(): void;
  destroy(): void;
  isDestroyed(): boolean;
  getTitle(): string;
  webContents: { executeJavaScript(code: string): Promise<unknown>; on(event: string, cb: (...args: unknown[]) => void): void; getURL(): string };
}
interface Remote {
  BrowserWindow: (new (opts: Record<string, unknown>) => RemoteWindow) & { getAllWindows(): RemoteWindow[] };
  screen: {
    getCursorScreenPoint(): { x: number; y: number };
    getDisplayNearestPoint(p: { x: number; y: number }): { bounds: { x: number; y: number; width: number; height: number }; workArea: { y: number } };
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

const WIDTH = 400;
const HEIGHT = 92;

export interface IslandSetup {
  botName: string;
  /** The bot's still face, the inside of a 100 box (faceIconSvg). */
  faceSvg: string;
  /** Its colour, for the ring that shows it speaking. */
  colour: string;
  onMute(): void;
  onHangUp(): void;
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
  private pushAt = 0;
  private pushTimer = 0;

  private constructor(win: RemoteWindow, setup: IslandSetup) {
    this.win = win;
    win.webContents.on('page-title-updated', (_e: unknown, title: unknown) => {
      if (typeof title !== 'string') return;
      if (title.startsWith('aic:mute')) setup.onMute();
      else if (title.startsWith('aic:end')) setup.onHangUp();
    });
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page(setup))}`).then(() => {
      this.ready = true;
      win.showInactive();
      if (this.queued) this.flush();
    });
  }

  /** The island for a call, or null where Obsidian cannot open a window of its own. */
  static open(setup: IslandSetup): CallIsland | null {
    const r = remote();
    if (!r) return null;
    try {
      // On the screen the pointer is on: the one the person is looking at.
      const display = r.screen.getDisplayNearestPoint(r.screen.getCursorScreenPoint());
      const { bounds } = display;
      const win = new r.BrowserWindow({
        x: Math.round(bounds.x + (bounds.width - WIDTH) / 2),
        y: bounds.y,
        width: WIDTH,
        height: HEIGHT,
        show: false,
        frame: false,
        transparent: true,
        hasShadow: false,
        resizable: false,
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
      // Above the menu bar, on every desktop and over full-screen apps.
      win.setAlwaysOnTop(true, 'screen-saver');
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      win.setBounds({ x: Math.round(bounds.x + (bounds.width - WIDTH) / 2), y: bounds.y, width: WIDTH, height: HEIGHT });
      return new CallIsland(win, setup);
    } catch (error) {
      console.warn('[icor-for-life-chat] the call island could not open', error);
      return null;
    }
  }

  phase(phase: CallPhase, time: string, muted: boolean): void {
    this.push({ phase, time, muted });
  }

  /** The words to show: the newest line, or the words still being spoken. */
  words(who: CallLine['who'] | null, text: string, draft: boolean): void {
    this.push({ who, text, draft });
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
    this.queued = null;
    if (!win || !patch || win.isDestroyed()) return;
    this.pushAt = Date.now();
    void win.webContents.executeJavaScript(`window.__aic && window.__aic(${JSON.stringify(patch)})`).catch(() => undefined);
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

/** The island's page: a black shape hanging from the top edge, its parts filled by `__aic`. */
function page(setup: IslandSetup): string {
  const name = setup.botName.replace(/[<>&"]/g, '');
  const colour = /^#[0-9a-f]{3,8}$/i.test(setup.colour) ? setup.colour : '#888888';
  return `<!doctype html><html><head><meta charset="utf-8"><title>Call</title><style>
html,body{margin:0;background:transparent;overflow:hidden;font:13px/1.35 -apple-system,BlinkMacSystemFont,"Inter",system-ui,sans-serif;color:#F2EFE8;-webkit-user-select:none;cursor:default}
.isl{position:absolute;left:0;right:0;top:0;height:${HEIGHT - 6}px;background:#000;border-radius:0 0 26px 26px;display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:12px;padding:6px 14px 6px 14px;box-sizing:border-box}
.face{position:relative;width:42px;height:42px}
.face svg{width:42px;height:42px;display:block}
.ring{position:absolute;inset:-4px;border-radius:50%;border:2px solid ${colour};opacity:0;transition:opacity .2s}
.speaking .ring{opacity:.9;animation:p 1s ease-in-out infinite}
.thinking .ring{opacity:.45}
@keyframes p{0%,100%{transform:scale(.92)}50%{transform:scale(1.06)}}
.mid{min-width:0}
.top{display:flex;gap:8px;align-items:baseline}
.name{font-weight:600}
.st{color:#9A978F;font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap}
.words{margin-top:2px;color:#D9D6CE;font-size:12.5px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.words.draft{color:#9A978F}
.who{color:#9A978F;margin-right:4px}
.btns{display:flex;gap:8px}
button{width:34px;height:34px;border-radius:50%;border:0;display:grid;place-items:center;cursor:pointer;padding:0}
.mute{background:#2A2A2A;color:#F2EFE8}.mute.on{background:#F2EFE8;color:#000}
.end{background:#E5484D;color:#fff}
button svg{width:17px;height:17px}
@media (prefers-reduced-motion:reduce){.speaking .ring{animation:none}}
</style></head><body>
<div class="isl" id="isl">
  <div class="face"><svg viewBox="0 0 100 100" aria-hidden="true">${setup.faceSvg}</svg><div class="ring"></div></div>
  <div class="mid"><div class="top"><span class="name">${name}</span><span class="st" id="st">Connecting…</span></div><div class="words" id="w"></div></div>
  <div class="btns">
    <button class="mute" id="m" title="Mute"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4"/></svg></button>
    <button class="end" id="e" title="Hang up"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 15c5-5 13-5 18 0l-2.5 2.5-3-2V12a11 11 0 0 0-7 0v3.5l-3 2Z"/></svg></button>
  </div>
</div>
<script>
const W={connecting:'Connecting…',listening:'Listening',thinking:'Working on it',speaking:'Speaking',ended:'Call ended'};
let n=0;const st={phase:'connecting',time:'',muted:false};
const tap=(w)=>{document.title='aic:'+w+':'+(++n)};
document.getElementById('m').onclick=()=>tap('mute');
document.getElementById('e').onclick=()=>tap('end');
window.__aic=(p)=>{
  Object.assign(st,p);
  const isl=document.getElementById('isl');isl.className='isl '+st.phase;
  document.getElementById('st').textContent=(st.muted?'Muted':(W[st.phase]||''))+(st.time?' · '+st.time:'');
  document.getElementById('m').className='mute'+(st.muted?' on':'');
  if('text' in p){const w=document.getElementById('w');w.textContent='';w.className='words'+(p.draft?' draft':'');
    if(p.who){const s=document.createElement('span');s.className='who';s.textContent=p.who==='you'?'You':${JSON.stringify(name)};w.appendChild(s);}
    w.appendChild(document.createTextNode(p.text||''));}
};
</script></body></html>`;
}
