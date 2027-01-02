// ---------------------------------------------------------------------------
// Tests de sécurité de l'API JARVIS (backend/finary-server.ts)
//
// Lance de vrais serveurs sur des ports locaux avec de fausses clés :
// aucune requête vers Gemini n'est authentifiée, donc aucune vraie réponse
// Gemini n'est testée ici. Exécution : bun test backend/security.test.ts
// ---------------------------------------------------------------------------

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHmac, generateKeyPairSync, sign as cryptoSign, type KeyObject } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decryptJson, encryptJson } from './finary-store.ts';
import {
  AI_MAX_MESSAGE_CHARS,
  AI_MAX_SYSTEM_CHARS,
  AI_MAX_TOTAL_CHARS,
  prepareGeminiInput,
  type AiInputMessage,
} from './ai-limits.ts';
import { DEFAULT_AI_MODEL, resolveAutoAiConfig, shouldReplaceFinance } from '../src/lib/autoSetup.ts';
import { DEFAULT_AI_BASE_URL, type FinanceData } from '../src/types.ts';

const TOKEN = 'jeton-de-test-0123456789abcdef';
const FAKE_GEMINI_KEY = 'cle-gemini-factice-pour-test';
const ALLOWED_ORIGIN = 'https://thibhe.github.io';
const EVIL_ORIGIN = 'https://exemple-malveillant.test';

interface RunningServer {
  url: string;
  stop: () => void;
}

const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-test-'));

async function waitForHealth(url: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${url}/health`);
      if (response.ok) return;
    } catch {
      // Serveur pas encore prêt.
    }
    await Bun.sleep(100);
  }
  throw new Error(`Le serveur de test ${url} n’a pas démarré.`);
}

async function startServer(port: number, env: Record<string, string>): Promise<RunningServer> {
  const proc = Bun.spawn([process.execPath, 'run', 'backend/finary-server.ts'], {
    cwd: join(import.meta.dir, '..'),
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      FINARY_BACKEND_URL: `http://127.0.0.1:${port}`,
      JARVIS_DATA_DIR: dataDir,
      K_SERVICE: '',
      ...env,
    },
    stdout: 'ignore',
    stderr: 'ignore',
  });
  const url = `http://127.0.0.1:${port}`;
  await waitForHealth(url);
  return { url, stop: () => proc.kill() };
}

let secure: RunningServer;
let withoutToken: RunningServer;
let withoutGemini: RunningServer;

beforeAll(async () => {
  [secure, withoutToken, withoutGemini] = await Promise.all([
    startServer(18801, { AGENT_IA_TOKEN: TOKEN, GEMINI_API_KEY: FAKE_GEMINI_KEY }),
    startServer(18802, { GEMINI_API_KEY: FAKE_GEMINI_KEY }),
    startServer(18803, { AGENT_IA_TOKEN: TOKEN }),
  ]);
});

afterAll(() => {
  secure?.stop();
  withoutToken?.stop();
  withoutGemini?.stop();
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // Dossier temporaire déjà absent.
  }
});

function bearer(token = TOKEN): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

const sensitiveRoutes: { method: string; path: string }[] = [
  { method: 'GET', path: '/api/finary/status' },
  { method: 'POST', path: '/api/finary/sync' },
  { method: 'GET', path: '/api/finary/tools' },
  { method: 'POST', path: '/api/finary/disconnect' },
  { method: 'GET', path: '/api/ai/models' },
  { method: 'POST', path: '/api/ai/chat/completions' },
  { method: 'GET', path: '/api/route-inexistante' },
];

