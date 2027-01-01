// Tampilan Rak Buku Pribadi Perpus Impi
// Dilengkapi Smart Store Launcher (layanan berbayar, toko DRM-free, & shortcut kustom), Kartu Konfirmasi Kembali dari Toko, dan Pindai Folder Otomatis.

import { ICONS, escapeHtml, renderCoverMarkup } from './icons.js';
import { PAID_SERVICES, DRM_FREE_SERVICES, getServiceById } from '../data/providers.js';

function getWarmGreeting() {
  const hour = new Date().getHours();
  if (hour >= 4 && hour < 11) return 'Selamat pagi di Perpus Impi';
  if (hour >= 11 && hour < 15) return 'Selamat siang di Perpus Impi';
  if (hour >= 15 && hour < 18) return 'Selamat sore di Perpus Impi';
  return 'Selamat malam di Perpus Impi';
}

function getFormatBadge(book) {
  if (book.format === 'external') {
    const svc = getServiceById(book.serviceId);
    const short = svc ? svc.shortName : (book.sourceLabel || 'Eksternal');
    if (book.ownership === 'purchased') return `Dibeli · ${short}`;
    if (book.ownership === 'borrowed') return `Pinjam · ${short}`;
    if (book.ownership === 'wishlist') return `Wishlist · ${short}`;
    return short;
  }
  if (book.format === 'pdf') return 'PDF';
  if (book.format === 'epub') return 'EPUB';
  if (book.sourceType === 'wikisource') return 'Wikisource';
  if (book.sourceType === 'gutenberg') return 'Gutenberg';
  return '';
}

function shelfLabel(shelf) {
  if (shelf === 'reading') return 'Sedang dibaca';
  if (shelf === 'want') return 'Ingin dibaca';
  if (shelf === 'finished') return 'Selesai';
  return 'Koleksi';
}

export function renderReturnStoreCard(visit, watchFolderName) {
  if (!visit) return '';
  const isBorrow = visit.serviceId === 'ipusnas';
  const isDrmFree = Boolean(visit.isDrmFree);
  const primaryActionLabel = isBorrow
    ? `Masuk Rak · Dipinjam (${visit.serviceShortName})`
    : `Masuk Rak · Sudah Dibeli (${visit.serviceShortName})`;

  return `
    <section class="return-store-card" id="return-store-card" aria-label="Konfirmasi setelah mengunjungi toko buku">
      <div class="return-store-head">
        <div>
          <span class="pill ${isDrmFree ? 'pill-sage' : 'pill-accent'}">Baru kembali dari ${escapeHtml(visit.serviceName)}</span>
          <h2 class="return-store-title">${
            isDrmFree
              ? `Sudah mengunduh file EPUB / PDF dari ${escapeHtml(visit.serviceName)}?`
              : `Sudah jadi ${isBorrow ? 'meminjam' : 'membeli'} buku di ${escapeHtml(visit.serviceName)}?`
          }</h2>
        </div>
        <button class="btn btn-ghost btn-icon" id="ret-dismiss-btn" title="Tutup" aria-label="Lewati">${ICONS.close}</button>
      </div>

      <form id="ret-store-form">
        <div class="return-store-fields">
          <input
            type="text"
            class="input"
            id="ret-title"
            placeholder="Judul buku yang baru dibeli / dipinjam *"
            value="${escapeHtml(visit.queryTitle || '')}"
            required
          />
          <input
            type="text"
            class="input"
            id="ret-author"
            placeholder="Penulis (opsional)"
          />
          <input
            type="text"
            class="input"
            id="ret-price"
            placeholder="${isBorrow ? 'Masa pinjam (opsional)' : 'Harga / catatan (opsional)'}"
          />
        </div>

        <div class="action-row">
          <button type="submit" class="btn btn-primary btn-sm" id="ret-confirm-bought">
            ${ICONS.check} ${escapeHtml(primaryActionLabel)}
          </button>
          <button type="button" class="btn btn-secondary btn-sm" id="ret-save-wishlist">
            ${ICONS.plus} Simpan Wishlist
          </button>
          <button type="button" class="btn btn-secondary btn-sm" id="ret-scan-or-upload">
            ${watchFolderName ? `${ICONS.refresh} Pindai Folder "${escapeHtml(watchFolderName)}"` : `${ICONS.folder} Impor File DRM-Free`}
          </button>
          <button type="button" class="btn btn-ghost btn-sm" id="ret-skip-btn">Lewati</button>
        </div>
      </form>
    </section>
  `;
}

