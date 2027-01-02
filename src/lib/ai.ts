// ---------------------------------------------------------------------------
// Client IA — point de terminaison compatible OpenAI (Ollama, backend personnel)
//
// Aucune clé API n'est saisie ni stockée dans le navigateur. Un backend
// personnel doit exposer une route compatible et conserver lui-même les secrets.
// ---------------------------------------------------------------------------

import {
  AI_MODES,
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
import { formatCurrency, formatDate, formatPercent } from './format';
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

export function systemPromptFor(mode: AiMode, assistantName: string, extraContext?: string): string {
  const base = `Tu es ${assistantName}, l'assistant personnel de l'utilisateur. Réponds toujours en français, de façon claire, structurée et concise. Utilise le Markdown quand il aide à la lecture. Ne prétends jamais avoir exécuté une action que tu n'as pas exécutée. Si une information manque, dis-le.`;
  const modeInstructions: Record<AiMode, string> = {
    general: 'Mode général : assistant polyvalent pour toutes vos questions.',
    personnel: "Mode personnel : aide à l'organisation (agenda, tâches, emails, priorités). Tu ne peux pas envoyer d'email ni modifier l'agenda : propose des actions à l'utilisateur.",
    finance: "Mode finance : analyse le patrimoine et les investissements à partir des données fournies ci-dessous. Tu n'as pas accès aux cours en temps réel. Distingue les faits issus des données des hypothèses. Ne recommande pas d'achat ou de vente ferme ; rappelle que ce n'est pas un conseil en investissement.",
    recherche: "Mode recherche : aide à structurer une recherche, comparer des sources et synthétiser. Si tu n'as pas accès au Web, dis-le et demande les documents ou informations nécessaires.",
  };
  const context = extraContext?.trim()
    ? `\n\nContexte local transmis avec ce message (il provient des données saisies dans l'application) :\n${extraContext.trim()}`
    : '';
  return `${base}\n${modeInstructions[mode]}${context}`;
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

export function buildFinanceContext(finance: FinanceData): string {
  const hasData =
    finance.holdings.length + finance.liabilities.length + finance.snapshots.length > 0;
  if (!hasData) return 'Aucune donnée financière saisie.';
  const summary = netWorthSummary(finance);
  const portfolio = portfolioStats(finance.holdings);
  const allocation = assetAllocation(finance);
  const lines: string[] = [];
  lines.push(`Date d'analyse : ${formatDate(new Date(), 'long')}. Devise : euro.`);
  lines.push(
    `Patrimoine net : ${formatCurrency(summary.netWorth)} (actifs bruts ${formatCurrency(summary.grossAssets)}, dettes ${formatCurrency(summary.liabilities)}).`,
  );
  lines.push(
    `Portefeuille d'investissement (tous actifs saisis) : valeur ${formatCurrency(summary.portfolioValue)}, capital investi ${formatCurrency(summary.portfolioInvested)}, plus-value latente ${formatCurrency(summary.portfolioValue - summary.portfolioInvested)}.`,
  );
  if (allocation.length > 0) {
    lines.push(`Répartition des actifs : ${allocation.map((slice) => `${slice.label} ${formatPercent(slice.share, { signed: false, decimals: 1 })} (${formatCurrency(slice.value)})`).join(' ; ')}.`);
  }
  if (finance.holdings.length > 0) {
    lines.push(`Positions (${finance.holdings.length}) :`);
    for (const holding of finance.holdings) lines.push(describeHolding(holding));
  } else {
    lines.push('Aucune position d’investissement saisie.');
  }
  if (finance.liabilities.length > 0) {
    lines.push('Dettes :');
    for (const liability of finance.liabilities) {
      lines.push(`- ${liability.name} : capital restant dû ${formatCurrency(liability.balance)}${liability.rate !== undefined ? `, taux ${liability.rate} %` : ''}${liability.monthlyPayment !== undefined ? `, mensualité ${formatCurrency(liability.monthlyPayment)}` : ''}`);
    }
  }
  const recentSnapshots = [...finance.snapshots].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  if (recentSnapshots.length > 0) {
    lines.push('Derniers relevés :');
    for (const snapshot of recentSnapshots) {
      lines.push(`- ${formatDate(snapshot.date)} : patrimoine net ${typeof snapshot.netWorth === 'number' ? formatCurrency(snapshot.netWorth) : 'non renseigné'}, portefeuille ${typeof snapshot.portfolioValue === 'number' ? formatCurrency(snapshot.portfolioValue) : 'non renseigné'}`);
    }
  }
  if (finance.demoMode) lines.push('Attention : les données affichées sont un jeu de démonstration fictif.');
  return lines.join('\n');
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
