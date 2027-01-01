// Klien Google Drive sisi peramban untuk Perpus Impi (Zero-Dependency)
// Menggunakan Google Identity Services (GIS OAuth 2.0 Token Model) + Google Drive REST API v3.
// Skrip GIS dimuat dinamis hanya saat pengguna menekan tombol Google Drive,
// sehingga Perpus Impi tetap terbuka 100% tanpa login dan tetap bekerja saat offline.

import { loadPrefs, savePrefs } from './db.js';

export const GDRIVE_CLIENT_ID =
  '230204546715-b3k3lbr7j8s4furq00q0m7g0cav6lhkv.apps.googleusercontent.com';

export const DEFAULT_GOOGLE_ACCOUNT = 'ekohc19@gmail.com';

export const GDRIVE_SCOPES =
  'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file';

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const TOKEN_SESSION_KEY = 'perpus_impi_gdrive_token_v1';
const APP_FOLDER_NAME = 'Perpus Impi';
const MULTIPART_MAX_BYTES = 4 * 1024 * 1024; // <= 4 MB pakai multipart 1x request; > 4 MB pakai resumable

export const SUPPORTED_BOOK_EXTS = ['epub', 'pdf', 'txt', 'md', 'markdown', 'html', 'htm'];

let gisLoadPromise = null;
let memoryToken = null; // { accessToken, expiresAt, email, name }

// ============================================================================
// Helper Format & Query
// ============================================================================
export function escapeDriveQueryStr(str = '') {
  return String(str).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function getFileExtension(name = '') {
  const idx = String(name).lastIndexOf('.');
  if (idx === -1) return '';
  return String(name).slice(idx + 1).toLowerCase().trim();
}

export function isSupportedBookFile(name = '', mimeType = '') {
  if (mimeType && mimeType.startsWith('application/vnd.google-apps.')) return false;
  const ext = getFileExtension(name);
  if (SUPPORTED_BOOK_EXTS.includes(ext)) return true;
  if (mimeType === 'application/epub+zip' || mimeType === 'application/pdf') return true;
  return false;
}

export function guessBookMimeType(name = '', fallback = '') {
  if (fallback && fallback !== 'application/octet-stream') return fallback;
  const ext = getFileExtension(name);
  if (ext === 'epub') return 'application/epub+zip';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'md' || ext === 'markdown') return 'text/markdown';
  if (ext === 'html' || ext === 'htm') return 'text/html';
  if (ext === 'txt') return 'text/plain';
  return 'application/octet-stream';
}

export function getFileExtBadge(name = '', mimeType = '') {
  const ext = getFileExtension(name);
  if (ext === 'epub' || mimeType === 'application/epub+zip') return 'EPUB';
  if (ext === 'pdf' || mimeType === 'application/pdf') return 'PDF';
  if (ext === 'md' || ext === 'markdown') return 'MD';
  if (ext === 'html' || ext === 'htm') return 'HTML';
  return 'TXT';
}

