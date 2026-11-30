import test from 'node:test';
import assert from 'node:assert/strict';
import { usageRow, parseUsage, summarise, costWords, tokens } from './build/pure.mjs';

const at = new Date(2026, 10, 30, 10, 0).getTime();
const base = { at, bot: 'Holista', engine: 'claude', model: 'sonnet', inputTokens: 1200, outputTokens: 300, cacheReadTokens: 50000, reportedCostUsd: 0.42 };

test('a subscription turn keeps its tokens and never a cost; a billed one keeps the cost it reported', () => {
  const sub = usageRow({ ...base, billing: 'subscription' });
  assert.equal(sub.cost, null);
  assert.equal(sub.input, 1200);
  assert.equal(sub.day, '2026-11-30');
  assert.equal(usageRow({ ...base, billing: 'billed' }).cost, 0.42);
  assert.equal(usageRow({ ...base, billing: 'billed', reportedCostUsd: null }).cost, null);
  assert.equal(usageRow({ ...base, billing: 'unknown' }).cost, null);
});

test('usage rows survive a broken line and sum by day and bot, cache reads kept apart', () => {
  const rows = [usageRow({ ...base, billing: 'subscription' }), usageRow({ ...base, bot: 'Quill', billing: 'billed' }), usageRow({ ...base, at: at - 86400000, billing: 'subscription' })];
  const text = rows.map((r) => JSON.stringify(r)).join('\n') + '\n{"at": 1, "day": "2026-11-3';
  const back = parseUsage(text);
  assert.equal(back.length, 3);
  const s = summarise(back, { days: 7, now: at });
  assert.equal(s.days.length, 7);
  assert.equal(s.days[6].day, '2026-11-30');
  assert.equal(s.days[6].totals.turns, 2);
  assert.equal(s.days[5].totals.turns, 1);
  assert.equal(s.all.input, 3600);
  assert.equal(s.all.cacheRead, 150000);
  assert.equal(s.all.cost, 0.42);
  assert.equal(summarise(back, { days: 7, now: at, bot: 'Quill' }).all.turns, 1);
  assert.equal(s.byBot[0].bot, 'Holista');
});

test('cost words never guess', () => {
  const sub = summarise([usageRow({ ...base, billing: 'subscription' })], { now: at }).all;
  assert.equal(costWords(sub), 'On your subscription: nothing extra');
  const mixed = summarise([usageRow({ ...base, billing: 'subscription' }), usageRow({ ...base, billing: 'billed' })], { now: at }).all;
  assert.equal(costWords(mixed), '$0.42 billed; the rest on your subscription, nothing extra');
  assert.equal(costWords(summarise([], { now: at }).all), 'Nothing used');
  assert.equal(tokens(840), '840');
  assert.equal(tokens(12400), '12k');
  assert.equal(tokens(1234), '1.2k');
  assert.equal(tokens(2500000), '2.5M');
});
