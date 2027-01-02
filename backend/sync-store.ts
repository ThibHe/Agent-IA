// ---------------------------------------------------------------------------
// Synchronisation entre appareils : stockage Firestore chiffré et compressé
//
// - Un document par catégorie (collection agentIaSync) et un par conversation
//   (collection agentIaSyncConversations). Le document agentIa/finary n'est
//   jamais touché.
// - Contenu compressé (gzip) PUIS chiffré en AES-256-GCM avec TOKEN_ENC_KEY.
// - Numéro de version par document, vérifié de façon atomique par une
//   précondition Firestore (updateTime ou création seule). Une écriture
//   périmée est refusée (conflit) et rien n'est écrasé.
// - Aucun contenu n'est journalisé.
// ---------------------------------------------------------------------------

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { parseKeyHex } from './finary-store.ts';

const CATEGORY_COLLECTION = 'agentIaSync';
const CONVERSATION_COLLECTION = 'agentIaSyncConversations';
const CATEGORY_IDS = new Set(['settings', 'finance', 'agenda', 'tasks', 'news', 'automations', 'cars']);
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

/** Limite sous 1 Mo (1 048 576 octets) par document, marge pour les champs Firestore. */
export const SYNC_MAX_PAYLOAD_BYTES = 900_000;

export interface SyncDocMeta {
  id: string;
  version: number;
  deleted: boolean;
  updatedAt: string;
}

export interface SyncDocFull extends SyncDocMeta {
  payload: unknown;
  updateTime: string;
}

export interface SyncPutResult {
  ok: boolean;
  conflict?: boolean;
  tooLarge?: boolean;
  currentVersion?: number;
  doc?: SyncDocMeta;
}

export function isValidSyncDocId(id: string): boolean {
  if (typeof id !== 'string') return false;
  if (CATEGORY_IDS.has(id)) return true;
  if (/^backup_[A-Za-z0-9_-]{1,110}$/.test(id)) return true;
  return /^conv_[A-Za-z0-9_-]{1,140}$/.test(id);
}

function collectionFor(id: string): string {
  return id.startsWith('conv_') ? CONVERSATION_COLLECTION : CATEGORY_COLLECTION;
}

/** Compresse (gzip) puis chiffre (AES-256-GCM) une valeur JSON. */
export function compressAndEncryptPayload(value: unknown, keyHex: string): string {
  const key = parseKeyHex(keyHex);
  const iv = randomBytes(IV_BYTES);
  const compressed = gzipSync(Buffer.from(JSON.stringify(value), 'utf8'));
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]).toString('base64');
}

/** Déchiffre puis décompresse une valeur produite par compressAndEncryptPayload. */
export function decryptCompressedPayload(payload: string, keyHex: string): unknown {
  const key = parseKeyHex(keyHex);
  if (typeof payload !== 'string' || !payload.trim()) {
    throw new Error('Document de synchronisation illisible.');
  }
  const raw = Buffer.from(payload, 'base64');
  if (raw.length <= IV_BYTES + AUTH_TAG_BYTES) {
    throw new Error('Document de synchronisation incomplet.');
  }
  const iv = raw.subarray(0, IV_BYTES);
  const tag = raw.subarray(IV_BYTES, IV_BYTES + AUTH_TAG_BYTES);
  const ciphertext = raw.subarray(IV_BYTES + AUTH_TAG_BYTES);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const plain = gunzipSync(compressed).toString('utf8');
    return JSON.parse(plain) as unknown;
  } catch {
    throw new Error('Déchiffrement impossible : clé TOKEN_ENC_KEY incorrecte ou document altéré.');
  }
}

export interface SyncStore {
  listDocuments(): Promise<SyncDocMeta[]>;
  getDocument(id: string): Promise<SyncDocFull | null>;
  putDocument(input: { id: string; expectedVersion: number; payload: unknown; deleted: boolean }): Promise<SyncPutResult>;
}

interface RawDoc {
  updateTime: string;
  fields?: Record<string, { stringValue?: string; integerValue?: string; booleanValue?: boolean }>;
}

