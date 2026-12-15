(() => {
  'use strict';

  const LFB = window.LFB;
  const { DB_NAME, DB_STORE, DB_KEY_ROOT, DEFAULT_SERVER_URL } = LFB.config;
  const COMPANION_KEY = 'lfb_companion_config';

  function openHandleDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          db.createObjectStore(DB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveRootHandleToIDB(handle) {
    try {
      const db = await openHandleDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).put(handle, DB_KEY_ROOT);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {
      // Abaikan jika IndexedDB tidak tersedia
    }
  }

  async function loadRootHandleFromIDB() {
    try {
      const db = await openHandleDB();
      const handle = await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readonly');
        const req = tx.objectStore(DB_STORE).get(DB_KEY_ROOT);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return handle;
    } catch {
      return null;
    }
  }

  async function initSavedFolderHandle() {
    const stored = await loadRootHandleFromIDB();
    if (!stored) return;
    try {
      const perm = await stored.queryPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        LFB.state.rootDirHandle = stored;
        LFB.state.savedDirHandle = null;
        await LFB.sync.refreshKnownProjectPaths(stored);
        LFB.dom.showToast(`Terhubung otomatis ke folder: ${stored.name}`, 'ok');
        LFB.tools.syncCompanionCwdWithFolder(stored, { silent: true });
      } else {
        LFB.state.savedDirHandle = stored;
      }
      LFB.ui.dock.update();
    } catch {
      LFB.state.savedDirHandle = null;
    }
  }

  async function loadCompanionConfig() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        const res = await new Promise((resolve) => {
          chrome.storage.local.get([COMPANION_KEY], (items) => resolve(items || {}));
        });
        const saved = res[COMPANION_KEY];
        if (saved) {
          LFB.state.companion.url = saved.url || DEFAULT_SERVER_URL;
          LFB.state.companion.token = saved.token || '';
        }
      }
    } catch {
      // Abaikan jika storage gagal
    }
    return LFB.state.companion;
  }

  async function saveCompanionConfig(url, token) {
    const cleanUrl = String(url || DEFAULT_SERVER_URL).trim().replace(/\/+$/, '');
    const cleanToken = String(token || '').trim();
    LFB.state.companion.url = cleanUrl;
    LFB.state.companion.token = cleanToken;

    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        await new Promise((resolve) => {
          chrome.storage.local.set(
            { [COMPANION_KEY]: { url: cleanUrl, token: cleanToken } },
            resolve
          );
        });
      }
    } catch {
      // Abaikan jika storage gagal
    }
  }

  LFB.storage = {
    saveRootHandleToIDB,
    loadRootHandleFromIDB,
    initSavedFolderHandle,
    loadCompanionConfig,
    saveCompanionConfig,
  };
})();