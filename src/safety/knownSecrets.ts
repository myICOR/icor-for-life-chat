/* THE PERSON'S OWN KEYS, HIDDEN BY VALUE (1.8.0-test.34, ICOR-81).
 *
 * The other two maskers find a secret by its shape (sk-…, Bearer …, KEY=…) or by the field it sits in. An API key the
 * person keeps in Holista AI (Settings → Keys) has no shape to go by: a Higgsfield key is a plain run of letters. So the
 * plugin keeps the values it handed to bots, in memory only, and hides each one wherever it appears: in a tool's output
 * before the model reads it (Claude Code), in every event the chat draws, in what the phone mirror gets, in the
 * conversation notes, the archive and the logs.
 *
 * The marker names the variable, never the value: "[secret hidden: $HIGGSFIELD_API_KEY]", so the bot knows which key it
 * was and that it is already in its environment.
 *
 * Pure and module-wide on purpose: maskSecrets (the archive, the notes) and redactSecrets (the browser guard) call
 * hideKnown first, so every place that already masks by shape masks the person's keys too without a second call. */

/** The shortest value hidden by value: anything shorter would hide ordinary words. Keys are refused below it. */
export const KNOWN_SECRET_MIN = 8;

interface Known { value: string; label: string }

let known: Known[] = [];

/** The marker a hidden key becomes. */
export function hiddenMark(label: string): string {
  return `[secret hidden: ${label}]`;
}

/**
 * The values to hide from now on, each with what the marker calls it ("$HIGGSFIELD_API_KEY"). Replaces the list: the
 * key store calls it on every load and change. Longest first, so a key that contains another is hidden whole.
 */
export function setKnownSecrets(list: ReadonlyArray<{ value: string; label: string }>): void {
  const seen = new Set<string>();
  const now = list
    .map((k) => ({ value: (k.value ?? '').trim(), label: k.label }))
    .filter((k) => k.value.length >= KNOWN_SECRET_MIN && !seen.has(k.value) && (seen.add(k.value), true));
  /* A VALUE ONCE KEPT STAYS HIDDEN UNTIL OBSIDIAN RESTARTS (security review, 1.8.0-test.34): a key removed or replaced
     may still be in a running process, a scroll-back or a file a script wrote, so its old value keeps its marker. */
  for (const k of known) {
    if (!seen.has(k.value)) {
      seen.add(k.value);
      retired.set(k.value, k.label);
    }
  }
  for (const [value, label] of retired) if (!now.some((k) => k.value === value)) now.push({ value, label });
  known = now.sort((a, b) => b.value.length - a.value.length);
}

/** Values no longer kept, still hidden until restart (in memory only). */
const retired = new Map<string, string>();

/** For tests: forget everything, also the retired values (a restart). */
export function resetKnownSecrets(): void {
  known = [];
  retired.clear();
}

/** The longest value hidden now (0: none): a streamed text holds back one less than this. */
export function longestKnownSecret(): number {
  return known.length ? known[0]!.value.length : 0;
}

/* STREAMED TEXT (security review, 1.8.0-test.34). An answer arrives in pieces; a key split over two or more pieces is
 * in none of them whole, so each piece alone would pass. The masker keeps each block's not-yet-shown tail and holds back
 * as many characters as the longest key less one, never cutting through a key: what it lets out has every key hidden,
 * and the rest follows with the next piece, or when the block ends (flush). */
export class StreamMasker {
  private readonly pending = new Map<string, string>();

  /** The part of `text` (the next piece of block `id`) that is safe to show now, keys hidden. */
  push(id: string, text: string): string {
    const buf = (this.pending.get(id) ?? '') + text;
    const longest = longestKnownSecret();
    if (!longest) {
      this.pending.delete(id);
      return buf;
    }
    let cut = Math.max(0, buf.length - (longest - 1));
    // Never cut through a whole key: move the cut to its start, and again if that lands inside another.
    for (let moved = true; moved; ) {
      moved = false;
      for (const k of known) {
        for (let at = buf.indexOf(k.value); at >= 0; at = buf.indexOf(k.value, at + 1)) {
          if (at < cut && cut < at + k.value.length) {
            cut = at;
            moved = true;
          }
        }
      }
    }
    this.pending.set(id, buf.slice(cut));
    return hideKnown(buf.slice(0, cut));
  }

  /** What is still held for block `id`, keys hidden; the block is done. */
  flush(id: string): string {
    const rest = this.pending.get(id) ?? '';
    this.pending.delete(id);
    return hideKnown(rest);
  }

  /** Every block still held, keys hidden (a turn ended, stopped or failed). */
  flushAll(): Array<{ id: string; text: string }> {
    const out = [...this.pending.entries()].map(([id, rest]) => ({ id, text: hideKnown(rest) }));
    this.pending.clear();
    return out;
  }
}

/** How many values are hidden now (0: every call below returns what it was given). */
export function knownSecretCount(): number {
  return known.length;
}

/** The text with every known key replaced by its marker. */
export function hideKnown(text: string): string {
  if (!known.length || !text || typeof text !== 'string') return text;
  let out = text;
  for (const k of known) if (out.includes(k.value)) out = out.split(k.value).join(hiddenMark(k.label));
  return out;
}

/** Whether a text shows a known key. */
export function showsKnown(text: string): boolean {
  if (!known.length || typeof text !== 'string') return false;
  return known.some((k) => text.includes(k.value));
}

/**
 * Every string inside a JSON-able value with the known keys hidden. Returns the very same value when nothing was
 * hidden (cheap on the hot path: one walk, no copies), a copy otherwise.
 */
export function hideKnownDeep<T>(value: T): T {
  if (!known.length) return value;
  return walk(value, 0) as T;
}

function walk(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return hideKnown(value);
  if (depth > 40 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    let changed = false;
    const out = value.map((v) => {
      const next = walk(v, depth + 1);
      if (next !== v) changed = true;
      return next;
    });
    return changed ? out : value;
  }
  // Only plain records are copied; anything else (a Map, an element, a function's result) passes as it is.
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) return value;
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const next = walk(v, depth + 1);
    if (next !== v) changed = true;
    out[k] = next;
  }
  return changed ? out : value;
}
