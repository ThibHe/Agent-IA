// ---------------------------------------------------------------------------
// Calculs financiers de JARVIS
//
// Règle : aucun cours, aucune performance et aucun historique ne sont inventés.
// Tout provient des saisies de l'utilisateur ou d'une synchronisation explicite.
// ---------------------------------------------------------------------------

import {
  type AssetCategory,
  type FinanceData,
  type Holding,
  type Liability,
  type Period,
  type Snapshot,
  type Transaction,
} from '../types';
import { daysBetweenISO, isValidISODate, parseISODate, startOfDay, toISODate } from './format';

export type { Period };

export const PERIODS: { id: Period; label: string }[] = [
  { id: '1m', label: '1 mois' },
  { id: '3m', label: '3 mois' },
  { id: '6m', label: '6 mois' },
  { id: '1y', label: '1 an' },
  { id: '5y', label: '5 ans' },
  { id: 'max', label: 'Maximum' },
];

export const CATEGORY_META: Record<AssetCategory, { label: string; color: string }> = {
  actions: { label: 'Actions', color: '#E11D48' },
  etf: { label: 'ETF', color: '#FB7185' },
  crypto: { label: 'Cryptomonnaies', color: '#F59E0B' },
  immobilier: { label: 'Immobilier', color: '#9F1239' },
  scpi: { label: 'SCPI', color: '#FDA4AF' },
  epargne: { label: 'Épargne', color: '#22C55E' },
  autres: { label: 'Autres', color: '#64748B' },
};

export const CATEGORY_ORDER: AssetCategory[] = ['actions', 'etf', 'crypto', 'immobilier', 'scpi', 'epargne', 'autres'];

export interface PortfolioStats {
  value: number;
  invested: number;
  gain: number;
  /** En pourcentage (ex. 12,4 pour 12,4 %). null si aucun capital investi. */
  performance: number | null;
}

export interface AllocationSlice {
  category: AssetCategory;
  label: string;
  color: string;
  value: number;
  share: number;
}

export interface NetWorthSummary {
  portfolioValue: number;
  portfolioInvested: number;
  grossAssets: number;
  liabilities: number;
  netWorth: number;
}

// ---------------------------------------------------------------------------
// Outils de base
// ---------------------------------------------------------------------------

export function holdingValue(holding: Holding): number {
  return holding.quantity * holding.currentPrice;
}

export function holdingCost(holding: Holding): number {
  return holding.quantity * holding.avgPrice;
}

export function holdingGain(holding: Holding): number {
  return holdingValue(holding) - holdingCost(holding);
}

export function holdingPerformance(holding: Holding): number | null {
  const cost = holdingCost(holding);
  if (cost <= 0) return null;
  return (holdingGain(holding) / cost) * 100;
}

export function hasFinanceData(finance: FinanceData): boolean {
  return (
    finance.holdings.length > 0 ||
    finance.liabilities.length > 0 ||
    finance.snapshots.length > 0 ||
    finance.transactions.length > 0
  );
}

// ---------------------------------------------------------------------------
// Agrégats
// ---------------------------------------------------------------------------

export function portfolioStats(holdings: Holding[]): PortfolioStats {
  let value = 0;
  let invested = 0;
  for (const holding of holdings) {
    value += holdingValue(holding);
    invested += holdingCost(holding);
  }
  const gain = value - invested;
  return {
    value,
    invested,
    gain,
    performance: invested > 0 ? (gain / invested) * 100 : null,
  };
}

export function liabilitiesTotal(liabilities: Liability[]): number {
  return liabilities.reduce((sum, liability) => sum + liability.balance, 0);
}

export function netWorthSummary(finance: FinanceData): NetWorthSummary {
  const portfolio = portfolioStats(finance.holdings);
  const liabilities = liabilitiesTotal(finance.liabilities);
  const grossAssets = portfolio.value;
  return {
    portfolioValue: portfolio.value,
    portfolioInvested: portfolio.invested,
    grossAssets,
    liabilities,
    netWorth: grossAssets - liabilities,
  };
}

