// Ruang Membaca Imersif Perpus Impi
// Mendukung:
// - EPUB / Teks / Wikisource / Gutenberg dengan 3 tema hangat, tipografi, TOC, bookmark, sorotan + catatan,
//   serta Terjemahan 4 Level (1 kata + kamus, 1 kalimat, 1 paragraf inline, dan 1 halaman/bab mode Bilingual / Indonesia).
// - Pembaca PDF berbasis PDF.js (Canvas beresolusi tinggi + filter hangat + TextLayer yang bisa diblok
//   untuk terjemahan 1 kata/kalimat + panel Bilingual 1 halaman penuh, dengan fallback iframe saat offline).

import { ICONS, escapeHtml } from './icons.js';
import {
  getBookFile,
  getBookmarks,
  getHighlights,
  saveBook,
  saveBookmark,
  deleteBookmark,
  saveHighlight,
  deleteHighlight,
} from '../lib/db.js';
import {
  translateText,
  classifySelectionScope,
  scopeLabelId,
  parseDirection,
  normalizeTextForTranslation,
} from '../lib/translator.js';
import { openPdfDocument, renderPdfPageToDom } from '../lib/pdfViewer.js';

const TRANSLATABLE_SELECTOR = 'p, blockquote, li, h1, h2, h3, h4';

export class ReaderController {
  constructor(
    overlayEl,
    {
      getPrefs,
      updatePrefs,
      onBookUpdated,
      onHighlightSaved,
      onHighlightDeleted,
      onBookmarkSaved,
      onBookmarkDeleted,
      onDownloadFromDrive,
      onClose,
      showToast,
    }
  ) {
    this.overlay = overlayEl;
    this.getPrefs = getPrefs;
    this.updatePrefs = updatePrefs;
    this.onBookUpdated = onBookUpdated;
    this.onHighlightSaved = onHighlightSaved || (() => {});
    this.onHighlightDeleted = onHighlightDeleted || (() => {});
    this.onBookmarkSaved = onBookmarkSaved || (() => {});
    this.onBookmarkDeleted = onBookmarkDeleted || (() => {});
    this.onDownloadFromDrive = onDownloadFromDrive || null;
    this.onClose = onClose;
    this.showToast = showToast;

    this.book = null;
    this.chapterIndex = 0;
    this.highlights = [];
    this.bookmarks = [];
    this.activePopover = null; // 'toc' | 'appearance' | 'notes' | 'translate' | null
    this.zenMode = false;
    this.pdfObjectUrl = null;
    this.scrollSaveTimer = null;
    this.selectionDebounceTimer = null;
    this.pendingSelection = null; // { text, rect, blockEl, source: 'text' | 'pdf' }

    // State terjemahan untuk pembaca teks/EPUB
    this.textTrMode = 'original'; // 'original' | 'bilingual' | 'id-only'
    this.textTrObserver = null;
    this.textTrAbort = null;
    this.textTrQueue = new Set();
    this.textTrTranslatingAll = false;
    this.textTrStats = { done: 0, total: 0 };

    // State kartu pop-up terjemahan (1 kata / 1 kalimat / paragraf)
    this.trCardState = null;
    this.trCardAbort = null;

    // State pembaca PDF.js
    this.pdfState = this._createEmptyPdfState();

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onSelectionChange = this._onSelectionChange.bind(this);
    this._onSelectionChangeDebounced = this._onSelectionChangeDebounced.bind(this);
  }

  _createEmptyPdfState() {
    return {
      pdfjs: null,
      pdfDoc: null,
      fallbackIframe: false,
      pageNumber: 1,
      numPages: 1,
      scale: 1.15,
      autoFit: true,
      layoutMode: 'pdf', // 'pdf' | 'bilingual' | 'text-only'
      bilingualStyle: 'bilingual', // 'bilingual' | 'id-only'
      paragraphs: [],
      translations: new Map(), // key: `${pageNumber}|${dir}|${idx}` -> { text, engineLabel, error }
      renderToken: null,
      translateAbort: null,
      isTranslatingPage: false,
    };
  }

  async open(book, targetChapterIndex = null) {
    this.book = structuredClone(book);
    this.zenMode = false;
    this.activePopover = null;
    this.textTrMode = 'original';
    this._resetTextTranslationRuntime();
    this._closeTranslationCard();
    await this._destroyPdfRuntime();

    this.chapterIndex =
      typeof targetChapterIndex === 'number'
        ? Math.max(0, Math.min(targetChapterIndex, Math.max(0, (this.book.chapters?.length || 1) - 1)))
        : Math.max(0, Math.min(this.book.progress?.chapterIndex || 0, Math.max(0, (this.book.chapters?.length || 1) - 1)));

    const [hls, bms] = await Promise.all([
      getHighlights(this.book.id),
      getBookmarks(this.book.id),
    ]);
    this.highlights = hls;
    this.bookmarks = bms;

    this.book.lastReadAt = new Date().toISOString();
    if (this.book.shelf === 'want') this.book.shelf = 'reading';
    this.book = await saveBook(this.book);
    this.onBookUpdated(this.book, { debounced: false });

    this.overlay.classList.remove('is-hidden', 'is-zen');
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', this._onKeyDown);

    if (this.book.format === 'pdf') {
      await this._renderPdfReader();
    } else {
      this._renderTextReader(true);
    }
  }

  async close() {
    if (this.scrollSaveTimer) clearTimeout(this.scrollSaveTimer);
    if (this.selectionDebounceTimer) clearTimeout(this.selectionDebounceTimer);
    this._resetTextTranslationRuntime();
    this._closeTranslationCard();
    await this._destroyPdfRuntime();
    if (this.pdfObjectUrl) {
      URL.revokeObjectURL(this.pdfObjectUrl);
      this.pdfObjectUrl = null;
    }
    this._hideSelectionBar();
    document.removeEventListener('keydown', this._onKeyDown);
    document.removeEventListener('mouseup', this._onSelectionChange);
    document.removeEventListener('touchend', this._onSelectionChange);
    document.removeEventListener('selectionchange', this._onSelectionChangeDebounced);
    this.overlay.classList.add('is-hidden');
    this.overlay.innerHTML = '';
    document.body.style.overflow = '';
    this.book = null;
    this.onClose();
  }

  async _destroyPdfRuntime() {
    if (this.pdfState?.renderToken) this.pdfState.renderToken.cancelled = true;
    if (this.pdfState?.translateAbort) this.pdfState.translateAbort.abort();
    if (this.pdfState?.pdfDoc) {
      try {
        await this.pdfState.pdfDoc.destroy();
      } catch {
        // abaikan error cleanup
      }
    }
    this.pdfState = this._createEmptyPdfState();
  }

  _resetTextTranslationRuntime() {
    if (this.textTrObserver) {
      this.textTrObserver.disconnect();
      this.textTrObserver = null;
    }
    if (this.textTrAbort) {
      this.textTrAbort.abort();
      this.textTrAbort = null;
    }
    this.textTrQueue.clear();
    this.textTrTranslatingAll = false;
    this.textTrStats = { done: 0, total: 0 };
  }

  _onKeyDown(e) {
    if (!this.book) return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

    if (e.key === 'Escape') {
      if (this.trCardState) {
        this._closeTranslationCard();
      } else if (this.activePopover) {
        this.activePopover = null;
        this._renderPopover();
      } else if (this.zenMode) {
        this._toggleZen(false);
      } else {
        this.close();
      }
      return;
    }

    if (this.book.format === 'pdf') {
      if (!this.pdfState.fallbackIframe && this.pdfState.pdfDoc) {
        if (e.key === 'ArrowRight' && this.pdfState.pageNumber < this.pdfState.numPages) {
          this._goToPdfPage(this.pdfState.pageNumber + 1);
        } else if (e.key === 'ArrowLeft' && this.pdfState.pageNumber > 1) {
          this._goToPdfPage(this.pdfState.pageNumber - 1);
        }
      }
      return;
    }

    if (e.key === 'ArrowRight' && this.chapterIndex < (this.book.chapters?.length || 1) - 1) {
      this._goToChapter(this.chapterIndex + 1);
    } else if (e.key === 'ArrowLeft' && this.chapterIndex > 0) {
      this._goToChapter(this.chapterIndex - 1);
    }
  }

  // ============================================================================
  // Pembaca PDF (Upgrade PDF.js + TextLayer + Panel Bilingual 1 Halaman)
  // ============================================================================
  async _renderPdfReader() {
    const fileRec = await getBookFile(this.book.id);
    const prefs = this.getPrefs();
    const pct = Math.round(this.book.progress?.percent || 0);

    if (this.pdfObjectUrl) URL.revokeObjectURL(this.pdfObjectUrl);
    this.pdfObjectUrl = fileRec?.blob ? URL.createObjectURL(fileRec.blob) : null;

    if (!fileRec?.blob) {
      this._renderPdfMissingFileView(pct);
      return;
    }

    // Muat PDF.js bila belum terbuka
    if (!this.pdfState.pdfDoc && !this.pdfState.fallbackIframe) {
      this._renderPdfLoadingShell(prefs);
      try {
        const { pdfjs, pdfDoc } = await openPdfDocument(fileRec.blob);
        if (!this.book || this.book.format !== 'pdf') {
          await pdfDoc.destroy();
          return;
        }
        const savedPage = Math.max(1, Math.min(pdfDoc.numPages, (this.book.progress?.chapterIndex || 0) + 1));
        this.pdfState.pdfjs = pdfjs;
        this.pdfState.pdfDoc = pdfDoc;
        this.pdfState.numPages = pdfDoc.numPages;
        this.pdfState.pageNumber = savedPage;
        this.pdfState.bilingualStyle = prefs.translationPageMode || 'bilingual';
        this.pdfState.autoFit = true;
      } catch (err) {
        console.warn('Gagal memuat PDF.js, beralih ke penampil PDF bawaan browser:', err);
        this.pdfState.fallbackIframe = true;
        this.showToast('Mode PDF bawaan aktif (sambungkan internet agar fitur blok & terjemah PDF.js aktif).');
      }
    }

    if (this.pdfState.fallbackIframe) {
      this._renderPdfFallbackIframeView(prefs, pct);
      return;
    }

    this._renderPdfJsShell();
    await this._renderCurrentPdfPage();
  }

