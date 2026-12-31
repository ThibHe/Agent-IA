import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import {
  AlertTriangle,
  Newspaper,
  Pencil,
  Plus,
  RefreshCw,
  Rss,
  Search,
  Settings2,
  Star,
  Trash2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  DEFAULT_NEWS_SOURCES,
  fetchFeed,
  isValidFeedUrl,
} from '../lib/rss';
import { formatTimeAgo, uid } from '../lib/format';
import type { NewsItem, NewsSource } from '../types';
import { Badge, EmptyState, InfoBanner, Modal, PageHeader, Skeleton } from '../components/ui';

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function ArticleSkeleton() {
  return (
    <div className="card p-5">
      <div className="flex items-center gap-2">
        <Skeleton className="h-5 w-24 rounded-full" />
        <Skeleton className="h-5 w-16 rounded-full" />
      </div>
      <Skeleton className="mt-4 h-5 w-full" />
      <Skeleton className="mt-2 h-5 w-3/4" />
      <Skeleton className="mt-3 h-3 w-full" />
      <Skeleton className="mt-2 h-3 w-5/6" />
    </div>
  );
}

export default function News() {
  const { news, setNews, settings, toast } = useApp();

  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);

  const [sourcesModalOpen, setSourcesModalOpen] = useState(false);
  const [editingSourceId, setEditingSourceId] = useState<string | null>(null);
  const [sourceName, setSourceName] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [sourceCategory, setSourceCategory] = useState('');
  const [sourceError, setSourceError] = useState('');

  const enabledSources = useMemo(() => news.sources.filter((source) => source.enabled), [news.sources]);
  const favorites = useMemo(() => new Set(news.favorites), [news.favorites]);

  const categories = useMemo(() => {
    const values = new Set<string>();
    for (const source of news.sources) if (source.category) values.add(source.category);
    for (const item of news.items) if (item.category) values.add(item.category);
    return Array.from(values).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [news.sources, news.items]);

  const sortedItems = useMemo(
    () => [...news.items].sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '')),
    [news.items],
  );

  const filteredItems = useMemo(() => {
    const search = query.trim().toLowerCase();
    return sortedItems.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (sourceFilter !== 'all' && item.sourceId !== sourceFilter) return false;
      if (favoritesOnly && !favorites.has(item.id)) return false;
      if (!search) return true;
      return `${item.title} ${item.summary} ${item.sourceName} ${item.category}`.toLowerCase().includes(search);
    });
  }, [sortedItems, query, categoryFilter, sourceFilter, favoritesOnly, favorites]);

  const errors = Object.entries(news.errors);
  const filtersActive = query.trim() !== '' || categoryFilter !== 'all' || sourceFilter !== 'all' || favoritesOnly;

  const resetFilters = () => {
    setQuery('');
    setCategoryFilter('all');
    setSourceFilter('all');
    setFavoritesOnly(false);
  };

  const toggleFavorite = (id: string) => {
    setNews((previous) => ({
      ...previous,
      favorites: previous.favorites.includes(id) ? previous.favorites.filter((item) => item !== id) : [...previous.favorites, id],
    }));
  };

  const fetchAll = async () => {
    const sources = news.sources.filter((source) => source.enabled);
    if (sources.length === 0) {
      toast('Aucune source active. Activez ou ajoutez une source dans « Gérer les sources ».', 'info');
      return;
    }
    setLoading(true);
    const settled = await Promise.allSettled(
      sources.map(async (source) => ({ source, items: await fetchFeed(source, settings.rssProxyUrl) })),
    );
    const freshItems: NewsItem[] = [];
    const nextErrors: Record<string, string> = {};
    let successCount = 0;
    settled.forEach((result, index) => {
      const source = sources[index];
      if (result.status === 'fulfilled') {
        successCount += 1;
        freshItems.push(...result.value.items);
      } else {
        nextErrors[source.id] = result.reason instanceof Error ? result.reason.message : 'Erreur inconnue lors du chargement.';
      }
    });
    const fetchedIds = new Set(sources.map((source) => source.id));
    setNews((previous) => {
      const kept = previous.items.filter((item) => !fetchedIds.has(item.sourceId));
      const merged = new Map<string, NewsItem>();
      for (const item of [...freshItems, ...kept]) merged.set(item.id, item);
      return {
        ...previous,
        items: Array.from(merged.values()).sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '')),
        lastFetchedAt: new Date().toISOString(),
        errors: nextErrors,
      };
    });
    setLoading(false);
    const failedCount = sources.length - successCount;
    if (failedCount === 0) {
      toast(`${successCount} flux chargé${successCount > 1 ? 's' : ''} : ${freshItems.length} article${freshItems.length > 1 ? 's' : ''} récupéré${freshItems.length > 1 ? 's' : ''}.`, 'success');
    } else {
      toast(`${successCount} flux chargé${successCount > 1 ? 's' : ''}, ${failedCount} en erreur. Consultez le détail ci-dessus.`, successCount > 0 ? 'info' : 'error');
    }
  };

  // --- Gestion des sources ---
  const resetSourceForm = () => {
    setEditingSourceId(null);
    setSourceName('');
    setSourceUrl('');
    setSourceCategory('');
    setSourceError('');
  };

  const openSourcesModal = () => {
    resetSourceForm();
    setSourcesModalOpen(true);
  };

  const startEditSource = (source: NewsSource) => {
    setEditingSourceId(source.id);
    setSourceName(source.name);
    setSourceUrl(source.url);
    setSourceCategory(source.category);
    setSourceError('');
  };

  const saveSource = (event: FormEvent) => {
    event.preventDefault();
    if (!sourceName.trim()) {
      setSourceError('Le nom de la source est obligatoire.');
      return;
    }
    if (!isValidFeedUrl(sourceUrl.trim())) {
      setSourceError('L’adresse du flux doit être une URL http:// ou https:// valide.');
      return;
    }
    const duplicate = news.sources.some((source) => source.url === sourceUrl.trim() && source.id !== editingSourceId);
    if (duplicate) {
      setSourceError('Cette adresse de flux est déjà enregistrée.');
      return;
    }
    const category = sourceCategory.trim() || 'Général';
    if (editingSourceId) {
      setNews((previous) => ({
        ...previous,
        sources: previous.sources.map((source) =>
          source.id === editingSourceId ? { ...source, name: sourceName.trim(), url: sourceUrl.trim(), category } : source,
        ),
        items: previous.items.map((item) =>
          item.sourceId === editingSourceId ? { ...item, sourceName: sourceName.trim(), category } : item,
        ),
      }));
      toast('Source modifiée. Actualisez les flux pour recharger ses articles.', 'success');
    } else {
      const nextSource: NewsSource = {
        id: uid('rss'),
        name: sourceName.trim(),
        url: sourceUrl.trim(),
        category,
        enabled: true,
      };
      setNews((previous) => ({ ...previous, sources: [...previous.sources, nextSource] }));
      toast('Source ajoutée. Actualisez les flux pour charger ses articles.', 'success');
    }
    resetSourceForm();
  };

  const toggleSource = (source: NewsSource) => {
    setNews((previous) => {
      const nextErrors = { ...previous.errors };
      if (source.enabled) delete nextErrors[source.id];
      return {
        ...previous,
        sources: previous.sources.map((item) => (item.id === source.id ? { ...item, enabled: !item.enabled } : item)),
        errors: nextErrors,
      };
    });
  };

  const deleteSource = (source: NewsSource) => {
    setNews((previous) => {
      const nextErrors = { ...previous.errors };
      delete nextErrors[source.id];
      return {
        ...previous,
        sources: previous.sources.filter((item) => item.id !== source.id),
        items: previous.items.filter((item) => item.sourceId !== source.id),
        errors: nextErrors,
      };
    });
    if (editingSourceId === source.id) resetSourceForm();
    toast(`Source « ${source.name} » supprimée.`, 'success');
  };

  const restoreDefaults = () => {
    setNews((previous) => {
      const existingIds = new Set(previous.sources.map((source) => source.id));
      const existingUrls = new Set(previous.sources.map((source) => source.url));
      const missing = DEFAULT_NEWS_SOURCES.filter((source) => !existingIds.has(source.id) && !existingUrls.has(source.url)).map((source) => ({ ...source }));
      if (missing.length === 0) {
        toast('Toutes les sources proposées sont déjà présentes.', 'info');
        return previous;
      }
      toast(`${missing.length} source${missing.length > 1 ? 's' : ''} proposée${missing.length > 1 ? 's' : ''} rétablie${missing.length > 1 ? 's' : ''}.`, 'success');
      return { ...previous, sources: [...previous.sources, ...missing] };
    });
  };

  return (
    <div className="space-y-8 sm:space-y-10">
      <PageHeader
        eyebrow="Veille"
        icon={Newspaper}
        title="Actualités"
        subtitle="Flux RSS et Atom lus depuis leurs sources. Les articles restent sur votre appareil ; aucun contenu n’est simulé."
        actions={
          <>
            <button type="button" className="btn-secondary" onClick={openSourcesModal}>
              <Settings2 size={16} aria-hidden="true" />
              Gérer les sources
            </button>
            <button type="button" className="btn-primary" onClick={() => void fetchAll()} disabled={loading}>
              <RefreshCw size={16} className={loading ? 'animate-spin' : undefined} aria-hidden="true" />
              {loading ? 'Chargement…' : 'Actualiser les flux'}
            </button>
          </>
        }
      />

      {!settings.rssProxyUrl.trim() && (
        <InfoBanner
          tone="info"
          action={
            <Link to="/parametres?focus=rss" className="btn-secondary !px-3 !py-1.5 !text-xs">
              Configurer un proxy RSS
            </Link>
          }
        >
          Les flux sont interrogés directement depuis votre navigateur. Certains sites bloquent cet accès (CORS) : si un flux échoue, configurez un proxy RSS dans les paramètres.
        </InfoBanner>
      )}

      {/* Bandeau de synthèse */}
      <section className="grid gap-3 sm:grid-cols-3" aria-label="Résumé des actualités">
        <div className="card-flat flex items-center justify-between gap-3 px-4 py-3">
          <div>
            <p className="section-kicker">Articles en cache</p>
            <p className="tabular mt-1 text-xl font-semibold text-ink">{news.items.length}</p>
          </div>
          <Newspaper size={18} className="text-accent-bright" aria-hidden="true" />
        </div>
        <div className="card-flat flex items-center justify-between gap-3 px-4 py-3">
          <div>
            <p className="section-kicker">Sources actives</p>
            <p className="tabular mt-1 text-xl font-semibold text-ink">
              {enabledSources.length}
              <span className="ml-1 text-xs font-normal text-muted">/ {news.sources.length}</span>
            </p>
          </div>
          <Rss size={18} className="text-accent-bright" aria-hidden="true" />
        </div>
        <div className="card-flat flex items-center justify-between gap-3 px-4 py-3">
          <div>
            <p className="section-kicker">Dernière actualisation</p>
            <p className="mt-1 text-sm font-medium text-ink">{news.lastFetchedAt ? formatTimeAgo(news.lastFetchedAt) : 'Jamais'}</p>
          </div>
          <RefreshCw size={18} className="text-accent-bright" aria-hidden="true" />
        </div>
      </section>

      {errors.length > 0 && (
        <section className="rounded-2xl border border-amber-400/25 bg-amber-400/[0.05] p-4" aria-label="Erreurs de chargement des flux">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={17} className="mt-0.5 shrink-0 text-amber-300" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-amber-100">
                {errors.length} flux n’{errors.length > 1 ? 'ont' : 'a'} pas pu être chargé{errors.length > 1 ? 's' : ''}
              </p>
              <ul className="mt-2 space-y-1.5">
                {errors.map(([sourceId, message]) => (
                  <li key={sourceId} className="text-xs leading-relaxed text-amber-100/85">
                    <span className="font-medium text-amber-100">{news.sources.find((source) => source.id === sourceId)?.name ?? 'Source supprimée'} :</span> {message}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}

      {/* Filtres */}
      <section className="card p-4">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:flex-wrap lg:items-center">
          <div className="relative min-w-0 flex-1 lg:min-w-[220px]">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
            <label htmlFor="news-search" className="sr-only">
              Rechercher dans les actualités
            </label>
            <input id="news-search" className="input !py-2 !pl-9 !text-[13px]" placeholder="Rechercher un titre, une source, un mot-clé…" value={query} onChange={(event) => setQuery(event.target.value)} />
          </div>
          <div>
            <label htmlFor="news-category" className="sr-only">
              Filtrer par catégorie
            </label>
            <select id="news-category" className="input !py-2 !text-[13px] lg:w-44" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
              <option value="all">Toutes les catégories</option>
              {categories.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="news-source" className="sr-only">
              Filtrer par source
            </label>
            <select id="news-source" className="input !py-2 !text-[13px] lg:w-48" value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value)}>
              <option value="all">Toutes les sources</option>
              {news.sources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.name}
                </option>
              ))}
            </select>
          </div>
          <button type="button" onClick={() => setFavoritesOnly((value) => !value)} aria-pressed={favoritesOnly} className={clsx('chip shrink-0 !px-3 !py-2', favoritesOnly && 'chip-active')}>
            <Star size={14} className={favoritesOnly ? 'fill-current' : undefined} aria-hidden="true" />
            Favoris
          </button>
          {filtersActive && (
            <button type="button" onClick={resetFilters} className="btn-ghost !px-2.5 !py-2 !text-xs">
              Réinitialiser
            </button>
          )}
        </div>
      </section>

      {/* Liste */}
      {loading ? (
        <div className="grid gap-4 lg:grid-cols-2" aria-busy="true" aria-label="Chargement des flux">
          {Array.from({ length: 4 }).map((_, index) => (
            <ArticleSkeleton key={index} />
          ))}
        </div>
      ) : enabledSources.length === 0 && news.items.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Rss}
            title="Aucune source active"
            description="Activez au moins une source de flux RSS ou Atom pour charger des actualités."
            action={
              <button type="button" className="btn-primary" onClick={openSourcesModal}>
                <Settings2 size={16} aria-hidden="true" />
                Gérer les sources
              </button>
            }
          />
        </div>
      ) : news.items.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Newspaper}
            title="Aucune actualité chargée"
            description="Cliquez sur « Actualiser les flux » pour récupérer les derniers articles de vos sources. Si un flux est bloqué par le site, configurez un proxy RSS."
            action={
              <button type="button" className="btn-primary" onClick={() => void fetchAll()}>
                <RefreshCw size={16} aria-hidden="true" />
                Actualiser les flux
              </button>
            }
          />
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Search}
            title="Aucun article ne correspond"
            description="Modifiez votre recherche ou réinitialisez les filtres pour retrouver tous les articles en cache."
            action={
              <button type="button" className="btn-secondary" onClick={resetFilters}>
                Réinitialiser les filtres
              </button>
            }
            compact
          />
        </div>
      ) : (
        <>
          <p className="text-xs text-muted">
            {filteredItems.length} article{filteredItems.length > 1 ? 's' : ''} affiché{filteredItems.length > 1 ? 's' : ''}
            {filtersActive ? ` sur ${news.items.length}` : ''}. Les liens s’ouvrent dans un nouvel onglet, sur le site source.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            {filteredItems.map((item) => {
              const isFavorite = favorites.has(item.id);
              return (
                <article key={item.id} className="card card-hover flex flex-col p-4 sm:p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <Badge tone="accent">{item.sourceName}</Badge>
                      <Badge tone="neutral">{item.category}</Badge>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleFavorite(item.id)}
                      aria-label={isFavorite ? `Retirer « ${item.title} » des favoris` : `Ajouter « ${item.title} » aux favoris`}
                      aria-pressed={isFavorite}
                      className={clsx('btn-icon -mr-1.5 -mt-1 h-8 w-8 shrink-0', isFavorite ? 'text-amber-300 hover:text-amber-200' : 'hover:text-amber-300')}
                      title={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                    >
                      <Star size={16} className={isFavorite ? 'fill-current' : undefined} aria-hidden="true" />
                    </button>
                  </div>
                  <h2 className="mt-3 text-balance text-[15px] font-semibold leading-snug tracking-tight text-ink">
                    <a href={item.url} target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-accent-bright focus-visible:text-accent-bright focus-visible:underline focus-visible:outline-none">
                      {item.title}
                    </a>
                  </h2>
                  {item.summary && <p className="mt-2 line-clamp-3 text-[13px] leading-relaxed text-muted">{item.summary}</p>}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3 text-[11px] text-muted">
                    <span>{item.publishedAt ? formatTimeAgo(item.publishedAt) : 'Date inconnue'}</span>
                    <a href={item.url} target="_blank" rel="noopener noreferrer" className="link-accent inline-flex items-center gap-1 text-[11px]">
                      Lire sur {hostOf(item.url)}
                      <span aria-hidden="true">↗</span>
                    </a>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* Gestion des sources */}
      <Modal
        open={sourcesModalOpen}
        onClose={() => setSourcesModalOpen(false)}
        title="Sources d’actualités"
        description="Activez, ajoutez ou modifiez des flux RSS ou Atom. Le chargement se fait depuis votre navigateur ou via le proxy configuré dans les paramètres."
        size="lg"
      >
        <div className="space-y-6">
          <div>
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <p className="section-kicker">Sources enregistrées ({news.sources.length})</p>
              <button type="button" onClick={restoreDefaults} className="btn-ghost !px-2 !py-1 !text-[11px]">
                Rétablir les sources proposées
              </button>
            </div>
            {news.sources.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border px-3.5 py-4 text-center text-xs text-muted">Aucune source. Ajoutez un flux ci-dessous.</p>
            ) : (
              <ul className="space-y-2">
                {news.sources.map((source) => (
                  <li key={source.id} className="flex items-start gap-3 rounded-xl border border-border/70 bg-white/[0.02] px-3.5 py-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={source.enabled}
                      aria-label={`${source.enabled ? 'Désactiver' : 'Activer'} la source ${source.name}`}
                      onClick={() => toggleSource(source)}
                      className={clsx(
                        'relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors focus-visible:ring-2 focus-visible:ring-accent/50',
                        source.enabled ? 'border-accent/60 bg-accent/70' : 'border-border bg-white/[0.05]',
                      )}
                    >
                      <span className={clsx('absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full bg-white shadow transition-all', source.enabled ? 'left-[18px]' : 'left-[3px]')} />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className={clsx('truncate text-[13px] font-medium', source.enabled ? 'text-ink' : 'text-muted')}>{source.name}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted">
                        <span>{source.category}</span>
                        <span className="text-border">·</span>
                        <span className="truncate" title={source.url}>
                          {hostOf(source.url)}
                        </span>
                      </p>
                      {news.errors[source.id] && <p className="mt-1 text-[11px] leading-relaxed text-amber-300/90">{news.errors[source.id]}</p>}
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button type="button" className="btn-icon h-8 w-8" aria-label={`Modifier ${source.name}`} title="Modifier" onClick={() => startEditSource(source)}>
                        <Pencil size={14} aria-hidden="true" />
                      </button>
                      <button type="button" className="btn-icon h-8 w-8 hover:text-negative" aria-label={`Supprimer ${source.name}`} title="Supprimer la source" onClick={() => deleteSource(source)}>
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <form onSubmit={saveSource} className="space-y-3.5 rounded-xl border border-border/70 bg-surface/60 p-4" noValidate>
            <div className="flex items-center justify-between gap-2">
              <p className="section-kicker">{editingSourceId ? 'Modifier la source' : 'Ajouter une source'}</p>
              {editingSourceId && (
                <button type="button" className="btn-ghost !px-2 !py-1 !text-[11px]" onClick={resetSourceForm}>
                  Annuler la modification
                </button>
              )}
            </div>
            <div className="grid gap-3.5 sm:grid-cols-2">
              <div>
                <label htmlFor="source-name" className="label">
                  Nom *
                </label>
                <input id="source-name" className="input !py-2 !text-[13px]" value={sourceName} onChange={(event) => setSourceName(event.target.value)} placeholder="Ex. Banque — Analyses" maxLength={70} />
              </div>
              <div>
                <label htmlFor="source-category" className="label">
                  Catégorie
                </label>
                <input id="source-category" className="input !py-2 !text-[13px]" value={sourceCategory} onChange={(event) => setSourceCategory(event.target.value)} placeholder="Ex. Finance, Technologie" maxLength={40} />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="source-url" className="label">
                  Adresse du flux RSS ou Atom *
                </label>
                <input id="source-url" type="url" className="input !py-2 !text-[13px]" value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="https://exemple.fr/flux.rss" spellCheck={false} autoComplete="off" />
              </div>
            </div>
            {sourceError && (
              <p className="text-xs text-negative" role="alert">
                {sourceError}
              </p>
            )}
            <button type="submit" className="btn-primary !py-2 !text-xs">
              <Plus size={14} aria-hidden="true" />
              {editingSourceId ? 'Enregistrer la source' : 'Ajouter la source'}
            </button>
          </form>
        </div>
      </Modal>
    </div>
  );
}
