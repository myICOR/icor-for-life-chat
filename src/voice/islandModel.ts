/* THE CALL ISLAND, AS DATA (2.0.6). Tom, 9 Dec 2026: "can we make the voice
 * change and talking speed and live transcription accessible through the
 * nodge? also can we make it floating so I could move it around and it stays
 * on top even if I minimize Obsidian?"
 *
 * Everything here is pure, so the suite checks it without Electron: the
 * island's page, the words its buttons send back through the page's title,
 * where it goes on the screens, how tall it is with a panel open, and what a
 * transcript line looks like in it. island.ts does the window. */

import { SPEED_MAX, SPEED_MIN, clampSpeed, stripAudioTags } from './protocol';
import type { CallLine } from './protocol';

/** Room round the pill for its shadow (it floats): the window is this much larger on every side. */
export const ISLAND_MARGIN = 12;
export const ISLAND_PILL_WIDTH = 460;
export const ISLAND_PILL_HEIGHT = 64;
/** Between the pill and an open panel. */
export const ISLAND_GAP = 8;
/** The transcript panel: about six lines of words, scrolling. */
export const ISLAND_TRANSCRIPT_HEIGHT = 148;
/** The voice and speed panel: five voices in view, scrolling, and the speed row. */
export const ISLAND_SETTINGS_HEIGHT = 236;
export const ISLAND_WIDTH = ISLAND_PILL_WIDTH + ISLAND_MARGIN * 2;
/** The speed steps the island's − and + take. */
export const ISLAND_SPEED_STEP = 0.05;
/** At most this many lines are kept in the island's transcript; the chat keeps them all. */
export const ISLAND_MAX_LINES = 60;

export type IslandPanel = 'none' | 'transcript' | 'settings';

/** The window's size with a panel open or none. */
export function islandSize(panel: IslandPanel): { width: number; height: number } {
  const extra = panel === 'transcript' ? ISLAND_GAP + ISLAND_TRANSCRIPT_HEIGHT : panel === 'settings' ? ISLAND_GAP + ISLAND_SETTINGS_HEIGHT : 0;
  return { width: ISLAND_WIDTH, height: ISLAND_MARGIN + ISLAND_PILL_HEIGHT + extra + ISLAND_MARGIN };
}

/* ------------------------------------------------------------- the title channel */

/**
 * What the island's page asks for. The page has no Node and no preload: it
 * sets its title to `aic:<what>[:<value>…]:<count>` and the plugin reads the
 * title. The count makes every press a new title, so the same button twice is
 * two presses.
 */
export type IslandCommand =
  | { kind: 'mute' }
  | { kind: 'end' }
  | { kind: 'transcript' }
  | { kind: 'settings' }
  | { kind: 'home' }
  | { kind: 'voice'; id: string }
  | { kind: 'speed'; speed: number }
  /** The window's top left while it is dragged (`move`), and where it was let go (`moved`). */
  | { kind: 'move' | 'moved'; x: number; y: number };

const VOICE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const COORD = /^-?\d{1,6}$/;

/** A title the page set, as a command; null for anything else (its own "Call", or a title it did not mean). */
export function parseIslandCommand(title: string): IslandCommand | null {
  if (!title.startsWith('aic:')) return null;
  const parts = title.slice(4).split(':');
  const count = parts.pop();
  if (!count || !/^\d+$/.test(count)) return null;
  const [what, a, b] = parts;
  switch (what) {
    case 'mute':
    case 'end':
    case 'transcript':
    case 'settings':
    case 'home':
      return parts.length === 1 ? { kind: what } : null;
    case 'voice': {
      if (parts.length !== 2 || !a) return null;
      let id = '';
      try {
        id = decodeURIComponent(a);
      } catch {
        return null;
      }
      return VOICE_ID.test(id) ? { kind: 'voice', id } : null;
    }
    case 'speed': {
      if (parts.length !== 2 || !a || !/^\d(?:\.\d{1,3})?$/.test(a)) return null;
      const n = Number(a);
      if (n < SPEED_MIN - 1e-9 || n > SPEED_MAX + 1e-9) return null;
      return { kind: 'speed', speed: clampSpeed(n) };
    }
    case 'move':
    case 'moved':
      if (parts.length !== 3 || !a || !b || !COORD.test(a) || !COORD.test(b)) return null;
      return { kind: what, x: Number(a), y: Number(b) };
    default:
      return null;
  }
}

