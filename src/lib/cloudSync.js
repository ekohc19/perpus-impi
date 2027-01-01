// Mesin Sinkronisasi Real-Time Perpus Impi (HP <-> MacBook) via Firebase Firestore + Anonymous Auth
// Tanpa layar login: menggunakan Kode Ruang Pribadi (80-bit entropy) yang di-hash SHA-256 di sisi klien.
// Firebase Modular Web SDK dimuat secara dinamis (lazy ESM) hanya ketika sinkronisasi diaktifkan,
// sehingga mode offline lokal tetap 100% ringan tanpa ketergantungan jaringan.

import {
  SYNCABLE_PREF_KEYS,
  loadPrefs,
  savePrefs,
  getOrCreateDeviceId,
  getAllBooks,
  getBook,
  saveBook,
  deleteBook,
  getHighlights,
  saveHighlight,
  deleteHighlight,
  getBookmarks,
  saveBookmark,
  deleteBookmark,
  getSyncTombstones,
  recordSyncTombstone,
} from './db.js';

export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDqXVqW3zElxoVSCXrNoHrFOvhx18EEcGk',
  authDomain: 'perpus-impihc.firebaseapp.com',
  projectId: 'perpus-impihc',
  storageBucket: 'perpus-impihc.firebasestorage.app',
  messagingSenderId: '230204546715',
  appId: '1:230204546715:web:f997f7bfd9e173b1d5303e',
};

const FIREBASE_SDK_VERSION = '13.5.1';
const FIREBASE_CDN_BASE = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 karakter jelas tanpa 0/1/I/O
const MAX_CLOUD_BOOK_BYTES = 720_000; // batas aman di bawah limit 1 MiB Firestore

let sdkPromise = null;
let fbApp = null;
let fbAuth = null;
let fbDb = null;

let activeRoomKey = '';
let activeSyncCode = '';
let activeStatus = 'idle'; // 'idle' | 'connecting' | 'connected' | 'syncing' | 'offline' | 'error'
let activeError = '';
let unsubscribers = [];
let callbacks = {
  onStatusChange: () => {},
  onRemoteDataChanged: () => {},
};

const bookPushTimers = new Map();
let prefsPushTimer = null;

// ============================================================================
// Kode Ruang Pribadi & SHA-256 (Web Crypto + Fallback Pure-JS)
// ============================================================================
export function generateSyncCode() {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let raw = '';
  for (let i = 0; i < 16; i++) {
    raw += CODE_ALPHABET[bytes[i] & 31];
  }
  return `IMPI-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

export function normalizeSyncCode(input) {
  const cleaned = String(input || '')
    .trim()
    .toUpperCase()
    .replace(/^IMPI[-_\s]?/i, '')
    .replace(/[^A-Z0-9]/g, '');

  if (cleaned.length < 12 || cleaned.length > 32) {
    return '';
  }
  if (cleaned.length === 16) {
    return `IMPI-${cleaned.slice(0, 4)}-${cleaned.slice(4, 8)}-${cleaned.slice(8, 12)}-${cleaned.slice(12, 16)}`;
  }
  const chunks = cleaned.match(/.{1,4}/g) || [cleaned];
  return `IMPI-${chunks.join('-')}`;
}

export function maskSyncCode(code) {
  const norm = normalizeSyncCode(code);
  if (!norm) return '';
  const parts = norm.split('-');
  if (parts.length >= 5) {
    return `${parts[0]}-${parts[1]}-••••-••••-${parts[parts.length - 1]}`;
  }
  return `${norm.slice(0, 7)}••••${norm.slice(-4)}`;
}

export function buildPairingUrl(code) {
  const norm = normalizeSyncCode(code);
  if (!norm) return '';
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}?sync=${encodeURIComponent(norm)}`;
}

// Pure-JS SHA-256 fallback untuk konteks non-HTTPS lokal (mis. IP LAN saat uji coba)
function sha256FallbackHex(message) {
  const data = new TextEncoder().encode(message);
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];

  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[data.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const W = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) W[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }

  return H.map((v) => v.toString(16).padStart(8, '0')).join('');
}

export async function hashSyncCode(syncCode) {
  const norm = normalizeSyncCode(syncCode);
  if (!norm) throw new Error('Kode Ruang tidak valid. Gunakan minimal 12 karakter alfanumerik.');
  const payload = `perpus-impi:room:v1:${norm}`;
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return sha256FallbackHex(payload);
}

