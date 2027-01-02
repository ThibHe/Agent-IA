import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import clsx from 'clsx';
import {
  AlertTriangle,
  Car,
  ExternalLink,
  Fuel,
  Gauge,
  MapPin,
  RefreshCw,
  Save,
  Search,
  Settings2,
  SlidersHorizontal,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { authHeaders, handleUnauthorized } from '../lib/backendAuth';
import { normalizeAiBaseUrl } from '../lib/ai';
import { normalizeBackendUrl } from '../lib/finary';
import { formatCurrency, formatTimeAgo } from '../lib/format';
import { STORAGE_KEYS, readJSON, writeJSON } from '../lib/storage';
import type { CarCriteria, CarListing } from '../types';
import { Badge, EmptyState, InfoBanner, PageHeader, Skeleton } from '../components/ui';

export const DEFAULT_CAR_CRITERIA: CarCriteria = {
  make: 'Dodge',
  model: 'Charger',
  trims: 'R/T, Scat Pack, SRT',
  yearMin: 2011,
  yearMax: 2023,
  maxMileage: 110000,
  maxPrice: 50000,
};

interface CarSearchResponse {
  source: string;
  sourceUrl: string;
  fetchedAt: string;
  total: number;
  listings: CarListing[];
}

function loadCriteria(): CarCriteria {
  const raw = readJSON<unknown>(STORAGE_KEYS.cars);
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CAR_CRITERIA };
  const record = raw as Partial<Record<keyof CarCriteria, unknown>>;
  const text = (value: unknown, fallback: string) => (typeof value === 'string' && value.trim() ? value.trim() : fallback);
  const number = (value: unknown, fallback: number) => {
    const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.replace(/\s/g, '').replace(',', '.')) : NaN;
    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : fallback;
  };
  return {
    make: text(record.make, DEFAULT_CAR_CRITERIA.make),
    model: text(record.model, DEFAULT_CAR_CRITERIA.model),
    trims: typeof record.trims === 'string' ? record.trims : DEFAULT_CAR_CRITERIA.trims,
    yearMin: number(record.yearMin, DEFAULT_CAR_CRITERIA.yearMin),
    yearMax: number(record.yearMax, DEFAULT_CAR_CRITERIA.yearMax),
    maxMileage: number(record.maxMileage, DEFAULT_CAR_CRITERIA.maxMileage),
    maxPrice: number(record.maxPrice, DEFAULT_CAR_CRITERIA.maxPrice),
  };
}

function formatMileage(value: number | null): string {
  if (value === null) return 'Kilométrage inconnu';
  return `${new Intl.NumberFormat('fr-FR').format(value)} km`;
}

/** Liens de recherche vers d’autres sites (LeBonCoin et La Centrale bloquent les requêtes automatiques). */
function externalSearchLinks(criteria: CarCriteria): { name: string; url: string }[] {
  const query = `${criteria.make} ${criteria.model}`.trim();
  const trims = criteria.trims
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  // LeBonCoin : texte libre + filtres année / kilométrage / prix.
  const lbcParams = new URLSearchParams({
    category: '2',
    text: `${query} ${trims.join(' ')}`.trim(),
    regdate: `${criteria.yearMin}-${criteria.yearMax}`,
    mileage_max: String(criteria.maxMileage),
    price_max: String(criteria.maxPrice),
    locations: 'France',
  });
  // La Centrale : paramètres de recherche par modèle.
  const lcParams = new URLSearchParams({
    makesModelsCommercialNames: `${criteria.make.toUpperCase()}:${criteria.model.toUpperCase()}`,
    priceMax: String(criteria.maxPrice),
    mileageMax: String(criteria.maxMileage),
    yearMin: String(criteria.yearMin),
    yearMax: String(criteria.yearMax),
  });
  // AutoScout24 : même recherche que l’agrégation, ouverte dans un onglet.
  const asParams = new URLSearchParams({
    atype: 'C',
    cy: 'F',
    fregfrom: String(criteria.yearMin),
    fregto: String(criteria.yearMax),
    kmto: String(criteria.maxMileage),
    priceto: String(criteria.maxPrice),
    sort: 'price',
    desc: '0',
  });
  const makeSlug = criteria.make.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const modelSlug = criteria.model.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return [
    { name: 'AutoScout24', url: `https://www.autoscout24.fr/lst/${makeSlug}/${modelSlug}?${asParams.toString()}` },
    { name: 'LeBonCoin', url: `https://www.leboncoin.fr/recherche?${lbcParams.toString()}` },
    { name: 'La Centrale', url: `https://www.lacentrale.fr/listing?${lcParams.toString()}` },
  ];
}