function parseDocMeta(id: string, raw: RawDoc): SyncDocMeta {
  const fields = raw.fields ?? {};
  const version = Number.parseInt(fields.version?.integerValue ?? '0', 10);
  return {
    id,
    version: Number.isFinite(version) ? version : 0,
    deleted: fields.deleted?.booleanValue === true,
    updatedAt: typeof fields.updatedAt?.stringValue === 'string' ? fields.updatedAt.stringValue : '',
  };
}

function docIdFromName(name: string): string {
  const parts = name.split('/');
  return parts[parts.length - 1] ?? '';
}

export function createSyncStore(keyHex: string, options: { metadataHost?: string; emulatorHost?: string } = {}): SyncStore {
  const normalizedKey = parseKeyHex(keyHex).toString('hex');
  const metadataHost = (options.metadataHost ?? process.env.GCE_METADATA_HOST ?? 'metadata.google.internal')
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '');
  const emulatorHost = (options.emulatorHost ?? process.env.FIRESTORE_EMULATOR_HOST ?? '')
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '');
  const firestoreBase = emulatorHost ? `http://${emulatorHost}/v1` : 'https://firestore.googleapis.com/v1';

  let cachedToken: { value: string; expiresAt: number } | null = null;
  let cachedProjectId: string | null = null;

  async function metadataText(path: string): Promise<string> {
    let response: Response;
    try {
      response = await fetch(`http://${metadataHost}${path}`, {
        headers: { 'Metadata-Flavor': 'Google' },
        signal: AbortSignal.timeout(5_000),
      });
    } catch {
      throw new Error('Serveur de métadonnées Google injoignable.');
    }
    if (!response.ok) throw new Error(`Serveur de métadonnées Google : réponse HTTP ${response.status}.`);
    return response.text();
  }

  async function accessToken(): Promise<string> {
    if (cachedToken && cachedToken.expiresAt - Date.now() > 60_000) return cachedToken.value;
    const text = await metadataText('/computeMetadata/v1/instance/service-accounts/default/token');
    let data: { access_token?: string; expires_in?: number };
    try {
      data = JSON.parse(text) as typeof data;
    } catch {
      throw new Error('Jeton du serveur de métadonnées illisible.');
    }
    if (!data.access_token) throw new Error('Jeton du serveur de métadonnées absent.');
    cachedToken = { value: data.access_token, expiresAt: Date.now() + (Number(data.expires_in) || 300) * 1000 };
    return cachedToken.value;
  }

  async function projectId(): Promise<string> {
    if (cachedProjectId) return cachedProjectId;
    const id = (await metadataText('/computeMetadata/v1/project/project-id')).trim();
    if (!id) throw new Error('Identifiant du projet Google introuvable.');
    cachedProjectId = id;
    return id;
  }

  async function headers(): Promise<Record<string, string>> {
    return {
      Authorization: `Bearer ${await accessToken()}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
  }

  async function baseDocumentsUrl(): Promise<string> {
    const project = await projectId();
    return `${firestoreBase}/projects/${encodeURIComponent(project)}/databases/(default)/documents`;
  }

  async function listCollection(collection: string): Promise<SyncDocMeta[]> {
    const base = await baseDocumentsUrl();
    const result: SyncDocMeta[] = [];
    let pageToken = '';
    for (let page = 0; page < 20; page += 1) {
      const params = new URLSearchParams({ pageSize: '300', 'mask.fieldPaths': 'version' });
      params.append('mask.fieldPaths', 'deleted');
      params.append('mask.fieldPaths', 'updatedAt');
      if (pageToken) params.set('pageToken', pageToken);
      const response = await fetch(`${base}/${collection}?${params.toString()}`, {
        headers: await headers(),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 404) break;
      if (!response.ok) throw new Error(`Lecture Firestore impossible (HTTP ${response.status}).`);
      const data = (await response.json()) as { documents?: Array<RawDoc & { name: string }>; nextPageToken?: string };
      for (const raw of data.documents ?? []) {
        const id = docIdFromName(raw.name);
        if (!isValidSyncDocId(id) || collectionFor(id) !== collection) continue;
        result.push(parseDocMeta(id, raw));
      }
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }
    return result;
  }

  async function getRaw(id: string): Promise<SyncDocFull | null> {
    const base = await baseDocumentsUrl();
    const response = await fetch(`${base}/${collectionFor(id)}/${encodeURIComponent(id)}`, {
      headers: await headers(),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Lecture Firestore impossible (HTTP ${response.status}).`);
    let raw: RawDoc & { name?: string };
    try {
      raw = (await response.json()) as typeof raw;
    } catch {
      throw new Error('Réponse Firestore illisible.');
    }
    const payloadField = raw.fields?.payload?.stringValue;
    if (typeof payloadField !== 'string' || !payloadField.trim()) {
      throw new Error('Document de synchronisation vide ou incomplet.');
    }
    const payload = decryptCompressedPayload(payloadField, normalizedKey);
    return {
      ...parseDocMeta(id, raw),
      payload,
      updateTime: typeof raw.updateTime === 'string' ? raw.updateTime : '',
    };
  }

  return {
    async listDocuments(): Promise<SyncDocMeta[]> {
      const [categories, conversations] = await Promise.all([
        listCollection(CATEGORY_COLLECTION),
        listCollection(CONVERSATION_COLLECTION),
      ]);
      return [...categories, ...conversations];
    },

    async getDocument(id: string): Promise<SyncDocFull | null> {
      if (!isValidSyncDocId(id)) throw new Error('Identifiant de document invalide.');
      return getRaw(id);
    },

    async putDocument(input): Promise<SyncPutResult> {
      const { id, expectedVersion, payload, deleted } = input;
      if (!isValidSyncDocId(id)) throw new Error('Identifiant de document invalide.');
      // 1) Lecture obligatoire avant toute écriture : en cas d'échec, on n'écrit rien.
      const existing = await getRaw(id);
      const existingVersion = existing?.version ?? 0;
      if (existingVersion !== expectedVersion) {
        return { ok: false, conflict: true, currentVersion: existingVersion };
      }

      // 2) Compression puis chiffrement AES-256-GCM.
      const encrypted = compressAndEncryptPayload(payload, normalizedKey);
      if (Buffer.byteLength(encrypted, 'utf8') > SYNC_MAX_PAYLOAD_BYTES) {
        return { ok: false, tooLarge: true };
      }

      const newVersion = existingVersion + 1;
      const updatedAt = new Date().toISOString();
      const project = await projectId();
      const docName = `projects/${encodeURIComponent(project)}/databases/(default)/documents/${collectionFor(id)}/${id}`;
      const write = {
        update: {
          name: docName,
          fields: {
            payload: { stringValue: encrypted },
            version: { integerValue: String(newVersion) },
            deleted: { booleanValue: deleted === true },
            updatedAt: { stringValue: updatedAt },
          },
        },
        // Précondition atomique : Firestore refuse si le document a changé entre la lecture et l'écriture.
        currentDocument: existing ? { updateTime: existing.updateTime } : { exists: false },
      };
      const response = await fetch(`${await baseDocumentsUrl()}:commit`, {
        method: 'POST',
        headers: await headers(),
        body: JSON.stringify({ writes: [write] }),
        signal: AbortSignal.timeout(10_000),
      });
      const text = await response.text().catch(() => '');
      if (!response.ok) {
        const preconditionFailed =
          response.status === 409 ||
          response.status === 412 ||
          /FAILED_PRECONDITION|ALREADY_EXISTS|ABORTED/i.test(text);
        if (preconditionFailed) {
          // Course concurrente : on relit la version courante, l'écriture périmée est refusée.
          const latest = await getRaw(id);
          return { ok: false, conflict: true, currentVersion: latest?.version ?? 0 };
        }
        throw new Error(`Écriture Firestore impossible (HTTP ${response.status}).`);
      }
      return { ok: true, doc: { id, version: newVersion, deleted: deleted === true, updatedAt } };
    },
  };
}
