// Mesin Penerjemah Multi-Lapisan untuk Perpus Impi (100% sisi klien tanpa backend)
// Urutan otomatis:
//   0. Cache memori + IndexedDB (instan, hemat kuota, bisa offline)
//   1. Gemini AI (opsional, hanya bila pengguna memasang Gemini API Key & memilih mode Gemini)
//   2. Chrome Built-in Translator API (gratis, on-device, tanpa batas, jalan offline di Chrome)
//   3. Google Translate endpoint publik (CORS-friendly, mendukung kamus 1 kata)
//   4. MyMemory API gratis (cadangan CORS resmi)

import { getMetaValue, saveMetaValue } from './db.js';

const CACHE_META_KEY = 'translation_cache_v1';
const MAX_CACHE_ENTRIES = 600;

const memoryCache = new Map();
const inflightRequests = new Map();
const chromeTranslators = new Map();
let persistedLoaded = false;
let persistTimer = null;

const INDONESIAN_STOPWORDS = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'untuk', 'dengan', 'pada', 'adalah', 'ini',
  'itu', 'tidak', 'akan', 'juga', 'atau', 'dalam', 'bisa', 'dapat', 'karena', 'oleh',
  'sebagai', 'lebih', 'sudah', 'belum', 'tetapi', 'namun', 'kita', 'kami', 'saya', 'aku',
  'kamu', 'mereka', 'bahwa', 'agar', 'saat', 'ketika', 'seperti', 'sangat', 'hanya',
]);

const ENGLISH_STOPWORDS = new Set([
  'the', 'and', 'of', 'to', 'in', 'is', 'that', 'it', 'for', 'with', 'as', 'was',
  'were', 'are', 'be', 'this', 'from', 'by', 'not', 'but', 'have', 'has', 'had',
  'they', 'their', 'which', 'would', 'there', 'about', 'into', 'when', 'where',
  'what', 'who', 'how', 'you', 'your', 'our', 'can', 'will', 'should', 'could',
]);

export function normalizeTextForTranslation(text = '') {
  return String(text)
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function classifySelectionScope(text = '') {
  const clean = normalizeTextForTranslation(text);
  if (!clean) return 'word';
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length <= 2 && clean.length <= 36 && !/[.!?。]\s+\S/.test(clean)) {
    return words.length === 1 ? 'word' : 'phrase';
  }
  const sentenceBreaks = clean.match(/[.!?]+(?:\s+|$)/g) || [];
  if (clean.includes('\n') || sentenceBreaks.length >= 2 || words.length > 28) {
    return 'paragraph';
  }
  return 'sentence';
}

export function scopeLabelId(scope) {
  if (scope === 'word') return '1 Kata';
  if (scope === 'phrase') return 'Frasa';
  if (scope === 'sentence') return '1 Kalimat';
  return 'Paragraf';
}