// ============================================================================
// Sanitasi & Validasi Payload Firestore (100% sesuai firestore.rules)
// ============================================================================
function clampStr(val, maxLen) {
  return String(val ?? '').slice(0, maxLen);
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function utf8ByteLength(obj) {
  try {
    return new TextEncoder().encode(JSON.stringify(obj)).length;
  } catch {
    return Infinity;
  }
}

export function sanitizePrefsForCloud(prefs) {
  const theme = ['paper', 'sepia', 'night'].includes(prefs?.theme) ? prefs.theme : 'paper';
  const fontFamily = ['serif', 'editorial', 'sans'].includes(prefs?.fontFamily) ? prefs.fontFamily : 'serif';
  const readingWidth = ['narrow', 'comfort', 'wide'].includes(prefs?.readingWidth) ? prefs.readingWidth : 'comfort';
  const customLinks = Array.isArray(prefs?.customLinks)
    ? prefs.customLinks.slice(0, 50).map((l) => ({
        id: clampStr(l?.id || `cl-${Date.now()}`, 64),
        name: clampStr(l?.name || 'Tautan', 120),
        url: clampStr(l?.url || '', 1000),
        category: clampStr(l?.category || 'Tautan Kustom', 80),
      }))
    : [];

  return {
    theme,
    fontFamily,
    fontSize: Math.round(clampNum(prefs?.fontSize, 14, 24, 18)),
    lineHeight: Number(clampNum(prefs?.lineHeight, 1.4, 2.2, 1.8).toFixed(2)),
    readingWidth,
    pdfWarmFilter: Boolean(prefs?.pdfWarmFilter ?? true),
    customLinks,
  };
}

export function sanitizeBookForCloud(book, deviceId) {
  const format = ['book', 'epub', 'pdf', 'external'].includes(book?.format) ? book.format : 'book';
  const shelf = ['reading', 'want', 'finished'].includes(book?.shelf) ? book.shelf : 'reading';
  const ownership = ['', 'purchased', 'borrowed', 'wishlist'].includes(book?.ownership || '')
    ? (book?.ownership || '')
    : '';

  const rawChapters =
    format === 'pdf' || format === 'external'
      ? []
      : (Array.isArray(book?.chapters) ? book.chapters : []).slice(0, 250).map((ch, i) => ({
          id: clampStr(ch?.id || `ch-${i + 1}`, 80),
          title: clampStr(ch?.title || `Bagian ${i + 1}`, 240),
          html: String(ch?.html || ''),
        }));

  const doc = {
    id: clampStr(book.id, 128),
    title: clampStr(book.title || 'Tanpa Judul', 300) || 'Tanpa Judul',
    author: clampStr(book.author || '', 200),
    language: clampStr(book.language || 'id', 24),
    format,
    sourceType: clampStr(book.sourceType || '', 64),
    sourceLabel: clampStr(book.sourceLabel || '', 120),
    serviceId: clampStr(book.serviceId || '', 64),
    ownership,
    priceNote: clampStr(book.priceNote || '', 120),
    externalUrl: clampStr(book.externalUrl || '', 1200),
    shelf,
    coverUrl: clampStr(book.coverUrl || '', 260000),
    description: clampStr(book.description || '', 2500),
    progress: {
      chapterIndex: Math.round(clampNum(book.progress?.chapterIndex, 0, 5000, 0)),
      scrollRatio: Number(clampNum(book.progress?.scrollRatio, 0, 1, 0).toFixed(4)),
      percent: Math.round(clampNum(book.progress?.percent, 0, 100, 0)),
    },
    chapters: rawChapters,
    chaptersOmitted: Boolean(book.chaptersOmitted && rawChapters.length === 0),
    addedAt: book.addedAt ? clampStr(book.addedAt, 40) : null,
    lastReadAt: book.lastReadAt ? clampStr(book.lastReadAt, 40) : null,
    updatedAt: clampStr(book.updatedAt || new Date().toISOString(), 40),
    updatedByDevice: clampStr(deviceId, 64),
    deleted: false,
  };

  if (book.driveFileId) {
    doc.driveFileId = clampStr(book.driveFileId, 128);
    if (book.driveFileName) {
      doc.driveFileName = clampStr(book.driveFileName, 300);
    }
  }

  // Jaga agar ukuran dokumen selalu aman di bawah limit 1 MiB Firestore
  if (utf8ByteLength(doc) > MAX_CLOUD_BOOK_BYTES && doc.coverUrl.startsWith('data:')) {
    doc.coverUrl = '';
  }
  if (utf8ByteLength(doc) > MAX_CLOUD_BOOK_BYTES && doc.chapters.length > 0) {
    doc.chapters = [];
    doc.chaptersOmitted = true;
  }

  return doc;
}

export function sanitizeHighlightForCloud(hl, deviceId) {
  const color = ['honey', 'terracotta', 'sage'].includes(hl?.color) ? hl.color : 'honey';
  const quote = clampStr(hl?.quote || '', 4000).trim() || '—';
  return {
    id: clampStr(hl.id, 128),
    bookId: clampStr(hl.bookId || '', 128),
    bookTitle: clampStr(hl.bookTitle || '', 300),
    bookAuthor: clampStr(hl.bookAuthor || '', 200),
    chapterIndex: Math.round(clampNum(hl.chapterIndex, 0, 5000, 0)),
    chapterTitle: clampStr(hl.chapterTitle || '', 300),
    quote,
    note: clampStr(hl.note || '', 4000),
    color,
    createdAt: hl.createdAt ? clampStr(hl.createdAt, 40) : null,
    updatedAt: clampStr(hl.updatedAt || hl.createdAt || new Date().toISOString(), 40),
    updatedByDevice: clampStr(deviceId, 64),
    deleted: false,
  };
}

export function sanitizeBookmarkForCloud(bm, deviceId) {
  return {
    id: clampStr(bm.id, 128),
    bookId: clampStr(bm.bookId || 'unknown', 128) || 'unknown',
    bookTitle: clampStr(bm.bookTitle || '', 300),
    chapterIndex: Math.round(clampNum(bm.chapterIndex, 0, 5000, 0)),
    chapterTitle: clampStr(bm.chapterTitle || '', 300),
    createdAt: bm.createdAt ? clampStr(bm.createdAt, 40) : null,
    updatedAt: clampStr(bm.updatedAt || bm.createdAt || new Date().toISOString(), 40),
    updatedByDevice: clampStr(deviceId, 64),
    deleted: false,
  };
}

function makeTombstoneDoc(id, deletedAt, deviceId) {
  return {
    id: clampStr(id, 128),
    deleted: true,
    updatedAt: clampStr(deletedAt || new Date().toISOString(), 40),
    updatedByDevice: clampStr(deviceId, 64),
  };
}

// ============================================================================
// Lazy Loader Firebase Modular SDK
// ============================================================================
async function loadFirebaseSdk() {
  if (!sdkPromise) {
    sdkPromise = Promise.all([
      import(`${FIREBASE_CDN_BASE}/firebase-app.js`),
      import(`${FIREBASE_CDN_BASE}/firebase-auth.js`),
      import(`${FIREBASE_CDN_BASE}/firebase-firestore.js`),
    ])
      .then(([appMod, authMod, fsMod]) => ({ appMod, authMod, fsMod }))
      .catch((err) => {
        sdkPromise = null;
        throw err;
      });
  }
  return sdkPromise;
}

async function ensureFirebaseReady() {
  const sdk = await loadFirebaseSdk();
  const { appMod, authMod, fsMod } = sdk;

  if (!fbApp) {
    const existing = appMod.getApps();
    fbApp = existing.length > 0 ? appMod.getApp() : appMod.initializeApp(FIREBASE_CONFIG);
  }
  if (!fbAuth) {
    fbAuth = authMod.getAuth(fbApp);
  }
  if (!fbDb) {
    fbDb = fsMod.getFirestore(fbApp);
  }
  if (!fbAuth.currentUser) {
    await authMod.signInAnonymously(fbAuth);
  }
  return { sdk, app: fbApp, auth: fbAuth, db: fbDb };
}

function isOfflineLikeError(err) {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    (typeof navigator !== 'undefined' && !navigator.onLine) ||
    code.includes('unavailable') ||
    code.includes('network-request-failed') ||
    msg.includes('failed to fetch') ||
    msg.includes('dynamically imported module') ||
    msg.includes('networkerror')
  );
}

