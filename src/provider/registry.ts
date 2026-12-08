/* Every provider the build knows, by id. The only file outside `provider/`
 * that a view is allowed to reach a provider through, which is what makes the
 * hygiene gate's rule ("the view imports nothing from provider/claude")
 * checkable by grep rather than by review.
 *
 * Codex joined on 2026-09-04 through OpenAI's App Server (provider/codex).
 * The four ACP runtimes that joined the same day left on 2026-09-06; see the
 * note on `ProviderId` for why, and `RETIRED_NAMES` below for how a folder
 * they wrote is still named honestly.
 *
 * LAZY BY CONSTRUCTION (2026-09-06, `chat-mobile-engine-spec-v1.md` section
 * 4/5, Felix). `./claude` imports the Agent SDK and `node:fs` /
 * `node:child_process` at module scope; `./codex` imports `node:fs` /
 * `node:child_process` / `node:path` the same way. Both used to be a plain
 * top-of-file `import`, which meant merely LOADING this file - which every
 * platform does, the instant the plugin loads - evaluated all of that, and
 * Obsidian mobile has no Node runtime to evaluate it WITH: `require('node:fs')`
 * throws before a single `Platform.isDesktopApp` check anywhere in the
 * product ever runs.
 *
 * Neither runtime can exist on mobile anyway - both are CLIs the plugin
 * spawns as a child process, and mobile cannot spawn one - so the fix asks
 * for nothing neither runtime already had: `loadRuntimes()` below brings in
 * the real folders with a dynamic `import()` (2.0.2; a `require()` before),
 * so esbuild wraps that whole subtree (the SDK included) in a lazy-init chunk
 * that only runs when it is called. `main.ts` calls it from `onload()` once
 * Node's modules are loaded (desktop/node.ts), which is on the computer only;
 * on a phone it is written but never executed, and `claudeModule()`,
 * `codexModule()` and `cliModule()` answer with an error in words instead.
 * `test/mobile-load.test.mjs` measures exactly that against the built
 * `main.js`, not just this file's shape.
 *
 * The three plain facts every metadata reader needs (id, display name,
 * install line) do NOT need the lazy load: they come from `./claude/meta`
 * and `./codex/meta`, two files with no import of their own, so a settings
 * row can name a runtime without ever touching the module that can crash a
 * phone. */

import { hideKnownDeep } from '../safety/knownSecrets';
import { CLAUDE_DISPLAY_NAME, CLAUDE_ID, CLAUDE_INSTALLATION } from './claude/meta';
import { CODEX_DISPLAY_NAME, CODEX_ID, CODEX_INSTALLATION } from './codex/meta';
import type {
  DetectEnvironment, Detection, Provider, ProviderId,
  SessionConfig, SessionHooks, SessionReplay, SessionStore, SessionSummary,
} from './types';
import { isProviderId } from './types';
import type { ModelChoice, PermissionModeName } from '../model/types';
import { nodeOrNull } from '../desktop/node';

let claudeReal: typeof import('./claude') | null = null;
let codexReal: typeof import('./codex') | null = null;
/** `./cli` the same way (0.13.0 merge, Flint finding 2): `ChatView.ts`
 * resolves a Linux terminal emulator for Remote Control with
 * `resolveExecutable`, and a static import of `./cli` there would evaluate
 * it on mobile the instant the plugin loads. The one caller runs on the
 * desktop only; `cliModule()` is the door it goes through. */
let cliReal: typeof import('./cli') | null = null;

/** Loads the two runtimes and `./cli`, once, after Node's modules (desktop/node.ts); nothing where Node is not. */
export async function loadRuntimes(): Promise<boolean> {
  if (!nodeOrNull()) return false;
  cliReal ??= await import('./cli');
  claudeReal ??= await import('./claude');
  codexReal ??= await import('./codex');
  return true;
}

const ON_A_COMPUTER = 'This runs on a computer with Obsidian\'s desktop app: phones and tablets cannot start Claude Code or Codex.';

