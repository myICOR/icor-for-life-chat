/* The bridge (src/obsidian/bridge.ts) as tools Claude Code can call: an MCP
 * server that lives in the plugin, so they run inside Obsidian with no
 * process of their own. They only look and open, so they run without asking:
 * a voice call cannot click Allow. */

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import * as z from 'zod/mini';
import type { ObsidianBridge } from '../types';

export const OBSIDIAN_SERVER = 'obsidian';
export const OBSIDIAN_TOOLS: readonly string[] = [`mcp__${OBSIDIAN_SERVER}__on_screen`, `mcp__${OBSIDIAN_SERVER}__open_note`];

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });

export function obsidianServer(bridge: ObsidianBridge): ReturnType<typeof createSdkMcpServer> {
  return createSdkMcpServer({
    name: OBSIDIAN_SERVER,
    version: '1.0.0',
    tools: [
      tool(
        'on_screen',
        'What the person has open in Obsidian right now: the note in front, the other open tabs, and any text they selected. Call it whenever they say "this", "here", "the note", or ask about what they see.',
        {},
        async () => text(bridge.onScreen()),
        // Loaded with the session, not found through a tool search first: the first open in a call took 20 s that way.
        { alwaysLoad: true },
      ),
      tool(
        'open_note',
        'Open a note or file of the vault in Obsidian, in front of the person (a tab it is already in, else a new tab). Give its path in the vault, for example "04 Notes/Eye exam invoice.md", or its name. Use it whenever they ask to open, show or go to something.',
        { path: z.string(), new_tab: z.optional(z.boolean()) },
        async (args) => text(await bridge.openNote(args.path, args.new_tab === true)),
        { alwaysLoad: true },
      ),
    ],
  });
}
