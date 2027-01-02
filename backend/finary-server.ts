// ---------------------------------------------------------------------------
// Backend local Finary pour JARVIS
//
// Rôle : connecter le site JARVIS au connecteur MCP officiel de Finary
// (https://public-api.finary.com/mcp) avec OAuth + PKCE, en lecture seule.
// Les jetons restent dans backend/.data/finary.json (ignoré par Git) et ne
// sont jamais envoyés au navigateur.
//
// Lancement : bun run backend
// Routes    : GET  /api/finary/status
//             GET  /api/finary/authorize
//             GET  /api/finary/callback
//             POST /api/finary/sync
//             GET  /api/finary/tools   (outils MCP + schémas, pour diagnostic)
// ---------------------------------------------------------------------------

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createFirestoreBackend, type CloudStoreBackend } from './finary-store.ts';
import { createSessionToken, isSessionSecretValid, verifyGoogleIdToken, verifySessionToken } from './google-auth.ts';
import { prepareGeminiInput, type AiInputMessage } from './ai-limits.ts';
import { createSyncStore, SYNC_MAX_PAYLOAD_BYTES, type SyncStore } from './sync-store.ts';

// Cloud Run fournit PORT (8080 par défaut) et exige une écoute sur 0.0.0.0.
const PORT = Number(process.env.PORT ?? process.env.FINARY_BACKEND_PORT ?? 8787);
const HOSTNAME = process.env.HOST ?? '0.0.0.0';
const PUBLIC_URL = (process.env.FINARY_BACKEND_URL ?? `http://localhost:${PORT}`).replace(/\/+$/, '');
const REDIRECT_URI = `${PUBLIC_URL}/api/finary/callback`;

// Jeton partagé pour un utilisateur unique. Sans lui, aucune route sensible ne répond.
// Nom officiel : AGENT_IA_TOKEN. Les variantes AGENT-IA_TOKEN (nom Cloud Run avec tiret,
// illisible par la plupart des shells) et JARVIS_TOKEN (ancien nom) restent acceptées.
// process.env["AGENT-IA_TOKEN"] est valide avec Bun, même si un shell POSIX ne peut pas exporter ce nom.
const AUTH_TOKEN = (
  process.env.AGENT_IA_TOKEN ??
  process.env['AGENT-IA_TOKEN'] ??
  process.env.JARVIS_TOKEN ??
  ''
).trim();
// Connexion Google : toujours désactivée si une variable manque ou est invalide.
// Aucun email ni secret en dur dans le dépôt : tout vient de l'environnement.
const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID ?? '').trim();
const ALLOWED_EMAIL = (process.env.ALLOWED_EMAIL ?? '').trim().toLowerCase();
const SESSION_SECRET = (process.env.SESSION_SECRET ?? '').trim();
const GOOGLE_AUTH_ERROR = !GOOGLE_CLIENT_ID
  ? 'Connexion Google désactivée : GOOGLE_CLIENT_ID manquant sur le backend.'
  : !ALLOWED_EMAIL
    ? 'Connexion Google désactivée : ALLOWED_EMAIL manquant sur le backend.'
    : !isSessionSecretValid(SESSION_SECRET)
      ? 'Connexion Google désactivée : SESSION_SECRET manquant ou trop court (32 octets minimum).'
      : null;
const GOOGLE_AUTH_ENABLED = GOOGLE_AUTH_ERROR === null;
// Clé Gemini : uniquement côté serveur, jamais renvoyée ni journalisée.
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY ?? '').trim();
const GEMINI_URL = (process.env.GEMINI_URL ?? 'https://generativelanguage.googleapis.com/v1beta/models').trim().replace(/\/+$/, '');
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
// Liste fermée : seuls des modèles disposant d’une offre gratuite. Aucun repli automatique
// vers un autre modèle : un modèle hors liste est refusé.
const FREE_GEMINI_MODELS = new Set([
  'gemini-2.5-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
]);
const AI_MAX_BODY_BYTES = 128 * 1024;
const AI_MAX_MESSAGES = 24;
const AI_MAX_OUTPUT_TOKENS = 2048;
const UPSTREAM_TIMEOUT_MS = 25_000;
const GEMINI_TIMEOUT_MS = 45_000;
const CAR_TIMEOUT_MS = 15_000;

const MCP_URL = 'https://public-api.finary.com/mcp';
const CLERK_BASE = 'https://clerk.finary.com';
const CLERK_AUTHORIZE = `${CLERK_BASE}/oauth/authorize`;
const CLERK_TOKEN = `${CLERK_BASE}/oauth/token`;
const CLERK_REGISTER = `${CLERK_BASE}/oauth/register`;
const CLERK_REVOKE = `${CLERK_BASE}/oauth/token/revoke`;
const SCOPE = 'openid profile email offline_access';

const ALLOWED_ORIGINS = new Set([
  'https://thibhe.github.io',
  'http://127.0.0.1:5173',
  'http://localhost:5173',
  'http://127.0.0.1:4173',
  'http://localhost:4173',
  ...(process.env.ALLOWED_ORIGINS ?? '').split(',').map((value) => value.trim()).filter(Boolean),
]);

// Le disque de Cloud Run est éphémère : JARVIS_DATA_DIR permet de pointer vers un volume monté
// si besoin. Par défaut, backend/.data (ignoré par Git).
const DATA_DIR = process.env.JARVIS_DATA_DIR ?? join(import.meta.dir, '.data');
const DATA_FILE = join(DATA_DIR, 'finary.json');

interface StoredTokens {
  access_token: string;
  refresh_token?: string;
  expires_at?: number;
  scope?: string;
  token_type?: string;
}

interface Store {
  clientId?: string;
  tokens?: StoredTokens;
  lastSyncAt?: string | null;
  lastError?: string | null;
  scopes?: string[];
}

function loadStoreFile(): Store {
  try {
    if (existsSync(DATA_FILE)) return JSON.parse(readFileSync(DATA_FILE, 'utf8')) as Store;
  } catch {
    /* fichier illisible : on repart de zéro */
  }
  return {};
}

function saveStoreFile(value: Store) {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(DATA_FILE, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch {
    console.warn('Stockage local indisponible : état conservé en mémoire uniquement.');
  }
}

// Sur Cloud Run (K_SERVICE présent), le disque est éphémère : le store chiffré vit dans
// Firestore (document agentIa/finary). En local, on garde le fichier backend/.data/finary.json.
const CLOUD_RUN = Boolean((process.env.K_SERVICE ?? '').trim());
const TOKEN_ENC_KEY = (process.env.TOKEN_ENC_KEY ?? '').trim();

let store: Store = {};
let cloudBackend: CloudStoreBackend | null = null;
// Si Firestore est illisible, toute écriture est bloquée pour ne jamais écraser le document
// existant avec un store vide. Les routes Finary renvoient alors une erreur claire.
let storeError: string | null = null;

if (CLOUD_RUN) {
  try {
    cloudBackend = createFirestoreBackend(TOKEN_ENC_KEY);
  } catch (err) {
    storeError = err instanceof Error ? err.message : 'Configuration du stockage Firestore invalide.';
  }
  if (cloudBackend) {
    try {
      const loaded = await cloudBackend.load();
      if (loaded !== null && (typeof loaded !== 'object' || Array.isArray(loaded))) {
        throw new Error('contenu inattendu');
      }
      store = (loaded as Store | null) ?? {};
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'erreur inconnue';
      storeError = `Stockage Firestore illisible (${detail}). Écriture désactivée pour ne pas écraser les données.`;
      cloudBackend = null;
      store = {};
    }
  }
  if (storeError) console.warn('Stockage Firestore indisponible : écritures désactivées.');
} else {
  store = loadStoreFile();
}

/** Attend la fin de l’écriture avant de rendre la main (Firestore sur Cloud Run, fichier en local). */
async function saveStore(next: Store = store): Promise<void> {
  if (CLOUD_RUN) {
    if (!cloudBackend || storeError) throw new Error(storeError ?? 'Stockage Firestore indisponible.');
    await cloudBackend.save(next);
    return;
  }
  saveStoreFile(next);
}

function base64url(input: Uint8Array): string {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function sha256(value: string): string {
  return base64url(createHash('sha256').update(value).digest());
}

function json(data: unknown, status = 200, origin?: string | null): Response {
  const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function withOrigin(response: Response, origin: string | null): Response {
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    response.headers.set('Access-Control-Allow-Origin', origin);
    response.headers.set('Vary', 'Origin');
  }
  return response;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] ?? char));
}

