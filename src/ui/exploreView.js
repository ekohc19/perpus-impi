// Tampilan Jelajah Katalog — Akses buku gratis (Wikisource ID, Gutenberg, Open Library, Google Books),
// pilihan ringkasan populer BacaApps (bacaapps.id), sekaligus jembatan langsung ke layanan akunmu & toko bebas DRM.

import { ICONS, escapeHtml, renderCoverMarkup } from './icons.js';
import { CURATED_DISCOVERY, BACAAPPS_CATALOG } from '../data/starterBooks.js';
import { FREE_CATALOG_SOURCES, ALL_STORE_SERVICES, getServiceById } from '../data/providers.js';
import {
  searchWikisourceID,
  searchGutenberg,
  searchOpenLibrary,
  searchGoogleBooks,
} from '../lib/catalogApi.js';

export function renderExploreView(container, state, handlers) {
  const { exploreSource, exploreQuery, exploreResults, exploreLoading, exploreError } = state;
  const hasSearched = exploreQuery && exploreQuery.trim().length > 0;

  let items;
  if (hasSearched) {
    items = exploreResults;
  } else if (exploreSource === 'bacaapps') {
    items = BACAAPPS_CATALOG;
  } else if (exploreSource === 'all') {
    items = [...CURATED_DISCOVERY, ...BACAAPPS_CATALOG.slice(0, 4)];
  } else {
    items = CURATED_DISCOVERY.filter((c) => c.source === exploreSource);
  }

  const bacaAppsStrip = exploreSource === 'bacaapps' ? `
    <section class="launcher-panel" style="margin-bottom:1.25rem; padding:0.95rem 1.15rem;">
      <div class="launcher-head" style="margin-bottom:0.5rem;">
        <h2 class="launcher-title">${ICONS.bookOpen} Katalog Ringkasan &amp; Audio BacaApps</h2>
        <span class="launcher-sub">800+ ringkasan buku bahasa Indonesia (~30 menit) · baca atau dengarkan</span>
      </div>
      <div class="action-row">
        <a class="btn btn-secondary btn-xs" href="https://www.bacaapps.id/popular-books" target="_blank" rel="noopener noreferrer">${ICONS.external} Top Populer</a>
        <a class="btn btn-secondary btn-xs" href="https://www.bacaapps.id/koleksi" target="_blank" rel="noopener noreferrer">${ICONS.external} Koleksi Tema</a>
        <a class="btn btn-secondary btn-xs" href="https://www.bacaapps.id/cat/personal-growth-1" target="_blank" rel="noopener noreferrer">${ICONS.external} Personal Growth</a>
        <a class="btn btn-secondary btn-xs" href="https://www.bacaapps.id/cat/filsafat-&-spiritualitas-6" target="_blank" rel="noopener noreferrer">${ICONS.external} Filsafat &amp; Spiritualitas</a>
        <a class="btn btn-secondary btn-xs" href="https://www.bacaapps.id/audiobook-bahasa-indonesia" target="_blank" rel="noopener noreferrer">${ICONS.external} Audiobook Ringkasan</a>
      </div>
    </section>
  ` : '';

  const sectionHeading = hasSearched
    ? `Hasil untuk "${escapeHtml(exploreQuery)}"`
    : exploreSource === 'bacaapps'
      ? `Pilihan Populer BacaApps (${BACAAPPS_CATALOG.length} ringkasan)`
      : 'Kurasi Pembuka · Gratis, BacaApps &amp; Layanan Berbayar';

  container.innerHTML = `
    <div class="page-intro">
      <div>
        <h1 class="page-title">Jelajah Katalog Buku</h1>
        <p class="page-lead">
          Cari karya domain publik gratis untuk dibaca langsung, jelajahi ringkasan populer <strong>BacaApps</strong>, atau temukan judul modern lalu buka di layanan berbayarmu.
        </p>
      </div>
    </div>

    <section class="search-hero" aria-label="Pencarian katalog buku">
      <form class="search-form" id="explore-search-form">
        <input
          type="search"
          class="input"
          id="explore-query-input"
          placeholder="Cari judul buku, topik, atau penulis (mis. Madilog, Kartini, Stoisisme, Atomic Habits)..."
          value="${escapeHtml(exploreQuery || '')}"
          aria-label="Kata kunci pencarian buku"
        />
        <button type="submit" class="btn btn-primary" id="explore-submit-btn">
          ${ICONS.search} Cari Buku
        </button>
      </form>

      <div class="source-pills" role="tablist" aria-label="Pilih sumber katalog">
        <button class="filter-tab ${exploreSource === 'all' ? 'is-active' : ''}" data-explore-source="all">Semua Sumber</button>
        ${FREE_CATALOG_SOURCES.map((src) => `
          <button class="filter-tab ${exploreSource === src.id ? 'is-active' : ''}" data-explore-source="${src.id}">
            ${escapeHtml(src.name)}
          </button>
        `).join('')}
      </div>
    </section>

    ${bacaAppsStrip}

    <div class="section-head" style="margin-top:0.5rem;">
      <h2 class="section-title">${sectionHeading}</h2>
      ${hasSearched
        ? `<button class="btn btn-ghost btn-xs" id="explore-clear-search">Kembali ke Kurasi Pilihan</button>`
        : `<span class="pill">Langsung siap dijelajahi</span>`
      }
    </div>

    ${exploreLoading ? `
      <div class="empty-state">
        <h3>Menyisir rak perpustakaan digital...</h3>
        <p>Menghubungi katalog terpilih tanpa login.</p>
      </div>
    ` : ''}

    ${!exploreLoading && exploreError ? `
      <div class="empty-state" style="margin-bottom:1.25rem; text-align:left;">
        <h3>Pencarian daring sedang terbatas</h3>
        <p style="margin-bottom:0.85rem;">${escapeHtml(exploreError)}</p>
        <p style="margin:0 0 0.85rem; font-size:0.86rem;">Kamu tetap bisa langsung mencari <strong>"${escapeHtml(exploreQuery)}"</strong> di layanan akunmu &amp; toko bebas DRM:</p>
        <div class="action-row">
          ${ALL_STORE_SERVICES.map((svc) => `
            <a class="btn btn-secondary btn-xs" href="${escapeHtml(svc.searchUrl(exploreQuery))}" target="_blank" rel="noopener noreferrer">
              ${ICONS.external} ${escapeHtml(svc.shortName)}
            </a>
          `).join('')}
        </div>
      </div>
    ` : ''}

    ${!exploreLoading && items.length === 0 && !exploreError ? `
      <div class="empty-state">
        <h3>Belum menemukan judul yang cocok di daftar kurasi</h3>
        <p>Langsung cari <strong>"${escapeHtml(exploreQuery)}"</strong> di katalog penuh BacaApps (800+ ringkasan), layanan akunmu, atau toko bebas DRM:</p>
        ${hasSearched ? `
          <div class="action-row" style="justify-content:center; margin-top:1rem;">
            ${ALL_STORE_SERVICES.map((svc) => `
              <a class="btn ${svc.id === 'bacaapps' ? 'btn-primary' : 'btn-secondary'} btn-xs" href="${escapeHtml(svc.searchUrl(exploreQuery))}" target="_blank" rel="noopener noreferrer">
                ${ICONS.external} ${escapeHtml(svc.shortName)}
              </a>
            `).join('')}
          </div>
        ` : ''}
      </div>
    ` : ''}

    ${!exploreLoading && items.length > 0 ? `
      <div class="catalog-list" id="explore-results-grid">
        ${items.map((item, idx) => renderCatalogCard(item, idx)).join('')}
      </div>
      ${hasSearched && exploreSource === 'bacaapps' ? `
        <div style="margin-top:1.25rem; text-align:center;">
          <a class="btn btn-secondary btn-sm" href="${escapeHtml(getServiceById('bacaapps').searchUrl(exploreQuery))}" target="_blank" rel="noopener noreferrer">
            ${ICONS.external} Cari "${escapeHtml(exploreQuery)}" di seluruh 800+ ringkasan BacaApps
          </a>
        </div>
      ` : ''}
    ` : ''}
  `;

  // Bindings
  const form = container.querySelector('#explore-search-form');
  const input = container.querySelector('#explore-query-input');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q) {
      handlers.onResetSearch();
      return;
    }
    await runCatalogSearch(q, state.exploreSource, handlers, state.prefs);
  });

  container.querySelectorAll('[data-explore-source]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextSrc = btn.dataset.exploreSource;
      handlers.onSourceChange(nextSrc);
      const q = input.value.trim();
      if (q) {
        await runCatalogSearch(q, nextSrc, handlers, state.prefs);
      }
    });
  });

  container.querySelector('#explore-clear-search')?.addEventListener('click', handlers.onResetSearch);

  container.querySelectorAll('[data-import-wiki]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = items[Number(btn.dataset.importWiki)];
      if (item) handlers.onImportWikisource(item, btn);
    });
  });

  container.querySelectorAll('[data-import-pg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = items[Number(btn.dataset.importPg)];
      if (item) handlers.onImportGutenberg(item, btn);
    });
  });

  container.querySelectorAll('[data-open-bacaapps]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = items[Number(btn.dataset.openBacaapps)];
      if (item && handlers.onLaunchBacaApps) {
        handlers.onLaunchBacaApps(item);
      } else if (item?.readUrl) {
        window.open(item.readUrl, '_blank', 'noopener,noreferrer');
      }
    });
  });

  container.querySelectorAll('[data-save-shelf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = items[Number(btn.dataset.saveShelf)];
      if (item) handlers.onSaveDiscoveryToShelf(item);
    });
  });

  container.querySelectorAll('[data-open-paid-picker]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = items[Number(btn.dataset.openPaidPicker)];
      if (item) handlers.onOpenPaidPicker(item);
    });
  });
}

