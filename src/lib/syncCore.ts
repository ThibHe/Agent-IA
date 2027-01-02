// ---------------------------------------------------------------------------
// Synchronisation entre appareils : parties pures (testables sans DOM)
//
// - Contenu synchronisé : paramètres (sans PIN), finances manuelles (jamais
//   Finary ni démonstration), agenda, tâches, actualités, automatisations,
//   voitures et conversations.
// - Jamais synchronisé : jetons, PIN, démonstration, documents, données Finary.
// ---------------------------------------------------------------------------

import {
  ASSET_CATEGORIES,
  DEFAULT_ACCENT,
  DEFAULT_CUSTOM_ACCENT,
  DEFAULT_SETTINGS,
  DEFAULT_WIDGETS,
  LIABILITY_TYPE_META,
  TRANSACTION_TYPE_META,
  type AccentId,
  type AgendaEvent,
  type AiMode,
  type AssetCategory,
  type Automation,
  type CarCriteria,
  type ChatMessage,
  type Conversation,
  type FinanceData,
  type Goal,
  type GoalKind,
  type Holding,
  type Liability,
  type LiabilityType,
  type NewsItem,
  type NewsSource,
  type NewsState,
  type Settings,
  type Snapshot,
  type TaskItem,
  type Transaction,
  type TransactionType,
  type WidgetConfig,
} from '../types';
import { isValidISODate, toNumber, todayISO, uid } from './format';
import { DEFAULT_NEWS_SOURCES } from './rss';
import { asArray, isRecord } from './storage';
import { normalizeAiActions } from './aiActions';

export type SyncCategoryId = 'settings' | 'finance' | 'agenda' | 'tasks' | 'news' | 'automations' | 'cars';

export const SYNC_CATEGORIES: SyncCategoryId[] = ['settings', 'finance', 'agenda', 'tasks', 'news', 'automations', 'cars'];

export interface SyncSnapshot {
  settings: Settings;
  finance: FinanceData;
  events: AgendaEvent[];
  tasks: TaskItem[];
  news: NewsState;
  automations: Automation[];
  conversations: Conversation[];
  cars: CarCriteria | null;
}

export interface SyncApplied {
  settings?: Settings;
  finance?: FinanceData;
  events?: AgendaEvent[];
  tasks?: TaskItem[];
  news?: NewsState;
  automations?: Automation[];
  cars?: CarCriteria;
  conversations?: Conversation[];
  deletedConversationIds?: string[];
  removedConversationIds?: string[];
}

export interface SyncMeta {
  initialized: boolean;
  versions: Record<string, number>;
  hashes: Record<string, string>;
  lastSyncAt: string | null;
}

export const SYNC_META_KEY = 'jarvis.sync.meta.v1';
export const SYNC_RECOVERY_KEY = 'jarvis.sync.recovery.v1';

export const TOMBSTONE_PAYLOAD = { deleted: true };
export const DEFAULT_SYNC_CAR_CRITERIA: CarCriteria = {
  make: 'Dodge',
  model: 'Charger',
  trims: 'R/T, Scat Pack, SRT',
  yearMin: 2011,
  yearMax: 2023,
  maxMileage: 110000,
  maxPrice: 50000,
};

export function emptySyncMeta(): SyncMeta {
  return { initialized: false, versions: {}, hashes: {}, lastSyncAt: null };
}

export function normalizeSyncMeta(raw: unknown): SyncMeta {
  const r = isRecord(raw) ? raw : {};
  const versions: Record<string, number> = {};
  if (isRecord(r.versions)) {
    for (const [key, value] of Object.entries(r.versions)) {
      if (typeof value === 'number' && Number.isInteger(value) && value >= 0) versions[key] = value;
    }
  }
  const hashes: Record<string, string> = {};
  if (isRecord(r.hashes)) {
    for (const [key, value] of Object.entries(r.hashes)) {
      if (typeof value === 'string') hashes[key] = value;
    }
  }
  return {
    initialized: r.initialized === true,
    versions,
    hashes,
    lastSyncAt: typeof r.lastSyncAt === 'string' ? r.lastSyncAt : null,
  };
}

