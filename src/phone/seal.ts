/* Sealing for the phone window: AES-GCM with a 256-bit key per paired phone,
 * through WebCrypto, which both Obsidian on the computer (Electron) and
 * Obsidian on the phone (the system web view) carry. The key never travels
 * on the wire: it went from the computer's screen to the phone in the QR
 * code, once. A fresh 96-bit nonce per message. */

import { fromB64u, toB64u, type Envelope } from './protocol';

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('This device has no WebCrypto, so the phone window cannot be sealed.');
  return s;
}

/** A new random key, base64url: what a pairing code carries. */
export function newKey(): string {
  return toB64u(globalThis.crypto.getRandomValues(new Uint8Array(32)));
}

/** A random id, base64url: for devices, requests and the computer itself. */
export function newId(bytes = 12): string {
  return toB64u(globalThis.crypto.getRandomValues(new Uint8Array(bytes)));
}

const keyCache = new Map<string, Promise<CryptoKey>>();

function importKey(key: string): Promise<CryptoKey> {
  let k = keyCache.get(key);
  if (!k) {
    k = subtle().importKey('raw', fromB64u(key), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    keyCache.set(key, k);
  }
  return k;
}

/** Forget a key, after its device was revoked. */
export function forgetKey(key: string): void {
  keyCache.delete(key);
}

/** Seal any JSON value under a device's key. */
export async function seal(key: string, value: unknown, deviceId?: string): Promise<Envelope> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(value));
  const sealed = await subtle().encrypt({ name: 'AES-GCM', iv }, await importKey(key), plain);
  const env: Envelope = { iv: toB64u(iv), c: toB64u(new Uint8Array(sealed)) };
  if (deviceId) env.d = deviceId;
  return env;
}

/** Open a sealed value. Throws when the key is wrong or anything was changed on the way. */
export async function unseal<T = unknown>(key: string, env: Envelope): Promise<T> {
  const plain = await subtle().decrypt(
    { name: 'AES-GCM', iv: fromB64u(env.iv) },
    await importKey(key),
    fromB64u(env.c),
  );
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}
