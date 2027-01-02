// ---------------------------------------------------------------------------
// Jetons d'accès au backend personnel (Cloud Run)
//
// - Jeton de session Google : gardé dans localStorage, effacé à la
//   déconnexion, à l'expiration ou sur une réponse 401. Jamais dans les
//   sauvegardes JSON (il n'appartient pas aux paramètres).
// - Jeton d'accès AGENT_IA_TOKEN (accès de secours) : gardé dans sessionStorage.
// ---------------------------------------------------------------------------

const BACKEND_TOKEN_KEY = 'jarvis.backendToken.v1';
const SESSION_TOKEN_KEY = 'jarvis.sessionToken.v1';
const SESSION_EVENT = 'jarvis-session-change';
let expiredFlag = false;

/** Vrai une seule fois si un jeton de session expiré a été détecté (ex. à l’ouverture du site). */
export function consumeExpiredSessionFlag(): boolean {
  const value = expiredFlag;
  expiredFlag = false;
  return value;
}

export type SessionEndReason = 'signout' | 'expired' | 'unauthorized';

export interface SessionChangeDetail {
  active: boolean;
  reason?: SessionEndReason;
}

function emitSessionChange(detail: SessionChangeDetail): void {
  try {
    window.dispatchEvent(new CustomEvent<SessionChangeDetail>(SESSION_EVENT, { detail }));
  } catch {
    // Environnement sans window : rien à notifier.
  }
}

/** S'abonne aux changements de session (connexion, déconnexion, expiration, 401). */
export function onSessionChange(handler: (detail: SessionChangeDetail) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = (event: Event) => handler((event as CustomEvent<SessionChangeDetail>).detail);
  window.addEventListener(SESSION_EVENT, listener);
  return () => window.removeEventListener(SESSION_EVENT, listener);
}

function sessionExpiry(token: string): number | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const padded = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
    const payload = JSON.parse(window.atob(padded)) as { exp?: unknown };
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export function getSessionToken(): string {
  try {
    const token = window.localStorage.getItem(SESSION_TOKEN_KEY) ?? '';
    if (!token) return '';
    const expiresAt = sessionExpiry(token);
    if (expiresAt === null || expiresAt <= Date.now()) {
      window.localStorage.removeItem(SESSION_TOKEN_KEY);
      expiredFlag = true;
      emitSessionChange({ active: false, reason: 'expired' });
      return '';
    }
    return token;
  } catch {
    return '';
  }
}

export function setSessionToken(token: string): void {
  try {
    const clean = token.trim();
    if (clean) {
      window.localStorage.setItem(SESSION_TOKEN_KEY, clean);
      emitSessionChange({ active: true });
    } else {
      window.localStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {
    // localStorage indisponible : aucune session conservée.
  }
}

export function clearSessionToken(reason: SessionEndReason = 'signout'): void {
  let hadToken = false;
  try {
    hadToken = Boolean(window.localStorage.getItem(SESSION_TOKEN_KEY));
    window.localStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    // Rien à effacer.
  }
  if (hadToken) emitSessionChange({ active: false, reason });
}

export function hasSession(): boolean {
  return getSessionToken().length > 0;
}

/** Efface le jeton de session quand le backend répond 401 et prévient l'interface. */
export function handleUnauthorized(response: Response): void {
  if (response.status !== 401) return;
  const token = getSessionToken();
  if (token) clearSessionToken('unauthorized');
}

export function getBackendToken(): string {
  try {
    return window.sessionStorage.getItem(BACKEND_TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setBackendToken(token: string): void {
  try {
    const clean = token.trim();
    if (clean) window.sessionStorage.setItem(BACKEND_TOKEN_KEY, clean);
    else window.sessionStorage.removeItem(BACKEND_TOKEN_KEY);
  } catch {
    // sessionStorage indisponible : le jeton reste en mémoire de l'onglet courant uniquement.
  }
}

export function clearBackendToken(): void {
  try {
    window.sessionStorage.removeItem(BACKEND_TOKEN_KEY);
  } catch {
    // Rien à effacer.
  }
}

/** En-tête Authorization à joindre aux appels du backend (vide si aucun jeton). */
export function authHeaders(): Record<string, string> {
  const token = getSessionToken() || getBackendToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