export function conversationDocId(conversationId: string): string {
  return `conv_${conversationId}`;
}

export function conversationIdFromDocId(docId: string): string | null {
  return docId.startsWith('conv_') ? docId.slice('conv_'.length) : null;
}

/** JSON stable (clés triées) pour comparer deux contenus sans dépendre de l'ordre des clés. */
export function stableStringify(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
}

/** Empreinte courte et déterministe d'un contenu. */
export function hashPayload(value: unknown): string {
  const text = stableStringify(value);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

// --- Paramètres -----------------------------------------------------------------

export interface SyncSettings {
  assistantName: string;
  tagline: string;
  accent: AccentId;
  customAccent: string;
  density: 'comfortable' | 'compact';
  reduceMotion: boolean;
  ai: {
    baseUrl: string;
    model: string;
    temperature: number;
    shareFinance: boolean;
    sharePersonal: boolean;
  };
  finary: { backendUrl: string };
  rssProxyUrl: string;
  notifications: { browserEnabled: boolean };
  dashboard: { widgets: WidgetConfig[] };
}

/** Paramètres à envoyer : jamais le PIN ni les jetons, ni l'état technique de l'IA. */
export function sanitizeSettingsForSync(settings: Settings): SyncSettings {
  const widgets: WidgetConfig[] = DEFAULT_WIDGETS.map((defaultWidget) => {
    const match = settings.dashboard.widgets.find((widget) => widget.id === defaultWidget.id);
    return {
      id: defaultWidget.id,
      visible: match ? match.visible !== false : defaultWidget.visible,
      size: match?.size === 'wide' ? 'wide' : 'normal',
    };
  });
  return {
    assistantName: settings.assistantName,
    tagline: settings.tagline,
    accent: settings.accent === 'custom' ? 'custom' : 'cramoisi',
    customAccent: /^#[0-9a-fA-F]{6}$/.test(settings.customAccent) ? settings.customAccent : DEFAULT_CUSTOM_ACCENT,
    density: settings.density === 'compact' ? 'compact' : 'comfortable',
    reduceMotion: settings.reduceMotion === true,
    ai: {
      baseUrl: settings.ai.baseUrl,
      model: settings.ai.model,
      temperature: Math.min(2, Math.max(0, settings.ai.temperature)),
      shareFinance: settings.ai.shareFinance !== false,
      sharePersonal: settings.ai.sharePersonal !== false,
    },
    finary: { backendUrl: settings.finary.backendUrl },
    rssProxyUrl: settings.rssProxyUrl,
    notifications: { browserEnabled: settings.notifications.browserEnabled === true },
    dashboard: { widgets },
  };
}

/** Applique des paramètres reçus en conservant le PIN local (jamais synchronisé). */
export function mergeSyncedSettings(local: Settings, raw: unknown): Settings {
  const r = isRecord(raw) ? raw : {};
  const aiRaw = isRecord(r.ai) ? r.ai : {};
  const finaryRaw = isRecord(r.finary) ? r.finary : {};
  const notificationsRaw = isRecord(r.notifications) ? r.notifications : {};
  const dashboardRaw = isRecord(r.dashboard) ? r.dashboard : {};
  const storedWidgets = asArray<unknown>(dashboardRaw.widgets).filter(isRecord);
  const widgets: WidgetConfig[] = DEFAULT_WIDGETS.map((defaultWidget) => {
    const match = storedWidgets.find((widget) => widget.id === defaultWidget.id);
    if (!match) return { ...defaultWidget };
    return { id: defaultWidget.id, visible: match.visible !== false, size: match.size === 'wide' ? 'wide' : 'normal' };
  });
  const accent: AccentId = r.accent === 'cramoisi' || r.accent === 'custom' ? r.accent : DEFAULT_ACCENT;
  const customAccent = typeof r.customAccent === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.customAccent) ? r.customAccent : DEFAULT_CUSTOM_ACCENT;
  const baseUrl = typeof aiRaw.baseUrl === 'string' ? aiRaw.baseUrl : local.ai.baseUrl;
  const model = typeof aiRaw.model === 'string' ? aiRaw.model : local.ai.model;
  const temperature = Math.min(2, Math.max(0, toNumber(aiRaw.temperature, local.ai.temperature)));
  const configChanged = baseUrl !== local.ai.baseUrl || model !== local.ai.model || temperature !== local.ai.temperature;
  const status = !baseUrl.trim() || !model.trim() ? 'not_configured' : configChanged ? 'unverified' : local.ai.status;
  return {
    ...local,
    assistantName: typeof r.assistantName === 'string' && r.assistantName.trim() ? r.assistantName.trim().slice(0, 40) : DEFAULT_SETTINGS.assistantName,
    tagline: typeof r.tagline === 'string' && r.tagline.trim() ? r.tagline.trim().slice(0, 120) : DEFAULT_SETTINGS.tagline,
    accent,
    customAccent,
    density: r.density === 'compact' ? 'compact' : 'comfortable',
    reduceMotion: r.reduceMotion === true,
    ai: {
      baseUrl,
      model,
      temperature,
      status,
      lastCheckedAt: configChanged ? null : local.ai.lastCheckedAt,
      error: configChanged ? null : local.ai.error,
      shareFinance: aiRaw.shareFinance !== false,
      sharePersonal: aiRaw.sharePersonal !== false,
    },
    finary: { backendUrl: typeof finaryRaw.backendUrl === 'string' ? finaryRaw.backendUrl : local.finary.backendUrl },
    security: local.security,
    rssProxyUrl: typeof r.rssProxyUrl === 'string' ? r.rssProxyUrl : '',
    notifications: { browserEnabled: notificationsRaw.browserEnabled === true },
    dashboard: { widgets },
  };
}

