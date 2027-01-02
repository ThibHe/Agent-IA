// ---------------------------------------------------------------------------
// Actions IA sur les tâches et l'agenda (appels de fonctions Gemini)
//
// - Validation stricte des arguments, dates relatives comprises (« demain »,
//   « vendredi »…) calculées d'après la date de l'appareil.
// - Aucune action n'est exécutée sans confirmation explicite : la carte du
//   chat appelle cancelAiAction ou executeAiAction.
// - Les données transmises au modèle ne sont jamais interprétées comme des
//   instructions : seuls les arguments validés de l'outil sont utilisés.
// ---------------------------------------------------------------------------

import type { AgendaEvent, AiAction, AiActionStatus, TaskItem } from '../types';
import { addDays, formatDate, isValidISODate, toISODate, uid } from './format';

export interface AiToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

const DATE_DESC = 'Date au format AAAA-MM-JJ, ou mot relatif compris par l’appareil (demain, vendredi, dans 3 jours…).';
const TIME_DESC = 'Heure au format HH:MM (ex. 14:30).';

export const TOOL_DEFINITIONS: AiToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'create_task',
      description: 'Propose de créer une tâche dans la liste de tâches du site.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Titre court de la tâche.' },
          dueDate: { type: 'string', description: `Échéance facultative. ${DATE_DESC}` },
          priority: { type: 'string', enum: ['high', 'medium', 'low'], description: 'Priorité (medium par défaut).' },
          notes: { type: 'string', description: 'Notes facultatives.' },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_task',
      description: 'Propose de modifier une tâche existante. Utilise l’identifiant exact fourni dans le contexte.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string', description: 'Identifiant exact de la tâche à modifier.' },
          title: { type: 'string', description: 'Nouveau titre.' },
          dueDate: { type: 'string', description: `Nouvelle échéance, ou chaîne vide pour l’effacer. ${DATE_DESC}` },
          priority: { type: 'string', enum: ['high', 'medium', 'low'], description: 'Nouvelle priorité.' },
          notes: { type: 'string', description: 'Nouvelles notes, ou chaîne vide pour les effacer.' },
        },
        required: ['taskId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'complete_task',
      description: 'Propose de marquer une tâche existante comme terminée.',
      parameters: {
        type: 'object',
        properties: { taskId: { type: 'string', description: 'Identifiant exact de la tâche à terminer.' } },
        required: ['taskId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_task',
      description: 'Propose de supprimer une tâche existante.',
      parameters: {
        type: 'object',
        properties: { taskId: { type: 'string', description: 'Identifiant exact de la tâche à supprimer.' } },
        required: ['taskId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_event',
      description: 'Propose de créer un rendez-vous dans l’agenda du site.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Titre du rendez-vous.' },
          date: { type: 'string', description: `Date du rendez-vous. ${DATE_DESC}` },
          startTime: { type: 'string', description: `Heure de début facultative. ${TIME_DESC}` },
          endTime: { type: 'string', description: `Heure de fin facultative. ${TIME_DESC}` },
          location: { type: 'string', description: 'Lieu facultatif.' },
          description: { type: 'string', description: 'Description facultative.' },
          reminderMinutes: { type: 'integer', description: 'Rappel en minutes avant (0 à 10080), ou null.' },
        },
        required: ['title', 'date'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_event',
      description: 'Propose de modifier un rendez-vous existant. Utilise l’identifiant exact fourni dans le contexte.',
      parameters: {
        type: 'object',
        properties: {
          eventId: { type: 'string', description: 'Identifiant exact du rendez-vous à modifier.' },
          title: { type: 'string', description: 'Nouveau titre.' },
          date: { type: 'string', description: `Nouvelle date. ${DATE_DESC}` },
          startTime: { type: 'string', description: 'Nouvelle heure de début, ou chaîne vide pour l’effacer.' },
          endTime: { type: 'string', description: 'Nouvelle heure de fin, ou chaîne vide pour l’effacer.' },
          location: { type: 'string', description: 'Nouveau lieu, ou chaîne vide pour l’effacer.' },
          description: { type: 'string', description: 'Nouvelle description, ou chaîne vide pour l’effacer.' },
          reminderMinutes: { type: 'integer', description: 'Nouveau rappel en minutes (0 à 10080), ou null.' },
        },
        required: ['eventId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_event',
      description: 'Propose de supprimer un rendez-vous existant.',
      parameters: {
        type: 'object',
        properties: { eventId: { type: 'string', description: 'Identifiant exact du rendez-vous à supprimer.' } },
        required: ['eventId'],
      },
    },
  },
];

const TOOL_NAMES = new Set(TOOL_DEFINITIONS.map((tool) => tool.function.name));
const ACTIONS_STATUSES: AiActionStatus[] = ['pending', 'done', 'cancelled', 'error'];

export interface AiToolCallInput {
  id?: string;
  name: string;
  arguments: string | Record<string, unknown>;
}

export interface ActionValidationContext {
  tasks: TaskItem[];
  events: AgendaEvent[];
  now?: Date;
}

/** Relit les actions enregistrées dans une conversation (sync, rechargement). */
export function normalizeAiActions(raw: unknown): AiAction[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const actions: AiAction[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== 'string' || typeof record.kind !== 'string') continue;
    if (!record.args || typeof record.args !== 'object' || Array.isArray(record.args)) continue;
    const status = ACTIONS_STATUSES.includes(record.status as AiActionStatus) ? (record.status as AiActionStatus) : 'pending';
    actions.push({
      id: record.id,
      toolCallId: typeof record.toolCallId === 'string' ? record.toolCallId : record.id,
      kind: record.kind,
      args: record.args as Record<string, unknown>,
      details: Array.isArray(record.details) ? record.details.filter((line): line is string => typeof line === 'string') : [],
      status,
      error: typeof record.error === 'string' ? record.error : undefined,
      result: typeof record.result === 'string' ? record.result : undefined,
      createdAt: typeof record.createdAt === 'string' ? record.createdAt : new Date().toISOString(),
      updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : undefined,
    });
  }
  return actions.length > 0 ? actions : undefined;
}

// --- Dates et heures -----------------------------------------------------------

const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Convertit une date ISO ou une expression relative (« demain », « vendredi »,
 * « dans 3 jours ») en date AAAA-MM-JJ, d'après la date locale de l'appareil.
 */
export function resolveDeviceDate(input: unknown, now: Date = new Date()): string | null {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw) return null;
  // Utilise un alias non-prédicat pour éviter que TypeScript ne réduise le type à « never ».
  const checkIso: (value: unknown) => boolean = isValidISODate;
  if (checkIso(raw)) return raw;
  if (/^\d{4}-\d{2}-\d{2}/.test(raw) && checkIso(raw.slice(0, 10))) return raw.slice(0, 10);
  const text = normalizeText(raw)
    .replace(/^(le|la|ce|cet|cette)\s+/, '')
    .replace(/\s+(prochain|prochaine)$/, '');
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (['aujourdhui', "aujourd'hui", 'ce jour'].includes(text)) return toISODate(today);
  if (text === 'demain') return toISODate(addDays(today, 1));
  if (['apres-demain', 'apres demain', 'surlendemain'].includes(text)) return toISODate(addDays(today, 2));
  if (text === 'hier') return toISODate(addDays(today, -1));
  const weekday = WEEKDAYS.indexOf(text);
  if (weekday >= 0) {
    const diff = (weekday - today.getDay() + 7) % 7;
    return toISODate(addDays(today, diff));
  }
  const inDays = /^dans\s+(\d{1,3})\s+jours?$/.exec(text);
  if (inDays) return toISODate(addDays(today, Number(inDays[1])));
  return null;
}

/** Convertit « 9h », « 9h30 », « 14:05 » en HH:MM ; renvoie null si invalide. */
export function normalizeTimeValue(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const text = input.trim().toLowerCase();
  const match = /^(\d{1,2})(?:\s*[h:]\s*(\d{0,2}))?$/.exec(text);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = match[2] === undefined || match[2] === '' ? 0 : Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

// --- Validation ------------------------------------------------------------------

type ValidationResult = { ok: true; action: AiAction } | { ok: false; action: AiAction };

function parseToolArguments(raw: AiToolCallInput['arguments']): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: true, value: {} };
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, error: 'Arguments invalides : un objet JSON est attendu.' };
      return { ok: true, value: parsed as Record<string, unknown> };
    } catch {
      return { ok: false, error: 'Arguments invalides : JSON illisible.' };
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Arguments invalides : un objet JSON est attendu.' };
  return { ok: true, value: raw };
}

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, max);
}

