/* Build ICOR AI Chat into a single CommonJS main.js for Obsidian.
 *
 * The Agent SDK is an ESM package that uses `import.meta.url` to build a
 * CommonJS `require`. Obsidian loads plugins as CJS, where `import.meta` does
 * not exist, so the banner materialises the value and `define` rewrites every
 * reference to it. Without this the bundle throws on first import.
 */
import esbuild from 'esbuild';
// Node's own list, so the build carries no dependency for what the runtime
// already knows. The directory scanner flagged the package as replaceable and
// it was right: `builtinModules` is the same list, maintained by Node itself.
import { builtinModules as builtins } from 'node:module';
import process from 'node:process';
import { readFileSync } from 'node:fs';

const production = process.argv[2] === 'production';

const importMetaShim = [
  'const __icorFilename = typeof __filename === "string" ? __filename : "";',
  'const __icorImportMetaUrl = __icorFilename',
  '  ? require("node:url").pathToFileURL(__icorFilename).href',
  '  : "file:///icor-for-life-chat";',
  'const __icorImportMetaDirname = __icorFilename',
  '  ? require("node:path").dirname(__icorFilename)',
  '  : "/";',
].join('\n');

const context = await esbuild.context({
  entryPoints: ['src/main.ts'],
  bundle: true,
  outfile: 'main.js',
  format: 'cjs',
  platform: 'node',
  target: 'es2022',
  logLevel: 'info',
  treeShaking: true,
  sourcemap: production ? false : 'inline',
  minify: production,
  // tools/timer-shim.js: the SDK's .unref() on browser timers (see the file).
  banner: { js: `${importMetaShim}\n${readFileSync(new URL('./tools/timer-shim.js', import.meta.url), 'utf8')}` },
  define: {
    'import.meta.url': '__icorImportMetaUrl',
    'import.meta.dirname': '__icorImportMetaDirname',
  },
  external: [
    'obsidian',
    'electron',
    '@codemirror/state',
    '@codemirror/view',
    ...builtins,
    ...builtins.map((m) => `node:${m}`),
  ],
});

if (production) {
  await context.rebuild();
  await context.dispose();
} else {
  await context.watch();
}
