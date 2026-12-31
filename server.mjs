import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 4173;
const HOST = process.env.HOST || '0.0.0.0';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.epub': 'application/epub+zip',
  '.pdf': 'application/pdf',
};

// Strict allowlist for reading public-domain books & open catalogs without browser CORS blocks
const ALLOWED_PROXY_HOSTS = new Set([
  'gutendex.com',
  'www.gutenberg.org',
  'gutenberg.org',
  'openlibrary.org',
  'covers.openlibrary.org',
  'archive.org',
  'id.wikisource.org',
  'en.wikisource.org',
  'standardebooks.org',
  'www.googleapis.com',
]);

async function handleProxy(reqUrl, res) {
  const target = reqUrl.searchParams.get('url');
  if (!target) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Parameter url wajib diisi.' }));
    return;
  }

  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Format URL tidak valid.' }));
    return;
  }

  if (parsed.protocol !== 'https:' || !ALLOWED_PROXY_HOSTS.has(parsed.hostname)) {
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Host tidak termasuk daftar layanan buku yang diizinkan.' }));
    return;
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    const upstream = await fetch(parsed.toString(), {
      signal: controller.signal,
      headers: {
        'User-Agent': 'PerpusImpi/1.0 (Personal Digital Reading Room)',
        Accept: '*/*',
      },
      redirect: 'follow',
    });
    clearTimeout(timeout);

    if (!upstream.ok) {
      res.writeHead(upstream.status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: `Layanan buku merespons ${upstream.status}` }));
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=300',
    });
    res.end(buffer);
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Tidak dapat menghubungi layanan eksternal saat ini.', detail: err?.message || 'network_error' }));
  }
}

async function serveStatic(reqPath, res) {
  let normalized = decodeURIComponent(reqPath.split('?')[0]);
  if (normalized === '/' || normalized === '') {
    normalized = '/index.html';
  }

  const filePath = path.resolve(__dirname, `.${normalized}`);
  if (!filePath.startsWith(__dirname)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  try {
    const stat = await fs.stat(filePath);
    if (stat.isDirectory()) {
      return serveStatic(path.join(normalized, 'index.html'), res);
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const data = await fs.readFile(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': ext === '.jpg' || ext === '.svg' ? 'public, max-age=3600' : 'no-cache',
    });
    res.end(data);
  } catch {
    // Fallback to index.html for SPA routes
    if (!path.extname(normalized)) {
      try {
        const html = await fs.readFile(path.join(__dirname, 'index.html'));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      } catch {
        // fall through
      }
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (reqUrl.pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, app: 'Perpus Impi', time: new Date().toISOString() }));
    return;
  }

  if (reqUrl.pathname === '/api/proxy') {
    await handleProxy(reqUrl, res);
    return;
  }

  await serveStatic(reqUrl.pathname, res);
});

server.listen(PORT, HOST, () => {
  console.log(`Perpus Impi berjalan di http://localhost:${PORT}`);
});