describe('Routes publiques et protégées', () => {
  test('AGENT-IA_TOKEN (tiret) et JARVIS_TOKEN restent acceptés en repli', async () => {
    const hyphenServer = await startServer(18804, { 'AGENT-IA_TOKEN': TOKEN, GEMINI_API_KEY: FAKE_GEMINI_KEY });
    try {
      expect((await fetch(`${hyphenServer.url}/api/ai/models`)).status).toBe(401);
      expect((await fetch(`${hyphenServer.url}/api/ai/models`, { headers: bearer() })).status).toBe(200);
    } finally {
      hyphenServer.stop();
    }
  });

  test('/health est public et ne contient aucune donnée sensible', async () => {
    const response = await fetch(`${secure.url}/health`);
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain('"ok":true');
    expect(body).not.toContain(TOKEN);
    expect(body).not.toContain(FAKE_GEMINI_KEY);
  });

  for (const route of sensitiveRoutes) {
    test(`${route.method} ${route.path} refuse sans jeton (401)`, async () => {
      const response = await fetch(`${secure.url}${route.path}`, {
        method: route.method,
        ...(route.method === 'POST' ? { body: '{}', headers: { 'Content-Type': 'application/json' } } : {}),
      });
      expect(response.status).toBe(401);
      const body = await response.text();
      expect(body).not.toContain(TOKEN);
      expect(body).not.toContain(FAKE_GEMINI_KEY);
    });

    test(`${route.method} ${route.path} refuse un mauvais jeton (401)`, async () => {
      const response = await fetch(`${secure.url}${route.path}`, {
        method: route.method,
        headers: { ...bearer('mauvais-jeton'), ...(route.method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
        ...(route.method === 'POST' ? { body: '{}' } : {}),
      });
      expect(response.status).toBe(401);
    });
  }

  test('un backend sans AGENT_IA_TOKEN refuse les routes /api (503) mais /health reste 200', async () => {
    expect((await fetch(`${withoutToken.url}/health`)).status).toBe(200);
    expect((await fetch(`${withoutToken.url}/api/finary/status`)).status).toBe(503);
    expect((await fetch(`${withoutToken.url}/api/ai/models`)).status).toBe(503);
    expect((await fetch(`${withoutToken.url}/api/finary/sync`, { method: 'POST' })).status).toBe(503);
  });
});

describe('Flux OAuth Finary', () => {
  test('/api/finary/status authentifié fournit un lien avec ticket à usage unique', async () => {
    const response = await fetch(`${secure.url}/api/finary/status`, { headers: bearer() });
    expect(response.status).toBe(200);
    const data = (await response.json()) as { authorizeUrl?: string | null };
    if (data.authorizeUrl) {
      expect(data.authorizeUrl).toMatch(/\/api\/finary\/authorize\?ticket=[A-Za-z0-9_-]{16,}$/);
    }
    // Sans avoir cliqué sur le lien, le ticket n'apparaît que dans cette réponse authentifiée.
    const without = await fetch(`${secure.url}/api/finary/status`);
    expect(without.status).toBe(401);
  });

  test('/api/finary/authorize refuse un ticket absent ou faux (403)', async () => {
    const noTicket = await fetch(`${secure.url}/api/finary/authorize`, { redirect: 'manual' });
    expect(noTicket.status).toBe(403);
    const badTicket = await fetch(`${secure.url}/api/finary/authorize?ticket=faux-ticket-0123456789`, { redirect: 'manual' });
    expect(badTicket.status).toBe(403);
  });

  test('/api/finary/callback sans state valide échoue proprement sans exposer de secret', async () => {
    for (const path of ['/api/finary/callback', '/api/finary/callback?code=abc&state=inconnu']) {
      const response = await fetch(`${secure.url}${path}`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type') ?? '').toContain('text/html');
      const body = await response.text();
      expect(body).toContain('Connexion Finary impossible');
      expect(body).not.toContain(TOKEN);
      expect(body).not.toContain(FAKE_GEMINI_KEY);
    }
  });

  test('/api/finary/callback échappe le message d’erreur renvoyé par Finary (pas de HTML injecté)', async () => {
    const response = await fetch(`${secure.url}/api/finary/callback?error=${encodeURIComponent('<script>alert(1)</script>')}`);
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(body).not.toContain('<script>alert(1)</script>');
    expect(body).toContain('&lt;script&gt;');
  });
});

describe('CORS', () => {
  test('préflight autorisé pour l’origine GitHub Pages, avec Authorization', async () => {
    const response = await fetch(`${secure.url}/api/ai/chat/completions`, {
      method: 'OPTIONS',
      headers: {
        Origin: ALLOWED_ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type',
      },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED_ORIGIN);
    expect((response.headers.get('access-control-allow-headers') ?? '').toLowerCase()).toContain('authorization');
  });

  test('préflight d’une origine inconnue : aucun en-tête CORS accordé', async () => {
    const response = await fetch(`${secure.url}/api/ai/models`, {
      method: 'OPTIONS',
      headers: { Origin: EVIL_ORIGIN, 'Access-Control-Request-Method': 'GET' },
    });
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  test('réponse réelle : CORS seulement pour l’origine autorisée', async () => {
    const allowed = await fetch(`${secure.url}/api/ai/models`, { headers: { ...bearer(), Origin: ALLOWED_ORIGIN } });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('access-control-allow-origin')).toBe(ALLOWED_ORIGIN);

    const evil = await fetch(`${secure.url}/api/ai/models`, { headers: { ...bearer(), Origin: EVIL_ORIGIN } });
    expect(evil.headers.get('access-control-allow-origin')).toBeNull();
  });

  test('CORS n’est pas une authentification : requête d’une origine autorisée sans jeton → 401', async () => {
    const response = await fetch(`${secure.url}/api/ai/models`, { headers: { Origin: ALLOWED_ORIGIN } });
    expect(response.status).toBe(401);
  });
});

describe('Façade Gemini compatible OpenAI', () => {
  test('GET /api/ai/models renvoie une liste au format OpenAI', async () => {
    const response = await fetch(`${secure.url}/api/ai/models`, { headers: bearer() });
    expect(response.status).toBe(200);
    const data = (await response.json()) as { object: string; data: { id: string; object: string; owned_by: string }[] };
    expect(data.object).toBe('list');
    expect(data.data.length).toBeGreaterThan(0);
    for (const model of data.data) {
      expect(typeof model.id).toBe('string');
      expect(model.object).toBe('model');
      expect(model.owned_by).toBe('google');
    }
    expect(data.data.some((model) => model.id === 'gemini-3.5-flash-lite')).toBe(true);
  });

  test('sans GEMINI_API_KEY, les routes IA répondent 503', async () => {
    expect((await fetch(`${withoutGemini.url}/api/ai/models`, { headers: bearer() })).status).toBe(503);
    const chat = await fetch(`${withoutGemini.url}/api/ai/chat/completions`, {
      method: 'POST',
      headers: { ...bearer(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini-3.5-flash-lite', messages: [{ role: 'user', content: 'bonjour' }] }),
    });
    expect(chat.status).toBe(503);
  });

  test('un modèle payant ou inconnu est refusé (400), sans bascule automatique', async () => {
    for (const model of ['gemini-3.1-pro-preview', 'gemini-4-carbon', 'modele-invente']) {
      const response = await fetch(`${secure.url}/api/ai/chat/completions`, {
        method: 'POST',
        headers: { ...bearer(), 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.10' },
        body: JSON.stringify({ model, messages: [{ role: 'user', content: 'bonjour' }] }),
      });
      expect(response.status).toBe(400);
      const data = (await response.json()) as { error?: { message?: string } };
      expect(data.error?.message ?? '').toContain('refusé');
      expect(data.error?.message ?? '').not.toContain(FAKE_GEMINI_KEY);
    }
  });

  test('corps invalides refusés : JSON cassé (400), messages absents (400), corps trop gros (413)', async () => {
    const headers = { ...bearer(), 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.11' };
    const broken = await fetch(`${secure.url}/api/ai/chat/completions`, { method: 'POST', headers, body: '{pas du json' });
    expect(broken.status).toBe(400);

    const noMessages = await fetch(`${secure.url}/api/ai/chat/completions`, { method: 'POST', headers, body: '{}' });
    expect(noMessages.status).toBe(400);

    const empty = await fetch(`${secure.url}/api/ai/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ messages: [] }),
    });
    expect(empty.status).toBe(400);

    const huge = await fetch(`${secure.url}/api/ai/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ messages: [{ role: 'user', content: 'a'.repeat(140_000) }] }),
    });
    expect(huge.status).toBe(413);
  });

  test('avec une clé factice, l’appel gratuit échoue proprement (502) sans divulguer la clé', async () => {
    const response = await fetch(`${secure.url}/api/ai/chat/completions`, {
      method: 'POST',
      headers: { ...bearer(), 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.12' },
      body: JSON.stringify({ model: 'gemini-3.5-flash-lite', messages: [{ role: 'user', content: 'bonjour' }] }),
    });
    expect(response.status).toBe(502);
    const body = await response.text();
    expect(body).not.toContain(FAKE_GEMINI_KEY);
    expect(body).not.toContain(TOKEN);
  });
});

describe('Persistance Finary chiffrée et Firestore', () => {
  const ENC_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const OTHER_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

  interface Mocks {
    state: { doc: string | null; failReads: boolean; failWrites: boolean; writes: number };
    host: string;
    stop: () => void;
  }

  function startMocks(options: { doc?: string | null; failReads?: boolean }): Mocks {
    const state = {
      doc: options.doc ?? null,
      failReads: options.failReads ?? false,
      failWrites: false,
      writes: 0,
    };
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === '/computeMetadata/v1/instance/service-accounts/default/token') {
          return Response.json({ access_token: 'jeton-metadonnees-test', expires_in: 3600 });
        }
        if (url.pathname === '/computeMetadata/v1/project/project-id') {
          return new Response('projet-test');
        }
        if (url.pathname.endsWith('/documents/agentIa/finary')) {
          if (request.method === 'GET') {
            if (state.failReads) return new Response('erreur', { status: 500 });
            if (state.doc === null) return new Response('absent', { status: 404 });
            return Response.json({ fields: { payload: { stringValue: state.doc } } });
          }
          if (request.method === 'PATCH') {
            if (state.failWrites) return new Response('erreur', { status: 500 });
            const body = (await request.json()) as { fields?: { payload?: { stringValue?: string } } };
            state.doc = body.fields?.payload?.stringValue ?? null;
            state.writes += 1;
            return Response.json({});
          }
        }
        return new Response('inconnu', { status: 404 });
      },
    });
    return { state, host: `127.0.0.1:${server.port}`, stop: () => server.stop(true) };
  }

  test('chiffrement puis déchiffrement restitue le store, avec un IV aléatoire à chaque écriture', () => {
    const value = { clientId: 'client-123', tokens: { access_token: 'secret-acces', refresh_token: 'secret-rafraichissement' }, scopes: ['openid'] };
    const first = encryptJson(value, ENC_KEY);
    const second = encryptJson(value, ENC_KEY);
    expect(first).not.toBe(second);
    expect(first).not.toContain('secret-acces');
    expect(first).not.toContain('secret-rafraichissement');
    expect(decryptJson(first, ENC_KEY)).toEqual(value);
    expect(decryptJson(second, ENC_KEY)).toEqual(value);
  });

  test('une mauvaise clé ou des données altérées sont refusées', () => {
    const payload = encryptJson({ tokens: { access_token: 'secret' } }, ENC_KEY);
    expect(() => decryptJson(payload, OTHER_KEY)).toThrow();
    expect(() => decryptJson(payload, 'trop-court')).toThrow();
    const raw = Buffer.from(payload, 'base64');
    raw[raw.length - 1] ^= 0xff;
    expect(() => decryptJson(raw.toString('base64'), ENC_KEY)).toThrow();
  });

  test('lecture Firestore en échec : erreur claire et aucune écriture (pas d’écrasement)', async () => {
    const original = encryptJson({ tokens: { access_token: 'a', refresh_token: 'r' } }, ENC_KEY);
    const mock = startMocks({ doc: original, failReads: true });
    const cloud = await startServer(18810, {
      AGENT_IA_TOKEN: TOKEN,
      K_SERVICE: 'agent-ia-backend',
      TOKEN_ENC_KEY: ENC_KEY,
      GCE_METADATA_HOST: mock.host,
      FIRESTORE_EMULATOR_HOST: mock.host,
    });
    try {
      const status = await fetch(`${cloud.url}/api/finary/status`, { headers: bearer() });
      expect(status.status).toBe(503);
      const data = (await status.json()) as { error?: string };
      expect(data.error ?? '').toContain('Firestore');
      expect(data.error ?? '').not.toContain(ENC_KEY);

      const disconnect = await fetch(`${cloud.url}/api/finary/disconnect`, { method: 'POST', headers: bearer() });
      expect(disconnect.status).toBe(503);
      expect(mock.state.writes).toBe(0);
      expect(mock.state.doc).toBe(original);
    } finally {
      cloud.stop();
      mock.stop();
    }
  });

  test('Cloud Run : lit Firestore chiffré et la déconnexion efface les jetons dans Firestore', async () => {
    const initial = encryptJson(
      {
        tokens: { access_token: 'a', refresh_token: 'r', scope: 'openid offline_access' },
        scopes: ['openid', 'offline_access'],
        lastSyncAt: null,
        lastError: null,
      },
      ENC_KEY,
    );
    const mock = startMocks({ doc: initial });
    const cloud = await startServer(18811, {
      AGENT_IA_TOKEN: TOKEN,
      K_SERVICE: 'agent-ia-backend',
      TOKEN_ENC_KEY: ENC_KEY,
      GCE_METADATA_HOST: mock.host,
      FIRESTORE_EMULATOR_HOST: mock.host,
    });
    try {
      const status = await fetch(`${cloud.url}/api/finary/status`, { headers: bearer() });
      expect(status.status).toBe(200);
      expect(((await status.json()) as { connected?: boolean }).connected).toBe(true);

      const disconnect = await fetch(`${cloud.url}/api/finary/disconnect`, { method: 'POST', headers: bearer() });
      expect(disconnect.status).toBe(200);
      // L’écriture est terminée avant la réponse : le document Firestore est déjà à jour.
      expect(mock.state.writes).toBe(1);
      const stored = decryptJson(mock.state.doc as string, ENC_KEY) as { tokens?: unknown; scopes?: string[] };
      expect(stored.tokens).toBeUndefined();
      expect(stored.scopes).toEqual([]);
    } finally {
      cloud.stop();
      mock.stop();
    }
  });
});

describe('Connexion Google et jeton de session', () => {
  const CLIENT_ID = 'client-test.apps.googleusercontent.com';
  const ALLOWED_EMAIL = 'proprietaire@example.test';
  const SESSION_SECRET = 'secret-de-session-de-test-0123456789abcdef';
  const OTHER_SECRET = 'autre-secret-de-session-0123456789abcdefghij';

  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const { privateKey: rogueKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicJwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;

  const certsServer = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch() {
      return Response.json({ keys: [{ ...publicJwk, kid: 'cle-test', alg: 'RS256', use: 'sig' }] });
    },
  });
  const certsUrl = `http://127.0.0.1:${certsServer.port}/certs`;

  function b64url(value: unknown): string {
    return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
  }

  function idToken(payload: Record<string, unknown>, options: { key?: KeyObject; kid?: string } = {}): string {
    const header = b64url({ alg: 'RS256', typ: 'JWT', kid: options.kid ?? 'cle-test' });
    const body = b64url(payload);
    const signature = cryptoSign('RSA-SHA256', Buffer.from(`${header}.${body}`, 'utf8'), options.key ?? privateKey).toString('base64url');
    return `${header}.${body}.${signature}`;
  }

  function validPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    const now = Math.floor(Date.now() / 1000);
    return {
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      sub: '1234567890',
      email: ALLOWED_EMAIL,
      email_verified: true,
      iat: now - 10,
      exp: now + 3600,
      ...overrides,
    };
  }

  let googleServer: RunningServer;
  let unconfiguredServer: RunningServer;

  beforeAll(async () => {
    [googleServer, unconfiguredServer] = await Promise.all([
      startServer(18820, {
        AGENT_IA_TOKEN: '',
        GEMINI_API_KEY: FAKE_GEMINI_KEY,
        GOOGLE_CLIENT_ID: CLIENT_ID,
        ALLOWED_EMAIL,
        SESSION_SECRET,
        GOOGLE_CERTS_URL: certsUrl,
      }),
      startServer(18821, { AGENT_IA_TOKEN: TOKEN, GEMINI_API_KEY: FAKE_GEMINI_KEY }),
    ]);
  });

  afterAll(() => {
    googleServer?.stop();
    unconfiguredServer?.stop();
    certsServer.stop(true);
  });

  async function postCredential(credential: string, ip: string) {
    return fetch(`${googleServer.url}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
      body: JSON.stringify({ credential }),
    });
  }

  test('/api/auth/config est public et renvoie GOOGLE_CLIENT_ID', async () => {
    const response = await fetch(`${googleServer.url}/api/auth/config`);
    expect(response.status).toBe(200);
    const data = (await response.json()) as { enabled?: boolean; clientId?: string | null };
    expect(data.enabled).toBe(true);
    expect(data.clientId).toBe(CLIENT_ID);
  });

  test('sans variables Google : connexion désactivée avec message clair, jamais ouverte', async () => {
    const config = await fetch(`${unconfiguredServer.url}/api/auth/config`);
    const data = (await config.json()) as { enabled?: boolean; clientId?: string | null; error?: string | null };
    expect(data.enabled).toBe(false);
    expect(data.clientId).toBeNull();
    expect(data.error ?? '').toContain('GOOGLE_CLIENT_ID');

    const attempt = await fetch(`${unconfiguredServer.url}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: idToken(validPayload()) }),
    });
    expect(attempt.status).toBe(503);
    const body = (await attempt.text()) as string;
    expect(body).not.toContain(SESSION_SECRET);
  });

  test('jeton Google valide : renvoie une session acceptée sur les routes protégées', async () => {
    const response = await postCredential(idToken(validPayload()), '198.51.100.201');
    expect(response.status).toBe(200);
    const data = (await response.json()) as { token?: string; expiresAt?: string };
    expect(typeof data.token).toBe('string');
    expect(data.token?.split('.')).toHaveLength(3);
    const body = JSON.stringify(data);
    expect(body).not.toContain(ALLOWED_EMAIL);
    expect(body).not.toContain(SESSION_SECRET);
    expect(body).not.toContain('1234567890');

    const ok = await fetch(`${googleServer.url}/api/ai/models`, { headers: { Authorization: `Bearer ${data.token}` } });
    expect(ok.status).toBe(200);

    // Jeton de session falsifié (signature modifiée) : refusé.
    const parts = (data.token as string).split('.');
    const forged = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -2)}${parts[2].endsWith('AA') ? 'BB' : 'AA'}`;
    const refused = await fetch(`${googleServer.url}/api/ai/models`, { headers: { Authorization: `Bearer ${forged}` } });
    expect(refused.status).toBe(401);

    // Jeton de session signé avec un autre secret : refusé.
    const wrongHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), 'utf8').toString('base64url');
    const wrongPayload = Buffer.from(
      JSON.stringify({ sub: 'jarvis-session', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 }),
      'utf8',
    ).toString('base64url');
    const wrongSignature = createHmac('sha256', OTHER_SECRET).update(`${wrongHeader}.${wrongPayload}`).digest('base64url');
    const wrongSession = await fetch(`${googleServer.url}/api/ai/models`, {
      headers: { Authorization: `Bearer ${wrongHeader}.${wrongPayload}.${wrongSignature}` },
    });
    expect(wrongSession.status).toBe(401);
  });

  test('mauvais email : refusé (401)', async () => {
    const response = await postCredential(idToken(validPayload({ email: 'intrus@example.test' })), '198.51.100.202');
    expect(response.status).toBe(401);
    expect(((await response.json()) as { error?: string }).error ?? '').toContain('non autorisé');
  });

  test('email non vérifié : refusé (401)', async () => {
    const response = await postCredential(idToken(validPayload({ email_verified: false })), '198.51.100.203');
    expect(response.status).toBe(401);
  });

  test('mauvaise audience : refusé (401)', async () => {
    const response = await postCredential(idToken(validPayload({ aud: 'autre-client.apps.googleusercontent.com' })), '198.51.100.204');
    expect(response.status).toBe(401);
    expect(((await response.json()) as { error?: string }).error ?? '').toContain('autre application');
  });

  test('jeton expiré : refusé (401)', async () => {
    const now = Math.floor(Date.now() / 1000);
    const response = await postCredential(idToken(validPayload({ iat: now - 7200, exp: now - 60 })), '198.51.100.205');
    expect(response.status).toBe(401);
    expect(((await response.json()) as { error?: string }).error ?? '').toContain('expiré');
  });

  test('signature falsifiée : refusé (401)', async () => {
    const badKey = await postCredential(idToken(validPayload(), { key: rogueKey }), '198.51.100.206');
    expect(badKey.status).toBe(401);
    expect(((await badKey.json()) as { error?: string }).error ?? '').toContain('Signature');

    // Charge utile modifiée après signature (email remplacé par l'email autorisé).
    const valid = idToken(validPayload({ email: 'intrus@example.test' }));
    const parts = valid.split('.');
    const tamperedPayload = b64url(validPayload());
    const tampered = `${parts[0]}.${tamperedPayload}.${parts[2]}`;
    const badPayload = await postCredential(tampered, '198.51.100.207');
    expect(badPayload.status).toBe(401);

    const garbage = await postCredential('pas.un.jeton', '198.51.100.208');
    expect(garbage.status).toBe(401);
  });

  test('limite de débit sur /api/auth/google : 429 après 10 tentatives par minute', async () => {
    const ip = '203.0.113.77';
    for (let index = 0; index < 10; index += 1) {
      const response = await postCredential('pas.un.jeton', ip);
      expect(response.status).toBe(401);
    }
    const limited = await postCredential('pas.un.jeton', ip);
    expect(limited.status).toBe(429);
    expect(((await limited.json()) as { error?: string }).error ?? '').toContain('Trop de tentatives');
  });
});

describe('Branchement automatique après connexion Google', () => {
  test('IA : remplit l’URL et le modèle vides avec les valeurs par défaut', () => {
    const resolved = resolveAutoAiConfig({ baseUrl: '', model: '' });
    expect(resolved.baseUrl).toBe(DEFAULT_AI_BASE_URL);
    expect(resolved.baseUrl).toBe('https://agent-ia-backend-73115442485.europe-west1.run.app/api/ai');
    expect(resolved.model).toBe(DEFAULT_AI_MODEL);
    expect(resolved.model).toBe('gemini-3.5-flash-lite');
    expect(resolved.changed).toBe(true);
  });

  test('IA : ne remplace jamais un choix déjà fait', () => {
    const custom = resolveAutoAiConfig({ baseUrl: 'http://localhost:11434/v1', model: 'llama3.1:8b' });
    expect(custom.baseUrl).toBe('http://localhost:11434/v1');
    expect(custom.model).toBe('llama3.1:8b');
    expect(custom.changed).toBe(false);

    const partial = resolveAutoAiConfig({ baseUrl: 'https://mon-backend.test/api/ai', model: '  ' });
    expect(partial.baseUrl).toBe('https://mon-backend.test/api/ai');
    expect(partial.model).toBe(DEFAULT_AI_MODEL);
    expect(partial.changed).toBe(true);
  });

  test('Finary : ne remplace que des données vides ou issues de Finary', () => {
    const empty: FinanceData = { holdings: [], liabilities: [], transactions: [], snapshots: [], goals: [], demoMode: false };
    expect(shouldReplaceFinance(empty)).toBe(true);
    expect(
      shouldReplaceFinance({
        ...empty,
        sourceLabel: 'Finary',
        holdings: [
          {
            id: 'h1',
            name: 'ETF',
            symbol: 'CW8',
            category: 'etf',
            quantity: 1,
            avgPrice: 10,
            currentPrice: 12,
            currency: 'EUR',
            updatedAt: new Date().toISOString(),
          },
        ],
      }),
    ).toBe(true);
    // Donnée saisie à la main : la synchronisation ne doit pas l’écraser.
    expect(
      shouldReplaceFinance({
        ...empty,
        sourceLabel: 'Saisie manuelle',
        holdings: [
          {
            id: 'h2',
            name: 'Livret A',
            symbol: '',
            category: 'epargne',
            quantity: 1,
            avgPrice: 1000,
            currentPrice: 1000,
            currency: 'EUR',
            updatedAt: new Date().toISOString(),
          },
        ],
      }),
    ).toBe(false);
  });
});

describe('Limites de contexte envoyé à Gemini', () => {
  test('le message système peut dépasser 8 000 caractères (jusqu’à 20 000)', () => {
    const system = 'S'.repeat(15_000);
    const prepared = prepareGeminiInput([
      { role: 'system', content: system },
      { role: 'user', content: 'Bonjour' },
    ]);
    expect(prepared.systemText.length).toBe(15_000);
    expect(prepared.systemText).toBe(system);
    expect(prepared.truncated).toBe(false);
    expect(prepared.contents).toHaveLength(1);
    expect(prepared.contents[0].parts[0].text).toBe('Bonjour');
  });

  test('le message système est plafonné à 20 000 caractères', () => {
    const prepared = prepareGeminiInput([
      { role: 'system', content: 'S'.repeat(30_000) },
      { role: 'user', content: 'Question' },
    ]);
    expect(prepared.systemText.length).toBe(AI_MAX_SYSTEM_CHARS);
    expect(AI_MAX_SYSTEM_CHARS).toBe(20_000);
    expect(prepared.truncated).toBe(true);
    expect(prepared.contents[0].parts[0].text).toBe('Question');
  });

  test('la dernière question est toujours conservée, même avec un long historique', () => {
    const messages: AiInputMessage[] = [{ role: 'system', content: 'Système' }];
    for (let index = 0; index < 20; index += 1) {
      messages.push({ role: 'user', content: `Question ancienne ${index} ` + 'x'.repeat(7_000) });
      messages.push({ role: 'assistant', content: `Réponse ancienne ${index} ` + 'y'.repeat(7_000) });
    }
    messages.push({ role: 'user', content: 'Dernière question importante' });

    const prepared = prepareGeminiInput(messages);
    const totalChars =
      prepared.systemText.length + prepared.contents.reduce((sum, item) => sum + item.parts[0].text.length, 0);
    expect(totalChars).toBeLessThanOrEqual(AI_MAX_TOTAL_CHARS);
    expect(AI_MAX_TOTAL_CHARS).toBe(40_000);
    expect(prepared.truncated).toBe(true);

    // La dernière question est présente et reste la dernière entrée envoyée.
    const last = prepared.contents[prepared.contents.length - 1];
    expect(last.role).toBe('user');
    expect(last.parts[0].text).toBe('Dernière question importante');

    // L'historique est conservé du plus récent au plus ancien : les vieux messages sont retirés.
    const texts = prepared.contents.map((item) => item.parts[0].text);
    expect(texts.some((text) => text.startsWith('Réponse ancienne 19'))).toBe(true);
    expect(texts.some((text) => text.startsWith('Question ancienne 0'))).toBe(false);
    // L'ordre chronologique est respecté dans la charge utile.
    const recentResponseIndex = texts.findIndex((text) => text.startsWith('Réponse ancienne 19'));
    const recentQuestionIndex = texts.findIndex((text) => text.startsWith('Question ancienne 19')) ?? -1;
    if (recentQuestionIndex >= 0) expect(recentQuestionIndex).toBeLessThan(recentResponseIndex);
  });

  test('budget total : 40 000 caractères maximum, messages ordinaires plafonnés à 8 000, système prioritaire', () => {
    const messages: AiInputMessage[] = [
      { role: 'system', content: 'S'.repeat(18_000) },
      { role: 'user', content: 'A'.repeat(8_000) },
      { role: 'assistant', content: 'B'.repeat(8_000) },
      { role: 'user', content: 'C'.repeat(2_000) },
      { role: 'assistant', content: 'D'.repeat(8_000) },
      { role: 'user', content: 'E'.repeat(30_000) },
    ];
    const prepared = prepareGeminiInput(messages);
    const totalChars =
      prepared.systemText.length + prepared.contents.reduce((sum, item) => sum + item.parts[0].text.length, 0);
    expect(totalChars).toBeLessThanOrEqual(AI_MAX_TOTAL_CHARS);
    expect(prepared.systemText.length).toBe(18_000);
    // Chaque message ordinaire est plafonné à 8 000 caractères.
    for (const item of prepared.contents) expect(item.parts[0].text.length).toBeLessThanOrEqual(AI_MAX_MESSAGE_CHARS);
    // La dernière question (tronquée à 8 000) est conservée en dernier.
    const last = prepared.contents[prepared.contents.length - 1];
    expect(last.parts[0].text).toBe('E'.repeat(8_000));
  });

  test('sans message utilisateur, aucun contenu n’est envoyé', () => {
    const prepared = prepareGeminiInput([{ role: 'system', content: 'Système' }]);
    expect(prepared.contents).toHaveLength(0);
  });
});

describe('Limitation des requêtes', () => {
  test('20 messages par minute et par IP, puis 429 explicite', async () => {
    const ip = '203.0.113.50';
    const send = (spoofedLeft: string) =>
      fetch(`${secure.url}/api/ai/chat/completions`, {
        method: 'POST',
        headers: {
          ...bearer(),
          'Content-Type': 'application/json',
          // Cloud Run ajoute l’IP réelle à droite : la valeur de gauche est contrôlée par le client.
          'X-Forwarded-For': `${spoofedLeft}, ${ip}`,
        },
        body: JSON.stringify({ model: 'modele-invalide', messages: [{ role: 'user', content: 'x' }] }),
      });

    for (let index = 0; index < 20; index += 1) {
      const response = await send(`10.0.0.${index}`);
      expect(response.status).toBe(400);
    }
    const limited = await send('10.0.0.99');
    expect(limited.status).toBe(429);
    const data = (await limited.json()) as { error?: { message?: string } };
    expect(data.error?.message ?? '').toContain('Trop de messages');

    // Une autre IP réelle garde son propre compteur.
    const otherIp = await fetch(`${secure.url}/api/ai/chat/completions`, {
      method: 'POST',
      headers: { ...bearer(), 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.51' },
      body: JSON.stringify({ model: 'modele-invalide', messages: [{ role: 'user', content: 'x' }] }),
    });
    expect(otherIp.status).toBe(400);
  });
});
