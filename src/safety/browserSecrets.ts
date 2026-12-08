/* THE BOT STOPS BEFORE A SECRET (1.8.0-test.15, ICOR-35: "the bot stops before a secret shown on a page and hands
 * over"). Three layers, because no single one is enough:
 *
 *  1. The words: every chat that can drive a browser or the computer is told to stop at a password, key, token or
 *     recovery code, not read, copy or type it, and hand over to the person (SECRET_STOP_RULE).
 *  2. Before a call: a browser step that would read the value of a field marked as a password or a token (a script
 *     that reads `input[type=password]` or `.value` of a token field, the page's cookies or storage), or type into
 *     such a field, is refused with words the bot can act on (secretInputRefusal).
 *  3. After a call: what a browser tool sends back is searched for the values of fields marked as passwords or
 *     tokens and for keys in their well-known shapes, and each is replaced by a marker that tells the bot to stop
 *     (redactSecrets). Where the tool exposes text, that is; a screenshot is pixels and is not read here, so for a
 *     screenshot the words in (1) are the guard.
 *
 * Pure: no DOM, no network. The Claude chats run (2) and (3) as hooks on the Chrome tools; the Codex browser runs
 * them in the plugin's own endpoint in front of the browser server (src/browser/guardedBrowser.ts). */

import { hideKnown, showsKnown } from './knownSecrets';

/** What every chat with a browser or the computer is told. */
export const SECRET_STOP_RULE = [
  'Stop before a secret. When a page or an app shows or asks for a password, an API key, a token, a client secret, a recovery or backup code, or a one-time code:',
  '- stop there; do not read it out, copy it, screenshot it on purpose, type it, or put it in a note, a message or a tool call;',
  '- tell the person, in one or two lines, what is on the screen and where (which page, which field), and hand over: they copy it themselves;',
  '- when a connector needs that key, ask for it with add_connector, so the person pastes it into the secure box and you never see it; a key for your scripts, with add_key.',
  'A value shown as [secret hidden …] was hidden by ICOR Agents: treat it the same way and hand over. One shown as [secret hidden: $NAME] is a key you already have as that variable: use $NAME and never print it.',
].join('\n');

/** Whether any chat can reach a browser or the computer under these settings, so the stop rule travels with it. */
export function reachesOutside(s: { chromeInChats?: boolean; browserInCodex?: boolean; computerUse?: boolean }): boolean {
  return s.chromeInChats === true || s.browserInCodex === true || s.computerUse === true;
}

/** The marker a hidden value becomes. */
export const SECRET_MARK = '[secret hidden by ICOR Agents: stop here and hand over to the person]';
/** The mark before 1.8.0-test.37 (the plugin was ICOR Holista AI): a value that already carries it is hidden already. */
const SECRET_MARK_BEFORE_AGENTS = '[secret hidden by ICOR Holista AI: stop here and hand over to the person]';

/** A browser or computer tool, as the plugin's guards see it: Claude in Chrome, the Codex browser, computer use. */
export function isBrowserTool(name: string): boolean {
  return /^mcp__(claude-in-chrome|claude_in_chrome|browser|computer-use|computer_use)__/.test(name);
}

const SECRET_WORDS = String.raw`pass(?:word|wd|code|phrase)?|secret|token|api[\s_-]?key|access[\s_-]?key|private[\s_-]?key|client[\s_-]?secret|recovery[\s_-]?code|backup[\s_-]?code|one[\s_-]?time[\s_-]?code|otp|2fa|totp|pin`;
const SECRET_WORD_RE = new RegExp(String.raw`\b(?:${SECRET_WORDS})\b`, 'i');

