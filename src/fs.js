(() => {
  'use strict';

  const LFB = window.LFB;

  function isSensitiveEnvFile(fileName) {
    const lower = fileName.toLowerCase();
    if (lower === '.env.example' || lower === '.env.sample') return false;
    return (
      lower === '.env' ||
      lower.startsWith('.env.') ||
      lower.endsWith('.pem') ||
      lower.endsWith('.key')
    );
  }

  function normalizeAndValidatePath(rawPath, { allowTerminalLog = false } = {}) {
    if (!rawPath || typeof rawPath !== 'string') {
      throw new Error('Path file kosong.');
    }
    const cleaned = rawPath
      .trim()
      .replace(/^["'`]|["'`]$/g, '')
      .replace(/\\/g, '/')
      .replace(/^\.\//, '')
      .replace(/^\/+/, '');

    if (!cleaned || /^[a-zA-Z]:/.test(cleaned)) {
      throw new Error(`Path tidak valid: "${rawPath}"`);
    }

    const segments = cleaned.split('/').filter(Boolean);
    if (segments.length === 0) {
      throw new Error(`Path tidak valid: "${rawPath}"`);
    }

    for (const seg of segments) {
      if (seg === '..' || seg === '.') {
        throw new Error(`Path traversal diblokir: "${rawPath}"`);
      }
      if (seg === '.git') {
        throw new Error('Akses ke folder .git diblokir demi keamanan.');
      }
    }

    const fileName = segments[segments.length - 1];
    if (!allowTerminalLog && isSensitiveEnvFile(fileName)) {
      throw new Error(`Akses ke file sensitif "${fileName}" diblokir.`);
    }

    return segments.join('/');
  }

  async function connectNewFolder() {
    if (!window.showDirectoryPicker) {
      throw new Error('Browser tidak mendukung File System Access API.');
    }
    const picked = await window.showDirectoryPicker({ mode: 'readwrite' });
    const st = LFB.state;
    st.rootDirHandle = picked;
    st.savedDirHandle = null;
    st.watchedFiles.clear();
    st.knownProjectFiles.clear();
    st.pendingNewPaths.clear();
    st.pendingModifiedPaths.clear();
    st.pendingDeletedPaths.clear();
    st.undoHistory.clear();
    st.checkpoints.length = 0;

    await LFB.storage.saveRootHandleToIDB(picked);
    await LFB.sync.refreshKnownProjectPaths(picked);
    LFB.ui.dock.update();

    // Hentikan service terminal yang berjalan di proyek lama lalu arahkan ke folder baru
    LFB.tools.switchProjectOnCompanion(picked);
    return picked;
  }

  async function ensureDirectoryAccess() {
    if (!window.showDirectoryPicker) {
      throw new Error('Browser tidak mendukung File System Access API.');
    }

    const st = LFB.state;

    if (!st.rootDirHandle && st.savedDirHandle) {
      const perm = await st.savedDirHandle.requestPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        st.rootDirHandle = st.savedDirHandle;
        st.savedDirHandle = null;
        await LFB.sync.refreshKnownProjectPaths(st.rootDirHandle);
        LFB.ui.dock.update();
        LFB.tools.syncCompanionCwdWithFolder(st.rootDirHandle, { silent: true });
        return st.rootDirHandle;
      }
    }

    if (!st.rootDirHandle) {
      return connectNewFolder();
    }

    let perm = await st.rootDirHandle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') {
      perm = await st.rootDirHandle.requestPermission({ mode: 'readwrite' });
    }
    if (perm !== 'granted') {
      throw new Error('Izin baca/tulis folder ditolak.');
    }
    return st.rootDirHandle;
  }

  async function getDirectoryHandleByPath(rootDir, relativeDir, { create = false } = {}) {
    if (!relativeDir || relativeDir === '.' || relativeDir === '/') return rootDir;
    const normalized = normalizeAndValidatePath(relativeDir);
    let currentDir = rootDir;
    for (const folder of normalized.split('/')) {
      currentDir = await currentDir.getDirectoryHandle(folder, { create });
    }
    return currentDir;
  }

  async function getFileHandleByPath(
    rootDir,
    relativePath,
    { create = false, allowTerminalLog = false } = {}
  ) {
    const normalized = normalizeAndValidatePath(relativePath, { allowTerminalLog });
    const segments = normalized.split('/');
    const fileName = segments.pop();

    let currentDir = rootDir;
    for (const folder of segments) {
      currentDir = await currentDir.getDirectoryHandle(folder, { create });
    }
    return currentDir.getFileHandle(fileName, { create });
  }

  async function removeFileByPath(rootDir, relativePath) {
    const normalized = normalizeAndValidatePath(relativePath);
    const segments = normalized.split('/');
    const fileName = segments.pop();

    let currentDir = rootDir;
    for (const folder of segments) {
      currentDir = await currentDir.getDirectoryHandle(folder, { create: false });
    }
    await currentDir.removeEntry(fileName, { recursive: false });
  }

  async function readFileIfExists(rootDir, relativePath, options = {}) {
    try {
      const handle = await getFileHandleByPath(rootDir, relativePath, {
        create: false,
        ...options,
      });
      const file = await handle.getFile();
      return {
        exists: true,
        handle,
        text: await file.text(),
        lastModified: file.lastModified,
      };
    } catch {
      return { exists: false, handle: null, text: '', lastModified: 0 };
    }
  }

  async function writeTextToHandle(fileHandle, content) {
    const writable = await fileHandle.createWritable();
    await writable.write(content);
    await writable.close();
  }

  async function scanProjectFiles(dirHandle, prefix = '', result = []) {
    const { IGNORED_DIRS, IGNORED_FILES, BINARY_EXTENSIONS } = LFB.config;
    for await (const [name, handle] of dirHandle.entries()) {
      if (handle.kind === 'directory') {
        if (IGNORED_DIRS.has(name)) continue;
        await scanProjectFiles(handle, prefix ? `${prefix}/${name}` : name, result);
      } else if (handle.kind === 'file') {
        if (IGNORED_FILES.has(name) || isSensitiveEnvFile(name)) continue;
        const dotIdx = name.lastIndexOf('.');
        const ext = dotIdx !== -1 ? name.slice(dotIdx).toLowerCase() : '';
        if (BINARY_EXTENSIONS.has(ext)) continue;

        const fullPath = prefix ? `${prefix}/${name}` : name;
        result.push({ path: fullPath, handle });
      }
    }
    return result;
  }

  function buildDirectoryTreeText(filePaths) {
    const root = {};
    for (const p of filePaths) {
      let cur = root;
      for (const part of p.split('/')) {
        cur[part] = cur[part] || {};
        cur = cur[part];
      }
    }
    const lines = [];
    function render(node, indent = '') {
      const keys = Object.keys(node).sort((a, b) => {
        const aIsDir = Object.keys(node[a]).length > 0;
        const bIsDir = Object.keys(node[b]).length > 0;
        if (aIsDir !== bIsDir) return aIsDir ? -1 : 1;
        return a.localeCompare(b);
      });
      keys.forEach((key, idx) => {
        const isLast = idx === keys.length - 1;
        const branch = isLast ? '└── ' : '├── ';
        lines.push(`${indent}${branch}${key}`);
        if (Object.keys(node[key]).length > 0) {
          render(node[key], indent + (isLast ? '    ' : '│   '));
        }
      });
    }
    render(root);
    return lines.join('\n');
  }

  async function readFileFormatted(
    fileHandle,
    { withLineNumbers = true, fromLine = null, toLine = null } = {}
  ) {
    const file = await fileHandle.getFile();
    const rawContent = await file.text();
    const lines = rawContent.split(/\r?\n/);

    const start = fromLine && fromLine >= 1 ? Math.min(fromLine, lines.length) : 1;
    const end = toLine && toLine >= start ? Math.min(toLine, lines.length) : lines.length;

    const sliced = lines.slice(start - 1, end);
    const body = withLineNumbers
      ? sliced.map((line, i) => `${start + i} | ${line}`).join('\n')
      : sliced.join('\n');

    return {
      body,
      rawContent,
      lastModified: file.lastModified,
      totalLines: lines.length,
      start,
      end,
    };
  }

  function extractCodeOutline(rawContent) {
    const lines = rawContent.split(/\r?\n/);
    const patterns = [
      /^\s*export\s+(default\s+)?(async\s+)?(function|class|const|let|interface|type|enum)\b/,
      /^\s*(async\s+)?function\s+[a-zA-Z0-9_$]+\s*\(/,
      /^\s*(const|let)\s+[a-zA-Z0-9_$]+\s*=\s*(async\s*)?(\([^)]*\)|[a-zA-Z0-9_$]+)\s*=>/,
      /^\s*(const|let)\s+\[[^\]]+\]\s*=\s*use[A-Z]\w*\s*\(/,
      /^\s*(interface|type|class|enum)\s+[a-zA-Z0-9_$]+/,
      /^\s*use(Effect|Memo|Callback|LayoutEffect)\s*\(/,
      /^\s*return\s*\(\s*$/,
      /^\s*(def|async\s+def|class)\s+[a-zA-Z0-9_]+/,
      /^\s*(public|private|protected)\s+.*\(.*\)\s*\{?$/,
    ];

    const matched = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (patterns.some((re) => re.test(line))) {
        matched.push(`${i + 1} | ${line.trimEnd()}`);
      }
    }

    if (matched.length === 0) {
      const head = lines.slice(0, Math.min(40, lines.length));
      return head.map((l, i) => `${i + 1} | ${l}`).join('\n');
    }

    return matched.join('\n');
  }

  async function grepProject(rootDir, query, subPath = '', maxMatches = 60) {
    if (!query || !query.trim()) {
      throw new Error('Kata kunci pencarian (QUERY) kosong.');
    }
    const targetDir = subPath
      ? await getDirectoryHandleByPath(rootDir, subPath, { create: false })
      : rootDir;
    const prefix = subPath ? normalizeAndValidatePath(subPath) : '';
    const files = await scanProjectFiles(targetDir, prefix);
    const needle = query.trim().toLowerCase();
    const matches = [];

    for (const item of files) {
      if (matches.length >= maxMatches) break;
      try {
        const file = await item.handle.getFile();
        if (file.size > 1024 * 1024) continue;
        const text = await file.text();
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].toLowerCase().includes(needle)) {
            matches.push({
              path: item.path,
              handle: item.handle,
              lineNumber: i + 1,
              lineText: lines[i].trim().slice(0, 160),
            });
            if (matches.length >= maxMatches) break;
          }
        }
      } catch {
        // Lewati file gagal baca
      }
    }

    return matches;
  }

  async function readTerminalLogTail(rootDir, lineCount = 80) {
    const info = await readFileIfExists(rootDir, LFB.config.TERMINAL_LOG_FILENAME, {
      allowTerminalLog: true,
    });
    if (!info.exists) {
      return { exists: false, text: '', totalLines: 0 };
    }
    const clean = info.text.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '');
    const lines = clean.split(/\r?\n/);
    const slice = lines.slice(Math.max(0, lines.length - lineCount));
    return {
      exists: true,
      text: slice.join('\n').trim(),
      totalLines: lines.length,
    };
  }

  LFB.fs = {
    isSensitiveEnvFile,
    normalizeAndValidatePath,
    connectNewFolder,
    ensureDirectoryAccess,
    getDirectoryHandleByPath,
    getFileHandleByPath,
    removeFileByPath,
    readFileIfExists,
    writeTextToHandle,
    scanProjectFiles,
    buildDirectoryTreeText,
    readFileFormatted,
    extractCodeOutline,
    grepProject,
    readTerminalLogTail,
  };
})();