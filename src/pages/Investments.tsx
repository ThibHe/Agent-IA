import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpDown,
  ChevronRight,
  Coins,
  ExternalLink,
  History,
  Info,
  Newspaper,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  CATEGORY_META,
  annualizedReturn,
  holdingCost,
  holdingGain,
  holdingPerformance,
  holdingValue,
  modifiedDietz,
  portfolioSeries,
  portfolioStats,
} from '../lib/finance';
import {
  formatCurrency,
  formatDate,
  formatPercent,
  formatQuantity,
  formatSignedCurrency,
  round2,
  todayISO,
  uid,
} from '../lib/format';
import {
  ASSET_CATEGORIES,
  TRANSACTION_TYPE_META,
  type AssetCategory,
  type Holding,
  type Period,
  type Transaction,
} from '../types';
import { AssetFlowChart, EvolutionChart } from '../components/charts';
import { MarkdownContent } from '../components/chat/Markdown';
import { AiError, isAiConfigured, requestAiCompletion } from '../lib/ai';
import { Badge, ConfirmDialog, EmptyState, InfoBanner, Modal, PageHeader } from '../components/ui';

type SortKey = 'name' | 'symbol' | 'quantity' | 'avgPrice' | 'invested' | 'value' | 'gain' | 'performance' | 'allocation';
type SortDir = 'asc' | 'desc';

// ---------------------------------------------------------------------------
// Formulaire : actif
// ---------------------------------------------------------------------------

