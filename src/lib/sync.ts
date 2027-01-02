// ---------------------------------------------------------------------------
// Synchronisation entre appareils : moteur côté navigateur
//
// - localStorage reste le cache local ; les métadonnées de synchro (versions
//   connues, empreintes, dernière date) vivent dans jarvis.sync.meta.v1.
// - Les écritures envoient la version attendue ; le serveur refuse toute
//   écriture périmée (409). L'appareil recharge alors la version serveur et
//   conserve la version locale écartée dans jarvis.sync.recovery.v1.
// - Hors ligne : les modifications restent locales et seront envoyées plus tard.
// ---------------------------------------------------------------------------

import { authHeaders, clearBackendToken, clearSessionToken, getBackendToken, handleUnauthorized, hasSession } from './backendAuth';
import {
  DEFAULT_SYNC_CAR_CRITERIA,
  SYNC_CATEGORIES,
  SYNC_CATEGORY_LABELS,
  SYNC_META_KEY,
  SYNC_RECOVERY_KEY,
  TOMBSTONE_PAYLOAD,
  buildCategoryPayloads,
  categoryItemCount,
  conversationDocId,
  conversationIdFromDocId,
  decideInitialSync,
  describeDestructivePlan,
  describeInitialChoiceImpact,
  detectDeletedConversationIds,
  emptySyncMeta,
  hashPayload,
  isBlankCategoryPayload,
  isBlankLocalSnapshot,
  isCategoryEmptying,
  mergeLocalWithRemote,
  mergeSyncedSettings,
  normalizeSyncMeta,
  normalizeSyncedAutomations,
  normalizeSyncedCars,
  normalizeSyncedConversation,
  normalizeSyncedEvents,
  normalizeSyncedFinance,
  normalizeSyncedNews,
  normalizeSyncedTasks,
  summarizeRemoteData,
  summarizeSyncSnapshot,
  type DestructiveCategoryChange,
  type DestructiveSyncPlan,
  type InitialConflictInfo,
  type RemoteSyncData,
  type SyncApplied,
  type SyncCategoryId,
  type SyncMeta,
  type SyncSnapshot,
} from './syncCore';
import { buildBackupPayload } from './syncBackup';
import { uid } from './format';
import { isRecord, writeJSON } from './storage';
import type { BackupPayload, Conversation, Settings } from '../types';

interface RemoteDocMeta {
  id: string;
  version: number;
  deleted: boolean;
  updatedAt: string;
}

interface RemoteDoc extends RemoteDocMeta {
  payload: unknown;
}

type PutResponse =
  | { ok?: boolean; conflict?: boolean; currentVersion?: number; id?: string; version?: number; deleted?: boolean; updatedAt?: string; error?: string; code?: string }
  | Record<string, unknown>;

export type SyncMode = 'auto' | 'resolve-local' | 'resolve-server' | 'resolve-merge';

export interface SyncRunResult {
  status: 'synced' | 'offline' | 'error' | 'conflict' | 'confirm' | 'unauthenticated';
  error?: string;
  message?: string;
  meta: SyncMeta;
  applied: SyncApplied;
  recovered?: boolean;
  conflict?: InitialConflictInfo;
  destructive?: DestructiveSyncPlan;
  backup?: BackupPayload;
}

/** Efface uniquement l'état local de synchronisation (métadonnées et récupération). */
export function clearSyncLocalState(): void {
  try {
    window.localStorage.removeItem(SYNC_META_KEY);
    window.localStorage.removeItem(SYNC_RECOVERY_KEY);
  } catch {
    // Stockage local indisponible : rien à effacer.
  }
}

/** Vrai si une session ou un jeton de secours permet d'appeler le backend. */
export function canSyncWithBackend(): boolean {
  return hasSession() || Boolean(getBackendToken());
}

/**
 * Prépare « Supprimer les données locales » : annule la synchro programmée, attend
 * la fin d'une synchro en cours, efface l'état de synchro local puis déconnecte
 * la session pour qu'aucune écriture ni suppression ne parte vers le serveur.
 */
export async function prepareLocalReset(deps: {
  cancelScheduled: () => void;
  clearQueued: () => void;
  waitForInFlight: () => Promise<void>;
}): Promise<void> {
  deps.cancelScheduled();
  deps.clearQueued();
  await deps.waitForInFlight();
  clearSyncLocalState();
  clearSessionToken('signout');
  clearBackendToken();
}

export interface RecoveryEntry {
  payload: unknown;
  savedAt: string;
}

export type RecoveryMap = Record<string, RecoveryEntry>;

export function loadSyncMeta(): SyncMeta {
  try {
    const raw = window.localStorage.getItem(SYNC_META_KEY);
    return raw ? normalizeSyncMeta(JSON.parse(raw)) : emptySyncMeta();
  } catch {
    return emptySyncMeta();
  }
}

