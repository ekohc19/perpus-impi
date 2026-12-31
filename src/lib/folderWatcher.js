// Mesin Pindai Folder Otomatis (Watch Folder) untuk ebook bebas-DRM (.epub, .pdf, .txt, .md, .html)
// Menggunakan File System Access API (Chrome/Edge desktop) dengan fallback mulus ke pemilih folder browser.

import { getMetaValue, saveMetaValue, deleteMetaValue } from './db.js';

const WATCH_KEY = 'watch_folder_handle';
const SUPPORTED_EXTS = new Set(['epub', 'pdf', 'txt', 'md', 'markdown', 'html', 'htm']);

export function isSupportedBookFile(name = '') {
  const ext = (name.split('.').pop() || '').toLowerCase();
  return SUPPORTED_EXTS.has(ext);
}

export function fileSignature(file) {
  return `${file.name}::${file.size}::${file.lastModified || 0}`;
}

export function supportsDirectoryPicker() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

export async function getSavedFolderHandle() {
  try {
    return await getMetaValue(WATCH_KEY);
  } catch {
    return null;
  }
}

export async function connectWatchFolder() {
  if (!supportsDirectoryPicker()) {
    return { fallback: true, handle: null };
  }
  try {
    const handle = await window.showDirectoryPicker({ mode: 'read' });
    try {
      await saveMetaValue(WATCH_KEY, handle);
    } catch {
      // tetap simpan di memori sesi jika IndexedDB menolak structured clone handle
    }
    return { fallback: false, handle };
  } catch (err) {
    if (err?.name === 'AbortError') {
      return { aborted: true, fallback: false, handle: null };
    }
    // Cross-origin iframe / sandbox biasanya melempar SecurityError -> fallback mulus ke webkitdirectory
    return { fallback: true, handle: null };
  }
}

export async function disconnectWatchFolder() {
  try {
    await deleteMetaValue(WATCH_KEY);
  } catch {
    // ignore
  }
}

export async function collectNewFilesFromHandle(handle, existingSignatures = [], allowRequestPermission = false) {
  if (!handle) return { files: [], permissionNeeded: false };

  let perm = 'granted';
  if (typeof handle.queryPermission === 'function') {
    perm = await handle.queryPermission({ mode: 'read' });
    if (perm !== 'granted' && allowRequestPermission && typeof handle.requestPermission === 'function') {
      perm = await handle.requestPermission({ mode: 'read' });
    }
  }
  if (perm !== 'granted') {
    return { files: [], permissionNeeded: true };
  }

  const seen = new Set(existingSignatures);
  const newFiles = [];
  let totalSupported = 0;

  async function walk(dirHandle, depth = 0) {
    if (depth > 2) return;
    for await (const entry of dirHandle.values()) {
      if (entry.kind === 'file') {
        if (!isSupportedBookFile(entry.name)) continue;
        totalSupported++;
        try {
          const file = await entry.getFile();
          const sig = fileSignature(file);
          if (!seen.has(sig)) {
            seen.add(sig);
            newFiles.push({ file, sig });
          }
        } catch {
          // lewati file yang terkunci OS
        }
      } else if (entry.kind === 'directory' && depth < 1) {
        await walk(entry, depth + 1);
      }
    }
  }

  await walk(handle, 0);
  return { files: newFiles, totalSupported, permissionNeeded: false };
}

export function filterNewFilesFromList(fileList, existingSignatures = []) {
  const seen = new Set(existingSignatures);
  const newFiles = [];
  let totalSupported = 0;
  for (const file of [...(fileList || [])]) {
    if (!isSupportedBookFile(file.name)) continue;
    totalSupported++;
    const sig = fileSignature(file);
    if (!seen.has(sig)) {
      seen.add(sig);
      newFiles.push({ file, sig });
    }
  }
  return { files: newFiles, totalSupported };
}