function statusForError(err) {
  return isOfflineLikeError(err) ? 'offline' : 'error';
}

function formatSyncError(err) {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '');
  if (isOfflineLikeError(err)) {
    return 'Sedang offline atau koneksi terbatas — data tetap aman lokal dan akan tersinkron saat online.';
  }
  if (code.includes('permission-denied')) {
    return 'Izin Firestore ditolak. Pastikan isi file firestore.rules sudah ditempel & di-Publish di Firebase Console.';
  }
  if (code.includes('operation-not-allowed') || code.includes('admin-restricted-operation')) {
    return 'Anonymous Auth belum aktif di Firebase Console (Security → Authentication → Sign-in method → Anonymous).';
  }
  if (code.includes('unauthorized-domain')) {
    return `Domain ${window.location.hostname} belum masuk daftar Authorized domains di Firebase Authentication.`;
  }
  return msg || 'Gagal menghubungkan ke Firebase Firestore.';
}

function setStatus(status, error = '') {
  activeStatus = status;
  activeError = error;
  if (status === 'connected') {
    const now = new Date().toISOString();
    savePrefs({ lastSyncedAt: now }, { fromSync: true });
  }
  callbacks.onStatusChange(getSyncState());
}

export function getSyncState() {
  const prefs = loadPrefs();
  return {
    enabled: Boolean(prefs.syncEnabled && prefs.syncCode),
    syncCode: activeSyncCode || prefs.syncCode || '',
    status: activeStatus,
    error: activeError,
    lastSyncedAt: prefs.lastSyncedAt || '',
    deviceId: prefs.deviceId || '',
  };
}

export function setSyncCallbacks(nextCallbacks = {}) {
  callbacks = { ...callbacks, ...nextCallbacks };
}