export function assetAllocation(finance: FinanceData): AllocationSlice[] {
  const totals = Object.fromEntries(CATEGORY_ORDER.map((category) => [category, 0])) as Record<AssetCategory, number>;
  for (const holding of finance.holdings) {
    totals[holding.category] += Math.max(0, holdingValue(holding));
  }
  const total = CATEGORY_ORDER.reduce((sum, category) => sum + totals[category], 0);
  return CATEGORY_ORDER.map((category) => ({
    category,
    label: CATEGORY_META[category].label,
    color: CATEGORY_META[category].color,
    value: totals[category],
    share: total > 0 ? (totals[category] / total) * 100 : 0,
  })).filter((slice) => slice.value > 0);
}

export function allocationTotal(allocation: AllocationSlice[]): number {
  return allocation.reduce((sum, slice) => sum + slice.value, 0);
}

// ---------------------------------------------------------------------------
// Historique : valorisations au premier jour du mois ou relevés explicites
// ---------------------------------------------------------------------------

export function getPeriodCutoff(period: Period, now: Date = new Date()): Date | null {
  if (period === 'max') return null;
  const cutoff = startOfDay(now);
  switch (period) {
    case '1m':
      cutoff.setMonth(cutoff.getMonth() - 1);
      break;
    case '3m':
      cutoff.setMonth(cutoff.getMonth() - 3);
      break;
    case '6m':
      cutoff.setMonth(cutoff.getMonth() - 6);
      break;
    case '1y':
      cutoff.setFullYear(cutoff.getFullYear() - 1);
      break;
    case '5y':
      cutoff.setFullYear(cutoff.getFullYear() - 5);
      break;
  }
  return cutoff;
}

export function sortSnapshots(snapshots: Snapshot[]): Snapshot[] {
  return [...snapshots].sort((a, b) => a.date.localeCompare(b.date));
}

type SnapshotField = 'netWorth' | 'portfolioValue';

function validPoints(snapshots: Snapshot[], field: SnapshotField, today: string): { date: string; value: number }[] {
  return sortSnapshots(snapshots)
    .filter((snapshot) => typeof snapshot[field] === 'number' && Number.isFinite(snapshot[field] as number) && snapshot.date <= today)
    .map((snapshot) => ({ date: snapshot.date, value: snapshot[field] as number }));
}

function buildSeries(
  snapshots: Snapshot[],
  field: SnapshotField,
  period: Period,
  currentValue: number,
  includeCurrent: boolean,
  now: Date,
): { date: string; value: number }[] {
  const today = toISODate(now);
  const valid = validPoints(snapshots, field, today);
  const cutoff = getPeriodCutoff(period, now);
  let points: { date: string; value: number }[] = [];

  if (cutoff) {
    const cutoffISO = toISODate(cutoff);
    const before = valid.filter((point) => point.date <= cutoffISO);
    if (before.length > 0) points.push(before[before.length - 1]);
    points.push(...valid.filter((point) => point.date > cutoffISO));
  } else {
    points = [...valid];
  }

  if (includeCurrent) {
    const index = points.findIndex((point) => point.date === today);
    if (index >= 0) {
      points[index] = { date: today, value: currentValue };
    } else {
      points.push({ date: today, value: currentValue });
    }
  }
  return points;
}

export function netWorthSeries(finance: FinanceData, period: Period, now: Date = new Date()) {
  return buildSeries(finance.snapshots, 'netWorth', period, netWorthSummary(finance).netWorth, hasFinanceData(finance), now);
}

export function portfolioSeries(finance: FinanceData, period: Period, now: Date = new Date()) {
  const current = portfolioStats(finance.holdings).value;
  return buildSeries(
    finance.snapshots,
    'portfolioValue',
    period,
    current,
    finance.holdings.length > 0 || finance.snapshots.some((snapshot) => typeof snapshot.portfolioValue === 'number'),
    now,
  );
}

