// ---------------------------------------------------------------------------
// Connexion Google et jetons de session pour JARVIS
//
// Vérifie les jetons d'identité Google (Google Identity Services) avec les
// clés publiques de Google (RS256), puis émet un jeton de session signé en
// HMAC-SHA256 (valable 7 jours). Aucune dépendance externe, aucun jeton
// journalisé.
// ---------------------------------------------------------------------------

import { createHmac, createPublicKey, randomBytes, timingSafeEqual, verify, type KeyObject } from 'node:crypto';

const DEFAULT_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const CERTS_DEFAULT_TTL_MS = 60 * 60 * 1000;
const CERTS_MAX_TTL_MS = 24 * 60 * 60 * 1000;
const CLOCK_SKEW_SECONDS = 60;
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function parseJsonPart(part: string): Record<string, unknown> | null {
  try {
    const decoded = Buffer.from(part, 'base64url').toString('utf8');
    const parsed = JSON.parse(decoded) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// --- Clés publiques Google ---------------------------------------------------

interface KeyCache {
  keys: Map<string, KeyObject>;
  expiresAt: number;
}

let keyCache: KeyCache | null = null;
let pendingKeys: Promise<KeyCache> | null = null;

function certsUrl(): string {
  return (process.env.GOOGLE_CERTS_URL ?? '').trim() || DEFAULT_CERTS_URL;
}

function cacheTtlMs(response: Response): number {
  const header = response.headers.get('cache-control') ?? '';
  const match = /max-age=(\d+)/i.exec(header);
  if (!match) return CERTS_DEFAULT_TTL_MS;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return CERTS_DEFAULT_TTL_MS;
  return Math.min(CERTS_MAX_TTL_MS, seconds * 1000);
}

async function downloadKeys(): Promise<KeyCache> {
  let response: Response;
  try {
    response = await fetch(certsUrl(), {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new Error('Clés publiques Google injoignables.');
  }
  if (!response.ok) throw new Error(`Clés publiques Google : réponse HTTP ${response.status}.`);
  let data: { keys?: Array<Record<string, unknown>> };
  try {
    data = (await response.json()) as typeof data;
  } catch {
    throw new Error('Clés publiques Google illisibles.');
  }
  const keys = new Map<string, KeyObject>();
  for (const raw of Array.isArray(data.keys) ? data.keys : []) {
    if (!raw || typeof raw !== 'object') continue;
    const kid = typeof raw.kid === 'string' ? raw.kid : '';
    if (!kid) continue;
    if (raw.kty !== 'RSA') continue;
    if (raw.alg && raw.alg !== 'RS256') continue;
    if (raw.use && raw.use !== 'sig') continue;
    try {
      keys.set(kid, createPublicKey({ key: raw as unknown as JsonWebKey, format: 'jwk' }));
    } catch {
      // Clé illisible : ignorée.
    }
  }
  if (keys.size === 0) throw new Error('Aucune clé publique Google exploitable.');
  return { keys, expiresAt: Date.now() + cacheTtlMs(response) };
}

function getKeys(forceRefresh: boolean): Promise<KeyCache> {
  if (!forceRefresh && keyCache && keyCache.expiresAt > Date.now()) return Promise.resolve(keyCache);
  if (!pendingKeys) {
    pendingKeys = downloadKeys()
      .then((fresh) => {
        keyCache = fresh;
        return fresh;
      })
      .finally(() => {
        pendingKeys = null;
      });
  }
  return pendingKeys;
}

// --- Vérification du jeton d'identité Google ---------------------------------

export type GoogleTokenResult =
  | { ok: true; email: string }
  | { ok: false; reason: string };

export async function verifyGoogleIdToken(
  credential: string,
  options: { clientId: string; allowedEmail: string },
): Promise<GoogleTokenResult> {
  const clientId = options.clientId.trim();
  const allowedEmail = options.allowedEmail.trim().toLowerCase();
  if (!clientId || !allowedEmail) {
    return { ok: false, reason: 'Connexion Google non configurée sur le backend.' };
  }
  if (typeof credential !== 'string' || !credential.trim()) {
    return { ok: false, reason: 'Jeton d’identité Google manquant.' };
  }
  const parts = credential.trim().split('.');
  if (parts.length !== 3) return { ok: false, reason: 'Jeton Google invalide.' };
  const [headerPart, payloadPart, signaturePart] = parts;
  const header = parseJsonPart(headerPart);
  const payload = parseJsonPart(payloadPart);
  if (!header || !payload) return { ok: false, reason: 'Jeton Google illisible.' };
  if (header.alg !== 'RS256') return { ok: false, reason: 'Algorithme du jeton Google refusé.' };
  const kid = typeof header.kid === 'string' ? header.kid : '';
  if (!kid) return { ok: false, reason: 'Clé du jeton Google absente.' };

  let signature: Buffer;
  try {
    signature = Buffer.from(signaturePart, 'base64url');
  } catch {
    return { ok: false, reason: 'Signature du jeton Google illisible.' };
  }
  const signedData = Buffer.from(`${headerPart}.${payloadPart}`, 'utf8');

  let verified = false;
  try {
    let cache = await getKeys(false);
    let key = cache.keys.get(kid);
    // Clé inconnue : rotation possible, on recharge une fois les clés publiques.
    if (!key) {
      cache = await getKeys(true);
      key = cache.keys.get(kid);
    }
    if (!key) return { ok: false, reason: 'Clé de signature Google inconnue.' };
    verified = verify('RSA-SHA256', signedData, key, signature);
  } catch {
    return { ok: false, reason: 'Vérification de la signature Google impossible.' };
  }
  if (!verified) return { ok: false, reason: 'Signature du jeton Google falsifiée.' };

  const now = Math.floor(Date.now() / 1000);
  const issuer = typeof payload.iss === 'string' ? payload.iss : '';
  if (issuer !== 'accounts.google.com' && issuer !== 'https://accounts.google.com') {
    return { ok: false, reason: 'Émetteur du jeton Google refusé.' };
  }
  const audience = payload.aud;
  const audienceOk = typeof audience === 'string' ? audience === clientId : Array.isArray(audience) && audience.includes(clientId);
  if (!audienceOk) return { ok: false, reason: 'Jeton Google émis pour une autre application.' };

  const exp = typeof payload.exp === 'number' ? payload.exp : NaN;
  if (!Number.isFinite(exp)) return { ok: false, reason: 'Expiration du jeton Google absente.' };
  if (exp <= now) return { ok: false, reason: 'Jeton Google expiré.' };
  const iat = typeof payload.iat === 'number' ? payload.iat : NaN;
  if (Number.isFinite(iat) && iat > now + CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: 'Date d’émission du jeton Google invalide.' };
  }

  if (payload.email_verified !== true) {
    return { ok: false, reason: 'Adresse e-mail Google non vérifiée.' };
  }
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!email || email !== allowedEmail) {
    return { ok: false, reason: 'Compte Google non autorisé.' };
  }
  return { ok: true, email };
}

// --- Jeton de session (HMAC-SHA256) ------------------------------------------

function hmac(secret: string, data: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

/** Indique si SESSION_SECRET a au moins 32 octets. */
export function isSessionSecretValid(secret: string): boolean {
  return Buffer.byteLength((secret ?? '').trim(), 'utf8') >= 32;
}

export function createSessionToken(secret: string, now = Date.now()): { token: string; expiresAt: string } {
  const issuedAt = Math.floor(now / 1000);
  const header = base64urlJson({ alg: 'HS256', typ: 'JWT' });
  const payload = base64urlJson({
    sub: 'jarvis-session',
    iat: issuedAt,
    exp: issuedAt + SESSION_TTL_SECONDS,
    jti: randomBytes(12).toString('hex'),
  });
  const signature = hmac(secret, `${header}.${payload}`);
  return {
    token: `${header}.${payload}.${signature}`,
    expiresAt: new Date((issuedAt + SESSION_TTL_SECONDS) * 1000).toISOString(),
  };
}

export function verifySessionToken(token: string, secret: string, now = Date.now()): boolean {
  if (!token || !isSessionSecretValid(secret)) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [headerPart, payloadPart, signaturePart] = parts;
  const header = parseJsonPart(headerPart);
  if (!header || header.alg !== 'HS256') return false;
  const expected = hmac(secret, `${headerPart}.${payloadPart}`);
  const left = Buffer.from(signaturePart, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  if (left.length !== right.length || !timingSafeEqual(left, right)) return false;
  const payload = parseJsonPart(payloadPart);
  if (!payload) return false;
  const exp = typeof payload.exp === 'number' ? payload.exp : NaN;
  const nowSeconds = Math.floor(now / 1000);
  if (!Number.isFinite(exp) || exp <= nowSeconds) return false;
  if (payload.sub !== 'jarvis-session') return false;
  return true;
}
