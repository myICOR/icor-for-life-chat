/* A session's second line, drawn the same way in the Bots list and the session switcher (2.1.4): a small live mark while
 * it works (a soft pulse; still with reduced motion), the last finished step, and how long ago it was. */

import { setTooltip } from 'obsidian';
import type { RowLine } from '../state/steps';

const TIPS: Record<RowLine['state'], string> = {
  working: 'Working: the time is since its last finished step',
  stuck: 'Working, but no new step for a while: it may be stuck',
  'needs-you': 'Waiting for you',
  waiting: 'Waiting on another session',
  stale: 'Owes a report and went quiet',
  done: 'Done: its last finished step',
  ended: 'Ended: its last step did not succeed',
  idle: 'Nothing running',
  failed: 'Stopped with an error',
  stopped: 'Stopped',
};

export function paintRowLine(el: HTMLElement, line: RowLine): void {
  el.empty();
  el.addClass('aic-rowline');
  el.dataset.line = line.state;
  const mark = el.createSpan({ cls: `aic-rowline__mark is-${line.state}` });
  mark.setAttr('aria-label', TIPS[line.state]);
  setTooltip(mark, TIPS[line.state]);
  if (line.live) mark.addClass('is-live');
  el.createSpan({ cls: 'aic-rowline__text', text: line.text });
  if (line.ago) el.createSpan({ cls: 'aic-rowline__ago', text: line.ago });
}
