// Parser ZIP & EPUB murni berbasis ES Modules tanpa dependensi eksternal.
// Memanfaatkan DecompressionStream('deflate-raw') bawaan peramban modern & Node 20+.

const textDecoder = new TextDecoder('utf-8');

async function inflateRaw(compressedBytes) {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(compressedBytes);
  writer.close();
  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function unzipEntries(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);

  // Cari End of Central Directory (0x06054b50) dari belakang
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Berkas EPUB tidak valid (struktur ZIP tidak ditemukan).');
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  const entries = new Map();
  let ptr = cdOffset;

  for (let i = 0; i < entryCount; i++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);

    const rawName = textDecoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    const normalizedName = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
    ptr += 46 + nameLen + extraLen + commentLen;

    if (normalizedName.endsWith('/')) continue;

    // Baca Local File Header untuk posisi data pasti
    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressed = bytes.subarray(dataStart, dataStart + compSize);

    entries.set(normalizedName, {
      name: normalizedName,
      method,
      compressed,
      async getBytes() {
        if (method === 0) return compressed;
        if (method === 8) return inflateRaw(compressed);
        throw new Error(`Metode kompresi ZIP tidak didukung (${method}).`);
      },
      async getText() {
        return textDecoder.decode(await this.getBytes());
      },
    });
  }

  return entries;
}

