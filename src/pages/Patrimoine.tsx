import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { ArrowDownRight, ArrowRight, ArrowUpRight, Coins, History, Landmark, ShieldCheck, Unlink } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  PERIODS,
  allocationTotal,
  assetAllocation,
  netWorthChange,
  netWorthSeries,
  netWorthSummary,
  portfolioStats,
  sortSnapshots,
} from '../lib/finance';
import { formatCurrency, formatDate, formatPercent, formatSignedCurrency, toISODate } from '../lib/format';
import { disconnectFinary, fetchFinaryStatus, normalizeBackendUrl } from '../lib/finary';
import { STORAGE_KEYS, writeJSON } from '../lib/storage';
import type { Period } from '../types';
import { AllocationChart, EvolutionChart } from '../components/charts';
import { InfoBanner, PageHeader } from '../components/ui';

const FINARY_CONNECTION_KEY = `${STORAGE_KEYS.settings}.finary.connection`;
const DISCONNECTED = {
  status: 'disconnected' as const,
  lastSyncAt: null,
  scopes: [],
  error: null,
  authorizeUrl: null,
};

interface PeriodMove {
  from: string;
  to: string;
  absolute: number;
  percent: number | null;
}

// ---------------------------------------------------------------------------
// Page Patrimoine (affichage uniquement)
// ---------------------------------------------------------------------------

