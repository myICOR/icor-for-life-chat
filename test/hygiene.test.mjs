/* What the directory's own review page measures, measured here first.
 *
 * Every finding under "Source code" and "CSS lint" on the 2026-09-01 review
 * was ours to fix, and each is a text property of the repo - so each gets a
 * gate that reads the same text the scanner reads. The "Behavior" findings
 * are not here on purpose: shell execution, direct fs, and system identity
 * are what this plugin IS, and plugins that do the same are listed in the
 * directory carrying all three. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  DEFAULT_SETTINGS,
  settingDefinitions, controlKeys, isNote, modelOptions, validateRetention,
  providerMaturity, ALPHA_NOTE, runtimeRows,
} from './build/pure.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(resolve(repo, f), 'utf8');
/* Comments are blanked, not removed, so line numbers in a failure message
   still point at the real file. */
const cssCode = read('styles.css').replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));

/* --------------------------------------------------------------- CSS lint */

test('no rule declares the same property twice', () => {
  /* The scanner flagged 37 of these. Every one was the "reset then set"
     idiom inside a single block - `cursor: inherit; cursor: pointer;` - where
     the later declaration wins and the earlier one is dead weight the cascade
     already discards. Keeping only the last is a no-op for the render and it
     was proved so: the whole computed-style suite measured identical values
     before and after the 37 removals.

     Declarations are split on `;`, NOT on newlines. The first version of this
     gate read one declaration per line, which is the shape the scanner flagged
     and the shape the file uses - and a duplicate written inline on one line
     slipped straight past it under mutation. A gate that only sees the shape
     its author had in mind is the gate this repo keeps refusing to ship. */
  const offenders = [];
  for (const m of cssCode.matchAll(/\{([^{}]*)\}/g)) {
    const startLine = cssCode.slice(0, m.index).split('\n').length;
    const seen = new Map();
    let line = startLine;
    for (const decl of m[1].split(';')) {
      const d = decl.match(/^\s*([a-zA-Z-]+)\s*:/);
      const at = line;
      line += (decl.match(/\n/g) ?? []).length;
      if (!d) continue;
      const prop = d[1];
      if (seen.has(prop)) offenders.push(`${prop} at lines ${seen.get(prop)} and ${at}`);
      else seen.set(prop, at);
    }
  }
  assert.deepEqual(offenders, [], `duplicate declarations:\n  ${offenders.join('\n  ')}`);
});

test('the stylesheet uses no :has()', () => {
  // Flagged for its invalidation cost. The one use - the composer's focus
  // trigger - became a class the composer stamps on real textarea focus, and
  // the PROPERTY it carried is still measured by real focus in the suite.
  assert.doesNotMatch(cssCode, /:has\(/, ':has() is back in a rule');
});

test('no partially-supported text-decoration longhands', () => {
  assert.doesNotMatch(cssCode, /text-decoration-(style|thickness)\s*:/,
    'the scanner marks these as partially supported; the dotted rule is a border now');
});

/* ------------------------------------------------------------- source code */

test('builtin-modules is gone; Node carries the same list itself', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.ok(!('builtin-modules' in (pkg.devDependencies ?? {})), 'builtin-modules is still a devDependency');
  assert.ok(!('builtin-modules' in (pkg.dependencies ?? {})), 'builtin-modules is still a dependency');
  for (const f of ['esbuild.config.mjs', 'test/build.mjs']) {
    assert.match(read(f), /from 'node:module'/, `${f} does not read the list from node:module`);
  }
});

test('a .node-version pins the Node the release is built with', () => {
  // The scanner rebuilds main.js and compares byte-for-byte. It passed
  // 2026-09-01 on 83b8045b35e5cd89; the pin is what keeps that from depending
  // on whatever Node the scanner happens to have.
  assert.ok(existsSync(resolve(repo, '.node-version')), 'no .node-version');
  assert.match(read('.node-version').trim(), /^\d+(\.\d+)*$/, '.node-version is not a version');
});

/* ----------------------------------------- the settings table, one source */

const INPUT = { settings: { ...DEFAULT_SETTINGS }, catalog: [], defaultArchiveFolder: '06 AI Team/AI Sessions' };

test('every persisted setting has exactly one row, and no row invents a key', () => {
  /* The review said this tab's settings were invisible to settings search on
     1.13. The fix is a declarative table, and a table is only trustworthy if
     it is COMPLETE: a setting with no row cannot be changed from the UI, and a
     row keyed to nothing writes into the void. */
  const keys = controlKeys(settingDefinitions(INPUT));
  const expected = Object.keys(DEFAULT_SETTINGS).sort();
  assert.deepEqual([...keys].sort(), expected,
    `rows and settings disagree.\n  missing rows: ${expected.filter((k) => !keys.includes(k))}\n  unknown keys: ${keys.filter((k) => !expected.includes(k))}`);
  assert.equal(new Set(keys).size, keys.length, 'a setting has two rows');
});

