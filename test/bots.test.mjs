/* The bots as objects: a bot's note read and written, the Bots tab's groups and
 * order, the words a bot adds to a session, its conversation notes and its
 * face. Every example name here is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  botsRootFor, splitFrontmatter, replaceBody, botFrom, botFolderName, newBotFile, groupBots, sectionOrder,
  reorder, reorderSections, suggestFace, linkPath,
  botInstructions, leadAgents, agentKey, firstMessagePreamble,
  conversationNotePath, conversationNoteHead, renderTurns, byDay, lastLine, dayOf, chatNotePath, linkMentions, touchedPaths,
  legacyBotFields, legacyMemoryLine, voiceFields, modelFields, newMemoryFile, renderChatNote, handoverText,
  LEAD_NAME, LEAD_ROLE, roleDraftPrompt, parseRoleDraft, figureGeometry, FIGURE_SHAPES, BOT_SHAPES, botShape, BOT_COLOURS, botColour, homePose, turned, inkOn, isPale, faceIconSvg, blinkOpen, archiveRoot, DEFAULT_SETTINGS, aiFolder,
} from './build/pure.mjs';

const bot = (id, fm = {}, body = '') => botFrom(id, `09 AI/Bots/${id}`, fm, body);

test('the bots live in the NN AI folder, else in AI/Bots', () => {
  assert.equal(botsRootFor(['00 Daily Notes', '09 AI', '11 Databases']), '09 AI/Bots');
  assert.equal(botsRootFor(['Notes', 'Projects']), 'AI/Bots');
});

test('a bot note is read: name, line, models, face, place; a plain subagent file counts too', () => {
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
  assert.equal(b.file, '09 AI/Bots/Quill/Quill.md');
  assert.equal(b.memoryFile, '09 AI/Bots/Quill/Quill memory.md');
});

test('since 0.22 models and voice are flat properties, and the old nested ones are still read', () => {
  const flat = bot('Quill', { type: 'bot', model: 'sonnet', codex_model: 'gpt-x', voice: 'Juniper', voice_id: 'v1', voice_speed: 1.1, voice_language: 'de' });
  assert.deepEqual(flat.models, { claude: 'sonnet', codex: 'gpt-x' });
  assert.deepEqual(flat.voice, { id: 'v1', name: 'Juniper', speed: 1.1, language: 'de' });
  const nested = bot('Quill', { voice: { id: 'v2', name: 'Moss', speed: 0.9, language: 'auto' } });
  assert.deepEqual(nested.voice, { id: 'v2', name: 'Moss', speed: 0.9, language: 'auto' });
  assert.equal(bot('Quill', { voice: 'Moss' }).voice, null);
  assert.deepEqual(voiceFields({ id: 'v1', name: 'Juniper', speed: 1, language: 'auto' }), { voice: 'Juniper', voice_id: 'v1', voice_speed: 1, voice_language: null });
  assert.deepEqual(voiceFields(null), { voice: null, voice_id: null, voice_speed: null, voice_language: null });
  assert.deepEqual(modelFields({ claude: 'haiku' }), { model: 'haiku', codex_model: null, gemini_model: null });
});

test('a 0.21 BOT.md becomes a bot object: a type, flat fields, everything else kept', () => {
  const patch = legacyBotFields({ name: 'Quill', face: 'nib', models: { claude: 'sonnet', gemini: 'g1' }, voice: { id: 'v1', name: 'Moss', speed: 1.2, language: 'fr' } }, '2026-03-05');
  assert.deepEqual(patch, { type: 'bot', model: 'sonnet', gemini_model: 'g1', models: null, voice: 'Moss', voice_id: 'v1', voice_speed: 1.2, voice_language: 'fr', created: '2026-03-05' });
  assert.deepEqual(legacyBotFields({ type: 'bot', created: '2026-01-01' }, '2026-03-05'), {});
  assert.match(legacyMemoryLine('Quill'), /^What only Quill keeps: .* go in BOT\.md,/);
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
  const file = newBotFile({ name: 'Ada', description: 'Runs the day', face: 'crown', lead: true, section: null, created: '2026-03-05' });
  assert.match(file, /^---\ntype: bot\nname: "Ada"\ndescription: "Runs the day"\nface: crown\npinned: false\nlead: true\ncreated: 2026-03-05\n---\n/);
  assert.match(newMemoryFile('Ada', 'Ada'), /^What only \[\[Ada\]\] keeps/);
  assert.match(newMemoryFile('Ada 2', 'Ada'), /^What only \[\[Ada 2\|Ada\]\] keeps/);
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

test('the lead every vault starts with is Holista, and her role names faces that exist', () => {
  assert.equal(LEAD_NAME, 'Holista');
  const shapes = /such as ([a-z, ]+)\)/.exec(LEAD_ROLE)[1].split(', ');
  for (const s of shapes) assert.ok(BOT_SHAPES.includes(s), `${s} is not a bot shape`);
});

test('a face is suggested from the role, and every suggestion is a real shape', () => {
  assert.equal(suggestFace('Researcher: finds sources'), 'loupe');
  assert.equal(suggestFace('Tax and accounting'), 'coin');
  assert.equal(suggestFace('Inbox Butler: sorts my email'), 'mail');
  assert.equal(suggestFace('Plans my week and meetings'), 'day');
  assert.equal(suggestFace('Electrician'), 'stroke');
  assert.equal(suggestFace('Nothing to go on'), null);
  for (const text of ['lead', 'research', 'tax', 'electric', 'social', 'inbox', 'write', 'review', 'code', 'health', 'coach', 'calendar', 'course', 'support', 'home', 'security', 'video', 'idea', 'report', 'travel']) {
    assert.ok(BOT_SHAPES.includes(suggestFace(text)), text);
  }
  assert.equal(linkPath('![[a.png|40]]'), 'a.png');
});

test('a bot adds its role and memory; the lead also gets every other bot as a helper', () => {
  const lead = bot('Ada', { name: 'Ada', description: 'Runs the day', lead: true }, 'Plan my day.');
  const quill = bot('Quill', { name: 'Quill', description: 'Writes drafts', models: { claude: 'sonnet' } }, 'Write drafts.');
  const text = botInstructions({ bot: lead, memory: 'Likes short answers.', recent: '', others: [quill], conversations: '09 AI/Conversations' });
  assert.match(text, /You are Ada/);
  assert.match(text, /Plan my day\./);
  assert.match(text, /Likes short answers\./);
  assert.match(text, /You are the lead/);
  assert.match(text, /- \[\[Quill\]\], 09 AI\/Bots\/Quill\/Quill\.md: Writes drafts/);
  assert.match(text, /You are a note in the vault: 09 AI\/Bots\/Ada\/Ada\.md/);
  assert.match(text, /\[\[Ada\]\] for you/);
  // A bot knows how to show a vault file in the chat, and that a rule for all later work belongs in its role.
  assert.match(text, /embed it with !\[\[/);
  assert.match(text, /"always" and "never" rules go into the body of/);
  const fresh = botInstructions({ bot: quill, memory: '', recent: 'You: hello', others: [], conversations: '09 AI/Conversations' });
  assert.match(fresh, /could not be resumed/);
  assert.doesNotMatch(fresh, /You are the lead/);
  const empty = botInstructions({ bot: bot('New', { name: 'New' }), memory: '', recent: '', others: [], conversations: '09 AI/Conversations' });
  assert.match(empty, /Your role is not written yet\. Start by interviewing/);
  const agents = leadAgents(lead, [lead, quill, bot('Ghost', { hidden: true })]);
  assert.deepEqual(Object.keys(agents), ['quill']);
  assert.equal(agents.quill.model, 'sonnet');
  assert.equal(agentKey('Écho Bot!'), 'echo-bot');
  assert.match(firstMessagePreamble('rules', 'hi'), /^<bot-instructions>\nrules\n<\/bot-instructions>\n\nhi$/);
});

test('a conversation note per day, named so [[YYYY-MM-DD]] still reaches the daily note', () => {
  assert.equal(conversationNotePath('09 AI/Conversations', 'Quill', '2026-03-05'), '09 AI/Conversations/2026/03/2026-03-05 Quill conversation.md');
  assert.equal(conversationNoteHead({ day: '2026-03-05', provider: 'claude', botLink: '[[Quill]]' }), '---\ntype: conversation\ndate: 2026-03-05\nbot: "[[Quill]]"\nprovider: claude\ncreated: 2026-03-05\n---\n');
  const t1 = new Date(2026, 2, 5, 9, 30).getTime();
  const t2 = new Date(2026, 2, 6, 8, 5).getTime();
  const days = byDay([{ role: 'user', text: 'Hi', at: t1 }, { role: 'assistant', text: 'Hello!', at: t1, touched: ['Plan', 'Plan', '04 Notes/Idea'] }, { role: 'user', text: 'Next day', at: t2 }]);
  assert.deepEqual(days.map((d) => [d.day, d.turns.length]), [['2026-03-05', 2], ['2026-03-06', 1]]);
  const text = renderTurns(days[0].turns, { botLink: 'Quill', linkify: (t) => t });
  assert.equal(text, '**You** · 09:30\n\nHi\n\n**[[Quill]]** · 09:30\n\nHello!\n\nWorked on: [[Plan]] · [[04 Notes/Idea]]\n');
  assert.equal(lastLine(`---\nbot: Quill\n---\n${text}`), 'Hello!');
  assert.equal(dayOf(t2), '2026-03-06');
});

test('the notes and bots a message names with @ become links; the rest stays as written', () => {
  const known = { 'Quill': 'Quill', '04 Notes/Plan.md': 'Plan', '04 Notes/A long name.md': 'A long name' };
  const linkify = (t) => linkMentions(t, (raw) => known[raw] ?? null);
  assert.equal(linkify('@Quill look at @"04 Notes/Plan.md", please'), '[[Quill]] look at [[Plan]], please');
  assert.equal(linkify('see @"04 Notes/A long name.md" now'), 'see [[A long name]] now');
  assert.equal(linkify('mail me at a@b.com or @nobody'), 'mail me at a@b.com or @nobody');
});

test('what an answer worked on: the vault files it read or changed, once each, nothing hidden or outside', () => {
  const call = (name, input) => ({ kind: 'tool-call', name, target: '', input });
  const paths = touchedPaths([
    call('Read', { file_path: '/v/04 Notes/Plan.md' }),
    call('Edit', { file_path: '/v/04 Notes/Plan.md' }),
    call('Write', { file_path: '/v/02 My Life/Projects/Garden.md' }),
    call('Read', { file_path: '/elsewhere/x.md' }),
    call('Read', { file_path: '/v/.obsidian/app.json' }),
    call('Grep', { pattern: 'x' }),
    call('read_note', { path: '05 Contacts/People/Fern.md' }),
    call('Read', { file_path: '/v/09 AI/Bots/Quill/Quill.md' }),
    { kind: 'text-final', text: 'x' },
  ], '/v', ['09 AI/Bots/Quill/Quill.md']);
  assert.deepEqual(paths, ['04 Notes/Plan.md', '02 My Life/Projects/Garden.md', '05 Contacts/People/Fern.md']);
});

test('a saved chat is a conversation object too: one note, resumable, its turns as a bot\'s are', () => {
  const at = new Date(2026, 2, 5, 14, 32).getTime();
  assert.equal(chatNotePath('09 AI/Conversations', at, 'Plan the: garden?'), '09 AI/Conversations/2026/03/2026-03-05 1432 Plan the garden.md');
  const note = renderChatNote({
    title: 'Plan the garden', startedAt: at, sessionIds: ['11111111-2222-4333-8444-555555555555'], cwd: '/v', provider: 'claude', model: null,
    permissionMode: 'default', turns: [{ role: 'user', text: 'Hi @Plan', at: 0 }, { role: 'assistant', text: 'Done.', at, touched: ['Plan'] }],
    events: [], subagents: [], tokens: 0, pluginVersion: 'x', sdkVersion: 'y',
  }, (t) => t.replace('@Plan', '[[Plan]]'));
  assert.equal(note, '---\ntype: conversation\ndate: 2026-03-05\nprovider: claude\nsource: icor-chat\nsession_ids: ["11111111-2222-4333-8444-555555555555"]\ncreated: 2026-03-05\n---\n**You**\n\nHi [[Plan]]\n\n**AI** · 14:32\n\nDone.\n\nWorked on: [[Plan]]\n');
  assert.match(handoverText(note, 'Plan the garden'), /Hi \[\[Plan\]\]/);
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

test('eyes are upright ellipses for every bot unless it chose others, with room between them', () => {
  for (const shape of FIGURE_SHAPES) {
    const g = figureGeometry('Pebble', shape, 80);
    const [l, r] = g.eyes;
    if (shape === 'pixel') { assert.ok(l.square, shape); continue; }
    assert.ok(l.ry >= l.rx * 1.9, `${shape} eyes are tall`);
    assert.ok(r.x - l.x - (l.rx + r.rx) >= l.rx * 1.2, `${shape} eyes keep a space`);
  }
  // Holista too (Tom, 2026-11-30: "vertical elipses").
  const h = figureGeometry('Holista', 'holista', 80).eyes[0];
  assert.ok(h.ry >= h.rx * 1.9);
  // A chosen style still wins.
  const w = figureGeometry('Pebble', 'octagon', 80, 'wide').eyes[0];
  assert.ok(w.rx > w.ry);
});

test('a bot wears one of ICOR\'s circle shapes: its own, the nearest one for a shape it wore before, or one its name picks', () => {
  assert.ok(BOT_SHAPES.length >= 12);
  assert.ok(!BOT_SHAPES.includes('megaphone') && !BOT_SHAPES.includes('holista'));
  // 0.32.0: the soft set of 0.27-0.31 (blob, pebble, squircle, ...) is retired and mapped.
  for (const old of ['blob', 'pebble', 'squircle', 'tablet', 'wedge', 'hexagon', 'cloud', 'teardrop']) {
    assert.ok(!BOT_SHAPES.includes(old), `${old} is retired`);
    assert.ok(BOT_SHAPES.includes(botShape('Quill', old)), `${old} maps to a current shape`);
  }
  assert.equal(botShape('Quill', 'arc'), 'arc');
  assert.equal(botShape('Holista', 'holista'), 'holista');
  // The lead wears the clover unless it chose another shape (its old crown included).
  assert.equal(botShape('Ada', null, true), 'holista');
  assert.equal(botShape('Ada', 'crown', true), 'holista');
  assert.equal(botShape('Ada', 'arc', true), 'arc');
  assert.equal(botShape('Pebble', 'megaphone'), 'chat');
  assert.equal(botShape('Moss', null), botShape('Moss', null));
  assert.ok(BOT_SHAPES.includes(botShape('Moss', null)));
  assert.ok(BOT_SHAPES.includes(botShape('Moss', 'hammer')));
  for (const shape of [...BOT_SHAPES, 'holista']) {
    const g = figureGeometry('Pebble', shape, 80);
    const xs = g.pts.map((p) => p[0]), ys = g.pts.map((p) => p[1]);
    // fills the box (78 across its longer side) and keeps both eyes inside the outline's box
    assert.ok(Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) > 76, shape);
    for (const e of g.eyes) assert.ok(e.x - e.rx > Math.min(...xs) + 4 && e.x + e.rx < Math.max(...xs) - 4 && e.y - e.ry > Math.min(...ys) + 4 && e.y + e.ry < Math.max(...ys) - 4, `${shape} eyes inside`);
  }
});

test('a bot has a colour: its own hex, a palette name, or one its name picks; eyes are ink on it', () => {
  assert.equal(botColour('Quill', '#12abef'), '#12abef');
  assert.equal(botColour('Quill', 'teal'), BOT_COLOURS.find(([n]) => n === 'teal')[1]);
  assert.equal(botColour('Quill', null), botColour('Quill', null));
  assert.ok(BOT_COLOURS.some(([, hex]) => hex === botColour('Moss', 'not-a-colour')));
  assert.equal(botColour('Holista', null, 'holista'), '#F2EFE8');
  // The lead wears the marker unless it chose a colour; nobody else gets it by name.
  assert.equal(botColour('Holista', null, 'holista', true), '#FF5A2D');
  assert.equal(botColour('Ada', 'teal', 'blob', true), BOT_COLOURS.find(([n]) => n === 'teal')[1]);
  for (const n of ['Quill', 'Moss', 'Pebble', 'Rook', 'Nova', 'Iris', 'Juno', 'Orla', 'Pip', 'Ada']) assert.notEqual(botColour(n, null), '#FF5A2D', n);
  assert.match(inkOn('#F29B38'), /^#[0-9a-f]{6}$/);
  assert.ok(parseInt(inkOn('#F2EFE8').slice(1, 3), 16) < 60, 'ink stays dark on paper');
});

test('a face turns toward its look in 3D and is drawn exactly as it is when it looks straight ahead', () => {
  for (const p of [[50, 50], [12, 40], [88, 70], [50, 11]]) {
    const [x, y, k] = turned(p, 0, 0);
    assert.ok(Math.abs(x - p[0]) < 1e-9 && Math.abs(y - p[1]) < 1e-9 && Math.abs(k - 1) < 1e-9);
  }
  // looking right: the middle slides right, the right edge comes in (it turns away)
  assert.ok(turned([50, 50], 1, 0)[0] > 55);
  assert.ok(turned([90, 50], 1, 0)[0] < 90);
  assert.ok(turned([50, 50], 0, 1)[1] > 54);
  const h = homePose('Quill');
  assert.ok(Math.abs(h.gx) <= 0.35 && Math.abs(h.roll) <= 9);
  const svg = faceIconSvg('Quill', 'arc', 'blue');
  assert.match(svg, /fill="#3F7FEE"/);
  assert.equal((svg.match(/<ellipse /g) ?? []).length, 2);
  // Both looks live in the icon: the outline setting turns the fill off and the line on, in the colour the group carries.
  assert.match(svg, /class="aic-ico" color="#3F7FEE"/);
  assert.match(svg, /class="aic-ico-shape"/);
  assert.equal((svg.match(/class="aic-ico-eye"/g) ?? []).length, 2);
  // Paper is pale (a faint edge on light, the text colour as a line); the marker and the palette are not.
  assert.match(faceIconSvg('Moss', 'arc', 'paper'), /class="aic-ico is-pale"/);
  assert.ok(isPale('#F2EFE8') && !isPale('#FF5A2D') && !isPale('#EEC04F'));
});

test('twenty work shapes, each with eyes inside it; a bot with no shape keeps the circle shape its name picked', () => {
  const work = ['mail', 'day', 'coin', 'care', 'home', 'case', 'idea', 'loupe', 'pen', 'camera', 'cup', 'cog', 'cap', 'tree', 'weight', 'balloon', 'price', 'guard', 'chart', 'laptop'];
  for (const w of work) assert.ok(BOT_SHAPES.includes(w), w);
  assert.equal(BOT_SHAPES.length, 34);
  const circles = ['dot', 'lens', 'duo', 'stack', 'trio', 'venn', 'five', 'six', 'row', 'arc', 'bloom', 'blot', 'stroke', 'chat'];
  for (const name of ['Quill', 'Moss', 'Ada', 'Rook', 'Nova', 'Iris', 'Juno', 'Orla', 'Pip', 'Finance']) assert.ok(circles.includes(botShape(name, null)), name);
  // Old pictures now wear the work shape nearest them.
  assert.equal(botShape('X', 'calendar'), 'day');
  assert.equal(botShape('X', 'magnifier'), 'loupe');
  // A shape with inner lines draws them in the icon; one without draws none.
  assert.match(faceIconSvg('Post', 'mail', 'blue'), /class="aic-ico-detail"/);
  assert.doesNotMatch(faceIconSvg('Heart', 'care', 'red'), /aic-ico-detail/);
  // Every eye sits inside its shape (checked against the outline's box).
  for (const w of work) {
    const g = figureGeometry('Bot', w, 80);
    const xs = g.pts.map((p) => p[0]), ys = g.pts.map((p) => p[1]);
    for (const e of g.eyes) assert.ok(e.x > Math.min(...xs) && e.x < Math.max(...xs) && e.y > Math.min(...ys) && e.y < Math.max(...ys), w);
  }
});

test('the bot faces look is filled unless the settings say outline, with light and shadow on', () => {
  assert.equal(DEFAULT_SETTINGS.botFaceLook, 'filled');
  assert.equal(DEFAULT_SETTINGS.botFaceLight, true);
  assert.equal(DEFAULT_SETTINGS.botFaceShadow, true);
});

test('a blink shuts, rests, lifts a hair past open and settles', () => {
  assert.equal(blinkOpen(-5), 1);
  assert.ok(blinkOpen(110) < 0.1);
  assert.ok(blinkOpen(300) > 1);
  assert.equal(blinkOpen(420), 1);
  for (let ms = 0; ms < 420; ms += 10) assert.ok(blinkOpen(ms) > 0 && blinkOpen(ms) <= 1.03, String(ms));
});

test('in an ICOR for Life vault, conversations go to the AI folder unless the Databases place is in use', () => {
  assert.equal(aiFolder(['09 AI', '11 Databases'], true), '09 AI');
  assert.equal(aiFolder(['09 AI'], false), null);
  assert.equal(archiveRoot(DEFAULT_SETTINGS, false, '11 Databases', '09 AI', false), '09 AI/Conversations');
  assert.equal(archiveRoot(DEFAULT_SETTINGS, false, '11 Databases', '09 AI', true), '11 Databases/AI Sessions');
  assert.equal(archiveRoot(DEFAULT_SETTINGS, false, '11 Databases', null, false), '11 Databases/AI Sessions');
  assert.equal(archiveRoot({ ...DEFAULT_SETTINGS, archiveFolder: 'Mine' }, false, '11 Databases', '09 AI', false), 'Mine');
});

test('a bot described in a sentence gets a drafted role it can keep', () => {
  const { system, prompt } = roleDraftPrompt('Post', 'Reads my inbox every morning and drafts replies');
  assert.match(system, /Description: /);
  assert.match(system, /Never invent/);
  assert.match(prompt, /called Post/);
  const d = parseRoleDraft('Description: Sorts the inbox and drafts replies\n\n- You read the inbox each morning.\n- You ask before sending anything.');
  assert.equal(d.description, 'Sorts the inbox and drafts replies');
  assert.match(d.role, /^- You read the inbox/);
  assert.equal(parseRoleDraft('   '), null);
  assert.equal(parseRoleDraft('- Only bullets').description, '');
  const file = newBotFile({ name: 'Post', description: 'x', face: 'mail', lead: false, created: '2026-11-30', role: '- You read the inbox.' });
  assert.match(file, /---\n- You read the inbox\.\n$/);
});
