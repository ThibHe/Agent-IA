// ---------------------------------------------------------------------------
// Décisions pures pour le branchement automatique après connexion Google
// (aucun accès au DOM : testable directement).
// ---------------------------------------------------------------------------

import { DEFAULT_AI_BASE_URL, type AiSettings, type FinanceData } from '../types';

export const DEFAULT_AI_MODEL = 'gemini-3.5-flash-lite';

export interface ResolvedAutoAiConfig {
  baseUrl: string;
  model: string;
  changed: boolean;
}

/**
 * Complète uniquement une URL ou un modèle vide avec les valeurs par défaut.
 * Un choix déjà fait n'est jamais écrasé.
 */
export function resolveAutoAiConfig(ai: Pick<AiSettings, 'baseUrl' | 'model'>): ResolvedAutoAiConfig {
  const baseUrl = ai.baseUrl.trim() ? ai.baseUrl : DEFAULT_AI_BASE_URL;
  const model = ai.model.trim() ? ai.model : DEFAULT_AI_MODEL;
  return { baseUrl, model, changed: baseUrl !== ai.baseUrl || model !== ai.model };
}

/**
 * Règle actuelle : une synchronisation Finary ne remplace que des données vides
 * ou déjà issues de Finary. Des données saisies à la main ne sont jamais écrasées.
 */
export function shouldReplaceFinance(finance: FinanceData): boolean {
  const isEmpty =
    finance.holdings.length === 0 &&
    finance.liabilities.length === 0 &&
    finance.snapshots.length === 0 &&
    finance.transactions.length === 0;
  return finance.sourceLabel === 'Finary' || isEmpty;
}

export interface FinaryAutoSyncState {
  status: 'idle' | 'running' | 'done' | 'skipped' | 'error';
  lastSyncAt: string | null;
  error: string | null;
  message: string | null;
}

export const IDLE_FINARY_AUTO_SYNC: FinaryAutoSyncState = {
  status: 'idle',
  lastSyncAt: null,
  error: null,
  message: null,
};
