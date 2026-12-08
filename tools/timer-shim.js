/* Obsidian runs plugins in a browser window, where setTimeout and setInterval
 * return a number. The Agent SDK is written for Node and calls `.unref()` on
 * the handle when it closes a running Claude Code process; on a number that
 * throws, the close stops halfway and the process is never killed. Inside this
 * bundle, bare setTimeout/setInterval return a small handle with Node's
 * ref/unref/hasRef (no-ops here) that still turns into the browser's number,
 * so window.clearTimeout(handle) and clearTimeout(handle) both work. */
class __IcorTimer {
  constructor(id) { this.id = id; }
  ref() { return this; }
  unref() { return this; }
  hasRef() { return false; }
  [Symbol.toPrimitive]() { return this.id; }
}
const __icorWrapTimer = (make) => (...args) => {
  const id = make(...args);
  return typeof id === "number" ? new __IcorTimer(id) : id;
};
const __icorUnwrapTimer = (clear) => (handle) =>
  clear(handle instanceof __IcorTimer ? handle.id : handle);
const setTimeout = __icorWrapTimer(globalThis.setTimeout.bind(globalThis));
const setInterval = __icorWrapTimer(globalThis.setInterval.bind(globalThis));
const clearTimeout = __icorUnwrapTimer(globalThis.clearTimeout.bind(globalThis));
const clearInterval = __icorUnwrapTimer(globalThis.clearInterval.bind(globalThis));
