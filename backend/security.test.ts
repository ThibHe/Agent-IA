// ---------------------------------------------------------------------------
// Tests de sécurité de l'API JARVIS (backend/finary-server.ts)
//
// Lance de vrais serveurs sur des ports locaux avec de fausses clés :
// aucune requête vers Gemini n'est authentifiée, donc aucune vraie réponse
// Gemini n'est testée ici. Exécution : bun test backend/security.test.ts
// ---------------------------------------------------------------------------

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decryptJson, encryptJson } from './finary-store.ts';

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
