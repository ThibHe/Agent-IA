import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import clsx from 'clsx';
import {
  Download,
  Eye,
  File as FileIcon,
  FileText,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_LABELS,
  deleteDocument,
  documentCategoryOf,
  listDocuments,
  putDocument,
  type DocumentCategory,
  type StoredDocument,
} from '../lib/db';
import { formatBytes, formatDate, todayISO, uid } from '../lib/format';
import { Badge, ConfirmDialog, EmptyState, InfoBanner, Modal, PageHeader, Skeleton } from '../components/ui';

const MAX_FILE_SIZE = 50 * 1024 * 1024;

function guessCategory(name: string): DocumentCategory {
  const lower = name.toLowerCase();
  if (/facture|releve|relevé|banque|impot|impôt|avis|assurance|epargne|épargne|credit|crédit|bourse|finar/.test(lower)) return 'finances';
  if (/identite|identité|passeport|cni|permis|naissance|mariage|carte vitale/.test(lower)) return 'identité';
  if (/sante|santé|ordonnance|mutuelle|analyse|radio|vaccin|medecin|médecin/.test(lower)) return 'santé';
  if (/travail|contrat|paie|bulletin|salaire|cv|lettre|attestation/.test(lower)) return 'travail';
  if (/bail|loyer|logement|taxe fonciere|taxe foncière|copropriete|copropriété|DPE/.test(lower)) return 'logement';
  return 'autres';
}

function DocTypeIcon({ doc, size = 20 }: { doc: StoredDocument; size?: number }) {
  const kind = documentCategoryOf(doc.mimeType, doc.name);
  const Icon = kind === 'image' ? ImageIcon : kind === 'pdf' || kind === 'text' ? FileText : FileIcon;
  return <Icon size={size} strokeWidth={1.7} aria-hidden="true" />;
}