/** The real, SDK-carrying module, loaded by `loadRuntimes()` on the computer. */
function claudeModule(): typeof import('./claude') {
  if (!claudeReal) throw new Error(ON_A_COMPUTER);
  return claudeReal;
}

function codexModule(): typeof import('./codex') {
  if (!codexReal) throw new Error(ON_A_COMPUTER);
  return codexReal;
}

export function cliModule(): typeof import('./cli') {
  if (!cliReal) throw new Error(ON_A_COMPUTER);
  return cliReal;
}

/** A `SessionStore` whose every method defers its own module lookup the same
 * way the provider's own methods do. Store methods are already `Promise`s,
 * so forwarding costs nothing a caller can observe. */
function lazyStore(load: () => typeof import('./claude') | typeof import('./codex'), real: () => Provider['store']): SessionStore {
  const store = (): SessionStore => {
    const s = real();
    if (!s) throw new Error('This runtime has no session store.');
    return s;
  };
  void load;
  return {
    // Read back from disk, every title, line and event has the person's keys hidden (security review, 1.8.0-test.34).
    list: (cwd: string, limit: number): Promise<SessionSummary[]> => store().list(cwd, limit).then((r) => hideKnownDeep(r)),
    createdAt: (sessionId: string, cwd: string): Promise<number | null> => store().createdAt(sessionId, cwd),
    exists: (sessionId: string, cwd: string): Promise<boolean> => store().exists(sessionId, cwd),
    read: (sessionId: string, cwd: string, cap: number): Promise<SessionReplay> => store().read(sessionId, cwd, cap).then((r) => hideKnownDeep(r)),
    fork: (sessionId: string, cwd: string, upToMessageId?: string): Promise<string | null> => {
      const s = store();
      if (!s.fork) throw new Error('This runtime cannot fork a session.');
      return s.fork(sessionId, cwd, upToMessageId);
    },
    rename: (sessionId: string, cwd: string, title: string): Promise<void> => {
      const s = store();
      if (!s.rename) throw new Error('This runtime cannot rename a session.');
      return s.rename(sessionId, cwd, title);
    },
    delete: (sessionId: string, cwd: string): Promise<void> => {
      const s = store();
      if (!s.delete) throw new Error('This runtime cannot delete a session.');
      return s.delete(sessionId, cwd);
    },
  };
}

/* A runtime's module loads Node's process tools, which a phone or tablet does
   not have: there, loading it throws. A promise-returning call must answer
   with a rejection (or no default model) rather than throw where it is made,
   or a caller that only reads the promise breaks mid-way (the phone's chat
   stopped before it listened for the computer's events, 1.1.4). */
