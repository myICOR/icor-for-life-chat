# Third-party notices

The built `main.js` bundles two third-party components, and the path data of eight app marks (Simple Icons, below).

## @anthropic-ai/claude-agent-sdk

- Version: 0.3.226 (pinned exactly; the package is pre-1.0)
- Copyright (c) Anthropic PBC
- License: see `node_modules/@anthropic-ai/claude-agent-sdk/LICENSE.md` in a
  development checkout, and Anthropic's Commercial Terms of Service.
- Used for: launching and talking to the locally installed Claude Code CLI,
  session listing and resume, subagent message forwarding, and permission
  callbacks.
- Licence boundary: the plugin's own source is under the PolyForm Shield
  License 1.0.0, and the built `main.js` is a mixed bundle. It also contains
  this SDK, Copyright (c) Anthropic PBC, which is not under that licence;
  forks that redistribute `main.js` redistribute it on Anthropic's terms.

The plugin does not bundle the Claude Code CLI itself. It talks to the copy
already installed on the machine and never handles, stores, or transmits any
credential: authentication is whatever the local CLI is already using.

## qrcode-generator

- Version: 2.0.4
- Copyright (c) 2009 Kazuhiko Arase
- License: MIT (https://opensource.org/licenses/MIT)
- Used for: drawing the pairing code under Settings, Use from your phone.
- The word "QR Code" is a registered trademark of DENSO WAVE INCORPORATED.

## Spawned, never bundled

These are the member's own installs. The plugin starts them as child
processes, unmodified, from PATH or a configured path, and ships no copy of
any of them.

- Claude Code (Anthropic), through the Agent SDK above.
- Codex CLI (OpenAI, Apache-2.0), through its own `codex app-server`
  JSON-RPC surface over stdio. No OpenAI package is bundled; the community
  `@agentclientprotocol/codex-acp` adapter is deliberately not used because it
  bundles `@openai/codex`.

Everything else in this plugin is written for it: no other runtime dependency
is bundled, and the plugin is an independent implementation from a behavioural
specification; no code is inherited from any other repository.

## Icons

Lucide icon names are resolved through Obsidian's own `setIcon` API at
runtime. No icon assets are bundled.

## Simple Icons (path data of eight app marks)

- Version: 16.39.0 (path data copied into `src/connectors/bundledLogos.ts`)
- License: CC0 1.0 Universal (https://github.com/simple-icons/simple-icons/blob/develop/LICENSE.md)
- Used for: the monochrome marks of Asana, Notion, Todoist, ClickUp, Google, GitHub, Linear and ElevenLabs on tool rows and in Connect an app. The marks remain the trademarks of their owners and are used only to name the app. The Slack and Granola marks in the same file are plain drawings of our own, not those companies' logos.
