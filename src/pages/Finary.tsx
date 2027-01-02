import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Link2,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  Unplug,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  DISCONNECTED_FINARY,
  FINARY_MCP_URL,
  FINARY_SCOPES_INFO,
  fetchFinaryStatus,
  isFinaryConfigured,
  normalizeBackendUrl,
  syncFinary,
} from '../lib/finary';
import { hasFinanceData } from '../lib/finance';
import { formatDateTime, formatTimeAgo } from '../lib/format';
import { STORAGE_KEYS, readJSON, writeJSON } from '../lib/storage';
import type { FinaryConnection } from '../types';
import { Badge, ConfirmDialog, InfoBanner, PageHeader } from '../components/ui';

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

export default function Finary() {
  const { settings, updateSettings, finance, setFinance, sessionExpired, finaryAutoSync, toast } = useApp();
  const savedBackend = normalizeBackendUrl(settings.finary.backendUrl);

  const [backendDraft, setBackendDraft] = useState(savedBackend);
  const [connection, setConnection] = useState<FinaryConnection>(loadStoredConnection);
  const [checking, setChecking] = useState(false);
  const [syncingData, setSyncingData] = useState(false);
  const [confirmSyncOpen, setConfirmSyncOpen] = useState(false);
  const [backendError, setBackendError] = useState('');

  const configured = isFinaryConfigured(settings);
  const connected = connection.status === 'connected' && configured;

  useEffect(() => {
    setBackendDraft(savedBackend);
  }, [savedBackend]);

  useEffect(() => {
    writeJSON(FINARY_CONNECTION_KEY, connection);
  }, [connection]);

  const refreshStatus = useCallback(
    async (silent = false) => {
      if (!savedBackend) {
        setConnection({ ...DISCONNECTED_FINARY });
        if (!silent) toast('Connexion Finary non configurée. Renseignez d’abord l’URL du backend.', 'info');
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

  // Vérification automatique au chargement et à chaque changement de backend.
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

  const handleSaveBackend = (event: FormEvent) => {
    event.preventDefault();
    const normalized = normalizeBackendUrl(backendDraft);
    if (normalized) {
      try {
        const url = new URL(normalized);
        if (url.protocol !== 'https:' && url.protocol !== 'http:') {
          setBackendError('L’URL doit commencer par https:// (ou http:// pour un backend local).');
          return;
        }
      } catch {
        setBackendError('L’URL du backend est invalide.');
        return;
      }
    }
    setBackendError('');
    updateSettings({ finary: { backendUrl: normalized } });
    setConnection({ ...DISCONNECTED_FINARY });
    toast(normalized ? 'URL du backend enregistrée. Vérification du statut en cours…' : 'URL du backend effacée. Connexion Finary non configurée.', 'success');
  };

  const handleConnect = async () => {
    if (!savedBackend) {
      toast('Connexion Finary non configurée. Renseignez l’URL du backend.', 'info');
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

  return (
    <div className="space-y-8 sm:space-y-10">
      <PageHeader
        eyebrow="Patrimoine"
        icon={Link2}
        title="Connexion Finary"
        subtitle="Préparation de la synchronisation automatique avec Finary. La connexion passe par un backend sécurisé et le connecteur MCP officiel, en lecture seule."
        actions={
          <>
            <Link to="/patrimoine" className="btn-secondary">
              <ArrowLeft size={16} aria-hidden="true" />
              Patrimoine
            </Link>
            <button type="button" className="btn-secondary" onClick={() => void refreshStatus(false)} disabled={checking || !configured}>
              <RefreshCw size={16} className={checking ? 'animate-spin' : undefined} aria-hidden="true" />
              Vérifier le statut
            </button>
            <button type="button" className="btn-primary" onClick={() => void handleConnect()} disabled={checking || !configured}>
              <Server size={16} aria-hidden="true" />
              Connecter Finary
            </button>
          </>
        }
      />

      {notOperational && (
        <InfoBanner tone={connection.status === 'error' ? 'danger' : 'warning'} title="Connexion Finary non configurée.">
          {!configured
            ? "Aucun backend Finary n'est renseigné. Renseignez l'URL d'un backend sécurisé ci-dessous : tant qu'il n'est pas opérationnel, aucune donnée Finary n'est récupérée et aucune connexion n'est simulée."
            : errorToShow
              ? `Le backend configuré n'a pas pu être validé : ${errorToShow}`
              : "Le backend répond, mais aucun accès Finary autorisé n'est encore actif. Utilisez « Connecter Finary » pour lancer l'autorisation."}
        </InfoBanner>
      )}

      {connected && (
        <InfoBanner tone="info" title="Connexion Finary active">
          Le backend a confirmé la connexion. Vous pouvez synchroniser vos données en lecture seule. La synchronisation remplace les données financières actuellement affichées dans l’application. Elle se relance aussi automatiquement à chaque ouverture du site.
        </InfoBanner>
      )}

      {connected && errorToShow && (
        <InfoBanner tone="danger" title="La dernière opération a échoué">
          {errorToShow}
        </InfoBanner>
      )}

      {sessionExpired && (
        <InfoBanner tone="danger" title="Session expirée ou refusée">
          Reconnectez-vous avec Google dans{' '}
          <Link to="/parametres?focus=compte" className="font-medium underline">
            Paramètres → Compte Google
          </Link>{' '}
          pour relancer la synchronisation automatique.
        </InfoBanner>
      )}

      {finaryAutoSync.status !== 'idle' && (
        <InfoBanner
          tone={
            finaryAutoSync.status === 'error'
              ? 'danger'
              : finaryAutoSync.status === 'skipped'
                ? 'warning'
                : 'info'
          }
          title="Synchronisation automatique"
        >
          {finaryAutoSync.status === 'running'
            ? 'Synchronisation en cours…'
            : finaryAutoSync.status === 'done'
              ? `Dernière synchronisation : ${finaryAutoSync.lastSyncAt ? formatDateTime(finaryAutoSync.lastSyncAt) : 'date inconnue'}`
              : finaryAutoSync.status === 'skipped'
                ? `${finaryAutoSync.message ?? 'Synchronisation Finary ignorée.'}${finaryAutoSync.lastSyncAt ? ` Dernière synchronisation : ${formatDateTime(finaryAutoSync.lastSyncAt)}.` : ''}`
                : `Synchronisation impossible : ${finaryAutoSync.error ?? 'erreur inconnue'}${finaryAutoSync.lastSyncAt ? ` Dernière synchronisation : ${formatDateTime(finaryAutoSync.lastSyncAt)}.` : ''}`}
        </InfoBanner>
      )}

      <div className="grid gap-5 xl:grid-cols-3">
        {/* État de la connexion */}
        <section className="card p-4 sm:p-5 xl:col-span-2">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <span
                className={clsx(
                  'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border',
                  connected ? 'border-positive/30 bg-positive/10 text-positive' : connection.status === 'error' ? 'border-negative/30 bg-negative/10 text-negative' : 'border-amber-400/30 bg-amber-400/10 text-amber-300',
                )}
              >
                {connected ? <CheckCircle2 size={21} aria-hidden="true" /> : connection.status === 'error' ? <AlertTriangle size={21} aria-hidden="true" /> : <Unplug size={21} aria-hidden="true" />}
              </span>
              <div>
                <h2 className="section-title">État de la connexion</h2>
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
                  <span className="text-[11px] text-muted">
                    {configured ? `Backend : ${savedBackend}` : 'Aucun backend renseigné'}
                  </span>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleSyncClick}
              disabled={!connected || checking || syncingData}
              className="btn-primary shrink-0"
              title={!connected ? 'Connectez Finary pour synchroniser' : hasExistingFinance ? 'Remplacer les données locales par les données Finary' : 'Récupérer les données Finary'}
            >
              <RefreshCw size={16} className={syncingData ? 'animate-spin' : undefined} aria-hidden="true" />
              {syncingData ? 'Synchronisation…' : 'Synchroniser'}
            </button>
          </div>

          <dl className="mt-5 grid gap-3 sm:grid-cols-3">
            <div className="card-flat p-3.5">
              <dt className="section-kicker">Dernière synchronisation</dt>
              <dd className="mt-1.5 text-sm font-medium text-ink">
                {connection.lastSyncAt ? (
                  <>
                    {formatDateTime(connection.lastSyncAt)}
                    <span className="mt-0.5 block text-[11px] font-normal text-muted">{formatTimeAgo(connection.lastSyncAt)}</span>
                  </>
                ) : (
                  <span className="font-normal text-muted">Jamais</span>
                )}
              </dd>
            </div>
            <div className="card-flat p-3.5">
              <dt className="section-kicker">Actifs au portefeuille</dt>
              <dd className="tabular mt-1.5 text-sm font-medium text-ink">
                {finance.holdings.length > 0 ? `${finance.holdings.length} actif${finance.holdings.length > 1 ? 's' : ''}` : <span className="font-normal text-muted">Aucun</span>}
              </dd>
            </div>
            <div className="card-flat p-3.5">
              <dt className="section-kicker">Source des données affichées</dt>
              <dd className="mt-1.5 text-sm font-medium text-ink">
                {finance.sourceLabel ?? 'Saisie locale'}
                <span className="mt-0.5 block text-[11px] font-normal text-muted">
                  {finance.holdings.length} actif{finance.holdings.length > 1 ? 's' : ''} · {finance.liabilities.length} dette{finance.liabilities.length > 1 ? 's' : ''}
                  {finance.demoMode ? ' · démonstration' : ''}
                </span>
              </dd>
            </div>
          </dl>

          {errorToShow && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-negative/25 bg-negative/[0.06] px-3.5 py-3 text-xs leading-relaxed text-red-100" role="alert">
              <AlertTriangle size={15} className="mt-0.5 shrink-0 text-negative" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold">Erreur signalée</p>
                <p className="mt-0.5 break-words text-red-100/85">{errorToShow}</p>
              </div>
            </div>
          )}

          {connection.authorizeUrl && !connected && (
            <div className="mt-4">
              <a href={connection.authorizeUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary !py-2 !text-xs">
                <ExternalLink size={14} aria-hidden="true" />
                Ouvrir l’autorisation Finary
              </a>
            </div>
          )}

          <p className="mt-4 text-[11px] leading-relaxed text-muted/80">
            Si un relevé existe déjà à la date de synchronisation, il est remplacé par le relevé fourni par le backend. Aucun historique n’est fabriqué si le backend n’en fournit pas.
          </p>
        </section>

        {/* Configuration du backend */}
        <section className="card p-4 sm:p-5">
          <div className="flex items-start gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-accent/20 bg-accent/[0.08] text-accent-bright">
              <Server size={15} aria-hidden="true" />
            </span>
            <div>
              <h2 className="section-title">Backend sécurisé</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                L’application n’appelle jamais Finary directement depuis le navigateur. Le backend utilise le connecteur MCP officiel et conserve les secrets côté serveur.
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveBackend} className="mt-4 space-y-3" noValidate>
            <div>
              <label htmlFor="finary-backend" className="label">
                URL du backend Finary
              </label>
              <input
                id="finary-backend"
                type="url"
                className="input"
                value={backendDraft}
                onChange={(event) => setBackendDraft(event.target.value)}
                placeholder="http://localhost:8787"
                autoComplete="off"
                spellCheck={false}
              />
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted/80">
                Adresse de base sans slash final. Backend local fourni : lancez <code className="font-mono text-ink/80">bun run backend</code> sur votre ordinateur, puis utilisez <code className="font-mono text-ink/80">http://localhost:8787</code>. Routes : <code className="font-mono text-ink/80">GET /api/finary/status</code> et <code className="font-mono text-ink/80">POST /api/finary/sync</code>.
              </p>
            </div>
            {backendError && (
              <p className="text-xs text-negative" role="alert">
                {backendError}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="btn-primary !py-2 !text-xs">
                <Save size={14} aria-hidden="true" />
                Enregistrer l’URL
              </button>
              {savedBackend && (
                <button
                  type="button"
                  className="btn-ghost !py-2 !text-xs"
                  onClick={() => {
                    setBackendDraft('');
                    setBackendError('');
                    updateSettings({ finary: { backendUrl: '' } });
                    toast('URL du backend effacée. Connexion Finary non configurée.', 'info');
                  }}
                >
                  Effacer
                </button>
              )}
            </div>
          </form>

          <div className="mt-4 rounded-xl border border-border/70 bg-white/[0.025] p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Connecteur officiel</p>
            <a href={FINARY_MCP_URL} target="_blank" rel="noopener noreferrer" className="link-accent mt-1 inline-flex items-center gap-1.5 break-all text-xs">
              {FINARY_MCP_URL}
              <ExternalLink size={12} className="shrink-0" aria-hidden="true" />
            </a>
            <p className="mt-2 text-[11px] leading-relaxed text-muted/85">
              Le contrat détaillé (statut, synchronisation, format des données) est documenté dans le README du projet. Aucun secret ne doit être placé dans le frontend ni commité dans GitHub.
            </p>
          </div>
        </section>
      </div>

      {/* Autorisations */}
      <div className="grid gap-5 xl:grid-cols-2">
        <section className="card p-4 sm:p-5">
          <div className="flex items-start gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-positive/25 bg-positive/10 text-positive">
              <ShieldCheck size={15} aria-hidden="true" />
            </span>
            <div>
              <h2 className="section-title">Autorisations et confidentialité</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">Le principe est simple : lecture seule, autorisation explicite, aucun mot de passe Finary dans l’application.</p>
            </div>
          </div>
          <ul className="mt-4 space-y-2.5">
            {FINARY_SCOPES_INFO.map((item) => (
              <li key={item} className="flex items-start gap-2.5 text-[13px] leading-relaxed text-ink/85">
                <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-positive" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
          {connection.scopes.length > 0 && (
            <div className="mt-4 rounded-xl border border-border/70 bg-white/[0.025] p-3.5">
              <p className="section-kicker">Autorisations accordées (retour du backend)</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {connection.scopes.map((scope) => (
                  <Badge key={scope} tone="neutral">
                    {scope}
                  </Badge>
                ))}
              </div>
            </div>
          )}
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-border/70 bg-white/[0.025] px-3.5 py-3 text-[11px] leading-relaxed text-muted">
            <KeyRound size={14} className="mt-0.5 shrink-0 text-accent-bright" aria-hidden="true" />
            <p>
              Les jetons OAuth et les identifiants Finary restent sur le backend. Si vous utilisez un backend personnel, hébergez-le sur une adresse HTTPS et limitez l’origine autorisée à celle de l’application.
            </p>
          </div>
        </section>

        <section className="card p-4 sm:p-5">
          <h2 className="section-title">Catégories de données prévues</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Selon ce que le connecteur officiel et votre autorisation permettent d’exposer, l’application peut récupérer les catégories suivantes. Toutes ne sont pas nécessairement disponibles via le connecteur.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {['Actions', 'ETF', 'Cryptomonnaies', 'SCPI', 'Immobilier', 'Épargne', 'Crédits', 'Autres actifs'].map((label) => (
              <span key={label} className="chip cursor-default hover:border-border hover:text-muted">
                {label}
              </span>
            ))}
          </div>
          <div className="mt-4 rounded-xl border border-border/70 bg-white/[0.025] px-3.5 py-3 text-[11px] leading-relaxed text-muted">
            Une fois la synchronisation effectuée, vérifiez la cohérence de vos données dans l’onglet Patrimoine. Les comptes bancaires ne sont pas importés ; la devise de référence est l’euro.
          </div>
        </section>
      </div>

      <p className="text-[11px] leading-relaxed text-muted/70">
        Dernière vérification locale : {settings.finary.backendUrl ? (checking ? 'en cours…' : 'effectuée à chaque ouverture de cette page') : 'aucun backend configuré'}.
      </p>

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
