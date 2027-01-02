// ---------------------------------------------------------------------------
// Préparation de la connexion Finary
//
// La connexion officielle (connecteur MCP https://public-api.finary.com/mcp)
// passe obligatoirement par un backend possédant l'authentification OAuth.
// Le navigateur ne voit jamais de identifiant Finary ni de jeton.
//
// Contrat attendu du backend (configuré dans Paramètres > Connexions > Avancé) :
//   GET  {backendUrl}/api/finary/status
//     -> { connected, lastSyncAt?, accountCount?, scopes?, authorizeUrl? }
//   POST {backendUrl}/api/finary/sync
//     -> { syncedAt?, holdings?, liabilities?, transactions?, snapshots? }
//        (mêmes structures que src/types.ts ; lecture seule)
//        Les comptes bancaires ne sont pas importés : seuls les actifs, dettes,
//        opérations et relevés sont conservés.
// ---------------------------------------------------------------------------

import {
  ASSET_CATEGORIES,
  LIABILITY_TYPE_META,
  TRANSACTION_TYPE_META,
  type AssetCategory,
  type FinaryConnection,
  type FinanceData,
  type Goal,
  type GoalKind,
  type Holding,
  type Liability,
  type LiabilityType,
  type Snapshot,
  type Transaction,
  type TransactionType,
} from '../types';
import { isValidISODate, round2, toNumber, todayISO } from './format';
import { isRecord } from './storage';
import { authHeaders, handleUnauthorized } from './backendAuth';

export const FINARY_MCP_URL = 'https://public-api.finary.com/mcp';
export const FINARY_SCOPES_INFO = [
  'Lecture seule des actifs, dettes et opérations',
  'Autorisation donnée par vous lors de la connexion OAuth',
  "Aucun mot de passe Finary n'est demandé ni stocké dans cette application",
];

export function normalizeBackendUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function isFinaryConfigured(settings: { finary: { backendUrl: string } }): boolean {
  return normalizeBackendUrl(settings.finary.backendUrl).length > 0;
}

