import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  RefreshCw,
  Server,
  ShieldCheck,
  Unplug,
  Unlink,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  DISCONNECTED_FINARY,
  FINARY_MCP_URL,
  FINARY_SCOPES_INFO,
  disconnectFinary,
  fetchFinaryStatus,
  isFinaryConfigured,
  normalizeBackendUrl,
  syncFinary,
} from '../lib/finary';
import { hasFinanceData } from '../lib/finance';
import { formatDateTime, formatTimeAgo } from '../lib/format';
import { STORAGE_KEYS, readJSON, writeJSON } from '../lib/storage';
import type { FinaryConnection } from '../types';
import { Badge, ConfirmDialog, InfoBanner } from './ui';

const FINARY_CONNECTION_KEY = `${STORAGE_KEYS.settings}.finary.connection`;

function loadStoredConnection(): FinaryConnection {
  const raw = readJSON<unknown>(FINARY_CONNECTION_KEY);
  if (raw && typeof raw === 'object') {
    const record = raw as Partial<FinaryConnection>;
    if (record.status === 'connected' || record.status === 'error' || record.status === 'disconnected') {
      return {
        ...DISCONNECTED_FINARY,
        ...record,
        scopes: Array.isArray(record.scopes) ? record.scopes.filter((scope): scope is string => typeof scope === 'string') : [],
      };
    }
  }
  return { ...DISCONNECTED_FINARY };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Erreur inconnue.';
}

