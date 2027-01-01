// Pembaca PDF berbasis PDF.js (CDN ESM v4.4.168 legacy build)
// Mendukung render Canvas beresolusi tinggi, TextLayer yang dapat diblok (untuk terjemahan 1 kata / 1 kalimat),
// serta ekstraksi paragraf per halaman untuk mode Bilingual (Inggris + Indonesia) langsung di Perpus Impi.

export const PDFJS_VERSION = '4.4.168';
export const PDFJS_CDN_BASE = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}`;
const PDFJS_MODULE_URL = `${PDFJS_CDN_BASE}/legacy/build/pdf.min.mjs`;
const PDFJS_WORKER_URL = `${PDFJS_CDN_BASE}/legacy/build/pdf.worker.min.mjs`;
const PDFJS_CMAP_URL = `${PDFJS_CDN_BASE}/cmaps/`;

let pdfjsPromise = null;
let workerBlobUrl = null;

async function resolveWorkerSrc(timeoutMs = 8000) {
  if (workerBlobUrl) return workerBlobUrl;
  if (typeof fetch !== 'function' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return PDFJS_WORKER_URL;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(PDFJS_WORKER_URL, { signal: ctrl.signal });
    if (!res.ok) return PDFJS_WORKER_URL;
    const code = await res.text();
    const blob = new Blob([code], { type: 'text/javascript' });
    workerBlobUrl = URL.createObjectURL(blob);
    return workerBlobUrl;
  } catch {
    return PDFJS_WORKER_URL;
  } finally {
    clearTimeout(timer);
  }
}

export async function loadPdfJs(timeoutMs = 8000) {
  if (pdfjsPromise) return pdfjsPromise;
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Waktu tunggu memuat PDF.js habis.')), timeoutMs);
  });

  pdfjsPromise = Promise.race([import(PDFJS_MODULE_URL), timeoutPromise])
    .then(async (mod) => {
      clearTimeout(timer);
      if (mod?.GlobalWorkerOptions) {
        mod.GlobalWorkerOptions.workerSrc = await resolveWorkerSrc(timeoutMs);
      }
      return mod;
    })
    .catch((err) => {
      clearTimeout(timer);
      pdfjsPromise = null;
      throw err;
    });
  return pdfjsPromise;
}

export async function openPdfDocument(blobOrBuffer) {
  const pdfjs = await loadPdfJs();
  const buffer =
    blobOrBuffer instanceof ArrayBuffer
      ? blobOrBuffer.slice(0)
      : blobOrBuffer instanceof Uint8Array
        ? blobOrBuffer.slice(0).buffer
        : await blobOrBuffer.arrayBuffer();

  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    cMapUrl: PDFJS_CMAP_URL,
    cMapPacked: true,
    isEvalSupported: false,
  });

  const pdfDoc = await loadingTask.promise;
  return { pdfjs, pdfDoc };
}

/**
 * Mengelompokkan item teks mentah dari PDF.js (`page.getTextContent()`)
 * menjadi paragraf yang bersih, menyambungkan kata terpotong tanda hubung,
 * dan memisahkan paragraf berdasarkan jarak vertikal antar baris.
 */
export function extractPdfPageParagraphs(textContent) {
  const rawItems = Array.isArray(textContent?.items) ? textContent.items : [];
  if (rawItems.length === 0) return [];

  // Kumpulkan baris berdasarkan koordinat Y (transform[5])
  const lines = [];
  for (const item of rawItems) {
    if (!item || typeof item.str !== 'string') continue;
    const str = item.str.replace(/\u00a0/g, ' ');
    if (!str.trim() && !item.hasEOL) continue;

    const tr = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
    const x = Number(tr[4] || 0);
    const y = Number(tr[5] || 0);
    const height = Math.abs(Number(item.height || tr[3] || tr[0] || 12)) || 12;

    const lastLine = lines[lines.length - 1];
    const yTolerance = Math.max(3, Math.min(height, lastLine?.height || height) * 0.45);

    if (lastLine && Math.abs(lastLine.y - y) <= yTolerance) {
      lastLine.parts.push({ x, str });
      lastLine.height = Math.max(lastLine.height, height);
      if (x < lastLine.minX) lastLine.minX = x;
    } else if (str.trim()) {
      lines.push({
        y,
        minX: x,
        height,
        parts: [{ x, str }],
      });
    }
  }

  if (lines.length === 0) return [];

  const textLines = lines
    .map((line) => {
      line.parts.sort((a, b) => a.x - b.x);
      let joined = '';
      for (const p of line.parts) {
        const s = p.str;
        if (!joined) {
          joined = s;
        } else if (joined.endsWith(' ') || s.startsWith(' ') || /^[,.;:!?)\]]/.test(s)) {
          joined += s;
        } else {
          joined += ` ${s}`;
        }
      }
      return {
        y: line.y,
        minX: line.minX,
        height: line.height,
        text: joined.replace(/[ \t]+/g, ' ').trim(),
      };
    })
    .filter((l) => l.text.length > 0);

  if (textLines.length === 0) return [];

  // Hitung tinggi huruf median untuk mendeteksi judul vs isi dan jarak antar paragraf
  const sortedHeights = textLines.map((l) => l.height).sort((a, b) => a - b);
  const medianHeight = sortedHeights[Math.floor(sortedHeights.length / 2)] || 12;

  const paragraphs = [];
  let currentText = '';
  let currentIsHeading = false;
  let prevLine = null;

  const flush = () => {
    const clean = currentText.replace(/[ \t]+/g, ' ').trim();
    if (clean) {
      paragraphs.push({ text: clean, isHeading: currentIsHeading });
    }
    currentText = '';
    currentIsHeading = false;
  };

  for (const line of textLines) {
    const isHeading = line.height >= medianHeight * 1.28 && line.text.length <= 120;

    if (!prevLine) {
      currentText = line.text;
      currentIsHeading = isHeading;
      prevLine = line;
      continue;
    }

    const verticalGap = prevLine.y - line.y;
    const expectedLineStep = Math.max(prevLine.height, line.height, medianHeight);
    const largeGap = verticalGap > expectedLineStep * 1.52 || verticalGap < -expectedLineStep * 1.5;
    const headingChange = isHeading !== currentIsHeading;
    const startsBullet = /^([•●◦▪–—-]|\d+[.)])\s+/.test(line.text);
    const prevEndsSentence = /[.!?:"”']$/.test(prevLine.text);
    const indentedStart = line.minX - prevLine.minX > medianHeight * 1.15 && prevEndsSentence;

    if (largeGap || headingChange || startsBullet || indentedStart) {
      flush();
      currentText = line.text;
      currentIsHeading = isHeading;
    } else if (/[A-Za-z]-$/.test(currentText) && /^[a-z]/.test(line.text)) {
      // Gabungkan kata terpotong tanda hubung di akhir baris PDF
      currentText = currentText.slice(0, -1) + line.text;
    } else {
      currentText += ` ${line.text}`;
    }

    prevLine = line;
  }

  flush();
  return paragraphs;
}

export async function renderPdfPageToDom({
  pdfjs,
  pdfDoc,
  pageNumber,
  canvasEl,
  textLayerEl,
  pageWrapEl,
  scale = 1.15,
  renderToken = null,
}) {
  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  canvasEl.width = Math.floor(viewport.width * dpr);
  canvasEl.height = Math.floor(viewport.height * dpr);
  canvasEl.style.width = `${Math.floor(viewport.width)}px`;
  canvasEl.style.height = `${Math.floor(viewport.height)}px`;

  if (pageWrapEl) {
    pageWrapEl.style.width = `${Math.floor(viewport.width)}px`;
    pageWrapEl.style.height = `${Math.floor(viewport.height)}px`;
    pageWrapEl.style.setProperty('--scale-factor', String(viewport.scale));
  }

  const ctx = canvasEl.getContext('2d', { alpha: false });
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const renderTask = page.render({ canvasContext: ctx, viewport });
  await renderTask.promise;

  if (renderToken && renderToken.cancelled) {
    return { textContent: null, paragraphs: [], viewport };
  }

  const textContent = await page.getTextContent({ normalizeWhitespace: true });
  if (renderToken && renderToken.cancelled) {
    return { textContent: null, paragraphs: [], viewport };
  }

  if (textLayerEl) {
    textLayerEl.innerHTML = '';
    textLayerEl.style.setProperty('--scale-factor', String(viewport.scale));
    if (typeof pdfjs.TextLayer === 'function') {
      const textLayer = new pdfjs.TextLayer({
        textContentSource: textContent,
        container: textLayerEl,
        viewport,
      });
      await textLayer.render();
    }
  }

  const paragraphs = extractPdfPageParagraphs(textContent);
  return { textContent, paragraphs, viewport };
}
