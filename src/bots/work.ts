/* WHAT A BOT IS WORKING ON, AS A SHAPE. While a bot works, its face eases
 * into the shape of what it is doing (a book while it reads, a magnifier while
 * it searches, a nib while it edits) and back home when it speaks again. The
 * table is AYNIC 2.0's (`web/src/lib/callSubject.ts`, `subjectOfWork`), mapped
 * onto the face shapes in face.ts. Pure. */

import { FIGURE_SHAPES } from './face';

/** Claude Code's own tools, by name. */
const TOOL: Record<string, string> = {
  Read: 'book', NotebookRead: 'book', Grep: 'magnifier', Glob: 'magnifier', LS: 'clipboard',
  Edit: 'nib', MultiEdit: 'nib', NotebookEdit: 'nib', Write: 'page',
  WebSearch: 'magnifier', WebFetch: 'compass', Task: 'people', Agent: 'people', TodoWrite: 'clipboard',
  Skill: 'star', ExitPlanMode: 'flag', AskUserQuestion: 'bubble',
  // The own-key engine's vault tools.
  read_note: 'book', search_notes: 'magnifier', list_folder: 'clipboard', write_note: 'page', edit_note: 'nib',
};

/** Outside tools say their subject in their name (mcp__todoist__find-tasks, mcp__gmail__send). */
const DOMAIN: Array<[string, RegExp]> = [
  ['calendar', /calendar|event|meeting|schedule|planner/i],
  ['clipboard', /task|todo|project/i],
  ['tray', /mail|gmail|inbox|message|email/i],
  ['bars', /financ|transaction|budget|money|insight|stat|report|metric|analytic/i],
  ['heart', /health|sleep|workout|steps|mood/i],
  ['book', /knowledge|library|memory|learn|lesson|course|doc|page|note/i],
  ['magnifier', /search|find|lookup|query|list/i],
  ['monitor', /screen|screenshot|image|photo|vision|browser|tab|navigate/i],
  ['people', /contact|person|people|user|member/i],
  ['bubble', /chat|slack|comment|reply|post/i],
  ['calendar', /routine|cron|timer/i],
];

/** A command line: tests are the clipboard, git the signpost, building the gear, the web the compass, the rest the screen. */
function commandShape(command: string): string {
  if (/\b(test|tests|vitest|jest|playwright|pytest|spec)\b/i.test(command)) return 'clipboard';
  if (/\bgit\b|\bgh\b|commit|branch|merge/i.test(command)) return 'signpost';
  if (/install|build|compile|tsc|vite|make\b|deploy|docker/i.test(command)) return 'gear';
  if (/curl|wget|https?:/i.test(command)) return 'compass';
  return 'monitor';
}

/** The face shape for a tool the bot is using, or null when nothing fits (the face stays itself). */
export function shapeOfTool(name: string, target = ''): string | null {
  const shape = shapeFor(name, target);
  return shape && FIGURE_SHAPES.includes(shape) ? shape : null;
}

function shapeFor(name: string, target: string): string | null {
  if (TOOL[name]) return TOOL[name];
  if (name === 'Bash' || name === 'BashOutput' || name === 'shell' || name === 'exec_command') return commandShape(target);
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  const words = (mcp ? `${mcp[2]} ${mcp[1]}` : name).replace(/[_-]/g, ' ');
  for (const [shape, re] of DOMAIN) if (re.test(words)) return shape;
  return mcp ? 'puzzle' : 'gear';
}
