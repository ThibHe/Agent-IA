import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import {
  Bell,
  BrainCircuit,
  Check,
  ChevronDown,
  Database,
  Download,
  HardDrive,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Palette,
  Presentation,
  RefreshCw,
  Rss,
  Settings as SettingsIcon,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserRound,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ACCENTS, DEFAULT_SETTINGS, type AccentId, type AiStatus, type BackupPayload } from '../types';
import { isAiConfigured, normalizeAiBaseUrl, testAiConnection } from '../lib/ai';
import { normalizeBackendUrl } from '../lib/finary';
import { getBackendToken, setBackendToken, setSessionToken, clearSessionToken, hasSession, onSessionChange } from '../lib/backendAuth';
import { fetchGoogleAuthConfig, loadGoogleIdentity, signInWithGoogle, type GoogleAuthConfig } from '../lib/googleAuth';
import { isValidFeedUrl } from '../lib/rss';
import { clamp, formatBytes, formatDateTime, slugify, todayISO } from '../lib/format';
import { isRecord } from '../lib/storage';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { Badge, ConfirmDialog, PageHeader, type BadgeTone } from '../components/ui';
import { FinarySettings } from '../components/FinarySettings';

type SectionId = 'compte' | 'connexions' | 'apparence' | 'donnees' | 'avance';

const SECTIONS: { id: SectionId; label: string; icon: LucideIcon }[] = [
  { id: 'compte', label: 'Compte', icon: UserRound },
  { id: 'connexions', label: 'Connexions', icon: Link2 },
  { id: 'apparence', label: 'Apparence', icon: Palette },
  { id: 'donnees', label: 'Données', icon: Database },
  { id: 'avance', label: 'Avancé', icon: SlidersHorizontal },
];

/** Anciens liens (?focus=...) : section parente et bloc à afficher. */
const FOCUS_MAP: Record<string, { section: SectionId; target: string }> = {
  identite: { section: 'compte', target: 'settings-identite' },
  compte: { section: 'compte', target: 'settings-compte' },
  presentation: { section: 'compte', target: 'settings-presentation' },
  notifications: { section: 'compte', target: 'settings-notifications' },
  connexions: { section: 'connexions', target: 'settings-connexions' },
  ia: { section: 'connexions', target: 'settings-ia' },
  sync: { section: 'connexions', target: 'settings-sync' },
  finary: { section: 'connexions', target: 'settings-finary' },
  n8n: { section: 'connexions', target: 'settings-n8n' },
  apparence: { section: 'apparence', target: 'settings-apparence' },
  donnees: { section: 'donnees', target: 'settings-donnees' },
  stockage: { section: 'avance', target: 'settings-stockage' },
  avance: { section: 'avance', target: 'settings-avance' },
  rss: { section: 'avance', target: 'settings-rss' },
};

const AI_STATUS_META: Record<AiStatus, { label: string; tone: BadgeTone; dot: string }> = {
  not_configured: { label: 'Non configurée', tone: 'neutral', dot: 'bg-muted/70' },
  unverified: { label: 'À tester', tone: 'warning', dot: 'bg-amber-400' },
  connected: { label: 'Connectée', tone: 'positive', dot: 'bg-positive' },
  error: { label: 'Erreur', tone: 'negative', dot: 'bg-negative' },
};

function isValidHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Erreur inconnue.';
}

function estimateLocalStorageBytes(): number {
  try {
    let total = 0;
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key || !key.startsWith('jarvis.')) continue;
      total += (window.localStorage.getItem(key)?.length ?? 0) + key.length;
    }
    return total * 2; // approximation en UTF-16
  } catch {
    return 0;
  }
}

function CollapsibleSection({
  id,
  icon: Icon,
  title,
  description,
  open,
  onToggle,
  children,
}: {
  id: SectionId;
  icon: LucideIcon;
  title: string;
  description: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const panelId = `settings-${id}-panel`;
  return (
    <section id={`settings-${id}`} className="card scroll-mt-24 overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-start gap-3 p-4 text-left transition-colors hover:bg-white/[0.02] focus-visible:ring-2 focus-visible:ring-accent/50 sm:p-6"
      >
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent-bright">
          <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold tracking-tight text-ink">{title}</span>
          <span className="mt-1 block max-w-3xl text-xs leading-relaxed text-muted">{description}</span>
        </span>
        <ChevronDown
          size={18}
          className={clsx('mt-1 shrink-0 text-muted transition-transform duration-200', open && 'rotate-180')}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div id={panelId} className="border-t border-border/60 px-4 py-5 sm:px-6 sm:py-6">
          {children}
        </div>
      )}
    </section>
  );
}

