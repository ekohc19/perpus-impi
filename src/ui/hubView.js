// Tampilan Hub Layanan — Pintu terpadu untuk layanan buku digital, toko bebas DRM,
// dan shortcut kustom pengguna terhubung dengan Smart Store Launcher & Watch Folder.

import { ICONS, escapeHtml } from './icons.js';
import { PAID_SERVICES, DRM_FREE_SERVICES } from '../data/providers.js';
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
          Buka toko bebas DRM atau layanan akunmu dari launcher di bawah—saat kamu kembali setelah membeli atau mengunduh ebook, Perpus Impi siap langsung memasukkannya ke rak.
        </p>
      </div>
      <div class="action-row">
        <button class="btn btn-secondary btn-sm" id="hub-top-add-link">
          ${ICONS.plus} Tambah Toko
        </button>
        <button class="btn btn-primary btn-sm" id="hub-add-tracked-btn">
          ${ICONS.plus} Catat Buku Sedang Dibaca
        </button>
      </div>
    </div>

    ${renderReturnStoreCard(pendingStoreVisit, watchFolderConnected ? folderName : '')}

    <!-- Pencarian sekali ketik ke seluruh layanan & toko bebas DRM -->
    <section class="hub-search-card" aria-label="Pencarian cepat ke semua layanan">
      <label class="field-label" for="hub-quick-input" style="font-size:0.9rem; margin-bottom:0.5rem;">
        Cari judul sekali ketik, lalu luncurkan langsung ke toko pilihanmu:
      </label>
      <div class="search-form">
        <input
          type="search"
          class="input"
          id="hub-quick-input"
          placeholder="Ketik judul buku atau penulis (mis. Laut Bercerita, Atomic Habits, Marcus Aurelius)..."
          value="${escapeHtml(q)}"
        />
      </div>
      <div id="hub-quick-links">
        ${renderQuickJumpSections(q, customLinks)}
      </div>

      <div class="watch-strip">
        <div class="watch-strip-info">
          ${ICONS.folder}
          ${watchFolderConnected && folderName
            ? `<span>Folder pantauan DRM-free: <strong style="color:var(--ink);">${escapeHtml(folderName)}</strong> aktif (otomatis pindai saat kembali).</span>`
            : `<span>Unduh ebook bebas-DRM (.epub / .pdf)? Hubungkan folder <em>Downloads</em> agar otomatis masuk ke Perpus Impi.</span>`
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
      <h2 class="section-title">Toko Ebook Bebas DRM (${DRM_FREE_SERVICES.length} Toko)</h2>
      <span class="pill pill-sage">Langsung EPUB / PDF</span>
    </div>

    <div class="service-grid">
      ${DRM_FREE_SERVICES.map((svc) => renderServiceCard(svc, externalBooks, q)).join('')}
    </div>

    <div class="section-head">
      <h2 class="section-title">${PAID_SERVICES.length} Layanan Akun Terhubung</h2>
      <span class="pill pill-accent">Smart Launcher Aktif</span>
    </div>

    <div class="service-grid">
      ${PAID_SERVICES.map((svc) => renderServiceCard(svc, externalBooks, q)).join('')}
    </div>

    <!-- Tautan Perpustakaan / Sumber Bacaan Kustom -->
    <div class="section-head">
      <h2 class="section-title">Shortcut Toko &amp; Tautan Kustom</h2>
      <button class="btn btn-secondary btn-xs" id="hub-add-custom-link">${ICONS.plus} Tambah Shortcut</button>
    </div>

    <div class="service-grid">
      ${customLinks.map((link) => `
        <article class="service-card">
          <div class="service-card-head">
            <div>
              <span class="pill pill-ochre">${escapeHtml(link.category || 'Tautan Kustom')}</span>
              <h3 class="service-card-name" style="margin-top:0.35rem;">${escapeHtml(link.name)}</h3>
            </div>
            <button class="btn btn-danger-ghost btn-xs" data-del-custom="${escapeHtml(link.id)}" title="Hapus shortcut">${ICONS.trash}</button>
          </div>
          <p class="service-card-desc" style="word-break:break-all; font-size:0.8rem;">${escapeHtml(link.url)}</p>
          <div class="service-card-actions">
            <button type="button" class="btn btn-secondary btn-xs" data-hub-custom-launch="${escapeHtml(link.id)}">
              ${ICONS.external} Buka Shortcut
            </button>
          </div>
        </article>
      `).join('')}

      <button type="button" class="service-card-add" id="hub-card-add-custom">
        ${ICONS.plus}
        <span>Tambah Shortcut Toko / Situs</span>
        <span class="add-sub">Tambahkan toko DRM-free lain, KaryaKarsa, Calibre-Web, atau katalog pribadi</span>
      </button>
    </div>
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
    quickLinksWrap.querySelectorAll('[data-hub-quick-custom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        handlers.onLaunchCustomLink(btn.dataset.hubQuickCustom, input.value.trim());
      });
    });
    quickLinksWrap.querySelector('#hub-quick-add-link')?.addEventListener('click', handlers.onAddCustomLink);
  };
  wireQuickButtons();

  input.addEventListener('input', () => {
    const val = input.value;
    handlers.onHubQueryChange(val);
    quickLinksWrap.innerHTML = renderQuickJumpSections(val.trim(), customLinks);
    wireQuickButtons();
  });

  container.querySelectorAll('[data-hub-launch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlers.onLaunchStore(btn.dataset.hubLaunch, input.value.trim(), btn.dataset.hubMode);
    });
  });

  container.querySelectorAll('[data-hub-custom-launch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlers.onLaunchCustomLink(btn.dataset.hubCustomLaunch, input.value.trim());
    });
  });

  container.querySelector('#hub-watch-connect')?.addEventListener('click', handlers.onConnectWatchFolder);
  container.querySelector('#hub-watch-scan')?.addEventListener('click', handlers.onScanWatchFolder);
  container.querySelector('#hub-watch-disconnect')?.addEventListener('click', handlers.onDisconnectWatchFolder);

  container.querySelector('#hub-add-tracked-btn')?.addEventListener('click', () => handlers.onAddExternalBook('gramedia'));
  container.querySelectorAll('[data-track-service]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onAddExternalBook(btn.dataset.trackService));
  });
  container.querySelector('#hub-top-add-link')?.addEventListener('click', handlers.onAddCustomLink);
  container.querySelector('#hub-add-custom-link')?.addEventListener('click', handlers.onAddCustomLink);
  container.querySelector('#hub-card-add-custom')?.addEventListener('click', handlers.onAddCustomLink);
  container.querySelectorAll('[data-del-custom]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onDeleteCustomLink(btn.dataset.delCustom));
  });
}

