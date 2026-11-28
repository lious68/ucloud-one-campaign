import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from './database.mjs';

if (process.argv.length !== 3) throw new Error('Usage: node migrate-sqlite.mjs /path/to/campaign.sqlite');
const sqlite = new DatabaseSync(process.argv[2], { readOnly: true });
const pool = await openDatabase();
const mysql = await pool.getConnection();
const tables = {
  registrations: { columns: 'id, email, source, google_subject, created_at', key: 'id' },
  admin_sessions: { columns: 'token_hash, expires_at', key: 'token_hash' }
};

function append(hash, row) {
  hash.update(JSON.stringify(Object.values(row)) + '\n');
}

try {
  await mysql.beginTransaction();
  for (const [table, { columns, key }] of Object.entries(tables)) {
    const [[{ count }]] = await mysql.query(`SELECT COUNT(*) AS count FROM ${table}`);
    const placeholders = columns.split(',').map(() => '?').join(', ');
    const inputHash = createHash('sha256');
    let copied = 0;
    for (const row of sqlite.prepare(`SELECT ${columns} FROM ${table} ORDER BY ${key}`).iterate()) {
      if (!count) await mysql.execute(`INSERT INTO ${table} (${columns}) VALUES (${placeholders})`, Object.values(row));
      append(inputHash, row);
      copied++;
    }
    const outputHash = createHash('sha256');
    let verified = 0;
    let cursor = key === 'id' ? 0 : '';
    while (verified < copied) {
      const [rows] = await mysql.execute(
        `SELECT ${columns} FROM ${table} WHERE ${key} > ? ORDER BY ${key} LIMIT 500`, [cursor]);
      if (!rows.length) break;
      for (const row of rows) append(outputHash, row);
      verified += rows.length;
      cursor = rows.at(-1)[key];
    }
    if ((count && count !== copied) || verified !== copied || inputHash.digest('hex') !== outputHash.digest('hex')) {
      throw new Error(`${table} differs from the SQLite snapshot`);
    }
    console.log(`${table}: ${verified} rows verified`);
  }
  await mysql.commit();
} catch (error) {
  await mysql.rollback();
  throw error;
} finally {
  mysql.release();
  await pool.end();
  sqlite.close();
}
