/* A GROUP MEMBER ANSWERS WITHOUT A TAB (1.8.0-test.4).
 *
 * Each bot in a group answers in a session of its own for that group, from its
 * own note, memory and skills. In test.3 that session was a chat opened in a
 * background tab for each member, so a group put two tabs in the main area.
 * Here the plugin runs the member's session itself: the same instructions a
 * chat would give it, its group session resumed from the plugin's record, one
 * turn, its answer back. Nothing is drawn; the group shows the answer. */

import { SECRET_STOP_RULE, reachesOutside } from '../safety/browserSecrets';
import { Platform } from 'obsidian';
import type IcorChatPlugin from '../main';
import type { Bot } from './format';
import type { Group, NestedSession } from './sessions';
import { peerSessionName } from './sessions';
import { readVaultContext } from '../vault/vaultContext';
import { assignedSkills, botInstructions } from './instructions';
import { providerFor } from '../provider/registry';
import { isProviderId } from '../provider/types';
import type { QuestionAnswer, PendingApproval, ProviderId, ProviderSession } from '../provider/types';
import { REPLY_GUIDE } from '../model/replyGuide';
import { splitExtraPath } from '../provider/extraPath';
import { obsidianBridge } from '../obsidian/bridge';
import { can } from '../provider/capabilities';
import type { MessageBotOptions } from '../provider/types';
import { teamParty, treeOf } from './tree';

/** What the team's lead is told about the team (2.3.0): its bots and its projects with their tasks and owners. */
function teamContext(plugin: IcorChatPlugin, group: Group): { name: string; members: string[]; projects: Array<{ name: string; owner: string; tasks: string[] }>; loose: string[] } {
  const nameOf = (id: string): string => plugin.bots.byId(id)?.name ?? id;
  const t = treeOf(plugin.bots.sessionData.nested, { team: group.id }, (n) => plugin.bots.isArchived(`${n.bot}#${n.id}`));
  return {
    name: group.name,
    members: group.bots.map(nameOf),
    projects: t.projects.map((p) => ({ name: p.session.name, owner: nameOf(p.session.bot), tasks: p.tasks.map((x) => `${x.name} (${nameOf(x.bot)})`) })),
    loose: t.loose.map((x) => `${x.name} (${nameOf(x.bot)})`),
  };
}

/** How long a member may take before the group says it did not answer. */
const MEMBER_TIMEOUT_MS = 240_000;

// The lead's provider session is shared by the Team pane and background deliveries.
const rooms = new Map<string, Promise<void>>();
export async function inRoom<T>(id: string, work: () => Promise<T>): Promise<T> {
  const turn = (rooms.get(id) ?? Promise.resolve()).then(work);
  const tail = turn.then(() => { return undefined; }, () => { return undefined; });
  rooms.set(id, tail);
  try { return await turn; } finally { if (rooms.get(id) === tail) rooms.delete(id); }
}

export type TeamApproval = PendingApproval & { answer?: (value: QuestionAnswer) => void };

