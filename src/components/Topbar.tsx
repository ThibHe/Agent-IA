import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import clsx from 'clsx';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CalendarClock,
  FlaskConical,
  ListTodo,
  Menu,
  MessageSquare,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useNow } from '../hooks/useNow';
import { formatDate, formatLongDate, formatTime, todayISO } from '../lib/format';
import type { AiStatus } from '../types';
import { LogoMark } from './Logo';

const AI_STATUS_META: Record<AiStatus, { label: string; shortLabel: string; dot: string; badge: string; pulse?: boolean }> = {
  not_configured: {
    label: 'IA non configurée',
    shortLabel: 'IA',
    dot: 'bg-muted/70',
    badge: 'border-border bg-white/[0.03] text-muted',
  },
  unverified: {
    label: 'IA à tester',
    shortLabel: 'IA',
    dot: 'bg-amber-400',
    badge: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
  },
  connected: {
    label: 'IA connectée',
    shortLabel: 'IA',
    dot: 'bg-positive',
    badge: 'border-positive/30 bg-positive/10 text-positive',
    pulse: true,
  },
  error: {
    label: 'IA indisponible',
    shortLabel: 'IA',
    dot: 'bg-negative',
    badge: 'border-negative/30 bg-negative/10 text-negative',
  },
};

interface NotificationEntry {
  id: string;
  title: string;
  detail?: string;
  to: string;
  icon: LucideIcon;
  tone: 'warning' | 'danger' | 'accent';
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function Topbar({ onOpenChat, onOpenMobileNav }: { onOpenChat: () => void; onOpenMobileNav: () => void }) {
  const { settings, finance, tasks, events, news } = useApp();
  const location = useLocation();
  const now = useNow(15_000);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const aiMeta = AI_STATUS_META[settings.ai.status] ?? AI_STATUS_META.not_configured;

  useEffect(() => {
    setNotificationsOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!notificationsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNotificationsOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [notificationsOpen]);

  const notifications = useMemo<NotificationEntry[]>(() => {
    const items: NotificationEntry[] = [];
    const today = todayISO();

    if (finance.demoMode) {
      items.push({
        id: 'demo',
        title: 'Mode démonstration actif',
        detail: 'Les montants et l’historique affichés sont fictifs.',
        to: '/parametres?focus=donnees',
        icon: FlaskConical,
        tone: 'warning',
      });
    }

    const overdueTasks = tasks
      .filter((task) => !task.done && task.dueDate && task.dueDate <= today)
      .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));
    for (const task of overdueTasks.slice(0, 3)) {
      items.push({
        id: `task_${task.id}`,
        title: `Tâche à faire : ${task.title}`,
        detail: task.dueDate === today ? 'Échéance aujourd’hui' : `Échéance dépassée (${formatDate(task.dueDate as string)})`,
        to: '/agenda',
        icon: ListTodo,
        tone: 'warning',
      });
    }

    const todayEvents = events
      .filter((event) => event.date === today)
      .sort((a, b) => (a.startTime ?? '99:99').localeCompare(b.startTime ?? '99:99'));
    for (const event of todayEvents.slice(0, 2)) {
      items.push({
        id: `event_${event.id}`,
        title: `Aujourd’hui : ${event.title}`,
        detail: event.startTime ? `À ${event.startTime}${event.location ? ` · ${event.location}` : ''}` : 'Toute la journée',
        to: '/agenda',
        icon: CalendarClock,
        tone: 'accent',
      });
    }

    if (settings.ai.status === 'error') {
      items.push({
        id: 'ai_error',
        title: 'Connexion IA en erreur',
        detail: settings.ai.error ?? 'Le point de terminaison IA n’a pas répondu correctement.',
        to: '/parametres?focus=ia',
        icon: AlertTriangle,
        tone: 'danger',
      });
    }

    const feedErrors = Object.keys(news.errors).length;
    if (feedErrors > 0) {
      items.push({
        id: 'rss_errors',
        title: `${feedErrors} flux d’actualités en erreur`,
        detail: 'Ouvrez Actualités pour voir le détail ou configurer un proxy RSS.',
        to: '/actualites',
        icon: AlertTriangle,
        tone: 'warning',
      });
    }

    return items;
  }, [finance.demoMode, tasks, events, settings.ai.status, settings.ai.error, news.errors]);

