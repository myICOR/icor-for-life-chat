/* Connector logos on disk: fetched once from the service's own address and
 * kept as data URLs in connector-logos.json (see logos.ts for which address). */

import { requestUrl } from 'obsidian';
import type { App } from 'obsidian';

const WEEK = 7 * 24 * 3600 * 1000;

export class LogoCache {
  private cache: Record<string, { src: string; at: number }> = {};
  private loaded = false;
  private pending = new Map<string, Promise<string | null>>();

  constructor(private readonly app: App, private readonly path: string) {}

  private async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (await this.app.vault.adapter.exists(this.path)) this.cache = JSON.parse(await this.app.vault.adapter.read(this.path)) as typeof this.cache;
    } catch {
      this.cache = {};
    }
  }

  /** The logo as a data URL, or null (none found; asked again after a week). */
  async logo(domain: string | null): Promise<string | null> {
    if (!domain) return null;
    await this.load();
    const hit = this.cache[domain];
    if (hit && (hit.src || Date.now() - hit.at < WEEK)) return hit.src || null;
    const running = this.pending.get(domain);
    if (running) return running;
    const job = this.fetch(domain).then(async (src) => {
      this.cache[domain] = { src: src ?? '', at: Date.now() };
      try {
        await this.app.vault.adapter.write(this.path, JSON.stringify(this.cache));
      } catch {
        // Kept for this run.
      }
      this.pending.delete(domain);
      return src;
    });
    this.pending.set(domain, job);
    return job;
  }

  private async fetch(domain: string): Promise<string | null> {
    const tries = [`https://${domain}/apple-touch-icon.png`, `https://${domain}/favicon.ico`, `https://${domain}/favicon.png`];
    let looked = false;
    for (let i = 0; i < tries.length; i++) {
      const url = tries[i]!;
      // Not at the usual places: the icon the service's own home page names, once.
      if (i === tries.length - 1 && !looked) {
        looked = true;
        tries.push(...(await this.iconsOnHomePage(domain)));
      }
      try {
        const res = await requestUrl({ url, method: 'GET', throw: false });
        const type = (res.headers['content-type'] ?? res.headers['Content-Type'] ?? '').split(';')[0]!.trim();
        if (res.status !== 200 || !/^image\//.test(type) || res.arrayBuffer.byteLength < 100 || res.arrayBuffer.byteLength > 400_000) continue;
        const bytes = new Uint8Array(res.arrayBuffer);
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
        return `data:${type};base64,${btoa(bin)}`;
      } catch {
        // Try the next place.
      }
    }
    return null;
  }

  /** The icons a home page links to (apple-touch-icon first), as absolute https addresses on the same site. */
  private async iconsOnHomePage(domain: string): Promise<string[]> {
    try {
      const res = await requestUrl({ url: `https://${domain}/`, method: 'GET', throw: false });
      if (res.status !== 200) return [];
      const html = res.text.slice(0, 200_000);
      const out: string[] = [];
      for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
        const tag = m[0];
        if (!/rel=["'][^"']*\bicon\b/i.test(tag)) continue;
        const href = /href=["']([^"']+)["']/i.exec(tag)?.[1];
        if (!href || href.startsWith('data:')) continue;
        try {
          const abs = new URL(href, `https://${domain}/`);
          if (abs.protocol === 'https:') out.push(abs.href);
        } catch {
          // Not an address.
        }
      }
      return out.sort((a, b) => Number(/apple-touch/i.test(b)) - Number(/apple-touch/i.test(a))).slice(0, 4);
    } catch {
      return [];
    }
  }
}

