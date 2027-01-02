import { Suspense, useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { AlertTriangle, Eye, FlaskConical, Sparkles } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { STORAGE_KEYS } from '../lib/storage';
import { syncNeedsUserChoice } from '../lib/syncCore';
import { useNow } from '../hooks/useNow';
import { ConfirmDialog, PageSkeleton, ToastViewport } from './ui';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { ChatPanel } from './chat/ChatPanel';

const SIDEBAR_KEY = `${STORAGE_KEYS.chatUi}.sidebarCollapsed`;

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === '1';
  } catch {
    return false;
  }
}

function persistSidebarCollapsed(value: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_KEY, value ? '1' : '0');
  } catch {
    // Préférence non persistée : sans conséquence.
  }
}

export function Layout() {
  const { settings, finance, clearFinance, presentation, hasPin, exitPresentation, sync, toast } = useApp();
  const location = useLocation();
  useNow(60_000); // Re-rend le bandeau et le pied de page à la minute.
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readSidebarCollapsed);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatExpanded, setChatExpanded] = useState(false);
  const [confirmClearDemo, setConfirmClearDemo] = useState(false);
  const [exitOpen, setExitOpen] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    persistSidebarCollapsed(sidebarCollapsed);
  }, [sidebarCollapsed]);

  // Ferme le panneau de chat sur la page Assistant et le menu mobile à chaque navigation.
  useEffect(() => {
    setMobileNavOpen(false);
    window.scrollTo(0, 0);
    if (location.pathname === '/assistant') {
      setChatOpen(false);
      setChatExpanded(false);
    }
  }, [location.pathname]);

  const isAssistantPage = location.pathname === '/assistant';

  const handleCloseChat = useCallback(() => setChatOpen(false), []);
  const handleToggleChatExpand = useCallback(() => setChatExpanded((value) => !value), []);

  const handleQuickChat = () => {
    if (isAssistantPage) {
      document.getElementById('chat-input')?.focus();
      return;
    }
    setChatOpen(true);
  };

  const handleClearDemo = () => {
    clearFinance();
    setConfirmClearDemo(false);
    toast('Données de démonstration effacées. Vous pouvez saisir vos vraies données.', 'success');
  };

  const handleExitPresentation = async (event: FormEvent) => {
    event.preventDefault();
    if (exiting) return;
    setExiting(true);
    try {
      const ok = await exitPresentation(pinInput);
      if (!ok) {
        setPinError('Code incorrect. Réessayez.');
        return;
      }
      setExitOpen(false);
      setPinInput('');
      setPinError('');
      toast('Mode présentation désactivé. Vous pouvez de nouveau modifier vos données.', 'success');
    } catch {
      setPinError('Impossible de vérifier le code dans ce navigateur.');
    } finally {
      setExiting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen">
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden="true">
        <div className="ambient-orb -left-44 top-[-12%] h-[480px] w-[480px] animate-drift-slow bg-accent-dark/25" />
        <div className="ambient-orb right-[-12%] top-[18%] h-[560px] w-[560px] animate-drift-slow bg-accent/[0.09] [animation-delay:-9s]" />
        <div className="ambient-orb bottom-[-18%] left-[32%] h-[440px] w-[440px] animate-drift-slow bg-accent-dark/20 [animation-delay:-17s]" />
      </div>
      <a
        href="#contenu-principal"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[120] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Aller au contenu principal
      </a>

      <Sidebar
        collapsed={sidebarCollapsed}
        mobileOpen={mobileNavOpen}
        onToggleCollapse={() => setSidebarCollapsed((value) => !value)}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onOpenChat={handleQuickChat} onOpenMobileNav={() => setMobileNavOpen(true)} />

        {presentation && (
          <div className="border-b border-sky-400/20 bg-sky-400/[0.06]">
            <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-2 px-5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-8 lg:px-12">
              <div className="flex min-w-0 items-start gap-2.5 text-[13px] leading-relaxed text-sky-100 sm:items-center">
                <Eye size={16} className="mt-0.5 shrink-0 text-sky-300 sm:mt-0" aria-hidden="true" />
                <p>
                  <span className="font-semibold">Mode présentation.</span>{' '}
                  <span className="text-sky-100/85">Lecture seule : aucune modification n’est enregistrée.</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPinInput('');
                  setPinError('');
                  setExitOpen(true);
                }}
                className="self-start rounded-full bg-sky-400/10 px-3.5 py-1.5 text-xs font-semibold text-sky-100 transition-all duration-300 hover:bg-sky-400/20 focus-visible:ring-2 focus-visible:ring-sky-300 sm:self-auto"
              >
                Quitter
              </button>
            </div>
          </div>
        )}

        {finance.demoMode && (
          <div className="border-b border-amber-400/10 bg-amber-400/[0.035]">
            <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-2 px-5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-8 lg:px-12">
              <div className="flex min-w-0 items-start gap-2.5 text-[13px] leading-relaxed text-amber-100 sm:items-center">
                <FlaskConical size={16} className="mt-0.5 shrink-0 text-amber-300 sm:mt-0" aria-hidden="true" />
                <p>
                  <span className="font-semibold">Mode démonstration.</span>{' '}
                  <span className="text-amber-100/85">Tous les montants et l’historique affichés sont fictifs.</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmClearDemo(true)}
                className="self-start rounded-full bg-amber-400/10 px-3.5 py-1.5 text-xs font-semibold text-amber-100 transition-all duration-300 hover:bg-amber-400/20 focus-visible:ring-2 focus-visible:ring-amber-300 sm:self-auto"
              >
                Effacer la démo
              </button>
            </div>
          </div>
        )}

        {syncNeedsUserChoice(sync.status) && (
          <div className="border-b border-amber-400/20 bg-amber-400/[0.06]" role="alert" data-sync-warning="true">
            <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-2 px-5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-8 lg:px-12">
              <div className="flex min-w-0 items-start gap-2.5 text-[13px] leading-relaxed text-amber-100 sm:items-center">
                <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-300 sm:mt-0" aria-hidden="true" />
                <p>
                  <span className="font-semibold">Synchronisation.</span>{' '}
                  <span className="text-amber-100/85">
                    {sync.status === 'conflict'
                      ? 'Un choix est en attente : des données différentes existent sur cet appareil et sur le serveur.'
                      : 'Une suppression importante attend votre confirmation.'}
                  </span>
                </p>
              </div>
              <Link
                to="/parametres?focus=sync"
                className="self-start rounded-full bg-amber-400/10 px-3.5 py-1.5 text-xs font-semibold text-amber-100 transition-all duration-300 hover:bg-amber-400/20 focus-visible:ring-2 focus-visible:ring-amber-300 sm:self-auto"
              >
                Ouvrir la synchronisation
              </Link>
            </div>
          </div>
        )}

        <main id="contenu-principal" tabIndex={-1} className="mx-auto w-full max-w-[1680px] flex-1 px-5 pb-28 pt-7 outline-none sm:px-6 sm:pt-9 lg:px-12 lg:pb-20 lg:pt-11">
          <Suspense fallback={<PageSkeleton />}>
            <div key={location.pathname} className="animate-page-in">
              <Outlet />
            </div>
          </Suspense>
        </main>

        <footer className="hidden px-8 py-6 text-center text-[11px] text-muted/55 sm:block">
          {settings.assistantName} · Centre de contrôle personnel · Données stockées localement dans ce navigateur
        </footer>
      </div>

      <ChatPanel open={chatOpen} expanded={chatExpanded} onClose={handleCloseChat} onToggleExpand={handleToggleChatExpand} />

      {!isAssistantPage && !chatOpen && (
        <button
          type="button"
          onClick={() => setChatOpen(true)}
          className="group fixed bottom-5 right-5 z-40 inline-flex h-14 w-14 animate-float-soft items-center justify-center rounded-full bg-accent-gradient text-white shadow-glow transition-transform duration-300 hover:scale-110 active:scale-95 focus-visible:ring-2 focus-visible:ring-accent-bright focus-visible:ring-offset-2 focus-visible:ring-offset-base sm:bottom-7 sm:right-7"
          aria-label={`Ouvrir l’assistant ${settings.assistantName}`}
          aria-haspopup="dialog"
          title={`Ouvrir ${settings.assistantName}`}
        >
          <span className="pointer-events-none absolute inset-0 -z-10 animate-ping-slow rounded-full bg-accent-bright/35" aria-hidden="true" />
          <Sparkles size={23} strokeWidth={1.9} aria-hidden="true" />
          <span
            className={`absolute bottom-0.5 right-0.5 h-3 w-3 rounded-full border-2 border-base ${
              settings.ai.status === 'connected' ? 'bg-positive' : settings.ai.status === 'error' ? 'bg-negative' : 'bg-muted'
            }`}
            aria-hidden="true"
          />
        </button>
      )}

      {exitOpen && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="exit-presentation-title">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => !exiting && setExitOpen(false)} aria-hidden="true" />
          <form onSubmit={(event) => void handleExitPresentation(event)} className="relative w-full max-w-sm rounded-2xl border border-border bg-surface p-5 shadow-2xl" noValidate>
            <h2 id="exit-presentation-title" className="text-base font-semibold text-ink">
              Quitter le mode présentation ?
            </h2>
            {hasPin ? (
              <>
                <label htmlFor="exit-pin" className="label mt-4">
                  Code de sortie
                </label>
                <input
                  id="exit-pin"
                  type="password"
                  autoFocus
                  autoComplete="off"
                  className="input font-mono tracking-[0.15em]"
                  value={pinInput}
                  onChange={(event) => setPinInput(event.target.value.slice(0, 64))}
                  placeholder="••••"
                />
                {pinError && (
                  <p className="mt-2 text-xs text-negative" role="alert">
                    {pinError}
                  </p>
                )}
              </>
            ) : (
              <p className="mt-3 text-xs leading-relaxed text-muted">
                Aucun code n’est défini : la sortie est immédiate. Définissez un code dans Paramètres → Sécurité & présentation pour la protéger.
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className="btn-ghost !py-2 !text-xs" onClick={() => setExitOpen(false)} disabled={exiting}>
                Annuler
              </button>
              <button type="submit" className="btn-primary !py-2 !text-xs" disabled={exiting}>
                {exiting ? 'Vérification…' : hasPin ? 'Déverrouiller' : 'Quitter le mode présentation'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={confirmClearDemo}
        onClose={() => setConfirmClearDemo(false)}
        onConfirm={handleClearDemo}
        title="Effacer les données de démonstration ?"
        description="Tous les actifs, dettes, transactions et relevés fictifs seront supprimés. Votre agenda, vos conversations et vos préférences sont conservés."
        confirmLabel="Effacer la démo"
      />

      <ToastViewport />
    </div>
  );
}