  return (
    <header className="sticky top-0 z-30 flex h-[72px] items-center gap-2 border-b border-white/[0.05] bg-base/55 px-4 backdrop-blur-2xl sm:gap-3 sm:px-8 lg:px-12">
      <button type="button" onClick={onOpenMobileNav} className="btn-icon lg:hidden" aria-label="Ouvrir le menu de navigation">
        <Menu size={20} aria-hidden="true" />
      </button>

      <div className="flex min-w-0 items-center gap-2.5 lg:hidden">
        <LogoMark className="h-9 w-9 shrink-0" />
        <span className="max-w-[86px] truncate text-sm font-semibold tracking-wide text-ink sm:max-w-[180px] sm:text-base">
          {settings.assistantName}
        </span>
      </div>

      <div className="hidden min-w-0 flex-1 xl:block">
        <p className="truncate text-[13px] text-muted">
          <span className="font-medium text-ink/80">{capitalize(formatLongDate(now))}</span>
          <span className="mx-2 text-border">·</span>
          <span className="tabular">{formatTime(now)}</span>
        </p>
      </div>
      <div className="flex-1 xl:hidden" />

      <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
        <Link
          to="/parametres?focus=ia"
          className={clsx('inline-flex h-9 items-center gap-2 rounded-full border px-2 text-xs font-medium transition-all duration-300 hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-accent/50 md:px-3.5', aiMeta.badge)}
          aria-label={`Statut de l’IA : ${aiMeta.label}. Ouvrir les paramètres de connexion IA.`}
          title={settings.ai.error ? `${aiMeta.label} — ${settings.ai.error}` : aiMeta.label}
        >
          <span className="relative flex h-2 w-2" aria-hidden="true">
            {aiMeta.pulse && <span className={clsx('absolute inline-flex h-full w-full animate-ping-slow rounded-full opacity-60', aiMeta.dot)} />}
            <span className={clsx('relative inline-flex h-2 w-2 rounded-full', aiMeta.dot)} />
          </span>
          <span className="hidden md:inline">{aiMeta.label}</span>
        </Link>

        <div className="relative">
          <button
            type="button"
            onClick={() => setNotificationsOpen((value) => !value)}
            className={clsx('btn-icon relative', notificationsOpen && 'bg-white/[0.07] text-ink')}
            aria-label={notifications.length > 0 ? `Notifications : ${notifications.length} élément(s)` : 'Notifications : aucune'}
            aria-haspopup="true"
            aria-expanded={notificationsOpen}
          >
            <Bell size={18} aria-hidden="true" />
            {notifications.length > 0 && (
              <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold leading-none text-white">
                {notifications.length > 9 ? '9+' : notifications.length}
              </span>
            )}
          </button>

          {notificationsOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setNotificationsOpen(false)} aria-hidden="true" />
              <div className="fixed left-3 right-3 top-[80px] z-50 animate-scale-in overflow-hidden rounded-[26px] border border-white/[0.08] bg-[#111117]/95 shadow-2xl backdrop-blur-xl sm:absolute sm:left-auto sm:right-0 sm:top-[calc(100%+12px)] sm:w-[370px]">
                <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
                  <p className="text-sm font-semibold text-ink">Notifications</p>
                  <span className="text-[11px] text-muted">{notifications.length} élément{notifications.length > 1 ? 's' : ''}</span>
                </div>
                {notifications.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-4 py-9 text-center">
                    <BellOff size={22} className="text-muted/70" aria-hidden="true" />
                    <p className="mt-2.5 text-sm font-medium text-ink">Aucune notification</p>
                    <p className="mt-1 text-xs text-muted">Les rappels, échéances et alertes apparaîtront ici.</p>
                  </div>
                ) : (
                  <ul className="max-h-[65vh] space-y-0.5 overflow-y-auto p-2">
                    {notifications.map((item) => {
                      const Icon = item.icon;
                      return (
                        <li key={item.id}>
                          <Link
                            to={item.to}
                            onClick={() => setNotificationsOpen(false)}
                            className="flex items-start gap-3 rounded-2xl px-3 py-3 transition-colors hover:bg-white/[0.05] focus-visible:ring-2 focus-visible:ring-accent/50"
                          >
                            <span
                              className={clsx(
                                'mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border',
                                item.tone === 'danger'
                                  ? 'border-negative/25 bg-negative/10 text-negative'
                                  : item.tone === 'warning'
                                    ? 'border-amber-400/25 bg-amber-400/10 text-amber-300'
                                    : 'border-accent/25 bg-accent/10 text-accent-bright',
                              )}
                            >
                              <Icon size={15} aria-hidden="true" />
                            </span>
                            <span className="min-w-0">
                              <span className="block text-[13px] font-medium leading-snug text-ink">{item.title}</span>
                              {item.detail && <span className="mt-0.5 block text-xs leading-relaxed text-muted">{item.detail}</span>}
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>

        <Link to="/parametres" className="btn-icon" aria-label="Ouvrir les paramètres" title="Paramètres">
          <Settings size={18} aria-hidden="true" />
        </Link>

        <button
          type="button"
          onClick={onOpenChat}
          className="btn-primary ml-0.5 h-10 w-10 !px-0 sm:w-auto sm:!px-4"
          aria-label={`Ouvrir rapidement ${settings.assistantName}`}
        >
          <MessageSquare size={17} aria-hidden="true" />
          <span className="hidden sm:inline">Assistant</span>
        </button>
      </div>
    </header>
  );
}
