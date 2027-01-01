// Pengendali utama aplikasi Perpus Impi — Ruang Baca Digital Pribadi Tanpa Login
// Termasuk Smart Store Launcher (deteksi kembali dari toko) & Pindai Folder Otomatis (Watch Folder).

import {
  initLibrary,
  getAllBooks,
  getBookFile,
  saveBook,
  deleteBook,
  getHighlights,
  saveHighlight,
  deleteHighlight,
  loadPrefs,
  savePrefs,
  exportBackupJSON,
  importBackupJSON,
} from './lib/db.js';
import {
  generateSyncCode,
  normalizeSyncCode,
  maskSyncCode,
  buildPairingUrl,
  getSyncState,
  setSyncCallbacks,
  connectSync,
  syncNow,
  disconnectSync,
  pushBook,
  schedulePushBook,
  pushBookDeleted,
  pushHighlight,
  pushHighlightDeleted,
  pushBookmark,
  pushBookmarkDeleted,
  schedulePushPrefs,
} from './lib/cloudSync.js';
import {
  getDriveState,
  disconnectGoogleDrive,
  downloadDriveBookFile,
  uploadBookFileToDrive,
} from './lib/gdriveClient.js';
import { importLocalFile } from './lib/fileImporter.js';
import {
  getSavedFolderHandle,
  connectWatchFolder,
  disconnectWatchFolder,
  collectNewFilesFromHandle,
  filterNewFilesFromList,
  fileSignature,
} from './lib/folderWatcher.js';
import { fetchWikisourceFullBook, importGutenbergBook } from './lib/catalogApi.js';
import { clearTranslationCache, getTranslatorCapabilities } from './lib/translator.js';
import {
  PAID_SERVICES,
  DRM_FREE_SERVICES,
  ALL_STORE_SERVICES,
  DRM_FREE_QUICK_PRESETS,
  getServiceById,
} from './data/providers.js';
import { ICONS, escapeHtml } from './ui/icons.js';
import { openGoogleDriveModal } from './ui/gdriveModal.js';
import { renderLibraryView } from './ui/libraryView.js';
import { renderExploreView } from './ui/exploreView.js';
import { renderHubView } from './ui/hubView.js';
import { renderJournalView } from './ui/journalView.js';
import { ReaderController } from './ui/readerView.js';

const state = {
  view: 'library', // 'library' | 'explore' | 'hub' | 'journal'
  prefs: loadPrefs(),
  books: [],
  highlights: [],
  libraryFilter: 'all',
  libraryQuery: '',
  launcherQuery: '',
  exploreSource: 'all',
  exploreQuery: '',
  exploreResults: [],
  exploreLoading: false,
  exploreError: '',
  hubQuery: '',
  journalQuery: '',
  pendingStoreVisit: null, // { serviceId, serviceName, serviceShortName, queryTitle, targetUrl, launchedAt, notifiedReturn }
  watchFolderHandle: null,
  watchFolderConnected: false,
  isScanningFolder: false,
  syncUiRevealed: false,
};

const mainEl = document.getElementById('main-content');
const readerOverlayEl = document.getElementById('reader-overlay');
const modalRootEl = document.getElementById('modal-root');
const dropCurtainEl = document.getElementById('drop-curtain');
const bookFileInput = document.getElementById('hidden-book-input');
const folderFileInput = document.getElementById('hidden-folder-input');
const backupFileInput = document.getElementById('hidden-backup-input');
const toastRootEl = document.getElementById('toast-root');

function showToast(message) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  toastRootEl.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 220ms ease';
    setTimeout(() => el.remove(), 240);
  }, 3200);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'night' ? '#1E1A17' : theme === 'sepia' ? '#F2E7D0' : '#FAF6EE');
  }
  document.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.setTheme === theme);
  });
}

function updatePrefs(partial) {
  state.prefs = savePrefs(partial);
  if (partial.theme) applyTheme(partial.theme);
  schedulePushPrefs(Object.keys(partial || {}));
}

const reader = new ReaderController(readerOverlayEl, {
  getPrefs: () => state.prefs,
  updatePrefs,
  onBookUpdated: (updated, opts = {}) => {
    const idx = state.books.findIndex((b) => b.id === updated.id);
    if (idx !== -1) state.books[idx] = updated;
    else state.books.unshift(updated);
    if (opts.debounced) schedulePushBook(updated);
    else pushBook(updated);
  },
  onHighlightSaved: (hl) => {
    pushHighlight(hl);
  },
  onHighlightDeleted: (id, deletedAt) => {
    pushHighlightDeleted(id, deletedAt);
  },
  onBookmarkSaved: (bm) => {
    pushBookmark(bm);
  },
  onBookmarkDeleted: (id, deletedAt) => {
    pushBookmarkDeleted(id, deletedAt);
  },
  onDownloadFromDrive: (book) => downloadSyncedBookFromDrive(book),
  onClose: async () => {
    await refreshData();
    renderCurrentView();
  },
  showToast,
});

async function refreshData() {
  const [books, highlights] = await Promise.all([getAllBooks(), getHighlights()]);
  state.books = books;
  state.highlights = highlights;
}

function setActiveNav(view) {
  state.view = view;
  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.nav === view);
  });
  renderCurrentView();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

// ============================================================================
// Smart Store Launcher & Return-from-Store Flow
// ============================================================================
function normalizeCustomUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.href.replace(/%7Bq%7D/gi, '{q}');
  } catch {
    return '';
  }
}

function launchStore(serviceId, queryTitle = '', mode = 'search', customUrl = '') {
  const svc = getServiceById(serviceId);
  if (!svc) return;
  const trimmed = (queryTitle || '').trim();
  const targetUrl =
    customUrl ||
    (mode === 'library'
      ? svc.libraryUrl
      : trimmed
        ? svc.searchUrl(trimmed)
        : svc.homeUrl);

  state.pendingStoreVisit = {
    serviceId: svc.id,
    serviceName: svc.name,
    serviceShortName: svc.shortName,
    isDrmFree: Boolean(svc.drmFree),
    queryTitle: trimmed,
    targetUrl,
    launchedAt: Date.now(),
    notifiedReturn: false,
  };

  window.open(targetUrl, '_blank', 'noopener,noreferrer');
  showToast(
    svc.drmFree
      ? `Membuka ${svc.name} (bebas DRM). Setelah unduh EPUB/PDF, kembali ke Perpus Impi untuk langsung membacanya.`
      : `Membuka ${svc.name}. Saat kembali ke Perpus Impi, kartu pencatatan otomatis sudah siap.`
  );
  renderCurrentView();
}

function launchCustomLink(linkId, queryTitle = '') {
  const link = (state.prefs.customLinks || []).find((l) => l.id === linkId);
  if (!link) return;
  const trimmed = (queryTitle || '').trim();
  const rawUrl = /(\{q\}|%7Bq%7D)/i.test(link.url)
    ? link.url.replace(/\{q\}|%7Bq%7D/gi, encodeURIComponent(trimmed))
    : link.url;
  const safeUrl = normalizeCustomUrl(rawUrl);
  if (!safeUrl) {
    showToast('URL shortcut tidak valid.');
    return;
  }

  state.pendingStoreVisit = {
    serviceId: link.id,
    serviceName: link.name,
    serviceShortName: link.name,
    isDrmFree: /drm[- ]?free|epub|pdf|kreator|indie|gratis/i.test(link.category || ''),
    queryTitle: trimmed,
    targetUrl: safeUrl,
    launchedAt: Date.now(),
    notifiedReturn: false,
  };

  window.open(safeUrl, '_blank', 'noopener,noreferrer');
  showToast(`Membuka ${link.name}. Saat kembali ke Perpus Impi, kamu bisa langsung impor file atau catat bukunya.`);
  renderCurrentView();
}

