// Uji otomatis untuk utilitas Kode Ruang, SHA-256, dan sanitasi payload Cloud Sync Perpus Impi
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  generateSyncCode,
  normalizeSyncCode,
  maskSyncCode,
  hashSyncCode,
  sanitizePrefsForCloud,
  sanitizeBookForCloud,
  sanitizeHighlightForCloud,
  sanitizeBookmarkForCloud,
} from '../src/lib/cloudSync.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// 1. Kode Ruang Pribadi (80-bit entropy, format konsisten & masking)
const code1 = generateSyncCode();
const code2 = generateSyncCode();
assert.match(code1, /^IMPI-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
assert.notEqual(code1, code2, 'Dua Kode Ruang acak harus berbeda');
assert.equal(normalizeSyncCode(`  ${code1.toLowerCase()}  `), code1);
assert.equal(normalizeSyncCode(code1.replace(/^IMPI-/, '').replace(/-/g, '')), code1);
assert.equal(normalizeSyncCode('1234'), '', 'Kode lemah < 12 karakter harus ditolak');
assert.ok(maskSyncCode(code1).includes('••••'), 'Masking harus menyembunyikan bagian tengah kode');

// 2. Hash SHA-256 deterministik 64-hex (sesuai pola firestore.rules ^[0-9a-f]{64}$)
const hashA = await hashSyncCode(code1);
const hashB = await hashSyncCode(code1.toLowerCase().replace(/-/g, ' '));
assert.match(hashA, /^[0-9a-f]{64}$/);
assert.equal(hashA, hashB, 'Hash dari kode ter-normalisasi harus deterministik');

// 3. Sanitasi Prefs tidak membocorkan googleBooksApiKey atau syncCode
const safePrefs = sanitizePrefsForCloud({
  theme: 'sepia',
  fontFamily: 'editorial',
  fontSize: 99,
  lineHeight: 1.9,
  readingWidth: 'narrow',
  pdfWarmFilter: false,
  googleBooksApiKey: 'SECRET-SHOULD-NEVER-SYNC',
  syncCode: code1,
  customLinks: [{ id: 'cl-1', name: 'Test', url: 'https://example.com', category: 'Pribadi' }],
});
assert.deepEqual(
  Object.keys(safePrefs).sort(),
  ['customLinks', 'fontFamily', 'fontSize', 'lineHeight', 'pdfWarmFilter', 'readingWidth', 'theme']
);
assert.equal(safePrefs.fontSize, 24, 'fontSize harus dibatasi maksimal 24');
assert.equal('googleBooksApiKey' in safePrefs, false);
assert.equal('syncCode' in safePrefs, false);

// 4. Sanitasi Book termasuk penjagaan batas 720 KB (chaptersOmitted)
const normalBook = sanitizeBookForCloud(
  {
    id: 'starter-panduan-impi',
    title: 'Selamat Datang di Perpus Impi',
    author: 'Catatan Ruang Baca Pribadi',
    format: 'book',
    shelf: 'reading',
    progress: { chapterIndex: 1, scrollRatio: 0.45, percent: 50 },
    chapters: [{ id: 'ch-1', title: 'Bab 1', html: '<p>Halo dunia</p>' }],
    addedAt: '2026-12-31T08:00:00Z',
    lastReadAt: null,
  },
  'dev-test123'
);
assert.equal(normalBook.deleted, false);
assert.equal(normalBook.chaptersOmitted, false);
assert.equal(normalBook.chapters.length, 1);
assert.equal(normalBook.lastReadAt, null);

const hugeBook = sanitizeBookForCloud(
  {
    id: 'local-huge-epub',
    title: 'Buku EPUB Raksasa',
    format: 'epub',
    shelf: 'reading',
    chapters: [{ id: 'ch-1', title: 'Bab Besar', html: `<p>${'A'.repeat(850_000)}</p>` }],
  },
  'dev-test123'
);
assert.equal(hugeBook.chapters.length, 0, 'Bab >720KB harus dikosongkan agar tidak gagal limit 1 MiB Firestore');
assert.equal(hugeBook.chaptersOmitted, true);

// 5. Sanitasi Highlight & Bookmark
const safeHl = sanitizeHighlightForCloud(
  { id: 'hl-1', bookId: 'starter-panduan-impi', quote: 'Kalimat hangat', color: 'invalid', chapterIndex: -2 },
  'dev-test123'
);
assert.equal(safeHl.color, 'honey');
assert.equal(safeHl.chapterIndex, 0);
assert.equal(safeHl.deleted, false);

const safeBm = sanitizeBookmarkForCloud(
  { id: 'bm-1', bookId: 'starter-panduan-impi', chapterIndex: 2, chapterTitle: 'Bab 3' },
  'dev-test123'
);
assert.equal(safeBm.chapterIndex, 2);
assert.equal(safeBm.deleted, false);

// 6. Verifikasi semua file precache di sw.js ada di disk
const swText = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');
const listMatch = swText.match(/APP_SHELL_FILES\s*=\s*\[([\s\S]*?)\];/);
assert.ok(listMatch, 'APP_SHELL_FILES harus ditemukan di sw.js');
const entries = [...listMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
assert.ok(entries.includes('./src/lib/cloudSync.js'), 'sw.js harus men-cache cloudSync.js');
for (const entry of entries) {
  if (entry === './') continue;
  const fullPath = path.join(rootDir, entry.replace(/^\.\//, ''));
  assert.ok(fs.existsSync(fullPath), `Aset sw.js tidak ditemukan: ${entry}`);
}

// 7. Verifikasi firestore.rules ada dan menggunakan rules_version = '2'
const rulesPath = path.join(rootDir, 'firestore.rules');
assert.ok(fs.existsSync(rulesPath), 'firestore.rules harus tersedia di root repo');
const rulesText = fs.readFileSync(rulesPath, 'utf8');
assert.ok(rulesText.includes("rules_version = '2';"));
assert.ok(rulesText.includes('allow list: if false;'));

console.log('✓ Semua uji otomatis cloudSync.js, precache sw.js, dan firestore.rules lulus!');
