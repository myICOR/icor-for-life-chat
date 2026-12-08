/* A VIDEO AS CONTEXT (1.8.0-test.9, Asana "Drag and drop videos into the chat as context").
 *
 * A model reads pictures and words, not video. So a video dropped or pasted into the chat is turned, on this
 * computer, into what a model reads: stills through it (about one every 2 to 5 seconds, at most 30), one contact
 * sheet of them all, and what is said in it when a local speech-to-text is there. The system's own `ffmpeg` does the
 * pictures; `whisper-cli` (whisper.cpp) with a model in ~/.cache/whisper-cpp/ does the words. Nothing is uploaded
 * anywhere and nothing new lands in the vault: the work files go in a temp folder outside it, removed when done, and
 * the video stays where it is.
 *
 * Node modules are reached with `require()` inside the functions: this file is on the view's static import graph,
 * and Obsidian mobile, which has no Node, evaluates the bundle too (test/mobile-load.test.mjs). On a phone there is
 * no ffmpeg: the chip says so. */

/** The kinds of video the chat takes. */
export const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'webm'] as const;

/** A file is a video the chat takes: by its type, or by its name when the type is empty (a file from Finder can be). */
export function isVideoFile(name: string, type: string): boolean {
  const ext = (name.split('.').pop() ?? '').toLowerCase();
  if ((VIDEO_EXTENSIONS as readonly string[]).includes(ext)) return true;
  return type === 'video/mp4' || type === 'video/quicktime' || type === 'video/x-m4v' || type === 'video/webm';
}

/** The most stills a video gives. */
export const MAX_FRAMES = 30;

/**
 * Where the stills are taken: about one every 2 to 5 seconds, at most 30, each in the middle of its stretch. A short
 * clip gets one every 2 s; a long one is spread over its whole length so the end is seen too.
 */
export function framePlan(durationSec: number): { interval: number; times: number[] } {
  const d = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  if (d === 0) return { interval: 0, times: [0] };
  const interval = Math.max(2, d / MAX_FRAMES);
  const count = Math.max(1, Math.min(MAX_FRAMES, Math.floor(d / interval)));
  const times: number[] = [];
  for (let i = 0; i < count; i += 1) times.push(Math.round((interval / 2 + i * interval) * 100) / 100);
  return { interval: Math.round(interval * 10) / 10, times };
}