async function confirmStoreReturn(kind, { title, author, priceNote }) {
  const visit = state.pendingStoreVisit;
  if (!visit || !title) return;
  const svc = getServiceById(visit.serviceId);
  const serviceDisplayName = svc ? svc.name : (visit.serviceName || 'Layanan Digital');
  const serviceShort = svc ? svc.shortName : (visit.serviceShortName || 'Eksternal');
  const isBorrow = visit.serviceId === 'ipusnas';
  const ownership = kind === 'wishlist' ? 'wishlist' : (isBorrow ? 'borrowed' : 'purchased');
  const shelf = kind === 'wishlist' ? 'want' : 'reading';
  const now = new Date().toISOString();

  const book = {
    id: `ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title,
    author: author || `Koleksi ${serviceShort}`,
    language: 'id',
    format: 'external',
    sourceType: 'paid-hub',
    sourceLabel: serviceDisplayName,
    serviceId: visit.serviceId,
    ownership,
    priceNote: priceNote || '',
    externalUrl: svc ? svc.searchUrl(title) : visit.targetUrl,
    shelf,
    coverUrl: '',
    description:
      ownership === 'wishlist'
        ? `Disimpan ke Wishlist untuk dibeli di ${serviceDisplayName}.`
        : ownership === 'borrowed'
          ? `Dipinjam melalui ${serviceDisplayName}${priceNote ? ` (${priceNote})` : ''}.`
          : `Sudah dibeli di ${serviceDisplayName}${priceNote ? ` (${priceNote})` : ''}.`,
    progress: { chapterIndex: 0, scrollRatio: 0, percent: 0 },
    addedAt: now,
    lastReadAt: now,
  };

  const saved = await saveBook(book);
  pushBook(saved);
  state.pendingStoreVisit = null;
  state.launcherQuery = '';
  await refreshData();
  setActiveNav('library');
  showToast(
    ownership === 'wishlist'
      ? `"${title}" disimpan ke Wishlist (${serviceShort}).`
      : `"${title}" masuk Rak Buku (${ownership === 'borrowed' ? 'Dipinjam' : 'Dibeli'} di ${serviceShort})!`
  );
}

function dismissStoreReturn() {
  state.pendingStoreVisit = null;
  renderCurrentView();
}

// ============================================================================
// Watch Folder Otomatis (File System Access API + webkitdirectory Fallback)
// ============================================================================
async function handleConnectWatchFolder() {
  const result = await connectWatchFolder();
  if (result.aborted) return;

  if (result.fallback) {
    // Fallback mulus ke pemilih folder bawaan browser (tetap menyaring duplikat!)
    showToast('Pilih folder buku (.epub/.pdf) — file baru akan otomatis masuk tanpa duplikat.');
    folderFileInput.click();
    return;
  }

  state.watchFolderHandle = result.handle;
  state.watchFolderConnected = true;
  updatePrefs({ watchFolderName: result.handle.name || 'Folder Buku' });
  renderCurrentView();
  await scanWatchFolder(true);
}

async function handleDisconnectWatchFolder() {
  await disconnectWatchFolder();
  state.watchFolderHandle = null;
  state.watchFolderConnected = false;
  updatePrefs({ watchFolderName: '' });
  renderCurrentView();
  showToast('Koneksi folder pantauan diputuskan.');
}

async function importDeduplicatedBatch(newFileItems, sourceLabel = 'Folder Buku', silentIfEmpty = false) {
  if (!newFileItems || newFileItems.length === 0) {
    if (!silentIfEmpty) showToast(`${sourceLabel} sudah sinkron — belum ada file buku baru.`);
    return 0;
  }

  const nextSigs = [...(state.prefs.importedSignatures || [])];
  let importedCount = 0;
  let lastBook = null;

  for (const { file, sig } of newFileItems) {
    try {
      const { book, binaryBlob } = await importLocalFile(file);
      const saved = await saveBook(book, binaryBlob);
      pushBook(saved);
      maybeAutoBackupFileToDrive(file, saved);
      nextSigs.push(sig);
      importedCount++;
      lastBook = saved;
    } catch {
      // lewati file rusak / tak didukung
    }
  }

  if (importedCount > 0) {
    updatePrefs({ importedSignatures: nextSigs.slice(-500) });
    await refreshData();
    renderCurrentView();
    showToast(
      importedCount === 1 && lastBook
        ? `Otomatis masuk dari ${sourceLabel}: "${lastBook.title}"!`
        : `${importedCount} buku baru otomatis masuk dari ${sourceLabel}!`
    );
  }
  return importedCount;
}

async function scanWatchFolder(allowPromptPermission = false, silentIfEmpty = false) {
  if (!state.watchFolderHandle || state.isScanningFolder) return;
  state.isScanningFolder = true;
  if (!silentIfEmpty) renderCurrentView();

  try {
    const res = await collectNewFilesFromHandle(
      state.watchFolderHandle,
      state.prefs.importedSignatures || [],
      allowPromptPermission
    );
    if (res.permissionNeeded) {
      if (!silentIfEmpty) showToast('Izinkan akses baca folder untuk memindai buku baru.');
      return;
    }
    const name = state.watchFolderHandle.name || state.prefs.watchFolderName || 'Folder Buku';
    await importDeduplicatedBatch(res.files, `folder "${name}"`, silentIfEmpty);
  } catch {
    if (!silentIfEmpty) showToast('Tidak dapat memindai folder. Coba hubungkan ulang folder bukumu.');
  } finally {
    state.isScanningFolder = false;
    renderCurrentView();
  }
}

// Deteksi otomatis saat pengguna kembali ke tab Perpus Impi
async function onUserReturnToApp() {
  if (document.visibilityState === 'hidden') return;

  if (state.pendingStoreVisit && !state.pendingStoreVisit.notifiedReturn) {
    const elapsed = Date.now() - state.pendingStoreVisit.launchedAt;
    if (elapsed >= 1200) {
      state.pendingStoreVisit.notifiedReturn = true;
      showToast(`Kembali dari ${state.pendingStoreVisit.serviceName} — konfirmasi bukunya di kartu atas jika sudah dibeli.`);
      if (state.view !== 'library' && state.view !== 'hub') {
        setActiveNav('library');
      } else {
        renderCurrentView();
      }
      setTimeout(() => {
        document.getElementById('ret-title')?.focus();
      }, 120);
    }
  }

  // Pindai folder DRM-free secara senyap jika folder pantauan sudah terhubung
  if (state.watchFolderConnected && state.watchFolderHandle) {
    await scanWatchFolder(false, true);
  }
}

document.addEventListener('visibilitychange', onUserReturnToApp);
window.addEventListener('focus', onUserReturnToApp);

// ============================================================================
// Render Active View
// ============================================================================
const sharedLauncherHandlers = {
  onLaunchStore: (serviceId, queryTitle, mode = 'search') => launchStore(serviceId, queryTitle, mode),
  onLaunchCustomLink: (linkId, queryTitle) => launchCustomLink(linkId, queryTitle),
  onAddCustomLink: () => openCustomLinkModal(),
  onConfirmStoreReturn: (kind, fields) => confirmStoreReturn(kind, fields),
  onDismissStoreReturn: () => dismissStoreReturn(),
  onConnectWatchFolder: () => handleConnectWatchFolder(),
  onScanWatchFolder: () => scanWatchFolder(true, false),
  onDisconnectWatchFolder: () => handleDisconnectWatchFolder(),
  onScanOrConnectFolder: () => {
    if (state.watchFolderConnected && state.watchFolderHandle) scanWatchFolder(true, false);
    else handleConnectWatchFolder();
  },
};

function renderCurrentView() {
  if (state.view === 'library') {
    renderLibraryView(mainEl, state, {
      ...sharedLauncherHandlers,
      onLauncherQueryChange: (q) => {
        state.launcherQuery = q;
      },
      onFilterChange: (filter) => {
        state.libraryFilter = filter;
        renderCurrentView();
      },
      onQueryChange: (q) => {
        state.libraryQuery = q;
        renderCurrentView();
        const input = mainEl.querySelector('#library-search-input');
        if (input) {
          input.focus();
          input.setSelectionRange(q.length, q.length);
        }
      },
      onOpenBook: (bookId) => openBookById(bookId),
      onManageBook: (bookId) => openBookManageModal(bookId),
      onOpenGoogleDrive: () => launchGoogleDriveBrowser(),
      onTriggerUpload: () => bookFileInput.click(),
      onNavigate: (v) => setActiveNav(v),
      onAddExternalBook: () => openExternalBookModal('gramedia'),
    });
    return;
  }

  if (state.view === 'explore') {
    renderExploreView(mainEl, state, {
      onSourceChange: (src) => {
        state.exploreSource = src;
        if (!state.exploreQuery) renderCurrentView();
      },
      onSearchStart: (query) => {
        state.exploreQuery = query;
        state.exploreLoading = true;
        state.exploreError = '';
        renderCurrentView();
      },
      onSearchDone: (results, errorMsg) => {
        state.exploreLoading = false;
        state.exploreResults = results;
        state.exploreError = errorMsg;
        renderCurrentView();
      },
      onResetSearch: () => {
        state.exploreQuery = '';
        state.exploreResults = [];
        state.exploreError = '';
        state.exploreLoading = false;
        renderCurrentView();
      },
      onImportWikisource: async (item, btn) => {
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.textContent = 'Mengambil naskah...';
        try {
          const book = await fetchWikisourceFullBook(item.wikiTitle || item.title);
          const saved = await saveBook(book);
          pushBook(saved);
          await refreshData();
          showToast(`"${saved.title}" ditambahkan ke Rak Buku.`);
          reader.open(saved);
        } catch (err) {
          showToast(err.message || 'Gagal mengimpor naskah Wikisource.');
          if (item.readUrl) window.open(item.readUrl, '_blank', 'noopener,noreferrer');
        } finally {
          btn.disabled = false;
          btn.innerHTML = orig;
        }
      },
      onImportGutenberg: async (item, btn) => {
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.textContent = 'Mengunduh buku...';
        try {
          const book = await importGutenbergBook(item);
          const saved = await saveBook(book);
          pushBook(saved);
          await refreshData();
          showToast(`"${saved.title}" siap dibaca offline di Perpus Impi.`);
          reader.open(saved);
        } catch (err) {
          showToast(err.message || 'Gagal mengimpor otomatis. Membuka tautan Gutenberg.');
          if (item.readUrl) window.open(item.readUrl, '_blank', 'noopener,noreferrer');
        } finally {
          btn.disabled = false;
          btn.innerHTML = orig;
        }
      },
      onLaunchBacaApps: (item) => {
        launchStore('bacaapps', item.title, 'search', item.readUrl || '');
      },
      onSaveDiscoveryToShelf: async (item) => {
        const now = new Date().toISOString();
        const svcId = item.source === 'bacaapps' ? 'bacaapps' : (item.recommendedServices?.[0] || 'gramedia');
        const book = {
          id: `saved-${item.id}-${Date.now().toString(36)}`,
          title: item.title,
          author: item.author || 'Penulis Tidak Tercantum',
          language: item.language || 'id',
          format: 'external',
          sourceType: item.source || 'external',
          sourceLabel: item.sourceLabel || 'Katalog',
          serviceId: svcId,
          ownership: item.source === 'bacaapps' ? 'purchased' : 'wishlist',
          externalUrl: item.readUrl || getServiceById(svcId)?.searchUrl(item.title) || '',
          shelf: 'want',
          coverUrl: item.coverUrl || '',
          description: item.description || '',
          progress: { chapterIndex: 0, scrollRatio: 0, percent: 0 },
          addedAt: now,
          lastReadAt: null,
        };
        const saved = await saveBook(book);
        pushBook(saved);
        await refreshData();
        showToast(`"${item.title}" disimpan ke rak Ingin Dibaca.`);
      },
      onOpenPaidPicker: (item) => openPaidServicePickerModal(item),
    });
    return;
  }

  if (state.view === 'hub') {
    renderHubView(mainEl, state, {
      ...sharedLauncherHandlers,
      onHubQueryChange: (q) => {
        state.hubQuery = q;
      },
      onAddExternalBook: (serviceId) => openExternalBookModal(serviceId),
      onAddCustomLink: () => openCustomLinkModal(),
      onDeleteCustomLink: (id) => {
        const next = (state.prefs.customLinks || []).filter((l) => l.id !== id);
        updatePrefs({ customLinks: next });
        renderCurrentView();
        showToast('Tautan kustom dihapus.');
      },
    });
    return;
  }

  if (state.view === 'journal') {
    renderJournalView(mainEl, state, {
      onJournalQueryChange: (q) => {
        state.journalQuery = q;
        renderCurrentView();
        const input = mainEl.querySelector('#journal-search-input');
        if (input) {
          input.focus();
          input.setSelectionRange(q.length, q.length);
        }
      },
      onAddStandaloneQuote: () => openAddQuoteModal(),
      onExportNotesMarkdown: () => exportHighlightsMarkdown(),
      onJumpToBook: (bookId, chIdx) => openBookById(bookId, chIdx),
      onDeleteHighlight: async (id) => {
        const deletedAt = await deleteHighlight(id);
        pushHighlightDeleted(id, deletedAt);
        await refreshData();
        renderCurrentView();
        showToast('Kutipan dihapus.');
      },
    });
  }
}

function openBookById(bookId, targetChapter = null) {
  const book = state.books.find((b) => b.id === bookId);
  if (!book) return;
  if (book.format === 'external') {
    openBookManageModal(book.id);
    return;
  }
  reader.open(book, targetChapter);
}

// ============================================================================
// Modals
// ============================================================================
function showModal(html) {
  modalRootEl.innerHTML = `<div class="modal-card">${html}</div>`;
  modalRootEl.classList.remove('is-hidden');
  modalRootEl.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', closeModal);
  });
}

function closeModal() {
  modalRootEl.classList.add('is-hidden');
  modalRootEl.innerHTML = '';
}

modalRootEl.addEventListener('click', (e) => {
  if (e.target === modalRootEl) closeModal();
});

function openBookManageModal(bookId) {
  const book = state.books.find((b) => b.id === bookId);
  if (!book) return;
  const pct = Math.round(book.progress?.percent || 0);
  const isExt = book.format === 'external';
  const svc = isExt ? getServiceById(book.serviceId) : null;
  const bookNotes = state.highlights.filter((h) => h.bookId === book.id);

  showModal(`
    <div class="modal-head">
      <div>
        <span class="pill">${escapeHtml(svc ? svc.name : book.sourceLabel || 'Perpus Impi')}</span>
        <h2 class="modal-title" style="margin-top:0.35rem;">${escapeHtml(book.title)}</h2>
        <div style="font-size:0.86rem; color:var(--ink-muted);">${escapeHtml(book.author || 'Koleksi Pribadi')}</div>
      </div>
      <button class="btn btn-ghost btn-icon" data-close-modal aria-label="Tutup">${ICONS.close}</button>
    </div>

    ${book.description ? `<p style="font-size:0.88rem; color:var(--ink-soft); margin:0 0 1rem;">${escapeHtml(book.description)}</p>` : ''}

    <div class="form-stack">
      <div style="display:grid; grid-template-columns:${isExt ? '1fr 1fr' : '1fr'}; gap:0.75rem;">
        <div>
          <label class="field-label" for="m-book-shelf">Status Rak</label>
          <select id="m-book-shelf" class="select">
            <option value="reading" ${book.shelf === 'reading' ? 'selected' : ''}>Sedang Dibaca</option>
            <option value="want" ${book.shelf === 'want' ? 'selected' : ''}>Ingin Dibaca</option>
            <option value="finished" ${book.shelf === 'finished' ? 'selected' : ''}>Selesai Dibaca</option>
          </select>
        </div>
        ${isExt ? `
          <div>
            <label class="field-label" for="m-book-own">Status Kepemilikan</label>
            <select id="m-book-own" class="select">
              <option value="purchased" ${book.ownership === 'purchased' ? 'selected' : ''}>Sudah Dibeli</option>
              <option value="borrowed" ${book.ownership === 'borrowed' ? 'selected' : ''}>Sedang Dipinjam</option>
              <option value="wishlist" ${book.ownership === 'wishlist' || !book.ownership ? 'selected' : ''}>Wishlist / Belum Dibeli</option>
            </select>
          </div>
        ` : ''}
      </div>

      ${isExt ? `
        <div>
          <label class="field-label" for="m-book-progress">Progres Baca di ${escapeHtml(svc ? svc.shortName : 'Layanan')} · <strong id="m-prog-text">${pct}%</strong></label>
          <input type="range" id="m-book-progress" min="0" max="100" value="${pct}" style="width:100%; accent-color:var(--accent);" />
        </div>
        <div>
          <label class="field-label" for="m-book-price">Catatan Harga / Pinjaman (opsional)</label>
          <input type="text" id="m-book-price" class="input" value="${escapeHtml(book.priceNote || '')}" placeholder="Mis. Rp 85.000 · Promo Diskon" />
        </div>
        <div>
          <label class="field-label" for="m-book-url">Tautan Langsung Buku (opsional)</label>
          <input type="url" id="m-book-url" class="input" value="${escapeHtml(book.externalUrl || '')}" placeholder="https://..." />
        </div>
      ` : ''}

      <div class="action-row" style="justify-content:space-between; padding-top:0.5rem; border-top:1px solid var(--border);">
        <div class="action-row">
          ${!isExt ? `<button class="btn btn-primary btn-sm" id="m-open-reader">${ICONS.bookOpen} Baca Sekarang</button>` : ''}
          ${isExt && (book.externalUrl || svc) ? `
            <a class="btn btn-primary btn-sm" href="${escapeHtml(book.externalUrl || svc.searchUrl(book.title))}" target="_blank" rel="noopener noreferrer">
              ${ICONS.external} Buka di ${escapeHtml(svc ? svc.shortName : 'Layanan')}
            </a>
          ` : ''}
          <button class="btn btn-secondary btn-sm" id="m-add-quote">${ICONS.feather} Catat Kutipan (${bookNotes.length})</button>
          ${book.format === 'pdf' && !book.driveFileId
            ? `<button class="btn btn-secondary btn-sm" id="m-upload-pdf-drive">${ICONS.drive} Simpan PDF ke Drive</button>`
            : ''}
        </div>
        <div class="action-row">
          <button class="btn btn-secondary btn-sm" id="m-save-book">Simpan</button>
          <button class="btn btn-danger-ghost btn-sm" id="m-del-book">${ICONS.trash} Hapus</button>
        </div>
      </div>

      ${book.driveFileId ? `
        <div style="font-size:0.79rem; color:var(--ink-muted); display:flex; align-items:center; gap:0.4rem;">
          ${ICONS.drive} <span>Tertaut ke Google Drive (${escapeHtml(book.driveFileName || book.title)}) — siap diunduh di HP / MacBook.</span>
        </div>
      ` : ''}

      ${isExt ? `
        <div style="padding-top:0.5rem;">
          <span class="field-label">Bandingkan atau buka di layanan &amp; toko lainnya:</span>
          <div class="action-row">
            ${ALL_STORE_SERVICES.map((s) => `
              <button type="button" class="btn btn-ghost btn-xs" data-modal-launch="${s.id}">${ICONS.external} ${escapeHtml(s.shortName)}</button>
            `).join('')}
          </div>
        </div>
      ` : ''}
    </div>
  `);

  const progInput = modalRootEl.querySelector('#m-book-progress');
  const progText = modalRootEl.querySelector('#m-prog-text');
  progInput?.addEventListener('input', () => {
    progText.textContent = `${progInput.value}%`;
  });

  modalRootEl.querySelectorAll('[data-modal-launch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal();
      launchStore(btn.dataset.modalLaunch, book.title, 'search');
    });
  });

  modalRootEl.querySelector('#m-open-reader')?.addEventListener('click', () => {
    closeModal();
    reader.open(book);
  });

  modalRootEl.querySelector('#m-add-quote')?.addEventListener('click', () => {
    closeModal();
    openAddQuoteModal(book);
  });

  modalRootEl.querySelector('#m-upload-pdf-drive')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Mengunggah ke Drive...';
    try {
      const fileRec = await getBookFile(book.id);
      if (!fileRec?.blob) {
        throw new Error('Berkas PDF tidak ditemukan di penyimpanan lokal perangkat ini.');
      }
      const pdfName = `${book.title.replace(/[\\/:*?"<>|]+/g, '').trim() || 'dokumen'}.pdf`;
      const uploaded = await uploadBookFileToDrive(fileRec.blob, pdfName, 'application/pdf', { interactive: true });
      if (uploaded?.id) {
        book.driveFileId = uploaded.id;
        book.driveFileName = uploaded.name || pdfName;
        const savedBook = await saveBook(book);
        pushBook(savedBook);
        await refreshData();
        showToast('PDF tersimpan ke folder "Perpus Impi" di Google Drive!');
        openBookManageModal(book.id);
      }
    } catch (err) {
      btn.disabled = false;
      btn.innerHTML = `${ICONS.drive} Simpan PDF ke Drive`;
      showToast(err.message || 'Gagal mengunggah PDF ke Google Drive.');
    }
  });

  modalRootEl.querySelector('#m-save-book')?.addEventListener('click', async () => {
    book.shelf = modalRootEl.querySelector('#m-book-shelf').value;
    const ownSel = modalRootEl.querySelector('#m-book-own');
    if (ownSel) book.ownership = ownSel.value;
    const priceIn = modalRootEl.querySelector('#m-book-price');
    if (priceIn) book.priceNote = priceIn.value.trim();
    if (progInput) {
      const percent = Number(progInput.value);
      book.progress = { chapterIndex: 0, scrollRatio: percent / 100, percent };
      if (percent >= 100) book.shelf = 'finished';
    }
    const urlInput = modalRootEl.querySelector('#m-book-url');
    if (urlInput) book.externalUrl = urlInput.value.trim();
    book.lastReadAt = new Date().toISOString();
    const savedBook = await saveBook(book);
    pushBook(savedBook);
    await refreshData();
    closeModal();
    renderCurrentView();
    showToast('Perubahan buku disimpan.');
  });

  modalRootEl.querySelector('#m-del-book')?.addEventListener('click', async () => {
    if (!window.confirm(`Hapus "${book.title}" beserta catatannya dari Perpus Impi?`)) return;
    const delRes = await deleteBook(book.id);
    pushBookDeleted(book.id, delRes);
    await refreshData();
    closeModal();
    renderCurrentView();
    showToast('Buku dihapus dari rak.');
  });
}

function openExternalBookModal(defaultServiceId = 'gramedia') {
  showModal(`
    <div class="modal-head">
      <div>
        <h2 class="modal-title">Catat Buku dari Layanan / Toko Lain</h2>
        <p style="margin:0.2rem 0 0; font-size:0.84rem; color:var(--ink-muted);">Pantau status pembelian, progres, &amp; kutipan buku dari seluruh akun &amp; toko DRM-free di satu rak.</p>
      </div>
      <button class="btn btn-ghost btn-icon" data-close-modal aria-label="Tutup">${ICONS.close}</button>
    </div>

    <form id="ext-book-form" class="form-stack">
      <div>
        <label class="field-label" for="ext-title">Judul Buku *</label>
        <input type="text" id="ext-title" class="input" required placeholder="Mis. Laut Bercerita" />
      </div>
      <div>
        <label class="field-label" for="ext-author">Penulis</label>
        <input type="text" id="ext-author" class="input" placeholder="Mis. Leila S. Chudori" />
      </div>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:0.75rem;">
        <div>
          <label class="field-label" for="ext-service">Layanan / Toko</label>
          <select id="ext-service" class="select">
            <optgroup label="Layanan Akunmu">
              ${PAID_SERVICES.map((s) => `<option value="${s.id}" ${s.id === defaultServiceId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
            </optgroup>
            <optgroup label="Toko Bebas DRM (EPUB / PDF)">
              ${DRM_FREE_SERVICES.map((s) => `<option value="${s.id}" ${s.id === defaultServiceId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
            </optgroup>
            <option value="other">Buku Cetak / Lainnya</option>
          </select>
        </div>
        <div>
          <label class="field-label" for="ext-own">Status Kepemilikan</label>
          <select id="ext-own" class="select">
            <option value="purchased">Sudah Dibeli</option>
            <option value="borrowed">Sedang Dipinjam</option>
            <option value="wishlist">Wishlist / Ingin Dibeli</option>
          </select>
        </div>
      </div>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:0.75rem;">
        <div>
          <label class="field-label" for="ext-shelf">Status Rak</label>
          <select id="ext-shelf" class="select">
            <option value="reading">Sedang Dibaca</option>
            <option value="want">Ingin Dibaca</option>
            <option value="finished">Selesai Dibaca</option>
          </select>
        </div>
        <div>
          <label class="field-label" for="ext-price">Catatan Harga (opsional)</label>
          <input type="text" id="ext-price" class="input" placeholder="Mis. Rp 79.000" />
        </div>
      </div>
      <div>
        <label class="field-label" for="ext-url">Tautan Buku (opsional)</label>
        <input type="url" id="ext-url" class="input" placeholder="Kosongkan untuk otomatis buat tautan pencarian layanan" />
      </div>
      <div class="action-row" style="justify-content:flex-end;">
        <button type="button" class="btn btn-ghost btn-sm" data-close-modal>Batal</button>
        <button type="submit" class="btn btn-primary btn-sm">Simpan ke Rak</button>
      </div>
    </form>
  `);

  modalRootEl.querySelector('#ext-book-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = modalRootEl.querySelector('#ext-title').value.trim();
    if (!title) return;
    const author = modalRootEl.querySelector('#ext-author').value.trim() || 'Koleksi Eksternal';
    const serviceId = modalRootEl.querySelector('#ext-service').value;
    const ownership = modalRootEl.querySelector('#ext-own').value;
    const shelf = modalRootEl.querySelector('#ext-shelf').value;
    const priceNote = modalRootEl.querySelector('#ext-price').value.trim();
    const svc = getServiceById(serviceId);
    const customUrl = modalRootEl.querySelector('#ext-url').value.trim();

    const now = new Date().toISOString();
    const book = {
      id: `ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      author,
      language: 'id',
      format: 'external',
      sourceType: 'paid-hub',
      sourceLabel: svc ? svc.name : 'Buku Cetak / Lainnya',
      serviceId,
      ownership,
      priceNote,
      externalUrl: customUrl || (svc ? svc.searchUrl(title) : ''),
      shelf,
      coverUrl: '',
      description: `Dicatat dari ${svc ? svc.name : 'koleksi eksternal'}${priceNote ? ` (${priceNote})` : ''} di Perpus Impi.`,
      progress: { chapterIndex: 0, scrollRatio: 0, percent: shelf === 'finished' ? 100 : 0 },
      addedAt: now,
      lastReadAt: now,
    };

    const saved = await saveBook(book);
    pushBook(saved);
    await refreshData();
    closeModal();
    setActiveNav('library');
    showToast(`"${title}" ditambahkan ke Rak Buku.`);
  });
}

function openPaidServicePickerModal(item) {
  showModal(`
    <div class="modal-head">
      <div>
        <h2 class="modal-title">Luncurkan "${escapeHtml(item.title)}"</h2>
        <p style="margin:0.2rem 0 0; font-size:0.84rem; color:var(--ink-muted);">Pilih toko tujuan—saat kamu kembali ke Perpus Impi, kartu pencatatan otomatis akan menyambutmu.</p>
      </div>
      <button class="btn btn-ghost btn-icon" data-close-modal aria-label="Tutup">${ICONS.close}</button>
    </div>

    <div style="display:grid; gap:0.5rem;">
      <span class="field-label" style="margin-bottom:0; color:var(--sage);">Toko Bebas DRM (EPUB / PDF)</span>
      ${DRM_FREE_SERVICES.map((svc) => `
        <button type="button" class="btn btn-secondary" style="justify-content:space-between; padding:0.68rem 0.95rem;" data-pick-launch="${svc.id}">
          <span><strong>${escapeHtml(svc.name)}</strong> <span style="color:var(--ink-muted); font-size:0.8rem;">· ${escapeHtml(svc.category)}</span></span>
          ${ICONS.external}
        </button>
      `).join('')}
      <span class="field-label" style="margin:0.45rem 0 0;">Layanan Akunmu</span>
      ${PAID_SERVICES.map((svc) => `
        <button type="button" class="btn btn-secondary" style="justify-content:space-between; padding:0.68rem 0.95rem;" data-pick-launch="${svc.id}">
          <span><strong>${escapeHtml(svc.name)}</strong> <span style="color:var(--ink-muted); font-size:0.8rem;">· ${escapeHtml(svc.category)}</span></span>
          ${ICONS.external}
        </button>
      `).join('')}
    </div>
  `);

  modalRootEl.querySelectorAll('[data-pick-launch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal();
      launchStore(btn.dataset.pickLaunch, item.title, 'search');
    });
  });
}

function openCustomLinkModal() {
  const existingLinks = state.prefs.customLinks || [];
  showModal(`
    <div class="modal-head">
      <div>
        <h2 class="modal-title">Tambah Shortcut Toko / Situs</h2>
        <p style="margin:0.2rem 0 0; font-size:0.83rem; color:var(--ink-muted);">Shortcut baru langsung muncul di Launcher Rak Buku &amp; Hub Layanan (otomatis tersinkron ke perangkat lain).</p>
      </div>
      <button class="btn btn-ghost btn-icon" data-close-modal aria-label="Tutup">${ICONS.close}</button>
    </div>

    <div style="margin-bottom:0.95rem;">
      <span class="field-label">Isi Cepat · Toko DRM-Free &amp; Sumber Lokal:</span>
      <div class="preset-chip-row">
        ${DRM_FREE_QUICK_PRESETS.map((p, i) => `
          <button type="button" class="preset-chip" data-preset-idx="${i}">
            ${ICONS.plus} ${escapeHtml(p.name)}
          </button>
        `).join('')}
      </div>
    </div>

    <form id="custom-link-form" class="form-stack">
      <div>
        <label class="field-label" for="cl-name">Nama Toko / Situs *</label>
        <input type="text" id="cl-name" class="input" required maxlength="60" placeholder="Mis. KaryaKarsa, No Starch Press, Itch.io Books" />
      </div>
      <div>
        <label class="field-label" for="cl-url">URL *</label>
        <input type="text" id="cl-url" class="input" required placeholder="https://... (atau cukup tulis domain, mis. nostarch.com)" />
        <p style="margin:0.3rem 0 0; font-size:0.76rem; color:var(--ink-muted);">Tips: sisipkan <code>{q}</code> di URL pencarian jika ingin langsung mengisi judul buku dari kotak cari.</p>
      </div>
      <div>
        <label class="field-label" for="cl-cat">Label Kategori</label>
        <input type="text" id="cl-cat" class="input" maxlength="50" value="Toko DRM-Free" placeholder="Mis. Toko DRM-Free / Kreator Indonesia / Server Pribadi" />
      </div>
      <div class="action-row" style="justify-content:flex-end;">
        <button type="button" class="btn btn-ghost btn-sm" data-close-modal>Batal</button>
        <button type="submit" class="btn btn-primary btn-sm">${ICONS.plus} Simpan Shortcut</button>
      </div>
    </form>

    ${existingLinks.length > 0 ? `
      <div style="margin-top:1.1rem; padding-top:0.9rem; border-top:1px solid var(--border);">
        <span class="field-label">Shortcut Kustom Tersimpan (${existingLinks.length})</span>
        <div style="display:grid; gap:0.4rem; margin-top:0.35rem;">
          ${existingLinks.map((l) => `
            <div style="display:flex; align-items:center; justify-content:space-between; gap:0.5rem; padding:0.42rem 0.65rem; border:1px solid var(--border); border-radius:var(--radius-sm); background:var(--bg-subtle); font-size:0.82rem;">
              <div style="min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                <strong>${escapeHtml(l.name)}</strong>
                <span style="color:var(--ink-muted); font-size:0.76rem;"> · ${escapeHtml(l.category || 'Tautan Kustom')}</span>
              </div>
              <button type="button" class="btn btn-danger-ghost btn-xs" data-modal-del-custom="${escapeHtml(l.id)}" title="Hapus shortcut">${ICONS.trash}</button>
            </div>
          `).join('')}
        </div>
      </div>
    ` : ''}
  `);

  const nameInput = modalRootEl.querySelector('#cl-name');
  const urlInput = modalRootEl.querySelector('#cl-url');
  const catInput = modalRootEl.querySelector('#cl-cat');

  modalRootEl.querySelectorAll('[data-preset-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = DRM_FREE_QUICK_PRESETS[Number(btn.dataset.presetIdx)];
      if (!preset) return;
      nameInput.value = preset.name;
      urlInput.value = preset.url;
      catInput.value = preset.category;
      nameInput.focus();
    });
  });

  modalRootEl.querySelectorAll('[data-modal-del-custom]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.modalDelCustom;
      const next = (state.prefs.customLinks || []).filter((l) => l.id !== id);
      updatePrefs({ customLinks: next });
      renderCurrentView();
      openCustomLinkModal();
      showToast('Shortcut kustom dihapus.');
    });
  });

  modalRootEl.querySelector('#custom-link-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = nameInput.value.trim();
    const safeUrl = normalizeCustomUrl(urlInput.value);
    const category = catInput.value.trim() || 'Toko DRM-Free';
    if (!name) {
      nameInput.focus();
      return;
    }
    if (!safeUrl) {
      showToast('Format URL belum valid. Contoh: https://nostarch.com');
      urlInput.focus();
      return;
    }
    const current = state.prefs.customLinks || [];
    if (current.length >= 50) {
      showToast('Maksimal 50 shortcut kustom tercapai.');
      return;
    }
    const next = [...current, { id: `cl-${Date.now()}`, name, url: safeUrl, category }];
    updatePrefs({ customLinks: next });
    closeModal();
    renderCurrentView();
    showToast(`Shortcut "${name}" ditambahkan ke Launcher & Hub!`);
  });
}

function openAddQuoteModal(preselectedBook = null) {
  showModal(`
    <div class="modal-head">
      <h2 class="modal-title">Tulis Kutipan &amp; Catatan</h2>
      <button class="btn btn-ghost btn-icon" data-close-modal aria-label="Tutup">${ICONS.close}</button>
    </div>
    <form id="quote-form" class="form-stack">
      <div>
        <label class="field-label" for="q-book">Buku</label>
        <select id="q-book" class="select">
          <option value="">— Catatan Lepas —</option>
          ${state.books.map((b) => `<option value="${escapeHtml(b.id)}" ${preselectedBook?.id === b.id ? 'selected' : ''}>${escapeHtml(b.title)}</option>`).join('')}
        </select>
      </div>
      <div>
        <label class="field-label" for="q-text">Kutipan *</label>
        <textarea id="q-text" class="textarea" required placeholder="Tulis kalimat yang ingin kamu simpan..."></textarea>
      </div>
      <div>
        <label class="field-label" for="q-note">Catatan / Halaman (opsional)</label>
        <input type="text" id="q-note" class="input" placeholder="Mis. Hal. 84 — ide bagus untuk direnungkan" />
      </div>
      <div>
        <span class="field-label">Warna Sorotan</span>
        <div class="action-row">
          <label class="pill" style="cursor:pointer;"><input type="radio" name="q-color" value="honey" checked /> Madu</label>
          <label class="pill" style="cursor:pointer;"><input type="radio" name="q-color" value="terracotta" /> Terakota</label>
          <label class="pill" style="cursor:pointer;"><input type="radio" name="q-color" value="sage" /> Sage</label>
        </div>
      </div>
      <div class="action-row" style="justify-content:flex-end;">
        <button type="button" class="btn btn-ghost btn-sm" data-close-modal>Batal</button>
        <button type="submit" class="btn btn-primary btn-sm">Simpan Kutipan</button>
      </div>
    </form>
  `);

  modalRootEl.querySelector('#quote-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const bookId = modalRootEl.querySelector('#q-book').value;
    const book = state.books.find((b) => b.id === bookId);
    const quote = modalRootEl.querySelector('#q-text').value.trim();
    const note = modalRootEl.querySelector('#q-note').value.trim();
    const color = modalRootEl.querySelector('input[name="q-color"]:checked')?.value || 'honey';
    if (!quote) return;

    const savedHl = await saveHighlight({
      id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookId: book ? book.id : '',
      bookTitle: book ? book.title : 'Catatan Lepas',
      bookAuthor: book ? book.author : '',
      chapterIndex: 0,
      chapterTitle: book?.format === 'external' ? (book.sourceLabel || 'Layanan Eksternal') : 'Catatan Pribadi',
      quote,
      note,
      color,
      createdAt: new Date().toISOString(),
    });
    pushHighlight(savedHl);
    await refreshData();
    closeModal();
    renderCurrentView();
    showToast('Kutipan disimpan ke Jurnal Catatan.');
  });
}

async function copyTextToClipboard(text, successMsg) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      showToast(successMsg);
      return;
    }
  } catch {
    // lanjut ke fallback textarea
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(successMsg);
  } catch {
    window.prompt('Salin teks berikut:', text);
  }
}

function formatLastSyncedTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function updateSyncStatusUI(syncState = getSyncState()) {
  const pill = document.getElementById('btn-sync-status');
  const label = document.getElementById('sync-status-text');
  if (pill) {
    pill.classList.toggle('is-hidden', !syncState.enabled);
    pill.classList.remove('is-connected', 'is-syncing', 'is-connecting', 'is-offline', 'is-error');
    if (syncState.enabled) {
      const cls =
        syncState.status === 'connected'
          ? 'is-connected'
          : syncState.status === 'syncing' || syncState.status === 'connecting'
            ? 'is-syncing'
            : syncState.status === 'offline'
              ? 'is-offline'
              : syncState.status === 'error'
                ? 'is-error'
                : 'is-connected';
      pill.classList.add(cls);
      const shortText =
        syncState.status === 'connected'
          ? 'Sinkron'
          : syncState.status === 'syncing' || syncState.status === 'connecting'
            ? 'Menyinkron...'
            : syncState.status === 'offline'
              ? 'Offline'
              : syncState.status === 'error'
                ? 'Cek Sinkron'
                : 'Sinkron';
      if (label) label.textContent = shortText;
      pill.title = syncState.error
        ? `Sinkronisasi: ${syncState.error}`
        : `Sinkron otomatis aktif (${shortText})`;
    }
  }

  const panelHost = modalRootEl.querySelector('#sync-panel-host');
  if (panelHost) {
    renderSyncPanel(panelHost);
  }
}

function renderSyncPanel(hostEl) {
  const sync = getSyncState();
  const isBusy = sync.status === 'connecting' || sync.status === 'syncing';
  const lastTime = formatLastSyncedTime(sync.lastSyncedAt);

  if (!sync.enabled) {
    hostEl.innerHTML = `
      <div class="sync-card">
        <div class="sync-card-head">
          <h3 class="sync-card-title">${ICONS.cloud} Sinkron Otomatis (HP ↔ MacBook)</h3>
          <span class="sync-status-badge">Belum Aktif</span>
        </div>
        <p class="field-hint" style="margin:0;">
          Sinkronkan rak buku, progres halaman, kutipan, penanda, dan tema secara real-time antar perangkat tanpa login.
        </p>
        <div class="action-row">
          <button type="button" class="btn btn-primary btn-sm" id="sync-btn-create">
            ${ICONS.cloud} Aktifkan Sinkron &amp; Buat Kode Ruang
          </button>
        </div>
        <div style="padding-top:0.55rem; border-top:1px solid var(--border);">
          <label class="field-label" for="sync-join-input" style="font-size:0.78rem;">Sudah punya Kode Ruang dari perangkat lain?</label>
          <div class="sync-join-row">
            <input type="text" id="sync-join-input" class="input" placeholder="IMPI-XXXX-XXXX-XXXX-XXXX" autocomplete="off" spellcheck="false" />
            <button type="button" class="btn btn-secondary btn-sm" id="sync-btn-join">Hubungkan</button>
          </div>
        </div>
      </div>
    `;

    hostEl.querySelector('#sync-btn-create')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Menghubungkan...';
      const freshCode = generateSyncCode();
      state.syncUiRevealed = true;
      try {
        await connectSync(freshCode);
        state.prefs = loadPrefs();
        showToast('Ruang Sinkron aktif! Salin Tautan Pairing untuk dihubungkan ke HP.');
      } catch (err) {
        showToast(err.message || 'Gagal mengaktifkan sinkronisasi.');
      }
    });

    const joinAction = async () => {
      const inputEl = hostEl.querySelector('#sync-join-input');
      const raw = inputEl?.value?.trim() || '';
      const norm = normalizeSyncCode(raw);
      if (!norm) {
        showToast('Masukkan Kode Ruang yang valid (contoh: IMPI-XXXX-XXXX-XXXX-XXXX).');
        inputEl?.focus();
        return;
      }
      const btn = hostEl.querySelector('#sync-btn-join');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Menghubungkan...';
      }
      try {
        await connectSync(norm);
        state.prefs = loadPrefs();
        showToast('Berhasil terhubung ke Ruang Sinkron!');
      } catch (err) {
        showToast(err.message || 'Gagal menghubungkan ke Ruang Sinkron.');
      }
    };

    hostEl.querySelector('#sync-btn-join')?.addEventListener('click', joinAction);
    hostEl.querySelector('#sync-join-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        joinAction();
      }
    });
    return;
  }

  const badgeClass =
    sync.status === 'connected'
      ? 'is-connected'
      : sync.status === 'error'
        ? 'is-error'
        : '';
  const badgeText =
    sync.status === 'connected'
      ? `Tersambung${lastTime ? ` · ${lastTime}` : ''}`
      : sync.status === 'syncing' || sync.status === 'connecting'
        ? 'Menyinkronkan...'
        : sync.status === 'offline'
          ? 'Mode Offline'
          : sync.status === 'error'
            ? 'Perlu Perhatian'
            : 'Aktif';

  const displayCode = state.syncUiRevealed ? sync.syncCode : maskSyncCode(sync.syncCode);

  hostEl.innerHTML = `
    <div class="sync-card">
      <div class="sync-card-head">
        <h3 class="sync-card-title">${ICONS.cloud} Sinkron Otomatis (HP ↔ MacBook)</h3>
        <span class="sync-status-badge ${badgeClass}">${escapeHtml(badgeText)}</span>
      </div>

      ${sync.error ? `<div class="sync-error-box">${escapeHtml(sync.error)}</div>` : ''}

      <div>
        <span class="field-label" style="font-size:0.76rem; margin-bottom:0.28rem;">Kode Ruang Pribadi (rahasia — simpan untuk perangkatmu sendiri)</span>
        <div class="sync-code-box">
          <span class="sync-code-value" id="sync-code-display">${escapeHtml(displayCode)}</span>
          <div class="action-row" style="gap:0.3rem; flex-shrink:0;">
            <button type="button" class="btn btn-ghost btn-xs" id="sync-btn-toggle-mask">${state.syncUiRevealed ? 'Sembunyikan' : 'Tampilkan'}</button>
            <button type="button" class="btn btn-secondary btn-xs" id="sync-btn-copy-code">${ICONS.copy} Salin</button>
          </div>
        </div>
      </div>

      <div class="action-row">
        <button type="button" class="btn btn-primary btn-sm" id="sync-btn-copy-link">
          ${ICONS.link} Salin Tautan Pairing 1-Klik
        </button>
        <button type="button" class="btn btn-secondary btn-sm" id="sync-btn-now" ${isBusy ? 'disabled' : ''}>
          ${ICONS.refresh} ${isBusy ? 'Menyinkron...' : 'Sinkron Sekarang'}
        </button>
        <button type="button" class="btn btn-danger-ghost btn-xs" id="sync-btn-disconnect" style="margin-left:auto;">
          Putuskan
        </button>
      </div>

      <p class="field-hint" style="margin:0;">
        Kirim <strong>Tautan Pairing 1-Klik</strong> ke HP (via WhatsApp/AirDrop) lalu buka — HP langsung otomatis tersambung ke rak yang sama. File PDF &amp; EPUB &gt;700 KB tetap disimpan lokal; progres baca, rak, sorotan, dan catatan ikut tersinkron.
      </p>
    </div>
  `;

  hostEl.querySelector('#sync-btn-toggle-mask')?.addEventListener('click', () => {
    state.syncUiRevealed = !state.syncUiRevealed;
    renderSyncPanel(hostEl);
  });

  hostEl.querySelector('#sync-btn-copy-code')?.addEventListener('click', () => {
    copyTextToClipboard(sync.syncCode, 'Kode Ruang disalin ke clipboard.');
  });

  hostEl.querySelector('#sync-btn-copy-link')?.addEventListener('click', () => {
    const pairingUrl = buildPairingUrl(sync.syncCode);
    copyTextToClipboard(pairingUrl, 'Tautan Pairing 1-Klik disalin! Buka tautan ini di HP / MacBook.');
  });

  hostEl.querySelector('#sync-btn-now')?.addEventListener('click', async () => {
    try {
      await syncNow();
      await refreshData();
      renderCurrentView();
      showToast('Sinkronisasi selesai — seluruh data terbaru.');
    } catch (err) {
      showToast(err.message || 'Gagal menyinkronkan sekarang.');
    }
  });

  hostEl.querySelector('#sync-btn-disconnect')?.addEventListener('click', () => {
    if (!window.confirm('Putuskan sinkronisasi di perangkat ini? Semua buku dan catatan tetap aman tersimpan secara lokal.')) return;
    disconnectSync();
    state.prefs = loadPrefs();
    state.syncUiRevealed = false;
    showToast('Sinkronisasi diputuskan. Data lokal tetap aman.');
  });
}

// ============================================================================
// Integrasi Google Drive (Impor Buku, Unduh Buku Tersinkron, & Auto-Backup PDF/EPUB)
// ============================================================================
async function maybeAutoBackupFileToDrive(file, savedBook) {
  const drive = getDriveState();
  if (!drive.sessionActive || !drive.autoBackup || !file || !savedBook?.id || savedBook.driveFileId) {
    return;
  }
  try {
    const uploaded = await uploadBookFileToDrive(file, file.name, file.type, { interactive: false });
    if (!uploaded?.id) return;
    const latest = state.books.find((b) => b.id === savedBook.id) || savedBook;
    const updated = await saveBook({
      ...latest,
      driveFileId: uploaded.id,
      driveFileName: uploaded.name || file.name,
    });
    const idx = state.books.findIndex((b) => b.id === updated.id);
    if (idx !== -1) state.books[idx] = updated;
    pushBook(updated);
    showToast(`"${updated.title}" juga tersimpan di Google Drive (folder Perpus Impi).`);
  } catch {
    // Non-fatal: buku tetap tersimpan aman secara lokal
  }
}

async function downloadSyncedBookFromDrive(book) {
  if (!book?.driveFileId) {
    throw new Error('Buku ini belum memiliki tautan berkas di Google Drive.');
  }
  const fallbackName =
    book.driveFileName || `${book.title || 'buku'}.${book.format === 'pdf' ? 'pdf' : 'epub'}`;
  const file = await downloadDriveBookFile(book.driveFileId, fallbackName);
  const { book: parsed, binaryBlob } = await importLocalFile(file);

  const hydrated = {
    ...book,
    chapters: book.format === 'pdf' ? [] : parsed.chapters,
    chaptersOmitted: false,
    coverUrl: book.coverUrl || parsed.coverUrl || '',
    driveFileId: book.driveFileId,
    driveFileName: file.name || fallbackName,
  };

  const saved = await saveBook(hydrated, binaryBlob, { fromSync: true });
  const idx = state.books.findIndex((b) => b.id === saved.id);
  if (idx !== -1) state.books[idx] = saved;
  else state.books.unshift(saved);
  showToast(`"${saved.title}" selesai diunduh dari Google Drive!`);
  return saved;
}

async function importBookFromDriveFile(fileObj) {
  const existing = state.books.find((b) => b.driveFileId === fileObj.id);
  if (existing) {
    closeModal();
    reader.open(existing);
    return;
  }

  showToast(`Mengunduh "${fileObj.name}" dari Google Drive...`);
  const file = await downloadDriveBookFile(fileObj.id, fileObj.name, fileObj.mimeType);
  const { book, binaryBlob } = await importLocalFile(file);
  book.driveFileId = fileObj.id;
  book.driveFileName = fileObj.name;
  book.sourceLabel = `${book.sourceLabel || 'Buku'} · Drive`;

  const saved = await saveBook(book, binaryBlob);
  pushBook(saved);
  await refreshData();
  closeModal();
  setActiveNav('library');
  showToast(`"${saved.title}" diimpor dari Google Drive!`);
  reader.open(saved);
}

function launchGoogleDriveBrowser() {
  openGoogleDriveModal(modalRootEl, {
    getBooks: () => state.books,
    getAutoBackup: () => state.prefs.gdriveAutoBackup !== false,
    onToggleAutoBackup: (enabled) => {
      state.prefs = savePrefs({ gdriveAutoBackup: enabled }, { fromSync: true });
      showToast(
        enabled
          ? 'Auto-backup PDF/EPUB baru ke Google Drive aktif.'
          : 'Auto-backup ke Google Drive dimatikan.'
      );
    },
    onImportDriveFile: (fileObj) => importBookFromDriveFile(fileObj),
    onOpenExistingBook: (bookId) => openBookById(bookId),
    onDriveStateChanged: () => {
      state.prefs = loadPrefs();
    },
    closeModal,
    showToast,
  });
}

function renderDrivePanel(hostEl) {
  const drive = getDriveState();
  const badgeClass = drive.sessionActive ? 'is-connected' : '';
  const badgeText = drive.sessionActive
    ? 'Sesi Aktif'
    : drive.connected
      ? 'Siap Disambungkan'
      : 'Belum Terhubung';

  hostEl.innerHTML = `
    <div class="sync-card">
      <div class="sync-card-head">
        <h3 class="sync-card-title">${ICONS.drive} Google Drive Pribadi</h3>
        <span class="sync-status-badge ${badgeClass}">${escapeHtml(badgeText)}</span>
      </div>
      <p class="field-hint" style="margin:0;">
        ${drive.email
          ? `Akun: <strong style="color:var(--ink);">${escapeHtml(drive.email)}</strong>. Impor EPUB/PDF langsung dari Google Drive &amp; bagikan file besar antara MacBook dan HP.`
          : 'Ambil koleksi ebook (.epub, .pdf, .txt, .md) dari Google Drive kamu dan simpan otomatis file besar ke folder "Perpus Impi" di Drive.'}
      </p>
      <label class="gdrive-check-row">
        <input type="checkbox" id="s-gd-autobackup" ${drive.autoBackup ? 'checked' : ''} />
        <span>Simpan otomatis PDF &amp; EPUB yang diunggah ke folder <strong>"Perpus Impi"</strong> di Drive</span>
      </label>
      <div class="action-row">
        <button type="button" class="btn btn-primary btn-sm" id="s-gd-open">
          ${ICONS.drive} ${drive.sessionActive ? 'Buka Koleksi di Drive' : 'Hubungkan &amp; Buka Drive'}
        </button>
        ${drive.connected ? `
          <button type="button" class="btn btn-danger-ghost btn-xs" id="s-gd-disconnect" style="margin-left:auto;">
            Putuskan
          </button>
        ` : ''}
      </div>
    </div>
  `;

  hostEl.querySelector('#s-gd-autobackup')?.addEventListener('change', (e) => {
    state.prefs = savePrefs({ gdriveAutoBackup: Boolean(e.target.checked) }, { fromSync: true });
    showToast(e.target.checked ? 'Auto-backup ke Google Drive aktif.' : 'Auto-backup ke Google Drive dimatikan.');
  });

  hostEl.querySelector('#s-gd-open')?.addEventListener('click', () => {
    launchGoogleDriveBrowser();
  });

  hostEl.querySelector('#s-gd-disconnect')?.addEventListener('click', () => {
    if (!window.confirm('Putuskan koneksi Google Drive dari Perpus Impi?')) return;
    disconnectGoogleDrive();
    state.prefs = loadPrefs();
    renderDrivePanel(hostEl);
    showToast('Koneksi Google Drive diputuskan.');
  });
}

function openSettingsModal() {
  showModal(`
    <div class="modal-head">
      <div>
        <h2 class="modal-title">Pengaturan, Sinkron &amp; Cadangan</h2>
        <p style="margin:0.2rem 0 0; font-size:0.84rem; color:var(--ink-muted);">Perpus Impi bekerja 100% tanpa login. Aktifkan Sinkron Otomatis atau Google Drive kapan saja.</p>
      </div>
      <button class="btn btn-ghost btn-icon" data-close-modal aria-label="Tutup">${ICONS.close}</button>
    </div>

    <div class="form-stack">
      <div id="sync-panel-host"></div>
      <div id="gdrive-panel-host"></div>

      <div style="padding-top:0.85rem; border-top:1px solid var(--border);">
        <span class="field-label">Suasana Warna Utama</span>
        <div class="seg-group">
          <button class="seg-btn ${state.prefs.theme === 'paper' ? 'is-active' : ''}" data-s-theme="paper">Kertas Hangat</button>
          <button class="seg-btn ${state.prefs.theme === 'sepia' ? 'is-active' : ''}" data-s-theme="sepia">Sepia Senja</button>
          <button class="seg-btn ${state.prefs.theme === 'night' ? 'is-active' : ''}" data-s-theme="night">Malam Teduh</button>
        </div>
      </div>

      <div style="padding-top:0.85rem; border-top:1px solid var(--border);">
        <span class="field-label">Penerjemah Bacaan (Kata, Kalimat, Paragraf &amp; Bilingual)</span>
        <p class="field-hint" id="s-tr-cap-hint" style="margin-top:0; margin-bottom:0.65rem;">
          Mode <strong>Otomatis</strong> 100% gratis tanpa API key (memakai Chrome AI offline bila tersedia, dengan cadangan Terjemahan Web &amp; MyMemory).
        </p>
        <div class="seg-group" style="margin-bottom:0.65rem;">
          <button type="button" class="seg-btn ${(state.prefs.translationEngine || 'auto') === 'auto' ? 'is-active' : ''}" data-s-tr-engine="auto">Otomatis (Gratis)</button>
          <button type="button" class="seg-btn ${state.prefs.translationEngine === 'gemini' ? 'is-active' : ''}" data-s-tr-engine="gemini">Gemini AI (API Key)</button>
        </div>
        <div style="margin-bottom:0.65rem;">
          <label class="field-label" for="s-gemini-key">Gemini API Key (Opsional · Gaya Bahasa Sastra)</label>
          <input type="password" id="s-gemini-key" class="input" value="${escapeHtml(state.prefs.geminiApiKey || '')}" placeholder="Opsional — tempel Gemini API key untuk terjemahan buku yang lebih luwes" />
          <p class="field-hint">
            Gratis di <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer" style="color:var(--accent); text-decoration:underline;">Google AI Studio ↗</a> (memakai model <code>gemini-3.5-flash-lite</code>). Disimpan hanya di perangkat ini (tidak ikut sinkron cloud atau cadangan JSON).
          </p>
        </div>
        <div class="action-row" style="justify-content:space-between;">
          <select id="s-tr-dir" class="select" style="max-width:230px;">
            <option value="en-id" ${(state.prefs.translationDirection || 'en-id') === 'en-id' ? 'selected' : ''}>Inggris → Indonesia</option>
            <option value="auto-id" ${state.prefs.translationDirection === 'auto-id' ? 'selected' : ''}>Deteksi Otomatis → Indonesia</option>
            <option value="id-en" ${state.prefs.translationDirection === 'id-en' ? 'selected' : ''}>Indonesia → Inggris</option>
          </select>
          <button type="button" class="btn btn-ghost btn-xs" id="s-clear-tr-cache">Bersihkan Cache Terjemahan</button>
        </div>
      </div>

      <div style="padding-top:0.85rem; border-top:1px solid var(--border);">
        <label class="field-label" for="s-gbooks-key">Google Books API Key (Opsional)</label>
        <input type="password" id="s-gbooks-key" class="input" value="${escapeHtml(state.prefs.googleBooksApiKey || '')}" placeholder="Opsional — untuk kuota pencarian Google Books yang lebih lega" />
        <p class="field-hint">Disimpan hanya di browser perangkat ini (tidak ikut disinkronkan). Wikisource, Project Gutenberg, dan Open Library tetap berfungsi tanpa API key.</p>
      </div>

      <div style="padding-top:0.85rem; border-top:1px solid var(--border);">
        <span class="field-label">Pasang sebagai Aplikasi di HP / Laptop (PWA)</span>
        <p class="field-hint" style="margin-top:0; margin-bottom:0.65rem;">
          ${isStandalonePwa()
            ? 'Perpus Impi sudah terpasang sebagai aplikasi mandiri dan siap dipakai secara offline.'
            : deferredInstallPrompt
              ? 'Klik tombol di bawah untuk langsung memasang ikon Perpus Impi ke layar utama perangkatmu.'
              : 'Di Android (Chrome): ketuk ⋮ → Tambah ke Layar Utama / Install app. Di iPhone (Safari): ketuk Bagikan (↑) → Tambah ke Layar Utama.'}
        </p>
        ${deferredInstallPrompt && !isStandalonePwa()
          ? `<button class="btn btn-primary btn-sm" id="s-install-pwa">${ICONS.download} Pasang Perpus Impi</button>`
          : ''}
      </div>

      <div style="padding-top:0.85rem; border-top:1px solid var(--border);">
        <span class="field-label">Cadangkan &amp; Pulihkan Data Manual (JSON)</span>
        <p class="field-hint" style="margin-top:0; margin-bottom:0.65rem;">Unduh seluruh daftar rak, progres baca, teks EPUB, kutipan, catatan, dan tautan kustom sebagai arsip cadangan lokal.</p>
        <div class="action-row">
          <button class="btn btn-secondary btn-sm" id="s-export-json">${ICONS.download} Cadangkan JSON</button>
          <button class="btn btn-secondary btn-sm" id="s-import-json">${ICONS.upload} Pulihkan JSON</button>
        </div>
      </div>

      <div class="action-row" style="justify-content:flex-end; padding-top:0.65rem; border-top:1px solid var(--border);">
        <button class="btn btn-secondary btn-sm" id="s-save-close">Simpan &amp; Tutup</button>
      </div>
    </div>
  `);

  const syncHost = modalRootEl.querySelector('#sync-panel-host');
  if (syncHost) renderSyncPanel(syncHost);
  const gdriveHost = modalRootEl.querySelector('#gdrive-panel-host');
  if (gdriveHost) renderDrivePanel(gdriveHost);

  getTranslatorCapabilities()
    .then((cap) => {
      const hintEl = modalRootEl.querySelector('#s-tr-cap-hint');
      if (!hintEl) return;
      if (cap.chromeBuiltInSupported) {
        hintEl.innerHTML =
          'Peramban ini mendukung <strong>Chrome Built-in Translator (Offline &amp; Tanpa Batas)</strong> dengan cadangan otomatis Terjemahan Web gratis.';
      }
    })
    .catch(() => {});

  modalRootEl.querySelector('#s-install-pwa')?.addEventListener('click', () => triggerPwaInstall());

  modalRootEl.querySelectorAll('[data-s-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      updatePrefs({ theme: btn.dataset.sTheme });
      openSettingsModal();
    });
  });

  let explicitEngineChoice = null;
  const hadGeminiKey = Boolean(state.prefs.geminiApiKey);
  modalRootEl.querySelectorAll('[data-s-tr-engine]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const eng = btn.dataset.sTrEngine;
      explicitEngineChoice = eng;
      updatePrefs({ translationEngine: eng });
      modalRootEl.querySelectorAll('[data-s-tr-engine]').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.sTrEngine === eng);
      });
    });
  });

  modalRootEl.querySelector('#s-clear-tr-cache')?.addEventListener('click', async () => {
    await clearTranslationCache();
    showToast('Cache terjemahan lokal dibersihkan.');
  });

  modalRootEl.querySelector('#s-export-json').addEventListener('click', async () => {
    const payload = await exportBackupJSON();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `perpus-impi-cadangan-${new Date().toISOString().slice(0, 10)}.json`);
    showToast('File cadangan JSON berhasil diunduh.');
  });

  modalRootEl.querySelector('#s-import-json').addEventListener('click', () => {
    backupFileInput.click();
  });

  modalRootEl.querySelector('#s-save-close').addEventListener('click', () => {
    const key = modalRootEl.querySelector('#s-gbooks-key').value.trim();
    const geminiKey = modalRootEl.querySelector('#s-gemini-key')?.value.trim() || '';
    const trDir = modalRootEl.querySelector('#s-tr-dir')?.value || 'en-id';
    const nextPrefs = {
      googleBooksApiKey: key,
      geminiApiKey: geminiKey,
      translationDirection: trDir,
    };
    if (!hadGeminiKey && geminiKey && explicitEngineChoice !== 'auto') {
      nextPrefs.translationEngine = 'gemini';
    } else if (!geminiKey && state.prefs.translationEngine === 'gemini') {
      nextPrefs.translationEngine = 'auto';
    }
    updatePrefs(nextPrefs);
    closeModal();
    showToast(
      nextPrefs.translationEngine === 'gemini' && !hadGeminiKey
        ? 'Pengaturan disimpan. Penerjemah Gemini AI diaktifkan!'
        : 'Pengaturan disimpan.'
    );
  });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportHighlightsMarkdown() {
  const lines = ['# Catatan & Kutipan — Perpus Impi', `Diekspor: ${new Date().toLocaleDateString('id-ID')}`, ''];
  const grouped = new Map();
  for (const h of state.highlights) {
    const key = h.bookTitle || 'Catatan Lepas';
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(h);
  }
  for (const [title, list] of grouped.entries()) {
    lines.push(`## ${title}`, '');
    for (const h of list) {
      lines.push(`> ${h.quote}`);
      if (h.note) lines.push(`> — *Catatan:* ${h.note}`);
      lines.push('');
    }
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown; charset=utf-8' });
  downloadBlob(blob, `catatan-perpus-impi-${new Date().toISOString().slice(0, 10)}.md`);
  showToast('Catatan diekspor ke Markdown (.md).');
}

// ============================================================================
// File Upload, Folder Fallback & Drag-and-Drop Handling
// ============================================================================
async function handleImportedFiles(fileList) {
  const files = [...(fileList || [])];
  if (files.length === 0) return;

  const nextSigs = [...(state.prefs.importedSignatures || [])];
  let lastImported = null;
  for (const file of files) {
    try {
      showToast(`Memproses "${file.name}"...`);
      const { book, binaryBlob } = await importLocalFile(file);
      const saved = await saveBook(book, binaryBlob);
      pushBook(saved);
      maybeAutoBackupFileToDrive(file, saved);
      nextSigs.push(fileSignature(file));
      lastImported = saved;
    } catch (err) {
      showToast(err.message || `Gagal mengimpor ${file.name}`);
    }
  }

  if (lastImported) {
    updatePrefs({ importedSignatures: nextSigs.slice(-500) });
    await refreshData();
    setActiveNav('library');
    showToast(`"${lastImported.title}" siap dibaca di Perpus Impi!`);
    if (files.length === 1) {
      reader.open(lastImported);
    }
  }
}

bookFileInput.addEventListener('change', () => {
  handleImportedFiles(bookFileInput.files);
  bookFileInput.value = '';
});

folderFileInput.addEventListener('change', async () => {
  const files = folderFileInput.files;
  if (!files || files.length === 0) return;
  const { files: newOnes } = filterNewFilesFromList(files, state.prefs.importedSignatures || []);
  folderFileInput.value = '';
  await importDeduplicatedBatch(newOnes, 'folder pilihan', false);
});

backupFileInput.addEventListener('change', async () => {
  const file = backupFileInput.files?.[0];
  backupFileInput.value = '';
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const stats = await importBackupJSON(parsed);
    state.prefs = loadPrefs();
    applyTheme(state.prefs.theme);
    await refreshData();
    closeModal();
    renderCurrentView();
    if (getSyncState().enabled) {
      syncNow().catch(() => {});
    }
    showToast(`Berhasil memulihkan ${stats.booksCount} buku & ${stats.highlightsCount} kutipan.`);
  } catch (err) {
    showToast(err.message || 'File cadangan tidak valid.');
  }
});

let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
  dragDepth++;
  dropCurtainEl.classList.remove('is-hidden');
});
window.addEventListener('dragover', (e) => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropCurtainEl.classList.add('is-hidden');
});
window.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.files?.length) return;
  e.preventDefault();
  dragDepth = 0;
  dropCurtainEl.classList.add('is-hidden');
  handleImportedFiles(e.dataTransfer.files);
});