/* -------------------------------------------------------------- the place on screen */

export interface IslandRect { x: number; y: number; width: number; height: number }
export interface IslandDisplay { id: number; bounds: IslandRect }
/** Where the person left the island: its window's top left, and the display it was on. */
export interface IslandPlace { x: number; y: number; displayId?: number }

/** A remembered place from voice.json; null when there is none or it is not one. */
export function islandPlaceFrom(raw: unknown): IslandPlace | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.x !== 'number' || typeof r.y !== 'number' || !Number.isFinite(r.x) || !Number.isFinite(r.y)) return null;
  const place: IslandPlace = { x: Math.round(r.x), y: Math.round(r.y) };
  if (typeof r.displayId === 'number' && Number.isFinite(r.displayId)) place.displayId = r.displayId;
  return place;
}

/** The top centre of a display: where the island opens the first time, and where a double-click puts it back. */
export function homePlace(display: IslandDisplay, width = ISLAND_WIDTH): { x: number; y: number } {
  const b = display.bounds;
  return { x: Math.round(b.x + (b.width - width) / 2), y: b.y };
}

function overlap(a: IslandRect, b: IslandRect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** A top left moved just enough that a window of this size lies wholly on the display. */
export function clampOnto(pos: { x: number; y: number }, size: { width: number; height: number }, display: IslandDisplay): { x: number; y: number } {
  const b = display.bounds;
  const x = Math.min(Math.max(pos.x, b.x), b.x + Math.max(0, b.width - size.width));
  const y = Math.min(Math.max(pos.y, b.y), b.y + Math.max(0, b.height - size.height));
  return { x: Math.round(x), y: Math.round(y) };
}

/**
 * Where the island goes. The remembered place, on the display it was on (or,
 * when that one is gone, the display it overlaps most), pulled wholly onto
 * it; when it is on no display at all (a screen was unplugged), the top
 * centre of the display the person is looking at.
 */
export function placeIsland(
  saved: IslandPlace | null, displays: readonly IslandDisplay[], current: IslandDisplay, size: { width: number; height: number },
): { x: number; y: number; displayId: number } {
  if (saved) {
    const rect = { x: saved.x, y: saved.y, width: size.width, height: size.height };
    const own = displays.find((d) => d.id === saved.displayId && overlap(rect, d.bounds) > 0);
    let best: IslandDisplay | null = own ?? null;
    if (!best) {
      let most = 0;
      for (const d of displays) {
        const o = overlap(rect, d.bounds);
        if (o > most) {
          most = o;
          best = d;
        }
      }
    }
    if (best) return { ...clampOnto(saved, size, best), displayId: best.id };
  }
  return { ...clampOnto(homePlace(current, size.width), size, current), displayId: current.id };
}

/* ------------------------------------------------------------------ the words */

/** A line as the island shows it: the words only, never the voice's audio tags, on one line. */
export function islandLine(who: CallLine['who'], text: string): string {
  const words = who === 'voice' ? stripAudioTags(text) : text;
  return words.replace(/\s+/g, ' ').trim();
}

/* ------------------------------------------------------------------- the page */

export interface IslandPageSetup {
  botName: string;
  /** The bot's still face, the inside of a 100 box (faceIconSvg). */
  faceSvg: string;
  /** Its colour, for the ring that shows it speaking. */
  colour: string;
}

/* Our own glyphs, drawn on a 24 grid with a 2 stroke and round ends (INKLINE). */
const GLYPH = {
  tune: '<path d="M4 8h9M17 8h3M4 16h3M11 16h9"/><circle cx="15" cy="8" r="2"/><circle cx="9" cy="16" r="2"/>',
  words: '<path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"/><path d="M8 9h8M8 12h5"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4"/>',
  end: '<path d="M3 15c5-5 13-5 18 0l-2.5 2.5-3-2V12a11 11 0 0 0-7 0v3.5l-3 2Z"/>',
};
const svg = (paths: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

/**
 * The island's page: the pill (face, name, what the call is doing, the words,
 * four round buttons) and under it one panel at a time, the transcript or the
 * voice and speed. Its parts are filled by `__aic` with `textContent` and
 * `createElement` only; nothing that comes from the call or the person's
 * account is ever written as markup. INKLINE on ink: the marker once, on hang
 * up; a shadow, because it floats.
 */
export function islandPage(setup: IslandPageSetup): string {
  const name = setup.botName.replace(/[<>&"]/g, '');
  const colour = /^#[0-9a-f]{3,8}$/i.test(setup.colour) ? setup.colour : '#8E897D';
  const M = ISLAND_MARGIN;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Call</title><style>
html,body{margin:0;background:transparent;overflow:hidden;font:13px/1.35 -apple-system,BlinkMacSystemFont,"Inter",system-ui,sans-serif;color:#F6F3EC;-webkit-user-select:none;user-select:none;cursor:default}
.wrap{position:absolute;inset:${M}px;display:flex;flex-direction:column;gap:${ISLAND_GAP}px}
.isl{height:${ISLAND_PILL_HEIGHT}px;flex:none;background:#090A0C;border:1px solid #272727;border-radius:26px;display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:12px;padding:0 12px 0 14px;box-sizing:border-box;box-shadow:0 8px 24px rgba(0,0,0,.45),0 1px 3px rgba(0,0,0,.4);cursor:grab;touch-action:none}
.isl.drag{cursor:grabbing}
.face{position:relative;width:40px;height:40px}
.face svg{width:40px;height:40px;display:block}
.ring{position:absolute;inset:-4px;border-radius:50%;border:2px solid ${colour};opacity:0;transition:opacity .2s}
.speaking .ring{opacity:.9;animation:p 1s ease-in-out infinite}
.thinking .ring,.switching .ring{opacity:.45}
@keyframes p{0%,100%{transform:scale(.92)}50%{transform:scale(1.06)}}
.mid{min-width:0}
.top{display:flex;gap:8px;align-items:baseline;min-width:0}
.name{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:45%}
.st{color:#A9A497;font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.words{margin-top:2px;color:#C9C4B8;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.words.draft{color:#A9A497}
.who{color:#A9A497;margin-right:4px}
.btns{display:flex;gap:6px}
button{font:inherit;color:inherit;border:0;cursor:pointer;padding:0}
.b{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;background:#1B1B1B;color:#F6F3EC}
.b:hover{background:#272727}
.b.on{background:#F6F3EC;color:#090A0C}
.b.end{background:#FF5A2D;color:#090A0C}
.b.end:hover{background:#B8380F;color:#F6F3EC}
.b svg{width:17px;height:17px}
.panel{display:none;flex:none;background:#121212;border:1px solid #272727;border-radius:26px;box-shadow:0 8px 24px rgba(0,0,0,.45),0 1px 3px rgba(0,0,0,.4);box-sizing:border-box;overflow:hidden}
.panel.open{display:flex;flex-direction:column}
#pt{height:${ISLAND_TRANSCRIPT_HEIGHT}px;padding:12px 6px 12px 16px}
#tl{overflow-y:auto;flex:1;padding-right:10px;-webkit-user-select:text;user-select:text;cursor:auto}
.row{margin:0 0 6px;line-height:18px;color:#C9C4B8}
.row .who{font-weight:600;color:#F6F3EC}
.row.you .who{color:#A9A497}
.row.draft{color:#A9A497}
.empty{color:#6E6A60;line-height:18px}
#ps{height:${ISLAND_SETTINGS_HEIGHT}px;padding:12px 16px}
.h{color:#A9A497;font-size:12px;margin:0 0 6px}
#vl{overflow-y:auto;height:140px;margin:0 -8px;padding:0 4px}
.vo{display:flex;align-items:center;gap:8px;width:100%;min-height:28px;padding:0 8px;border-radius:8px;text-align:left;background:transparent;color:#C9C4B8}
.vo:hover{background:#1B1B1B}
.vo .ck{width:14px;flex:none;color:#F6F3EC}
.vo.on{color:#F6F3EC;font-weight:600}
.vo .nm{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sp{display:flex;align-items:center;gap:8px;margin-top:10px}
.sp .h{margin:0;flex:1}
.sb{width:28px;height:28px;border-radius:50%;background:#1B1B1B;font-size:16px;line-height:28px;text-align:center}
.sb:hover{background:#272727}
.sb:disabled{opacity:.4;cursor:default}
#sv{min-width:46px;text-align:center;font-variant-numeric:tabular-nums}
#sn{color:#6E6A60;font-size:12px;margin-top:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (prefers-reduced-motion:reduce){.speaking .ring{animation:none}}
</style></head><body>
<div class="wrap">
<div class="isl" id="isl" title="Drag to move. Double-click to put it back at the top.">
  <div class="face"><svg viewBox="0 0 100 100" aria-hidden="true">${setup.faceSvg}</svg><div class="ring"></div></div>
  <div class="mid"><div class="top"><span class="name">${name}</span><span class="st" id="st">Connecting…</span></div><div class="words" id="w"></div></div>
  <div class="btns">
    <button class="b" id="s" title="Voice and speed" aria-label="Voice and speed">${svg(GLYPH.tune)}</button>
    <button class="b" id="t" title="Transcript" aria-label="Transcript">${svg(GLYPH.words)}</button>
    <button class="b" id="m" title="Mute" aria-label="Mute">${svg(GLYPH.mic)}</button>
    <button class="b end" id="e" title="Hang up" aria-label="Hang up">${svg(GLYPH.end)}</button>
  </div>
</div>
<div class="panel" id="pt" role="log" aria-live="polite" aria-label="Live transcript"><div id="tl"><div class="empty" id="te">What you and ${name} say shows here as it is spoken.</div></div></div>
<div class="panel" id="ps" aria-label="Voice and speed">
  <div class="h">Voice</div>
  <div id="vl"></div>
  <div class="sp"><span class="h">Speed</span><button class="sb" id="sm" aria-label="Slower">−</button><span id="sv">1.00×</span><button class="sb" id="sp" aria-label="Faster">+</button></div>
  <div id="sn"></div>
</div>
</div>
<script>
const W={connecting:'Connecting…',listening:'Listening',thinking:'Working on it',speaking:'Speaking',switching:'Switching voice…',ended:'Call ended'};
const NAME=${JSON.stringify(name)},SMIN=${SPEED_MIN},SMAX=${SPEED_MAX},STEP=${ISLAND_SPEED_STEP},MAX=${ISLAND_MAX_LINES};
const $=(id)=>document.getElementById(id);
let n=0;const st={phase:'connecting',time:'',muted:false,panel:'none',voice:'',speed:1};
const tap=(...a)=>{document.title='aic:'+a.join(':')+':'+(++n)};
$('m').onclick=()=>tap('mute');
$('e').onclick=()=>tap('end');
$('t').onclick=()=>tap('transcript');
$('s').onclick=()=>tap('settings');
/* Dragging: the page works out where the window's top left should be and asks for it. */
const isl=$('isl');let grab=null,raf=0,want=null;
const target=(e)=>[Math.round(e.screenX-grab.x),Math.round(e.screenY-grab.y)];
isl.addEventListener('pointerdown',(e)=>{if(e.button!==0||e.target.closest('button'))return;grab={x:e.clientX,y:e.clientY,sx:e.screenX,sy:e.screenY,moved:false};isl.setPointerCapture(e.pointerId);});
isl.addEventListener('pointermove',(e)=>{if(!grab)return;if(!grab.moved){if(Math.abs(e.screenX-grab.sx)+Math.abs(e.screenY-grab.sy)<4)return;grab.moved=true;isl.classList.add('drag');}
  want=target(e);if(!raf)raf=requestAnimationFrame(()=>{raf=0;if(want&&grab)tap('move',want[0],want[1]);});});
const letGo=(e)=>{if(!grab)return;const g=grab;const at=g.moved?target(e):null;grab=null;want=null;isl.classList.remove('drag');if(at)tap('moved',at[0],at[1]);};
isl.addEventListener('pointerup',letGo);isl.addEventListener('pointercancel',letGo);
isl.addEventListener('dblclick',(e)=>{if(!e.target.closest('button'))tap('home');});
/* Speed: − and + step at once on screen; the choice is sent when the taps stop. */
let speedTimer=0;
const paintSpeed=()=>{$('sv').textContent=st.speed.toFixed(2)+'×';$('sm').disabled=st.speed<=SMIN+1e-9;$('sp').disabled=st.speed>=SMAX-1e-9;};
const step=(d)=>{st.speed=Math.round(Math.min(SMAX,Math.max(SMIN,st.speed+d))*100)/100;paintSpeed();clearTimeout(speedTimer);speedTimer=setTimeout(()=>tap('speed',st.speed.toFixed(2)),700);};
$('sm').onclick=()=>step(-STEP);$('sp').onclick=()=>step(STEP);
const paintVoices=()=>{for(const b of $('vl').children){const on=b.dataset.id===st.voice;b.className='vo'+(on?' on':'');b.firstChild.textContent=on?'✓':'';}};
const voices=(list)=>{const box=$('vl');box.textContent='';
  if(!list.length){const d=document.createElement('div');d.className='empty';d.textContent='No voices yet. Set up voice calls in the settings.';box.appendChild(d);return;}
  for(const v of list){const b=document.createElement('button');b.dataset.id=String(v.id);const ck=document.createElement('span');ck.className='ck';const nm=document.createElement('span');nm.className='nm';nm.textContent=String(v.name);b.appendChild(ck);b.appendChild(nm);
    b.onclick=()=>{if(st.voice===b.dataset.id)return;st.voice=b.dataset.id;paintVoices();tap('voice',encodeURIComponent(b.dataset.id));};box.appendChild(b);}
  paintVoices();};
/* The transcript: one row per line, a lighter row for words still being spoken, the newest at the bottom. */
const rows=new Map();
const put=(id,who,text,draft)=>{const tl=$('tl');const near=tl.scrollHeight-tl.scrollTop-tl.clientHeight<40;$('te')?.remove();
  let r=rows.get(id);if(!r){r=document.createElement('div');const w=document.createElement('span');w.className='who';r.appendChild(w);r.appendChild(document.createTextNode(''));rows.set(id,r);
    const firstDraft=draft?null:tl.querySelector('.row.draft');if(firstDraft)tl.insertBefore(r,firstDraft);else tl.appendChild(r);}
  r.className='row '+(who==='you'?'you':'voice')+(draft?' draft':'');r.firstChild.textContent=who==='you'?'You':NAME;r.lastChild.textContent=' '+String(text);
  while(rows.size>MAX){const [k,old]=rows.entries().next().value;old.remove();rows.delete(k);}
  if(near)tl.scrollTop=tl.scrollHeight;};
const del=(id)=>{const r=rows.get(id);if(r){r.remove();rows.delete(id);}};
window.__aic=(p)=>{
  if(p.voices)voices(p.voices);
  if('voice' in p||'speed' in p){if(typeof p.voice==='string')st.voice=p.voice;if(typeof p.speed==='number')st.speed=p.speed;paintVoices();paintSpeed();}
  if('note' in p)$('sn').textContent=String(p.note||'');
  if(Array.isArray(p.ops))for(const o of p.ops){if(o[0]==='put')put(String(o[1]),o[2],o[3],!!o[4]);else if(o[0]==='del')del(String(o[1]));}
  for(const k of ['phase','time','muted','panel'])if(k in p)st[k]=p[k];
  isl.className='isl '+st.phase+(grab&&grab.moved?' drag':'');
  $('st').textContent=(st.muted?'Muted':(W[st.phase]||''))+(st.time?' · '+st.time:'');
  $('m').className='b'+(st.muted?' on':'');$('m').title=st.muted?'Unmute':'Mute';
  $('t').className='b'+(st.panel==='transcript'?' on':'');$('s').className='b'+(st.panel==='settings'?' on':'');
  $('pt').className='panel'+(st.panel==='transcript'?' open':'');$('ps').className='panel'+(st.panel==='settings'?' open':'');
  if(st.panel==='transcript'){const tl=$('tl');tl.scrollTop=tl.scrollHeight;}
  if('text' in p){const w=$('w');w.textContent='';w.className='words'+(p.draft?' draft':'');
    if(p.who){const s=document.createElement('span');s.className='who';s.textContent=p.who==='you'?'You':NAME;w.appendChild(s);}
    w.appendChild(document.createTextNode(String(p.text||'')));}
};
paintSpeed();
</script></body></html>`;
}
