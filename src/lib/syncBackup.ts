// ---------------------------------------------------------------------------
// Sauvegarde locale téléchargée automatiquement avant un choix de synchro
// ---------------------------------------------------------------------------

import type { BackupPayload } from '../types';
import type { SyncSnapshot } from './syncCore';
import { slugify, todayISO } from './format';

/** Construit un export de sauvegarde local au format habituel de l'application. */
export function buildBackupPayload(snapshot: SyncSnapshot, exportedAt: string = new Date().toISOString()): BackupPayload {
  return {
    app: 'jarvis',
    version: 1,
    exportedAt,
    settings: snapshot.settings,
    finance: snapshot.finance,
    agenda: { events: snapshot.events, tasks: snapshot.tasks },
    chat: { conversations: snapshot.conversations, activeConversationId: snapshot.conversations[0]?.id ?? null },
    news: snapshot.news,
    automations: snapshot.automations,
  };
}

export function backupFileName(assistantName: string, suffix = ''): string {
  const base = slugify(assistantName) || 'jarvis';
  return `${base}-sauvegarde-${suffix ? `${suffix}-` : ''}${todayISO()}.json`;
}

/** Déclenche le téléchargement JSON dans le navigateur. Renvoie false si indisponible. */
export function triggerBackupDownload(payload: BackupPayload, assistantName: string, suffix = ''): boolean {
  try {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = backupFileName(assistantName, suffix);
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}
