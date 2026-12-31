// Tampilan Catatan & Kutipan (Jurnal Baca Terpadu untuk buku lokal maupun layanan berbayar)

import { ICONS, escapeHtml } from './icons.js';

function formatDate(iso) {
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

export function renderJournalView(container, state, handlers) {
  const { highlights, books, journalQuery } = state;
  const q = (journalQuery || '').trim().toLowerCase();

  const filtered = highlights.filter((h) => {
    if (!q) return true;
    return `${h.quote} ${h.note || ''} ${h.bookTitle || ''} ${h.bookAuthor || ''}`.toLowerCase().includes(q);
  });

  container.innerHTML = `
    <div class="page-intro">
      <div>
        <h1 class="page-title">Catatan &amp; Kutipan</h1>
        <p class="page-lead">
          Seluruh kalimat tersorot dan refleksi bacaanmu—baik dari buku di Perpus Impi maupun dari Kindle, Gramedia Digital, atau iPusnas.
        </p>
      </div>
      <div class="action-row">
        <button class="btn btn-secondary btn-sm" id="journal-add-btn">${ICONS.plus} Tulis Kutipan</button>
        <button class="btn btn-primary btn-sm" id="journal-export-md" ${highlights.length === 0 ? 'disabled style="opacity:0.5;"' : ''}>
          ${ICONS.download} Ekspor Markdown
        </button>
      </div>
    </div>

    <div class="shelf-toolbar">
      <span class="pill">${filtered.length} kutipan tersimpan</span>
      <div class="search-inline">
        <span class="search-inline-icon">${ICONS.search}</span>
        <input
          type="search"
          class="input"
          id="journal-search-input"
          placeholder="Cari kutipan, catatan, atau buku..."
          value="${escapeHtml(journalQuery || '')}"
        />
      </div>
    </div>

    ${filtered.length === 0 ? `
      <div class="empty-state">
        <h3>Jurnal bacaan masih kosong</h3>
        <p>Saat membaca buku di Perpus Impi, cukup seleksi kalimat yang berkesan untuk menyorotnya. Kamu juga bisa mencatat kutipan manual dari buku Kindle, Gramedia, atau buku cetak.</p>
        <div class="action-row" style="justify-content:center; margin-top:1rem;">
          <button class="btn btn-primary btn-sm" id="journal-empty-add">${ICONS.plus} Tulis Kutipan Pertama</button>
        </div>
      </div>
    ` : `
      <div class="journal-list">
        ${filtered.map((hl) => {
          const bookExists = books.some((b) => b.id === hl.bookId);
          return `
            <article class="quote-card">
              <p class="quote-text hl-${escapeHtml(hl.color || 'honey')}">“${escapeHtml(hl.quote)}”</p>
              ${hl.note ? `<p class="quote-note">${escapeHtml(hl.note)}</p>` : ''}
              <div class="quote-foot">
                <div>
                  <strong style="color:var(--ink);">${escapeHtml(hl.bookTitle || 'Catatan Lepas')}</strong>
                  ${hl.bookAuthor ? ` · ${escapeHtml(hl.bookAuthor)}` : ''}
                  ${hl.chapterTitle ? ` · <span>${escapeHtml(hl.chapterTitle)}</span>` : ''}
                  ${hl.createdAt ? ` · ${formatDate(hl.createdAt)}` : ''}
                </div>
                <div class="action-row">
                  ${bookExists ? `<button class="btn btn-ghost btn-xs" data-jump-book="${escapeHtml(hl.bookId)}" data-jump-ch="${hl.chapterIndex || 0}">Buka Buku</button>` : ''}
                  <button class="btn btn-danger-ghost btn-xs" data-remove-hl="${escapeHtml(hl.id)}">Hapus</button>
                </div>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    `}
  `;

  container.querySelector('#journal-search-input')?.addEventListener('input', (e) => {
    handlers.onJournalQueryChange(e.target.value);
  });

  container.querySelector('#journal-add-btn')?.addEventListener('click', handlers.onAddStandaloneQuote);
  container.querySelector('#journal-empty-add')?.addEventListener('click', handlers.onAddStandaloneQuote);
  container.querySelector('#journal-export-md')?.addEventListener('click', handlers.onExportNotesMarkdown);

  container.querySelectorAll('[data-jump-book]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlers.onJumpToBook(btn.dataset.jumpBook, Number(btn.dataset.jumpCh || 0));
    });
  });

  container.querySelectorAll('[data-remove-hl]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onDeleteHighlight(btn.dataset.removeHl));
  });
}
