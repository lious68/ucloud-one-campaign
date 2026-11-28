import mysql from 'mysql2/promise';

export async function openDatabase(env = process.env) {
  const port = Number(env.MYSQL_PORT || 3306);
  if (!env.MYSQL_HOST || !env.MYSQL_DATABASE || !env.MYSQL_USER || !env.MYSQL_PASSWORD ||
      !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Missing or invalid MySQL connection settings');
  }
  const db = mysql.createPool({
    host: env.MYSQL_HOST, port, database: env.MYSQL_DATABASE,
    user: env.MYSQL_USER, password: env.MYSQL_PASSWORD,
    charset: 'UTF8MB4_BIN', connectTimeout: 5000, connectionLimit: 8, queueLimit: 64
  });
  try {
    await db.query('SELECT 1 FROM registrations LIMIT 1');
    await db.query('SELECT 1 FROM admin_sessions LIMIT 1');
  } catch (error) {
    await db.end();
    throw error;
  }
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

export async function register(db, email, googleSubject = null) {
  if (!googleSubject) {
    await db.execute("INSERT INTO registrations(email, source, created_at) VALUES (?, 'email', ?) ON DUPLICATE KEY UPDATE id = id",
      [email, Date.now()]);
    return;
  }
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      "INSERT INTO registrations(email, source, google_subject, created_at) VALUES (?, 'google', ?, ?) ON DUPLICATE KEY UPDATE id = id",
      [email, googleSubject, Date.now()]);
    try {
      await connection.execute('UPDATE registrations SET google_subject = ? WHERE email = ? AND google_subject IS NULL',
        [googleSubject, email]);
    } catch (error) {
      // The Google account has already been associated with another reservation.
      if (error.code !== 'ER_DUP_ENTRY') throw error;
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function total(db) {
  const [[row]] = await db.query('SELECT count(*) AS count FROM registrations');
  return row.count;
}

const DAY = 86_400_000;
const HK_OFFSET = 8 * 3_600_000;

export async function statistics(db, days, now = Date.now()) {
  const today = Math.floor((now + HK_OFFSET) / DAY) * DAY - HK_OFFSET;
  const start = today - (days - 1) * DAY;
  const [counts] = await db.execute(`
    SELECT source, CASE WHEN created_at >= ? AND created_at < ?
      THEN FLOOR((created_at - ?) / 86400000) ELSE -1 END AS day_offset, count(*) AS count
    FROM registrations GROUP BY source, day_offset
  `, [start, today + DAY, start]);
  const series = Array.from({ length: days }, (_, i) => ({
    date: new Date(start + i * DAY + HK_OFFSET).toISOString().slice(0, 10),
    count: 0
  }));
  const channels = { email: 0, google: 0 };
  for (const { source, day_offset: day, count } of counts) {
    channels[source] += count;
    if (Number(day) >= 0) series[Number(day)].count += count;
  }
  return { total: channels.email + channels.google, today: series.at(-1).count, channels, series };
}

export async function createAdminSession(db, oldHash, newHash, expiresAt) {
  await db.execute('DELETE FROM admin_sessions WHERE expires_at <= ? OR token_hash = ?', [Date.now(), oldHash]);
  await db.execute('INSERT INTO admin_sessions (token_hash, expires_at) VALUES (?, ?)', [newHash, expiresAt]);
}

export async function hasAdminSession(db, tokenHash) {
  const [rows] = await db.execute(
    'SELECT 1 FROM admin_sessions WHERE token_hash = ? AND expires_at > ?', [tokenHash, Date.now()]);
  return rows.length === 1;
}

export async function removeAdminSession(db, tokenHash) {
  await db.execute('DELETE FROM admin_sessions WHERE token_hash = ?', [tokenHash]);
}

export async function registrationPage(db, page, perPage) {
  const count = await total(db);
  const [rows] = await db.query(`SELECT id, email, source, created_at AS createdAt,
    google_subject IS NOT NULL AS googleVerified FROM registrations ORDER BY id DESC LIMIT ? OFFSET ?`,
  [perPage, (page - 1) * perPage]);
  return { rows, page, perPage, total: count };
}

export async function* exportRegistrations(db) {
  const [[{ endId }]] = await db.query('SELECT COALESCE(MAX(id), 0) AS endId FROM registrations');
  let last = 0;
  while (last < endId) {
    const [rows] = await db.execute(`SELECT id, email, source, google_subject IS NOT NULL AS verified,
      created_at AS createdAt FROM registrations WHERE id > ? AND id <= ? ORDER BY id LIMIT 500`, [last, endId]);
    if (!rows.length) return;
    yield* rows;
    last = rows.at(-1).id;
  }
}