function html(rawTitle: string, rawMessage: string): Response {
  const title = escapeHtml(rawTitle);
  const message = escapeHtml(rawMessage);
  const body = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font-family:system-ui,sans-serif;background:#0b0808;color:#f5e9e9;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}main{max-width:480px;padding:32px;border:1px solid #3a1d1d;border-radius:16px;background:#140d0d}h1{font-size:20px;margin:0 0 12px}p{margin:0;line-height:1.55;color:#cdb8b8}</style></head><body><main><h1>${title}</h1><p>${message}</p></main></body></html>`;
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

// --- Sécurité : authentification, limitation de débit, taille des requêtes -------

function safeEqual(a: string, b: string): boolean {
  const left = createHash('sha256').update(a).digest();
  const right = createHash('sha256').update(b).digest();
  return timingSafeEqual(left, right);
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : null;
}

/** Accepte le jeton de session Google (HMAC) ou AGENT_IA_TOKEN comme accès de secours. */
function isAuthorized(request: Request): boolean {
  const token = bearerToken(request);
  if (!token) return false;
  if (AUTH_TOKEN && safeEqual(token, AUTH_TOKEN)) return true;
  return GOOGLE_AUTH_ENABLED && verifySessionToken(token, SESSION_SECRET);
}

function clientIp(request: Request): string {
  // Cloud Run ajoute l’IP réelle du client à la FIN de X-Forwarded-For. Les valeurs à gauche
  // peuvent être envoyées par le client : ne jamais s’y fier, sinon la limite est contournable.
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const parts = forwarded.split(',').map((part) => part.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return request.headers.get('x-real-ip')?.trim() || 'unknown';
}

const rateBuckets = new Map<string, { start: number; count: number }>();

/** Retourne true si la requête est autorisée (limite par clé et par fenêtre d’une minute). */
function allowRequest(key: string, limit: number, windowMs = 60_000): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.start >= windowMs) {
    if (rateBuckets.size > 2000) {
      for (const [entryKey, entry] of rateBuckets) {
        if (now - entry.start >= windowMs) rateBuckets.delete(entryKey);
      }
      // Si la table reste trop grande (IP usurpées), on repart de zéro plutôt que de grossir sans fin.
      if (rateBuckets.size > 5000) rateBuckets.clear();
    }
    rateBuckets.set(key, { start: now, count: 1 });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= limit;
}

/** Lit un corps JSON en refusant ce qui dépasse la taille maximale (en octets). */
async function readJsonBody(request: Request, maxBytes: number): Promise<{ ok: true; value: unknown } | { ok: false; status: number; message: string }> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, status: 413, message: 'Requête trop volumineuse.' };
  }
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > maxBytes) {
    return { ok: false, status: 413, message: 'Requête trop volumineuse.' };
  }
  if (!raw.trim()) return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false, status: 400, message: 'Corps JSON invalide.' };
  }
}

// --- Façade Gemini (compatible OpenAI pour le frontend existant) -----------------

interface ChatBodyMessage {
  role?: unknown;
  content?: unknown;
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: { text: string }[];
}

function aiError(message: string, status: number): Response {
  return json({ error: { message, type: 'ai_error' } }, status);
}

interface GeminiFunctionDeclaration {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

/** Ne conserve que les champs de schéma acceptés par Gemini (sans additionalProperties, $schema…). */
function sanitizeGeminiSchema(raw: unknown, depth = 0): Record<string, unknown> | undefined {
  if (depth > 6 || !raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const input = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (typeof input.type === 'string') out.type = input.type;
  if (typeof input.description === 'string') out.description = input.description.slice(0, 500);
  if (Array.isArray(input.enum)) {
    const values = input.enum.filter((value) => typeof value === 'string' || typeof value === 'number').slice(0, 50);
    if (values.length > 0) out.enum = values;
  }
  if (Array.isArray(input.required)) {
    const required = input.required.filter((value): value is string => typeof value === 'string').slice(0, 50);
    if (required.length > 0) out.required = required;
  }
  if (input.properties && typeof input.properties === 'object' && !Array.isArray(input.properties)) {
    const properties: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input.properties as Record<string, unknown>).slice(0, 50)) {
      const schema = sanitizeGeminiSchema(value, depth + 1);
      if (schema) properties[key] = schema;
    }
    if (Object.keys(properties).length > 0) out.properties = properties;
  }
  if (input.items !== undefined) {
    const items = sanitizeGeminiSchema(input.items, depth + 1);
    if (items) out.items = items;
  }
  if (typeof input.nullable === 'boolean') out.nullable = input.nullable;
  return out;
}

/** Convertit les « tools » au format OpenAI en déclarations de fonctions Gemini. */
function normalizeGeminiTools(raw: unknown): GeminiFunctionDeclaration[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const tools: GeminiFunctionDeclaration[] = [];
  for (const item of raw.slice(0, 16)) {
    if (!item || typeof item !== 'object') continue;
    const record = item as { type?: unknown; function?: unknown };
    if (record.type !== 'function' || !record.function || typeof record.function !== 'object') continue;
    const fn = record.function as { name?: unknown; description?: unknown; parameters?: unknown };
    const name = typeof fn.name === 'string' ? fn.name.trim() : '';
    if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(name) || seen.has(name)) continue;
    seen.add(name);
    const declaration: GeminiFunctionDeclaration = { name };
    if (typeof fn.description === 'string' && fn.description.trim()) declaration.description = fn.description.trim().slice(0, 1000);
    const parameters = sanitizeGeminiSchema(fn.parameters);
    declaration.parameters = parameters && parameters.type ? parameters : { type: 'object', properties: {} };
    tools.push(declaration);
  }
  return tools;
}

