// Klien katalog buku terbuka (Wikisource ID, Project Gutenberg / Gutendex, Open Library, dan opsional Google Books).
// Seluruh pencarian berjalan langsung dari peramban pengguna tanpa perlu login.

import { parseEpub } from './epubParser.js';
import { splitPlainTextIntoChapters } from './fileImporter.js';

async function fetchJsonWithTimeout(url, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function searchWikisourceID(query) {
  const q = query.trim();
  if (!q) return [];
  const url = `https://id.wikisource.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srnamespace=0&srlimit=12&format=json&origin=*`;
  const data = await fetchJsonWithTimeout(url);
  const hits = data?.query?.search || [];
  return hits.map((item) => ({
    id: `ws-${item.pageid}`,
    title: item.title,
    author: 'Wikisource Bahasa Indonesia',
    language: 'id',
    source: 'wikisource-id',
    sourceLabel: 'Wikisource Indonesia',
    kind: 'free',
    wikiTitle: item.title,
    readUrl: `https://id.wikisource.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`,
    description: (item.snippet || '').replace(/<[^>]+>/g, '') + '…',
    coverUrl: '',
  }));
}

export async function fetchWikisourceFullBook(wikiTitle) {
  const url = `https://id.wikisource.org/w/api.php?action=parse&page=${encodeURIComponent(wikiTitle)}&prop=text|displaytitle&format=json&origin=*`;
  const data = await fetchJsonWithTimeout(url, 12000);
  const rawHtml = data?.parse?.text?.['*'];
  if (!rawHtml) {
    throw new Error('Isi halaman Wikisource tidak ditemukan.');
  }
  const cleanTitle = (data?.parse?.displaytitle || wikiTitle).replace(/<[^>]+>/g, '');
  // Bersihkan kotak edit/navigasi wiki agar tampilan baca tetap hangat & bersih
  const sanitized = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<span class="mw-editsection"[\s\S]*?<\/span><\/span>/gi, '')
    .replace(/href="\/wiki\//gi, 'target="_blank" rel="noopener noreferrer" href="https://id.wikisource.org/wiki/')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  return {
    id: `ws-book-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: cleanTitle,
    author: 'Wikisource Indonesia (Domain Publik)',
    language: 'id',
    format: 'book',
    sourceType: 'wikisource',
    sourceLabel: 'Wikisource Indonesia',
    externalUrl: `https://id.wikisource.org/wiki/${encodeURIComponent(wikiTitle.replace(/ /g, '_'))}`,
    shelf: 'reading',
    coverUrl: './public/covers/sastra-nusantara.jpg',
    description: `Naskah domain publik diimpor dari Wikisource Bahasa Indonesia.`,
    chapters: [{ id: 'ch-1', title: cleanTitle, html: sanitized }],
    progress: { chapterIndex: 0, scrollRatio: 0, percent: 0 },
    addedAt: new Date().toISOString(),
    lastReadAt: new Date().toISOString(),
  };
}

export async function searchGutenberg(query, lang = '') {
  const params = new URLSearchParams();
  if (query.trim()) params.set('search', query.trim());
  if (lang) params.set('languages', lang);
  const url = `https://gutendex.com/books/?${params.toString()}`;
  const data = await fetchJsonWithTimeout(url, 11000);
  const results = data?.results || [];
  return results.slice(0, 12).map((b) => {
    const authors = (b.authors || []).map((a) => a.name).join(', ') || 'Anonim';
    const formats = b.formats || {};
    return {
      id: `pg-${b.id}`,
      gutenbergId: b.id,
      title: b.title,
      author: authors,
      language: (b.languages || ['en'])[0],
      source: 'gutenberg',
      sourceLabel: 'Project Gutenberg',
      kind: 'free',
      coverUrl: formats['image/jpeg'] || '',
      readUrl: formats['text/html'] || formats['text/html; charset=utf-8'] || `https://www.gutenberg.org/ebooks/${b.id}`,
      epubUrl: formats['application/epub+zip'] || `https://www.gutenberg.org/ebooks/${b.id}.epub3.images`,
      textUrl: formats['text/plain; charset=utf-8'] || formats['text/plain; charset=us-ascii'] || `https://www.gutenberg.org/cache/epub/${b.id}/pg${b.id}.txt`,
      description: (b.subjects || []).slice(0, 3).join(' · ') || 'Buku klasik domain publik Project Gutenberg.',
      downloads: b.download_count || 0,
    };
  });
}

