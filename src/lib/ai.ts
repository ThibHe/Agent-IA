// ---------------------------------------------------------------------------
// Client IA — point de terminaison compatible OpenAI (Ollama, backend personnel)
//
// Aucune clé API n'est saisie ni stockée dans le navigateur. Un backend
// personnel doit exposer une route compatible et conserver lui-même les secrets.
// ---------------------------------------------------------------------------

import {
  AI_MODES,
  TRANSACTION_TYPE_META,
  type AiMode,
  type AiSettings,
  type ChatMessage,
  type FinanceData,
  type Holding,
} from '../types';
import {
  CATEGORY_META,
  assetAllocation,
  netWorthSummary,
  portfolioStats,
} from './finance';
import { formatCurrency, formatDate, formatDateTime, formatPercent } from './format';
import { authHeaders, handleUnauthorized } from './backendAuth';

export class AiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiError';
  }
}

export function normalizeAiBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function isAiConfigured(ai: Pick<AiSettings, 'baseUrl' | 'model'>): boolean {
  return normalizeAiBaseUrl(ai.baseUrl).length > 0 && ai.model.trim().length > 0;
}

async function readError(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return `Erreur HTTP ${response.status}`;
    try {
      const data = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      if (typeof data.error === 'string') return data.error;
      if (data.error && typeof data.error.message === 'string') return data.error.message;
      if (typeof data.message === 'string') return data.message;
    } catch {
      // Réponse non JSON : on renvoie un extrait brut.
    }
    return text.slice(0, 240);
  } catch {
    return `Erreur HTTP ${response.status}`;
  }
}

function networkMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return 'La requête a été interrompue ou a dépassé le délai maximal.';
  }
  if (error instanceof TypeError) {
    return "Impossible de joindre le point de terminaison IA. Vérifiez l'URL, le réseau et les autorisations CORS (pour Ollama : OLLAMA_ORIGINS).";
  }
  return error instanceof Error ? error.message : 'Erreur inconnue.';
}

/** Teste le point de terminaison (GET /models). N'envoie aucune donnée personnelle. */
export async function testAiConnection(ai: Pick<AiSettings, 'baseUrl' | 'model'>): Promise<{ models: string[]; latencyMs: number }> {
  const baseUrl = normalizeAiBaseUrl(ai.baseUrl);
  if (!baseUrl) throw new AiError('Renseignez l’URL du point de terminaison IA.');
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12_000);
  const startedAt = performance.now();
  try {
    const response = await fetch(`${baseUrl}/models`, {
      method: 'GET',
      headers: { Accept: 'application/json', ...authHeaders() },
      signal: controller.signal,
    });
    handleUnauthorized(response);
    if (!response.ok) throw new AiError(`Le serveur IA a répondu ${response.status} : ${await readError(response)}`);
    let models: string[] = [];
    try {
      const data = (await response.json()) as { data?: { id?: string }[]; models?: { name?: string; id?: string }[] };
      if (Array.isArray(data.data)) models = data.data.map((item) => item.id).filter((id): id is string => Boolean(id));
      else if (Array.isArray(data.models)) models = data.models.map((item) => item.id ?? item.name).filter((id): id is string => Boolean(id));
    } catch {
      models = [];
    }
    return { models, latencyMs: Math.round(performance.now() - startedAt) };
  } catch (error) {
    if (error instanceof AiError) throw error;
    throw new AiError(networkMessage(error));
  } finally {
    window.clearTimeout(timer);
  }
}

/** Date, heure et fuseau de l'appareil, recalculés à chaque envoi. */
export function deviceDateTimeContext(now: Date = new Date()): string {
  let timeZone = 'fuseau local';
  let formatted = now.toLocaleString('fr-FR');
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || timeZone;
    formatted = new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'full',
      timeStyle: 'medium',
      timeZone,
    }).format(now);
  } catch {
    // Format local de secours.
  }
  const offsetMinutes = -now.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const hours = String(Math.floor(Math.abs(offsetMinutes) / 60)).padStart(2, '0');
  const minutes = String(Math.abs(offsetMinutes) % 60).padStart(2, '0');
  return `Date et heure de l'appareil : ${formatted} (fuseau ${timeZone}, UTC${sign}${hours}:${minutes}).`;
}

