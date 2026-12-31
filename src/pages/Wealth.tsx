import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { CreditCard, Landmark, ShieldCheck, TrendingUp, type LucideIcon } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { PageHeader } from '../components/ui';
import Finances from './Finances';
import Investments from './Investments';
import Patrimoine from './Patrimoine';

type WealthView = 'ensemble' | 'operations' | 'investissements';

const VIEWS: { id: WealthView; label: string; hint: string; icon: LucideIcon }[] = [
  { id: 'ensemble', label: 'Vue d’ensemble', hint: 'Patrimoine, répartition et relevés', icon: Landmark },
  { id: 'operations', label: 'Crédits & opérations', hint: 'Crédits et journal des opérations', icon: CreditCard },
  { id: 'investissements', label: 'Investissements', hint: 'Positions et performances', icon: TrendingUp },
];

function normalizeView(value: string | null): WealthView {
  if (value === 'operations' || value === 'comptes' || value === 'finances') return 'operations';
  if (value === 'investissements') return 'investissements';
  return 'ensemble';
}

/**
 * Onglet unique regroupant crédits, opérations, investissements et patrimoine.
 * Chaque sous-vue réutilise son module complet (formulaires, tableaux, historiques).
 */
export default function Wealth() {
  const { finance } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const view = normalizeView(searchParams.get('vue'));

  const counts = useMemo(
    () => ({
      operations: finance.liabilities.length,
      investissements: finance.holdings.length,
    }),
    [finance.liabilities.length, finance.holdings.length],
  );

  const selectView = (next: WealthView) => {
    if (next === view) return;
    const params = new URLSearchParams(searchParams);
    params.set('vue', next);
    setSearchParams(params, { replace: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const activeView = VIEWS.find((item) => item.id === view) ?? VIEWS[0];

  return (
    <div className="space-y-8 sm:space-y-10">
      <PageHeader
        eyebrow="Finances personnelles"
        icon={Landmark}
        title="Patrimoine"
        subtitle="Vos crédits, opérations, investissements et relevés réunis dans une seule vue. Les montants proviennent uniquement de vos saisies ou d’une synchronisation autorisée."
        actions={
          <Link to="/finary" className="btn-secondary">
            <ShieldCheck size={16} aria-hidden="true" />
            Connexion Finary
          </Link>
        }
      />

      <div
        role="tablist"
        aria-label="Sections du patrimoine"
        className="panel-soft grid animate-rise gap-1.5 p-2 sm:grid-cols-3"
      >
        {VIEWS.map((item) => {
          const Icon = item.icon;
          const active = view === item.id;
          const count = item.id === 'operations' ? counts.operations : item.id === 'investissements' ? counts.investissements : null;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => selectView(item.id)}
              className={clsx(
                'group flex items-center gap-3.5 rounded-[22px] px-3.5 py-3 text-left transition-all duration-300 focus-visible:ring-2 focus-visible:ring-accent/50 sm:px-4 sm:py-3.5',
                active
                  ? 'bg-accent/[0.14] text-ink shadow-glow-sm'
                  : 'text-muted hover:bg-white/[0.035] hover:text-ink',
              )}
            >
              <span
                className={clsx(
                  'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors duration-300',
                  active ? 'bg-accent/20 text-accent-bright' : 'bg-white/[0.04] text-muted group-hover:text-ink',
                )}
              >
                <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-sm font-semibold">
                  {item.label}
                  {count !== null && (
                    <span className="tabular rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-muted">{count}</span>
                  )}
                </span>
                <span className="mt-0.5 hidden truncate text-[11px] text-muted/80 sm:block">{item.hint}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div key={view} role="tabpanel" aria-label={activeView.label} className="animate-fade-up">
        {view === 'ensemble' && <Patrimoine embedded />}
        {view === 'operations' && <Finances embedded />}
        {view === 'investissements' && <Investments embedded />}
      </div>
    </div>
  );
}