async function handleGeminiChat(request: Request, origin: string | null): Promise<Response> {
  if (!GEMINI_API_KEY) {
    return withOrigin(aiError('Clé Gemini absente sur le backend (GEMINI_API_KEY).', 503), origin);
  }
  const parsed = await readJsonBody(request, AI_MAX_BODY_BYTES);
  if (!parsed.ok) return withOrigin(aiError(parsed.message, parsed.status), origin);
  const body = (parsed.value && typeof parsed.value === 'object' ? parsed.value : {}) as Record<string, unknown>;

  const requestedModel = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : DEFAULT_GEMINI_MODEL;
  if (!FREE_GEMINI_MODELS.has(requestedModel)) {
    return withOrigin(
      aiError(`Modèle « ${requestedModel} » refusé : seuls les modèles gratuits sont autorisés (${[...FREE_GEMINI_MODELS].join(', ')}).`, 400),
      origin,
    );
  }
  if (!Array.isArray(body.messages)) {
    return withOrigin(aiError('Le champ messages est obligatoire.', 400), origin);
  }

  const rawMessages: AiInputMessage[] = (body.messages as ChatBodyMessage[])
    .filter((item) => item && typeof item === 'object')
    .slice(-AI_MAX_MESSAGES)
    .map((item) => ({
      role: item.role === 'assistant' ? ('assistant' as const) : item.role === 'system' ? ('system' as const) : ('user' as const),
      content: typeof item.content === 'string' ? item.content : '',
    }));
  if (rawMessages.length === 0) {
    return withOrigin(aiError('Aucun message à envoyer.', 400), origin);
  }

  // Limites : système 20 000 caractères, total 40 000, dernier message et
  // dernière question toujours conservés, historique du plus récent au plus ancien.
  const prepared = prepareGeminiInput(rawMessages);
  const contents: GeminiContent[] = prepared.contents;
  if (contents.length === 0) {
    return withOrigin(aiError('Message vide après troncature.', 400), origin);
  }

  const rawTemperature = typeof body.temperature === 'number' && Number.isFinite(body.temperature) ? body.temperature : 0.4;
  const temperature = Math.min(2, Math.max(0, rawTemperature));

  const payload: Record<string, unknown> = {
    contents,
    generationConfig: { temperature, maxOutputTokens: AI_MAX_OUTPUT_TOKENS },
  };
  if (prepared.systemText) payload.systemInstruction = { parts: [{ text: prepared.systemText }] };

  // Appels de fonctions : les outils fournis par le client sont relayés à Gemini.
  // Le backend n'exécute aucune action lui-même.
  const geminiTools = body.tool_choice === 'none' ? [] : normalizeGeminiTools(body.tools);
  if (geminiTools.length > 0) {
    payload.tools = [{ functionDeclarations: geminiTools }];
    const toolConfig: { functionCallingConfig: { mode: string; allowedFunctionNames?: string[] } } = {
      functionCallingConfig: { mode: 'AUTO' },
    };
    if (body.tool_choice === 'required') {
      toolConfig.functionCallingConfig.mode = 'ANY';
    } else if (body.tool_choice && typeof body.tool_choice === 'object' && !Array.isArray(body.tool_choice)) {
      const choice = body.tool_choice as { function?: { name?: unknown } };
      const name = typeof choice.function?.name === 'string' ? choice.function.name : '';
      if (name && geminiTools.some((tool) => tool.name === name)) {
        toolConfig.functionCallingConfig.mode = 'ANY';
        toolConfig.functionCallingConfig.allowedFunctionNames = [name];
      }
    }
    payload.toolConfig = toolConfig;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
  try {
    const response = await fetch(`${GEMINI_URL}/${encodeURIComponent(requestedModel)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      // Aucun détail de la requête ni clé dans les journaux ou la réponse.
      console.warn(`Gemini: réponse HTTP ${response.status} pour ${requestedModel}.`);
      if (response.status === 429) {
        return withOrigin(
          aiError('Quota gratuit Gemini atteint. Réessayez plus tard : la limite se réinitialise à minuit, heure du Pacifique.', 429),
          origin,
        );
      }
      if (response.status === 401 || response.status === 403) {
        return withOrigin(aiError('Clé Gemini refusée par Google. Vérifiez GEMINI_API_KEY sur le backend.', 502), origin);
      }
      return withOrigin(aiError(`Le serveur Gemini a répondu ${response.status}. Réessayez plus tard.`, 502), origin);
    }
    let data: {
      candidates?: {
        content?: {
          parts?: { text?: string; functionCall?: { name?: string; args?: Record<string, unknown> } }[];
        };
        finishReason?: string;
      }[];
      promptFeedback?: { blockReason?: string };
    };
    try {
      data = JSON.parse(text) as typeof data;
    } catch {
      return withOrigin(aiError('Réponse Gemini illisible.', 502), origin);
    }
    if (data.promptFeedback?.blockReason) {
      return withOrigin(aiError('Gemini a bloqué ce message (politique de contenu).', 422), origin);
    }
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const content = parts
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('')
      .trim();
    const functionCalls = parts
      .filter((part): part is { functionCall: { name: string; args?: Record<string, unknown> } } => Boolean(part.functionCall) && typeof part.functionCall?.name === 'string')
      .map((part) => part.functionCall);
    if (functionCalls.length > 0) {
      const stamp = Date.now().toString(36);
      const toolCalls = functionCalls.map((call, index) => ({
        id: `call_${stamp}_${index}`,
        type: 'function',
        function: {
          name: call.name,
          arguments: JSON.stringify(call.args ?? {}),
        },
      }));
      return withOrigin(
        json({
          id: `chatcmpl-${stamp}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: requestedModel,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: content || null, tool_calls: toolCalls },
              finish_reason: 'tool_calls',
            },
          ],
        }),
        origin,
      );
    }
    if (!content) {
      return withOrigin(aiError('Gemini a renvoyé une réponse vide.', 502), origin);
    }
    return withOrigin(
      json({
        id: `chatcmpl-${Date.now().toString(36)}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: requestedModel,
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      }),
      origin,
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return withOrigin(aiError('Gemini n’a pas répondu dans le délai imparti.', 504), origin);
    }
    console.warn('Gemini: erreur réseau.');
    return withOrigin(aiError('Impossible de joindre Gemini.', 502), origin);
  } finally {
    clearTimeout(timer);
  }
}

// --- Recherche de voitures (agrégation AutoScout24) --------------------------

interface CarCriteria {
  make: string;
  model: string;
  trims: string;
  yearMin: number;
  yearMax: number;
  maxMileage: number;
  maxPrice: number;
}

interface CarListing {
  id: string;
  source: string;
  title: string;
  version: string;
  price: number;
  mileage: number | null;
  year: number | null;
  fuel: string;
  transmission: string;
  location: string;
  image: string | null;
  url: string;
}

const carCache = new Map<string, { at: number; payload: unknown }>();
const CAR_CACHE_MS = 5 * 60 * 1000;

function normalizeCarText(value: unknown, max = 40): string {
  return typeof value === 'string' ? value.trim().replace(/[^\p{L}\p{N}\s\-]/gu, '').slice(0, max) : '';
}

function carNumber(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.replace(/\s/g, '').replace(',', '.')) : NaN;
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function slugifyCar(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeTrimText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Le mot recherché ne doit pas être collé derrière une lettre (évite « RT » dans « Sportpaket »). */
function trimMatches(haystack: string, trim: string): boolean {
  if (!trim) return false;
  let index = haystack.indexOf(trim);
  while (index >= 0) {
    const before = index > 0 ? haystack[index - 1] : ' ';
    if (!/[a-z0-9]/.test(before)) return true;
    index = haystack.indexOf(trim, index + 1);
  }
  return false;
}

function parseCarMileage(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return null;
  const digits = value.replace(/[^0-9]/g, '');
  return digits ? Number(digits) : null;
}

function parseCarRegistrationYear(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /(\d{2})[-/](\d{4})/.exec(value) ?? /(\d{4})[:-](\d{2})/.exec(value);
  if (!match) return null;
  return match[1].length === 4 ? Number(match[1]) : Number(match[2]);
}

async function handleCarSearch(request: Request, origin: string | null): Promise<Response> {
  const parsed = await readJsonBody(request, 8 * 1024);
  if (!parsed.ok) return withOrigin(json({ error: parsed.message }, parsed.status), origin);
  const body = (parsed.value && typeof parsed.value === 'object' ? parsed.value : {}) as Record<string, unknown>;
  const criteria: CarCriteria = {
    make: normalizeCarText(body.make, 30),
    model: normalizeCarText(body.model, 40),
    trims: typeof body.trims === 'string' ? body.trims.trim().slice(0, 120) : Array.isArray(body.trims) ? body.trims.filter((item): item is string => typeof item === 'string').join(', ').slice(0, 120) : '',
    yearMin: carNumber(body.yearMin, 1950, 2100, 2011),
    yearMax: carNumber(body.yearMax, 1950, 2100, 2023),
    maxMileage: carNumber(body.maxMileage, 0, 2_000_000, 110000),
    maxPrice: carNumber(body.maxPrice, 0, 10_000_000, 50000),
  };
  if (!criteria.make || !criteria.model) {
    return withOrigin(json({ error: 'La marque et le modèle sont obligatoires.' }, 400), origin);
  }
  if (criteria.yearMin > criteria.yearMax) {
    return withOrigin(json({ error: 'L’année minimale doit être inférieure ou égale à l’année maximale.' }, 400), origin);
  }
  const trims = criteria.trims.split(',').map((item) => item.trim()).filter(Boolean);
  const cacheKey = `${criteria.make}|${criteria.model}|${trims.join(',')}|${criteria.yearMin}|${criteria.yearMax}|${criteria.maxMileage}|${criteria.maxPrice}`;
  const cached = carCache.get(cacheKey);
  if (cached && Date.now() - cached.at < CAR_CACHE_MS) {
    return withOrigin(json(cached.payload), origin);
  }

  const params = new URLSearchParams({
    atype: 'C',
    cy: 'F',
    fregfrom: String(criteria.yearMin),
    fregto: String(criteria.yearMax),
    kmto: String(criteria.maxMileage),
    priceto: String(criteria.maxPrice),
    sort: 'price',
    desc: '0',
  });
  const target = `https://www.autoscout24.fr/lst/${encodeURIComponent(slugifyCar(criteria.make))}/${encodeURIComponent(slugifyCar(criteria.model))}?${params.toString()}`;
  let htmlText = '';
  try {
    const response = await fetch(target, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.6',
      },
      signal: AbortSignal.timeout(CAR_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.warn(`AutoScout24: réponse HTTP ${response.status}.`);
      return withOrigin(json({ error: 'AutoScout24 n’a pas répondu correctement. Réessayez plus tard.' }, 502), origin);
    }
    htmlText = await response.text();
  } catch {
    return withOrigin(json({ error: 'Impossible de joindre AutoScout24 pour le moment.' }, 502), origin);
  }
  const match = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(htmlText);
  if (!match) {
    return withOrigin(json({ error: 'La réponse d’AutoScout24 est illisible (format inattendu).' }, 502), origin);
  }
  let pageProps: Record<string, unknown> = {};
  try {
    const data = JSON.parse(match[1]) as { props?: { pageProps?: Record<string, unknown> } };
    pageProps = data.props?.pageProps ?? {};
  } catch {
    return withOrigin(json({ error: 'La réponse d’AutoScout24 est illisible.' }, 502), origin);
  }
  const rawListings = Array.isArray(pageProps.listings) ? (pageProps.listings as Array<Record<string, unknown>>) : [];
  const normalizedTrims = trims.map(normalizeTrimText).filter(Boolean);
  const listings: CarListing[] = [];
  for (const raw of rawListings) {
    const listing = itemRecord(raw);
    const vehicle = itemRecord(listing.vehicle);
    const priceRecord = itemRecord(listing.price);
    const tracking = itemRecord(listing.tracking);
    const location = itemRecord(listing.location);
    const title = str(listing.title, `${criteria.make} ${criteria.model}`);
    const version = str(vehicle.modelVersionInput) || str(vehicle.variant) || str(listing.subtitle);
    const year = parseCarRegistrationYear(tracking.firstRegistration) ?? parseCarRegistrationYear(str(vehicle.firstRegistration));
    const mileageRaw = tracking.mileage ?? vehicle.mileageInKm;
    const mileage = parseCarMileage(mileageRaw);
    const price = num(priceRecord.priceRaw) || num(listing.price);
    if (!price || price > criteria.maxPrice) continue;
    if (mileage !== null && mileage > criteria.maxMileage) continue;
    if (year !== null && (year < criteria.yearMin || year > criteria.yearMax)) continue;
    if (normalizedTrims.length > 0) {
      const haystack = normalizeTrimText(`${title} ${version}`);
      if (!normalizedTrims.some((trim) => trimMatches(haystack, trim))) continue;
    }
    const urlPath = str(listing.url);
    if (!urlPath) continue;
    const images = Array.isArray(listing.images) ? listing.images : [];
    listings.push({
      id: str(listing.id, urlPath),
      source: 'AutoScout24',
      title,
      version,
      price,
      mileage,
      year,
      fuel: str(vehicle.fuel),
      transmission: str(vehicle.transmission),
      location: [location.city ? String(location.city) : '', location.zip ? String(location.zip) : ''].filter(Boolean).join(' · '),
      image: typeof images[0] === 'string' ? (images[0] as string) : null,
      url: urlPath.startsWith('http') ? urlPath : `https://www.autoscout24.fr${urlPath}`,
    });
  }
  listings.sort((a, b) => a.price - b.price);
  const payload = {
    source: 'AutoScout24',
    sourceUrl: target,
    fetchedAt: new Date().toISOString(),
    total: listings.length,
    listings,
  };
  if (carCache.size > 50) carCache.clear();
  carCache.set(cacheKey, { at: Date.now(), payload });
  return withOrigin(json(payload), origin);
}

// --- OAuth ------------------------------------------------------------------

async function registerClient(): Promise<string> {
  if (store.clientId) return store.clientId;
  const response = await fetch(CLERK_REGISTER, {
    method: 'POST',
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_name: 'JARVIS',
      redirect_uris: [REDIRECT_URI],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: SCOPE,
    }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Inscription du client OAuth refusée (${response.status}).`);
  const data = JSON.parse(text) as { client_id?: string };
  if (!data.client_id) throw new Error('Réponse d’inscription OAuth sans client_id.');
  store.clientId = data.client_id;
  await saveStore(store);
  return data.client_id;
}

const pendingAuth = new Map<string, { verifier: string; createdAt: number }>();

// Tickets à usage unique : seule une requête authentifiée (/api/finary/status) peut en obtenir un.
// Ils protègent /api/finary/authorize, qui doit rester ouvrable dans un onglet sans en-tête.
const pendingTickets = new Map<string, number>();
const TICKET_TTL_MS = 5 * 60 * 1000;

function issueAuthorizeTicket(): string {
  const now = Date.now();
  for (const [key, expiresAt] of pendingTickets) {
    if (expiresAt <= now) pendingTickets.delete(key);
  }
  if (pendingTickets.size > 100) pendingTickets.clear();
  const ticket = base64url(randomBytes(24));
  pendingTickets.set(ticket, now + TICKET_TTL_MS);
  return ticket;
}

function consumeAuthorizeTicket(ticket: string | null): boolean {
  if (!ticket) return false;
  let match: string | null = null;
  for (const key of pendingTickets.keys()) {
    if (safeEqual(key, ticket)) match = key;
  }
  if (!match) return false;
  const expiresAt = pendingTickets.get(match) ?? 0;
  pendingTickets.delete(match);
  return expiresAt > Date.now();
}

async function buildAuthorizeUrl(): Promise<string> {
  const clientId = await registerClient();
  const state = base64url(randomBytes(32));
  const verifier = base64url(randomBytes(48));
  pendingAuth.set(state, { verifier, createdAt: Date.now() });
  // Nettoyage des états expirés (> 30 min).
  for (const [key, value] of pendingAuth) {
    if (Date.now() - value.createdAt > 30 * 60 * 1000) pendingAuth.delete(key);
  }
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    scope: SCOPE,
    state,
    code_challenge: sha256(verifier),
    code_challenge_method: 'S256',
    resource: MCP_URL,
    prompt: 'consent',
  });
  return `${CLERK_AUTHORIZE}?${params.toString()}`;
}

async function exchangeCode(code: string, verifier: string): Promise<StoredTokens> {
  const clientId = await registerClient();
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
    client_id: clientId,
    code_verifier: verifier,
    resource: MCP_URL,
  });
  const response = await fetch(CLERK_TOKEN, {
    method: 'POST',
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Échange du code OAuth refusé (${response.status}) : ${text.slice(0, 200)}`);
  const data = JSON.parse(text) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; token_type?: string };
  if (!data.access_token) throw new Error('Réponse OAuth sans access_token.');
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined,
    scope: data.scope,
    token_type: data.token_type,
  };
}

