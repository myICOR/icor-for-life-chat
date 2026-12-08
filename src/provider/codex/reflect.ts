/* ONE RUN WITHOUT TOOLS ON CODEX (0.44.0, feedback: bring Codex up to Claude
 * Code's level for bots). The journal, a call's recap and a drafted role use
 * it as they use Claude's: an ephemeral thread that can read nothing it is not
 * given (read-only sandbox, no approvals), the system words as developer
 * instructions, one turn, its last answer. Its own app-server process, ended
 * when the answer is in. */

import { CodexRpc } from './rpc';
import type { RpcLaunch } from './rpc';

const TIMEOUT_MS = 120_000;

export function reflectOnCodex(launch: RpcLaunch, model: string | undefined, system: string, prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let last = '';
    let done = false;
    const finish = (error: Error | null) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      try {
        rpc.kill();
      } catch {
        // Already gone.
      }
      if (error) reject(error);
      else resolve(last.trim());
    };
    const timer = window.setTimeout(() => finish(new Error('Codex took too long to answer.')), TIMEOUT_MS);
    const rpc: CodexRpc = new CodexRpc({
      onNotification: (method: string, params: unknown) => {
        const p = (params ?? {}) as { item?: { type?: string; text?: string }; turn?: { status?: string; error?: { message?: string } } };
        if (method === 'item/completed' && p.item?.type === 'agentMessage' && typeof p.item.text === 'string') last = p.item.text;
        if (method === 'turn/completed') {
          const failed = p.turn?.status === 'failed';
          finish(failed ? new Error(p.turn?.error?.message || 'Codex could not answer.') : null);
        }
      },
      // Nothing may be approved in a run without tools.
      onServerRequest: (id: string | number) => rpc.respondError(id, -32601, 'a run without tools answers no approvals'),
      onExit: () => finish(done ? null : new Error('Codex stopped before it answered.')),
    });
    void (async () => {
      try {
        rpc.start(launch);
        await rpc.request('initialize', { clientInfo: { name: 'icor-for-life-chat', title: 'ICOR Agents', version: '0.0.0' }, capabilities: { experimentalApi: false } });
        rpc.notify('initialized', {});
        const started = (await rpc.request('thread/start', {
          cwd: launch.cwd, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never', developerInstructions: system, ...(model ? { model } : {}),
        })) as { thread?: { id?: string } };
        const threadId = started?.thread?.id;
        if (!threadId) throw new Error('Codex started no thread.');
        await rpc.request('turn/start', { threadId, input: [{ type: 'text', text: prompt }] });
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    })();
  });
}
