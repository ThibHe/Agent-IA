// ---------------------------------------------------------------------------
// Documents locaux — IndexedDB (les fichiers ne quittent jamais l'appareil)
// ---------------------------------------------------------------------------

export type DocumentCategory = 'identité' | 'finances' | 'santé' | 'travail' | 'logement' | 'autres';

export const DOCUMENT_CATEGORIES: DocumentCategory[] = ['identité', 'finances', 'santé', 'travail', 'logement', 'autres'];

export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  identité: 'Identité',
  finances: 'Finances',
  santé: 'Santé',
  travail: 'Travail',
  logement: 'Logement',
  autres: 'Autres',
};

export interface StoredDocument {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  category: DocumentCategory;
  tags: string[];
  notes: string;
  createdAt: string;
  blob: Blob;
}

const DB_NAME = 'jarvis-documents';
const DB_VERSION = 1;
const STORE = 'documents';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB n’est pas disponible dans ce navigateur.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Impossible d’ouvrir le stockage local des documents.'));
  });
  return dbPromise;
}

function runRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Erreur du stockage local.'));
  });
}

export async function listDocuments(): Promise<StoredDocument[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE, 'readonly');
  const docs = await runRequest(tx.objectStore(STORE).getAll() as IDBRequest<StoredDocument[]>);
  return docs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function putDocument(doc: StoredDocument): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE, 'readwrite');
  await runRequest(tx.objectStore(STORE).put(doc));
}

export async function deleteDocument(id: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE, 'readwrite');
  await runRequest(tx.objectStore(STORE).delete(id));
}

export async function clearDocuments(): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE, 'readwrite');
  await runRequest(tx.objectStore(STORE).clear());
}

export function documentCategoryOf(mimeType: string, name: string): 'pdf' | 'image' | 'text' | 'other' {
  const lower = name.toLowerCase();
  if (mimeType === 'application/pdf' || lower.endsWith('.pdf')) return 'pdf';
  if (mimeType.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|bmp)$/.test(lower)) return 'image';
  if (mimeType.startsWith('text/') || /\.(txt|md|csv|json|log)$/.test(lower)) return 'text';
  return 'other';
}