export function detectLikelyLanguage(text = '') {
  const tokens = String(text)
    .toLowerCase()
    .replace(/[^a-z\s'-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (tokens.length === 0) return 'en';

  let idScore = 0;
  let enScore = 0;
  for (const tok of tokens) {
    if (INDONESIAN_STOPWORDS.has(tok)) idScore += 1;
    if (ENGLISH_STOPWORDS.has(tok)) enScore += 1;
  }
  if (idScore > enScore && idScore >= 2) return 'id';
  if (enScore > idScore) return 'en';
  if (idScore === 1 && tokens.length <= 3 && enScore === 0) return 'id';
  return 'en';
}

export function splitTextIntoChunks(text, maxChars = 1200) {
  const clean = normalizeTextForTranslation(text);
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const chunks = [];
  const paragraphs = clean.split(/\n+/);
  let current = '';

  const pushCurrent = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;

    if ((current ? `${current}\n${trimmed}` : trimmed).length <= maxChars) {
      current = current ? `${current}\n${trimmed}` : trimmed;
      continue;
    }

    pushCurrent();
    if (trimmed.length <= maxChars) {
      current = trimmed;
      continue;
    }

    // Pecah per batas kalimat
    const sentences = trimmed.match(/[^.!?]+[.!?]*\s*/g) || [trimmed];
    for (const sentence of sentences) {
      const s = sentence.trim();
      if (!s) continue;
      if ((current ? `${current} ${s}` : s).length <= maxChars) {
        current = current ? `${current} ${s}` : s;
      } else {
        pushCurrent();
        if (s.length <= maxChars) {
          current = s;
        } else {
          // Pecah per kata bila satu kalimat sangat panjang
          const words = s.split(/\s+/);
          for (const w of words) {
            if ((current ? `${current} ${w}` : w).length <= maxChars) {
              current = current ? `${current} ${w}` : w;
            } else {
              pushCurrent();
              current = w.slice(0, maxChars);
            }
          }
        }
      }
    }
    pushCurrent();
  }

  pushCurrent();
  return chunks;
}

export function parseGoogleTranslatePayload(payload) {
  if (!Array.isArray(payload)) {
    throw new Error('Respons layanan terjemahan tidak dikenali.');
  }
  const segments = Array.isArray(payload[0]) ? payload[0] : [];
  const text = segments
    .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
    .join('')
    .trim();

  if (!text) {
    throw new Error('Hasil terjemahan kosong.');
  }

  const detectedLang = typeof payload[2] === 'string' ? payload[2] : '';
  const dictionary = [];
  if (Array.isArray(payload[1])) {
    for (const group of payload[1]) {
      if (!Array.isArray(group)) continue;
      const pos = typeof group[0] === 'string' ? group[0] : '';
      const terms = Array.isArray(group[1])
        ? group[1].filter((t) => typeof t === 'string').slice(0, 6)
        : [];
      if (pos && terms.length > 0) {
        dictionary.push({ pos, terms });
      }
    }
  }

  return { text, detectedLang, dictionary };
}

function makeCacheKey(text, sourceLang, targetLang, enginePref) {
  const scopeTag = enginePref === 'gemini' ? 'gem' : 'std';
  return `${scopeTag}|${sourceLang}|${targetLang}|${text}`;
}

async function ensurePersistedCacheLoaded() {
  if (persistedLoaded) return;
  persistedLoaded = true;
  if (typeof indexedDB === 'undefined') return;
  try {
    const saved = await getMetaValue(CACHE_META_KEY);
    if (Array.isArray(saved)) {
      for (const item of saved) {
        if (item && typeof item.k === 'string' && item.v && typeof item.v.text === 'string') {
          memoryCache.set(item.k, item.v);
        }
      }
    }
  } catch {
    // Abaikan bila storage belum siap
  }
}

function schedulePersistCache() {
  if (typeof indexedDB === 'undefined') return;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(async () => {
    try {
      const entries = [...memoryCache.entries()].slice(-MAX_CACHE_ENTRIES).map(([k, v]) => ({ k, v }));
      await saveMetaValue(CACHE_META_KEY, entries);
    } catch {
      // Abaikan kegagalan cache lokal
    }
  }, 600);
}

function putCache(key, value) {
  if (memoryCache.has(key)) memoryCache.delete(key);
  memoryCache.set(key, value);
  while (memoryCache.size > MAX_CACHE_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    memoryCache.delete(oldest);
  }
  schedulePersistCache();
}

export async function clearTranslationCache() {
  memoryCache.clear();
  if (typeof indexedDB !== 'undefined') {
    try {
      await saveMetaValue(CACHE_META_KEY, []);
    } catch {
      // ignore
    }
  }
}

export function getTranslationCacheCount() {
  return memoryCache.size;
}

export async function getTranslatorCapabilities() {
  const hasChromeApi =
    typeof globalThis !== 'undefined' &&
    'Translator' in globalThis &&
    typeof globalThis.Translator?.availability === 'function';

  let chromeEnId = 'unavailable';
  if (hasChromeApi) {
    try {
      chromeEnId = await globalThis.Translator.availability({
        sourceLanguage: 'en',
        targetLanguage: 'id',
      });
    } catch {
      chromeEnId = 'unavailable';
    }
  }

  return {
    chromeBuiltInSupported: hasChromeApi && chromeEnId !== 'unavailable',
    chromeEnIdStatus: chromeEnId,
  };
}

const chromeWarmups = new Map();

async function fetchWithTimeout(url, options = {}, timeoutMs = 6500) {
  const externalSignal = options.signal;
  if (externalSignal?.aborted) {
    const err = new Error('Dibatalkan');
    err.name = 'AbortError';
    throw err;
  }

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      throw new Error('Waktu tunggu layanan terjemahan habis.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }
}

function warmUpChromeTranslator(sourceLanguage, targetLanguage, onDownloadProgress) {
  const pairKey = `${sourceLanguage}->${targetLanguage}`;
  if (chromeTranslators.has(pairKey) || chromeWarmups.has(pairKey)) return;
  if (typeof globalThis === 'undefined' || !('Translator' in globalThis)) return;

  const task = globalThis.Translator.create({
    sourceLanguage,
    targetLanguage,
    monitor(monitor) {
      monitor.addEventListener('downloadprogress', (e) => {
        if (typeof onDownloadProgress === 'function') {
          onDownloadProgress(Math.round((e.loaded || 0) * 100));
        }
      });
    },
  })
    .then((inst) => {
      chromeTranslators.set(pairKey, inst);
      return inst;
    })
    .catch(() => null)
    .finally(() => {
      chromeWarmups.delete(pairKey);
    });

  chromeWarmups.set(pairKey, task);
}

async function getChromeTranslatorInstance(sourceLanguage, targetLanguage, onDownloadProgress) {
  if (
    typeof globalThis === 'undefined' ||
    !('Translator' in globalThis) ||
    typeof globalThis.Translator?.availability !== 'function'
  ) {
    return null;
  }

  const pairKey = `${sourceLanguage}->${targetLanguage}`;
  if (chromeTranslators.has(pairKey)) {
    return chromeTranslators.get(pairKey);
  }

  const availability = await globalThis.Translator.availability({
    sourceLanguage,
    targetLanguage,
  });
  if (availability === 'unavailable') return null;

  // Jika paket bahasa Chrome belum terunduh, mulai unduh di latar belakang tanpa memblokir terjemahan saat ini
  // (bila daring, biarkan jatuh ke Terjemahan Web agar hasil keluar instan < 1 detik).
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  if (availability !== 'available') {
    if (isOnline) {
      warmUpChromeTranslator(sourceLanguage, targetLanguage, onDownloadProgress);
      return null;
    }
    return null;
  }

  const createPromise = globalThis.Translator.create({
    sourceLanguage,
    targetLanguage,
  });

  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Chrome AI timeout')), 4500);
  });

  try {
    const instance = await Promise.race([createPromise, timeoutPromise]);
    chromeTranslators.set(pairKey, instance);
    return instance;
  } finally {
    clearTimeout(timer);
  }
}

