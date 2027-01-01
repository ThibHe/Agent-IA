// ---------------------------------------------------------------------------
// Jeu de démonstration — DONNÉES FICTIVES
//
// Ce jeu n'est jamais chargé automatiquement. Il ne s'affiche que si
// l'utilisateur clique sur « Charger la démonstration ». Tant qu'il est actif,
// `demoMode = true` et un bandeau permanent le signale dans l'application.
// ---------------------------------------------------------------------------

import type { FinanceData } from '../types';

function iso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function firstOfMonth(now: Date, monthsAgo: number): Date {
  return new Date(now.getFullYear(), now.getMonth() - monthsAgo, 1);
}

function dayOfMonth(now: Date, monthsAgo: number, day: number): string {
  const base = new Date(now.getFullYear(), now.getMonth() - monthsAgo, 1);
  const lastDay = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
  return iso(new Date(base.getFullYear(), base.getMonth(), Math.min(day, lastDay)));
}

export function createDemoFinance(now: Date = new Date()): FinanceData {
  const holdings: FinanceData['holdings'] = [
    { id: 'demo_h_airliquide', name: 'Air Liquide', symbol: 'AI.PA', category: 'actions', quantity: 45, avgPrice: 148.2, currentPrice: 172.4, currency: 'EUR', purchaseDate: '2019-05-20', updatedAt: iso(now) },
    { id: 'demo_h_lvmh', name: 'LVMH', symbol: 'MC.PA', category: 'actions', quantity: 8, avgPrice: 640, currentPrice: 585, currency: 'EUR', purchaseDate: '2021-02-11', updatedAt: iso(now) },
    { id: 'demo_h_totalenergies', name: 'TotalEnergies', symbol: 'TTE.PA', category: 'actions', quantity: 120, avgPrice: 51.3, currentPrice: 59.8, currency: 'EUR', purchaseDate: '2020-10-05', updatedAt: iso(now) },
    { id: 'demo_h_cw8', name: 'ETF MSCI World', symbol: 'CW8', category: 'etf', quantity: 34, avgPrice: 420.5, currentPrice: 512.3, currency: 'EUR', purchaseDate: '2020-02-03', updatedAt: iso(now) },
    { id: 'demo_h_pe500', name: 'ETF S&P 500', symbol: 'PE500', category: 'etf', quantity: 28, avgPrice: 38.2, currentPrice: 47.6, currency: 'EUR', purchaseDate: '2022-06-15', updatedAt: iso(now) },
    { id: 'demo_h_btc', name: 'Bitcoin', symbol: 'BTC', category: 'crypto', quantity: 0.15, avgPrice: 28000, currentPrice: 61500, currency: 'EUR', purchaseDate: '2021-04-12', updatedAt: iso(now) },
    { id: 'demo_h_eth', name: 'Ethereum', symbol: 'ETH', category: 'crypto', quantity: 1.8, avgPrice: 1900, currentPrice: 3100, currency: 'EUR', purchaseDate: '2021-05-02', updatedAt: iso(now) },
    { id: 'demo_h_residence', name: 'Résidence principale', symbol: 'RP', category: 'immobilier', quantity: 1, avgPrice: 235000, currentPrice: 268000, currency: 'EUR', purchaseDate: '2018-09-01', updatedAt: iso(now) },
    { id: 'demo_h_scpi', name: 'SCPI Corum Origin', symbol: 'CORUM', category: 'scpi', quantity: 18, avgPrice: 1020, currentPrice: 1095, currency: 'EUR', purchaseDate: '2021-03-01', updatedAt: iso(now) },
    { id: 'demo_h_fonds_euros', name: 'Fonds euros', symbol: 'FE', category: 'epargne', quantity: 1, avgPrice: 18200, currentPrice: 19650, currency: 'EUR', purchaseDate: '2021-01-20', updatedAt: iso(now) },
    { id: 'demo_h_or', name: 'Or physique (estimation)', symbol: 'XAU', category: 'autres', quantity: 2, avgPrice: 1650, currentPrice: 2210, currency: 'EUR', purchaseDate: '2022-09-08', updatedAt: iso(now) },
  ];

  const liabilities: FinanceData['liabilities'] = [
    { id: 'demo_l_immo', name: 'Prêt immobilier', type: 'credit_immobilier', balance: 168000, monthlyPayment: 1120, rate: 1.35 },
    { id: 'demo_l_auto', name: 'Prêt automobile', type: 'credit_conso', balance: 6500, monthlyPayment: 245, rate: 3.9 },
  ];

  const transactions: FinanceData['transactions'] = [
    { id: 'demo_t_pea_1', date: dayOfMonth(now, 0, 5), label: 'Versement mensuel PEA', type: 'deposit', amount: 500, holdingId: null, note: 'Donnée fictive de démonstration' },
    { id: 'demo_t_av_1', date: dayOfMonth(now, 1, 8), label: 'Versement assurance-vie', type: 'deposit', amount: 300, holdingId: null, note: 'Donnée fictive de démonstration' },
    { id: 'demo_t_frais_1', date: dayOfMonth(now, 1, 28), label: 'Frais de courtage', type: 'fee', amount: 4.9, holdingId: null },
    { id: 'demo_t_div_1', date: dayOfMonth(now, 2, 12), label: 'Dividende Air Liquide', type: 'dividend', amount: 148.5, holdingId: 'demo_h_airliquide' },
    { id: 'demo_t_pea_2', date: dayOfMonth(now, 2, 5), label: 'Versement mensuel PEA', type: 'deposit', amount: 500, holdingId: null },
    { id: 'demo_t_buy_cw8', date: dayOfMonth(now, 3, 18), label: 'Achat ETF MSCI World', type: 'buy', amount: 2561.5, holdingId: 'demo_h_cw8', quantity: 5, unitPrice: 512.3 },
    { id: 'demo_t_pea_3', date: dayOfMonth(now, 3, 5), label: 'Versement mensuel PEA', type: 'deposit', amount: 500, holdingId: null },
    { id: 'demo_t_withdraw_1', date: dayOfMonth(now, 4, 22), label: 'Retrait compte-titres', type: 'withdrawal', amount: 600, holdingId: null },
    { id: 'demo_t_av_2', date: dayOfMonth(now, 5, 8), label: 'Versement assurance-vie', type: 'deposit', amount: 300, holdingId: null },
    { id: 'demo_t_pea_old', date: dayOfMonth(now, 14, 5), label: 'Versement initial PEA', type: 'deposit', amount: 6000, holdingId: null },
    { id: 'demo_t_buy_btc', date: '2021-04-12', label: 'Achat Bitcoin', type: 'buy', amount: 4200, holdingId: 'demo_h_btc', quantity: 0.15, unitPrice: 28000 },
  ];

  // Valorisations fictives au premier jour de chaque mois sur 5 ans.
  const months = 60;
  const currentPortfolio = holdings.reduce((sum, holding) => sum + holding.quantity * holding.currentPrice, 0);
  const currentInvested = holdings.reduce((sum, holding) => sum + holding.quantity * holding.avgPrice, 0);
  const currentNetWorth = currentPortfolio - 168000 - 6500;
  const rawGrowth = (index: number) => 1 + 0.0068 * index + 0.018 * Math.sin(index * 0.82) + 0.007 * Math.sin(index * 0.31);
  const maxGrowth = rawGrowth(months);
  const snapshots: FinanceData['snapshots'] = [];
  for (let index = 0; index <= months; index += 1) {
    const ratio = index / months;
    const growth = rawGrowth(index) / maxGrowth;
    const portfolioValue = currentPortfolio * (0.96 * growth + 0.04 * ratio);
    const invested = currentInvested * (0.52 + 0.48 * ratio);
    const netWorthValue = currentNetWorth * (0.92 * growth + 0.08 * ratio);
    snapshots.push({
      id: `demo_snap_${index}`,
      date: iso(firstOfMonth(now, months - index)),
      netWorth: Math.round(netWorthValue),
      portfolioValue: Math.round(portfolioValue),
      invested: Math.round(invested),
      note: 'Relevé fictif — démonstration',
      source: 'demo',
    });
  }

  const goals: FinanceData['goals'] = [
    {
      id: 'demo_g_safety',
      name: 'Matelas de sécurité',
      kind: 'safety_net',
      currency: 'EUR',
      currentAmount: 6200,
      targetAmount: 5850,
      status: 'overfunded',
      targetDate: null,
      monthlyExpenses: 1950,
      targetCoverageMonths: 3,
      currentCoverageMonths: 3.18,
      monthlyContribution: 0,
      updatedAt: iso(now),
    },
    {
      id: 'demo_g_project',
      name: 'Projet immobilier',
      kind: 'life_project',
      currency: 'EUR',
      currentAmount: 52000,
      targetAmount: 120000,
      status: 'on_track',
      targetDate: '2031-06-15',
      monthlyContribution: 450,
      updatedAt: iso(now),
    },
  ];

  return {
    holdings,
    liabilities,
    transactions,
    snapshots,
    goals,
    demoMode: true,
    sourceLabel: 'Démonstration',
  };
}