export function systemPromptFor(mode: AiMode, assistantName: string, extraContext?: string): string {
  const base = `Tu es ${assistantName}, l'assistant personnel de l'utilisateur. Réponds toujours en français, de façon claire, structurée et concise. Utilise le Markdown quand il aide à la lecture. Ne prétends jamais avoir exécuté une action que tu n'as pas exécutée. Si une information manque, dis-le.`;
  const modeInstructions: Record<AiMode, string> = {
    general: 'Mode général : assistant polyvalent pour toutes vos questions.',
    personnel: "Mode personnel : aide à l'organisation (agenda, tâches, priorités). Tu ne peux pas envoyer de message ni modifier l'agenda : propose des actions à l'utilisateur.",
    finance: "Mode finance : analyse le patrimoine et les investissements à partir des données fournies ci-dessous. Tu n'as pas accès aux cours en temps réel. Distingue les faits issus des données des hypothèses. Ne recommande pas d'achat ou de vente ferme ; rappelle que ce n'est pas un conseil en investissement.",
    recherche: "Mode recherche : aide à structurer une recherche, comparer des sources et synthétiser. Demande les documents ou informations nécessaires quand tu ne peux pas vérifier par toi-même.",
  };
  const dateTime = deviceDateTimeContext();
  const noWeb = "Tu n'as pas accès au Web : tu ne peux ni naviguer, ni consulter des actualités, des sites ou des cours en temps réel. Si une réponse dépend d'informations en ligne, dis-le clairement.";
  const context = extraContext?.trim()
    ? `\n\nContexte local transmis avec ce message (il provient des données saisies dans l'application) :\n${extraContext.trim()}`
    : '';
  return `${base}\n${modeInstructions[mode]}\n${dateTime}\n${noWeb}${context}`;
}

export interface AiRequestMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** Envoie une demande de complétion. La réponse est renvoyée en texte Markdown. */
export async function requestAiCompletion(
  ai: Pick<AiSettings, 'baseUrl' | 'model' | 'temperature'>,
  mode: AiMode,
  messages: AiRequestMessage[],
  assistantName: string,
  options: { extraContext?: string; signal?: AbortSignal } = {},
): Promise<string> {
  const baseUrl = normalizeAiBaseUrl(ai.baseUrl);
  const model = ai.model.trim();
  if (!baseUrl || !model) throw new AiError('Aucun modèle IA configuré.');
  const payload = {
    model,
    temperature: ai.temperature,
    stream: false,
    messages: [
      { role: 'system', content: systemPromptFor(mode, assistantName, options.extraContext) },
      ...messages.slice(-24).map((message) => ({ role: message.role, content: message.content })),
    ],
  };
  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...authHeaders() },
      body: JSON.stringify(payload),
      signal: options.signal,
    });
    handleUnauthorized(response);
    if (!response.ok) throw new AiError(`Le serveur IA a répondu ${response.status} : ${await readError(response)}`);
    const data = (await response.json()) as {
      choices?: { message?: { content?: string | { type?: string; text?: string }[] } }[];
      message?: { content?: string };
    };
    const raw = data.choices?.[0]?.message?.content ?? data.message?.content;
    let content = '';
    if (typeof raw === 'string') content = raw;
    else if (Array.isArray(raw)) content = raw.map((part) => (typeof part === 'string' ? part : part.text ?? '')).join('');
    content = content.trim();
    if (!content) throw new AiError('Le serveur IA a renvoyé une réponse vide.');
    return content;
  } catch (error) {
    if (error instanceof AiError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new AiError(networkMessage(error));
  }
}

// ---------------------------------------------------------------------------
// Contexte local (finance / organisation) pour les modes spécialisés
// ---------------------------------------------------------------------------

function describeHolding(holding: Holding): string {
  const value = holding.quantity * holding.currentPrice;
  const cost = holding.quantity * holding.avgPrice;
  const perf = cost > 0 ? ((value - cost) / cost) * 100 : null;
  return `- ${holding.name} (${holding.symbol || 'sans symbole'}) — ${CATEGORY_META[holding.category].label} : quantité ${holding.quantity}, prix moyen ${formatCurrency(holding.avgPrice)}, cours saisi ${formatCurrency(holding.currentPrice)}, valeur ${formatCurrency(value)}, performance ${formatPercent(perf)}${holding.purchaseDate ? `, acquise le ${formatDate(holding.purchaseDate)}` : ''}`;
}

export const WEALTH_CONTEXT_MAX_CHARS = 6000;

export interface FinanceContextOptions {
  /** Date ISO de dernière synchronisation Finary (facultative). */
  lastSyncAt?: string | null;
  /** Taille maximale du résumé transmis (6000 caractères par défaut). */
  maxChars?: number;
}