function saveSyncMeta(meta: SyncMeta): void {
  try {
    writeJSON(SYNC_META_KEY, meta);
  } catch {
    // Stockage local indisponible : la synchro reste en mémoire pour la session.
  }
}

export function loadRecovery(): RecoveryMap {
  try {
    const raw = window.localStorage.getItem(SYNC_RECOVERY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return {};
    const result: RecoveryMap = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (isRecord(value) && 'payload' in value) {
        result[key] = { payload: value.payload, savedAt: typeof value.savedAt === 'string' ? value.savedAt : new Date().toISOString() };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function saveRecoveryEntry(docId: string, payload: unknown): void {
  const recovery = loadRecovery();
  recovery[docId] = { payload, savedAt: new Date().toISOString() };
  try {
    writeJSON(SYNC_RECOVERY_KEY, recovery);
  } catch {
    // Ignoré : stockage local plein ou indisponible.
  }
}

export function clearRecoveryEntries(): void {
  try {
    window.localStorage.removeItem(SYNC_RECOVERY_KEY);
  } catch {
    // Ignoré.
  }
}

export function removeRecoveryEntry(docId: string): void {
  const recovery = loadRecovery();
  if (!(docId in recovery)) return;
  delete recovery[docId];
  try {
    if (Object.keys(recovery).length === 0) window.localStorage.removeItem(SYNC_RECOVERY_KEY);
    else writeJSON(SYNC_RECOVERY_KEY, recovery);
  } catch {
    // Ignoré.
  }
}

export function hasRecoveryEntries(): boolean {
  return Object.keys(loadRecovery()).length > 0;
}

class HttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

class NetworkError extends Error {}

function isOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

async function requestJson<T>(baseUrl: string, path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    const headers: Record<string, string> = { ...authHeaders(), ...(init.body ? { 'Content-Type': 'application/json' } : {}) };
    response = await fetch(`${baseUrl}${path}`, { ...init, headers, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new NetworkError('Réseau indisponible.');
  }
  handleUnauthorized(response);
  if (!response.ok && response.status !== 409) {
    let message = `Réponse HTTP ${response.status}.`;
    try {
      const body = (await response.json()) as { error?: unknown };
      if (typeof body.error === 'string' && body.error.trim()) message = body.error;
    } catch {
      // Réponse illisible : message générique.
    }
    throw new HttpError(message, response.status);
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new HttpError('Réponse du serveur illisible.', response.status);
  }
}

function applyRemoteCategory(id: SyncCategoryId, payload: unknown, snapshot: SyncSnapshot, applied: SyncApplied): void {
  if (id === 'settings') {
    applied.settings = mergeSyncedSettings(snapshot.settings, payload);
  } else if (id === 'finance') {
    // Les données Finary et la démonstration ne sont jamais écrasées par la synchro.
    if (snapshot.finance.demoMode || snapshot.finance.sourceLabel === 'Finary') return;
    const finance = normalizeSyncedFinance(payload);
    if (finance) applied.finance = finance;
  } else if (id === 'agenda') {
    applied.events = normalizeSyncedEvents(payload);
  } else if (id === 'tasks') {
    applied.tasks = normalizeSyncedTasks(payload);
  } else if (id === 'news') {
    applied.news = normalizeSyncedNews(payload);
  } else if (id === 'automations') {
    applied.automations = normalizeSyncedAutomations(payload);
  } else if (id === 'cars') {
    const cars = normalizeSyncedCars(payload);
    if (cars) applied.cars = cars;
  }
}

function applyRemoteConversation(payload: unknown, applied: SyncApplied): void {
  const conversation = normalizeSyncedConversation(payload);
  if (!conversation) return;
  if (!applied.conversations) applied.conversations = [];
  // Remplace une éventuelle version locale plus ancienne.
  applied.conversations = applied.conversations.filter((item) => item.id !== conversation.id);
  applied.conversations.push(conversation);
}

function markConversationRemoved(id: string, applied: SyncApplied): void {
  if (!applied.removedConversationIds) applied.removedConversationIds = [];
  if (!applied.removedConversationIds.includes(id)) applied.removedConversationIds.push(id);
  if (applied.conversations) applied.conversations = applied.conversations.filter((item) => item.id !== id);
}

export async function runSync(options: { baseUrl: string; snapshot: SyncSnapshot; mode?: SyncMode; confirmedDestructive?: boolean }): Promise<SyncRunResult> {
  const { baseUrl, snapshot } = options;
  const mode: SyncMode = options.mode ?? 'auto';
  const meta: SyncMeta = loadSyncMeta();
  const applied: SyncApplied = {};
  let recovered = false;
  let message: string | undefined;

  const finish = (status: SyncRunResult['status'], error?: string): SyncRunResult => {
    if (status === 'synced') {
      meta.lastSyncAt = new Date().toISOString();
    }
    saveSyncMeta(meta);
    return {
      status,
      error,
      message,
      meta: { ...meta, versions: { ...meta.versions }, hashes: { ...meta.hashes } },
      applied,
      recovered,
    };
  };

  if (!baseUrl) return finish('error', 'URL du backend non configurée.');
  if (!isOnline()) return finish('offline', 'Hors ligne : la synchronisation sera faite au retour du réseau.');

  const payloads = buildCategoryPayloads(snapshot);

  const api = {
    async index(): Promise<Map<string, RemoteDocMeta>> {
      const data = await requestJson<{ documents?: RemoteDocMeta[] }>(baseUrl, '/api/sync/index', { method: 'GET' });
      const map = new Map<string, RemoteDocMeta>();
      for (const doc of Array.isArray(data.documents) ? data.documents : []) {
        if (doc && typeof doc.id === 'string' && typeof doc.version === 'number') {
          map.set(doc.id, { id: doc.id, version: doc.version, deleted: doc.deleted === true, updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : '' });
        }
      }
      return map;
    },
    async getDoc(id: string): Promise<RemoteDoc | null> {
      try {
        const doc = await requestJson<RemoteDoc>(baseUrl, `/api/sync/doc/${encodeURIComponent(id)}`, { method: 'GET' });
        if (!doc || typeof doc.version !== 'number') throw new HttpError('Document de synchronisation illisible.', 500);
        return doc;
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) return null;
        throw error;
      }
    },
    async putDoc(id: string, expectedVersion: number, payload: unknown, deleted = false): Promise<PutResponse> {
      return requestJson<PutResponse>(baseUrl, `/api/sync/doc/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify({ expectedVersion, payload, deleted }),
      });
    },
  };

  /** Charge tous les documents serveur (hors copies de sécurité) et leur contenu normalisé. */
  const loadRemoteData = async (currentIndex: Map<string, RemoteDocMeta>): Promise<{ docs: Map<string, RemoteDoc>; data: RemoteSyncData }> => {
    const docs = new Map<string, RemoteDoc>();
    const data: RemoteSyncData = { hasSettings: false, conversations: [] };
    for (const remote of currentIndex.values()) {
      if (remote.id.startsWith('backup_') || remote.deleted) continue;
      const doc = await api.getDoc(remote.id);
      if (!doc || doc.deleted) continue;
      docs.set(remote.id, doc);
      if (SYNC_CATEGORIES.includes(remote.id as SyncCategoryId)) {
        const id = remote.id as SyncCategoryId;
        if (id === 'settings') {
          data.hasSettings = true;
          data.settingsRaw = doc.payload;
        } else if (id === 'finance') {
          data.finance = normalizeSyncedFinance(doc.payload);
        } else if (id === 'agenda') {
          data.events = normalizeSyncedEvents(doc.payload);
        } else if (id === 'tasks') {
          data.tasks = normalizeSyncedTasks(doc.payload);
        } else if (id === 'news') {
          data.news = normalizeSyncedNews(doc.payload);
        } else if (id === 'automations') {
          data.automations = normalizeSyncedAutomations(doc.payload);
        } else if (id === 'cars') {
          data.cars = normalizeSyncedCars(doc.payload);
        }
      } else {
        const convId = conversationIdFromDocId(remote.id);
        if (convId) {
          const conversation = normalizeSyncedConversation(doc.payload);
          if (conversation) data.conversations.push(conversation);
        }
      }
    }
    return { docs, data };
  };

  const serializeRemoteDocs = (docs: Map<string, RemoteDoc>): { categories: Record<string, unknown>; conversations: Array<{ id: string; payload: unknown }> } => {
    const categories: Record<string, unknown> = {};
    const conversations: Array<{ id: string; payload: unknown }> = [];
    for (const [docId, doc] of docs) {
      if (SYNC_CATEGORIES.includes(docId as SyncCategoryId)) {
        categories[docId] = doc.payload;
      } else {
        const convId = conversationIdFromDocId(docId);
        if (convId) conversations.push({ id: convId, payload: doc.payload });
      }
    }
    return { categories, conversations };
  };

  const serializeLocalSnapshot = (): { categories: Record<string, unknown>; conversations: unknown[] } => {
    const localPayloads = buildCategoryPayloads(snapshot);
    const categories: Record<string, unknown> = {};
    for (const id of SYNC_CATEGORIES) {
      if (localPayloads[id] !== undefined) categories[id] = localPayloads[id];
    }
    const conversations = snapshot.conversations
      .map((conversation) => normalizeSyncedConversation(conversation))
      .filter((conversation): conversation is Conversation => Boolean(conversation));
    return { categories, conversations };
  };

  /** Copie de sécurité conservée sur le serveur avant un choix destructif. */
  const createServerBackup = async (reason: string, data: unknown): Promise<void> => {
    const backupId = uid('backup');
    const payload = { kind: 'jarvis-sync-backup', reason, createdAt: new Date().toISOString(), data };
    let result = await api.putDoc(backupId, 0, payload, false);
    if (result.conflict && typeof result.currentVersion === 'number') {
      result = await api.putDoc(backupId, result.currentVersion, payload, false);
    }
    if (result.conflict || typeof result.version !== 'number') {
      throw new HttpError('Impossible de conserver la copie de sécurité sur le serveur : opération annulée.', 503);
    }
  };

  /** Détecte, avant toute écriture, les changements qui videraient une catégorie ou supprimeraient > 3 conversations. */
  const detectDestructiveSyncPlan = async (): Promise<DestructiveSyncPlan | null> => {
    const currentIndex = await api.index();
    const categories: DestructiveCategoryChange[] = [];
    for (const id of SYNC_CATEGORIES) {
      const payload = payloads[id];
      if (payload === undefined) continue;
      const localCount = categoryItemCount(id, payload);
      const localHash = hashPayload(payload);
      const remote = currentIndex.get(id);
      const knownVersion = meta.versions[id];
      const knownHash = meta.hashes[id];
      let direction: 'upload' | 'download' | null = null;
      if (knownHash === undefined) {
        if (!remote) continue;
        direction = isBlankCategoryPayload(id, payload) ? 'download' : 'upload';
      } else if (!remote) {
        continue;
      } else if (remote.version === knownVersion) {
        if (localHash !== knownHash) direction = 'upload';
      } else if (localHash === knownHash) {
        direction = 'download';
      } else {
        // Les deux côtés ont changé : l'écriture sera refusée (409), rien n'est vidé.
        direction = null;
      }
      if (!direction || remote.deleted) continue;
      if (direction === 'upload' && localCount !== 0) continue;
      if (direction === 'download' && localCount === 0) continue;
      const remoteDoc = await api.getDoc(id);
      if (!remoteDoc || remoteDoc.deleted) continue;
      if (isCategoryEmptying(id, direction, payload, remoteDoc.payload)) {
        categories.push({
          id,
          label: SYNC_CATEGORY_LABELS[id],
          direction,
          localCount,
          remoteCount: categoryItemCount(id, remoteDoc.payload),
        });
      }
    }
    let conversationDeletions = 0;
    const localConvIds = new Set(snapshot.conversations.map((conversation) => conversation.id));
    for (const convId of detectDeletedConversationIds(meta, snapshot.conversations)) {
      const remote = currentIndex.get(conversationDocId(convId));
      if (remote && !remote.deleted) conversationDeletions += 1;
    }
    for (const remote of currentIndex.values()) {
      const convId = conversationIdFromDocId(remote.id);
      if (!convId || !remote.deleted) continue;
      if (meta.versions[remote.id] === remote.version) continue;
      if (meta.hashes[remote.id] === hashPayload(TOMBSTONE_PAYLOAD)) continue;
      if (localConvIds.has(convId)) conversationDeletions += 1;
    }
    if (categories.length === 0 && conversationDeletions <= 3) return null;
    return {
      categories,
      conversationDeletions,
      summary: describeDestructivePlan(categories, conversationDeletions),
    };
  };

  const downloadDoc = async (id: string, doc: RemoteDoc): Promise<void> => {
    meta.versions[id] = doc.version;
    if (doc.deleted) {
      meta.hashes[id] = hashPayload(TOMBSTONE_PAYLOAD);
      const convId = conversationIdFromDocId(id);
      if (convId) markConversationRemoved(convId, applied);
      return;
    }
    if (SYNC_CATEGORIES.includes(id as SyncCategoryId)) {
      applyRemoteCategory(id as SyncCategoryId, doc.payload, snapshot, applied);
      meta.hashes[id] = hashPayload(doc.payload);
      return;
    }
    const convId = conversationIdFromDocId(id);
    if (convId) {
      applyRemoteConversation(doc.payload, applied);
      meta.hashes[id] = hashPayload(doc.payload);
    }
  };

  /** Écriture refusée (409) : on conserve la version locale et on recharge la version serveur. */
  const resolveConflict = async (id: string, localPayload: unknown, isConversation: boolean): Promise<void> => {
    saveRecoveryEntry(id, localPayload);
    recovered = true;
    message = 'Conflit de version : la version du serveur a été rechargée et votre version locale est conservée pour récupération.';
    const remote = await api.getDoc(id);
    if (!remote) {
      meta.versions[id] = 0;
      delete meta.hashes[id];
      return;
    }
    if (isConversation) {
      const convId = conversationIdFromDocId(id);
      meta.versions[id] = remote.version;
      if (remote.deleted) {
        meta.hashes[id] = hashPayload(TOMBSTONE_PAYLOAD);
        if (convId) markConversationRemoved(convId, applied);
      } else {
        applyRemoteConversation(remote.payload, applied);
        meta.hashes[id] = hashPayload(remote.payload);
      }
    } else {
      await downloadDoc(id, remote);
    }
  };

  const uploadCategory = async (id: SyncCategoryId, payload: unknown, expectedVersion: number, localHash: string): Promise<void> => {
    const result = await api.putDoc(id, expectedVersion, payload, false);
    if (result.conflict) {
      await resolveConflict(id, payload, false);
      return;
    }
    if (typeof result.version === 'number') {
      meta.versions[id] = result.version;
      meta.hashes[id] = localHash;
    } else {
      throw new HttpError(typeof result.error === 'string' ? result.error : 'Écriture de la synchronisation impossible.', 500);
    }
  };

  const uploadConversation = async (docId: string, conversation: Conversation, payload: unknown, expectedVersion: number, localHash: string): Promise<void> => {
    const result = await api.putDoc(docId, expectedVersion, payload, false);
    if (result.conflict) {
      await resolveConflict(docId, conversation, true);
      return;
    }
    if (typeof result.version === 'number') {
      meta.versions[docId] = result.version;
      meta.hashes[docId] = localHash;
    } else {
      throw new HttpError(typeof result.error === 'string' ? result.error : 'Écriture de la synchronisation impossible.', 500);
    }
  };

  const deleteConversationRemote = async (convId: string): Promise<void> => {
    const docId = conversationDocId(convId);
    const expectedVersion = meta.versions[docId] ?? 0;
    const result = await api.putDoc(docId, expectedVersion, TOMBSTONE_PAYLOAD, true);
    if (result.conflict) {
      // La conversation a changé sur un autre appareil : la suppression périmée est refusée,
      // on recharge la version serveur (la conversation réapparaît si elle n'est pas supprimée).
      message = 'Suppression non appliquée : la conversation a changé sur un autre appareil et a été rechargée.';
      const remote = await api.getDoc(docId);
      if (!remote) {
        delete meta.versions[docId];
        delete meta.hashes[docId];
        return;
      }
      await downloadDoc(docId, remote);
      return;
    }
    if (typeof result.version === 'number') {
      meta.versions[docId] = result.version;
      meta.hashes[docId] = hashPayload(TOMBSTONE_PAYLOAD);
    } else {
      throw new HttpError(typeof result.error === 'string' ? result.error : 'Écriture de la synchronisation impossible.', 500);
    }
  };

  try {
    let index = await api.index();

    // --- Première synchronisation ------------------------------------------------
    if (!meta.initialized && mode === 'auto') {
      const serverEmpty = ![...index.values()].some((doc) => !doc.id.startsWith('backup_'));
      const decision = decideInitialSync({ localBlank: isBlankLocalSnapshot(snapshot), serverEmpty });
      if (decision === 'none') {
        meta.initialized = true;
        return finish('synced');
      }
      if (decision === 'conflict') {
        const remoteBundle = await loadRemoteData(index);
        const conflictInfo: InitialConflictInfo = {
          local: summarizeSyncSnapshot(snapshot),
          remote: summarizeRemoteData(remoteBundle.data),
          impactLocal: describeInitialChoiceImpact('local', snapshot, remoteBundle.data),
          impactServer: describeInitialChoiceImpact('server', snapshot, remoteBundle.data),
        };
        saveSyncMeta(meta);
        return {
          status: 'conflict',
          meta: { ...meta, versions: { ...meta.versions }, hashes: { ...meta.hashes } },
          applied,
          recovered,
          conflict: conflictInfo,
          backup: buildBackupPayload(snapshot),
        };
      }
      if (decision === 'download') {
        meta.initialized = true;
        for (const remote of index.values()) {
          if (remote.id.startsWith('backup_')) continue;
          if (remote.deleted) {
            meta.versions[remote.id] = remote.version;
            if (conversationIdFromDocId(remote.id)) meta.hashes[remote.id] = hashPayload(TOMBSTONE_PAYLOAD);
            continue;
          }
          const doc = await api.getDoc(remote.id);
          if (doc) await downloadDoc(remote.id, doc);
        }
        return finish('synced');
      }
      // decision === 'upload' : serveur vide, on envoie les données locales.
      meta.initialized = true;
      saveSyncMeta(meta);
      for (const id of SYNC_CATEGORIES) {
        const payload = payloads[id];
        if (payload === undefined) continue;
        const localHash = hashPayload(payload);
        await uploadCategory(id, payload, 0, localHash);
      }
      for (const conversation of snapshot.conversations) {
        const normalized = normalizeSyncedConversation(conversation);
        if (!normalized) continue;
        const docId = conversationDocId(normalized.id);
        await uploadConversation(docId, normalized, normalized, 0, hashPayload(normalized));
      }
      return finish('synced');
    }

    // --- Résolution explicite du conflit de première synchro ---------------------
    if (!meta.initialized && mode === 'resolve-merge') {
      index = await api.index();
      const remoteBundle = await loadRemoteData(index);
      const merged = mergeLocalWithRemote(snapshot, remoteBundle.data);
      const mergedPayloads = buildCategoryPayloads(merged);
      meta.initialized = true;
      saveSyncMeta(meta);
      for (const id of SYNC_CATEGORIES) {
        const payload = mergedPayloads[id];
        if (payload === undefined) {
          const remote = index.get(id);
          if (remote) {
            const doc = await api.getDoc(id);
            if (doc) {
              meta.versions[id] = doc.version;
              meta.hashes[id] = hashPayload(doc.payload);
            }
          }
          continue;
        }
        const localHash = hashPayload(payload);
        let result = await api.putDoc(id, index.get(id)?.version ?? 0, payload, false);
        if (result.conflict && typeof result.currentVersion === 'number') {
          result = await api.putDoc(id, result.currentVersion, payload, false);
        }
        if (result.conflict || typeof result.version !== 'number') throw new HttpError('Conflit persistant lors de la fusion.', 409);
        meta.versions[id] = result.version;
        meta.hashes[id] = localHash;
      }
      for (const conversation of merged.conversations) {
        const normalized = normalizeSyncedConversation(conversation);
        if (!normalized) continue;
        const docId = conversationDocId(normalized.id);
        let result = await api.putDoc(docId, index.get(docId)?.version ?? 0, normalized, false);
        if (result.conflict && typeof result.currentVersion === 'number') {
          result = await api.putDoc(docId, result.currentVersion, normalized, false);
        }
        if (result.conflict || typeof result.version !== 'number') throw new HttpError('Conflit lors de la fusion des conversations.', 409);
        meta.versions[docId] = result.version;
        meta.hashes[docId] = hashPayload(normalized);
      }
      applied.settings = merged.settings;
      if (!snapshot.finance.demoMode && snapshot.finance.sourceLabel !== 'Finary') applied.finance = merged.finance;
      applied.events = merged.events;
      applied.tasks = merged.tasks;
      applied.news = merged.news;
      applied.automations = merged.automations;
      if (merged.cars) applied.cars = merged.cars;
      applied.conversations = merged.conversations
        .map((conversation) => normalizeSyncedConversation(conversation))
        .filter((conversation): conversation is Conversation => Boolean(conversation));
      return finish('synced');
    }

    if (!meta.initialized && mode === 'resolve-local') {
      index = await api.index();
      // Copie de sécurité avant de remplacer ou supprimer les données du serveur.
      const remoteBundle = await loadRemoteData(index);
      await createServerBackup('resolve-local', { overwrittenOnServer: serializeRemoteDocs(remoteBundle.docs) });
      for (const [docId, doc] of remoteBundle.docs) saveRecoveryEntry(docId, doc.payload);
      meta.initialized = true;
      saveSyncMeta(meta);
      for (const id of SYNC_CATEGORIES) {
        const payload = payloads[id];
        const remote = index.get(id);
        if (payload === undefined) {
          if (remote) {
            meta.versions[id] = remote.version;
            const doc = await api.getDoc(id);
            if (doc) meta.hashes[id] = hashPayload(doc.payload);
          }
          continue;
        }
        const localHash = hashPayload(payload);
        let expectedVersion = remote?.version ?? 0;
        let result = await api.putDoc(id, expectedVersion, payload, false);
        if (result.conflict && typeof result.currentVersion === 'number') {
          expectedVersion = result.currentVersion;
          result = await api.putDoc(id, expectedVersion, payload, false);
        }
        if (result.conflict) throw new HttpError('Conflit persistant lors de l’envoi.', 409);
        if (typeof result.version !== 'number') throw new HttpError(typeof result.error === 'string' ? result.error : 'Écriture impossible.', 500);
        meta.versions[id] = result.version;
        meta.hashes[id] = localHash;
      }
      const localConvIds = new Set(snapshot.conversations.map((conversation) => conversation.id));
      for (const conversation of snapshot.conversations) {
        const normalized = normalizeSyncedConversation(conversation);
        if (!normalized) continue;
        const docId = conversationDocId(normalized.id);
        const remote = index.get(docId);
        let result = await api.putDoc(docId, remote?.version ?? 0, normalized, false);
        if (result.conflict && typeof result.currentVersion === 'number') {
          result = await api.putDoc(docId, result.currentVersion, normalized, false);
        }
        if (result.conflict || typeof result.version !== 'number') throw new HttpError('Conflit lors de l’envoi des conversations.', 409);
        meta.versions[docId] = result.version;
        meta.hashes[docId] = hashPayload(normalized);
      }
      // Les conversations présentes sur le serveur mais absentes ici sont supprimées.
      for (const remote of index.values()) {
        const convId = conversationIdFromDocId(remote.id);
        if (!convId || localConvIds.has(convId) || remote.deleted) continue;
        const result = await api.putDoc(remote.id, remote.version, TOMBSTONE_PAYLOAD, true);
        if (typeof result.version === 'number') {
          meta.versions[remote.id] = result.version;
          meta.hashes[remote.id] = hashPayload(TOMBSTONE_PAYLOAD);
        }
      }
      return finish('synced');
    }

    if (!meta.initialized && mode === 'resolve-server') {
      index = await api.index();
      // Copie de sécurité avant de remplacer ou supprimer les données locales.
      await createServerBackup('resolve-server', { replacedOnDevice: serializeLocalSnapshot() });
      const localForRecovery = buildCategoryPayloads(snapshot);
      for (const id of SYNC_CATEGORIES) {
        if (localForRecovery[id] !== undefined) saveRecoveryEntry(id, localForRecovery[id]);
      }
      for (const conversation of snapshot.conversations) {
        const normalized = normalizeSyncedConversation(conversation);
        if (normalized) saveRecoveryEntry(conversationDocId(normalized.id), normalized);
      }
      meta.initialized = true;
      for (const remote of index.values()) {
        if (remote.id.startsWith('backup_')) continue;
        if (remote.deleted) {
          meta.versions[remote.id] = remote.version;
          if (conversationIdFromDocId(remote.id)) meta.hashes[remote.id] = hashPayload(TOMBSTONE_PAYLOAD);
          const convId = conversationIdFromDocId(remote.id);
          if (convId) markConversationRemoved(convId, applied);
          continue;
        }
        const doc = await api.getDoc(remote.id);
        if (!doc) continue;
        if (SYNC_CATEGORIES.includes(remote.id as SyncCategoryId)) {
          await downloadDoc(remote.id, doc);
        } else {
          const convId = conversationIdFromDocId(remote.id);
          if (convId) await downloadDoc(remote.id, doc);
        }
      }
      // Catégories absentes du serveur : on revient aux valeurs par défaut locales.
      if (!index.has('settings')) applied.settings = mergeSyncedSettings(snapshot.settings, {});
      if (!index.has('finance') && !snapshot.finance.demoMode && snapshot.finance.sourceLabel !== 'Finary') {
        applied.finance = { holdings: [], liabilities: [], transactions: [], snapshots: [], goals: [], demoMode: false };
      }
      if (!index.has('agenda')) applied.events = [];
      if (!index.has('tasks')) applied.tasks = [];
      if (!index.has('news')) applied.news = normalizeSyncedNews({});
      if (!index.has('automations')) applied.automations = [];
      if (!index.has('cars')) applied.cars = { ...DEFAULT_SYNC_CAR_CRITERIA };
      // Conversations locales absentes du serveur : supprimées (le serveur fait foi).
      for (const conversation of snapshot.conversations) {
        const docId = conversationDocId(conversation.id);
        if (!index.has(docId) || index.get(docId)?.deleted) markConversationRemoved(conversation.id, applied);
      }
      return finish('synced');
    }

    // --- Synchronisation normale -------------------------------------------------
    // Confirmation demandée avant de vider une catégorie entière ou de supprimer plus de 3 conversations.
    if (!options.confirmedDestructive) {
      const destructive = await detectDestructiveSyncPlan();
      if (destructive) {
        saveSyncMeta(meta);
        return {
          status: 'confirm',
          meta: { ...meta, versions: { ...meta.versions }, hashes: { ...meta.hashes } },
          applied,
          recovered,
          destructive,
        };
      }
    }

    for (const id of SYNC_CATEGORIES) {
      const payload = payloads[id];
      if (payload === undefined) {
        // Finance Finary / démonstration : jamais envoyée ni écrasée.
        continue;
      }
      const localHash = hashPayload(payload);
      const remote = index.get(id);
      const knownVersion = meta.versions[id];
      const knownHash = meta.hashes[id];

      if (knownHash === undefined) {
        if (!remote) {
          await uploadCategory(id, payload, 0, localHash);
        } else if (isBlankCategoryPayload(id, payload)) {
          const doc = await api.getDoc(id);
          if (doc) await downloadDoc(id, doc);
        } else {
          // Contenu local propre et document serveur inconnu : création refusée si déjà présent.
          const result = await api.putDoc(id, 0, payload, false);
          if (result.conflict) {
            await resolveConflict(id, payload, false);
          } else if (typeof result.version === 'number') {
            meta.versions[id] = result.version;
            meta.hashes[id] = localHash;
          }
        }
        continue;
      }

      if (!remote) {
        // Document absent côté serveur : on recrée la version locale.
        if (localHash !== knownHash) await uploadCategory(id, payload, 0, localHash);
        continue;
      }

      if (remote.version === knownVersion) {
        if (localHash !== knownHash) await uploadCategory(id, payload, knownVersion ?? 0, localHash);
      } else if (localHash === knownHash) {
        // Seul le serveur a changé : téléchargement.
        const doc = await api.getDoc(id);
        if (doc) await downloadDoc(id, doc);
      } else {
        // Les deux côtés ont changé : tentative d'écriture avec l'ancienne version.
        // Le serveur refuse (409), on recharge et on conserve la version locale.
        await uploadCategory(id, payload, knownVersion ?? 0, localHash);
      }
    }

    // --- Conversations locales ---------------------------------------------------
    const visitedConversationDocs = new Set<string>();
    for (const conversation of snapshot.conversations) {
      const normalized = normalizeSyncedConversation(conversation);
      if (!normalized) continue;
      const docId = conversationDocId(normalized.id);
      visitedConversationDocs.add(docId);
      const localHash = hashPayload(normalized);
      const remote = index.get(docId);
      const knownVersion = meta.versions[docId];
      const knownHash = meta.hashes[docId];

      if (knownHash === undefined) {
        await uploadConversation(docId, normalized, normalized, 0, localHash);
        continue;
      }
      if (!remote) {
        if (localHash !== knownHash) await uploadConversation(docId, normalized, normalized, 0, localHash);
        continue;
      }
      if (remote.version === knownVersion) {
        if (localHash !== knownHash) await uploadConversation(docId, normalized, normalized, knownVersion ?? 0, localHash);
      } else if (localHash === knownHash) {
        const doc = await api.getDoc(docId);
        if (doc) await downloadDoc(docId, doc);
      } else {
        await uploadConversation(docId, normalized, normalized, knownVersion ?? 0, localHash);
      }
    }

    // --- Suppressions locales de conversations -----------------------------------
    for (const convId of detectDeletedConversationIds(meta, snapshot.conversations)) {
      const docId = conversationDocId(convId);
      visitedConversationDocs.add(docId);
      const remote = index.get(docId);
      if (!remote) {
        delete meta.versions[docId];
        delete meta.hashes[docId];
        continue;
      }
      await deleteConversationRemote(convId);
    }

    // --- Nouvelles conversations / suppressions venues du serveur ----------------
    for (const remote of index.values()) {
      const convId = conversationIdFromDocId(remote.id);
      if (!convId || visitedConversationDocs.has(remote.id)) continue;
      if (meta.versions[remote.id] === remote.version) continue;
      if (remote.deleted) {
        meta.versions[remote.id] = remote.version;
        meta.hashes[remote.id] = hashPayload(TOMBSTONE_PAYLOAD);
        markConversationRemoved(convId, applied);
        continue;
      }
      const doc = await api.getDoc(remote.id);
      if (doc) await downloadDoc(remote.id, doc);
    }

    return finish('synced');
  } catch (error) {
    if (error instanceof NetworkError) {
      return finish('offline', 'Hors ligne : la synchronisation sera retentée automatiquement.');
    }
    if (error instanceof HttpError) {
      if (error.status === 401) return finish('unauthenticated', 'Connectez-vous pour synchroniser.');
      if (error.status === 409) return finish('error', error.message);
      return finish('error', error.message);
    }
    return finish('error', 'La synchronisation a échoué.');
  }
}

/** Normalise une version locale conservée après un conflit pour la restauration. */
export function restoreRecoveryToApplied(recovery: RecoveryMap, snapshot: SyncSnapshot): { applied: SyncApplied; docIds: string[] } {
  const applied: SyncApplied = {};
  const docIds: string[] = [];
  for (const [docId, entry] of Object.entries(recovery)) {
    if (SYNC_CATEGORIES.includes(docId as SyncCategoryId)) {
      const id = docId as SyncCategoryId;
      if (id === 'settings') {
        const settings = mergeSyncedSettings(snapshot.settings, entry.payload) as Settings;
        applied.settings = settings;
      } else {
        applyRemoteCategory(id, entry.payload, snapshot, applied);
        if (id === 'finance' && !applied.finance) {
          // Restauration explicite : on accepte aussi une finance manuelle.
          const finance = normalizeSyncedFinance(entry.payload);
          if (finance) applied.finance = finance;
        }
      }
      docIds.push(docId);
    } else if (conversationIdFromDocId(docId)) {
      applyRemoteConversation(entry.payload, applied);
      docIds.push(docId);
    }
  }
  return { applied, docIds };
}
