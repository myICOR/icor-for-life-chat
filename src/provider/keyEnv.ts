/* A CHAT'S KEYS, IN ITS OWN PROCESS ONLY (1.8.0-test.34, ICOR-81).
 *
 * The keys a bot may use (Settings → Keys) go into the environment of that chat's own runtime process (Claude Code's
 * CLI, Codex's app-server) and of nothing else: not the shared Codex service, not a browser helper, not a reflection
 * run, never into a prompt. Every hook a provider is opened with is wrapped so whatever the session sends back to the
 * plugin (events, approvals, error lines) has the person's keys hidden before the chat, the phone, a note or a log
 * sees it. */

import { StreamMasker, hideKnown, hideKnownDeep, knownSecretCount } from '../safety/knownSecrets';
import type { ChatEvent } from '../model/types';
import type { SessionHooks } from './types';

/** The child's environment with the chat's keys added on top (a key never replaces what the app itself needs: the
 *  names are checked when a key is saved, src/keys/keys.ts). */
export function withKeyEnv(env: Record<string, string>, keys: Record<string, string> | undefined): Record<string, string> {
  if (!keys || !Object.keys(keys).length) return env;
  return { ...env, ...keys };
}

/** The same environment without the chat's keys: for helpers the chat starts that are not the bot itself. */
export function withoutKeyEnv(env: Record<string, string>, keys: Record<string, string> | undefined): Record<string, string> {
  if (!keys || !Object.keys(keys).length) return env;
  const out = { ...env };
  for (const k of Object.keys(keys)) if (out[k] === keys[k]) delete out[k];
  return out;
}

/** The hooks with every key hidden in what passes through them. Nothing changes while no key is kept. */
export function maskedHooks(hooks: SessionHooks): SessionHooks {
  const out: SessionHooks = {
    ...hooks,
    onEvent: maskedEvents((e) => hooks.onEvent(e)),
    // The resolve function passes as it is (only plain records and strings are touched).
    onApprovalRequest: (request) => hooks.onApprovalRequest(knownSecretCount() ? hideKnownDeep(request) : request),
  };
  if (hooks.onStderr) {
    const stderr = hooks.onStderr;
    out.onStderr = (line) => stderr(hideKnown(line));
  }
  if (hooks.onRawMessage) {
    const raw = hooks.onRawMessage;
    out.onRawMessage = (m) => raw(knownSecretCount() ? hideKnownDeep(m) : m);
  }
  if (hooks.onModeRefused) {
    const refused = hooks.onModeRefused;
    out.onModeRefused = (mode, message) => refused(mode, hideKnown(message));
  }
  return out;
}

type DeltaEvent = Extract<ChatEvent, { kind: 'text-delta' | 'thinking-delta' }>;

/**
 * An event sink with the person's keys hidden in every event, streamed text included (security review, 1.8.0-test.34):
 * a key split over several pieces of an answer is held back until it is whole, then hidden, so no piece the chat, the
 * phone or the archive sees carries part of a key. What a block still holds goes out, hidden, right before its final
 * text, and every block's when a turn ends, stops or fails.
 */
export function maskedEvents(sink: (event: ChatEvent) => void): (event: ChatEvent) => void {
  const masker = new StreamMasker();
  const held = new Map<string, DeltaEvent>();
  const idOf = (e: { stream: unknown; blockId: string }): string => `${String(e.stream)}\u0000${e.blockId}`;
  const flushAll = (): void => {
    for (const { id, text } of masker.flushAll()) {
      const at = held.get(id);
      held.delete(id);
      if (at && text) sink({ ...at, text });
    }
  };
  return (event) => {
    if (event.kind === 'text-delta' || event.kind === 'thinking-delta') {
      const id = idOf(event);
      held.set(id, event);
      const text = masker.push(id, event.text);
      if (text) sink({ ...event, text });
      return;
    }
    if (event.kind === 'text-final' || event.kind === 'thinking-final') {
      const id = idOf(event);
      const rest = masker.flush(id);
      const at = held.get(id);
      held.delete(id);
      if (at && rest) sink({ ...at, text: rest });
    } else if (event.kind === 'turn-end' || event.kind === 'aborted' || event.kind === 'error') {
      flushAll();
    }
    sink(knownSecretCount() ? hideKnownDeep(event) : event);
  };
}

/**
 * The plugin's own connectors, each local one (a command on this computer) started with the chat's key variables set
 * empty (security review, 1.8.0-test.34): a connector is not the bot, and a program the person added for one service
 * has no business with the keys of another. A connector's own key variable (its config's env) stays as it is. Servers
 * from the person's own Claude Code or Codex settings, and their hooks, are started by those apps and are not covered.
 */
export function serversWithoutKeys<T>(servers: Record<string, T>, keys: Record<string, string> | undefined): Record<string, T> {
  const names = Object.keys(keys ?? {});
  if (!names.length) return servers;
  const out: Record<string, T> = {};
  for (const [name, cfg] of Object.entries(servers)) {
    const c = cfg as unknown as { type?: string; command?: unknown; env?: Record<string, string> };
    const local = !!c && typeof c === 'object' && (c.type === 'stdio' || (c.type === undefined && typeof c.command === 'string'));
    out[name] = local ? ({ ...c, env: { ...Object.fromEntries(names.map((n) => [n, ''])), ...(c.env ?? {}) } } as unknown as T) : cfg;
  }
  return out;
}
