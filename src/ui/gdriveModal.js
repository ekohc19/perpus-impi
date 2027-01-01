// Modal Peramban Google Drive untuk Perpus Impi
// Memungkinkan pengguna menelusuri semua file buku (.epub, .pdf, .txt, .md, .html) di Google Drive,
// menjelajahi folder, melihat folder khusus "Perpus Impi", dan mengimpor langsung ke Rak Buku.

import { ICONS, escapeHtml } from './icons.js';
import {
  getDriveState,
  connectGoogleDrive,
  disconnectGoogleDrive,
  listDriveBooks,
  getFileExtBadge,
  formatFileSize,
} from '../lib/gdriveClient.js';

function formatShortDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

export function openGoogleDriveModal(modalRootEl, {
  getBooks,
  getAutoBackup,
  onToggleAutoBackup,
  onImportDriveFile,
  onOpenExistingBook,
  onDriveStateChanged,
  closeModal,
  showToast,
}) {
  const browser = {
    mode: 'all', // 'all' | 'app-folder' | 'folders'
    query: '',
    breadcrumbs: [{ id: 'root', name: 'Drive Saya' }],
    folders: [],
    files: [],
    nextPageToken: '',
    loading: false,
    error: '',
    importingId: '',
  };

  let searchTimer = null;

  function currentFolderId() {
    return browser.breadcrumbs[browser.breadcrumbs.length - 1]?.id || 'root';
  }

  async function fetchCurrentView(append = false) {
    browser.loading = true;
    browser.error = '';
    render();
    try {
      const res = await listDriveBooks({
        mode: browser.mode,
        folderId: currentFolderId(),
        query: browser.query,
        pageToken: append ? browser.nextPageToken : '',
      });
      if (append) {
        browser.folders = [...browser.folders, ...res.folders];
        browser.files = [...browser.files, ...res.files];
      } else {
        browser.folders = res.folders;
        browser.files = res.files;
      }
      browser.nextPageToken = res.nextPageToken || '';
      onDriveStateChanged();
    } catch (err) {
      browser.error = err.message || 'Gagal memuat daftar buku dari Google Drive.';
    } finally {
      browser.loading = false;
      render();
    }
  }

  async function handleConnect({ prompt = null, hint = null } = {}) {
    browser.loading = true;
    browser.error = '';
    render();
    try {
      const stateAfter = await connectGoogleDrive({ prompt, hint });
      onDriveStateChanged();
      if (stateAfter.accountMismatch) {
        showToast(`Tersambung ke ${stateAfter.email}. Ketuk "Pindah ke ${stateAfter.preferredEmail}" untuk ganti akun.`);
      } else {
        showToast(`Google Drive terhubung (${stateAfter.email || stateAfter.preferredEmail})!`);
      }
      await fetchCurrentView(false);
    } catch (err) {
      browser.loading = false;
      browser.error = err.message || 'Gagal menghubungkan Google Drive.';
      render();
    }
  }

  function render() {
    const drive = getDriveState();
    const books = getBooks() || [];
    const booksByDriveId = new Map();
    for (const b of books) {
      if (b.driveFileId) booksByDriveId.set(b.driveFileId, b);
    }
    const autoBackup = getAutoBackup();

    const bodyHtml = !drive.sessionActive
      ? `
        <div class="gdrive-connect-box">
          <p style="margin:0; font-size:0.9rem; color:var(--ink-soft); line-height:1.55;">
            ${drive.connected && drive.email && !drive.accountMismatch
              ? `Akun <strong>${escapeHtml(drive.email)}</strong> siap disambungkan ulang untuk sesi ini agar kamu bisa membuka &amp; mengimpor buku langsung dari Drive.`
              : `Hubungkan Google Drive akun <strong>${escapeHtml(drive.preferredEmail)}</strong> untuk mengambil file buku (<strong>.epub, .pdf, .txt, .md</strong>) langsung di MacBook maupun HP.`}
          </p>
          ${drive.accountMismatch ? `
            <div class="sync-error-box">
              Sesi sebelumnya memakai <strong>${escapeHtml(drive.email)}</strong>. Klik tombol di bawah lalu pilih akun <strong>${escapeHtml(drive.preferredEmail)}</strong>.
            </div>
          ` : ''}
          ${browser.error ? `<div class="sync-error-box">${escapeHtml(browser.error)}</div>` : ''}
          <div class="action-row">
            <button type="button" class="btn btn-primary" id="gd-btn-connect" ${browser.loading ? 'disabled' : ''}>
              ${ICONS.drive} ${browser.loading ? 'Menghubungkan...' : `Hubungkan ${escapeHtml(drive.preferredEmail)}`}
            </button>
            <button type="button" class="btn btn-ghost btn-sm" id="gd-btn-switch" ${browser.loading ? 'disabled' : ''}>Pilih Akun Lain</button>
          </div>
          <label class="gdrive-check-row">
            <input type="checkbox" id="gd-chk-autobackup" ${autoBackup ? 'checked' : ''} />
            <span>Simpan otomatis file PDF &amp; EPUB yang diunggah ke folder <strong>"Perpus Impi"</strong> di Drive (agar mudah dibuka juga di HP)</span>
          </label>
          <p class="field-hint" style="margin:0;">
            Catatan: pastikan akun <strong>${escapeHtml(drive.preferredEmail)}</strong> sudah login di browser ini dan terdaftar di <em>Test users</em> proyek Google Cloud.
          </p>
        </div>
      `
      : `
        ${drive.accountMismatch ? `
          <div class="sync-error-box" style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:0.5rem;">
            <span>Saat ini terhubung ke <strong>${escapeHtml(drive.email)}</strong> (bukan <strong>${escapeHtml(drive.preferredEmail)}</strong>).</span>
            <button type="button" class="btn btn-primary btn-xs" id="gd-btn-switch-preferred">
              Pindah ke ${escapeHtml(drive.preferredEmail)}
            </button>
          </div>
        ` : ''}

        <div class="gdrive-toolbar">
          <div class="filter-tabs" role="tablist" aria-label="Tampilan Google Drive">
            <button type="button" class="filter-tab ${browser.mode === 'all' ? 'is-active' : ''}" data-gd-mode="all">Semua Buku</button>
            <button type="button" class="filter-tab ${browser.mode === 'app-folder' ? 'is-active' : ''}" data-gd-mode="app-folder">Folder Perpus Impi</button>
            <button type="button" class="filter-tab ${browser.mode === 'folders' ? 'is-active' : ''}" data-gd-mode="folders">Jelajah Folder</button>
          </div>
          <div class="gdrive-search-row">
            <input
              type="search"
              id="gd-search-input"
              class="input"
              placeholder="Cari judul atau nama berkas (.epub, .pdf, .txt)..."
              value="${escapeHtml(browser.query)}"
            />
            <button type="button" class="btn btn-secondary btn-sm" id="gd-btn-refresh" ${browser.loading ? 'disabled' : ''}>
              ${ICONS.refresh}
            </button>
          </div>
        </div>

        ${browser.mode === 'folders' ? `
          <div class="gdrive-breadcrumbs" aria-label="Lokasi folder">
            ${browser.breadcrumbs.map((crumb, idx) => `
              ${idx > 0 ? '<span class="gdrive-crumb-sep">/</span>' : ''}
              <button type="button" class="gdrive-crumb-btn ${idx === browser.breadcrumbs.length - 1 ? 'is-current' : ''}" data-gd-crumb="${idx}">
                ${escapeHtml(crumb.name)}
              </button>
            `).join('')}
          </div>
        ` : ''}

        ${browser.error ? `<div class="sync-error-box">${escapeHtml(browser.error)}</div>` : ''}

        <div class="gdrive-list" id="gd-file-list">
          ${browser.loading && browser.files.length === 0 && browser.folders.length === 0 ? `
            <div class="gdrive-empty">Memuat daftar buku dari Google Drive...</div>
          ` : browser.folders.length === 0 && browser.files.length === 0 ? `
            <div class="gdrive-empty">
              ${browser.mode === 'app-folder'
                ? 'Folder "Perpus Impi" di Google Drive masih kosong. Unggah buku PDF/EPUB baru atau taruh file ebook ke folder tersebut di Drive.'
                : 'Belum ada file buku (.epub, .pdf, .txt, .md) ditemukan di sini.'}
            </div>
          ` : `
            ${browser.folders.map((folder) => `
              <div class="gdrive-row is-folder" data-gd-open-folder="${escapeHtml(folder.id)}" data-gd-folder-name="${escapeHtml(folder.name)}" role="button" tabindex="0">
                <span class="gdrive-item-icon">${ICONS.folder}</span>
                <div class="gdrive-item-meta">
                  <div class="gdrive-item-name">${escapeHtml(folder.name)}</div>
                  <div class="gdrive-item-sub">Folder Google Drive</div>
                </div>
                <span class="btn btn-ghost btn-xs">Buka →</span>
              </div>
            `).join('')}

            ${browser.files.map((file) => {
              const badge = getFileExtBadge(file.name, file.mimeType);
              const sizeStr = formatFileSize(file.size);
              const dateStr = formatShortDate(file.modifiedTime);
              const existingBook = booksByDriveId.get(file.id);
              const isBusy = browser.importingId === file.id;
              return `
                <div class="gdrive-row">
                  <span class="gdrive-file-badge badge-${badge.toLowerCase()}">${badge}</span>
                  <div class="gdrive-item-meta">
                    <div class="gdrive-item-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</div>
                    <div class="gdrive-item-sub">
                      ${[sizeStr, dateStr, existingBook ? 'Sudah di Rak' : ''].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <div class="action-row" style="flex-shrink:0;">
                    ${existingBook
                      ? `<button type="button" class="btn btn-secondary btn-xs" data-gd-open-book="${escapeHtml(existingBook.id)}">${ICONS.bookOpen} Buka</button>`
                      : `<button type="button" class="btn btn-primary btn-xs" data-gd-import="${escapeHtml(file.id)}" ${isBusy ? 'disabled' : ''}>
                           ${isBusy ? 'Mengimpor...' : `${ICONS.download} Impor`}
                         </button>`
                    }
                  </div>
                </div>
              `;
            }).join('')}
          `}
        </div>

        ${browser.nextPageToken ? `
          <div style="text-align:center;">
            <button type="button" class="btn btn-ghost btn-sm" id="gd-btn-more" ${browser.loading ? 'disabled' : ''}>
              ${browser.loading ? 'Memuat...' : 'Muat lebih banyak'}
            </button>
          </div>
        ` : ''}

        <div class="gdrive-footer">
          <label class="gdrive-check-row">
            <input type="checkbox" id="gd-chk-autobackup" ${autoBackup ? 'checked' : ''} />
            <span>Simpan otomatis PDF &amp; EPUB baru ke folder <strong>"Perpus Impi"</strong> di Drive</span>
          </label>
          <div class="action-row" style="justify-content:space-between; width:100%;">
            <button type="button" class="btn btn-ghost btn-xs" id="gd-btn-switch">Ganti Akun Google</button>
            <button type="button" class="btn btn-danger-ghost btn-xs" id="gd-btn-disconnect">Putuskan Drive</button>
          </div>
        </div>
      `;

    modalRootEl.innerHTML = `
      <div class="modal-card modal-card-wide">
        <div class="modal-head">
          <div>
            <h2 class="modal-title" style="display:inline-flex; align-items:center; gap:0.45rem;">
              ${ICONS.drive} Google Drive
            </h2>
            <p style="margin:0.2rem 0 0; font-size:0.83rem; color:var(--ink-muted);">
              ${drive.sessionActive && drive.email
                ? `Terhubung ke ${escapeHtml(drive.email)}`
                : `Akun utama: ${escapeHtml(drive.preferredEmail)}`}
            </p>
          </div>
          <button class="btn btn-ghost btn-icon" data-close-modal aria-label="Tutup">${ICONS.close}</button>
        </div>
        <div class="form-stack">${bodyHtml}</div>
      </div>
    `;
    modalRootEl.classList.remove('is-hidden');

    modalRootEl.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', closeModal);
    });

    modalRootEl.querySelector('#gd-chk-autobackup')?.addEventListener('change', (e) => {
      onToggleAutoBackup(Boolean(e.target.checked));
    });

    modalRootEl.querySelector('#gd-btn-connect')?.addEventListener('click', () =>
      handleConnect({ prompt: null, hint: drive.preferredEmail })
    );
    modalRootEl.querySelector('#gd-btn-switch-preferred')?.addEventListener('click', () =>
      handleConnect({ prompt: 'select_account', hint: drive.preferredEmail })
    );
    modalRootEl.querySelector('#gd-btn-switch')?.addEventListener('click', () =>
      handleConnect({ prompt: 'select_account', hint: '' })
    );

    modalRootEl.querySelector('#gd-btn-disconnect')?.addEventListener('click', () => {
      if (!window.confirm('Putuskan koneksi Google Drive dari Perpus Impi? Buku yang sudah diimpor ke Rak tetap aman secara lokal.')) return;
      disconnectGoogleDrive();
      onDriveStateChanged();
      browser.files = [];
      browser.folders = [];
      browser.error = '';
      showToast('Koneksi Google Drive diputuskan.');
      render();
    });

    modalRootEl.querySelectorAll('[data-gd-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        browser.mode = btn.dataset.gdMode;
        if (browser.mode === 'folders') {
          browser.breadcrumbs = [{ id: 'root', name: 'Drive Saya' }];
        }
        browser.nextPageToken = '';
        fetchCurrentView(false);
      });
    });

    const searchInput = modalRootEl.querySelector('#gd-search-input');
    searchInput?.addEventListener('input', (e) => {
      browser.query = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        fetchCurrentView(false);
      }, 360);
    });

    modalRootEl.querySelector('#gd-btn-refresh')?.addEventListener('click', () => fetchCurrentView(false));
    modalRootEl.querySelector('#gd-btn-more')?.addEventListener('click', () => fetchCurrentView(true));

    modalRootEl.querySelectorAll('[data-gd-crumb]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.gdCrumb);
        browser.breadcrumbs = browser.breadcrumbs.slice(0, idx + 1);
        fetchCurrentView(false);
      });
    });

    modalRootEl.querySelectorAll('[data-gd-open-folder]').forEach((row) => {
      const openDir = () => {
        browser.breadcrumbs.push({
          id: row.dataset.gdOpenFolder,
          name: row.dataset.gdFolderName || 'Folder',
        });
        fetchCurrentView(false);
      };
      row.addEventListener('click', openDir);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openDir();
        }
      });
    });

    modalRootEl.querySelectorAll('[data-gd-open-book]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const bookId = btn.dataset.gdOpenBook;
        closeModal();
        onOpenExistingBook(bookId);
      });
    });

    modalRootEl.querySelectorAll('[data-gd-import]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const fileId = btn.dataset.gdImport;
        const fileObj = browser.files.find((f) => f.id === fileId);
        if (!fileObj || browser.importingId) return;
        browser.importingId = fileId;
        render();
        try {
          await onImportDriveFile(fileObj);
          browser.importingId = '';
          render();
        } catch (err) {
          browser.importingId = '';
          browser.error = err.message || 'Gagal mengimpor file dari Google Drive.';
          render();
        }
      });
    });
  }

  render();
  if (getDriveState().sessionActive) {
    fetchCurrentView(false);
  }
}
