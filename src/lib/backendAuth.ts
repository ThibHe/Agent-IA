// ---------------------------------------------------------------------------
// Jeton d'accès au backend personnel (Cloud Run)
//
// Le jeton est saisi dans Paramètres et gardé uniquement dans sessionStorage :
// il disparaît à la fermeture de l'onglet et n'est jamais écrit dans
// localStorage, dans les sauvegardes JSON ni dans le dépôt.
// ---------------------------------------------------------------------------

const TOKEN_KEY = 'jarvis.backendToken.v1';

export function getBackendToken(): string {
  try {
    return window.sessionStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setBackendToken(token: string): void {
  try {
    const clean = token.trim();
    if (clean) window.sessionStorage.setItem(TOKEN_KEY, clean);
    else window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // sessionStorage indisponible : le jeton reste en mémoire de l'onglet courant uniquement.
  }
}

export function clearBackendToken(): void {
  try {
    window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Rien à effacer.
  }
}

/** En-tête Authorization à joindre aux appels du backend (vide si aucun jeton). */
export function authHeaders(): Record<string, string> {
  const token = getBackendToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