let refreshPromise: Promise<StoredTokens | null> | null = null;

async function doRefreshTokens(): Promise<StoredTokens | null> {
  if (!store.tokens?.refresh_token) return null;
  const clientId = await registerClient();
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: store.tokens.refresh_token,
    client_id: clientId,
  });
  const response = await fetch(CLERK_TOKEN, {
    method: 'POST',
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
  });
  if (!response.ok) return null;
  const data = (await response.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; token_type?: string };
  if (!data.access_token) return null;
  store.tokens = {
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? store.tokens.refresh_token,
    expires_at: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined,
    scope: data.scope ?? store.tokens.scope,
    token_type: data.token_type ?? store.tokens.token_type,
  };
  await saveStore(store);
  return store.tokens;
}

/** Un seul rafraîchissement de jeton à la fois : les appels concurrents partagent le même. */
function refreshTokens(): Promise<StoredTokens | null> {
  if (!refreshPromise) {
    refreshPromise = doRefreshTokens().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

async function getAccessToken(): Promise<string | null> {
  if (!store.tokens?.access_token) return null;
  if (store.tokens.expires_at && store.tokens.expires_at - Date.now() < 60_000) {
    const refreshed = await refreshTokens();
    if (!refreshed) return null;
  }
  return store.tokens?.access_token ?? null;
}

// --- Client MCP ---------------------------------------------------------------

let rpcId = 0;
let mcpSessionId: string | null = null;

interface McpResponse {
  jsonrpc: string;
  id?: number | string;
  result?: unknown;
  error?: { code: number; message: string };
}

async function postRpc(token: string, payload: Record<string, unknown>, notification = false): Promise<{ body: McpResponse | null; contentType: string; status: number }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (mcpSessionId) headers['Mcp-Session-Id'] = mcpSessionId;
  const response = await fetch(MCP_URL, { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  const sessionHeader = response.headers.get('mcp-session-id');
  if (sessionHeader) mcpSessionId = sessionHeader;
  const contentType = response.headers.get('content-type') ?? '';
  const text = await response.text();
  if (notification) return { body: null, contentType, status: response.status };
  let body: McpResponse | null = null;
  if (contentType.includes('text/event-stream')) {
    const dataLines = text
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    for (let index = dataLines.length - 1; index >= 0; index -= 1) {
      try {
        const parsed = JSON.parse(dataLines[index]) as McpResponse;
        if (parsed.id === payload.id) {
          body = parsed;
          break;
        }
      } catch {
        /* ligne non JSON ignorée */
      }
    }
  } else if (text.trim()) {
    try {
      body = JSON.parse(text) as McpResponse;
    } catch {
      body = null;
    }
  }
  return { body, contentType, status: response.status };
}

async function mcpCall(token: string, method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  rpcId += 1;
  const id = rpcId;
  const { body, status } = await postRpc(token, { jsonrpc: '2.0', id, method, params });
  if (!body) {
    if (status === 401) throw new Error('Jeton Finary refusé (401). Refaites la connexion.');
    throw new Error(`Réponse MCP vide (HTTP ${status}).`);
  }
  if (body.error) throw new Error(`Erreur MCP ${body.error.code} : ${body.error.message}`);
  return body.result;
}

async function mcpHandshake(token: string): Promise<void> {
  mcpSessionId = null;
  await mcpCall(token, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'JARVIS', version: '1.0.0' },
  });
  await postRpc(token, { jsonrpc: '2.0', method: 'notifications/initialized' }, true);
}

interface McpTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

async function listTools(token: string): Promise<McpTool[]> {
  await mcpHandshake(token);
  const result = (await mcpCall(token, 'tools/list', {})) as { tools?: McpTool[] } | undefined;
  return result?.tools ?? [];
}

async function callTool(token: string, name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const result = (await mcpCall(token, 'tools/call', { name, arguments: args })) as
    | { content?: Array<{ type?: string; text?: string }>; structuredContent?: unknown; isError?: boolean }
    | undefined;
  if (!result) return null;
  if (result.structuredContent !== undefined) return result.structuredContent;
  const texts = (result.content ?? []).filter((item) => item.type === 'text' && typeof item.text === 'string').map((item) => item.text as string);
  if (texts.length === 0) return null;
  try {
    return JSON.parse(texts.join('\n'));
  } catch {
    return texts.join('\n');
  }
}

// --- Synchronisation vers le modèle JARVIS ------------------------------------

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.replace(',', '.')) : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

// Correspondance entre les catégories Finary et celles de JARVIS
// (actions, etf, crypto, immobilier, scpi, epargne, autres).
function categoryForAccount(accountType: string): string {
  if (accountType === 'crypto') return 'crypto';
  if (accountType === 'real-estate') return 'immobilier';
  if (accountType === 'saving' || accountType === 'checking') return 'epargne';
  return 'autres';
}

function looksLikeEtf(name: string, symbol: string): boolean {
  const haystack = `${name} ${symbol}`;
  return /\bETF\b|UCITS|MSCI (World|ACWI|EM|Emerging|Europe|USA|Japan|Pacific)|S&P ?500|Nasdaq|Euro Stoxx|STOXX|CAC 40|FTSE|iShares|Lyxor|Xtrackers|Vanguard|SPDR|WisdomTree|Invesco|BNP Paribas Easy|BNPP Easy|Amundi (ETF|Index|MSCI|S&P)/i.test(haystack);
}

function liabilityTypeFor(name: string, loanType: string): string {
  const haystack = `${name} ${loanType}`.toLowerCase();
  if (/immo|mortgage|habitat|foncier/.test(haystack)) return 'credit_immobilier';
  if (/conso|auto|voiture|renouvelable|travaux|etudiant|loan/.test(haystack)) return 'credit_conso';
  return 'autre';
}

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

interface FxTable {
  /** Taux BCE : 1 EUR = rates[devise]. */
  rates: Record<string, number>;
  date: string | null;
}

