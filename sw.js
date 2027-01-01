// Service Worker Perpus Impi — Mode Offline Penuh & Pembaruan Otomatis

const CACHE_NAME = 'perpus-impi-v7';

const APP_SHELL_FILES = [
  './',
  './index.html',
  './manifest.webmanifest',
  './styles/main.css',
  './public/favicon.svg',
  './public/icon-180.png',
  './public/icon-192.png',
  './public/icon-512.png',
  './public/covers/panduan-impi.jpg',
  './public/covers/sastra-nusantara.jpg',
  './public/covers/klasik-dunia.jpg',
  './src/app.js',
  './src/data/providers.js',
  './src/data/starterBooks.js',
  './src/lib/db.js',
  './src/lib/cloudSync.js',
  './src/lib/gdriveClient.js',
  './src/lib/translator.js',
  './src/lib/pdfViewer.js',
  './src/lib/epubParser.js',
  './src/lib/fileImporter.js',
  './src/lib/folderWatcher.js',
  './src/lib/catalogApi.js',
  './src/ui/icons.js',
  './src/ui/gdriveModal.js',
  './src/ui/libraryView.js',
  './src/ui/exploreView.js',
  './src/ui/hubView.js',
  './src/ui/journalView.js',
  './src/ui/readerView.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Biarkan permintaan katalog daring eksternal (Wikisource, Gutendex, Open Library, Google Books) langsung ke jaringan
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/')) return;

  // Navigasi halaman: utamakan jaringan agar pembaruan cepat masuk, fallback ke cache saat offline
  if (req.mode === 'navigate') {
    const indexUrl = new URL('./index.html', self.registration.scope).href;
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(indexUrl, copy));
          }
          return res;
        })
        .catch(() => caches.match(indexUrl))
    );
    return;
  }

  // Aset lokal: cache-first sambil menyegarkan di latar belakang (stale-while-revalidate)
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});