// --- Finances manuelles ---------------------------------------------------------

/** Renvoie les finances à synchroniser, ou null si démonstration / Finary (jamais synchronisés). */
export function financeForSync(finance: FinanceData): FinanceData | null {
  if (finance.demoMode || finance.sourceLabel === 'Finary') return null;
  return {
    holdings: finance.holdings,
    liabilities: finance.liabilities,
    transactions: finance.transactions,
    snapshots: finance.snapshots,
    goals: finance.goals,
    demoMode: false,
    sourceLabel: finance.sourceLabel,
  };
}

export function normalizeSyncedFinance(raw: unknown): FinanceData | null {
  if (!isRecord(raw)) return null;
  if (raw.demoMode === true || raw.sourceLabel === 'Finary') return null;
  const holdings: Holding[] = asArray<unknown>(raw.holdings)
    .filter(isRecord)
    .filter((item) => typeof item.id === 'string' && typeof item.name === 'string')
    .map((item) => ({
      id: item.id as string,
      name: item.name as string,
      symbol: typeof item.symbol === 'string' ? item.symbol : '',
      category: ASSET_CATEGORIES.includes(item.category as AssetCategory) ? (item.category as AssetCategory) : 'autres',
      quantity: toNumber(item.quantity),
      avgPrice: toNumber(item.avgPrice),
      currentPrice: toNumber(item.currentPrice),
      currency: 'EUR' as const,
      purchaseDate: isValidISODate(item.purchaseDate) ? item.purchaseDate : undefined,
      buyPrice: item.buyPrice !== undefined && item.buyPrice !== null ? toNumber(item.buyPrice) : undefined,
      sellPrice: item.sellPrice !== undefined && item.sellPrice !== null ? toNumber(item.sellPrice) : undefined,
      annualIncome: item.annualIncome !== undefined && item.annualIncome !== null ? Math.max(0, toNumber(item.annualIncome)) : undefined,
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
    }));
  const liabilities: Liability[] = asArray<unknown>(raw.liabilities)
    .filter(isRecord)
    .filter((item) => typeof item.id === 'string' && typeof item.name === 'string')
    .map((item) => {
      const liability: Liability = {
        id: item.id as string,
        name: item.name as string,
        type: typeof item.type === 'string' && item.type in LIABILITY_TYPE_META ? (item.type as LiabilityType) : 'autre',
        balance: Math.max(0, toNumber(item.balance)),
      };
      if (item.monthlyPayment !== undefined) liability.monthlyPayment = Math.max(0, toNumber(item.monthlyPayment));
      if (item.rate !== undefined) liability.rate = Math.max(0, toNumber(item.rate));
      return liability;
    });
  const transactions: Transaction[] = asArray<unknown>(raw.transactions)
    .filter(isRecord)
    .filter((item) => typeof item.id === 'string' && typeof item.label === 'string')
    .map((item) => ({
      id: item.id as string,
      date: isValidISODate(item.date) ? item.date : todayISO(),
      label: item.label as string,
      type: typeof item.type === 'string' && item.type in TRANSACTION_TYPE_META ? (item.type as TransactionType) : 'other',
      amount: Math.abs(toNumber(item.amount)),
      holdingId: typeof item.holdingId === 'string' ? item.holdingId : null,
      quantity: item.quantity !== undefined ? toNumber(item.quantity) : undefined,
      unitPrice: item.unitPrice !== undefined ? toNumber(item.unitPrice) : undefined,
      note: typeof item.note === 'string' ? item.note : undefined,
    }));
  const snapshots: Snapshot[] = asArray<unknown>(raw.snapshots)
    .filter(isRecord)
    .filter((item) => isValidISODate(item.date))
    .map((item) => {
      const source = item.source === 'capture' || item.source === 'manual' || item.source === 'import' ? item.source : 'manual';
      return {
        id: typeof item.id === 'string' ? item.id : uid('snap'),
        date: item.date as string,
        netWorth: item.netWorth === null || item.netWorth === undefined ? null : toNumber(item.netWorth),
        portfolioValue: item.portfolioValue === null || item.portfolioValue === undefined ? null : toNumber(item.portfolioValue),
        invested: item.invested === null || item.invested === undefined ? null : toNumber(item.invested),
        note: typeof item.note === 'string' ? item.note : undefined,
        source,
      };
    });
  const goals: Goal[] = asArray<unknown>(raw.goals)
    .filter(isRecord)
    .filter((item) => typeof item.id === 'string' && typeof item.name === 'string')
    .map((item) => {
      const kind: GoalKind = item.kind === 'safety_net' || item.kind === 'life_project' ? item.kind : 'autre';
      const nullableNumber = (value: unknown): number | null => (value === null || value === undefined ? null : toNumber(value));
      return {
        id: item.id as string,
        name: item.name as string,
        kind,
        currency: typeof item.currency === 'string' && item.currency ? item.currency : 'EUR',
        currentAmount: nullableNumber(item.currentAmount),
        targetAmount: nullableNumber(item.targetAmount),
        status: typeof item.status === 'string' ? item.status : null,
        targetDate: typeof item.targetDate === 'string' ? item.targetDate : null,
        monthlyContribution: nullableNumber(item.monthlyContribution),
        monthlyExpenses: nullableNumber(item.monthlyExpenses),
        targetCoverageMonths: nullableNumber(item.targetCoverageMonths),
        currentCoverageMonths: nullableNumber(item.currentCoverageMonths),
        requiredAnnualReturn: nullableNumber(item.requiredAnnualReturn),
        expectedAnnualReturn: nullableNumber(item.expectedAnnualReturn),
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : undefined,
      };
    });
  return {
    holdings,
    liabilities,
    transactions,
    snapshots,
    goals,
    demoMode: false,
    sourceLabel: typeof raw.sourceLabel === 'string' ? raw.sourceLabel : undefined,
  };
}