async function translateViaChromeAI(text, sourceLang, targetLang, onDownloadProgress) {
  const src = sourceLang === 'auto' ? detectLikelyLanguage(text) : sourceLang;
  if (src === targetLang) {
    return { text, engine: 'chrome-ai', engineLabel: 'Chrome AI (Offline)', detectedLang: src, dictionary: [] };
  }
  const translator = await getChromeTranslatorInstance(src, targetLang, onDownloadProgress);
  if (!translator) return null;

  const chunks = splitTextIntoChunks(text, 2400);
  const parts = [];
  for (const chunk of chunks) {
    const out = await translator.translate(chunk);
    parts.push(String(out || '').trim());
  }
  return {
    text: parts.join('\n').trim(),
    engine: 'chrome-ai',
    engineLabel: 'Chrome AI (Offline)',
    detectedLang: src,
    dictionary: [],
  };
}

async function translateViaGooglePublic(text, sourceLang, targetLang, includeDict = false, signal) {
  const chunks = splitTextIntoChunks(text, 1300);
  const parts = [];
  let detectedLang = '';
  let dictionary = [];

  for (let i = 0; i < chunks.length; i += 1) {
    const params = new URLSearchParams({
      client: 'gtx',
      sl: sourceLang || 'auto',
      tl: targetLang || 'id',
      dt: 't',
      q: chunks[i],
    });
    if (includeDict && i === 0) {
      params.append('dt', 'bd');
    }

    const res = await fetchWithTimeout(
      `https://translate.googleapis.com/translate_a/single?${params.toString()}`,
      { signal },
      6500
    );
    if (!res.ok) {
      throw new Error(`Google Translate HTTP ${res.status}`);
    }
    const json = await res.json();
    const parsed = parseGoogleTranslatePayload(json);
    parts.push(parsed.text);
    if (!detectedLang && parsed.detectedLang) detectedLang = parsed.detectedLang;
    if (dictionary.length === 0 && parsed.dictionary.length > 0) dictionary = parsed.dictionary;
  }

  return {
    text: parts.join(' ').replace(/\s+\n/g, '\n').trim(),
    engine: 'google-web',
    engineLabel: 'Terjemahan Web',
    detectedLang: detectedLang || (sourceLang === 'auto' ? 'en' : sourceLang),
    dictionary,
  };
}

