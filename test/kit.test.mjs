/* THE INKLINE KIT, held (0.31.0, INKLINER step 5). The plugin draws its
 * controls with the INKLINE plugin kit (vendor/ik-kit.css, bundled at the top
 * of styles.css) and keeps INKLINER's rules in its own sheet. Static checks of
 * the source, like the theme's own test/kit.test.mjs:
 *   - the bundled kit is the vendored copy, byte for byte (never edited here);
 *   - no raw hex colour in the plugin's own CSS (one named constant: the ink
 *     of a bot's eyes, which is data on the bot's own colour);
 *   - every font size is on the scale (12, 13, 13.5, 15, 22 as --ik-t-*);
 *   - labels are never mono (mono only for code: tool targets and output);
 *   - at most one .ik-btn--marker per view, and the marker colour nowhere but
 *     the marker button and the keyboard ring. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CSS = readFileSync(resolve(repo, 'styles.css'), 'utf8');
const KIT = readFileSync(resolve(repo, 'vendor/ik-kit.css'), 'utf8');
const START = '/* ==== INKLINE PLUGIN KIT (vendor/ik-kit.css, copied as is; never edit here, test/kit.test.mjs checks it) ==== */\n';
const END = '/* ==== END INKLINE PLUGIN KIT ==== */';
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const own = () => strip(CSS.slice(CSS.indexOf(END) + END.length));

test('styles.css starts with the INKLINE kit, exactly as vendored', () => {
  assert.ok(CSS.startsWith(START), 'styles.css does not open with the kit');
  const bundled = CSS.slice(START.length, CSS.indexOf(END));
  assert.equal(bundled.trimEnd(), KIT.trimEnd(), 'the bundled kit differs from vendor/ik-kit.css: copy it again, never edit it in place');
});

test('the plugin\'s own CSS carries no raw hex colour', () => {
  const lines = own().split('\n').filter((l) => /#[0-9a-fA-F]{3,8}\b/.test(l));
  const offenders = lines.filter((l) => !/^\s*--aic-face-ink-base:\s*#090A0C;\s*$/.test(l));
  assert.deepEqual(offenders.map((l) => l.trim()), [], 'a raw hex in styles.css: use an --ik-* token with an Obsidian fallback');
});

test('every font size is on the INKLINER scale', () => {
  const ok = /^var\(--ik-t-(meta|ui|read|title|section)(, (12|13\.5|15|22|13)px)?\)$|^inherit$/;
  const sizes = [...own().matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.deepEqual(sizes.filter((v) => !ok.test(v)), [], 'a font size off the scale (12 meta, 13 section, 13.5 ui, 15 read, 22 title)');
  // Shorthands: inherit, or a size from the scale.
  const shorts = [...own().matchAll(/\bfont:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.deepEqual(shorts.filter((v) => v !== 'inherit' && !/var\(--ik-t-(meta|ui|read|title|section)/.test(v)), [], 'a font shorthand off the scale');
});

test('labels are never mono: the code face only on code', () => {
  const css = own();
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /var\(--aic-mono\)/.test(m[2]) && !/--aic-mono:/.test(m[2]));
  const allowed = /\.aic-tool-target|\.aic-tool-body-pre|\.aic-error-glyph|\.aic-glyph-fail/;
  assert.deepEqual(rules.map((m) => m[1].trim()).filter((sel) => !allowed.test(sel)), [], 'a label in the mono face');
  assert.equal(/text-transform:\s*uppercase/.test(css), false, 'an uppercase label: INKLINER writes sentence case');
});

function sources(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
}

test('one marker per view: at most one .ik-btn--marker drawn by each source file, and the marker colour only there and on the ring', () => {
  for (const file of sources(resolve(repo, 'src'))) {
    const code = readFileSync(file, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const n = (code.match(/ik-btn--marker/g) ?? []).length;
    assert.ok(n <= 1, `${file.slice(repo.length + 1)} draws ${n} marker buttons; a view has one`);
  }
  const css = own();
  const uses = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => /var\(--aic-marker|var\(--ik-marker\b/.test(m[2]))
    // a block that only declares tokens (the token block, a room's override) uses nothing
    .filter((m) => !m[2].split(';').map((d) => d.trim()).filter(Boolean).every((d) => d.startsWith('--')))
    .map((m) => m[1].trim().replace(/\s+/g, ' '))
    .filter((sel) => !/:focus-visible/.test(sel)) // the keyboard ring, the one exception
    .filter((sel) => !/ik-btn--marker/.test(sel)); // the marker button
  assert.deepEqual(uses, [], 'the marker outside the marker button and the keyboard ring');
});

/* 0.33.0 shipped `.aic-faces-outline /* comment *\/` followed by a rule: the
   comment hid the break and the stray class became part of the next
   selector, which then matched nothing. No line may start a selector and
   open a comment before its brace. */
test('no selector runs into a comment', () => {
  const raw = CSS.slice(CSS.indexOf(END) + END.length);
  const bad = raw.split('\n').filter((l) => /^[^\s/{}@][^{]*\/\*/.test(l) && !/\{/.test(l.split('/*')[0]));
  assert.deepEqual(bad.map((l) => l.trim().slice(0, 80)), []);
});