function normalizePriority(value: unknown): 'high' | 'medium' | 'low' | null | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') return null;
  const text = normalizeText(value);
  if (text === 'high' || text === 'haute' || text === 'urgent' || text === 'elevee') return 'high';
  if (text === 'medium' || text === 'moyenne' || text === 'normale') return 'medium';
  if (text === 'low' || text === 'basse' || text === 'faible') return 'low';
  return null;
}

function normalizeReminder(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) return undefined;
  if (value < 0 || value > 10080) return undefined;
  return value;
}

function baseAction(call: AiToolCallInput, nowIso: string, args: Record<string, unknown>): AiAction {
  return {
    id: uid('act'),
    toolCallId: typeof call.id === 'string' && call.id ? call.id : uid('call'),
    kind: typeof call.name === 'string' ? call.name : '',
    args,
    details: [],
    status: 'pending',
    createdAt: nowIso,
  };
}

/**
 * Valide un appel de fonction du modèle et construit l'action à afficher.
 * Les arguments invalides ou un élément inexistant donnent une action en erreur.
 */
export function validateToolCall(call: AiToolCallInput, context: ActionValidationContext): ValidationResult {
  const now = context.now ?? new Date();
  const nowIso = now.toISOString();
  const name = typeof call?.name === 'string' ? call.name.trim() : '';
  const parsed = parseToolArguments(call?.arguments);
  if (!parsed.ok) {
    const action = { ...baseAction({ ...call, name }, nowIso, {}), status: 'error' as const, error: parsed.error };
    return { ok: false, action };
  }
  const args = parsed.value;
  const action = baseAction({ ...call, name }, nowIso, {});
  const fail = (error: string): ValidationResult => ({ ok: false, action: { ...action, status: 'error', error } });
  const pass = (normalizedArgs: Record<string, unknown>, details: string[]): ValidationResult => ({
    ok: true,
    action: { ...action, args: normalizedArgs, details, status: 'pending' },
  });

  if (!TOOL_NAMES.has(name)) return fail(`Action non reconnue : « ${name || 'sans nom'} ».`);

  if (name === 'create_task') {
    const title = cleanText(args.title, 200);
    if (!title) return fail('Le titre de la tâche est obligatoire.');
    let dueDate: string | undefined;
    if (args.dueDate !== undefined && args.dueDate !== null && args.dueDate !== '') {
      const resolved = resolveDeviceDate(args.dueDate, now);
      if (!resolved) return fail(`Date d’échéance invalide : « ${String(args.dueDate)} ».`);
      dueDate = resolved;
    }
    const priority = normalizePriority(args.priority);
    if (priority === null) return fail('Priorité invalide (high, medium ou low attendue).');
    const notes = cleanText(args.notes, 1000);
    const normalized: Record<string, unknown> = { title, priority: priority ?? 'medium' };
    if (dueDate) normalized.dueDate = dueDate;
    if (notes) normalized.notes = notes;
    const details = [`Titre : ${title}`];
    if (dueDate) details.push(`Échéance : ${formatDate(dueDate)}`);
    details.push(`Priorité : ${(priority ?? 'medium') === 'high' ? 'haute' : (priority ?? 'medium') === 'low' ? 'basse' : 'moyenne'}`);
    if (notes) details.push(`Notes : ${notes}`);
    return pass(normalized, details);
  }

  if (name === 'update_task') {
    const taskId = cleanText(args.taskId, 120);
    if (!taskId) return fail('L’identifiant de la tâche (taskId) est obligatoire.');
    const task = context.tasks.find((item) => item.id === taskId);
    if (!task) return fail(`Tâche introuvable (identifiant « ${taskId} »).`);
    const normalized: Record<string, unknown> = { taskId };
    const details = [`Tâche : ${task.title} (${task.id})`];
    let changes = 0;
    if (args.title !== undefined) {
      const title = cleanText(args.title, 200);
      if (!title) return fail('Le nouveau titre de la tâche ne peut pas être vide.');
      normalized.title = title;
      details.push(`Nouveau titre : ${title}`);
      changes += 1;
    }
    if (args.dueDate !== undefined) {
      if (args.dueDate === null || args.dueDate === '') {
        normalized.dueDate = null;
        details.push('Échéance : effacée');
      } else {
        const resolved = resolveDeviceDate(args.dueDate, now);
        if (!resolved) return fail(`Date d’échéance invalide : « ${String(args.dueDate)} ».`);
        normalized.dueDate = resolved;
        details.push(`Nouvelle échéance : ${formatDate(resolved)}`);
      }
      changes += 1;
    }
    if (args.priority !== undefined) {
      const priority = normalizePriority(args.priority);
      if (!priority) return fail('Priorité invalide (high, medium ou low attendue).');
      normalized.priority = priority;
      details.push(`Nouvelle priorité : ${priority === 'high' ? 'haute' : priority === 'low' ? 'basse' : 'moyenne'}`);
      changes += 1;
    }
    if (args.notes !== undefined) {
      if (args.notes === null || args.notes === '') {
        normalized.notes = null;
        details.push('Notes : effacées');
      } else {
        const notes = cleanText(args.notes, 1000);
        if (!notes) return fail('Les notes sont invalides.');
        normalized.notes = notes;
        details.push(`Nouvelles notes : ${notes}`);
      }
      changes += 1;
    }
    if (changes === 0) return fail('Aucune modification fournie pour la tâche.');
    return pass(normalized, details);
  }

  if (name === 'complete_task' || name === 'delete_task') {
    const taskId = cleanText(args.taskId, 120);
    if (!taskId) return fail('L’identifiant de la tâche (taskId) est obligatoire.');
    const task = context.tasks.find((item) => item.id === taskId);
    if (!task) return fail(`Tâche introuvable (identifiant « ${taskId} »).`);
    const details = [name === 'complete_task' ? `Tâche à terminer : ${task.title}` : `Tâche à supprimer : ${task.title}`, `Identifiant : ${task.id}`];
    return pass({ taskId }, details);
  }

  if (name === 'create_event') {
    const title = cleanText(args.title, 200);
    if (!title) return fail('Le titre de l’évènement est obligatoire.');
    if (args.date === undefined || args.date === null || args.date === '') return fail('La date de l’évènement est obligatoire.');
    const date = resolveDeviceDate(args.date, now);
    if (!date) return fail(`Date invalide : « ${String(args.date)} ».`);
    let startTime: string | undefined;
    if (args.startTime !== undefined && args.startTime !== null && args.startTime !== '') {
      const parsedTime = normalizeTimeValue(args.startTime);
      if (!parsedTime) return fail(`Heure de début invalide : « ${String(args.startTime)} ».`);
      startTime = parsedTime;
    }
    let endTime: string | undefined;
    if (args.endTime !== undefined && args.endTime !== null && args.endTime !== '') {
      const parsedTime = normalizeTimeValue(args.endTime);
      if (!parsedTime) return fail(`Heure de fin invalide : « ${String(args.endTime)} ».`);
      endTime = parsedTime;
    }
    if (startTime && endTime && endTime <= startTime) return fail('L’heure de fin doit être postérieure à l’heure de début.');
    const location = cleanText(args.location, 200);
    const description = cleanText(args.description, 1000);
    let reminderMinutes: number | null = null;
    if (args.reminderMinutes !== undefined) {
      const reminder = normalizeReminder(args.reminderMinutes);
      if (reminder === undefined) return fail('Rappel invalide (nombre de minutes entre 0 et 10080, ou null).');
      reminderMinutes = reminder;
    }
    const normalized: Record<string, unknown> = { title, date, reminderMinutes };
    if (startTime) normalized.startTime = startTime;
    if (endTime) normalized.endTime = endTime;
    if (location) normalized.location = location;
    if (description) normalized.description = description;
    const details = [`Titre : ${title}`, `Date : ${formatDate(date)}`];
    if (startTime) details.push(`Heure : ${startTime}${endTime ? `–${endTime}` : ''}`);
    if (location) details.push(`Lieu : ${location}`);
    if (description) details.push(`Description : ${description}`);
    if (reminderMinutes !== null) details.push(`Rappel : ${reminderMinutes} min avant`);
    return pass(normalized, details);
  }

  if (name === 'update_event') {
    const eventId = cleanText(args.eventId, 120);
    if (!eventId) return fail('L’identifiant du rendez-vous (eventId) est obligatoire.');
    const event = context.events.find((item) => item.id === eventId);
    if (!event) return fail(`Évènement introuvable (identifiant « ${eventId} »).`);
    const normalized: Record<string, unknown> = { eventId };
    const details = [`Évènement : ${event.title} (${event.id})`];
    let changes = 0;
    if (args.title !== undefined) {
      const title = cleanText(args.title, 200);
      if (!title) return fail('Le nouveau titre de l’évènement ne peut pas être vide.');
      normalized.title = title;
      details.push(`Nouveau titre : ${title}`);
      changes += 1;
    }
    if (args.date !== undefined) {
      const date = resolveDeviceDate(args.date, now);
      if (!date) return fail(`Date invalide : « ${String(args.date)} ».`);
      normalized.date = date;
      details.push(`Nouvelle date : ${formatDate(date)}`);
      changes += 1;
    }
    for (const field of ['startTime', 'endTime'] as const) {
      if (args[field] === undefined) continue;
      if (args[field] === null || args[field] === '') {
        normalized[field] = null;
        details.push(`${field === 'startTime' ? 'Heure de début' : 'Heure de fin'} : effacée`);
      } else {
        const time = normalizeTimeValue(args[field]);
        if (!time) return fail(`Heure invalide : « ${String(args[field])} ».`);
        normalized[field] = time;
        details.push(`${field === 'startTime' ? 'Nouvelle heure de début' : 'Nouvelle heure de fin'} : ${time}`);
      }
      changes += 1;
    }
    for (const field of ['location', 'description'] as const) {
      if (args[field] === undefined) continue;
      if (args[field] === null || args[field] === '') {
        normalized[field] = null;
        details.push(`${field === 'location' ? 'Lieu' : 'Description'} : effacé`);
      } else {
        const text = cleanText(args[field], field === 'location' ? 200 : 1000);
        if (!text) return fail(`${field === 'location' ? 'Lieu' : 'Description'} invalide.`);
        normalized[field] = text;
        details.push(`${field === 'location' ? 'Nouveau lieu' : 'Nouvelle description'} : ${text}`);
      }
      changes += 1;
    }
    if (args.reminderMinutes !== undefined) {
      if (args.reminderMinutes === null) {
        normalized.reminderMinutes = null;
        details.push('Rappel : supprimé');
      } else {
        const reminder = normalizeReminder(args.reminderMinutes);
        if (reminder === undefined || reminder === null) return fail('Rappel invalide (nombre de minutes entre 0 et 10080, ou null).');
        normalized.reminderMinutes = reminder;
        details.push(`Nouveau rappel : ${reminder} min avant`);
      }
      changes += 1;
    }
    if (changes === 0) return fail('Aucune modification fournie pour l’évènement.');
    const nextStart = normalized.startTime === null ? undefined : (normalized.startTime as string | undefined) ?? event.startTime;
    const nextEnd = normalized.endTime === null ? undefined : (normalized.endTime as string | undefined) ?? event.endTime;
    if (nextStart && nextEnd && nextEnd <= nextStart) return fail('L’heure de fin doit être postérieure à l’heure de début.');
    return pass(normalized, details);
  }

  if (name === 'delete_event') {
    const eventId = cleanText(args.eventId, 120);
    if (!eventId) return fail('L’identifiant du rendez-vous (eventId) est obligatoire.');
    const event = context.events.find((item) => item.id === eventId);
    if (!event) return fail(`Évènement introuvable (identifiant « ${eventId} »).`);
    return pass({ eventId }, [`Évènement à supprimer : ${event.title}`, `Date : ${formatDate(event.date)}`, `Identifiant : ${event.id}`]);
  }

  return fail(`Action non reconnue : « ${name} ».`);
}