/* A script that reads what a secret field holds, or where a site keeps sign-ins. */
const SCRIPT_READS = [
  /type\s*=\s*\\?["']?password/i,
  /input\s*\[\s*type\s*=\s*\\?["']?password/i,
  /autocomplete\s*=\s*\\?["']?(?:current-password|new-password|one-time-code)/i,
  new RegExp(String.raw`(?:${SECRET_WORDS})[^;\n]{0,80}\.(?:value|textContent|innerText)\b`, 'i'),
  new RegExp(String.raw`\.(?:value|textContent|innerText)\b[^;\n]{0,40}(?:${SECRET_WORDS})`, 'i'),
  /document\s*\.\s*cookie/i,
  /\b(?:localStorage|sessionStorage|indexedDB)\b/,
  /navigator\s*\.\s*clipboard\s*\.\s*read/i,
];

/* The input fields a tool names a script or a target in, across Claude in Chrome, Playwright MCP and computer use. */
const SCRIPT_FIELDS = ['text', 'code', 'function', 'script', 'expression', 'js'];
const TARGET_FIELDS = ['element', 'ref', 'selector', 'target', 'name', 'label', 'field', 'description'];
const TYPE_TOOLS = /(?:^|__)(?:form_input|browser_type|browser_fill_form|type_text|set_value|fill|type)$/;
const SCRIPT_TOOLS = /(?:^|__)(?:javascript_tool|browser_evaluate|browser_run_code|evaluate|run_code|js)$/;

function strings(input: Record<string, unknown>, keys: readonly string[]): string[] {
  const out: string[] = [];
  for (const k of keys) {
    const v = input[k];
    if (typeof v === 'string') out.push(v);
  }
  // Playwright's fill_form takes a list of fields, each with its own name.
  const fields = input.fields;
  if (Array.isArray(fields)) for (const f of fields) if (f && typeof f === 'object') for (const k of keys) {
    const v = (f as Record<string, unknown>)[k];
    if (typeof v === 'string') out.push(v);
  }
  return out;
}

/**
 * Why a browser step is refused before it runs, or null when it may run. Words for the bot, so it hands over
 * instead of trying another way round.
 */
export function secretInputRefusal(toolName: string, input: unknown): string | null {
  if (!isBrowserTool(toolName) || !input || typeof input !== 'object') return null;
  const rec = input as Record<string, unknown>;
  if (SCRIPT_TOOLS.test(toolName) || toolName.endsWith('__javascript_tool')) {
    const code = strings(rec, SCRIPT_FIELDS).join('\n');
    if (code && SCRIPT_READS.some((re) => re.test(code))) {
      return 'Stopped by ICOR Agents: this script would read a password or token field, or the page\'s cookies or storage. Do not read secrets. Tell the person what is on the page and hand over; they copy it themselves.';
    }
  }
  if (TYPE_TOOLS.test(toolName)) {
    const targets = strings(rec, TARGET_FIELDS).join(' ');
    if (targets && SECRET_WORD_RE.test(targets)) {
      return 'Stopped by ICOR Agents: this field is marked as a password or a secret. Do not type secrets. Hand over: the person types it themselves.';
    }
  }
  return null;
}

/* Keys in their well-known shapes. Each is long enough that ordinary words never match. */
const KEY_SHAPES: readonly RegExp[] = [
  /\blin_(?:api|oauth)_[A-Za-z0-9]{20,}\b/g,
  /\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\b(?:pk|rk|sk|whsec)_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/g,
];

/* A field marked as a secret, and what it holds, in the shapes browser tools send:
   Playwright's snapshot `- textbox "Password" [ref=e12]: hunter2`, Claude in Chrome's read_page
   `textbox "API key" value="…"`, HTML `type="password" … value="…"`, and plain `Client secret: …` lines. */
const LABELLED: readonly RegExp[] = [
  new RegExp(String.raw`((?:textbox|input|field|searchbox)\s+"[^"\n]*(?:${SECRET_WORDS})[^"\n]*"[^:\n]*?:\s*)([^\s\n][^\n]*)`, 'gi'),
  new RegExp(String.raw`((?:textbox|input|field)\s+"[^"\n]*(?:${SECRET_WORDS})[^"\n]*"[^\n]*?\bvalue\s*=\s*")([^"\n]+)(")`, 'gi'),
  /(type\s*=\s*["']?password["']?[^>\n]*?\bvalue\s*=\s*["'])([^"'\n]+)(["'])/gi,
  /(\bvalue\s*=\s*["'])([^"'\n]+)(["'][^>\n]*?type\s*=\s*["']?password)/gi,
  new RegExp(String.raw`(^|\n)(\s*(?:[-*]\s*)?(?:your\s+)?(?:${SECRET_WORDS})\s*[:=]\s*)([^\s\n]{8,})`, 'gi'),
];

/** The text with every secret it shows replaced by the marker, and how many were hidden. */
export function redactSecrets(text: string): { text: string; hidden: number } {
  let hidden = 0;
  // The person's own keys by value first (1.8.0-test.34, ICOR-81).
  let out = text;
  if (showsKnown(out)) {
    hidden += 1;
    out = hideKnown(out);
  }
  out = out.replace(LABELLED[0]!, (_m, head: string, value: string) => {
    if (value.startsWith(SECRET_MARK) || value.startsWith(SECRET_MARK_BEFORE_AGENTS)) return `${head}${value}`;
    hidden += 1;
    return `${head}${SECRET_MARK}`;
  });
  out = out.replace(LABELLED[1]!, (_m, head: string, _v: string, tail: string) => { hidden += 1; return `${head}${SECRET_MARK}${tail}`; });
  out = out.replace(LABELLED[2]!, (_m, head: string, _v: string, tail: string) => { hidden += 1; return `${head}${SECRET_MARK}${tail}`; });
  out = out.replace(LABELLED[3]!, (_m, head: string, _v: string, tail: string) => { hidden += 1; return `${head}${SECRET_MARK}${tail}`; });
  out = out.replace(LABELLED[4]!, (_m, start: string, head: string, value: string) => {
    if (value.startsWith('[secret')) return `${start}${head}${value}`;
    hidden += 1;
    return `${start}${head}${SECRET_MARK}`;
  });
  for (const re of KEY_SHAPES) out = out.replace(re, () => { hidden += 1; return SECRET_MARK; });
  return { text: out, hidden };
}

/**
 * An MCP tool result with its text redacted: `{content: [{type: 'text', text}]}` and any `structuredContent`.
 * Images pass as they are (pixels are not read here). Returns the result untouched when nothing was hidden.
 */
export function redactToolResult<T>(result: T): { result: T; hidden: number } {
  if (!result || typeof result !== 'object') return { result, hidden: 0 };
  let hidden = 0;
  const r = result as Record<string, unknown>;
  const next: Record<string, unknown> = { ...r };
  if (Array.isArray(r.content)) {
    next.content = (r.content as unknown[]).map((item: unknown): unknown => {
      if (item && typeof item === 'object' && (item as { type?: unknown }).type === 'text' && typeof (item as { text?: unknown }).text === 'string') {
        const red = redactSecrets((item as { text: string }).text);
        hidden += red.hidden;
        return red.hidden ? { ...item, text: red.text } : item;
      }
      return item;
    });
  }
  if (r.structuredContent !== undefined) {
    const raw = JSON.stringify(r.structuredContent);
    const red = redactSecrets(raw);
    if (red.hidden) {
      hidden += red.hidden;
      try {
        next.structuredContent = JSON.parse(red.text);
      } catch {
        delete next.structuredContent;
      }
    }
  }
  return hidden ? { result: next as T, hidden } : { result, hidden: 0 };
}

/** The Claude CLI hands a tool's output to the PostToolUse hook as the MCP result, its content list, or a string. */
export function redactAnyOutput(output: unknown): { output: unknown; hidden: number } {
  if (typeof output === 'string') {
    const red = redactSecrets(output);
    return { output: red.text, hidden: red.hidden };
  }
  if (Array.isArray(output)) {
    const wrapped = redactToolResult({ content: output });
    return { output: (wrapped.result as { content: unknown }).content, hidden: wrapped.hidden };
  }
  const red = redactToolResult(output);
  return { output: red.result, hidden: red.hidden };
}
