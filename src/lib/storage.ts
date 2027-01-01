// Accès sûr au stockage local (le navigateur peut refuser ou saturer l'espace).

export const STORAGE_KEYS = {
  settings: 'jarvis.settings.v1',
  finance: 'jarvis.finance.v1',
  agenda: 'jarvis.agenda.v1',
  chat: 'jarvis.chat.v1',
  news: 'jarvis.news.v1',
  automations: 'jarvis.automations.v1',
  reminded: 'jarvis.agenda.reminded.v1',
  chatUi: 'jarvis.chat.ui.v1',
  cars: 'jarvis.cars.v1',
} as const;

export function readJSON<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeJSON(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.warn(`[JARVIS] Impossible d'écrire dans le stockage local (${key}).`, error);
    return false;
  }
}

export function removeKey(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignoré : le stockage local n'est pas disponible.
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}