export default function Patrimoine({ embedded = false }: { embedded?: boolean } = {}) {
  const { finance, toast, settings } = useApp();
  const [period, setPeriod] = useState<Period>('1y');
  const [mode, setMode] = useState<'net' | 'brut'>('net');
  const [finaryStatus, setFinaryStatus] = useState<'unknown' | 'connected' | 'disconnected'>('unknown');
  const [disconnecting, setDisconnecting] = useState(false);

  const now = useMemo(() => new Date(), [finance, period]);
  const summary = useMemo(() => netWorthSummary(finance), [finance]);
  const portfolio = useMemo(() => portfolioStats(finance.holdings), [finance.holdings]);
  const allocation = useMemo(() => assetAllocation(finance), [finance]);
  const allocationSum = useMemo(() => allocationTotal(allocation), [allocation]);
  const series = useMemo(() => netWorthSeries(finance, period, now), [finance, period, now]);
  const change = useMemo(() => netWorthChange(finance, period, now), [finance, period, now]);
  const periodLabel = PERIODS.find((item) => item.id === period)?.label ?? '';
  const monthlyCharges = useMemo(() => finance.liabilities.reduce((sum, item) => sum + (item.monthlyPayment ?? 0), 0), [finance.liabilities]);
  const finaryBackend = normalizeBackendUrl(settings.finary.backendUrl);

  // Rendement en dividendes et loyers : dividendes encaissés sur 12 mois (journal)
  // + revenus annuels renseignés sur les actifs (loyers SCPI, dividendes connus).
  const income = useMemo(() => {
    const cutoff = toISODate(new Date(Date.now() - 365 * 86_400_000));
    const dividends = finance.transactions
      .filter((transaction) => transaction.type === 'dividend' && transaction.date >= cutoff)
      .reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0);
    const declared = finance.holdings.reduce((sum, holding) => sum + (holding.annualIncome ?? 0), 0);
    const scpiIncome = finance.holdings.filter((holding) => holding.category === 'scpi').reduce((sum, holding) => sum + (holding.annualIncome ?? 0), 0);
    const total = dividends + declared;
    return {
      dividends,
      declared,
      scpiIncome,
      total,
      yield: portfolio.value > 0 ? (total / portfolio.value) * 100 : null,
      yieldOnCost: portfolio.invested > 0 ? (total / portfolio.invested) * 100 : null,
    };
  }, [finance.transactions, finance.holdings, portfolio.value, portfolio.invested]);

  // Points de performance : meilleure et moins bonne variation entre deux relevés consécutifs.
  const insights = useMemo(() => {
    const points = sortSnapshots(finance.snapshots)
      .map((snapshot) => ({ date: snapshot.date, value: snapshot.netWorth }))
      .filter((point): point is { date: string; value: number } => typeof point.value === 'number');
    if (points.length < 2) return null;
    let best: PeriodMove | null = null;
    let worst: PeriodMove | null = null;
    for (let index = 1; index < points.length; index += 1) {
      const previous = points[index - 1];
      const current = points[index];
      const absolute = current.value - previous.value;
      const percent = previous.value !== 0 ? (absolute / Math.abs(previous.value)) * 100 : null;
      const move: PeriodMove = { from: previous.date, to: current.date, absolute, percent };
      if (!best || absolute > best.absolute) best = move;
      if (!worst || absolute < worst.absolute) worst = move;
    }
    const first = points[0];
    const last = points[points.length - 1];
    const total = last.value - first.value;
    return {
      best,
      worst,
      first,
      last,
      count: points.length,
      total,
      totalPercent: first.value !== 0 ? (total / Math.abs(first.value)) * 100 : null,
    };
  }, [finance.snapshots]);

  useEffect(() => {
    if (!finaryBackend) {
      setFinaryStatus('disconnected');
      return;
    }
    let cancelled = false;
    fetchFinaryStatus(finaryBackend)
      .then((status) => {
        if (!cancelled) setFinaryStatus(status.status === 'connected' ? 'connected' : 'disconnected');
      })
      .catch(() => {
        if (!cancelled) setFinaryStatus('disconnected');
      });
    return () => {
      cancelled = true;
    };
  }, [finaryBackend]);

  const handleDisconnect = async () => {
    if (!finaryBackend || disconnecting) return;
    setDisconnecting(true);
    try {
      await disconnectFinary(finaryBackend);
      writeJSON(FINARY_CONNECTION_KEY, DISCONNECTED);
      setFinaryStatus('disconnected');
      toast('Connexion Finary désactivée. Les données déjà synchronisées restent affichées.', 'success');
    } catch {
      toast('Impossible de désactiver la connexion Finary. Vérifiez que le backend local est démarré.', 'error');
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <div className={embedded ? 'space-y-8' : 'space-y-8 sm:space-y-10'}>
      {!embedded && (
        <PageHeader
          eyebrow="Vue d’ensemble"
          icon={Landmark}
          title="Patrimoine"
          subtitle="Actifs, dettes et évolution de votre patrimoine. Données synchronisées depuis Finary, en lecture seule : aucune saisie ni modification dans cette page."
        />
      )}

      {/* Bascule brut / net */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="section-kicker">Mode de lecture</p>
          <p className="mt-1 text-xs text-muted">
            {mode === 'net'
              ? 'Patrimoine net = actifs bruts − dettes.'
              : 'Patrimoine brut = valeur de tous les actifs, avant déduction des dettes.'}
          </p>
        </div>
        <div className="inline-flex items-center gap-1 self-start rounded-xl border border-border bg-white/[0.025] p-1 sm:self-auto" role="group" aria-label="Affichage brut ou net">
          {([
            { id: 'net' as const, label: 'Net' },
            { id: 'brut' as const, label: 'Brut' },
          ]).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setMode(item.id)}
              aria-pressed={mode === item.id}
              className={clsx(
                'rounded-lg px-4 py-1.5 text-xs font-semibold transition-all duration-200 focus-visible:ring-2 focus-visible:ring-accent/50',
                mode === item.id ? 'bg-accent/20 text-ink shadow-inset' : 'text-muted hover:text-ink',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Indicateurs */}
      <section className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4" aria-label="Synthèse du patrimoine">
        <div className={clsx('card p-4 sm:p-5', mode === 'brut' && 'border-accent/40 bg-accent/[0.06]')}>
          <p className="section-kicker">{mode === 'net' ? 'Patrimoine net' : 'Patrimoine brut'}</p>
          <p className="tabular mt-2.5 text-2xl font-semibold tracking-tight text-ink">
            {formatCurrency(mode === 'net' ? summary.netWorth : summary.grossAssets)}
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            {mode === 'net' ? (
              change ? (
                <>
                  <span className={clsx('tabular font-semibold', change.absolute > 0 ? 'text-positive' : change.absolute < 0 ? 'text-negative' : 'text-muted')}>
                    {formatSignedCurrency(change.absolute)}
                  </span>{' '}
                  <span className={clsx('tabular', change.absolute > 0 ? 'text-positive' : change.absolute < 0 ? 'text-negative' : 'text-muted')}>
                    ({formatPercent(change.percent, { decimals: 1 })}) · {periodLabel} · depuis le {formatDate(change.since, 'short')}
                  </span>
                </>
              ) : (
                'Aucun relevé de référence sur la période.'
              )
            ) : (
              <>
                Actifs {formatCurrency(summary.grossAssets)} − dettes {formatCurrency(summary.liabilities)} ={' '}
                <span className="tabular font-semibold text-ink">{formatCurrency(summary.netWorth)} net</span>.
              </>
            )}
          </p>
        </div>
        <div className="card p-4 sm:p-5">
          <p className="section-kicker">Actifs bruts</p>
          <p className="tabular mt-2.5 text-2xl font-semibold tracking-tight text-ink">{formatCurrency(summary.grossAssets)}</p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            {finance.holdings.length === 0
              ? 'Aucun actif disponible.'
              : `${finance.holdings.length} actif${finance.holdings.length > 1 ? 's' : ''} valorisé${finance.holdings.length > 1 ? 's' : ''}, hors dettes.`}
          </p>
        </div>
        <div className="card p-4 sm:p-5">
          <p className="section-kicker">Dettes</p>
          <p className={clsx('tabular mt-2.5 text-2xl font-semibold tracking-tight', summary.liabilities > 0 ? 'text-ink' : 'text-muted')}>{formatCurrency(summary.liabilities)}</p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            {finance.liabilities.length === 0
              ? 'Aucun crédit.'
              : monthlyCharges > 0
                ? `${finance.liabilities.length} crédit${finance.liabilities.length > 1 ? 's' : ''} · ${formatCurrency(monthlyCharges)} de charges mensuelles.`
                : `${finance.liabilities.length} crédit${finance.liabilities.length > 1 ? 's' : ''}.`}
          </p>
        </div>
        <div className="card p-4 sm:p-5">
          <p className="section-kicker">Plus-value latente</p>
          <p className={clsx('tabular mt-2.5 text-2xl font-semibold tracking-tight', portfolio.gain > 0 ? 'text-positive' : portfolio.gain < 0 ? 'text-negative' : 'text-ink')}>
            {finance.holdings.length === 0 ? '—' : formatSignedCurrency(portfolio.gain)}
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            {finance.holdings.length === 0
              ? 'Aucun actif disponible.'
              : (
                <>
                  Valeur actuelle − coût de revient Finary
                  {portfolio.performance !== null && <> · {formatPercent(portfolio.performance, { decimals: 1 })}</>}
                </>
              )}
          </p>
        </div>
      </section>

      {/* Rendement en dividendes et loyers */}
      <section className="card relative overflow-hidden p-4 sm:p-5" aria-label="Rendement en dividendes et loyers">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-positive/30 bg-positive/10 text-positive">
              <Coins size={20} aria-hidden="true" />
            </span>
            <div>
              <p className="section-kicker">Rendement en dividendes &amp; loyers</p>
              <p className="tabular mt-2 text-2xl font-semibold tracking-tight text-ink">
                {formatCurrency(income.total)}
                <span className="ml-2 text-base font-medium text-positive">
                  {income.yield !== null ? formatPercent(income.yield, { signed: false, decimals: 2 }) : '—'}
                </span>
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">
                Revenu annuel estimé : {formatCurrency(income.dividends)} de dividendes sur 12 mois et {formatCurrency(income.declared)} de revenus déclarés sur les actifs
                {income.scpiIncome > 0 ? ` (dont ${formatCurrency(income.scpiIncome)} de loyers SCPI)` : ' (renseignez les loyers SCPI dans la fiche de l’actif)'}.
                {income.yieldOnCost !== null && ` · ${formatPercent(income.yieldOnCost, { signed: false, decimals: 2 })} du capital investi.`}
              </p>
            </div>
          </div>
          <div className="shrink-0 rounded-xl border border-border/70 bg-white/[0.025] px-4 py-3 text-right">
            <p className="section-kicker">Rendement / valeur</p>
            <p className="tabular mt-1 text-xl font-semibold text-positive">
              {income.yield !== null ? formatPercent(income.yield, { signed: false, decimals: 2 }) : '—'}
            </p>
            <p className="mt-0.5 text-[11px] text-muted">sur {formatCurrency(portfolio.value)} d’actifs</p>
          </div>
        </div>
      </section>

      {/* Graphiques */}
      <section className="grid gap-5 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">
          <EvolutionChart
            title="Évolution du patrimoine net"
            subtitle="Valeurs aux dates de vos relevés. Le point du jour utilise vos données actuelles."
            data={series}
            period={period}
            onPeriodChange={setPeriod}
            emptyTitle="Pas encore d’historique"
            emptyDescription="Synchronisez Finary (ou chargez la démonstration) pour créer un historique de valorisation. Deux points suffisent pour tracer une courbe."
          />
        </div>
        <section className="card flex min-w-0 flex-col p-4 sm:p-5">
          <div>
            <h2 className="section-title">Répartition des actifs</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">Par catégorie, hors dettes.</p>
          </div>
          <div className="mt-3 flex flex-1 flex-col">
            <AllocationChart
              data={allocation}
              total={allocationSum}
              emptyDescription="Synchronisez Finary pour afficher la répartition de vos actifs."
            />
          </div>
        </section>
      </section>

      {/* Repères de performance (remplace le tableau de relevés) */}
      <section className="card p-4 sm:p-5" aria-label="Repères de performance">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-accent/20 bg-accent/[0.08] text-accent-bright">
            <History size={15} aria-hidden="true" />
          </span>
          <div>
            <h2 className="section-title">Repères de performance</h2>
            <p className="mt-1 max-w-4xl text-xs leading-relaxed text-muted">
              Calculés à partir de vos relevés de patrimoine net, sans interpolation. Chaque repère compare deux relevés consécutifs.
            </p>
          </div>
        </div>

        {!insights ? (
          <p className="mt-5 rounded-xl border border-border/70 bg-white/[0.02] px-4 py-6 text-center text-xs text-muted">
            Il faut au moins deux relevés de patrimoine net pour calculer des repères de performance. Synchronisez Finary ou chargez la démonstration.
          </p>
        ) : (
          <>
            <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="card-flat flex flex-col p-4">
                <p className="section-kicker">Meilleure progression</p>
                {insights.best ? (
                  <>
                    <p className="tabular mt-2 flex items-center gap-1.5 text-xl font-semibold tracking-tight text-positive">
                      <ArrowUpRight size={17} aria-hidden="true" />
                      {formatSignedCurrency(insights.best.absolute)}
                    </p>
                    <p className="tabular mt-1 text-[11px] font-medium text-positive">
                      {insights.best.percent !== null ? formatPercent(insights.best.percent, { decimals: 1 }) : '—'}
                    </p>
                    <p className="mt-2 text-[11px] leading-relaxed text-muted">
                      Du {formatDate(insights.best.from, 'medium')} au {formatDate(insights.best.to, 'medium')}.
                    </p>
                  </>
                ) : (
                  <p className="mt-2 text-xs text-muted">—</p>
                )}
              </div>
              <div className="card-flat flex flex-col p-4">
                <p className="section-kicker">Plus forte baisse</p>
                {insights.worst ? (
                  <>
                    <p className={clsx('tabular mt-2 flex items-center gap-1.5 text-xl font-semibold tracking-tight', insights.worst.absolute < 0 ? 'text-negative' : 'text-positive')}>
                      <ArrowDownRight size={17} aria-hidden="true" />
                      {formatSignedCurrency(insights.worst.absolute)}
                    </p>
                    <p className={clsx('tabular mt-1 text-[11px] font-medium', insights.worst.absolute < 0 ? 'text-negative' : 'text-positive')}>
                      {insights.worst.percent !== null ? formatPercent(insights.worst.percent, { decimals: 1 }) : '—'}
                    </p>
                    <p className="mt-2 text-[11px] leading-relaxed text-muted">
                      Du {formatDate(insights.worst.from, 'medium')} au {formatDate(insights.worst.to, 'medium')}.
                    </p>
                  </>
                ) : (
                  <p className="mt-2 text-xs text-muted">—</p>
                )}
              </div>
              <div className="card-flat flex flex-col p-4">
                <p className="section-kicker">Évolution sur l’historique</p>
                <p className={clsx('tabular mt-2 text-xl font-semibold tracking-tight', insights.total > 0 ? 'text-positive' : insights.total < 0 ? 'text-negative' : 'text-ink')}>
                  {formatSignedCurrency(insights.total)}
                </p>
                <p className="tabular mt-1 text-[11px] text-muted">
                  {insights.totalPercent !== null ? formatPercent(insights.totalPercent, { decimals: 1 }) : '—'} depuis le {formatDate(insights.first.date, 'medium')}
                </p>
                <p className="mt-2 text-[11px] leading-relaxed text-muted">
                  {formatCurrency(insights.first.value)} → {formatCurrency(insights.last.value)}
                </p>
              </div>
              <div className="card-flat flex flex-col p-4">
                <p className="section-kicker">Dernier relevé</p>
                <p className="mt-2 text-sm font-semibold tracking-tight text-ink">{formatDate(insights.last.date, 'long')}</p>
                <p className="tabular mt-1 text-[11px] text-muted">{formatCurrency(insights.last.value)}</p>
                <p className="mt-2 text-[11px] leading-relaxed text-muted">
                  {insights.count} relevé{insights.count > 1 ? 's' : ''} au total, du {formatDate(insights.first.date, 'short')} au {formatDate(insights.last.date, 'short')}.
                </p>
              </div>
            </div>
          </>
        )}
      </section>

      {/* Accès Finary : masqué une fois la connexion établie */}
      {finaryStatus !== 'connected' && (
        <section className="card flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent-bright">
              <ShieldCheck size={19} aria-hidden="true" />
            </span>
            <div>
              <h2 className="section-title">Connexion Finary</h2>
              <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">
                Récupérez automatiquement vos actifs, dettes et objectifs Finary par le connecteur MCP officiel, à travers un backend sécurisé en lecture seule. Aucun mot de passe Finary n’est demandé dans l’application.
              </p>
              <p className="mt-1.5 text-[11px] text-muted/80">
                {finaryBackend
                  ? finaryStatus === 'unknown'
                    ? 'Vérification de la connexion Finary…'
                    : 'Connexion Finary non active : ouvrez la page Finary pour vous connecter et synchroniser.'
                  : 'Connexion Finary non configurée.'}
              </p>
            </div>
          </div>
          <Link to="/finary" className="btn-secondary shrink-0 !py-2 !text-xs">
            Ouvrir la connexion Finary
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </section>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <InfoBanner tone="info" className="flex-1">
          Dernière valorisation :{' '}
          <span className="font-semibold">
            {insights ? formatDate(insights.last.date, 'long') : 'aucune'}
          </span>
          . Le point « aujourd’hui » des graphiques est calculé en direct avec vos positions actuelles.
        </InfoBanner>
        {finaryStatus === 'connected' && (
          <button
            type="button"
            className="btn-ghost shrink-0 self-start !px-2.5 !py-1.5 !text-[11px] text-muted hover:text-negative sm:self-center"
            onClick={() => void handleDisconnect()}
            disabled={disconnecting}
            title="Désactiver la connexion Finary (les données déjà synchronisées restent affichées)"
          >
            <Unlink size={13} aria-hidden="true" />
            {disconnecting ? 'Désactivation…' : 'Désactiver Finary'}
          </button>
        )}
      </div>
    </div>
  );
}