async function fetchFx(symbols: string[]): Promise<FxTable> {
  const list = symbols.filter((code) => code && code !== 'EUR');
  if (list.length === 0) return { rates: {}, date: null };
  try {
    const response = await fetch(`https://api.frankfurter.dev/v1/latest?base=EUR&symbols=${encodeURIComponent(list.join(','))}`, {
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return { rates: {}, date: null };
    const data = (await response.json()) as { date?: string; rates?: Record<string, number> };
    return { rates: data.rates ?? {}, date: data.date ?? null };
  } catch {
    return { rates: {}, date: null };
  }
}

function itemRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function includedById(included: unknown): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  if (!Array.isArray(included)) return map;
  for (const entry of included) {
    const record = itemRecord(entry);
    if (typeof record.id === 'string') map.set(record.id, record);
  }
  return map;
}

function relationId(item: Record<string, unknown>, name: string): string | null {
  const relationships = itemRecord(item.relationships);
  const relation = itemRecord(relationships[name]);
  const data = itemRecord(relation.data);
  return typeof data.id === 'string' ? data.id : null;
}

interface ConvertContext {
  /** Taux EUR → devise (BCE). */
  fx: Record<string, number>;
  /** Repli par compte : valeur EUR / valeur dans la devise du compte. */
  fallbackFactor: number;
}

/** Convertit un montant exprimé dans `currency` vers l'euro. */
function toEur(amount: number, currency: string, ctx: ConvertContext): number {
  if (currency === 'EUR' || !currency) return amount;
  const rate = ctx.fx[currency];
  if (typeof rate === 'number' && rate > 0) return amount / rate;
  return amount * (ctx.fallbackFactor > 0 ? ctx.fallbackFactor : 1);
}

interface HoldingOut {
  id: string;
  name: string;
  symbol: string;
  category: string;
  quantity: number;
  avgPrice: number;
  currentPrice: number;
  currency: 'EUR';
  purchaseDate?: string;
  /** SCPI uniquement : prix de souscription et valeur de retrait. */
  buyPrice?: number;
  sellPrice?: number;
  /** Revenu annuel estimé en euros (dividendes, loyers SCPI, intérêts). */
  annualIncome?: number;
  /** Code ISIN (interne, sert à retrouver les dividendes). */
  isin?: string;
  updatedAt: string;
}

interface MappedAccount {
  holdings: HoldingOut[];
  liabilities: Array<Record<string, unknown>>;
}

function mapAccountHoldings(
  account: { id?: unknown; attributes?: Record<string, unknown> },
  response: Record<string, unknown>,
  ctx: ConvertContext,
  nowISO: string,
): MappedAccount {
  const attrs = itemRecord(account.attributes);
  const accountId = typeof account.id === 'string' ? account.id : '';
  const accountName = str(attrs.name, 'Actif');
  const accountType = str(attrs.account_type, 'other');
  const included = includedById(response.included);
  const items = Array.isArray(response.data) ? response.data : [];
  const holdings: HoldingOut[] = [];
  const liabilities: Array<Record<string, unknown>> = [];

  for (const rawItem of items) {
    const item = itemRecord(rawItem);
    const itemType = str(item.type);
    const a = itemRecord(item.attributes);
    const holdingId = str(a.holding_id) || str(item.id) || `${accountId}-${holdings.length}`;
    const updatedAt = str(a.updated_at, nowISO);
    const nativeCurrency = str(a.currency) || str(a.current_value_currency) || str(a.buying_price_currency) || str(attrs.currency, 'EUR');
    const nativeValue = num(a.current_value);
    const valueEur = toEur(nativeValue, nativeCurrency, ctx);

    if (itemType === 'loan-holdings' || accountType === 'loan') {
      const name = str(a.name, accountName);
      const loanType = str(a.loan_type);
      const liability: Record<string, unknown> = {
        id: `finary_${holdingId}`,
        name,
        type: liabilityTypeFor(name, loanType),
        balance: round2(valueEur),
      };
      if (a.monthly_repayment !== undefined && a.monthly_repayment !== null) liability.monthlyPayment = round2(toEur(num(a.monthly_repayment), nativeCurrency, ctx));
      if (a.interest_rate !== undefined && a.interest_rate !== null) liability.rate = num(a.interest_rate);
      liabilities.push(liability);
      continue;
    }

    if (itemType === 'security' || itemType === 'cash') {
      const quantity = num(a.quantity) || (num(a.current_price) > 0 ? nativeValue / num(a.current_price) : 1);
      const nativeUnitPrice = num(a.current_price) || (quantity > 0 ? nativeValue / quantity : 0);
      // Le coût de revient Finary (cost_basis) sert de référence au capital investi ; à défaut,
      // le prix d'achat. Si aucun coût n'est connu, on ne remplace JAMAIS par le cours actuel
      // (cela ferait passer la valeur de marché pour un montant investi).
      const costTotal = num(a.cost_basis) > 0 ? num(a.cost_basis) : num(a.buying_price) > 0 ? num(a.buying_price) * quantity : 0;
      const nativeAvgPrice = quantity > 0 && costTotal > 0 ? costTotal / quantity : 0;
      const name = str(a.name, itemType === 'cash' ? accountName : 'Actif');
      const symbol = str(a.symbol);
      const holding: HoldingOut = {
        id: `finary_${holdingId}`,
        name,
        symbol,
        category: itemType === 'cash' ? 'epargne' : looksLikeEtf(name, symbol) ? 'etf' : 'actions',
        quantity: round6(quantity),
        avgPrice: round6(toEur(nativeAvgPrice, nativeCurrency, ctx)),
        currentPrice: round6(toEur(nativeUnitPrice, nativeCurrency, ctx)),
        currency: 'EUR',
        updatedAt,
      };
      if (typeof a.purchased_at === 'string' && /^\d{4}-\d{2}-\d{2}/.test(a.purchased_at)) holding.purchaseDate = a.purchased_at.slice(0, 10);
      if (typeof a.isin === 'string' && a.isin.trim()) holding.isin = a.isin.trim().toUpperCase();
      holdings.push(holding);
      continue;
    }

    const currencyRef = included.get(relationId(item, 'currency') ?? '');
    const currencyAttrs = itemRecord(currencyRef?.attributes);
    const scpiRef = included.get(relationId(item, 'scpi') ?? '');
    const scpiName = str(itemRecord(scpiRef?.attributes).name);

    if (itemType === 'crypto-holdings') {
      const quantity = num(a.quantity);
      const currentPriceEur = quantity > 0 ? valueEur / quantity : 0;
      const boughtEur = num(a.buying_price) > 0 ? toEur(num(a.buying_price), nativeCurrency === 'EUR' ? 'EUR' : nativeCurrency, ctx) : currentPriceEur;
      holdings.push({
        id: `finary_${holdingId}`,
        name: str(currencyAttrs.name, accountName),
        symbol: str(currencyAttrs.code),
        category: 'crypto',
        quantity: round6(quantity),
        avgPrice: round6(boughtEur),
        currentPrice: round6(currentPriceEur),
        currency: 'EUR',
        updatedAt,
      });
      continue;
    }

    if (itemType === 'fiat-holdings') {
      // Espèces / livrets : pas de coût de revient distinct de la valeur. On ne les compte donc
      // pas dans le montant investi (avgPrice = 0) pour ne pas gonfler le coût d'acquisition.
      const quantity = num(a.quantity) || valueEur;
      const fiatYield = num(attrs.annual_yield_percent);
      const fiatHolding: HoldingOut = {
        id: `finary_${holdingId}`,
        name: str(a.name, accountName),
        symbol: str(currencyAttrs.code),
        category: categoryForAccount(accountType) === 'autres' ? 'epargne' : categoryForAccount(accountType),
        quantity: round6(quantity),
        avgPrice: 0,
        currentPrice: round6(quantity > 0 ? valueEur / quantity : 1),
        currency: 'EUR',
        updatedAt,
      };
      if (fiatYield > 0) fiatHolding.annualIncome = round2(valueEur * (fiatYield / 100));
      holdings.push(fiatHolding);
      continue;
    }

    if (itemType === 'scpi-holdings') {
      const shares = num(a.shares) || num(a.quantity);
      const currentPriceEur = shares > 0 ? valueEur / shares : 0;
      const boughtEur = num(a.buying_price) > 0 ? toEur(num(a.buying_price), nativeCurrency, ctx) : 0;
      const scpiAttrs = itemRecord(scpiRef?.attributes);
      const scpiSubscription = num(scpiAttrs.subscription_price);
      const scpiWithdrawal = num(scpiAttrs.current_price);
      const scpiCurrency = str(scpiAttrs.current_price_currency_code, 'EUR') || 'EUR';
      const buyPrice = num(a.buying_price) > 0 ? toEur(num(a.buying_price), nativeCurrency, ctx) : scpiSubscription > 0 ? toEur(scpiSubscription, scpiCurrency, ctx) : 0;
      const sellPrice = scpiWithdrawal > 0 ? toEur(scpiWithdrawal, scpiCurrency, ctx) : currentPriceEur;
      const holding: HoldingOut & { buyPrice?: number; sellPrice?: number } = {
        id: `finary_${holdingId}`,
        name: scpiName || accountName,
        symbol: '',
        category: 'scpi',
        quantity: round6(shares),
        avgPrice: round6(buyPrice || boughtEur),
        currentPrice: round6(currentPriceEur),
        buyPrice: buyPrice > 0 ? round6(buyPrice) : undefined,
        sellPrice: sellPrice > 0 ? round6(sellPrice) : undefined,
        currency: 'EUR',
        updatedAt,
      };
      // Taux de distribution sur valeur de marché fourni par Finary : loyers annuels estimés.
      const tdvm = num(scpiAttrs.tdvm_ratio);
      if (tdvm > 0) holding.annualIncome = round2(valueEur * tdvm);
      if (typeof a.purchased_at === 'string' && /^\d{4}-\d{2}-\d{2}/.test(a.purchased_at)) holding.purchaseDate = a.purchased_at.slice(0, 10);
      holdings.push(holding);
      continue;
    }

    // Type inconnu : on conserve la ligne avec les champs disponibles.
    if (nativeValue > 0 || num(a.quantity) > 0) {
      const quantity = num(a.quantity) || 1;
      const holding: HoldingOut = {
        id: `finary_${holdingId}`,
        name: str(a.name, accountName),
        symbol: str(a.symbol),
        category: categoryForAccount(accountType),
        quantity: round6(quantity),
        avgPrice: round6(num(a.buying_price) > 0 ? toEur(num(a.buying_price), nativeCurrency, ctx) : 0),
        currentPrice: round6(quantity > 0 ? valueEur / quantity : 0),
        currency: 'EUR',
        updatedAt,
      };
      if (typeof a.purchased_at === 'string' && /^\d{4}-\d{2}-\d{2}/.test(a.purchased_at)) holding.purchaseDate = a.purchased_at.slice(0, 10);
      holdings.push(holding);
    }
  }

  return { holdings, liabilities };
}

async function fetchAllHoldings(token: string, accountId: string): Promise<Record<string, unknown>> {
  const limit = 1000;
  let offset = 0;
  let combined: Record<string, unknown> = {};
  for (let page = 0; page < 20; page += 1) {
    const result = itemRecord(await callTool(token, 'holdings', { account_id: accountId, limit, offset }));
    const data = Array.isArray(result.data) ? (result.data as unknown[]) : [];
    if (page === 0) combined = { ...result };
    else {
      combined.data = [...(Array.isArray(combined.data) ? (combined.data as unknown[]) : []), ...data];
      combined.included = [...(Array.isArray(combined.included) ? (combined.included as unknown[]) : []), ...(Array.isArray(result.included) ? (result.included as unknown[]) : [])];
    }
    const meta = itemRecord(result.meta);
    if (!meta.has_more || data.length === 0) break;
    offset += limit;
  }
  return combined;
}

// --- Dividendes (Yahoo Finance, cache 24 h) ---------------------------------

const dividendCache = new Map<string, { at: number; perShare: number; currency: string }>();
const DIVIDEND_CACHE_MS = 24 * 60 * 60 * 1000;

async function fetchJsonTimed(url: string, timeoutMs = 7000): Promise<unknown | null> {
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36', Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

async function resolveYahooSymbol(query: string): Promise<string | null> {
  const data = itemRecord(await fetchJsonTimed(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=5&newsCount=0`));
  const quotes = Array.isArray(data.quotes) ? (data.quotes as Array<Record<string, unknown>>) : [];
  for (const quote of quotes) {
    const symbol = str(quote.symbol);
    const type = str(quote.quoteType).toUpperCase();
    if (symbol && (type === 'EQUITY' || type === 'ETF' || type === 'MUTUALFUND' || type === '')) return symbol;
  }
  return null;
}

async function dividendPerShareFor(holding: HoldingOut): Promise<{ perShare: number; currency: string } | null> {
  const key = (holding.isin || holding.symbol || holding.id).toUpperCase();
  const cached = dividendCache.get(key);
  if (cached && Date.now() - cached.at < DIVIDEND_CACHE_MS) return { perShare: cached.perShare, currency: cached.currency };

  let symbol: string | null = null;
  if (holding.isin) symbol = await resolveYahooSymbol(holding.isin);
  if (!symbol && holding.symbol) symbol = await resolveYahooSymbol(holding.symbol);
  // Dernier recours : le symbole Finary tel quel (souvent valide pour les titres américains).
  const candidates = [symbol, holding.symbol].filter((value, index, list): value is string => Boolean(value) && list.indexOf(value) === index);
  let perShare = 0;
  let currency = 'EUR';
  let found = false;
  for (const candidate of candidates) {
    const chart = itemRecord(await fetchJsonTimed(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(candidate)}?range=1y&interval=1d&events=div`));
    const results = Array.isArray(chart.chart && itemRecord(chart.chart).result) ? (itemRecord(chart.chart).result as Array<Record<string, unknown>>) : [];
    const first = results[0];
    if (!first) continue;
    const meta = itemRecord(first.meta);
    currency = str(meta.currency, 'EUR') || 'EUR';
    const events = itemRecord(first.events);
    const dividends = itemRecord(events.dividends);
    const cutoff = Date.now() - 365 * 24 * 60 * 60 * 1000;
    let sum = 0;
    for (const value of Object.values(dividends)) {
      const entry = itemRecord(value);
      const dateMs = typeof entry.date === 'number' ? entry.date * 1000 : Number(entry.date) * 1000;
      if (Number.isFinite(dateMs) && dateMs >= cutoff) sum += num(entry.amount);
    }
    perShare = Math.round(sum * 1_000_000) / 1_000_000;
    found = true;
    break;
  }
  if (!found) return null;
  if (dividendCache.size > 500) dividendCache.clear();
  dividendCache.set(key, { at: Date.now(), perShare, currency });
  return { perShare, currency };
}

/** Renseigne le revenu annuel de dividendes (12 derniers mois) pour chaque action / ETF. */
async function enrichDividends(holdings: HoldingOut[], fx: Record<string, number>): Promise<void> {
  const targets = holdings.filter((holding) => (holding.category === 'actions' || holding.category === 'etf') && (holding.isin || holding.symbol) && holding.quantity > 0);
  const results: Array<{ holding: HoldingOut; dividend: { perShare: number; currency: string } | null }> = new Array(targets.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < targets.length) {
      const index = cursor;
      cursor += 1;
      const holding = targets[index];
      results[index] = { holding, dividend: await dividendPerShareFor(holding) };
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, Math.max(1, targets.length)) }, () => worker()));

  // Certaines devises (CAD par exemple) n'apparaissent que dans les dividendes : compléter les taux.
  const missing = new Set<string>();
  for (const { dividend } of results) {
    if (dividend && dividend.perShare > 0 && dividend.currency !== 'EUR' && !(dividend.currency in fx)) missing.add(dividend.currency);
  }
  if (missing.size > 0) {
    const extra = await fetchFx([...missing]);
    Object.assign(fx, extra.rates);
  }

  for (const { holding, dividend } of results) {
    if (!dividend || dividend.perShare <= 0) continue;
    let perShareEur = dividend.perShare;
    if (dividend.currency !== 'EUR') {
      const rate = fx[dividend.currency];
      if (typeof rate !== 'number' || rate <= 0) continue;
      perShareEur = dividend.perShare / rate;
    }
    holding.annualIncome = round2((holding.annualIncome ?? 0) + holding.quantity * perShareEur);
  }
}