export function bindReturnStoreCard(container, handlers) {
  const form = container.querySelector('#ret-store-form');
  if (!form) return;

  const getFields = () => ({
    title: container.querySelector('#ret-title')?.value.trim() || '',
    author: container.querySelector('#ret-author')?.value.trim() || '',
    priceNote: container.querySelector('#ret-price')?.value.trim() || '',
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const fields = getFields();
    if (!fields.title) return;
    handlers.onConfirmStoreReturn('purchased', fields);
  });

  container.querySelector('#ret-save-wishlist')?.addEventListener('click', () => {
    const fields = getFields();
    if (!fields.title) {
      container.querySelector('#ret-title')?.focus();
      return;
    }
    handlers.onConfirmStoreReturn('wishlist', fields);
  });

  container.querySelector('#ret-scan-or-upload')?.addEventListener('click', () => {
    handlers.onScanOrConnectFolder();
  });

  container.querySelector('#ret-dismiss-btn')?.addEventListener('click', handlers.onDismissStoreReturn);
  container.querySelector('#ret-skip-btn')?.addEventListener('click', handlers.onDismissStoreReturn);
}

export function renderLibraryView(container, state, handlers) {
  const {
    books,
    highlights,
    libraryFilter,
    libraryQuery,
    launcherQuery,
    pendingStoreVisit,
    prefs,
    watchFolderConnected,
    isScanningFolder,
  } = state;

  const lastBook = books.find((b) => b.shelf === 'reading') || books[0] || null;
  const folderName = prefs.watchFolderName || '';

  const counts = {
    all: books.length,
    reading: books.filter((b) => b.shelf === 'reading').length,
    want: books.filter((b) => b.shelf === 'want').length,
    finished: books.filter((b) => b.shelf === 'finished').length,
    external: books.filter((b) => b.format === 'external').length,
  };

  const q = (libraryQuery || '').trim().toLowerCase();
  const filtered = books.filter((b) => {
    if (libraryFilter === 'reading' && b.shelf !== 'reading') return false;
    if (libraryFilter === 'want' && b.shelf !== 'want') return false;
    if (libraryFilter === 'finished' && b.shelf !== 'finished') return false;
    if (libraryFilter === 'external' && b.format !== 'external') return false;
    if (q) {
      const hay = `${b.title} ${b.author} ${b.sourceLabel || ''} ${b.priceNote || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const continueHtml = lastBook ? (() => {
    const pct = Math.max(0, Math.min(100, Math.round(lastBook.progress?.percent || 0)));
    const isExt = lastBook.format === 'external';
    const svc = isExt ? getServiceById(lastBook.serviceId) : null;
    return `
      <section class="continue-card" aria-label="Lanjutkan membaca">
        <div class="book-cover-wrap" data-open-book="${escapeHtml(lastBook.id)}" style="cursor:pointer;">
          ${renderCoverMarkup(lastBook, getFormatBadge(lastBook))}
        </div>
        <div>
          <div class="continue-kicker">${isExt ? `Tercatat dari ${escapeHtml(svc ? svc.name : lastBook.sourceLabel || 'Layanan Eksternal')}` : 'Lanjutkan Membaca'}</div>
          <h2 class="continue-title">${escapeHtml(lastBook.title)}</h2>
          <p class="continue-author">${escapeHtml(lastBook.author || 'Koleksi Pribadi')}${lastBook.priceNote ? ` · ${escapeHtml(lastBook.priceNote)}` : ''}</p>
          ${lastBook.description ? `<p class="continue-desc">${escapeHtml(lastBook.description)}</p>` : ''}
          <div class="progress-row">
            <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
            <span class="progress-label">${pct}% selesai</span>
          </div>
          <div class="action-row">
            ${isExt
              ? `<button class="btn btn-primary" data-open-book="${escapeHtml(lastBook.id)}">${ICONS.bookOpen} Kelola &amp; Catat</button>
                 ${lastBook.externalUrl ? `<a class="btn btn-secondary" href="${escapeHtml(lastBook.externalUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.external} Buka di ${escapeHtml(svc ? svc.shortName : 'Layanan')}</a>` : ''}`
              : `<button class="btn btn-primary" id="btn-continue-reading" data-open-book="${escapeHtml(lastBook.id)}">${ICONS.bookOpen} Lanjutkan Membaca</button>`
            }
            <button class="btn btn-ghost btn-sm" data-manage-book="${escapeHtml(lastBook.id)}">Detail Buku</button>
          </div>
        </div>
      </section>
    `;
  })() : '';

  container.innerHTML = `
    <div class="page-intro">
      <div>
        <h1 class="page-title">${getWarmGreeting()}</h1>
        <p class="page-lead">
          ${books.length} buku di rak pribadimu · ${highlights.length} kutipan &amp; catatan · tanpa login.
        </p>
      </div>
      <div class="action-row">
        <button class="btn btn-secondary btn-sm" id="btn-library-gdrive">
          ${ICONS.drive} Google Drive
        </button>
        <button class="btn btn-secondary btn-sm" id="btn-add-external-book">
          ${ICONS.plus} Catat Buku Layanan Lain
        </button>
        <button class="btn btn-primary btn-sm" id="btn-library-upload">
          ${ICONS.upload} Unggah EPUB / PDF
        </button>
      </div>
    </div>

    ${renderReturnStoreCard(pendingStoreVisit, watchFolderConnected ? folderName : '')}

    ${continueHtml}

    <!-- Smart Store Launcher + Watch Folder Otomatis -->
    <section class="launcher-panel" aria-label="Launcher toko buku digital dan pindai folder">
      <div class="launcher-head">
        <h2 class="launcher-title">${ICONS.store} Launcher Toko Buku Digital</h2>
        <span class="launcher-sub">Buka toko, beli/unduh buku, lalu kembali ke sini untuk langsung masuk rak.</span>
      </div>

      <div class="launcher-controls">
        <input
          type="search"
          class="input"
          id="smart-launcher-input"
          placeholder="Opsional: ketik judul buku yang dicari lalu klik tokonya (mis. Laut Bercerita)..."
          value="${escapeHtml(launcherQuery || '')}"
          aria-label="Judul buku untuk dibuka di toko digital"
        />
      </div>

      <div class="launcher-pills">
        ${PAID_SERVICES.map((svc) => `
          <button type="button" class="store-launch-btn" data-launch-store="${svc.id}" id="launch-${svc.id}">
            ${ICONS.external} <span>${escapeHtml(svc.shortName)}</span>
          </button>
        `).join('')}
      </div>

      <div class="launcher-group-label">
        <span class="launcher-group-dot" aria-hidden="true"></span>
        <span>Toko Bebas DRM (EPUB / PDF) &amp; Shortcut Kustom</span>
      </div>

      <div class="launcher-pills" style="margin-top:0.65rem;">
        ${DRM_FREE_SERVICES.map((svc) => `
          <button type="button" class="store-launch-btn is-drm-free" data-launch-store="${svc.id}" id="launch-${svc.id}">
            ${ICONS.external} <span>${escapeHtml(svc.shortName)}</span>
          </button>
        `).join('')}
        ${(prefs.customLinks || []).map((link) => `
          <button type="button" class="store-launch-btn is-custom" data-launch-custom="${escapeHtml(link.id)}" title="${escapeHtml(link.url)}">
            ${ICONS.external} <span>${escapeHtml(link.name)}</span>
          </button>
        `).join('')}
        <button type="button" class="store-launch-btn store-launch-add-btn" id="btn-launcher-add-store" title="Tambah shortcut toko / situs buku sendiri" aria-label="Tambah shortcut toko buku">
          ${ICONS.plus} <span>Tambah</span>
        </button>
      </div>

      <div class="watch-strip">
        <div class="watch-strip-info">
          ${ICONS.folder}
          ${watchFolderConnected && folderName
            ? `<span>Folder pantauan aktif: <strong style="color:var(--ink);">${escapeHtml(folderName)}</strong> — otomatis memindai file <code>.epub/.pdf</code> baru saat kamu kembali.</span>`
            : `<span>Punya ebook bebas-DRM? Hubungkan <strong>Folder Buku</strong> (mis. <em>Downloads</em>) agar file baru otomatis masuk rak tanpa duplikat.</span>`
          }
        </div>
        <div class="action-row">
          ${watchFolderConnected
            ? `<button type="button" class="btn btn-primary btn-xs" id="btn-watch-scan" ${isScanningFolder ? 'disabled' : ''}>${ICONS.refresh} ${isScanningFolder ? 'Memindai...' : 'Pindai Sekarang'}</button>
               <button type="button" class="btn btn-ghost btn-xs" id="btn-watch-disconnect">Putuskan</button>`
            : `<button type="button" class="btn btn-secondary btn-xs" id="btn-watch-connect">${ICONS.folder} Hubungkan / Pindai Folder</button>`
          }
        </div>
      </div>
    </section>

    <div class="shelf-toolbar">
      <div class="filter-tabs" role="tablist" aria-label="Filter rak buku">
        <button class="filter-tab ${libraryFilter === 'all' ? 'is-active' : ''}" data-shelf-filter="all">Semua (${counts.all})</button>
        <button class="filter-tab ${libraryFilter === 'reading' ? 'is-active' : ''}" data-shelf-filter="reading">Sedang Dibaca (${counts.reading})</button>
        <button class="filter-tab ${libraryFilter === 'want' ? 'is-active' : ''}" data-shelf-filter="want">Ingin Dibaca (${counts.want})</button>
        <button class="filter-tab ${libraryFilter === 'finished' ? 'is-active' : ''}" data-shelf-filter="finished">Selesai (${counts.finished})</button>
        <button class="filter-tab ${libraryFilter === 'external' ? 'is-active' : ''}" data-shelf-filter="external">Layanan Berbayar (${counts.external})</button>
      </div>

      <div class="search-inline">
        <span class="search-inline-icon">${ICONS.search}</span>
        <input
          type="search"
          class="input"
          id="library-search-input"
          placeholder="Cari di rak pribadi..."
          value="${escapeHtml(libraryQuery || '')}"
          aria-label="Cari di rak buku pribadi"
        />
      </div>
    </div>

    ${filtered.length === 0 ? `
      <div class="empty-state">
        <h3>Belum ada buku di bagian ini</h3>
        <p>Unggah berkas EPUB/PDF milikmu, cari buku gratis di Jelajah, atau catat buku yang sedang kamu baca di layanan berbayar.</p>
        <div class="action-row" style="justify-content:center; margin-top:1rem;">
          <button class="btn btn-primary btn-sm" id="btn-empty-upload">${ICONS.upload} Unggah Buku</button>
          <button class="btn btn-secondary btn-sm" id="btn-empty-gdrive">${ICONS.drive} Ambil dari Google Drive</button>
          <button class="btn btn-secondary btn-sm" id="btn-empty-explore">${ICONS.compass} Jelajah Katalog</button>
        </div>
      </div>
    ` : `
      <div class="book-grid" id="library-book-grid">
        ${filtered.map((book) => {
          const pct = Math.max(0, Math.min(100, Math.round(book.progress?.percent || 0)));
          return `
            <article class="book-card" data-open-book="${escapeHtml(book.id)}" tabindex="0" role="button" aria-label="Buka ${escapeHtml(book.title)}">
              <div class="book-cover-wrap">
                ${renderCoverMarkup(book, getFormatBadge(book))}
                ${pct > 0 ? `<div class="cover-progress-bar"><span style="width:${pct}%"></span></div>` : ''}
              </div>
              <div class="book-meta">
                <h3 class="book-title">${escapeHtml(book.title)}</h3>
                <span class="book-author">${escapeHtml(book.author || 'Koleksi Pribadi')}</span>
                <div class="book-foot">
                  <span class="pill">${shelfLabel(book.shelf)}${pct > 0 ? ` · ${pct}%` : ''}</span>
                  <button class="btn btn-ghost btn-xs" data-manage-book="${escapeHtml(book.id)}" title="Detail &amp; atur buku" aria-label="Atur ${escapeHtml(book.title)}">Atur</button>
                </div>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    `}

    <section class="drop-banner" aria-label="Area unggah buku pribadi">
      <div>
        <h3 class="drop-banner-title">Punya file buku sendiri atau koleksi di Google Drive?</h3>
        <p class="drop-banner-sub">Seret dan lepas file <strong>.epub, .pdf, .txt,</strong> atau <strong>.md</strong> ke layar ini, atau ambil langsung dari folder Google Drive pribadimu.</p>
      </div>
      <div class="action-row">
        <button class="btn btn-secondary btn-sm" id="btn-banner-gdrive">${ICONS.drive} Google Drive</button>
        <button class="btn btn-secondary btn-sm" id="btn-banner-upload">${ICONS.upload} Pilih File Buku</button>
      </div>
    </section>
  `;

  bindReturnStoreCard(container, handlers);

  const launcherInput = container.querySelector('#smart-launcher-input');
  launcherInput?.addEventListener('input', (e) => handlers.onLauncherQueryChange(e.target.value));

  container.querySelectorAll('[data-launch-store]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const qTitle = launcherInput?.value.trim() || '';
      handlers.onLaunchStore(btn.dataset.launchStore, qTitle);
    });
  });

  container.querySelectorAll('[data-launch-custom]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const qTitle = launcherInput?.value.trim() || '';
      handlers.onLaunchCustomLink(btn.dataset.launchCustom, qTitle);
    });
  });

  container.querySelector('#btn-launcher-add-store')?.addEventListener('click', handlers.onAddCustomLink);

  container.querySelector('#btn-watch-connect')?.addEventListener('click', handlers.onConnectWatchFolder);
  container.querySelector('#btn-watch-scan')?.addEventListener('click', handlers.onScanWatchFolder);
  container.querySelector('#btn-watch-disconnect')?.addEventListener('click', handlers.onDisconnectWatchFolder);

  container.querySelectorAll('[data-shelf-filter]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onFilterChange(btn.dataset.shelfFilter));
  });

  const searchInput = container.querySelector('#library-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => handlers.onQueryChange(e.target.value));
  }

  container.querySelectorAll('[data-manage-book]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onManageBook(btn.dataset.manageBook);
    });
  });

  container.querySelectorAll('[data-open-book]').forEach((el) => {
    el.addEventListener('click', () => handlers.onOpenBook(el.dataset.openBook));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handlers.onOpenBook(el.dataset.openBook);
      }
    });
  });

  container.querySelector('#btn-library-gdrive')?.addEventListener('click', handlers.onOpenGoogleDrive);
  container.querySelector('#btn-banner-gdrive')?.addEventListener('click', handlers.onOpenGoogleDrive);
  container.querySelector('#btn-empty-gdrive')?.addEventListener('click', handlers.onOpenGoogleDrive);
  container.querySelector('#btn-library-upload')?.addEventListener('click', handlers.onTriggerUpload);
  container.querySelector('#btn-banner-upload')?.addEventListener('click', handlers.onTriggerUpload);
  container.querySelector('#btn-empty-upload')?.addEventListener('click', handlers.onTriggerUpload);
  container.querySelector('#btn-empty-explore')?.addEventListener('click', () => handlers.onNavigate('explore'));
  container.querySelector('#btn-add-external-book')?.addEventListener('click', handlers.onAddExternalBook);
}
