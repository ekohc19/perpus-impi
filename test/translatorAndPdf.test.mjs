// Uji otomatis untuk mesin penerjemah (translator.js) dan ekstraktor paragraf PDF.js (pdfViewer.js)
import assert from 'node:assert/strict';

import {
  normalizeTextForTranslation,
  classifySelectionScope,
  scopeLabelId,
  detectLikelyLanguage,
  splitTextIntoChunks,
  parseGoogleTranslatePayload,
  parseDirection,
  translateText,
  clearTranslationCache,
  GEMINI_TRANSLATION_MODEL,
  GEMINI_FALLBACK_MODEL,
  GEMINI_INTERACTIONS_ENDPOINT,
  extractGeminiInteractionText,
} from '../src/lib/translator.js';
import {
  PDFJS_VERSION,
  PDFJS_CDN_BASE,
  extractPdfPageParagraphs,
} from '../src/lib/pdfViewer.js';
import { sanitizePrefsForCloud } from '../src/lib/cloudSync.js';

// 1. Normalisasi & klasifikasi 4 level seleksi (1 kata, frasa, 1 kalimat, paragraf)
assert.equal(normalizeTextForTranslation('  hello\u00a0  world  '), 'hello world');
assert.equal(classifySelectionScope('resilience'), 'word');
assert.equal(scopeLabelId('word'), '1 Kata');
assert.equal(classifySelectionScope('quiet courage'), 'phrase');
assert.equal(classifySelectionScope('The morning sun warmed the wooden desk.'), 'sentence');
assert.equal(
  classifySelectionScope('First sentence here. Second sentence follows right after it.'),
  'paragraph'
);
assert.equal(classifySelectionScope('Line one\nLine two'), 'paragraph');

// 2. Deteksi bahasa heuristik & arah terjemahan
assert.equal(detectLikelyLanguage('The quick brown fox jumps over the lazy dog.'), 'en');
assert.equal(detectLikelyLanguage('Buku ini adalah bacaan yang sangat bagus untuk kita semua.'), 'id');
assert.deepEqual(parseDirection('en-id'), {
  sourceLang: 'en',
  targetLang: 'id',
  label: 'Inggris → Indonesia',
});
assert.deepEqual(parseDirection('id-en'), {
  sourceLang: 'id',
  targetLang: 'en',
  label: 'Indonesia → Inggris',
});

// 3. Pemecahan chunk teks panjang di batas kalimat (tidak memotong kata)
const longText = Array.from({ length: 12 }, (_, i) => `Sentence number ${i + 1} explains an important idea clearly.`).join(' ');
const chunks = splitTextIntoChunks(longText, 180);
assert.ok(chunks.length >= 3, 'Teks panjang harus dipecah menjadi beberapa chunk');
for (const c of chunks) {
  assert.ok(c.length <= 180, `Ukuran chunk ${c.length} tidak boleh melebihi batas 180`);
}
assert.equal(chunks.join(' '), longText);

// 4. Parser Google Translate payload termasuk entri kamus 1 kata
const sampleGooglePayload = [
  [['ketahanan', 'resilience', null, null, 10]],
  [
    ['noun', ['ketahanan', 'daya lenting', 'kelentingan'], null, 'noun'],
  ],
  'en',
];
const parsed = parseGoogleTranslatePayload(sampleGooglePayload);
assert.equal(parsed.text, 'ketahanan');
assert.equal(parsed.detectedLang, 'en');
assert.equal(parsed.dictionary.length, 1);
assert.equal(parsed.dictionary[0].pos, 'noun');
assert.deepEqual(parsed.dictionary[0].terms, ['ketahanan', 'daya lenting', 'kelentingan']);

// 5. Uji fallback & cache translateText dengan mock fetch (1 kata + 1 kalimat)
await clearTranslationCache();
const originalFetch = globalThis.fetch;
let fetchCount = 0;
globalThis.fetch = async (url) => {
  fetchCount += 1;
  if (String(url).includes('translate.googleapis.com')) {
    return {
      ok: true,
      async json() {
        return sampleGooglePayload;
      },
    };
  }
  throw new Error('Unexpected fetch URL');
};
try {
  const r1 = await translateText('resilience', { sourceLang: 'en', targetLang: 'id' });
  assert.equal(r1.text, 'ketahanan');
  assert.equal(r1.scope, 'word');
  assert.equal(r1.dictionary.length, 1);
  assert.equal(r1.fromCache, false);
  assert.equal(fetchCount, 1);

  const r2 = await translateText('resilience', { sourceLang: 'en', targetLang: 'id' });
  assert.equal(r2.text, 'ketahanan');
  assert.equal(r2.fromCache, true, 'Panggilan kedua harus langsung dari cache');
  assert.equal(fetchCount, 1, 'Cache tidak boleh memicu fetch ulang');
} finally {
  globalThis.fetch = originalFetch;
  await clearTranslationCache();
}

// 6. Ekstraksi paragraf PDF.js: judul, penggabungan tanda hubung, jeda paragraf, dan halaman scan kosong
assert.equal(PDFJS_VERSION, '4.4.168');
assert.ok(PDFJS_CDN_BASE.includes('pdfjs-dist@4.4.168'));