function SubCard({
  id,
  title,
  description,
  children,
}: {
  id?: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div id={id} className="scroll-mt-24 rounded-2xl border border-border/70 bg-white/[0.015] p-4 sm:p-5">
      <h3 className="text-sm font-semibold tracking-tight text-ink">{title}</h3>
      {description && <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">{description}</p>}
      <div className="mt-4">{children}</div>
    </div>
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={clsx(
        'relative h-6 w-11 shrink-0 rounded-full border transition-colors focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-2 focus-visible:ring-offset-card',
        checked ? 'border-accent/60 bg-accent/75' : 'border-border bg-white/[0.05]',
      )}
    >
      <span className={clsx('absolute top-1/2 h-4 w-4 -translate-y-1/2 rounded-full bg-white shadow transition-all duration-200', checked ? 'left-[22px]' : 'left-[3px]')} />
    </button>
  );
}

export default function Settings() {
  const {
    settings,
    updateSettings,
    updateAi,
    presentation,
    hasPin,
    enablePresentation,
    setSecurityPin,
    finance,
    events,
    tasks,
    conversations,
    news,
    automations,
    exportBackup,
    importBackup,
    resetAll,
    sessionActive,
    sessionExpired,
    sync,
    syncNow,
    resolveInitialSync,
    confirmDestructiveSync,
    cancelDestructiveSync,
    restoreSyncRecovery,
    toast,
  } = useApp();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();

  // -------------------------------------------------------------------------
  // Navigation interne (sections repliables)
  // -------------------------------------------------------------------------
  const focusParam = searchParams.get('focus');
  const [activeSection, setActiveSection] = useState<SectionId>('compte');
  const [openSections, setOpenSections] = useState<Record<SectionId, boolean>>({
    compte: true,
    connexions: true,
    apparence: true,
    donnees: true,
    avance: false,
  });

  const toggleSection = (id: SectionId) => {
    setOpenSections((previous) => ({ ...previous, [id]: !previous[id] }));
  };

  const goToBlock = (section: SectionId, targetId: string) => {
    setOpenSections((previous) => (previous[section] ? previous : { ...previous, [section]: true }));
    setActiveSection(section);
    window.setTimeout(() => {
      document.getElementById(targetId)?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    }, 60);
  };

  useEffect(() => {
    if (!focusParam) return;
    const focus = FOCUS_MAP[focusParam];
    if (!focus) return;
    setOpenSections((previous) => (previous[focus.section] ? previous : { ...previous, [focus.section]: true }));
    setActiveSection(focus.section);
    const timer = window.setTimeout(() => {
      document.getElementById(focus.target)?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    }, 200);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusParam]);

  // Sommaire synchronisé avec le défilement : la section visible est mise en avant.
  useEffect(() => {
    let frame = 0;
    const updateActive = () => {
      frame = 0;
      let current: SectionId = SECTIONS[0].id;
      for (const section of SECTIONS) {
        if (!openSections[section.id]) continue;
        const element = document.getElementById(`settings-${section.id}`);
        if (element && element.getBoundingClientRect().top <= 150) current = section.id;
      }
      setActiveSection(current);
    };
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(updateActive);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    updateActive();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [openSections]);

  // -------------------------------------------------------------------------
  // Identité
  // -------------------------------------------------------------------------
  const [nameDraft, setNameDraft] = useState(settings.assistantName);
  const [taglineDraft, setTaglineDraft] = useState(settings.tagline);
  useEffect(() => {
    setNameDraft(settings.assistantName);
    setTaglineDraft(settings.tagline);
  }, [settings.assistantName, settings.tagline]);

  const identityChanged = nameDraft.trim() !== settings.assistantName || taglineDraft.trim() !== settings.tagline;
  const identityValid = nameDraft.trim().length > 0 && taglineDraft.trim().length > 0;

  const handleSaveIdentity = (event: FormEvent) => {
    event.preventDefault();
    if (!identityValid) return;
    updateSettings({ assistantName: nameDraft.trim().slice(0, 40), tagline: taglineDraft.trim().slice(0, 120) });
    toast('Identité enregistrée. Le nom est mis à jour partout dans l’application.', 'success');
  };

  // -------------------------------------------------------------------------
  // Compte Google (Google Identity Services)
  // -------------------------------------------------------------------------
  const googleBackend = normalizeBackendUrl(settings.finary.backendUrl);
  const [googleConfig, setGoogleConfig] = useState<GoogleAuthConfig | null>(null);
  const [googleError, setGoogleError] = useState('');
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleSignedIn, setGoogleSignedIn] = useState(() => hasSession());
  const googleButtonRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setGoogleSignedIn(hasSession());
    return onSessionChange((detail) => setGoogleSignedIn(detail.active));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setGoogleConfig(null);
    setGoogleError('');
    if (!googleBackend) {
      setGoogleConfig({ enabled: false, clientId: null, error: 'URL du backend non configurée.' });
      return;
    }
    fetchGoogleAuthConfig(googleBackend)
      .then((config) => {
        if (!cancelled) setGoogleConfig(config);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setGoogleConfig({ enabled: false, clientId: null, error: null });
        setGoogleError(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, [googleBackend]);

  useEffect(() => {
    if (!googleConfig?.enabled || !googleConfig.clientId || googleSignedIn) return;
    let cancelled = false;
    void (async () => {
      try {
        const api = await loadGoogleIdentity();
        if (cancelled || !googleButtonRef.current) return;
        googleButtonRef.current.innerHTML = '';
        api.initialize({
          client_id: googleConfig.clientId as string,
          callback: (response) => {
            const credential = response.credential;
            if (!credential) {
              setGoogleError('Réponse Google sans jeton d’identité.');
              return;
            }
            setGoogleBusy(true);
            setGoogleError('');
            signInWithGoogle(googleBackend, credential)
              .then(({ token }) => {
                setSessionToken(token);
                setGoogleSignedIn(true);
                toast('Connexion Google réussie. Jeton de session enregistré pour 7 jours.', 'success');
              })
              .catch((error: unknown) => {
                setGoogleError(errorMessage(error));
              })
              .finally(() => setGoogleBusy(false));
          },
        });
        api.renderButton(googleButtonRef.current, {
          theme: 'filled_black',
          size: 'large',
          text: 'signin_with',
          shape: 'pill',
          locale: 'fr',
          width: 280,
        });
      } catch (error) {
        if (!cancelled) setGoogleError(errorMessage(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [googleConfig, googleSignedIn, googleBackend, toast]);

  const handleGoogleSignOut = () => {
    clearSessionToken();
    setGoogleSignedIn(false);
    setGoogleError('');
    try {
      window.google?.accounts?.id?.disableAutoSelect();
    } catch {
      // Service Google non chargé : rien à désactiver.
    }
    toast('Déconnecté. Le jeton de session a été effacé de ce navigateur.', 'info');
  };

  // -------------------------------------------------------------------------
  // Connexion IA
  // -------------------------------------------------------------------------
  const [baseUrlDraft, setBaseUrlDraft] = useState(settings.ai.baseUrl);
  const [modelDraft, setModelDraft] = useState(settings.ai.model);
  const [temperatureDraft, setTemperatureDraft] = useState(settings.ai.temperature);
  const [testingAi, setTestingAi] = useState(false);
  const [aiError, setAiError] = useState('');
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [backendTokenDraft, setBackendTokenDraft] = useState(() => getBackendToken());

  useEffect(() => {
    setBaseUrlDraft(settings.ai.baseUrl);
    setModelDraft(settings.ai.model);
    setTemperatureDraft(settings.ai.temperature);
  }, [settings.ai.baseUrl, settings.ai.model, settings.ai.temperature]);

  const aiMeta = AI_STATUS_META[settings.ai.status] ?? AI_STATUS_META.not_configured;

  const handleSaveAi = (event: FormEvent) => {
    event.preventDefault();
    const url = normalizeAiBaseUrl(baseUrlDraft);
    const model = modelDraft.trim();
    const temperature = clamp(Number(temperatureDraft), 0, 2);

    if (!url && !model) {
      updateAi({ baseUrl: '', model: '', temperature, status: 'not_configured', error: null, lastCheckedAt: null });
      setBaseUrlDraft('');
      setModelDraft('');
      setTemperatureDraft(temperature);
      setAiError('');
      setAvailableModels([]);
      toast('Connexion IA désactivée. Aucun modèle n’est configuré.', 'info');
      return;
    }
    setBackendToken(backendTokenDraft);
    if (!url || !model) {
      setAiError('Renseignez l’URL du point de terminaison ET le modèle, ou laissez les deux champs vides pour désactiver l’IA.');
      return;
    }
    if (!isValidHttpUrl(url)) {
      setAiError('L’URL du point de terminaison doit être une adresse http:// ou https:// valide.');
      return;
    }
    const changed =
      url !== normalizeAiBaseUrl(settings.ai.baseUrl) ||
      model !== settings.ai.model.trim() ||
      temperature !== settings.ai.temperature;
    updateAi({
      baseUrl: url,
      model,
      temperature,
      ...(changed || settings.ai.status === 'not_configured' ? { status: 'unverified' as const, error: null, lastCheckedAt: null } : {}),
    });
    setBaseUrlDraft(url);
    setModelDraft(model);
    setTemperatureDraft(temperature);
    setAiError('');
    toast(changed ? 'Connexion IA enregistrée. Testez la connexion pour vérifier le point de terminaison.' : 'Connexion IA enregistrée.', 'success');
  };

  const handleTestAi = async () => {
    const url = normalizeAiBaseUrl(baseUrlDraft);
    const model = modelDraft.trim();
    const temperature = clamp(Number(temperatureDraft), 0, 2);
    setBackendToken(backendTokenDraft);
    if (!isAiConfigured({ baseUrl: url, model })) {
      setAiError('Renseignez l’URL et le modèle avant de tester la connexion.');
      return;
    }
    if (!isValidHttpUrl(url)) {
      setAiError('L’URL du point de terminaison doit être une adresse http:// ou https:// valide.');
      return;
    }
    setTestingAi(true);
    setAiError('');
    try {
      const result = await testAiConnection({ baseUrl: url, model });
      const checkedAt = new Date().toISOString();
      updateAi({ baseUrl: url, model, temperature, status: 'connected', error: null, lastCheckedAt: checkedAt });
      setBaseUrlDraft(url);
      setModelDraft(model);
      setTemperatureDraft(temperature);
      setAvailableModels(result.models);
      if (result.models.length > 0 && !result.models.includes(model)) {
        const warning = `Connexion établie, mais le modèle « ${model} » n’apparaît pas dans la liste annoncée par le serveur (${result.models.length} modèle${result.models.length > 1 ? 's' : ''}). Vérifiez le nom exact.`;
        setAiError(warning);
        toast('Connexion au serveur IA réussie. Vérifiez toutefois le nom du modèle.', 'info');
      } else {
        toast(`Connexion IA réussie en ${result.latencyMs} ms.`, 'success');
      }
    } catch (error) {
      const message = errorMessage(error);
      updateAi({ baseUrl: url, model, temperature, status: 'error', error: message, lastCheckedAt: new Date().toISOString() });
      setBaseUrlDraft(url);
      setModelDraft(model);
      setAiError(message);
      setAvailableModels([]);
      toast(message, 'error');
    } finally {
      setTestingAi(false);
    }
  };

  const handleRemoveAi = () => {
    setBaseUrlDraft('');
    setModelDraft('');
    setAiError('');
    setAvailableModels([]);
    updateAi({ baseUrl: '', model: '', status: 'not_configured', error: null, lastCheckedAt: null });
    toast('Connexion IA effacée. Aucun modèle n’est configuré.', 'info');
  };

  // -------------------------------------------------------------------------
  // Sécurité & présentation
  // -------------------------------------------------------------------------
  const [pinDraft, setPinDraft] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinSaving, setPinSaving] = useState(false);

  const handleSavePin = async (event: FormEvent) => {
    event.preventDefault();
    const pin = pinDraft.trim();
    if (pin.length < 4 || pin.length > 64) {
      setPinError('Choisissez un code de 4 à 64 caractères.');
      return;
    }
    setPinError('');
    setPinSaving(true);
    try {
      await setSecurityPin(pin);
      setPinDraft('');
      toast('Code du mode présentation enregistré.', 'success');
    } catch {
      setPinError('Impossible d’enregistrer le code dans ce navigateur.');
    } finally {
      setPinSaving(false);
    }
  };

  const handleRemovePin = async () => {
    setPinSaving(true);
    try {
      await setSecurityPin(null);
      setPinDraft('');
      setPinError('');
      toast('Code supprimé. Le mode présentation pourra être quitté sans code.', 'info');
    } finally {
      setPinSaving(false);
    }
  };

  const handleStartPresentation = () => {
    enablePresentation();
    navigate('/');
  };

  // -------------------------------------------------------------------------
  // Finary (URL du backend, rangée dans Avancé)
  // -------------------------------------------------------------------------
  const [finaryDraft, setFinaryDraft] = useState(settings.finary.backendUrl);
  const [finaryError, setFinaryError] = useState('');
  useEffect(() => {
    setFinaryDraft(settings.finary.backendUrl);
  }, [settings.finary.backendUrl]);

  const handleSaveFinary = (event: FormEvent) => {
    event.preventDefault();
    const url = normalizeBackendUrl(finaryDraft);
    if (url && !isValidHttpUrl(url)) {
      setFinaryError('L’URL du backend doit être une adresse http:// ou https:// valide.');
      return;
    }
    setFinaryError('');
    updateSettings({ finary: { backendUrl: url } });
    setFinaryDraft(url);
    toast(url ? 'URL du backend Finary enregistrée. Vérifiez la connexion dans Connexions.' : 'URL effacée. Connexion Finary non configurée.', 'success');
  };

  // -------------------------------------------------------------------------
  // Proxy RSS
  // -------------------------------------------------------------------------
  const [rssDraft, setRssDraft] = useState(settings.rssProxyUrl);
  const [rssError, setRssError] = useState('');
  useEffect(() => {
    setRssDraft(settings.rssProxyUrl);
  }, [settings.rssProxyUrl]);

  const handleSaveRss = (event: FormEvent) => {
    event.preventDefault();
    const value = rssDraft.trim();
    if (value) {
      const probe = value.replace('{url}', 'https://exemple.fr/flux.rss');
      if (!isValidFeedUrl(probe)) {
        setRssError('Le proxy doit être une URL http:// ou https:// valide, avec éventuellement le paramètre {url}.');
        return;
      }
    }
    setRssError('');
    updateSettings({ rssProxyUrl: value });
    setRssDraft(value);
    toast(value ? 'Proxy RSS enregistré. Il sera utilisé au prochain chargement des flux.' : 'Proxy RSS désactivé : les flux seront interrogés directement.', 'success');
  };

  // -------------------------------------------------------------------------
  // Sauvegarde / import / réinitialisation
  // -------------------------------------------------------------------------
  const importInputRef = useRef<HTMLInputElement>(null);
  const [pendingImport, setPendingImport] = useState<{ name: string; payload: unknown; summary: string } | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [pendingSyncChoice, setPendingSyncChoice] = useState<'local' | 'server' | null>(null);
  const [resetting, setResetting] = useState(false);

  const handleExport = () => {
    try {
      const payload: BackupPayload = exportBackup();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${slugify(settings.assistantName)}-sauvegarde-${todayISO()}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      toast('Sauvegarde JSON exportée. Les documents binaires n’y sont pas inclus.', 'success');
    } catch {
      toast('Impossible de générer la sauvegarde dans ce navigateur.', 'error');
    }
  };

  const handleImportFile = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        toast('Ce fichier n’est pas un JSON valide.', 'error');
        return;
      }
      if (!isRecord(parsed) || parsed.app !== 'jarvis' || parsed.version !== 1) {
        toast("Ce fichier n'est pas une sauvegarde valide (application « jarvis », version 1 attendue).", 'error');
        return;
      }
      const financePart = isRecord(parsed.finance) ? parsed.finance : {};
      const agendaPart = isRecord(parsed.agenda) ? parsed.agenda : {};
      const chatPart = isRecord(parsed.chat) ? parsed.chat : {};
      const count = (value: unknown) => (Array.isArray(value) ? value.length : 0);
      const summary = `${count(financePart.holdings)} actif(s), ${count(financePart.liabilities)} crédit(s), ${count(agendaPart.events)} rendez-vous, ${count(chatPart.conversations)} conversation(s), ${count(parsed.automations)} automatisation(s).`;
      setPendingImport({ name: file.name, payload: parsed, summary });
    } catch {
      toast('Impossible de lire ce fichier.', 'error');
    } finally {
      if (importInputRef.current) importInputRef.current.value = '';
    }
  };

  const confirmImport = () => {
    if (!pendingImport) return;
    const result = importBackup(pendingImport.payload);
    const name = pendingImport.name;
    setPendingImport(null);
    if (result.ok) {
      setAiError('');
      setFinaryError('');
      setRssError('');
      setAvailableModels([]);
      toast(`Sauvegarde « ${name} » importée. Les données locales ont été remplacées.`, 'success');
    } else {
      toast(result.error ?? 'Import impossible.', 'error');
    }
  };

  const confirmReset = async () => {
    setResetting(true);
    try {
      await resetAll();
      setAiError('');
      setFinaryError('');
      setRssError('');
      setAvailableModels([]);
      toast(`Toutes les données locales de ${settings.assistantName} ont été effacées de ce navigateur.`, 'success');
    } finally {
      setResetting(false);
      setConfirmResetOpen(false);
    }
  };

  // -------------------------------------------------------------------------
  // Notifications
  // -------------------------------------------------------------------------
  const notificationsSupported = typeof window !== 'undefined' && 'Notification' in window;
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    notificationsSupported ? Notification.permission : 'unsupported',
  );

  const handleToggleBrowserNotifications = async () => {
    if (settings.notifications.browserEnabled) {
      updateSettings({ notifications: { browserEnabled: false } });
      toast('Notifications navigateur désactivées. Les notifications internes restent actives.', 'info');
      return;
    }
    if (!notificationsSupported) {
      toast('Les notifications navigateur ne sont pas prises en charge par ce navigateur.', 'error');
      return;
    }
    if (Notification.permission === 'granted') {
      updateSettings({ notifications: { browserEnabled: true } });
      toast('Notifications navigateur activées.', 'success');
      return;
    }
    if (Notification.permission === 'denied') {
      toast('Notifications refusées par le navigateur. Autorisez-les dans les réglages du site, puis réessayez.', 'info');
      return;
    }
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result === 'granted') {
        updateSettings({ notifications: { browserEnabled: true } });
        toast('Notifications navigateur activées. Les rappels fonctionnent lorsque l’application est ouverte dans un onglet.', 'success');
      } else {
        updateSettings({ notifications: { browserEnabled: false } });
        toast('Autorisation refusée : les notifications internes restent disponibles.', 'info');
      }
    } catch {
      toast('Impossible de demander l’autorisation de notification dans ce navigateur.', 'error');
    }
  };

  const permissionLabel =
    permission === 'granted'
      ? 'Autorisées par le navigateur'
      : permission === 'denied'
        ? 'Refusées par le navigateur'
        : permission === 'unsupported'
          ? 'Non prises en charge'
          : 'Pas encore demandées';

  // -------------------------------------------------------------------------
  // Stockage (aperçu)
  // -------------------------------------------------------------------------
  const storageBytes = useMemo(
    () => estimateLocalStorageBytes(),
    [finance, events, tasks, conversations, news, automations, settings],
  );
  const totalRuns = useMemo(() => automations.reduce((sum, automation) => sum + automation.history.length, 0), [automations]);

  const accent = settings.accent as AccentId;

  return (
    <div className="space-y-8 sm:space-y-10">
      <PageHeader
        eyebrow="Configuration"
        icon={SettingsIcon}
        title="Paramètres"
        subtitle={`Personnalisez votre compte, vos connexions, l’apparence et vos données. Les réglages sont enregistrés dans ce navigateur ; aucune clé API n’est stockée dans ${settings.assistantName}.`}
      />

      <div className="grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
        {/* Sommaire */}
        <nav className="hidden lg:block" aria-label="Sommaire des paramètres">
          <div className="card sticky top-24 space-y-1 p-2">
            {SECTIONS.map((section) => {
              const Icon = section.icon;
              return (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => goToBlock(section.id, `settings-${section.id}`)}
                  className={clsx('nav-item w-full justify-start py-2 text-left text-[13px] leading-snug', activeSection === section.id && 'nav-item-active')}
                >
                  <Icon size={16} strokeWidth={1.8} className="shrink-0" aria-hidden="true" />
                  {section.label}
                </button>
              );
            })}
          </div>
        </nav>

        <div className="min-w-0 space-y-5">
          {/* ------------------------------------------------------------------ */}
          {/* Compte                                                              */}
          {/* ------------------------------------------------------------------ */}
          <CollapsibleSection
            id="compte"
            icon={UserRound}
            title="Compte"
            description="Identité de l’assistant, compte Google, sécurité et notifications."
            open={openSections.compte}
            onToggle={() => toggleSection('compte')}
          >
            <div className="space-y-5">
              <SubCard
                id="settings-identite"
                title="Identité de l’assistant"
                description="Le nom et la signature sont utilisés dans la barre latérale, la barre supérieure, l’onglet du navigateur, les conversations et les rappels."
              >
                <form onSubmit={handleSaveIdentity} className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]" noValidate>
                  <div className="space-y-4">
                    <div>
                      <label htmlFor="settings-name" className="label">
                        Nom de l’assistant *
                      </label>
                      <input id="settings-name" className="input" value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} maxLength={40} placeholder="Ex. Assistant" />
                      <p className="mt-1.5 text-[11px] text-muted">40 caractères maximum.</p>
                    </div>
                    <div>
                      <label htmlFor="settings-tagline" className="label">
                        Signature / sous-titre *
                      </label>
                      <input id="settings-tagline" className="input" value={taglineDraft} onChange={(event) => setTaglineDraft(event.target.value)} maxLength={120} placeholder="Votre centre de contrôle personnel." />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="submit" className="btn-primary" disabled={!identityValid || !identityChanged}>
                        <Check size={16} aria-hidden="true" />
                        Enregistrer l’identité
                      </button>
                      {identityChanged && (
                        <button
                          type="button"
                          className="btn-ghost !text-xs"
                          onClick={() => {
                            setNameDraft(settings.assistantName);
                            setTaglineDraft(settings.tagline);
                          }}
                        >
                          Annuler
                        </button>
                      )}
                      {!identityValid && <span className="text-xs text-negative">Le nom et la signature ne peuvent pas être vides.</span>}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-border/70 bg-surface/60 p-4">
                    <p className="section-kicker">Aperçu</p>
                    <div className="mt-3 flex items-center gap-3">
                      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-gradient text-sm font-bold text-white shadow-glow-sm">
                        {(nameDraft.trim() || settings.assistantName).slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold tracking-wide text-ink">{nameDraft.trim() || '—'}</p>
                        <p className="mt-0.5 truncate text-[11px] text-muted">{taglineDraft.trim() || '—'}</p>
                      </div>
                    </div>
                    <p className="mt-3 text-[11px] leading-relaxed text-muted/80">
                      Le nom par défaut reste « {DEFAULT_SETTINGS.assistantName} ». L’identité est incluse dans les sauvegardes JSON.
                    </p>
                  </div>
                </form>
              </SubCard>

              <SubCard
                id="settings-compte"
                title="Compte Google"
                description="La connexion Google utilise Google Identity Services et le backend configuré dans Connexions → Finary. Le backend vérifie votre identité, puis renvoie un jeton de session valable 7 jours, gardé dans ce navigateur."
              >
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted">Statut :</span>
                    <Badge tone={googleSignedIn ? 'positive' : 'neutral'}>{googleSignedIn ? 'Connecté' : 'Non connecté'}</Badge>
                    {googleBusy && <span className="text-[11px] text-muted">Connexion en cours…</span>}
                  </div>

                  {sessionExpired && !googleSignedIn && (
                    <p className="rounded-xl border border-negative/25 bg-negative/[0.06] px-3.5 py-3 text-xs leading-relaxed text-red-100" role="alert">
                      Session expirée ou refusée par le backend (401). Reconnectez-vous avec Google ci-dessous.
                    </p>
                  )}

                  {googleConfig === null && !googleError && <p className="text-xs text-muted">Vérification de la connexion Google…</p>}

                  {googleConfig && !googleConfig.enabled && (
                    <p className="rounded-xl border border-border/70 bg-white/[0.025] px-3.5 py-3 text-xs leading-relaxed text-muted" role="status">
                      {googleConfig.error ?? 'Connexion Google non configurée sur le backend.'}
                    </p>
                  )}

                  {googleSignedIn ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <button type="button" className="btn-secondary" onClick={handleGoogleSignOut}>
                        <LogOut size={16} aria-hidden="true" />
                        Se déconnecter
                      </button>
                      <p className="text-[11px] leading-relaxed text-muted">La déconnexion efface le jeton de session. Pour vous reconnecter, utilisez le bouton Google.</p>
                    </div>
                  ) : (
                    googleConfig?.enabled && (
                      <div className="space-y-2">
                        <div ref={googleButtonRef} className="min-h-[44px]" />
                        <p className="text-[11px] leading-relaxed text-muted">Un seul compte Google est autorisé, celui défini par ALLOWED_EMAIL sur le backend.</p>
                      </div>
                    )
                  )}

                  {googleError && (
                    <p className="break-words rounded-xl border border-negative/25 bg-negative/[0.06] px-3.5 py-3 text-xs leading-relaxed text-red-100" role="alert">
                      {googleError}
                    </p>
                  )}

                  <p className="text-[11px] leading-relaxed text-muted">
                    Le jeton de session reste dans le stockage local de ce navigateur. Il est effacé à la déconnexion, à son expiration ou sur une réponse 401 du backend. Il n’est jamais inclus dans les sauvegardes JSON.
                  </p>
                </div>
              </SubCard>

              <SubCard
                id="settings-presentation"
                title="Sécurité & mode présentation"
                description="Par défaut, l’application s’ouvre en mode présentation et ne montre votre espace complet qu’après saisie du code. Le code est stocké sous forme hachée dans ce navigateur."
              >
                <div className="space-y-4">
                  <div className="rounded-xl border border-border/70 bg-white/[0.025] p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={hasPin ? 'positive' : 'neutral'}>{hasPin ? 'Code de sortie défini' : 'Aucun code défini'}</Badge>
                      {presentation && <Badge tone="info">Mode présentation actif</Badge>}
                    </div>
                    <form onSubmit={(event) => void handleSavePin(event)} className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end" noValidate>
                      <div className="min-w-0 flex-1">
                        <label htmlFor="settings-pin" className="label">
                          {hasPin ? 'Nouveau code (4 à 64 caractères)' : 'Code de sortie (4 à 64 caractères)'}
                        </label>
                        <input
                          id="settings-pin"
                          type="password"
                          autoComplete="new-password"
                          className="input max-w-full font-mono tracking-[0.15em] sm:max-w-xs"
                          value={pinDraft}
                          onChange={(event) => setPinDraft(event.target.value.slice(0, 64))}
                          placeholder="Code"
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button type="submit" className="btn-primary !py-2.5 !text-xs" disabled={pinSaving}>
                          <Check size={15} aria-hidden="true" />
                          {hasPin ? 'Changer le code' : 'Enregistrer le code'}
                        </button>
                        {hasPin && (
                          <button type="button" className="btn-ghost !py-2.5 !text-xs" onClick={() => void handleRemovePin()} disabled={pinSaving}>
                            Supprimer le code
                          </button>
                        )}
                      </div>
                    </form>
                    {pinError && (
                      <p className="mt-2 text-xs text-negative" role="alert">
                        {pinError}
                      </p>
                    )}
                    <p className="mt-2 text-[11px] leading-relaxed text-muted">
                      Dès qu’un code est défini, chaque nouvelle session (nouvel onglet ou navigateur rouvert) démarre en mode présentation : seul ce code déverrouille votre espace pour la session en cours. Il ne protège pas les données si quelqu’un ouvre les outils du navigateur : pour une vraie sécurité, une authentification côté serveur est nécessaire.
                    </p>
                  </div>

                  <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-white/[0.025] p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-[13px] font-medium text-ink">Mode présentation</p>
                      <p className="mt-1 max-w-xl text-[11px] leading-relaxed text-muted">
                        Verrouille immédiatement votre espace et l’affiche en lecture seule : plus aucune modification n’est enregistrée et la synchronisation Finary ne s’exécute plus. Définissez d’abord un code si ce n’est pas déjà fait.
                      </p>
                    </div>
                    <button type="button" className="btn-secondary shrink-0 !py-2 !text-xs" onClick={handleStartPresentation} disabled={presentation}>
                      <Presentation size={14} aria-hidden="true" />
                      {presentation ? 'Mode présentation actif' : 'Activer le mode présentation'}
                    </button>
                  </div>
                </div>
              </SubCard>

              <SubCard
                id="settings-notifications"
                title="Notifications"
                description="Les notifications internes (cloche en haut de page) sont toujours actives : tâches en retard, rendez-vous du jour, mode démonstration, erreurs. Les notifications navigateur ajoutent les rappels de l’agenda."
              >
                <div className="space-y-4">
                  <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-white/[0.025] p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-[13px] font-medium text-ink">Rappels de l’agenda par notification navigateur</p>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted">
                        Autorisation du navigateur : <span className="font-medium text-ink">{permissionLabel}</span>. Les rappels ne s’affichent que lorsque l’application est ouverte dans un onglet.
                      </p>
                      {permission === 'denied' && (
                        <p className="mt-1 text-[11px] leading-relaxed text-amber-300/90">Autorisez les notifications pour ce site dans les réglages du navigateur, puis revenez ici.</p>
                      )}
                      {permission === 'unsupported' && <p className="mt-1 text-[11px] leading-relaxed text-amber-300/90">Ce navigateur ne prend pas en charge les notifications système.</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleBrowserNotifications()}
                      disabled={permission === 'unsupported' || permission === 'denied'}
                      className={settings.notifications.browserEnabled ? 'btn-secondary shrink-0 !py-2 !text-xs' : 'btn-primary shrink-0 !py-2 !text-xs'}
                    >
                      <Bell size={14} aria-hidden="true" />
                      {settings.notifications.browserEnabled ? 'Désactiver les rappels' : 'Activer les rappels'}
                    </button>
                  </div>
                  <div className="rounded-xl border border-border/70 bg-white/[0.025] px-3.5 py-3 text-[11px] leading-relaxed text-muted">
                    <p className="flex items-start gap-2">
                      <ShieldCheck size={14} className="mt-0.5 shrink-0 text-positive" aria-hidden="true" />
                      <span>
                        <span className="font-medium text-ink/85">Notifications internes :</span> la cloche de la barre supérieure affiche les tâches à échéance dépassée ou du jour, les rendez-vous d’aujourd’hui, le mode démonstration, les erreurs de connexion IA et les flux RSS en erreur. Aucune donnée n’est envoyée à un service de notification externe.
                      </span>
                    </p>
                  </div>
                </div>
              </SubCard>
            </div>
          </CollapsibleSection>

          {/* ------------------------------------------------------------------ */}
          {/* Connexions                                                          */}
          {/* ------------------------------------------------------------------ */}
          <CollapsibleSection
            id="connexions"
            icon={Link2}
            title="Connexions"
            description="IA, Finary et n8n : un état simple et l’action principale pour chaque connexion. Les réglages techniques sont dans la section Avancé."
            open={openSections.connexions}
            onToggle={() => toggleSection('connexions')}
          >
            <div id="settings-connexions" className="scroll-mt-24 space-y-5">
              {/* IA */}
              <div id="settings-ia" className="scroll-mt-24 rounded-2xl border border-border/70 bg-white/[0.015] p-4 sm:p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent-bright">
                      <BrainCircuit size={19} strokeWidth={1.8} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold tracking-tight text-ink">Connexion IA</h3>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <span
                          className={clsx(
                            'badge',
                            aiMeta.tone === 'positive'
                              ? 'border-positive/30 bg-positive/10 text-positive'
                              : aiMeta.tone === 'warning'
                                ? 'border-amber-400/30 bg-amber-400/10 text-amber-300'
                                : aiMeta.tone === 'negative'
                                  ? 'border-negative/30 bg-negative/10 text-negative'
                                  : 'border-border bg-white/[0.04] text-muted',
                          )}
                        >
                          <span className={clsx('h-1.5 w-1.5 rounded-full', aiMeta.dot)} aria-hidden="true" />
                          {aiMeta.label}
                        </span>
                        <span className="text-[11px] text-muted">
                          {settings.ai.model?.trim() ? settings.ai.model : 'Aucun modèle choisi'}
                          {settings.ai.lastCheckedAt ? ` · dernier test : ${formatDateTime(settings.ai.lastCheckedAt)}` : ''}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className="btn-primary !py-2 !text-xs" onClick={() => void handleTestAi()} disabled={testingAi}>
                      {testingAi ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <BrainCircuit size={14} aria-hidden="true" />}
                      {testingAi ? 'Test en cours…' : 'Tester la connexion'}
                    </button>
                    {settings.ai.status !== 'not_configured' && (
                      <button type="button" className="btn-ghost !py-2 !text-xs" onClick={handleRemoveAi}>
                        Déconnecter
                      </button>
                    )}
                    <button type="button" className="btn-secondary !py-2 !text-xs" onClick={() => goToBlock('avance', 'settings-avance-ia')}>
                      <SlidersHorizontal size={14} aria-hidden="true" />
                      Réglages avancés
                    </button>
                  </div>
                </div>

                {aiError && (
                  <p
                    className={clsx(
                      'mt-4 flex items-start gap-2 rounded-xl border px-3.5 py-3 text-xs leading-relaxed',
                      settings.ai.status === 'connected' ? 'border-amber-400/25 bg-amber-400/[0.05] text-amber-100' : 'border-negative/25 bg-negative/[0.06] text-red-100',
                    )}
                    role="alert"
                  >
                    <span className="mt-0.5 shrink-0" aria-hidden="true">•</span>
                    <span className="break-words">{aiError}</span>
                  </p>
                )}
                {!aiError && settings.ai.error && settings.ai.status === 'error' && (
                  <p className="mt-4 break-words rounded-xl border border-negative/25 bg-negative/[0.06] px-3.5 py-3 text-xs leading-relaxed text-red-100" role="alert">
                    Dernière erreur enregistrée : {settings.ai.error}
                  </p>
                )}
                <p className="mt-3 text-[11px] leading-relaxed text-muted">
                  {settings.assistantName} n’affiche jamais de réponse simulée : sans point de terminaison valide, l’assistant reste inactif. L’URL, le jeton, le modèle et la température se règlent dans Avancé.
                </p>
              </div>

              {/* Finary */}
              <div id="settings-finary" className="scroll-mt-24 rounded-2xl border border-border/70 bg-white/[0.015] p-4 sm:p-5">
                <FinarySettings />
              </div>

              {/* Synchronisation entre appareils */}
              <div id="settings-sync" className="scroll-mt-24 rounded-2xl border border-border/70 bg-white/[0.015] p-4 sm:p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent-bright">
                      <RefreshCw size={19} strokeWidth={1.8} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold tracking-tight text-ink">Synchronisation entre appareils</h3>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Badge
                          tone={
                            sync.status === 'synced'
                              ? 'positive'
                              : sync.status === 'syncing'
                                ? 'info'
                                : sync.status === 'error'
                                  ? 'negative'
                                  : sync.status === 'conflict' || sync.status === 'offline'
                                    ? 'warning'
                                    : 'neutral'
                          }
                        >
                          {sync.status === 'synced'
                            ? 'À jour'
                            : sync.status === 'syncing'
                              ? 'Synchronisation…'
                              : sync.status === 'offline'
                                ? 'Hors ligne'
                                : sync.status === 'error'
                                  ? 'Erreur'
                                  : sync.status === 'conflict'
                                  ? 'Choix nécessaire'
                                  : sync.status === 'confirm'
                                    ? 'Confirmation requise'
                                    : sync.status === 'unauthenticated'
                                      ? 'Connexion requise'
                                      : 'Jamais synchronisé'}
                        </Badge>
                        <span className="text-[11px] text-muted">
                          Dernière synchro : {sync.lastSyncAt ? formatDateTime(sync.lastSyncAt) : 'jamais'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary shrink-0 !py-2 !text-xs"
                    onClick={() => void syncNow()}
                    disabled={sync.status === 'syncing'}
                  >
                    <RefreshCw size={14} className={sync.status === 'syncing' ? 'animate-spin' : undefined} aria-hidden="true" />
                    Synchroniser maintenant
                  </button>
                </div>
                <p className="mt-3 text-[11px] leading-relaxed text-muted">
                  Paramètres (sans PIN), finances saisies à la main, agenda, tâches, actualités, automatisations, voitures et conversations sont synchronisés via le backend, compressés puis chiffrés (AES-256-GCM). Les jetons, le PIN, les données de démonstration, les documents et les données Finary ne sont jamais synchronisés. La synchro se fait à la connexion, à l’ouverture, au retour sur l’onglet et après chaque modification.
                </p>

                {sync.status === 'conflict' && (
                  <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/[0.05] p-4">
                    <p className="text-xs font-medium text-ink">Données différentes sur cet appareil et sur le serveur</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted">
                      Première synchronisation : un export de sauvegarde local a été téléchargé automatiquement. Choisissez comment synchroniser. Rien n’est écrasé ni supprimé sans votre choix.
                    </p>
                    {sync.conflict && (
                      <p className="mt-2 text-[11px] leading-relaxed text-muted">
                        Cet appareil : {sync.conflict.local.conversations} conversation(s), {sync.conflict.local.tasks} tâche(s), {sync.conflict.local.events} évènement(s), {sync.conflict.local.automations} automatisation(s).
                        Serveur : {sync.conflict.remote.conversations} conversation(s), {sync.conflict.remote.tasks} tâche(s), {sync.conflict.remote.events} évènement(s), {sync.conflict.remote.automations} automatisation(s).
                      </p>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" className="btn-primary !py-2 !text-xs" onClick={() => void resolveInitialSync('merge')}>
                        Fusionner (recommandé)
                      </button>
                      <button type="button" className="btn-secondary !py-2 !text-xs" onClick={() => setPendingSyncChoice('local')}>
                        Garder cet appareil
                      </button>
                      <button type="button" className="btn-secondary !py-2 !text-xs" onClick={() => setPendingSyncChoice('server')}>
                        Garder le serveur
                      </button>
                    </div>
                    <p className="mt-2 text-[11px] leading-relaxed text-muted">
                      Fusionner réunit les données des deux côtés par identifiant, sans aucune suppression ; pour les paramètres, le serveur l’emporte. Les deux autres choix demandent une confirmation et conservent une copie récupérable de ce qui est remplacé ou supprimé.
                    </p>
                  </div>
                )}

                {sync.status === 'confirm' && (
                  <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/[0.05] p-4" role="alert">
                    <p className="text-xs font-medium text-ink">Confirmation demandée avant une suppression importante</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted">
                      {sync.destructive?.summary ?? 'La synchronisation s’apprête à supprimer des données. Confirmez pour continuer.'}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" className="btn-primary !py-2 !text-xs" onClick={() => void confirmDestructiveSync()}>
                        Confirmer la synchronisation
                      </button>
                      <button type="button" className="btn-secondary !py-2 !text-xs" onClick={cancelDestructiveSync}>
                        Annuler
                      </button>
                    </div>
                  </div>
                )}

                {(sync.error || sync.message) && (
                  <p
                    className={clsx(
                      'mt-3 break-words rounded-xl border px-3.5 py-3 text-xs leading-relaxed',
                      sync.error ? 'border-negative/25 bg-negative/[0.06] text-red-100' : 'border-border/70 bg-white/[0.025] text-muted',
                    )}
                    role={sync.error ? 'alert' : 'status'}
                  >
                    {sync.error ?? sync.message}
                  </p>
                )}

                {sync.hasRecovery && (
                  <div className="mt-3 flex flex-col gap-2 rounded-xl border border-border/70 bg-white/[0.025] p-3.5 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-[11px] leading-relaxed text-muted">
                      Une copie de données remplacées ou écartées lors d’un conflit ou d’un choix de synchro est conservée dans ce navigateur.
                    </p>
                    <button type="button" className="btn-secondary shrink-0 !py-2 !text-xs" onClick={restoreSyncRecovery}>
                      Restaurer la version locale
                    </button>
                  </div>
                )}
              </div>

              {/* n8n */}
              <div id="settings-n8n" className="scroll-mt-24 rounded-2xl border border-border/70 bg-white/[0.015] p-4 sm:p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent-bright">
                      <Zap size={19} strokeWidth={1.8} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold tracking-tight text-ink">Connexion n8n</h3>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Badge tone={automations.length > 0 ? 'positive' : 'neutral'}>
                          {automations.length > 0 ? 'Configurée' : 'Non configurée'}
                        </Badge>
                        <span className="text-[11px] text-muted">
                          {automations.length} automatisation{automations.length > 1 ? 's' : ''} · {totalRuns} exécution{totalRuns > 1 ? 's' : ''}
                        </span>
                      </div>
                    </div>
                  </div>
                  <Link to="/automatisations" className="btn-secondary shrink-0 !py-2 !text-xs">
                    Gérer les automatisations
                  </Link>
                </div>
                <p className="mt-3 text-[11px] leading-relaxed text-muted">
                  Les automatisations de {settings.assistantName} appellent les webhooks de vos workflows n8n. Aucune clé API n8n n’est stockée dans le navigateur. Ajoutez l’URL d’un nœud Webhook n8n dans Automatisations ; aucune automatisation n’est simulée.
                </p>
              </div>
            </div>
          </CollapsibleSection>

          {/* ------------------------------------------------------------------ */}
          {/* Apparence                                                           */}
          {/* ------------------------------------------------------------------ */}
          <CollapsibleSection
            id="apparence"
            icon={Palette}
            title="Apparence"
            description="Thème sombre Cramoisi par défaut, avec une couleur secondaire au choix. Les changements s’appliquent immédiatement et sont enregistrés dans ce navigateur."
            open={openSections.apparence}
            onToggle={() => toggleSection('apparence')}
          >
            <div id="settings-apparence" className="scroll-mt-24 space-y-5">
              <div>
                <p className="label">Couleur d’accentuation</p>
                <p className="mb-3 text-[11px] leading-relaxed text-muted">Le thème Cramoisi est appliqué par défaut. Choisissez une couleur personnalisée pour l’accentuer : elle s’applique immédiatement à toute l’interface.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => {
                      updateSettings({ accent: 'cramoisi' });
                      toast('Thème « Cramoisi » appliqué.', 'success');
                    }}
                    aria-pressed={accent === 'cramoisi'}
                    className={clsx(
                      'flex items-center gap-3 rounded-xl border p-3 text-left transition-all focus-visible:ring-2 focus-visible:ring-accent/50',
                      accent === 'cramoisi' ? 'border-accent/60 bg-accent/[0.08] shadow-glow-sm' : 'border-border bg-white/[0.02] hover:border-accent/35',
                    )}
                  >
                    <span
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10"
                      style={{ background: `linear-gradient(135deg, rgb(${ACCENTS.cramoisi.dark}) 0%, rgb(${ACCENTS.cramoisi.accent}) 55%, rgb(${ACCENTS.cramoisi.bright}) 100%)` }}
                      aria-hidden="true"
                    >
                      {accent === 'cramoisi' && <Check size={15} className="text-white" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium text-ink">{ACCENTS.cramoisi.label}</span>
                      <span className="mt-0.5 block font-mono text-[10px] text-muted">#B91C1C</span>
                    </span>
                  </button>
                  <label
                    className={clsx(
                      'relative flex cursor-pointer items-center gap-3 overflow-hidden rounded-xl border p-3 text-left transition-all focus-within:ring-2 focus-within:ring-accent/50',
                      accent === 'custom' ? 'border-accent/60 bg-accent/[0.08] shadow-glow-sm' : 'border-border bg-white/[0.02] hover:border-accent/35',
                    )}
                  >
                    <input
                      type="color"
                      value={settings.customAccent}
                      onChange={(event) => updateSettings({ accent: 'custom', customAccent: event.target.value })}
                      onClick={() => {
                        // Un simple clic sur la carte applique la couleur déjà enregistrée.
                        if (accent !== 'custom') updateSettings({ accent: 'custom' });
                      }}
                      className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
                      aria-label="Choisir une couleur personnalisée"
                    />
                    <span
                      className="pointer-events-none inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10"
                      style={{ backgroundColor: settings.customAccent }}
                      aria-hidden="true"
                    >
                      {accent === 'custom' && (
                        <Check size={15} className="text-white [filter:drop-shadow(0_1px_1px_rgba(0,0,0,0.55))]" />
                      )}
                    </span>
                    <span className="pointer-events-none min-w-0">
                      <span className="block truncate text-[13px] font-medium text-ink">Couleur personnalisée</span>
                      <span className="mt-0.5 block font-mono text-[10px] text-muted">
                        {accent === 'custom' ? settings.customAccent.toUpperCase() : 'Choisir une couleur…'}
                      </span>
                    </span>
                  </label>
                </div>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <p className="label">Densité d’affichage</p>
                  <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-white/[0.025] p-1" role="group" aria-label="Densité d’affichage">
                    {(['comfortable', 'compact'] as const).map((density) => (
                      <button
                        key={density}
                        type="button"
                        onClick={() => updateSettings({ density })}
                        aria-pressed={settings.density === density}
                        className={clsx(
                          'rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all focus-visible:ring-2 focus-visible:ring-accent/50',
                          settings.density === density ? 'bg-accent/20 text-ink shadow-inset' : 'text-muted hover:text-ink',
                        )}
                      >
                        {density === 'comfortable' ? 'Confortable' : 'Compacte'}
                      </button>
                    ))}
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-muted">La densité compacte réduit les espacements des cartes et des tableaux.</p>
                </div>
                <div>
                  <p className="label">Animations</p>
                  <div className="flex items-start justify-between gap-3 rounded-xl border border-border/70 bg-white/[0.02] px-3.5 py-3">
                    <div>
                      <p className="text-[13px] font-medium text-ink">Réduire les animations</p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-muted">Désactive les transitions et les animations des graphiques. La préférence système est toujours respectée.</p>
                    </div>
                    <Switch checked={settings.reduceMotion} onChange={() => updateSettings({ reduceMotion: !settings.reduceMotion })} label="Réduire les animations" />
                  </div>
                </div>
              </div>
            </div>
          </CollapsibleSection>

          {/* ------------------------------------------------------------------ */}
          {/* Données                                                             */}
          {/* ------------------------------------------------------------------ */}
          <CollapsibleSection
            id="donnees"
            icon={Database}
            title="Données"
            description="Exportez, importez ou effacez les données stockées dans ce navigateur, et consultez leur volume."
            open={openSections.donnees}
            onToggle={() => toggleSection('donnees')}
          >
            <div className="space-y-5">
              <SubCard
                id="settings-donnees"
                title="Données & sauvegarde"
                description="Les sauvegardes JSON contiennent les préférences, finances, agenda, conversations, actualités et automatisations ; les documents binaires n’y sont pas inclus."
              >
                <div className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-border/70 bg-white/[0.025] p-4">
                      <p className="text-[13px] font-medium text-ink">Exporter mes données</p>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted">Télécharge un fichier JSON lisible. Les URL de webhooks peuvent contenir des jetons secrets : conservez ce fichier en lieu sûr.</p>
                      <button type="button" className="btn-primary mt-3 !py-2 !text-xs" onClick={handleExport}>
                        <Download size={14} aria-hidden="true" />
                        Exporter la sauvegarde JSON
                      </button>
                    </div>
                    <div className="rounded-xl border border-border/70 bg-white/[0.025] p-4">
                      <p className="text-[13px] font-medium text-ink">Importer une sauvegarde</p>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted">Remplace toutes les données de l’application dans ce navigateur (hors documents). Une confirmation est demandée avant de continuer.</p>
                      <input
                        ref={importInputRef}
                        type="file"
                        accept="application/json,.json"
                        className="hidden"
                        onChange={(event) => void handleImportFile(event.target.files?.[0] ?? null)}
                        aria-hidden="true"
                        tabIndex={-1}
                      />
                      <button type="button" className="btn-secondary mt-3 !py-2 !text-xs" onClick={() => importInputRef.current?.click()}>
                        <Upload size={14} aria-hidden="true" />
                        Choisir un fichier de sauvegarde
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl border border-negative/25 bg-negative/[0.045] p-4">
                    <p className="text-[13px] font-medium text-ink">Zone sensible</p>
                    <p className="mt-1 max-w-2xl text-[11px] leading-relaxed text-muted">
                      Efface toutes les données de l’application dans ce navigateur : finances, agenda, conversations, actualités, automatisations, documents et préférences. Sans sauvegarde préalable, cette suppression est définitive.
                    </p>
                    <button type="button" className="btn-danger mt-3 !py-2 !text-xs" onClick={() => setConfirmResetOpen(true)}>
                      <Trash2 size={14} aria-hidden="true" />
                      Effacer toutes les données locales
                    </button>
                  </div>

                  <div className="space-y-2 rounded-xl border border-border/70 bg-white/[0.025] p-3.5 text-[11px] leading-relaxed text-muted">
                    <p className="flex items-start gap-2">
                      <ShieldCheck size={14} className="mt-0.5 shrink-0 text-positive" aria-hidden="true" />
                      <span>
                        <span className="font-medium text-ink/85">Confidentialité :</span> avant toute connexion à un backend, l’application ne stocke que vos préférences et les données que vous saisissez, dans le stockage local de ce navigateur. Aucune donnée financière personnelle n’est incluse dans le code public, aucun mot de passe n’est demandé et aucun faux système de connexion n’existe.
                      </span>
                    </p>
                    <p className="flex items-start gap-2">
                      <Database size={14} className="mt-0.5 shrink-0 text-accent-bright" aria-hidden="true" />
                      <span>
                        <span className="font-medium text-ink/85">Limites du stockage local :</span> les données sont liées à ce navigateur et à cet appareil. Elles disparaissent si vous videz les données du site, changez d’appareil ou utilisez la navigation privée. Exportez régulièrement une sauvegarde.
                      </span>
                    </p>
                  </div>
                </div>
              </SubCard>

            </div>
          </CollapsibleSection>

          {/* ------------------------------------------------------------------ */}
          {/* Avancé (fermé par défaut)                                           */}
          {/* ------------------------------------------------------------------ */}
          <CollapsibleSection
            id="avance"
            icon={SlidersHorizontal}
            title="Avancé"
            description="Tous les réglages techniques au même endroit : URL et jeton du backend IA, modèle, température, URL du backend Finary, proxy RSS et stockage local. Fermé par défaut."
            open={openSections.avance}
            onToggle={() => toggleSection('avance')}
          >
            <div id="settings-avance" className="scroll-mt-24 space-y-5">
              <SubCard
                id="settings-avance-ia"
                title="Connexion IA (technique)"
                description="Connectez Ollama ou un backend personnel compatible OpenAI. L’état et l’action principale restent dans Connexions."
              >
                <form onSubmit={handleSaveAi} className="space-y-4" noValidate>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                        <label htmlFor="settings-ai-url" className="label !mb-0">
                          URL du point de terminaison (compatible OpenAI)
                        </label>
                        <button
                          type="button"
                          className="btn-ghost !px-2 !py-1 !text-[11px]"
                          onClick={() => {
                            setBaseUrlDraft('http://localhost:11434/v1');
                            setAiError('');
                            toast('URL locale Ollama renseignée. Ajoutez le nom exact du modèle, puis testez la connexion.', 'info');
                          }}
                        >
                          Utiliser Ollama en local
                        </button>
                      </div>
                      <input
                        id="settings-ai-url"
                        type="url"
                        className="input font-mono !text-[12px]"
                        value={baseUrlDraft}
                        onChange={(event) => setBaseUrlDraft(event.target.value)}
                        placeholder="http://localhost:11434/v1 ou https://mon-backend.exemple.fr/v1"
                        spellCheck={false}
                        autoComplete="off"
                      />
                      <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                        Routes appelées : <code className="font-mono text-ink/80">GET /models</code> pour le test et <code className="font-mono text-ink/80">POST /chat/completions</code> pour les messages. Aucun slash final n’est nécessaire.
                      </p>
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="settings-ai-token" className="label">
                        Jeton d’accès du backend — {sessionActive ? 'facultatif (session Google active)' : 'facultatif'}
                      </label>
                      <input
                        id="settings-ai-token"
                        type="password"
                        className="input font-mono !text-[12px]"
                        value={backendTokenDraft}
                        onChange={(event) => setBackendTokenDraft(event.target.value)}
                        placeholder="Jeton défini dans AGENT_IA_TOKEN sur le backend"
                        spellCheck={false}
                        autoComplete="off"
                      />
                      <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                        {sessionActive
                          ? 'Votre session Google est active : ce jeton est facultatif, laissez le champ vide. Il ne sert qu’en secours (AGENT_IA_TOKEN).'
                          : 'Nécessaire pour un backend protégé (Cloud Run) sans session Google. Le jeton reste uniquement dans cet onglet et disparaît à sa fermeture. Il est envoyé à votre backend, jamais à Gemini.'}
                      </p>
                    </div>
                    <div>
                      <label htmlFor="settings-ai-model" className="label">
                        Modèle
                      </label>
                      <input
                        id="settings-ai-model"
                        className="input font-mono !text-[12px]"
                        value={modelDraft}
                        onChange={(event) => setModelDraft(event.target.value)}
                        placeholder="Ex. llama3.1:8b, qwen2.5:7b"
                        list="ai-model-options"
                        spellCheck={false}
                        autoComplete="off"
                      />
                      <datalist id="ai-model-options">
                        {availableModels.map((model) => (
                          <option key={model} value={model} />
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label htmlFor="settings-ai-temp" className="label">
                        Température : <span className="tabular normal-case tracking-normal text-ink">{Number(temperatureDraft).toFixed(1)}</span>
                      </label>
                      <input
                        id="settings-ai-temp"
                        type="range"
                        min={0}
                        max={2}
                        step={0.1}
                        value={temperatureDraft}
                        onChange={(event) => setTemperatureDraft(Number(event.target.value))}
                        className="mt-2.5 w-full"
                        style={{ accentColor: 'rgb(var(--accent-bright))' }}
                      />
                      <div className="mt-1 flex justify-between text-[10px] text-muted/70">
                        <span>0 · factuel</span>
                        <span>2 · créatif</span>
                      </div>
                    </div>
                  </div>

                  {availableModels.length > 0 && (
                    <div className="rounded-xl border border-border/70 bg-white/[0.025] p-3.5">
                      <p className="section-kicker">Modèles annoncés par le serveur ({availableModels.length})</p>
                      <div className="mt-2 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                        {availableModels.map((model) => (
                          <button
                            key={model}
                            type="button"
                            onClick={() => setModelDraft(model)}
                            className={clsx('chip !px-2.5 !py-1 !text-[11px]', modelDraft === model && 'chip-active')}
                            title="Utiliser ce modèle"
                          >
                            {model}
                          </button>
                        ))}
                      </div>
                      <p className="mt-2 text-[10px] text-muted/70">Cliquez sur un modèle pour le reporter dans le champ, puis enregistrez.</p>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button type="submit" className="btn-primary !py-2.5 !text-xs" disabled={testingAi}>
                      <Check size={15} aria-hidden="true" />
                      Enregistrer la connexion IA
                    </button>
                    <button type="button" className="btn-secondary !py-2.5 !text-xs" onClick={() => void handleTestAi()} disabled={testingAi}>
                      {testingAi ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <BrainCircuit size={15} aria-hidden="true" />}
                      {testingAi ? 'Test en cours…' : 'Tester la connexion'}
                    </button>
                  </div>

                  <div className="space-y-2.5 rounded-xl border border-border/70 bg-white/[0.025] p-3.5 text-[11px] leading-relaxed text-muted">
                    <p className="flex items-start gap-2">
                      <KeyRound size={14} className="mt-0.5 shrink-0 text-accent-bright" aria-hidden="true" />
                      <span>
                        <span className="font-medium text-ink/85">Aucune clé API dans le navigateur.</span> {settings.assistantName} n’envoie que le contenu de vos messages, le prompt de mode, la date de l’appareil et, si le partage est activé, un résumé local de votre patrimoine. Un backend personnel doit exposer une route compatible OpenAI et garder les clés côté serveur.
                      </span>
                    </p>
                    <p className="flex items-start gap-2">
                      <ShieldCheck size={14} className="mt-0.5 shrink-0 text-accent-bright" aria-hidden="true" />
                      <span>
                        <span className="font-medium text-ink/85">Ollama en local :</span> lancez Ollama avec l’origine de l’application autorisée, par exemple <code className="font-mono text-ink/80">OLLAMA_ORIGINS=https://votre-compte.github.io</code>. Pour un backend personnel, n’exposez que les routes nécessaires et limitez les origines autorisées.
                      </span>
                    </p>
                    <p className="flex items-start gap-2">
                      <Link2 size={14} className="mt-0.5 shrink-0 text-accent-bright" aria-hidden="true" />
                      <span>
                        <span className="font-medium text-ink/85">Évolutions prévues :</span> outils MCP autorisés et orchestration n8n via un backend. Rien n’est simulé tant que ces connecteurs ne sont pas réellement disponibles.
                      </span>
                    </p>
                  </div>
                </form>
              </SubCard>

              <SubCard
                title="Backend Finary (technique)"
                description="Adresse de base sans slash final. Backend local fourni : lancez bun run backend sur votre ordinateur, puis utilisez http://localhost:8787."
              >
                <form onSubmit={handleSaveFinary} className="space-y-3.5" noValidate>
                  <div>
                    <label htmlFor="settings-finary-url" className="label">
                      URL du backend Finary
                    </label>
                    <input
                      id="settings-finary-url"
                      type="url"
                      className="input font-mono !text-[12px]"
                      value={finaryDraft}
                      onChange={(event) => setFinaryDraft(event.target.value)}
                      placeholder="https://mon-backend.exemple.fr"
                      spellCheck={false}
                      autoComplete="off"
                    />
                    <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                      Routes attendues : <code className="font-mono text-ink/80">GET /api/finary/status</code> et <code className="font-mono text-ink/80">POST /api/finary/sync</code>. Le contrat détaillé est dans le README.
                    </p>
                  </div>
                  {finaryError && (
                    <p className="text-xs text-negative" role="alert">
                      {finaryError}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="submit" className="btn-primary !py-2.5 !text-xs">
                      <Check size={15} aria-hidden="true" />
                      Enregistrer l’URL
                    </button>
                    {normalizeBackendUrl(settings.finary.backendUrl) && (
                      <button
                        type="button"
                        className="btn-ghost !py-2.5 !text-xs"
                        onClick={() => {
                          setFinaryDraft('');
                          setFinaryError('');
                          updateSettings({ finary: { backendUrl: '' } });
                          toast('URL du backend effacée. Connexion Finary non configurée.', 'info');
                        }}
                      >
                        Effacer
                      </button>
                    )}
                    <button type="button" className="btn-ghost !py-2.5 !text-xs" onClick={() => goToBlock('connexions', 'settings-finary')}>
                      Voir l’état dans Connexions
                    </button>
                  </div>
                </form>
              </SubCard>

              <SubCard
                id="settings-rss"
                title="Proxy RSS"
                description="Les flux d’actualités sont normalement interrogés directement depuis votre navigateur. Certains sites bloquent cet accès (CORS) : indiquez ici un proxy qui relaie le flux."
              >
                <form onSubmit={handleSaveRss} className="space-y-3.5" noValidate>
                  <div>
                    <label htmlFor="settings-rss-proxy" className="label">
                      URL du proxy RSS — facultative
                    </label>
                    <input
                      id="settings-rss-proxy"
                      type="url"
                      className="input font-mono !text-[12px]"
                      value={rssDraft}
                      onChange={(event) => setRssDraft(event.target.value)}
                      placeholder="https://mon-proxy.exemple.fr/?url={url}"
                      spellCheck={false}
                      autoComplete="off"
                    />
                    <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                      Si l’URL contient <code className="font-mono text-ink/80">{'{url}'}</code>, l’application remplace ce paramètre par l’adresse du flux encodée. Sinon, il ajoute <code className="font-mono text-ink/80">?url=…</code> (ou <code className="font-mono text-ink/80">&amp;url=…</code>). Laissez vide pour interroger les flux directement. N’utilisez qu’un proxy de confiance : il voit les adresses des flux demandés.
                    </p>
                  </div>
                  {rssError && (
                    <p className="text-xs text-negative" role="alert">
                      {rssError}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="submit" className="btn-primary !py-2.5 !text-xs">
                      <Check size={15} aria-hidden="true" />
                      Enregistrer le proxy
                    </button>
                    {settings.rssProxyUrl && (
                      <button
                        type="button"
                        className="btn-ghost !py-2.5 !text-xs"
                        onClick={() => {
                          setRssDraft('');
                          setRssError('');
                          updateSettings({ rssProxyUrl: '' });
                          toast('Proxy RSS désactivé. Les flux seront interrogés directement.', 'info');
                        }}
                      >
                        Désactiver le proxy
                      </button>
                    )}
                  </div>
                </form>
              </SubCard>

              <SubCard id="settings-stockage" title="Stockage local" description={`Aperçu de ce que ${settings.assistantName} conserve dans ce navigateur.`}>
                <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  <div className="card-flat p-3.5">
                    <dt className="section-kicker">Données de l’application (localStorage)</dt>
                    <dd className="tabular mt-1.5 text-lg font-semibold text-ink">{formatBytes(storageBytes)}</dd>
                    <dd className="mt-0.5 text-[11px] text-muted">Estimation : le quota varie selon le navigateur (souvent 5 à 10 Mo).</dd>
                  </div>
                  <div className="card-flat p-3.5">
                    <dt className="section-kicker">Finances</dt>
                    <dd className="tabular mt-1.5 text-lg font-semibold text-ink">
                      {finance.holdings.length} actif{finance.holdings.length > 1 ? 's' : ''} · {finance.liabilities.length} crédit{finance.liabilities.length > 1 ? 's' : ''}
                    </dd>
                    <dd className="mt-0.5 text-[11px] text-muted">
                      {finance.snapshots.length} relevé{finance.snapshots.length > 1 ? 's' : ''} · {finance.transactions.length} opération{finance.transactions.length > 1 ? 's' : ''}
                      {finance.demoMode ? ' · mode démonstration actif' : ''}
                    </dd>
                  </div>
                  <div className="card-flat p-3.5">
                    <dt className="section-kicker">Organisation</dt>
                    <dd className="tabular mt-1.5 text-lg font-semibold text-ink">
                      {events.length} rendez-vous · {tasks.length} tâche{tasks.length > 1 ? 's' : ''}
                    </dd>
                    <dd className="mt-0.5 text-[11px] text-muted">Agenda et tâches enregistrés localement.</dd>
                  </div>
                  <div className="card-flat p-3.5">
                    <dt className="section-kicker">Assistant</dt>
                    <dd className="tabular mt-1.5 text-lg font-semibold text-ink">{conversations.length} conversation{conversations.length > 1 ? 's' : ''}</dd>
                    <dd className="mt-0.5 text-[11px] text-muted">Les messages sont conservés même sans modèle connecté.</dd>
                  </div>
                  <div className="card-flat p-3.5">
                    <dt className="section-kicker">Actualités</dt>
                    <dd className="tabular text-lg font-semibold text-ink">
                      {news.items.length} article{news.items.length > 1 ? 's' : ''} · {news.sources.length} source{news.sources.length > 1 ? 's' : ''}
                    </dd>
                    <dd className="mt-0.5 text-[11px] text-muted">Cache local des flux chargés.</dd>
                  </div>
                  <div className="card-flat p-3.5">
                    <dt className="section-kicker">Automatisations</dt>
                    <dd className="tabular mt-1.5 text-lg font-semibold text-ink">
                      {automations.length} workflow{automations.length > 1 ? 's' : ''} · {totalRuns} exécution{totalRuns > 1 ? 's' : ''}
                    </dd>
                    <dd className="mt-0.5 text-[11px] text-muted">40 dernières exécutions conservées par automatisation.</dd>
                  </div>
                </dl>
                <p className="mt-4 text-[11px] leading-relaxed text-muted/75">
                  Les anciens fichiers importés, s’il en reste dans IndexedDB, ne figurent pas dans cette estimation.
                </p>
              </SubCard>

              <div className="flex flex-col gap-2 rounded-2xl border border-border/60 bg-white/[0.015] p-4 text-[11px] leading-relaxed text-muted sm:flex-row sm:items-center sm:justify-between">
                <p>
                  {settings.assistantName} · version 1.0 · React, TypeScript, Vite, Tailwind CSS, Recharts. Hébergement statique compatible GitHub Pages.
                </p>
                <button type="button" className="link-accent self-start text-[11px] sm:self-auto" onClick={() => goToBlock('compte', 'settings-compte')}>
                  Retour en haut
                </button>
              </div>
            </div>
          </CollapsibleSection>
        </div>
      </div>

      <ConfirmDialog
        open={pendingImport !== null}
        onClose={() => setPendingImport(null)}
        onConfirm={confirmImport}
        tone="primary"
        title="Importer cette sauvegarde ?"
        description={
          pendingImport
            ? `Le fichier « ${pendingImport.name} » contient : ${pendingImport.summary} Toutes les données actuelles de ce navigateur (hors documents) seront remplacées. Cette action n’est pas annulable sans une autre sauvegarde.`
            : ''
        }
        confirmLabel="Remplacer et importer"
      />
      <ConfirmDialog
        open={pendingSyncChoice !== null}
        onClose={() => setPendingSyncChoice(null)}
        onConfirm={() => {
          const choice = pendingSyncChoice;
          setPendingSyncChoice(null);
          if (choice) void resolveInitialSync(choice);
        }}
        tone="danger"
        title={pendingSyncChoice === 'local' ? 'Garder cet appareil et remplacer le serveur ?' : 'Garder le serveur et remplacer cet appareil ?'}
        description={
          pendingSyncChoice === 'local'
            ? sync.conflict?.impactLocal ?? 'Les données du serveur seront remplacées par celles de cet appareil. Une copie récupérable est conservée.'
            : sync.conflict?.impactServer ?? 'Les données de cet appareil seront remplacées par celles du serveur. Une copie récupérable est conservée.'
        }
        confirmLabel={pendingSyncChoice === 'local' ? 'Remplacer le serveur' : 'Remplacer cet appareil'}
      />
      <ConfirmDialog
        open={confirmResetOpen}
        onClose={() => setConfirmResetOpen(false)}
        onConfirm={confirmReset}
        loading={resetting}
        title="Effacer toutes les données locales ?"
        description="Toutes les données de l’application dans ce navigateur seront supprimées : finances, agenda et tâches, conversations, actualités, automatisations, documents et préférences. L’effacement reste local : l’état de synchronisation est effacé, la session est déconnectée, et rien n’est envoyé ni supprimé sur le serveur (aucune écriture ni suppression distante). Les données effacées ne peuvent pas être récupérées sans sauvegarde."
        confirmLabel="Tout effacer définitivement"
      />
    </div>
  );
}