async function buildSyncPayload(token: string): Promise<Record<string, unknown>> {
  await mcpHandshake(token);
  const tools = await listTools(token);
  const names = new Set(tools.map((tool) => tool.name));
  for (const required of ['get_portfolio_overview', 'accounts', 'holdings', 'get_wealth_history']) {
    if (!names.has(required)) throw new Error(`Outil MCP Finary manquant : ${required}.`);
  }
  const nowISO = new Date().toISOString();

  const overview = itemRecord(await callTool(token, 'get_portfolio_overview', { period: 'all' }));
  const accountsResponse = itemRecord(await callTool(token, 'accounts', {}));
  const history = itemRecord(await callTool(token, 'get_wealth_history', { period: 'all' }));

  const accounts = Array.isArray(accountsResponse.data) ? (accountsResponse.data as Array<Record<string, unknown>>) : [];

  // Comptes bancaires (checking) non importés : seuls les actifs, crédits et relevés sont conservés.
  const importable = accounts.filter((account) => {
    const attrs = itemRecord(account.attributes);
    const type = str(attrs.account_type);
    return type !== 'checking';
  });

  // Devises natives des lignes pour le taux de change BCE.
  const currencies = new Set<string>();
  const holdingsByAccount = new Map<string, Record<string, unknown>>();
  // Cours de change fournis par Finary (prix en USD de 1 unité de devise, dans `included`).
  const fiatUsdPrice = new Map<string, number>();
  for (const account of importable) {
    const attrs = itemRecord(account.attributes);
    const accountType = str(attrs.account_type);
    const accountId = str(account.id);
    if (!accountId) continue;
    if (accountType === 'loan') continue;
    const result = await fetchAllHoldings(token, accountId);
    holdingsByAccount.set(accountId, result);
    for (const rawItem of Array.isArray(result.data) ? (result.data as unknown[]) : []) {
      const item = itemRecord(rawItem);
      const a = itemRecord(item.attributes);
      const currency = str(a.currency) || str(a.current_value_currency) || str(attrs.currency, 'EUR');
      if (currency) currencies.add(currency);
    }
    for (const rawIncluded of Array.isArray(result.included) ? (result.included as unknown[]) : []) {
      const inc = itemRecord(rawIncluded);
      if (str(inc.type) !== 'currencies') continue;
      const ia = itemRecord(inc.attributes);
      const code = str(ia.code).toUpperCase();
      const price = num(ia.current_price);
      const priceCurrency = str(ia.current_price_currency_code).toUpperCase();
      if (code && price > 0 && priceCurrency === 'USD' && str(ia.currency_type) === 'fiat') {
        fiatUsdPrice.set(code, price);
      }
    }
  }
  const fxTable = await fetchFx([...currencies]);
  // Finary convertit avec ses propres cours : on les préfère aux taux BCE quand ils existent.
  const eurUsd = fiatUsdPrice.get('EUR');
  if (eurUsd && eurUsd > 0) {
    fxTable.rates.USD = eurUsd;
    for (const [code, priceInUsd] of fiatUsdPrice) {
      if (code !== 'EUR' && code !== 'USD' && priceInUsd > 0) fxTable.rates[code] = eurUsd / priceInUsd;
    }
  }

  const holdings: HoldingOut[] = [];
  const liabilities: Array<Record<string, unknown>> = [];
  for (const account of importable) {
    const attrs = itemRecord(account.attributes);
    const accountType = str(attrs.account_type);
    const accountId = str(account.id);
    if (!accountId) continue;
    const accountCurrency = str(attrs.currency, 'EUR');
    const nativeBalance = num(attrs.balance);
    const eurBalance = num(attrs.total_owned_value_eur) || toEur(nativeBalance, accountCurrency, { fx: fxTable.rates, fallbackFactor: 1 });
    const response = accountType === 'loan' ? itemRecord(await fetchAllHoldings(token, accountId)) : holdingsByAccount.get(accountId) ?? {};
    const ctx: ConvertContext = {
      fx: fxTable.rates,
      fallbackFactor: accountCurrency !== 'EUR' && nativeBalance > 0 ? eurBalance / nativeBalance : 1,
    };
    const mapped = mapAccountHoldings(account, response, ctx, nowISO);
    holdings.push(...mapped.holdings);
    liabilities.push(...mapped.liabilities);
  }

  await enrichDividends(holdings, fxTable.rates);

  // Relevés : historique net Finary (famille), sans invention de points.
  const family = itemRecord(history.family);
  const points = Array.isArray(family.points) ? (family.points as Array<Record<string, unknown>>) : [];
  const snapshots: Array<Record<string, unknown>> = [];
  const seenDates = new Set<string>();
  for (const point of points) {
    const at = str(point.at);
    const date = at.slice(0, 10);
    const value = num(point.value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || seenDates.has(date) || value <= 0) continue;
    seenDates.add(date);
    snapshots.push({
      id: `finary_snap_${date}`,
      date,
      netWorth: round2(value),
      portfolioValue: null,
      invested: null,
      note: 'Finary',
      source: 'import',
    });
  }
  snapshots.sort((a, b) => String(a.date).localeCompare(String(b.date)));

  // Objectifs Finary (lecture seule) : projet de vie, matelas de sécurité.
  const goals: Array<Record<string, unknown>> = [];
  if (names.has('goals')) {
    try {
      const goalsResponse = itemRecord(await callTool(token, 'goals', {}));
      const rawGoals = Array.isArray(goalsResponse.goals) ? (goalsResponse.goals as Array<Record<string, unknown>>) : [];
      for (const rawGoal of rawGoals) {
        const goal = itemRecord(rawGoal);
        const plan = itemRecord(goal.plan);
        const progress = itemRecord(goal.progress);
        const goalType = str(goal.goal_type);
        const kind = goalType === 'safety_net' || goalType === 'life_project' ? goalType : 'autre';
        const nullableNum = (value: unknown): number | null => (value === undefined || value === null ? null : num(value));
        const resolved = progress.kind === 'resolved';
        goals.push({
          id: str(goal.id),
          name: str(goal.name, 'Objectif'),
          kind,
          currency: str(progress.currency, str(goal.currency, 'EUR')),
          currentAmount: resolved ? nullableNum(progress.current_amount) : null,
          targetAmount: resolved ? nullableNum(progress.target_amount) : nullableNum(plan.target_amount),
          status: typeof progress.status === 'string' ? progress.status : null,
          targetDate: typeof goal.target_date === 'string' ? goal.target_date : null,
          monthlyContribution: nullableNum(progress.monthly_contribution_amount) ?? nullableNum(plan.contribution_amount),
          monthlyExpenses: nullableNum(plan.monthly_expenses_amount) ?? nullableNum(progress.monthly_expenses_amount),
          targetCoverageMonths: nullableNum(plan.target_coverage_months),
          currentCoverageMonths: nullableNum(progress.current_coverage_months),
          requiredAnnualReturn: nullableNum(progress.required_annual_return),
          expectedAnnualReturn: nullableNum(progress.expected_annual_return),
          updatedAt: typeof goal.updated_at === 'string' ? goal.updated_at : undefined,
        });
      }
    } catch {
      // Objectifs indisponibles : on n'invente rien, la liste reste vide.
    }
  }

  const balanceSheet = itemRecord(overview.balance_sheet);
  store.lastSyncAt = nowISO;
  store.lastError = null;
  await saveStore(store);
  return {
    syncedAt: nowISO,
    holdings,
    liabilities,
    transactions: [],
    snapshots,
    goals,
    finary: {
      currency: str(itemRecord(overview.view).currency, 'EUR'),
      grossAssets: num(balanceSheet.owned_gross_assets_effective) || null,
      liabilities: num(balanceSheet.owned_liabilities_effective) || null,
      netWorth: num(balanceSheet.owned_net_worth_effective) || null,
      fxDate: fxTable.date,
      fxMissing: [...currencies].filter((code) => code !== 'EUR' && !(code in fxTable.rates)),
      accountsImported: importable.filter((account) => str(itemRecord(account.attributes).account_type) !== 'loan').length,
      accountsSkipped: accounts.length - importable.length,
    },
  };
}

