import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeEmail, openDatabase, register, statistics, total } from '../database.mjs';

test('registrations deduplicate by normalized email and Google identity', () => {
  const db = openDatabase(':memory:');
  try {
    const email = normalizeEmail('  Subscriber@Example.com ');
    register(db, email);
    register(db, normalizeEmail('subscriber@example.com'));
    register(db, email, 'subject-one');
    register(db, 'changed@example.com', 'subject-one');
    register(db, 'another@example.com', 'subject-two');
    assert.equal(total(db), 2);
    assert.deepEqual(statistics(db, 7).channels, { email: 1, google: 1 });
    assert.equal(db.prepare('SELECT google_subject FROM registrations WHERE email = ?').get(email).google_subject,
      'subject-one');
  } finally {
    db.close();
  }
});

test('daily statistics fill empty dates and group across Hong Kong midnight', () => {
  const db = openDatabase(':memory:');
  const day = 86_400_000;
  const offset = 8 * 3_600_000;
  const midnight = Math.floor((Date.now() + offset) / day) * day - offset;
  try {
    const insert = db.prepare("INSERT INTO registrations(email, source, created_at) VALUES (?, 'email', ?)");
    insert.run('previous@example.com', midnight - 1);
    insert.run('midnight@example.com', midnight);
    insert.run('after@example.com', midnight + 20_000);
    const stats = statistics(db, 3);
    assert.equal(stats.total, 3);
    assert.equal(stats.today, 2);
    assert.deepEqual(stats.series.map(point => point.count), [0, 1, 2]);
    assert.equal(stats.series.at(-1).date, new Date(midnight + offset).toISOString().slice(0, 10));
  } finally {
    db.close();
  }
});
