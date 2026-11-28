import { createServer } from 'node:http';
import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import { openDatabase, normalizeEmail, register, statistics, total } from './database.mjs';
import { startGoogle, finishGoogle } from './google.mjs';

process.umask(0o077);
const env = process.env;
const origin = new URL(env.PUBLIC_ORIGIN || 'http://localhost:3000').origin;
const secure = origin.startsWith('https:');
const launchIp = env.CAMPAIGN_IP;
const ipOrigin = launchIp && isIP(launchIp) === 4 ? `https://${launchIp}` : null;
const localOrigins = new Set(['http://localhost:3000', 'http://127.0.0.1:3000']);
const secret = env.SESSION_SECRET;
const adminHash = env.ADMIN_PASSWORD_HASH;
const googleEnabled = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && secure);
const callback = origin + '/auth/google/callback';
const endAt = new Date(env.CAMPAIGN_END || '2026-12-31T23:59:59+08:00');
const saleAt = env.SALE_START ? new Date(env.SALE_START) : null;
if ((!secure && !localOrigins.has(origin)) || (launchIp && (!secure || !ipOrigin)) ||
    !secret || secret.length < 32 ||
    !Number.isFinite(+endAt) || (saleAt && (!Number.isFinite(+saleAt) || saleAt >= endAt)) ||
    (adminHash && !/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(adminHash)) ||
    Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) {
  throw new Error('Invalid public origin, session secret, campaign dates, or authentication configuration');
}

const db = openDatabase(env.DB_PATH || 'data/campaign.sqlite');
const derive = promisify(scrypt);
const sessionName = secure ? '__Host-one_admin' : 'one_admin';
const oauthName = secure ? '__Host-one_oauth' : 'one_oauth';
const resultName = secure ? '__Host-one_result' : 'one_result';
const file = (name, type) => ({ type, body: readFileSync(new URL(`./public/${name}`, import.meta.url)) });
const assets = new Map([
  ['/', file('index.html', 'text/html; charset=utf-8')],
  ['/campaign.js', file('campaign.js', 'text/javascript; charset=utf-8')],
  ['/campaign.css', file('campaign.css', 'text/css; charset=utf-8')],
  ['/admin', file('admin.html', 'text/html; charset=utf-8')],
  ['/admin.js', file('admin.js', 'text/javascript; charset=utf-8')],
  ['/admin.css', file('admin.css', 'text/css; charset=utf-8')]
]);

const hash = value => createHash('sha256').update(value).digest('hex');
const mac = value => createHmac('sha256', secret).update(value).digest('base64url');
const equal = (first, second) => {
  const a = Buffer.from(first);
  const b = Buffer.from(second);
  return a.length === b.length && timingSafeEqual(a, b);
};
const cookieValue = (req, name) => (req.headers.cookie || '').split(';').map(v => v.trim())
  .find(v => v.startsWith(name + '='))?.slice(name.length + 1) || '';
const cookie = (res, name, value, age) => res.appendHeader('Set-Cookie',
  `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`);

