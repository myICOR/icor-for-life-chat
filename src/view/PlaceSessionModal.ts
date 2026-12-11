/* WHERE A SESSION SITS (2.3.0, "08 Workbench/2026-12-11 Agent Projects and Teams"). A bot's sessions are Agent Projects
 * (under its main chat) and Agent Tasks (under a project, or on their own). Two small dialogs:
 *   - Move to a project…: one session becomes a project, a task under one of the bot's projects, or a task on its own;
 *   - Sort into projects and tasks: every session of a bot at once, each with a first guess (a name that narrows a
 *     project down, "ICOR Agents: comment threads", is a task under it); nothing changes until the person saves.
 * The rules (at most three levels, a project with tasks stays a project) are tree.ts's placementProblem. */

import { Modal, Notice, Setting } from 'obsidian';
import { INK_PLUGIN_ATTR, INK_PLUGIN_NAME } from '../constants';
import type IcorChatPlugin from '../main';
import type { Bot } from '../bots/format';
import type { NestedSession, SessionKind } from '../bots/sessions';
import { nestedKey } from '../bots/sessions';
import { guessPlace, kindLabel, placementProblem, sessionKind } from '../bots/tree';

/** Each dialog's one action wears the one marker (INKLINE: one marker per view). */
const ACTION_CLS = 'ik-btn ik-btn--marker';

/** A place as one value of a dropdown: "project", "task:" (on its own) or "task:<project id>". */
function placeValue(kind: SessionKind, parent: string | null): string {
  return kind === 'project' ? 'project' : `task:${parent ?? ''}`;
}

function placeOf(value: string): { kind: SessionKind; parent: string | null } {
  if (value === 'project') return { kind: 'project', parent: null };
  const parent = value.slice(5);
  return { kind: 'task', parent: parent || null };
}

/** The bot's own sessions that are on the lists (not a room's, not a team's, not archived). */
function sessionsOf(plugin: IcorChatPlugin, bot: Bot): NestedSession[] {
  return plugin.bots.sessionData.nested.filter((n) => n.bot === bot.id && !n.group && !n.team && !plugin.bots.isArchived(nestedKey(n.bot, n.id)));
}

/** The choices for one session: Agent Project, Agent Task on its own, or an Agent Task under each other project. */
function addChoices(select: HTMLSelectElement, projects: readonly NestedSession[], self: NestedSession): void {
  const add = (value: string, label: string): void => {
    select.createEl('option', { value, text: label });
  };
  add('project', kindLabel('project'));
  add('task:', `${kindLabel('task')} on its own`);
  for (const p of projects) if (p.id !== self.id) add(`task:${p.id}`, `${kindLabel('task')} under "${p.name}"`);
}

export class PlaceSessionModal extends Modal {
  constructor(private readonly plugin: IcorChatPlugin, private readonly bot: Bot, private readonly session: NestedSession) {
    super(plugin.app);
  }

