import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { normalizeEmail } from './database.mjs';

const authorizationUrl = 'https://accounts.google.com/o/oauth2/v2/auth';
const tokenUrl = 'https://oauth2.googleapis.com/token';
const jwksUrl = 'https://www.googleapis.com/oauth2/v3/certs';
let cache;

export function startGoogle(clientId, callback) {
  const state = randomBytes(32).toString('base64url');
  const nonce = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callback,
    response_type: 'code',
    scope: 'openid email',
    state,
    nonce,
    prompt: 'select_account',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256'
  });
  return { url: `${authorizationUrl}?${params}`, state, nonce, verifier };
}

async function googleKey(kid) {
  if (!cache || cache.expires <= Date.now()) {
    const response = await fetch(jwksUrl, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Google key service unavailable');
    const { keys } = await response.json();
    const seconds = Number(response.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1] ?? 300);
    cache = { keys, expires: Date.now() + Math.min(seconds, 3600) * 1000 };
  }
  const key = cache.keys.find(value => value.kid === kid && value.kty === 'RSA' && value.use === 'sig');
  if (!key) throw new Error('Unknown Google signing key');
  return createPublicKey({ key, format: 'jwk' });
}

export async function finishGoogle({ clientId, clientSecret, callback, code, state }) {
  const response = await fetch(tokenUrl, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: clientId, client_secret: clientSecret, redirect_uri: callback,
      code, grant_type: 'authorization_code', code_verifier: state.verifier
    }),
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error('Google code exchange failed');
  const { id_token: token } = await response.json();
  const parts = token?.split('.');
  if (parts?.length !== 3) throw new Error('Invalid Google ID token');
  const [header, payload, signature] = parts;
  const { alg, kid } = JSON.parse(Buffer.from(header, 'base64url'));
  if (alg !== 'RS256' || typeof kid !== 'string' || !verify('RSA-SHA256',
    Buffer.from(`${header}.${payload}`), await googleKey(kid), Buffer.from(signature, 'base64url'))) {
    throw new Error('Invalid Google signature');
  }
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  const email = normalizeEmail(claims.email);
  const now = Date.now() / 1000;
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss) ||
    claims.aud !== clientId || (claims.azp && claims.azp !== clientId) ||
    !Number.isFinite(claims.exp) || !Number.isFinite(claims.iat) ||
    claims.exp <= now || claims.iat > now + 60 || claims.nonce !== state.nonce ||
    claims.email_verified !== true || !email ||
    typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) {
    throw new Error('Invalid Google identity claims');
  }
  return { email, subject: claims.sub };
}
