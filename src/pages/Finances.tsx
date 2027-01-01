import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import clsx from 'clsx';
import {
  BookOpen,
  CreditCard,
  Info,
  Pencil,
  Plus,
  Search,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { netWorthSummary } from '../lib/finance';
import {
  formatCurrency,
  formatDate,
  formatPercent,
  round2,
  todayISO,
  uid,
} from '../lib/format';
import {
  LIABILITY_TYPE_META,
  TRANSACTION_TYPE_META,
  type Liability,
  type LiabilityType,
  type Transaction,
  type TransactionType,
} from '../types';
import { Badge, ConfirmDialog, EmptyState, InfoBanner, Modal, PageHeader } from '../components/ui';
import { useReducedMotion } from '../hooks/useReducedMotion';

type TabId = 'liabilities' | 'journal';

const EDITABLE_TRANSACTION_TYPES: TransactionType[] = ['buy', 'sell', 'deposit', 'withdrawal', 'dividend', 'fee', 'other'];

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
// Formulaire : opération du journal
// ---------------------------------------------------------------------------

function TransactionModal({
  open,
  transaction,
  holdings,
  onClose,
  onSave,
}: {
  open: boolean;
  transaction: Transaction | null;
  holdings: { id: string; name: string; symbol: string }[];
  onClose: () => void;
  onSave: (input: Omit<Transaction, 'id'>, editingId?: string) => void;
}) {
  const [type, setType] = useState<TransactionType>('buy');
  const [date, setDate] = useState(todayISO());
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [holdingId, setHoldingId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setType(transaction && transaction.type !== 'split' ? transaction.type : 'buy');
    setDate(transaction?.date ?? todayISO());
    setLabel(transaction?.label ?? '');
    setAmount(transaction ? String(transaction.amount) : '');
    setHoldingId(transaction?.holdingId ?? '');
    setQuantity(transaction?.quantity !== undefined ? String(transaction.quantity) : '');
    setUnitPrice(transaction?.unitPrice !== undefined ? String(transaction.unitPrice) : '');
    setNote(transaction?.note ?? '');
    setError('');
  }, [open, transaction]);

  const showQuantity = type === 'buy' || type === 'sell';
  const flowHint =
    type === 'deposit' || type === 'withdrawal'
      ? 'Ce mouvement est compté comme flux externe dans la performance pondérée (Modified Dietz). Il ne modifie pas automatiquement vos positions.'
      : null;

  const handleQuantityChange = (nextQuantity: string, nextUnitPrice: string) => {
    setQuantity(nextQuantity);
    setUnitPrice(nextUnitPrice);
    if (showQuantity) {
      const q = Number(nextQuantity);
      const p = Number(nextUnitPrice);
      if (nextQuantity.trim() !== '' && nextUnitPrice.trim() !== '' && Number.isFinite(q) && Number.isFinite(p) && q > 0 && p >= 0) {
        setAmount(String(round2(q * p)));
      }
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError('La date est obligatoire.');
      return;
    }
    if (!label.trim()) {
      setError('Le libellé est obligatoire.');
      return;
    }
    const amountValue = Number(amount);
    if (amount.trim() === '' || !Number.isFinite(amountValue) || amountValue < 0) {
      setError('Le montant doit être un nombre positif ou nul.');
      return;
    }
    let quantityValue: number | undefined;
    let unitPriceValue: number | undefined;
    if (showQuantity && quantity.trim() !== '') {
      quantityValue = Number(quantity);
      if (!Number.isFinite(quantityValue) || quantityValue < 0) {
        setError('La quantité doit être un nombre positif ou nul.');
        return;
      }
    }
    if (showQuantity && unitPrice.trim() !== '') {
      unitPriceValue = Number(unitPrice);
      if (!Number.isFinite(unitPriceValue) || unitPriceValue < 0) {
        setError('Le prix unitaire doit être un nombre positif ou nul.');
        return;
      }
    }
    onSave(
      {
        date,
        label: label.trim(),
        type,
        amount: round2(amountValue),
        holdingId: holdingId || null,
        quantity: quantityValue,
        unitPrice: unitPriceValue,
        note: note.trim() || undefined,
      },
      transaction?.id,
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={transaction ? 'Modifier l’opération' : 'Ajouter une opération'}
      description="Achats, ventes, versements, retraits, dividendes et frais. Pour un split, utilisez le bouton « Split » dans l’onglet Investissements."
      size="lg"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" form="transaction-form" className="btn-primary">
            {transaction ? 'Enregistrer' : 'Ajouter au journal'}
          </button>
        </>
      }
    >
      <form id="transaction-form" onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <div>
          <label htmlFor="tx-type" className="label">
            Type d’opération
          </label>
          <select
            id="tx-type"
            className="input"
            value={type}
            onChange={(event) => setType(event.target.value as TransactionType)}
          >
            {EDITABLE_TRANSACTION_TYPES.map((item) => (
              <option key={item} value={item}>
                {TRANSACTION_TYPE_META[item].label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="tx-date" className="label">
            Date *
          </label>
          <input id="tx-date" type="date" className="input" value={date} max={todayISO()} onChange={(event) => setDate(event.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="tx-label" className="label">
            Libellé *
          </label>
          <input id="tx-label" className="input" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Ex. Versement mensuel PEA" autoFocus maxLength={120} />
        </div>
        <div>
          <label htmlFor="tx-amount" className="label">
            Montant (€) *
          </label>
          <input id="tx-amount" type="number" step="0.01" min="0" className="input tabular" value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" placeholder="0,00" />
        </div>
        <div>
          <label htmlFor="tx-holding" className="label">
            Actif lié — facultatif
          </label>
          <select id="tx-holding" className="input" value={holdingId} onChange={(event) => setHoldingId(event.target.value)}>
            <option value="">Aucun actif</option>
            {holdings.map((holding) => (
              <option key={holding.id} value={holding.id}>
                {holding.name}
                {holding.symbol ? ` (${holding.symbol})` : ''}
              </option>
            ))}
          </select>
        </div>

        {showQuantity && (
          <>
            <div>
              <label htmlFor="tx-quantity" className="label">
                Quantité — facultatif
              </label>
              <input
                id="tx-quantity"
                type="number"
                step="any"
                min="0"
                className="input tabular"
                value={quantity}
                onChange={(event) => handleQuantityChange(event.target.value, unitPrice)}
                inputMode="decimal"
                placeholder="Ex. 5"
              />
            </div>
            <div>
              <label htmlFor="tx-unit-price" className="label">
                Prix unitaire (€) — facultatif
              </label>
              <input
                id="tx-unit-price"
                type="number"
                step="0.01"
                min="0"
                className="input tabular"
                value={unitPrice}
                onChange={(event) => handleQuantityChange(quantity, event.target.value)}
                inputMode="decimal"
                placeholder="Ex. 512,30"
              />
            </div>
            <p className="text-[11px] leading-relaxed text-muted sm:col-span-2">
              Le montant est calculé automatiquement à partir de la quantité et du prix unitaire lorsque les deux sont renseignés. La position n’est pas modifiée automatiquement : mettez à jour l’actif dans l’onglet Investissements.
            </p>
          </>
        )}

        {flowHint && (
          <p className="flex items-start gap-2 rounded-xl border border-sky-400/20 bg-sky-400/[0.05] px-3 py-2.5 text-[11px] leading-relaxed text-sky-100/90 sm:col-span-2">
            <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            {flowHint}
          </p>
        )}

        <div className="sm:col-span-2">
          <label htmlFor="tx-note" className="label">
            Note — facultatif
          </label>
          <textarea id="tx-note" className="input min-h-[76px] resize-y" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Contexte, référence, frais…" maxLength={300} />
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
  repaid: number;
  interestPaid: number;
}

interface LoanSchedule {
  points: SchedulePoint[];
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
  const points: SchedulePoint[] = [{ month: monthKey(start), remaining: round2(balance), repaid: 0, interestPaid: 0 }];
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
      repaid: round2(principal - balance + interestPaid),
      interestPaid: round2(interestPaid),
    });
  }
  if (balance > 0.005) return null;
  return { points, totalInterest: interestPaid, endMonth: points[points.length - 1].month };
}

function formatMonthLabel(key: string): string {
  const [year, month] = key.split('-').map(Number);
  if (!year || !month) return key;
  return new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit' }).format(new Date(year, month - 1, 1));
}

function formatScheduleAmount(value: number): string {
  if (Math.abs(value) >= 1_000_000) return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(value / 1_000_000)} M€`;
  if (Math.abs(value) >= 1_000) return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(value / 1_000)} k€`;
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(value)} €`;
}

function LoanScheduleCard({ liabilities }: { liabilities: Liability[] }) {
  const reduceMotion = useReducedMotion();
  const gradientId = `loan-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [view, setView] = useState<'remaining' | 'repaid'>('remaining');
  const today = useMemo(() => new Date(), []);
  const overview = useMemo(() => {
    const schedules = liabilities.map(buildLoanSchedule).filter((item): item is LoanSchedule => item !== null);
    if (schedules.length === 0) return null;
    const start = new Date(today.getFullYear(), today.getMonth(), 1);
    const maxLength = Math.max(...schedules.map((schedule) => schedule.points.length));
    const points: SchedulePoint[] = [];
    for (let index = 0; index < maxLength; index += 1) {
      let remaining = 0;
      let repaid = 0;
      let interestPaid = 0;
      for (const schedule of schedules) {
        const point = schedule.points[Math.min(index, schedule.points.length - 1)];
        remaining += point.remaining;
        repaid += point.repaid;
        interestPaid += point.interestPaid;
      }
      points.push({ month: monthKey(addMonths(start, index)), remaining: round2(remaining), repaid: round2(repaid), interestPaid: round2(interestPaid) });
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

  const dataKey = view === 'remaining' ? 'remaining' : 'repaid';
  const loading = view === 'remaining' ? 'Capital restant dû' : 'Total remboursé';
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
          <div className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-border bg-white/[0.025] p-1" role="group" aria-label="Indicateur affiché sur le graphique">
            {(['remaining', 'repaid'] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setView(item)}
                aria-pressed={view === item}
                className={clsx(
                  'rounded-lg px-3 py-1.5 text-xs font-medium transition-all focus-visible:ring-2 focus-visible:ring-accent/50',
                  view === item ? 'bg-accent/20 text-ink shadow-inset' : 'text-muted hover:text-ink',
                )}
              >
                {item === 'remaining' ? 'Capital restant dû' : 'Total remboursé'}
              </button>
            ))}
          </div>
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
              <AreaChart data={overview.points} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="rgb(var(--accent-bright))" stopOpacity={0.32} />
                    <stop offset="100%" stopColor="rgb(var(--accent-bright))" stopOpacity={0} />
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
                  formatter={(value: number) => [formatCurrency(value), loading]}
                  labelFormatter={(label: string) => formatMonthLabel(label)}
                  contentStyle={{ background: '#14141b', border: '1px solid rgba(255,255,255,0.09)', borderRadius: 14, fontSize: 12 }}
                  labelStyle={{ color: '#9CA3AF', fontSize: 11 }}
                  cursor={{ stroke: 'rgba(255,255,255,0.16)', strokeDasharray: '4 4' }}
                />
                <Area
                  type="monotone"
                  dataKey={dataKey}
                  stroke="rgb(var(--accent-bright))"
                  strokeWidth={2.2}
                  fill={`url(#${gradientId})`}
                  dot={false}
                  activeDot={{ r: 4.5, fill: 'rgb(var(--accent-bright))', stroke: '#09090D', strokeWidth: 2 }}
                  isAnimationActive={!reduceMotion}
                  animationDuration={650}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-muted/75">
            « Total remboursé » cumule le capital remboursé et les intérêts depuis aujourd’hui. Le graphique s’arrête à l’extinction du dernier crédit simulé.
          </p>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Page Crédits & opérations
// ---------------------------------------------------------------------------

export default function Finances({ embedded = false }: { embedded?: boolean } = {}) {
  const { finance, setFinance, addTransaction, removeTransaction, toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState<TabId>('liabilities');

  const [liabilityModalOpen, setLiabilityModalOpen] = useState(false);
  const [editingLiability, setEditingLiability] = useState<Liability | null>(null);
  const [transactionModalOpen, setTransactionModalOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);

  const [deleteLiability, setDeleteLiability] = useState<Liability | null>(null);
  const [deleteTransaction, setDeleteTransaction] = useState<Transaction | null>(null);

  const [journalSearch, setJournalSearch] = useState('');
  const [journalType, setJournalType] = useState<'all' | TransactionType>('all');

  const summary = useMemo(() => netWorthSummary(finance), [finance]);
  const monthlyCharges = useMemo(() => finance.liabilities.reduce((sum, item) => sum + (item.monthlyPayment ?? 0), 0), [finance.liabilities]);
  const holdingsById = useMemo(() => new Map(finance.holdings.map((holding) => [holding.id, holding])), [finance.holdings]);

  // Ouverture automatique d'un formulaire depuis un lien (?nouveau=credit|operation).
  useEffect(() => {
    const nouveau = searchParams.get('nouveau');
    if (!nouveau) return;
    if (nouveau === 'credit') {
      setTab('liabilities');
      setEditingLiability(null);
      setLiabilityModalOpen(true);
    } else if (nouveau === 'operation') {
      setTab('journal');
      setEditingTransaction(null);
      setTransactionModalOpen(true);
    }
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

  const confirmDeleteLiability = () => {
    if (!deleteLiability) return;
    setFinance((previous) => ({ ...previous, liabilities: previous.liabilities.filter((item) => item.id !== deleteLiability.id) }));
    setDeleteLiability(null);
    toast('Crédit supprimé.', 'success');
  };

  const saveTransaction = (input: Omit<Transaction, 'id'>, editingId?: string) => {
    if (editingId) {
      setFinance((previous) => ({
        ...previous,
        transactions: previous.transactions.map((transaction) => (transaction.id === editingId ? { ...input, id: editingId } : transaction)),
      }));
      toast('Opération modifiée.', 'success');
    } else {
      addTransaction(input);
      toast('Opération ajoutée au journal.', 'success');
    }
    setTransactionModalOpen(false);
    setEditingTransaction(null);
  };

  const confirmDeleteTransaction = () => {
    if (!deleteTransaction) return;
    const wasSplit = deleteTransaction.type === 'split';
    removeTransaction(deleteTransaction.id);
    setDeleteTransaction(null);
    toast(wasSplit ? 'Split annulé : la quantité et le prix moyen de l’actif ont été rétablis.' : 'Opération supprimée du journal.', 'success');
  };

  const filteredTransactions = useMemo(() => {
    const query = journalSearch.trim().toLowerCase();
    return [...finance.transactions]
      .filter((transaction) => journalType === 'all' || transaction.type === journalType)
      .filter((transaction) => {
        if (!query) return true;
        return `${transaction.label} ${transaction.note ?? ''}`.toLowerCase().includes(query);
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  }, [finance.transactions, journalSearch, journalType]);

  const tabs: { id: TabId; label: string; count: number; icon: typeof CreditCard }[] = [
    { id: 'liabilities', label: 'Crédits', count: finance.liabilities.length, icon: CreditCard },
    { id: 'journal', label: 'Journal', count: finance.transactions.length, icon: BookOpen },
  ];

  return (
    <div className={embedded ? 'space-y-8' : 'space-y-8 sm:space-y-10'}>
      {!embedded && (
        <PageHeader
          eyebrow="Patrimoine au quotidien"
          icon={CreditCard}
          title="Crédits & opérations"
          subtitle="Crédits, dettes et journal des opérations, en lecture seule. Les montants proviennent de la synchronisation Finary."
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
          <p className="mt-1 text-xs text-muted">Actifs saisis dans l’onglet Investissements, valorisés à vos cours.</p>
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
      <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1" role="group" aria-label="Sections des crédits et opérations">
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
              <table className="table-dark min-w-[600px]">
                <thead>
                  <tr>
                    <th>Dette</th>
                    <th>Type</th>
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
                      <td className="tabular text-right font-medium">{formatCurrency(liability.balance)}</td>
                      <td className="tabular text-right text-muted">{liability.monthlyPayment !== undefined ? formatCurrency(liability.monthlyPayment) : '—'}</td>
                      <td className="tabular text-right text-muted">{liability.rate !== undefined ? formatPercent(liability.rate, { signed: false }) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <LoanScheduleCard liabilities={finance.liabilities} />
        </section>
      )}

      {/* Journal */}
      {tab === 'journal' && (
        <section className="card overflow-hidden">
          <div className="border-b border-border/70 px-4 py-4 sm:px-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
              <div className="max-w-2xl">
                <h2 className="section-title">Journal des opérations</h2>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  Historique des achats, ventes, versements, retraits, dividendes et frais, en lecture seule. Les versements et retraits servent au calcul de la performance pondérée.
                </p>
              </div>
            </div>
            <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
              <div className="relative flex-1">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
                <label htmlFor="journal-search" className="sr-only">
                  Rechercher dans le journal
                </label>
                <input id="journal-search" className="input !pl-9" placeholder="Rechercher un libellé, une note…" value={journalSearch} onChange={(event) => setJournalSearch(event.target.value)} />
              </div>
              <div>
                <label htmlFor="journal-type" className="sr-only">
                  Filtrer par type d’opération
                </label>
                <select id="journal-type" className="input sm:w-52" value={journalType} onChange={(event) => setJournalType(event.target.value as 'all' | TransactionType)}>
                  <option value="all">Tous les types</option>
                  {(Object.keys(TRANSACTION_TYPE_META) as TransactionType[]).map((item) => (
                    <option key={item} value={item}>
                      {TRANSACTION_TYPE_META[item].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {finance.transactions.length === 0 ? (
            <EmptyState
              icon={BookOpen}
              title="Journal vide"
              description="Les versements, achats, dividendes et frais synchronisés depuis Finary apparaîtront ici."
            />
          ) : filteredTransactions.length === 0 ? (
            <EmptyState icon={Search} title="Aucune opération ne correspond" description="Modifiez votre recherche ou le filtre de type." compact />
          ) : (
            <div className="overflow-x-auto">
              <table className="table-dark min-w-[640px]">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Opération</th>
                    <th>Type</th>
                    <th>Actif lié</th>
                    <th className="!text-right">Montant</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTransactions.map((transaction) => {
                    const meta = TRANSACTION_TYPE_META[transaction.type];
                    const holding = transaction.holdingId ? holdingsById.get(transaction.holdingId) : undefined;
                    const link = holding ? `${holding.name}${holding.symbol ? ` (${holding.symbol})` : ''}` : '';
                    const tone = meta.tone === 'accent' ? 'accent' : meta.tone === 'positive' ? 'positive' : meta.tone === 'negative' ? 'negative' : 'neutral';
                    return (
                      <tr key={transaction.id}>
                        <td className="tabular whitespace-nowrap text-muted">{formatDate(transaction.date, 'medium')}</td>
                        <td>
                          <p className="font-medium text-ink">{transaction.label}</p>
                          {transaction.note && <p className="mt-0.5 max-w-xs truncate text-[11px] text-muted">{transaction.note}</p>}
                        </td>
                        <td>
                          <Badge tone={tone}>{transaction.type === 'split' && transaction.quantity ? `Split ×${transaction.quantity}` : meta.label}</Badge>
                        </td>
                        <td className="max-w-[220px] truncate text-muted" title={link}>
                          {link || '—'}
                        </td>
                        <td className="tabular whitespace-nowrap text-right font-medium">
                          {transaction.type === 'split' ? <span className="font-normal text-muted">—</span> : formatCurrency(transaction.amount)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

    </div>
  );
}
