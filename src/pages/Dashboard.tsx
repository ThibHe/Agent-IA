import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  CalendarClock,
  CalendarDays,
  CreditCard,
  Eye,
  EyeOff,
  FlaskConical,
  Landmark,
  ListTodo,
  Mail,
  Maximize2,
  Minimize2,
  Newspaper,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Target,
  TrendingUp,
  Wallet,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  PERIODS,
  allocationTotal,
  assetAllocation,
  hasFinanceData,
  netWorthChange,
  netWorthSeries,
  netWorthSummary,
  portfolioChange,
  portfolioSeries,
  portfolioStats,
  type Period,
} from '../lib/finance';
import {
  formatCurrency,
  formatDate,
  formatDateTime,
  formatLongDate,
  formatPercent,
  formatSignedCurrency,
  formatTime,
  formatTimeAgo,
  greeting,
  parseISODate,
  todayISO,
} from '../lib/format';
import { useNow } from '../hooks/useNow';
import {
  DEFAULT_WIDGETS,
  GOAL_KIND_META,
  PRIORITY_META,
  WIDGET_LABELS,
  type Goal,
  type WidgetConfig,
  type WidgetId,
} from '../types';
import { AllocationChart, EvolutionChart, Sparkline } from '../components/charts';
import { Badge, EmptyState } from '../components/ui';

// ---------------------------------------------------------------------------
// Carte d'indicateur
// ---------------------------------------------------------------------------

function KpiCard({
  icon: Icon,
  label,
  value,
  tone = 'default',
  children,
  footer,
  to,
  linkLabel,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  tone?: 'default' | 'positive' | 'negative';
  children?: ReactNode;
  footer?: ReactNode;
  to?: string;
  linkLabel?: string;
}) {
  const className = 'group relative flex h-full flex-col border-t border-white/[0.08] pt-6 transition-colors duration-500 hover:border-accent/50';
  const body = (
    <>
      <div className="pointer-events-none absolute -inset-x-6 -top-8 h-36 rounded-full bg-accent/[0.07] opacity-0 blur-3xl transition-opacity duration-700 group-hover:opacity-100" aria-hidden="true" />
      <div className="relative flex items-center justify-between gap-3">
        <p className="section-kicker">{label}</p>
        <Icon size={18} strokeWidth={1.6} className="shrink-0 text-muted/55 transition-all duration-500 group-hover:-translate-y-0.5 group-hover:text-accent-bright" aria-hidden="true" />
      </div>
      <p
        className={clsx(
          'tabular relative mt-4 text-[30px] font-semibold leading-none tracking-[-0.03em] sm:text-[33px]',
          tone === 'positive' ? 'text-positive' : tone === 'negative' ? 'text-negative' : 'text-ink',
        )}
      >
        {value}
      </p>
      <div className="relative mt-3.5 text-xs leading-relaxed text-muted">{children}</div>
      {footer && <div className="relative mt-auto pt-6">{footer}</div>}
      {to && (
        <span className="relative mt-4 inline-flex items-center gap-1 self-start text-[11px] font-medium text-accent-bright opacity-80 transition-opacity duration-300 group-hover:opacity-100">
          {linkLabel ?? 'Ouvrir'}
          <ArrowUpRight size={12} aria-hidden="true" />
        </span>
      )}
    </>
  );
  if (to) {
    return (
      <Link to={to} className={`${className} rounded-t-none focus-visible:ring-2 focus-visible:ring-accent/50`} aria-label={linkLabel ? `${label} — ${linkLabel}` : label}>
        {body}
      </Link>
    );
  }
  return <article className={className}>{body}</article>;
}

function ChangeLine({ change, label }: { change: ReturnType<typeof netWorthChange>; label: string }) {
  if (!change) {
    return <span>Aucun relevé de référence sur cette période.</span>;
  }
  const tone = change.absolute > 0 ? 'text-positive' : change.absolute < 0 ? 'text-negative' : 'text-muted';
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <span className={clsx('tabular font-semibold', tone)}>{formatSignedCurrency(change.absolute)}</span>
      <span className={clsx('tabular font-medium', tone)}>({formatPercent(change.percent, { decimals: 1 })})</span>
      <span className="text-muted">
        · {label} · depuis le {formatDate(change.since, 'short')}
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Objectifs Finary
// ---------------------------------------------------------------------------

const GOAL_STATUS_META: Record<string, { label: string; tone: 'positive' | 'warning' | 'neutral' }> = {
  on_track: { label: 'Sur la bonne voie', tone: 'positive' },
  overfunded: { label: 'Objectif atteint', tone: 'positive' },
  at_risk: { label: 'À surveiller', tone: 'warning' },
  off_track: { label: 'À surveiller', tone: 'warning' },
  behind: { label: 'À surveiller', tone: 'warning' },
};

function goalMoney(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat('fr-FR', { style: 'currency', currency, maximumFractionDigits: 0 }).format(value);
  } catch {
    return formatCurrency(value);
  }
}