function resolvePath(baseDir, relPath) {
  const cleanRel = decodeURIComponent(relPath.split('#')[0].split('?')[0]);
  const combined = baseDir ? `${baseDir}/${cleanRel}` : cleanRel;
  const parts = combined.split('/');
  const out = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

function dirname(filePath) {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? '' : filePath.slice(0, idx);
}

function bytesToBase64(uint8) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(uint8).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < uint8.length; i += chunkSize) {
    binary += String.fromCharCode(...uint8.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function guessImageMime(pathStr) {
  const lower = pathStr.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

function parseXmlTagText(xml, tagRegex) {
  const m = xml.match(tagRegex);
  if (!m) return '';
  return decodeEntities(m[1].replace(/<[^>]+>/g, '').trim());
}

function decodeEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function extractBodyHtml(xhtml) {
  const bodyMatch = xhtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const inner = bodyMatch ? bodyMatch[1] : xhtml;
  // Bersihkan skrip & elemen berisiko agar aman di ruang baca
  return inner
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '')
    .trim();
}

function inferChapterTitle(html, fallbackIndex) {
  const hMatch = html.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
  if (hMatch) {
    const clean = decodeEntities(hMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (clean.length > 0 && clean.length < 110) return clean;
  }
  return `Bagian ${fallbackIndex + 1}`;
}

export async function parseEpub(arrayBuffer, fallbackFilename = 'Buku EPUB') {
  const entries = await unzipEntries(arrayBuffer);

  // 1. Cari OPF dari META-INF/container.xml
  let opfPath = '';
  const containerEntry = entries.get('META-INF/container.xml');
  if (containerEntry) {
    const containerXml = await containerEntry.getText();
    const rootMatch = containerXml.match(/full-path\s*=\s*["']([^"']+)["']/i);
    if (rootMatch) opfPath = rootMatch[1];
  }
  if (!opfPath) {
    for (const name of entries.keys()) {
      if (name.toLowerCase().endsWith('.opf')) {
        opfPath = name;
        break;
      }
    }
  }
  if (!opfPath || !entries.has(opfPath)) {
    throw new Error('Berkas EPUB tidak memiliki paket OPF yang terbaca.');
  }

  const opfDir = dirname(opfPath);
  const opfXml = await entries.get(opfPath).getText();

  // 2. Ekstrak metadata dasar
  const title =
    parseXmlTagText(opfXml, /<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i) ||
    fallbackFilename.replace(/\.epub$/i, '');
  const author =
    parseXmlTagText(opfXml, /<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i) ||
    'Penulis Tidak Tercantum';
  const language =
    parseXmlTagText(opfXml, /<dc:language[^>]*>([\s\S]*?)<\/dc:language>/i) || 'id';
  const description =
    parseXmlTagText(opfXml, /<dc:description[^>]*>([\s\S]*?)<\/dc:description>/i) || '';

  // 3. Parse manifest items
  const manifest = new Map();
  let coverItemId = '';
  const coverMeta =
    opfXml.match(/<meta[^>]*name=["']cover["'][^>]*content=["']([^"']+)["']/i) ||
    opfXml.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']cover["']/i);
  if (coverMeta) coverItemId = coverMeta[1];

  const itemRegex = /<item\b([^>]+)\/?>/gi;
  let match;
  let navHref = '';
  let ncxHref = '';
  let coverHref = '';

  while ((match = itemRegex.exec(opfXml)) !== null) {
    const attrs = match[1];
    const id = (attrs.match(/\bid\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    const href = (attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    const mediaType = (attrs.match(/\bmedia-type\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    const properties = (attrs.match(/\bproperties\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    if (!id || !href) continue;

    const fullPath = resolvePath(opfDir, href);
    manifest.set(id, { id, href, fullPath, mediaType, properties });

    if (properties.includes('nav')) navHref = fullPath;
    if (mediaType === 'application/x-dtbncx+xml') ncxHref = fullPath;
    if (properties.includes('cover-image') || (coverItemId && id === coverItemId)) {
      coverHref = fullPath;
    }
  }

  // Fallback pencarian sampul
  if (!coverHref) {
    for (const item of manifest.values()) {
      if (item.mediaType.startsWith('image/') && /cover/i.test(item.id + item.href)) {
        coverHref = item.fullPath;
        break;
      }
    }
  }

  let coverUrl = '';
  if (coverHref && entries.has(coverHref)) {
    try {
      const imgBytes = await entries.get(coverHref).getBytes();
      if (imgBytes.byteLength <= 3 * 1024 * 1024) {
        coverUrl = `data:${guessImageMime(coverHref)};base64,${bytesToBase64(imgBytes)}`;
      }
    } catch {
      coverUrl = '';
    }
  }

  // 4. Ambil label daftar isi (TOC) dari nav.xhtml atau toc.ncx
  const tocTitles = new Map();
  if (navHref && entries.has(navHref)) {
    try {
      const navHtml = await entries.get(navHref).getText();
      const navDir = dirname(navHref);
      const linkRegex = /<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let lm;
      while ((lm = linkRegex.exec(navHtml)) !== null) {
        const target = resolvePath(navDir, lm[1]);
        const label = decodeEntities(lm[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
        if (target && label && !tocTitles.has(target)) tocTitles.set(target, label);
      }
    } catch {
      // ignore malformed nav
    }
  } else if (ncxHref && entries.has(ncxHref)) {
    try {
      const ncxXml = await entries.get(ncxHref).getText();
      const ncxDir = dirname(ncxHref);
      const pointRegex = /<navPoint[\s\S]*?<text>([\s\S]*?)<\/text>[\s\S]*?<content[^>]*src=["']([^"']+)["']/gi;
      let pm;
      while ((pm = pointRegex.exec(ncxXml)) !== null) {
        const label = decodeEntities(pm[1].replace(/\s+/g, ' ').trim());
        const target = resolvePath(ncxDir, pm[2]);
        if (target && label && !tocTitles.has(target)) tocTitles.set(target, label);
      }
    } catch {
      // ignore malformed ncx
    }
  }

  // 5. Baca urutan spine -> bab-bab
  const spineMatch = opfXml.match(/<spine[^>]*>([\s\S]*?)<\/spine>/i);
  const spineContent = spineMatch ? spineMatch[1] : '';
  const itemrefRegex = /<itemref[^>]*idref=["']([^"']+)["'][^>]*\/?>/gi;
  const spineIds = [];
  let sm;
  while ((sm = itemrefRegex.exec(spineContent)) !== null) {
    spineIds.push(sm[1]);
  }

  const chapters = [];
  for (const idref of spineIds) {
    const item = manifest.get(idref);
    if (!item || !entries.has(item.fullPath)) continue;
    if (!/html|xml/i.test(item.mediaType) && !/\.(x?html?|xml)$/i.test(item.fullPath)) continue;

    const rawXhtml = await entries.get(item.fullPath).getText();
    let html = extractBodyHtml(rawXhtml);
    const plainText = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!plainText && !/<img\b/i.test(html)) continue;

    // Ubah gambar lokal di dalam bab menjadi inline data URI (batas wajar per gambar 600KB)
    const chapDir = dirname(item.fullPath);
    const imgMatches = [...html.matchAll(/(<img[^>]*\bsrc\s*=\s*["'])([^"']+)(["'])/gi)];
    for (const im of imgMatches) {
      const src = im[2];
      if (/^(https?:|data:)/i.test(src)) continue;
      const imgPath = resolvePath(chapDir, src);
      if (entries.has(imgPath)) {
        try {
          const b = await entries.get(imgPath).getBytes();
          if (b.byteLength <= 650 * 1024) {
            const dataUri = `data:${guessImageMime(imgPath)};base64,${bytesToBase64(b)}`;
            html = html.replace(im[0], `${im[1]}${dataUri}${im[3]}`);
          }
        } catch {
          // skip broken inline image
        }
      }
    }

    const chapterTitle = tocTitles.get(item.fullPath) || inferChapterTitle(html, chapters.length);
    chapters.push({
      id: `ch-${chapters.length + 1}`,
      title: chapterTitle,
      html,
    });
  }

  if (chapters.length === 0) {
    throw new Error('Tidak ditemukan bab teks yang dapat dibaca pada file EPUB ini.');
  }

  return {
    title,
    author,
    language: language.slice(0, 2).toLowerCase(),
    description,
    coverUrl,
    chapters,
  };
}
