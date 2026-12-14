import { Modal, Notice, TFile } from 'obsidian';
import type { App, DataAdapter } from 'obsidian';
import { applyVaultPatch, BACKUP_ROOT, unzipStore, zipStore } from '../icor-kit/update-guard';
import type { VaultPatch } from '../icor-kit/update-guard';
import { agentManifest as spec } from './agentManifest';

const schema = '_System/schema.json';
const root = BACKUP_ROOT + '/icor-for-life-chat';
const journal = root + '/' + spec.id + '.json';
const digest = async (value: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), (b) => b.toString(16).padStart(2, '0')).join('');

export function conversationPatch(source: string): string {
  const data = JSON.parse(source) as { types?: Record<string, { fields?: string[]; values?: Record<string, string[]>; links?: Record<string, { to: string; many: boolean }> }> };
  const t = data.types?.conversation;
  if (!t || !data.types?.project || !Array.isArray(t.fields) || !t.fields.every((x) => typeof x === 'string')) throw new Error('Missing conversation fields or Project type.');
  for (const map of [t.links, t.values]) if (map !== undefined && (!map || Array.isArray(map) || typeof map !== 'object')) throw new Error('Unexpected schema format.');
  const values = t.values ??= {};
  const links = t.links ??= {};
  const kinds = values.kind;
  if ('kind' in links || 'project' in values || (t.fields.includes('kind') && !kinds) || ('kind' in values && (!Array.isArray(kinds) || !kinds.every((k) => typeof k === 'string') || !kinds.some((k) => spec.kinds.some((v) => v === k))))) throw new Error('Local kind differs. Expected project and task. Local values: ' + JSON.stringify(kinds));
  if ((t.fields.includes('project') || 'project' in links) && (links.project?.to !== spec.project.to || links.project.many !== false)) throw new Error('Expected one Project link. Local project: ' + JSON.stringify(links.project));
  const before = JSON.stringify(t);
  for (const name of ['kind', 'project']) if (!t.fields.includes(name)) t.fields.push(name);
  values.kind = Array.from(new Set([...(kinds ?? []), ...spec.kinds]));
  links.project ??= { ...spec.project };
  if (before === JSON.stringify(t)) return source;
  return JSON.stringify(data, null, source.match(/\n([ \t]+)"/)?.[1] ?? 2) + (source.endsWith('\n') ? '\n' : '');
}

export async function compatible(adapter: DataAdapter): Promise<boolean> {
  try {
    const current = await adapter.read(schema);
    return conversationPatch(current) === current;
  } catch { return false; }
}

export interface Review {
  changes: VaultPatch[];
  issues: string[];
  comparisons: { path: string; original: string; local: string; proposed: string }[];
}

export async function interruptedReview(adapter: DataAdapter): Promise<boolean> {
  if (!await adapter.exists(journal)) return false;
  try {
    const last = JSON.parse(await adapter.read(journal)) as Receipt;
    return last.progress < last.paths.length;
  } catch { return true; }
}

export async function reviewVault(adapter: DataAdapter): Promise<Review> {
  const review: Review = { changes: [], issues: [], comparisons: [] };
  try {
    const before = await adapter.read(schema);
    const after = conversationPatch(before);
    if (after !== before) review.changes.push({ path: schema, before, after });
  } catch (e) { review.issues.push(`${schema} · ${String(e)}`); }
  for (const guide of spec.guides) {
    const { path } = guide;
    const before = await adapter.read(path).catch(() => null);
    if (!before) { review.issues.push(`${path} unavailable. No replacement.`); continue; }
    const hash = await digest(before);
    if (hash === guide.current || before.includes(guide.new)) continue;
    const after = before.replace(guide.old, () => guide.new);
    if (hash === guide.baseline && await digest(after) === guide.current) {
      review.changes.push({ path, before, after });
    } else review.issues.push(`${path} · local version kept. Compare the guidance below.`);
    review.comparisons.push({ path, original: guide.old, local: before, proposed: guide.new });
  }
  return review;
}

interface Receipt { zip: string; progress: number; paths: { path: string; before: string; after: string }[] }

export async function applyReview(app: App, changes: VaultPatch[]): Promise<void> {
  const vault = app.vault;
  const adapter = vault.adapter;
  const receipt: Receipt = { zip: `${root}/agents-${Date.now()}.zip`, progress: 0, paths: [] };
  await applyVaultPatch(vault, changes, {
    read: (p) => adapter.read(p),
    backup: async (edits) => {
      for (const p of ['.icor-for-life', BACKUP_ROOT, root]) if (!(await adapter.exists(p))) await adapter.mkdir(p);
      if (await adapter.exists(receipt.zip)) throw new Error('Backup already exists');
      const zip = zipStore(edits.map((e) => ({ name: e.path, data: new TextEncoder().encode(e.before) })));
      await adapter.writeBinary(receipt.zip, zip.slice().buffer);
      const saved = unzipStore(new Uint8Array(await adapter.readBinary(receipt.zip)));
      if (saved.length !== edits.length || edits.some((e, i) => saved[i]?.name !== e.path || new TextDecoder().decode(saved[i]?.data) !== e.before)) throw new Error('Backup verification failed');
      for (const e of edits) receipt.paths.push({ path: e.path, before: await digest(e.before), after: await digest(e.after) });
    },
    checkpoint: async (progress) => {
      receipt.progress = progress;
      const text = JSON.stringify(receipt);
      await adapter.write(journal, text);
      if (await adapter.read(journal) !== text) throw new Error('Update journal could not be verified.');
    },
    replace: async ({ path, before, after }) => {
      const file = vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) throw new Error(`${path} is unavailable`);
      await vault.process(file, (current) => {
        if (current !== before) throw new Error(`${path} changed during review`);
        return after;
      });
    },
  });
}

export async function restoration(adapter: DataAdapter): Promise<VaultPatch[]> {
  const receipt = JSON.parse(await adapter.read(journal)) as Receipt;
  if (!receipt.zip.startsWith(root + '/') || !/^agents-\d+\.zip$/.test(receipt.zip.slice(root.length + 1))) throw new Error('Unknown backup');
  const files = unzipStore(new Uint8Array(await adapter.readBinary(receipt.zip)));
  const edits: VaultPatch[] = [];
  for (const p of receipt.paths) {
    if (p.path !== schema && !spec.guides.some((g) => g.path === p.path)) throw new Error('Unexpected path');
    const before = await adapter.read(p.path);
    const after = new TextDecoder().decode(files.find((f) => f.name === p.path)?.data);
    if (await digest(after) !== p.before) throw new Error('Invalid backup');
    if (before === after) continue;
    if (await digest(before) !== p.after) throw new Error(`${p.path} was edited since the update. Keep it and review the backup manually.`);
    edits.push({ path: p.path, before, after });
  }
  return edits;
}

export class VaultReview extends Modal {
  override onOpen(): void { void this.paint().catch((e) => new Notice(String(e))); }

  private async paint(): Promise<void> {
    this.setTitle('Review ICOR folder compatibility');
    const adapter = this.app.vault.adapter;
    const { changes, comparisons, issues } = await reviewVault(adapter);
    const body = this.contentEl;
    body.empty();
    body.createEl('p', { text: changes.length ? 'Review these changes for Agent Projects and Tasks. A verified backup is made before writing.' : 'No automatic changes proposed.' });
    for (const c of changes) body.createEl('p', { text: c.path === schema ? 'Conversation properties · kind (project or task) and one Project link' : c.path + ' · Team and project guidance' });
    for (const text of issues) body.createEl('p', { text });
    for (const guide of comparisons) {
      const section = body.createEl('details');
      section.createEl('summary', { text: guide.path });
      for (const [label, text] of [['Previous stock section', guide.original], ['Local file', guide.local], ['Proposed section', guide.proposed]] as const) {
        section.createEl('h4', { text: label });
        section.createEl('p', { text });
      }
    }
    const action = (label: string, patches: VaultPatch[]) => {
      const button = body.createEl('button', { text: label });
      button.onclick = () => {
        button.disabled = true;
        void applyReview(this.app, patches).then(() => { new Notice('Folder changes verified.'); this.close(); }, (e) => { new Notice(String(e)); button.disabled = false; });
      };
    };
    let interrupted = false;
    if (await adapter.exists(journal)) {
      try {
        const last = JSON.parse(await adapter.read(journal)) as Receipt;
        interrupted = last.progress < last.paths.length;
        body.createEl('p', { text: `${interrupted ? 'Interrupted update' : 'Last backup'} · ${last.zip}` });
        const undo = await restoration(adapter);
        if (undo.length) action('Restore unchanged files', undo);
        else interrupted = false;
      } catch (e) { body.createEl('p', { text: String(e) }); }
    }
    if (changes.length && !interrupted) action('Back up and apply', changes);
    body.createEl('button', { text: 'Later' }).onclick = () => this.close();
  }
}