export default function Cars() {
  const { settings, toast } = useApp();
  const [criteria, setCriteria] = useState<CarCriteria>(loadCriteria);
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<CarSearchResponse | null>(null);
  const [error, setError] = useState('');
  const [sortBy, setSortBy] = useState<'price' | 'mileage' | 'year'>('price');

  const backendBase = useMemo(() => {
    const finary = normalizeBackendUrl(settings.finary.backendUrl);
    if (finary) return finary;
    const ai = normalizeAiBaseUrl(settings.ai.baseUrl);
    return ai.replace(/\/api\/ai$/, '');
  }, [settings.finary.backendUrl, settings.ai.baseUrl]);

  // Les critères sont enregistrés automatiquement à chaque modification.
  useEffect(() => {
    writeJSON(STORAGE_KEYS.cars, criteria);
    try {
      window.dispatchEvent(new CustomEvent('jarvis-local-change'));
    } catch {
      // Environnement sans window : ignoré.
    }
  }, [criteria]);

  // Critères mis à jour par la synchronisation entre appareils.
  useEffect(() => {
    const onSync = () => setCriteria(loadCriteria());
    window.addEventListener('jarvis-cars-sync', onSync);
    return () => window.removeEventListener('jarvis-cars-sync', onSync);
  }, []);

  const updateCriteria = (patch: Partial<CarCriteria>) => {
    setCriteria((previous) => ({ ...previous, ...patch }));
  };

  const runSearch = useCallback(
    async (target: CarCriteria, silent = false) => {
      if (!backendBase) {
        if (!silent) toast('Renseignez l’URL du backend dans Paramètres → Connexions (ou Avancé).', 'info');
        return;
      }
      if (!target.make.trim() || !target.model.trim()) {
        setError('La marque et le modèle sont obligatoires.');
        return;
      }
      if (target.yearMin > target.yearMax) {
        setError('L’année minimale doit être inférieure ou égale à l’année maximale.');
        return;
      }
      setSearching(true);
      setError('');
      try {
        const response = await fetch(`${backendBase}/api/cars/search`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...authHeaders() },
          body: JSON.stringify(target),
        });
        handleUnauthorized(response);
        const text = await response.text();
        let payload: unknown = null;
        try {
          payload = text ? JSON.parse(text) : null;
        } catch {
          payload = null;
        }
        if (!response.ok) {
          const message =
            payload && typeof payload === 'object' && typeof (payload as { error?: unknown }).error === 'string'
              ? (payload as { error: string }).error
              : `Le backend a répondu ${response.status}.`;
          throw new Error(message);
        }
        if (!payload || typeof payload !== 'object') throw new Error('Réponse du backend illisible.');
        setResult(payload as CarSearchResponse);
        if (!silent) {
          const count = (payload as CarSearchResponse).listings?.length ?? 0;
          toast(count > 0 ? `${count} annonce${count > 1 ? 's' : ''} trouvée${count > 1 ? 's' : ''}.` : 'Aucune annonce ne correspond à ces critères.', count > 0 ? 'success' : 'info');
        }
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : 'Erreur inconnue.';
        setError(message);
        if (!silent) toast(message, 'error');
      } finally {
        setSearching(false);
      }
    },
    [backendBase, toast],
  );

  // Recherche automatique à l’ouverture de la page (critères enregistrés).
  useEffect(() => {
    if (!backendBase) return;
    void runSearch(loadCriteria(), true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendBase]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void runSearch(criteria);
  };

  const resetCriteria = () => {
    setCriteria({ ...DEFAULT_CAR_CRITERIA });
    void runSearch({ ...DEFAULT_CAR_CRITERIA });
  };

  const listings = useMemo(() => {
    const items = [...(result?.listings ?? [])];
    if (sortBy === 'mileage') items.sort((a, b) => (a.mileage ?? Infinity) - (b.mileage ?? Infinity));
    else if (sortBy === 'year') items.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    else items.sort((a, b) => a.price - b.price);
    return items;
  }, [result, sortBy]);

  const links = useMemo(() => externalSearchLinks(criteria), [criteria]);
  const trimsList = criteria.trims.split(',').map((item) => item.trim()).filter(Boolean);
  const averagePrice = listings.length > 0 ? listings.reduce((sum, item) => sum + item.price, 0) / listings.length : null;

  return (
    <div className="space-y-8 sm:space-y-10">
      <PageHeader
        eyebrow="Recherche"
        icon={Car}
        title="Voitures"
        subtitle="Annonces correspondant à vos critères, regroupées sur une seule page. Les critères sont enregistrés dans ce navigateur. Les annonces affichées proviennent d’AutoScout24 ; LeBonCoin et La Centrale sont accessibles par liens directs."
        actions={
          <>
            <button type="button" className="btn-secondary" onClick={resetCriteria}>
              <Settings2 size={16} aria-hidden="true" />
              Critères par défaut
            </button>
            <button type="submit" form="car-criteria-form" className="btn-primary" disabled={searching}>
              <RefreshCw size={16} className={searching ? 'animate-spin' : undefined} aria-hidden="true" />
              {searching ? 'Recherche…' : 'Rechercher'}
            </button>
          </>
        }
      />

      {!backendBase && (
        <InfoBanner tone="warning" title="Backend non configuré">
          Renseignez l’URL du backend dans <span className="font-semibold">Paramètres → Connexions → Avancé</span> (Finary ou IA) pour lancer la recherche d’annonces.
        </InfoBanner>
      )}

      {/* Critères enregistrés */}
      <section className="card p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent-bright">
            <SlidersHorizontal size={17} aria-hidden="true" />
          </span>
          <div>
            <h2 className="section-title">Mes critères</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Modifiez les champs : chaque changement est sauvegardé automatiquement. La recherche utilise ces critères à l’ouverture de la page.
            </p>
          </div>
        </div>

        <form id="car-criteria-form" onSubmit={handleSubmit} className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4" noValidate>
          <div>
            <label htmlFor="car-make" className="label">
              Marque *
            </label>
            <input id="car-make" className="input" value={criteria.make} onChange={(event) => updateCriteria({ make: event.target.value })} placeholder="Ex. Dodge" maxLength={30} />
          </div>
          <div>
            <label htmlFor="car-model" className="label">
              Modèle *
            </label>
            <input id="car-model" className="input" value={criteria.model} onChange={(event) => updateCriteria({ model: event.target.value })} placeholder="Ex. Charger" maxLength={40} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="car-trims" className="label">
              Versions (séparées par des virgules, facultatif)
            </label>
            <input id="car-trims" className="input" value={criteria.trims} onChange={(event) => updateCriteria({ trims: event.target.value })} placeholder="Ex. R/T, Scat Pack, SRT" maxLength={120} />
            {trimsList.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {trimsList.map((trim) => (
                  <Badge key={trim} tone="accent">
                    {trim}
                  </Badge>
                ))}
              </div>
            )}
          </div>
          <div>
            <label htmlFor="car-year-min" className="label">
              Année minimum
            </label>
            <input id="car-year-min" type="number" min={1950} max={2100} className="input tabular" value={criteria.yearMin} onChange={(event) => updateCriteria({ yearMin: Number(event.target.value) || 0 })} inputMode="numeric" />
          </div>
          <div>
            <label htmlFor="car-year-max" className="label">
              Année maximum
            </label>
            <input id="car-year-max" type="number" min={1950} max={2100} className="input tabular" value={criteria.yearMax} onChange={(event) => updateCriteria({ yearMax: Number(event.target.value) || 0 })} inputMode="numeric" />
          </div>
          <div>
            <label htmlFor="car-mileage" className="label">
              Kilométrage maximum (km)
            </label>
            <input id="car-mileage" type="number" min={0} step={1000} className="input tabular" value={criteria.maxMileage} onChange={(event) => updateCriteria({ maxMileage: Number(event.target.value) || 0 })} inputMode="numeric" />
          </div>
          <div>
            <label htmlFor="car-price" className="label">
              Prix maximum (€)
            </label>
            <input id="car-price" type="number" min={0} step={500} className="input tabular" value={criteria.maxPrice} onChange={(event) => updateCriteria({ maxPrice: Number(event.target.value) || 0 })} inputMode="numeric" />
          </div>
          <div className="flex flex-wrap items-end gap-2 xl:col-span-4">
            <button type="submit" className="btn-primary !py-2 !text-xs" disabled={searching}>
              <Search size={14} aria-hidden="true" />
              {searching ? 'Recherche…' : 'Rechercher les annonces'}
            </button>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
              <Save size={12} aria-hidden="true" /> Critères enregistrés automatiquement
            </span>
          </div>
        </form>
      </section>

      {/* Autres sites */}
      <section className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="section-kicker">Autres sites</p>
          <p className="mt-1 text-xs text-muted">Ouvrez la même recherche sur les autres plateformes (nouvel onglet).</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {links.map((link) => (
            <a key={link.name} href={link.url} target="_blank" rel="noopener noreferrer" className="btn-secondary !py-2 !text-xs">
              {link.name}
              <ExternalLink size={13} aria-hidden="true" />
            </a>
          ))}
        </div>
      </section>

      {error && (
        <InfoBanner tone="danger" title="Recherche impossible">
          {error}
        </InfoBanner>
      )}

      {/* Résultats */}
      <section aria-label="Annonces correspondantes">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="section-title">Annonces correspondantes</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {result
                ? `${listings.length} annonce${listings.length > 1 ? 's' : ''} sur ${result.source}${result.fetchedAt ? ` · actualisé ${formatTimeAgo(result.fetchedAt)}` : ''}${averagePrice !== null ? ` · prix moyen ${formatCurrency(averagePrice, { compact: true })}` : ''}.`
                : 'Les annonces s’affichent automatiquement à l’ouverture de la page.'}
            </p>
          </div>
          <div className="flex items-center gap-1 rounded-xl border border-border bg-white/[0.025] p-1 self-start" role="group" aria-label="Trier les annonces">
            {(
              [
                { id: 'price' as const, label: 'Prix' },
                { id: 'mileage' as const, label: 'Km' },
                { id: 'year' as const, label: 'Année' },
              ]
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSortBy(item.id)}
                aria-pressed={sortBy === item.id}
                className={clsx('rounded-lg px-3 py-1.5 text-xs font-medium transition-colors', sortBy === item.id ? 'bg-accent/20 text-ink' : 'text-muted hover:text-ink')}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {searching ? (
          <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="card overflow-hidden p-0">
                <Skeleton className="h-40 w-full rounded-none" />
                <div className="space-y-2 p-4">
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                  <Skeleton className="h-6 w-1/3" />
                </div>
              </div>
            ))}
          </div>
        ) : !result ? (
          <div className="card mt-5">
            <EmptyState
              icon={Car}
              title="Prêt à chercher"
              description={backendBase ? 'La recherche se lance automatiquement avec vos critères enregistrés.' : 'Configurez le backend puis revenez sur cette page.'}
              action={
                backendBase ? (
                  <button type="button" className="btn-primary" onClick={() => void runSearch(criteria)}>
                    <Search size={15} aria-hidden="true" />
                    Rechercher maintenant
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : listings.length === 0 ? (
          <div className="card mt-5">
            <EmptyState
              icon={AlertTriangle}
              title="Aucune annonce ne correspond"
              description="Élargissez le kilométrage, le prix ou les années, ou retirez une version pour voir plus de résultats. Vous pouvez aussi ouvrir les liens vers les autres sites ci-dessus."
              action={
                <button type="button" className="btn-secondary" onClick={resetCriteria}>
                  <Settings2 size={15} aria-hidden="true" />
                  Revenir aux critères par défaut
                </button>
              }
            />
          </div>
        ) : (
          <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {listings.map((listing) => (
              <article key={listing.id} className="card card-hover flex flex-col overflow-hidden p-0">
                <div className="relative h-44 w-full overflow-hidden bg-white/[0.03]">
                  {listing.image ? (
                    <img src={listing.image} alt={`${listing.title} ${listing.version}`.trim()} loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-muted/50">
                      <Car size={34} strokeWidth={1.4} aria-hidden="true" />
                    </div>
                  )}
                  <span className="absolute left-3 top-3 rounded-full border border-white/10 bg-black/60 px-2.5 py-1 text-[10px] font-semibold text-ink backdrop-blur">
                    {listing.source}
                  </span>
                </div>
                <div className="flex flex-1 flex-col p-4">
                  <h3 className="text-[15px] font-semibold leading-snug tracking-tight text-ink">{listing.title}</h3>
                  <p className="mt-1 line-clamp-2 min-h-[2.4em] text-xs leading-relaxed text-muted">{listing.version || 'Version non précisée'}</p>
                  <p className="tabular mt-3 text-2xl font-semibold tracking-tight text-ink">{formatCurrency(listing.price, { compact: true })}</p>
                  <p className="tabular mt-0.5 text-[11px] text-muted">{new Intl.NumberFormat('fr-FR').format(listing.price)} €</p>
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-muted">
                    <span className="inline-flex items-center gap-1">
                      <Gauge size={12} aria-hidden="true" />
                      {formatMileage(listing.mileage)}
                    </span>
                    {listing.year !== null && <span className="tabular">{listing.year}</span>}
                    {listing.fuel && (
                      <span className="inline-flex items-center gap-1">
                        <Fuel size={12} aria-hidden="true" />
                        {listing.fuel}
                      </span>
                    )}
                    {listing.transmission && <span>{listing.transmission}</span>}
                  </div>
                  {listing.location && (
                    <p className="mt-2 inline-flex items-center gap-1 text-[11px] text-muted">
                      <MapPin size={12} aria-hidden="true" />
                      {listing.location}
                    </p>
                  )}
                  <a href={listing.url} target="_blank" rel="noopener noreferrer" className="btn-secondary mt-4 w-full justify-center !py-2 !text-xs">
                    Voir l’annonce
                    <ExternalLink size={13} aria-hidden="true" />
                  </a>
                </div>
              </article>
            ))}
          </div>
        )}
        {result && (
          <p className="mt-4 text-center text-[11px] text-muted/70">
            Source des annonces affichées : {result.source}. Les résultats sont mis en cache 5 minutes côté backend.
            {result.sourceUrl && (
              <>
                {' '}
                <a href={result.sourceUrl} target="_blank" rel="noopener noreferrer" className="link-accent">
                  Voir la recherche complète
                </a>
              </>
            )}
          </p>
        )}
      </section>
    </div>
  );
}