// ============================================================================
// Rekonsiliasi & Listener Real-Time
// ============================================================================
async function applyRemoteBookDoc(remoteData, deviceId, tombstones) {
  if (!remoteData || !remoteData.id) return false;
  const id = remoteData.id;
  const remoteUpdated = remoteData.updatedAt || '';
  const localBook = await getBook(id);
  const localUpdated = localBook?.updatedAt || localBook?.lastReadAt || localBook?.addedAt || '';
  const localTombstone = tombstones.books?.[id] || '';

  if (remoteData.deleted === true) {
    if (localBook && remoteUpdated >= localUpdated) {
      await deleteBook(id, { deletedAt: remoteUpdated });
      return true;
    }
    if (remoteUpdated > localTombstone) {
      await recordSyncTombstone('books', id, remoteUpdated);
    }
    return false;
  }

  if (localTombstone && localTombstone > remoteUpdated) {
    return false;
  }
  if (localBook && localUpdated >= remoteUpdated) {
    return false;
  }

  // Pertahankan naskah/sampul lokal jika cloud hanya membawa metadata (EPUB >700 KB atau PDF)
  const mergedChapters =
    remoteData.chaptersOmitted && Array.isArray(localBook?.chapters) && localBook.chapters.length > 0
      ? localBook.chapters
      : Array.isArray(remoteData.chapters)
        ? remoteData.chapters
        : [];
  const mergedCover = remoteData.coverUrl || localBook?.coverUrl || '';

  const nextBook = {
    id,
    title: remoteData.title || localBook?.title || 'Tanpa Judul',
    author: remoteData.author ?? localBook?.author ?? '',
    language: remoteData.language || localBook?.language || 'id',
    format: remoteData.format || localBook?.format || 'book',
    sourceType: remoteData.sourceType ?? localBook?.sourceType ?? '',
    sourceLabel: remoteData.sourceLabel ?? localBook?.sourceLabel ?? '',
    serviceId: remoteData.serviceId ?? localBook?.serviceId ?? '',
    ownership: remoteData.ownership ?? localBook?.ownership ?? '',
    priceNote: remoteData.priceNote ?? localBook?.priceNote ?? '',
    externalUrl: remoteData.externalUrl ?? localBook?.externalUrl ?? '',
    shelf: remoteData.shelf || localBook?.shelf || 'reading',
    coverUrl: mergedCover,
    description: remoteData.description ?? localBook?.description ?? '',
    progress: remoteData.progress || localBook?.progress || { chapterIndex: 0, scrollRatio: 0, percent: 0 },
    chapters: mergedChapters,
    chaptersOmitted: Boolean(remoteData.chaptersOmitted && mergedChapters.length === 0),
    driveFileId: remoteData.driveFileId ?? localBook?.driveFileId ?? '',
    driveFileName: remoteData.driveFileName ?? localBook?.driveFileName ?? '',
    addedAt: remoteData.addedAt ?? localBook?.addedAt ?? remoteUpdated,
    lastReadAt: remoteData.lastReadAt ?? localBook?.lastReadAt ?? null,
    updatedAt: remoteUpdated || new Date().toISOString(),
  };

  await saveBook(nextBook, null, { fromSync: true });
  return true;
}

async function applyRemoteHighlightDoc(remoteData, tombstones) {
  if (!remoteData || !remoteData.id) return false;
  const id = remoteData.id;
  const remoteUpdated = remoteData.updatedAt || '';
  const all = await getHighlights();
  const localItem = all.find((h) => h.id === id);
  const localUpdated = localItem?.updatedAt || localItem?.createdAt || '';
  const localTombstone = tombstones.highlights?.[id] || '';

  if (remoteData.deleted === true) {
    if (localItem && remoteUpdated >= localUpdated) {
      await deleteHighlight(id, { deletedAt: remoteUpdated });
      return true;
    }
    if (remoteUpdated > localTombstone) {
      await recordSyncTombstone('highlights', id, remoteUpdated);
    }
    return false;
  }

  if (localTombstone && localTombstone > remoteUpdated) return false;
  if (localItem && localUpdated >= remoteUpdated) return false;

  await saveHighlight(
    {
      id,
      bookId: remoteData.bookId || '',
      bookTitle: remoteData.bookTitle || 'Catatan Lepas',
      bookAuthor: remoteData.bookAuthor || '',
      chapterIndex: Number(remoteData.chapterIndex || 0),
      chapterTitle: remoteData.chapterTitle || '',
      quote: remoteData.quote || '',
      note: remoteData.note || '',
      color: remoteData.color || 'honey',
      createdAt: remoteData.createdAt || remoteUpdated || new Date().toISOString(),
      updatedAt: remoteUpdated || new Date().toISOString(),
    },
    { fromSync: true }
  );
  return true;
}