function GoalCard({ goal, featured = false }: { goal: Goal; featured?: boolean }) {
  const status = goal.status ? GOAL_STATUS_META[goal.status] : undefined;
  const percent =
    goal.currentAmount !== null && goal.targetAmount !== null && goal.targetAmount > 0
      ? (goal.currentAmount / goal.targetAmount) * 100
      : null;
  const barWidth = percent === null ? 0 : Math.max(0, Math.min(100, percent));
  const details: string[] = [];
  if (goal.kind === 'safety_net') {
    if (goal.currentCoverageMonths !== null && goal.currentCoverageMonths !== undefined && goal.targetCoverageMonths !== null && goal.targetCoverageMonths !== undefined) {
      details.push(`${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(goal.currentCoverageMonths)} mois couverts sur ${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(goal.targetCoverageMonths)} mois`);
    }
    if (goal.monthlyExpenses !== null && goal.monthlyExpenses !== undefined) {
      details.push(`Dépenses mensuelles : ${goalMoney(goal.monthlyExpenses, goal.currency)}`);
    }
  } else {
    if (goal.targetDate) details.push(`Échéance : ${formatDate(goal.targetDate, 'month')}`);
    if (goal.monthlyContribution !== null && goal.monthlyContribution !== undefined && goal.monthlyContribution > 0) {
      details.push(`Versement prévu : ${goalMoney(goal.monthlyContribution, goal.currency)} / mois`);
    }
  }
  if (percent === null && goal.kind === 'safety_net' && goal.currentCoverageMonths === null) {
    details.push('Progression non calculable avec les données Finary.');
  }

  return (
    <article
      className={clsx(
        'relative flex h-full flex-col overflow-hidden rounded-[22px] border bg-gradient-to-br from-accent/[0.10] via-white/[0.02] to-transparent p-5 transition-all duration-500 hover:border-accent/45 sm:p-6',
        featured
          ? 'border-accent/45 bg-accent/[0.08] shadow-[0_18px_50px_-24px_rgb(var(--accent)/0.65)] md:col-span-2 xl:col-span-1 xl:row-span-2'
          : 'border-accent/20',
      )}
    >
      <div className="pointer-events-none absolute -right-12 -top-16 h-40 w-40 rounded-full bg-accent/[0.12] blur-3xl" aria-hidden="true" />
      <header className="relative flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/30 bg-accent/10 text-accent-bright">
            <Target size={18} strokeWidth={1.8} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="section-kicker">{GOAL_KIND_META[goal.kind]}</p>
            <h3 className="mt-1 text-balance text-base font-semibold leading-snug tracking-[-0.01em] text-ink">{goal.name}</h3>
          </div>
        </div>
        {status && (
          <Badge tone={status.tone} className="shrink-0">
            {status.label}
          </Badge>
        )}
      </header>

      <div className="relative mt-5">
        {goal.currentAmount !== null ? (
          <p className="tabular text-[26px] font-semibold leading-none tracking-[-0.03em] text-ink">
            {goalMoney(goal.currentAmount, goal.currency)}
            {goal.targetAmount !== null && (
              <span className="ml-2 text-sm font-normal text-muted">/ {goalMoney(goal.targetAmount, goal.currency)}</span>
            )}
          </p>
        ) : (
          <p className="text-sm text-muted">Montant actuel non renseigné dans Finary.</p>
        )}
        {percent !== null && (
          <div className="mt-4">
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.07]" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(barWidth)} aria-label={`Progression de l’objectif ${goal.name}`}>
              <div className="h-full rounded-full bg-accent-gradient transition-all duration-700" style={{ width: `${barWidth}%` }} />
            </div>
            <p className="tabular mt-2 text-[11px] font-medium text-accent-bright">
              {formatPercent(percent, { decimals: percent >= 100 ? 0 : 1, signed: false })} de l’objectif
            </p>
          </div>
        )}
      </div>

      {details.length > 0 && (
        <ul className="relative mt-4 space-y-1 text-[11px] leading-relaxed text-muted">
          {details.map((detail) => (
            <li key={detail}>{detail}</li>
          ))}
        </ul>
      )}
    </article>
  );
}

function goalProgress(goal: Goal): number {
  if (goal.currentAmount !== null && goal.targetAmount !== null && goal.targetAmount > 0) {
    return (goal.currentAmount / goal.targetAmount) * 100;
  }
  if (
    goal.currentCoverageMonths !== null &&
    goal.currentCoverageMonths !== undefined &&
    goal.targetCoverageMonths !== null &&
    goal.targetCoverageMonths !== undefined &&
    goal.targetCoverageMonths > 0
  ) {
    return (goal.currentCoverageMonths / goal.targetCoverageMonths) * 100;
  }
  return -1;
}

