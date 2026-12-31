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
import { parseISODate, formatTime, isValidISODate, toNumber, todayISO, uid } from '../lib/format';
import { clearDocuments } from '../lib/db';
import { DEFAULT_NEWS_SOURCES } from '../lib/rss';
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
  demoMode: false,
};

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

  const accent: AccentId = typeof r.accent === 'string' && r.accent in ACCENTS ? (r.accent as AccentId) : 'rose';
  const baseUrl = typeof aiRaw.baseUrl === 'string' ? aiRaw.baseUrl : '';
  const model = typeof aiRaw.model === 'string' ? aiRaw.model : '';
  const allowedStatuses: AiStatus[] = ['not_configured', 'unverified', 'connected', 'error'];
  let status: AiStatus = allowedStatuses.includes(aiRaw.status as AiStatus) ? (aiRaw.status as AiStatus) : 'unverified';
  if (!baseUrl.trim() || !model.trim()) status = 'not_configured';

  return {
    assistantName: typeof r.assistantName === 'string' && r.assistantName.trim() ? r.assistantName.trim().slice(0, 40) : DEFAULT_SETTINGS.assistantName,
    tagline: typeof r.tagline === 'string' && r.tagline.trim() ? r.tagline.trim().slice(0, 120) : DEFAULT_SETTINGS.tagline,
    accent,
    density: r.density === 'compact' ? 'compact' : 'comfortable',
    reduceMotion: r.reduceMotion === true,
    ai: {
      baseUrl,
      model,
      temperature: Math.min(2, Math.max(0, toNumber(aiRaw.temperature, 0.4))),
      status,
      lastCheckedAt: typeof aiRaw.lastCheckedAt === 'string' ? aiRaw.lastCheckedAt : null,
      error: typeof aiRaw.error === 'string' ? aiRaw.error : null,
    },
    finary: {
      backendUrl: typeof finaryRaw.backendUrl === 'string' ? finaryRaw.backendUrl : '',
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

  return {
    holdings,
    liabilities,
    transactions,
    snapshots,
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

interface AppContextValue {
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  updateAi: (patch: Partial<AiSettings>) => void;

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
}

const AppContext = createContext<AppContextValue | null>(null);

function titleFromText(text: string): string {
  const clean = text.replace(/[#*`>_~\n\r]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Nouvelle conversation';
  return clean.length > 48 ? `${clean.slice(0, 47).trimEnd()}…` : clean;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = usePersistentState<Settings>(STORAGE_KEYS.settings, loadSettings);
  const [finance, setFinance] = usePersistentState<FinanceData>(STORAGE_KEYS.finance, loadFinance);
  const [agenda, setAgenda] = usePersistentState<typeof EMPTY_AGENDA>(STORAGE_KEYS.agenda, loadAgenda);
  const [news, setNews] = usePersistentState<NewsState>(STORAGE_KEYS.news, loadNews);
  const [automations, setAutomations] = usePersistentState<Automation[]>(STORAGE_KEYS.automations, loadAutomations);
  const [chat, setChat] = usePersistentState<ChatState>(STORAGE_KEYS.chat, loadChat);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const remindedRef = useRef<Set<string>>(new Set(asArray<unknown>(readJSON<unknown>(STORAGE_KEYS.reminded)).filter((id): id is string => typeof id === 'string')));

  // Apparence : variables CSS, réduction des animations, titre de l'onglet.
  useEffect(() => {
    const accent = ACCENTS[settings.accent] ?? ACCENTS.rose;
    const root = document.documentElement;
    root.style.setProperty('--accent', accent.accent);
    root.style.setProperty('--accent-bright', accent.bright);
    root.style.setProperty('--accent-dark', accent.dark);
    root.dataset.reduceMotion = settings.reduceMotion ? 'true' : 'false';
    root.dataset.density = settings.density;
    document.title = `${settings.assistantName} — ${settings.tagline}`;
  }, [settings.accent, settings.reduceMotion, settings.density, settings.assistantName, settings.tagline]);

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

  const updateSettings = useCallback(
    (patch: Partial<Settings>) => {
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
    setFinance(createDemoFinance());
  }, [setFinance]);

  const clearFinance = useCallback(() => {
    setFinance({ ...EMPTY_FINANCE });
    removeKey(STORAGE_KEYS.reminded);
  }, [setFinance]);

  // -------------------------------------------------------------------------
  // Agenda : rappels navigateur (si autorisés et activés)
  // -------------------------------------------------------------------------

  const setEvents = useCallback<Dispatch<SetStateAction<AgendaEvent[]>>>(
    (value) => {
      setAgenda((previous) => ({
        ...previous,
        events: typeof value === 'function' ? (value as (prev: AgendaEvent[]) => AgendaEvent[])(previous.events) : value,
      }));
    },
    [setAgenda],
  );

  const setTasks = useCallback<Dispatch<SetStateAction<TaskItem[]>>>(
    (value) => {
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
      if (!isRecord(raw) || raw.app !== 'jarvis' || raw.version !== 1) {
        return { ok: false, error: "Ce fichier n'est pas une sauvegarde JARVIS valide (version 1 attendue)." };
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
  }, [setSettings, setFinance, setAgenda, setChat, setNews, setAutomations]);

  const value = useMemo<AppContextValue>(
    () => ({
      settings,
      updateSettings,
      updateAi,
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
    }),
    [
      settings,
      updateSettings,
      updateAi,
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
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp doit être utilisé dans AppProvider.');
  return context;
}