  override onOpen(): void {
    const n = this.session;
    this.titleEl.setText(`Where "${n.name}" sits`);
    this.modalEl.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    this.modalEl.addClass('aic-modal');
    this.modalEl.addClass('aic-place-modal');
    this.contentEl.createEl('p', { cls: 'aic-place-modal__lead', text: `An Agent Project is an area of ${this.bot.name}'s work and lasts weeks; an Agent Task is one piece of work with an end, under a project, and closes when it reports done.` });
    const projects = sessionsOf(this.plugin, this.bot).filter((p) => sessionKind(p) === 'project');
    let value = placeValue(sessionKind(n), n.parent ?? null);
    const problem = this.contentEl.createDiv({ cls: 'aic-place-modal__problem' });
    const check = (): string | null => {
      const p = placeOf(value);
      const why = placementProblem(this.plugin.bots.sessionData.nested, n, p.kind, p.parent);
      problem.setText(why ?? '');
      return why;
    };
    new Setting(this.contentEl).setName(n.name).addDropdown((d) => {
      addChoices(d.selectEl, projects, n);
      d.setValue(value);
      d.onChange((v) => {
        value = v;
        check();
      });
    });
    check();
    const buttons = this.contentEl.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { cls: 'ik-btn', text: 'Cancel' }).addEventListener('click', () => this.close());
    buttons.createEl('button', { cls: ACTION_CLS, text: 'Move' }).addEventListener('click', () => void this.save(value));
  }

  private async save(value: string): Promise<void> {
    const p = placeOf(value);
    const why = await this.plugin.bots.placeNested(this.bot.id, this.session.id, p.kind, p.parent);
    if (why) {
      new Notice(why);
      return;
    }
    const under = p.parent ? this.plugin.bots.nested(this.bot.id, p.parent) : null;
    new Notice(p.kind === 'project' ? `"${this.session.name}" is an Agent Project.` : `"${this.session.name}" is an Agent Task${under ? ` under "${under.name}"` : ' on its own'}.`, 3000);
    this.close();
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * SORT A BOT'S SESSIONS (2.3.0, the move to Agent Projects): every session of the bot on one page, each with a first
 * guess for the ones from before 2.3.0 (they start as projects); the person confirms or changes each, then saves.
 * Projects are saved first, so a task can go under a session that becomes a project in the same save.
 */
export class SortSessionsModal extends Modal {
  constructor(private readonly plugin: IcorChatPlugin, private readonly bot: Bot) {
    super(plugin.app);
  }

  override onOpen(): void {
    this.titleEl.setText(`Sort ${this.bot.name}'s sessions into projects and tasks`);
    this.modalEl.setAttr(INK_PLUGIN_ATTR, INK_PLUGIN_NAME);
    this.modalEl.addClass('aic-modal');
    this.modalEl.addClass('aic-place-modal');
    const all = sessionsOf(this.plugin, this.bot).sort((a, b) => a.name.localeCompare(b.name));
    if (!all.length) {
      this.contentEl.createEl('p', { text: `${this.bot.name} has no sessions to sort yet.` });
      return;
    }
    this.contentEl.createEl('p', { cls: 'aic-place-modal__lead', text: 'An Agent Project is an area of work that lasts weeks. An Agent Task is one piece of work with an end; it sits under a project and closes when it reports done. A first guess is filled in for each session; change any, then save.' });
    const choice = new Map<string, string>();
    for (const n of all) {
      // A session from before 2.3.0 has no kind yet: the guess. One already placed keeps its place.
      const g = n.kind ? { kind: sessionKind(n), parent: n.parent ?? null } : guessPlace(this.plugin.bots.sessionData.nested, n);
      choice.set(n.id, placeValue(g.kind, g.parent));
    }
    const problem = this.contentEl.createDiv({ cls: 'aic-place-modal__problem' });
    const rows = this.contentEl.createDiv({ cls: 'aic-place-modal__rows' });
    const paint = (): void => {
      rows.empty();
      // Who is a project, by the current choices: the choices for each task are these.
      const projects = all.filter((n) => choice.get(n.id) === 'project');
      for (const n of all) {
        new Setting(rows).setName(n.name).addDropdown((d) => {
          addChoices(d.selectEl, projects, n);
          // A task under a session that is no longer a project falls back to a task on its own.
          const v = choice.get(n.id)!;
          const ok = v === 'project' || v === 'task:' || projects.some((p) => `task:${p.id}` === v);
          d.setValue(ok ? v : 'task:');
          choice.set(n.id, ok ? v : 'task:');
          d.onChange((nv) => {
            choice.set(n.id, nv);
            paint();
          });
        });
      }
      // A project that gets tasks in this sort cannot become a task itself.
      const clash = all.find((n) => choice.get(n.id) !== 'project' && all.some((t) => choice.get(t.id) === `task:${n.id}`));
      problem.setText(clash ? `"${clash.name}" has tasks under it, so it must stay an Agent Project.` : '');
    };
    paint();
    const buttons = this.contentEl.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { cls: 'ik-btn', text: 'Cancel' }).addEventListener('click', () => this.close());
    buttons.createEl('button', { cls: ACTION_CLS, text: 'Save' }).addEventListener('click', () => void this.save(all, choice, problem));
  }

  private async save(all: NestedSession[], choice: Map<string, string>, problem: HTMLElement): Promise<void> {
    if (problem.getText()) return;
    // Every task back to its own first, then the projects, then the tasks under them: no step ever breaks a rule.
    for (const n of all) if (sessionKind(n) === 'task') await this.plugin.bots.placeNested(this.bot.id, n.id, 'task', null);
    for (const n of all) if (choice.get(n.id) === 'project') await this.plugin.bots.placeNested(this.bot.id, n.id, 'project', null);
    const failed: string[] = [];
    for (const n of all) {
      const v = choice.get(n.id)!;
      if (v === 'project') continue;
      const p = placeOf(v);
      const why = await this.plugin.bots.placeNested(this.bot.id, n.id, 'task', p.parent);
      if (why) failed.push(`${n.name}: ${why}`);
    }
    const projects = all.filter((n) => choice.get(n.id) === 'project').length;
    new Notice(failed.length ? `Saved, except: ${failed.join(' ')}` : `Sorted: ${projects} ${projects === 1 ? 'Agent Project' : 'Agent Projects'} and ${all.length - projects} ${all.length - projects === 1 ? 'Agent Task' : 'Agent Tasks'}.`, 5000);
    this.close();
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}
