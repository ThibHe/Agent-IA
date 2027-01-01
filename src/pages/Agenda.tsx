import { useEffect, useMemo, useState, type FormEvent } from 'react';
import clsx from 'clsx';
import {
  Bell,
  BellRing,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  ListTodo,
  MapPin,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  addDays,
  formatDate,
  formatLongDate,
  parseISODate,
  startOfDay,
  toISODate,
  todayISO,
  uid,
} from '../lib/format';
import {
  PRIORITY_META,
  type AgendaEvent,
  type TaskItem,
  type TaskPriority,
} from '../types';
import { Badge, ConfirmDialog, EmptyState, InfoBanner, Modal, PageHeader } from '../components/ui';

type AgendaView = 'month' | 'week' | 'day';

const REMINDER_OPTIONS: { value: string; label: string }[] = [
  { value: 'none', label: 'Aucun rappel' },
  { value: '0', label: 'À l’heure prévue' },
  { value: '5', label: '5 minutes avant' },
  { value: '10', label: '10 minutes avant' },
  { value: '15', label: '15 minutes avant' },
  { value: '30', label: '30 minutes avant' },
  { value: '60', label: '1 heure avant' },
  { value: '120', label: '2 heures avant' },
  { value: '1440', label: '1 jour avant' },
];

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function startOfWeek(date: Date): Date {
  const day = startOfDay(date);
  const offset = (day.getDay() + 6) % 7; // lundi = 0
  return addDays(day, -offset);
}

function eventsForDay(events: AgendaEvent[], dateISO: string): AgendaEvent[] {
  return events
    .filter((event) => event.date === dateISO)
    .sort((a, b) => (a.startTime ?? '99:99').localeCompare(b.startTime ?? '99:99') || a.title.localeCompare(b.title, 'fr'));
}

function reminderLabel(minutes: number | null): string | null {
  if (minutes === null) return null;
  const option = REMINDER_OPTIONS.find((item) => item.value === String(minutes));
  return option ? option.label : `${minutes} min avant`;
}

// ---------------------------------------------------------------------------
// Formulaire : événement
// ---------------------------------------------------------------------------

