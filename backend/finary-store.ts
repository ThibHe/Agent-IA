// ---------------------------------------------------------------------------
// Persistance du store Finary sur Cloud Run (Firestore, REST, sans dépendance)
//
// Le contenu du store est chiffré avec AES-256-GCM (IV aléatoire à chaque
// écriture) et stocké dans le document Firestore agentIa/finary. La clé vient
// de la variable TOKEN_ENC_KEY (32 octets en hexadécimal). Les jetons Google
// et l’identifiant du projet viennent du serveur de métadonnées.
// Aucun jeton ni clé n’est journalisé.
// ---------------------------------------------------------------------------

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const COLLECTION = 'agentIa';
const DOCUMENT_ID = 'finary';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

export interface CloudStoreBackend {
  load(): Promise<unknown | null>;
  save(value: unknown): Promise<void>;
}

/** Valide la clé TOKEN_ENC_KEY (64 caractères hexadécimaux = 32 octets). */
export function parseKeyHex(keyHex: string): Buffer {
  const trimmed = (keyHex ?? '').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    throw new Error('Clé TOKEN_ENC_KEY absente ou invalide : 32 octets en hexadécimal attendus.');
  }
  return Buffer.from(trimmed, 'hex');
}

/** Chiffre une valeur JSON en AES-256-GCM et renvoie base64(IV || tag || chiffré). */
export function encryptJson(value: unknown, keyHex: string): string {
  const key = parseKeyHex(keyHex);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]).toString('base64');
}

/** Déchiffre une valeur produite par encryptJson. Refuse une mauvaise clé ou des données altérées. */
export function decryptJson(payload: string, keyHex: string): unknown {
  const key = parseKeyHex(keyHex);
  if (typeof payload !== 'string' || !payload.trim()) {
    throw new Error('Déchiffrement impossible : données Firestore illisibles.');
  }
  const raw = Buffer.from(payload, 'base64');
  if (raw.length <= IV_BYTES + AUTH_TAG_BYTES) {
    throw new Error('Déchiffrement impossible : données Firestore incomplètes.');
  }
  const iv = raw.subarray(0, IV_BYTES);
  const tag = raw.subarray(IV_BYTES, IV_BYTES + AUTH_TAG_BYTES);
  const ciphertext = raw.subarray(IV_BYTES + AUTH_TAG_BYTES);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(plain) as unknown;
  } catch {
    throw new Error('Déchiffrement impossible : clé TOKEN_ENC_KEY incorrecte ou document altéré.');
  }
}

/**
 * Crée le backend Firestore (API REST) pour le document agentIa/finary.
 * GCE_METADATA_HOST et FIRESTORE_EMULATOR_HOST peuvent remplacer les adresses par défaut (tests).
 */
export function createFirestoreBackend(keyHex: string): CloudStoreBackend {
  const key = parseKeyHex(keyHex);
  const normalizedKey = key.toString('hex');
  const metadataHost = (process.env.GCE_METADATA_HOST ?? 'metadata.google.internal')
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '');
  const emulatorHost = (process.env.FIRESTORE_EMULATOR_HOST ?? '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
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
    if (!response.ok) {
      throw new Error(`Serveur de métadonnées Google : réponse HTTP ${response.status}.`);
    }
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
    cachedToken = {
      value: data.access_token,
      expiresAt: Date.now() + (Number(data.expires_in) || 300) * 1000,
    };
    return cachedToken.value;
  }

  async function projectId(): Promise<string> {
    if (cachedProjectId) return cachedProjectId;
    const id = (await metadataText('/computeMetadata/v1/project/project-id')).trim();
    if (!id) throw new Error('Identifiant du projet Google introuvable.');
    cachedProjectId = id;
    return id;
  }

  async function documentUrl(): Promise<string> {
    const project = await projectId();
    return `${firestoreBase}/projects/${encodeURIComponent(project)}/databases/(default)/documents/${COLLECTION}/${DOCUMENT_ID}`;
  }

  async function headers(): Promise<Record<string, string>> {
    return {
      Authorization: `Bearer ${await accessToken()}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
  }

  return {
    async load(): Promise<unknown | null> {
      const response = await fetch(await documentUrl(), { headers: await headers(), signal: AbortSignal.timeout(10_000) });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`Lecture Firestore impossible (HTTP ${response.status}).`);
      let data: { fields?: { payload?: { stringValue?: string } } };
      try {
        data = (await response.json()) as typeof data;
      } catch {
        throw new Error('Réponse Firestore illisible.');
      }
      const payload = data.fields?.payload?.stringValue;
      if (typeof payload !== 'string' || !payload.trim()) {
        throw new Error('Document Firestore agentIa/finary vide ou incomplet.');
      }
      return decryptJson(payload, normalizedKey);
    },

    async save(value: unknown): Promise<void> {
      const encrypted = encryptJson(value, normalizedKey);
      const response = await fetch(await documentUrl(), {
        method: 'PATCH',
        headers: await headers(),
        body: JSON.stringify({ fields: { payload: { stringValue: encrypted } } }),
        signal: AbortSignal.timeout(10_000),
      });
      // La réponse n'arrive qu'après la validation de l'écriture par Firestore.
      await response.text().catch(() => '');
      if (!response.ok) throw new Error(`Écriture Firestore impossible (HTTP ${response.status}).`);
    },
  };
}