export default function Documents() {
  const { toast } = useApp();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [documents, setDocuments] = useState<StoredDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [importing, setImporting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [storage, setStorage] = useState<StorageEstimate | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | DocumentCategory>('all');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<DocumentCategory>('autres');
  const [editTags, setEditTags] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<StoredDocument | null>(null);

  const selectedDoc = documents.find((doc) => doc.id === selectedId) ?? null;

  const refreshStorageEstimate = useCallback(() => {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
      navigator.storage
        .estimate()
        .then((estimate) => setStorage(estimate))
        .catch(() => setStorage(null));
    }
  }, []);

  const loadDocuments = useCallback(async () => {
    try {
      const list = await listDocuments();
      setDocuments(list);
      setLoadError('');
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Impossible de lire le stockage local des documents.');
    } finally {
      setLoading(false);
      refreshStorageEstimate();
    }
  }, [refreshStorageEstimate]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  // URL de prévisualisation (Blob local, révoquée à la fermeture).
  useEffect(() => {
    if (!selectedDoc) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedDoc.blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedDoc]);

  // Champs d'édition réinitialisés à l'ouverture d'un document.
  useEffect(() => {
    if (!selectedId) return;
    const doc = documents.find((item) => item.id === selectedId);
    if (!doc) return;
    setEditCategory(doc.category);
    setEditTags(doc.tags.join(', '));
    setEditNotes(doc.notes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const filteredDocuments = useMemo(() => {
    const query = search.trim().toLowerCase();
    return documents.filter((doc) => {
      if (categoryFilter !== 'all' && doc.category !== categoryFilter) return false;
      if (!query) return true;
      return `${doc.name} ${doc.tags.join(' ')} ${doc.notes} ${DOCUMENT_CATEGORY_LABELS[doc.category]}`.toLowerCase().includes(query);
    });
  }, [documents, search, categoryFilter]);

  const totalSize = useMemo(() => documents.reduce((sum, doc) => sum + doc.size, 0), [documents]);

  const importFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setImporting(true);
      let added = 0;
      let tooLarge = 0;
      const failures: string[] = [];
      for (const file of files) {
        if (file.size > MAX_FILE_SIZE) {
          tooLarge += 1;
          continue;
        }
        try {
          const now = new Date().toISOString();
          const doc: StoredDocument = {
            id: uid('doc'),
            name: file.name,
            mimeType: file.type || 'application/octet-stream',
            size: file.size,
            category: guessCategory(file.name),
            tags: [],
            notes: '',
            createdAt: now,
            blob: file,
          };
          await putDocument(doc);
          added += 1;
        } catch {
          failures.push(file.name);
        }
      }
      await loadDocuments();
      setImporting(false);
      if (added > 0) toast(`${added} document${added > 1 ? 's' : ''} importé${added > 1 ? 's' : ''} localement dans ce navigateur.`, 'success');
      if (tooLarge > 0) toast(`${tooLarge} fichier${tooLarge > 1 ? 's' : ''} ignoré${tooLarge > 1 ? 's' : ''} : taille supérieure à 50 Mo.`, 'error');
      if (failures.length > 0) toast(`Import impossible pour : ${failures.join(', ')}. Le quota du navigateur est peut-être atteint.`, 'error');
    },
    [loadDocuments, toast],
  );

  const handleFileInput = (files: FileList | null) => {
    if (!files) return;
    void importFiles(Array.from(files));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      void importFiles(Array.from(event.dataTransfer.files));
    }
  };

  const saveMetadata = async () => {
    if (!selectedDoc) return;
    const tags = Array.from(
      new Set(
        editTags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean)
          .slice(0, 12),
      ),
    );
    const updated: StoredDocument = { ...selectedDoc, category: editCategory, tags, notes: editNotes.trim().slice(0, 600) };
    try {
      await putDocument(updated);
      setDocuments((previous) => previous.map((doc) => (doc.id === updated.id ? updated : doc)));
      setEditTags(tags.join(', '));
      setEditNotes(updated.notes);
      toast('Classement du document enregistré.', 'success');
    } catch {
      toast('Impossible d’enregistrer les modifications de ce document.', 'error');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteDocument(deleteTarget.id);
      setDocuments((previous) => previous.filter((doc) => doc.id !== deleteTarget.id));
      if (selectedId === deleteTarget.id) setSelectedId(null);
      setDeleteTarget(null);
      refreshStorageEstimate();
      toast('Document supprimé de ce navigateur.', 'success');
    } catch {
      toast('Impossible de supprimer ce document.', 'error');
    }
  };

  const filtersActive = search.trim() !== '' || categoryFilter !== 'all';
  const previewKind = selectedDoc ? documentCategoryOf(selectedDoc.mimeType, selectedDoc.name) : 'other';

  return (
    <div className="space-y-8 sm:space-y-10">
      <PageHeader
        eyebrow="Bibliothèque personnelle"
        icon={FolderOpen}
        title="Documents"
        subtitle="Importez, classez, recherchez et prévisualisez vos documents. Les fichiers restent dans le stockage local de ce navigateur (IndexedDB) et ne sont jamais envoyés à un serveur."
        actions={
          <>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(event) => handleFileInput(event.target.files)}
              aria-hidden="true"
              tabIndex={-1}
            />
            <button type="button" className="btn-primary" onClick={() => fileInputRef.current?.click()} disabled={importing}>
              {importing ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Upload size={16} aria-hidden="true" />}
              {importing ? 'Import en cours…' : 'Importer des fichiers'}
            </button>
          </>
        }
      />

      {loadError && (
        <InfoBanner
          tone="danger"
          title="Stockage local des documents indisponible"
          action={
            <button type="button" className="btn-secondary !px-3 !py-1.5 !text-xs" onClick={() => void loadDocuments()}>
              Réessayer
            </button>
          }
        >
          {loadError} Votre navigateur peut bloquer IndexedDB en navigation privée ou lorsque le stockage est saturé.
        </InfoBanner>
      )}

      {/* Résumé */}
      <section className="grid gap-3 sm:grid-cols-3" aria-label="Résumé des documents">
        <div className="card-flat px-4 py-3">
          <p className="section-kicker">Documents</p>
          <p className="tabular mt-1 text-xl font-semibold text-ink">{documents.length}</p>
        </div>
        <div className="card-flat px-4 py-3">
          <p className="section-kicker">Taille des fichiers</p>
          <p className="tabular mt-1 text-xl font-semibold text-ink">{formatBytes(totalSize)}</p>
        </div>
        <div className="card-flat flex items-start justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="section-kicker">Stockage du navigateur</p>
            <p className="tabular mt-1 text-sm font-medium text-ink">
              {storage && typeof storage.usage === 'number' && typeof storage.quota === 'number'
                ? `${formatBytes(storage.usage)} utilisés sur ${formatBytes(storage.quota)}`
                : 'Estimation indisponible'}
            </p>
          </div>
          <HardDrive size={18} className="mt-0.5 shrink-0 text-accent-bright" aria-hidden="true" />
        </div>
      </section>

      {/* Zone d'import */}
      <section
        className={clsx(
          'relative rounded-2xl border border-dashed p-5 text-center transition-colors sm:p-6',
          dragging ? 'border-accent/70 bg-accent/[0.08]' : 'border-border bg-white/[0.015]',
        )}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        aria-label="Zone d’import de fichiers"
      >
        <div className="mx-auto flex max-w-2xl flex-col items-center">
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent-bright">
            {importing ? <Loader2 size={20} className="animate-spin" aria-hidden="true" /> : <Upload size={20} aria-hidden="true" />}
          </span>
          <p className="mt-3 text-sm font-semibold text-ink">Glissez-déposez vos fichiers ici</p>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            PDF, images, textes, tableurs… jusqu’à 50 Mo par fichier. Les fichiers sont stockés uniquement dans ce navigateur ; la limite réelle dépend du quota accordé par celui-ci.
          </p>
          <button type="button" className="btn-secondary mt-4 !py-2 !text-xs" onClick={() => fileInputRef.current?.click()} disabled={importing}>
            <Upload size={14} aria-hidden="true" />
            Choisir des fichiers
          </button>
        </div>
      </section>

      {/* Filtres */}
      <section className="card p-4">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
            <label htmlFor="docs-search" className="sr-only">
              Rechercher dans les documents
            </label>
            <input id="docs-search" className="input !py-2 !pl-9 !text-[13px]" placeholder="Rechercher par nom, tag, note ou catégorie…" value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <div>
            <label htmlFor="docs-category" className="sr-only">
              Filtrer par catégorie
            </label>
            <select id="docs-category" className="input !py-2 !text-[13px] sm:w-48" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value as 'all' | DocumentCategory)}>
              <option value="all">Toutes les catégories</option>
              {DOCUMENT_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {DOCUMENT_CATEGORY_LABELS[category]}
                </option>
              ))}
            </select>
          </div>
          {filtersActive && (
            <button
              type="button"
              className="btn-ghost shrink-0 !px-2.5 !py-2 !text-xs"
              onClick={() => {
                setSearch('');
                setCategoryFilter('all');
              }}
            >
              Réinitialiser
            </button>
          )}
        </div>
      </section>

      {/* Liste */}
      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label="Chargement des documents">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="card p-4">
              <Skeleton className="h-10 w-10 rounded-xl" />
              <Skeleton className="mt-4 h-4 w-3/4" />
              <Skeleton className="mt-2 h-3 w-1/2" />
              <Skeleton className="mt-4 h-8 w-24" />
            </div>
          ))}
        </div>
      ) : documents.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={FolderOpen}
            title="Aucun document importé"
            description="Importez vos premiers fichiers (relevés, contrats, factures, pièces d’identité…) pour les retrouver, les classer et les prévisualiser ici."
            action={
              <button type="button" className="btn-primary" onClick={() => fileInputRef.current?.click()}>
                <Upload size={16} aria-hidden="true" />
                Importer des fichiers
              </button>
            }
          />
        </div>
      ) : filteredDocuments.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Search}
            title="Aucun document ne correspond"
            description="Modifiez votre recherche ou réinitialisez les filtres pour retrouver tous vos documents."
            action={
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setSearch('');
                  setCategoryFilter('all');
                }}
              >
                Réinitialiser les filtres
              </button>
            }
            compact
          />
        </div>
      ) : (
        <>
          <p className="text-xs text-muted">
            {filteredDocuments.length} document{filteredDocuments.length > 1 ? 's' : ''} affiché{filteredDocuments.length > 1 ? 's' : ''}
            {filtersActive ? ` sur ${documents.length}` : ''}.
          </p>
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {filteredDocuments.map((doc) => (
              <article key={doc.id} className="card card-hover flex min-w-0 flex-col p-4">
                <div className="flex items-start justify-between gap-3">
                  <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/20 bg-accent/[0.08] text-accent-bright">
                    <DocTypeIcon doc={doc} />
                  </span>
                  <Badge tone="neutral">{DOCUMENT_CATEGORY_LABELS[doc.category]}</Badge>
                </div>
                <h2 className="mt-3 line-clamp-2 break-words text-[14px] font-semibold leading-snug text-ink" title={doc.name}>
                  {doc.name}
                </h2>
                <p className="mt-1.5 text-[11px] text-muted">
                  {formatBytes(doc.size)} · importé le {formatDate(doc.createdAt.slice(0, 10), 'medium')}
                </p>
                {doc.tags.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {doc.tags.slice(0, 4).map((tag) => (
                      <span key={tag} className="rounded-full border border-border bg-white/[0.03] px-2 py-0.5 text-[10px] text-muted">
                        {tag}
                      </span>
                    ))}
                    {doc.tags.length > 4 && <span className="text-[10px] text-muted">+{doc.tags.length - 4}</span>}
                  </div>
                )}
                <div className="mt-4 flex items-center justify-between gap-2 border-t border-border/50 pt-3">
                  <button type="button" className="btn-secondary !px-3 !py-1.5 !text-xs" onClick={() => setSelectedId(doc.id)}>
                    <Eye size={14} aria-hidden="true" />
                    Ouvrir
                  </button>
                  <span className="truncate text-[10px] text-muted/70" title={doc.notes}>
                    {doc.notes || '—'}
                  </span>
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      <p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted/70">
        <HardDrive size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
        Les documents ne sont pas inclus dans l’export JSON des paramètres : conservez vos fichiers d’origine. Vider les données du navigateur ou « Effacer toutes les données » les supprime définitivement.
      </p>

      {/* Prévisualisation et classement */}
      <Modal
        open={selectedDoc !== null}
        onClose={() => setSelectedId(null)}
        title={selectedDoc?.name ?? 'Document'}
        description={selectedDoc ? `${DOCUMENT_CATEGORY_LABELS[selectedDoc.category]} · ${formatBytes(selectedDoc.size)} · importé le ${formatDate(selectedDoc.createdAt.slice(0, 10), 'long')}` : undefined}
        size="xl"
        footer={
          selectedDoc ? (
            <>
              <button type="button" className="btn-danger mr-auto" onClick={() => setDeleteTarget(selectedDoc)}>
                <Trash2 size={15} aria-hidden="true" />
                Supprimer
              </button>
              {previewUrl && (
                <a href={previewUrl} download={selectedDoc.name} className="btn-secondary">
                  <Download size={15} aria-hidden="true" />
                  Télécharger
                </a>
              )}
              <button type="button" className="btn-primary" onClick={() => void saveMetadata()}>
                Enregistrer le classement
              </button>
            </>
          ) : undefined
        }
      >
        {selectedDoc && (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
            {/* Aperçu */}
            <div className="min-w-0">
              <div className="flex min-h-[260px] items-center justify-center overflow-hidden rounded-xl border border-border/70 bg-[#0A0A0F]">
                {!previewUrl ? (
                  <Loader2 size={22} className="animate-spin text-muted" aria-label="Préparation de l’aperçu" />
                ) : previewKind === 'image' ? (
                  <img src={previewUrl} alt={`Aperçu de ${selectedDoc.name}`} className="max-h-[56vh] w-full object-contain" />
                ) : previewKind === 'pdf' || previewKind === 'text' ? (
                  <iframe src={previewUrl} title={`Aperçu de ${selectedDoc.name}`} className="h-[56vh] max-h-[560px] w-full bg-white" />
                ) : (
                  <div className="flex flex-col items-center px-6 py-10 text-center">
                    <FileIcon size={30} className="text-muted" aria-hidden="true" />
                    <p className="mt-3 text-sm font-medium text-ink">Aperçu indisponible pour ce format</p>
                    <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted">Téléchargez le fichier pour l’ouvrir avec l’application adaptée sur votre appareil.</p>
                  </div>
                )}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted/70">
                L’aperçu est généré localement à partir du fichier stocké. Certains formats (archives, documents Office) ne peuvent pas être affichés dans le navigateur.
              </p>
            </div>

            {/* Classement */}
            <div className="min-w-0 space-y-4">
              <div>
                <label htmlFor="doc-edit-category" className="label">
                  Catégorie
                </label>
                <select id="doc-edit-category" className="input" value={editCategory} onChange={(event) => setEditCategory(event.target.value as DocumentCategory)}>
                  {DOCUMENT_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {DOCUMENT_CATEGORY_LABELS[category]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="doc-edit-tags" className="label">
                  Tags — séparés par des virgules
                </label>
                <input id="doc-edit-tags" className="input" value={editTags} onChange={(event) => setEditTags(event.target.value)} placeholder="Ex. impôts, 2026, à relire" maxLength={240} />
                <p className="mt-1.5 text-[11px] text-muted">12 tags maximum, utiles pour la recherche.</p>
              </div>
              <div>
                <label htmlFor="doc-edit-notes" className="label">
                  Notes
                </label>
                <textarea id="doc-edit-notes" className="input min-h-[96px] resize-y" value={editNotes} onChange={(event) => setEditNotes(event.target.value)} placeholder="Résumé personnel, échéance, référence…" maxLength={600} />
              </div>

              <div className="rounded-xl border border-border/70 bg-white/[0.025] p-3.5">
                <div className="flex items-center gap-2">
                  <Sparkles size={15} className="shrink-0 text-muted" aria-hidden="true" />
                  <p className="text-xs font-semibold text-ink">Analyse par IA</p>
                  <Badge tone="neutral" className="ml-auto">
                    Indisponible
                  </Badge>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-muted">
                  L’extraction du contenu (PDF, images, documents Office) et son envoi éventuel au modèle IA nécessitent un backend dédié. Aucune analyse n’est simulée.
                </p>
              </div>

              <dl className="grid grid-cols-2 gap-3 text-[11px]">
                <div className="rounded-lg border border-border/60 bg-white/[0.02] px-3 py-2">
                  <dt className="text-muted">Type MIME</dt>
                  <dd className="mt-0.5 truncate font-mono text-ink/80" title={selectedDoc.mimeType}>
                    {selectedDoc.mimeType}
                  </dd>
                </div>
                <div className="rounded-lg border border-border/60 bg-white/[0.02] px-3 py-2">
                  <dt className="text-muted">Importé le</dt>
                  <dd className="mt-0.5 text-ink/80">{todayISO() === selectedDoc.createdAt.slice(0, 10) ? 'Aujourd’hui' : formatDate(selectedDoc.createdAt.slice(0, 10), 'medium')}</dd>
                </div>
              </dl>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        title="Supprimer ce document ?"
        description={deleteTarget ? `« ${deleteTarget.name} » (${formatBytes(deleteTarget.size)}) sera définitivement supprimé du stockage de ce navigateur. Cette action est irréversible.` : ''}
        confirmLabel="Supprimer le document"
      />
    </div>
  );
}
