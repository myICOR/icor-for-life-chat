/* THE DIRECTORY'S SCANNER, IN-REPO.
 *
 * The community directory ran obsidianmd/no-unsupported-api and
 * no-static-styles-assignment against this plugin and FAILED the listing, in
 * public, on findings nothing in this repo had ever checked. The rules are
 * published as eslint-plugin-obsidianmd, so the scan now runs here: `npm run
 * lint` is the same instrument the directory uses, and a finding fails the
 * gate before it fails the listing.
 *
 * The scanner reads styles.css too (the static-styles and all-property
 * rules), so the css file is in scope on purpose. */
import { defineConfig } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';
import css from '@eslint/css';

export default defineConfig([
  /* The recommended set ships without a `files` scope, so unscoped it applies
     JS core rules to the stylesheet too and crashes on a CSS SourceCode. Every
     entry is pinned to the script surface; the stylesheet gets its own
     language block below. */
  ...obsidianmd.configs.recommended.map((c) => ({
    files: ['**/*.ts', '**/*.mjs'],
    ...c,
  })),
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['eslint.config.*'],
        },
      },
    },
    plugins: { obsidianmd },
    rules: {
      /* Sentence case with the plugin's own vocabulary options, instead of
         scattering disables: these are product names and an env var, not
         capitalisation mistakes. */
      'obsidianmd/ui/sentence-case': ['warn', {
        /* 'Anthropic' / 'OpenRouter' added 2026-09-06 (mobile hardening,
           own-key engine): the two model-API providers named in the
           own-key engine's settings and status lines, proper nouns the same
           way the runtimes above them are. 'Remote Control' is Claude Code's
           own feature name (0.12.0). */
        brands: ['Claude Code', 'ICOR', 'Obsidian', 'AI Sessions', 'Bypass', 'Remote Control', 'Anthropic', 'OpenRouter'],
        /* 'API' added the same day: "API key" is the own-key engine's own
           vocabulary throughout Settings and the chat header. */
        acronyms: ['PATH', 'AI', 'CLI', 'API'],
      }],
    },
  },
  /* THE THIRD FILE-SCOPED EXEMPTION LEFT WITH 2.0.2. It let ten files reach Node's modules with a plain `require()`
     inside a desktop-only function, so `main.js` still loaded on Obsidian mobile, which has no Node. Those modules now
     load once, from `onload()`, in src/desktop/node.ts: a dynamic `import()` behind `Platform.isDesktop`, which both
     the directory's no-nodejs-modules and no-require-imports accept (esbuild.config.mjs turns it into a `require()`
     inside that function). The Claude Code and Codex runtimes load the same way (provider/registry.ts
     `loadRuntimes()`). `test/mobile-load.test.mjs` still measures the built bundle. */
  {
    /* THE SECOND FILE-SCOPED EXEMPTION, with its reason.
       The own-key engine's mobile transport (`chat-mobile-engine-spec-v1.md`
       section 5) needs `fetch` for ONE thing `requestUrl` cannot do: read a
       STREAMING response body. `requestUrl`'s own type in obsidian.d.ts
       resolves once with the full body - there is no streaming variant, so
       there is no `requestUrl` call this could be instead. `requestFull` in
       the same file, the "test key" call in testKey.ts, and every fallback
       path still call `requestUrl`; only the one function that streams
       reaches for `fetch`. Inline disables are (rightly) forbidden by the
       recommended config, so the exemption lives here, file-scoped. Dated
       2026-09-06. */
    files: ['src/engine/transport.ts'],
    rules: {
      'no-restricted-globals': 'off',
    },
  },
  {
    /* THE FIRST FILE-SCOPED EXEMPTION, with its reason.
       The settings tab now implements the 1.13 declarative API, which is what
       the directory review asked for and what Obsidian 1.13 renders and
       indexes for settings search. `display()` is kept ON PURPOSE as the
       fallback for Obsidian < 1.13 - the floor is 1.7.2 - which is exactly the
       case its deprecation notice carves out, and it is never reached on 1.13
       once definitions are returned. Inline disables are (rightly) forbidden
       by the recommended config, so the exemption lives here, scoped. Dated
       2026-08-30, narrowed 2026-09-01; when the floor moves past 1.13.0,
       display() and this block both go. */
    files: ['src/settings/SettingsTab.ts'],
    rules: {
      '@typescript-eslint/no-deprecated': 'off',
    },
  },
  {
    /* The stylesheet, under the same instrument. The directory's CSS findings
       ("unexpected property all", "avoid !important") are @eslint/css rules,
       which the obsidianmd plugin does not carry, so the css language plugin
       is wired directly. */
    files: ['styles.css'],
    plugins: { css },
    language: 'css/css',
    rules: {
      ...css.configs.recommended.rules,
      /* Both offs are checker limitations, not exemptions from the outcome:
         every font stack and colour routes through --aic-* tokens that this
         rule cannot resolve across selectors (136 false "unknown variable"
         findings), and every token's resolved value - fallback chains and
         generic font tails included - is measured as computed pixels by the
         four-room gate in test/computed-style.test.mjs, which is a stronger
         check than the static one being switched off. */
      'css/no-invalid-properties': 'off',
      'css/font-family-fallbacks': 'off',
    },
  },
  {
    ignores: ['main.js', 'node_modules/**', 'test/**', 'tools/**'],
  },
]);