// ============================================================================
// PWA Offline Registration & Native Install Prompt
// ============================================================================
let deferredInstallPrompt = null;

function isStandalonePwa() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

async function triggerPwaInstall() {
  if (!deferredInstallPrompt) return;
  const promptEvent = deferredInstallPrompt;
  deferredInstallPrompt = null;
  document.getElementById('btn-install-pwa')?.classList.add('is-hidden');
  promptEvent.prompt();
  try {
    const choice = await promptEvent.userChoice;
    if (choice?.outcome === 'accepted') {
      showToast('Perpus Impi sedang dipasang ke perangkatmu!');
      closeModal();
    }
  } catch {
    // ignore
  }
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (!isStandalonePwa()) {
    document.getElementById('btn-install-pwa')?.classList.remove('is-hidden');
  }
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  document.getElementById('btn-install-pwa')?.classList.add('is-hidden');
  showToast('Perpus Impi berhasil terpasang sebagai aplikasi!');
});

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const doReg = () => navigator.serviceWorker.register('./sw.js').catch(() => {});
  if (document.readyState === 'complete') doReg();
  else window.addEventListener('load', doReg, { once: true });
}

// ============================================================================
// Bootstrap App
// ============================================================================
function wireStaticChrome() {
  document.getElementById('icon-top-upload').innerHTML = ICONS.upload;
  document.getElementById('icon-settings').innerHTML = ICONS.settings;
  const installIcon = document.getElementById('icon-install-pwa');
  if (installIcon) installIcon.innerHTML = ICONS.download;
  document.getElementById('btn-install-pwa')?.addEventListener('click', triggerPwaInstall);
  document.getElementById('btn-sync-status')?.addEventListener('click', openSettingsModal);

  document.querySelectorAll('[data-icon]').forEach((el) => {
    const iconName = el.dataset.icon;
    if (ICONS[iconName]) el.innerHTML = ICONS[iconName];
  });

  document.getElementById('brand-home').addEventListener('click', (e) => {
    e.preventDefault();
    setActiveNav('library');
  });

  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => setActiveNav(btn.dataset.nav));
  });

  document.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      updatePrefs({ theme: btn.dataset.setTheme });
      const label = btn.dataset.setTheme === 'paper' ? 'Kertas Hangat' : btn.dataset.setTheme === 'sepia' ? 'Sepia Senja' : 'Malam Teduh';
      showToast(`Suasana warna: ${label}`);
    });
  });

  document.getElementById('btn-top-upload').addEventListener('click', () => bookFileInput.click());
  document.getElementById('btn-open-settings').addEventListener('click', openSettingsModal);
}