function renderCatalogCard(item, idx) {
  const pillClass = item.source === 'bacaapps' ? 'pill-accent' : item.kind === 'free' ? 'pill-sage' : 'pill-ochre';
  return `
    <article class="catalog-card">
      <div class="catalog-thumb">
        ${renderCoverMarkup(item)}
      </div>
      <div class="catalog-card-body">
        <div>
          <span class="pill ${pillClass}">${escapeHtml(item.sourceLabel)}</span>
        </div>
        <h3 class="catalog-card-title">${escapeHtml(item.title)}</h3>
        <div class="catalog-card-author">${escapeHtml(item.author)}${item.topic ? ` · ${escapeHtml(item.topic)}` : ''}</div>
        <p class="catalog-card-desc">${escapeHtml(item.description || '')}</p>
        <div class="catalog-card-actions">
          ${item.source === 'wikisource-id' ? `
            <button class="btn btn-primary btn-xs" data-import-wiki="${idx}">${ICONS.bookOpen} Baca di Perpus Impi</button>
          ` : ''}
          ${item.source === 'gutenberg' ? `
            <button class="btn btn-primary btn-xs" data-import-pg="${idx}">${ICONS.bookOpen} Impor &amp; Baca</button>
            ${item.epubUrl ? `<a class="btn btn-secondary btn-xs" href="${escapeHtml(item.epubUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.download} EPUB</a>` : ''}
          ` : ''}
          ${item.source === 'bacaapps' ? `
            <button class="btn btn-primary btn-xs" data-open-bacaapps="${idx}">${ICONS.external} Baca Ringkasan</button>
          ` : ''}
          ${item.source !== 'wikisource-id' && item.source !== 'gutenberg' && item.source !== 'bacaapps' && item.readUrl ? `
            <a class="btn btn-secondary btn-xs" href="${escapeHtml(item.readUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.external} Pratinjau</a>
          ` : ''}
          <button class="btn btn-secondary btn-xs" data-save-shelf="${idx}">${ICONS.plus} Rak</button>
          <button class="btn btn-ghost btn-xs" data-open-paid-picker="${idx}">${item.source === 'bacaapps' ? 'Beli Buku Utuh' : 'Buka di Layanan'}</button>
        </div>
      </div>
    </article>
  `;
}

