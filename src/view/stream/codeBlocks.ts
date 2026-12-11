/* Code blocks in the chat (2.2.2): what kind a block is and the wrap it starts with. The pure half, tested without a window. */

export const CODE_WRAP_KEY = 'icor-chat-code-wrap';
export type CodeKind = 'prose' | 'code';

/** Whether a block reads as prose: no language, a text-like one, or lines that are mostly words. */
export function isProseBlock(language: string | null, text: string): boolean {
  const lang = (language ?? '').toLowerCase();
  if (!lang || ['text', 'txt', 'plain', 'plaintext', 'md', 'markdown', 'email', 'mail'].includes(lang)) {
    if (lang) return true;
  } else return false;
  const lines = text.split('\n').filter((l) => l.trim());
  if (!lines.length) return true;
  const chars = text.replace(/\s/g, '');
  const code = (chars.match(/[{}();=<>[\]$&|\\`]/g) ?? []).length;
  return chars.length > 0 && code / chars.length < 0.04;
}

/** The wrap a kind of block starts with: what the person chose last on this computer, else prose wraps and code not. */
export function codeWrapFor(kind: CodeKind, stored: string | null): boolean {
  try {
    const prefs = stored ? (JSON.parse(stored) as Partial<Record<CodeKind, boolean>>) : {};
    if (typeof prefs[kind] === 'boolean') return prefs[kind];
  } catch {
    // An unreadable preference is the default.
  }
  return kind === 'prose';
}

