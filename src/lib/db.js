// Penyimpanan lokal tanpa login menggunakan IndexedDB + localStorage
// Menyimpan buku, file biner (PDF/EPUB), sorotan (highlights), penanda (bookmarks),
// metadata folder pantauan (FileSystemDirectoryHandle), dan preferensi pengguna.

import { STARTER_BOOKS } from '../data/starterBooks.js';

const DB_NAME = 'PerpusImpiDB';
const DB_VERSION = 2;
const PREFS_KEY = 'perpus_impi_prefs_v1';

export const SYNCABLE_PREF_KEYS = [
  'theme',
  'fontFamily',
  'fontSize',
  'lineHeight',
  'readingWidth',
  'pdfWarmFilter',
  'customLinks',
];

export const DEFAULT_PREFS = {
  theme: 'paper',        // 'paper' | 'sepia' | 'night'
  fontFamily: 'serif',   // 'serif' | 'editorial' | 'sans'
  fontSize: 18,          // px (14 - 24)
  lineHeight: 1.8,       // 1.5 - 2.1
  readingWidth: 'comfort', // 'narrow' | 'comfort' | 'wide'
  pdfWarmFilter: true,
  googleBooksApiKey: '',
  customLinks: [],       // { id, name, url, category }
  importedSignatures: [], // Jejak file yang sudah diimpor agar pindai folder tidak duplikat
  watchFolderName: '',
  seeded: false,
  syncEnabled: false,
  syncCode: '',
  deviceId: '',
  lastSyncedAt: '',
  prefsUpdatedAt: '',
  gdriveConnected: false,
  gdriveEmail: '',
  gdrivePreferredEmail: 'ekohc19@gmail.com',
  gdriveFolderId: '',
  gdriveAutoBackup: true,
  translationDirection: 'en-id',       // 'en-id' | 'auto-id' | 'id-en'
  translationPageMode: 'bilingual',    // 'bilingual' | 'id-only'
  translationEngine: 'auto',           // 'auto' | 'gemini'
  showParagraphTranslateBtn: true,
  geminiApiKey: '',
};

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('books')) {
        const store = db.createObjectStore('books', { keyPath: 'id' });
        store.createIndex('shelf', 'shelf', { unique: false });
        store.createIndex('lastReadAt', 'lastReadAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('files')) {
        db.createObjectStore('files', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('highlights')) {
        const hStore = db.createObjectStore('highlights', { keyPath: 'id' });
        hStore.createIndex('bookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains('bookmarks')) {
        const bStore = db.createObjectStore('bookmarks', { keyPath: 'id' });
        bStore.createIndex('bookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(partial, options = {}) {
  const prev = loadPrefs();
  const next = { ...prev, ...partial };
  if (!options.fromSync) {
    const touchesSyncable = Object.keys(partial || {}).some((k) => SYNCABLE_PREF_KEYS.includes(k));
    if (touchesSyncable) {
      next.prefsUpdatedAt = new Date().toISOString();
    }
  }
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota edge cases
  }
  return next;
}

export function getOrCreateDeviceId() {
  const prefs = loadPrefs();
  if (prefs.deviceId) return prefs.deviceId;
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const deviceId = `dev-${randomPart}`;
  savePrefs({ deviceId }, { fromSync: true });
  return deviceId;
}

export async function saveMetaValue(key, value) {
  const db = await openDB();
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put({ key, value });
  await txDone(tx);
}

export async function getMetaValue(key) {
  const db = await openDB();
  const tx = db.transaction('meta', 'readonly');
  const rec = await reqPromise(tx.objectStore('meta').get(key));
  return rec ? rec.value : null;
}

export async function deleteMetaValue(key) {
  const db = await openDB();
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').delete(key);
  await txDone(tx);
}

export async function getSyncTombstones() {
  const saved = await getMetaValue('sync_tombstones');
  return {
    books: { ...(saved?.books || {}) },
    highlights: { ...(saved?.highlights || {}) },
    bookmarks: { ...(saved?.bookmarks || {}) },
  };
}

export async function recordSyncTombstone(collectionName, id, deletedAt = new Date().toISOString()) {
  if (!id) return deletedAt;
  const all = await getSyncTombstones();
  if (!all[collectionName]) all[collectionName] = {};
  const existing = all[collectionName][id];
  if (!existing || deletedAt > existing) {
    all[collectionName][id] = deletedAt;
    await saveMetaValue('sync_tombstones', all);
  }
  return all[collectionName][id];
}

export async function clearSyncTombstone(collectionName, id) {
  if (!id) return;
  const all = await getSyncTombstones();
  if (all[collectionName] && Object.prototype.hasOwnProperty.call(all[collectionName], id)) {
    delete all[collectionName][id];
    await saveMetaValue('sync_tombstones', all);
  }
}

export async function initLibrary() {
  const db = await openDB();
  const prefs = loadPrefs();
  const existing = await getAllBooks();

  if (!prefs.seeded && existing.length === 0) {
    const tx = db.transaction(['books', 'highlights'], 'readwrite');
    const bookStore = tx.objectStore('books');
    for (const book of STARTER_BOOKS) {
      bookStore.put({
        ...book,
        updatedAt: book.updatedAt || book.lastReadAt || book.addedAt || '2026-12-30T10:00:00Z',
      });
    }
    tx.objectStore('highlights').put({
      id: 'hl-welcome-1',
      bookId: 'starter-surat-kartini',
      bookTitle: 'Habis Gelap Terbitlah Terang (Surat Pilihan)',
      bookAuthor: 'R.A. Kartini',
      chapterIndex: 0,
      chapterTitle: 'Surat kepada Nona Zeehandelaar (25 Mei 1899)',
      quote: 'Tidak ada tembok yang cukup tinggi untuk mengurung pikiran yang gemar membaca.',
      note: 'Pengingat kecil mengapa ruang baca pribadi itu penting.',
      color: 'honey',
      createdAt: '2026-12-30T18:15:00Z',
      updatedAt: '2026-12-30T18:15:00Z',
    });
    await txDone(tx);
    savePrefs({ seeded: true }, { fromSync: true });
  }
  return getAllBooks();
}

export async function getAllBooks() {
  const db = await openDB();
  const tx = db.transaction('books', 'readonly');
  const books = await reqPromise(tx.objectStore('books').getAll());
  return books.sort((a, b) => {
    const tA = new Date(a.lastReadAt || a.addedAt || 0).getTime();
    const tB = new Date(b.lastReadAt || b.addedAt || 0).getTime();
    return tB - tA;
  });
}

export async function getBook(id) {
  const db = await openDB();
  const tx = db.transaction('books', 'readonly');
  return reqPromise(tx.objectStore('books').get(id));
}

export async function saveBook(book, binaryBlob = null, options = {}) {
  const db = await openDB();
  const record = {
    ...book,
    updatedAt: options.fromSync
      ? (book.updatedAt || book.lastReadAt || book.addedAt || new Date().toISOString())
      : new Date().toISOString(),
  };
  const stores = binaryBlob ? ['books', 'files'] : ['books'];
  const tx = db.transaction(stores, 'readwrite');
  tx.objectStore('books').put(record);
  if (binaryBlob) {
    tx.objectStore('files').put({ id: record.id, blob: binaryBlob, mimeType: binaryBlob.type || 'application/octet-stream' });
  }
  await txDone(tx);
  await clearSyncTombstone('books', record.id);
  return record;
}

export async function getBookFile(id) {
  const db = await openDB();
  const tx = db.transaction('files', 'readonly');
  return reqPromise(tx.objectStore('files').get(id));
}

export async function deleteBook(id, options = {}) {
  const db = await openDB();
  const tx = db.transaction(['books', 'files', 'highlights', 'bookmarks'], 'readwrite');
  tx.objectStore('books').delete(id);
  tx.objectStore('files').delete(id);

  const hlIdx = tx.objectStore('highlights').index('bookId');
  const hls = await reqPromise(hlIdx.getAllKeys(id));
  for (const key of hls) tx.objectStore('highlights').delete(key);

  const bmIdx = tx.objectStore('bookmarks').index('bookId');
  const bms = await reqPromise(bmIdx.getAllKeys(id));
  for (const key of bms) tx.objectStore('bookmarks').delete(key);

  await txDone(tx);

  const deletedAt = options.deletedAt || new Date().toISOString();
  await recordSyncTombstone('books', id, deletedAt);
  for (const hlId of hls) await recordSyncTombstone('highlights', hlId, deletedAt);
  for (const bmId of bms) await recordSyncTombstone('bookmarks', bmId, deletedAt);

  return { deletedAt, deletedHighlightIds: hls, deletedBookmarkIds: bms };
}

export async function getHighlights(bookId = null) {
  const db = await openDB();
  const tx = db.transaction('highlights', 'readonly');
  const store = tx.objectStore('highlights');
  const items = bookId
    ? await reqPromise(store.index('bookId').getAll(bookId))
    : await reqPromise(store.getAll());
  return items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function saveHighlight(highlight, options = {}) {
  const db = await openDB();
  const record = {
    ...highlight,
    updatedAt: options.fromSync
      ? (highlight.updatedAt || highlight.createdAt || new Date().toISOString())
      : new Date().toISOString(),
  };
  const tx = db.transaction('highlights', 'readwrite');
  tx.objectStore('highlights').put(record);
  await txDone(tx);
  await clearSyncTombstone('highlights', record.id);
  return record;
}

export async function deleteHighlight(id, options = {}) {
  const db = await openDB();
  const tx = db.transaction('highlights', 'readwrite');
  tx.objectStore('highlights').delete(id);
  await txDone(tx);
  const deletedAt = options.deletedAt || new Date().toISOString();
  await recordSyncTombstone('highlights', id, deletedAt);
  return deletedAt;
}

export async function getBookmarks(bookId = null) {
  const db = await openDB();
  const tx = db.transaction('bookmarks', 'readonly');
  const store = tx.objectStore('bookmarks');
  const items = bookId
    ? await reqPromise(store.index('bookId').getAll(bookId))
    : await reqPromise(store.getAll());
  return items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function saveBookmark(bookmark, options = {}) {
  const db = await openDB();
  const record = {
    ...bookmark,
    updatedAt: options.fromSync
      ? (bookmark.updatedAt || bookmark.createdAt || new Date().toISOString())
      : new Date().toISOString(),
  };
  const tx = db.transaction('bookmarks', 'readwrite');
  tx.objectStore('bookmarks').put(record);
  await txDone(tx);
  await clearSyncTombstone('bookmarks', record.id);
  return record;
}

export async function deleteBookmark(id, options = {}) {
  const db = await openDB();
  const tx = db.transaction('bookmarks', 'readwrite');
  tx.objectStore('bookmarks').delete(id);
  await txDone(tx);
  const deletedAt = options.deletedAt || new Date().toISOString();
  await recordSyncTombstone('bookmarks', id, deletedAt);
  return deletedAt;
}

export async function exportBackupJSON() {
  const [books, highlights, bookmarks] = await Promise.all([
    getAllBooks(),
    getHighlights(),
    getBookmarks(),
  ]);
  const prefs = loadPrefs();
  // Jangan sertakan kode sinkron rahasia & status perangkat lokal di file cadangan JSON biasa
  const safePrefs = {
    ...prefs,
    syncCode: '',
    syncEnabled: false,
    deviceId: '',
    gdriveConnected: false,
    gdriveEmail: '',
    gdriveFolderId: '',
    googleBooksApiKey: '',
    geminiApiKey: '',
  };
  return {
    app: 'Perpus Impi',
    version: 1,
    exportedAt: new Date().toISOString(),
    prefs: safePrefs,
    books,
    highlights,
    bookmarks,
  };
}

export async function importBackupJSON(payload) {
  if (!payload || payload.app !== 'Perpus Impi' || !Array.isArray(payload.books)) {
    throw new Error('File cadangan bukan format Perpus Impi yang valid.');
  }
  const now = new Date().toISOString();
  const db = await openDB();
  const tx = db.transaction(['books', 'highlights', 'bookmarks'], 'readwrite');
  for (const b of payload.books) tx.objectStore('books').put({ ...b, updatedAt: b.updatedAt || now });
  for (const h of payload.highlights || []) tx.objectStore('highlights').put({ ...h, updatedAt: h.updatedAt || now });
  for (const m of payload.bookmarks || []) tx.objectStore('bookmarks').put({ ...m, updatedAt: m.updatedAt || now });
  await txDone(tx);
  if (payload.prefs) {
    const current = loadPrefs();
    savePrefs({
      ...payload.prefs,
      seeded: true,
      syncEnabled: current.syncEnabled,
      syncCode: current.syncCode,
      deviceId: current.deviceId,
      lastSyncedAt: current.lastSyncedAt,
      gdriveConnected: current.gdriveConnected,
      gdriveEmail: current.gdriveEmail,
      gdriveFolderId: current.gdriveFolderId,
      googleBooksApiKey: current.googleBooksApiKey,
      geminiApiKey: current.geminiApiKey,
    });
  }
  return {
    booksCount: payload.books.length,
    highlightsCount: (payload.highlights || []).length,
    bookmarksCount: (payload.bookmarks || []).length,
  };
}