export async function runGroupMember(plugin: IcorChatPlugin, group: Group, bot: Bot, n: NestedSession, message: string, ask?: (request: TeamApproval) => void, opts: { lead?: boolean; signal?: AbortSignal } = {}): Promise<string> {
  const held = n.provider && isProviderId(n.provider) ? n.provider : null;
  const main = plugin.bots.sessions[bot.id]?.provider;
  const provider: ProviderId = held ?? (main && isProviderId(main) ? main : plugin.settings.defaultProvider);
  const runtime = providerFor(provider);
  if (!runtime) throw new Error(`${bot.name}'s app is not available here`);
  const memory = await plugin.bots.readMemory(bot);
  const skills = bot.skills.length ? assignedSkills(bot.skills, (await readVaultContext(plugin.app.vault.adapter)).skills) : [];
  const instructions = botInstructions({
    bot, memory, recent: '', others: plugin.bots.bots.filter((b) => b.id !== bot.id), conversations: plugin.archiveFolder(), skills, desktop: true, canMessageBots: opts.lead, canStartAgentSessions: opts.lead,
    session: { name: n.name, group: group.name }, canStartSessions: false, canStartHelpers: can(provider, 'subagents'), nestedSessions: [],
    /* THE LEAD SPEAKS FOR THE AGENT TEAM (2.3.0): it starts the team's projects and tasks, each with an owner bot of the
       team, and messages them and other bots for the team. The other members answer in the team's chat only. */
    ...(opts.lead ? { team: teamContext(plugin, group) } : {}),
  });
  const resumable = n.sessionId && runtime.store ? await runtime.store.exists(n.sessionId, plugin.vaultPath) : false;
  const settings = plugin.settings;
  const config = {
    provider,
    cliPath: plugin.pathFor(provider),
    cwd: plugin.vaultPath,
    configDir: plugin.app.vault.configDir,
    detect: {
      platform: Platform.isWin ? 'win32' as const : Platform.isMacOS ? 'darwin' as const : 'linux' as const,
      home: plugin.homeDir,
      // eslint-disable-next-line no-undef -- the desktop app's own environment, as the chat reads it
      path: process.env.PATH ?? '',
      extra: splitExtraPath(settings.extraPath),
      configured: plugin.pathFor(provider),
    },
    model: plugin.modelFor(provider),
    effort: settings.effort,
    permissionMode: settings.defaultPermissionMode,
    resumeSessionId: resumable ? n.sessionId : null,
    pluginVersion: plugin.manifest.version,
    allowEnvApiKey: settings.allowEnvApiKey,
    instructions: [REPLY_GUIDE, instructions, plugin.connectors.noteFor(bot.id), plugin.keys.noteFor(bot.id, provider), reachesOutside(settings) ? SECRET_STOP_RULE : ''].filter(Boolean).join('\n\n'),
    // Each member answers with its own keys only (1.8.0-test.34, ICOR-81).
    keyEnv: plugin.keys.envFor(bot.id, provider),
    obsidian: {
      ...obsidianBridge(plugin.app, { pending: () => plugin.post.pending(teamParty(group.id)), pageBrowser: plugin.pageBrowser }),
      ...(opts.lead ? {
        messageBot: (b: string, s: string | null, text: string, o?: MessageBotOptions) => plugin.teamMessage(group.id, b, s, text, o ?? {}),
        startAgentSession: (kind: 'project' | 'task', name: string, brief: string, o: { project?: string | null; owner?: string | null }) => plugin.startTeamSessionFor(group.id, kind, name, brief, o, null),
      } : {}),
    },
    // Each member its own connectors when it answers (1.8.0-test.13, ICOR-38), and its own name for peers (ICOR-37).
    connectors: plugin.connectors.serversFor(bot.id),
    sessionName: peerSessionName(bot.name, group.name),
    chrome: plugin.settings.chromeInChats,
    browser: plugin.settings.browserInCodex,
    computerUse: plugin.settings.computerUse,
  };
  return new Promise<string>((resolve, reject) => {
    let session: ProviderSession | null = null;
    let last = '';
    let settled = false;
    const stop = (): void => {
      const current = session;
      if (current) void current.interrupt().catch(() => undefined);
      done(() => reject(new Error('Stopped')));
    };
    const done = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      opts.signal?.removeEventListener('abort', stop);
      window.clearTimeout(timer);
      session?.dispose();
      session = null;
      fn();
    };
    let timer = window.setTimeout(() => done(() => reject(new Error('it took too long to answer'))), MEMBER_TIMEOUT_MS);
    const restart = (): void => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => done(() => reject(new Error('it took too long to answer'))), MEMBER_TIMEOUT_MS);
    };
    if (opts.signal?.aborted) { stop(); return; }
    opts.signal?.addEventListener('abort', stop, { once: true });
    try {
      session = runtime.open(config, {
        onEvent: (event) => {
          if (event.stream !== null) return;
          if (event.kind === 'session' && event.sessionId) void plugin.bots.rememberNested(bot.id, n.id, { provider, sessionId: event.sessionId });
          if (event.kind === 'text-final' && event.text.trim()) last = event.text;
          if (event.kind === 'turn-end') done(() => {
            if (event.isError) reject(new Error(event.text || 'Provider error'));
            else resolve(last || event.text || '');
          });
          if (event.kind === 'aborted') done(() => resolve(last));
          if (event.kind === 'error') done(() => reject(new Error(event.message)));
        },
        /* AN APPROVAL IS ASKED IN THE GROUP ITSELF (1.8.0-test.5): under the bot's face, with the chat's three choices.
           The clock stops while the person decides. Without a place to ask, it is declined. */
        onApprovalRequest: (request) => {
          if (!ask) return request.resolve('deny');
          window.clearTimeout(timer);
          ask({ ...request, resolve: (choice) => { if (!settled) { restart(); request.resolve(choice); } },
            answer: (value) => {
              if (settled) return;
              restart();
              session?.answerQuestion?.(request.toolUseId, value);
            },
          });
        },
        onApprovalSettled: () => undefined,
        onModeRefused: () => undefined,
      });
      session.send(message);
    } catch (error) {
      done(() => reject(error instanceof Error ? error : new Error(String(error))));
    }
  });
}