export function formatFileSize(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

// ============================================================================
// Penyimpanan Token Sesi & Status Koneksi
// ============================================================================
export function getPreferredGoogleAccount() {
  const pref = String(loadPrefs().gdrivePreferredEmail || DEFAULT_GOOGLE_ACCOUNT).trim().toLowerCase();
  return pref || DEFAULT_GOOGLE_ACCOUNT;
}

export function setPreferredGoogleAccount(email) {
  const clean = String(email || '').trim().toLowerCase() || DEFAULT_GOOGLE_ACCOUNT;
  const prevEmail = (readStoredToken()?.email || loadPrefs().gdriveEmail || '').toLowerCase();
  if (prevEmail && prevEmail !== clean) {
    writeStoredToken(null);
    savePrefs({ gdrivePreferredEmail: clean, gdriveFolderId: '', gdriveEmail: '' }, { fromSync: true });
  } else {
    savePrefs({ gdrivePreferredEmail: clean }, { fromSync: true });
  }
  return clean;
}

function readStoredToken() {
  if (memoryToken && memoryToken.expiresAt > Date.now() + 60_000) {
    return memoryToken;
  }
  try {
    const raw = sessionStorage.getItem(TOKEN_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.accessToken && Number(parsed.expiresAt) > Date.now() + 60_000) {
      memoryToken = parsed;
      return parsed;
    }
  } catch {
    // abaikan jika sessionStorage tidak tersedia
  }
  return null;
}

function writeStoredToken(tokenObj) {
  memoryToken = tokenObj;
  try {
    if (tokenObj) sessionStorage.setItem(TOKEN_SESSION_KEY, JSON.stringify(tokenObj));
    else sessionStorage.removeItem(TOKEN_SESSION_KEY);
  } catch {
    // abaikan
  }
}

export function hasActiveDriveSession() {
  return Boolean(readStoredToken()?.accessToken);
}

export function getDriveState() {
  const prefs = loadPrefs();
  const tok = readStoredToken();
  const preferredEmail = getPreferredGoogleAccount();
  const activeEmail = (tok?.email || prefs.gdriveEmail || '').trim();
  const accountMismatch = Boolean(
    activeEmail && preferredEmail && activeEmail.toLowerCase() !== preferredEmail.toLowerCase()
  );
  return {
    connected: Boolean(prefs.gdriveConnected || tok?.accessToken),
    sessionActive: Boolean(tok?.accessToken),
    email: activeEmail,
    preferredEmail,
    accountMismatch,
    autoBackup: prefs.gdriveAutoBackup !== false,
    folderId: prefs.gdriveFolderId || '',
  };
}

// ============================================================================
// Lazy Loader Google Identity Services (GIS)
// ============================================================================
function loadGisScript() {
  if (typeof window !== 'undefined' && window.google?.accounts?.oauth2) {
    return Promise.resolve(window.google.accounts.oauth2);
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      gisLoadPromise = null;
      reject(new Error('Google Drive hanya dapat diakses dari peramban.'));
      return;
    }
    const existing = document.querySelector(`script[src="${GIS_SCRIPT_URL}"]`);
    const timer = setTimeout(() => {
      gisLoadPromise = null;
      reject(new Error('Gagal memuat layanan Google Sign-In. Periksa koneksi internetmu.'));
    }, 12000);

    const finishOk = () => {
      clearTimeout(timer);
      if (window.google?.accounts?.oauth2) {
        resolve(window.google.accounts.oauth2);
      } else {
        gisLoadPromise = null;
        reject(new Error('Skrip Google Identity Services tidak siap.'));
      }
    };

    const finishErr = () => {
      clearTimeout(timer);
      gisLoadPromise = null;
      reject(new Error('Tidak dapat terhubung ke accounts.google.com — pastikan sedang online.'));
    };

    if (existing) {
      existing.addEventListener('load', finishOk, { once: true });
      existing.addEventListener('error', finishErr, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = finishOk;
    script.onerror = finishErr;
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

// ============================================================================
// OAuth 2.0 Connect / Disconnect
// ============================================================================
export async function connectGoogleDrive({ prompt = null, hint = null } = {}) {
  const oauth2 = await loadGisScript();
  const prefsBefore = loadPrefs();
  const preferredEmail = getPreferredGoogleAccount();
  const targetHint = hint !== null ? String(hint).trim() : preferredEmail;

  // Jika akun tersimpan sebelumnya bukan akun tujuan (mis. dapurimpi padahal maunya ekohc19),
  // paksa pemilihan akun agar Google tidak diam-diam memilih akun default browser.
  const alreadyMatchesPreferred =
    Boolean(prefsBefore.gdriveEmail) &&
    prefsBefore.gdriveEmail.toLowerCase() === targetHint.toLowerCase();
  const resolvedPrompt =
    prompt !== null ? prompt : alreadyMatchesPreferred ? '' : 'select_account';

  const tokenResp = await new Promise((resolve, reject) => {
    let settled = false;
    const initConfig = {
      client_id: GDRIVE_CLIENT_ID,
      scope: GDRIVE_SCOPES,
      callback: (resp) => {
        if (settled) return;
        settled = true;
        if (resp?.error) {
          const desc = resp.error_description || resp.error;
          reject(new Error(`Otorisasi Google Drive dibatalkan atau gagal (${desc}).`));
          return;
        }
        if (!resp?.access_token) {
          reject(new Error('Token akses Google Drive tidak diterima.'));
          return;
        }
        resolve(resp);
      },
      error_callback: (err) => {
        if (settled) return;
        settled = true;
        if (err?.type === 'popup_closed') {
          reject(new Error('Jendela izin Google ditutup sebelum selesai.'));
        } else if (err?.type === 'popup_failed_to_open') {
          reject(new Error('Popup Google diblokir browser. Izinkan popup untuk situs ini lalu coba lagi.'));
        } else {
          reject(new Error('Gagal membuka jendela izin Google Drive.'));
        }
      },
    };
    if (targetHint) initConfig.hint = targetHint;

    const client = oauth2.initTokenClient(initConfig);
    const reqConfig = { prompt: resolvedPrompt };
    if (targetHint) reqConfig.hint = targetHint;
    client.requestAccessToken(reqConfig);
  });

  const expiresInSec = Number(tokenResp.expires_in || 3500);
  const tokenObj = {
    accessToken: tokenResp.access_token,
    expiresAt: Date.now() + expiresInSec * 1000,
    email: '',
    name: '',
  };
  writeStoredToken(tokenObj);

  // Ambil nama & email akun Google aktual dari Drive About API (pakai scope drive.readonly)
  try {
    const aboutRes = await fetch(`${DRIVE_API_BASE}/about?fields=user(displayName,emailAddress)`, {
      headers: { Authorization: `Bearer ${tokenObj.accessToken}` },
    });
    if (aboutRes.ok) {
      const aboutData = await aboutRes.json();
      if (aboutData?.user?.emailAddress) {
        tokenObj.email = aboutData.user.emailAddress;
        tokenObj.name = aboutData.user.displayName || '';
        writeStoredToken(tokenObj);
      }
    }
  } catch {
    // non-fatal
  }

  const prevEmail = (prefsBefore.gdriveEmail || '').toLowerCase();
  const nextEmail = (tokenObj.email || targetHint || prefsBefore.gdriveEmail || '').trim();
  const switchedAccount = Boolean(prevEmail && nextEmail && prevEmail !== nextEmail.toLowerCase());

  savePrefs(
    {
      gdriveConnected: true,
      gdriveEmail: nextEmail,
      ...(switchedAccount ? { gdriveFolderId: '' } : {}),
    },
    { fromSync: true }
  );

  return getDriveState();
}

export async function ensureDriveToken({ interactive = true } = {}) {
  const existing = readStoredToken();
  if (existing?.accessToken) return existing.accessToken;
  if (!interactive) return null;
  await connectGoogleDrive();
  return readStoredToken()?.accessToken || null;
}

export function disconnectGoogleDrive() {
  const tok = readStoredToken();
  if (tok?.accessToken && typeof window !== 'undefined' && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(tok.accessToken, () => {});
    } catch {
      // abaikan
    }
  }
  writeStoredToken(null);
  savePrefs(
    {
      gdriveConnected: false,
      gdriveEmail: '',
      gdriveFolderId: '',
    },
    { fromSync: true }
  );
}

// ============================================================================
// Google Drive REST API v3 Wrapper
// ============================================================================
async function formatDriveHttpError(res) {
  let detail = '';
  try {
    const body = await res.json();
    detail = body?.error?.message || '';
  } catch {
    // abaikan
  }
  if (res.status === 401) {
    writeStoredToken(null);
    return 'Sesi Google Drive berakhir — ketuk tombol Hubungkan Google Drive sekali lagi.';
  }
  if (res.status === 403) {
    if (detail.toLowerCase().includes('not been used') || detail.toLowerCase().includes('disabled')) {
      return 'Google Drive API belum aktif di Google Cloud proyek perpus-impihc. Aktifkan di Library → Google Drive API.';
    }
    return `Akses Google Drive ditolak (${detail || '403'}). Pastikan emailmu sudah masuk Test users di Google Auth Platform.`;
  }
  if (res.status === 404) {
    return 'File tidak ditemukan di Google Drive (mungkin sudah dihapus atau dipindahkan).';
  }
  return detail || `Permintaan Google Drive gagal (HTTP ${res.status}).`;
}

async function driveJsonFetch(url, options = {}, { interactive = true } = {}) {
  const token = await ensureDriveToken({ interactive });
  if (!token) throw new Error('Google Drive belum terhubung di sesi ini.');
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    throw new Error(await formatDriveHttpError(res));
  }
  return res.json();
}

export async function ensurePerpusImpiFolder({ interactive = true } = {}) {
  const prefs = loadPrefs();
  if (prefs.gdriveFolderId) {
    try {
      const check = await driveJsonFetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(prefs.gdriveFolderId)}?fields=id,name,trashed`,
        {},
        { interactive }
      );
      if (check?.id && !check.trashed) return check.id;
    } catch {
      // lanjut cari atau buat ulang
    }
  }

  const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapeDriveQueryStr(APP_FOLDER_NAME)}' and trashed = false`;
  const listUrl = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5&orderBy=createdTime`;
  const existing = await driveJsonFetch(listUrl, {}, { interactive });
  if (existing?.files?.length > 0) {
    const id = existing.files[0].id;
    savePrefs({ gdriveFolderId: id }, { fromSync: true });
    return id;
  }

  const created = await driveJsonFetch(
    `${DRIVE_API_BASE}/files?fields=id,name`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({
        name: APP_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    },
    { interactive }
  );
  savePrefs({ gdriveFolderId: created.id }, { fromSync: true });
  return created.id;
}

export async function listDriveBooks({
  mode = 'all', // 'all' | 'app-folder' | 'folders'
  folderId = 'root',
  query = '',
  pageToken = '',
} = {}) {
  const trimmedQ = String(query || '').trim();
  const fields = 'nextPageToken,files(id,name,mimeType,size,modifiedTime,parents)';
  const baseBookFilter =
    "(mimeType = 'application/pdf' or mimeType = 'application/epub+zip' or name contains '.epub' or name contains '.pdf' or name contains '.txt' or name contains '.md' or name contains '.html')";

  let appFolderId = loadPrefs().gdriveFolderId || '';
  let qParts = ['trashed = false'];
  let orderBy = 'modifiedTime desc';

  if (mode === 'app-folder') {
    appFolderId = await ensurePerpusImpiFolder({ interactive: true });
    qParts.push(`'${escapeDriveQueryStr(appFolderId)}' in parents`);
    qParts.push(baseBookFilter);
    if (trimmedQ) qParts.push(`name contains '${escapeDriveQueryStr(trimmedQ)}'`);
  } else if (mode === 'folders') {
    const targetParent = folderId || 'root';
    qParts.push(`'${escapeDriveQueryStr(targetParent)}' in parents`);
    qParts.push(`(mimeType = 'application/vnd.google-apps.folder' or ${baseBookFilter})`);
    if (trimmedQ) qParts.push(`name contains '${escapeDriveQueryStr(trimmedQ)}'`);
    orderBy = 'folder,name';
  } else {
    qParts.push(baseBookFilter);
    if (trimmedQ) qParts.push(`name contains '${escapeDriveQueryStr(trimmedQ)}'`);
  }

  const params = new URLSearchParams({
    q: qParts.join(' and '),
    fields,
    orderBy,
    pageSize: '40',
    supportsAllDrives: 'false',
  });
  if (pageToken) params.set('pageToken', pageToken);

  const data = await driveJsonFetch(`${DRIVE_API_BASE}/files?${params.toString()}`);
  const items = Array.isArray(data?.files) ? data.files : [];

  const folders = [];
  const files = [];
  for (const item of items) {
    if (item.mimeType === 'application/vnd.google-apps.folder') {
      folders.push(item);
    } else if (isSupportedBookFile(item.name, item.mimeType)) {
      files.push(item);
    }
  }

  return {
    folders,
    files,
    nextPageToken: data?.nextPageToken || '',
    appFolderId,
  };
}

export async function downloadDriveBookFile(fileId, fileName = 'buku.epub', mimeType = '') {
  const token = await ensureDriveToken({ interactive: true });
  if (!token) throw new Error('Hubungkan Google Drive terlebih dahulu.');

  let finalName = fileName;
  let finalMime = mimeType;

  // Jika nama file belum diketahui, ambil metadata ringan dulu
  if (!finalName || finalName === 'buku.epub') {
    try {
      const meta = await driveJsonFetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=name,mimeType`,
        {},
        { interactive: false }
      );
      if (meta?.name) finalName = meta.name;
      if (meta?.mimeType) finalMime = meta.mimeType;
    } catch {
      // pakai fallback nama
    }
  }

  const res = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(await formatDriveHttpError(res));
  }

  const blob = await res.blob();
  const resolvedMime = guessBookMimeType(finalName, finalMime || blob.type);
  return new File([blob], finalName, { type: resolvedMime });
}