// --- Agenda et tâches -----------------------------------------------------------

export function normalizeSyncedEvents(raw: unknown): AgendaEvent[] {
  return asArray<unknown>(raw)
    .filter(isRecord)
    .filter((event) => typeof event.id === 'string' && typeof event.title === 'string' && isValidISODate(event.date))
    .map((event) => ({
      id: event.id as string,
      title: event.title as string,
      date: event.date as string,
      startTime: typeof event.startTime === 'string' ? event.startTime : undefined,
      endTime: typeof event.endTime === 'string' ? event.endTime : undefined,
      location: typeof event.location === 'string' ? event.location : undefined,
      description: typeof event.description === 'string' ? event.description : undefined,
      reminderMinutes: event.reminderMinutes === null || event.reminderMinutes === undefined ? null : Math.max(0, toNumber(event.reminderMinutes)),
    }));
}

export function normalizeSyncedTasks(raw: unknown): TaskItem[] {
  return asArray<unknown>(raw)
    .filter(isRecord)
    .filter((task) => typeof task.id === 'string' && typeof task.title === 'string')
    .map((task): TaskItem => ({
      id: task.id as string,
      title: task.title as string,
      dueDate: isValidISODate(task.dueDate) ? task.dueDate : undefined,
      priority: task.priority === 'high' || task.priority === 'low' ? (task.priority as 'high' | 'low') : 'medium',
      done: task.done === true,
      notes: typeof task.notes === 'string' ? task.notes : undefined,
    }));
}

