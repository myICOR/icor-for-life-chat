/* 1.8.0-test.6: a very long Claude session reads back fast and whole.
 * A synthetic session with the entry types of a real long one (session-owner, queue-operation, attachment, atis-latch,
 * api-request-shape/-blob, api-request, last-prompt, ai-title, tools-used, cost-state, mode, derived-from, system,
 * compaction, pictures), about 34 MB, in a temporary config folder, read through the plugin's own store.
 * Optional: FIXTURE=<a real session id> FIXTURE_DIR=<its cwd> reads a real one read-only as well. */
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'icor-resume-'));
const vault = path.join(root, 'vault'); fs.mkdirSync(vault); const cwd = fs.realpathSync(vault);
const configDir = path.join(fs.realpathSync(root), 'config');
const proj = path.join(configDir, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
fs.mkdirSync(proj, { recursive: true });
const id = '11111111-2222-4333-8444-555555555555';
const out = fs.createWriteStream(path.join(proj, `${id}.jsonl`));
let parent = null; let n = 0; const ts = (i) => new Date(Date.UTC(2026, 11, 3, 8, 0, i)).toISOString();
const w = (o) => out.write(JSON.stringify(o) + '\n');
const big = 'A'.repeat(200_000);
w({ type: 'session-owner', sessionId: id, accountUuid: 'x', organizationUuid: 'y' });
w({ type: 'derived-from', sessionId: id, sessions: ['0'], v: 1 });
for (let turn = 0; turn < 330; turn += 1) {
  const u = `u${turn}`; const a = `a${turn}`;
  w({ type: 'queue-operation', sessionId: id, operation: 'enqueue', content: 'x', timestamp: ts(n++) });
  w({ type: 'mode', sessionId: id, mode: 'default' });
  w({ type: 'atis-latch', sessionId: id, atis: {} });
  const content = turn % 4 === 0 ? [{ type: 'text', text: `Question ${turn}` }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: big } }] : `Question ${turn}`;
  w({ type: 'user', uuid: u, parentUuid: parent, sessionId: id, cwd, isSidechain: false, timestamp: ts(n++), message: { role: 'user', content } });
  if (turn % 3 === 0) w({ type: 'attachment', sessionId: id, parentUuid: u, cwd, isSidechain: false, timestamp: ts(n++), attachment: { type: 'file', content: big.slice(0, 20000) } });
  w({ type: 'api-request-shape', sessionId: id, shape: {}, shapeHash: 'h', timestamp: ts(n++), version: 1 });
  w({ type: 'api-request-blob', sessionId: id, hash: 'h', message: { big: big.slice(0, 30000) } });
  w({ type: 'api-request', sessionId: id, id: `r${turn}`, params: {}, timestamp: ts(n++) });
  w({ type: 'assistant', uuid: a, parentUuid: u, sessionId: id, cwd, isSidechain: false, timestamp: ts(n++), message: { id: `m${turn}`, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: `Answer ${turn}` }], usage: { input_tokens: 1, output_tokens: 1 } } });
  w({ type: 'last-prompt', sessionId: id, leafUuid: a });
  if (turn % 10 === 0) w({ type: 'ai-title', sessionId: id, aiTitle: 'Long session' });
  if (turn % 15 === 0) w({ type: 'tools-used', sessionId: id, tools: ['Read'] });
  if (turn % 30 === 0) w({ type: 'cost-state', sessionId: id, totalCostUSD: 1 });
  if (turn === 200) { const s = `s${turn}`; w({ type: 'system', subtype: 'compact_boundary', uuid: s, parentUuid: a, sessionId: id, cwd, isSidechain: false, isMeta: false, level: 'info', content: 'Conversation compacted', timestamp: ts(n++) }); parent = s; continue; }
  parent = a;
}
await new Promise((r) => out.end(r));
const size = fs.statSync(path.join(proj, `${id}.jsonl`)).size;
execFileSync('npx', ['esbuild', 'tools/resume-entry.ts', '--bundle', '--platform=node', '--format=esm', `--outfile=${path.join(root, 'store.mjs')}`, '--external:@anthropic-ai/claude-agent-sdk', '--external:obsidian', '--log-level=error']);
fs.symlinkSync(path.resolve('node_modules'), path.join(root, 'node_modules'));
const { claudeStore } = await import(path.join(root, 'store.mjs'));
const check = async (label, sid, dir) => {
  const t = Date.now();
  const ok = await claudeStore.exists(sid, dir);
  const r = await claudeStore.read(sid, dir, 400);
  const spoken = r.entries.filter((e) => e.spoken).length; const said = r.entries.reduce((k, e) => k + e.events.filter((v) => v.kind === 'text-final').length, 0);
  console.log(`${label}: exists ${ok}, ${r.entries.length} entries shown (+${r.omitted} earlier), ${spoken} of the person, ${said} answers, ${Date.now() - t} ms`);
  return { ok, r, ms: Date.now() - t };
};
let fail = false;
if (process.env.FIXTURE) { const real = await check('fixture (read only)', process.env.FIXTURE, process.env.FIXTURE_DIR); fail ||= !real.ok || real.r.entries.length === 0 || real.ms > 3000; }
process.env.CLAUDE_CONFIG_DIR = configDir;
const syn = await check(`synthetic ${(size / 1e6).toFixed(1)} MB`, id, cwd);
fail ||= !syn.ok || syn.r.entries.length < 250 || syn.ms > 3000;
fs.rmSync(root, { recursive: true, force: true });
console.log(fail ? 'FAIL resume fixture' : 'OK resume fixture');
process.exit(fail ? 1 : 0);
