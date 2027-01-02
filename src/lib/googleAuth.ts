// ---------------------------------------------------------------------------
// Connexion Google (Google Identity Services) via le backend JARVIS
//
// Le jeton d'identité Google est envoyé au backend, qui vérifie la signature,
// l'audience, l'expiration et l'email autorisé, puis renvoie un jeton de
// session signé. Aucun secret ne réside dans le navigateur.
// ---------------------------------------------------------------------------

import { normalizeBackendUrl } from './finary';

export interface GoogleAuthConfig {
  enabled: boolean;
  clientId: string | null;
  error: string | null;
}

export interface GoogleCredentialResponse {
  credential?: string;
}

interface GoogleIdentityApi {
  initialize(options: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    ux_mode?: 'popup' | 'redirect';
  }): void;
  renderButton(parent: HTMLElement, options: Record<string, unknown>): void;
  disableAutoSelect(): void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleIdentityApi } };
  }
}

const SCRIPT_URL = 'https://accounts.google.com/gsi/client';
let scriptPromise: Promise<GoogleIdentityApi> | null = null;

export function loadGoogleIdentity(): Promise<GoogleIdentityApi> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Navigateur indisponible.'));
  const existing = window.google?.accounts?.id;
  if (existing) return Promise.resolve(existing);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<GoogleIdentityApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      const api = window.google?.accounts?.id;
      if (api) resolve(api);
      else reject(new Error('Service de connexion Google indisponible.'));
    };
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('Impossible de charger le service de connexion Google. Vérifiez le réseau.'));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

async function readError(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (text) {
      try {
        const data = JSON.parse(text) as { error?: unknown };
        if (typeof data.error === 'string') return data.error;
      } catch {
        // réponse non JSON
      }
      return text.slice(0, 240);
    }
  } catch {
    // corps illisible
  }
  return `Erreur HTTP ${response.status}`;
}

export async function fetchGoogleAuthConfig(backendUrl: string): Promise<GoogleAuthConfig> {
  const base = normalizeBackendUrl(backendUrl);
  if (!base) {
    return { enabled: false, clientId: null, error: 'URL du backend non configurée.' };
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(`${base}/api/auth/config`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Le backend a répondu ${response.status} : ${await readError(response)}`);
    const data = (await response.json()) as { enabled?: unknown; clientId?: unknown; error?: unknown };
    const enabled = data.enabled === true && typeof data.clientId === 'string' && data.clientId.trim().length > 0;
    return {
      enabled,
      clientId: enabled ? (data.clientId as string) : null,
      error: typeof data.error === 'string' ? data.error : enabled ? null : 'Connexion Google non configurée sur le backend.',
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('Le backend n’a pas répondu dans le délai imparti.');
    }
    if (error instanceof TypeError) {
      throw new Error('Impossible de joindre le backend. Vérifiez l’URL et le réseau.');
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function signInWithGoogle(backendUrl: string, credential: string): Promise<{ token: string; expiresAt: string | null }> {
  const base = normalizeBackendUrl(backendUrl);
  if (!base) throw new Error('URL du backend non configurée.');
  const response = await fetch(`${base}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ credential }),
  });
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const data = (await response.json()) as { token?: unknown; expiresAt?: unknown };
  if (typeof data.token !== 'string' || !data.token) {
    throw new Error('Réponse de connexion Google invalide.');
  }
  return { token: data.token, expiresAt: typeof data.expiresAt === 'string' ? data.expiresAt : null };
}