/** A video's length as a person reads it: "0:12", "4:05", "1:02:09". */
export function videoLength(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec) || sec < 0) return '';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const two = (n: number): string => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`;
}

/** The length in ffmpeg's own words ("Duration: 00:00:12.04,"), when ffprobe is not there. */
export function durationFromFfmpeg(stderr: string): number | null {
  const m = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderr);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/** How many columns and rows the contact sheet has for `n` stills: about as wide as tall, never more than 6 across. */
export function sheetGrid(n: number): { cols: number; rows: number } {
  const count = Math.max(1, n);
  const cols = Math.min(6, Math.ceil(Math.sqrt(count)));
  return { cols, rows: Math.ceil(count / cols) };
}

/** The speech model to use from what is in the folder: the most accurate one that is still quick. */
export function pickWhisperModel(files: readonly string[]): string | null {
  const bins = files.filter((f) => /^ggml-.*\.bin$/i.test(f));
  const order = ['large-v3-turbo', 'small', 'medium', 'base', 'large-v3', 'large', 'tiny'];
  for (const key of order) {
    const hit = bins.find((f) => f.toLowerCase().startsWith(`ggml-${key}.`)) ?? bins.find((f) => f.toLowerCase().startsWith(`ggml-${key}`));
    if (hit) return hit;
  }
  return bins[0] ?? null;
}

/** Where to look for a program: the PATH the plugin was given, then Homebrew's and the usual places. */
export function toolDirs(pathEnv: string | undefined): string[] {
  const dirs = (pathEnv ?? '').split(':').filter(Boolean);
  for (const d of ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']) if (!dirs.includes(d)) dirs.push(d);
  return dirs;
}

/** What the model is told about one video, beside its pictures. */
export function videoNote(v: { name: string; path: string; durationSec: number | null; frames: number; interval: number; sheet: boolean; transcript: string | null; ffmpeg: boolean }): string {
  const length = videoLength(v.durationSec);
  const head = `[A video the person added: ${v.name}${length ? ` (${length})` : ''}, at ${v.path}.`;
  if (!v.ffmpeg) return `${head} It could not be turned into pictures here (ffmpeg is not installed), so only its path comes with this message.]`;
  const pics = v.frames
    ? ` ${v.frames} stills from it follow as pictures${v.interval ? `, one about every ${v.interval} s in order` : ''}${v.sheet ? ', then one contact sheet of them all' : ''}.`
    : ' No stills could be taken from it.';
  const words = v.transcript === null
    ? ' No transcript (no local speech-to-text, or no sound).'
    : v.transcript.trim() ? ` What is said in it (transcribed on this computer):\n${v.transcript.trim()}` : ' Nothing is said in it.';
  return `${head}${pics}${words}]`;
}

/* ------------------------------------------------------------------ desktop only, below */

interface Node {
  fs: typeof import('node:fs');
  path: typeof import('node:path');
  os: typeof import('node:os');
  cp: typeof import('node:child_process');
}

/** A Node module: `require` in Obsidian's CommonJS bundle, Node's own lookup in an ES module (the tests). */
function builtin<T>(id: string): T {
  try {
    if (typeof require === 'function') return require(id) as T;
  } catch {
    // an ES module's stand-in for require: use Node's own lookup below
  }
  const get = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process?.getBuiltinModule;
  if (!get) throw new Error('no Node here');
  return get(id) as T;
}

function node(): Node | null {
  try {
    return {
      fs: builtin<typeof import('node:fs')>('node:fs'),
      path: builtin<typeof import('node:path')>('node:path'),
      os: builtin<typeof import('node:os')>('node:os'),
      cp: builtin<typeof import('node:child_process')>('node:child_process'),
    };
  } catch {
    return null;
  }
}

/** A program's full path, or null when it is not on this computer. */
export function findTool(name: string, pathEnv = typeof process !== 'undefined' ? process.env.PATH : ''): string | null {
  const n = node();
  if (!n) return null;
  for (const dir of toolDirs(pathEnv)) {
    const full = n.path.join(dir, name);
    try {
      n.fs.accessSync(full, n.fs.constants.X_OK);
      return full;
    } catch {
      // not here
    }
  }
  return null;
}

/** Run a program; its output, or null when it failed or ran too long. Never a shell. */
function run(file: string, args: string[], opts: { timeoutMs: number; binary?: boolean } = { timeoutMs: 60_000 }): Promise<{ out: Buffer; err: string } | null> {
  const n = node();
  if (!n) return Promise.resolve(null);
  return new Promise((resolve) => {
    n.cp.execFile(file, args, { timeout: opts.timeoutMs, maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' }, (error, stdout, stderr) => {
      if (error) resolve(null);
      else resolve({ out: stdout, err: stderr.toString('utf8') });
    });
  });
}

/** A video's length in seconds, from ffprobe beside ffmpeg, else from ffmpeg's own words. */
export async function probeDuration(ffmpeg: string, file: string): Promise<number | null> {
  const n = node();
  if (!n) return null;
  const probe = n.path.join(n.path.dirname(ffmpeg), 'ffprobe');
  if (n.fs.existsSync(probe)) {
    const r = await run(probe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { timeoutMs: 15_000 });
    const d = r ? Number.parseFloat(r.out.toString('utf8').trim()) : NaN;
    if (Number.isFinite(d) && d > 0) return d;
  }
  // ffmpeg with no output exits with an error, but says the length first.
  return new Promise((resolve) => {
    n.cp.execFile(ffmpeg, ['-hide_banner', '-i', file], { timeout: 15_000 }, (_e, _o, stderr) => resolve(durationFromFfmpeg(String(stderr))));
  });
}

/** One still for the chip, as base64 JPEG, about 320 px wide. */
export async function videoThumbnail(ffmpeg: string, file: string, atSec: number): Promise<string | null> {
  const r = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, atSec)), '-i', file, '-frames:v', '1', '-vf', 'scale=320:-2', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-q:v', '5', '-'], { timeoutMs: 20_000 });
  return r && r.out.length ? r.out.toString('base64') : null;
}

export interface PreparedVideo {
  /** The stills in order, then the contact sheet: base64 JPEG. */
  images: Array<{ name: string; data: string }>;
  frames: number;
  interval: number;
  sheet: boolean;
  /** What is said in it; null when there is no local speech-to-text or no sound. */
  transcript: string | null;
}

/** The longest transcript that goes with a message. */
const TRANSCRIPT_CAP = 20_000;

/**
 * The stills, the contact sheet and the transcript of one video, made in a temp folder outside the vault that is
 * removed before this returns.
 */
export async function prepareVideo(file: string, ffmpeg: string, durationSec: number | null, home: string): Promise<PreparedVideo> {
  const n = node();
  const empty: PreparedVideo = { images: [], frames: 0, interval: 0, sheet: false, transcript: null };
  if (!n) return empty;
  const dir = n.fs.mkdtempSync(n.path.join(n.os.tmpdir(), 'icor-video-'));
  try {
    const plan = framePlan(durationSec ?? 0);
    const images: PreparedVideo['images'] = [];
    // One seek per still: quick on a long video, where decoding all of it would not be.
    for (let i = 0; i < plan.times.length; i += 1) {
      const out = n.path.join(dir, `frame-${String(i + 1).padStart(2, '0')}.jpg`);
      const r = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-ss', String(plan.times[i]), '-i', file, '-frames:v', '1', '-vf', 'scale=768:-2', '-q:v', '4', '-y', out], { timeoutMs: 30_000 });
      if (r && n.fs.existsSync(out)) images.push({ name: `still ${i + 1} at ${videoLength(plan.times[i] ?? 0)}`, data: n.fs.readFileSync(out).toString('base64') });
    }
    let sheet = false;
    if (images.length > 1) {
      const { cols, rows } = sheetGrid(images.length);
      const out = n.path.join(dir, 'sheet.jpg');
      const r = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-framerate', '1', '-i', n.path.join(dir, 'frame-%02d.jpg'), '-vf', `scale=320:-2,tile=${cols}x${rows}:padding=4:margin=4`, '-frames:v', '1', '-q:v', '4', '-y', out], { timeoutMs: 30_000 });
      if (r && n.fs.existsSync(out)) {
        images.push({ name: 'contact sheet', data: n.fs.readFileSync(out).toString('base64') });
        sheet = true;
      }
    }
    const transcript = await transcribe(file, ffmpeg, dir, home);
    return { images, frames: images.length - (sheet ? 1 : 0), interval: plan.interval, sheet, transcript };
  } finally {
    try {
      n.fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // the system clears its temp folder in time
    }
  }
}

/** What is said in the video, with a local whisper.cpp and a model in ~/.cache/whisper-cpp/. Null without them. */
async function transcribe(file: string, ffmpeg: string, dir: string, home: string): Promise<string | null> {
  const n = node();
  if (!n || !home) return null;
  const whisper = findTool('whisper-cli');
  if (!whisper) return null;
  const modelDir = n.path.join(home, '.cache', 'whisper-cpp');
  let files: string[] = [];
  try {
    files = n.fs.readdirSync(modelDir);
  } catch {
    return null;
  }
  const model = pickWhisperModel(files);
  if (!model) return null;
  const wav = n.path.join(dir, 'sound.wav');
  // A video without sound fails here: then there is nothing to say.
  const audio = await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-y', wav], { timeoutMs: 120_000 });
  if (!audio || !n.fs.existsSync(wav)) return null;
  const r = await run(whisper, ['-m', n.path.join(modelDir, model), '-f', wav, '-nt', '-np'], { timeoutMs: 600_000 });
  if (!r) return null;
  const text = r.out.toString('utf8').split('\n').map((l) => l.trim()).filter((l) => l && !/^\[(BLANK_AUDIO|MUSIC|Music)\]$/.test(l)).join(' ').trim();
  return text.length > TRANSCRIPT_CAP ? `${text.slice(0, TRANSCRIPT_CAP)} …` : text;
}

/** A pasted video has no file of its own: it is written to the temp folder, removed after the message is sent. */
export function writeTempVideo(name: string, bytes: Uint8Array): string | null {
  const n = node();
  if (!n) return null;
  try {
    const dir = n.fs.mkdtempSync(n.path.join(n.os.tmpdir(), 'icor-video-in-'));
    const safe = name.replace(/[^\w.-]+/g, '_') || 'pasted.mp4';
    const full = n.path.join(dir, safe);
    n.fs.writeFileSync(full, bytes);
    return full;
  } catch {
    return null;
  }
}

/** A pasted video's temp file and its folder, gone. */
export function removeTempVideo(file: string): void {
  const n = node();
  if (!n) return;
  try {
    n.fs.rmSync(n.path.dirname(file), { recursive: true, force: true });
  } catch {
    // the system clears its temp folder in time
  }
}

/** A dropped file's place on disk (Electron), or null when it has none (pasted from the clipboard). */
export function pathOfFile(file: File): string | null {
  try {
    const electron = require('electron') as { webUtils?: { getPathForFile?: (f: File) => string } };
    const p = electron.webUtils?.getPathForFile?.(file);
    if (p) return p;
  } catch {
    // not Electron, or too old for webUtils
  }
  const legacy = (file as File & { path?: unknown }).path;
  return typeof legacy === 'string' && legacy ? legacy : null;
}
