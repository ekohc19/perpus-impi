// Tampilan Hub Layanan — Pintu terpadu untuk seluruh 6 akun layanan buku digital pengguna
// terhubung dengan Smart Store Launcher (konfirmasi otomatis saat kembali) & Watch Folder.

import { ICONS, escapeHtml } from './icons.js';
import { PAID_SERVICES } from '../data/providers.js';
import { renderReturnStoreCard, bindReturnStoreCard } from './libraryView.js';

export function renderHubView(container, state, handlers) {
  const { books, prefs, hubQuery, pendingStoreVisit, watchFolderConnected, isScanningFolder } = state;
  const customLinks = prefs.customLinks || [];
  const externalBooks = books.filter((b) => b.format === 'external');
  const q = (hubQuery || '').trim();
  const folderName = prefs.watchFolderName || '';

  container.innerHTML = `
    <div class="page-intro">
      <div>
        <h1 class="page-title">Hub Layanan Buku Digital</h1>
        <p class="page-lead">
          Buka toko buku dari launcher di bawah—saat kamu kembali setelah membeli atau mengunduh ebook, Perpus Impi siap langsung memasukkannya ke rak.
        </p>
      </div>
      <button class="btn btn-primary btn-sm" id="hub-add-tracked-btn">
        ${ICONS.plus} Catat Buku Sedang Dibaca
      </button>
    </div>

    ${renderReturnStoreCard(pendingStoreVisit, watchFolderConnected ? folderName : '')}

    <!-- Pencarian sekali ketik ke 6 layanan -->
    <section class="hub-search-card" aria-label="Pencarian cepat ke semua layanan">
      <label class="field-label" for="hub-quick-input" style="font-size:0.9rem; margin-bottom:0.5rem;">
        Cari judul sekali ketik, lalu luncurkan langsung ke layanan pilihanmu:
      </label>
      <div class="search-form">
        <input
          type="search"
          class="input"
          id="hub-quick-input"
          placeholder="Ketik judul buku atau penulis (mis. Laut Bercerita, Atomic Habits, Pulang)..."
          value="${escapeHtml(q)}"
        />
      </div>
      <div class="hub-quick-results" id="hub-quick-links">
        ${renderQuickJumpButtons(q)}
      </div>

      <div class="watch-strip">
        <div class="watch-strip-info">
          ${ICONS.folder}
          ${watchFolderConnected && folderName
            ? `<span>Folder pantauan DRM-free: <strong style="color:var(--ink);">${escapeHtml(folderName)}</strong> aktif (otomatis pindai saat kembali).</span>`
            : `<span>Unduh ebook bebas-DRM dari Play Books / Kobo? Hubungkan folder <em>Downloads</em> agar otomatis masuk ke Perpus Impi.</span>`
          }
        </div>
        <div class="action-row">
          ${watchFolderConnected
            ? `<button type="button" class="btn btn-primary btn-xs" id="hub-watch-scan" ${isScanningFolder ? 'disabled' : ''}>${ICONS.refresh} ${isScanningFolder ? 'Memindai...' : 'Pindai Folder'}</button>
               <button type="button" class="btn btn-ghost btn-xs" id="hub-watch-disconnect">Putuskan</button>`
            : `<button type="button" class="btn btn-secondary btn-xs" id="hub-watch-connect">${ICONS.folder} Hubungkan / Pindai Folder</button>`
          }
        </div>
      </div>
    </section>

    <div class="section-head">
      <h2 class="section-title">7 Layanan Terhubung</h2>
      <span class="pill pill-accent">Smart Launcher Aktif</span>
    </div>

    <div class="service-grid">
      ${PAID_SERVICES.map((svc) => {
        const count = externalBooks.filter((b) => b.serviceId === svc.id).length;
        return `
          <article class="service-card">
            <div class="service-card-head">
              <div>
                <span class="pill">${escapeHtml(svc.category)}</span>
                <h3 class="service-card-name" style="margin-top:0.4rem;">${escapeHtml(svc.name)}</h3>
              </div>
              ${count > 0 ? `<span class="pill pill-sage">${count} di rak</span>` : ''}
            </div>
            <p class="service-card-desc">${escapeHtml(svc.description)}</p>
            <p class="service-card-tip">${escapeHtml(svc.tip)}</p>
            <div class="service-card-actions">
              <button type="button" class="btn btn-primary btn-xs" data-hub-launch="${svc.id}" data-hub-mode="library">
                ${ICONS.external} Buka Rak
              </button>
              <button type="button" class="btn btn-secondary btn-xs" data-hub-launch="${svc.id}" data-hub-mode="search">
                ${ICONS.search} ${q ? 'Cari &amp; Beli' : 'Buka Toko'}
              </button>
              <button type="button" class="btn btn-ghost btn-xs" data-track-service="${svc.id}">
                ${ICONS.plus} Catat Buku
              </button>
            </div>
          </article>
        `;
      }).join('')}
    </div>

    <!-- Tautan Perpustakaan / Sumber Bacaan Kustom -->
    <div class="section-head">
      <h2 class="section-title">Tautan Layanan &amp; Katalog Kustom</h2>
      <button class="btn btn-secondary btn-xs" id="hub-add-custom-link">${ICONS.plus} Tambah Tautan</button>
    </div>

    ${customLinks.length === 0 ? `
      <div class="empty-state" style="padding:1.6rem 1.25rem;">
        <p style="margin:0;">Punya server Calibre-Web pribadi, katalog OPDS, KaryaKarsa, atau situs bacaan favorit lain? Tambahkan tautannya di sini agar selalu dekat di jangkauan.</p>
      </div>
    ` : `
      <div class="service-grid">
        ${customLinks.map((link) => `
          <article class="service-card">
            <div class="service-card-head">
              <div>
                <span class="pill">${escapeHtml(link.category || 'Tautan Kustom')}</span>
                <h3 class="service-card-name" style="margin-top:0.35rem;">${escapeHtml(link.name)}</h3>
              </div>
              <button class="btn btn-danger-ghost btn-xs" data-del-custom="${escapeHtml(link.id)}" title="Hapus tautan">${ICONS.trash}</button>
            </div>
            <p class="service-card-desc" style="word-break:break-all; font-size:0.8rem;">${escapeHtml(link.url)}</p>
            <div class="service-card-actions">
              <a class="btn btn-secondary btn-xs" href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer">
                ${ICONS.external} Buka Tautan
              </a>
            </div>
          </article>
        `).join('')}
      </div>
    `}
  `;

  bindReturnStoreCard(container, handlers);

  const input = container.querySelector('#hub-quick-input');
  const quickLinksWrap = container.querySelector('#hub-quick-links');

  const wireQuickButtons = () => {
    quickLinksWrap.querySelectorAll('[data-hub-quick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        handlers.onLaunchStore(btn.dataset.hubQuick, input.value.trim(), 'search');
      });
    });
  };
  wireQuickButtons();

  input.addEventListener('input', () => {
    const val = input.value;
    handlers.onHubQueryChange(val);
    quickLinksWrap.innerHTML = renderQuickJumpButtons(val.trim());
    wireQuickButtons();
  });

  container.querySelectorAll('[data-hub-launch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlers.onLaunchStore(btn.dataset.hubLaunch, input.value.trim(), btn.dataset.hubMode);
    });
  });

  container.querySelector('#hub-watch-connect')?.addEventListener('click', handlers.onConnectWatchFolder);
  container.querySelector('#hub-watch-scan')?.addEventListener('click', handlers.onScanWatchFolder);
  container.querySelector('#hub-watch-disconnect')?.addEventListener('click', handlers.onDisconnectWatchFolder);

  container.querySelector('#hub-add-tracked-btn').addEventListener('click', () => handlers.onAddExternalBook('gramedia'));
  container.querySelectorAll('[data-track-service]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onAddExternalBook(btn.dataset.trackService));
  });
  container.querySelector('#hub-add-custom-link').addEventListener('click', handlers.onAddCustomLink);
  container.querySelectorAll('[data-del-custom]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onDeleteCustomLink(btn.dataset.delCustom));
  });
}

function renderQuickJumpButtons(query) {
  return PAID_SERVICES.map((svc) => {
    const label = query ? `Cari di ${svc.shortName}` : svc.shortName;
    return `
      <button type="button" class="store-launch-btn" data-hub-quick="${svc.id}">
        ${ICONS.external} <span>${escapeHtml(label)}</span>
      </button>
    `;
  }).join('');
}