async function applyRemoteBookmarkDoc(remoteData, tombstones) {
  if (!remoteData || !remoteData.id) return false;
  const id = remoteData.id;
  const remoteUpdated = remoteData.updatedAt || '';
  const all = await getBookmarks();
  const localItem = all.find((b) => b.id === id);
  const localUpdated = localItem?.updatedAt || localItem?.createdAt || '';
  const localTombstone = tombstones.bookmarks?.[id] || '';

  if (remoteData.deleted === true) {
    if (localItem && remoteUpdated >= localUpdated) {
      await deleteBookmark(id, { deletedAt: remoteUpdated });
      return true;
    }
    if (remoteUpdated > localTombstone) {
      await recordSyncTombstone('bookmarks', id, remoteUpdated);
    }
    return false;
  }

  if (localTombstone && localTombstone > remoteUpdated) return false;
  if (localItem && localUpdated >= remoteUpdated) return false;

  await saveBookmark(
    {
      id,
      bookId: remoteData.bookId || '',
      bookTitle: remoteData.bookTitle || '',
      chapterIndex: Number(remoteData.chapterIndex || 0),
      chapterTitle: remoteData.chapterTitle || '',
      createdAt: remoteData.createdAt || remoteUpdated || new Date().toISOString(),
      updatedAt: remoteUpdated || new Date().toISOString(),
    },
    { fromSync: true }
  );
  return true;
}

function applyRemotePrefsDoc(remoteData, deviceId) {
  if (!remoteData || !remoteData.prefs) return false;
  if (remoteData.updatedByDevice === deviceId) return false;
  const localPrefs = loadPrefs();
  const remoteUpdated = remoteData.updatedAt || '';
  const localUpdated = localPrefs.prefsUpdatedAt || '';
  if (localUpdated && localUpdated >= remoteUpdated) return false;

  const clean = sanitizePrefsForCloud(remoteData.prefs);
  savePrefs({ ...clean, prefsUpdatedAt: remoteUpdated }, { fromSync: true });
  return true;
}

function clearListeners() {
  for (const unsub of unsubscribers) {
    try { unsub(); } catch {}
  }
  unsubscribers = [];
  for (const timer of bookPushTimers.values()) clearTimeout(timer);
  bookPushTimers.clear();
  if (prefsPushTimer) {
    clearTimeout(prefsPushTimer);
    prefsPushTimer = null;
  }
}