test('the effort dropdown offers the four rungs the composer offers', () => {
  const row = settingDefinitions(INPUT).flatMap((g) => g.items).find((i) => !isNote(i) && i.control.key === 'effort');
  assert.deepEqual(Object.keys(row.control.options), ['low', 'medium', 'high', 'xhigh']);
});

test('Bypass is offered as a default mode, and Ask is still what ships', () => {
  const row = settingDefinitions(INPUT).flatMap((g) => g.items).find((i) => !isNote(i) && i.control.key === 'defaultPermissionMode');
  assert.ok('bypassPermissions' in row.control.options, 'Bypass missing from the default-mode dropdown');
  assert.equal(DEFAULT_SETTINGS.defaultPermissionMode, 'default');
});

test('the settings stay few: three groups, twenty-one settings, no team or card switches', () => {
  const groups = settingDefinitions(INPUT);
  assert.deepEqual(groups.map((g) => g.heading), ['Providers', 'Conversations', 'Saved conversations'],
    'a settings group came back');
  /* 16 since 0.18.4: where a bot's chat opens (Tom asked for the choice,
     2026-11-29; CHANGELOG 0.18.4). 17 since 0.33.0: filled or outline bot
     faces (Tom asked for the switch, 2026-11-30; CHANGELOG 0.33.0). 19 since
     0.34.0: light and a shadow on the faces, each on its own (Tom:
     "provide the option to choose any combination"; CHANGELOG 0.34.0). 20 since 0.36.0: the call at the top of the screen
     (Tom asked for it, 2026-11-30; CHANGELOG 0.36.0). 21 since 0.44.0: the browser a web
     link opens in (Tom asked for the choice, 2026-11-30; CHANGELOG 0.44.0). */
  assert.equal(Object.keys(DEFAULT_SETTINGS).length, 21, 'the setting count grew; say why in the changelog');
  for (const gone of ['structuredReplies', 'vaultMode', 'factTeamStrip', 'factContext']) {
    assert.ok(!(gone in DEFAULT_SETTINGS), `${gone} is back`);
  }
});

/* The AI-team room is gone from the vault (2026-11-20): nothing in the source
   may reach into it again, except the two fallbacks that keep an existing
   vault working - the old archive folder and the old env file. */
test('the source names 06 AI Team only for the two read fallbacks', () => {
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = resolve(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!name.endsWith('.ts')) continue;
      read(path).split('\n').forEach((line, i) => {
        if (!line.includes('06 AI Team') || line.trim().startsWith('*') || line.trim().startsWith('//')) return;
        if (/export const (ARCHIVE_FOLDER_LEGACY|LEGACY_ENV_FILE_PATH) = /.test(line)) return;
        hits.push(`${path.slice(repo.length + 1)}:${i + 1}`);
      });
    }
  };
  walk(resolve(repo, 'src'));
  assert.deepEqual(hits, [],
    `06 AI Team is named outside the two fallbacks:\n  ${hits.join('\n  ')}`);
});

/* ICOR for Life 3.0's folders (the stages contract, 2026-11-23): "room" is
   "folder" wherever a member or the model reads it, and the 2.x folder names
   are named only where a 2.x vault's old place is read. The source is read
   for its string literals, the text that reaches the pane, a notice or the
   model; comments are internal and may keep the old word (the stylesheet's
   colour "rooms" are not folders). README.md and SECURITY.md are read whole. */
const OLD_FOLDERS = ['00 Daily Scratchpad', '04 Inner World', '06 Outer World', '05 Assets', '07 Databases', '02 Planner', '03 WiP'];
const NEVER = /\brooms?\b|scaffold|local folder|full stack|harness/i;
function sourceLiterals() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = resolve(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!name.endsWith('.ts')) continue;
      const code = read(path).replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
      code.split('\n').forEach((raw, i) => {
        const line = raw.replace(/(^|\s)\/\/.*$/, '');
        for (const m of line.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
          out.push({ where: `${path.slice(repo.length + 1)}:${i + 1}`, text: m[2], line });
        }
      });
    }
  };
  walk(resolve(repo, 'src'));
  return out;
}