function later<T>(run: () => Promise<T>): Promise<T> {
  try {
    return run();
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

const claudeProviderLazy: Provider = {
  id: CLAUDE_ID,
  displayName: CLAUDE_DISPLAY_NAME,
  installation: CLAUDE_INSTALLATION,
  store: lazyStore(claudeModule, () => claudeModule().claudeProvider.store),
  install(): void {
    claudeModule().claudeProvider.install?.();
  },
  detect(env: DetectEnvironment): Promise<Detection> {
    return later(() => claudeModule().claudeProvider.detect(env));
  },
  models(cwd: string): Promise<ModelChoice[]> {
    return later(() => claudeModule().claudeProvider.models(cwd));
  },
  defaultModel(cwd: string): Promise<string | null> {
    return later(() => claudeModule().claudeProvider.defaultModel(cwd)).catch(() => null);
  },
  open(config: SessionConfig, hooks: SessionHooks) {
    return claudeModule().claudeProvider.open(config, hooks);
  },
  // A bot's look back for its journal (0.29.0); the lazy wrapper must pass it on, or no bot ever writes one (0.29.1).
  reflect(config, system, prompt): Promise<string> {
    const provider = claudeModule().claudeProvider;
    if (!provider.reflect) return Promise.reject(new Error('This runtime cannot write a journal.'));
    return provider.reflect(config, system, prompt);
  },
  dispose(): void {
    // Never load the module just to dispose of nothing: a Claude session
    // was never opened here if the module was never required.
    claudeReal?.claudeProvider.dispose?.();
  },
};

const codexProviderLazy: Provider = {
  id: CODEX_ID,
  displayName: CODEX_DISPLAY_NAME,
  installation: CODEX_INSTALLATION,
  store: lazyStore(codexModule, () => codexModule().codexProvider.store),
  install(): void {
    codexModule().codexProvider.install?.();
  },
  detect(env: DetectEnvironment): Promise<Detection> {
    return later(() => codexModule().codexProvider.detect(env));
  },
  models(cwd: string): Promise<ModelChoice[]> {
    return later(() => codexModule().codexProvider.models(cwd));
  },
  defaultModel(cwd: string): Promise<string | null> {
    return later(() => codexModule().codexProvider.defaultModel(cwd)).catch(() => null);
  },
  modeLabel(mode: PermissionModeName): string | null {
    return codexReal ? (codexReal.codexProvider.modeLabel?.(mode) ?? null) : null;
  },
  open(config: SessionConfig, hooks: SessionHooks) {
    return codexModule().codexProvider.open(config, hooks);
  },
  // A run without tools on Codex (0.44.0): the journal, a call's recap, a drafted role. Passed on, as for Claude.
  reflect(config, system, prompt): Promise<string> {
    const provider = codexModule().codexProvider;
    if (!provider.reflect) return Promise.reject(new Error('This runtime cannot run without tools.'));
    return provider.reflect(config, system, prompt);
  },
  dispose(): void {
    codexReal?.codexProvider.dispose?.();
  },
};

export const providers: Record<ProviderId, Provider | null> = {
  claude: claudeProviderLazy,
  codex: codexProviderLazy,
};

const NAMES: Record<ProviderId, string> = {
  claude: CLAUDE_DISPLAY_NAME,
  codex: CODEX_DISPLAY_NAME,
};

/* Runtimes this build no longer carries, kept only so a Notice about an
 * archive they wrote can say "Gemini CLI" rather than "gemini". Nothing here
 * can launch. */
const RETIRED_NAMES: Record<string, string> = {
  gemini: 'Gemini CLI',
  copilot: 'Copilot CLI',
  opencode: 'OpenCode',
  qwen: 'Qwen Code',
};

/**
 * The provider for an id, or NULL when this build lacks it. Never a
 * substitute: a manifest naming Codex on a machine without Codex must say so,
 * not resume with Claude behind a chip that reads Codex (the architecture
 * review's finding, 2026-09-04). The id is a STRING here on purpose: it
 * arrives from a manifest, a note's frontmatter or a stored setting, and any
 * of those can name a runtime that has since left the build. Every caller
 * owns the words.
 */
export function providerFor(id: string): Provider | null {
  return isProviderId(id) ? providers[id] : null;
}

/** The display name for an id, for a Notice about a provider that is not here. */
export function providerName(id: string): string {
  if (isProviderId(id)) return providers[id]?.displayName ?? NAMES[id];
  return RETIRED_NAMES[id] ?? id;
}

/** One sentence a Notice can print when a runtime is missing. */
export function missingProviderMessage(id: string): string {
  const name = providerName(id);
  return providerFor(id)
    ? `${name} was not found on this machine. Install it and check the plugin settings under Providers.`
    : `${name} is not part of this build of the plugin, so this conversation cannot open on it.`;
}

/* HOW FAR A RUNTIME HAS BEEN TAKEN (feedback, 2026-09-06). Claude Code is the
 * runtime this plugin was built on and measured against turn by turn. Every
 * other runtime joined through the seam in one day and has not been
 * through that; it works, and the user is told it is Alpha and not fully
 * tested yet, on the chip, in the menu and in settings. The list of stable
 * runtimes is this function, so promoting one is a one-word change here. */
export function providerMaturity(id: string): 'stable' | 'alpha' {
  return id === 'claude' ? 'stable' : 'alpha';
}

/** The one sentence every Alpha surface says, so the three cannot drift. */
export const ALPHA_NOTE = 'Alpha, not fully tested yet.';

export function availableProviders(): Provider[] {
  return Object.values(providers).filter((p): p is Provider => p !== null);
}