async function boot() {
  registerServiceWorker();
  wireStaticChrome();
  applyTheme(state.prefs.theme);

  setSyncCallbacks({
    onStatusChange: (syncState) => {
      updateSyncStatusUI(syncState);
    },
    onRemoteDataChanged: async ({ booksChanged, highlightsChanged, prefsChanged }) => {
      if (prefsChanged) {
        state.prefs = loadPrefs();
        applyTheme(state.prefs.theme);
      }
      if (booksChanged || highlightsChanged) {
        await refreshData();
        renderCurrentView();
      }
    },
  });

  // Tangkap tautan pairing 1-klik (?sync=IMPI-...) lalu bersihkan segera dari bilah alamat
  let pairingCodeFromUrl = '';
  try {
    const url = new URL(window.location.href);
    const rawSync = url.searchParams.get('sync');
    if (rawSync) {
      pairingCodeFromUrl = normalizeSyncCode(rawSync);
      url.searchParams.delete('sync');
      const cleanSearch = url.searchParams.toString();
      const cleanUrl = `${url.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${url.hash}`;
      window.history.replaceState({}, document.title, cleanUrl);
    }
  } catch {
    // abaikan jika URL tidak standar
  }

  await initLibrary();
  const savedHandle = await getSavedFolderHandle();
  if (savedHandle) {
    state.watchFolderHandle = savedHandle;
    state.watchFolderConnected = true;
  }
  await refreshData();
  renderCurrentView();
  updateSyncStatusUI(getSyncState());

  // Mulai koneksi sinkronisasi di latar belakang agar tampilan lokal langsung siap tanpa menunggu jaringan
  if (pairingCodeFromUrl) {
    showToast('Menghubungkan Ruang Sinkron dari tautan pairing...');
    connectSync(pairingCodeFromUrl)
      .then(() => {
        state.prefs = loadPrefs();
        showToast('Berhasil tersambung! Rak buku, progres baca, & catatan kini otomatis sinkron.');
      })
      .catch((err) => {
        showToast(err.message || 'Gagal menghubungkan tautan pairing.');
        openSettingsModal();
      });
  } else if (state.prefs.syncEnabled && state.prefs.syncCode) {
    connectSync(state.prefs.syncCode).catch(() => {});
  }
}

boot().catch((err) => {
  console.error('Gagal memuat Perpus Impi:', err);
  mainEl.innerHTML = `<div class="empty-state"><h3>Terjadi kendala saat memuat Perpus Impi</h3><p>${escapeHtml(err.message)}</p></div>`;
});