export async function uploadBookFileToDrive(fileOrBlob, fileName, mimeType = '', { interactive = false } = {}) {
  const token = await ensureDriveToken({ interactive });
  if (!token) return null;

  const folderId = await ensurePerpusImpiFolder({ interactive });
  const resolvedName = fileName || fileOrBlob?.name || `buku-${Date.now()}.epub`;
  const resolvedMime = guessBookMimeType(resolvedName, mimeType || fileOrBlob?.type || '');
  const size = Number(fileOrBlob?.size || 0);

  // Cek apakah file identik (nama + ukuran sama) sudah ada di folder Perpus Impi
  try {
    const dupQ = `'${escapeDriveQueryStr(folderId)}' in parents and name = '${escapeDriveQueryStr(resolvedName)}' and trashed = false`;
    const dupRes = await driveJsonFetch(
      `${DRIVE_API_BASE}/files?q=${encodeURIComponent(dupQ)}&fields=files(id,name,size,mimeType,modifiedTime)&pageSize=3`,
      {},
      { interactive: false }
    );
    const match = (dupRes?.files || []).find((f) => !size || Number(f.size) === size);
    if (match) {
      return { ...match, reused: true };
    }
  } catch {
    // lanjut unggah baru
  }

  const metadata = {
    name: resolvedName,
    parents: [folderId],
    mimeType: resolvedMime,
  };

  // File <= 4 MB: unggah multipart 1 permintaan
  if (size <= MULTIPART_MAX_BYTES) {
    const boundary = `perpusimpi_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify(metadata),
      `\r\n--${boundary}\r\nContent-Type: ${resolvedMime}\r\n\r\n`,
      fileOrBlob,
      `\r\n--${boundary}--`,
    ]);

    const res = await fetch(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,size,mimeType,modifiedTime`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      }
    );
    if (!res.ok) throw new Error(await formatDriveHttpError(res));
    const created = await res.json();
    return { ...created, reused: false };
  }

  // File > 4 MB (PDF/EPUB besar): gunakan Google Drive Resumable Upload
  const initRes = await fetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,size,mimeType,modifiedTime`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': resolvedMime,
        'X-Upload-Content-Length': String(size),
      },
      body: JSON.stringify(metadata),
    }
  );
  if (!initRes.ok) throw new Error(await formatDriveHttpError(initRes));
  const uploadUrl = initRes.headers.get('Location');
  if (!uploadUrl) {
    throw new Error('URL unggahan resumable Google Drive tidak tersedia.');
  }

  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': resolvedMime,
    },
    body: fileOrBlob,
  });
  if (!putRes.ok) throw new Error(await formatDriveHttpError(putRes));
  const created = await putRes.json();
  return { ...created, reused: false };
}
