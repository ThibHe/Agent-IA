// ---------------------------------------------------------------------------
// Modèles de données de JARVIS
// ---------------------------------------------------------------------------

export type AssetCategory =
  | 'actions'
  | 'etf'
  | 'crypto'
  | 'immobilier'
  | 'scpi'
  | 'epargne'
  | 'autres';

export const ASSET_CATEGORIES: AssetCategory[] = [
  'actions',
  'etf',
  'crypto',
  'immobilier',
  'scpi',
  'epargne',
  'autres',
];

export interface Holding {
  id: string;
  name: string;
  symbol: string;
  category: AssetCategory;
  quantity: number;
  avgPrice: number;
  currentPrice: number;
  currency: 'EUR';
  /** Date d'acquisition (facultative) : sert au rendement annualisé. */
  purchaseDate?: string;
  /** SCPI : prix de souscription (achat) et valeur de retrait (vente). */
  buyPrice?: number;
  sellPrice?: number;
  /** Revenu annuel connu (dividendes ou loyers SCPI), en euros. */
  annualIncome?: number;
  updatedAt: string;
}

export type LiabilityType = 'credit_immobilier' | 'credit_conso' | 'autre';

export const LIABILITY_TYPE_META: Record<LiabilityType, string> = {
  credit_immobilier: 'Crédit immobilier',
  credit_conso: 'Crédit à la consommation',
  autre: 'Autre dette',
};

export interface Liability {
  id: string;
  name: string;
  type: LiabilityType;
  balance: number;
  monthlyPayment?: number;
  rate?: number;
}

export type TransactionType =
  | 'buy'
  | 'sell'
  | 'deposit'
  | 'withdrawal'
  | 'dividend'
  | 'fee'
  | 'split'
  | 'other';

export const TRANSACTION_TYPE_META: Record<TransactionType, { label: string; tone: 'neutral' | 'positive' | 'negative' | 'accent' }> = {
  buy: { label: 'Achat', tone: 'accent' },
  sell: { label: 'Vente', tone: 'neutral' },
  deposit: { label: 'Versement', tone: 'positive' },
  withdrawal: { label: 'Retrait', tone: 'negative' },
  dividend: { label: 'Dividende', tone: 'positive' },
  fee: { label: 'Frais', tone: 'negative' },
  split: { label: 'Split', tone: 'neutral' },
  other: { label: 'Autre', tone: 'neutral' },
};

export interface Transaction {
  id: string;
  date: string;
  label: string;
  type: TransactionType;
  /** Montant positif en euros (sauf split : 0). */
  amount: number;
  holdingId: string | null;
  /** Quantité pour un achat / une vente, ratio pour un split. */
  quantity?: number;
  unitPrice?: number;
  note?: string;
}

export type SnapshotSource = 'capture' | 'manual' | 'import' | 'demo';

export type Period = '1m' | '3m' | '6m' | '1y' | '5y' | 'max';

export interface Snapshot {
  id: string;
  /** Format YYYY-MM-DD. */
  date: string;
  netWorth?: number | null;
  portfolioValue?: number | null;
  invested?: number | null;
  note?: string;
  source: SnapshotSource;
}

export type GoalKind = 'safety_net' | 'life_project' | 'autre';

export const GOAL_KIND_META: Record<GoalKind, string> = {
  safety_net: 'Matelas de sécurité',
  life_project: 'Projet de vie',
  autre: 'Objectif',
};

export interface Goal {
  id: string;
  name: string;
  kind: GoalKind;
  currency: string;
  currentAmount: number | null;
  targetAmount: number | null;
  /** Statut calculé par Finary (ex. on_track, overfunded), conservé tel quel. */
  status: string | null;
  /** Mois cible normalisé au 15 du mois par Finary. */
  targetDate?: string | null;
  monthlyContribution?: number | null;
  monthlyExpenses?: number | null;
  targetCoverageMonths?: number | null;
  currentCoverageMonths?: number | null;
  requiredAnnualReturn?: number | null;
  expectedAnnualReturn?: number | null;
  updatedAt?: string;
}

