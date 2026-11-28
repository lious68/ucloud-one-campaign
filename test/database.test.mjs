import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeEmail, statistics } from '../database.mjs';

test('email addresses are normalized before being passed to MySQL', () => {
  assert.equal(normalizeEmail('  Subscriber@Example.com '), 'subscriber@example.com');
  assert.equal(normalizeEmail('subscriber..invalid@example.com'), null);
  assert.equal(normalizeEmail('subscriber@-invalid.com'), null);
});

test('daily statistics fill missing dates and respect Hong Kong midnight', async () => {
  const db = {
    async execute(_sql, dates) {
      assert.deepEqual(dates, ['2026-11-26', '2026-11-29', '2026-11-26']
        .map(date => Date.parse(date + 'T00:00:00+08:00')));
      return [[
        { source: 'email', day_offset: -1, count: 1 },
        { source: 'email', day_offset: 1, count: 1 },
        { source: 'email', day_offset: 2, count: 1 },
        { source: 'google', day_offset: 2, count: 1 }
      ]];
    }
  };
  const stats = await statistics(db, 3, Date.parse('2026-11-28T00:00:01+08:00'));
  assert.equal(stats.total, 4);
  assert.equal(stats.today, 2);
  assert.deepEqual(stats.channels, { email: 3, google: 1 });
  assert.deepEqual(stats.series.map(point => point.count), [0, 1, 2]);
  assert.equal(stats.series.at(-1).date, '2026-11-28');
});