/** Dernier relevé à la date de début de période, ou premier relevé disponible. */
export function getBaseline(snapshots: Snapshot[], field: SnapshotField, period: Period, now: Date = new Date()): Snapshot | null {
  const today = toISODate(now);
  const valid = sortSnapshots(snapshots).filter(
    (snapshot) => typeof snapshot[field] === 'number' && Number.isFinite(snapshot[field] as number) && snapshot.date <= today,
  );
  if (valid.length === 0) return null;
  const cutoff = getPeriodCutoff(period, now);
  if (!cutoff) return valid[0];
  const cutoffISO = toISODate(cutoff);
  const before = valid.filter((snapshot) => snapshot.date <= cutoffISO);
  return before.length > 0 ? before[before.length - 1] : valid[0];
}

export interface PeriodChange {
  absolute: number;
  percent: number | null;
  since: string;
  from: number;
  to: number;
}

export function netWorthChange(finance: FinanceData, period: Period, now: Date = new Date()): PeriodChange | null {
  const baseline = getBaseline(finance.snapshots, 'netWorth', period, now);
  if (!baseline || typeof baseline.netWorth !== 'number') return null;
  const current = netWorthSummary(finance).netWorth;
  const absolute = current - baseline.netWorth;
  return {
    absolute,
    percent: baseline.netWorth !== 0 ? (absolute / Math.abs(baseline.netWorth)) * 100 : null,
    since: baseline.date,
    from: baseline.netWorth,
    to: current,
  };
}

export function portfolioChange(finance: FinanceData, period: Period, now: Date = new Date()): PeriodChange | null {
  const baseline = getBaseline(finance.snapshots, 'portfolioValue', period, now);
  if (!baseline || typeof baseline.portfolioValue !== 'number') return null;
  const current = portfolioStats(finance.holdings).value;
  const absolute = current - baseline.portfolioValue;
  return {
    absolute,
    percent: baseline.portfolioValue !== 0 ? (absolute / Math.abs(baseline.portfolioValue)) * 100 : null,
    since: baseline.date,
    from: baseline.portfolioValue,
    to: current,
  };
}

// ---------------------------------------------------------------------------
// Méthodes de performance
// ---------------------------------------------------------------------------

export interface AnnualizedResult {
  value: number | null;
  since?: string;
  days?: number;
  reason?: string;
}

/**
 * Rendement annualisé estimé : (Valeur / Capital investi)^(365 / jours) - 1.
 * Utilise la date d'acquisition la plus ancienne renseignée. Estimation
 * imparfaite si des versements ont eu lieu après l'acquisition initiale :
 * la méthode Modified Dietz ci-dessous tient compte des flux.
 */
export function annualizedReturn(holdings: Holding[], now: Date = new Date()): AnnualizedResult {
  const active = holdings.filter((holding) => holding.quantity > 0 && holding.avgPrice > 0);
  if (active.length === 0) return { value: null, reason: 'Ajoutez un actif avec un prix moyen d’achat.' };
  const dates = active
    .map((holding) => holding.purchaseDate)
    .filter((date): date is string => isValidISODate(date))
    .sort();
  if (dates.length === 0) {
    return { value: null, reason: 'Renseignez une date d’acquisition sur au moins un actif.' };
  }
  const since = dates[0];
  const days = daysBetweenISO(since, toISODate(now));
  const stats = portfolioStats(active);
  if (days < 30) return { value: null, since, days, reason: 'Historique inférieur à 30 jours : annualisation non pertinente.' };
  if (stats.invested <= 0 || stats.value <= 0) return { value: null, since, days, reason: 'Capital investi ou valeur nuls.' };
  const value = ((stats.value / stats.invested) ** (365 / days) - 1) * 100;
  return { value, since, days };
}