// --- Synchronisation entre appareils (Firestore chiffré, collection dédiée) --------
// Le document agentIa/finary n'est jamais lu ni écrit par ces routes.
let syncStoreInstance: SyncStore | null = null;
function getSyncStore(): SyncStore | null {
  const key = (process.env.TOKEN_ENC_KEY ?? '').trim();
  if (!key) return null;
  try {
    if (!syncStoreInstance) syncStoreInstance = createSyncStore(key);
    return syncStoreInstance;
  } catch {
    return null;
  }
}

async function handleSyncRoute(request: Request, url: URL): Promise<Response> {
  const storeSync = getSyncStore();
  if (!storeSync) {
    return json({ error: 'Synchronisation non configurée sur le backend (TOKEN_ENC_KEY manquant ou invalide).' }, 503);
  }
  // GET /api/sync/index : métadonnées (id, version, supprimé, date) sans contenu.
  if (url.pathname === '/api/sync/index' && request.method === 'GET') {
    try {
      const documents = await storeSync.listDocuments();
      return json({ documents });
    } catch {
      return json({ error: 'Lecture de la synchronisation impossible. Réessayez plus tard.' }, 503);
    }
  }
  const docPrefix = '/api/sync/doc/';
  const docId = url.pathname.startsWith(docPrefix) ? decodeURIComponent(url.pathname.slice(docPrefix.length)) : '';
  if (url.pathname.startsWith(docPrefix) && request.method === 'GET') {
    try {
      const doc = await storeSync.getDocument(docId);
      if (!doc) return json({ error: 'Document de synchronisation introuvable.' }, 404);
      return json({ id: doc.id, version: doc.version, deleted: doc.deleted, updatedAt: doc.updatedAt, payload: doc.payload });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (/invalide/i.test(message)) return json({ error: 'Identifiant de document invalide.' }, 400);
      return json({ error: 'Lecture de la synchronisation impossible. Réessayez plus tard.' }, 503);
    }
  }
  if (url.pathname.startsWith(docPrefix) && request.method === 'PUT') {
    const parsed = await readJsonBody(request, 4 * 1024 * 1024);
    if (!parsed.ok) return json({ error: parsed.message }, parsed.status);
    const body = (parsed.value && typeof parsed.value === 'object' ? parsed.value : {}) as Record<string, unknown>;
    const expectedVersion = typeof body.expectedVersion === 'number' && Number.isInteger(body.expectedVersion) ? body.expectedVersion : -1;
    if (expectedVersion < 0) return json({ error: 'Champ expectedVersion invalide.' }, 400);
    const deleted = body.deleted === true;
    const payload = body.payload === undefined ? (deleted ? { deleted: true } : undefined) : body.payload;
    if (payload === undefined) return json({ error: 'Champ payload obligatoire.' }, 400);
    try {
      const result = await storeSync.putDocument({ id: docId, expectedVersion, payload, deleted });
      if (result.conflict) {
        return json(
          { error: 'Version périmée : le document a changé sur un autre appareil.', code: 'version_conflict', currentVersion: result.currentVersion ?? 0 },
          409,
        );
      }
      if (result.tooLarge) {
        return json({ error: `Document trop volumineux : limite de ${Math.round(SYNC_MAX_PAYLOAD_BYTES / 1000)} Ko après compression et chiffrement.` }, 413);
      }
      if (!result.ok || !result.doc) return json({ error: 'Écriture de la synchronisation impossible.' }, 503);
      return json({ ok: true, ...result.doc });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (/invalide/i.test(message)) return json({ error: 'Identifiant de document invalide.' }, 400);
      // Lecture ou écriture Firestore impossible : aucun contenu n'est journalisé.
      return json({ error: 'Synchronisation indisponible : lecture ou écriture impossible.' }, 503);
    }
  }
  return json({ error: 'Route de synchronisation introuvable.' }, 404);
}

// --- Serveur HTTP -------------------------------------------------------------

function corsHeaders(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Private-Network': 'true',
    Vary: 'Origin',
    'Access-Control-Max-Age': '600',
  };
}

