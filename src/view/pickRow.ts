/* ONE ROW FOR EVERY CONTENT PICKER in the suite: an icon or a thumbnail, the
 * name, where it lives, and an optional badge. The look is INKLINE's shared
 * `.ink-pick` row (theme 1.14.5); this only draws the markup, so a vault on
 * another theme still gets a readable two-line row from Obsidian's own
 * suggestion styles. */

import { setIcon } from 'obsidian';

export interface PickRow {
  /** A Lucide icon name, shown when there is no thumbnail. */
  icon?: string;
  /** A resource URL for a picture. */
  thumb?: string;
  name: string;
  /** Where it lives; left out when it is at the top of the vault. */
  path?: string;
  badge?: string;
}

export function renderPickRow(el: HTMLElement, row: PickRow): void {
  const wrap = el.createDiv({ cls: 'ink-pick' });
  if (row.thumb) {
    wrap.createDiv({ cls: 'ink-pick__thumb' }).createEl('img', { attr: { src: row.thumb, alt: '', loading: 'lazy', decoding: 'async' } });
  } else {
    setIcon(wrap.createDiv({ cls: 'ink-pick__icon' }), row.icon ?? 'file');
  }
  const text = wrap.createDiv({ cls: 'ink-pick__text' });
  text.createDiv({ cls: 'ink-pick__name', text: row.name });
  if (row.path) text.createDiv({ cls: 'ink-pick__path', text: row.path });
  if (row.badge) wrap.createSpan({ cls: 'ink-pick__badge', text: row.badge });
}
