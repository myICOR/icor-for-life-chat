/* One question, one answer, nothing else: a bot looking back at a
 * conversation for its journal (src/bots/journal.ts). The same Claude Code
 * and sign-in as the bot's chat, but no tools, no settings from the vault, no
 * session kept, one turn: it can only write text back. */

import { query } from '@anthropic-ai/claude-agent-sdk';
import type { Options } from '@anthropic-ai/claude-agent-sdk';

export interface ReflectLaunch {
  cliPath: string;
  env: Record<string, string | undefined>;
  cwd: string;
  model?: string;
}

/** The model's text answer to `prompt` under `system`; throws when the run fails. Gives up after `timeoutMs`. */
export async function reflectOnce(launch: ReflectLaunch, system: string, prompt: string, timeoutMs = 120000): Promise<string> {
  const abort = new AbortController();
  const timer = window.setTimeout(() => abort.abort(), timeoutMs);
  const options: Options = {
    cwd: launch.cwd,
    env: launch.env,
    pathToClaudeCodeExecutable: launch.cliPath,
    systemPrompt: system,
    tools: [],
    settingSources: [],
    maxTurns: 1,
    persistSession: false,
    abortController: abort,
    canUseTool: () => Promise.resolve({ behavior: 'deny', message: 'No tools while writing the journal.' }),
    ...(launch.model ? { model: launch.model } : {}),
  };
  try {
    let answer = '';
    for await (const message of query({ prompt, options })) {
      if (message.type !== 'result') continue;
      if (message.subtype === 'success') answer = message.result;
      else throw new Error(`The journal run ended without an answer (${message.subtype}).`);
    }
    return answer;
  } finally {
    window.clearTimeout(timer);
  }
}