const mockPdfTextContent = {
  items: [
    { str: 'Chapter One: Deep Reading', height: 20, transform: [20, 0, 0, 20, 72, 740] },
    { str: 'Reading slowly builds deep under-', height: 12, transform: [12, 0, 0, 12, 72, 700] },
    { str: 'standing of complex ideas.', height: 12, transform: [12, 0, 0, 12, 72, 685] },
    // Jeda vertikal besar -> paragraf kedua
    { str: 'When you pause to reflect,', height: 12, transform: [12, 0, 0, 12, 72, 650] },
    { str: 'every page stays with you.', height: 12, transform: [12, 0, 0, 12, 72, 635] },
  ],
};
const pdfParas = extractPdfPageParagraphs(mockPdfTextContent);
assert.equal(pdfParas.length, 3);
assert.equal(pdfParas[0].isHeading, true);
assert.equal(pdfParas[0].text, 'Chapter One: Deep Reading');
assert.equal(pdfParas[1].text, 'Reading slowly builds deep understanding of complex ideas.');
assert.equal(pdfParas[2].text, 'When you pause to reflect, every page stays with you.');
assert.deepEqual(extractPdfPageParagraphs({ items: [] }), []);

// 7. Pastikan geminiApiKey tidak pernah masuk payload Cloud Sync
const syncedPrefs = sanitizePrefsForCloud({
  theme: 'paper',
  geminiApiKey: 'AIza-SUPER-SECRET',
  translationEngine: 'gemini',
});
assert.equal('geminiApiKey' in syncedPrefs, false, 'geminiApiKey tidak boleh ikut sinkron cloud');
assert.equal('translationEngine' in syncedPrefs, false);

// 8. Uji fallback otomatis Google -> MyMemory & Chrome AI non-blocking saat status 'downloadable'
await clearTranslationCache();
const prevFetch2 = globalThis.fetch;
const prevTranslator = globalThis.Translator;
let warmupTriggered = false;
globalThis.Translator = {
  async availability() {
    return 'downloadable';
  },
  async create() {
    warmupTriggered = true;
    return new Promise(() => {}); // simulasi unduhan lama tidak boleh memblokir hasil
  },
};
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('translate.googleapis.com')) {
    return { ok: false, status: 429 };
  }
  if (u.includes('api.mymemory.translated.net')) {
    return {
      ok: true,
      async json() {
        return {
          responseStatus: 200,
          responseData: { translatedText: 'Membaca perlahan membangun pemahaman mendalam.' },
        };
      },
    };
  }
  throw new Error(`Unexpected URL: ${u}`);
};
try {
  const fallbackRes = await translateText('Reading slowly builds deep understanding.', {
    sourceLang: 'en',
    targetLang: 'id',
  });
  assert.equal(fallbackRes.text, 'Membaca perlahan membangun pemahaman mendalam.');
  assert.equal(fallbackRes.engine, 'mymemory');
  assert.equal(warmupTriggered, true, 'Chrome AI downloadable harus dipicu di latar belakang tanpa memblokir');
} finally {
  globalThis.fetch = prevFetch2;
  if (prevTranslator === undefined) delete globalThis.Translator;
  else globalThis.Translator = prevTranslator;
  await clearTranslationCache();
}

// 9. Uji parser respons Interactions API v1 (steps -> model_output) & model terbaru
assert.equal(GEMINI_TRANSLATION_MODEL, 'gemini-3.5-flash-lite');
assert.equal(GEMINI_FALLBACK_MODEL, 'gemini-helium');
assert.equal(GEMINI_INTERACTIONS_ENDPOINT, 'https://generativelanguage.googleapis.com/v1/interactions');
assert.equal(
  extractGeminiInteractionText({
    status: 'completed',
    steps: [
      { type: 'thought', signature: 'sig123', summary: 'thinking...' },
      {
        type: 'model_output',
        content: [
          { type: 'text', text: 'Ketahanan ' },
          { type: 'text', text: 'batin yang tenang.' },
        ],
      },
    ],
  }),
  'Ketahanan batin yang tenang.'
);

// 10. Uji pemanggilan Gemini Interactions API v1 (x-goog-api-key header, tanpa key di URL, store:false, fallback gemini-helium saat 429)
await clearTranslationCache();
const prevFetch3 = globalThis.fetch;
const geminiCalls = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  assert.equal(u, GEMINI_INTERACTIONS_ENDPOINT, 'Harus memanggil endpoint v1/interactions tanpa query key');
  assert.equal(u.includes('AIza-TEST'), false, 'API key tidak boleh dikirim lewat URL');
  assert.equal(init?.headers?.['x-goog-api-key'], 'AIza-TEST-KEY');
  const body = JSON.parse(init.body);
  assert.equal(body.store, false, 'Interaksi buku pribadi tidak boleh disimpan di server');
  assert.equal('temperature' in (body.generation_config || {}), false, 'Parameter temperature lama tidak boleh dikirim');
  assert.equal(body.generation_config?.thinking_level, 'minimal');
  geminiCalls.push(body.model);

  if (body.model === GEMINI_TRANSLATION_MODEL) {
    return {
      ok: false,
      status: 429,
      async json() {
        return { error: { message: 'Rate limit exceeded' } };
      },
    };
  }
  return {
    ok: true,
    async json() {
      return {
        id: 'int_test_1',
        status: 'completed',
        steps: [
          {
            type: 'model_output',
            content: [{ type: 'text', text: 'Keberanian yang tenang mengubah arah hidup.' }],
          },
        ],
      };
    },
  };
};
try {
  const gRes = await translateText('Quiet courage changes the direction of life.', {
    sourceLang: 'en',
    targetLang: 'id',
    enginePref: 'gemini',
    geminiApiKey: 'AIza-TEST-KEY',
  });
  assert.deepEqual(geminiCalls, ['gemini-3.5-flash-lite', 'gemini-helium']);
  assert.equal(gRes.engine, 'gemini');
  assert.equal(gRes.text, 'Keberanian yang tenang mengubah arah hidup.');
} finally {
  globalThis.fetch = prevFetch3;
  await clearTranslationCache();
}

console.log('✓ Semua uji otomatis translator.js dan pdfViewer.js lulus!');
