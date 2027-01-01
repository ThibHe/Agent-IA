import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import clsx from 'clsx';
import { ArrowUpRight, CalendarClock, CreditCard, TrendingUp } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { netWorthSummary } from '../lib/finance';
import { formatCurrency, formatDate, formatPercent, round2, uid } from '../lib/format';
import {
  LIABILITY_TYPE_META,
  type Holding,
  type Liability,
  type LiabilityType,
} from '../types';
import { Badge, EmptyState, InfoBanner, Modal, PageHeader } from '../components/ui';
import { useReducedMotion } from '../hooks/useReducedMotion';

type TabId = 'liabilities' | 'schedule';

// ---------------------------------------------------------------------------
// Lien entre un crédit et l'actif qu'il finance (ex. crédit SCPI → Corum Origin)
// ---------------------------------------------------------------------------

const NAME_STOP_WORDS = new Set([
  'credit',
  'conso',
  'consommation',
  'dedie',
  'dediee',
  'de',
  'du',
  'des',
  'la',
  'le',
  'les',
  'scpi',
  'immobilier',
  'immobiliere',
  'pret',
  'loan',
  'pour',
  'avec',
  'sur',
]);

function nameTokens(value: string): string[] {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !NAME_STOP_WORDS.has(token));
}

/** Retourne l'actif financé par le crédit, ou null si aucun ne correspond. */
function linkedHolding(liability: Liability, holdings: Holding[]): Holding | null {
  const loanTokens = nameTokens(liability.name);
  for (const holding of holdings) {
    const tokens = nameTokens(holding.name);
    if (tokens.length > 0 && tokens.every((token) => loanTokens.includes(token))) return holding;
  }
  if (/scpi/i.test(liability.name)) {
    const scpis = holdings.filter((holding) => holding.category === 'scpi');
    if (scpis.length === 1) return scpis[0];
  }
  return null;
}

function LinkedHoldingLink({ holding }: { holding: Holding | null }) {
  if (!holding) return <span className="text-muted">—</span>;
  return (
    <Link
      to="/patrimoine?vue=investissements"
      className="inline-flex items-center gap-1 text-accent-bright underline-offset-4 transition-colors hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-accent/50"
      title="Ouvrir l’actif dans Investissements"
    >
      {holding.name}
      <ArrowUpRight size={12} aria-hidden="true" />
    </Link>
  );
}

// ---------------------------------------------------------------------------
// Formulaire : dette
// ---------------------------------------------------------------------------