async function reconcileAll(sdk, db, roomKey, deviceId) {
  const { doc, collection, getDoc, getDocs, setDoc } = sdk.fsMod;
  const roomRef = doc(db, 'rooms', roomKey);
  const booksCol = collection(db, 'rooms', roomKey, 'books');
  const highlightsCol = collection(db, 'rooms', roomKey, 'highlights');
  const bookmarksCol = collection(db, 'rooms', roomKey, 'bookmarks');

  const [roomSnap, booksSnap, hlsSnap, bmsSnap, localBooks, localHls, localBms, tombstones] = await Promise.all([
    getDoc(roomRef),
    getDocs(booksCol),
    getDocs(highlightsCol),
    getDocs(bookmarksCol),
    getAllBooks(),
    getHighlights(),
    getBookmarks(),
    getSyncTombstones(),
  ]);

  let booksChanged = false;
  let highlightsChanged = false;
  let bookmarksChanged = false;
  let prefsChanged = false;

  // 1. Rekonsiliasi preferensi ruang baca
  const localPrefs = loadPrefs();
  if (roomSnap.exists()) {
    const rData = roomSnap.data();
    const rUpdated = rData.updatedAt || '';
    const lUpdated = localPrefs.prefsUpdatedAt || '';
    if (rUpdated > lUpdated) {
      if (applyRemotePrefsDoc(rData, deviceId)) prefsChanged = true;
    } else if (lUpdated > rUpdated) {
      await setDoc(roomRef, {
        version: 1,
        updatedAt: lUpdated,
        updatedByDevice: deviceId,
        prefs: sanitizePrefsForCloud(localPrefs),
      });
    }
  } else {
    const now = localPrefs.prefsUpdatedAt || new Date().toISOString();
    await setDoc(roomRef, {
      version: 1,
      updatedAt: now,
      updatedByDevice: deviceId,
      prefs: sanitizePrefsForCloud(localPrefs),
    });
  }

  // 2. Rekonsiliasi Buku
  const remoteBooksMap = new Map();
  booksSnap.forEach((d) => remoteBooksMap.set(d.id, d.data()));
  for (const [, rBook] of remoteBooksMap) {
    if (await applyRemoteBookDoc(rBook, deviceId, tombstones)) booksChanged = true;
  }
  for (const lBook of localBooks) {
    const rBook = remoteBooksMap.get(lBook.id);
    const lUpdated = lBook.updatedAt || lBook.lastReadAt || lBook.addedAt || new Date().toISOString();
    const rUpdated = rBook?.updatedAt || '';
    if (!rBook || lUpdated > rUpdated) {
      await setDoc(doc(db, 'rooms', roomKey, 'books', lBook.id), sanitizeBookForCloud({ ...lBook, updatedAt: lUpdated }, deviceId));
    }
  }
  for (const [id, deletedAt] of Object.entries(tombstones.books || {})) {
    const rBook = remoteBooksMap.get(id);
    if (rBook && !rBook.deleted && deletedAt > (rBook.updatedAt || '')) {
      await setDoc(doc(db, 'rooms', roomKey, 'books', id), makeTombstoneDoc(id, deletedAt, deviceId));
    }
  }

  // 3. Rekonsiliasi Sorotan & Catatan
  const remoteHlsMap = new Map();
  hlsSnap.forEach((d) => remoteHlsMap.set(d.id, d.data()));
  for (const [, rHl] of remoteHlsMap) {
    if (await applyRemoteHighlightDoc(rHl, tombstones)) highlightsChanged = true;
  }
  for (const lHl of localHls) {
    const rHl = remoteHlsMap.get(lHl.id);
    const lUpdated = lHl.updatedAt || lHl.createdAt || new Date().toISOString();
    const rUpdated = rHl?.updatedAt || '';
    if (!rHl || lUpdated > rUpdated) {
      await setDoc(doc(db, 'rooms', roomKey, 'highlights', lHl.id), sanitizeHighlightForCloud({ ...lHl, updatedAt: lUpdated }, deviceId));
    }
  }
  for (const [id, deletedAt] of Object.entries(tombstones.highlights || {})) {
    const rHl = remoteHlsMap.get(id);
    if (rHl && !rHl.deleted && deletedAt > (rHl.updatedAt || '')) {
      await setDoc(doc(db, 'rooms', roomKey, 'highlights', id), makeTombstoneDoc(id, deletedAt, deviceId));
    }
  }

  // 4. Rekonsiliasi Penanda Halaman (Bookmarks)
  const remoteBmsMap = new Map();
  bmsSnap.forEach((d) => remoteBmsMap.set(d.id, d.data()));
  for (const [, rBm] of remoteBmsMap) {
    if (await applyRemoteBookmarkDoc(rBm, tombstones)) bookmarksChanged = true;
  }
  for (const lBm of localBms) {
    const rBm = remoteBmsMap.get(lBm.id);
    const lUpdated = lBm.updatedAt || lBm.createdAt || new Date().toISOString();
    const rUpdated = rBm?.updatedAt || '';
    if (!rBm || lUpdated > rUpdated) {
      await setDoc(doc(db, 'rooms', roomKey, 'bookmarks', lBm.id), sanitizeBookmarkForCloud({ ...lBm, updatedAt: lUpdated }, deviceId));
    }
  }
  for (const [id, deletedAt] of Object.entries(tombstones.bookmarks || {})) {
    const rBm = remoteBmsMap.get(id);
    if (rBm && !rBm.deleted && deletedAt > (rBm.updatedAt || '')) {
      await setDoc(doc(db, 'rooms', roomKey, 'bookmarks', id), makeTombstoneDoc(id, deletedAt, deviceId));
    }
  }

  if (booksChanged || highlightsChanged || bookmarksChanged || prefsChanged) {
    callbacks.onRemoteDataChanged({ booksChanged, highlightsChanged, bookmarksChanged, prefsChanged });
  }
}

function attachRealtimeListeners(sdk, db, roomKey, deviceId) {
  const { doc, collection, onSnapshot } = sdk.fsMod;
  const roomRef = doc(db, 'rooms', roomKey);
  const booksCol = collection(db, 'rooms', roomKey, 'books');
  const highlightsCol = collection(db, 'rooms', roomKey, 'highlights');
  const bookmarksCol = collection(db, 'rooms', roomKey, 'bookmarks');

  const onListenerError = (err) => {
    setStatus(statusForError(err), formatSyncError(err));
  };

  unsubscribers.push(
    onSnapshot(
      roomRef,
      (snap) => {
        if (!snap.exists() || snap.metadata.hasPendingWrites) return;
        const changed = applyRemotePrefsDoc(snap.data(), deviceId);
        if (changed) {
          savePrefs({ lastSyncedAt: new Date().toISOString() }, { fromSync: true });
          callbacks.onRemoteDataChanged({ booksChanged: false, highlightsChanged: false, bookmarksChanged: false, prefsChanged: true });
        }
      },
      onListenerError
    )
  );

  unsubscribers.push(
    onSnapshot(
      booksCol,
      async (snap) => {
        const tombstones = await getSyncTombstones();
        let changed = false;
        for (const ch of snap.docChanges()) {
          if (ch.type === 'removed') continue;
          const data = ch.doc.data();
          if (ch.doc.metadata.hasPendingWrites && data.updatedByDevice === deviceId) continue;
          if (await applyRemoteBookDoc(data, deviceId, tombstones)) changed = true;
        }
        if (changed) {
          setStatus('connected');
          callbacks.onRemoteDataChanged({ booksChanged: true, highlightsChanged: false, bookmarksChanged: false, prefsChanged: false });
        }
      },
      onListenerError
    )
  );

  unsubscribers.push(
    onSnapshot(
      highlightsCol,
      async (snap) => {
        const tombstones = await getSyncTombstones();
        let changed = false;
        for (const ch of snap.docChanges()) {
          if (ch.type === 'removed') continue;
          const data = ch.doc.data();
          if (ch.doc.metadata.hasPendingWrites && data.updatedByDevice === deviceId) continue;
          if (await applyRemoteHighlightDoc(data, tombstones)) changed = true;
        }
        if (changed) {
          setStatus('connected');
          callbacks.onRemoteDataChanged({ booksChanged: false, highlightsChanged: true, bookmarksChanged: false, prefsChanged: false });
        }
      },
      onListenerError
    )
  );

  unsubscribers.push(
    onSnapshot(
      bookmarksCol,
      async (snap) => {
        const tombstones = await getSyncTombstones();
        let changed = false;
        for (const ch of snap.docChanges()) {
          if (ch.type === 'removed') continue;
          const data = ch.doc.data();
          if (ch.doc.metadata.hasPendingWrites && data.updatedByDevice === deviceId) continue;
          if (await applyRemoteBookmarkDoc(data, tombstones)) changed = true;
        }
        if (changed) {
          setStatus('connected');
          callbacks.onRemoteDataChanged({ booksChanged: false, highlightsChanged: false, bookmarksChanged: true, prefsChanged: false });
        }
      },
      onListenerError
    )
  );
}