// --- Actualités ----------------------------------------------------------------

export function normalizeSyncedNews(raw: unknown): NewsState {
  const r = isRecord(raw) ? raw : {};
  const sources: NewsSource[] = asArray<unknown>(r.sources)
    .filter(isRecord)
    .filter((source) => typeof source.id === 'string' && typeof source.name === 'string' && typeof source.url === 'string')
    .map((source) => ({
      id: source.id as string,
      name: source.name as string,
      url: source.url as string,
      category: typeof source.category === 'string' && source.category.trim() ? source.category : 'Général',
      enabled: source.enabled !== false,
    }));
  const items: NewsItem[] = asArray<unknown>(r.items)
    .filter(isRecord)
    .filter((item) => typeof item.id === 'string' && typeof item.title === 'string' && typeof item.url === 'string')
    .map((item) => ({
      id: item.id as string,
      title: item.title as string,
      url: item.url as string,
      sourceId: typeof item.sourceId === 'string' ? item.sourceId : '',
      sourceName: typeof item.sourceName === 'string' ? item.sourceName : 'Source',
      category: typeof item.category === 'string' ? item.category : 'Général',
      publishedAt: typeof item.publishedAt === 'string' ? item.publishedAt : null,
      summary: typeof item.summary === 'string' ? item.summary : '',
    }));
  return {
    sources: Array.isArray(r.sources) ? sources : DEFAULT_NEWS_SOURCES.map((source) => ({ ...source })),
    items,
    favorites: asArray<unknown>(r.favorites).filter((id): id is string => typeof id === 'string'),
    lastFetchedAt: typeof r.lastFetchedAt === 'string' ? r.lastFetchedAt : null,
    errors: {},
  };
}

export function newsForSync(news: NewsState): NewsState {
  return normalizeSyncedNews({
    sources: news.sources,
    items: news.items,
    favorites: news.favorites,
    lastFetchedAt: news.lastFetchedAt,
    errors: {},
  });
}

// --- Automatisations -----------------------------------------------------------

export function normalizeSyncedAutomations(raw: unknown): Automation[] {
  return asArray<unknown>(raw)
    .filter(isRecord)
    .filter((automation) => typeof automation.id === 'string' && typeof automation.name === 'string' && typeof automation.webhookUrl === 'string')
    .map((automation) => ({
      id: automation.id as string,
      name: automation.name as string,
      description: typeof automation.description === 'string' ? automation.description : '',
      webhookUrl: automation.webhookUrl as string,
      lastRunAt: typeof automation.lastRunAt === 'string' ? automation.lastRunAt : null,
      lastStatus: automation.lastStatus === 'success' || automation.lastStatus === 'error' ? automation.lastStatus : null,
      history: asArray<unknown>(automation.history)
        .filter(isRecord)
        .filter((run) => typeof run.id === 'string' && typeof run.at === 'string')
        .map((run) => ({
          id: run.id as string,
          at: run.at as string,
          status: run.status === 'success' ? ('success' as const) : ('error' as const),
          durationMs: toNumber(run.durationMs),
          message: typeof run.message === 'string' ? run.message : undefined,
        })),
    }));
}

