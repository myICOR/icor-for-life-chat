/* Mentions: @ names a bot, the message goes to that bot's own chat with the
 * last turns of the chat it came from, and the answer comes back as a note
 * for the asking bot. Every example name is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { botFrom, botRef, botMentionsIn, filterBots, handOverText, answerNote, applyBotMention } from './build/pure.mjs';

const bot = (id, fm = {}) => botFrom(id, `09 AI/Bots/${id}`, { name: id, ...fm }, '');
const bots = [bot('Holista', { lead: true }), bot('Pebble'), bot('Social Media'), bot('Ghost', { hidden: true })];

test('a bot is written @Name, or @"Name" when it has a space', () => {
  assert.equal(botRef('Pebble'), '@Pebble');
  assert.equal(botRef('Social Media'), '@"Social Media"');
});

test('a message names bots by @, at the start of a word, once each, case-insensitive; hidden bots and other @s are not bots', () => {
  const named = botMentionsIn('@pebble can you check this, and @"Social Media" too? Also @Pebble again, mail@pebble.com, @Ghost, @notes/x.md', bots);
  assert.deepEqual(named.map((b) => b.id), ['Pebble', 'Social Media']);
  assert.deepEqual(botMentionsIn('Thanks, @Holista.', bots).map((b) => b.id), ['Holista']);
  assert.deepEqual(botMentionsIn('no mention here', bots), []);
});

test('the @ list offers bots by name, starting matches first, never the chat\'s own bot', () => {
  assert.deepEqual(filterBots(bots, 'l', 'Holista').map((b) => b.id), ['Pebble', 'Social Media']);
  assert.deepEqual(filterBots(bots, 'so', null).map((b) => b.id), ['Social Media']);
  assert.deepEqual(filterBots(bots, 'e', null).map((b) => b.id), ['Pebble', 'Social Media']);
  assert.deepEqual(filterBots(bots, '', null).map((b) => b.id), ['Holista', 'Pebble', 'Social Media']);
});

test('picking a bot writes its ref where the @ was, with one space after', () => {
  assert.deepEqual(applyBotMention('ask @peb', 8, '@Pebble'), { value: 'ask @Pebble ', caret: 12 });
  assert.deepEqual(applyBotMention('ask @peb about tax', 8, '@Pebble'), { value: 'ask @Pebble about tax', caret: 11 });
});

test('the hand-over says who asked from where, the words, and the last turns, clipped', () => {
  const recent = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `turn ${i} ${'x'.repeat(i === 9 ? 600 : 0)}` }));
  const text = handOverText({ from: "Holista's chat", text: '@Pebble what do I owe this quarter?', recent, fromBotName: 'Holista' });
  assert.match(text, /^↪ From Holista's chat: @Pebble what do I owe this quarter\?/);
  assert.match(text, /Earlier in Holista's chat:/);
  assert.doesNotMatch(text, /turn 1 /);
  assert.match(text, /- You: turn 2/);
  assert.match(text, /- Holista: turn 9 x+…/);
  assert.match(text, /Answer here, in your own conversation/);
});

test('the asking bot hears what the mentioned bot answered', () => {
  assert.equal(answerNote('Pebble', 'About 1,200 in VAT.'), '(Earlier the person asked Pebble directly, with an @ mention, and Pebble answered in their own chat: About 1,200 in VAT.)');
});