// Mengimpor buku Project Gutenberg langsung ke ruang baca lewat proxy lokal (EPUB -> teks fallback)
export async function importGutenbergBook(item) {
  const now = new Date().toISOString();
  const id = `pg-local-${item.gutenbergId || Date.now()}`;

  // Coba ambil EPUB lewat proxy lokal dulu (aktif saat berjalan dengan Node server)
  if (item.epubUrl) {
    try {
      const res = await fetch(`./api/proxy?url=${encodeURIComponent(item.epubUrl)}`);
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && !ct.includes('text/html')) {
        const buffer = await res.arrayBuffer();
        const parsed = await parseEpub(buffer, item.title);
        return {
          id,
          title: parsed.title || item.title,
          author: parsed.author || item.author,
          language: parsed.language || item.language || 'en',
          format: 'epub',
          sourceType: 'gutenberg',
          sourceLabel: 'Project Gutenberg',
          externalUrl: item.readUrl,
          shelf: 'reading',
          coverUrl: parsed.coverUrl || item.coverUrl || './public/covers/klasik-dunia.jpg',
          description: item.description || parsed.description,
          chapters: parsed.chapters,
          progress: { chapterIndex: 0, scrollRatio: 0, percent: 0 },
          addedAt: now,
          lastReadAt: now,
        };
      }
    } catch {
      // Lanjut ke fallback
    }
  }

  if (item.textUrl) {
    try {
      const res = await fetch(`./api/proxy?url=${encodeURIComponent(item.textUrl)}`);
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && !ct.includes('text/html')) {
        const text = await res.text();
        const chapters = splitPlainTextIntoChapters(text, item.title);
        return {
          id,
          title: item.title,
          author: item.author,
          language: item.language || 'en',
          format: 'book',
          sourceType: 'gutenberg',
          sourceLabel: 'Project Gutenberg',
          externalUrl: item.readUrl,
          shelf: 'reading',
          coverUrl: item.coverUrl || './public/covers/klasik-dunia.jpg',
          description: item.description,
          chapters,
          progress: { chapterIndex: 0, scrollRatio: 0, percent: 0 },
          addedAt: now,
          lastReadAt: now,
        };
      }
    } catch {
      // fall through
    }
  }

  throw new Error('Membuka Project Gutenberg — unduh file EPUB-nya lalu seret ke Rak Buku untuk dibaca offline.');
}

export async function searchOpenLibrary(query) {
  const q = query.trim();
  if (!q) return [];
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=12&fields=key,title,author_name,first_publish_year,cover_i,ia,language,subject`;
  const data = await fetchJsonWithTimeout(url, 10000);
  const docs = data?.docs || [];
  return docs.map((d) => {
    const iaId = Array.isArray(d.ia) && d.ia.length > 0 ? d.ia[0] : null;
    return {
      id: `ol-${(d.key || '').replace(/\W+/g, '')}`,
      title: d.title,
      author: (d.author_name || []).slice(0, 2).join(', ') || 'Penulis Tidak Tercantum',
      year: d.first_publish_year || '',
      language: Array.isArray(d.language) ? d.language[0] : '',
      source: 'openlibrary',
      sourceLabel: iaId ? 'Open Library · Archive' : 'Open Library',
      kind: iaId ? 'free' : 'paid',
      coverUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : '',
      readUrl: iaId ? `https://archive.org/details/${encodeURIComponent(iaId)}` : `https://openlibrary.org${d.key}`,
      description: [
        d.first_publish_year ? `Terbit ${d.first_publish_year}` : '',
        ...(d.subject || []).slice(0, 3),
      ].filter(Boolean).join(' · ') || 'Katalog Open Library — dapat dibuka di Archive atau dicari di layanan berbayarmu.',
    };
  });
}

export async function searchGoogleBooks(query, apiKey = '') {
  const q = query.trim();
  if (!q) return [];
  const keyParam = apiKey.trim() ? `&key=${encodeURIComponent(apiKey.trim())}` : '';
  const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=12${keyParam}`;
  const data = await fetchJsonWithTimeout(url, 9000);
  const items = data?.items || [];
  return items.map((item) => {
    const info = item.volumeInfo || {};
    const thumb = (info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail || '').replace(/^http:/, 'https:');
    const isFree = item.saleInfo?.saleability === 'FREE' || item.accessInfo?.publicDomain === true;
    return {
      id: `gb-${item.id}`,
      title: info.title || 'Tanpa Judul',
      author: (info.authors || []).join(', ') || 'Penulis Tidak Tercantum',
      year: (info.publishedDate || '').slice(0, 4),
      language: info.language || '',
      source: 'google-books',
      sourceLabel: isFree ? 'Google Books · Gratis' : 'Google Play Books',
      kind: isFree ? 'free' : 'paid',
      coverUrl: thumb,
      readUrl: info.previewLink || info.infoLink || `https://play.google.com/store/search?q=${encodeURIComponent(info.title || q)}&c=books`,
      description: (info.description || '').slice(0, 180) || 'Katalog Google Books.',
    };
  });
}