export interface FinanceData {
  holdings: Holding[];
  liabilities: Liability[];
  transactions: Transaction[];
  snapshots: Snapshot[];
  goals: Goal[];
  /** Vrai tant que le jeu de démonstration (fictif) est affiché. */
  demoMode: boolean;
  sourceLabel?: string;
}

// ---------------------------------------------------------------------------
// Agenda
// ---------------------------------------------------------------------------

export type TaskPriority = 'high' | 'medium' | 'low';

export const PRIORITY_META: Record<TaskPriority, string> = {
  high: 'Haute',
  medium: 'Moyenne',
  low: 'Basse',
};

export interface AgendaEvent {
  id: string;
  title: string;
  date: string;
  startTime?: string;
  endTime?: string;
  location?: string;
  description?: string;
  /** Rappel en minutes avant l'événement. null = aucun rappel. */
  reminderMinutes: number | null;
}

export interface TaskItem {
  id: string;
  title: string;
  dueDate?: string;
  priority: TaskPriority;
  done: boolean;
  notes?: string;
}

// ---------------------------------------------------------------------------
// Assistant IA
// ---------------------------------------------------------------------------

/** Ancien champ conservé pour relire les conversations déjà enregistrées (assistant unique). */
export type AiMode = 'general';

export const AI_MODES: Record<AiMode, { label: string; description: string }> = {
  general: { label: 'Assistant', description: 'Un seul assistant pour toutes vos questions.' },
};

export type AiStatus = 'not_configured' | 'unverified' | 'connected' | 'error';

export interface AiSettings {
  /** Point de terminaison compatible OpenAI, sans slash final (ex. http://localhost:11434/v1). */
  baseUrl: string;
  model: string;
  temperature: number;
  status: AiStatus;
  lastCheckedAt: string | null;
  error: string | null;
  /** Joint le résumé du patrimoine à chaque message (activé par défaut). */
  shareFinance: boolean;
  /** Joint l'agenda et les tâches à chaque message (activé par défaut). */
  sharePersonal: boolean;
}

export type AiActionStatus = 'pending' | 'done' | 'cancelled' | 'error';

/** Action proposée par l'IA sur une tâche ou un évènement (jamais exécutée sans confirmation). */
export interface AiAction {
  id: string;
  toolCallId: string;
  /** Nom de l'outil (ex. create_task, update_event...). */
  kind: string;
  /** Arguments validés et normalisés (dates ISO, heures HH:MM...). */
  args: Record<string, unknown>;
  /** Détails lisibles affichés dans la carte. */
  details: string[];
  status: AiActionStatus;
  error?: string;
  result?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  mode: AiMode;
  error?: boolean;
  /** Actions proposées par l'IA, à confirmer ou annuler. */
  actions?: AiAction[];
}