async function requestJson(url: string, init: RequestInit, timeoutMs = 15_000): Promise<unknown> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...init,
      headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...authHeaders(), ...(init.headers ?? {}) },
      signal: controller.signal,
    });
    handleUnauthorized(response);
    if (!response.ok) {
      throw new Error(`Le backend Finary a répondu ${response.status}.`);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('Le backend Finary n’a pas répondu dans le délai imparti.');
    }
    if (error instanceof TypeError) {
      throw new Error('Impossible de joindre le backend Finary. Vérifiez l’URL, le réseau et les autorisations CORS.');
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

export const DISCONNECTED_FINARY: FinaryConnection = {
  status: 'disconnected',
  lastSyncAt: null,
  scopes: [],
  error: null,
  authorizeUrl: null,
};

function toStr(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function normalizeHolding(raw: unknown, index: number): Holding | null {
  if (!isRecord(raw)) return null;
  const category = ASSET_CATEGORIES.includes(raw.category as AssetCategory) ? (raw.category as AssetCategory) : 'autres';
  return {
    id: toStr(raw.id, `finary_hold_${index + 1}`),
    name: toStr(raw.name, `Actif ${index + 1}`),
    symbol: toStr(raw.symbol),
    category,
    quantity: toNumber(raw.quantity),
    avgPrice: toNumber(raw.avgPrice),
    currentPrice: toNumber(raw.currentPrice),
    currency: 'EUR',
    purchaseDate: isValidISODate(raw.purchaseDate) ? raw.purchaseDate : undefined,
    buyPrice: raw.buyPrice !== undefined && raw.buyPrice !== null ? toNumber(raw.buyPrice) : undefined,
    sellPrice: raw.sellPrice !== undefined && raw.sellPrice !== null ? toNumber(raw.sellPrice) : undefined,
    annualIncome: raw.annualIncome !== undefined && raw.annualIncome !== null ? Math.max(0, toNumber(raw.annualIncome)) : undefined,
    updatedAt: toStr(raw.updatedAt, new Date().toISOString()),
  };
}

function normalizeLiability(raw: unknown, index: number): Liability | null {
  if (!isRecord(raw)) return null;
  const type = typeof raw.type === 'string' && raw.type in LIABILITY_TYPE_META ? (raw.type as LiabilityType) : 'autre';
  const liability: Liability = {
    id: toStr(raw.id, `finary_debt_${index + 1}`),
    name: toStr(raw.name, `Dette ${index + 1}`),
    type,
    balance: round2(toNumber(raw.balance)),
  };
  if (raw.monthlyPayment !== undefined) liability.monthlyPayment = toNumber(raw.monthlyPayment);
  if (raw.rate !== undefined) liability.rate = toNumber(raw.rate);
  return liability;
}

function normalizeTransaction(raw: unknown, index: number): Transaction | null {
  if (!isRecord(raw)) return null;
  const type = typeof raw.type === 'string' && raw.type in TRANSACTION_TYPE_META ? (raw.type as TransactionType) : 'other';
  return {
    id: toStr(raw.id, `finary_tx_${index + 1}`),
    date: isValidISODate(raw.date) ? raw.date : todayISO(),
    label: toStr(raw.label, 'Opération'),
    type,
    amount: round2(Math.abs(toNumber(raw.amount))),
    holdingId: typeof raw.holdingId === 'string' ? raw.holdingId : null,
    quantity: raw.quantity !== undefined ? toNumber(raw.quantity) : undefined,
    unitPrice: raw.unitPrice !== undefined ? toNumber(raw.unitPrice) : undefined,
    note: typeof raw.note === 'string' ? raw.note : undefined,
  };
}

function normalizeSnapshot(raw: unknown, index: number): Snapshot | null {
  if (!isRecord(raw) || !isValidISODate(raw.date)) return null;
  return {
    id: toStr(raw.id, `finary_snap_${index + 1}_${raw.date}`),
    date: raw.date,
    netWorth: raw.netWorth !== undefined && raw.netWorth !== null ? round2(toNumber(raw.netWorth)) : null,
    portfolioValue: raw.portfolioValue !== undefined && raw.portfolioValue !== null ? round2(toNumber(raw.portfolioValue)) : null,
    invested: raw.invested !== undefined && raw.invested !== null ? round2(toNumber(raw.invested)) : null,
    note: toStr(raw.note, 'Synchronisé depuis Finary'),
    source: 'import',
  };
}

function normalizeGoal(raw: unknown, index: number): Goal | null {
  if (!isRecord(raw) || typeof raw.name !== 'string') return null;
  const nullable = (value: unknown): number | null => (value === null || value === undefined ? null : toNumber(value));
  const kind: GoalKind = raw.kind === 'safety_net' || raw.kind === 'life_project' ? raw.kind : 'autre';
  return {
    id: toStr(raw.id, `finary_goal_${index + 1}`),
    name: raw.name,
    kind,
    currency: toStr(raw.currency, 'EUR') || 'EUR',
    currentAmount: nullable(raw.currentAmount),
    targetAmount: nullable(raw.targetAmount),
    status: typeof raw.status === 'string' ? raw.status : null,
    targetDate: typeof raw.targetDate === 'string' ? raw.targetDate : null,
    monthlyContribution: nullable(raw.monthlyContribution),
    monthlyExpenses: nullable(raw.monthlyExpenses),
    targetCoverageMonths: nullable(raw.targetCoverageMonths),
    currentCoverageMonths: nullable(raw.currentCoverageMonths),
    requiredAnnualReturn: nullable(raw.requiredAnnualReturn),
    expectedAnnualReturn: nullable(raw.expectedAnnualReturn),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

function normalizeList<T>(value: unknown, normalize: (raw: unknown, index: number) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  return value.map(normalize).filter((item): item is T => item !== null);
}

export async function fetchFinaryStatus(backendUrl: string): Promise<FinaryConnection> {
  const base = normalizeBackendUrl(backendUrl);
  if (!base) throw new Error('Connexion Finary non configurée.');
  const data = await requestJson(`${base}/api/finary/status`, { method: 'GET' });
  if (!isRecord(data)) throw new Error('Réponse de statut Finary invalide.');
  const connected = data.connected === true;
  return {
    status: connected ? 'connected' : 'disconnected',
    lastSyncAt: typeof data.lastSyncAt === 'string' ? data.lastSyncAt : null,
    scopes: Array.isArray(data.scopes) ? data.scopes.filter((scope): scope is string => typeof scope === 'string') : [],
    error: typeof data.error === 'string' ? data.error : null,
    authorizeUrl: typeof data.authorizeUrl === 'string' ? data.authorizeUrl : null,
  };
}

export async function disconnectFinary(backendUrl: string): Promise<void> {
  const base = normalizeBackendUrl(backendUrl);
  if (!base) return;
  await requestJson(`${base}/api/finary/disconnect`, { method: 'POST', body: '{}' });
}

export interface FinarySyncResult {
  finance: FinanceData;
  connection: FinaryConnection;
}

export async function syncFinary(backendUrl: string): Promise<FinarySyncResult> {
  const base = normalizeBackendUrl(backendUrl);
  if (!base) throw new Error('Connexion Finary non configurée.');
  const raw = await requestJson(`${base}/api/finary/sync`, { method: 'POST', body: '{}' }, 45_000);
  if (!isRecord(raw)) throw new Error('Réponse de synchronisation Finary invalide.');
  const payload = isRecord(raw.finance) ? raw.finance : raw;
  const keys = ['holdings', 'liabilities', 'transactions', 'snapshots', 'goals'];
  if (!keys.some((key) => Array.isArray(payload[key]))) {
    throw new Error('Le backend Finary n’a renvoyé aucune liste de données reconnue.');
  }
  const holdings = normalizeList(payload.holdings, normalizeHolding);
  const liabilities = normalizeList(payload.liabilities, normalizeLiability);
  const transactions = normalizeList(payload.transactions, normalizeTransaction);
  const snapshots = normalizeList(payload.snapshots, normalizeSnapshot).sort((a, b) => a.date.localeCompare(b.date));
  const goals = normalizeList(payload.goals, normalizeGoal);
  const syncedAt = typeof raw.syncedAt === 'string' ? raw.syncedAt : new Date().toISOString();
  return {
    finance: {
      holdings,
      liabilities,
      transactions,
      snapshots,
      goals,
      demoMode: false,
      sourceLabel: 'Finary',
    },
    connection: {
      status: 'connected',
      lastSyncAt: syncedAt,
      scopes: [],
      error: null,
      authorizeUrl: null,
    },
  };
}
