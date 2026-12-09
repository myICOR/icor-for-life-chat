/* THE GOAL DRIVES THE SESSION (2.0.7, feedback 9 Dec 2026: "/goal stays on top and doesn't matter to the session").
 *
 * As /goal works in Claude Code: `/goal <words>` sets the goal (or replaces it) and starts the work, `/goal clear`
 * clears it, `/goal` alone shows it. After every turn the plugin reads the answer's last line, which the bot writes
 * for it ("Goal reached: …" or "Goal not reached yet: …"), and keeps the session going by itself until the goal is
 * reached, the person stops it, or ten automatic continues are used. No DOM here: ChatView owns the pixels and asks
 * these functions every question with one right answer. */

/** Automatic continues per goal before it pauses and waits for the person. */
export const GOAL_CONTINUE_CAP = 10;
/** How long the bar shows "Reached" before the goal clears itself (ms). */
export const GOAL_REACHED_MS = 4000;
/** The pause between a turn's end and the automatic continue (ms): a message the person sends meanwhile goes first. */
export const GOAL_CONTINUE_DELAY_MS = 900;
/** The words after /goal that clear it, as in Claude Code. */
export const GOAL_CLEAR_WORDS = ['clear', 'stop', 'off', 'reset', 'none', 'cancel'] as const;

/* --------------------------------------------------------------- the end line */

/** What the bot's last line says about the goal. */
export interface GoalVerdict {
  reached: boolean;
  /** Why it is reached, or what is next. */
  why: string;
}

const LEADING_MARKS = /^[\s>*_`]+/;
const GOAL_LINE = /^goal\s+(reached|not\s+(?:yet\s+)?reached(?:\s+yet)?)[\s*_`]*[:：—–-][\s*_`]*([\s\S]*?)[\s*_`]*$/i;

/** The words of a line without the marks a bot may dress it in (**bold**, `code`, a quote). */
function bareLine(line: string): string {
  return line.replace(LEADING_MARKS, '').trim();
}

/** A line that is the goal's end line, read; null when it is not one. */
export function goalLineVerdict(line: string): GoalVerdict | null {
  const m = GOAL_LINE.exec(bareLine(line));
  if (!m?.[1]) return null;
  return { reached: !/^not/i.test(m[1]), why: (m[2] ?? '').trim() };
}

/**
 * The answer as shown, and what its last line says about the goal. Only the LAST line that has words counts, and it
 * leaves the shown text; a line in the middle is the bot's own words and stays. No line: no verdict, which the loop
 * reads as "not reached".
 */
export function readGoalLine(text: string): { text: string; verdict: GoalVerdict | null } {
  const lines = text.split('\n');
  let i = lines.length - 1;
  while (i >= 0 && !lines[i]!.trim()) i -= 1;
  if (i < 0) return { text, verdict: null };
  const verdict = goalLineVerdict(lines[i]!);
  if (!verdict) return { text, verdict: null };
  return { text: lines.slice(0, i).join('\n').replace(/\s+$/, ''), verdict };
}

/** The answer without its goal line (the shown text of `readGoalLine`). */
export function stripGoalLine(text: string): string {
  return readGoalLine(text).text;
}

/**
 * The words of an answer still being written, as the chat may draw them: a last line that is, or may still become,
 * the goal line is held back, so it never flashes and goes. A line that only starts like one ("Go") is held for a
 * moment, until its next letters show it is not.
 */
export function holdGoalLine(partial: string): string {
  const cut = partial.replace(/\s+$/, '');
  const at = cut.lastIndexOf('\n');
  const last = bareLine(cut.slice(at + 1)).toLowerCase().replace(/\s+/g, ' ');
  if (!last) return partial;
  const held = goalLineVerdict(last) !== null
    || ['goal reached:', 'goal not reached yet:'].some((p) => p.startsWith(last) || last.startsWith(p.slice(0, -1)));
  return held ? cut.slice(0, Math.max(0, at)).replace(/\s+$/, '') : partial;
}

/* ----------------------------------------------------------------- the command */

export type GoalCommand = { kind: 'set'; goal: string } | { kind: 'clear' } | { kind: 'show' };

