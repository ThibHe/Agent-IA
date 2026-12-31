import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, Inbox, X, type LucideIcon } from 'lucide-react';
import { useApp } from '../context/AppContext';

// ---------------------------------------------------------------------------
// En-tête de page
// ---------------------------------------------------------------------------

export function PageHeader({
  title,
  subtitle,
  eyebrow,
  icon: Icon,
  actions,
}: {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  icon?: LucideIcon;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-5 pb-1 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
      <div className="min-w-0">
        {eyebrow && (
          <p className="section-kicker mb-2.5 flex items-center gap-2">
            {Icon && <Icon size={14} strokeWidth={2} className="text-accent-bright" aria-hidden="true" />}
            {eyebrow}
          </p>
        )}
        <h1 className="text-balance text-3xl font-semibold leading-[1.08] tracking-[-0.025em] text-ink sm:text-[36px]">{title}</h1>
        {subtitle && <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2.5">{actions}</div>}
    </header>
  );
}

// ---------------------------------------------------------------------------
// Badge
// ---------------------------------------------------------------------------

const BADGE_TONES = {
  neutral: 'border-border bg-white/[0.04] text-muted',
  accent: 'border-accent/35 bg-accent/10 text-accent-bright',
  positive: 'border-positive/30 bg-positive/10 text-positive',
  negative: 'border-negative/30 bg-negative/10 text-negative',
  warning: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
  info: 'border-sky-400/30 bg-sky-400/10 text-sky-300',
} as const;

export type BadgeTone = keyof typeof BADGE_TONES;

export function Badge({ tone = 'neutral', children, className }: { tone?: BadgeTone; children: ReactNode; className?: string }) {
  return <span className={clsx('badge', BADGE_TONES[tone], className)}>{children}</span>;
}

// ---------------------------------------------------------------------------
// État vide
// ---------------------------------------------------------------------------

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
  compact = false,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div className={clsx('flex flex-col items-center justify-center text-center', compact ? 'px-3 py-8' : 'px-4 py-14', className)}>
      <span className="relative mb-3 inline-flex items-center justify-center text-muted/70">
        <span className="absolute h-10 w-10 rounded-full bg-accent/[0.09] blur-xl" aria-hidden="true" />
        <Icon size={compact ? 20 : 26} strokeWidth={1.5} className="relative" aria-hidden="true" />
      </span>
      <p className={clsx('font-semibold text-ink', compact ? 'text-[13px]' : 'text-[15px]')}>{title}</p>
      {description && <p className="mt-1.5 max-w-md text-[12.5px] leading-relaxed text-muted">{description}</p>}
      {action && <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Squelettes de chargement
// ---------------------------------------------------------------------------

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('skeleton', className)} aria-hidden="true" />;
}

export function PageSkeleton() {
  return (
    <div className="space-y-10" aria-busy="true" aria-label="Chargement de la page">
      <div className="space-y-3">
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-9 w-72 max-w-[70vw]" />
        <Skeleton className="h-4 w-full max-w-xl" />
      </div>
      <div className="grid gap-x-8 gap-y-8 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="border-t border-white/[0.06] pt-6">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="mt-4 h-8 w-36" />
            <Skeleton className="mt-3 h-3 w-28" />
            <Skeleton className="mt-5 h-12 w-full" />
          </div>
        ))}
      </div>
      <div className="panel-soft grid gap-8 p-6 sm:p-8 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Skeleton className="h-4 w-44" />
          <Skeleton className="mt-5 h-[280px] w-full" />
        </div>
        <div>
          <Skeleton className="h-4 w-40" />
          <Skeleton className="mx-auto mt-5 h-52 w-52 rounded-full" />
          <Skeleton className="mt-5 h-20 w-full" />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Fenêtre modale accessible
// ---------------------------------------------------------------------------