// ============================================================================
// Public Sync API
// ============================================================================
export async function connectSync(rawSyncCode) {
  const normCode = normalizeSyncCode(rawSyncCode);
  if (!normCode) {
    throw new Error('Kode Ruang tidak valid. Gunakan format IMPI-XXXX-XXXX-XXXX-XXXX.');
  }

  clearListeners();
  activeSyncCode = normCode;
  const deviceId = getOrCreateDeviceId();
  savePrefs({ syncEnabled: true, syncCode: normCode }, { fromSync: true });
  setStatus('connecting', '');

  try {
    activeRoomKey = await hashSyncCode(normCode);
    const { sdk, db } = await ensureFirebaseReady();
    setStatus('syncing', '');
    await reconcileAll(sdk, db, activeRoomKey, deviceId);
    attachRealtimeListeners(sdk, db, activeRoomKey, deviceId);
    setStatus('connected', '');
    return { ok: true, syncCode: normCode };
  } catch (err) {
    const friendly = formatSyncError(err);
    setStatus(statusForError(err), friendly);
    throw new Error(friendly);
  }
}

export async function syncNow() {
  const prefs = loadPrefs();
  const code = activeSyncCode || prefs.syncCode;
  if (!prefs.syncEnabled || !code) return false;
  if (!activeRoomKey || unsubscribers.length === 0) {
    await connectSync(code);
    return true;
  }
  const deviceId = getOrCreateDeviceId();
  setStatus('syncing', '');
  try {
    const { sdk, db } = await ensureFirebaseReady();
    await reconcileAll(sdk, db, activeRoomKey, deviceId);
    setStatus('connected', '');
    return true;
  } catch (err) {
    const friendly = formatSyncError(err);
    setStatus(statusForError(err), friendly);
    throw new Error(friendly);
  }
}

export function disconnectSync() {
  clearListeners();
  activeRoomKey = '';
  activeSyncCode = '';
  savePrefs({ syncEnabled: false, syncCode: '' }, { fromSync: true });
  setStatus('idle', '');
}

function isReadyToPush() {
  const prefs = loadPrefs();
  return Boolean(prefs.syncEnabled && activeRoomKey && fbDb && sdkPromise);
}

export async function pushBook(book) {
  if (!isReadyToPush() || !book?.id) return;
  try {
    const { sdk, db } = await ensureFirebaseReady();
    const { doc, setDoc } = sdk.fsMod;
    const deviceId = getOrCreateDeviceId();
    await setDoc(doc(db, 'rooms', activeRoomKey, 'books', book.id), sanitizeBookForCloud(book, deviceId));
    setStatus('connected', '');
  } catch (err) {
    setStatus(statusForError(err), formatSyncError(err));
  }
}

export function schedulePushBook(book, delayMs = 700) {
  if (!isReadyToPush() || !book?.id) return;
  const existing = bookPushTimers.get(book.id);
  if (existing) clearTimeout(existing);
  const snapshot = structuredClone(book);
  const timer = setTimeout(() => {
    bookPushTimers.delete(snapshot.id);
    pushBook(snapshot);
  }, delayMs);
  bookPushTimers.set(book.id, timer);
}

