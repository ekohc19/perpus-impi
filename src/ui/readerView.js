// Ruang Membaca Imersif Perpus Impi
// Mendukung EPUB/Teks/Wikisource (dengan 3 tema hangat, tipografi, TOC, bookmark, sorotan teks + catatan)
// serta pembaca PDF lokal dengan filter warna hangat agar mata tidak lelah.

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
    this.activePopover = null; // 'toc' | 'appearance' | 'notes' | null
    this.zenMode = false;
    this.pdfObjectUrl = null;
    this.scrollSaveTimer = null;
    this.pendingSelection = null;

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onSelectionChange = this._onSelectionChange.bind(this);
  }

  async open(book, targetChapterIndex = null) {
    this.book = structuredClone(book);
    this.zenMode = false;
    this.activePopover = null;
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

  close() {
    if (this.scrollSaveTimer) clearTimeout(this.scrollSaveTimer);
    if (this.pdfObjectUrl) {
      URL.revokeObjectURL(this.pdfObjectUrl);
      this.pdfObjectUrl = null;
    }
    this._hideSelectionBar();
    document.removeEventListener('keydown', this._onKeyDown);
    document.removeEventListener('mouseup', this._onSelectionChange);
    document.removeEventListener('touchend', this._onSelectionChange);
    this.overlay.classList.add('is-hidden');
    this.overlay.innerHTML = '';
    document.body.style.overflow = '';
    this.book = null;
    this.onClose();
  }

  _onKeyDown(e) {
    if (!this.book) return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

    if (e.key === 'Escape') {
      if (this.activePopover) {
        this.activePopover = null;
        this._renderPopover();
      } else if (this.zenMode) {
        this._toggleZen(false);
      } else {
        this.close();
      }
      return;
    }
    if (this.book.format !== 'pdf') {
      if (e.key === 'ArrowRight' && this.chapterIndex < this.book.chapters.length - 1) {
        this._goToChapter(this.chapterIndex + 1);
      } else if (e.key === 'ArrowLeft' && this.chapterIndex > 0) {
        this._goToChapter(this.chapterIndex - 1);
      }
    }
  }

  async _renderPdfReader() {
    const fileRec = await getBookFile(this.book.id);
    const prefs = this.getPrefs();
    const pct = Math.round(this.book.progress?.percent || 0);

    if (this.pdfObjectUrl) URL.revokeObjectURL(this.pdfObjectUrl);
    if (fileRec?.blob) {
      this.pdfObjectUrl = URL.createObjectURL(fileRec.blob);
    }

    const filterClass = prefs.pdfWarmFilter ? `warm-${prefs.theme}` : '';

    this.overlay.innerHTML = `
      <header class="reader-bar">
        <button class="btn btn-ghost btn-sm" id="reader-back">${ICONS.back} Rak</button>
        <div class="reader-title-group">
          <h2 class="reader-book-title">${escapeHtml(this.book.title)}</h2>
          <div class="reader-chapter-sub">Dokumen PDF Pribadi</div>
        </div>
        <div class="reader-controls">
          <button class="btn ${prefs.pdfWarmFilter ? 'btn-primary' : 'btn-secondary'} btn-xs" id="pdf-toggle-warm">
            ${prefs.pdfWarmFilter ? 'Filter Hangat: Aktif' : 'Filter Hangat: Mati'}
          </button>
          <button class="btn btn-ghost btn-sm" id="reader-btn-notes">${ICONS.feather} Catatan (${this.highlights.length})</button>
          <button class="btn btn-ghost btn-sm" id="reader-btn-appearance">Aa</button>
        </div>
      </header>

      <div class="pdf-stage">
        <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:0.75rem; font-size:0.84rem; color:var(--ink-muted);">
          <label style="display:flex; align-items:center; gap:0.65rem;">
            <span>Progres baca PDF:</span>
            <input type="range" min="0" max="100" value="${pct}" id="pdf-progress-slider" style="accent-color:var(--accent);" />
            <strong id="pdf-progress-val" style="color:var(--ink);">${pct}%</strong>
          </label>
          <div class="action-row">
            <button class="btn btn-secondary btn-xs" id="pdf-add-note">${ICONS.plus} Tulis Kutipan / Catatan</button>
            ${this.pdfObjectUrl ? `<a class="btn btn-ghost btn-xs" href="${this.pdfObjectUrl}" target="_blank" rel="noopener noreferrer">${ICONS.external} Tab Baru</a>` : ''}
          </div>
        </div>

        <div class="pdf-frame-wrap">
          ${this.pdfObjectUrl
            ? `<iframe src="${this.pdfObjectUrl}" title="${escapeHtml(this.book.title)}" class="pdf-frame ${filterClass}" id="pdf-iframe"></iframe>`
            : `<div class="empty-state" style="margin:2rem;">
                 <h3>File PDF belum tersimpan di perangkat ini</h3>
                 <p>${this.book.driveFileId
                   ? 'PDF ini tersimpan di Google Drive pribadimu. Ketuk tombol di bawah untuk mengunduhnya langsung ke perangkat ini dan melanjutkan bacaanmu.'
                   : 'File PDF berukuran besar disimpan lokal di browser. Unggah ulang berkas PDF aslinya atau impor lewat Google Drive untuk membacanya di perangkat ini.'}</p>
                 ${this.book.driveFileId && this.onDownloadFromDrive
                   ? `<div class="action-row" style="justify-content:center; margin-top:1rem;">
                        <button type="button" class="btn btn-primary btn-sm" id="reader-drive-download-pdf">${ICONS.drive} Unduh &amp; Buka dari Google Drive</button>
                      </div>`
                   : ''}
               </div>`
          }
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
          await this._renderPdfReader();
        }
      } catch (err) {
        btn.disabled = false;
        btn.innerHTML = `${ICONS.drive} Unduh &amp; Buka dari Google Drive`;
        this.showToast(err.message || 'Gagal mengunduh PDF dari Google Drive.');
      }
    });

    this.overlay.querySelector('#pdf-toggle-warm').addEventListener('click', () => {
      const next = !this.getPrefs().pdfWarmFilter;
      this.updatePrefs({ pdfWarmFilter: next });
      this._renderPdfReader();
    });

    const slider = this.overlay.querySelector('#pdf-progress-slider');
    const valEl = this.overlay.querySelector('#pdf-progress-val');
    slider?.addEventListener('input', () => {
      valEl.textContent = `${slider.value}%`;
    });
    slider?.addEventListener('change', async () => {
      const percent = Number(slider.value);
      this.book.progress = { chapterIndex: 0, scrollRatio: percent / 100, percent };
      if (percent >= 100) this.book.shelf = 'finished';
      this.book = await saveBook(this.book);
      this.onBookUpdated(this.book, { debounced: false });
      this.showToast(`Progres PDF disimpan (${percent}%).`);
    });

    this.overlay.querySelector('#pdf-add-note')?.addEventListener('click', () => {
      this._openManualNotePrompt();
    });

    this._renderPopover();
  }

  _renderTextReader(restoreScroll = false) {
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

    this.overlay.innerHTML = `
      <header class="reader-bar">
        <button class="btn btn-ghost btn-sm" id="reader-back">${ICONS.back} <span class="hide-xs">Rak</span></button>
        <div class="reader-title-group">
          <h2 class="reader-book-title">${escapeHtml(this.book.title)}</h2>
          <div class="reader-chapter-sub">${escapeHtml(current.title)}</div>
        </div>
        <div class="reader-controls">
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
            class="reader-article font-${prefs.fontFamily}"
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
      <div id="selection-bar" class="selection-bar is-hidden">
        <button class="hl-swatch" data-color="honey" title="Sorot Madu"></button>
        <button class="hl-swatch" data-color="terracotta" title="Sorot Terakota"></button>
        <button class="hl-swatch" data-color="sage" title="Sorot Sage"></button>
        <button class="btn btn-ghost btn-xs" id="sel-add-note">Catat</button>
      </div>
    `;

    this._applyHighlightsToArticle();

    // Event Listeners
    this.overlay.querySelector('#reader-back').addEventListener('click', () => this.close());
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

    // Klik ruang baca menutup popover atau keluar dari mode fokus
    stage.addEventListener('click', (e) => {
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

    // Seleksi teks untuk sorotan
    document.removeEventListener('mouseup', this._onSelectionChange);
    document.removeEventListener('touchend', this._onSelectionChange);
    document.addEventListener('mouseup', this._onSelectionChange);
    document.addEventListener('touchend', this._onSelectionChange);

    this.overlay.querySelectorAll('.hl-swatch').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => this._createHighlightFromSelection(btn.dataset.color, false));
    });
    this.overlay.querySelector('#sel-add-note').addEventListener('mousedown', (e) => e.preventDefault());
    this.overlay.querySelector('#sel-add-note').addEventListener('click', () => this._createHighlightFromSelection('honey', true));

    this._renderPopover();
  }

  _applyHighlightsToArticle() {
    const article = this.overlay.querySelector('#reader-article');
    if (!article) return;
    const chapterHls = this.highlights.filter((h) => h.chapterIndex === this.chapterIndex && h.quote);
    if (chapterHls.length === 0) return;

    // Sorot ulang setiap kutipan yang cocok di dalam node teks bab ini
    for (const hl of chapterHls) {
      const target = hl.quote.trim();
      if (target.length < 4) continue;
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

  _onSelectionChange() {
    const article = this.overlay.querySelector('#reader-article');
    const bar = this.overlay.querySelector('#selection-bar');
    if (!article || !bar) return;

    setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        this._hideSelectionBar();
        return;
      }
      const text = sel.toString().replace(/\s+/g, ' ').trim();
      if (text.length < 4 || text.length > 900) {
        this._hideSelectionBar();
        return;
      }
      const range = sel.getRangeAt(0);
      if (!article.contains(range.commonAncestorContainer)) {
        this._hideSelectionBar();
        return;
      }

      this.pendingSelection = text;
      const rect = range.getBoundingClientRect();
      bar.classList.remove('is-hidden');
      const barWidth = bar.offsetWidth || 180;
      const left = Math.max(12, Math.min(window.innerWidth - barWidth - 12, rect.left + rect.width / 2 - barWidth / 2));
      const top = Math.max(60, rect.top - 48);
      bar.style.left = `${left}px`;
      bar.style.top = `${top}px`;
    }, 20);
  }

  _hideSelectionBar() {
    const bar = this.overlay.querySelector('#selection-bar');
    if (bar) bar.classList.add('is-hidden');
    this.pendingSelection = null;
  }

  async _createHighlightFromSelection(color, askNote) {
    const quote = this.pendingSelection;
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

    const chapter = this.book.chapters?.[this.chapterIndex];
    const hl = {
      id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookId: this.book.id,
      bookTitle: this.book.title,
      bookAuthor: this.book.author || '',
      chapterIndex: this.chapterIndex,
      chapterTitle: chapter?.title || this.book.title,
      quote,
      note,
      color,
      createdAt: new Date().toISOString(),
    };

    const savedHl = await saveHighlight(hl);
    this.highlights.unshift(savedHl);
    this.onHighlightSaved(savedHl);
    window.getSelection()?.removeAllRanges();
    this._hideSelectionBar();
    this._renderTextReader(true);
    this.showToast('Kutipan disimpan ke Catatan.');
  }

  async _openManualNotePrompt() {
    const quote = window.prompt('Tulis kutipan penting dari buku ini:', '');
    if (!quote || !quote.trim()) return;
    const note = window.prompt('Catatan / halaman (opsional):', '') || '';
    const ch = this.book.chapters?.[this.chapterIndex];
    const hl = {
      id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookId: this.book.id,
      bookTitle: this.book.title,
      bookAuthor: this.book.author || '',
      chapterIndex: this.book.format === 'pdf' ? 0 : this.chapterIndex,
      chapterTitle: this.book.format === 'pdf' ? 'Dokumen PDF' : (ch?.title || this.book.title),
      quote: quote.trim(),
      note: note.trim(),
      color: 'honey',
      createdAt: new Date().toISOString(),
    };
    const savedHl = await saveHighlight(hl);
    this.highlights.unshift(savedHl);
    this.onHighlightSaved(savedHl);
    if (this.book.format === 'pdf') this._renderPdfReader();
    else this._renderTextReader(true);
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

          ${this.book.format !== 'pdf' ? `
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
          ` : ''}
        </div>
      `;

      host.querySelectorAll('[data-r-theme]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.updatePrefs({ theme: btn.dataset.rTheme });
          if (this.book.format === 'pdf') this._renderPdfReader();
          else this._renderPopover();
        });
      });

      host.querySelectorAll('[data-r-font]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.updatePrefs({ fontFamily: btn.dataset.rFont });
          const art = this.overlay.querySelector('#reader-article');
          if (art) art.className = `reader-article font-${btn.dataset.rFont}`;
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
              Belum ada sorotan di buku ini. Seleksi kalimat mana saja saat membaca untuk menyorot dan menambahkan catatan.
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
          if (this.book.format === 'pdf') this._renderPdfReader();
          else this._renderTextReader(true);
          this.showToast('Kutipan dihapus.');
        });
      });
    }
  }
}