// --- Voitures ------------------------------------------------------------------

export function normalizeSyncedCars(raw: unknown): CarCriteria | null {
  if (!isRecord(raw)) return null;
  const text = (value: unknown, fallback: string) => (typeof value === 'string' && value.trim() ? value.trim() : fallback);
  const number = (value: unknown, fallback: number) => {
    const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.replace(/\s/g, '').replace(',', '.')) : NaN;
    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : fallback;
  };
  return {
    make: text(raw.make, DEFAULT_SYNC_CAR_CRITERIA.make),
    model: text(raw.model, DEFAULT_SYNC_CAR_CRITERIA.model),
    trims: typeof raw.trims === 'string' ? raw.trims : DEFAULT_SYNC_CAR_CRITERIA.trims,
    yearMin: number(raw.yearMin, DEFAULT_SYNC_CAR_CRITERIA.yearMin),
    yearMax: number(raw.yearMax, DEFAULT_SYNC_CAR_CRITERIA.yearMax),
    maxMileage: number(raw.maxMileage, DEFAULT_SYNC_CAR_CRITERIA.maxMileage),
    maxPrice: number(raw.maxPrice, DEFAULT_SYNC_CAR_CRITERIA.maxPrice),
  };
}

// --- Conversations --------------------------------------------------------------

export function normalizeSyncedConversation(raw: unknown): Conversation | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !Array.isArray(raw.messages)) return null;
  const messages: ChatMessage[] = asArray<unknown>(raw.messages)
    .filter(isRecord)
    .filter((message) => typeof message.id === 'string' && typeof message.content === 'string' && (message.role === 'user' || message.role === 'assistant'))
    .map((message) => ({
      id: message.id as string,
      role: message.role as 'user' | 'assistant',
      content: message.content as string,
      createdAt: typeof message.createdAt === 'string' ? message.createdAt : new Date().toISOString(),
      mode: 'general' as AiMode,
      error: message.error === true,
      actions: normalizeAiActions(message.actions),
    }));
  return {
    id: raw.id,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : 'Nouvelle conversation',
    mode: 'general',
    messages,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
  };
}

// --- Contenus par catégorie -----------------------------------------------------

/** Contenus canoniques à synchroniser. `undefined` = catégorie non synchronisable sur cet appareil (Finary, démo, voitures absentes). */
export function buildCategoryPayloads(snapshot: SyncSnapshot): Record<SyncCategoryId, unknown | undefined> {
  const finance = financeForSync(snapshot.finance);
  return {
    settings: sanitizeSettingsForSync(snapshot.settings),
    finance: finance ?? undefined,
    agenda: normalizeSyncedEvents(snapshot.events),
    tasks: normalizeSyncedTasks(snapshot.tasks),
    news: newsForSync(snapshot.news),
    automations: normalizeSyncedAutomations(snapshot.automations),
    cars: normalizeSyncedCars(snapshot.cars ?? DEFAULT_SYNC_CAR_CRITERIA) ?? DEFAULT_SYNC_CAR_CRITERIA,
  };
}

/** Vrai si le contenu d'une catégorie est vide / par défaut (aucune donnée propre à l'appareil). */
export function isBlankCategoryPayload(id: SyncCategoryId, payload: unknown): boolean {
  if (id === 'settings') return stableStringify(payload) === stableStringify(sanitizeSettingsForSync(DEFAULT_SETTINGS));
  if (id === 'finance') {
    const f = normalizeSyncedFinance(payload);
    return !f || (f.holdings.length === 0 && f.liabilities.length === 0 && f.transactions.length === 0 && f.snapshots.length === 0 && f.goals.length === 0);
  }
  if (id === 'agenda') return normalizeSyncedEvents(payload).length === 0;
  if (id === 'tasks') return normalizeSyncedTasks(payload).length === 0;
  if (id === 'news') {
    const news = newsForSync(normalizeSyncedNews(payload));
    const defaults = DEFAULT_NEWS_SOURCES.map((source) => ({ ...source }));
    return news.items.length === 0 && news.favorites.length === 0 && stableStringify(news.sources) === stableStringify(defaults);
  }
  if (id === 'automations') return normalizeSyncedAutomations(payload).length === 0;
  if (id === 'cars') return stableStringify(normalizeSyncedCars(payload)) === stableStringify(DEFAULT_SYNC_CAR_CRITERIA);
  return false;
}