function seal(data) {
  const value = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${value}.${mac(value)}`;
}

function unseal(data) {
  const [value, signature, extra] = data.split('.');
  if (!value || !signature || extra || !equal(signature, mac(value))) return null;
  const contents = JSON.parse(Buffer.from(value, 'base64url'));
  return contents.expires > Date.now() ? contents : null;
}

function reply(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function redirect(res, to) {
  res.writeHead(303, { Location: to });
  res.end();
}

function googleResult(res, result) {
  cookie(res, resultName, seal({ result, expires: Date.now() + 120_000 }), 120);
  return redirect(res, '/?reservation=google');
}

async function body(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return null;
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) throw Object.assign(new Error('Request too large'), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks));
  } catch {
    return null;
  }
}

const buckets = new Map();
const windowMs = 10 * 60_000;
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) if (bucket.until <= now) buckets.delete(key);
}, 60_000).unref();

function limited(req, res, scope, limit) {
  const address = (env.TRUST_PROXY === '1' && req.headers['x-real-ip']) || req.socket.remoteAddress;
  const key = `${scope}:${address}`;
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || bucket.until <= now) {
    bucket = { until: now + windowMs, count: 0 };
    if (buckets.size < 20_000 || buckets.has(key)) buckets.set(key, bucket);
  }
  if (!buckets.has(key) || ++bucket.count > limit) {
    res.setHeader('Retry-After', String(Math.ceil((bucket.until - now) / 1000)));
    reply(res, 429, { error: 'rate_limit' });
    return true;
  }
  return false;
}

function pageNumber(value, fallback, min, max) {
  const number = Number(value ?? fallback);
  return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
}

function csvCell(value) {
  const str = String(value);
  const text = /^[=+\-@\t\r\n]/.test(str) ? "'" + str : str;
  return '"' + text.replaceAll('"', '""') + '"';
}

async function handle(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  const { pathname, searchParams } = new URL(req.url, origin);
  const get = req.method === 'GET';
  const post = req.method === 'POST';
  const requestOrigin = ipOrigin && req.headers.host === launchIp ? ipOrigin : origin;
  const googleAvailable = googleEnabled && requestOrigin === origin;
  if (post && req.headers.origin !== requestOrigin) return reply(res, 403, { error: 'origin' });

  if ((get || req.method === 'HEAD') && assets.has(pathname)) {
    const { type, body: contents } = assets.get(pathname);
    if (pathname.startsWith('/admin')) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.writeHead(200, { 'Content-Type': type });
    return res.end(get ? contents : undefined);
  }
  if (get && pathname === '/healthz') {
    db.prepare('SELECT 1').get();
    return reply(res, 200, { ok: true });
  }
  if (get && pathname === '/api/campaign') {
    return reply(res, 200, {
      total: total(db), googleEnabled: googleAvailable, closed: Date.now() >= +endAt,
      endAt, saleAt
    });
  }
  if (post && pathname === '/api/registrations') {
    if (limited(req, res, 'registration', 12)) return;
    const input = await body(req);
    if (Date.now() >= +endAt) return reply(res, 409, { error: 'closed' });
    const email = normalizeEmail(input?.email);
    if (!email) return reply(res, 400, { error: 'invalid_email' });
    register(db, email);
    return reply(res, 200, { ok: true, total: total(db) });
  }

  if (post && pathname === '/auth/google/start') {
    if (limited(req, res, 'google', 15)) return;
    if (!googleAvailable || Date.now() >= +endAt) return reply(res, 409, { error: 'unavailable' });
    const { url, ...state } = startGoogle(env.GOOGLE_CLIENT_ID, callback);
    cookie(res, oauthName, seal({ ...state, expires: Date.now() + windowMs }), 600);
    return reply(res, 200, { url });
  }
  if (get && pathname === '/auth/google/callback') {
    const state = unseal(cookieValue(req, oauthName));
    cookie(res, oauthName, '', 0);
    const code = searchParams.get('code');
    if (!googleAvailable || !state || !code || searchParams.get('state') !== state.state) {
      return googleResult(res, 'google-error');
    }
    if (Date.now() >= +endAt) return googleResult(res, 'closed');
    try {
      const { email, subject } = await finishGoogle({
        clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, callback, code, state
      });
      if (Date.now() >= +endAt) return googleResult(res, 'closed');
      register(db, email, subject);
      return googleResult(res, 'success');
    } catch {
      console.error('Google reservation could not be completed');
      return googleResult(res, 'google-error');
    }
  }
  if (get && pathname === '/api/reservation-result') {
    const result = unseal(cookieValue(req, resultName))?.result;
    cookie(res, resultName, '', 0);
    return reply(res, 200, { result: result || 'google-error' });
  }

  if (post && pathname === '/api/admin/login') {
    if (!adminHash) return reply(res, 503, { error: 'disabled' });
    if (limited(req, res, 'admin', 8)) return;
    const input = await body(req);
    if (typeof input?.password !== 'string' || input.password.length > 512) {
      return reply(res, 401, { error: 'invalid_credentials' });
    }
    const [salt, expected] = adminHash.split(':');
    const actual = (await derive(input.password, Buffer.from(salt, 'hex'), 64)).toString('hex');
    if (!equal(actual, expected)) return reply(res, 401, { error: 'invalid_credentials' });
    const token = randomBytes(32).toString('base64url');
    const age = 8 * 3600;
    db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ? OR token_hash = ?')
      .run(Date.now(), hash(cookieValue(req, sessionName)));
    db.prepare('INSERT INTO admin_sessions VALUES (?, ?)').run(hash(token), Date.now() + age * 1000);
    cookie(res, sessionName, token, age);
    return reply(res, 200, { ok: true });
  }
  if (pathname.startsWith('/api/admin/')) {
    const tokenHash = hash(cookieValue(req, sessionName));
    if (!adminHash || !db.prepare('SELECT 1 FROM admin_sessions WHERE token_hash = ? AND expires_at > ?')
      .get(tokenHash, Date.now())) return reply(res, 401, { error: 'unauthorized' });
    if (post && pathname === '/api/admin/logout') {
      db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(tokenHash);
      cookie(res, sessionName, '', 0);
      return reply(res, 200, { ok: true });
    }
    if (get && pathname === '/api/admin/stats') {
      return reply(res, 200, statistics(db, pageNumber(searchParams.get('days'), 30, 1, 90)));
    }
    if (get && pathname === '/api/admin/registrations') {
      const perPage = 25;
      const page = pageNumber(searchParams.get('page'), 1, 1, 1_000_000);
      const count = total(db);
      const rows = db.prepare(`SELECT id, email, source, created_at AS createdAt,
        google_subject IS NOT NULL AS googleVerified FROM registrations ORDER BY id DESC LIMIT ? OFFSET ?`)
        .all(perPage, (page - 1) * perPage);
      return reply(res, 200, { rows, page, perPage, total: count });
    }
    if (get && pathname === '/api/admin/export.csv') {
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="ucloud-one-registrations.csv"'
      });
      res.write('\uFEFFid,email,source,google_verified,created_at_utc\r\n');
      const rows = db.prepare(`SELECT id, email, source, google_subject IS NOT NULL AS verified,
        created_at AS createdAt FROM registrations ORDER BY id`).iterate();
      for (const row of rows) {
        if (!res.write([row.id, row.email, row.source, row.verified, new Date(row.createdAt).toISOString()]
          .map(csvCell).join(',') + '\r\n')) {
          const drained = await new Promise(resolve => {
            const finish = value => {
              res.off('drain', onDrain);
              res.off('close', onClose);
              resolve(value);
            };
            const onDrain = () => finish(true);
            const onClose = () => finish(false);
            res.once('drain', onDrain);
            res.once('close', onClose);
          });
          if (!drained) return;
        }
      }
      return res.end();
    }
  }
  return reply(res, 404, { error: 'not_found' });
}

const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000, maxHeaderSize: 8192 }, (req, res) => {
  handle(req, res).catch(error => {
    if (!error.status) console.error('Request failed:', req.method, error.code || error.name);
    if (res.headersSent) res.destroy();
    else reply(res, error.status || 500, { error: 'request_failed' });
  });
});
server.listen(Number(env.PORT || 3000), env.LISTEN_HOST || '127.0.0.1', () => {
  console.log(`Listening for ${origin}`);
});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => server.close(() => db.close()));
}
