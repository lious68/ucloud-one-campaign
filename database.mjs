import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDatabase(path) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS registrations (
      id INTEGER PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      source TEXT NOT NULL CHECK(source IN ('email', 'google')),
      google_subject TEXT UNIQUE,
      created_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS registrations_created_at ON registrations(created_at);
    CREATE TABLE IF NOT EXISTS admin_sessions (
      token_hash TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    ) STRICT;
  `);
  return db;
}

export function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  const match = /^([a-z0-9.!#$%&'*+/=?^_`{|}~-]+)@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/.exec(email);
  if (!match || email.length > 254 || match[1].length > 64 ||
    match[1].startsWith('.') || match[1].endsWith('.') || match[1].includes('..') ||
    match[2].split('.').some(label => label.length > 63 || label.startsWith('-') || label.endsWith('-'))) return null;
  return email;
}

export function register(db, email, googleSubject = null) {
  if (!googleSubject) {
    db.prepare(`INSERT INTO registrations(email, source, created_at) VALUES (?, 'email', ?)
      ON CONFLICT(email) DO NOTHING`).run(email, Date.now());
    return;
  }
  db.prepare(`INSERT INTO registrations(email, source, google_subject, created_at)
    VALUES (?, 'google', ?, ?)
    ON CONFLICT(google_subject) DO NOTHING
    ON CONFLICT(email) DO UPDATE SET google_subject = excluded.google_subject
    WHERE registrations.google_subject IS NULL`).run(email, googleSubject, Date.now());
}

export function total(db) {
  return db.prepare('SELECT count(*) AS count FROM registrations').get().count;
}

const DAY = 86_400_000;
const HK_OFFSET = 8 * 3_600_000;

export function statistics(db, days) {
  const today = Math.floor((Date.now() + HK_OFFSET) / DAY) * DAY - HK_OFFSET;
  const start = today - (days - 1) * DAY;
  const counts = db.prepare(`
    SELECT CAST((created_at - ?) / 86400000 AS INTEGER) AS day, count(*) AS count
    FROM registrations WHERE created_at >= ? AND created_at < ? GROUP BY day
  `).all(start, start, today + DAY);
  const series = Array.from({ length: days }, (_, i) => ({
    date: new Date(start + i * DAY + HK_OFFSET).toISOString().slice(0, 10),
    count: 0
  }));
  for (const { day, count } of counts) series[day].count = count;
  const channels = { email: 0, google: 0 };
  for (const { source, count } of db.prepare(
    'SELECT source, count(*) AS count FROM registrations GROUP BY source'
  ).all()) channels[source] = count;
  return { total: channels.email + channels.google, today: series.at(-1).count, channels, series };
}
