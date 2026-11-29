/* The bots as files: BOT.md read and written, the Bots tab's groups and
 * order, the words a bot adds to a session, its conversation notes and its
 * face. Every example name here is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  botsRootFor, splitFrontmatter, replaceBody, botFrom, botFolderName, newBotFile, groupBots, sectionOrder,
  reorder, reorderSections, suggestFace, linkPath,
  botInstructions, leadAgents, agentKey, firstMessagePreamble,
  conversationNotePath, conversationNoteHead, renderTurns, byDay, lastLine, dayOf,
  figureGeometry, FIGURE_SHAPES, archiveRoot, DEFAULT_SETTINGS, aiFolder,
} from './build/pure.mjs';

const bot = (id, fm = {}, body = '') => botFrom(id, `09 AI/Bots/${id}`, fm, body);

test('the bots live in the NN AI folder, else in AI/Bots', () => {
  assert.equal(botsRootFor(['00 Daily Notes', '09 AI', '11 Databases']), '09 AI/Bots');
  assert.equal(botsRootFor(['Notes', 'Projects']), 'AI/Bots');
});

test('a BOT.md is read: name, line, models, face, place; a plain subagent file counts too', () => {
  const b = bot('Quill', { name: 'Quill', description: 'Writes drafts', models: { claude: 'sonnet', codex: 'gpt-x' }, face: 'nib', section: 'Work', pinned: true, order: 20, avatar: '[[10 Files/Images/quill.png]]' }, '\nThe role.\n');
  assert.equal(b.name, 'Quill');
  assert.equal(b.description, 'Writes drafts');
  assert.deepEqual(b.models, { claude: 'sonnet', codex: 'gpt-x' });
  assert.equal(b.face, 'nib');
  assert.equal(b.section, 'Work');
  assert.equal(b.pinned, true);
  assert.equal(b.order, 20);
  assert.equal(b.avatar, '10 Files/Images/quill.png');
  assert.equal(b.role, 'The role.');
  const plain = bot('reviewer', { name: 'reviewer', description: 'Reviews', model: 'haiku', tools: 'Read, Grep' });
  assert.equal(plain.models.claude, 'haiku');
  assert.deepEqual(plain.tools, ['Read', 'Grep']);
  assert.equal(bot('Nameless', null).name, 'Nameless');
});

test('the role is the body: replacing it keeps the frontmatter', () => {
  const text = '---\nname: "Ada"\nlead: true\n---\nOld role.\n';
  assert.deepEqual(splitFrontmatter(text), { yaml: 'name: "Ada"\nlead: true', body: 'Old role.\n' });
  assert.equal(replaceBody(text, 'New role.'), '---\nname: "Ada"\nlead: true\n---\nNew role.\n');
  assert.equal(replaceBody('No frontmatter', 'Body'), 'Body\n');
});

test('a new bot gets a folder name that is free and safe', () => {
  assert.equal(botFolderName('Ada', ['Quill']), 'Ada');
  assert.equal(botFolderName('Ada', ['ada']), 'Ada 2');
  assert.equal(botFolderName('a/b:c', []), 'a b c');
  const file = newBotFile({ name: 'Ada', description: 'Runs the day', face: 'crown', lead: true, section: null });
  assert.match(file, /^---\nname: "Ada"\ndescription: "Runs the day"\nface: crown\npinned: false\nlead: true\n---\n/);
});

test('the Bots tab: the lead on top, then pinned, the sections in their saved order, no section; hidden apart', () => {
  const bots = [
    bot('Ada', { lead: true }),
    bot('Quill', { section: 'Work', order: 20 }),
    bot('Pebble', { section: 'Work', order: 10 }),
    bot('Juniper', { section: 'Home' }),
    bot('Moss', { pinned: true }),
    bot('Fern'),
    bot('Ghost', { hidden: true }),
  ];
  const g = groupBots(bots, ['Home', 'Work']);
  assert.equal(g.lead.id, 'Ada');
  assert.deepEqual(g.pinned.map((b) => b.id), ['Moss']);
  assert.deepEqual(g.sections.map((s) => [s.name, s.bots.map((b) => b.id)]), [['Home', ['Juniper']], ['Work', ['Pebble', 'Quill']]]);
  assert.deepEqual(g.none.map((b) => b.id), ['Fern']);
  assert.deepEqual(g.hidden.map((b) => b.id), ['Ghost']);
  assert.deepEqual(sectionOrder(bots, []), ['Home', 'Work']);
  assert.deepEqual(sectionOrder(bots, ['Work']), ['Work', 'Home']);
});

test('a drag gives new orders spaced by ten; a dropped heading moves the section', () => {
  assert.deepEqual([...reorder(['a', 'b', 'c'], 'c', 'a')], [['c', 10], ['a', 20], ['b', 30]]);
  assert.deepEqual([...reorder(['a', 'b'], 'x', null)], [['a', 10], ['b', 20], ['x', 30]]);
  assert.deepEqual(reorderSections(['Home', 'Work', 'Play'], 'Play', 'Home'), ['Play', 'Home', 'Work']);
});

test('a face is suggested from the role, and every suggestion is a real shape', () => {
  assert.equal(suggestFace('Researcher: finds sources'), 'magnifier');
  assert.equal(suggestFace('Tax and accounting'), 'piggy');
  assert.equal(suggestFace('Electrician'), 'bolt');
  assert.equal(suggestFace('Nothing to go on'), null);
  for (const text of ['lead', 'research', 'tax', 'electric', 'social', 'inbox', 'write', 'review', 'code', 'health', 'coach', 'calendar', 'course', 'support', 'home', 'security', 'video', 'idea', 'report', 'travel']) {
    assert.ok(FIGURE_SHAPES.includes(suggestFace(text)), text);
  }
  assert.equal(linkPath('![[a.png|40]]'), 'a.png');
});

test('a bot adds its role and memory; the lead also gets every other bot as a helper', () => {
  const lead = bot('Ada', { name: 'Ada', description: 'Runs the day', lead: true }, 'Plan my day.');
  const quill = bot('Quill', { name: 'Quill', description: 'Writes drafts', models: { claude: 'sonnet' } }, 'Write drafts.');
  const text = botInstructions({ bot: lead, memory: 'Likes short answers.', recent: '', others: [quill] });
  assert.match(text, /You are Ada/);
  assert.match(text, /Plan my day\./);
  assert.match(text, /Likes short answers\./);
  assert.match(text, /You are the lead/);
  assert.match(text, /- Quill \(09 AI\/Bots\/Quill\/BOT\.md\): Writes drafts/);
  const fresh = botInstructions({ bot: quill, memory: '', recent: 'You: hello', others: [] });
  assert.match(fresh, /could not be resumed/);
  assert.doesNotMatch(fresh, /You are the lead/);
  const empty = botInstructions({ bot: bot('New', { name: 'New' }), memory: '', recent: '', others: [] });
  assert.match(empty, /Your role is not written yet\. Start by interviewing/);
  const agents = leadAgents(lead, [lead, quill, bot('Ghost', { hidden: true })]);
  assert.deepEqual(Object.keys(agents), ['quill']);
  assert.equal(agents.quill.model, 'sonnet');
  assert.equal(agentKey('Écho Bot!'), 'echo-bot');
  assert.match(firstMessagePreamble('rules', 'hi'), /^<bot-instructions>\nrules\n<\/bot-instructions>\n\nhi$/);
});

test('a conversation note per day, named so [[YYYY-MM-DD]] still reaches the daily note', () => {
  const b = bot('Quill', { name: 'Quill' });
  assert.equal(conversationNotePath(b, '2026-03-05'), '09 AI/Bots/Quill/Conversation/2026/03/2026-03-05 Quill conversation.md');
  assert.match(conversationNoteHead(b, '2026-03-05', 'claude'), /^---\nsource: icor-chat-bot\nbot: "Quill"\ndate: 2026-03-05\nprovider: claude\n---\n$/);
  const t1 = new Date(2026, 2, 5, 9, 30).getTime();
  const t2 = new Date(2026, 2, 6, 8, 5).getTime();
  const days = byDay([{ role: 'user', text: 'Hi', at: t1 }, { role: 'assistant', text: 'Hello!', at: t1 }, { role: 'user', text: 'Next day', at: t2 }]);
  assert.deepEqual(days.map((d) => [d.day, d.turns.length]), [['2026-03-05', 2], ['2026-03-06', 1]]);
  const text = renderTurns(days[0].turns, 'Quill');
  assert.equal(text, '**You** · 09:30\n\nHi\n\n**Quill** · 09:30\n\nHello!\n');
  assert.equal(lastLine(`---\nbot: Quill\n---\n${text}`), 'Hello!');
  assert.equal(dayOf(t2), '2026-03-06');
});

test('a face is the same every time for a name, and every shape draws an even line with two eyes', () => {
  const a = figureGeometry('Quill', null, 40);
  const b = figureGeometry('Quill', null, 40);
  assert.equal(a.d, b.d);
  for (const shape of FIGURE_SHAPES) {
    const g = figureGeometry('Pebble', shape, 80);
    assert.equal(g.pts.length, 192, shape);
    assert.equal(g.eyes.length, 2, shape);
    assert.ok(g.pts.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)), shape);
  }
  assert.equal(figureGeometry('Pebble', 'not-a-shape', 40).shape, 'rosette');
});

test('in an ICOR for Life vault, conversations go to the AI folder unless the Databases place is in use', () => {
  assert.equal(aiFolder(['09 AI', '11 Databases'], true), '09 AI');
  assert.equal(aiFolder(['09 AI'], false), null);
  assert.equal(archiveRoot(DEFAULT_SETTINGS, false, '11 Databases', '09 AI', false), '09 AI/Conversations');
  assert.equal(archiveRoot(DEFAULT_SETTINGS, false, '11 Databases', '09 AI', true), '11 Databases/AI Sessions');
  assert.equal(archiveRoot(DEFAULT_SETTINGS, false, '11 Databases', null, false), '11 Databases/AI Sessions');
  assert.equal(archiveRoot({ ...DEFAULT_SETTINGS, archiveFolder: 'Mine' }, false, '11 Databases', '09 AI', false), 'Mine');
});