const MODAL_SIZES = {
  sm: 'sm:max-w-md',
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-2xl',
  xl: 'sm:max-w-4xl',
} as const;

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: keyof typeof MODAL_SIZES;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const timer = window.setTimeout(() => panelRef.current?.focus(), 30);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 animate-fade-in bg-black/70 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={clsx(
          'relative z-10 flex max-h-[92dvh] w-full animate-scale-in flex-col overflow-hidden rounded-t-[28px] border border-white/[0.08] bg-[#121218]/95 shadow-2xl outline-none backdrop-blur-xl sm:rounded-[28px]',
          MODAL_SIZES[size],
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.06] px-5 py-5 sm:px-7">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold tracking-tight text-ink">
              {title}
            </h2>
            {description && (
              <p id={descriptionId} className="mt-1.5 text-[13px] leading-relaxed text-muted">
                {description}
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} className="btn-icon -mr-1.5 -mt-1" aria-label="Fermer la fenêtre">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6 sm:px-7">{children}</div>
        {footer && (
          <div className="safe-bottom flex flex-wrap items-center justify-end gap-2.5 border-t border-white/[0.06] px-5 pt-4 sm:px-7">{footer}</div>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// Confirmation
// ---------------------------------------------------------------------------

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirmer',
  cancelLabel = 'Annuler',
  tone = 'danger',
  loading = false,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={tone === 'danger' ? 'btn-danger' : 'btn-primary'}
            onClick={() => void onConfirm()}
            disabled={loading}
          >
            {loading ? 'Traitement…' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="flex items-start gap-3">
        <span
          className={clsx(
            'mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border',
            tone === 'danger' ? 'border-negative/30 bg-negative/10 text-negative' : 'border-accent/30 bg-accent/10 text-accent-bright',
          )}
        >
          <AlertTriangle size={17} aria-hidden="true" />
        </span>
        <p className="text-sm leading-relaxed text-muted">{description}</p>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Notifications éphémères (toasts)
// ---------------------------------------------------------------------------

const TOAST_STYLES: Record<string, { icon: LucideIcon; className: string }> = {
  success: { icon: CheckCircle2, className: 'border-positive/35 text-positive' },
  error: { icon: AlertCircle, className: 'border-negative/35 text-negative' },
  info: { icon: Info, className: 'border-accent/35 text-accent-bright' },
};

export function ToastViewport() {
  const { toasts, dismissToast } = useApp();
  if (toasts.length === 0) return null;
  return createPortal(
    <div
      className="pointer-events-none fixed inset-x-0 bottom-4 z-[110] flex flex-col items-center gap-2 px-4 sm:bottom-6"
      role="status"
      aria-live="polite"
    >
      {toasts.map((item) => {
        const style = TOAST_STYLES[item.tone] ?? TOAST_STYLES.info;
        const Icon = style.icon;
        return (
          <div
            key={item.id}
            className={clsx(
              'pointer-events-auto flex w-full max-w-md animate-fade-up items-start gap-3 rounded-2xl border bg-[#131319]/95 px-5 py-3.5 text-sm text-ink shadow-2xl backdrop-blur-xl',
              style.className,
            )}
          >
            <Icon size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
            <p className="min-w-0 flex-1 leading-relaxed text-ink">{item.message}</p>
            <button type="button" onClick={() => dismissToast(item.id)} className="btn-icon -mr-1.5 -mt-1 h-7 w-7" aria-label="Masquer la notification">
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// Bandeau d'information
// ---------------------------------------------------------------------------

export function InfoBanner({
  tone = 'info',
  title,
  children,
  action,
  className,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'accent';
  title?: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const tones = {
    info: 'border-sky-400/25 bg-sky-400/[0.06] text-sky-200',
    warning: 'border-amber-400/25 bg-amber-400/[0.06] text-amber-100',
    danger: 'border-negative/30 bg-negative/[0.07] text-red-100',
    accent: 'border-accent/30 bg-accent/[0.07] text-ink',
  } as const;
  const icons = { info: Info, warning: AlertTriangle, danger: AlertCircle, accent: Info } as const;
  const Icon = icons[tone];
  return (
    <div className={clsx('flex flex-col gap-3 rounded-2xl px-5 py-4 text-sm sm:flex-row sm:items-center sm:justify-between', tones[tone], className)}>
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon size={17} className="mt-0.5 shrink-0 opacity-90" aria-hidden="true" />
        <div className="min-w-0 leading-relaxed">
          {title && <p className="font-semibold">{title}</p>}
          <div className={clsx(title && 'mt-0.5', 'opacity-90')}>{children}</div>
        </div>
      </div>
      {action && <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}
