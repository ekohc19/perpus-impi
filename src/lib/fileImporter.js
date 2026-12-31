// Importir berkas lokal (.epub, .pdf, .txt, .md, .html) langsung ke Rak Buku Perpus Impi (tanpa unggah ke server luar).

import { parseEpub } from './epubParser.js';

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function markdownToHtml(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let paragraph = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const raw = escapeHtml(paragraph.join(' ').trim())
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/`(.+?)`/g, '<code>$1</code>');
    if (raw) out.push(`<p>${raw}</p>`);
    paragraph = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushParagraph();
      continue;
    }
    const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      flushParagraph();
      const level = Math.min(3, hMatch[1].length + 1);
      out.push(`<h${level}>${escapeHtml(hMatch[2])}</h${level}>`);
      continue;
    }
    if (trimmed.startsWith('> ')) {
      flushParagraph();
      out.push(`<blockquote>${escapeHtml(trimmed.slice(2))}</blockquote>`);
      continue;
    }
    paragraph.push(trimmed);
  }
  flushParagraph();
  return out.join('\n');
}

export function splitPlainTextIntoChapters(rawText, fallbackTitle = 'Naskah') {
  const clean = rawText.replace(/\r\n/g, '\n').trim();
  // Coba deteksi pemisah bab alami (Markdown # atau Bab/Chapter)
  const headingPattern = /^(?:#{1,2}\s+.+|(?:BAB|BAGIAN|CHAPTER|PART)\s+[0-9IVXLC]+[^\n]*)$/gim;
  const matches = [...clean.matchAll(headingPattern)];

  if (matches.length >= 2) {
    const chapters = [];
    for (let i = 0; i < matches.length; i++) {
      const start = matches[i].index;
      const end = i + 1 < matches.length ? matches[i + 1].index : clean.length;
      const chunk = clean.slice(start, end).trim();
      const titleLine = matches[i][0].replace(/^#+\s*/, '').trim();
      if (chunk.length < 15) continue;
      chapters.push({
        id: `ch-${chapters.length + 1}`,
        title: titleLine.slice(0, 90),
        html: markdownToHtml(chunk),
      });
    }
    if (chapters.length > 0) return chapters;
  }

  // Jika tidak ada heading bab, pecah rapi setiap ~12.000 karakter per bagian agar ringan dibaca
  const paragraphs = clean.split(/\n{2,}/);
  const chapters = [];
  let buffer = [];
  let charCount = 0;

  for (const p of paragraphs) {
    buffer.push(p);
    charCount += p.length;
    if (charCount >= 12000) {
      chapters.push({
        id: `ch-${chapters.length + 1}`,
        title: chapters.length === 0 ? `${fallbackTitle} · Bagian 1` : `Bagian ${chapters.length + 1}`,
        html: markdownToHtml(buffer.join('\n\n')),
      });
      buffer = [];
      charCount = 0;
    }
  }
  if (buffer.length > 0) {
    chapters.push({
      id: `ch-${chapters.length + 1}`,
      title: chapters.length === 0 ? fallbackTitle : `Bagian ${chapters.length + 1}`,
      html: markdownToHtml(buffer.join('\n\n')),
    });
  }
  return chapters;
}

export async function importLocalFile(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const baseTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();

  if (ext === 'epub') {
    const buffer = await file.arrayBuffer();
    const parsed = await parseEpub(buffer, baseTitle);
    return {
      book: {
        id,
        title: parsed.title || baseTitle,
        author: parsed.author || 'Koleksi Pribadi',
        language: parsed.language || 'id',
        format: 'epub',
        sourceType: 'local',
        sourceLabel: 'EPUB Pribadi',
        shelf: 'reading',
        coverUrl: parsed.coverUrl || '',
        description: parsed.description || `Diunggah dari berkas ${file.name}.`,
        chapters: parsed.chapters,
        progress: { chapterIndex: 0, scrollRatio: 0, percent: 0 },
        addedAt: now,
        lastReadAt: now,
      },
      binaryBlob: null,
    };
  }

  if (ext === 'pdf') {
    const pdfBlob = new Blob([await file.arrayBuffer()], { type: 'application/pdf' });
    return {
      book: {
        id,
        title: baseTitle,
        author: 'Dokumen PDF Pribadi',
        language: 'id',
        format: 'pdf',
        sourceType: 'local',
        sourceLabel: 'PDF Pribadi',
        shelf: 'reading',
        coverUrl: '',
        description: `Dokumen PDF lokal (${(file.size / (1024 * 1024)).toFixed(2)} MB) tersimpan aman di perangkat.`,
        chapters: [],
        progress: { chapterIndex: 0, scrollRatio: 0, percent: 0 },
        addedAt: now,
        lastReadAt: now,
      },
      binaryBlob: pdfBlob,
    };
  }

  if (ext === 'txt' || ext === 'md' || ext === 'markdown') {
    const text = await file.text();
    const chapters = splitPlainTextIntoChapters(text, baseTitle);
    return {
      book: {
        id,
        title: baseTitle,
        author: 'Naskah Pribadi',
        language: 'id',
        format: 'book',
        sourceType: 'local',
        sourceLabel: ext === 'md' ? 'Markdown Pribadi' : 'Teks Pribadi',
        shelf: 'reading',
        coverUrl: '',
        description: `Diimpor dari berkas ${file.name} (${chapters.length} bagian).`,
        chapters,
        progress: { chapterIndex: 0, scrollRatio: 0, percent: 0 },
        addedAt: now,
        lastReadAt: now,
      },
      binaryBlob: null,
    };
  }

  if (ext === 'html' || ext === 'htm') {
    const rawHtml = await file.text();
    const bodyMatch = rawHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const cleaned = (bodyMatch ? bodyMatch[1] : rawHtml)
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return {
      book: {
        id,
        title: baseTitle,
        author: 'Dokumen HTML Pribadi',
        language: 'id',
        format: 'book',
        sourceType: 'local',
        sourceLabel: 'HTML Pribadi',
        shelf: 'reading',
        coverUrl: '',
        description: `Diimpor dari berkas ${file.name}.`,
        chapters: [{ id: 'ch-1', title: baseTitle, html: cleaned }],
        progress: { chapterIndex: 0, scrollRatio: 0, percent: 0 },
        addedAt: now,
        lastReadAt: now,
      },
      binaryBlob: null,
    };
  }

  throw new Error(`Format .${ext || '?'} belum didukung. Gunakan berkas .epub, .pdf, .txt, .md, atau .html.`);
}
