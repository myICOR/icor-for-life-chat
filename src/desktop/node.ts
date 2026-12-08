/* NODE, ON THE COMPUTER ONLY (2.0.2, the directory's no-nodejs-modules and no-require-imports).
 *
 * Claude Code and Codex are programs on the person's computer: the plugin spawns them, reads their session files
 * and finds them on the PATH, and for that it needs Node's own modules (files, paths, the home folder, processes,
 * a local server for the phone window and for Codex's Obsidian tools). Obsidian on a phone or tablet has no Node
 * at all, and `manifest.json` lets the plugin load there too, so not one of these modules may load at the top of
 * a file: `test/mobile-load.test.mjs` evaluates the built `main.js` without them and fails if anything reaches
 * for one.
 *
 * So they load here, once, from `onload()`, behind the `Platform.isDesktop` check the directory's rule reads,
 * with a dynamic `import()` (esbuild turns it into a `require()` inside this function, `supported` in
 * esbuild.config.mjs: Obsidian's window cannot `import()` a Node module itself). Everything else asks
 * `nodeModules()` (a computer-only path that throws when it is reached elsewhere) or `nodeOrNull()` (a path
 * that also runs on a phone and does without). With mobile emulation on a computer (`app.emulateMobile`) the
 * plugin behaves as on a phone: Node is not loaded there either. */

import { Platform } from 'obsidian';

export interface NodeModules {
  fs: typeof import('node:fs');
  path: typeof import('node:path');
  os: typeof import('node:os');
  childProcess: typeof import('node:child_process');
  http: typeof import('node:http');
  readline: typeof import('node:readline');
}

let loaded: NodeModules | null = null;

/** Loads Node's modules on the computer, once; null on a phone or tablet. Called first thing in `onload()`. */
export async function loadNode(): Promise<NodeModules | null> {
  if (!Platform.isDesktop) return null;
  if (loaded) return loaded;
  const [fs, path, os, childProcess, http, readline] = await Promise.all([
    import('node:fs'),
    import('node:path'),
    import('node:os'),
    import('node:child_process'),
    import('node:http'),
    import('node:readline'),
  ]);
  loaded = { fs, path, os, childProcess, http, readline };
  return loaded;
}

/** Node's modules, on a path that only runs on the computer. Throws anywhere else, in words. */
export function nodeModules(): NodeModules {
  if (!loaded) throw new Error('This works on a computer only: Obsidian here has no access to programs and files outside the vault.');
  return loaded;
}

/** Node's modules when they are loaded, else null: for a path that also runs on a phone. */
export function nodeOrNull(): NodeModules | null {
  return loaded;
}