  _renderPdfMissingFileView(pct) {
    this.overlay.innerHTML = `
      <header class="reader-bar">
        <button class="btn btn-ghost btn-sm" id="reader-back">${ICONS.back} Rak</button>
        <div class="reader-title-group">
          <h2 class="reader-book-title">${escapeHtml(this.book.title)}</h2>
          <div class="reader-chapter-sub">Dokumen PDF Pribadi · ${pct}%</div>
        </div>
        <div class="reader-controls">
          <button class="btn btn-ghost btn-sm" id="reader-btn-notes">${ICONS.feather} Catatan (${this.highlights.length})</button>
          <button class="btn btn-ghost btn-sm" id="reader-btn-appearance">Aa</button>
        </div>
      </header>
      <div class="pdf-stage">
        <div class="pdf-frame-wrap" style="display:flex; align-items:center; justify-content:center;">
          <div class="empty-state" style="margin:2rem;">
            <h3>File PDF belum tersimpan di perangkat ini</h3>
            <p>${this.book.driveFileId
              ? 'PDF ini tersimpan di Google Drive pribadimu. Ketuk tombol di bawah untuk mengunduhnya langsung ke perangkat ini dan melanjutkan bacaanmu.'
              : 'File PDF berukuran besar disimpan lokal di browser. Unggah ulang berkas PDF aslinya atau impor lewat Google Drive untuk membacanya di perangkat ini.'}</p>
            ${this.book.driveFileId && this.onDownloadFromDrive
              ? `<div class="action-row" style="justify-content:center; margin-top:1rem;">
                   <button type="button" class="btn btn-primary btn-sm" id="reader-drive-download-pdf">${ICONS.drive} Unduh &amp; Buka dari Google Drive</button>
                 </div>`
              : ''}
          </div>
        </div>
      </div>
      <div id="reader-popover-host"></div>
    `;

    this.overlay.querySelector('#reader-back').addEventListener('click', () => this.close());
    this.overlay.querySelector('#reader-btn-appearance').addEventListener('click', () => this._togglePopover('appearance'));
    this.overlay.querySelector('#reader-btn-notes').addEventListener('click', () => this._togglePopover('notes'));
    this.overlay.querySelector('#reader-drive-download-pdf')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Mengunduh PDF dari Google Drive...';
      try {
        const refreshed = await this.onDownloadFromDrive(this.book);
        if (refreshed) {
          this.book = structuredClone(refreshed);
          await this._destroyPdfRuntime();
          await this._renderPdfReader();
        }
      } catch (err) {
        btn.disabled = false;
        btn.innerHTML = `${ICONS.drive} Unduh &amp; Buka dari Google Drive`;
        this.showToast(err.message || 'Gagal mengunduh PDF dari Google Drive.');
      }
    });
    this._renderPopover();
  }

  _renderPdfLoadingShell() {
    this.overlay.innerHTML = `
      <header class="reader-bar">
        <button class="btn btn-ghost btn-sm" id="reader-back">${ICONS.back} Rak</button>
        <div class="reader-title-group">
          <h2 class="reader-book-title">${escapeHtml(this.book.title)}</h2>
          <div class="reader-chapter-sub">Menyiapkan PDF.js &amp; lapisan teks...</div>
        </div>
      </header>
      <div class="pdf-stage">
        <div class="pdf-frame-wrap" style="display:flex; align-items:center; justify-content:center;">
          <div class="empty-state" style="margin:2rem;">
            <h3>Memuat halaman PDF...</h3>
            <p>Mengaktifkan pembaca PDF.js agar kamu bisa blok teks dan menerjemahkan langsung di halaman.</p>
          </div>
        </div>
      </div>
    `;
    this.overlay.querySelector('#reader-back')?.addEventListener('click', () => this.close());
  }

  _renderPdfFallbackIframeView(prefs, pct) {
    const filterClass = prefs.pdfWarmFilter ? `warm-${prefs.theme}` : '';
    this.overlay.innerHTML = `
      <header class="reader-bar">
        <button class="btn btn-ghost btn-sm" id="reader-back">${ICONS.back} Rak</button>
        <div class="reader-title-group">
          <h2 class="reader-book-title">${escapeHtml(this.book.title)}</h2>
          <div class="reader-chapter-sub">Dokumen PDF (Mode Bawaan)</div>
        </div>
        <div class="reader-controls">
          <button class="btn btn-secondary btn-xs" id="pdf-quick-tr-prompt">${ICONS.translate} Terjemah Teks</button>
          <button class="btn ${prefs.pdfWarmFilter ? 'btn-primary' : 'btn-secondary'} btn-xs" id="pdf-toggle-warm">
            ${prefs.pdfWarmFilter ? 'Hangat: On' : 'Hangat: Off'}
          </button>
          <button class="btn btn-ghost btn-sm" id="reader-btn-notes">${ICONS.feather} ${this.highlights.length}</button>
          <button class="btn btn-ghost btn-sm" id="reader-btn-appearance">Aa</button>
        </div>
      </header>
      <div class="pdf-stage">
        <div class="pdf-toolbar">
          <label style="display:flex; align-items:center; gap:0.55rem;">
            <span>Progres baca PDF:</span>
            <input type="range" min="0" max="100" value="${pct}" id="pdf-progress-slider" style="accent-color:var(--accent);" />
            <strong id="pdf-progress-val" style="color:var(--ink);">${pct}%</strong>
          </label>
          <div class="action-row">
            <button class="btn btn-secondary btn-xs" id="pdf-add-note">${ICONS.plus} Catatan</button>
            ${this.pdfObjectUrl ? `<a class="btn btn-ghost btn-xs" href="${this.pdfObjectUrl}" target="_blank" rel="noopener noreferrer">${ICONS.external} Tab Baru</a>` : ''}
          </div>
        </div>
        <div class="pdf-frame-wrap">
          <iframe src="${this.pdfObjectUrl}" title="${escapeHtml(this.book.title)}" class="pdf-frame ${filterClass}" id="pdf-iframe"></iframe>
        </div>
      </div>
      <div id="reader-popover-host"></div>
      <div id="translation-card-host"></div>
    `;
    this.overlay.querySelector('#reader-back').addEventListener('click', () => this.close());
    this.overlay.querySelector('#reader-btn-appearance').addEventListener('click', () => this._togglePopover('appearance'));
    this.overlay.querySelector('#reader-btn-notes').addEventListener('click', () => this._togglePopover('notes'));
    this.overlay.querySelector('#pdf-toggle-warm').addEventListener('click', () => {
      this.updatePrefs({ pdfWarmFilter: !this.getPrefs().pdfWarmFilter });
      this._renderPdfFallbackIframeView(this.getPrefs(), pct);
    });
    this.overlay.querySelector('#pdf-quick-tr-prompt')?.addEventListener('click', () => {
      const sample = window.prompt('Tempel kata, kalimat, atau paragraf dari PDF untuk diterjemahkan:', '');
      if (sample && sample.trim()) {
        this._openTranslationCard({ text: sample.trim(), rect: null, blockEl: null, source: 'pdf' });
      }
    });
    const slider = this.overlay.querySelector('#pdf-progress-slider');
    const valEl = this.overlay.querySelector('#pdf-progress-val');
    slider?.addEventListener('input', () => { valEl.textContent = `${slider.value}%`; });
    slider?.addEventListener('change', async () => {
      const percent = Number(slider.value);
      this.book.progress = { chapterIndex: 0, scrollRatio: percent / 100, percent };
      if (percent >= 100) this.book.shelf = 'finished';
      this.book = await saveBook(this.book);
      this.onBookUpdated(this.book, { debounced: false });
      this.showToast(`Progres PDF disimpan (${percent}%).`);
    });
    this.overlay.querySelector('#pdf-add-note')?.addEventListener('click', () => this._openManualNotePrompt());
    this._renderPopover();
  }

  _renderPdfJsShell() {
    const prefs = this.getPrefs();
    const { pageNumber, numPages, scale, layoutMode, bilingualStyle } = this.pdfState;
    const isBilingualOpen = layoutMode !== 'pdf';
    const pct = Math.min(100, Math.round((pageNumber / Math.max(1, numPages)) * 100));
    const filterClass = prefs.pdfWarmFilter ? `warm-${prefs.theme}` : '';
    const workspaceClass =
      layoutMode === 'text-only'
        ? 'pdf-workspace is-text-only'
        : layoutMode === 'bilingual'
          ? 'pdf-workspace has-bilingual'
          : 'pdf-workspace';

    this.overlay.innerHTML = `
      <header class="reader-bar">
        <button class="btn btn-ghost btn-sm" id="reader-back">${ICONS.back} <span class="hide-xs">Rak</span></button>
        <div class="reader-title-group">
          <h2 class="reader-book-title">${escapeHtml(this.book.title)}</h2>
          <div class="reader-chapter-sub" id="pdf-header-sub">Hal. ${pageNumber} / ${numPages} · ${pct}% · Blok teks untuk terjemah cepat</div>
        </div>
        <div class="reader-controls">
          <button class="btn ${isBilingualOpen ? 'btn-primary' : 'btn-secondary'} btn-sm" id="pdf-btn-bilingual" title="Buka terjemahan Bilingual 1 halaman">
            ${ICONS.translate} <span class="hide-xs">${isBilingualOpen ? 'Bilingual: Aktif' : 'Bilingual'}</span>
          </button>
          <button class="btn ${prefs.pdfWarmFilter ? 'btn-secondary' : 'btn-ghost'} btn-xs hide-xs" id="pdf-toggle-warm" title="Filter warna kertas hangat">
            ${prefs.pdfWarmFilter ? 'Hangat: On' : 'Hangat: Off'}
          </button>
          <button class="btn btn-ghost btn-sm" id="reader-btn-notes" title="Kutipan &amp; Catatan">${ICONS.feather} <span class="hide-xs">${this.highlights.length}</span></button>
          <button class="btn btn-ghost btn-sm" id="reader-btn-appearance" title="Suasana Warna">Aa</button>
        </div>
      </header>

      <div class="pdf-stage">
        <div class="pdf-toolbar">
          <div class="pdf-nav-group">
            <button type="button" class="btn btn-secondary btn-xs" id="pdf-prev" ${pageNumber <= 1 ? 'disabled' : ''} aria-label="Halaman sebelumnya">${ICONS.chevronLeft}</button>
            <input type="number" class="pdf-page-input" id="pdf-page-input" min="1" max="${numPages}" value="${pageNumber}" aria-label="Nomor halaman PDF" />
            <span>/ ${numPages}</span>
            <button type="button" class="btn btn-secondary btn-xs" id="pdf-next" ${pageNumber >= numPages ? 'disabled' : ''} aria-label="Halaman berikutnya">${ICONS.chevronRight}</button>
          </div>

          <div class="pdf-nav-group">
            <button type="button" class="btn btn-ghost btn-xs" id="pdf-zoom-out" title="Perkecil">${ICONS.zoomOut}</button>
            <button type="button" class="btn btn-ghost btn-xs" id="pdf-zoom-fit" title="Sesuaikan lebar" style="font-variant-numeric:tabular-nums;">${Math.round(scale * 100)}%</button>
            <button type="button" class="btn btn-ghost btn-xs" id="pdf-zoom-in" title="Perbesar">${ICONS.zoomIn}</button>
            ${isBilingualOpen ? `
              <span class="sel-divider"></span>
              <button type="button" class="btn ${layoutMode === 'bilingual' ? 'btn-primary' : 'btn-ghost'} btn-xs" id="pdf-mode-split">PDF + Bilingual</button>
              <button type="button" class="btn ${layoutMode === 'text-only' ? 'btn-primary' : 'btn-ghost'} btn-xs" id="pdf-mode-text">Teks Saja</button>
            ` : ''}
            <button type="button" class="btn btn-ghost btn-xs" id="pdf-add-note">${ICONS.plus} Catat</button>
            ${this.pdfObjectUrl ? `<a class="btn btn-ghost btn-xs hide-xs" href="${this.pdfObjectUrl}" target="_blank" rel="noopener noreferrer">${ICONS.external} Tab Baru</a>` : ''}
          </div>
        </div>

        <div class="${workspaceClass}" id="pdf-workspace">
          <div class="pdf-canvas-col" id="pdf-canvas-col">
            <div class="pdf-page-shell" id="pdf-page-shell">
              <canvas id="pdf-canvas" class="pdf-canvas ${filterClass}"></canvas>
              <div id="pdf-text-layer" class="textLayer"></div>
            </div>
          </div>

          ${isBilingualOpen ? `
            <aside class="pdf-bilingual-col" aria-label="Terjemahan Bilingual Halaman PDF">
              <div class="pdf-bi-head">
                <div style="display:flex; align-items:center; gap:0.4rem; flex-wrap:wrap;">
                  <strong style="font-size:0.86rem;">Hal. ${pageNumber} · Terjemahan</strong>
                  <span class="pill pill-sage" id="pdf-bi-status">Siap</span>
                </div>
                <div class="action-row" style="gap:0.3rem;">
                  <button type="button" class="btn ${bilingualStyle === 'bilingual' ? 'btn-primary' : 'btn-ghost'} btn-xs" data-pdf-bi-style="bilingual">Bilingual</button>
                  <button type="button" class="btn ${bilingualStyle === 'id-only' ? 'btn-primary' : 'btn-ghost'} btn-xs" data-pdf-bi-style="id-only">Indonesia</button>
                  <button type="button" class="btn btn-ghost btn-xs" id="pdf-bi-retranslate" title="Terjemahkan ulang halaman ini">${ICONS.refresh}</button>
                </div>
              </div>
              <div class="pdf-bi-list" id="pdf-bi-list">
                <p style="font-size:0.85rem; color:var(--ink-muted); margin:0;">Mengekstrak teks halaman...</p>
              </div>
            </aside>
          ` : ''}
        </div>
      </div>

      <div id="reader-popover-host"></div>
      <div id="translation-card-host"></div>
      ${this._renderSelectionBarMarkup(false)}
    `;

    // Listeners header & toolbar
    this.overlay.querySelector('#reader-back').addEventListener('click', () => this.close());
    this.overlay.querySelector('#reader-btn-appearance').addEventListener('click', () => this._togglePopover('appearance'));
    this.overlay.querySelector('#reader-btn-notes').addEventListener('click', () => this._togglePopover('notes'));
    this.overlay.querySelector('#pdf-toggle-warm')?.addEventListener('click', () => {
      const next = !this.getPrefs().pdfWarmFilter;
      this.updatePrefs({ pdfWarmFilter: next });
      const canvas = this.overlay.querySelector('#pdf-canvas');
      if (canvas) {
        canvas.className = `pdf-canvas ${next ? `warm-${this.getPrefs().theme}` : ''}`;
      }
      const btn = this.overlay.querySelector('#pdf-toggle-warm');
      if (btn) {
        btn.className = `btn ${next ? 'btn-secondary' : 'btn-ghost'} btn-xs hide-xs`;
        btn.textContent = next ? 'Hangat: On' : 'Hangat: Off';
      }
    });

    this.overlay.querySelector('#pdf-btn-bilingual').addEventListener('click', async () => {
      this.pdfState.layoutMode = this.pdfState.layoutMode === 'pdf' ? 'bilingual' : 'pdf';
      this.pdfState.autoFit = true;
      this._renderPdfJsShell();
      await this._renderCurrentPdfPage();
    });

    this.overlay.querySelector('#pdf-mode-split')?.addEventListener('click', async () => {
      this.pdfState.layoutMode = 'bilingual';
      this.pdfState.autoFit = true;
      this._renderPdfJsShell();
      await this._renderCurrentPdfPage();
    });

    this.overlay.querySelector('#pdf-mode-text')?.addEventListener('click', () => {
      this.pdfState.layoutMode = 'text-only';
      this._renderPdfJsShell();
      this._renderPdfBilingualList();
      if (this.pdfState.paragraphs.length > 0) this._translateCurrentPdfPage(false);
    });

    this.overlay.querySelectorAll('[data-pdf-bi-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextStyle = btn.dataset.pdfBiStyle;
        this.pdfState.bilingualStyle = nextStyle;
        this.updatePrefs({ translationPageMode: nextStyle });
        this.overlay.querySelectorAll('[data-pdf-bi-style]').forEach((b) => {
          b.className = `btn ${b.dataset.pdfBiStyle === nextStyle ? 'btn-primary' : 'btn-ghost'} btn-xs`;
        });
        this._renderPdfBilingualList();
      });
    });

    this.overlay.querySelector('#pdf-bi-retranslate')?.addEventListener('click', () => {
      this._translateCurrentPdfPage(true);
    });

    this.overlay.querySelector('#pdf-prev')?.addEventListener('click', () => {
      if (this.pdfState.pageNumber > 1) this._goToPdfPage(this.pdfState.pageNumber - 1);
    });
    this.overlay.querySelector('#pdf-next')?.addEventListener('click', () => {
      if (this.pdfState.pageNumber < this.pdfState.numPages) this._goToPdfPage(this.pdfState.pageNumber + 1);
    });

    const pageInput = this.overlay.querySelector('#pdf-page-input');
    pageInput?.addEventListener('change', () => {
      const target = Math.max(1, Math.min(this.pdfState.numPages, Number(pageInput.value) || 1));
      this._goToPdfPage(target);
    });

    this.overlay.querySelector('#pdf-zoom-out')?.addEventListener('click', async () => {
      this.pdfState.autoFit = false;
      this.pdfState.scale = Math.max(0.6, Number((this.pdfState.scale - 0.15).toFixed(2)));
      await this._renderCurrentPdfPage();
    });
    this.overlay.querySelector('#pdf-zoom-in')?.addEventListener('click', async () => {
      this.pdfState.autoFit = false;
      this.pdfState.scale = Math.min(2.4, Number((this.pdfState.scale + 0.15).toFixed(2)));
      await this._renderCurrentPdfPage();
    });
    this.overlay.querySelector('#pdf-zoom-fit')?.addEventListener('click', async () => {
      this.pdfState.autoFit = true;
      await this._renderCurrentPdfPage();
    });

    this.overlay.querySelector('#pdf-add-note')?.addEventListener('click', () => this._openManualNotePrompt());

    this._bindSelectionListeners();
    this._renderPopover();
  }

  async _goToPdfPage(pageNumber) {
    if (!this.pdfState.pdfDoc) return;
    const clamped = Math.max(1, Math.min(this.pdfState.numPages, pageNumber));
    this.pdfState.pageNumber = clamped;
    this._hideSelectionBar();
    this._closeTranslationCard();

    // Simpan progres ke IndexedDB + Cloud Sync (memanfaatkan chapterIndex 0..5000 yang sudah valid di firestore.rules)
    const pct = Math.min(100, Math.round((clamped / Math.max(1, this.pdfState.numPages)) * 100));
    this.book.progress = {
      chapterIndex: clamped - 1,
      scrollRatio: Number((clamped / Math.max(1, this.pdfState.numPages)).toFixed(3)),
      percent: pct,
    };
    if (clamped >= this.pdfState.numPages) this.book.shelf = 'finished';
    this.book.lastReadAt = new Date().toISOString();
    this.book = await saveBook(this.book);
    this.onBookUpdated(this.book, { debounced: true });

    const pageInput = this.overlay.querySelector('#pdf-page-input');
    if (pageInput) pageInput.value = String(clamped);
    const prevBtn = this.overlay.querySelector('#pdf-prev');
    const nextBtn = this.overlay.querySelector('#pdf-next');
    if (prevBtn) prevBtn.disabled = clamped <= 1;
    if (nextBtn) nextBtn.disabled = clamped >= this.pdfState.numPages;
    const headerSub = this.overlay.querySelector('#pdf-header-sub');
    if (headerSub) headerSub.textContent = `Hal. ${clamped} / ${this.pdfState.numPages} · ${pct}% · Blok teks untuk terjemah cepat`;
    const biHeadTitle = this.overlay.querySelector('.pdf-bi-head strong');
    if (biHeadTitle) biHeadTitle.textContent = `Hal. ${clamped} · Terjemahan`;

    const canvasCol = this.overlay.querySelector('#pdf-canvas-col');
    if (canvasCol) canvasCol.scrollTop = 0;

    await this._renderCurrentPdfPage();
  }

  async _renderCurrentPdfPage() {
    const { pdfjs, pdfDoc, pageNumber, layoutMode } = this.pdfState;
    if (!pdfjs || !pdfDoc) return;

    if (this.pdfState.renderToken) this.pdfState.renderToken.cancelled = true;
    const token = { cancelled: false };
    this.pdfState.renderToken = token;

    const canvasEl = this.overlay.querySelector('#pdf-canvas');
    const textLayerEl = this.overlay.querySelector('#pdf-text-layer');
    const pageShellEl = this.overlay.querySelector('#pdf-page-shell');
    const canvasColEl = this.overlay.querySelector('#pdf-canvas-col');
    if (!canvasEl) return;

    try {
      // Hitung skala otomatis agar pas di lebar layar saat autoFit aktif
      if (this.pdfState.autoFit && canvasColEl && layoutMode !== 'text-only') {
        const page = await pdfDoc.getPage(pageNumber);
        if (token.cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const availW = Math.max(280, (canvasColEl.clientWidth || 720) - 36);
        const targetScale = Math.max(0.65, Math.min(1.65, availW / baseViewport.width));
        this.pdfState.scale = Number(targetScale.toFixed(2));
      }

      const zoomBtn = this.overlay.querySelector('#pdf-zoom-fit');
      if (zoomBtn) zoomBtn.textContent = `${Math.round(this.pdfState.scale * 100)}%`;

      const { paragraphs } = await renderPdfPageToDom({
        pdfjs,
        pdfDoc,
        pageNumber,
        canvasEl,
        textLayerEl,
        pageWrapEl: pageShellEl,
        scale: this.pdfState.scale,
        renderToken: token,
      });

      if (token.cancelled) return;
      this.pdfState.paragraphs = paragraphs;

      if (this.pdfState.layoutMode !== 'pdf') {
        this._renderPdfBilingualList();
        await this._translateCurrentPdfPage(false);
      }
    } catch (err) {
      if (!token.cancelled) {
        console.error('Render PDF page gagal:', err);
        this.showToast(`Gagal merender halaman PDF: ${err.message || 'kesalahan tidak diketahui'}`);
      }
    }
  }

  _renderPdfBilingualList() {
    const listEl = this.overlay.querySelector('#pdf-bi-list');
    if (!listEl) return;
    const { paragraphs, pageNumber, bilingualStyle, translations } = this.pdfState;
    const dir = this.getPrefs().translationDirection || 'en-id';

    if (!paragraphs || paragraphs.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state" style="padding:1.4rem 1rem;">
          <h3 style="font-size:0.98rem;">Halaman ini tidak memiliki lapisan teks</h3>
          <p style="font-size:0.82rem; margin:0;">Kemungkinan halaman ${pageNumber} adalah hasil pindaian gambar (scan) atau halaman sampul tanpa teks digital.</p>
        </div>
      `;
      const statusEl = this.overlay.querySelector('#pdf-bi-status');
      if (statusEl) statusEl.textContent = 'Tanpa teks';
      return;
    }

    listEl.innerHTML = paragraphs
      .map((para, idx) => {
        const key = `${pageNumber}|${dir}|${idx}`;
        const tr = translations.get(key);
        const isIdOnly = bilingualStyle === 'id-only' && Boolean(tr?.text);
        return `
          <div class="pdf-bi-item ${isIdOnly ? 'id-only' : ''}" data-pdf-para="${idx}">
            <p class="pdf-bi-orig ${para.isHeading ? 'is-heading' : ''}">${escapeHtml(para.text)}</p>
            ${
              tr?.error
                ? `<p class="pdf-bi-trans" style="border-left-color:var(--accent); background:var(--accent-soft); color:var(--accent);">${escapeHtml(tr.error)} <button type="button" class="btn btn-ghost btn-xs" data-pdf-retry-para="${idx}">Coba lagi</button></p>`
                : tr?.text
                  ? `<p class="pdf-bi-trans">${escapeHtml(tr.text)}</p>`
                  : `<p class="pdf-bi-trans is-loading">Menunggu terjemahan...</p>`
            }
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-pdf-retry-para]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.pdfRetryPara);
        this._translateSinglePdfParagraph(idx, true);
      });
    });
  }

  async _translateSinglePdfParagraph(idx, force = false) {
    const { pageNumber, paragraphs, translations } = this.pdfState;
    const para = paragraphs[idx];
    if (!para) return;
    const prefs = this.getPrefs();
    const dir = prefs.translationDirection || 'en-id';
    const { sourceLang, targetLang } = parseDirection(dir);
    const key = `${pageNumber}|${dir}|${idx}`;

    if (!force && translations.get(key)?.text) return;

    try {
      const res = await translateText(para.text, {
        sourceLang,
        targetLang,
        enginePref: prefs.translationEngine || 'auto',
        geminiApiKey: prefs.geminiApiKey || '',
        signal: this.pdfState.translateAbort?.signal,
      });
      if (this.pdfState.pageNumber !== pageNumber) return;
      translations.set(key, { text: res.text, engineLabel: res.engineLabel });
    } catch (err) {
      if (err?.name === 'AbortError') return;
      if (this.pdfState.pageNumber !== pageNumber) return;
      translations.set(key, { error: err.message || 'Gagal menerjemahkan.' });
    }

    this._renderPdfBilingualList();
  }

  async _translateCurrentPdfPage(force = false) {
    if (this.pdfState.translateAbort) this.pdfState.translateAbort.abort();
    const abort = new AbortController();
    this.pdfState.translateAbort = abort;

    const { pageNumber, paragraphs, translations } = this.pdfState;
    const prefs = this.getPrefs();
    const dir = prefs.translationDirection || 'en-id';
    const { sourceLang, targetLang } = parseDirection(dir);

    const statusEl = this.overlay.querySelector('#pdf-bi-status');
    if (!paragraphs || paragraphs.length === 0) return;

    this.pdfState.isTranslatingPage = true;
    let done = 0;

    for (let i = 0; i < paragraphs.length; i += 1) {
      if (abort.signal.aborted || !this.book || this.pdfState.pageNumber !== pageNumber) return;
      const key = `${pageNumber}|${dir}|${i}`;
      if (!force && translations.get(key)?.text) {
        done += 1;
        if (statusEl) statusEl.textContent = `${done}/${paragraphs.length}`;
        continue;
      }

      if (statusEl) statusEl.textContent = `Menerjemahkan ${done + 1}/${paragraphs.length}...`;
      try {
        const res = await translateText(paragraphs[i].text, {
          sourceLang,
          targetLang,
          enginePref: prefs.translationEngine || 'auto',
          geminiApiKey: prefs.geminiApiKey || '',
          signal: abort.signal,
          onDownloadProgress: (pct) => {
            if (statusEl) statusEl.textContent = `Unduh AI ${pct}%`;
          },
        });
        if (abort.signal.aborted || this.pdfState.pageNumber !== pageNumber) return;
        translations.set(key, { text: res.text, engineLabel: res.engineLabel });
        done += 1;
      } catch (err) {
        if (err?.name === 'AbortError') return;
        translations.set(key, { error: err.message || 'Gagal menerjemahkan.' });
      }
      this._renderPdfBilingualList();
    }

    this.pdfState.isTranslatingPage = false;
    if (statusEl && !abort.signal.aborted) {
      statusEl.textContent = `Bilingual · ${done}/${paragraphs.length}`;
    }
  }

  // ============================================================================
  // Pembaca Teks / EPUB (4 Level Terjemahan: Kata, Kalimat, Paragraf, 1 Halaman/Bab)
  // ============================================================================
  _renderTextReader(restoreScroll = false) {
    this._resetTextTranslationRuntime();
    this._closeTranslationCard();

    const prefs = this.getPrefs();
    const chapters = this.book.chapters || [];
    const needsDriveEpub = chapters.length === 0 && Boolean(this.book.chaptersOmitted);
    const current =
      chapters[this.chapterIndex] ||
      (needsDriveEpub
        ? {
            title: this.book.title,
            html: `
              <h2>${escapeHtml(this.book.title)}</h2>
              <p>Buku ini disinkronkan dari perangkat lainmu dengan <strong>progres baca ${Math.round(this.book.progress?.percent || 0)}%</strong> beserta seluruh sorotan dan penandanya.</p>
              ${this.book.driveFileId && this.onDownloadFromDrive
                ? `<p>Berkas EPUB lengkapnya tersedia di Google Drive pribadimu. Ketuk tombol di bawah untuk mengunduh isi bab ke perangkat ini dan langsung lanjut membaca di posisi terakhir:</p>
                   <p><button type="button" class="btn btn-primary" id="reader-drive-download-epub">${ICONS.drive} Unduh Naskah EPUB dari Google Drive</button></p>`
                : `<p>Karena ukuran naskah EPUB-nya melebihi batas dokumen cloud (&gt;700 KB), unggah berkas EPUB aslinya lewat tombol <strong>Unggah</strong> atau <strong>Google Drive</strong> untuk membaca isi halamannya langsung di perangkat ini.</p>`
              }
            `,
          }
        : { title: this.book.title, html: '<p>Isi buku kosong.</p>' });
    const isBookmarked = this.bookmarks.some((b) => b.chapterIndex === this.chapterIndex);
    const totalChapters = Math.max(1, chapters.length);
    const basePercent = Math.round(((this.chapterIndex + 0.5) / totalChapters) * 100);
    const displayPercent = Math.max(0, Math.min(100, Math.round(this.book.progress?.percent || basePercent)));
    const showParaBtn = prefs.showParagraphTranslateBtn !== false;
    const isTrActive = this.textTrMode !== 'original';

    const articleClasses = [
      'reader-article',
      `font-${prefs.fontFamily}`,
      showParaBtn ? 'show-para-tr' : '',
      this.textTrMode === 'id-only' ? 'mode-id-only' : '',
    ]
      .filter(Boolean)
      .join(' ');

    this.overlay.innerHTML = `
      <header class="reader-bar">
        <button class="btn btn-ghost btn-sm" id="reader-back">${ICONS.back} <span class="hide-xs">Rak</span></button>
        <div class="reader-title-group">
          <h2 class="reader-book-title">${escapeHtml(this.book.title)}</h2>
          <div class="reader-chapter-sub">${escapeHtml(current.title)}</div>
        </div>
        <div class="reader-controls">
          <button class="btn ${isTrActive ? 'btn-primary' : 'btn-secondary'} btn-sm" id="reader-btn-translate" title="Terjemahkan kata, paragraf, atau halaman (Bilingual)">
            ${ICONS.translate} <span class="hide-xs">${this.textTrMode === 'bilingual' ? 'Bilingual' : this.textTrMode === 'id-only' ? 'Indonesia' : 'Terjemah'}</span>
          </button>
          <button class="btn btn-ghost btn-icon" id="reader-btn-toc" title="Daftar Isi (${totalChapters} bagian)" aria-label="Daftar Isi">${ICONS.list}</button>
          <button class="btn btn-ghost btn-icon" id="reader-btn-bookmark" title="${isBookmarked ? 'Hapus Penanda' : 'Tandai Halaman'}" aria-label="Penanda Halaman">
            ${isBookmarked ? ICONS.bookmarkFilled : ICONS.bookmark}
          </button>
          <button class="btn btn-ghost btn-sm" id="reader-btn-notes" title="Sorotan &amp; Catatan">${ICONS.feather} <span class="hide-xs">${this.highlights.length}</span></button>
          <button class="btn btn-secondary btn-sm" id="reader-btn-appearance" title="Atur Tampilan &amp; Warna">Aa</button>
          <button class="btn btn-ghost btn-icon" id="reader-btn-zen" title="Mode Fokus (sembunyikan bilah)" aria-label="Mode Fokus">${ICONS.focus}</button>
        </div>
      </header>

      <div class="reader-stage" id="reader-stage">
        <div class="reader-page width-${prefs.readingWidth}" id="reader-page">
          <article
            id="reader-article"
            class="${articleClasses}"
            style="font-size:${prefs.fontSize}px; line-height:${prefs.lineHeight};"
          >
            ${current.html}
          </article>
        </div>
      </div>

      <footer class="reader-footer">
        <button class="btn btn-ghost btn-sm" id="reader-prev-ch" ${this.chapterIndex <= 0 ? 'disabled style="opacity:0.4;pointer-events:none;"' : ''}>← Sebelumnya</button>
        <div style="display:flex; align-items:center; gap:0.75rem;">
          <span>Bagian ${this.chapterIndex + 1} / ${totalChapters}</span>
          <span>·</span>
          <span id="reader-pct-label" style="font-variant-numeric:tabular-nums;">${displayPercent}%</span>
        </div>
        <button class="btn btn-ghost btn-sm" id="reader-next-ch">
          ${this.chapterIndex < totalChapters - 1 ? 'Berikutnya →' : 'Tandai Selesai ✓'}
        </button>
      </footer>

      <div id="reader-popover-host"></div>
      <div id="translation-card-host"></div>
      ${this._renderSelectionBarMarkup(true)}
    `;

    this._applyHighlightsToArticle();
    this._prepareTranslatableBlocks();

    // Event Listeners
    this.overlay.querySelector('#reader-back').addEventListener('click', () => this.close());
    this.overlay.querySelector('#reader-btn-translate').addEventListener('click', () => this._togglePopover('translate'));
    this.overlay.querySelector('#reader-btn-toc').addEventListener('click', () => this._togglePopover('toc'));
    this.overlay.querySelector('#reader-btn-appearance').addEventListener('click', () => this._togglePopover('appearance'));
    this.overlay.querySelector('#reader-btn-notes').addEventListener('click', () => this._togglePopover('notes'));
    this.overlay.querySelector('#reader-btn-bookmark').addEventListener('click', () => this._toggleBookmark());
    this.overlay.querySelector('#reader-btn-zen').addEventListener('click', () => this._toggleZen(!this.zenMode));

    this.overlay.querySelector('#reader-drive-download-epub')?.addEventListener('click', async (e) => {
      if (!this.onDownloadFromDrive) return;
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Mengunduh EPUB dari Google Drive...';
      try {
        const refreshed = await this.onDownloadFromDrive(this.book);
        if (refreshed) {
          this.book = structuredClone(refreshed);
          const total = Math.max(1, this.book.chapters?.length || 1);
          this.chapterIndex = Math.max(0, Math.min(this.book.progress?.chapterIndex || 0, total - 1));
          this._renderTextReader(true);
        }
      } catch (err) {
        btn.disabled = false;
        btn.innerHTML = `${ICONS.drive} Unduh Naskah EPUB dari Google Drive`;
        this.showToast(err.message || 'Gagal mengunduh EPUB dari Google Drive.');
      }
    });

    this.overlay.querySelector('#reader-prev-ch').addEventListener('click', () => {
      if (this.chapterIndex > 0) this._goToChapter(this.chapterIndex - 1);
    });
    this.overlay.querySelector('#reader-next-ch').addEventListener('click', async () => {
      if (this.chapterIndex < totalChapters - 1) {
        this._goToChapter(this.chapterIndex + 1);
      } else {
        this.book.shelf = 'finished';
        this.book.progress = { chapterIndex: this.chapterIndex, scrollRatio: 1, percent: 100 };
        this.book = await saveBook(this.book);
        this.onBookUpdated(this.book, { debounced: false });
        this.showToast(`Selamat! "${this.book.title}" ditandai selesai dibaca.`);
      }
    });

    const stage = this.overlay.querySelector('#reader-stage');
    if (restoreScroll && this.book.progress?.chapterIndex === this.chapterIndex && this.book.progress?.scrollRatio > 0) {
      requestAnimationFrame(() => {
        const maxScroll = Math.max(0, stage.scrollHeight - stage.clientHeight);
        stage.scrollTop = Math.round(maxScroll * this.book.progress.scrollRatio);
      });
    } else {
      stage.scrollTop = 0;
    }

    stage.addEventListener('scroll', () => {
      this._hideSelectionBar();
      if (chapters.length === 0) return;
      const maxScroll = Math.max(1, stage.scrollHeight - stage.clientHeight);
      const ratio = Math.min(1, Math.max(0, stage.scrollTop / maxScroll));
      const overallPct = Math.min(100, Math.round(((this.chapterIndex + ratio) / totalChapters) * 100));
      const pctLabel = this.overlay.querySelector('#reader-pct-label');
      if (pctLabel) pctLabel.textContent = `${overallPct}%`;

      clearTimeout(this.scrollSaveTimer);
      this.scrollSaveTimer = setTimeout(async () => {
        if (!this.book) return;
        this.book.progress = { chapterIndex: this.chapterIndex, scrollRatio: ratio, percent: overallPct };
        this.book.lastReadAt = new Date().toISOString();
        this.book = await saveBook(this.book);
        this.onBookUpdated(this.book, { debounced: true });
      }, 350);
    });

    // Klik ruang baca menutup popover
    stage.addEventListener('click', (e) => {
      if (e.target.closest('.tr-para-btn') || e.target.closest('.impi-tr-inline')) return;
      if (e.target.closest('mark.impi-hl')) {
        const hlId = e.target.closest('mark.impi-hl').dataset.hlId;
        const found = this.highlights.find((h) => h.id === hlId);
        if (found) {
          this.activePopover = 'notes';
          this._renderPopover();
        }
        return;
      }
      if (this.activePopover) {
        this.activePopover = null;
        this._renderPopover();
      }
    });

    this._bindSelectionListeners();
    this._renderPopover();

    // Pertahankan mode Bilingual / Indonesia otomatis saat berpindah bab
    if (this.textTrMode !== 'original') {
      this._startChapterAutoTranslation();
    }
  }

  _renderSelectionBarMarkup(includeHighlights) {
    return `
      <div id="selection-bar" class="selection-bar is-hidden">
        <button type="button" class="btn btn-primary btn-xs" id="sel-translate" title="Terjemahkan kata/kalimat terpilih">
          ${ICONS.translate} Terjemahkan
        </button>
        ${includeHighlights ? `
          <button type="button" class="btn btn-secondary btn-xs" id="sel-translate-para" title="Sisipkan terjemahan bilingual di bawah paragraf ini">
            Paragraf
          </button>
          <span class="sel-divider"></span>
          <button type="button" class="hl-swatch" data-color="honey" title="Sorot Madu"></button>
          <button type="button" class="hl-swatch" data-color="terracotta" title="Sorot Terakota"></button>
          <button type="button" class="hl-swatch" data-color="sage" title="Sorot Sage"></button>
        ` : `<span class="sel-divider"></span>`}
        <button type="button" class="btn btn-ghost btn-xs" id="sel-add-note">Catat</button>
      </div>
    `;
  }

  _bindSelectionListeners() {
    document.removeEventListener('mouseup', this._onSelectionChange);
    document.removeEventListener('touchend', this._onSelectionChange);
    document.removeEventListener('selectionchange', this._onSelectionChangeDebounced);
    document.addEventListener('mouseup', this._onSelectionChange);
    document.addEventListener('touchend', this._onSelectionChange);
    document.addEventListener('selectionchange', this._onSelectionChangeDebounced);

    const bar = this.overlay.querySelector('#selection-bar');
    if (!bar) return;

    bar.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => e.preventDefault());
    });

    bar.querySelector('#sel-translate')?.addEventListener('click', () => {
      if (!this.pendingSelection) return;
      const snap = { ...this.pendingSelection };
      this._hideSelectionBar();
      this._openTranslationCard(snap);
    });

    bar.querySelector('#sel-translate-para')?.addEventListener('click', () => {
      const blockEl = this.pendingSelection?.blockEl;
      window.getSelection()?.removeAllRanges();
      this._hideSelectionBar();
      if (blockEl) {
        this._translateBlockInline(blockEl, { toggleIfVisible: false });
      }
    });

    bar.querySelectorAll('.hl-swatch').forEach((btn) => {
      btn.addEventListener('click', () => this._createHighlightFromSelection(btn.dataset.color, false));
    });
    bar.querySelector('#sel-add-note')?.addEventListener('click', () => this._createHighlightFromSelection('honey', true));
  }

  _getBlockPlainText(blockEl) {
    if (!blockEl) return '';
    const clone = blockEl.cloneNode(true);
    clone.querySelectorAll('.tr-para-btn, .impi-tr-inline').forEach((el) => el.remove());
    return normalizeTextForTranslation(clone.textContent || '');
  }

  _prepareTranslatableBlocks() {
    const article = this.overlay.querySelector('#reader-article');
    if (!article) return;

    const candidates = [...article.querySelectorAll(TRANSLATABLE_SELECTOR)].filter((el) => {
      if (el.closest('.impi-tr-inline')) return false;
      // Hindari membungkus elemen induk yang memiliki sub-blok (mis. blockquote berisi <p>)
      if (el.querySelector('p, blockquote, li')) return false;
      const text = normalizeTextForTranslation(el.textContent || '');
      return text.length >= 2;
    });

    this.textTrStats = { done: 0, total: candidates.length };

    candidates.forEach((el, idx) => {
      el.classList.add('tr-block');
      el.dataset.trIdx = String(idx);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tr-para-btn';
      btn.title = 'Terjemahkan paragraf ini (Bilingual)';
      btn.setAttribute('aria-label', 'Terjemahkan paragraf ini');
      btn.innerHTML = ICONS.translate;
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._translateBlockInline(el, { toggleIfVisible: true });
      });
      el.insertBefore(btn, el.firstChild);
    });
  }

  async _translateBlockInline(blockEl, { toggleIfVisible = false, force = false, signal = undefined } = {}) {
    if (!blockEl || !blockEl.isConnected) return false;
    const text = this._getBlockPlainText(blockEl);
    if (!text) return false;

    const existingBox =
      blockEl.nextElementSibling?.classList.contains('impi-tr-inline') ? blockEl.nextElementSibling : null;
    const triggerBtn = blockEl.querySelector('.tr-para-btn');

    if (existingBox && toggleIfVisible && !force) {
      if (existingBox.style.display === 'none') {
        existingBox.style.display = '';
        triggerBtn?.classList.add('is-active');
      } else {
        existingBox.style.display = 'none';
        triggerBtn?.classList.remove('is-active');
      }
      return true;
    }

    if (existingBox && !force && existingBox.dataset.trDone === 'true') {
      existingBox.style.display = '';
      triggerBtn?.classList.add('is-active');
      return true;
    }

    const box = existingBox || document.createElement('div');
    box.className = 'impi-tr-inline is-loading';
    box.style.display = '';
    box.dataset.trDone = 'false';
    box.textContent = 'Menerjemahkan paragraf...';
    if (!existingBox) {
      blockEl.insertAdjacentElement('afterend', box);
    }
    triggerBtn?.classList.add('is-loading');

    const prefs = this.getPrefs();
    const { sourceLang, targetLang } = parseDirection(prefs.translationDirection || 'en-id');

    try {
      const res = await translateText(text, {
        sourceLang,
        targetLang,
        enginePref: prefs.translationEngine || 'auto',
        geminiApiKey: prefs.geminiApiKey || '',
        signal,
        onDownloadProgress: (pct) => {
          if (box.isConnected) box.textContent = `Mengunduh paket bahasa offline Chrome AI (${pct}%)...`;
        },
      });
      if (!blockEl.isConnected || signal?.aborted) return false;

      box.className = 'impi-tr-inline';
      box.dataset.trDone = 'true';
      blockEl.dataset.trTranslated = 'true';
      box.innerHTML = `
        <div>${escapeHtml(res.text)}</div>
        <div class="impi-tr-inline-meta">
          <span>${escapeHtml(res.engineLabel)}${res.fromCache ? ' · Cache' : ''}</span>
          <button type="button" class="btn btn-ghost btn-xs" style="padding:0.12rem 0.45rem; font-size:0.72rem;" data-hide-inline-tr>Sembunyikan</button>
        </div>
      `;
      box.querySelector('[data-hide-inline-tr]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.textTrMode === 'id-only') {
          this._setTextTranslationMode('bilingual');
          return;
        }
        box.style.display = 'none';
        triggerBtn?.classList.remove('is-active');
      });

      triggerBtn?.classList.remove('is-loading');
      triggerBtn?.classList.add('is-active');
      this._recountTranslatedBlocks();
      return true;
    } catch (err) {
      triggerBtn?.classList.remove('is-loading');
      if (err?.name === 'AbortError') {
        if (!existingBox) box.remove();
        return false;
      }
      box.className = 'impi-tr-inline is-error';
      box.innerHTML = `
        <span>${escapeHtml(err.message || 'Gagal menerjemahkan paragraf.')}</span>
        <button type="button" class="btn btn-ghost btn-xs" style="margin-left:0.5rem;" data-retry-inline-tr>Coba lagi</button>
      `;
      box.querySelector('[data-retry-inline-tr]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        this._translateBlockInline(blockEl, { force: true });
      });
      return false;
    }
  }

  _recountTranslatedBlocks() {
    const article = this.overlay.querySelector('#reader-article');
    if (!article) return;
    const blocks = article.querySelectorAll('.tr-block');
    const done = article.querySelectorAll('.tr-block[data-tr-translated="true"]').length;
    this.textTrStats = { done, total: blocks.length };
    const statusEl = this.overlay.querySelector('#tr-popover-progress');
    if (statusEl) {
      statusEl.textContent = `${done} / ${blocks.length} paragraf diterjemahkan`;
    }
  }

  _setTextTranslationMode(mode) {
    this.textTrMode = mode;
    if (mode !== 'original') {
      this.updatePrefs({ translationPageMode: mode });
    }

    const article = this.overlay.querySelector('#reader-article');
    const topBtn = this.overlay.querySelector('#reader-btn-translate');
    if (topBtn) {
      const active = mode !== 'original';
      topBtn.className = `btn ${active ? 'btn-primary' : 'btn-secondary'} btn-sm`;
      topBtn.innerHTML = `${ICONS.translate} <span class="hide-xs">${mode === 'bilingual' ? 'Bilingual' : mode === 'id-only' ? 'Indonesia' : 'Terjemah'}</span>`;
    }

    if (!article) return;

    if (mode === 'original') {
      this._resetTextTranslationRuntime();
      article.classList.remove('mode-id-only');
      article.querySelectorAll('.impi-tr-inline').forEach((el) => {
        el.style.display = 'none';
      });
      article.querySelectorAll('.tr-para-btn').forEach((btn) => btn.classList.remove('is-active'));
      this._renderPopover();
      return;
    }

    article.classList.toggle('mode-id-only', mode === 'id-only');
    // Tampilkan kembali paragraf yang sudah diterjemahkan sebelumnya
    article.querySelectorAll('.impi-tr-inline[data-tr-done="true"]').forEach((el) => {
      el.style.display = '';
    });
    article.querySelectorAll('.tr-block[data-tr-translated="true"] .tr-para-btn').forEach((btn) => {
      btn.classList.add('is-active');
    });

    this._startChapterAutoTranslation();
    this._renderPopover();
  }

  _startChapterAutoTranslation() {
    const article = this.overlay.querySelector('#reader-article');
    const stage = this.overlay.querySelector('#reader-stage');
    if (!article || !stage) return;

    if (this.textTrObserver) {
      this.textTrObserver.disconnect();
      this.textTrObserver = null;
    }
    if (!this.textTrAbort) {
      this.textTrAbort = new AbortController();
    }

    const blocks = [...article.querySelectorAll('.tr-block')];
    const pendingQueue = [];
    let isProcessing = false;

    const processQueue = async () => {
      if (isProcessing) return;
      isProcessing = true;
      while (pendingQueue.length > 0 && this.textTrMode !== 'original' && !this.textTrAbort?.signal.aborted) {
        const block = pendingQueue.shift();
        this.textTrQueue.delete(block);
        if (!block.isConnected || block.dataset.trTranslated === 'true') continue;
        await this._translateBlockInline(block, {
          toggleIfVisible: false,
          signal: this.textTrAbort.signal,
        });
      }
      isProcessing = false;
    };

    const enqueueBlock = (block) => {
      if (!block || block.dataset.trTranslated === 'true' || this.textTrQueue.has(block)) return;
      this.textTrQueue.add(block);
      pendingQueue.push(block);
      processQueue();
    };

    // Gunakan IntersectionObserver agar paragraf pada 1 halaman yang sedang terlihat langsung diterjemahkan lebih dulu
    if (typeof IntersectionObserver !== 'undefined') {
      this.textTrObserver = new IntersectionObserver(
        (entries) => {
          const visible = entries
            .filter((en) => en.isIntersecting)
            .sort((a, b) => Number(a.target.dataset.trIdx) - Number(b.target.dataset.trIdx));
          for (const en of visible) {
            enqueueBlock(en.target);
          }
        },
        { root: stage, rootMargin: '180px 0px 260px 0px', threshold: 0.01 }
      );
      blocks.forEach((b) => this.textTrObserver.observe(b));
    } else {
      blocks.slice(0, 10).forEach(enqueueBlock);
    }
  }

  async _translateAllBlocksInChapter() {
    const article = this.overlay.querySelector('#reader-article');
    if (!article) return;

    if (this.textTrMode === 'original') {
      this.textTrMode = this.getPrefs().translationPageMode || 'bilingual';
      this._setTextTranslationMode(this.textTrMode);
    }

    if (!this.textTrAbort) {
      this.textTrAbort = new AbortController();
    }
    this.textTrTranslatingAll = true;
    this._renderPopover();

    const blocks = [...article.querySelectorAll('.tr-block')];
    for (const block of blocks) {
      if (this.textTrAbort.signal.aborted || this.textTrMode === 'original') break;
      if (block.dataset.trTranslated === 'true') continue;
      await this._translateBlockInline(block, {
        toggleIfVisible: false,
        signal: this.textTrAbort.signal,
      });
    }

    this.textTrTranslatingAll = false;
    this._renderPopover();
    if (!this.textTrAbort?.signal.aborted) {
      this.showToast('Seluruh bab selesai diterjemahkan!');
    }
  }

  // ============================================================================
  // Kartu Pop-Up Terjemahan (1 Kata + Kamus, 1 Kalimat, atau Seleksi Paragraf)
  // ============================================================================
  async _openTranslationCard({ text, rect, blockEl, source }, directionOverride = null) {
    const clean = normalizeTextForTranslation(text);
    if (!clean) return;

    if (this.trCardAbort) this.trCardAbort.abort();
    const abort = new AbortController();
    this.trCardAbort = abort;

    const prefs = this.getPrefs();
    const direction = directionOverride || prefs.translationDirection || 'en-id';
    const { sourceLang, targetLang, label: dirLabel } = parseDirection(direction);
    const scope = classifySelectionScope(clean);

    this.trCardState = {
      text: clean,
      rect,
      blockEl,
      source,
      scope,
      direction,
      dirLabel,
      loading: true,
      downloadPct: null,
      result: null,
      error: '',
    };
    this._renderTranslationCard();

    try {
      const res = await translateText(clean, {
        sourceLang,
        targetLang,
        enginePref: prefs.translationEngine || 'auto',
        geminiApiKey: prefs.geminiApiKey || '',
        preferDictionary: scope === 'word',
        signal: abort.signal,
        onDownloadProgress: (pct) => {
          if (this.trCardState) {
            this.trCardState.downloadPct = pct;
            this._renderTranslationCard();
          }
        },
      });
      if (abort.signal.aborted || !this.trCardState) return;
      this.trCardState.loading = false;
      this.trCardState.result = res;
      this._renderTranslationCard();
    } catch (err) {
      if (err?.name === 'AbortError' || !this.trCardState) return;
      this.trCardState.loading = false;
      this.trCardState.error = err.message || 'Gagal menerjemahkan teks.';
      this._renderTranslationCard();
    }
  }

  _closeTranslationCard() {
    if (this.trCardAbort) {
      this.trCardAbort.abort();
      this.trCardAbort = null;
    }
    this.trCardState = null;
    const host = this.overlay.querySelector('#translation-card-host');
    if (host) host.innerHTML = '';
  }

  _renderTranslationCard() {
    const host = this.overlay.querySelector('#translation-card-host');
    if (!host) return;
    const st = this.trCardState;
    if (!st) {
      host.innerHTML = '';
      return;
    }

    const res = st.result;
    const dict = Array.isArray(res?.dictionary) ? res.dictionary : [];
    const nextDir = st.direction === 'id-en' ? 'en-id' : 'id-en';

    host.innerHTML = `
      <aside class="translation-card" id="translation-card" role="dialog" aria-label="Hasil Terjemahan">
        <div class="tr-card-head">
          <div class="tr-card-badges">
            <span class="pill pill-sage">${escapeHtml(scopeLabelId(st.scope))}</span>
            <button type="button" class="btn btn-ghost btn-xs" id="tr-card-swap" title="Tukar arah bahasa" style="font-size:0.74rem;">
              ${escapeHtml(st.dirLabel)} ⇄
            </button>
          </div>
          <button type="button" class="btn btn-ghost btn-icon" id="tr-card-close" aria-label="Tutup terjemahan">${ICONS.close}</button>
        </div>

        <div class="tr-card-body">
          <div class="tr-card-orig">${escapeHtml(st.text)}</div>

          ${
            st.loading
              ? `<div class="tr-card-result" style="color:var(--ink-muted); font-style:italic; font-size:0.94rem;">
                   ${st.downloadPct !== null ? `Mengunduh model bahasa offline Chrome AI (${st.downloadPct}%)...` : 'Menerjemahkan...'}
                 </div>`
              : st.error
                ? `<div style="color:var(--accent); font-size:0.86rem;">
                     ${escapeHtml(st.error)}
                     <div style="margin-top:0.5rem;">
                       <button type="button" class="btn btn-secondary btn-xs" id="tr-card-retry">Coba Lagi</button>
                     </div>
                   </div>`
                : `<div class="tr-card-result" id="tr-card-result-text">${escapeHtml(res?.text || '')}</div>
                   ${dict.length > 0 ? `
                     <div class="tr-dict-list" aria-label="Arti kamus">
                       ${dict.slice(0, 4).map((d) => `
                         <div class="tr-dict-row">
                           <span class="tr-dict-pos">${escapeHtml(d.pos)}</span>
                           <span>${escapeHtml(d.terms.join(', '))}</span>
                         </div>
                       `).join('')}
                     </div>
                   ` : ''}`
          }
        </div>

        <div class="tr-card-foot">
          <span class="tr-engine-tag">${
            res?.engineLabel
              ? `${escapeHtml(res.engineLabel)}${res.fromCache ? ' · Cache' : ''}`
              : 'Penerjemah Perpus Impi'
          }</span>
          <div class="action-row" style="gap:0.3rem;">
            ${!st.loading && res?.text ? `
              <button type="button" class="btn btn-ghost btn-xs" id="tr-card-copy">${ICONS.copy} Salin</button>
              <button type="button" class="btn btn-secondary btn-xs" id="tr-card-save-note">${ICONS.feather} Catat</button>
            ` : ''}
            ${st.blockEl && st.blockEl.isConnected ? `
              <button type="button" class="btn btn-primary btn-xs" id="tr-card-pin-para">Sisipkan Paragraf</button>
            ` : ''}
          </div>
        </div>
      </aside>
    `;

    // Posisikan kartu dekat teks terpilih di desktop
    const card = host.querySelector('#translation-card');
    if (card && window.innerWidth > 640) {
      const cardW = Math.min(410, window.innerWidth - 24);
      const estH = 270;
      if (st.rect) {
        const left = Math.max(12, Math.min(window.innerWidth - cardW - 12, st.rect.left + st.rect.width / 2 - cardW / 2));
        const belowTop = st.rect.bottom + 12;
        const aboveTop = st.rect.top - estH - 12;
        const top = belowTop + estH < window.innerHeight - 16 ? belowTop : Math.max(62, aboveTop);
        card.style.left = `${left}px`;
        card.style.top = `${top}px`;
      } else {
        card.style.right = '18px';
        card.style.bottom = '18px';
      }
    }

    host.querySelector('#tr-card-close')?.addEventListener('click', () => this._closeTranslationCard());
    host.querySelector('#tr-card-swap')?.addEventListener('click', () => {
      this._openTranslationCard(
        { text: st.text, rect: st.rect, blockEl: st.blockEl, source: st.source },
        nextDir
      );
    });
    host.querySelector('#tr-card-retry')?.addEventListener('click', () => {
      this._openTranslationCard(
        { text: st.text, rect: st.rect, blockEl: st.blockEl, source: st.source },
        st.direction
      );
    });
    host.querySelector('#tr-card-copy')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(res.text);
        this.showToast('Terjemahan disalin ke clipboard.');
      } catch {
        this.showToast('Tidak dapat menyalin otomatis.');
      }
    });
    host.querySelector('#tr-card-save-note')?.addEventListener('click', async () => {
      await this._saveTranslatedQuote(st.text, res.text);
    });
    host.querySelector('#tr-card-pin-para')?.addEventListener('click', () => {
      const targetBlock = st.blockEl;
      this._closeTranslationCard();
      if (targetBlock) this._translateBlockInline(targetBlock, { toggleIfVisible: false });
    });
  }

  async _saveTranslatedQuote(originalText, translatedText) {
    if (!this.book) return;
    const isPdf = this.book.format === 'pdf';
    const chapter = isPdf ? null : this.book.chapters?.[this.chapterIndex];
    const hl = {
      id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookId: this.book.id,
      bookTitle: this.book.title,
      bookAuthor: this.book.author || '',
      chapterIndex: isPdf ? Math.max(0, (this.pdfState.pageNumber || 1) - 1) : this.chapterIndex,
      chapterTitle: isPdf ? `Hal. ${this.pdfState.pageNumber} · PDF` : (chapter?.title || this.book.title),
      quote: originalText.slice(0, 1200),
      note: `Terjemahan: ${translatedText}`.slice(0, 1200),
      color: 'sage',
      createdAt: new Date().toISOString(),
    };
    const savedHl = await saveHighlight(hl);
    this.highlights.unshift(savedHl);
    this.onHighlightSaved(savedHl);
    const notesBtn = this.overlay.querySelector('#reader-btn-notes');
    if (notesBtn) notesBtn.innerHTML = `${ICONS.feather} <span class="hide-xs">${this.highlights.length}</span>`;
    this.showToast('Kata/kalimat & terjemahannya disimpan ke Catatan.');
  }

  // ============================================================================
  // Sorotan & Seleksi Teks (EPUB/Teks + PDF.js TextLayer)
  // ============================================================================
  _applyHighlightsToArticle() {
    const article = this.overlay.querySelector('#reader-article');
    if (!article) return;
    const chapterHls = this.highlights.filter((h) => h.chapterIndex === this.chapterIndex && h.quote);
    if (chapterHls.length === 0) return;

    for (const hl of chapterHls) {
      const target = hl.quote.trim();
      if (target.length < 3) continue;
      const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const idx = node.nodeValue.indexOf(target);
        if (idx !== -1 && !node.parentElement?.closest('mark.impi-hl')) {
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, idx + target.length);
          const mark = document.createElement('mark');
          mark.className = `impi-hl impi-hl-${hl.color || 'honey'}`;
          mark.dataset.hlId = hl.id;
          mark.title = hl.note ? `Catatan: ${hl.note}` : 'Kutipan tersorot';
          try {
            range.surroundContents(mark);
          } catch {
            // lewati jika melintasi batas tag
          }
          break;
        }
      }
    }
  }

  _onSelectionChangeDebounced() {
    if (this.selectionDebounceTimer) clearTimeout(this.selectionDebounceTimer);
    this.selectionDebounceTimer = setTimeout(() => {
      this._onSelectionChange();
    }, 180);
  }

  _onSelectionChange() {
    const bar = this.overlay.querySelector('#selection-bar');
    if (!bar) return;

    setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        this._hideSelectionBar();
        return;
      }
      const text = normalizeTextForTranslation(sel.toString());
      if (text.length < 2 || text.length > 4500) {
        this._hideSelectionBar();
        return;
      }

      const range = sel.getRangeAt(0);
      const ancestorEl =
        range.commonAncestorContainer.nodeType === 1
          ? range.commonAncestorContainer
          : range.commonAncestorContainer.parentElement;
      if (!ancestorEl) {
        this._hideSelectionBar();
        return;
      }

      // Abaikan seleksi dari dalam kartu terjemahan, inline terjemahan, atau popover
      if (
        ancestorEl.closest('#translation-card') ||
        ancestorEl.closest('.impi-tr-inline') ||
        ancestorEl.closest('.reader-popover') ||
        ancestorEl.closest('.tr-para-btn')
      ) {
        this._hideSelectionBar();
        return;
      }

      const article = this.overlay.querySelector('#reader-article');
      const pdfTextLayer = this.overlay.querySelector('#pdf-text-layer');
      const pdfBiList = this.overlay.querySelector('#pdf-bi-list');

      const inArticle = Boolean(article && article.contains(range.commonAncestorContainer));
      const inPdfLayer = Boolean(pdfTextLayer && pdfTextLayer.contains(range.commonAncestorContainer));
      const inPdfBi = Boolean(pdfBiList && pdfBiList.contains(range.commonAncestorContainer));

      if (!inArticle && !inPdfLayer && !inPdfBi) {
        this._hideSelectionBar();
        return;
      }

      const blockEl = inArticle ? ancestorEl.closest('.tr-block') : null;
      const rect = range.getBoundingClientRect();
      this.pendingSelection = {
        text,
        rect,
        blockEl,
        source: inArticle ? 'text' : 'pdf',
      };

      const paraBtn = bar.querySelector('#sel-translate-para');
      if (paraBtn) paraBtn.style.display = blockEl ? '' : 'none';

      bar.classList.remove('is-hidden');
      const barWidth = bar.offsetWidth || 260;
      const left = Math.max(10, Math.min(window.innerWidth - barWidth - 10, rect.left + rect.width / 2 - barWidth / 2));
      const top = rect.top > 110 ? rect.top - 50 : Math.min(window.innerHeight - 62, rect.bottom + 10);
      bar.style.left = `${left}px`;
      bar.style.top = `${Math.max(58, top)}px`;
    }, 25);
  }

  _hideSelectionBar() {
    const bar = this.overlay.querySelector('#selection-bar');
    if (bar) bar.classList.add('is-hidden');
    this.pendingSelection = null;
  }

  async _createHighlightFromSelection(color, askNote) {
    const quote = this.pendingSelection?.text;
    if (!quote || !this.book) return;
    let note = '';
    if (askNote) {
      const input = window.prompt('Tambahkan catatan kecil untuk kutipan ini (opsional):', '');
      if (input === null) {
        this._hideSelectionBar();
        return;
      }
      note = input.trim();
    }

    const isPdf = this.book.format === 'pdf';
    const chapter = isPdf ? null : this.book.chapters?.[this.chapterIndex];
    const hl = {
      id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookId: this.book.id,
      bookTitle: this.book.title,
      bookAuthor: this.book.author || '',
      chapterIndex: isPdf ? Math.max(0, (this.pdfState.pageNumber || 1) - 1) : this.chapterIndex,
      chapterTitle: isPdf ? `Hal. ${this.pdfState.pageNumber} · PDF` : (chapter?.title || this.book.title),
      quote: quote.slice(0, 1200),
      note: note.slice(0, 1200),
      color,
      createdAt: new Date().toISOString(),
    };

    const savedHl = await saveHighlight(hl);
    this.highlights.unshift(savedHl);
    this.onHighlightSaved(savedHl);
    window.getSelection()?.removeAllRanges();
    this._hideSelectionBar();

    if (isPdf) {
      const notesBtn = this.overlay.querySelector('#reader-btn-notes');
      if (notesBtn) notesBtn.innerHTML = `${ICONS.feather} <span class="hide-xs">${this.highlights.length}</span>`;
    } else {
      this._renderTextReader(true);
    }
    this.showToast('Kutipan disimpan ke Catatan.');
  }

  async _openManualNotePrompt() {
    const quote = window.prompt('Tulis kutipan penting dari buku ini:', '');
    if (!quote || !quote.trim()) return;
    const note = window.prompt('Catatan / halaman (opsional):', '') || '';
    const isPdf = this.book.format === 'pdf';
    const ch = isPdf ? null : this.book.chapters?.[this.chapterIndex];
    const hl = {
      id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookId: this.book.id,
      bookTitle: this.book.title,
      bookAuthor: this.book.author || '',
      chapterIndex: isPdf ? Math.max(0, (this.pdfState.pageNumber || 1) - 1) : this.chapterIndex,
      chapterTitle: isPdf ? `Hal. ${this.pdfState.pageNumber || 1} · PDF` : (ch?.title || this.book.title),
      quote: quote.trim(),
      note: note.trim(),
      color: 'honey',
      createdAt: new Date().toISOString(),
    };
    const savedHl = await saveHighlight(hl);
    this.highlights.unshift(savedHl);
    this.onHighlightSaved(savedHl);
    if (isPdf) {
      const notesBtn = this.overlay.querySelector('#reader-btn-notes');
      if (notesBtn) notesBtn.innerHTML = `${ICONS.feather} <span class="hide-xs">${this.highlights.length}</span>`;
      if (this.activePopover === 'notes') this._renderPopover();
    } else {
      this._renderTextReader(true);
    }
    this.showToast('Kutipan ditambahkan ke Jurnal Catatan.');
  }

  async _toggleBookmark() {
    const existing = this.bookmarks.find((b) => b.chapterIndex === this.chapterIndex);
    if (existing) {
      const deletedAt = await deleteBookmark(existing.id);
      this.bookmarks = this.bookmarks.filter((b) => b.id !== existing.id);
      this.onBookmarkDeleted(existing.id, deletedAt);
      this.showToast('Penanda halaman dihapus.');
    } else {
      const ch = this.book.chapters?.[this.chapterIndex];
      const bm = {
        id: `bm-${Date.now()}`,
        bookId: this.book.id,
        bookTitle: this.book.title,
        chapterIndex: this.chapterIndex,
        chapterTitle: ch?.title || `Bagian ${this.chapterIndex + 1}`,
        createdAt: new Date().toISOString(),
      };
      const savedBm = await saveBookmark(bm);
      this.bookmarks.unshift(savedBm);
      this.onBookmarkSaved(savedBm);
      this.showToast('Halaman ditandai dengan pembatas buku.');
    }
    const btn = this.overlay.querySelector('#reader-btn-bookmark');
    const nowMarked = this.bookmarks.some((b) => b.chapterIndex === this.chapterIndex);
    if (btn) btn.innerHTML = nowMarked ? ICONS.bookmarkFilled : ICONS.bookmark;
    if (this.activePopover === 'toc') this._renderPopover();
  }

  _toggleZen(enable) {
    this.zenMode = enable;
    this.overlay.classList.toggle('is-zen', enable);
    if (enable) {
      this.activePopover = null;
      this._renderPopover();
      this.showToast('Mode fokus aktif. Arahkan kursor ke tepi atas atau tekan Esc untuk kembali.');
    }
  }

  async _goToChapter(idx) {
    this.chapterIndex = idx;
    const total = Math.max(1, this.book.chapters.length);
    const percent = Math.round((idx / total) * 100);
    this.book.progress = { chapterIndex: idx, scrollRatio: 0, percent };
    this.book.lastReadAt = new Date().toISOString();
    this.book = await saveBook(this.book);
    this.onBookUpdated(this.book, { debounced: false });
    this.activePopover = null;
    this._renderTextReader(false);
  }

  _togglePopover(type) {
    this.activePopover = this.activePopover === type ? null : type;
    this._renderPopover();
  }

  _renderPopover() {
    const host = this.overlay.querySelector('#reader-popover-host');
    if (!host) return;
    if (!this.activePopover) {
      host.innerHTML = '';
      return;
    }

    if (this.activePopover === 'translate') {
      const prefs = this.getPrefs();
      const dir = prefs.translationDirection || 'en-id';
      const showParaBtn = prefs.showParagraphTranslateBtn !== false;
      const { done, total } = this.textTrStats;

      host.innerHTML = `
        <div class="reader-popover" id="reader-translate-panel">
          <div class="popover-section">
            <span class="popover-label">Mode Terjemahan Halaman / Bab</span>
            <div class="seg-group">
              <button class="seg-btn ${this.textTrMode === 'original' ? 'is-active' : ''}" data-tr-mode="original">Asli</button>
              <button class="seg-btn ${this.textTrMode === 'bilingual' ? 'is-active' : ''}" data-tr-mode="bilingual">Bilingual</button>
              <button class="seg-btn ${this.textTrMode === 'id-only' ? 'is-active' : ''}" data-tr-mode="id-only">Indonesia</button>
            </div>
            <p style="margin:0.45rem 0 0; font-size:0.76rem; color:var(--ink-muted); line-height:1.45;">
              <strong>Bilingual</strong> menampilkan terjemahan tepat di bawah paragraf asli saat kamu menggulir halaman.
            </p>
          </div>

          <div class="popover-section">
            <span class="popover-label">Arah Bahasa</span>
            <div class="seg-group" style="grid-auto-flow:row; grid-template-columns:1fr;">
              <button class="seg-btn ${dir === 'en-id' ? 'is-active' : ''}" data-tr-dir="en-id">Inggris → Indonesia</button>
              <button class="seg-btn ${dir === 'auto-id' ? 'is-active' : ''}" data-tr-dir="auto-id">Deteksi Otomatis → Indonesia</button>
              <button class="seg-btn ${dir === 'id-en' ? 'is-active' : ''}" data-tr-dir="id-en">Indonesia → Inggris</button>
            </div>
          </div>

          <div class="popover-section">
            <span class="popover-label">Aksi Cepat</span>
            <div style="display:flex; flex-direction:column; gap:0.45rem;">
              <button type="button" class="btn btn-primary btn-sm" id="tr-btn-all-chapter" ${this.textTrTranslatingAll ? 'disabled' : ''}>
                ${ICONS.translate} ${this.textTrTranslatingAll ? 'Menerjemahkan bab...' : 'Terjemahkan Seluruh Bab Ini'}
              </button>
              ${this.textTrMode !== 'original' ? `
                <div style="display:flex; align-items:center; justify-content:space-between; font-size:0.76rem; color:var(--ink-muted);">
                  <span id="tr-popover-progress">${done} / ${total} paragraf diterjemahkan</span>
                  <button type="button" class="btn btn-ghost btn-xs" id="tr-btn-reset-orig">Kembali Asli</button>
                </div>
              ` : ''}
            </div>
          </div>

          <div class="popover-section">
            <label style="display:flex; align-items:center; gap:0.5rem; font-size:0.82rem; color:var(--ink-soft); cursor:pointer;">
              <input type="checkbox" id="tr-toggle-para-icon" ${showParaBtn ? 'checked' : ''} />
              <span>Tampilkan tombol terjemah per paragraf</span>
            </label>
            <p style="margin:0.4rem 0 0; font-size:0.74rem; color:var(--ink-muted);">
              Tip: blok <strong>1 kata</strong> atau <strong>1 kalimat</strong> kapan saja untuk pop-up kamus &amp; terjemahan instan.
            </p>
          </div>
        </div>
      `;

      host.querySelectorAll('[data-tr-mode]').forEach((btn) => {
        btn.addEventListener('click', () => this._setTextTranslationMode(btn.dataset.trMode));
      });

      host.querySelectorAll('[data-tr-dir]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.updatePrefs({ translationDirection: btn.dataset.trDir });
          // Reset terjemahan bab saat arah bahasa diubah agar diterjemahkan ulang dengan arah baru
          const wasMode = this.textTrMode;
          const article = this.overlay.querySelector('#reader-article');
          if (article) {
            article.querySelectorAll('.impi-tr-inline').forEach((el) => el.remove());
            article.querySelectorAll('.tr-block').forEach((el) => {
              delete el.dataset.trTranslated;
              el.querySelector('.tr-para-btn')?.classList.remove('is-active');
            });
          }
          this._recountTranslatedBlocks();
          if (wasMode !== 'original') this._setTextTranslationMode(wasMode);
          else this._renderPopover();
        });
      });

      host.querySelector('#tr-btn-all-chapter')?.addEventListener('click', () => {
        this._translateAllBlocksInChapter();
      });

      host.querySelector('#tr-btn-reset-orig')?.addEventListener('click', () => {
        this._setTextTranslationMode('original');
      });

      host.querySelector('#tr-toggle-para-icon')?.addEventListener('change', (e) => {
        const checked = e.target.checked;
        this.updatePrefs({ showParagraphTranslateBtn: checked });
        const article = this.overlay.querySelector('#reader-article');
        article?.classList.toggle('show-para-tr', checked);
      });
      return;
    }

    if (this.activePopover === 'appearance') {
      const prefs = this.getPrefs();
      host.innerHTML = `
        <div class="reader-popover" id="reader-appearance-panel">
          <div class="popover-section">
            <span class="popover-label">Suasana Warna Hangat</span>
            <div class="seg-group">
              <button class="seg-btn ${prefs.theme === 'paper' ? 'is-active' : ''}" data-r-theme="paper">Kertas</button>
              <button class="seg-btn ${prefs.theme === 'sepia' ? 'is-active' : ''}" data-r-theme="sepia">Sepia</button>
              <button class="seg-btn ${prefs.theme === 'night' ? 'is-active' : ''}" data-r-theme="night">Malam</button>
            </div>
          </div>

          ${this.book.format === 'pdf' ? `
            <div class="popover-section">
              <span class="popover-label">Arah Terjemahan PDF</span>
              <div class="seg-group" style="grid-auto-flow:row; grid-template-columns:1fr;">
                <button class="seg-btn ${(prefs.translationDirection || 'en-id') === 'en-id' ? 'is-active' : ''}" data-r-pdf-dir="en-id">Inggris → Indonesia</button>
                <button class="seg-btn ${prefs.translationDirection === 'auto-id' ? 'is-active' : ''}" data-r-pdf-dir="auto-id">Deteksi Otomatis → Indonesia</button>
                <button class="seg-btn ${prefs.translationDirection === 'id-en' ? 'is-active' : ''}" data-r-pdf-dir="id-en">Indonesia → Inggris</button>
              </div>
            </div>
          ` : `
            <div class="popover-section">
              <span class="popover-label">Jenis Huruf</span>
              <div class="seg-group">
                <button class="seg-btn ${prefs.fontFamily === 'serif' ? 'is-active' : ''}" data-r-font="serif">Serif</button>
                <button class="seg-btn ${prefs.fontFamily === 'editorial' ? 'is-active' : ''}" data-r-font="editorial">Editorial</button>
                <button class="seg-btn ${prefs.fontFamily === 'sans' ? 'is-active' : ''}" data-r-font="sans">Sans</button>
              </div>
            </div>

            <div class="popover-section">
              <span class="popover-label">Ukuran Teks · ${prefs.fontSize}px</span>
              <div style="display:flex; align-items:center; gap:0.5rem;">
                <button class="btn btn-secondary btn-xs" id="r-size-dec">A-</button>
                <input type="range" min="14" max="24" step="1" value="${prefs.fontSize}" id="r-size-range" style="flex:1; accent-color:var(--accent);" />
                <button class="btn btn-secondary btn-xs" id="r-size-inc">A+</button>
              </div>
            </div>

            <div class="popover-section">
              <span class="popover-label">Jarak Baris · ${prefs.lineHeight}</span>
              <input type="range" min="1.5" max="2.1" step="0.1" value="${prefs.lineHeight}" id="r-lh-range" style="width:100%; accent-color:var(--accent);" />
            </div>

            <div class="popover-section">
              <span class="popover-label">Lebar Kolom Baca</span>
              <div class="seg-group">
                <button class="seg-btn ${prefs.readingWidth === 'narrow' ? 'is-active' : ''}" data-r-width="narrow">Sempit</button>
                <button class="seg-btn ${prefs.readingWidth === 'comfort' ? 'is-active' : ''}" data-r-width="comfort">Nyaman</button>
                <button class="seg-btn ${prefs.readingWidth === 'wide' ? 'is-active' : ''}" data-r-width="wide">Lebar</button>
              </div>
            </div>
          `}
        </div>
      `;

      host.querySelectorAll('[data-r-theme]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.updatePrefs({ theme: btn.dataset.rTheme });
          if (this.book.format === 'pdf') {
            const canvas = this.overlay.querySelector('#pdf-canvas');
            const iframe = this.overlay.querySelector('#pdf-iframe');
            const warm = this.getPrefs().pdfWarmFilter;
            if (canvas) canvas.className = `pdf-canvas ${warm ? `warm-${btn.dataset.rTheme}` : ''}`;
            if (iframe) iframe.className = `pdf-frame ${warm ? `warm-${btn.dataset.rTheme}` : ''}`;
          }
          this._renderPopover();
        });
      });

      host.querySelectorAll('[data-r-pdf-dir]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.updatePrefs({ translationDirection: btn.dataset.rPdfDir });
          this._renderPopover();
          if (this.pdfState.layoutMode !== 'pdf') {
            this._renderPdfBilingualList();
            this._translateCurrentPdfPage(false);
          }
        });
      });

      host.querySelectorAll('[data-r-font]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.updatePrefs({ fontFamily: btn.dataset.rFont });
          const art = this.overlay.querySelector('#reader-article');
          if (art) {
            art.classList.remove('font-serif', 'font-editorial', 'font-sans');
            art.classList.add(`font-${btn.dataset.rFont}`);
          }
          this._renderPopover();
        });
      });

      const applySize = (val) => {
        const clamped = Math.max(14, Math.min(24, Number(val)));
        this.updatePrefs({ fontSize: clamped });
        const art = this.overlay.querySelector('#reader-article');
        if (art) art.style.fontSize = `${clamped}px`;
        this._renderPopover();
      };
      host.querySelector('#r-size-dec')?.addEventListener('click', () => applySize(this.getPrefs().fontSize - 1));
      host.querySelector('#r-size-inc')?.addEventListener('click', () => applySize(this.getPrefs().fontSize + 1));
      host.querySelector('#r-size-range')?.addEventListener('input', (e) => applySize(e.target.value));

      host.querySelector('#r-lh-range')?.addEventListener('input', (e) => {
        const lh = Number(e.target.value);
        this.updatePrefs({ lineHeight: lh });
        const art = this.overlay.querySelector('#reader-article');
        if (art) art.style.lineHeight = String(lh);
        this._renderPopover();
      });

      host.querySelectorAll('[data-r-width]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.updatePrefs({ readingWidth: btn.dataset.rWidth });
          const pg = this.overlay.querySelector('#reader-page');
          if (pg) pg.className = `reader-page width-${btn.dataset.rWidth}`;
          this._renderPopover();
        });
      });
      return;
    }

    if (this.activePopover === 'toc') {
      const chapters = this.book.chapters || [];
      host.innerHTML = `
        <div class="reader-popover">
          <div class="popover-section">
            <span class="popover-label">Daftar Isi (${chapters.length} bagian)</span>
            <ul class="toc-list">
              ${chapters.map((ch, idx) => `
                <li>
                  <button class="toc-item-btn ${idx === this.chapterIndex ? 'is-current' : ''}" data-toc-idx="${idx}">
                    ${escapeHtml(ch.title)}
                  </button>
                </li>
              `).join('')}
            </ul>
          </div>
          ${this.bookmarks.length > 0 ? `
            <div class="popover-section">
              <span class="popover-label">Penanda Tersimpan (${this.bookmarks.length})</span>
              <ul class="toc-list">
                ${this.bookmarks.map((bm) => `
                  <li>
                    <button class="toc-item-btn" data-toc-idx="${bm.chapterIndex}">
                      🔖 ${escapeHtml(bm.chapterTitle)}
                    </button>
                  </li>
                `).join('')}
              </ul>
            </div>
          ` : ''}
        </div>
      `;
      host.querySelectorAll('[data-toc-idx]').forEach((btn) => {
        btn.addEventListener('click', () => this._goToChapter(Number(btn.dataset.tocIdx)));
      });
      return;
    }

    if (this.activePopover === 'notes') {
      host.innerHTML = `
        <div class="reader-popover">
          <div class="popover-section" style="display:flex; align-items:center; justify-content:space-between;">
            <span class="popover-label" style="margin:0;">Kutipan &amp; Catatan (${this.highlights.length})</span>
            <button class="btn btn-ghost btn-xs" id="reader-add-manual-hl">${ICONS.plus} Tambah</button>
          </div>
          ${this.highlights.length === 0 ? `
            <p style="font-size:0.84rem; color:var(--ink-muted); margin:0;">
              Belum ada sorotan di buku ini. Seleksi kata atau kalimat saat membaca untuk menyorot, menerjemahkan, atau mencatatnya.
            </p>
          ` : `
            <div style="display:flex; flex-direction:column; gap:0.65rem;">
              ${this.highlights.map((hl) => `
                <div style="padding:0.65rem; border-radius:8px; background:var(--bg-subtle); border:1px solid var(--border);">
                  <div style="font-family:var(--font-serif); font-size:0.88rem; line-height:1.5; margin-bottom:0.35rem;">"${escapeHtml(hl.quote)}"</div>
                  ${hl.note ? `<div style="font-size:0.8rem; color:var(--ink-soft); margin-bottom:0.35rem;">${escapeHtml(hl.note)}</div>` : ''}
                  <div style="display:flex; align-items:center; justify-content:space-between; font-size:0.74rem; color:var(--ink-muted);">
                    <span>${escapeHtml(hl.chapterTitle || '')}</span>
                    <button class="btn btn-danger-ghost btn-xs" data-del-hl="${escapeHtml(hl.id)}">Hapus</button>
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      `;

      host.querySelector('#reader-add-manual-hl')?.addEventListener('click', () => this._openManualNotePrompt());
      host.querySelectorAll('[data-del-hl]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.delHl;
          const deletedAt = await deleteHighlight(id);
          this.highlights = this.highlights.filter((h) => h.id !== id);
          this.onHighlightDeleted(id, deletedAt);
          if (this.book.format === 'pdf') {
            const notesBtn = this.overlay.querySelector('#reader-btn-notes');
            if (notesBtn) notesBtn.innerHTML = `${ICONS.feather} <span class="hide-xs">${this.highlights.length}</span>`;
            this._renderPopover();
          } else {
            this._renderTextReader(true);
          }
          this.showToast('Kutipan dihapus.');
        });
      });
    }
  }
}
