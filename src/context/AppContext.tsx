import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import {
  ACCENTS,
  AI_MODES,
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
  type AiSettings,
  type AiStatus,
  type AssetCategory,
  type Automation,
  type BackupPayload,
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
  type ToastItem,
  type Transaction,
  type TransactionType,
  type WidgetConfig,
} from '../types';
import { createDemoFinance } from '../lib/demo';
import { fetchFinaryStatus, normalizeBackendUrl, syncFinary } from '../lib/finary';
import { testAiConnection } from '../lib/ai';
import {
  canSyncWithBackend,
  hasRecoveryEntries,
  loadRecovery,
  loadSyncMeta,
  prepareLocalReset,
  removeRecoveryEntry,
  restoreRecoveryToApplied,
  runSync,
  type SyncMode,
} from '../lib/sync';
import { triggerBackupDownload } from '../lib/syncBackup';
import {
  normalizeSyncedCars,
  type DestructiveSyncPlan,
  type InitialConflictInfo,
  type SyncApplied,
  type SyncSnapshot,
} from '../lib/syncCore';
import { consumeExpiredSessionFlag, getBackendToken, hasSession, onSessionChange } from '../lib/backendAuth';
import {
  IDLE_FINARY_AUTO_SYNC,
  resolveAutoAiConfig,
  shouldReplaceFinance,
  type FinaryAutoSyncState,
} from '../lib/autoSetup';
import { parseISODate, formatTime, isValidISODate, toNumber, todayISO, uid } from '../lib/format';
import { clearDocuments } from '../lib/db';
import { DEFAULT_NEWS_SOURCES } from '../lib/rss';
import { normalizeAiActions } from '../lib/aiActions';
import {
  STORAGE_KEYS,
  asArray,
  isRecord,
  readJSON,
  removeKey,
  writeJSON,
} from '../lib/storage';

// ---------------------------------------------------------------------------
// État vide
// ---------------------------------------------------------------------------

export const EMPTY_FINANCE: FinanceData = {
  holdings: [],
  liabilities: [],
  transactions: [],
  snapshots: [],
  goals: [],
  demoMode: false,
};

const UNLOCK_KEY = 'jarvis.unlocked.v1';

function readUnlocked(): boolean {
  try {
    return window.sessionStorage.getItem(UNLOCK_KEY) === '1';
  } catch {
    return false;
  }
}

function writeUnlocked(value: boolean): void {
  try {
    if (value) window.sessionStorage.setItem(UNLOCK_KEY, '1');
    else window.sessionStorage.removeItem(UNLOCK_KEY);
  } catch {
    // sessionStorage indisponible : le déverrouillage vaut pour la page affichée.
  }
}

function hexToRgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function mixRgb(base: [number, number, number], target: [number, number, number], weight: number): string {
  const mixed = base.map((channel, index) => Math.round(channel + (target[index] - channel) * weight));
  return `${mixed[0]} ${mixed[1]} ${mixed[2]}`;
}

function accentPalette(settings: Pick<Settings, 'accent' | 'customAccent'>): { accent: string; bright: string; dark: string } {
  if (settings.accent === 'custom') {
    const hex = /^#[0-9a-fA-F]{6}$/.test(settings.customAccent) ? settings.customAccent : DEFAULT_CUSTOM_ACCENT;
    const rgb = hexToRgb(hex);
    return {
      accent: `${rgb[0]} ${rgb[1]} ${rgb[2]}`,
      bright: mixRgb(rgb, [255, 255, 255], 0.22),
      dark: mixRgb(rgb, [0, 0, 0], 0.35),
    };
  }
  return ACCENTS.cramoisi;
}