async function runCatalogSearch(query, source, handlers, prefs) {
  handlers.onSearchStart(query);
  const qLower = query.toLowerCase();

  const bacaMatches =
    source === 'all' || source === 'bacaapps'
      ? BACAAPPS_CATALOG.filter((b) =>
          `${b.title} ${b.author} ${b.topic || ''} ${b.description}`.toLowerCase().includes(qLower)
        )
      : [];

  if (source === 'bacaapps') {
    handlers.onSearchDone(bacaMatches, '');
    return;
  }

  const tasks = [];
  if (source === 'all' || source === 'wikisource-id') {
    tasks.push(searchWikisourceID(query).catch(() => ({ _failed: 'Wikisource Indonesia' })));
  }
  if (source === 'all' || source === 'gutenberg') {
    tasks.push(searchGutenberg(query).catch(() => ({ _failed: 'Project Gutenberg' })));
  }
  if (source === 'all' || source === 'openlibrary') {
    tasks.push(searchOpenLibrary(query).catch(() => ({ _failed: 'Open Library' })));
  }
  if (source === 'google-books' || (source === 'all' && prefs?.googleBooksApiKey)) {
    tasks.push(searchGoogleBooks(query, prefs?.googleBooksApiKey || '').catch(() => ({ _failed: 'Google Books' })));
  }

  const settled = await Promise.all(tasks);
  const combined = [...bacaMatches];
  const failed = [];

  for (const res of settled) {
    if (Array.isArray(res)) combined.push(...res);
    else if (res && res._failed) failed.push(res._failed);
  }

  if (combined.length === 0) {
    const localHits = CURATED_DISCOVERY.filter((c) =>
      `${c.title} ${c.author} ${c.description}`.toLowerCase().includes(qLower)
    );
    combined.push(...localHits);
  }

  const errorMsg =
    combined.length === 0 && failed.length > 0
      ? `Tidak dapat menghubungi ${failed.join(', ')} dari jaringan ini. Pastikan koneksi internet aktif di perambanmu.`
      : '';

  handlers.onSearchDone(combined, errorMsg);
}
