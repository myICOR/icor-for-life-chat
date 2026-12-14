import { Modal, parseFrontMatterAliases } from 'obsidian';
import type { App } from 'obsidian';

type Api = { version: string } & Record<string, unknown>;
export type Capture = { action: 'task' | 'link_task' | 'journal' | 'note'; text: string; project: string; when?: string };
export type Lookup = { kind: 'notes' | 'tasks' | 'board' | 'focus' | 'pending' | 'plan'; query?: string; type?: string };

function api(app: App, plugin: string, method: string): (...args: unknown[]) => unknown {
  const modules = (app as unknown as { plugins: { plugins: Record<string, { api?: Api }> } }).plugins.plugins;
  const source = modules['icor-for-life-' + plugin]?.api;
  const minimum: Record<string, number> = { objects: 2, journal: 2, planner: 1, canvases: 1, focus: 3 };
  if (!source || Number(String(source.version).split('.')[0]) !== minimum[plugin] || typeof source[method] !== 'function') {
    throw new Error(`ICOR ${plugin} · ${method} unavailable. Keep the draft and check the plugin version.`);
  }
  return (source[method] as (...args: unknown[]) => unknown).bind(source);
}

const compact = (value: unknown) => JSON.stringify(value ?? null).slice(0, 5000);
const word = (s: string) => s.trim().normalize('NFC').toLowerCase();
function matches(app: App, term: string, type?: string, exact = false): string[] {
  const typeOf = api(app, 'objects', 'typeOf');
  const key = word(term);
  const hits: string[] = [];
  for (const f of app.vault.getMarkdownFiles()) {
    const aliases = parseFrontMatterAliases(app.metadataCache.getFileCache(f)?.frontmatter) ?? [];
    if (![f.path, f.basename, ...aliases].some((s) => exact ? word(s) === key : word(s).includes(key))) continue;
    if (!type || typeOf(f) === type) hits.push(f.path);
    if (hits.length >= 12) break;
  }
  return hits;
}

export async function lookup(app: App, a: Lookup, pending?: () => unknown): Promise<string> {
  const q = a.query?.trim() ?? '';
  try {
    switch (a.kind) {
      case 'notes': return compact(matches(app, q, a.type));
      case 'tasks': return compact(await api(app, 'planner', 'searchTasks')(q, { limit: 10 }));
      case 'plan': return compact(api(app, 'planner', 'parse')(q));
      case 'board': return compact({ boards: api(app, 'canvases', 'canvasesFor')(q), cards: api(app, 'canvases', 'placementsFor')(q), projects: api(app, 'canvases', 'canvasesOfProject')(q) });
      case 'focus': return compact(api(app, 'focus', 'inboxSelection')());
      case 'pending': return compact(pending?.() ?? []);
    }
  } catch (e) { return String(e); }
}

class ConfirmCapture extends Modal {
  constructor(app: App, private readonly a: Capture, private readonly done: (ok: boolean) => void) { super(app); }
  override onOpen(): void {
    this.setTitle(this.a.action === 'link_task' ? 'Link this task?' : 'Create a linked ' + this.a.action + '?');
    this.contentEl.createEl('p', { text: this.a.text });
    this.contentEl.createEl('p', { text: [this.a.when, this.a.project].filter(Boolean).join(' · ') });
    this.contentEl.createEl('button', { text: 'Cancel' }).onclick = () => this.close();
    this.contentEl.createEl('button', { text: 'Confirm' }).onclick = () => { this.done(true); this.close(); };
  }
  override onClose(): void { this.done(false); }
}

const busy = new WeakSet<App>();
export async function capture(app: App, a: Capture): Promise<string> {
  if (busy.has(app)) return 'Finish the previous capture first.';
  busy.add(app);
  try {
    const check = () => {
      const file = app.vault.getFileByPath(a.project);
      if (!a.text.trim() || !file || file.path !== a.project || api(app, 'objects', 'typeOf')(file) !== 'project') throw new Error('Choose an exact existing Project path.');
      if (a.action === 'task' || a.action === 'link_task') {
        api(app, 'planner', a.action === 'task' ? 'addTask' : 'linkTask');
        const tasks = api(app, 'planner', 'searchTasks')(a.action === 'task' ? a.text : '', { limit: 1000 }) as Array<{ path: string; title: string }>;
        if (a.action === 'link_task') {
          if (!tasks.some((t) => t.path === a.text)) throw new Error('Choose an existing Planner task path.');
        } else if (tasks.some((t) => word(t.title) === word(a.text))) throw new Error('A matching task exists. Offer to link it instead.');
      } else {
        if (a.action === 'journal') api(app, 'journal', 'newEntry');
        else if (a.action === 'note') api(app, 'objects', 'createObject');
        else throw new Error('Unsupported capture');
        if (matches(app, a.text, a.action, true).length) throw new Error('A matching note exists. Check it first.');
      }
      return file;
    };
    const target = check();
    if (!await new Promise<boolean>((resolve) => new ConfirmCapture(app, a, resolve).open())) return 'Cancelled. Nothing written.';
    if (check() !== target) return 'Project changed. Review again.';
    let path: unknown;
    switch (a.action) {
      case 'task': path = (await api(app, 'planner', 'addTask')({ title: a.text, when: a.when, linkedNote: a.project }) as { path: string }).path; break;
      case 'link_task': await api(app, 'planner', 'linkTask')(a.text, a.project); path = a.text; break;
      case 'journal': path = await api(app, 'journal', 'newEntry')({ text: a.text, links: { linked_projects: [a.project] }, open: false }); break;
      case 'note': path = await api(app, 'objects', 'createObject')('note', { title: a.text, links: { projects: [a.project] } }); break;
    }
    const made = typeof path === 'string' ? app.vault.getFileByPath(path) : null;
    if (!made || !(await app.vault.read(made)).trim()) return 'Could not verify the result. Check the Project before retrying.';
    return `Verified [[${made.path}]]`;
  } catch (e) { return String(e); }
  finally { busy.delete(app); }
}

export interface RangeRead { heading?: string; line?: number; to_line?: number }
export function excerpt(text: string, range?: RangeRead): string {
  const lines = text.split('\n');
  let first = Math.max(0, Math.floor(range?.line ?? 1) - 1);
  let last = Math.min(lines.length, Math.floor(range?.to_line ?? first + 100));
  if (range?.heading) {
    const hits = lines.flatMap((s, i) => /^#{1,6}\s/.test(s) && word(s.replace(/^#+\s+/, '')) === word(range.heading!) ? [i] : []);
    if (hits.length !== 1) return 'Heading missing or ambiguous. Specify line numbers.';
    first = hits[0]!;
    const depth = lines[first]!.match(/^#+/)![0].length;
    last = first + 1;
    while (last < lines.length && !new RegExp('^#{1,' + depth + '}\\s').test(lines[last]!)) last++;
  }
  if (first >= last || !Number.isInteger(first) || !Number.isInteger(last)) return 'Invalid or empty line range.';
  const end = Math.min(first + 150, last);
  const value = lines.slice(first, end).join('\n');
  return `Lines ${first + 1}–${end} of ${lines.length}\n${value.slice(0, 8000)}${end < last || value.length > 8000 ? '\n[Shortened. Request a smaller range.]' : ''}`;
}