function describeGoal(goal: FinanceData['goals'][number]): string {
  const details: string[] = [];
  if (goal.currentAmount !== null) details.push(`montant actuel ${formatCurrency(goal.currentAmount)}`);
  if (goal.targetAmount !== null) details.push(`objectif ${formatCurrency(goal.targetAmount)}`);
  if (goal.targetDate) details.push(`échéance ${formatDate(goal.targetDate, 'month')}`);
  if (goal.monthlyContribution !== null && goal.monthlyContribution !== undefined && goal.monthlyContribution > 0) {
    details.push(`versement ${formatCurrency(goal.monthlyContribution)} / mois`);
  }
  if (goal.status) details.push(`statut ${goal.status}`);
  if (goal.currentCoverageMonths !== null && goal.currentCoverageMonths !== undefined && goal.targetCoverageMonths !== null && goal.targetCoverageMonths !== undefined) {
    details.push(`couverture ${goal.currentCoverageMonths} mois / ${goal.targetCoverageMonths} mois`);
  }
  return `- ${goal.name}${details.length > 0 ? ` : ${details.join(', ')}` : ''}`;
}

function describeTransaction(transaction: FinanceData['transactions'][number]): string {
  const label = TRANSACTION_TYPE_META[transaction.type]?.label ?? transaction.type;
  return `- ${formatDate(transaction.date)} : ${transaction.label} (${label}) ${formatCurrency(transaction.amount)}`;
}

/**
 * Résumé du patrimoine pour l'IA (tous les modes).
 * Inclut objectifs, opérations récentes et date de dernière synchronisation Finary.
 * Si le résumé dépasse `maxChars`, il est condensé (totaux et principales positions)
 * et signalé comme partiel à l'IA.
 */
export function buildFinanceContext(finance: FinanceData, options: FinanceContextOptions = {}): string {
  const maxChars = Math.max(800, options.maxChars ?? WEALTH_CONTEXT_MAX_CHARS);
  const syncLine = options.lastSyncAt
    ? `Dernière synchronisation Finary : ${formatDateTime(options.lastSyncAt)}.`
    : 'Dernière synchronisation Finary : non renseignée.';
  const hasData =
    finance.holdings.length + finance.liabilities.length + finance.snapshots.length + finance.goals.length + finance.transactions.length > 0;
  if (!hasData) {
    return [`Patrimoine : aucune donnée saisie.`, syncLine].join('\n');
  }
  const summary = netWorthSummary(finance);
  const portfolio = portfolioStats(finance.holdings);
  const allocation = assetAllocation(finance);
  const allocationLine =
    allocation.length > 0
      ? `Répartition des actifs : ${allocation.map((slice) => `${slice.label} ${formatPercent(slice.share, { signed: false, decimals: 1 })} (${formatCurrency(slice.value)})`).join(' ; ')}.`
      : null;
  const totals = [
    `Patrimoine net : ${formatCurrency(summary.netWorth)} (actifs bruts ${formatCurrency(summary.grossAssets)}, dettes ${formatCurrency(summary.liabilities)}).`,
    `Portefeuille d'investissement (tous actifs saisis) : valeur ${formatCurrency(summary.portfolioValue)}, capital investi ${formatCurrency(summary.portfolioInvested)}, plus-value latente ${formatCurrency(summary.portfolioValue - summary.portfolioInvested)}.`,
  ];
  if (allocationLine) totals.push(allocationLine);
  const header = [`Date d'analyse : ${formatDate(new Date(), 'long')}. Devise : euro.`, syncLine];
  const demoLine = finance.demoMode ? 'Attention : les données affichées sont un jeu de démonstration fictif.' : null;

  const sortedHoldings = [...finance.holdings].sort(
    (a, b) => b.quantity * b.currentPrice - a.quantity * a.currentPrice,
  );
  const sortedLiabilities = [...finance.liabilities].sort((a, b) => b.balance - a.balance);
  const recentGoals = finance.goals.slice(0, 12);
  const recentTransactions = [...finance.transactions].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  const recentSnapshots = [...finance.snapshots].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);

  const full: string[] = [...header];
  if (demoLine) full.push(demoLine);
  full.push(...totals);
  if (finance.holdings.length > 0) {
    full.push(`Positions (${finance.holdings.length}) :`);
    for (const holding of sortedHoldings) full.push(describeHolding(holding));
  } else {
    full.push('Aucune position d’investissement saisie.');
  }
  if (finance.liabilities.length > 0) {
    full.push('Dettes :');
    for (const liability of finance.liabilities) {
      full.push(`- ${liability.name} : capital restant dû ${formatCurrency(liability.balance)}${liability.rate !== undefined ? `, taux ${liability.rate} %` : ''}${liability.monthlyPayment !== undefined ? `, mensualité ${formatCurrency(liability.monthlyPayment)}` : ''}`);
    }
  }
  if (recentGoals.length > 0) {
    full.push('Objectifs :');
    for (const goal of recentGoals) full.push(describeGoal(goal));
  }
  if (recentTransactions.length > 0) {
    full.push('Opérations récentes :');
    for (const transaction of recentTransactions) full.push(describeTransaction(transaction));
  }
  if (recentSnapshots.length > 0) {
    full.push('Derniers relevés :');
    for (const snapshot of recentSnapshots) {
      full.push(`- ${formatDate(snapshot.date)} : patrimoine net ${typeof snapshot.netWorth === 'number' ? formatCurrency(snapshot.netWorth) : 'non renseigné'}, portefeuille ${typeof snapshot.portfolioValue === 'number' ? formatCurrency(snapshot.portfolioValue) : 'non renseigné'}`);
    }
  }
  const fullText = full.join('\n');
  if (fullText.length <= maxChars) return fullText;

  const partialNote =
    "Résumé partiel : le patrimoine complet dépasse la taille autorisée. Seuls les totaux, les principales positions, les objectifs et les opérations récentes sont fournis ; signale-le si une information précise manque.";
  const condensed = (positionCount: number, goalCount: number, transactionCount: number, liabilityCount: number): string => {
    const lines: string[] = [...header, partialNote];
    if (demoLine) lines.push(demoLine);
    lines.push(...totals);
    if (sortedHoldings.length > 0) {
      const shown = sortedHoldings.slice(0, positionCount);
      lines.push(`Principales positions (${shown.length} sur ${sortedHoldings.length}) :`);
      for (const holding of shown) lines.push(describeHolding(holding));
    }
    if (sortedLiabilities.length > 0) {
      const shown = sortedLiabilities.slice(0, liabilityCount);
      lines.push(`Principales dettes (${shown.length} sur ${sortedLiabilities.length}) :`);
      for (const liability of shown) {
        lines.push(`- ${liability.name} : capital restant dû ${formatCurrency(liability.balance)}${liability.monthlyPayment !== undefined ? `, mensualité ${formatCurrency(liability.monthlyPayment)}` : ''}`);
      }
    }
    if (recentGoals.length > 0 && goalCount > 0) {
      const shown = recentGoals.slice(0, goalCount);
      lines.push(`Objectifs (${shown.length} sur ${finance.goals.length}) :`);
      for (const goal of shown) lines.push(describeGoal(goal));
    }
    if (recentTransactions.length > 0 && transactionCount > 0) {
      const shown = recentTransactions.slice(0, transactionCount);
      lines.push(`Opérations récentes (${shown.length} sur ${finance.transactions.length}) :`);
      for (const transaction of shown) lines.push(describeTransaction(transaction));
    }
    return lines.join('\n');
  };

  const levels: Array<[number, number, number, number]> = [
    [8, 5, 5, 5],
    [5, 3, 3, 3],
    [3, 2, 2, 2],
    [2, 2, 1, 1],
  ];
  for (const [positions, goals, transactions, liabilities] of levels) {
    const text = condensed(positions, goals, transactions, liabilities);
    if (text.length <= maxChars) return text;
  }
  const shortest = condensed(2, 2, 1, 1);
  return shortest.length <= maxChars ? shortest : `${shortest.slice(0, maxChars - 1)}…`;
}

