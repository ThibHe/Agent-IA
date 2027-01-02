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
    if (clean) window.localStorage.setItem(SESSION_TOKEN_KEY, clean);
    else window.localStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    // localStorage indisponible : aucune session conservée.
  }
}

export function clearSessionToken(): void {
  try {
    window.localStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    // Rien à effacer.
  }
}

export function hasSession(): boolean {
  return getSessionToken().length > 0;
}

/** Efface le jeton de session quand le backend répond 401. */
export function handleUnauthorized(response: Response): void {
  if (response.status === 401) clearSessionToken();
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