// --- Détection d'appareil vierge et première synchro --------------------------

export function isBlankLocalSnapshot(snapshot: SyncSnapshot): boolean {
  const settings = sanitizeSettingsForSync(snapshot.settings);
  const defaultSettings = sanitizeSettingsForSync(DEFAULT_SETTINGS);
  const defaultUrl = DEFAULT_SETTINGS.ai.baseUrl;
  const settingsDefault =
    settings.assistantName === defaultSettings.assistantName &&
    settings.tagline === defaultSettings.tagline &&
    settings.accent === defaultSettings.accent &&
    settings.customAccent === defaultSettings.customAccent &&
    settings.density === defaultSettings.density &&
    settings.reduceMotion === defaultSettings.reduceMotion &&
    (settings.ai.baseUrl === defaultUrl || settings.ai.baseUrl === '') &&
    settings.ai.model === '' &&
    settings.ai.temperature === defaultSettings.ai.temperature &&
    settings.ai.shareFinance === defaultSettings.ai.shareFinance &&
    settings.ai.sharePersonal === defaultSettings.ai.sharePersonal &&
    (settings.finary.backendUrl === DEFAULT_SETTINGS.finary.backendUrl || settings.finary.backendUrl === '') &&
    settings.rssProxyUrl === '' &&
    settings.notifications.browserEnabled === false &&
    stableStringify(settings.dashboard.widgets) === stableStringify(defaultSettings.dashboard.widgets);

  const financeBlank =
    snapshot.finance.demoMode ||
    snapshot.finance.sourceLabel === 'Finary' ||
    (snapshot.finance.holdings.length === 0 &&
      snapshot.finance.liabilities.length === 0 &&
      snapshot.finance.transactions.length === 0 &&
      snapshot.finance.snapshots.length === 0 &&
      snapshot.finance.goals.length === 0);

  const news = newsForSync(snapshot.news);
  const defaultSources = DEFAULT_NEWS_SOURCES.map((source) => ({ ...source }));
  const newsBlank =
    news.items.length === 0 &&
    news.favorites.length === 0 &&
    stableStringify(news.sources) === stableStringify(defaultSources);

  const carsBlank = snapshot.cars === null || stableStringify(normalizeSyncedCars(snapshot.cars)) === stableStringify(DEFAULT_SYNC_CAR_CRITERIA);

  return (
    settingsDefault &&
    financeBlank &&
    snapshot.events.length === 0 &&
    snapshot.tasks.length === 0 &&
    snapshot.automations.length === 0 &&
    snapshot.conversations.length === 0 &&
    newsBlank &&
    carsBlank
  );
}

export type InitialSyncDecision = 'none' | 'upload' | 'download' | 'conflict';

/** Première synchro : serveur vide → envoyer ; appareil vierge → télécharger ; sinon demander. */
export function decideInitialSync(input: { localBlank: boolean; serverEmpty: boolean }): InitialSyncDecision {
  if (input.serverEmpty) return input.localBlank ? 'none' : 'upload';
  return input.localBlank ? 'download' : 'conflict';
}

/** Identifiants des conversations supprimées localement depuis la dernière synchro (à propager). */
export function detectDeletedConversationIds(meta: SyncMeta, localConversations: Conversation[]): string[] {
  const localIds = new Set(localConversations.map((conversation) => conversation.id));
  const deleted: string[] = [];
  for (const docId of Object.keys(meta.versions)) {
    const id = conversationIdFromDocId(docId);
    if (!id) continue;
    if (localIds.has(id)) continue;
    // Déjà supprimée et propagée : l'empreinte correspond au marqueur de suppression.
    if (meta.hashes[docId] === hashPayload(TOMBSTONE_PAYLOAD)) continue;
    deleted.push(id);
  }
  return deleted;
}
