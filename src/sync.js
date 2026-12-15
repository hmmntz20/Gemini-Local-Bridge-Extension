(() => {
  'use strict';

  const LFB = window.LFB;

  function registerWatchedFile(filePath, handle, content, lastModified) {
    const st = LFB.state;
    st.watchedFiles.set(filePath, {
      handle,
      lastModified,
      lastSentContent: content,
      dirty: false,
    });
    st.knownProjectFiles.set(filePath, { handle, lastModified });
    st.pendingNewPaths.delete(filePath);
    st.pendingModifiedPaths.delete(filePath);
    st.pendingDeletedPaths.delete(filePath);
    LFB.ui.dock.update();
  }

  async function refreshKnownProjectPaths(rootDir) {
    if (!rootDir) return;
    const st = LFB.state;
    try {
      const files = await LFB.fs.scanProjectFiles(rootDir);
      st.knownProjectFiles.clear();
      st.pendingNewPaths.clear();
      st.pendingModifiedPaths.clear();
      st.pendingDeletedPaths.clear();

      for (const f of files) {
        try {
          const meta = await f.handle.getFile();
          st.knownProjectFiles.set(f.path, {
            handle: f.handle,
            lastModified: meta.lastModified,
          });
        } catch {
          // Lewati file tidak terbaca
        }
      }
    } catch {
      // Abaikan jika izin belum tersedia
    }
  }

  function getDirtyWatchedEntries() {
    const dirtyList = [];
    for (const [path, info] of LFB.state.watchedFiles.entries()) {
      if (info.dirty) dirtyList.push({ path, info });
    }
    return dirtyList;
  }

  function getPendingChangeCount() {
    const st = LFB.state;
    return (
      getDirtyWatchedEntries().length +
      st.pendingNewPaths.size +
      st.pendingModifiedPaths.size +
      st.pendingDeletedPaths.size
    );
  }

  async function pollProjectChanges() {
    const st = LFB.state;
    if (!st.rootDirHandle || st.isCheckingWatchlist) return;
    st.isCheckingWatchlist = true;
    let stateChanged = false;

    try {
      const perm = await st.rootDirHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') return;

      // 1. Cek file yang sudah ada di Watchlist
      for (const [path, info] of st.watchedFiles.entries()) {
        try {
          const file = await info.handle.getFile();
          if (file.lastModified !== info.lastModified) {
            const currentText = await file.text();
            info.lastModified = file.lastModified;
            st.knownProjectFiles.set(path, {
              handle: info.handle,
              lastModified: file.lastModified,
            });
            const isNowDirty = currentText !== info.lastSentContent;
            if (isNowDirty !== info.dirty) {
              info.dirty = isNowDirty;
              stateChanged = true;
            }
          }
        } catch {
          st.watchedFiles.delete(path);
          stateChanged = true;
        }
      }

      // 2. Pindai seluruh proyek: deteksi file baru, file lama yang diedit, & file terhapus
      const currentFiles = await LFB.fs.scanProjectFiles(st.rootDirHandle);
      const currentMap = new Map(currentFiles.map((f) => [f.path, f.handle]));

      const nextPendingNew = new Set();
      const nextPendingModified = new Set();

      for (const [path, handle] of currentMap.entries()) {
        const known = st.knownProjectFiles.get(path);
        if (!known) {
          try {
            const f = await handle.getFile();
            if (f.size > 0) nextPendingNew.add(path);
          } catch {
            // File terkunci sementara
          }
        } else if (!st.watchedFiles.has(path)) {
          try {
            const f = await handle.getFile();
            if (f.lastModified !== known.lastModified) {
              nextPendingModified.add(path);
            }
          } catch {
            // File terkunci sementara
          }
        }
      }

      const nextPendingDeleted = new Set();
      for (const oldPath of st.knownProjectFiles.keys()) {
        if (!currentMap.has(oldPath)) {
          nextPendingDeleted.add(oldPath);
        }
      }

      const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
      if (!sameSet(st.pendingNewPaths, nextPendingNew)) {
        st.pendingNewPaths = nextPendingNew;
        stateChanged = true;
      }
      if (!sameSet(st.pendingModifiedPaths, nextPendingModified)) {
        st.pendingModifiedPaths = nextPendingModified;
        stateChanged = true;
      }
      if (!sameSet(st.pendingDeletedPaths, nextPendingDeleted)) {
        st.pendingDeletedPaths = nextPendingDeleted;
        stateChanged = true;
      }
    } finally {
      st.isCheckingWatchlist = false;
      if (stateChanged) LFB.ui.dock.update();
    }
  }

  function buildAutoSyncChunk(filePath, oldText, newText) {
    const oldLines = oldText.split(/\r?\n/);
    const newLines = newText.split(/\r?\n/);

    if (oldLines.length !== newLines.length || newLines.length <= 80) {
      const numbered = newLines.map((l, i) => `${i + 1} | ${l}`).join('\n');
      return `FILE: ${filePath} (AUTO-SYNC FULL, ${newLines.length} baris)\n\`\`\`\n${numbered}\n\`\`\``;
    }

    const changedIndices = [];
    for (let i = 0; i < newLines.length; i++) {
      if (oldLines[i] !== newLines[i]) changedIndices.push(i);
    }

    if (changedIndices.length === 0 || changedIndices.length / newLines.length > 0.25) {
      const numbered = newLines.map((l, i) => `${i + 1} | ${l}`).join('\n');
      return `FILE: ${filePath} (AUTO-SYNC FULL, ${newLines.length} baris)\n\`\`\`\n${numbered}\n\`\`\``;
    }

    const hunks = [];
    const radius = 2;
    for (const idx of changedIndices) {
      const start = Math.max(0, idx - radius);
      const end = Math.min(newLines.length - 1, idx + radius);
      const last = hunks[hunks.length - 1];
      if (last && start <= last.end + 1) last.end = Math.max(last.end, end);
      else hunks.push({ start, end });
    }

    const changedSet = new Set(changedIndices);
    const diffLines = [];
    for (const hunk of hunks) {
      diffLines.push(`@@ baris ${hunk.start + 1}-${hunk.end + 1} @@`);
      for (let i = hunk.start; i <= hunk.end; i++) {
        if (changedSet.has(i)) {
          diffLines.push(`- ${i + 1} | ${oldLines[i]}`);
          diffLines.push(`+ ${i + 1} | ${newLines[i]}`);
        } else {
          diffLines.push(`  ${i + 1} | ${newLines[i]}`);
        }
      }
    }

    return `FILE: ${filePath} (AUTO-SYNC DIFF, total tetap ${newLines.length} baris)\n\`\`\`diff\n${diffLines.join('\n')}\n\`\`\``;
  }

  async function collectProjectDiffChunks(rootDir) {
    const st = LFB.state;
    const { AUTO_READ_MAX_FILES, AUTO_READ_MAX_LINES } = LFB.config;
    const currentFiles = await LFB.fs.scanProjectFiles(rootDir);
    const currentMap = new Map(currentFiles.map((f) => [f.path, f.handle]));

    const chunks = [];
    const processedPaths = new Set();
    const deletedPaths = [];
    const validNewEntries = [];
    const unwatchedModifiedEntries = [];

    // A. File yang dihapus secara lokal
    for (const oldPath of [...st.knownProjectFiles.keys()]) {
      if (!currentMap.has(oldPath)) {
        deletedPaths.push(oldPath);
        st.knownProjectFiles.delete(oldPath);
        st.watchedFiles.delete(oldPath);
        st.pendingDeletedPaths.delete(oldPath);
        st.pendingModifiedPaths.delete(oldPath);
      }
    }

    if (deletedPaths.length > 0) {
      chunks.push(`[FILE DIHAPUS LOKAL]\n${deletedPaths.map((p) => `- ${p}`).join('\n')}`);
    }

    // B. File baru & file lama (belum di Watchlist) yang baru diubah di lokal
    for (const [path, handle] of currentMap.entries()) {
      const known = st.knownProjectFiles.get(path);
      if (!known) {
        try {
          const file = await handle.getFile();
          const rawText = await file.text();
          if (!rawText.trim()) continue;
          validNewEntries.push({ path, handle, rawText, lastModified: file.lastModified });
        } catch {
          // File terkunci sementara
        }
      } else if (!st.watchedFiles.has(path)) {
        try {
          const file = await handle.getFile();
          if (file.lastModified !== known.lastModified || st.pendingModifiedPaths.has(path)) {
            const rawText = await file.text();
            unwatchedModifiedEntries.push({
              path,
              handle,
              rawText,
              lastModified: file.lastModified,
            });
          }
        } catch {
          // File terkunci sementara
        }
      }
    }

    // Format file baru
    if (validNewEntries.length > AUTO_READ_MAX_FILES) {
      for (const item of validNewEntries) {
        st.knownProjectFiles.set(item.path, {
          handle: item.handle,
          lastModified: item.lastModified,
        });
        st.pendingNewPaths.delete(item.path);
        processedPaths.add(item.path);
      }
      chunks.push(
        `[FILE BARU TERDETEKSI (${validNewEntries.length} file)]\n` +
          validNewEntries.map((f) => `- ${f.path}`).join('\n') +
          '\nGunakan tool READ_FILE atau OUTLINE jika perlu membaca isinya.'
      );
    } else if (validNewEntries.length > 0) {
      for (const item of validNewEntries) {
        registerWatchedFile(item.path, item.handle, item.rawText, item.lastModified);
        processedPaths.add(item.path);
        const lines = item.rawText.split(/\r?\n/);
        if (lines.length <= AUTO_READ_MAX_LINES) {
          const numbered = lines.map((l, i) => `${i + 1} | ${l}`).join('\n');
          chunks.push(
            `[FILE BARU TERDETEKSI: ${item.path}] (${lines.length} baris)\n\`\`\`\n${numbered}\n\`\`\``
          );
        } else {
          const outline = LFB.fs.extractCodeOutline(item.rawText);
          chunks.push(
            `[FILE BARU TERDETEKSI (OUTLINE): ${item.path}] (total ${lines.length} baris)\n\`\`\`text\n${outline}\n\`\`\``
          );
        }
      }
    }

    // Format file lama yang diedit secara lokal (sebelumnya belum di Watchlist)
    for (const item of unwatchedModifiedEntries) {
      registerWatchedFile(item.path, item.handle, item.rawText, item.lastModified);
      processedPaths.add(item.path);
      const lines = item.rawText.split(/\r?\n/);
      if (lines.length <= AUTO_READ_MAX_LINES) {
        const numbered = lines.map((l, i) => `${i + 1} | ${l}`).join('\n');
        chunks.push(
          `[FILE DIUBAH LOKAL: ${item.path}] (${lines.length} baris)\n\`\`\`\n${numbered}\n\`\`\``
        );
      } else {
        const outline = LFB.fs.extractCodeOutline(item.rawText);
        chunks.push(
          `[FILE DIUBAH LOKAL (OUTLINE): ${item.path}] (total ${lines.length} baris — gunakan READ_LINES bila butuh detail)\n\`\`\`text\n${outline}\n\`\`\``
        );
      }
    }

    return {
      chunks,
      processedPaths,
      newCount: validNewEntries.length,
      unwatchedModCount: unwatchedModifiedEntries.length,
      deletedCount: deletedPaths.length,
    };
  }

  async function collectSyncPayload({ forceAll = false } = {}) {
    const st = LFB.state;
    const rootDir = st.rootDirHandle;
    const chunks = [];
    const watchedModPaths = [];
    let newCount = 0;
    let unwatchedModCount = 0;
    let deletedCount = 0;
    let processed = new Set();

    if (rootDir && !forceAll) {
      const fsChanges = await collectProjectDiffChunks(rootDir);
      chunks.push(...fsChanges.chunks);
      processed = fsChanges.processedPaths;
      newCount = fsChanges.newCount;
      unwatchedModCount = fsChanges.unwatchedModCount;
      deletedCount = fsChanges.deletedCount;
    }

    for (const [path, info] of st.watchedFiles.entries()) {
      if (processed.has(path)) continue;
      try {
        const file = await info.handle.getFile();
        const currentText = await file.text();
        const actuallyChanged = currentText !== info.lastSentContent;

        if (!forceAll && !info.dirty && !actuallyChanged) continue;

        const chunk = forceAll
          ? (() => {
              const lines = currentText.split(/\r?\n/);
              const numbered = lines.map((l, i) => `${i + 1} | ${l}`).join('\n');
              return `FILE: ${path} (RE-SYNC FULL, ${lines.length} baris)\n\`\`\`\n${numbered}\n\`\`\``;
            })()
          : buildAutoSyncChunk(path, info.lastSentContent, currentText);

        chunks.push(chunk);
        watchedModPaths.push(path);

        info.lastModified = file.lastModified;
        info.lastSentContent = currentText;
        info.dirty = false;
        st.knownProjectFiles.set(path, {
          handle: info.handle,
          lastModified: file.lastModified,
        });
      } catch {
        st.watchedFiles.delete(path);
      }
    }

    LFB.ui.dock.update();
    if (chunks.length === 0) return null;

    const totalMod = watchedModPaths.length + unwatchedModCount;
    const summaryParts = [];
    if (newCount > 0) summaryParts.push(`${newCount} file baru`);
    if (totalMod > 0) summaryParts.push(`${totalMod} diubah`);
    if (deletedCount > 0) summaryParts.push(`${deletedCount} dihapus`);

    const header =
      '[AUTO-SYNC LOKAL] Pembaruan terbaru pada proyek lokal. Gunakan versi ini sebagai acuan:';
    return {
      text: `${header}\n\n${chunks.join('\n\n')}`,
      summary: summaryParts.join(', '),
    };
  }

  LFB.sync = {
    registerWatchedFile,
    refreshKnownProjectPaths,
    getDirtyWatchedEntries,
    getPendingChangeCount,
    pollProjectChanges,
    collectSyncPayload,
  };
})();