export function buildPersonalContext(events: { title: string; date: string; startTime?: string }[], tasks: { title: string; dueDate?: string; priority: string; done: boolean }[]): string {
  const lines: string[] = [];
  const today = new Date().toISOString().slice(0, 10);
  const nextEvents = events.filter((event) => event.date >= today).sort((a, b) => (a.date + (a.startTime ?? '')).localeCompare(b.date + (b.startTime ?? ''))).slice(0, 8);
  const openTasks = tasks.filter((task) => !task.done).slice(0, 10);
  lines.push(`Date du jour : ${formatDate(new Date(), 'long')}.`);
  lines.push(nextEvents.length > 0 ? 'Prochains rendez-vous :' : 'Aucun rendez-vous à venir enregistré.');
  for (const event of nextEvents) lines.push(`- ${formatDate(event.date)}${event.startTime ? ` à ${event.startTime}` : ''} : ${event.title}`);
  lines.push(openTasks.length > 0 ? 'Tâches ouvertes :' : 'Aucune tâche ouverte enregistrée.');
  for (const task of openTasks) lines.push(`- [${task.priority === 'high' ? 'haute' : task.priority === 'medium' ? 'moyenne' : 'basse'}] ${task.title}${task.dueDate ? ` (échéance ${formatDate(task.dueDate)})` : ''}`);
  return lines.join('\n');
}

export function buildChatRequestMessages(messages: ChatMessage[]): AiRequestMessage[] {
  return messages.map((message) => ({ role: message.role, content: message.content }));
}

export function describeMode(mode: AiMode): string {
  return AI_MODES[mode].description;
}
