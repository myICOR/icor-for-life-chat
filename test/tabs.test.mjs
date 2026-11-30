import test from 'node:test';
import assert from 'node:assert/strict';
import { botIdOfViewState, extraBotTabs } from './build/pure.mjs';

test('a chat tab names its bot from the saved state, asleep or loaded', () => {
  assert.equal(botIdOfViewState({ type: 'aic-chat', state: { bot: 'quill', provider: 'claude' } }, 'aic-chat'), 'quill');
  assert.equal(botIdOfViewState({ type: 'aic-chat', state: { provider: 'claude' } }, 'aic-chat'), null);
  assert.equal(botIdOfViewState({ type: 'markdown', state: { bot: 'quill' } }, 'aic-chat'), null);
  assert.equal(botIdOfViewState({ type: 'aic-chat', state: { bot: '' } }, 'aic-chat'), null);
  assert.equal(botIdOfViewState(null, 'aic-chat'), null);
});

test('one tab per bot stays: busy first, then the active one, then a loaded one, then the first', () => {
  const t = (bot, o = {}) => ({ bot, loaded: false, active: false, busy: false, ...o });
  assert.deepEqual(extraBotTabs([t('a'), t('b')]), []);
  assert.deepEqual(extraBotTabs([t('a'), t('a'), t('a')]), [1, 2]);
  assert.deepEqual(extraBotTabs([t('a'), t('a', { loaded: true }), t('a')]), [0, 2]);
  assert.deepEqual(extraBotTabs([t('a', { loaded: true }), t('a', { active: true })]), [0]);
  assert.deepEqual(extraBotTabs([t('a', { active: true }), t('a', { busy: true })]), [0]);
  assert.deepEqual(extraBotTabs([t('a', { busy: true }), t('a', { busy: true }), t('a')]), [2]);
  assert.deepEqual(extraBotTabs([t('a'), t('b'), t('a'), t('b', { loaded: true })]), [1, 2]);
});