async function translateViaMyMemory(text, sourceLang, targetLang, signal) {
  const src = sourceLang === 'auto' ? detectLikelyLanguage(text) : sourceLang;
  if (src === targetLang) {
    return { text, engine: 'mymemory', engineLabel: 'MyMemory', detectedLang: src, dictionary: [] };
  }

  const chunks = splitTextIntoChunks(text, 420);
  const parts = [];

  for (const chunk of chunks) {
    const params = new URLSearchParams({
      q: chunk,
      langpair: `${src}|${targetLang}`,
    });
    const res = await fetchWithTimeout(
      `https://api.mymemory.translated.net/get?${params.toString()}`,
      { signal },
      6500
    );
    if (!res.ok) {
      throw new Error(`MyMemory HTTP ${res.status}`);
    }
    const json = await res.json();
    const translated = json?.responseData?.translatedText;
    if (!translated || json?.responseStatus === 429) {
      throw new Error(json?.responseDetails || 'Kuota harian MyMemory tercapai.');
    }
    parts.push(String(translated).trim());
  }

  return {
    text: parts.join(' ').trim(),
    engine: 'mymemory',
    engineLabel: 'MyMemory (Gratis)',
    detectedLang: src,
    dictionary: [],
  };
}

export const GEMINI_TRANSLATION_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_FALLBACK_MODEL = 'gemini-helium';
export const GEMINI_INTERACTIONS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1/interactions';

export function extractGeminiInteractionText(payload) {
  if (!payload || typeof payload !== 'object') return '';
  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text.trim();
  }
  const steps = Array.isArray(payload.steps) ? payload.steps : [];
  const textRuns = [];
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (step?.type !== 'model_output') {
      if (textRuns.length > 0) break;
      continue;
    }
    const items = Array.isArray(step.content) ? step.content : [];
    const stepTexts = [];
    for (const item of items) {
      if (item?.type === 'text' && typeof item.text === 'string' && item.text.length > 0) {
        stepTexts.push(item.text);
      }
    }
    if (stepTexts.length > 0) {
      textRuns.unshift(stepTexts.join(''));
    }
  }
  return textRuns.join('\n').trim();
}