function renderServiceCard(svc, externalBooks, query) {
  const count = externalBooks.filter((b) => b.serviceId === svc.id).length;
  const isDrmFree = Boolean(svc.drmFree);
  return `
    <article class="service-card">
      <div class="service-card-head">
        <div>
          <span class="pill ${isDrmFree ? 'pill-sage' : ''}">${escapeHtml(svc.category)}</span>
          <h3 class="service-card-name" style="margin-top:0.4rem;">${escapeHtml(svc.name)}</h3>
        </div>
        ${count > 0 ? `<span class="pill pill-sage">${count} di rak</span>` : ''}
      </div>
      <p class="service-card-desc">${escapeHtml(svc.description)}</p>
      <p class="service-card-tip">${escapeHtml(svc.tip)}</p>
      <div class="service-card-actions">
        <button type="button" class="btn btn-primary btn-xs" data-hub-launch="${svc.id}" data-hub-mode="${isDrmFree ? 'search' : 'library'}">
          ${ICONS.external} ${isDrmFree ? (query ? 'Cari di Toko' : 'Buka Katalog') : 'Buka Rak'}
        </button>
        <button type="button" class="btn btn-secondary btn-xs" data-hub-launch="${svc.id}" data-hub-mode="${isDrmFree ? 'library' : 'search'}">
          ${isDrmFree ? `${ICONS.bookOpen} Pustaka Saya` : `${ICONS.search} ${query ? 'Cari &amp; Beli' : 'Buka Toko'}`}
        </button>
        <button type="button" class="btn btn-ghost btn-xs" data-track-service="${svc.id}">
          ${ICONS.plus} Catat Buku
        </button>
      </div>
    </article>
  `;
}

function renderQuickJumpSections(query, customLinks = []) {
  const paidButtons = PAID_SERVICES.map((svc) => {
    const label = query ? `Cari di ${svc.shortName}` : svc.shortName;
    return `
      <button type="button" class="store-launch-btn" data-hub-quick="${svc.id}">
        ${ICONS.external} <span>${escapeHtml(label)}</span>
      </button>
    `;
  }).join('');

  const drmFreeButtons = DRM_FREE_SERVICES.map((svc) => {
    const label = query ? `Cari di ${svc.shortName}` : svc.shortName;
    return `
      <button type="button" class="store-launch-btn is-drm-free" data-hub-quick="${svc.id}">
        ${ICONS.external} <span>${escapeHtml(label)}</span>
      </button>
    `;
  }).join('');

  const customButtons = customLinks.map((link) => `
    <button type="button" class="store-launch-btn is-custom" data-hub-quick-custom="${escapeHtml(link.id)}" title="${escapeHtml(link.url)}">
      ${ICONS.external} <span>${escapeHtml(link.name)}</span>
    </button>
  `).join('');

  return `
    <div class="hub-quick-results">
      ${paidButtons}
    </div>
    <div class="launcher-group-label">
      <span class="launcher-group-dot" aria-hidden="true"></span>
      <span>Toko Bebas DRM (EPUB / PDF) &amp; Shortcut Kustom</span>
    </div>
    <div class="hub-quick-results" style="margin-top:0.65rem;">
      ${drmFreeButtons}
      ${customButtons}
      <button type="button" class="store-launch-btn store-launch-add-btn" id="hub-quick-add-link" title="Tambah shortcut toko / situs buku sendiri" aria-label="Tambah shortcut toko buku">
        ${ICONS.plus} <span>Tambah</span>
      </button>
    </div>
  `;
}