export interface DietzResult {
  value: number | null;
  gain?: number;
  netFlows?: number;
  flowsCount?: number;
  startDate?: string;
  endDate?: string;
  days?: number;
  reason?: string;
}

function isInvestmentFlow(transaction: Transaction): boolean {
  return transaction.type === 'deposit' || transaction.type === 'withdrawal';
}

/**
 * Performance tenant compte des flux (méthode Modified Dietz).
 * Flux externes = versements et retraits enregistrés dans le journal.
 * Les achats/ventes internes ne sont pas des flux externes.
 * Un relevé de portefeuille de départ est obligatoire.
 */
export function modifiedDietz(finance: FinanceData, period: Period, now: Date = new Date()): DietzResult {
  const today = toISODate(now);
  const start = getBaseline(finance.snapshots, 'portfolioValue', period, now);
  if (!start || typeof start.portfolioValue !== 'number') {
    return { value: null, reason: 'Aucun relevé de portefeuille de départ. Enregistrez une valorisation dans la Vue d’ensemble.' };
  }
  const days = daysBetweenISO(start.date, today);
  if (days <= 0) {
    return { value: null, startDate: start.date, endDate: today, days, reason: 'Le relevé de départ doit être antérieur à aujourd’hui.' };
  }
  const flows = finance.transactions
    .filter((transaction) => transaction.date > start.date && transaction.date <= today && isInvestmentFlow(transaction))
    .map((transaction) => ({
      date: transaction.date,
      amount: transaction.type === 'deposit' ? Math.abs(transaction.amount) : -Math.abs(transaction.amount),
    }));

  let netFlows = 0;
  let weightedFlows = 0;
  for (const flow of flows) {
    const dayIndex = daysBetweenISO(start.date, flow.date);
    const weight = (days - dayIndex) / days;
    netFlows += flow.amount;
    weightedFlows += flow.amount * weight;
  }

  const endValue = portfolioStats(finance.holdings).value;
  const gain = endValue - start.portfolioValue - netFlows;
  const denominator = start.portfolioValue + weightedFlows;
  if (denominator <= 0) {
    return {
      value: null,
      gain,
      netFlows,
      flowsCount: flows.length,
      startDate: start.date,
      endDate: today,
      days,
      reason: 'Capital de départ insuffisant pour calculer un rendement pondéré.',
    };
  }
  return {
    value: (gain / denominator) * 100,
    gain,
    netFlows,
    flowsCount: flows.length,
    startDate: start.date,
    endDate: today,
    days,
  };
}

/** Relevé de valorisation du jour à partir des données actuellement saisies. */
export function buildCurrentSnapshot(finance: FinanceData, now: Date = new Date()): Snapshot {
  const summary = netWorthSummary(finance);
  const portfolio = portfolioStats(finance.holdings);
  return {
    id: `snap_${Date.now().toString(36)}`,
    date: toISODate(now),
    netWorth: Math.round(summary.netWorth * 100) / 100,
    portfolioValue: Math.round(portfolio.value * 100) / 100,
    invested: Math.round(portfolio.invested * 100) / 100,
    note: 'Valorisation enregistrée depuis les données saisies',
    source: 'capture',
  };
}

/** Dernier jour du mois pour une date donnée (format YYYY-MM-DD). */
export function endOfMonthISO(date: Date): string {
  return toISODate(new Date(date.getFullYear(), date.getMonth() + 1, 0));
}

/** Premier jour du mois pour une date donnée (format YYYY-MM-DD). */
export function startOfMonthISO(date: Date): string {
  return toISODate(new Date(date.getFullYear(), date.getMonth(), 1));
}

export function snapshotLabel(snapshot: Snapshot): string {
  return snapshot.source === 'capture'
    ? 'Capture'
    : snapshot.source === 'manual'
      ? 'Manuel'
      : snapshot.source === 'import'
        ? 'Import'
        : 'Démo';
}

export function parseISODateSafe(date: string): Date {
  const parsed = parseISODate(date);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}