function EventModal({
  open,
  event,
  defaultDate,
  onClose,
  onSave,
}: {
  open: boolean;
  event: AgendaEvent | null;
  defaultDate: string;
  onClose: () => void;
  onSave: (event: AgendaEvent) => void;
}) {
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(defaultDate);
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [location, setLocation] = useState('');
  const [reminder, setReminder] = useState('none');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setTitle(event?.title ?? '');
    setDate(event?.date ?? defaultDate);
    setStartTime(event?.startTime ?? '');
    setEndTime(event?.endTime ?? '');
    setLocation(event?.location ?? '');
    setReminder(event?.reminderMinutes === null || event?.reminderMinutes === undefined ? 'none' : String(event.reminderMinutes));
    setDescription(event?.description ?? '');
    setError('');
  }, [open, event, defaultDate]);

  const handleSubmit = (submitEvent: FormEvent) => {
    submitEvent.preventDefault();
    if (!title.trim()) {
      setError('Le titre du rendez-vous est obligatoire.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError('La date est obligatoire.');
      return;
    }
    if (startTime && !/^\d{2}:\d{2}$/.test(startTime)) {
      setError('L’heure de début est invalide.');
      return;
    }
    if (endTime && !/^\d{2}:\d{2}$/.test(endTime)) {
      setError('L’heure de fin est invalide.');
      return;
    }
    if (startTime && endTime && endTime < startTime) {
      setError('L’heure de fin doit être postérieure à l’heure de début.');
      return;
    }
    if (reminder !== 'none' && !startTime) {
      setError('Un rappel nécessite une heure de début. Ajoutez une heure ou choisissez « Aucun rappel ».');
      return;
    }
    if (!REMINDER_OPTIONS.some((option) => option.value === reminder)) {
      setError('Le délai de rappel est invalide.');
      return;
    }
    onSave({
      id: event?.id ?? uid('evt'),
      title: title.trim(),
      date,
      startTime: startTime || undefined,
      endTime: endTime || undefined,
      location: location.trim() || undefined,
      description: description.trim() || undefined,
      reminderMinutes: reminder === 'none' ? null : Number(reminder),
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={event ? 'Modifier le rendez-vous' : 'Nouveau rendez-vous'}
      description="Rendez-vous, réunion ou échéance personnelle. Le rappel navigateur fonctionne lorsque l’application est ouverte dans un onglet et que les notifications sont autorisées."
      size="lg"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" form="event-form" className="btn-primary">
            {event ? 'Enregistrer' : 'Ajouter le rendez-vous'}
          </button>
        </>
      }
    >
      <form id="event-form" onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <div className="sm:col-span-2">
          <label htmlFor="event-title" className="label">
            Titre *
          </label>
          <input id="event-title" className="input" value={title} onChange={(changeEvent) => setTitle(changeEvent.target.value)} placeholder="Ex. Rendez-vous bancaire" autoFocus maxLength={110} />
        </div>
        <div>
          <label htmlFor="event-date" className="label">
            Date *
          </label>
          <input id="event-date" type="date" className="input" value={date} onChange={(changeEvent) => setDate(changeEvent.target.value)} />
        </div>
        <div>
          <label htmlFor="event-reminder" className="label">
            Rappel
          </label>
          <select id="event-reminder" className="input" value={reminder} onChange={(changeEvent) => setReminder(changeEvent.target.value)}>
            {REMINDER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="event-start" className="label">
            Heure de début — facultative
          </label>
          <input id="event-start" type="time" className="input" value={startTime} onChange={(changeEvent) => setStartTime(changeEvent.target.value)} />
        </div>
        <div>
          <label htmlFor="event-end" className="label">
            Heure de fin — facultative
          </label>
          <input id="event-end" type="time" className="input" value={endTime} onChange={(changeEvent) => setEndTime(changeEvent.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="event-location" className="label">
            Lieu — facultatif
          </label>
          <input id="event-location" className="input" value={location} onChange={(changeEvent) => setLocation(changeEvent.target.value)} placeholder="Ex. Agence, visioconférence, domicile" maxLength={100} />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="event-description" className="label">
            Description — facultative
          </label>
          <textarea id="event-description" className="input min-h-[84px] resize-y" value={description} onChange={(changeEvent) => setDescription(changeEvent.target.value)} placeholder="Ordre du jour, documents à préparer, personnes à voir…" maxLength={600} />
        </div>
        {error && (
          <p className="text-sm text-negative sm:col-span-2" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Formulaire : tâche
// ---------------------------------------------------------------------------

function TaskModal({
  open,
  task,
  defaultDate,
  onClose,
  onSave,
}: {
  open: boolean;
  task: TaskItem | null;
  defaultDate: string;
  onClose: () => void;
  onSave: (task: TaskItem) => void;
}) {
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setTitle(task?.title ?? '');
    setDueDate(task?.dueDate ?? (task ? '' : defaultDate));
    setPriority(task?.priority ?? 'medium');
    setNotes(task?.notes ?? '');
    setError('');
  }, [open, task, defaultDate]);

  const handleSubmit = (submitEvent: FormEvent) => {
    submitEvent.preventDefault();
    if (!title.trim()) {
      setError('Le titre de la tâche est obligatoire.');
      return;
    }
    if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      setError('L’échéance doit être une date valide.');
      return;
    }
    onSave({
      id: task?.id ?? uid('task'),
      title: title.trim(),
      dueDate: dueDate || undefined,
      priority,
      done: task?.done ?? false,
      notes: notes.trim() || undefined,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={task ? 'Modifier la tâche' : 'Nouvelle tâche'}
      description="Les tâches alimentent le widget « Tâches prioritaires » du tableau de bord."
      size="md"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" form="task-form" className="btn-primary">
            {task ? 'Enregistrer' : 'Ajouter la tâche'}
          </button>
        </>
      }
    >
      <form id="task-form" onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <div className="sm:col-span-2">
          <label htmlFor="task-title" className="label">
            Intitulé *
          </label>
          <input id="task-title" className="input" value={title} onChange={(changeEvent) => setTitle(changeEvent.target.value)} placeholder="Ex. Vérifier le virement du livret A" autoFocus maxLength={120} />
        </div>
        <div>
          <label htmlFor="task-priority" className="label">
            Priorité
          </label>
          <select id="task-priority" className="input" value={priority} onChange={(changeEvent) => setPriority(changeEvent.target.value as TaskPriority)}>
            {(Object.keys(PRIORITY_META) as TaskPriority[]).map((item) => (
              <option key={item} value={item}>
                {PRIORITY_META[item]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="task-due" className="label">
            Échéance — facultative
          </label>
          <input id="task-due" type="date" className="input" value={dueDate} onChange={(changeEvent) => setDueDate(changeEvent.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="task-notes" className="label">
            Notes — facultatives
          </label>
          <textarea id="task-notes" className="input min-h-[76px] resize-y" value={notes} onChange={(changeEvent) => setNotes(changeEvent.target.value)} placeholder="Détails, lien, personne à contacter…" maxLength={500} />
        </div>
        {error && (
          <p className="text-sm text-negative sm:col-span-2" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Liste des événements d'une journée
// ---------------------------------------------------------------------------

function DayEventList({
  dateISO,
  events,
  onEdit,
  onDelete,
  onAdd,
  showHeader = true,
}: {
  dateISO: string;
  events: AgendaEvent[];
  onEdit: (event: AgendaEvent) => void;
  onDelete: (event: AgendaEvent) => void;
  onAdd: () => void;
  showHeader?: boolean;
}) {
  return (
    <div>
      {showHeader && (
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="section-kicker">Journée sélectionnée</p>
            <h3 className="mt-1 text-base font-semibold tracking-tight text-ink first-letter:uppercase">{formatDate(dateISO, 'long')}</h3>
          </div>
          <button type="button" className="btn-secondary shrink-0 !px-3 !py-1.5 !text-xs" onClick={onAdd}>
            <Plus size={14} aria-hidden="true" />
            Ajouter
          </button>
        </div>
      )}
      {events.length === 0 ? (
        <EmptyState
          compact
          icon={CalendarDays}
          title="Aucun rendez-vous ce jour"
          description="Ajoutez un rendez-vous ou choisissez une autre date dans le calendrier."
          action={
            <button type="button" className="btn-secondary !px-3 !py-1.5 !text-xs" onClick={onAdd}>
              <Plus size={14} aria-hidden="true" />
              Ajouter un rendez-vous
            </button>
          }
          className={showHeader ? 'mt-3 rounded-xl border border-dashed border-border/80 py-7' : 'py-8'}
        />
      ) : (
        <ul className={clsx('space-y-2.5', showHeader && 'mt-3')}>
          {events.map((event) => (
            <li key={event.id} className="rounded-xl border border-border/70 bg-white/[0.02] p-3.5">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 flex h-10 w-14 shrink-0 flex-col items-center justify-center rounded-lg border border-accent/20 bg-accent/[0.08] text-center">
                  <span className="tabular text-xs font-semibold text-ink">{event.startTime ?? 'Jour'}</span>
                  {event.endTime && <span className="tabular mt-0.5 text-[10px] text-muted">→ {event.endTime}</span>}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold leading-snug text-ink">{event.title}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                    {event.location && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin size={12} aria-hidden="true" />
                        {event.location}
                      </span>
                    )}
                    {event.reminderMinutes !== null && (
                      <span className="inline-flex items-center gap-1">
                        <Bell size={12} aria-hidden="true" />
                        {reminderLabel(event.reminderMinutes)}
                      </span>
                    )}
                  </div>
                  {event.description && <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-muted">{event.description}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button type="button" className="btn-icon h-8 w-8" aria-label={`Modifier ${event.title}`} title="Modifier" onClick={() => onEdit(event)}>
                    <Pencil size={14} aria-hidden="true" />
                  </button>
                  <button type="button" className="btn-icon h-8 w-8 hover:text-negative" aria-label={`Supprimer ${event.title}`} title="Supprimer" onClick={() => onDelete(event)}>
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page Agenda
// ---------------------------------------------------------------------------

export default function Agenda() {
  const {
    events,
    setEvents,
    tasks,
    setTasks,
    settings,
    updateSettings,
    toast,
  } = useApp();
  const today = todayISO();
  const [view, setView] = useState<AgendaView>('month');
  const [selectedDate, setSelectedDate] = useState<Date>(() => startOfDay(new Date()));
  const selectedISO = toISODate(selectedDate);

  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<AgendaEvent | null>(null);
  const [eventDefaultDate, setEventDefaultDate] = useState(today);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [taskDefaultDate, setTaskDefaultDate] = useState(today);
  const [deleteEvent, setDeleteEvent] = useState<AgendaEvent | null>(null);
  const [deleteTask, setDeleteTask] = useState<TaskItem | null>(null);

  const notificationsSupported = typeof window !== 'undefined' && 'Notification' in window;
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    notificationsSupported ? Notification.permission : 'unsupported',
  );

  const eventsByDate = useMemo(() => {
    const map = new Map<string, AgendaEvent[]>();
    for (const event of events) {
      const list = map.get(event.date) ?? [];
      list.push(event);
      map.set(event.date, list);
    }
    return map;
  }, [events]);

  const tasksByDate = useMemo(() => {
    const map = new Map<string, number>();
    for (const task of tasks) {
      if (!task.done && task.dueDate) map.set(task.dueDate, (map.get(task.dueDate) ?? 0) + 1);
    }
    return map;
  }, [tasks]);

  const sortedTasks = useMemo(() => {
    const priorityOrder: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 };
    return [...tasks].sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      const byPriority = priorityOrder[a.priority] - priorityOrder[b.priority];
      if (byPriority !== 0) return byPriority;
      return (a.dueDate ?? '9999-99-99').localeCompare(b.dueDate ?? '9999-99-99');
    });
  }, [tasks]);

  const openTasksCount = tasks.filter((task) => !task.done).length;

  // Grille du mois : 35 ou 42 jours, commençant un lundi.
  const monthCells = useMemo(() => {
    const first = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(selectedDate.getFullYear(), selectedDate.getMonth() + 1, 0).getDate();
    const total = Math.ceil((offset + daysInMonth) / 7) * 7;
    return Array.from({ length: total }, (_, index) => addDays(first, index - offset));
  }, [selectedDate]);

  const weekStart = useMemo(() => startOfWeek(selectedDate), [selectedDate]);
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)), [weekStart]);

  const shiftPeriod = (direction: -1 | 1) => {
    if (view === 'month') setSelectedDate(new Date(selectedDate.getFullYear(), selectedDate.getMonth() + direction, 1));
    else if (view === 'week') setSelectedDate(addDays(selectedDate, 7 * direction));
    else setSelectedDate(addDays(selectedDate, direction));
  };

  const periodTitle = useMemo(() => {
    if (view === 'month') return capitalize(formatDate(selectedDate, 'month'));
    if (view === 'week') return `Semaine du ${formatDate(toISODate(weekStart), 'short')} au ${formatDate(toISODate(addDays(weekStart, 6)), 'medium')}`;
    return capitalize(formatDate(selectedDate, 'long'));
  }, [view, selectedDate, weekStart]);

  const openNewEvent = (dateISO?: string) => {
    const target = dateISO ?? selectedISO;
    setEditingEvent(null);
    setEventDefaultDate(target);
    setEventModalOpen(true);
  };

  const openEditEvent = (event: AgendaEvent) => {
    setEditingEvent(event);
    setEventDefaultDate(event.date);
    setEventModalOpen(true);
  };

  const saveEvent = (event: AgendaEvent) => {
    const isEdit = editingEvent !== null;
    setEvents((previous) => {
      const exists = previous.some((item) => item.id === event.id);
      return exists ? previous.map((item) => (item.id === event.id ? event : item)) : [...previous, event];
    });
    setSelectedDate(parseISODate(event.date));
    setEventModalOpen(false);
    setEditingEvent(null);
    toast(isEdit ? 'Rendez-vous modifié.' : 'Rendez-vous ajouté à l’agenda.', 'success');
  };

  const confirmDeleteEvent = () => {
    if (!deleteEvent) return;
    setEvents((previous) => previous.filter((event) => event.id !== deleteEvent.id));
    setDeleteEvent(null);
    toast('Rendez-vous supprimé.', 'success');
  };

  const openNewTask = (dateISO?: string) => {
    setEditingTask(null);
    setTaskDefaultDate(dateISO ?? selectedISO);
    setTaskModalOpen(true);
  };

  const openEditTask = (task: TaskItem) => {
    setEditingTask(task);
    setTaskDefaultDate(task.dueDate ?? selectedISO);
    setTaskModalOpen(true);
  };

  const saveTask = (task: TaskItem) => {
    const isEdit = editingTask !== null;
    setTasks((previous) => {
      const exists = previous.some((item) => item.id === task.id);
      return exists ? previous.map((item) => (item.id === task.id ? task : item)) : [...previous, task];
    });
    setTaskModalOpen(false);
    setEditingTask(null);
    toast(isEdit ? 'Tâche modifiée.' : 'Tâche ajoutée.', 'success');
  };

  const toggleTask = (id: string) => {
    setTasks((previous) => previous.map((task) => (task.id === id ? { ...task, done: !task.done } : task)));
  };

  const confirmDeleteTask = () => {
    if (!deleteTask) return;
    setTasks((previous) => previous.filter((task) => task.id !== deleteTask.id));
    setDeleteTask(null);
    toast('Tâche supprimée.', 'success');
  };

  const enableReminders = async () => {
    if (!notificationsSupported) {
      toast('Les notifications navigateur ne sont pas prises en charge par ce navigateur.', 'error');
      return;
    }
    if (Notification.permission === 'granted') {
      updateSettings({ notifications: { browserEnabled: true } });
      toast('Rappels navigateur activés pour les rendez-vous à venir.', 'success');
      return;
    }
    if (Notification.permission === 'denied') {
      toast('Les notifications sont refusées par le navigateur. Autorisez-les dans les réglages du site.', 'info');
      return;
    }
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result === 'granted') {
        updateSettings({ notifications: { browserEnabled: true } });
        toast('Rappels navigateur activés. Ils fonctionnent lorsque l’application est ouverte dans un onglet.', 'success');
      } else {
        updateSettings({ notifications: { browserEnabled: false } });
        toast('Autorisation refusée : les rappels restent visibles dans l’agenda.', 'info');
      }
    } catch {
      toast('Impossible de demander l’autorisation de notification dans ce navigateur.', 'error');
    }
  };

  const remindersActive = notificationsSupported && permission === 'granted' && settings.notifications.browserEnabled;
  const selectedEvents = eventsForDay(events, selectedISO);

  const viewButtons: { id: AgendaView; label: string }[] = [
    { id: 'month', label: 'Mois' },
    { id: 'week', label: 'Semaine' },
    { id: 'day', label: 'Jour' },
  ];

  return (
    <div className="space-y-8 sm:space-y-10">
      <PageHeader
        eyebrow="Organisation"
        icon={CalendarDays}
        title="Agenda"
        subtitle="Rendez-vous, rappels et tâches. Les rappels navigateur fonctionnent lorsque l’application est ouverte dans un onglet et que les notifications sont autorisées."
        actions={
          <>
            <button type="button" className="btn-secondary" onClick={() => openNewTask()}>
              <Plus size={16} aria-hidden="true" />
              Nouvelle tâche
            </button>
            <button type="button" className="btn-primary" onClick={() => openNewEvent()}>
              <Plus size={16} aria-hidden="true" />
              Nouveau rendez-vous
            </button>
          </>
        }
      />

      {permission === 'denied' ? (
        <InfoBanner tone="warning" title="Notifications navigateur refusées">
          Les rappels ne peuvent pas s’afficher en dehors de la page. Autorisez les notifications pour ce site dans les réglages de votre navigateur, puis revenez ici.
        </InfoBanner>
      ) : !remindersActive ? (
        <InfoBanner
          tone="info"
          title="Rappels navigateur désactivés"
          action={
            <button type="button" className="btn-secondary !px-3 !py-1.5 !text-xs" onClick={() => void enableReminders()}>
              <BellRing size={14} aria-hidden="true" />
              Activer les rappels
            </button>
          }
        >
          {permission === 'unsupported'
            ? 'Ce navigateur ne prend pas en charge les notifications. Les rendez-vous et rappels restent consultables dans l’agenda.'
            : 'Autorisez les notifications pour recevoir un rappel à l’heure choisie, tant que l’application est ouverte dans un onglet.'}
        </InfoBanner>
      ) : (
        <p className="flex items-center gap-2 text-xs text-muted">
          <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-positive" aria-hidden="true" />
          Rappels navigateur actifs — ils fonctionnent lorsque l’application est ouverte dans un onglet.
        </p>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_350px]">
        <div className="min-w-0 space-y-4">
          {/* Calendrier */}
          <section className="card overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-border/70 px-4 py-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-center gap-1.5">
                <button type="button" className="btn-icon" onClick={() => shiftPeriod(-1)} aria-label="Période précédente" title="Précédent">
                  <ChevronLeft size={18} aria-hidden="true" />
                </button>
                <button type="button" className="btn-icon" onClick={() => shiftPeriod(1)} aria-label="Période suivante" title="Suivant">
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
                <h2 className="ml-1.5 truncate text-base font-semibold tracking-tight text-ink sm:text-lg">{periodTitle}</h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-xl border border-border bg-white/[0.025] p-1" role="group" aria-label="Vue du calendrier">
                  {viewButtons.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setView(item.id)}
                      aria-pressed={view === item.id}
                      className={clsx(
                        'rounded-lg px-3 py-1.5 text-xs font-medium transition-all duration-200 focus-visible:ring-2 focus-visible:ring-accent/50',
                        view === item.id ? 'bg-accent/20 text-ink shadow-inset' : 'text-muted hover:text-ink',
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn-secondary !px-3 !py-2 !text-xs"
                  onClick={() => setSelectedDate(startOfDay(new Date()))}
                >
                  Aujourd’hui
                </button>
              </div>
            </div>

            {view === 'month' && (
              <div className="p-3 sm:p-4">
                <div className="mb-1.5 grid grid-cols-7 gap-1.5">
                  {['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map((day) => (
                    <div key={day} className="py-1 text-center text-[10px] font-semibold uppercase tracking-wider text-muted sm:text-[11px]">
                      {day}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {monthCells.map((day) => {
                    const dateISO = toISODate(day);
                    const dayEvents = eventsForDay(events, dateISO);
                    const isCurrentMonth = day.getMonth() === selectedDate.getMonth();
                    const isToday = dateISO === today;
                    const isSelected = dateISO === selectedISO;
                    const dueTasks = tasksByDate.get(dateISO) ?? 0;
                    return (
                      <button
                        key={dateISO}
                        type="button"
                        onClick={() => setSelectedDate(startOfDay(day))}
                        aria-pressed={isSelected}
                        aria-label={`${formatDate(dateISO, 'long')}${dayEvents.length > 0 ? `, ${dayEvents.length} rendez-vous` : ''}`}
                        className={clsx(
                          'group flex min-h-[74px] flex-col rounded-lg border p-1.5 text-left transition-all duration-150 focus-visible:ring-2 focus-visible:ring-accent/60 sm:min-h-[112px] sm:p-2',
                          isSelected
                            ? 'border-accent/60 bg-accent/[0.13] shadow-glow-sm'
                            : 'border-border/50 bg-white/[0.015] hover:border-accent/35 hover:bg-white/[0.04]',
                          !isCurrentMonth && 'opacity-45',
                        )}
                      >
                        <span className="flex w-full items-center justify-between gap-1">
                          <span
                            className={clsx(
                              'tabular inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold sm:text-xs',
                              isToday ? 'bg-accent text-white shadow-glow-sm' : 'text-ink/90',
                            )}
                          >
                            {day.getDate()}
                          </span>
                          {dueTasks > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-[9px] font-medium text-positive sm:text-[10px]" title={`${dueTasks} tâche(s) à échéance`}>
                              <ListTodo size={10} aria-hidden="true" />
                              {dueTasks}
                            </span>
                          )}
                        </span>

                        {/* Mobile : pastilles */}
                        {dayEvents.length > 0 && (
                          <span className="mt-auto flex flex-wrap gap-1 pt-1 sm:hidden" aria-hidden="true">
                            {dayEvents.slice(0, 3).map((event) => (
                              <span key={event.id} className="h-1.5 w-1.5 rounded-full bg-accent-bright" />
                            ))}
                            {dayEvents.length > 3 && <span className="text-[9px] leading-none text-muted">+{dayEvents.length - 3}</span>}
                          </span>
                        )}

                        {/* Écrans plus larges : titres */}
                        {dayEvents.length > 0 && (
                          <span className="mt-1.5 hidden min-w-0 flex-1 flex-col gap-1 sm:flex">
                            {dayEvents.slice(0, 2).map((event) => (
                              <span key={event.id} className="block truncate rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium leading-tight text-ink/90">
                                {event.startTime ? `${event.startTime} ` : ''}
                                {event.title}
                              </span>
                            ))}
                            {dayEvents.length > 2 && <span className="px-1.5 text-[10px] text-muted">+ {dayEvents.length - 2} autre{dayEvents.length - 2 > 1 ? 's' : ''}</span>}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {view === 'week' && (
              <div className="overflow-x-auto p-3 sm:p-4">
                <div className="grid min-w-[820px] grid-cols-7 gap-2">
                  {weekDays.map((day) => {
                    const dateISO = toISODate(day);
                    const dayEvents = eventsForDay(events, dateISO);
                    const isToday = dateISO === today;
                    const isSelected = dateISO === selectedISO;
                    return (
                      <div
                        key={dateISO}
                        className={clsx(
                          'flex min-h-[300px] min-w-0 flex-col rounded-xl border p-2 transition-colors',
                          isSelected ? 'border-accent/55 bg-accent/[0.08]' : 'border-border/55 bg-white/[0.015]',
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedDate(startOfDay(day))}
                          className="flex w-full flex-col items-center gap-1 rounded-lg px-1 py-1.5 text-center transition-colors hover:bg-white/[0.04] focus-visible:ring-2 focus-visible:ring-accent/50"
                          aria-label={`Sélectionner ${formatDate(dateISO, 'long')}`}
                        >
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                            {new Intl.DateTimeFormat('fr-FR', { weekday: 'short' }).format(day).replace('.', '')}
                          </span>
                          <span className={clsx('tabular inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold', isToday ? 'bg-accent text-white shadow-glow-sm' : 'text-ink')}>
                            {day.getDate()}
                          </span>
                        </button>
                        <div className="mt-2 flex flex-1 flex-col gap-1.5">
                          {dayEvents.length === 0 ? (
                            <p className="px-1 pt-2 text-center text-[11px] text-muted/50">—</p>
                          ) : (
                            dayEvents.map((event) => (
                              <button
                                key={event.id}
                                type="button"
                                onClick={() => openEditEvent(event)}
                                className="w-full rounded-lg border border-accent/20 bg-accent/[0.12] px-2 py-1.5 text-left transition-colors hover:border-accent/50 hover:bg-accent/[0.2] focus-visible:ring-2 focus-visible:ring-accent/50"
                                title="Modifier le rendez-vous"
                              >
                                {event.startTime && <span className="tabular block text-[10px] font-semibold text-accent-bright">{event.startTime}</span>}
                                <span className="mt-0.5 line-clamp-2 block text-[11px] font-medium leading-snug text-ink">{event.title}</span>
                              </button>
                            ))
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-3 text-center text-[11px] text-muted/70">Touchez un jour pour l’afficher en détail, ou un rendez-vous pour le modifier.</p>
              </div>
            )}

            {view === 'day' && (
              <div className="p-4 sm:p-5">
                <DayEventList
                  dateISO={selectedISO}
                  events={selectedEvents}
                  onEdit={openEditEvent}
                  onDelete={setDeleteEvent}
                  onAdd={() => openNewEvent(selectedISO)}
                  showHeader={false}
                />
              </div>
            )}
          </section>
        </div>

        <aside className="min-w-0 space-y-4">
          {view !== 'day' && (
            <section className="card p-4 sm:p-5">
              <DayEventList
                dateISO={selectedISO}
                events={selectedEvents}
                onEdit={openEditEvent}
                onDelete={setDeleteEvent}
                onAdd={() => openNewEvent(selectedISO)}
              />
            </section>
          )}

          {/* Tâches */}
          <section className="card overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-4">
              <div>
                <h2 className="section-title">Tâches</h2>
                <p className="mt-0.5 text-xs text-muted">
                  {openTasksCount} ouverte{openTasksCount > 1 ? 's' : ''} sur {tasks.length}
                </p>
              </div>
              <button type="button" className="btn-secondary !px-3 !py-1.5 !text-xs" onClick={() => openNewTask()}>
                <Plus size={14} aria-hidden="true" />
                Ajouter
              </button>
            </div>
            {sortedTasks.length === 0 ? (
              <EmptyState
                compact
                icon={ListTodo}
                title="Aucune tâche"
                description="Ajoutez une tâche avec une priorité et une échéance pour la suivre sur le tableau de bord."
                action={
                  <button type="button" className="btn-secondary !px-3 !py-1.5 !text-xs" onClick={() => openNewTask()}>
                    <Plus size={14} aria-hidden="true" />
                    Nouvelle tâche
                  </button>
                }
                className="py-8"
              />
            ) : (
              <ul className="max-h-[540px] divide-y divide-border/50 overflow-y-auto">
                {sortedTasks.map((task) => {
                  const overdue = !task.done && task.dueDate && task.dueDate < today;
                  return (
                    <li key={task.id} className="flex items-start gap-2.5 px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleTask(task.id)}
                        aria-label={task.done ? `Rouvrir « ${task.title} »` : `Marquer « ${task.title} » comme terminée`}
                        aria-pressed={task.done}
                        className={clsx(
                          'mt-0.5 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-all focus-visible:ring-2 focus-visible:ring-accent/50',
                          task.done ? 'border-accent bg-accent text-white' : 'border-border bg-surface hover:border-accent',
                        )}
                      >
                        {task.done && (
                          <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M2.5 6.2 5 8.6 9.5 3.6" />
                          </svg>
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className={clsx('break-words text-[13px] font-medium leading-snug', task.done ? 'text-muted line-through' : 'text-ink')}>{task.title}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                          <Badge tone={task.priority === 'high' ? 'negative' : task.priority === 'medium' ? 'warning' : 'neutral'} className="!px-2 !py-0.5 !text-[10px]">
                            {PRIORITY_META[task.priority]}
                          </Badge>
                          {task.dueDate && (
                            <span className={clsx('inline-flex items-center gap-1', overdue && 'font-medium text-negative')}>
                              <Clock size={11} aria-hidden="true" />
                              {overdue ? 'En retard · ' : ''}
                              {formatDate(task.dueDate, 'short')}
                            </span>
                          )}
                        </div>
                        {task.notes && <p className="mt-1.5 whitespace-pre-wrap break-words text-[11px] leading-relaxed text-muted">{task.notes}</p>}
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button type="button" className="btn-icon h-7 w-7" aria-label={`Modifier ${task.title}`} title="Modifier" onClick={() => openEditTask(task)}>
                          <Pencil size={13} aria-hidden="true" />
                        </button>
                        <button type="button" className="btn-icon h-7 w-7 hover:text-negative" aria-label={`Supprimer ${task.title}`} title="Supprimer" onClick={() => setDeleteTask(task)}>
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <p className="flex items-start gap-2 px-1 text-[11px] leading-relaxed text-muted/70">
            <Bell size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
            Un rappel est envoyé à l’heure choisie uniquement si les notifications sont autorisées et que l’application reste ouverte dans un onglet.
          </p>
        </aside>
      </div>

      <EventModal
        open={eventModalOpen}
        event={editingEvent}
        defaultDate={eventDefaultDate}
        onClose={() => {
          setEventModalOpen(false);
          setEditingEvent(null);
        }}
        onSave={saveEvent}
      />
      <TaskModal
        open={taskModalOpen}
        task={editingTask}
        defaultDate={taskDefaultDate}
        onClose={() => {
          setTaskModalOpen(false);
          setEditingTask(null);
        }}
        onSave={saveTask}
      />
      <ConfirmDialog
        open={deleteEvent !== null}
        onClose={() => setDeleteEvent(null)}
        onConfirm={confirmDeleteEvent}
        title="Supprimer ce rendez-vous ?"
        description={deleteEvent ? `« ${deleteEvent.title} » du ${formatDate(deleteEvent.date, 'long')} sera supprimé de l’agenda.` : ''}
        confirmLabel="Supprimer le rendez-vous"
      />
      <ConfirmDialog
        open={deleteTask !== null}
        onClose={() => setDeleteTask(null)}
        onConfirm={confirmDeleteTask}
        title="Supprimer cette tâche ?"
        description={deleteTask ? `« ${deleteTask.title} » sera supprimée. Si elle était terminée, elle disparaîtra aussi de l’historique des tâches.` : ''}
        confirmLabel="Supprimer la tâche"
      />
    </div>
  );
}