async function callGeminiInteraction({ model, systemInstruction, inputText, apiKey, signal }) {
  const res = await fetchWithTimeout(
    GEMINI_INTERACTIONS_ENDPOINT,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal,
      body: JSON.stringify({
        model,
        system_instruction: systemInstruction,
        input: inputText,
        store: false,
        generation_config: {
          thinking_level: 'minimal',
        },
      }),
    },
    12000
  );
  if (!res.ok) {
    let detail = '';
    try {
      const errJson = await res.json();
      detail = errJson?.error?.message || '';
    } catch {
      // Abaikan body non-JSON
    }
    const err = new Error(detail ? `Gemini API HTTP ${res.status}: ${detail}` : `Gemini API HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const json = await res.json();
  if (json?.status === 'failed') {
    const errMsg = json?.errors?.[0]?.message || 'Permintaan Gemini gagal diproses.';
    throw new Error(errMsg);
  }
  const out = extractGeminiInteractionText(json);
  if (!out) {
    throw new Error('Respons Gemini kosong.');
  }
  return out;
}

async function translateViaGemini(text, sourceLang, targetLang, apiKey, scope, signal) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) return null;
  const targetName = targetLang === 'en' ? 'English' : 'Bahasa Indonesia';
  const srcHint = sourceLang === 'auto' ? 'the source language' : sourceLang === 'id' ? 'Indonesian' : 'English';
  const systemInstruction =
    scope === 'word'
      ? `Kamu penerjemah buku yang ringkas dan akurat. Terjemahkan kata atau frasa dari ${srcHint} ke ${targetName}. Berikan arti utama di baris pertama, lalu jika relevan 1 baris singkat nuansa/sinonim. Tanpa pembuka atau markdown.`
      : `Kamu penerjemah buku sastra & non-fiksi yang luwes. Terjemahkan teks dari ${srcHint} ke ${targetName} dengan gaya bahasa yang mengalir alami, hangat, dan setia pada makna aslinya. Kembalikan HANYA hasil terjemahan tanpa komentar tambahan.`;

  const modelsToTry = [GEMINI_TRANSLATION_MODEL, GEMINI_FALLBACK_MODEL];
  let lastError = null;
  for (let i = 0; i < modelsToTry.length; i += 1) {
    const model = modelsToTry[i];
    try {
      const out = await callGeminiInteraction({
        model,
        systemInstruction,
        inputText: text,
        apiKey: cleanKey,
        signal,
      });
      return {
        text: out,
        engine: 'gemini',
        engineLabel: 'Gemini AI',
        detectedLang: sourceLang === 'auto' ? detectLikelyLanguage(text) : sourceLang,
        dictionary: [],
      };
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      lastError = err;
      const retryable = err?.status === 404 || err?.status === 429 || (err?.status >= 500 && err?.status < 600);
      if (!retryable || i === modelsToTry.length - 1) {
        throw err;
      }
    }
  }
  throw lastError || new Error('Gemini AI gagal merespons.');
}

export function parseDirection(direction = 'en-id') {
  if (direction === 'id-en') return { sourceLang: 'id', targetLang: 'en', label: 'Indonesia → Inggris' };
  if (direction === 'auto-id') return { sourceLang: 'auto', targetLang: 'id', label: 'Otomatis → Indonesia' };
  return { sourceLang: 'en', targetLang: 'id', label: 'Inggris → Indonesia' };
}

export async function translateText(rawText, options = {}) {
  const clean = normalizeTextForTranslation(rawText);
  if (!clean) {
    return {
      text: '',
      engine: 'none',
      engineLabel: '',
      detectedLang: '',
      dictionary: [],
      fromCache: true,
      scope: 'word',
    };
  }

  const {
    sourceLang = 'en',
    targetLang = 'id',
    enginePref = 'auto',
    geminiApiKey = '',
    onDownloadProgress = null,
    signal = undefined,
    preferDictionary = false,
  } = options;

  const scope = classifySelectionScope(clean);
  const wantDict = preferDictionary || scope === 'word';

  await ensurePersistedCacheLoaded();
  const cacheKey = makeCacheKey(clean, sourceLang, targetLang, enginePref);
  const cached = memoryCache.get(cacheKey);
  if (cached && (!wantDict || cached.dictionary?.length > 0 || enginePref === 'gemini' || cached.engine !== 'chrome-ai')) {
    return { ...cached, fromCache: true, scope };
  }

  if (inflightRequests.has(cacheKey)) {
    const shared = await inflightRequests.get(cacheKey);
    return { ...shared, scope };
  }

  const runner = (async () => {
    const errors = [];

    // 1. Gemini AI (opsional bila dipilih & API key tersedia)
    if (enginePref === 'gemini' && geminiApiKey) {
      try {
        const res = await translateViaGemini(clean, sourceLang, targetLang, geminiApiKey, scope, signal);
        if (res?.text) {
          putCache(cacheKey, res);
          return { ...res, fromCache: false, scope };
        }
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        errors.push(`Gemini: ${err.message}`);
      }
    }

    // 2. Untuk 1 kata, utamakan Google Translate publik lebih dulu agar dapat entri kamus (kata benda/kerja/sinonim),
    //    kecuali saat offline -> langsung ke Chrome Built-in Translator!
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    if (wantDict && isOnline) {
      try {
        const res = await translateViaGooglePublic(clean, sourceLang, targetLang, true, signal);
        if (res?.text) {
          putCache(cacheKey, res);
          return { ...res, fromCache: false, scope };
        }
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        errors.push(`Web: ${err.message}`);
      }
    }

    // 3. Chrome Built-in Translator API (gratis, on-device, offline, tanpa batas kuota!)
    try {
      const res = await translateViaChromeAI(clean, sourceLang, targetLang, onDownloadProgress);
      if (res?.text) {
        putCache(cacheKey, res);
        return { ...res, fromCache: false, scope };
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      errors.push(`Chrome AI: ${err.message}`);
    }

    // 4. Google Translate publik (CORS-friendly, cepat untuk kalimat & paragraf)
    if (!wantDict) {
      try {
        const res = await translateViaGooglePublic(clean, sourceLang, targetLang, false, signal);
        if (res?.text) {
          putCache(cacheKey, res);
          return { ...res, fromCache: false, scope };
        }
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        errors.push(`Web: ${err.message}`);
      }
    }

    // 5. MyMemory publik (cadangan terakhir)
    try {
      const res = await translateViaMyMemory(clean, sourceLang, targetLang, signal);
      if (res?.text) {
        putCache(cacheKey, res);
        return { ...res, fromCache: false, scope };
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      errors.push(`MyMemory: ${err.message}`);
    }

    throw new Error(
      errors.length > 0
        ? `Tidak dapat menerjemahkan saat ini (${errors[0]}). Pastikan koneksi internet aktif.`
        : 'Layanan terjemahan belum tersedia di perangkat ini.'
    );
  })();

  inflightRequests.set(cacheKey, runner);
  try {
    return await runner;
  } finally {
    inflightRequests.delete(cacheKey);
  }
}