/** The longest goal kept (Claude Code takes 4,000 characters). */
export const GOAL_MAX = 4000;

/** What `/goal` in the message box means: set (its words), clear (`/goal clear`, stop, off…), show (nothing after it); null when the message is not a goal. */
export function goalCommand(text: string): GoalCommand | null {
  const m = /^\/goal(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!m) return null;
  const goal = (m[1] ?? '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!goal) return { kind: 'show' };
  if ((GOAL_CLEAR_WORDS as readonly string[]).includes(goal.toLowerCase())) return { kind: 'clear' };
  return { kind: 'set', goal: goal.slice(0, GOAL_MAX) };
}

/* -------------------------------------------------------- what the bot is told */

/** The rule of the end line, in the words the bot reads (its instructions and the goal's hidden note). */
export const GOAL_END_LINE_RULE =
  'End every answer while a goal is set with one last line about it: "Goal reached: <one line why>" when the goal is reached, or "Goal not reached yet: <what is next>" when it is not. The plugin reads that line (the person does not see it), and keeps the session going until the goal is reached.';

/** What the AI hears, hidden, with the next message after the person set the goal. */
export function goalSetNote(goal: string): string {
  return `The person set the goal of this session: "${goal}". Work toward it. ${GOAL_END_LINE_RULE}`;
}

/** The person's message that starts the work on a goal they just set (shown as theirs). */
export function goalStartMessage(goal: string): string {
  return `The goal of this session: ${goal}\n\nStart on it.`;
}

/** What the plugin says, by itself, when a turn ended and the goal is not reached. */
export function goalContinueMessage(goal: string): string {
  return `Keep going toward the goal: ${goal}. When it is reached, say so.`;
}

/** The continue as the bot gets it: the message, and the end line's rule again. */
export function goalContinuePrompt(goal: string): string {
  return `${goalContinueMessage(goal)} ${GOAL_END_LINE_RULE}`;
}

/** The goal of a message the plugin sent to keep it going (read back from a session, it is a quiet line, not the person's words); null for any other message. */
export function goalOfContinue(text: string): string | null {
  const m = /^(?:<icor-context>\s*)?Keep going toward the goal: ([\s\S]*?)\. When it is reached, say so\./.exec(text.trim());
  return m ? (m[1] ?? '') : null;
}

/** A goal shortened for one line. */
export function goalShort(goal: string, max = 80): string {
  const one = goal.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/* --------------------------------------------------------------------- the loop */

export type GoalPhase = 'working' | 'paused' | 'reached';
/** Why a goal waits for the person: Stop or Esc, the cap, a failed turn, or the chat was opened (nothing runs yet). */
export type GoalPause = 'stopped' | 'cap' | 'error' | 'opened';

export interface GoalRun {
  goal: string;
  phase: GoalPhase;
  /** Automatic continues sent since the goal was set, resumed or the person last wrote. */
  continues: number;
  cap: number;
  pause: GoalPause | null;
  /** The bot's last word on it: why it is reached, or what is next. */
  note: string | null;
}

export function startGoal(goal: string, cap = GOAL_CONTINUE_CAP): GoalRun {
  return { goal, phase: 'working', continues: 0, cap, pause: null, note: null };
}

/** A goal found set when the chat opens: nothing runs yet, so it waits (Resume, or the person's next message). */
export function openedGoal(goal: string, cap = GOAL_CONTINUE_CAP): GoalRun {
  return { ...startGoal(goal, cap), phase: 'paused', pause: 'opened' };
}

export function pauseGoal(run: GoalRun, pause: GoalPause): GoalRun {
  return run.phase === 'reached' ? run : { ...run, phase: 'paused', pause };
}

/** Resume (the bar's button): working again, with a fresh count. */
export function resumeGoal(run: GoalRun): GoalRun {
  return run.phase === 'reached' ? run : { ...run, phase: 'working', pause: null, continues: 0 };
}

/** The person wrote: a paused goal works again (as in Claude Code: your next prompt goes on with it), and the count starts over. */
export function personWrote(run: GoalRun): GoalRun {
  return resumeGoal(run);
}

/** How a turn ended, as the loop needs to know it. */
export interface GoalTurnEnd {
  verdict: GoalVerdict | null;
  /** The turn failed (an error, or a turn end marked as one). */
  error: boolean;
  /** The person stopped it (Stop, Esc), or it was aborted. */
  stopped: boolean;
}

export type GoalStep =
  | { do: 'none' }
  | { do: 'reached'; why: string }
  | { do: 'pause'; pause: GoalPause }
  | { do: 'continue' };

/** A turn ended: what the goal does now. `run` is null when the session has no goal. */
export function afterTurn(run: GoalRun | null, end: GoalTurnEnd): { run: GoalRun | null; step: GoalStep } {
  if (!run || run.phase === 'reached') return { run, step: { do: 'none' } };
  // Reached is reached, also on a turn that ends a pause (the person's own message, or a stop that came too late).
  if (end.verdict?.reached) return { run: { ...run, phase: 'reached', pause: null, note: end.verdict.why || null }, step: { do: 'reached', why: end.verdict.why } };
  const noted = end.verdict ? { ...run, note: end.verdict.why || null } : run;
  if (noted.phase !== 'working') return { run: noted, step: { do: 'none' } };
  if (end.stopped) return { run: pauseGoal(noted, 'stopped'), step: { do: 'pause', pause: 'stopped' } };
  if (end.error) return { run: pauseGoal(noted, 'error'), step: { do: 'pause', pause: 'error' } };
  if (noted.continues >= noted.cap) return { run: pauseGoal(noted, 'cap'), step: { do: 'pause', pause: 'cap' } };
  return { run: noted, step: { do: 'continue' } };
}

/** What stands when the automatic continue is due. */
export interface GoalMoment {
  /** A turn runs (the person's own queued message got one): its end decides again. */
  busy: boolean;
  /** The bot waits for the person: a permission card or a question card. */
  needsPerson: boolean;
  /** The person sent a message that waits to go: theirs goes first. */
  personWaiting: boolean;
}

/** The automatic continue is due: send it (and count it), or leave it ('wait': a turn's end, or the person, moves on). */
export function continueNow(run: GoalRun | null, now: GoalMoment): { run: GoalRun | null; send: boolean } {
  if (!run || run.phase !== 'working') return { run, send: false };
  if (now.busy || now.needsPerson || now.personWaiting) return { run, send: false };
  if (run.continues >= run.cap) return { run: pauseGoal(run, 'cap'), send: false };
  return { run: { ...run, continues: run.continues + 1 }, send: true };
}

/** The state word the bar shows. */
export function goalStateLabel(run: GoalRun): string {
  if (run.phase === 'reached') return 'Reached';
  if (run.phase === 'paused') return 'Paused';
  return run.continues > 0 ? `Working · ${run.continues} of ${run.cap}` : 'Working';
}

/** The bar's quiet second line: why it is reached, or why it waits (the state word says Paused or Reached already). Null while it works. */
export function goalStateDetail(run: GoalRun): string | null {
  if (run.phase === 'reached') return run.note || null;
  if (run.phase !== 'paused') return null;
  switch (run.pause) {
    case 'stopped': return 'You stopped it.';
    case 'cap': return `${run.cap} automatic continues used.`;
    case 'error': return 'The last turn failed.';
    default: return 'Resume, or send a message, to go on.';
  }
}

/** What `/goal` alone says: the goal and where it stands, or a hint (with the last goal reached, as Claude Code does). */
export function goalStatusText(run: GoalRun | null, last: { goal: string; why: string } | null): string {
  if (!run) {
    const hint = 'No goal set. Type /goal and what should be done, for example "/goal a shed plan I can build from".';
    return last ? `${hint} Last goal reached: ${goalShort(last.goal)}${last.why ? ` (${last.why})` : ''}.` : hint;
  }
  const detail = goalStateDetail(run);
  const next = run.phase === 'working' && run.note ? ` Next: ${run.note}` : '';
  return `Goal: ${goalShort(run.goal, 120)}. ${goalStateLabel(run)}.${detail && run.phase !== 'reached' ? ` ${detail}` : ''}${next}`;
}