// --- Annulation et exécution -----------------------------------------------------

/** Annule une action en attente sans modifier les données. */
export function cancelAiAction(action: AiAction, now: Date = new Date()): AiAction {
  if (action.status !== 'pending') return action;
  return { ...action, status: 'cancelled', result: 'Action annulée. Aucune modification n’a été effectuée.', updatedAt: now.toISOString() };
}

export interface ActionExecutionContext {
  tasks: TaskItem[];
  events: AgendaEvent[];
  now?: Date;
}

export type ActionResult =
  | { ok: true; message: string; tasks?: TaskItem[]; events?: AgendaEvent[] }
  | { ok: false; message: string };

/** Exécute une action confirmée (uniquement si elle est encore en attente). */
export function executeAiAction(action: AiAction, context: ActionExecutionContext): ActionResult {
  if (action.status !== 'pending') return { ok: false, message: 'Cette action n’est plus en attente de confirmation.' };
  const nowIso = (context.now ?? new Date()).toISOString();
  const args = action.args;

  if (action.kind === 'create_task') {
    const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : '';
    if (!title) return { ok: false, message: 'Titre de tâche invalide.' };
    const task: TaskItem = {
      id: uid('task'),
      title,
      priority: args.priority === 'high' || args.priority === 'low' ? args.priority : 'medium',
      done: false,
    };
    if (typeof args.dueDate === 'string' && isValidISODate(args.dueDate)) task.dueDate = args.dueDate;
    if (typeof args.notes === 'string' && args.notes.trim()) task.notes = args.notes.trim();
    return {
      ok: true,
      message: `Tâche « ${task.title} » créée${task.dueDate ? ` pour le ${formatDate(task.dueDate)}` : ''}.`,
      tasks: [task, ...context.tasks],
    };
  }

  if (action.kind === 'update_task') {
    const taskId = typeof args.taskId === 'string' ? args.taskId : '';
    const existing = context.tasks.find((task) => task.id === taskId);
    if (!existing) return { ok: false, message: 'Tâche introuvable : elle a peut-être été supprimée entre-temps.' };
    const updated: TaskItem = { ...existing };
    if (typeof args.title === 'string' && args.title.trim()) updated.title = args.title.trim();
    if ('dueDate' in args) {
      if (args.dueDate === null) delete updated.dueDate;
      else if (typeof args.dueDate === 'string' && isValidISODate(args.dueDate)) updated.dueDate = args.dueDate;
    }
    if (args.priority === 'high' || args.priority === 'medium' || args.priority === 'low') updated.priority = args.priority;
    if ('notes' in args) {
      if (args.notes === null) delete updated.notes;
      else if (typeof args.notes === 'string' && args.notes.trim()) updated.notes = args.notes.trim();
    }
    return {
      ok: true,
      message: `Tâche « ${updated.title} » modifiée.`,
      tasks: context.tasks.map((task) => (task.id === taskId ? updated : task)),
    };
  }

  if (action.kind === 'complete_task') {
    const taskId = typeof args.taskId === 'string' ? args.taskId : '';
    const existing = context.tasks.find((task) => task.id === taskId);
    if (!existing) return { ok: false, message: 'Tâche introuvable : elle a peut-être été supprimée entre-temps.' };
    if (existing.done) return { ok: true, message: `La tâche « ${existing.title} » était déjà terminée.` };
    return {
      ok: true,
      message: `Tâche « ${existing.title} » marquée comme terminée.`,
      tasks: context.tasks.map((task) => (task.id === taskId ? { ...task, done: true } : task)),
    };
  }

  if (action.kind === 'delete_task') {
    const taskId = typeof args.taskId === 'string' ? args.taskId : '';
    const existing = context.tasks.find((task) => task.id === taskId);
    if (!existing) return { ok: false, message: 'Tâche introuvable : elle a peut-être déjà été supprimée.' };
    return {
      ok: true,
      message: `Tâche « ${existing.title} » supprimée.`,
      tasks: context.tasks.filter((task) => task.id !== taskId),
    };
  }

  if (action.kind === 'create_event') {
    const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : '';
    const date = typeof args.date === 'string' && isValidISODate(args.date) ? args.date : '';
    if (!title || !date) return { ok: false, message: 'Titre ou date d’évènement invalide.' };
    const event: AgendaEvent = {
      id: uid('event'),
      title,
      date,
      reminderMinutes: typeof args.reminderMinutes === 'number' ? args.reminderMinutes : null,
    };
    if (typeof args.startTime === 'string') event.startTime = args.startTime;
    if (typeof args.endTime === 'string') event.endTime = args.endTime;
    if (typeof args.location === 'string' && args.location.trim()) event.location = args.location.trim();
    if (typeof args.description === 'string' && args.description.trim()) event.description = args.description.trim();
    return {
      ok: true,
      message: `Évènement « ${event.title} » créé le ${formatDate(event.date)}${event.startTime ? ` à ${event.startTime}` : ''}.`,
      events: [event, ...context.events],
    };
  }

  if (action.kind === 'update_event') {
    const eventId = typeof args.eventId === 'string' ? args.eventId : '';
    const existing = context.events.find((event) => event.id === eventId);
    if (!existing) return { ok: false, message: 'Évènement introuvable : il a peut-être été supprimé entre-temps.' };
    const updated: AgendaEvent = { ...existing };
    if (typeof args.title === 'string' && args.title.trim()) updated.title = args.title.trim();
    if (typeof args.date === 'string' && isValidISODate(args.date)) updated.date = args.date;
    for (const field of ['startTime', 'endTime', 'location', 'description'] as const) {
      if (!(field in args)) continue;
      if (args[field] === null) delete updated[field];
      else if (typeof args[field] === 'string' && args[field].trim()) updated[field] = args[field].trim();
    }
    if ('reminderMinutes' in args) {
      updated.reminderMinutes = typeof args.reminderMinutes === 'number' ? args.reminderMinutes : null;
    }
    if (updated.startTime && updated.endTime && updated.endTime <= updated.startTime) {
      return { ok: false, message: 'Heure de fin invalide : elle doit être postérieure au début.' };
    }
    return {
      ok: true,
      message: `Évènement « ${updated.title} » modifié.`,
      events: context.events.map((event) => (event.id === eventId ? updated : event)),
    };
  }

  if (action.kind === 'delete_event') {
    const eventId = typeof args.eventId === 'string' ? args.eventId : '';
    const existing = context.events.find((event) => event.id === eventId);
    if (!existing) return { ok: false, message: 'Évènement introuvable : il a peut-être déjà été supprimé.' };
    return {
      ok: true,
      message: `Évènement « ${existing.title} » du ${formatDate(existing.date)} supprimé.`,
      events: context.events.filter((event) => event.id !== eventId),
    };
  }

  return { ok: false, message: 'Action non reconnue.' };
}

export function actionLabel(kind: string): string {
  const labels: Record<string, string> = {
    create_task: 'Créer une tâche',
    update_task: 'Modifier une tâche',
    complete_task: 'Terminer une tâche',
    delete_task: 'Supprimer une tâche',
    create_event: 'Créer un évènement',
    update_event: 'Modifier un évènement',
    delete_event: 'Supprimer un évènement',
  };
  return labels[kind] ?? 'Action';
}
