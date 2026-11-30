/* A bot's journal and its skills (0.29.0). Every example name is invented. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  journalPath, journalNoteHead, worthReflecting, reflectionPrompt, parseReflection, renderJournalEntries, journalHeadings,
  transcriptText, assignedSkills, botInstructions,
} from './build/pure.mjs';

const quill = { name: 'Quill', description: 'Writes drafts', role: 'Help me write clear posts.' };
const talk = [
  { role: 'user', text: 'Can you help me turn my notes on the garden project into a short post for the newsletter this week?' },
  { role: 'assistant', text: 'Yes. Here is a first draft built from [[Garden plan]].' },
];

test('a bot keeps one journal note a day beside its note', () => {
  assert.equal(journalPath('09 AI/Bots/Quill', 'Quill', '2026-03-05'), '09 AI/Bots/Quill/Journal/2026-03-05 Quill journal.md');
  assert.equal(journalNoteHead('[[Quill]]', '2026-03-05'), '---\ntype: bot-journal\ndate: 2026-03-05\nbot: "[[Quill]]"\ncreated: 2026-03-05\n---\n');
});

test('only a conversation with something of the person in it is looked back on', () => {
  assert.ok(worthReflecting(talk));
  assert.ok(!worthReflecting([{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Hello!' }]));
  assert.ok(!worthReflecting([talk[0]]));
});

test('the look back asks for insights from its field, not a summary, and shows its recent journal', () => {
  const { system, prompt } = reflectionPrompt(quill, talk, '## 09:00 · Short posts land better');
  assert.match(system, /You are Quill, Writes drafts/);
  assert.match(system, /Not a summary/);
  assert.match(system, /NOTHING/);
  assert.match(prompt, /Short posts land better/);
  assert.match(prompt, /garden project/);
  assert.ok(transcriptText(talk, 'Quill', 'The person', 40).startsWith('…'));
});

test('its answer becomes entries; NOTHING is none', () => {
  assert.deepEqual(parseReflection('NOTHING'), []);
  assert.deepEqual(parseReflection('Nothing.'), []);
  const entries = parseReflection('### Posts from notes\nThe person drafts from [[Garden plan]] each week.\n\n### A rhythm\nFriday seems to be the day.\n\n### Three\na\n\n### Four\nb');
  assert.equal(entries.length, 3);
  assert.equal(entries[0].title, 'Posts from notes');
  const at = new Date(2026, 2, 5, 9, 7).getTime();
  const md = renderJournalEntries(entries.slice(0, 1), at, '2026-03-05 Quill conversation');
  assert.equal(md, '## 09:07 · Posts from notes\n\nThe person drafts from [[Garden plan]] each week.\n\n*From [[2026-03-05 Quill conversation]]*\n');
  assert.deepEqual(journalHeadings(md + '\n' + md.replace('09:07', '10:15'), '2026-03-05').map((h) => h.time), ['10:15', '09:07']);
});

test('a bot carries its assigned skills in full; names, links and folders all match', () => {
  const skills = [
    { name: 'capture', path: '09 AI/Skills/capture/SKILL.md' },
    { name: 'weekly-review', path: '09 AI/Skills/weekly-review/SKILL.md' },
  ];
  assert.deepEqual(assignedSkills(['[[capture]]', 'Weekly-Review', 'missing'], skills).map((s) => s.name), ['capture', 'weekly-review']);
  const bot = { id: 'Quill', name: 'Quill', description: 'Writes drafts', role: '', file: 'Q.md', memoryFile: 'Q memory.md', folder: 'Q', skills: [], models: {}, lead: false };
  const text = botInstructions({ bot, memory: '', recent: '', others: [], conversations: 'C', skills: [{ name: 'capture', path: skills[0].path, text: 'Decide where a thing goes.' }] });
  assert.match(text, /Your skills, your field of work, loaded in full/);
  assert.match(text, /### capture \(09 AI\/Skills\/capture\/SKILL.md\)\n\nDecide where a thing goes\./);
  assert.doesNotMatch(botInstructions({ bot, memory: '', recent: '', others: [], conversations: 'C' }), /Your skills/);
});

test('the Claude runtime the chats use can look back for a journal (the lazy wrapper passes it on)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/provider/registry.ts', import.meta.url), 'utf8');
  const lazy = src.slice(src.indexOf('const claudeProviderLazy'), src.indexOf('const codexProviderLazy'));
  assert.match(lazy, /reflect\(config, system, prompt\)/);
});

test('the lead is told to ask the other bots in their own chats with ask_bot', () => {
  const lead = { id: 'Ada', name: 'Ada', description: 'Runs the day', role: 'Plan my day.', file: 'A.md', memoryFile: 'A memory.md', folder: 'A', skills: [], models: {}, lead: true, hidden: false };
  const quill = { ...lead, id: 'Quill', name: 'Quill', description: 'Writes drafts', file: 'Q.md', lead: false };
  const text = botInstructions({ bot: lead, memory: '', recent: '', others: [quill], conversations: 'C' });
  assert.match(text, /ask_bot/);
  assert.match(text, /\[\[Quill\]\], Q\.md: Writes drafts/);
  assert.doesNotMatch(botInstructions({ bot: quill, memory: '', recent: '', others: [lead], conversations: 'C' }), /ask_bot/);
});