export interface Conversation {
  id: string;
  title: string;
  mode: AiMode;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Actualités
// ---------------------------------------------------------------------------

export interface NewsSource {
  id: string;
  name: string;
  url: string;
  category: string;
  enabled: boolean;
}

export interface NewsItem {
  id: string;
  title: string;
  url: string;
  sourceId: string;
  sourceName: string;
  category: string;
  publishedAt: string | null;
  summary: string;
}

export interface NewsState {
  sources: NewsSource[];
  items: NewsItem[];
  favorites: string[];
  lastFetchedAt: string | null;
  errors: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Automatisations (webhooks n8n)
// ---------------------------------------------------------------------------

export interface AutomationRun {
  id: string;
  at: string;
  status: 'success' | 'error';
  durationMs: number;
  message?: string;
}

export interface Automation {
  id: string;
  name: string;
  description: string;
  webhookUrl: string;
  lastRunAt: string | null;
  lastStatus: 'success' | 'error' | null;
  history: AutomationRun[];
}

// ---------------------------------------------------------------------------
// Paramètres
// ---------------------------------------------------------------------------

export type AccentId = 'cramoisi' | 'custom';

export const ACCENTS: Record<'cramoisi', { label: string; accent: string; bright: string; dark: string }> = {
  cramoisi: { label: 'Cramoisi (par défaut)', accent: '185 28 28', bright: '239 68 68', dark: '127 29 29' },
};

export const DEFAULT_ACCENT: AccentId = 'cramoisi';
export const DEFAULT_CUSTOM_ACCENT = '#e11d48';

/** URL du backend Cloud Run par défaut (modifiable dans Paramètres). */
export const DEFAULT_BACKEND_URL = 'https://agent-ia-backend-73115442485.europe-west1.run.app';
/** Point de terminaison IA par défaut (backend + /api/ai). */
export const DEFAULT_AI_BASE_URL = `${DEFAULT_BACKEND_URL}/api/ai`;

export type WidgetId = 'appointments' | 'tasks' | 'news' | 'automations';

export interface WidgetConfig {
  id: WidgetId;
  visible: boolean;
  size: 'normal' | 'wide';
}

export const DEFAULT_WIDGETS: WidgetConfig[] = [
  { id: 'appointments', visible: true, size: 'normal' },
  { id: 'tasks', visible: true, size: 'normal' },
  { id: 'news', visible: true, size: 'normal' },
  { id: 'automations', visible: true, size: 'normal' },
];

export const WIDGET_LABELS: Record<WidgetId, string> = {
  appointments: 'Prochains rendez-vous',
  tasks: 'Tâches prioritaires',
  news: 'Dernières actualités',
  automations: 'Automatisations récentes',
};

export interface Settings {
  assistantName: string;
  tagline: string;
  accent: AccentId;
  /** Couleur personnalisée (hex) utilisée quand accent vaut 'custom'. */
  customAccent: string;
  density: 'comfortable' | 'compact';
  reduceMotion: boolean;
  ai: AiSettings;
  finary: {
    backendUrl: string;
  };
  security: {
    /** Empreinte SHA-256 du code de sortie du mode présentation (jamais le code en clair). */
    pinHash: string | null;
    pinSalt: string | null;
  };
  rssProxyUrl: string;
  notifications: {
    browserEnabled: boolean;
  };
  dashboard: {
    widgets: WidgetConfig[];
  };
}

export interface FinaryConnection {
  status: 'disconnected' | 'connected' | 'error';
  lastSyncAt: string | null;
  scopes: string[];
  error: string | null;
  authorizeUrl?: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  assistantName: 'Assistant',
  tagline: 'Votre centre de contrôle personnel.',
  accent: DEFAULT_ACCENT,
  customAccent: DEFAULT_CUSTOM_ACCENT,
  density: 'comfortable',
  reduceMotion: false,
  ai: {
    baseUrl: DEFAULT_AI_BASE_URL,
    model: '',
    temperature: 0.4,
    status: 'not_configured',
    lastCheckedAt: null,
    error: null,
    shareFinance: true,
    sharePersonal: true,
  },
  finary: {
    backendUrl: DEFAULT_BACKEND_URL,
  },
  security: {
    pinHash: null,
    pinSalt: null,
  },
  rssProxyUrl: '',
  notifications: {
    browserEnabled: false,
  },
  dashboard: {
    widgets: DEFAULT_WIDGETS,
  },
};

// ---------------------------------------------------------------------------
// Sauvegarde
// ---------------------------------------------------------------------------

export interface BackupPayload {
  app: 'jarvis';
  version: 1;
  exportedAt: string;
  settings: Settings;
  finance: FinanceData;
  agenda: {
    events: AgendaEvent[];
    tasks: TaskItem[];
  };
  chat: {
    conversations: Conversation[];
    activeConversationId: string | null;
  };
  news: NewsState;
  automations: Automation[];
}

export interface ToastItem {
  id: string;
  message: string;
  tone: 'success' | 'error' | 'info';
}

// ---------------------------------------------------------------------------
// Recherche de voitures
// ---------------------------------------------------------------------------

export interface CarCriteria {
  make: string;
  model: string;
  /** Versions recherchées, séparées par des virgules (ex. « R/T, Scat Pack, SRT »). */
  trims: string;
  yearMin: number;
  yearMax: number;
  maxMileage: number;
  maxPrice: number;
}

export interface CarListing {
  id: string;
  source: string;
  title: string;
  version: string;
  price: number;
  mileage: number | null;
  year: number | null;
  fuel: string;
  transmission: string;
  location: string;
  image: string | null;
  url: string;
}