test('no "room", and none of the words members must not see, in the text the source shows or sends, or in README and SECURITY', () => {
  const hits = sourceLiterals().filter((l) => NEVER.test(l.text)).map((l) => `${l.where}: ${l.text}`);
  for (const doc of ['README.md', 'SECURITY.md']) {
    read(doc).split('\n').forEach((line, i) => { if (NEVER.test(line)) hits.push(`${doc}:${i + 1}: ${line.trim()}`); });
  }
  assert.deepEqual(hits, [], `member- or model-visible text says a word it must not:\n  ${hits.join('\n  ')}`);
});

test('the 2.x folder names appear in the source only where a 2.x vault is read', () => {
  const hits = sourceLiterals()
    .filter((l) => OLD_FOLDERS.some((old) => l.text.includes(old)))
    .filter((l) => !/export const LEGACY_DAILY_NOTES_FOLDER = /.test(l.line))
    .map((l) => `${l.where}: ${l.text}`);
  assert.deepEqual(hits, [], `a 2.x folder name is used outside the legacy read:\n  ${hits.join('\n  ')}`);
});

test('the model dropdown never invents a catalogue, and never loses a stored choice', () => {
  assert.deepEqual(modelOptions(INPUT), { '': 'CLI default' }, 'an empty catalogue grew names from nowhere');
  const withStored = modelOptions({ ...INPUT, settings: { ...DEFAULT_SETTINGS, model: 'opus' } });
  assert.equal(withStored.opus, 'opus', 'a stored model the catalogue has not confirmed was dropped');
  const catalog = [{ value: 'default', displayName: 'Default', description: '', supportedEffortLevels: null },
                   { value: 'claude-fable-5[1m]', displayName: 'Fable', description: '', supportedEffortLevels: null }];
  const live = modelOptions({ ...INPUT, catalog });
  assert.equal(live['claude-fable-5[1m]'], 'Fable');
  assert.ok(!('default' in live), "the provider's 'default' row duplicates the empty-string row");
});

test('retention accepts whole non-negative days and refuses the rest', () => {
  assert.equal(validateRetention(0), undefined);
  assert.equal(validateRetention(90), undefined);
  assert.ok(validateRetention(-1), 'negative days accepted');
  assert.ok(validateRetention(1.5), 'fractional days accepted');
  assert.ok(validateRetention(Number.NaN), 'NaN accepted');
});

/* ------------------------------------------------ the Provider seam (0.7.0) */

/** Every .ts file under a directory, repo-relative, sorted. */
function tsFilesUnder(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(resolve(repo, d))) {
      const rel = `${d}/${name}`;
      if (statSync(resolve(repo, rel)).isDirectory()) walk(rel);
      else if (name.endsWith('.ts')) out.push(rel);
    }
  };
  walk(dir);
  return out.sort();
}