export async function pushBookDeleted(bookId, deleteResult = null) {
  if (!isReadyToPush() || !bookId) return;
  try {
    const { sdk, db } = await ensureFirebaseReady();
    const { doc, setDoc } = sdk.fsMod;
    const deviceId = getOrCreateDeviceId();
    const deletedAt = deleteResult?.deletedAt || new Date().toISOString();
    await setDoc(doc(db, 'rooms', activeRoomKey, 'books', bookId), makeTombstoneDoc(bookId, deletedAt, deviceId));
    for (const hlId of deleteResult?.deletedHighlightIds || []) {
      await setDoc(doc(db, 'rooms', activeRoomKey, 'highlights', hlId), makeTombstoneDoc(hlId, deletedAt, deviceId));
    }
    for (const bmId of deleteResult?.deletedBookmarkIds || []) {
      await setDoc(doc(db, 'rooms', activeRoomKey, 'bookmarks', bmId), makeTombstoneDoc(bmId, deletedAt, deviceId));
    }
    setStatus('connected', '');
  } catch (err) {
    setStatus(statusForError(err), formatSyncError(err));
  }
}

export async function pushHighlight(hl) {
  if (!isReadyToPush() || !hl?.id) return;
  try {
    const { sdk, db } = await ensureFirebaseReady();
    const { doc, setDoc } = sdk.fsMod;
    const deviceId = getOrCreateDeviceId();
    await setDoc(doc(db, 'rooms', activeRoomKey, 'highlights', hl.id), sanitizeHighlightForCloud(hl, deviceId));
    setStatus('connected', '');
  } catch (err) {
    setStatus(statusForError(err), formatSyncError(err));
  }
}

export async function pushHighlightDeleted(hlId, deletedAt = new Date().toISOString()) {
  if (!isReadyToPush() || !hlId) return;
  try {
    const { sdk, db } = await ensureFirebaseReady();
    const { doc, setDoc } = sdk.fsMod;
    const deviceId = getOrCreateDeviceId();
    await setDoc(doc(db, 'rooms', activeRoomKey, 'highlights', hlId), makeTombstoneDoc(hlId, deletedAt, deviceId));
    setStatus('connected', '');
  } catch (err) {
    setStatus(statusForError(err), formatSyncError(err));
  }
}

export async function pushBookmark(bm) {
  if (!isReadyToPush() || !bm?.id) return;
  try {
    const { sdk, db } = await ensureFirebaseReady();
    const { doc, setDoc } = sdk.fsMod;
    const deviceId = getOrCreateDeviceId();
    await setDoc(doc(db, 'rooms', activeRoomKey, 'bookmarks', bm.id), sanitizeBookmarkForCloud(bm, deviceId));
    setStatus('connected', '');
  } catch (err) {
    setStatus(statusForError(err), formatSyncError(err));
  }
}

export async function pushBookmarkDeleted(bmId, deletedAt = new Date().toISOString()) {
  if (!isReadyToPush() || !bmId) return;
  try {
    const { sdk, db } = await ensureFirebaseReady();
    const { doc, setDoc } = sdk.fsMod;
    const deviceId = getOrCreateDeviceId();
    await setDoc(doc(db, 'rooms', activeRoomKey, 'bookmarks', bmId), makeTombstoneDoc(bmId, deletedAt, deviceId));
    setStatus('connected', '');
  } catch (err) {
    setStatus(statusForError(err), formatSyncError(err));
  }
}

export function schedulePushPrefs(partialKeys = []) {
  if (!isReadyToPush()) return;
  if (partialKeys.length > 0 && !partialKeys.some((k) => SYNCABLE_PREF_KEYS.includes(k))) return;
  if (prefsPushTimer) clearTimeout(prefsPushTimer);
  prefsPushTimer = setTimeout(async () => {
    prefsPushTimer = null;
    if (!isReadyToPush()) return;
    try {
      const { sdk, db } = await ensureFirebaseReady();
      const { doc, setDoc } = sdk.fsMod;
      const deviceId = getOrCreateDeviceId();
      const prefs = loadPrefs();
      await setDoc(doc(db, 'rooms', activeRoomKey), {
        version: 1,
        updatedAt: prefs.prefsUpdatedAt || new Date().toISOString(),
        updatedByDevice: deviceId,
        prefs: sanitizePrefsForCloud(prefs),
      });
      setStatus('connected', '');
    } catch (err) {
      setStatus(statusForError(err), formatSyncError(err));
    }
  }, 450);
}

// Otomatis sambung ulang ketika koneksi internet kembali pulih
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    const prefs = loadPrefs();
    if (prefs.syncEnabled && prefs.syncCode && (activeStatus === 'offline' || activeStatus === 'error')) {
      syncNow().catch(() => {});
    }
  });
  window.addEventListener('offline', () => {
    const prefs = loadPrefs();
    if (prefs.syncEnabled && prefs.syncCode) {
      setStatus('offline', 'Sedang offline — perubahan tersimpan lokal dan akan otomatis tersinkron saat kembali online.');
    }
  });
}