const server = Bun.serve({
  port: PORT,
  hostname: HOSTNAME,
  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const allowed = origin && ALLOWED_ORIGINS.has(origin) ? corsHeaders(origin) : {};

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: allowed });
    }

    const withCors = (response: Response): Response => {
      if (origin && ALLOWED_ORIGINS.has(origin)) {
        for (const [key, value] of Object.entries(corsHeaders(origin))) {
          if (key !== 'Access-Control-Allow-Methods' && key !== 'Access-Control-Allow-Headers' && key !== 'Access-Control-Max-Age' && key !== 'Access-Control-Allow-Private-Network') {
            response.headers.set(key, value);
          }
        }
        response.headers.set('Access-Control-Allow-Origin', origin);
      }
      return response;
    };

    // Sonde de santé Cloud Run : publique, sans donnée sensible.
    if (url.pathname === '/health' && request.method === 'GET') {
      return json({ ok: true, service: 'jarvis-backend', time: new Date().toISOString() });
    }

    // Limitation de débit par IP (limite plus large pour la synchronisation multi-documents).
    const apiLimit = url.pathname.startsWith('/api/sync/') ? 1200 : 120;
    if (url.pathname.startsWith('/api/') && !allowRequest(`ip:${clientIp(request)}`, apiLimit)) {
      return withCors(json({ error: 'Trop de requêtes. Réessayez dans une minute.' }, 429));
    }

    try {
      // Le retour OAuth Finary vient du navigateur sans en-tête Authorization (redirection) :
      // il est protégé par le paramètre state à usage unique. Toutes les autres routes
      // /api exigent le jeton AGENT_IA_TOKEN (CORS n’est jamais utilisé comme authentification).
      // Seul le retour OAuth (/api/finary/callback) est public : Finary y redirige le navigateur
      // sans en-tête Authorization. Cet appel ne renvoie aucune donnée et n’aboutit que si le
      // paramètre state à usage unique correspond à une autorisation réellement lancée.
      // /api/finary/authorize exige un ticket à usage unique délivré par /api/finary/status (authentifié).
      const isOAuthCallback = url.pathname === '/api/finary/callback' && request.method === 'GET';
      // /api/finary/authorize est ouvert dans un nouvel onglet (sans en-tête) : il vérifie
      // lui-même un ticket à usage unique ou un jeton Bearer, juste en dessous.
      const isOAuthAuthorize = url.pathname === '/api/finary/authorize' && request.method === 'GET';
      // Routes publiques de connexion Google : config (identifiant client) et échange du jeton d’identité.
      const isAuthConfig = url.pathname === '/api/auth/config' && request.method === 'GET';
      const isAuthGoogle = url.pathname === '/api/auth/google' && request.method === 'POST';
      if (url.pathname.startsWith('/api/') && !isOAuthCallback && !isOAuthAuthorize && !isAuthConfig && !isAuthGoogle) {
        if (!AUTH_TOKEN && !GOOGLE_AUTH_ENABLED) {
          return withCors(json({ error: 'Authentification non configurée sur le backend (AGENT_IA_TOKEN manquant).' }, 503));
        }
        if (!isAuthorized(request)) {
          return withCors(json({ error: 'Jeton d’accès manquant ou invalide.' }, 401));
        }
      }

      if (isAuthConfig) {
        return withCors(
          json({
            enabled: GOOGLE_AUTH_ENABLED,
            clientId: GOOGLE_AUTH_ENABLED ? GOOGLE_CLIENT_ID : null,
            error: GOOGLE_AUTH_ERROR,
          }),
        );
      }

      if (isAuthGoogle) {
        if (!GOOGLE_AUTH_ENABLED) {
          return withCors(json({ error: GOOGLE_AUTH_ERROR }, 503));
        }
        if (!allowRequest(`google:${clientIp(request)}`, 10)) {
          return withCors(json({ error: 'Trop de tentatives de connexion. Réessayez dans une minute.' }, 429));
        }
        const parsed = await readJsonBody(request, 8 * 1024);
        if (!parsed.ok) return withCors(json({ error: parsed.message }, parsed.status));
        const body = (parsed.value && typeof parsed.value === 'object' ? parsed.value : {}) as Record<string, unknown>;
        const credential = typeof body.credential === 'string' ? body.credential : '';
        const check = await verifyGoogleIdToken(credential, { clientId: GOOGLE_CLIENT_ID, allowedEmail: ALLOWED_EMAIL });
        if (!check.ok) {
          return withCors(json({ error: check.reason }, 401));
        }
        const session = createSessionToken(SESSION_SECRET);
        // Aucun jeton ni email n’est journalisé.
        return withCors(json({ token: session.token, expiresAt: session.expiresAt }));
      }

      // Stockage Firestore illisible : erreur claire, aucune lecture ni écriture du store.
      if (storeError && url.pathname.startsWith('/api/finary/')) {
        if (isOAuthCallback) return html('Stockage Finary indisponible', storeError);
        return withCors(json({ error: storeError }, 503));
      }

      if (url.pathname.startsWith('/api/sync/')) {
        return withCors(await handleSyncRoute(request, url));
      }

      if (url.pathname === '/api/ai/models' && request.method === 'GET') {
        if (!GEMINI_API_KEY) {
          return withCors(aiError('Clé Gemini absente sur le backend (GEMINI_API_KEY).', 503));
        }
        return withCors(
          json({
            object: 'list',
            data: [...FREE_GEMINI_MODELS].map((id) => ({ id, object: 'model', owned_by: 'google' })),
          }),
        );
      }

      if (url.pathname === '/api/ai/chat/completions' && request.method === 'POST') {
        if (!allowRequest(`chat:${clientIp(request)}`, 20)) {
          return withCors(aiError('Trop de messages envoyés. Réessayez dans une minute.', 429));
        }
        return await handleGeminiChat(request, origin);
      }

      if (url.pathname === '/api/cars/search' && request.method === 'POST') {
        if (!allowRequest(`cars:${clientIp(request)}`, 20)) {
          return withCors(json({ error: 'Trop de recherches. Réessayez dans une minute.' }, 429));
        }
        return await handleCarSearch(request, origin);
      }

      if (url.pathname === '/api/finary/status' && request.method === 'GET') {
        const connected = Boolean(store.tokens?.refresh_token || store.tokens?.access_token);
        const payload = {
          connected,
          lastSyncAt: store.lastSyncAt ?? null,
          scopes: store.scopes ?? (store.tokens?.scope ? store.tokens.scope.split(' ') : []),
          authorizeUrl: connected ? null : `${PUBLIC_URL}/api/finary/authorize?ticket=${issueAuthorizeTicket()}`,
          error: store.lastError ?? null,
        };
        return withCors(json(payload));
      }

      if (url.pathname === '/api/finary/authorize' && request.method === 'GET') {
        // Accepte soit un jeton Bearer valide (appel direct), soit un ticket à usage unique
        // obtenu via /api/finary/status (ouverture dans un nouvel onglet).
        const ticketOk = consumeAuthorizeTicket(url.searchParams.get('ticket'));
        if (!ticketOk && !isAuthorized(request)) {
          return withCors(json({ error: 'Lien d’autorisation invalide ou expiré. Revenez dans Paramètres → Connexions → Finary et réessayez.' }, 403));
        }
        const target = await buildAuthorizeUrl();
        return Response.redirect(target, 302);
      }

      if (url.pathname === '/api/finary/callback' && request.method === 'GET') {
        const error = url.searchParams.get('error');
        if (error) {
          return html('Connexion Finary refusée', `Finary a refusé l’autorisation : ${error}. Vous pouvez fermer cet onglet et réessayer.`);
        }
        const code = url.searchParams.get('code');
        const state = url.searchParams.get('state');
        if (!code || !state || !pendingAuth.has(state)) {
          return html('Connexion Finary impossible', 'Le paramètre de sécurité est manquant ou expiré. Recommencez depuis Paramètres → Connexions → Finary dans JARVIS.');
        }
        const pending = pendingAuth.get(state);
        pendingAuth.delete(state);
        if (!pending) return html('Connexion Finary impossible', 'Session d’autorisation introuvable.');
        try {
          store.tokens = await exchangeCode(code, pending.verifier);
          store.lastError = null;
          store.scopes = (store.tokens.scope ?? '').split(' ').filter(Boolean);
          try {
            await saveStore(store);
          } catch (saveErr) {
            return html('Connexion Finary impossible', saveErr instanceof Error ? saveErr.message : 'Écriture du stockage impossible.');
          }
          return html('Connexion Finary réussie', 'L’accès en lecture seule est autorisé. Vous pouvez fermer cet onglet, puis cliquer sur « Vérifier le statut » dans Paramètres → Connexions → Finary.');
        } catch (err) {
          store.lastError = err instanceof Error ? err.message : 'Erreur inconnue';
          try {
            await saveStore(store);
          } catch {
            /* écriture déjà signalée comme indisponible */
          }
          return html('Connexion Finary impossible', store.lastError);
        }
      }

      if (url.pathname === '/api/finary/sync' && request.method === 'POST') {
        const token = await getAccessToken();
        if (!token) return withCors(json({ error: 'Finary n’est pas connecté.' }, 401));
        const result = await buildSyncPayload(token);
        return withCors(json(result));
      }

      if (url.pathname === '/api/finary/tools' && request.method === 'GET') {
        const token = await getAccessToken();
        if (!token) return withCors(json({ error: 'Finary n’est pas connecté.' }, 401));
        const tools = await listTools(token);
        return withCors(json({ tools }));
      }

      if (url.pathname === '/api/finary/disconnect' && request.method === 'POST') {
        const refresh = store.tokens?.refresh_token;
        const clientId = store.clientId;
        const previous = { tokens: store.tokens, scopes: store.scopes, lastError: store.lastError };
        store.tokens = undefined;
        store.scopes = [];
        store.lastError = null;
        try {
          await saveStore(store);
        } catch (err) {
          Object.assign(store, previous);
          throw err;
        }
        if (refresh && clientId) {
          try {
            await fetch(CLERK_REVOKE, {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: new URLSearchParams({ token: refresh, client_id: clientId }),
            });
          } catch {
            /* révocation facultative */
          }
        }
        return withCors(json({ ok: true }));
      }

      return json({ error: 'Route inconnue.' }, 404, origin);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur inconnue';
      if (url.pathname === '/api/finary/status' && request.method === 'GET' && !storeError) {
        store.lastError = message;
        try {
          await saveStore(store);
        } catch {
          /* écriture déjà signalée comme indisponible */
        }
        return withCors(json({ connected: false, lastSyncAt: store.lastSyncAt ?? null, scopes: [], authorizeUrl: null, error: message }));
      }
      return withCors(json({ error: message }, 500));
    }
  },
});

console.log(`Backend JARVIS prêt sur ${PUBLIC_URL} (écoute ${HOSTNAME}:${PORT})`);
console.log(`Santé : ${PUBLIC_URL}/health`);
console.log(`Autorisation Finary : ${PUBLIC_URL}/api/finary/authorize`);
console.log(AUTH_TOKEN ? 'Authentification par jeton activée.' : 'ATTENTION : AGENT_IA_TOKEN absent, routes /api refusées (503).');
console.log(GOOGLE_AUTH_ENABLED ? 'Connexion Google activée.' : `ATTENTION : ${GOOGLE_AUTH_ERROR}`);
console.log(GEMINI_API_KEY ? 'Façade Gemini activée.' : 'GEMINI_API_KEY absent : routes /api/ai indisponibles (503).');
console.log(`Données Finary : ${DATA_FILE} (hors Git).`);