function GoalsSection() {
  const { finance } = useApp();
  if (finance.goals.length === 0) return null;
  // Projets de vie (ex. « 1 Million € d'actif ») en premier, puis progression décroissante.
  const sortedGoals = [...finance.goals].sort((a, b) => {
    const aLife = a.kind === 'life_project' ? 0 : 1;
    const bLife = b.kind === 'life_project' ? 0 : 1;
    if (aLife !== bLife) return aLife - bLife;
    return goalProgress(b) - goalProgress(a);
  });
  return (
    <section aria-label="Objectifs" className="animate-rise">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="section-kicker">Objectifs</p>
          <h2 className="mt-2 text-2xl font-semibold tracking-[-0.02em] text-ink sm:text-[28px]">Vos objectifs</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            {finance.sourceLabel === 'Finary' ? 'Objectifs et progression calculés par Finary, actualisés à chaque synchronisation.' : 'Objectifs enregistrés avec les données affichées.'}
          </p>
        </div>
      </div>
      <div className="stagger mt-7 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {sortedGoals.map((goal, index) => (
          <GoalCard key={goal.id} goal={goal} featured={index === 0} />
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Widgets
// ---------------------------------------------------------------------------

const WIDGET_ICONS: Record<WidgetId, LucideIcon> = {
  appointments: CalendarClock,
  tasks: ListTodo,
  emails: Mail,
  news: Newspaper,
  automations: Zap,
};

const WIDGET_LINKS: Record<WidgetId, { to: string; label: string }> = {
  appointments: { to: '/agenda', label: 'l’agenda' },
  tasks: { to: '/agenda', label: 'les tâches' },
  emails: { to: '/emails', label: 'le module Emails' },
  news: { to: '/actualites', label: 'les actualités' },
  automations: { to: '/automatisations', label: 'les automatisations' },
};

function AppointmentsWidget() {
  const { events } = useApp();
  const today = todayISO();
  const upcoming = useMemo(
    () =>
      [...events]
        .filter((event) => event.date >= today)
        .sort((a, b) => `${a.date} ${a.startTime ?? '99:99'}`.localeCompare(`${b.date} ${b.startTime ?? '99:99'}`))
        .slice(0, 3),
    [events, today],
  );

  if (upcoming.length === 0) {
    return (
      <EmptyState
        compact
        icon={CalendarDays}
        title="Aucun rendez-vous à venir"
        description="Ajoutez un événement pour le retrouver ici."
        action={
          <Link to="/agenda" className="link-accent text-xs">
            Ouvrir l’agenda
          </Link>
        }
      />
    );
  }

  return (
    <ul className="space-y-0.5">
      {upcoming.map((event) => {
        const date = parseISODate(event.date);
        return (
          <li key={event.id} className="group/row -mx-2 flex items-center gap-3.5 rounded-2xl px-2 py-3 transition-colors duration-300 hover:bg-white/[0.035]">
            <span className="flex w-11 shrink-0 flex-col items-center leading-none">
              <span className="tabular text-lg font-semibold text-ink">{date.getDate()}</span>
              <span className="mt-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-accent-bright/90">
                {new Intl.DateTimeFormat('fr-FR', { month: 'short' }).format(date).replace('.', '')}
              </span>
            </span>
            <span className="h-8 w-px shrink-0 bg-white/[0.07]" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium text-ink">{event.title}</span>
              <span className="mt-0.5 block truncate text-[11px] text-muted">
                {event.date === today ? 'Aujourd’hui' : formatDate(event.date, 'short')}
                {event.startTime ? ` · ${event.startTime}` : ' · Toute la journée'}
                {event.location ? ` · ${event.location}` : ''}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 } as const;

function TasksWidget() {
  const { tasks, setTasks } = useApp();
  const openTasks = useMemo(
    () =>
      tasks
        .filter((task) => !task.done)
        .sort((a, b) => {
          const byPriority = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
          if (byPriority !== 0) return byPriority;
          return (a.dueDate ?? '9999-99-99').localeCompare(b.dueDate ?? '9999-99-99');
        })
        .slice(0, 4),
    [tasks],
  );

  const toggle = (id: string) => {
    setTasks((previous) => previous.map((task) => (task.id === id ? { ...task, done: !task.done } : task)));
  };

  if (openTasks.length === 0) {
    return (
      <EmptyState
        compact
        icon={ListTodo}
        title="Aucune tâche prioritaire"
        description="Ajoutez une tâche dans l’agenda pour la suivre ici."
        action={
          <Link to="/agenda" className="link-accent text-xs">
            Ouvrir les tâches
          </Link>
        }
      />
    );
  }

  return (
    <ul className="space-y-0.5">
      {openTasks.map((task) => (
        <li key={task.id} className="-mx-2 flex items-start gap-3 rounded-2xl px-2 py-3 transition-colors duration-300 hover:bg-white/[0.035]">
          <button
            type="button"
            onClick={() => toggle(task.id)}
            className="mt-0.5 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md border border-white/[0.18] bg-transparent transition-all duration-200 hover:border-accent hover:bg-accent/10 focus-visible:ring-2 focus-visible:ring-accent/50"
            aria-label={`Marquer « ${task.title} » comme terminée`}
          />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium leading-snug text-ink">{task.title}</span>
            <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
              <Badge tone={task.priority === 'high' ? 'negative' : task.priority === 'medium' ? 'warning' : 'neutral'} className="!px-2 !py-0.5 !text-[10px]">
                {PRIORITY_META[task.priority]}
              </Badge>
              {task.dueDate && <span>Échéance {formatDate(task.dueDate, 'short')}</span>}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function EmailsWidget() {
  return (
    <EmptyState
      compact
      icon={Mail}
      title="Boîte email non connectée"
      description="Aucun message n’est simulé. La connexion se fera par un backend sécurisé."
      action={
        <Link to="/emails" className="link-accent text-xs">
          Voir le module Emails
        </Link>
      }
    />
  );
}

function NewsWidget() {
  const { news } = useApp();
  const items = useMemo(
    () => [...news.items].sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '')).slice(0, 3),
    [news.items],
  );

  if (items.length === 0) {
    return (
      <EmptyState
        compact
        icon={Newspaper}
        title="Aucun flux chargé"
        description="Actualisez vos sources RSS pour afficher les dernières actualités."
        action={
          <Link to="/actualites" className="link-accent text-xs">
            Ouvrir Actualités
          </Link>
        }
      />
    );
  }

  return (
    <ul className="space-y-0.5">
      {items.map((item) => (
        <li key={item.id}>
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="group -mx-2 block rounded-2xl px-2 py-3 transition-colors duration-300 hover:bg-white/[0.035] focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <span className="line-clamp-2 text-[13px] font-medium leading-snug text-ink transition-colors group-hover:text-accent-bright">{item.title}</span>
            <span className="mt-1 block truncate text-[11px] text-muted">
              {item.sourceName} · {item.publishedAt ? formatTimeAgo(item.publishedAt) : 'Date inconnue'}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function AutomationsWidget() {
  const { automations } = useApp();
  const recentRuns = useMemo(
    () =>
      automations
        .flatMap((automation) => automation.history.map((run) => ({ ...run, automationName: automation.name })))
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 3),
    [automations],
  );

  if (automations.length === 0) {
    return (
      <EmptyState
        compact
        icon={Zap}
        title="Aucune automatisation"
        description="Ajoutez l’URL d’un webhook n8n pour déclencher vos workflows depuis l’application."
        action={
          <Link to="/automatisations" className="link-accent text-xs">
            Configurer n8n
          </Link>
        }
      />
    );
  }

  if (recentRuns.length === 0) {
    return (
      <EmptyState
        compact
        icon={Zap}
        title="Aucune exécution enregistrée"
        description="Lancez une automatisation pour voir son historique ici."
        action={
          <Link to="/automatisations" className="link-accent text-xs">
            Ouvrir les automatisations
          </Link>
        }
      />
    );
  }

  return (
    <ul className="space-y-0.5">
      {recentRuns.map((run) => (
        <li key={run.id} className="-mx-2 flex items-start gap-3 rounded-2xl px-2 py-3 transition-colors duration-300 hover:bg-white/[0.035]">
          <span
            className={clsx(
              'mt-1.5 h-2 w-2 shrink-0 rounded-full',
              run.status === 'success' ? 'bg-positive' : 'bg-negative',
            )}
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium text-ink">{run.automationName}</span>
            <span className="mt-0.5 block truncate text-[11px] text-muted">
              {run.status === 'success' ? 'Réussie' : 'En erreur'} · {formatTimeAgo(run.at)} · {run.durationMs} ms
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function renderWidgetBody(id: WidgetId) {
  switch (id) {
    case 'appointments':
      return <AppointmentsWidget />;
    case 'tasks':
      return <TasksWidget />;
    case 'emails':
      return <EmailsWidget />;
    case 'news':
      return <NewsWidget />;
    case 'automations':
      return <AutomationsWidget />;
  }
}

function WidgetCard({
  id,
  customize,
  isFirst,
  isLast,
  onMoveUp,
  onMoveDown,
  onToggleSize,
  onHide,
}: {
  id: WidgetId;
  customize: boolean;
  isFirst: boolean;
  isLast: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onToggleSize: () => void;
  onHide: () => void;
}) {
  const { settings } = useApp();
  const widget = settings.dashboard.widgets.find((item) => item.id === id);
  const Icon = WIDGET_ICONS[id];
  const isWide = widget?.size === 'wide';

  return (
    <section
      className={clsx(
        'group flex h-full flex-col rounded-[26px] p-5 transition-all duration-500 sm:p-6',
        customize ? 'bg-accent/[0.055] ring-1 ring-accent/25' : 'bg-white/[0.02] hover:-translate-y-0.5 hover:bg-white/[0.04]',
      )}
    >
      <header className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <Icon size={17} strokeWidth={1.7} className="shrink-0 text-accent-bright/85 transition-transform duration-500 group-hover:scale-110" aria-hidden="true" />
          <h3 className="section-title truncate">{WIDGET_LABELS[id]}</h3>
        </div>
        {customize ? (
          <div className="flex shrink-0 items-center gap-0.5">
            <button type="button" onClick={onMoveUp} disabled={isFirst} className="btn-icon h-7 w-7" aria-label={`Déplacer « ${WIDGET_LABELS[id]} » vers le haut`} title="Monter">
              <ArrowUp size={14} aria-hidden="true" />
            </button>
            <button type="button" onClick={onMoveDown} disabled={isLast} className="btn-icon h-7 w-7" aria-label={`Déplacer « ${WIDGET_LABELS[id]} » vers le bas`} title="Descendre">
              <ArrowDown size={14} aria-hidden="true" />
            </button>
            <button type="button" onClick={onToggleSize} className="btn-icon h-7 w-7" aria-label={isWide ? 'Réduire la taille du widget' : 'Agrandir le widget'} title={isWide ? 'Taille standard' : 'Taille large'}>
              {isWide ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
            </button>
            <button type="button" onClick={onHide} className="btn-icon h-7 w-7 hover:text-negative" aria-label={`Masquer « ${WIDGET_LABELS[id]} »`} title="Masquer">
              <EyeOff size={14} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <Link
            to={WIDGET_LINKS[id].to}
            className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-muted/75 transition-all duration-300 hover:bg-white/[0.05] hover:text-accent-bright focus-visible:ring-2 focus-visible:ring-accent/50"
            aria-label={`Ouvrir ${WIDGET_LINKS[id].label}`}
          >
            Voir <ArrowUpRight size={13} aria-hidden="true" />
          </Link>
        )}
      </header>
      <div className="mt-4 flex min-h-0 flex-1 flex-col">{renderWidgetBody(id)}</div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Page Dashboard
// ---------------------------------------------------------------------------

export default function Dashboard() {
  const { settings, finance, updateSettings, loadDemoFinance, toast } = useApp();
  const now = useNow(30_000);
  const [period, setPeriod] = useState<Period>('1y');
  const [customize, setCustomize] = useState(false);

  const hasData = hasFinanceData(finance);
  const summary = useMemo(() => netWorthSummary(finance), [finance]);
  const portfolio = useMemo(() => portfolioStats(finance.holdings), [finance.holdings]);
  const monthlyCharges = useMemo(() => finance.liabilities.reduce((sum, item) => sum + (item.monthlyPayment ?? 0), 0), [finance.liabilities]);
  const allocation = useMemo(() => assetAllocation(finance), [finance]);
  const allocationSum = useMemo(() => allocationTotal(allocation), [allocation]);
  const nwSeries = useMemo(() => netWorthSeries(finance, period, now), [finance, period, now]);
  const pfSeries = useMemo(() => portfolioSeries(finance, period, now), [finance, period, now]);
  const nwChange = useMemo(() => netWorthChange(finance, period, now), [finance, period, now]);
  const pfChange = useMemo(() => portfolioChange(finance, period, now), [finance, period, now]);
  const periodLabel = PERIODS.find((item) => item.id === period)?.label ?? '';

  const widgets = settings.dashboard.widgets;
  const visibleWidgets = widgets.filter((widget) => widget.visible);
  const hiddenWidgets = widgets.filter((widget) => !widget.visible);

  const saveWidgets = (next: WidgetConfig[]) => {
    updateSettings({ dashboard: { widgets: next } });
  };

  const moveWidget = (id: WidgetId, direction: -1 | 1) => {
    const visible = widgets.filter((widget) => widget.visible);
    const index = visible.findIndex((widget) => widget.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= visible.length) return;
    const reordered = [...visible];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    saveWidgets([...reordered, ...widgets.filter((widget) => !widget.visible)]);
  };

  const toggleWidgetSize = (id: WidgetId) => {
    saveWidgets(widgets.map((widget) => (widget.id === id ? { ...widget, size: widget.size === 'wide' ? 'normal' : 'wide' } : widget)));
  };

  const setWidgetVisibility = (id: WidgetId, visible: boolean) => {
    saveWidgets(widgets.map((widget) => (widget.id === id ? { ...widget, visible } : widget)));
  };

  const resetWidgets = () => {
    saveWidgets(DEFAULT_WIDGETS.map((widget) => ({ ...widget })));
  };

  const handleLoadDemo = () => {
    loadDemoFinance();
    toast('Données de démonstration (fictives) chargées. Un bandeau vous le rappelle en permanence.', 'info');
  };

  return (
    <div className="space-y-12 lg:space-y-16">
      {/* En-tête */}
      <header className="relative animate-fade-up">
        <div className="pointer-events-none absolute -left-16 -top-28 -z-10 h-80 w-80 animate-glow-breathe rounded-full bg-accent/[0.13] blur-3xl" aria-hidden="true" />
        <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <p className="flex items-center gap-2.5 text-[11px] font-semibold uppercase tracking-[0.26em] text-accent-bright">
              <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-accent-bright" aria-hidden="true" />
              Centre de contrôle
            </p>
            <h1 className="mt-4 text-[46px] font-semibold leading-[0.95] tracking-[-0.045em] sm:text-6xl lg:text-[70px]">
              <span className="text-gradient-accent">{settings.assistantName}</span>
            </h1>
            <p className="mt-4 text-sm text-muted/90 sm:text-[15px]">{settings.tagline}</p>
            <p className="mt-8 max-w-2xl text-balance text-xl font-medium leading-snug text-ink sm:text-2xl">
              {greeting(now)}, que puis-je faire pour vous aujourd’hui ?
            </p>
            <nav className="mt-6 flex flex-wrap gap-2" aria-label="Accès rapides">
              <Link
                to="/patrimoine?vue=operations"
                className="chip !px-3 !py-1.5 !text-xs hover:border-accent/50 hover:text-ink"
              >
                <CreditCard size={14} aria-hidden="true" />
                Crédits{finance.liabilities.length > 0 ? ` (${finance.liabilities.length})` : ''}
                <ArrowUpRight size={12} aria-hidden="true" />
              </Link>
              <Link
                to="/patrimoine?vue=investissements"
                className="chip !px-3 !py-1.5 !text-xs hover:border-accent/50 hover:text-ink"
              >
                <TrendingUp size={14} aria-hidden="true" />
                Investissements{finance.holdings.length > 0 ? ` (${finance.holdings.length})` : ''}
                <ArrowUpRight size={12} aria-hidden="true" />
              </Link>
              <Link
                to="/patrimoine"
                className="chip !px-3 !py-1.5 !text-xs hover:border-accent/50 hover:text-ink"
              >
                <Landmark size={14} aria-hidden="true" />
                Patrimoine
                <ArrowUpRight size={12} aria-hidden="true" />
              </Link>
            </nav>
          </div>
          <div className="flex flex-wrap items-center gap-3 lg:flex-col lg:items-end lg:pb-1">
            <div className="inline-flex items-center gap-2.5 text-xs text-muted">
              <CalendarDays size={15} className="text-accent-bright" aria-hidden="true" />
              <span className="first-letter:uppercase">{formatLongDate(now)}</span>
              <span className="text-border">·</span>
              <span className="tabular">{formatTime(now)}</span>
            </div>
            {finance.demoMode && (
              <Badge tone="warning">
                <FlaskConical size={12} aria-hidden="true" />
                Données de démonstration
              </Badge>
            )}
          </div>
        </div>
      </header>

      {/* Onboarding */}
      {!hasData && (
        <section className="panel-soft relative overflow-hidden p-6 sm:p-9 lg:p-10">
          <div className="pointer-events-none absolute -left-24 -top-28 h-72 w-72 animate-glow-breathe rounded-full bg-accent/10 blur-3xl" aria-hidden="true" />
          <div className="relative flex flex-col gap-8 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-2xl">
              <span className="inline-flex text-accent-bright" aria-hidden="true">
                <Sparkles size={22} strokeWidth={1.6} />
              </span>
              <h2 className="mt-4 text-balance text-2xl font-semibold tracking-[-0.02em] text-ink sm:text-[28px]">Votre centre de contrôle est prêt.</h2>
              <p className="mt-3 text-sm leading-relaxed text-muted">
                Connectez Finary depuis Patrimoine pour synchroniser vos actifs, crédits et objectifs. Aucun chiffre n’est inventé : tant qu’aucune donnée n’est disponible, les indicateurs restent vides.
              </p>
              <div className="mt-6 flex flex-wrap gap-2.5">
                <Link to="/patrimoine" className="btn-primary">
                  <Plus size={16} aria-hidden="true" />
                  Ouvrir Patrimoine
                </Link>
                <button type="button" onClick={handleLoadDemo} className="btn-secondary">
                  <FlaskConical size={16} aria-hidden="true" />
                  Charger la démonstration
                </button>
              </div>
              <p className="mt-4 text-[11px] leading-relaxed text-muted/75">
                La démonstration charge des montants et un historique fictifs, signalés par un bandeau permanent. Vous pouvez les effacer à tout moment.
              </p>
            </div>
            <div className="hidden shrink-0 xl:block" aria-hidden="true">
              <div className="relative flex h-44 w-44 animate-float-soft items-center justify-center">
                <span className="absolute inset-0 animate-glow-breathe rounded-full border border-accent/20" />
                <span className="absolute inset-5 rounded-full border border-accent/15" />
                <span className="absolute inset-10 rounded-full border border-accent/10" />
                <Landmark size={34} strokeWidth={1.3} className="text-accent-bright" />
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Indicateurs */}
      <section aria-label="Indicateurs financiers" className="stagger grid gap-x-8 gap-y-10 sm:grid-cols-2 xl:grid-cols-4 xl:gap-x-12">
        <KpiCard
          icon={Landmark}
          label="Patrimoine net"
          value={hasData ? formatCurrency(summary.netWorth) : '—'}
          to="/patrimoine"
          linkLabel="Voir le patrimoine"
          footer={nwSeries.length >= 2 ? <Sparkline data={nwSeries} /> : <p className="text-[11px] text-muted/70">Aucun historique à tracer pour l’instant.</p>}
        >
          {hasData ? <ChangeLine change={nwChange} label={periodLabel} /> : <span>Saisissez vos actifs et crédits pour calculer votre patrimoine.</span>}
        </KpiCard>

        <KpiCard
          icon={TrendingUp}
          label="Portefeuille d’investissements"
          value={finance.holdings.length > 0 ? formatCurrency(portfolio.value) : '—'}
          to="/patrimoine?vue=investissements"
          linkLabel="Voir les investissements"
          footer={pfSeries.length >= 2 ? <Sparkline data={pfSeries} /> : <p className="text-[11px] text-muted/70">Aucun historique de portefeuille à tracer.</p>}
        >
          {finance.holdings.length > 0 ? (
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span>Coût d’acquisition {formatCurrency(portfolio.invested)}</span>
              <span className="text-border">·</span>
              <span className={clsx('tabular font-semibold', portfolio.gain > 0 ? 'text-positive' : portfolio.gain < 0 ? 'text-negative' : 'text-muted')}>
                {formatSignedCurrency(portfolio.gain)}
              </span>
              <span className={clsx('tabular font-medium', portfolio.gain > 0 ? 'text-positive' : portfolio.gain < 0 ? 'text-negative' : 'text-muted')}>
                ({formatPercent(portfolio.performance, { decimals: 1 })})
              </span>
            </span>
          ) : (
            <span>Aucun actif saisi. Ajoutez vos actions, ETF, crypto, SCPI, immobilier ou épargne investie.</span>
          )}
        </KpiCard>

        <KpiCard
          icon={CreditCard}
          label="Dettes"
          value={finance.liabilities.length > 0 ? formatCurrency(summary.liabilities) : '—'}
          to="/patrimoine?vue=operations"
          linkLabel="Voir les crédits"
        >
          {finance.liabilities.length > 0 ? (
            <span className="flex flex-col gap-1">
              <span>
                {finance.liabilities.length} crédit{finance.liabilities.length > 1 ? 's' : ''} enregistré{finance.liabilities.length > 1 ? 's' : ''}.
              </span>
              <span>
                {monthlyCharges > 0 ? `Charges mensuelles : ${formatCurrency(monthlyCharges)}` : 'Aucune mensualité renseignée.'}
              </span>
            </span>
          ) : (
            <span>Aucun crédit enregistré. Ouvrez la page Crédits pour le détail et l’échéancier.</span>
          )}
        </KpiCard>

        <KpiCard
          icon={Wallet}
          label="Performance des investissements"
          value={portfolio.performance !== null ? formatPercent(portfolio.performance) : '—'}
          tone={portfolio.performance === null ? 'default' : portfolio.performance >= 0 ? 'positive' : 'negative'}
          to="/patrimoine?vue=investissements"
          linkLabel="Voir les investissements"
          footer={nwSeries.length >= 2 ? <Sparkline data={nwSeries} tone={nwChange && nwChange.absolute < 0 ? 'negative' : nwChange && nwChange.absolute > 0 ? 'positive' : 'accent'} /> : <p className="text-[11px] text-muted/70">Ajoutez des relevés pour suivre la variation.</p>}
        >
          {portfolio.performance !== null ? (
            <span className="flex flex-col gap-1">
              <span>
                Plus-value latente des investissements :{' '}
                <span className={clsx('tabular font-semibold', portfolio.gain >= 0 ? 'text-positive' : 'text-negative')}>{formatSignedCurrency(portfolio.gain)}</span>
              </span>
              <span>
                Patrimoine sur {periodLabel} :{' '}
                {pfChange ? (
                  <>
                    <span className={clsx('tabular font-semibold', pfChange.absolute >= 0 ? 'text-positive' : 'text-negative')}>{formatSignedCurrency(pfChange.absolute)}</span>{' '}
                    <span className="tabular">({formatPercent(pfChange.percent, { decimals: 1 })})</span>
                  </>
                ) : (
                  'aucun relevé de référence'
                )}
              </span>
            </span>
          ) : (
            <span>La performance apparaît dès qu’un actif avec un prix moyen d’achat est saisi.</span>
          )}
        </KpiCard>
      </section>

      {/* Objectifs Finary */}
      <GoalsSection />

      {/* Graphiques */}
      <section className="panel-soft grid animate-rise overflow-hidden xl:grid-cols-[1.85fr_1fr]">
        <div className="min-w-0 p-6 sm:p-8 lg:p-9">
          <EvolutionChart
            embedded
            title="Évolution du patrimoine"
            subtitle="Patrimoine net aux dates de vos relevés. Le point du jour utilise vos données actuelles."
            data={nwSeries}
            period={period}
            onPeriodChange={setPeriod}
            emptyTitle="Pas encore d’historique"
            emptyDescription="Synchronisez Finary (ou chargez la démonstration) pour créer un historique de valorisation. Deux points suffisent pour tracer une courbe."
            emptyAction={
              <Link to="/patrimoine" className="btn-secondary !py-2 !text-xs">
                Voir le patrimoine
              </Link>
            }
          />
        </div>

        <div className="flex min-w-0 flex-col border-t border-white/[0.055] p-6 sm:p-8 lg:p-9 xl:border-l xl:border-t-0">
          <div>
            <h2 className="section-title">Répartition du patrimoine</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">Actifs bruts par catégorie, hors dettes.</p>
          </div>
          <div className="mt-5 flex flex-1 flex-col">
            <AllocationChart
              data={allocation}
              total={allocationSum}
              emptyDescription="Ajoutez un actif pour voir la répartition de votre patrimoine."
            />
          </div>
        </div>
      </section>

      {/* Organisation personnelle */}
      <section aria-label="Organisation personnelle" className="animate-rise">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="section-kicker">Organisation</p>
            <h2 className="mt-2 text-2xl font-semibold tracking-[-0.02em] text-ink sm:text-[28px]">Votre espace du jour</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {customize && (
              <>
                <button type="button" onClick={resetWidgets} className="btn-secondary !px-3 !py-2 !text-xs">
                  Réinitialiser
                </button>
                <button type="button" onClick={() => setCustomize(false)} className="btn-primary !px-3.5 !py-2 !text-xs">
                  Terminer
                </button>
              </>
            )}
            {!customize && (
              <button type="button" onClick={() => setCustomize(true)} className="btn-secondary !px-3.5 !py-2 !text-xs">
                <SlidersHorizontal size={14} aria-hidden="true" />
                Personnaliser
              </button>
            )}
          </div>
        </div>

        {customize && (
          <p className="mt-4 text-xs leading-relaxed text-muted">
            Réorganisez les widgets avec les flèches, changez leur taille ou masquez-les. La disposition est enregistrée automatiquement dans ce navigateur.
          </p>
        )}

        {visibleWidgets.length === 0 ? (
          <div className="panel-soft mt-6">
            <EmptyState
              icon={EyeOff}
              title="Tous les widgets sont masqués"
              description="Réinitialisez la disposition ou réaffichez les widgets depuis la personnalisation."
              action={
                <button type="button" onClick={resetWidgets} className="btn-secondary !py-2 !text-xs">
                  Réinitialiser la disposition
                </button>
              }
              compact
            />
          </div>
        ) : (
          <div className="stagger mt-7 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {visibleWidgets.map((widget, index) => (
              <div key={widget.id} className={clsx('min-w-0', widget.size === 'wide' && 'md:col-span-2')}>
                <WidgetCard
                  id={widget.id}
                  customize={customize}
                  isFirst={index === 0}
                  isLast={index === visibleWidgets.length - 1}
                  onMoveUp={() => moveWidget(widget.id, -1)}
                  onMoveDown={() => moveWidget(widget.id, 1)}
                  onToggleSize={() => toggleWidgetSize(widget.id)}
                  onHide={() => setWidgetVisibility(widget.id, false)}
                />
              </div>
            ))}
          </div>
        )}

        {customize && hiddenWidgets.length > 0 && (
          <div className="mt-6 border-t border-dashed border-white/10 pt-5">
            <p className="section-kicker mb-3">Widgets masqués</p>
            <div className="flex flex-wrap gap-2">
              {hiddenWidgets.map((widget) => (
                <button key={widget.id} type="button" onClick={() => setWidgetVisibility(widget.id, true)} className="chip hover:border-accent/50 hover:text-ink">
                  <Eye size={13} aria-hidden="true" />
                  Afficher · {WIDGET_LABELS[widget.id]}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      <p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted/70">
        <TrendingUp size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
        Indicateurs calculés uniquement à partir de vos saisies. Aucun cours de marché en temps réel n’est utilisé.
      </p>
    </div>
  );
}
