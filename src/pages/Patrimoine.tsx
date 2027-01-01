import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import {
  ArrowRight,
  Info,
  Landmark,
  Pencil,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  PERIODS,
  allocationTotal,
  assetAllocation,
  buildCurrentSnapshot,
  netWorthChange,
  netWorthSeries,
  netWorthSummary,
  portfolioStats,
  snapshotLabel,
  sortSnapshots,
} from '../lib/finance';
import {
  formatCurrency,
  formatDate,
  formatPercent,
  formatSignedCurrency,
  round2,
  todayISO,
  uid,
} from '../lib/format';
import { normalizeBackendUrl } from '../lib/finary';
import type { Period, Snapshot } from '../types';
import { AllocationChart, EvolutionChart } from '../components/charts';
import { Badge, ConfirmDialog, EmptyState, InfoBanner, Modal, PageHeader } from '../components/ui';

// ---------------------------------------------------------------------------
// Formulaire : relevé manuel
// ---------------------------------------------------------------------------

type OptionalNumber = number | null | 'invalid';

function parseOptional(value: string): OptionalNumber {
  if (value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 'invalid';
}

function formatInputValue(value: number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return String(round2(value));
}

function SnapshotModal({
  open,
  snapshot,
  snapshots,
  current,
  onClose,
  onSave,
}: {
  open: boolean;
  snapshot: Snapshot | null;
  snapshots: Snapshot[];
  current: { netWorth: number; portfolioValue: number; invested: number };
  onClose: () => void;
  onSave: (snapshot: Snapshot) => void;
}) {
  const [date, setDate] = useState(todayISO());
  const [netWorth, setNetWorth] = useState('');
  const [portfolioValue, setPortfolioValue] = useState('');
  const [invested, setInvested] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setDate(snapshot?.date ?? todayISO());
    setNetWorth(formatInputValue(snapshot?.netWorth));
    setPortfolioValue(formatInputValue(snapshot?.portfolioValue));
    setInvested(formatInputValue(snapshot?.invested));
    setNote(snapshot?.note ?? '');
    setError('');
  }, [open, snapshot]);

  const fillCurrent = () => {
    setDate(todayISO());
    setNetWorth(formatInputValue(current.netWorth));
    setPortfolioValue(formatInputValue(current.portfolioValue));
    setInvested(formatInputValue(current.invested));
    setError('');
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayISO()) {
      setError('La date doit être une date valide, antérieure ou égale à aujourd’hui.');
      return;
    }
    if (snapshots.some((item) => item.date === date && item.id !== snapshot?.id)) {
      setError('Un relevé existe déjà à cette date. Modifiez-le depuis la liste ou choisissez une autre date.');
      return;
    }
    const nw = parseOptional(netWorth);
    const pv = parseOptional(portfolioValue);
    const inv = parseOptional(invested);
    if (nw === 'invalid' || pv === 'invalid' || inv === 'invalid') {
      setError('Les montants doivent être des nombres valides.');
      return;
    }
    if (nw === null && pv === null && inv === null) {
      setError('Renseignez au moins une valeur : patrimoine net, portefeuille ou capital investi.');
      return;
    }
    onSave({
      id: snapshot?.id ?? uid('snap'),
      date,
      netWorth: nw,
      portfolioValue: pv,
      invested: inv,
      note: note.trim() || undefined,
      source: snapshot?.source ?? 'manual',
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={snapshot ? 'Modifier le relevé' : 'Ajouter un relevé de valorisation'}
      description="Un relevé fige vos montants à une date donnée. Pour un historique mensuel, le premier jour de chaque mois est recommandé. Aucune valeur n’est interpolée ni inventée."
      size="lg"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" form="snapshot-form" className="btn-primary">
            {snapshot ? 'Enregistrer le relevé' : 'Ajouter le relevé'}
          </button>
        </>
      }
    >
      <form id="snapshot-form" onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <div>
          <label htmlFor="snapshot-date" className="label">
            Date du relevé *
          </label>
          <input id="snapshot-date" type="date" className="input" value={date} max={todayISO()} onChange={(event) => setDate(event.target.value)} />
        </div>
        <div className="flex items-end">
          <button type="button" onClick={fillCurrent} className="btn-secondary w-full !py-2.5 !text-xs">
            Utiliser les valeurs actuelles
          </button>
        </div>
        <div>
          <label htmlFor="snapshot-networth" className="label">
            Patrimoine net (€)
          </label>
          <input id="snapshot-networth" type="number" step="0.01" className="input tabular" value={netWorth} onChange={(event) => setNetWorth(event.target.value)} inputMode="decimal" placeholder="Ex. 412 500" />
        </div>
        <div>
          <label htmlFor="snapshot-portfolio" className="label">
            Valeur du portefeuille (€)
          </label>
          <input id="snapshot-portfolio" type="number" step="0.01" className="input tabular" value={portfolioValue} onChange={(event) => setPortfolioValue(event.target.value)} inputMode="decimal" placeholder="Ex. 268 000" />
        </div>
        <div>
          <label htmlFor="snapshot-invested" className="label">
            Capital investi (€) — facultatif
          </label>
          <input id="snapshot-invested" type="number" step="0.01" className="input tabular" value={invested} onChange={(event) => setInvested(event.target.value)} inputMode="decimal" placeholder="Ex. 205 000" />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="snapshot-note" className="label">
            Note — facultative
          </label>
          <input id="snapshot-note" className="input" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Ex. Relevé au 1er du mois, apport exceptionnel…" maxLength={160} />
        </div>
        <p className="flex items-start gap-2 rounded-xl border border-border/70 bg-white/[0.025] px-3.5 py-3 text-[11px] leading-relaxed text-muted sm:col-span-2">
          <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          Un seul relevé par date. Les champs laissés vides restent inconnus : les graphiques et la performance pondérée n’utilisent que les valeurs réellement renseignées.
        </p>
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
// Page Patrimoine
// ---------------------------------------------------------------------------

export default function Patrimoine({ embedded = false }: { embedded?: boolean } = {}) {
  const { finance, setFinance, toast, settings } = useApp();
  const [period, setPeriod] = useState<Period>('1y');
  const [snapshotModalOpen, setSnapshotModalOpen] = useState(false);
  const [editingSnapshot, setEditingSnapshot] = useState<Snapshot | null>(null);
  const [deleteSnapshot, setDeleteSnapshot] = useState<Snapshot | null>(null);
  const [pendingCapture, setPendingCapture] = useState<Snapshot | null>(null);

  const now = useMemo(() => new Date(), [finance, period]);
  const summary = useMemo(() => netWorthSummary(finance), [finance]);
  const portfolio = useMemo(() => portfolioStats(finance.holdings), [finance.holdings]);
  const allocation = useMemo(() => assetAllocation(finance), [finance]);
  const allocationSum = useMemo(() => allocationTotal(allocation), [allocation]);
  const series = useMemo(() => netWorthSeries(finance, period, now), [finance, period, now]);
  const change = useMemo(() => netWorthChange(finance, period, now), [finance, period, now]);
  const periodLabel = PERIODS.find((item) => item.id === period)?.label ?? '';
  const snapshotsDesc = useMemo(() => sortSnapshots(finance.snapshots).reverse(), [finance.snapshots]);
  const monthlyCharges = useMemo(() => finance.liabilities.reduce((sum, item) => sum + (item.monthlyPayment ?? 0), 0), [finance.liabilities]);

  const currentValues = useMemo(
    () => ({
      netWorth: summary.netWorth,
      portfolioValue: portfolio.value,
      invested: portfolio.invested,
    }),
    [summary.netWorth, portfolio.value, portfolio.invested],
  );

  const persistSnapshot = (snapshot: Snapshot, replaceDate = false) => {
    setFinance((previous) => ({
      ...previous,
      snapshots: [
        ...previous.snapshots.filter((item) => item.id !== snapshot.id && (!replaceDate || item.date !== snapshot.date)),
        snapshot,
      ].sort((a, b) => a.date.localeCompare(b.date)),
    }));
  };

  const openManualModal = () => {
    setEditingSnapshot(null);
    setSnapshotModalOpen(true);
  };

  const saveManualSnapshot = (snapshot: Snapshot) => {
    persistSnapshot(snapshot);
    setSnapshotModalOpen(false);
    setEditingSnapshot(null);
    toast(editingSnapshot ? 'Relevé modifié.' : 'Relevé ajouté à l’historique.', 'success');
  };

  const handleCaptureClick = () => {
    const snapshot = buildCurrentSnapshot(finance, new Date());
    const existing = finance.snapshots.find((item) => item.date === snapshot.date);
    if (existing) {
      setPendingCapture({ ...snapshot, id: existing.id });
      return;
    }
    persistSnapshot(snapshot);
    toast('Valorisation du jour enregistrée dans l’historique.', 'success');
  };

  const confirmCapture = () => {
    if (!pendingCapture) return;
    persistSnapshot(pendingCapture, true);
    setPendingCapture(null);
    toast('Relevé du jour remplacé par les valeurs actuelles.', 'success');
  };

  const confirmDeleteSnapshot = () => {
    if (!deleteSnapshot) return;
    setFinance((previous) => ({ ...previous, snapshots: previous.snapshots.filter((item) => item.id !== deleteSnapshot.id) }));
    setDeleteSnapshot(null);
    toast('Relevé supprimé.', 'success');
  };

  const finaryConfigured = normalizeBackendUrl(settings.finary.backendUrl).length > 0;

  const headerActions = (
    <>
      <button type="button" className="btn-secondary" onClick={openManualModal}>
        <Plus size={16} aria-hidden="true" />
        Relevé manuel
      </button>
      <button type="button" className="btn-primary" onClick={handleCaptureClick}>
        <Save size={16} aria-hidden="true" />
        Enregistrer la valorisation du jour
      </button>
    </>
  );

  return (
    <div className={embedded ? 'space-y-8' : 'space-y-8 sm:space-y-10'}>
      {embedded ? (
        <div className="flex flex-wrap items-center justify-end gap-2.5">{headerActions}</div>
      ) : (
        <PageHeader
          eyebrow="Vue d’ensemble"
          icon={Landmark}
          title="Patrimoine"
          subtitle="Actifs, dettes et relevés de valorisation. Le patrimoine net est calculé à partir de vos saisies, sans estimation automatique."
          actions={headerActions}
        />
      )}

      {/* Indicateurs */}
      <section className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4" aria-label="Synthèse du patrimoine">
        <div className="card p-4 sm:p-5">
          <p className="section-kicker">Patrimoine net</p>
          <p className="tabular mt-2.5 text-2xl font-semibold tracking-tight text-ink">{formatCurrency(summary.netWorth)}</p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            {change ? (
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
            )}
          </p>
        </div>
        <div className="card p-4 sm:p-5">
          <p className="section-kicker">Actifs bruts</p>
          <p className="tabular mt-2.5 text-2xl font-semibold tracking-tight text-ink">{formatCurrency(summary.grossAssets)}</p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            {finance.holdings.length === 0
              ? 'Aucun actif saisi.'
              : `Portefeuille valorisé à vos cours saisis (${finance.holdings.length} actif${finance.holdings.length > 1 ? 's' : ''}).`}
          </p>
        </div>
        <div className="card p-4 sm:p-5">
          <p className="section-kicker">Dettes</p>
          <p className={clsx('tabular mt-2.5 text-2xl font-semibold tracking-tight', summary.liabilities > 0 ? 'text-ink' : 'text-muted')}>{formatCurrency(summary.liabilities)}</p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            {finance.liabilities.length === 0
              ? 'Aucun crédit saisi.'
              : monthlyCharges > 0
                ? `${finance.liabilities.length} crédit${finance.liabilities.length > 1 ? 's' : ''} · ${formatCurrency(monthlyCharges)} de charges mensuelles.`
                : `${finance.liabilities.length} crédit${finance.liabilities.length > 1 ? 's' : ''} saisi${finance.liabilities.length > 1 ? 's' : ''}.`}
          </p>
        </div>
        <div className="card p-4 sm:p-5">
          <p className="section-kicker">Capital investi</p>
          <p className="tabular mt-2.5 text-2xl font-semibold tracking-tight text-ink">{formatCurrency(portfolio.invested)}</p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">Quantité × prix moyen d’achat de vos actifs.</p>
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
            emptyDescription="Enregistrez la valorisation du jour pour créer votre premier point. Ajoutez ensuite un relevé mensuel, idéalement au premier jour du mois."
            emptyAction={
              <button type="button" className="btn-secondary !py-2 !text-xs" onClick={handleCaptureClick}>
                <Save size={14} aria-hidden="true" />
                Enregistrer la valorisation du jour
              </button>
            }
          />
        </div>
        <section className="card flex min-w-0 flex-col p-4 sm:p-5">
          <div>
            <h2 className="section-title">Répartition des actifs</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">Actions, ETF, crypto, immobilier, SCPI, épargne et autres. Hors dettes.</p>
          </div>
          <div className="mt-3 flex flex-1 flex-col">
            <AllocationChart
              data={allocation}
              total={allocationSum}
              emptyDescription="Ajoutez des actifs dans l’onglet Investissements pour afficher la répartition."
            />
          </div>
        </section>
      </section>

      {/* Accès Finary */}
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
              {finaryConfigured ? 'Backend renseigné : ouvrez la page Finary pour vérifier la connexion et synchroniser.' : 'Connexion Finary non configurée.'}
            </p>
          </div>
        </div>
        <Link to="/finary" className="btn-secondary shrink-0 !py-2 !text-xs">
          Ouvrir la connexion Finary
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </section>

      {/* Relevés */}
      <section className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-border/70 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div>
            <h2 className="section-title">Relevés de valorisation</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">Historique figé de vos montants. Les dates idéales sont le premier jour de chaque mois ; vous restez libre de la fréquence.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary !px-3.5 !py-2 !text-xs" onClick={openManualModal}>
              <Plus size={14} aria-hidden="true" />
              Relevé manuel
            </button>
            <button type="button" className="btn-primary !px-3.5 !py-2 !text-xs" onClick={handleCaptureClick}>
              <Save size={14} aria-hidden="true" />
              Valorisation du jour
            </button>
          </div>
        </div>

        {snapshotsDesc.length === 0 ? (
          <EmptyState
            icon={Landmark}
            title="Aucun relevé enregistré"
            description="Créez un premier point avec la valorisation du jour, ou saisissez un relevé manuel pour une date passée."
            action={
              <button type="button" className="btn-primary" onClick={handleCaptureClick}>
                <Save size={16} aria-hidden="true" />
                Enregistrer la valorisation du jour
              </button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-dark min-w-[900px]">
              <thead>
                <tr>
                  <th>Date</th>
                  <th className="!text-right">Patrimoine net</th>
                  <th className="!text-right">Portefeuille</th>
                  <th className="!text-right">Capital investi</th>
                  <th>Source</th>
                  <th>Note</th>
                  <th className="!text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {snapshotsDesc.map((snapshot) => {
                  const sourceTone = snapshot.source === 'capture' ? 'accent' : snapshot.source === 'manual' ? 'neutral' : snapshot.source === 'demo' ? 'warning' : 'info';
                  return (
                    <tr key={snapshot.id}>
                      <td className="tabular whitespace-nowrap font-medium text-ink">{formatDate(snapshot.date, 'medium')}</td>
                      <td className="tabular whitespace-nowrap text-right">{typeof snapshot.netWorth === 'number' ? formatCurrency(snapshot.netWorth) : <span className="text-muted">—</span>}</td>
                      <td className="tabular whitespace-nowrap text-right">{typeof snapshot.portfolioValue === 'number' ? formatCurrency(snapshot.portfolioValue) : <span className="text-muted">—</span>}</td>
                      <td className="tabular whitespace-nowrap text-right text-muted">{typeof snapshot.invested === 'number' ? formatCurrency(snapshot.invested) : '—'}</td>
                      <td>
                        <Badge tone={sourceTone}>{snapshotLabel(snapshot)}</Badge>
                      </td>
                      <td className="max-w-[240px] truncate text-xs text-muted" title={snapshot.note}>
                        {snapshot.note || '—'}
                      </td>
                      <td>
                        <div className="flex items-center justify-end gap-0.5">
                          <button
                            type="button"
                            className="btn-icon h-8 w-8"
                            aria-label={`Modifier le relevé du ${formatDate(snapshot.date)}`}
                            title="Modifier"
                            onClick={() => {
                              setEditingSnapshot(snapshot);
                              setSnapshotModalOpen(true);
                            }}
                          >
                            <Pencil size={15} aria-hidden="true" />
                          </button>
                          <button type="button" className="btn-icon h-8 w-8 hover:text-negative" aria-label={`Supprimer le relevé du ${formatDate(snapshot.date)}`} title="Supprimer" onClick={() => setDeleteSnapshot(snapshot)}>
                            <Trash2 size={15} aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <InfoBanner tone="info">
        Dernière valorisation enregistrée :{' '}
        <span className="font-semibold">{snapshotsDesc[0] ? formatDate(snapshotsDesc[0].date, 'long') : 'aucune'}</span>
        . Le point « aujourd’hui » des graphiques est calculé en direct et n’est pas stocké tant que vous ne l’enregistrez pas.
      </InfoBanner>

      <SnapshotModal
        open={snapshotModalOpen}
        snapshot={editingSnapshot}
        snapshots={finance.snapshots}
        current={currentValues}
        onClose={() => {
          setSnapshotModalOpen(false);
          setEditingSnapshot(null);
        }}
        onSave={saveManualSnapshot}
      />
      <ConfirmDialog
        open={pendingCapture !== null}
        onClose={() => setPendingCapture(null)}
        onConfirm={confirmCapture}
        tone="primary"
        title="Remplacer le relevé d’aujourd’hui ?"
        description="Un relevé existe déjà à la date du jour. Il sera remplacé par les valeurs actuelles de votre patrimoine, du portefeuille et du capital investi."
        confirmLabel="Remplacer le relevé"
      />
      <ConfirmDialog
        open={deleteSnapshot !== null}
        onClose={() => setDeleteSnapshot(null)}
        onConfirm={confirmDeleteSnapshot}
        title="Supprimer ce relevé ?"
        description={
          deleteSnapshot
            ? `Le relevé du ${formatDate(deleteSnapshot.date, 'long')} sera supprimé de l’historique. Les graphiques et la performance pondérée seront recalculés sans ce point.`
            : ''
        }
        confirmLabel="Supprimer le relevé"
      />
    </div>
  );
}

