/* The members' comparison table, generated from the plugin's own capability table (src/provider/capabilities.ts):
 *   node test/build.mjs && node tools/provider-features.mjs <out.md> */
import { writeFileSync } from 'node:fs';
const { featureTable } = await import('../test/build/pure.mjs');
const out = process.argv[2];
const text = `Which AI apps ICOR Agents connects to, and what each can do in it. Generated from the plugin's capability table (\`src/provider/capabilities.ts\`), the same table the interface reads to grey out what an app cannot do; edit it there, never here.\n\nEach cell: yes, partly or no, a few words, and for a gap where it is: (the app) the app's own engine lacks it, (not built) the plugin has not built it yet, (untested) built, not yet tested.\n\n${featureTable()}\n`;
writeFileSync(out, text);
console.log('OK', out);