function HoldingModal({
  open,
  holding,
  onClose,
  onSave,
}: {
  open: boolean;
  holding: Holding | null;
  onClose: () => void;
  onSave: (holding: Holding) => void;
}) {
  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [category, setCategory] = useState<AssetCategory>('actions');
  const [quantity, setQuantity] = useState('');
  const [avgPrice, setAvgPrice] = useState('');
  const [currentPrice, setCurrentPrice] = useState('');
  const [purchaseDate, setPurchaseDate] = useState('');
  const [annualIncome, setAnnualIncome] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(holding?.name ?? '');
    setSymbol(holding?.symbol ?? '');
    setCategory(holding?.category ?? 'actions');
    setQuantity(holding ? String(holding.quantity) : '');
    setAvgPrice(holding ? String(holding.avgPrice) : '');
    setCurrentPrice(holding ? String(holding.currentPrice) : '');
    setPurchaseDate(holding?.purchaseDate ?? '');
    setAnnualIncome(holding?.annualIncome !== undefined ? String(holding.annualIncome) : '');
    setError('');
  }, [open, holding]);

  const previewQuantity = Number(quantity);
  const previewAvg = Number(avgPrice);
  const previewCurrent = Number(currentPrice);
  const previewValid = quantity.trim() !== '' && avgPrice.trim() !== '' && currentPrice.trim() !== '' && Number.isFinite(previewQuantity) && Number.isFinite(previewAvg) && Number.isFinite(previewCurrent);
  const previewValue = previewValid ? previewQuantity * previewCurrent : 0;
  const previewCost = previewValid ? previewQuantity * previewAvg : 0;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError('Le nom de l’actif est obligatoire.');
      return;
    }
    const quantityValue = Number(quantity);
    const avgValue = Number(avgPrice);
    const currentValue = Number(currentPrice);
    if (quantity.trim() === '' || !Number.isFinite(quantityValue) || quantityValue < 0) {
      setError('La quantité doit être un nombre positif ou nul.');
      return;
    }
    if (avgPrice.trim() === '' || !Number.isFinite(avgValue) || avgValue < 0) {
      setError('Le prix moyen d’achat doit être un nombre positif ou nul.');
      return;
    }
    if (currentPrice.trim() === '' || !Number.isFinite(currentValue) || currentValue < 0) {
      setError('Le cours actuel saisi doit être un nombre positif ou nul.');
      return;
    }
    if (purchaseDate && (!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate) || purchaseDate > todayISO())) {
      setError('La date d’acquisition doit être une date valide, antérieure ou égale à aujourd’hui.');
      return;
    }
    const incomeValue = annualIncome.trim() === '' ? undefined : Number(annualIncome);
    if (incomeValue !== undefined && (!Number.isFinite(incomeValue) || incomeValue < 0)) {
      setError('Le revenu annuel doit être un nombre positif ou nul.');
      return;
    }
    onSave({
      id: holding?.id ?? uid('hold'),
      name: name.trim(),
      symbol: symbol.trim().toUpperCase(),
      category,
      quantity: quantityValue,
      avgPrice: avgValue,
      currentPrice: currentValue,
      currency: 'EUR',
      purchaseDate: purchaseDate || undefined,
      buyPrice: holding?.buyPrice,
      sellPrice: holding?.sellPrice,
      annualIncome: incomeValue,
      updatedAt: new Date().toISOString(),
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={holding ? 'Modifier l’actif' : 'Ajouter un actif'}
      description="Saisissez vos positions et le dernier cours que vous connaissez. L’application ne récupère aucun cours de marché automatiquement."
      size="lg"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" form="holding-form" className="btn-primary">
            {holding ? 'Enregistrer' : 'Ajouter l’actif'}
          </button>
        </>
      }
    >
      <form id="holding-form" onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <div>
          <label htmlFor="holding-name" className="label">
            Nom de l’actif *
          </label>
          <input id="holding-name" className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex. ETF MSCI World" autoFocus maxLength={90} />
        </div>
        <div>
          <label htmlFor="holding-symbol" className="label">
            Symbole / code ISIN — facultatif
          </label>
          <input id="holding-symbol" className="input uppercase" value={symbol} onChange={(event) => setSymbol(event.target.value)} placeholder="Ex. CW8, FR0000120073" maxLength={24} />
        </div>
        <div>
          <label htmlFor="holding-category" className="label">
            Catégorie *
          </label>
          <select id="holding-category" className="input" value={category} onChange={(event) => setCategory(event.target.value as AssetCategory)}>
            {ASSET_CATEGORIES.map((item) => (
              <option key={item} value={item}>
                {CATEGORY_META[item].label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="holding-quantity" className="label">
            Quantité *
          </label>
          <input id="holding-quantity" type="number" step="any" min="0" className="input tabular" value={quantity} onChange={(event) => setQuantity(event.target.value)} inputMode="decimal" placeholder="Ex. 34 ou 1 pour un bien" />
        </div>
        <div>
          <label htmlFor="holding-purchase-date" className="label">
            Date d’acquisition — facultatif
          </label>
          <input id="holding-purchase-date" type="date" className="input" value={purchaseDate} max={todayISO()} onChange={(event) => setPurchaseDate(event.target.value)} />
        </div>
        <div>
          <label htmlFor="holding-avg-price" className="label">
            Prix moyen d’achat unitaire (€) *
          </label>
          <input id="holding-avg-price" type="number" step="any" min="0" className="input tabular" value={avgPrice} onChange={(event) => setAvgPrice(event.target.value)} inputMode="decimal" placeholder="Ex. 420,50" />
        </div>
        <div>
          <label htmlFor="holding-current-price" className="label">
            Cours actuel saisi (€) *
          </label>
          <input id="holding-current-price" type="number" step="any" min="0" className="input tabular" value={currentPrice} onChange={(event) => setCurrentPrice(event.target.value)} inputMode="decimal" placeholder="Ex. 512,30" />
        </div>
        <div>
          <label htmlFor="holding-annual-income" className="label">
            Revenu annuel connu — facultatif (€)
          </label>
          <input id="holding-annual-income" type="number" step="any" min="0" className="input tabular" value={annualIncome} onChange={(event) => setAnnualIncome(event.target.value)} inputMode="decimal" placeholder="Ex. loyers SCPI ou dividendes annuels" />
        </div>

        <div className="rounded-xl border border-border/70 bg-white/[0.025] px-3.5 py-3 sm:col-span-2">
          <div className="grid gap-2 text-xs text-muted sm:grid-cols-3">
            <p>
              Capital investi : <span className="tabular font-semibold text-ink">{previewValid ? formatCurrency(previewCost) : '—'}</span>
            </p>
            <p>
              Valeur actuelle : <span className="tabular font-semibold text-ink">{previewValid ? formatCurrency(previewValue) : '—'}</span>
            </p>
            <p>
              Plus-value :{' '}
              <span className={clsx('tabular font-semibold', previewValue - previewCost >= 0 ? 'text-positive' : 'text-negative')}>
                {previewValid ? formatSignedCurrency(previewValue - previewCost) : '—'}
              </span>
            </p>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-muted/80">
            Capital investi = quantité × prix moyen d’achat. Valeur actuelle = quantité × cours actuel saisi. Pour un bien immobilier, utilisez une quantité de 1, le prix d’achat et une estimation de valeur.
          </p>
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
// Formulaire : split
// ---------------------------------------------------------------------------

function SplitModal({
  open,
  holdings,
  onClose,
  onSubmit,
}: {
  open: boolean;
  holdings: Holding[];
  onClose: () => void;
  onSubmit: (holdingId: string, ratio: number, date: string, note: string) => void;
}) {
  const [holdingId, setHoldingId] = useState('');
  const [ratio, setRatio] = useState('2');
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setHoldingId(holdings.find((holding) => holding.quantity > 0)?.id ?? holdings[0]?.id ?? '');
    setRatio('2');
    setDate(todayISO());
    setNote('');
    setError('');
  }, [open, holdings]);

  const selected = holdings.find((holding) => holding.id === holdingId) ?? null;
  const ratioValue = Number(ratio);
  const ratioValid = ratio.trim() !== '' && Number.isFinite(ratioValue) && ratioValue > 0 && ratioValue !== 1;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!selected) {
      setError('Sélectionnez l’actif concerné par le split.');
      return;
    }
    if (!ratioValid) {
      setError('Le ratio doit être un nombre strictement positif, différent de 1 (ex. 2 pour un split 2:1, 0,5 pour un regroupement).');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayISO()) {
      setError('La date doit être une date valide, antérieure ou égale à aujourd’hui.');
      return;
    }
    onSubmit(selected.id, ratioValue, date, note);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Enregistrer un split"
      description="Un split ajuste la quantité et le prix moyen d’achat. Le cours actuel saisi n’est pas modifié automatiquement : pensez à le mettre à jour s’il s’agit du cours post-split."
      size="md"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" form="split-form" className="btn-primary" disabled={holdings.length === 0}>
            Appliquer le split
          </button>
        </>
      }
    >
      <form id="split-form" onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <div className="sm:col-span-2">
          <label htmlFor="split-holding" className="label">
            Actif concerné *
          </label>
          <select id="split-holding" className="input" value={holdingId} onChange={(event) => setHoldingId(event.target.value)}>
            {holdings.length === 0 && <option value="">Aucun actif disponible</option>}
            {holdings.map((holding) => (
              <option key={holding.id} value={holding.id}>
                {holding.name}
                {holding.symbol ? ` (${holding.symbol})` : ''}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="split-ratio" className="label">
            Ratio *
          </label>
          <input id="split-ratio" type="number" step="any" min="0" className="input tabular" value={ratio} onChange={(event) => setRatio(event.target.value)} inputMode="decimal" placeholder="Ex. 2" />
        </div>
        <div>
          <label htmlFor="split-date" className="label">
            Date du split *
          </label>
          <input id="split-date" type="date" className="input" value={date} max={todayISO()} onChange={(event) => setDate(event.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="split-note" className="label">
            Note — facultative
          </label>
          <input id="split-note" className="input" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Ex. Split 2:1 du 15 juin" maxLength={160} />
        </div>

        {selected && (
          <div className="rounded-xl border border-border/70 bg-white/[0.025] px-3.5 py-3 text-xs leading-relaxed text-muted sm:col-span-2">
            <p className="font-medium text-ink">Effet sur « {selected.name} »</p>
            <ul className="mt-2 space-y-1.5">
              <li>
                Quantité : <span className="tabular text-muted">{formatQuantity(selected.quantity)}</span>{' '}
                <span aria-hidden="true">→</span>{' '}
                <span className="tabular font-semibold text-ink">{ratioValid ? formatQuantity(selected.quantity * ratioValue) : '—'}</span>
              </li>
              <li>
                Prix moyen d’achat : <span className="tabular text-muted">{formatCurrency(selected.avgPrice)}</span>{' '}
                <span aria-hidden="true">→</span>{' '}
                <span className="tabular font-semibold text-ink">{ratioValid ? formatCurrency(selected.avgPrice / ratioValue) : '—'}</span>
              </li>
              <li>
                Cours actuel saisi : <span className="tabular font-semibold text-ink">{formatCurrency(selected.currentPrice)}</span>{' '}
                <span className="text-muted">(inchangé — à mettre à jour si nécessaire)</span>
              </li>
            </ul>
            <p className="mt-2 text-[11px] text-muted/80">Le capital investi reste identique : la quantité est multipliée par le ratio et le prix moyen divisé par le même ratio.</p>
          </div>
        )}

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
// Tri du tableau
// ---------------------------------------------------------------------------

interface AssetRow {
  holding: Holding;
  value: number;
  invested: number;
  gain: number;
  performance: number | null;
  allocation: number | null;
}

function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  align = 'left',
}: {
  label: string;
  sortKey: SortKey;
  sort: { key: SortKey; dir: SortDir };
  onSort: (key: SortKey) => void;
  align?: 'left' | 'right';
}) {
  const active = sort.key === sortKey;
  const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={align === 'right' ? '!text-right' : undefined}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={clsx(
          'inline-flex items-center gap-1.5 rounded-md text-[11px] font-semibold uppercase tracking-[0.1em] transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50',
          align === 'right' && 'flex-row-reverse',
          active ? 'text-ink' : 'text-muted',
        )}
        title={`Trier par ${label.toLowerCase()}`}
      >
        {label}
        <Icon size={12} className={active ? 'text-accent-bright' : 'opacity-60'} aria-hidden="true" />
      </button>
    </th>
  );
}

// ---------------------------------------------------------------------------
// Fiche d'analyse d'un actif
// ---------------------------------------------------------------------------

function HoldingAnalysisModal({
  holding,
  totalValue,
  onClose,
}: {
  holding: Holding | null;
  totalValue: number;
  onClose: () => void;
}) {
  const { finance, setFinance, settings, news, toast } = useApp();
  const [synthesis, setSynthesis] = useState('');
  const [synthesisLoading, setSynthesisLoading] = useState(false);
  const [synthesisError, setSynthesisError] = useState('');
  const [incomeDraft, setIncomeDraft] = useState('');

  const holdingId = holding?.id ?? null;
  useEffect(() => {
    setSynthesis('');
    setSynthesisError('');
    setSynthesisLoading(false);
    setIncomeDraft(holding?.annualIncome !== undefined ? String(holding.annualIncome) : '');
  }, [holdingId, holding?.annualIncome]);

  const flows = useMemo(() => {
    if (!holding) return [];
    const rows = finance.transactions
      .filter((transaction) => transaction.holdingId === holding.id)
      .sort((a, b) => a.date.localeCompare(b.date));
    let cumulative = 0;
    const points: { date: string; value: number }[] = [];
    for (const transaction of rows) {
      if (transaction.type === 'buy' || transaction.type === 'deposit') cumulative += Math.abs(transaction.amount);
      else if (transaction.type === 'sell' || transaction.type === 'withdrawal') cumulative = Math.max(0, cumulative - Math.abs(transaction.amount));
      else continue;
      const last = points[points.length - 1];
      if (last && last.date === transaction.date) last.value = cumulative;
      else points.push({ date: transaction.date, value: cumulative });
    }
    return points;
  }, [finance.transactions, holding]);

  const relatedNews = useMemo(() => {
    if (!holding) return [];
    const stopWords = new Set(['fonds', 'world', 'euro', 'group', 'corp', 'inc', 'plc', 'ltd', 'etf', 'scpi', 'physical', 'estimation', 'residence', 'principale', 'international']);
    const tokens = holding.name
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length >= 3 && !stopWords.has(token));
    if (holding.symbol && holding.symbol.length >= 2) tokens.push(holding.symbol.toLowerCase());
    if (tokens.length === 0) return [];
    return [...news.items]
      .filter((item) => {
        const haystack = `${item.title} ${item.summary}`.toLowerCase();
        return tokens.some((token) => haystack.includes(token));
      })
      .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
      .slice(0, 5);
  }, [holding, news.items]);

  if (!holding) return null;
  const meta = CATEGORY_META[holding.category];
  const value = holdingValue(holding);
  const cost = holdingCost(holding);
  const gain = holdingGain(holding);
  const performance = holdingPerformance(holding);
  const allocation = totalValue > 0 ? (value / totalValue) * 100 : null;
  const annualized = (() => {
    if (!holding.purchaseDate || cost <= 0 || value <= 0) return null;
    const start = new Date(`${holding.purchaseDate}T00:00:00`);
    if (Number.isNaN(start.getTime())) return null;
    const days = (Date.now() - start.getTime()) / 86_400_000;
    if (days < 30) return null;
    return (Math.pow(value / cost, 365 / days) - 1) * 100;
  })();
  const gainTone = gain > 0 ? 'text-positive' : gain < 0 ? 'text-negative' : 'text-ink';
  const perfTone = performance === null ? 'text-ink' : performance > 0 ? 'text-positive' : performance < 0 ? 'text-negative' : 'text-ink';
  const isScpi = holding.category === 'scpi';
  const buyPrice = holding.buyPrice ?? holding.avgPrice;
  const sellPrice = holding.sellPrice ?? holding.currentPrice;
  const scpiSpread = buyPrice > 0 ? ((sellPrice - buyPrice) / buyPrice) * 100 : null;
  const newsSearchUrl = `https://news.google.com/search?q=${encodeURIComponent(`${holding.name} ${holding.symbol}`.trim())}&hl=fr&gl=FR&ceid=FR:fr`;
  const incomeValue = holding.annualIncome && value > 0 ? (holding.annualIncome / value) * 100 : null;

  const saveIncome = () => {
    const parsed = incomeDraft.trim() === '' ? undefined : Number(incomeDraft.replace(',', '.'));
    if (parsed !== undefined && (!Number.isFinite(parsed) || parsed < 0)) {
      toast('Le revenu annuel doit être un nombre positif ou nul.', 'error');
      return;
    }
    setFinance((previous) => ({
      ...previous,
      holdings: previous.holdings.map((item) => (item.id === holding.id ? { ...item, annualIncome: parsed, updatedAt: new Date().toISOString() } : item)),
    }));
    toast(parsed === undefined ? 'Revenu annuel effacé.' : 'Revenu annuel enregistré.', 'success');
  };

  const generateSynthesis = async () => {
    if (synthesisLoading) return;
    if (!isAiConfigured(settings.ai)) {
      setSynthesisError('Configurez la connexion IA dans Paramètres pour générer une synthèse.');
      return;
    }
    setSynthesisLoading(true);
    setSynthesisError('');
    setSynthesis('');
    const contextLines = [
      `Actif : ${holding.name}${holding.symbol ? ` (${holding.symbol})` : ''} — ${meta.label}.`,
      `Valeur actuelle : ${formatCurrency(value)} ; coût de revient : ${formatCurrency(cost)} ; plus-value : ${formatSignedCurrency(gain)} (${formatPercent(performance)}).`,
      relatedNews.length > 0
        ? `Actualités associées (titres et résumés fournis par l’application) :\n${relatedNews.map((item) => `- [${item.sourceName}] ${item.title} — ${item.summary}`).join('\n')}`
        : 'Aucune actualité associée n’est disponible dans l’application.',
    ];
    const prompt = `Rédige une synthèse concise (5 à 8 puces maximum) de ce qui est pertinent pour cet actif à partir du contexte fourni. Distingue clairement les faits des hypothèses et rappelle que ce n’est pas un conseil en investissement. N’invente aucune actualité ni aucun chiffre.`;
    try {
      const result = await requestAiCompletion(
        settings.ai,
        'recherche',
        [{ role: 'user', content: prompt }],
        settings.assistantName,
        { extraContext: contextLines.join('\n') },
      );
      setSynthesis(result);
    } catch (error) {
      setSynthesisError(error instanceof AiError ? error.message : 'La synthèse IA a échoué.');
    } finally {
      setSynthesisLoading(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Fiche — ${holding.name}`}
      description={`${holding.symbol || 'Sans symbole'} · ${meta.label} · Cours au ${formatDate(holding.updatedAt.slice(0, 10), 'medium')}`}
      size="xl"
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="card-flat p-4">
            <p className="section-kicker">Valeur actuelle</p>
            <p className="tabular mt-2 text-xl font-semibold tracking-tight text-ink">{formatCurrency(value)}</p>
            <p className="mt-1.5 text-[11px] text-muted">
              {formatQuantity(holding.quantity)} × {formatCurrency(holding.currentPrice)}
            </p>
          </div>
          <div className="card-flat p-4">
            <p className="section-kicker">Coût de revient</p>
            <p className="tabular mt-2 text-xl font-semibold tracking-tight text-ink">{formatCurrency(cost)}</p>
            <p className="mt-1.5 text-[11px] text-muted">
              {formatQuantity(holding.quantity)} × {formatCurrency(holding.avgPrice)} (prix moyen d’acquisition)
            </p>
          </div>
          <div className="card-flat p-4">
            <p className="section-kicker">Plus-value latente</p>
            <p className={clsx('tabular mt-2 text-xl font-semibold tracking-tight', gainTone)}>{formatSignedCurrency(gain)}</p>
            <p className={clsx('tabular mt-1.5 text-[11px] font-medium', perfTone)}>{formatPercent(performance)}</p>
          </div>
          <div className="card-flat p-4">
            <p className="section-kicker">
              Rendement annualisé <span className="normal-case tracking-normal text-muted/70">(estimation)</span>
            </p>
            <p className={clsx('tabular mt-2 text-xl font-semibold tracking-tight', annualized === null ? 'text-muted' : annualized > 0 ? 'text-positive' : 'text-negative')}>
              {annualized !== null ? formatPercent(annualized) : '—'}
            </p>
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
              {annualized !== null
                ? `Depuis le ${formatDate(holding.purchaseDate as string, 'medium')}, sans tenir compte des versements intermédiaires ni des dividendes.`
                : holding.purchaseDate
                  ? 'Historique trop court (moins de 30 jours) ou coût nul : non calculable.'
                  : 'Date d’acquisition non renseignée : non calculable.'}
            </p>
          </div>
        </div>

        {/* SCPI : prix d’achat et de vente */}
        {isScpi && (
          <div className="rounded-2xl border border-accent/25 bg-accent/[0.05] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] font-semibold text-ink">SCPI — prix d’achat et de vente</p>
              <p className="text-[11px] text-muted">Par part · {formatQuantity(holding.quantity)} part{holding.quantity > 1 ? 's' : ''}</p>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-border/70 bg-white/[0.025] px-3.5 py-3">
                <p className="section-kicker">Prix d’achat (souscription)</p>
                <p className="tabular mt-1.5 text-lg font-semibold text-ink">{formatCurrency(buyPrice)}</p>
              </div>
              <div className="rounded-xl border border-border/70 bg-white/[0.025] px-3.5 py-3">
                <p className="section-kicker">Prix de vente / retrait</p>
                <p className="tabular mt-1.5 text-lg font-semibold text-ink">{formatCurrency(sellPrice)}</p>
              </div>
              <div className="rounded-xl border border-border/70 bg-white/[0.025] px-3.5 py-3">
                <p className="section-kicker">Écart vente / achat</p>
                <p className={clsx('tabular mt-1.5 text-lg font-semibold', scpiSpread === null ? 'text-muted' : scpiSpread < 0 ? 'text-negative' : 'text-positive')}>
                  {scpiSpread === null ? '—' : formatPercent(scpiSpread, { decimals: 1 })}
                </p>
              </div>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">Le prix de souscription est le prix d’entrée ; la valeur de retrait est le prix de sortie théorique. Les loyers SCPI sont à renseigner ci-dessous pour être inclus dans le rendement global.</p>
          </div>
        )}

        {/* Courbe des flux de l’actif */}
        <div className="rounded-2xl border border-border/70 bg-white/[0.025] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[13px] font-medium text-ink">Courbe des flux de l’actif</p>
              <p className="mt-0.5 text-[11px] text-muted">Capital investi cumulé d’après les achats et ventes enregistrés dans le journal.</p>
            </div>
            <p className="tabular text-[11px] text-muted">{finance.transactions.filter((transaction) => transaction.holdingId === holding.id && (transaction.type === 'buy' || transaction.type === 'sell')).length} opération(s)</p>
          </div>
          {flows.length >= 2 ? (
            <div className="mt-3">
              <AssetFlowChart data={flows} height={190} />
            </div>
          ) : (
            <p className="mt-3 rounded-xl border border-dashed border-border/70 px-3.5 py-5 text-center text-[11px] leading-relaxed text-muted">
              Pas assez d’opérations d’achat/vente enregistrées pour tracer une courbe pour cet actif. Ajoutez des opérations dans le journal (ou synchronisez-les) pour l’afficher.
            </p>
          )}
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          {/* Informations détaillées */}
          <div className="rounded-2xl border border-border/70 bg-white/[0.025] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] font-medium text-ink">Poids dans le portefeuille</p>
              <p className="tabular text-[13px] font-semibold text-ink">
                {allocation === null ? '—' : formatPercent(allocation, { signed: false, decimals: 1 })}
              </p>
            </div>
            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white/[0.07]" aria-hidden="true">
              <div className="h-full rounded-full bg-accent-gradient" style={{ width: `${Math.max(0, Math.min(100, allocation ?? 0))}%` }} />
            </div>
            <div className="mt-3 grid gap-x-6 gap-y-1.5 text-[11px] text-muted sm:grid-cols-2">
              <p className="flex justify-between gap-3">
                <span>Quantité détenue</span>
                <span className="tabular text-ink">{formatQuantity(holding.quantity)}</span>
              </p>
              <p className="flex justify-between gap-3">
                <span>Prix moyen d’achat</span>
                <span className="tabular text-ink">{formatCurrency(holding.avgPrice)}</span>
              </p>
              <p className="flex justify-between gap-3">
                <span>{isScpi ? 'Valeur de retrait' : 'Cours actuel'}</span>
                <span className="tabular text-ink">{formatCurrency(holding.currentPrice)}</span>
              </p>
              <p className="flex justify-between gap-3">
                <span>Date d’acquisition</span>
                <span className="tabular text-ink">{holding.purchaseDate ? formatDate(holding.purchaseDate, 'medium') : '—'}</span>
              </p>
            </div>
            <div className="mt-4 border-t border-border/60 pt-3">
              <label htmlFor="asset-income" className="label">
                Revenu annuel connu (dividendes ou loyers SCPI, €)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="asset-income"
                  type="number"
                  step="any"
                  min="0"
                  inputMode="decimal"
                  className="input tabular max-w-[180px] !py-1.5 !text-[13px]"
                  value={incomeDraft}
                  onChange={(event) => setIncomeDraft(event.target.value)}
                  placeholder="Ex. 820"
                />
                <button type="button" className="btn-secondary !px-3 !py-1.5 !text-xs" onClick={saveIncome}>
                  <Save size={13} aria-hidden="true" />
                  Enregistrer
                </button>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                {incomeValue !== null
                  ? `Rendement sur la valeur actuelle : ${formatPercent(incomeValue, { signed: false, decimals: 2 })}. Inclus dans le rendement global dividendes & loyers de la vue d’ensemble.`
                  : 'Ce montant est inclus dans le rendement global dividendes & loyers de la vue d’ensemble.'}
              </p>
            </div>
          </div>

          {/* Actualités associées */}
          <div className="rounded-2xl border border-border/70 bg-white/[0.025] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                <Newspaper size={14} aria-hidden="true" />
                Actualités associées
              </p>
              <a href={newsSearchUrl} target="_blank" rel="noopener noreferrer" className="link-accent inline-flex items-center gap-1 text-[11px]">
                Rechercher sur Google News
                <ExternalLink size={11} aria-hidden="true" />
              </a>
            </div>
            {relatedNews.length > 0 ? (
              <ul className="mt-3 space-y-2">
                {relatedNews.map((item) => (
                  <li key={item.id} className="rounded-xl border border-border/60 bg-white/[0.02] px-3 py-2">
                    <a href={item.url} target="_blank" rel="noopener noreferrer" className="block text-[12px] font-medium leading-snug text-ink transition-colors hover:text-accent-bright">
                      {item.title}
                    </a>
                    <p className="mt-1 text-[10px] text-muted">
                      {item.sourceName}
                      {item.publishedAt ? ` · ${formatDate(item.publishedAt.slice(0, 10), 'short')}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-[11px] leading-relaxed text-muted">
                Aucune actualité correspondante dans les flux chargés de la page Actualités. Actualisez vos flux ou utilisez la recherche Google News.
              </p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className="btn-secondary !px-3 !py-1.5 !text-xs" onClick={() => void generateSynthesis()} disabled={synthesisLoading || !isAiConfigured(settings.ai)}>
                <Sparkles size={13} aria-hidden="true" />
                {synthesisLoading ? 'Génération…' : 'Synthèse IA'}
              </button>
              {!isAiConfigured(settings.ai) && <span className="text-[11px] text-muted">Connexion IA à configurer dans Paramètres.</span>}
            </div>
            {synthesisError && (
              <p className="mt-2 text-[11px] leading-relaxed text-negative" role="alert">
                {synthesisError}
              </p>
            )}
            {synthesis && (
              <div className="mt-3 rounded-xl border border-accent/25 bg-accent/[0.05] px-3.5 py-3">
                <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-accent-bright">
                  <Coins size={12} aria-hidden="true" /> Synthèse IA
                </p>
                <MarkdownContent content={synthesis} />
              </div>
            )}
          </div>
        </div>

        <p className="flex items-start gap-2 rounded-xl border border-border/70 bg-white/[0.02] px-3.5 py-3 text-[11px] leading-relaxed text-muted">
          <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          Analyse calculée hors dividendes et hors frais. Le coût de revient provient du cost basis Finary lorsqu’il est disponible ; la performance est la plus-value rapportée au coût de revient. Les actualités affichées proviennent uniquement des flux RSS chargés dans l’application.
        </p>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Page Investissements
// ---------------------------------------------------------------------------

export default function Investments({ embedded = false }: { embedded?: boolean } = {}) {
  const { finance, setFinance, addTransaction, toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState<'assets' | 'history'>('assets');
  const [period, setPeriod] = useState<Period>('1y');

  const [assetModalOpen, setAssetModalOpen] = useState(false);
  const [editingHolding, setEditingHolding] = useState<Holding | null>(null);
  const [splitModalOpen, setSplitModalOpen] = useState(false);
  const [deleteHolding, setDeleteHolding] = useState<Holding | null>(null);
  const [analysisHoldingId, setAnalysisHoldingId] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | AssetCategory>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: 'value', dir: 'desc' });

  const stats = useMemo(() => portfolioStats(finance.holdings), [finance.holdings]);
  const holdingsById = useMemo(() => new Map(finance.holdings.map((holding) => [holding.id, holding])), [finance.holdings]);
  const analysisHolding = analysisHoldingId ? holdingsById.get(analysisHoldingId) ?? null : null;

  const now = useMemo(() => new Date(), [finance, period]);
  const series = useMemo(() => portfolioSeries(finance, period, now), [finance, period, now]);
  const annualized = useMemo(() => annualizedReturn(finance.holdings, now), [finance.holdings, now]);
  const dietz = useMemo(() => modifiedDietz(finance, period, now), [finance, period, now]);

  const flows = useMemo(
    () =>
      [...finance.transactions]
        .filter((transaction) => transaction.type === 'deposit' || transaction.type === 'withdrawal')
        .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [finance.transactions],
  );
  const sortedTransactions = useMemo(
    () => [...finance.transactions].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [finance.transactions],
  );

  // Ouverture automatique du formulaire d'ajout via /patrimoine?vue=investissements&nouveau=actif
  useEffect(() => {
    if (searchParams.get('nouveau') !== 'actif') return;
    setTab('assets');
    setEditingHolding(null);
    setAssetModalOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete('nouveau');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const rows = useMemo<AssetRow[]>(() => {
    const query = search.trim().toLowerCase();
    return finance.holdings
      .filter((holding) => categoryFilter === 'all' || holding.category === categoryFilter)
      .map((holding) => {
        const value = holdingValue(holding);
        return {
          holding,
          value,
          invested: holdingCost(holding),
          gain: holdingGain(holding),
          performance: holdingPerformance(holding),
          allocation: stats.value > 0 ? (value / stats.value) * 100 : null,
        };
      })
      .filter((row) => {
        if (!query) return true;
        return `${row.holding.name} ${row.holding.symbol} ${CATEGORY_META[row.holding.category].label}`.toLowerCase().includes(query);
      })
      .sort((a, b) => {
        let comparison = 0;
        const direction = sort.dir === 'asc' ? 1 : -1;
        switch (sort.key) {
          case 'name':
            comparison = a.holding.name.localeCompare(b.holding.name, 'fr');
            break;
          case 'symbol':
            comparison = a.holding.symbol.localeCompare(b.holding.symbol, 'fr');
            break;
          case 'quantity':
            comparison = a.holding.quantity - b.holding.quantity;
            break;
          case 'avgPrice':
            comparison = a.holding.avgPrice - b.holding.avgPrice;
            break;
          case 'invested':
            comparison = a.invested - b.invested;
            break;
          case 'value':
            comparison = a.value - b.value;
            break;
          case 'gain':
            comparison = a.gain - b.gain;
            break;
          case 'performance':
            comparison = (a.performance ?? -Infinity) - (b.performance ?? -Infinity);
            break;
          case 'allocation':
            comparison = (a.allocation ?? -Infinity) - (b.allocation ?? -Infinity);
            break;
        }
        return comparison * direction;
      });
  }, [finance.holdings, search, categoryFilter, sort, stats.value]);

  const displayedTotals = useMemo(() => {
    const value = rows.reduce((sum, row) => sum + row.value, 0);
    const invested = rows.reduce((sum, row) => sum + row.invested, 0);
    const gain = value - invested;
    return { value, invested, gain, performance: invested > 0 ? (gain / invested) * 100 : null };
  }, [rows]);

  const filtersActive = search.trim() !== '' || categoryFilter !== 'all';

  const toggleSort = (key: SortKey) => {
    setSort((previous) => {
      if (previous.key === key) return { key, dir: previous.dir === 'asc' ? 'desc' : 'asc' };
      return { key, dir: key === 'name' || key === 'symbol' ? 'asc' : 'desc' };
    });
  };

  const resetFilters = () => {
    setSearch('');
    setCategoryFilter('all');
  };

  const saveHolding = (holding: Holding) => {
    const isEdit = editingHolding !== null;
    setFinance((previous) => {
      const exists = previous.holdings.some((item) => item.id === holding.id);
      return {
        ...previous,
        holdings: exists ? previous.holdings.map((item) => (item.id === holding.id ? holding : item)) : [...previous.holdings, holding],
      };
    });
    setAssetModalOpen(false);
    setEditingHolding(null);
    toast(isEdit ? 'Actif modifié.' : 'Actif ajouté au portefeuille.', 'success');
  };

  const confirmDeleteHolding = () => {
    if (!deleteHolding) return;
    setFinance((previous) => ({
      ...previous,
      holdings: previous.holdings.filter((holding) => holding.id !== deleteHolding.id),
      transactions: previous.transactions.map((transaction) =>
        transaction.holdingId === deleteHolding.id ? { ...transaction, holdingId: null } : transaction,
      ),
    }));
    setDeleteHolding(null);
    toast('Actif supprimé. Les opérations liées restent dans le journal.', 'success');
  };

  const handleSplit = (holdingId: string, ratio: number, date: string, note: string) => {
    const holding = holdingsById.get(holdingId);
    if (!holding) return;
    addTransaction({
      date,
      label: `Split ×${formatQuantity(ratio)} — ${holding.name}`,
      type: 'split',
      amount: 0,
      holdingId: holding.id,
      quantity: ratio,
      note: note.trim() || `Quantité ×${formatQuantity(ratio)}, prix moyen ÷${formatQuantity(ratio)}`,
    });
    setSplitModalOpen(false);
    toast('Split enregistré : la quantité et le prix moyen de l’actif sont ajustés.', 'success');
  };

  const tabs: { id: 'assets' | 'history'; label: string; count?: number; icon: typeof TrendingUp }[] = [
    { id: 'assets', label: 'Actifs', count: finance.holdings.length, icon: TrendingUp },
    { id: 'history', label: 'Historique & performance', icon: History },
  ];

  return (
    <div className={embedded ? 'space-y-8' : 'space-y-8 sm:space-y-10'}>
      {!embedded && (
        <PageHeader
          eyebrow="Portefeuille"
          icon={TrendingUp}
          title="Investissements"
          subtitle="Positions, plus-values et analyse par actif, en lecture seule. Les cours proviennent de la synchronisation Finary : aucun cours n’est inventé."
        />
      )}

      {/* Indicateurs du portefeuille */}
      <section className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4" aria-label="Indicateurs du portefeuille">
        <div className="card p-4 sm:p-5">
          <p className="section-kicker">Valeur actuelle</p>
          <p className="tabular mt-2.5 text-2xl font-semibold tracking-tight text-ink">{formatCurrency(stats.value)}</p>
          <p className="mt-1 text-xs text-muted">{finance.holdings.length} actif{finance.holdings.length > 1 ? 's' : ''} au portefeuille.</p>
        </div>
        <div className="card p-4 sm:p-5">
          <p className="section-kicker">Coût de revient</p>
          <p className="tabular mt-2.5 text-2xl font-semibold tracking-tight text-ink">{formatCurrency(stats.invested)}</p>
          <p className="mt-1 text-xs text-muted">Quantité × prix moyen d’acquisition (cost basis Finary).</p>
        </div>
        <div className="card p-4 sm:p-5">
          <p className="section-kicker">Plus-value latente</p>
          <p className={clsx('tabular mt-2.5 text-2xl font-semibold tracking-tight', stats.gain > 0 ? 'text-positive' : stats.gain < 0 ? 'text-negative' : 'text-ink')}>
            {formatSignedCurrency(stats.gain)}
          </p>
          <p className="mt-1 text-xs text-muted">Valeur actuelle − coût de revient.</p>
        </div>
        <div className="card p-4 sm:p-5">
          <p className="section-kicker">Performance</p>
          <p className={clsx('tabular mt-2.5 text-2xl font-semibold tracking-tight', stats.performance === null ? 'text-ink' : stats.performance > 0 ? 'text-positive' : stats.performance < 0 ? 'text-negative' : 'text-ink')}>
            {formatPercent(stats.performance)}
          </p>
          <p className="mt-1 text-xs text-muted">Plus-value ÷ coût de revient, hors dividendes et frais.</p>
        </div>
      </section>

      {/* Onglets */}
      <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1" role="group" aria-label="Sections des investissements">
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
              {item.count !== undefined && (
                <span className={clsx('tabular rounded-full px-1.5 py-0.5 text-[10px]', tab === item.id ? 'bg-accent/25 text-ink' : 'bg-white/[0.05] text-muted')}>{item.count}</span>
              )}
            </button>
          );
        })}
      </div>

      {tab === 'assets' && (
        <section className="card overflow-hidden">
          <div className="border-b border-border/70 px-4 py-4 sm:px-5">
            <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
              <div>
                <h2 className="section-title">Tableau des investissements</h2>
                <p className="mt-1 text-xs leading-relaxed text-muted">Triez chaque colonne et filtrez par catégorie. La répartition est calculée sur la valeur totale du portefeuille.</p>
              </div>
              <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap xl:justify-end">
                <div className="relative min-w-0 sm:w-56">
                  <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
                  <label htmlFor="assets-search" className="sr-only">
                    Rechercher un actif
                  </label>
                  <input id="assets-search" className="input !py-2 !pl-9 !text-[13px]" placeholder="Rechercher…" value={search} onChange={(event) => setSearch(event.target.value)} />
                </div>
                <div>
                  <label htmlFor="assets-category" className="sr-only">
                    Filtrer par catégorie
                  </label>
                  <select id="assets-category" className="input !py-2 !text-[13px] min-w-[220px] sm:w-auto" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value as 'all' | AssetCategory)}>
                    <option value="all">Toutes les catégories</option>
                    {ASSET_CATEGORIES.map((item) => (
                      <option key={item} value={item}>
                        {CATEGORY_META[item].label}
                      </option>
                    ))}
                  </select>
                </div>
                {filtersActive && (
                  <button type="button" onClick={resetFilters} className="btn-ghost !px-2.5 !py-2 !text-xs" title="Réinitialiser les filtres">
                    <RotateCcw size={14} aria-hidden="true" />
                    Réinitialiser
                  </button>
                )}
              </div>
            </div>
          </div>

          {finance.holdings.length === 0 ? (
            <EmptyState
              icon={TrendingUp}
              title="Aucun actif saisi"
              description="Les actions, ETF, cryptomonnaies, SCPI, immobilier et autres actifs synchronisés depuis Finary apparaîtront ici, avec une fiche d’analyse par ligne."
              action={
                <Link to="/patrimoine" className="btn-secondary">
                  Voir le patrimoine
                </Link>
              }
            />
          ) : rows.length === 0 ? (
            <EmptyState
              icon={Search}
              title="Aucun actif ne correspond"
              description="Modifiez votre recherche ou réinitialisez les filtres pour retrouver toutes vos positions."
              action={
                <button type="button" className="btn-secondary" onClick={resetFilters}>
                  <RotateCcw size={15} aria-hidden="true" />
                  Réinitialiser les filtres
                </button>
              }
              compact
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="table-dark min-w-[1100px]">
                  <thead>
                    <tr>
                      <SortHeader label="Actif" sortKey="name" sort={sort} onSort={toggleSort} />
                      <SortHeader label="Symbole" sortKey="symbol" sort={sort} onSort={toggleSort} />
                      <SortHeader label="Quantité" sortKey="quantity" sort={sort} onSort={toggleSort} align="right" />
                      <SortHeader label="Prix moyen d’achat" sortKey="avgPrice" sort={sort} onSort={toggleSort} align="right" />
                      <SortHeader label="Capital investi" sortKey="invested" sort={sort} onSort={toggleSort} align="right" />
                      <SortHeader label="Valeur actuelle" sortKey="value" sort={sort} onSort={toggleSort} align="right" />
                      <SortHeader label="Plus-value (€)" sortKey="gain" sort={sort} onSort={toggleSort} align="right" />
                      <SortHeader label="Performance (%)" sortKey="performance" sort={sort} onSort={toggleSort} align="right" />
                      <SortHeader label="Répartition" sortKey="allocation" sort={sort} onSort={toggleSort} />
                      <th className="!text-right">Analyse</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const holding = row.holding;
                      const categoryMeta = CATEGORY_META[holding.category];
                      const performanceTone = row.performance === null ? 'text-muted' : row.performance > 0 ? 'text-positive' : row.performance < 0 ? 'text-negative' : 'text-ink';
                      const gainTone = row.gain > 0 ? 'text-positive' : row.gain < 0 ? 'text-negative' : 'text-ink';
                      return (
                        <tr
                          key={holding.id}
                          onClick={() => setAnalysisHoldingId(holding.id)}
                          className="cursor-pointer transition-colors hover:bg-white/[0.035]"
                        >
                          <td className="min-w-[190px]">
                            <p className="font-medium text-ink">{holding.name}</p>
                            <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
                              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: categoryMeta.color }} aria-hidden="true" />
                              {categoryMeta.label}
                            </p>
                          </td>
                          <td className="font-mono text-xs text-muted">{holding.symbol || '—'}</td>
                          <td className="tabular whitespace-nowrap text-right">{formatQuantity(holding.quantity)}</td>
                          <td className="tabular whitespace-nowrap text-right">{formatCurrency(holding.avgPrice)}</td>
                          <td className="tabular whitespace-nowrap text-right">{formatCurrency(row.invested)}</td>
                          <td className="tabular whitespace-nowrap text-right font-medium text-ink">{formatCurrency(row.value)}</td>
                          <td className={clsx('tabular whitespace-nowrap text-right font-semibold', gainTone)}>{formatSignedCurrency(row.gain)}</td>
                          <td className={clsx('tabular whitespace-nowrap text-right font-semibold', performanceTone)}>{formatPercent(row.performance)}</td>
                          <td className="min-w-[110px]">
                            <div className="flex items-center gap-2">
                              <div className="h-1.5 w-16 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden="true">
                                <div
                                  className="h-full rounded-full bg-gradient-to-r from-accent-dark via-accent to-accent-bright"
                                  style={{ width: `${Math.max(0, Math.min(100, row.allocation ?? 0))}%` }}
                                />
                              </div>
                              <span className="tabular whitespace-nowrap text-xs text-muted">
                                {row.allocation === null ? '—' : formatPercent(row.allocation, { signed: false, decimals: 1 })}
                              </span>
                            </div>
                          </td>
                          <td>
                            <div className="flex items-center justify-end">
                              <button
                                type="button"
                                className="btn-icon h-8 w-8"
                                aria-label={`Voir la fiche de ${holding.name}`}
                                title="Ouvrir la fiche détaillée"
                                onClick={(clickEvent) => {
                                  clickEvent.stopPropagation();
                                  setAnalysisHoldingId(holding.id);
                                }}
                              >
                                <ChevronRight size={16} aria-hidden="true" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-white/[0.025]">
                      <td colSpan={4} className="!border-b-0 px-3 py-3 text-xs font-semibold uppercase tracking-wider text-muted">
                        Total {filtersActive ? 'affiché' : 'du portefeuille'}
                      </td>
                      <td className="tabular !border-b-0 whitespace-nowrap px-3 py-3 text-right font-semibold text-ink">{formatCurrency(displayedTotals.invested)}</td>
                      <td className="tabular !border-b-0 whitespace-nowrap px-3 py-3 text-right font-semibold text-ink">{formatCurrency(displayedTotals.value)}</td>
                      <td className={clsx('tabular !border-b-0 whitespace-nowrap px-3 py-3 text-right font-semibold', displayedTotals.gain > 0 ? 'text-positive' : displayedTotals.gain < 0 ? 'text-negative' : 'text-ink')}>
                        {formatSignedCurrency(displayedTotals.gain)}
                      </td>
                      <td className={clsx('tabular !border-b-0 whitespace-nowrap px-3 py-3 text-right font-semibold', displayedTotals.performance === null ? 'text-muted' : displayedTotals.performance > 0 ? 'text-positive' : displayedTotals.performance < 0 ? 'text-negative' : 'text-ink')}>
                        {formatPercent(displayedTotals.performance)}
                      </td>
                      <td className="tabular !border-b-0 whitespace-nowrap px-3 py-3 text-xs text-muted">{filtersActive ? '—' : '100,0 %'}</td>
                      <td className="!border-b-0" />
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="border-t border-border/60 px-4 py-3 text-[11px] leading-relaxed text-muted/75 sm:px-5">
                {rows.length} ligne{rows.length > 1 ? 's' : ''} affichée{rows.length > 1 ? 's' : ''} sur {finance.holdings.length}. Cliquez sur une ligne pour ouvrir sa fiche d’analyse. Les performances sont calculées hors dividendes et hors frais.
              </p>
            </>
          )}
        </section>
      )}

      {tab === 'history' && (
        <div className="space-y-4 sm:space-y-5">
          <EvolutionChart
            title="Évolution du portefeuille"
            subtitle="Valorisations de portefeuille à la date de vos relevés. Le point du jour utilise vos positions et cours actuels."
            data={series}
            period={period}
            onPeriodChange={setPeriod}
            emptyTitle="Pas encore d’historique de portefeuille"
            emptyDescription="Synchronisez Finary (ou chargez la démonstration) pour créer un historique de valorisation du portefeuille."
          />

          <InfoBanner tone="info">
            Les courbes et la performance pondérée s’appuient sur les relevés de valorisation synchronisés. Aucune valeur historique n’est inventée.
          </InfoBanner>

          <section className="card p-4 sm:p-5">
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-accent/20 bg-accent/[0.08] text-accent-bright">
                <Info size={15} aria-hidden="true" />
              </span>
              <div>
                <h2 className="section-title">Méthodes de performance</h2>
                <p className="mt-1 max-w-4xl text-xs leading-relaxed text-muted">
                  Suivi hors dividendes et hors frais, fondé sur les quantités, prix moyens et cours que vous saisissez. Les splits enregistrés ajustent la quantité et le prix moyen ; le capital investi reste inchangé.
                </p>
              </div>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="card-flat flex flex-col p-4">
                <p className="section-kicker">Performance absolue</p>
                <p className={clsx('tabular mt-2 text-xl font-semibold tracking-tight', stats.gain > 0 ? 'text-positive' : stats.gain < 0 ? 'text-negative' : 'text-ink')}>{formatSignedCurrency(stats.gain)}</p>
                <p className="mt-2 text-[11px] leading-relaxed text-muted">Plus-value latente : valeur actuelle − capital investi. Elle n’est pas réalisée tant que l’actif n’est pas vendu.</p>
              </div>
              <div className="card-flat flex flex-col p-4">
                <p className="section-kicker">Performance en pourcentage</p>
                <p className={clsx('tabular mt-2 text-xl font-semibold tracking-tight', stats.performance === null ? 'text-ink' : stats.performance > 0 ? 'text-positive' : stats.performance < 0 ? 'text-negative' : 'text-ink')}>{formatPercent(stats.performance)}</p>
                <p className="mt-2 text-[11px] leading-relaxed text-muted">(Valeur actuelle − capital investi) ÷ capital investi. Indisponible si le capital investi est nul.</p>
              </div>
              <div className="card-flat flex flex-col p-4">
                <p className="section-kicker">Rendement annualisé <span className="normal-case tracking-normal text-muted/70">(estimation)</span></p>
                <p className={clsx('tabular mt-2 text-xl font-semibold tracking-tight', annualized.value === null ? 'text-ink' : annualized.value > 0 ? 'text-positive' : annualized.value < 0 ? 'text-negative' : 'text-ink')}>
                  {annualized.value !== null ? formatPercent(annualized.value) : '—'}
                </p>
                <p className="mt-2 text-[11px] leading-relaxed text-muted">
                  {annualized.value !== null
                    ? `Depuis le ${formatDate(annualized.since as string)} (${annualized.days} jours), à partir de la date d’acquisition la plus ancienne. Ne tient pas compte des versements intermédiaires : préférez la méthode pondérée dans ce cas.`
                    : annualized.reason ?? 'Non calculable.'}
                </p>
              </div>
              <div className="card-flat flex flex-col p-4">
                <p className="section-kicker">Performance pondérée des flux</p>
                <p className={clsx('tabular mt-2 text-xl font-semibold tracking-tight', dietz.value === null ? 'text-ink' : dietz.value > 0 ? 'text-positive' : dietz.value < 0 ? 'text-negative' : 'text-ink')}>
                  {dietz.value !== null ? formatPercent(dietz.value) : '—'}
                </p>
                <p className="mt-2 text-[11px] leading-relaxed text-muted">
                  {dietz.value !== null
                    ? `Modified Dietz sur ${dietz.days} jours, depuis le relevé du ${formatDate(dietz.startDate as string)}. Flux nets : ${formatSignedCurrency(dietz.netFlows ?? 0)} sur ${dietz.flowsCount ?? 0} mouvement${(dietz.flowsCount ?? 0) > 1 ? 's' : ''} (versements et retraits enregistrés dans le journal).`
                    : dietz.reason ?? 'Non calculable.'}
                </p>
              </div>
            </div>
          </section>

          <div className="grid gap-5 xl:grid-cols-2">
            <section className="card flex flex-col overflow-hidden">
              <div className="flex items-center gap-2.5 border-b border-border/70 px-4 py-4 sm:px-5">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-accent/20 bg-accent/[0.08] text-accent-bright">
                  <ArrowLeftRight size={15} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="section-title">Versements & retraits</h2>
                  <p className="mt-0.5 text-xs text-muted">{flows.length} mouvement{flows.length > 1 ? 's' : ''} enregistré{flows.length > 1 ? 's' : ''} dans le journal.</p>
                </div>
              </div>
              {flows.length === 0 ? (
                <EmptyState
                  compact
                  icon={ArrowLeftRight}
                  title="Aucun versement ou retrait"
                  description="Les versements et retraits synchronisés depuis Finary enrichiront l’historique et la performance pondérée."
                  className="py-8"
                />
              ) : (
                <ul className="max-h-[360px] divide-y divide-border/50 overflow-y-auto">
                  {flows.map((transaction) => {
                    const holding = transaction.holdingId ? holdingsById.get(transaction.holdingId) : undefined;
                    const isDeposit = transaction.type === 'deposit';
                    return (
                      <li key={transaction.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                        <span
                          className={clsx(
                            'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-[11px] font-bold',
                            isDeposit ? 'border-positive/25 bg-positive/10 text-positive' : 'border-negative/25 bg-negative/10 text-negative',
                          )}
                          aria-hidden="true"
                        >
                          {isDeposit ? '+' : '−'}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-medium text-ink">{transaction.label}</p>
                          <p className="mt-0.5 truncate text-[11px] text-muted">
                            {formatDate(transaction.date, 'medium')}
                            {holding ? ` · ${holding.name}` : ''}
                          </p>
                        </div>
                        <span className={clsx('tabular shrink-0 text-sm font-semibold', isDeposit ? 'text-positive' : 'text-negative')}>
                          {isDeposit ? '+' : '−'}
                          {formatCurrency(transaction.amount)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="card flex flex-col overflow-hidden">
              <div className="flex items-center gap-2.5 border-b border-border/70 px-4 py-4 sm:px-5">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-accent/20 bg-accent/[0.08] text-accent-bright">
                  <History size={15} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="section-title">Transactions</h2>
                  <p className="mt-0.5 text-xs text-muted">{sortedTransactions.length} opération{sortedTransactions.length > 1 ? 's' : ''} au journal, toutes catégories confondues.</p>
                </div>
              </div>
              {sortedTransactions.length === 0 ? (
                <EmptyState
                  compact
                  icon={History}
                  title="Aucune transaction"
                  description="Les achats, ventes, dividendes, frais et splits synchronisés apparaîtront ici."
                  className="py-8"
                />
              ) : (
                <div className="max-h-[360px] overflow-auto">
                  <table className="table-dark min-w-[520px]">
                    <thead className="sticky top-0 z-10 bg-card">
                      <tr>
                        <th>Date</th>
                        <th>Opération</th>
                        <th>Type</th>
                        <th className="!text-right">Montant</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedTransactions.map((transaction: Transaction) => {
                        const meta = TRANSACTION_TYPE_META[transaction.type];
                        const holding = transaction.holdingId ? holdingsById.get(transaction.holdingId) : undefined;
                        return (
                          <tr key={transaction.id}>
                            <td className="tabular whitespace-nowrap text-muted">{formatDate(transaction.date, 'medium')}</td>
                            <td>
                              <p className="max-w-[220px] truncate text-[13px] font-medium text-ink" title={transaction.label}>
                                {transaction.label}
                              </p>
                              {holding && <p className="mt-0.5 truncate text-[11px] text-muted">{holding.name}</p>}
                            </td>
                            <td>
                              <Badge tone={meta.tone === 'accent' ? 'accent' : meta.tone === 'positive' ? 'positive' : meta.tone === 'negative' ? 'negative' : 'neutral'}>
                                {transaction.type === 'split' && transaction.quantity ? `Split ×${formatQuantity(transaction.quantity)}` : meta.label}
                              </Badge>
                            </td>
                            <td className="tabular whitespace-nowrap text-right font-medium">
                              {transaction.type === 'split' ? '—' : formatCurrency(transaction.amount)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      <HoldingAnalysisModal holding={analysisHolding} totalValue={stats.value} onClose={() => setAnalysisHoldingId(null)} />
    </div>
  );
}