test('no regex lookbehind anywhere under src, literal or string-built (iOS before 16.4 throws)', () => {
  /* `obsidianmd/regex-lookbehind` reads regex LITERALS only. A pattern
     assembled for `new RegExp(...)` carries the same `(?<` and throws the
     same SyntaxError at construction time on iOS before 16.4, where 0.13.0,
     the first mobile release, now runs (Flint, 2026-09-09, on
     `structured/decisions.ts`'s `mentionsCode`). Grep the source text for
     the two lookbehind openers in any form, so the string-built one cannot
     hide from the linter again. */
  const lookbehind = /\(\?<[=!]/;
  const offenders = tsFilesUnder('src')
    .map((f) => {
      const lines = read(f).split('\n');
      const hits = lines.map((line, i) => (lookbehind.test(line) ? `${f}:${i + 1}` : null)).filter(Boolean);
      return hits;
    })
    .flat();
  assert.deepEqual(offenders, [], `a regex lookbehind, which iOS before 16.4 refuses:\n  ${offenders.join('\n  ')}`);
  // The instrument's own control: the exact pre-fix line, in both forms.
  assert.ok(lookbehind.test('new RegExp(`(?<![a-z0-9])${code}(?![a-z0-9])`, \'i\')'), 'the string-built form is not seen');
  assert.ok(lookbehind.test('/(?<=\\n)/'), 'the literal form is not seen');
  assert.ok(!lookbehind.test('(^|[^a-z0-9])${code}(?![a-z0-9])'), 'the fixed line trips the gate');
  assert.ok(!lookbehind.test('(?<name>x)'), 'a named group is not a lookbehind');
});

test('the Agent SDK is imported under src/provider/claude/ and nowhere else', () => {
  /* The seam is only a seam while it is the ONLY door. A second provider is
     a second folder; a view that reached for the SDK by name would make it a
     second view, which is the tax Copilot pays and this plugin refuses. */
  const offenders = tsFilesUnder('src')
    .filter((f) => !f.startsWith('src/provider/claude/'))
    .filter((f) => /@anthropic-ai\/claude-agent-sdk/.test(read(f)));
  assert.deepEqual(offenders, [], `the SDK leaked past the seam:\n  ${offenders.join('\n  ')}`);
});

test('the view and main.ts reach a provider through the registry only', () => {
  const offenders = [...tsFilesUnder('src/view'), 'src/main.ts', ...tsFilesUnder('src/state'), ...tsFilesUnder('src/model')]
    .filter((f) => /from '[^']*provider\/claude[^']*'/.test(read(f)));
  assert.deepEqual(offenders, [], `a Claude type crossed the seam:\n  ${offenders.join('\n  ')}`);
});

test('an absent provider is null, never Claude in disguise', async () => {
  const { providerFor, missingProviderMessage, providerName, PROVIDER_IDS } = await import('./build/pure.mjs');
  assert.deepEqual([...PROVIDER_IDS], ['claude', 'codex'], 'the build carries two runtimes');
  for (const id of PROVIDER_IDS) assert.equal(providerFor(id)?.id, id, `${id} has no provider`);
  assert.equal(providerFor('acp'), null, 'the retired placeholder id resolved to a provider');
  assert.match(missingProviderMessage('acp'), /not part of this build/);
  assert.match(missingProviderMessage('codex'), /not found on this machine/);
  /* The four ACP runtimes left on 2026-09-06. A folder or a note they wrote
     still names them, and the Notice names them back rather than resuming
     the session on Claude. */
  for (const [id, name] of [['gemini', 'Gemini CLI'], ['copilot', 'Copilot CLI'], ['opencode', 'OpenCode'], ['qwen', 'Qwen Code']]) {
    assert.equal(providerFor(id), null, `${id} is still in the build`);
    assert.equal(providerName(id), name);
    assert.match(missingProviderMessage(id), new RegExp(`^${name} is not part of this build`));
  }
  assert.equal(providerName('something-else'), 'something-else');
});

test('a stored provider the build no longer carries is read as itself, never as Claude', async () => {
  const { manifestProvider, providerFromFrontmatter, settingsFrom, DEFAULT_SETTINGS, providerOptions } = await import('./build/pure.mjs');
  const base = { title: 't', startedAt: '', endedAt: '', vaultPath: '', sessionIds: ['g1'], resume: { sessionId: 'g1', cwd: '', model: null, permissionMode: 'default' } };
  assert.equal(manifestProvider({ ...base, resume: { ...base.resume, provider: 'gemini' } }), 'gemini');
  assert.equal(manifestProvider({ ...base, provider: 'codex' }), 'codex');
  assert.equal(manifestProvider(base), 'claude', 'a pre-@2 folder is Claude');
  assert.equal(providerFromFrontmatter('gemini'), 'gemini');
  assert.equal(providerFromFrontmatter(undefined), 'claude');
  assert.equal(providerFromFrontmatter(''), 'claude');
  // The settings default is the one place the name IS folded back: a picker
  // cannot show a runtime that cannot launch, and Claude is what a fresh
  // install has.
  assert.equal(settingsFrom({ defaultProvider: 'gemini', geminiPath: '/x' }).defaultProvider, 'claude');
  assert.equal(settingsFrom({ defaultProvider: 'codex' }).defaultProvider, 'codex');
  assert.equal(settingsFrom(null).defaultProvider, DEFAULT_SETTINGS.defaultProvider);
  assert.equal(settingsFrom(undefined).model, DEFAULT_SETTINGS.model);
  const options = providerOptions({
    settings: { ...DEFAULT_SETTINGS, defaultProvider: 'gemini' },
    providers: [{ id: 'claude', displayName: 'Claude Code' }, { id: 'codex', displayName: 'Codex' }],
    detections: { claude: { found: true }, codex: { found: true } },
  });
  assert.deepEqual(options, { claude: 'Claude Code', codex: 'Codex' }, 'a retired id is never a dropdown row');
});

test('Claude Code is the one stable runtime; every other id is Alpha, and the settings row says so first', () => {
  assert.equal(providerMaturity('claude'), 'stable');
  assert.equal(providerMaturity('codex'), 'alpha');
  assert.equal(providerMaturity('gemini'), 'alpha', 'an id outside the build is not stable either');
  assert.equal(ALPHA_NOTE, 'Alpha, not fully tested yet.');
  const input = { settings: DEFAULT_SETTINGS, detections: { codex: { found: true, hint: 'Codex 1.0 at /usr/local/bin/codex.' }, claude: { found: true, hint: 'Claude at /x.' } } };
  const codexRow = runtimeRows(input, 'codex', 'Codex', 'codexPath', 'd', 'p')[0];
  assert.match(codexRow.desc, /^Alpha, not fully tested yet\. Codex 1\.0/);
  const claudeRow = runtimeRows(input, 'claude', 'Claude Code', 'cliPath', 'd', 'p')[0];
  assert.doesNotMatch(claudeRow.desc, /Alpha/);
});

test('the seam declares every provider id, and the registry answers each one', () => {
  const src = read('src/provider/types.ts');
  assert.match(src, /'claude' \| 'codex';/, 'the ProviderId union changed shape');
  const registry = read('src/provider/registry.ts');
  for (const id of ['claude', 'codex']) {
    assert.match(registry, new RegExp(`\\b${id}:`), `the registry has no entry for ${id}`);
  }
});

test('the ACP runtimes are gone from the source tree, not merely unlisted', () => {
  /* Tom, 2026-09-06: removed entirely, on Axon's audit. A folder left behind
     is a folder the next reader maintains. */
  assert.equal(existsSync(resolve(repo, 'src/provider/acp')), false, 'src/provider/acp is still here');
  const src = [...tsFilesUnder('src')].map((f) => read(f)).join('\n');
  assert.doesNotMatch(src, /geminiPath|copilotPath|opencodePath|qwenPath/, 'a retired runtime still has a settings key');
  assert.doesNotMatch(src, /--acp/, 'an ACP launch flag survives');
});

test('every runtime carries an install line and a vendor page, and the plugin runs none of them', async () => {
  const { availableProviders } = await import('./build/pure.mjs');
  for (const p of availableProviders()) {
    assert.match(p.installation.command, /\S/, `${p.id} has no install command`);
    assert.match(p.installation.page, /^https:\/\//, `${p.id} has no vendor page`);
  }
  const install = read('src/provider/install.ts');
  assert.doesNotMatch(install, /spawn|exec\(|child_process/, 'the install offer runs a process');
});

test('the view and main.ts reach Codex through the registry only, the same rule as for Claude', () => {
  const offenders = [...tsFilesUnder('src/view'), 'src/main.ts', ...tsFilesUnder('src/state'), ...tsFilesUnder('src/model')]
    .filter((f) => /from '[^']*provider\/codex[^']*'/.test(read(f)));
  assert.deepEqual(offenders, [], `a Codex type crossed the seam:\n  ${offenders.join('\n  ')}`);
});

test('the Codex provider never calls a login method, and sends an honest client name', () => {
  /* Lex, 2026-09-04: the plugin brokers no sign-in for any runtime. The one
     account method it calls is account/read, to say "signed in" or not. And
     the handshake names the plugin, never a first-party client. */
  const files = tsFilesUnder('src/provider/codex').map((f) => read(f)).join('\n');
  assert.doesNotMatch(files, /account\/login|account\/logout|CODEX_INTERNAL_ORIGINATOR_OVERRIDE|OPENAI_API_KEY/, 'a login method or a credential variable is named in the Codex provider');
  assert.match(files, /name: 'icor-for-life-chat'/, 'the handshake does not name the plugin');
});

test('every bundled runtime dependency carries a permissive licence, and no copyleft one is bundled', () => {
  /* Lex's notices condition, as a gate: `npm ls` for the runtime tree, then
     each package's own licence field. A copyleft licence in the bundle would
     change the plugin's own terms; a package with no licence field is a
     question, not an answer. Dev dependencies are not bundled and not scanned. */
  const pkg = JSON.parse(read('package.json'));
  const deps = Object.keys(pkg.dependencies ?? {});
  const copyleft = /\b(A?GPL|LGPL|MPL|EUPL|SSPL)\b/i;
  const seen = new Set();
  const walk = (name) => {
    if (seen.has(name)) return;
    seen.add(name);
    let manifest;
    try {
      manifest = JSON.parse(read(`node_modules/${name}/package.json`));
    } catch {
      assert.fail(`${name} is a runtime dependency with no installed package.json`);
    }
    const licence = typeof manifest.license === 'string' ? manifest.license : manifest.license?.type ?? '';
    assert.ok(licence, `${name} declares no licence field`);
    assert.doesNotMatch(licence, copyleft, `${name} is ${licence}, a copyleft licence, and must not be bundled`);
    for (const child of Object.keys(manifest.dependencies ?? {})) walk(child);
  };
  for (const name of deps) walk(name);
  assert.ok(seen.size > 0, 'no runtime dependency was scanned');
});
