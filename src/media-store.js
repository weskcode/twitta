(() => {
  'use strict';

  const DB_NAME = 'twittaMediaV1';
  const STORE_NAME = 'backgrounds';
  const CUSTOM_KEY = 'custom-bg';
  const MAX_BYTES = 25 * 1024 * 1024; // 25 MB cap for local animated GIF/WebP/MP4/WebM

  const ALLOWED_IMAGE_TYPES = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/avif'
  ]);
  const ALLOWED_VIDEO_TYPES = new Set(['video/mp4', 'video/webm']);

  function classifyMediaFile(file) {
    if (!file || typeof file.type !== 'string') {
      return { ok: false, error: 'Unsupported file.' };
    }
    const mime = file.type.toLowerCase();
    if (file.size > MAX_BYTES) {
      return { ok: false, error: 'File must be 25 MB or smaller.' };
    }
    if (ALLOWED_VIDEO_TYPES.has(mime)) {
      return { ok: true, kind: 'video', mimeType: mime };
    }
    if (ALLOWED_IMAGE_TYPES.has(mime)) {
      return { ok: true, kind: 'image', mimeType: mime };
    }
    return {
      ok: false,
      error: 'Use PNG, JPG, GIF, WebP, MP4, or WebM.'
    };
  }

  function hasIndexedDB() {
    return typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function';
  }

  function openDB() {
    return new Promise((resolve, reject) => {
      if (!hasIndexedDB()) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Could not open media database.'));
    });
  }

  async function saveCustomMedia(file) {
    const check = classifyMediaFile(file);
    if (!check.ok) {
      throw new Error(check.error);
    }

    const record = {
      blob: file,
      kind: check.kind,
      mimeType: check.mimeType,
      name: String(file.name || 'Custom scene').slice(0, 120),
      updatedAt: Date.now()
    };

    const db = await openDB();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record, CUSTOM_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Could not save background media.'));
        tx.onabort = () => reject(tx.error || new Error('Background save aborted.'));
      });
    } finally {
      db.close();
    }

    return record;
  }

  async function loadCustomMedia() {
    if (!hasIndexedDB()) return null;
    try {
      const db = await openDB();
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).get(CUSTOM_KEY);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => reject(req.error);
        });
      } finally {
        db.close();
      }
    } catch {
      return null;
    }
  }

  async function clearCustomMedia() {
    if (!hasIndexedDB()) return;
    try {
      const db = await openDB();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).delete(CUSTOM_KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  window.XWriterMediaStore = {
    MAX_BYTES,
    classifyMediaFile,
    saveCustomMedia,
    loadCustomMedia,
    clearCustomMedia
  };
})();
