import { useEffect, useRef } from 'react';
import clsx from 'clsx';
import { Maximize2, Minimize2, Plus, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { AiStatus } from '../../types';
import { LogoMark } from '../Logo';
import { ChatView } from './ChatView';

const STATUS_LABEL: Record<AiStatus, { label: string; dot: string }> = {
  not_configured: { label: 'IA non configurée', dot: 'bg-muted/70' },
  unverified: { label: 'IA à tester', dot: 'bg-amber-400' },
  connected: { label: 'IA connectée', dot: 'bg-positive' },
  error: { label: 'IA indisponible', dot: 'bg-negative' },
};

/**
 * Panneau conversationnel latéral, présent sur toutes les pages.
 * Sur mobile il occupe tout l'écran ; sur ordinateur il peut être agrandi.
 */
export function ChatPanel({
  open,
  expanded,
  onClose,
  onToggleExpand,
}: {
  open: boolean;
  expanded: boolean;
  onClose: () => void;
  onToggleExpand: () => void;
}) {
  const { settings, createConversation } = useApp();
  const statusMeta = STATUS_LABEL[settings.ai.status] ?? STATUS_LABEL.not_configured;
  const asideRef = useRef<HTMLElement>(null);

  // Le panneau reste monté pour l'animation de sortie : `inert` empêche que
  // ses boutons soient atteignables au clavier lorsqu'il est fermé.
  useEffect(() => {
    const element = asideRef.current;
    if (!element) return;
    if (open) element.removeAttribute('inert');
    else element.setAttribute('inert', '');
  }, [open]);

  // Focus initial dans la zone de saisie, uniquement à l'ouverture.
  useEffect(() => {
    if (!open) return;
    if (!window.matchMedia('(min-width: 640px)').matches) return;
    const focusTimer = window.setTimeout(() => document.getElementById('chat-input')?.focus(), 330);
    return () => window.clearTimeout(focusTimer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);

    // Verrouille le défilement de l'arrière-plan sur mobile (panneau plein écran).
    const isSmallScreen = window.matchMedia('(max-width: 639px)').matches;
    const previousOverflow = document.body.style.overflow;
    if (isSmallScreen) document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (isSmallScreen) document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  const handleNewConversation = () => {
    createConversation('general');
    window.setTimeout(() => document.getElementById('chat-input')?.focus(), 60);
  };

  return (
    <aside
      ref={asideRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Assistant ${settings.assistantName}`}
      aria-hidden={!open}
      className={clsx(
        'fixed inset-y-0 right-0 z-[70] flex h-[100dvh] w-full flex-col border-l border-border bg-[#0D0D12] shadow-2xl transition-transform duration-300 ease-out',
        expanded ? 'sm:w-full' : 'sm:w-[460px]',
        open ? 'translate-x-0' : 'pointer-events-none translate-x-full',
      )}
    >
      <header className="flex h-16 shrink-0 items-center gap-2.5 border-b border-border/70 bg-surface/60 px-3 sm:px-4">
        <LogoMark className="h-8 w-8 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold tracking-tight text-ink">{settings.assistantName}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
            <span className={clsx('h-1.5 w-1.5 rounded-full', statusMeta.dot)} aria-hidden="true" />
            {statusMeta.label}
          </p>
        </div>
        <button type="button" onClick={handleNewConversation} className="btn-icon" aria-label="Nouvelle conversation" title="Nouvelle conversation">
          <Plus size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onToggleExpand}
          className="btn-icon hidden sm:inline-flex"
          aria-label={expanded ? 'Réduire le panneau' : 'Agrandir en plein écran'}
          title={expanded ? 'Réduire le panneau' : 'Agrandir en plein écran'}
        >
          {expanded ? <Minimize2 size={17} aria-hidden="true" /> : <Maximize2 size={17} aria-hidden="true" />}
        </button>
        <button type="button" onClick={onClose} className="btn-icon" aria-label="Fermer l’assistant" title="Fermer (Échap)">
          <X size={19} aria-hidden="true" />
        </button>
      </header>

      <div className="min-h-0 flex-1">{open && <ChatView variant="panel" />}</div>
    </aside>
  );
}