function LiabilityModal({
  open,
  liability,
  onClose,
  onSave,
}: {
  open: boolean;
  liability: Liability | null;
  onClose: () => void;
  onSave: (liability: Liability) => void;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<LiabilityType>('credit_immobilier');
  const [balance, setBalance] = useState('');
  const [monthlyPayment, setMonthlyPayment] = useState('');
  const [rate, setRate] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(liability?.name ?? '');
    setType(liability?.type ?? 'credit_immobilier');
    setBalance(liability ? String(liability.balance) : '');
    setMonthlyPayment(liability?.monthlyPayment !== undefined ? String(liability.monthlyPayment) : '');
    setRate(liability?.rate !== undefined ? String(liability.rate) : '');
    setError('');
  }, [open, liability]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError('Le nom du crédit est obligatoire.');
      return;
    }
    const balanceValue = Number(balance);
    if (balance.trim() === '' || !Number.isFinite(balanceValue) || balanceValue < 0) {
      setError('Le capital restant dû doit être un montant positif ou nul.');
      return;
    }
    const next: Liability = { id: liability?.id ?? uid('debt'), name: name.trim(), type, balance: round2(balanceValue) };
    if (monthlyPayment.trim() !== '') {
      const monthlyValue = Number(monthlyPayment);
      if (!Number.isFinite(monthlyValue) || monthlyValue < 0) {
        setError('La mensualité doit être un montant positif ou nul.');
        return;
      }
      next.monthlyPayment = round2(monthlyValue);
    }
    if (rate.trim() !== '') {
      const rateValue = Number(rate);
      if (!Number.isFinite(rateValue) || rateValue < 0) {
        setError('Le taux doit être un nombre positif ou nul.');
        return;
      }
      next.rate = rateValue;
    }
    onSave(next);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={liability ? 'Modifier le crédit' : 'Ajouter un crédit'}
      description="Les dettes sont déduites de vos actifs pour calculer le patrimoine net."
      size="md"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" form="liability-form" className="btn-primary">
            {liability ? 'Enregistrer' : 'Ajouter le crédit'}
          </button>
        </>
      }
    >
      <form id="liability-form" onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <div className="sm:col-span-2">
          <label htmlFor="liability-name" className="label">
            Nom du crédit *
          </label>
          <input id="liability-name" className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex. Prêt immobilier résidence principale" autoFocus maxLength={80} />
        </div>
        <div>
          <label htmlFor="liability-type" className="label">
            Type
          </label>
          <select id="liability-type" className="input" value={type} onChange={(event) => setType(event.target.value as LiabilityType)}>
            {(Object.keys(LIABILITY_TYPE_META) as LiabilityType[]).map((item) => (
              <option key={item} value={item}>
                {LIABILITY_TYPE_META[item]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="liability-balance" className="label">
            Capital restant dû (€) *
          </label>
          <input id="liability-balance" type="number" step="0.01" min="0" className="input tabular" value={balance} onChange={(event) => setBalance(event.target.value)} inputMode="decimal" placeholder="0,00" />
        </div>
        <div>
          <label htmlFor="liability-monthly" className="label">
            Mensualité (€) — facultatif
          </label>
          <input id="liability-monthly" type="number" step="0.01" min="0" className="input tabular" value={monthlyPayment} onChange={(event) => setMonthlyPayment(event.target.value)} inputMode="decimal" placeholder="0,00" />
        </div>
        <div>
          <label htmlFor="liability-rate" className="label">
            Taux annuel (%) — facultatif
          </label>
          <input id="liability-rate" type="number" step="0.01" min="0" className="input tabular" value={rate} onChange={(event) => setRate(event.target.value)} inputMode="decimal" placeholder="Ex. 1,35" />
        </div>
        {error && (
          <p className="text-sm text-negative sm:col-span-2" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Échéancier prévisionnel des crédits
// ---------------------------------------------------------------------------

interface SchedulePoint {
  month: string;
  remaining: number;
  principalRepaid: number;
  interestPaid: number;
}

interface LoanSchedule {
  points: SchedulePoint[];
  totalPrincipal: number;
  totalInterest: number;
  endMonth: string;
}

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function addMonths(base: Date, months: number): Date {
  return new Date(base.getFullYear(), base.getMonth() + months, 1);
}

/**
 * Simule un échéancier mensuel à partir du capital restant dû, du taux annuel et de la mensualité.
 * Renvoie null si les données sont insuffisantes (mensualité absente ou inférieure aux intérêts).
 */
function buildLoanSchedule(liability: Liability): LoanSchedule | null {
  const payment = liability.monthlyPayment;
  if (payment === undefined || !Number.isFinite(payment) || payment <= 0 || liability.balance <= 0) return null;
  const annualRate = liability.rate !== undefined && Number.isFinite(liability.rate) && liability.rate >= 0 ? liability.rate : 0;
  const monthlyRate = annualRate / 100 / 12;
  const principal = liability.balance;
  let balance = principal;
  let interestPaid = 0;
  const start = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const points: SchedulePoint[] = [{ month: monthKey(start), remaining: round2(balance), principalRepaid: 0, interestPaid: 0 }];
  let monthIndex = 0;
  while (balance > 0.005 && monthIndex < 600) {
    monthIndex += 1;
    const interest = balance * monthlyRate;
    const principalPart = Math.min(payment - interest, balance);
    if (principalPart <= 0) return null;
    balance = Math.max(0, balance - principalPart);
    interestPaid += interest;
    points.push({
      month: monthKey(addMonths(start, monthIndex)),
      remaining: round2(balance),
      principalRepaid: round2(principal - balance),
      interestPaid: round2(interestPaid),
    });
  }
  if (balance > 0.005) return null;
  return { points, totalPrincipal: principal, totalInterest: interestPaid, endMonth: points[points.length - 1].month };
}

function formatMonthLabel(key: string): string {
  const [year, month] = key.split('-').map(Number);
  if (!year || !month) return key;
  return new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit' }).format(new Date(year, month - 1, 1));
}

function formatMonthLong(key: string): string {
  const [year, month] = key.split('-').map(Number);
  if (!year || !month) return key;
  return new Intl.DateTimeFormat('fr-FR', { month: 'short', year: 'numeric' }).format(new Date(year, month - 1, 1));
}

function formatScheduleAmount(value: number): string {
  if (Math.abs(value) >= 1_000_000) return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(value / 1_000_000)} M€`;
  if (Math.abs(value) >= 1_000) return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(value / 1_000)} k€`;
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(value)} €`;
}

const CAPITAL_COLOR = '#38BDF8';
const INTEREST_COLOR = '#F59E0B';

function LoanScheduleCard({ liabilities }: { liabilities: Liability[] }) {
  const reduceMotion = useReducedMotion();
  const capitalGradientId = `loan-cap-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const interestGradientId = `loan-int-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const today = useMemo(() => new Date(), []);
  const overview = useMemo(() => {
    const schedules = liabilities.map(buildLoanSchedule).filter((item): item is LoanSchedule => item !== null);
    if (schedules.length === 0) return null;
    const start = new Date(today.getFullYear(), today.getMonth(), 1);
    const maxLength = Math.max(...schedules.map((schedule) => schedule.points.length));
    const points: SchedulePoint[] = [];
    for (let index = 0; index < maxLength; index += 1) {
      let remaining = 0;
      let principalRepaid = 0;
      let interestPaid = 0;
      for (const schedule of schedules) {
        const point = schedule.points[Math.min(index, schedule.points.length - 1)];
        remaining += point.remaining;
        principalRepaid += point.principalRepaid;
        interestPaid += point.interestPaid;
      }
      points.push({
        month: monthKey(addMonths(start, index)),
        remaining: round2(remaining),
        principalRepaid: round2(principalRepaid),
        interestPaid: round2(interestPaid),
      });
    }
    return {
      points,
      totalInterest: schedules.reduce((sum, schedule) => sum + schedule.totalInterest, 0),
      endMonth: schedules.reduce((latest, schedule) => (schedule.endMonth > latest ? schedule.endMonth : latest), schedules[0].endMonth),
      covered: schedules.length,
      excluded: liabilities.length - schedules.length,
    };
  }, [liabilities, today]);

  if (liabilities.length === 0) return null;

  const totalRemaining = liabilities.reduce((sum, item) => sum + item.balance, 0);

  return (
    <section className="card p-4 sm:p-5" aria-label="Échéancier prévisionnel des crédits">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="section-title">Échéancier prévisionnel</h2>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">
            Simulation mensuelle à partir du capital restant dû, du taux annuel et de la mensualité. Hypothèse : taux et mensualité constants, sans remboursement anticipé ni frais.
          </p>
        </div>
        {overview && (
          <ul className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted" aria-label="Légende du graphique">
            <li className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: CAPITAL_COLOR }} aria-hidden="true" />
              Capital remboursé
            </li>
            <li className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: INTEREST_COLOR }} aria-hidden="true" />
              Intérêts payés
            </li>
            <li className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-accent-bright" aria-hidden="true" />
              Capital restant dû
            </li>
          </ul>
        )}
      </div>

      {!overview ? (
        <p className="mt-4 rounded-xl border border-border/70 bg-white/[0.02] px-4 py-5 text-xs leading-relaxed text-muted">
          Renseignez une mensualité (et un taux) pour chaque crédit afin de calculer l’échéancier. Sans mensualité suffisante pour couvrir les intérêts, aucune simulation n’est possible.
        </p>
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="card-flat p-4">
              <p className="section-kicker">Capital restant dû</p>
              <p className="tabular mt-2 text-xl font-semibold tracking-tight text-ink">{formatCurrency(totalRemaining)}</p>
              <p className="mt-1.5 text-[11px] text-muted">Sur {overview.covered} crédit{overview.covered > 1 ? 's' : ''} simulé{overview.covered > 1 ? 's' : ''}.</p>
            </div>
            <div className="card-flat p-4">
              <p className="section-kicker">Intérêts restants estimés</p>
              <p className="tabular mt-2 text-xl font-semibold tracking-tight text-ink">{formatCurrency(overview.totalInterest)}</p>
              <p className="mt-1.5 text-[11px] text-muted">Soit {formatCurrency(totalRemaining + overview.totalInterest)} à rembourser au total (capital + intérêts).</p>
            </div>
            <div className="card-flat p-4">
              <p className="section-kicker">Dernier remboursement estimé</p>
              <p className="tabular mt-2 text-xl font-semibold tracking-tight text-ink">{formatMonthLabel(overview.endMonth)}</p>
              <p className="mt-1.5 text-[11px] text-muted">
                {overview.excluded > 0 ? `${overview.excluded} crédit${overview.excluded > 1 ? 's' : ''} non simulé${overview.excluded > 1 ? 's' : ''} (mensualité manquante).` : 'Tous les crédits sont pris en compte.'}
              </p>
            </div>
          </div>

          <div className="mt-5 h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={overview.points} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id={capitalGradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={CAPITAL_COLOR} stopOpacity={0.34} />
                    <stop offset="100%" stopColor={CAPITAL_COLOR} stopOpacity={0.04} />
                  </linearGradient>
                  <linearGradient id={interestGradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={INTEREST_COLOR} stopOpacity={0.34} />
                    <stop offset="100%" stopColor={INTEREST_COLOR} stopOpacity={0.04} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.055)" strokeDasharray="3 6" vertical={false} />
                <XAxis
                  dataKey="month"
                  tickFormatter={(value: string) => formatMonthLabel(value)}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: '#9CA3AF', fontSize: 11 }}
                  interval="preserveStartEnd"
                  minTickGap={22}
                  dy={8}
                />
                <YAxis
                  tickFormatter={(value: number) => formatScheduleAmount(value)}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: '#9CA3AF', fontSize: 11 }}
                  width={62}
                  domain={[0, 'auto']}
                />
                <Tooltip
                  formatter={(value: number, name: string) => [formatCurrency(value), name]}
                  labelFormatter={(label: string) => formatMonthLong(label)}
                  contentStyle={{ background: '#14141b', border: '1px solid rgba(255,255,255,0.09)', borderRadius: 14, fontSize: 12 }}
                  labelStyle={{ color: '#9CA3AF', fontSize: 11 }}
                  cursor={{ stroke: 'rgba(255,255,255,0.16)', strokeDasharray: '4 4' }}
                />
                <Area
                  type="monotone"
                  dataKey="principalRepaid"
                  name="Capital remboursé"
                  stackId="repaid"
                  stroke={CAPITAL_COLOR}
                  strokeWidth={1.8}
                  fill={`url(#${capitalGradientId})`}
                  dot={false}
                  isAnimationActive={!reduceMotion}
                  animationDuration={650}
                />
                <Area
                  type="monotone"
                  dataKey="interestPaid"
                  name="Intérêts payés"
                  stackId="repaid"
                  stroke={INTEREST_COLOR}
                  strokeWidth={1.8}
                  fill={`url(#${interestGradientId})`}
                  dot={false}
                  isAnimationActive={!reduceMotion}
                  animationDuration={650}
                />
                <Line
                  type="monotone"
                  dataKey="remaining"
                  name="Capital restant dû"
                  stroke="rgb(var(--accent-bright))"
                  strokeWidth={2.4}
                  dot={false}
                  activeDot={{ r: 4.5, fill: 'rgb(var(--accent-bright))', stroke: '#09090D', strokeWidth: 2 }}
                  isAnimationActive={!reduceMotion}
                  animationDuration={650}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-muted/75">
            Les aires empilées séparent le capital remboursé des intérêts payés depuis aujourd’hui. La courbe est le capital restant dû. Le graphique s’arrête à l’extinction du dernier crédit simulé.
          </p>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Onglet Échéancier : tableau mensuel par crédit
// ---------------------------------------------------------------------------

function LoanScheduleTable({ liability, holding }: { liability: Liability; holding: Holding | null }) {
  const [expanded, setExpanded] = useState(false);
  const schedule = useMemo(() => buildLoanSchedule(liability), [liability]);

  const rows = useMemo(() => {
    if (!schedule) return [];
    const list: { month: string; payment: number; principal: number; interest: number; remaining: number }[] = [];
    for (let index = 1; index < schedule.points.length; index += 1) {
      const previous = schedule.points[index - 1];
      const point = schedule.points[index];
      const principal = round2(point.principalRepaid - previous.principalRepaid);
      const interest = round2(point.interestPaid - previous.interestPaid);
      list.push({
        month: point.month,
        payment: round2(principal + interest),
        principal,
        interest,
        remaining: point.remaining,
      });
    }
    return list;
  }, [schedule]);

  const visibleRows = expanded ? rows : rows.slice(0, 12);

  return (
    <section className="card overflow-hidden" aria-label={`Échéancier du crédit ${liability.name}`}>
      <div className="flex flex-col gap-3 border-b border-border/70 px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="section-title">{liability.name}</h3>
            <Badge tone="neutral">{LIABILITY_TYPE_META[liability.type]}</Badge>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
            <span>
              Capital restant dû : <span className="tabular font-medium text-ink">{formatCurrency(liability.balance)}</span>
            </span>
            {liability.monthlyPayment !== undefined && (
              <span>
                Mensualité : <span className="tabular font-medium text-ink">{formatCurrency(liability.monthlyPayment)}</span>
              </span>
            )}
            {liability.rate !== undefined && (
              <span>
                Taux annuel : <span className="tabular font-medium text-ink">{formatPercent(liability.rate, { signed: false })}</span>
              </span>
            )}
            <span>
              Actif lié : <LinkedHoldingLink holding={holding} />
            </span>
          </div>
        </div>
        {schedule && (
          <div className="flex shrink-0 flex-wrap gap-4 text-[11px] text-muted sm:justify-end">
            <span>
              Intérêts totaux : <span className="tabular font-medium text-ink">{formatCurrency(schedule.totalInterest)}</span>
            </span>
            <span>
              Fin : <span className="tabular font-medium text-ink">{formatMonthLong(schedule.endMonth)}</span>
            </span>
          </div>
        )}
      </div>

      {!schedule ? (
        <p className="px-4 py-5 text-xs leading-relaxed text-muted sm:px-5">
          Ce crédit ne peut pas être simulé : sa mensualité est absente ou ne couvre pas les intérêts. Renseignez une mensualité et un taux suffisants.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="table-dark min-w-[620px]">
              <thead>
                <tr>
                  <th>Échéance</th>
                  <th className="!text-right">Mensualité</th>
                  <th className="!text-right">Capital remboursé</th>
                  <th className="!text-right">Intérêts</th>
                  <th className="!text-right">Capital restant dû</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row.month}>
                    <td className="tabular whitespace-nowrap font-medium text-ink first-letter:uppercase">{formatMonthLong(row.month)}</td>
                    <td className="tabular whitespace-nowrap text-right">{formatCurrency(row.payment)}</td>
                    <td className="tabular whitespace-nowrap text-right" style={{ color: CAPITAL_COLOR }}>
                      {formatCurrency(row.principal)}
                    </td>
                    <td className="tabular whitespace-nowrap text-right" style={{ color: INTEREST_COLOR }}>
                      {formatCurrency(row.interest)}
                    </td>
                    <td className="tabular whitespace-nowrap text-right font-medium text-ink">{formatCurrency(row.remaining)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > 12 && (
            <div className="flex items-center justify-between gap-3 border-t border-border/70 px-4 py-3 sm:px-5">
              <p className="text-[11px] text-muted">
                {expanded ? `${rows.length} mensualités affichées.` : `${visibleRows.length} premières mensualités sur ${rows.length}.`}
              </p>
              <button
                type="button"
                className="btn-secondary !px-3 !py-1.5 !text-xs"
                onClick={() => setExpanded((value) => !value)}
                aria-expanded={expanded}
              >
                {expanded ? 'Réduire' : `Afficher tout l’échéancier (${rows.length})`}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Page Crédits & échéancier
// ---------------------------------------------------------------------------

export default function Finances({ embedded = false }: { embedded?: boolean } = {}) {
  const { finance, setFinance, toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState<TabId>('liabilities');

  const [liabilityModalOpen, setLiabilityModalOpen] = useState(false);
  const [editingLiability, setEditingLiability] = useState<Liability | null>(null);

  const summary = useMemo(() => netWorthSummary(finance), [finance]);
  const monthlyCharges = useMemo(() => finance.liabilities.reduce((sum, item) => sum + (item.monthlyPayment ?? 0), 0), [finance.liabilities]);
  const linkedByLiability = useMemo(() => {
    const map = new Map<string, Holding | null>();
    for (const liability of finance.liabilities) map.set(liability.id, linkedHolding(liability, finance.holdings));
    return map;
  }, [finance.liabilities, finance.holdings]);

  // Ouverture automatique d'un formulaire depuis un lien (?nouveau=credit).
  useEffect(() => {
    const nouveau = searchParams.get('nouveau');
    if (nouveau !== 'credit') return;
    setTab('liabilities');
    setEditingLiability(null);
    setLiabilityModalOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete('nouveau');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const saveLiability = (liability: Liability) => {
    const isEdit = editingLiability !== null;
    setFinance((previous) => {
      const exists = previous.liabilities.some((item) => item.id === liability.id);
      return {
        ...previous,
        liabilities: exists ? previous.liabilities.map((item) => (item.id === liability.id ? liability : item)) : [...previous.liabilities, liability],
      };
    });
    setLiabilityModalOpen(false);
    setEditingLiability(null);
    toast(isEdit ? 'Crédit modifié.' : 'Crédit ajouté.', 'success');
  };

  const tabs: { id: TabId; label: string; count: number; icon: typeof CreditCard }[] = [
    { id: 'liabilities', label: 'Crédits', count: finance.liabilities.length, icon: CreditCard },
    { id: 'schedule', label: 'Échéancier', count: finance.liabilities.length, icon: CalendarClock },
  ];

  return (
    <div className={embedded ? 'space-y-8' : 'space-y-8 sm:space-y-10'}>
      {!embedded && (
        <PageHeader
          eyebrow="Patrimoine au quotidien"
          icon={CreditCard}
          title="Crédits & échéancier"
          subtitle="Crédits, dettes et échéancier prévisionnel, en lecture seule. Les montants proviennent de la synchronisation Finary."
        />
      )}

      {finance.sourceLabel && (
        <InfoBanner tone="info">
          Source des données : <span className="font-semibold">{finance.sourceLabel}</span>. Vérifiez les montants après chaque synchronisation.
        </InfoBanner>
      )}

      {/* Résumé */}
      <section className="grid gap-5 sm:grid-cols-2" aria-label="Résumé financier">
        <div className="card p-4 sm:p-5">
          <div className="flex items-center gap-2 text-muted">
            <TrendingUp size={16} className="text-accent-bright" aria-hidden="true" />
            <p className="section-kicker">Placements</p>
          </div>
          <p className="tabular mt-2.5 text-2xl font-semibold tracking-tight text-ink">{formatCurrency(summary.portfolioValue)}</p>
          <p className="mt-1 text-xs text-muted">Actifs valorisés à vos cours, en lecture seule.</p>
        </div>
        <div className="card p-4 sm:p-5">
          <div className="flex items-center gap-2 text-muted">
            <CreditCard size={16} className="text-accent-bright" aria-hidden="true" />
            <p className="section-kicker">Dettes</p>
          </div>
          <p className="tabular mt-2.5 text-2xl font-semibold tracking-tight text-ink">{formatCurrency(summary.liabilities)}</p>
          <p className="mt-1 text-xs text-muted">
            {monthlyCharges > 0 ? `Charges mensuelles : ${formatCurrency(monthlyCharges)}` : 'Aucune mensualité renseignée.'}
          </p>
        </div>
      </section>

      {/* Onglets */}
      <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1" role="group" aria-label="Sections des crédits">
        {tabs.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              aria-pressed={tab === item.id}
              className={clsx('chip shrink-0 !px-3.5 !py-2 !text-[13px]', tab === item.id && 'chip-active')}
            >
              <Icon size={15} aria-hidden="true" />
              {item.label}
              <span className={clsx('tabular rounded-full px-1.5 py-0.5 text-[10px]', tab === item.id ? 'bg-accent/25 text-ink' : 'bg-white/[0.05] text-muted')}>{item.count}</span>
            </button>
          );
        })}
      </div>

      {/* Crédits */}
      {tab === 'liabilities' && (
        <div className="space-y-5">
          <section className="card overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-border/70 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div>
              <h2 className="section-title">Crédits et dettes</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">Capital restant dû et caractéristiques du crédit. Les mensualités servent uniquement d’information.</p>
            </div>
          </div>
          {finance.liabilities.length === 0 ? (
            <EmptyState
              icon={CreditCard}
              title="Aucun crédit"
              description="Les emprunts synchronisés depuis Finary apparaîtront ici et seront déduits du patrimoine net."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="table-dark min-w-[680px]">
                <thead>
                  <tr>
                    <th>Dette</th>
                    <th>Type</th>
                    <th>Actif lié</th>
                    <th className="!text-right">Capital restant dû</th>
                    <th className="!text-right">Mensualité</th>
                    <th className="!text-right">Taux annuel</th>
                  </tr>
                </thead>
                <tbody>
                  {finance.liabilities.map((liability) => (
                    <tr key={liability.id}>
                      <td className="font-medium text-ink">{liability.name}</td>
                      <td>
                        <Badge tone="neutral">{LIABILITY_TYPE_META[liability.type]}</Badge>
                      </td>
                      <td className="max-w-[200px] truncate">
                        <LinkedHoldingLink holding={linkedByLiability.get(liability.id) ?? null} />
                      </td>
                      <td className="tabular text-right font-medium">{formatCurrency(liability.balance)}</td>
                      <td className="tabular text-right text-muted">{liability.monthlyPayment !== undefined ? formatCurrency(liability.monthlyPayment) : '—'}</td>
                      <td className="tabular text-right text-muted">{liability.rate !== undefined ? formatPercent(liability.rate, { signed: false }) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          </section>
          <LoanScheduleCard liabilities={finance.liabilities} />
        </div>
      )}

      {/* Échéancier */}
      {tab === 'schedule' && (
        <div className="space-y-5">
          {finance.liabilities.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={CalendarClock}
                title="Aucun échéancier"
                description="L’échéancier se calcule à partir des crédits synchronisés depuis Finary."
              />
            </div>
          ) : (
            finance.liabilities.map((liability) => (
              <LoanScheduleTable key={liability.id} liability={liability} holding={linkedByLiability.get(liability.id) ?? null} />
            ))
          )}
        </div>
      )}
    </div>
  );
}