/** Connexion Finary complète, affichée dans Paramètres → Connexions. */
export function FinarySettings() {
  const { settings, finance, setFinance, sessionExpired, finaryAutoSync, toast } = useApp();
  const savedBackend = normalizeBackendUrl(settings.finary.backendUrl);

  const [connection, setConnection] = useState<FinaryConnection>(loadStoredConnection);
  const [checking, setChecking] = useState(false);
  const [syncingData, setSyncingData] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmSyncOpen, setConfirmSyncOpen] = useState(false);

  const configured = isFinaryConfigured(settings);
  const connected = connection.status === 'connected' && configured;

  useEffect(() => {
    writeJSON(FINARY_CONNECTION_KEY, connection);
  }, [connection]);

  // La synchronisation automatique met à jour la date de dernière synchro.
  useEffect(() => {
    if (finaryAutoSync.status === 'done') {
      setConnection((previous) => ({
        ...previous,
        status: 'connected',
        lastSyncAt: finaryAutoSync.lastSyncAt,
        error: null,
      }));
    }
  }, [finaryAutoSync]);

  const refreshStatus = useCallback(
    async (silent = false) => {
      if (!savedBackend) {
        setConnection({ ...DISCONNECTED_FINARY });
        if (!silent) toast('Connexion Finary non configurée. Renseignez d’abord l’URL du backend dans Avancé.', 'info');
        return;
      }
      setChecking(true);
      try {
        const next = await fetchFinaryStatus(savedBackend);
        setConnection(next);
        if (!silent) {
          if (next.status === 'connected') toast('Connexion Finary vérifiée : le backend est connecté.', 'success');
          else toast(next.error ?? "Le backend répond, mais Finary n'est pas encore connecté.", 'info');
        }
      } catch (error) {
        const message = errorMessage(error);
        setConnection((previous) => ({ ...previous, status: 'error', error: message, authorizeUrl: null }));
        if (!silent) toast(message, 'error');
      } finally {
        setChecking(false);
      }
    },
    [savedBackend, toast],
  );

  // Vérification automatique à l’ouverture et à chaque changement de backend.
  useEffect(() => {
    let cancelled = false;
    if (!savedBackend) {
      setConnection({ ...DISCONNECTED_FINARY });
      return;
    }
    setChecking(true);
    fetchFinaryStatus(savedBackend)
      .then((next) => {
        if (!cancelled) setConnection(next);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setConnection((previous) => ({ ...previous, status: 'error', error: errorMessage(error), authorizeUrl: null }));
        }
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [savedBackend]);

  const handleConnect = async () => {
    if (!savedBackend) {
      toast('Connexion Finary non configurée. Renseignez l’URL du backend dans Avancé.', 'info');
      return;
    }
    setChecking(true);
    try {
      const next = await fetchFinaryStatus(savedBackend);
      if (next.authorizeUrl) {
        setConnection(next);
        window.open(next.authorizeUrl, '_blank', 'noopener,noreferrer');
        toast('Autorisation Finary ouverte dans un nouvel onglet. Terminez la connexion, puis cliquez sur « Vérifier le statut ».', 'info');
      } else if (next.status === 'connected') {
        setConnection(next);
        toast('Connexion Finary confirmée par le backend.', 'success');
      } else {
        setConnection({ ...next, status: 'disconnected', error: next.error ?? "Le backend n'a pas fourni d'URL d'autorisation. Vérifiez /api/finary/status." });
        toast("Le backend n'a pas fourni d'URL d'autorisation Finary.", 'error');
      }
    } catch (error) {
      const message = errorMessage(error);
      setConnection((previous) => ({ ...previous, status: 'error', error: message, authorizeUrl: null }));
      toast(message, 'error');
    } finally {
      setChecking(false);
    }
  };

  const performSync = async () => {
    if (!savedBackend) return;
    setSyncingData(true);
    try {
      const result = await syncFinary(savedBackend);
      setFinance(result.finance);
      setConnection((previous) => ({
        ...result.connection,
        scopes: previous.scopes,
        authorizeUrl: null,
        error: null,
      }));
      toast(`Synchronisation Finary terminée : ${result.finance.holdings.length} actif(s), ${result.finance.liabilities.length} dette(s), ${result.finance.transactions.length} opération(s).`, 'success');
    } catch (error) {
      const message = errorMessage(error);
      setConnection((previous) => ({ ...previous, error: message }));
      toast(`Synchronisation impossible : ${message}`, 'error');
    } finally {
      setSyncingData(false);
    }
  };

  const handleSyncClick = () => {
    if (!connected) {
      toast('Connexion Finary non configurée ou non autorisée. Connectez Finary d’abord.', 'info');
      return;
    }
    if (hasFinanceData(finance)) setConfirmSyncOpen(true);
    else void performSync();
  };

  const handleDisconnect = async () => {
    if (!savedBackend || disconnecting) return;
    setDisconnecting(true);
    try {
      await disconnectFinary(savedBackend);
      setConnection({ ...DISCONNECTED_FINARY });
      toast('Connexion Finary désactivée. Les données déjà synchronisées restent affichées.', 'success');
    } catch (error) {
      toast(`Impossible de désactiver la connexion Finary : ${errorMessage(error)}`, 'error');
    } finally {
      setDisconnecting(false);
    }
  };

  const statusBadge = checking
    ? { label: 'Vérification…', tone: 'info' as const }
    : syncingData
      ? { label: 'Synchronisation…', tone: 'info' as const }
      : connected
        ? { label: 'Connecté', tone: 'positive' as const }
        : connection.status === 'error'
          ? { label: 'Erreur du backend', tone: 'negative' as const }
          : { label: 'Déconnecté', tone: 'warning' as const };

  const errorToShow = connection.error?.trim();
  const notOperational = !connected && !checking;
  const hasExistingFinance = hasFinanceData(finance);
  const lastSync = connection.lastSyncAt ?? finaryAutoSync.lastSyncAt;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span
            className={clsx(
              'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border',
              connected
                ? 'border-positive/30 bg-positive/10 text-positive'
                : connection.status === 'error'
                  ? 'border-negative/30 bg-negative/10 text-negative'
                  : 'border-amber-400/30 bg-amber-400/10 text-amber-300',
            )}
          >
            {connected ? <CheckCircle2 size={19} aria-hidden="true" /> : connection.status === 'error' ? <AlertTriangle size={19} aria-hidden="true" /> : <Unplug size={19} aria-hidden="true" />}
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold tracking-tight text-ink">Connexion Finary</h3>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Badge tone={statusBadge.tone}>
                <span
                  className={clsx(
                    'h-1.5 w-1.5 rounded-full',
                    checking || syncingData ? 'animate-pulse-soft bg-sky-300' : connected ? 'bg-positive' : connection.status === 'error' ? 'bg-negative' : 'bg-amber-300',
                  )}
                  aria-hidden="true"
                />
                {statusBadge.label}
              </Badge>
              <span className="break-all text-[11px] text-muted">
                {configured ? `Backend : ${savedBackend}` : 'Aucun backend renseigné (voir Avancé)'}
              </span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {connected ? (
            <button
              type="button"
              onClick={handleSyncClick}
              disabled={checking || syncingData}
              className="btn-primary !py-2 !text-xs"
              title={hasExistingFinance ? 'Remplacer les données locales par les données Finary' : 'Récupérer les données Finary'}
            >
              <RefreshCw size={14} className={syncingData ? 'animate-spin' : undefined} aria-hidden="true" />
              {syncingData ? 'Synchronisation…' : 'Synchroniser'}
            </button>
          ) : (
            <button type="button" onClick={() => void handleConnect()} disabled={checking || !configured} className="btn-primary !py-2 !text-xs">
              <Server size={14} aria-hidden="true" />
              Connecter Finary
            </button>
          )}
          <button type="button" className="btn-secondary !py-2 !text-xs" onClick={() => void refreshStatus(false)} disabled={checking || !configured}>
            <RefreshCw size={14} className={checking ? 'animate-spin' : undefined} aria-hidden="true" />
            Vérifier le statut
          </button>
          {connected && (
            <button type="button" className="btn-ghost !py-2 !text-xs" onClick={() => void handleDisconnect()} disabled={disconnecting}>
              <Unlink size={14} aria-hidden="true" />
              {disconnecting ? 'Déconnexion…' : 'Déconnecter'}
            </button>
          )}
        </div>
      </div>

      {notOperational && (
        <InfoBanner tone={connection.status === 'error' ? 'danger' : 'warning'} title="Connexion Finary non configurée.">
          {!configured
            ? "Aucun backend Finary n'est renseigné. Renseignez l'URL dans la section Avancé : tant qu'il n'est pas opérationnel, aucune donnée Finary n'est récupérée et aucune connexion n'est simulée."
            : errorToShow
              ? `Le backend configuré n'a pas pu être validé : ${errorToShow}`
              : "Le backend répond, mais aucun accès Finary autorisé n'est encore actif. Utilisez « Connecter Finary » pour lancer l'autorisation."}
        </InfoBanner>
      )}

      {connected && (
        <InfoBanner tone="info" title="Connexion Finary active">
          Vous pouvez synchroniser vos données en lecture seule. La synchronisation remplace les données financières actuellement affichées dans l’application. Elle se relance aussi automatiquement à chaque ouverture du site.
        </InfoBanner>
      )}

      {sessionExpired && (
        <InfoBanner tone="danger" title="Session expirée ou refusée">
          Reconnectez-vous avec Google dans{' '}
          <Link to="/parametres?focus=compte" className="font-medium underline">
            Paramètres → Compte
          </Link>{' '}
          pour relancer la synchronisation automatique.
        </InfoBanner>
      )}

      {finaryAutoSync.status !== 'idle' && (
        <p
          className={clsx(
            'rounded-xl border px-3.5 py-3 text-xs leading-relaxed',
            finaryAutoSync.status === 'error'
              ? 'border-negative/25 bg-negative/[0.06] text-red-100'
              : finaryAutoSync.status === 'skipped'
                ? 'border-amber-400/25 bg-amber-400/[0.05] text-amber-100'
                : 'border-border/70 bg-white/[0.025] text-muted',
          )}
          role="status"
        >
          {finaryAutoSync.status === 'running'
            ? 'Synchronisation en cours…'
            : finaryAutoSync.status === 'done'
              ? `Dernière synchronisation : ${finaryAutoSync.lastSyncAt ? formatDateTime(finaryAutoSync.lastSyncAt) : 'date inconnue'}`
              : finaryAutoSync.status === 'skipped'
                ? `${finaryAutoSync.message ?? 'Synchronisation Finary ignorée.'}${finaryAutoSync.lastSyncAt ? ` Dernière synchronisation : ${formatDateTime(finaryAutoSync.lastSyncAt)}.` : ''}`
                : `Synchronisation impossible : ${finaryAutoSync.error ?? 'erreur inconnue'}${finaryAutoSync.lastSyncAt ? ` Dernière synchronisation : ${formatDateTime(finaryAutoSync.lastSyncAt)}.` : ''}`}
        </p>
      )}

      <dl className="grid gap-3 sm:grid-cols-3">
        <div className="card-flat p-3.5">
          <dt className="section-kicker">Dernière synchronisation</dt>
          <dd className="mt-1.5 text-sm font-medium text-ink">
            {lastSync ? (
              <>
                {formatDateTime(lastSync)}
                <span className="mt-0.5 block text-[11px] font-normal text-muted">{formatTimeAgo(lastSync)}</span>
              </>
            ) : (
              <span className="font-normal text-muted">Jamais</span>
            )}
          </dd>
        </div>
        <div className="card-flat p-3.5">
          <dt className="section-kicker">Portefeuille</dt>
          <dd className="tabular mt-1.5 text-sm font-medium text-ink">
            {finance.holdings.length > 0 ? `${finance.holdings.length} actif${finance.holdings.length > 1 ? 's' : ''}` : <span className="font-normal text-muted">Aucun</span>}
            <span className="mt-0.5 block text-[11px] font-normal text-muted">
              {finance.liabilities.length} dette{finance.liabilities.length > 1 ? 's' : ''}
            </span>
          </dd>
        </div>
        <div className="card-flat p-3.5">
          <dt className="section-kicker">Source des données affichées</dt>
          <dd className="mt-1.5 text-sm font-medium text-ink">
            {finance.sourceLabel ?? 'Saisie locale'}
            <span className="mt-0.5 block text-[11px] font-normal text-muted">
              {finance.demoMode ? 'démonstration' : 'lecture seule'}
            </span>
          </dd>
        </div>
      </dl>

      {errorToShow && (
        <div className="flex items-start gap-2.5 rounded-xl border border-negative/25 bg-negative/[0.06] px-3.5 py-3 text-xs leading-relaxed text-red-100" role="alert">
          <AlertTriangle size={15} className="mt-0.5 shrink-0 text-negative" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-semibold">Erreur signalée</p>
            <p className="mt-0.5 break-words text-red-100/85">{errorToShow}</p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {connection.authorizeUrl && !connected && (
          <a href={connection.authorizeUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary !py-2 !text-xs">
            <ExternalLink size={14} aria-hidden="true" />
            Ouvrir l’autorisation Finary
          </a>
        )}
        <a href={FINARY_MCP_URL} target="_blank" rel="noopener noreferrer" className="link-accent inline-flex items-center gap-1.5 break-all text-[11px]">
          Connecteur officiel : {FINARY_MCP_URL}
          <ExternalLink size={11} className="shrink-0" aria-hidden="true" />
        </a>
      </div>

      <div className="rounded-xl border border-border/70 bg-white/[0.025] px-3.5 py-3 text-[11px] leading-relaxed text-muted">
        <p className="flex items-start gap-2">
          <ShieldCheck size={14} className="mt-0.5 shrink-0 text-positive" aria-hidden="true" />
          <span>
            {FINARY_SCOPES_INFO.join(' · ')}. Les jetons OAuth restent sur le backend ; aucun mot de passe Finary n’est demandé dans l’application.
          </span>
        </p>
        {connection.scopes.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {connection.scopes.map((scope) => (
              <Badge key={scope} tone="neutral">
                {scope}
              </Badge>
            ))}
          </div>
        )}
        <p className="mt-2 flex items-start gap-2">
          <KeyRound size={14} className="mt-0.5 shrink-0 text-accent-bright" aria-hidden="true" />
          <span>
            Si un relevé existe déjà à la date de synchronisation, il est remplacé par le relevé fourni par le backend. Aucun historique n’est fabriqué si le backend n’en fournit pas.
          </span>
        </p>
      </div>

      <ConfirmDialog
        open={confirmSyncOpen}
        onClose={() => setConfirmSyncOpen(false)}
        onConfirm={async () => {
          setConfirmSyncOpen(false);
          await performSync();
        }}
        tone="primary"
        title="Remplacer les données financières par celles de Finary ?"
        description={`La synchronisation remplacera vos ${finance.holdings.length} actif(s), ${finance.liabilities.length} dette(s), ${finance.transactions.length} opération(s) et ${finance.snapshots.length} relevé(s) actuels${finance.demoMode ? ' (démonstration)' : ''} par les données fournies par le backend Finary. Cette action n'est pas annulable sans sauvegarde préalable.`}
        confirmLabel="Remplacer et synchroniser"
        loading={syncingData}
      />
    </div>
  );
}
