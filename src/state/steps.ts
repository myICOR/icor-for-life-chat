/* WHAT A SESSION LAST GOT DONE (2.1.4, Tom on 9 Dec 2026: "better visual representation of sessions that are currently
 * working on something ... instead of working, it might be better to see what was last completed and a smaller working
 * indicator next to it showing it's still going ensuring it's not stale").
 *
 * Every finished tool step of a session becomes a few words ("Tests 1184/1184 passed", "Pushed fix/2.1.3",
 * "Edited Planner.ts"), kept per session. The Bots list and the header switcher show that line under a working session
 * with a small live mark and the time since the step, so a session that stopped moving is seen at a glance; a finished
 * session shows what it finished.
 *
 * Pure: no Obsidian, no DOM, no clock it is not given. */

export interface Step {
  text: string;
  at: number;
  ok: boolean;
}

const short = (s: string, max = 60): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** A finished tool step in a few words: what it did, and for tests, builds and pushes, how it came out. */
export function stepWords(name: string, input: Record<string, unknown>, purpose: string, output: string, ok: boolean): string {
  const cmd = typeof input.command === 'string' ? input.command : '';
  if (/(^|__)Bash$/i.test(name) || cmd) {
    const out = output ?? '';
    // node --test: "ℹ tests 1186 / ℹ pass 1186 / ℹ fail 0"; jest/vitest: "Tests: 3 failed, 120 passed, 123 total"; pytest: "12 passed, 1 failed".
    const nt = /ℹ tests (\d+)[\s\S]*?ℹ pass (\d+)[\s\S]*?ℹ fail (\d+)/.exec(out);
    if (nt) return Number(nt[3]) === 0 ? `Tests ${nt[2]}/${nt[1]} passed` : `Tests: ${nt[3]} of ${nt[1]} failed`;
    const jt = /Tests:\s+(?:(\d+) failed,\s+)?(\d+) passed,\s+(\d+) total/.exec(out);
    if (jt) return jt[1] ? `Tests: ${jt[1]} of ${jt[3]} failed` : `Tests ${jt[2]}/${jt[3]} passed`;
    const pt = /(\d+) passed(?:, (\d+) failed)?/.exec(out);
    if (pt && /pytest|vitest|test/i.test(cmd)) return pt[2] ? `Tests: ${pt[2]} failed, ${pt[1]} passed` : `Tests: ${pt[1]} passed`;
    const tag = /\bgit push\b[^\n]*\s(v?\d+\.\d+\.\d+)\s*(?:$|&&|;|\|)/.exec(cmd);
    if (tag && ok) return `Pushed tag ${tag[1]}`;
    const push = /\bgit push\b(?:\s+-\S+)*(?:\s+\S+)?\s+([\w./-]+)/.exec(cmd);
    if (push && ok) return `Pushed ${short(push[1]!, 40)}`;
    if (/\bgit commit\b/.test(cmd) && ok) {
      const m = /\[[\w./-]+ ([0-9a-f]{7,})\] ([^\n]+)/.exec(out);
      return m ? `Committed ${m[1]}: ${short(m[2]!, 40)}` : 'Committed';
    }
    if (/\bgh release create\b|publish\.py release/.test(cmd) && ok) return 'Published a release';
    if (/\bgh pr (create)\b/.test(cmd) && ok) return 'Opened a pull request';
    if (/\bgh pr merge\b/.test(cmd) && ok) return 'Merged a pull request';
    if (/\bnpm run (build|gate)\b|esbuild/.test(cmd)) return ok ? (/gate/.test(cmd) ? 'Gate passed' : 'Built') : 'Build failed';
  }
  // A path says its note or file by name: "Read Hire a dispatcher", not the folders before it (2.1.4, a row is narrow).
  const words = (purpose || name).trim();
  const path = /^(\S+) (.*\/)([^/]+?)(?:\.md)?$/.exec(words);
  const said = short(path ? `${path[1]} ${path[3]}` : words);
  return ok ? said : `Failed: ${said}`;
}

/** How long ago a step was, short: "just now", "40 s ago", "3 min ago", "2 h ago". */
export function agoWords(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)} h ago`;
}

/** A step this old with something still owed makes a working session look stuck. */
export const STALE_STEP_MS = 15 * 60 * 1000;

export type RowState = 'working' | 'stuck' | 'needs-you' | 'waiting' | 'stale' | 'done' | 'ended' | 'idle' | 'failed' | 'stopped';

export interface RowLine {
  state: RowState;
  /** What the second line says. */
  text: string;
  /** "3 min ago", for the live mark, or ''. */
  ago: string;
  /** The live mark moves (working only, and never with reduced motion: the stylesheet decides). */
  live: boolean;
}

export interface RowInput {
  /** From the session's activity: working, needs-you, failed, stopped or done. */
  state: 'working' | 'needs-you' | 'failed' | 'stopped' | 'done';
  reason?: string | null;
  step: Step | null;
  now: number;
  /** The session it waits on, by name: a message without an answer yet or work it handed over that is not finished. */
  waitingOn?: string | null;
  /** It owes a report (an open promise or handover). */
  owes?: boolean;
  /** It went quiet with something owed (the promise watch carded it). */
  stale?: boolean;
  /** The words to fall back on when nothing is known: "Started by Forge · 13:35". */
  fallback: string;
}

/**
 * The second line of a session's row. Working: the last finished step with a live mark and its age (a working session
 * whose last step is older than STALE_STEP_MS reads as stuck). Waiting for the person, waiting on another session, went
 * quiet, done with what it last finished.
 */
export function sessionRowLine(i: RowInput): RowLine {
  const ago = i.step ? agoWords(i.now - i.step.at) : '';
  const last = i.step ? i.step.text : '';
  switch (i.state) {
    case 'needs-you':
      return { state: 'needs-you', text: `Needs you: ${i.reason || 'an answer'}`, ago: '', live: false };
    case 'working': {
      const stuck = i.step !== null && i.now - i.step.at > STALE_STEP_MS;
      if (stuck) return { state: 'stuck', text: last ? `${last} · no new step` : 'No new step', ago, live: false };
      return { state: 'working', text: last || 'Starting…', ago: last ? ago : '', live: true };
    }
    case 'failed':
      return { state: 'failed', text: last ? `Stopped with an error after: ${last}` : 'Stopped · error', ago, live: false };
    case 'stopped':
      return { state: 'stopped', text: last ? `Stopped after: ${last}` : 'Stopped', ago, live: false };
    default:
      if (i.stale) return { state: 'stale', text: last ? `Went quiet after: ${last}` : 'Went quiet with a report owed', ago, live: false };
      if (i.waitingOn) return { state: 'waiting', text: `Waiting on ${i.waitingOn}`, ago: '', live: false };
      // A finished session says what it finished; one whose last step failed says that, without the green of done.
      if (last && !i.step!.ok) return { state: 'ended', text: `Last step: ${last}`, ago, live: false };
      // Nothing finished is known (a session not used since this build): its words, a neutral mark, never the green of done.
      if (!last) return { state: 'idle', text: i.fallback, ago: '', live: false };
      return { state: 'done', text: `Done: ${last}`, ago, live: false };
  }
}
