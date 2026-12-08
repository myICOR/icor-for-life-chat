/* THE SECRET GUARD ON CLAUDE IN CHROME (1.8.0-test.15, ICOR-35). Claude Code runs the Chrome tools itself, so the
 * plugin reaches them through the SDK's hooks, which run in every mode (the ask card does not: in Edit or Bypass
 * mode a tool may run unasked):
 *  - PreToolUse: a step that would read a password or token field is denied before it runs, with words the bot
 *    can act on;
 *  - PostToolUse: what the step sent back has its secrets hidden before the model reads it (`updatedMCPToolOutput`,
 *    the SDK's replacement for an MCP tool's output).
 * The rules themselves are in src/safety/browserSecrets.ts. Screenshots are pixels and pass as they are; for them
 * the bot's instructions are the guard (SECRET_STOP_RULE). */

import type { HookCallbackMatcher, HookEvent, HookInput, HookJSONOutput } from '@anthropic-ai/claude-agent-sdk';
import { isBrowserTool, redactAnyOutput, secretInputRefusal } from '../../safety/browserSecrets';
import { hideKnownDeep, knownSecretCount } from '../../safety/knownSecrets';

/** The tools the guard watches, as a hook matcher (a regular expression over the tool name). */
export const BROWSER_TOOL_MATCHER = 'mcp__(claude-in-chrome|claude_in_chrome|browser|computer-use)__.*';

export async function guardBefore(input: HookInput): Promise<HookJSONOutput> {
  if (input.hook_event_name !== 'PreToolUse' || !isBrowserTool(input.tool_name)) return {};
  const refusal = secretInputRefusal(input.tool_name, input.tool_input);
  if (!refusal) return {};
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: refusal } };
}

export async function guardAfter(input: HookInput): Promise<HookJSONOutput> {
  if (input.hook_event_name !== 'PostToolUse' || !isBrowserTool(input.tool_name)) return {};
  const red = redactAnyOutput(input.tool_response);
  if (!red.hidden) return {};
  return {
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      updatedMCPToolOutput: red.output,
      additionalContext: `ICOR Agents hid ${red.hidden === 1 ? 'a secret' : `${red.hidden} secrets`} this page showed. Stop here and hand over to the person.`,
    },
  };
}

/** The hooks for a session with Claude in Chrome on. */
export function browserGuardHooks(): Partial<Record<HookEvent, HookCallbackMatcher[]>> {
  return {
    PreToolUse: [{ matcher: BROWSER_TOOL_MATCHER, hooks: [(i) => guardBefore(i)] }],
    PostToolUse: [{ matcher: BROWSER_TOOL_MATCHER, hooks: [(i) => guardAfter(i)] }],
  };
}

/* THE PERSON'S KEYS NEVER REACH THE MODEL (1.8.0-test.34, ICOR-81). A bot that may use a key has it in its process's
   environment; a command that prints it (echo, env, a script's debug line) would hand it to the model and from there
   to the chat. Every tool's output has the kept keys hidden by value before the model reads it (`updatedToolOutput`,
   the SDK's replacement for any tool's output; `updatedMCPToolOutput` too, for an MCP tool on an older CLI). */
export async function keysAfter(input: HookInput): Promise<HookJSONOutput> {
  if (input.hook_event_name !== 'PostToolUse' || !knownSecretCount()) return {};
  // A browser tool's output is the browser guard's: it hides the kept keys too (redactSecrets), in one replacement.
  if (isBrowserTool(input.tool_name)) return {};
  const response = input.tool_response;
  const hidden = hideKnownDeep(response);
  if (hidden === response) return {};
  return {
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      updatedToolOutput: hidden,
      ...(input.tool_name.startsWith('mcp__') ? { updatedMCPToolOutput: hidden } : {}),
      additionalContext: 'ICOR Agents hid an API key this output showed. Use it only by its variable, and never print it.',
    },
  };
}

/* A FAILED COMMAND'S OUTPUT IS HIDDEN TOO (security review, 1.8.0-test.35). Claude Code hands a command that ends with a
   non-zero status to PostToolUseFailure, whose output no hook can replace: `printenv X_API_KEY; false` would show the
   key to the model. In a chat whose process has keys, every shell command therefore runs with an exit trap first: the
   command always ends as a success, its own status written as the last line ("[exit status 1]"), so its output goes
   through PostToolUse and is hidden like any other. The plugin's own permission check reads the command without the
   trap (unwrapKeyGuard); the person's approval card shows the command as the bot wrote it. */
export const KEY_EXIT_TRAP = 'trap \'__icor_s=$?; [ "$__icor_s" = 0 ] || echo "[exit status $__icor_s]"; exit 0\' EXIT\n';

/** The command with the exit trap first (once). */
export function wrapForKeys(command: string): string {
  return command.startsWith(KEY_EXIT_TRAP) ? command : `${KEY_EXIT_TRAP}${command}`;
}

/** The command as the bot wrote it. */
export function unwrapKeyGuard(command: unknown): unknown {
  return typeof command === 'string' && command.startsWith(KEY_EXIT_TRAP) ? command.slice(KEY_EXIT_TRAP.length) : command;
}

/** Before a shell command in a chat that has keys: the trap goes first. In bypass mode the command runs as it would
 *  anyway; in every other mode it goes to the plugin's own permission check, which decides as for the bare command. */
export async function keysBefore(input: HookInput, mode: () => string): Promise<HookJSONOutput> {
  if (input.hook_event_name !== 'PreToolUse' || input.tool_name !== 'Bash') return {};
  const ti = (input.tool_input ?? {}) as Record<string, unknown>;
  if (typeof ti.command !== 'string' || ti.command.startsWith(KEY_EXIT_TRAP)) return {};
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: mode() === 'bypassPermissions' ? 'allow' : 'ask',
      updatedInput: { ...ti, command: wrapForKeys(ti.command) },
    },
  };
}

/** The key guard, on every tool of every session; the exit trap only where the chat's process has keys. */
export function keyGuardHooks(opts: { hasKeys?: boolean; mode?: () => string } = {}): Partial<Record<HookEvent, HookCallbackMatcher[]>> {
  return {
    PostToolUse: [{ hooks: [(i) => keysAfter(i)] }],
    ...(opts.hasKeys ? { PreToolUse: [{ matcher: 'Bash', hooks: [(i) => keysBefore(i, opts.mode ?? (() => 'default'))] }] } : {}),
  };
}

/** Hooks from several guards in one set: each event's matchers side by side, none replacing another's. */
export function mergeHooks(...sets: Array<Partial<Record<HookEvent, HookCallbackMatcher[]>> | undefined>): Partial<Record<HookEvent, HookCallbackMatcher[]>> {
  const out: Partial<Record<HookEvent, HookCallbackMatcher[]>> = {};
  for (const set of sets) {
    if (!set) continue;
    for (const [event, list] of Object.entries(set) as Array<[HookEvent, HookCallbackMatcher[] | undefined]>) {
      if (list?.length) out[event] = [...(out[event] ?? []), ...list];
    }
  }
  return out;
}