async function hashPin(pin: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function randomSalt(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

const EMPTY_AGENDA = { events: [] as AgendaEvent[], tasks: [] as TaskItem[] };

function emptyNews(): NewsState {
  return {
    sources: DEFAULT_NEWS_SOURCES.map((source) => ({ ...source })),
    items: [],
    favorites: [],
    lastFetchedAt: null,
    errors: {},
  };
}

interface ChatState {
  conversations: Conversation[];
  activeConversationId: string | null;
}

const EMPTY_CHAT: ChatState = { conversations: [], activeConversationId: null };

// ---------------------------------------------------------------------------
// Chargement et normalisation des données persistées
// ---------------------------------------------------------------------------

function mergeSettings(raw: unknown): Settings {
  const r = isRecord(raw) ? raw : {};
  const aiRaw = isRecord(r.ai) ? r.ai : {};
  const finaryRaw = isRecord(r.finary) ? r.finary : {};
  const securityRaw = isRecord(r.security) ? r.security : {};
  const notificationsRaw = isRecord(r.notifications) ? r.notifications : {};
  const dashboardRaw = isRecord(r.dashboard) ? r.dashboard : {};

  const storedWidgets = asArray<unknown>(dashboardRaw.widgets).filter(isRecord);
  const widgets: WidgetConfig[] = DEFAULT_WIDGETS.map((defaultWidget) => {
    const match = storedWidgets.find((widget) => widget.id === defaultWidget.id);
    if (!match) return { ...defaultWidget };
    return {
      id: defaultWidget.id,
      visible: match.visible !== false,
      size: match.size === 'wide' ? 'wide' : 'normal',
    };
  });

  const accent: AccentId = r.accent === 'cramoisi' || r.accent === 'custom' ? r.accent : DEFAULT_ACCENT;
  const customAccent = typeof r.customAccent === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.customAccent) ? r.customAccent : DEFAULT_CUSTOM_ACCENT;
  const baseUrl = typeof aiRaw.baseUrl === 'string' ? aiRaw.baseUrl : DEFAULT_SETTINGS.ai.baseUrl;
  const model = typeof aiRaw.model === 'string' ? aiRaw.model : '';
  const allowedStatuses: AiStatus[] = ['not_configured', 'unverified', 'connected', 'error'];
  let status: AiStatus = allowedStatuses.includes(aiRaw.status as AiStatus) ? (aiRaw.status as AiStatus) : 'unverified';
  if (!baseUrl.trim() || !model.trim()) status = 'not_configured';

  return {
    assistantName: typeof r.assistantName === 'string' && r.assistantName.trim() ? r.assistantName.trim().slice(0, 40) : DEFAULT_SETTINGS.assistantName,
    tagline: typeof r.tagline === 'string' && r.tagline.trim() ? r.tagline.trim().slice(0, 120) : DEFAULT_SETTINGS.tagline,
    accent,
    customAccent,
    density: r.density === 'compact' ? 'compact' : 'comfortable',
    reduceMotion: r.reduceMotion === true,
    ai: {
      baseUrl,
      model,
      temperature: Math.min(2, Math.max(0, toNumber(aiRaw.temperature, 0.4))),
      status,
      lastCheckedAt: typeof aiRaw.lastCheckedAt === 'string' ? aiRaw.lastCheckedAt : null,
      error: typeof aiRaw.error === 'string' ? aiRaw.error : null,
      shareFinance: aiRaw.shareFinance !== false,
      sharePersonal: aiRaw.sharePersonal !== false,
    },
    finary: {
      backendUrl: typeof finaryRaw.backendUrl === 'string' ? finaryRaw.backendUrl : DEFAULT_SETTINGS.finary.backendUrl,
    },
    security: {
      pinHash: securityRaw.pinHash === null || securityRaw.pinHash === undefined ? null : typeof securityRaw.pinHash === 'string' && securityRaw.pinHash ? securityRaw.pinHash : null,
      pinSalt: securityRaw.pinSalt === null || securityRaw.pinSalt === undefined ? null : typeof securityRaw.pinSalt === 'string' && securityRaw.pinSalt ? securityRaw.pinSalt : null,
    },
    rssProxyUrl: typeof r.rssProxyUrl === 'string' ? r.rssProxyUrl : '',
    notifications: {
      browserEnabled: notificationsRaw.browserEnabled === true,
    },
    dashboard: { widgets },
  };
}

function normalizeFinance(raw: unknown): FinanceData {
  const r = isRecord(raw) ? raw : {};
  const holdings: Holding[] = asArray<unknown>(r.holdings)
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

  const liabilities: Liability[] = asArray<unknown>(r.liabilities)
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

  const transactions: Transaction[] = asArray<unknown>(r.transactions)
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

  const snapshots: Snapshot[] = asArray<unknown>(r.snapshots)
    .filter(isRecord)
    .filter((item) => isValidISODate(item.date))
    .map((item) => {
      const source = item.source === 'capture' || item.source === 'manual' || item.source === 'import' || item.source === 'demo' ? item.source : 'manual';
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

  const goals: Goal[] = asArray<unknown>(r.goals)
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
    demoMode: r.demoMode === true,
    sourceLabel: typeof r.sourceLabel === 'string' ? r.sourceLabel : undefined,
  };
}

function loadSettings(): Settings {
  return mergeSettings(readJSON<unknown>(STORAGE_KEYS.settings));
}

function loadFinance(): FinanceData {
  const raw = readJSON<unknown>(STORAGE_KEYS.finance);
  return raw ? normalizeFinance(raw) : EMPTY_FINANCE;
}

function loadAgenda(): typeof EMPTY_AGENDA {
  const raw = readJSON<unknown>(STORAGE_KEYS.agenda);
  if (!isRecord(raw)) return { events: [], tasks: [] };
  const events = asArray<unknown>(raw.events)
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
  const tasks = asArray<unknown>(raw.tasks)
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
  return { events, tasks };
}

function loadChat(): ChatState {
  const raw = readJSON<unknown>(STORAGE_KEYS.chat);
  if (!isRecord(raw)) return EMPTY_CHAT;
  const conversations: Conversation[] = asArray<unknown>(raw.conversations)
    .filter(isRecord)
    .filter((conversation) => typeof conversation.id === 'string' && Array.isArray(conversation.messages))
    .map((conversation) => {
      const messages: ChatMessage[] = asArray<unknown>(conversation.messages)
        .filter(isRecord)
        .filter((message) => typeof message.id === 'string' && typeof message.content === 'string' && (message.role === 'user' || message.role === 'assistant'))
        .map((message) => ({
          id: message.id as string,
          role: message.role as 'user' | 'assistant',
          content: message.content as string,
          createdAt: typeof message.createdAt === 'string' ? message.createdAt : new Date().toISOString(),
          mode: typeof message.mode === 'string' && message.mode in AI_MODES ? (message.mode as AiMode) : 'general',
          error: message.error === true,
          actions: normalizeAiActions(message.actions),
        }));
      const mode = typeof conversation.mode === 'string' && conversation.mode in AI_MODES ? (conversation.mode as AiMode) : 'general';
      return {
        id: conversation.id as string,
        title: typeof conversation.title === 'string' && conversation.title.trim() ? conversation.title : 'Nouvelle conversation',
        mode,
        messages,
        createdAt: typeof conversation.createdAt === 'string' ? conversation.createdAt : new Date().toISOString(),
        updatedAt: typeof conversation.updatedAt === 'string' ? conversation.updatedAt : new Date().toISOString(),
      };
    });
  const requestedActive = typeof raw.activeConversationId === 'string' ? raw.activeConversationId : null;
  const activeConversationId = requestedActive && conversations.some((conversation) => conversation.id === requestedActive) ? requestedActive : conversations[0]?.id ?? null;
  return { conversations, activeConversationId };
}

function loadNews(): NewsState {
  const raw = readJSON<unknown>(STORAGE_KEYS.news);
  if (!isRecord(raw)) return emptyNews();
  const sources: NewsSource[] = asArray<unknown>(raw.sources)
    .filter(isRecord)
    .filter((source) => typeof source.id === 'string' && typeof source.name === 'string' && typeof source.url === 'string')
    .map((source) => ({
      id: source.id as string,
      name: source.name as string,
      url: source.url as string,
      category: typeof source.category === 'string' && source.category.trim() ? source.category : 'Général',
      enabled: source.enabled !== false,
    }));
  const items: NewsItem[] = asArray<unknown>(raw.items)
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
    sources: Array.isArray(raw.sources) ? sources : DEFAULT_NEWS_SOURCES.map((source) => ({ ...source })),
    items,
    favorites: asArray<unknown>(raw.favorites).filter((id): id is string => typeof id === 'string'),
    lastFetchedAt: typeof raw.lastFetchedAt === 'string' ? raw.lastFetchedAt : null,
    errors: isRecord(raw.errors)
      ? Object.fromEntries(Object.entries(raw.errors).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
      : {},
  };
}

function loadAutomations(): Automation[] {
  const raw = readJSON<unknown>(STORAGE_KEYS.automations);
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

function usePersistentState<T>(key: string, initializer: () => T): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState<T>(initializer);
  useEffect(() => {
    writeJSON(key, state);
  }, [key, state]);
  return [state, setState];
}

// ---------------------------------------------------------------------------
// Contexte
// ---------------------------------------------------------------------------

export interface SyncState {
  status: 'idle' | 'syncing' | 'synced' | 'offline' | 'error' | 'conflict' | 'confirm' | 'unauthenticated';
  lastSyncAt: string | null;
  error: string | null;
  message: string | null;
  hasRecovery: boolean;
  /** Détail du conflit de première synchro (choix en attente). */
  conflict: InitialConflictInfo | null;
  /** Détail de la confirmation demandée avant une suppression massive. */
  destructive: DestructiveSyncPlan | null;
}

interface AppContextValue {
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  updateAi: (patch: Partial<AiSettings>) => void;

  /** Mode présentation : lecture seule, aucune modification des données n'est possible. */
  presentation: boolean;
  hasPin: boolean;
  enablePresentation: () => void;
  exitPresentation: (pin: string) => Promise<boolean>;
  setSecurityPin: (pin: string | null) => Promise<void>;

  finance: FinanceData;
  setFinance: Dispatch<SetStateAction<FinanceData>>;
  addTransaction: (transaction: Omit<Transaction, 'id'>) => void;
  removeTransaction: (id: string) => void;
  loadDemoFinance: () => void;
  clearFinance: () => void;

  events: AgendaEvent[];
  setEvents: Dispatch<SetStateAction<AgendaEvent[]>>;
  tasks: TaskItem[];
  setTasks: Dispatch<SetStateAction<TaskItem[]>>;

  news: NewsState;
  setNews: Dispatch<SetStateAction<NewsState>>;

  automations: Automation[];
  setAutomations: Dispatch<SetStateAction<Automation[]>>;

  conversations: Conversation[];
  activeConversationId: string | null;
  setActiveConversationId: (id: string | null) => void;
  createConversation: (mode?: AiMode) => string;
  deleteConversation: (id: string) => void;
  renameConversation: (id: string, title: string) => void;
  setConversationMode: (id: string, mode: AiMode) => void;
  addMessage: (conversationId: string, message: ChatMessage) => void;
  updateMessage: (conversationId: string, messageId: string, patch: Partial<ChatMessage>) => void;

  toasts: ToastItem[];
  toast: (message: string, tone?: ToastItem['tone']) => void;
  dismissToast: (id: string) => void;

  exportBackup: () => BackupPayload;
  importBackup: (raw: unknown) => { ok: boolean; error?: string };
  resetAll: () => Promise<void>;

  /** Session Google active (jeton valide dans le stockage local). */
  sessionActive: boolean;
  /** Vrai après une session expirée ou refusée (401) : reconnexion Google à proposer. */
  sessionExpired: boolean;
  /** État de la synchronisation Finary automatique (sans clic). */
  finaryAutoSync: FinaryAutoSyncState;

  /** Synchronisation entre appareils (paramètres, données, conversations). */
  sync: SyncState;
  syncNow: () => Promise<void>;
  resolveInitialSync: (choice: 'merge' | 'local' | 'server') => Promise<void>;
  confirmDestructiveSync: () => Promise<void>;
  cancelDestructiveSync: () => void;
  restoreSyncRecovery: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function titleFromText(text: string): string {
  const clean = text.replace(/[#*`>_~\n\r]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Nouvelle conversation';
  return clean.length > 48 ? `${clean.slice(0, 47).trimEnd()}…` : clean;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = usePersistentState<Settings>(STORAGE_KEYS.settings, loadSettings);
  const [finance, setFinanceBase] = usePersistentState<FinanceData>(STORAGE_KEYS.finance, loadFinance);
  const [agenda, setAgenda] = usePersistentState<typeof EMPTY_AGENDA>(STORAGE_KEYS.agenda, loadAgenda);
  const [news, setNewsBase] = usePersistentState<NewsState>(STORAGE_KEYS.news, loadNews);
  const [automations, setAutomationsBase] = usePersistentState<Automation[]>(STORAGE_KEYS.automations, loadAutomations);
  const [chat, setChat] = usePersistentState<ChatState>(STORAGE_KEYS.chat, loadChat);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const remindedRef = useRef<Set<string>>(new Set(asArray<unknown>(readJSON<unknown>(STORAGE_KEYS.reminded)).filter((id): id is string => typeof id === 'string')));
  const [unlocked, setUnlocked] = useState<boolean>(readUnlocked);
  const hasPin = Boolean(settings.security.pinHash);
  // Par défaut, l'espace est verrouillé dès qu'un code existe : seul le code ouvre l'espace complet.
  const presentation = hasPin && !unlocked;
  const presentationRef = useRef(presentation);
  const financeRef = useRef(finance);
  const settingsRef = useRef(settings);

  useEffect(() => {
    presentationRef.current = presentation;
  }, [presentation]);

  useEffect(() => {
    financeRef.current = finance;
  }, [finance]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const agendaRef = useRef(agenda);
  const newsRef = useRef(news);
  const automationsRef = useRef(automations);
  const chatRef = useRef(chat);

  useEffect(() => {
    agendaRef.current = agenda;
  }, [agenda]);

  useEffect(() => {
    newsRef.current = news;
  }, [news]);

  useEffect(() => {
    automationsRef.current = automations;
  }, [automations]);

  useEffect(() => {
    chatRef.current = chat;
  }, [chat]);

  // Apparence : variables CSS, réduction des animations, titre de l'onglet.
  useEffect(() => {
    const accent = accentPalette(settings);
    const root = document.documentElement;
    root.style.setProperty('--accent', accent.accent);
    root.style.setProperty('--accent-bright', accent.bright);
    root.style.setProperty('--accent-dark', accent.dark);
    root.dataset.reduceMotion = settings.reduceMotion ? 'true' : 'false';
    root.dataset.density = settings.density;
    document.title = `${settings.assistantName} — ${settings.tagline}`;
  }, [settings.accent, settings.customAccent, settings.reduceMotion, settings.density, settings.assistantName, settings.tagline]);

  const dismissToast = useCallback((id: string) => {
    setToasts((previous) => previous.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = uid('toast');
    setToasts((previous) => [...previous.slice(-3), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((previous) => previous.filter((item) => item.id !== id));
    }, 4200);
  }, []);

  // Verrou global du mode présentation : toute écriture est refusée.
  const blocked = useCallback((): boolean => {
    if (!presentationRef.current) return false;
    toast('Mode présentation : les modifications sont désactivées.', 'info');
    return true;
  }, [toast]);

  const setFinance = useCallback<Dispatch<SetStateAction<FinanceData>>>(
    (value) => {
      if (blocked()) return;
      setFinanceBase(value);
    },
    [blocked, setFinanceBase],
  );

  const setNews = useCallback<Dispatch<SetStateAction<NewsState>>>(
    (value) => {
      if (blocked()) return;
      setNewsBase(value);
    },
    [blocked, setNewsBase],
  );

  const setAutomations = useCallback<Dispatch<SetStateAction<Automation[]>>>(
    (value) => {
      if (blocked()) return;
      setAutomationsBase(value);
    },
    [blocked, setAutomationsBase],
  );

  const enablePresentation = useCallback(() => {
    if (!settingsRef.current.security.pinHash) {
      toast('Définissez d’abord un code dans Sécurité & mode présentation.', 'info');
      return;
    }
    setUnlocked(false);
    writeUnlocked(false);
  }, [toast]);

  const exitPresentation = useCallback(async (pin: string): Promise<boolean> => {
    const { pinHash, pinSalt } = settingsRef.current.security;
    if (!pinHash || !pinSalt) {
      setUnlocked(true);
      writeUnlocked(true);
      return true;
    }
    try {
      const hash = await hashPin(pin.trim(), pinSalt);
      if (hash !== pinHash) return false;
      setUnlocked(true);
      writeUnlocked(true);
      return true;
    } catch {
      return false;
    }
  }, []);

  const setSecurityPin = useCallback(
    async (pin: string | null): Promise<void> => {
      if (blocked()) return;
      // L'utilisateur qui vient de définir ou retirer le code reste dans son espace.
      setUnlocked(true);
      writeUnlocked(true);
      if (!pin) {
        setSettings((previous) => ({ ...previous, security: { pinHash: null, pinSalt: null } }));
        return;
      }
      const salt = randomSalt();
      const hash = await hashPin(pin, salt);
      setSettings((previous) => ({ ...previous, security: { pinHash: hash, pinSalt: salt } }));
    },
    [blocked, setSettings],
  );

  const updateSettings = useCallback(
    (patch: Partial<Settings>) => {
      if (blocked()) return;
      setSettings((previous) => ({
        ...previous,
        ...patch,
        ai: patch.ai ? { ...previous.ai, ...patch.ai } : previous.ai,
        finary: patch.finary ? { ...previous.finary, ...patch.finary } : previous.finary,
        notifications: patch.notifications ? { ...previous.notifications, ...patch.notifications } : previous.notifications,
        dashboard: patch.dashboard ? { ...previous.dashboard, ...patch.dashboard } : previous.dashboard,
      }));
    },
    [setSettings],
  );

  const updateAi = useCallback(
    (patch: Partial<AiSettings>) => {
      if (blocked()) return;
      setSettings((previous) => {
        const nextAi: AiSettings = { ...previous.ai, ...patch };
        const configChanged = patch.baseUrl !== undefined || patch.model !== undefined;
        if (configChanged && patch.status === undefined) {
          const configured = nextAi.baseUrl.trim().length > 0 && nextAi.model.trim().length > 0;
          nextAi.status = configured ? 'unverified' : 'not_configured';
          nextAi.error = null;
          nextAi.lastCheckedAt = null;
        }
        return { ...previous, ai: nextAi };
      });
    },
    [setSettings],
  );

  // -------------------------------------------------------------------------
  // Finances
  // -------------------------------------------------------------------------

  const addTransaction = useCallback(
    (input: Omit<Transaction, 'id'>) => {
      if (blocked()) return;
      const transaction: Transaction = { ...input, id: uid('tx') };
      setFinance((previous) => {
        if (transaction.type === 'split' && transaction.holdingId && transaction.quantity && transaction.quantity > 0) {
          const ratio = transaction.quantity;
          return {
            ...previous,
            holdings: previous.holdings.map((holding) =>
              holding.id === transaction.holdingId
                ? {
                    ...holding,
                    quantity: holding.quantity * ratio,
                    avgPrice: holding.avgPrice / ratio,
                    updatedAt: new Date().toISOString(),
                  }
                : holding,
            ),
            transactions: [transaction, ...previous.transactions],
          };
        }
        return { ...previous, transactions: [transaction, ...previous.transactions] };
      });
    },
    [setFinance],
  );

  const removeTransaction = useCallback(
    (id: string) => {
      if (blocked()) return;
      setFinance((previous) => {
        const transaction = previous.transactions.find((item) => item.id === id);
        if (!transaction) return previous;
        let holdings = previous.holdings;
        if (transaction.type === 'split' && transaction.holdingId && transaction.quantity && transaction.quantity > 0) {
          const ratio = transaction.quantity;
          holdings = previous.holdings.map((holding) =>
            holding.id === transaction.holdingId
              ? { ...holding, quantity: holding.quantity / ratio, avgPrice: holding.avgPrice * ratio, updatedAt: new Date().toISOString() }
              : holding,
          );
        }
        return { ...previous, holdings, transactions: previous.transactions.filter((item) => item.id !== id) };
      });
    },
    [setFinance],
  );

  const loadDemoFinance = useCallback(() => {
    if (blocked()) return;
    setFinance(createDemoFinance());
  }, [blocked, setFinance]);

  const clearFinance = useCallback(() => {
    if (blocked()) return;
    setFinance({ ...EMPTY_FINANCE });
    removeKey(STORAGE_KEYS.reminded);
  }, [blocked, setFinance]);

  // -------------------------------------------------------------------------
  // Branchement automatique (session Google ou jeton de secours)
  // -------------------------------------------------------------------------

  const [sessionActive, setSessionActive] = useState<boolean>(() => hasSession());
  const [sessionExpired, setSessionExpired] = useState(false);
  const [finaryAutoSync, setFinaryAutoSync] = useState<FinaryAutoSyncState>(IDLE_FINARY_AUTO_SYNC);
  const finarySyncRunningRef = useRef(false);
  const aiTestRunningRef = useRef(false);
  const lastAiTestKeyRef = useRef('');

  const autoConnect = useCallback(
    async (force = false): Promise<void> => {
      if (presentationRef.current) return;
      // Sans session ni jeton de secours : aucune synchronisation.
      if (!hasSession() && !getBackendToken()) return;

      // IA : uniquement avec une session Google valide.
      if (hasSession()) {
        const current = settingsRef.current;
        const resolved = resolveAutoAiConfig(current.ai);
        if (resolved.changed) {
          setSettings((previous) => ({
            ...previous,
            ai: {
              ...previous.ai,
              baseUrl: previous.ai.baseUrl.trim() ? previous.ai.baseUrl : resolved.baseUrl,
              model: previous.ai.model.trim() ? previous.ai.model : resolved.model,
              status: 'unverified',
              error: null,
              lastCheckedAt: null,
            },
          }));
        }
        // Vérifie le point de terminaison (GET /models), sans envoyer de message à Gemini.
        const aiKey = `${resolved.baseUrl}|${resolved.model}`;
        if ((force || lastAiTestKeyRef.current !== aiKey) && !aiTestRunningRef.current) {
          lastAiTestKeyRef.current = aiKey;
          aiTestRunningRef.current = true;
          void (async () => {
            try {
              const result = await testAiConnection({ baseUrl: resolved.baseUrl, model: resolved.model });
              const checkedAt = new Date().toISOString();
              if (result.models.length === 0 || result.models.includes(resolved.model)) {
                updateAi({ status: 'connected', error: null, lastCheckedAt: checkedAt });
              } else {
                updateAi({
                  status: 'error',
                  error: `Le modèle « ${resolved.model} » n’est pas annoncé par le serveur.`,
                  lastCheckedAt: checkedAt,
                });
              }
            } catch (err) {
              updateAi({
                status: 'error',
                error: err instanceof Error ? err.message : 'Erreur inconnue.',
                lastCheckedAt: new Date().toISOString(),
              });
            } finally {
              aiTestRunningRef.current = false;
            }
          })();
        }
      }

      // Finary : statut puis synchronisation, une seule à la fois.
      const backendUrl = settingsRef.current.finary.backendUrl.trim().replace(/\/+$/, '');
      if (!backendUrl || finarySyncRunningRef.current) return;
      finarySyncRunningRef.current = true;
      setFinaryAutoSync((previous) => ({ ...previous, status: 'running', error: null, message: null }));
      try {
        const status = await fetchFinaryStatus(backendUrl);
        const lastSyncAt = status.lastSyncAt ?? null;
        if (status.status !== 'connected') {
          setFinaryAutoSync({
            status: 'error',
            lastSyncAt,
            error: status.error ?? 'Finary n’est pas connecté sur le backend.',
            message: null,
          });
          return;
        }
        // Ne remplace jamais des données saisies à la main : seulement une source Finary ou des données vides.
        if (!shouldReplaceFinance(financeRef.current)) {
          setFinaryAutoSync({
            status: 'skipped',
            lastSyncAt,
            error: null,
            message: 'Synchronisation Finary ignorée : des données saisies à la main sont conservées.',
          });
          return;
        }
        const result = await syncFinary(backendUrl);
        setFinanceBase(result.finance);
        writeJSON(`${STORAGE_KEYS.settings}.finary.connection`, { ...result.connection, scopes: status.scopes });
        setFinaryAutoSync({
          status: 'done',
          lastSyncAt: result.connection.lastSyncAt,
          error: null,
          message: null,
        });
      } catch (err) {
        setFinaryAutoSync((previous) => ({
          status: 'error',
          lastSyncAt: previous.lastSyncAt,
          error: err instanceof Error ? err.message : 'Erreur inconnue.',
          message: null,
        }));
      } finally {
        finarySyncRunningRef.current = false;
      }
    },
    [setFinanceBase, setSettings, updateAi],
  );

  // -------------------------------------------------------------------------
  // Synchronisation entre appareils (cache localStorage + backend Firestore)
  // -------------------------------------------------------------------------

  const [sync, setSync] = useState<SyncState>(() => ({
    status: 'idle',
    lastSyncAt: loadSyncMeta().lastSyncAt,
    error: null,
    message: null,
    hasRecovery: hasRecoveryEntries(),
    conflict: null,
    destructive: null,
  }));
  const syncInFlightRef = useRef(false);
  const syncQueuedRef = useRef(false);
  const syncTimerRef = useRef<number | null>(null);
  const syncPromiseRef = useRef<Promise<void> | null>(null);
  const syncNowRef = useRef<() => Promise<void>>(async () => {});
  const resetInProgressRef = useRef(false);
  const conflictBackupDownloadedRef = useRef(false);

  const readSyncSnapshot = useCallback((): SyncSnapshot => {
    return {
      settings: settingsRef.current,
      finance: financeRef.current,
      events: agendaRef.current.events,
      tasks: agendaRef.current.tasks,
      news: newsRef.current,
      automations: automationsRef.current,
      conversations: chatRef.current.conversations,
      cars: normalizeSyncedCars(readJSON<unknown>(STORAGE_KEYS.cars)),
    };
  }, []);

  const applySyncApplied = useCallback((applied: SyncApplied): void => {
    if (applied.settings) setSettings(applied.settings);
    if (applied.finance) setFinanceBase(applied.finance);
    if (applied.events !== undefined) {
      const events = applied.events;
      setAgenda((previous) => ({ ...previous, events }));
    }
    if (applied.tasks !== undefined) {
      const tasks = applied.tasks;
      setAgenda((previous) => ({ ...previous, tasks }));
    }
    if (applied.news) setNewsBase(applied.news);
    if (applied.automations) setAutomationsBase(applied.automations);
    if (applied.cars) {
      writeJSON(STORAGE_KEYS.cars, applied.cars);
      try {
        window.dispatchEvent(new CustomEvent('jarvis-cars-sync'));
      } catch {
        // Environnement sans window : ignoré.
      }
    }
    if ((applied.removedConversationIds?.length ?? 0) > 0 || (applied.conversations?.length ?? 0) > 0) {
      setChat((previous) => {
        let conversations = previous.conversations;
        if (applied.removedConversationIds?.length) {
          const removed = new Set(applied.removedConversationIds);
          conversations = conversations.filter((conversation) => !removed.has(conversation.id));
        }
        if (applied.conversations?.length) {
          const next = [...conversations];
          for (const incoming of applied.conversations) {
            const index = next.findIndex((conversation) => conversation.id === incoming.id);
            if (index >= 0) next[index] = incoming;
            else next.unshift(incoming);
          }
          conversations = next;
        }
        const activeConversationId =
          previous.activeConversationId && conversations.some((conversation) => conversation.id === previous.activeConversationId)
            ? previous.activeConversationId
            : conversations[0]?.id ?? null;
        return { conversations, activeConversationId };
      });
    }
  }, [setAutomationsBase, setChat, setFinanceBase, setNewsBase, setSettings]);

  const performSync = useCallback(
    async (mode: SyncMode = 'auto', options: { confirmedDestructive?: boolean } = {}): Promise<void> => {
      if (presentationRef.current || resetInProgressRef.current) return;
      if (!canSyncWithBackend()) {
        setSync((previous) => (previous.status === 'unauthenticated' ? previous : { ...previous, status: 'unauthenticated', error: null }));
        return;
      }
      const baseUrl = normalizeBackendUrl(settingsRef.current.finary.backendUrl);
      if (!baseUrl) {
        setSync((previous) => ({ ...previous, status: 'error', error: 'URL du backend non configurée dans Paramètres → Avancé.' }));
        return;
      }
      if (syncInFlightRef.current) {
        syncQueuedRef.current = true;
        return;
      }
      syncInFlightRef.current = true;
      setSync((previous) => ({ ...previous, status: 'syncing', error: null, message: null }));
      let runPromise: Promise<void> | null = null;
      runPromise = (async (): Promise<void> => {
        try {
          const result = await runSync({
            baseUrl,
            snapshot: readSyncSnapshot(),
            mode,
            confirmedDestructive: options.confirmedDestructive === true,
          });
          applySyncApplied(result.applied);
          if (result.status === 'conflict') {
            if (result.backup && !conflictBackupDownloadedRef.current) {
              const downloaded = triggerBackupDownload(result.backup, settingsRef.current.assistantName, 'avant-synchro');
              conflictBackupDownloadedRef.current = true;
              if (!downloaded) {
                toast('L’export de sauvegarde automatique n’a pas pu être téléchargé. Exportez une sauvegarde avant de choisir.', 'error');
              }
            }
            setSync({
              status: 'conflict',
              lastSyncAt: result.meta.lastSyncAt,
              error: null,
              message: 'Première synchronisation : un export de sauvegarde local a été téléchargé. Choisissez comment synchroniser.',
              hasRecovery: hasRecoveryEntries(),
              conflict: result.conflict ?? null,
              destructive: null,
            });
          } else if (result.status === 'confirm') {
            setSync((previous) => ({
              ...previous,
              status: 'confirm',
              lastSyncAt: result.meta.lastSyncAt,
              error: null,
              message: null,
              hasRecovery: hasRecoveryEntries(),
              conflict: null,
              destructive: result.destructive ?? null,
            }));
          } else {
            if (result.status === 'synced') conflictBackupDownloadedRef.current = false;
            setSync({
              status: result.status,
              lastSyncAt: result.meta.lastSyncAt,
              error: result.error ?? null,
              message: result.message ?? null,
              hasRecovery: hasRecoveryEntries(),
              conflict: null,
              destructive: null,
            });
          }
        } catch (error) {
          setSync((previous) => ({
            ...previous,
            status: 'error',
            error: error instanceof Error ? error.message : 'La synchronisation a échoué.',
          }));
        } finally {
          syncInFlightRef.current = false;
          if (syncPromiseRef.current === runPromise) syncPromiseRef.current = null;
          if (syncQueuedRef.current && !resetInProgressRef.current) {
            syncQueuedRef.current = false;
            if (syncTimerRef.current === null) {
              syncTimerRef.current = window.setTimeout(() => {
                syncTimerRef.current = null;
                void syncNowRef.current();
              }, 800);
            }
          }
        }
      })();
      syncPromiseRef.current = runPromise;
      await runPromise;
    },
    [applySyncApplied, readSyncSnapshot, toast],
  );

  const syncNow = useCallback(async (): Promise<void> => {
    await performSync('auto');
  }, [performSync]);
  syncNowRef.current = syncNow;

  const scheduleSync = useCallback((delay = 1500): void => {
    if (presentationRef.current || resetInProgressRef.current) return;
    if (!canSyncWithBackend()) return;
    if (syncTimerRef.current !== null) window.clearTimeout(syncTimerRef.current);
    syncTimerRef.current = window.setTimeout(() => {
      syncTimerRef.current = null;
      void syncNowRef.current();
    }, delay);
  }, []);

  const resolveInitialSync = useCallback(
    async (choice: 'merge' | 'local' | 'server'): Promise<void> => {
      await performSync(choice === 'merge' ? 'resolve-merge' : choice === 'local' ? 'resolve-local' : 'resolve-server');
    },
    [performSync],
  );

  const confirmDestructiveSync = useCallback(async (): Promise<void> => {
    await performSync('auto', { confirmedDestructive: true });
  }, [performSync]);

  const cancelDestructiveSync = useCallback((): void => {
    setSync((previous) => ({
      ...previous,
      status: previous.lastSyncAt ? 'synced' : 'idle',
      error: null,
      message: 'Synchronisation annulée : aucune donnée n’a été supprimée.',
      destructive: null,
      conflict: null,
    }));
  }, []);

  const restoreSyncRecovery = useCallback((): void => {
    if (blocked()) return;
    const recovery = loadRecovery();
    if (Object.keys(recovery).length === 0) return;
    const { applied, docIds } = restoreRecoveryToApplied(recovery, readSyncSnapshot());
    applySyncApplied(applied);
    for (const docId of docIds) removeRecoveryEntry(docId);
    setSync((previous) => ({
      ...previous,
      error: null,
      message: 'Version locale restaurée. Elle sera envoyée à la prochaine synchronisation.',
      hasRecovery: hasRecoveryEntries(),
    }));
    scheduleSync(600);
  }, [applySyncApplied, blocked, readSyncSnapshot, scheduleSync]);

  // À l’ouverture et au retour sur l’onglet, et après chaque modification (court délai).
  useEffect(() => {
    const onOnline = () => {
      void syncNowRef.current();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void syncNowRef.current();
    };
    const onLocalChange = () => scheduleSync(1200);
    window.addEventListener('online', onOnline);
    window.addEventListener('jarvis-local-change', onLocalChange);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('jarvis-local-change', onLocalChange);
      document.removeEventListener('visibilitychange', onVisible);
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
    };
  }, [scheduleSync]);

  useEffect(() => {
    scheduleSync(400);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    scheduleSync(1500);
  }, [settings, finance, agenda, news, automations, chat, scheduleSync]);

  // Changements de session : connexion Google réussie, déconnexion, expiration ou 401.
  useEffect(() => {
    return onSessionChange((detail) => {
      setSessionActive(detail.active);
      if (detail.active) {
        setSessionExpired(false);
        void autoConnect(true);
        void syncNowRef.current();
      } else if (detail.reason === 'unauthorized' || detail.reason === 'expired') {
        setSessionExpired(true);
        toast('Session expirée ou refusée par le backend. Reconnectez-vous avec Google dans Paramètres → Compte Google.', 'error');
      } else if (detail.reason === 'signout') {
        setSessionExpired(false);
      }
    });
  }, [autoConnect, toast]);

  // À l’ouverture du site : branchement automatique si une session valide existe déjà.
  useEffect(() => {
    const active = hasSession();
    setSessionActive(active);
    if (active) {
      setSessionExpired(false);
      void autoConnect(false);
    } else if (consumeExpiredSessionFlag()) {
      setSessionExpired(true);
      toast('Session expirée. Reconnectez-vous avec Google dans Paramètres → Compte Google.', 'error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Synchronisation Finary automatique à chaque changement d’URL du backend.
  useEffect(() => {
    void autoConnect(false);
  }, [settings.finary.backendUrl, autoConnect]);

  // -------------------------------------------------------------------------
  // Agenda : rappels navigateur (si autorisés et activés)
  // -------------------------------------------------------------------------

  const setEvents = useCallback<Dispatch<SetStateAction<AgendaEvent[]>>>(
    (value) => {
      if (blocked()) return;
      setAgenda((previous) => ({
        ...previous,
        events: typeof value === 'function' ? (value as (prev: AgendaEvent[]) => AgendaEvent[])(previous.events) : value,
      }));
    },
    [setAgenda],
  );

  const setTasks = useCallback<Dispatch<SetStateAction<TaskItem[]>>>(
    (value) => {
      if (blocked()) return;
      setAgenda((previous) => ({
        ...previous,
        tasks: typeof value === 'function' ? (value as (prev: TaskItem[]) => TaskItem[])(previous.tasks) : value,
      }));
    },
    [setAgenda],
  );

  useEffect(() => {
    if (!settings.notifications.browserEnabled) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const checkReminders = () => {
      const now = Date.now();
      for (const event of agenda.events) {
        if (event.reminderMinutes === null || event.reminderMinutes === undefined || !event.startTime) continue;
        const start = parseISODate(event.date);
        const [hours, minutes] = event.startTime.split(':').map(Number);
        if (!Number.isFinite(hours) || !Number.isFinite(minutes)) continue;
        start.setHours(hours, minutes, 0, 0);
        const startMs = start.getTime();
        const remindAt = startMs - event.reminderMinutes * 60_000;
        const key = `${event.id}|${event.date}|${event.startTime}|${event.reminderMinutes}`;
        if (now >= remindAt && now < startMs + 60_000 && !remindedRef.current.has(key)) {
          remindedRef.current.add(key);
          writeJSON(STORAGE_KEYS.reminded, Array.from(remindedRef.current).slice(-200));
          try {
            new Notification(`${event.title} — ${settings.assistantName}`, {
              body: `Rappel : ${formatTime(start)}${event.location ? ` · ${event.location}` : ''}`,
              tag: key,
            });
          } catch {
            // La notification a échoué : le rappel reste visible dans l'agenda.
          }
        }
      }
    };
    checkReminders();
    const interval = window.setInterval(checkReminders, 30_000);
    return () => window.clearInterval(interval);
  }, [agenda.events, settings.notifications.browserEnabled, settings.assistantName]);

  // -------------------------------------------------------------------------
  // Assistant : conversations
  // -------------------------------------------------------------------------

  const setActiveConversationId = useCallback(
    (id: string | null) => {
      setChat((previous) => ({
        ...previous,
        activeConversationId: id && previous.conversations.some((conversation) => conversation.id === id) ? id : null,
      }));
    },
    [setChat],
  );

  const createConversation = useCallback(
    (mode: AiMode = 'general'): string => {
      if (blocked()) return '';
      const id = uid('conv');
      const now = new Date().toISOString();
      setChat((previous) => ({
        conversations: [{ id, title: 'Nouvelle conversation', mode, messages: [], createdAt: now, updatedAt: now }, ...previous.conversations],
        activeConversationId: id,
      }));
      return id;
    },
    [setChat],
  );

  const deleteConversation = useCallback(
    (id: string) => {
      if (blocked()) return;
      setChat((previous) => {
        const conversations = previous.conversations.filter((conversation) => conversation.id !== id);
        const activeConversationId =
          previous.activeConversationId === id ? conversations[0]?.id ?? null : previous.activeConversationId;
        return { conversations, activeConversationId };
      });
    },
    [setChat],
  );

  const renameConversation = useCallback(
    (id: string, title: string) => {
      if (blocked()) return;
      const clean = title.trim().slice(0, 80);
      if (!clean) return;
      setChat((previous) => ({
        ...previous,
        conversations: previous.conversations.map((conversation) =>
          conversation.id === id ? { ...conversation, title: clean, updatedAt: new Date().toISOString() } : conversation,
        ),
      }));
    },
    [setChat],
  );

  const setConversationMode = useCallback(
    (id: string, mode: AiMode) => {
      if (blocked()) return;
      setChat((previous) => ({
        ...previous,
        conversations: previous.conversations.map((conversation) =>
          conversation.id === id ? { ...conversation, mode, updatedAt: new Date().toISOString() } : conversation,
        ),
      }));
    },
    [setChat],
  );

  const addMessage = useCallback(
    (conversationId: string, message: ChatMessage) => {
      if (blocked()) return;
      setChat((previous) => ({
        ...previous,
        conversations: previous.conversations.map((conversation) => {
          if (conversation.id !== conversationId) return conversation;
          const isFirstUserMessage = conversation.messages.length === 0 && message.role === 'user';
          return {
            ...conversation,
            title: isFirstUserMessage ? titleFromText(message.content) : conversation.title,
            messages: [...conversation.messages, message],
            mode: message.role === 'user' ? message.mode : conversation.mode,
            updatedAt: message.createdAt,
          };
        }),
      }));
    },
    [setChat],
  );

  const updateMessage = useCallback(
    (conversationId: string, messageId: string, patch: Partial<ChatMessage>) => {
      if (blocked()) return;
      setChat((previous) => ({
        ...previous,
        conversations: previous.conversations.map((conversation) =>
          conversation.id === conversationId
            ? {
                ...conversation,
                messages: conversation.messages.map((message) => (message.id === messageId ? { ...message, ...patch } : message)),
                updatedAt: new Date().toISOString(),
              }
            : conversation,
        ),
      }));
    },
    [setChat],
  );

  // -------------------------------------------------------------------------
  // Sauvegarde / restauration / réinitialisation
  // -------------------------------------------------------------------------

  const exportBackup = useCallback((): BackupPayload => {
    return {
      app: 'jarvis',
      version: 1,
      exportedAt: new Date().toISOString(),
      settings,
      finance,
      agenda,
      chat,
      news,
      automations,
    };
  }, [settings, finance, agenda, chat, news, automations]);

  const importBackup = useCallback(
    (raw: unknown): { ok: boolean; error?: string } => {
      if (blocked()) return { ok: false, error: 'Mode présentation : les modifications sont désactivées.' };
      if (!isRecord(raw) || raw.app !== 'jarvis' || raw.version !== 1) {
        return { ok: false, error: "Ce fichier n'est pas une sauvegarde valide (application « jarvis », version 1 attendue)." };
      }
      if (!isRecord(raw.finance) || !isRecord(raw.agenda)) {
        return { ok: false, error: 'La sauvegarde est incomplète : données financières ou agenda manquants.' };
      }
      const nextSettings = mergeSettings(raw.settings);
      const nextFinance = normalizeFinance(raw.finance);
      const agendaRaw = raw.agenda;
      const nextEvents = asArray<unknown>(agendaRaw.events)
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
      const nextTasks = asArray<unknown>(agendaRaw.tasks)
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
      writesSettingsAndData(nextSettings, nextFinance, nextEvents, nextTasks, raw);
      return { ok: true };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setSettings, setFinance, setAgenda, setChat, setNews, setAutomations, setEvents, setTasks],
  );

  // Fonction interne pour appliquer une sauvegarde (évite une dépendance circulaire dans useCallback).
  function writesSettingsAndData(
    nextSettings: Settings,
    nextFinance: FinanceData,
    nextEvents: AgendaEvent[],
    nextTasks: TaskItem[],
    raw: Record<string, unknown>,
  ) {
    const chatRaw = isRecord(raw.chat) ? raw.chat : { conversations: [], activeConversationId: null };
    const conversations = asArray<unknown>(chatRaw.conversations)
      .filter(isRecord)
      .filter((conversation) => typeof conversation.id === 'string' && Array.isArray(conversation.messages))
      .map((conversation) => ({
        id: conversation.id as string,
        title: typeof conversation.title === 'string' && conversation.title.trim() ? conversation.title : 'Nouvelle conversation',
        mode: typeof conversation.mode === 'string' && conversation.mode in AI_MODES ? (conversation.mode as AiMode) : 'general',
        messages: asArray<unknown>(conversation.messages)
          .filter(isRecord)
          .filter((message) => typeof message.id === 'string' && typeof message.content === 'string' && (message.role === 'user' || message.role === 'assistant'))
          .map((message) => ({
            id: message.id as string,
            role: message.role as 'user' | 'assistant',
            content: message.content as string,
            createdAt: typeof message.createdAt === 'string' ? message.createdAt : new Date().toISOString(),
            mode: typeof message.mode === 'string' && message.mode in AI_MODES ? (message.mode as AiMode) : ('general' as AiMode),
            error: message.error === true,
            actions: normalizeAiActions(message.actions),
          })),
        createdAt: typeof conversation.createdAt === 'string' ? conversation.createdAt : new Date().toISOString(),
        updatedAt: typeof conversation.updatedAt === 'string' ? conversation.updatedAt : new Date().toISOString(),
      }));
    const requestedActive = typeof chatRaw.activeConversationId === 'string' ? chatRaw.activeConversationId : null;

    const newsRaw = isRecord(raw.news) ? raw.news : {};
    const sources = asArray<unknown>(newsRaw.sources)
      .filter(isRecord)
      .filter((source) => typeof source.id === 'string' && typeof source.name === 'string' && typeof source.url === 'string')
      .map((source) => ({
        id: source.id as string,
        name: source.name as string,
        url: source.url as string,
        category: typeof source.category === 'string' ? source.category : 'Général',
        enabled: source.enabled !== false,
      }));
    const nextNews: NewsState = {
      sources: Array.isArray(newsRaw.sources) ? sources : DEFAULT_NEWS_SOURCES.map((source) => ({ ...source })),
      items: asArray<unknown>(newsRaw.items)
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
        })),
      favorites: asArray<unknown>(newsRaw.favorites).filter((id): id is string => typeof id === 'string'),
      lastFetchedAt: typeof newsRaw.lastFetchedAt === 'string' ? newsRaw.lastFetchedAt : null,
      errors: isRecord(newsRaw.errors)
        ? Object.fromEntries(Object.entries(newsRaw.errors).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
        : {},
    };

    const nextAutomations: Automation[] = asArray<unknown>(raw.automations)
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

    setSettings(nextSettings);
    setFinance(nextFinance);
    setAgenda({ events: nextEvents, tasks: nextTasks });
    setChat({
      conversations,
      activeConversationId: requestedActive && conversations.some((conversation) => conversation.id === requestedActive) ? requestedActive : conversations[0]?.id ?? null,
    });
    setNews(nextNews);
    setAutomations(nextAutomations);
    remindedRef.current = new Set();
    removeKey(STORAGE_KEYS.reminded);
  }

  const resetAll = useCallback(async () => {
    if (blocked()) return;
    resetInProgressRef.current = true;
    try {
      // Rester strictement local : annuler la synchro programmée, attendre la fin
      // d'une synchro en cours, effacer l'état de synchro puis déconnecter la session
      // pour qu'aucune écriture ni suppression ne parte vers le serveur.
      await prepareLocalReset({
        cancelScheduled: () => {
          if (syncTimerRef.current !== null) {
            window.clearTimeout(syncTimerRef.current);
            syncTimerRef.current = null;
          }
        },
        clearQueued: () => {
          syncQueuedRef.current = false;
        },
        waitForInFlight: async () => {
          if (syncPromiseRef.current) {
            try {
              await syncPromiseRef.current;
            } catch {
              // La synchro en cours est terminée (ou en erreur) : on continue l'effacement local.
            }
          }
        },
      });
      conflictBackupDownloadedRef.current = false;
      setSync({
        status: 'idle',
        lastSyncAt: null,
        error: null,
        message: 'Données locales effacées. La synchronisation est déconnectée : rien n’a été envoyé au serveur.',
        hasRecovery: false,
        conflict: null,
        destructive: null,
      });
      setSessionActive(false);
      setSessionExpired(false);
      setSettings(mergeSettings(DEFAULT_SETTINGS));
      setFinance({ ...EMPTY_FINANCE });
      setAgenda({ events: [], tasks: [] });
      setChat(EMPTY_CHAT);
      setNews(emptyNews());
      setAutomations([]);
      remindedRef.current = new Set();
      removeKey(STORAGE_KEYS.reminded);
      removeKey(STORAGE_KEYS.chatUi);
      try {
        await clearDocuments();
      } catch {
        // IndexedDB peut être indisponible : le reste des données est déjà effacé.
      }
    } finally {
      resetInProgressRef.current = false;
    }
  }, [setSettings, setFinance, setAgenda, setChat, setNews, setAutomations]);

  const value = useMemo<AppContextValue>(
    () => ({
      settings,
      updateSettings,
      updateAi,
      presentation,
      hasPin,
      enablePresentation,
      exitPresentation,
      setSecurityPin,
      finance,
      setFinance,
      addTransaction,
      removeTransaction,
      loadDemoFinance,
      clearFinance,
      events: agenda.events,
      setEvents,
      tasks: agenda.tasks,
      setTasks,
      news,
      setNews,
      automations,
      setAutomations,
      conversations: chat.conversations,
      activeConversationId: chat.activeConversationId,
      setActiveConversationId,
      createConversation,
      deleteConversation,
      renameConversation,
      setConversationMode,
      addMessage,
      updateMessage,
      toasts,
      toast,
      dismissToast,
      exportBackup,
      importBackup,
      resetAll,
      sessionActive,
      sessionExpired,
      finaryAutoSync,
      sync,
      syncNow,
      resolveInitialSync,
      confirmDestructiveSync,
      cancelDestructiveSync,
      restoreSyncRecovery,
    }),
    [
      settings,
      updateSettings,
      updateAi,
      presentation,
      enablePresentation,
      exitPresentation,
      setSecurityPin,
      finance,
      setFinance,
      addTransaction,
      removeTransaction,
      loadDemoFinance,
      clearFinance,
      agenda.events,
      agenda.tasks,
      setEvents,
      setTasks,
      news,
      setNews,
      automations,
      setAutomations,
      chat.conversations,
      chat.activeConversationId,
      setActiveConversationId,
      createConversation,
      deleteConversation,
      renameConversation,
      setConversationMode,
      addMessage,
      updateMessage,
      toasts,
      toast,
      dismissToast,
      exportBackup,
      importBackup,
      resetAll,
      sessionActive,
      sessionExpired,
      finaryAutoSync,
      sync,
      syncNow,
      resolveInitialSync,
      confirmDestructiveSync,
      cancelDestructiveSync,
      restoreSyncRecovery,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp doit être utilisé dans AppProvider.');
  return context;
}
