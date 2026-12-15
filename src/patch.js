(() => {
  'use strict';

  const LFB = window.LFB;

  const KNOWN_CODE_EXTENSIONS =
    '(?:tsx|ts|jsx|js|mjs|cjs|css|scss|less|html|htm|json|md|mdx|txt|py|java|kt|go|rs|php|rb|sql|yaml|yml|toml|xml|svg|sh|bat|ps1|env\\.example|gitignore|prisma|graphql|vue|svelte|astro)';

  function isPatchCodeBlock(text) {
    if (!text) return false;
    if (text.includes('<baris_awal>') || text.includes('<awal>-<akhir>')) return false;
    const head = text.slice(0, 600);
    return /(?:^|\n)\s*FILE\s*:/i.test(head) && /(?:^|\n)\s*LINES\s*:/i.test(head);
  }

  function extractFullFileDirective(text) {
    const firstLine = (text.split(/\r?\n/)[0] || '').trim();
    const match = firstLine.match(
      /^(?:\/\/|#|\/\*|<!--)\s*FILE\s*:\s*([^\s*<>`"']+?)\s*(?:\*\/|-->)?$/i
    );
    return match ? match[1].trim() : '';
  }

  function extractSimpleCommentPath(text) {
    const firstLine = (text.split(/\r?\n/)[0] || '').trim();
    const match = firstLine.match(
      new RegExp(
        `^(?:\\/\\/|#|\\/\\*|<!--)\\s*([a-zA-Z0-9_.\\-@\\/]+\\.${KNOWN_CODE_EXTENSIONS})\\s*(?:\\*\\/|-->)?$`,
        'i'
      )
    );
    if (!match) return '';
    const candidate = match[1].trim();
    if (/^https?:/i.test(candidate) || candidate.startsWith('www.')) return '';
    return candidate;
  }

  function extractFilePathFromHeadingText(text) {
    if (!text) return '';
    const trimmed = text.trim();
    if (!trimmed || trimmed.length > 180) return '';

    // Prioritas 1: path dengan subfolder (contoh: src/ui/sync-modal.js)
    const nestedRegex = new RegExp(
      `(?:^|[\\s\`"'(\\[])([a-zA-Z0-9_.\\-@]+(?:\\/[a-zA-Z0-9_.\\-@]+)+\\.${KNOWN_CODE_EXTENSIONS})(?=$|[\\s\`"')\\]:,])`,
      'i'
    );
    const nestedMatch = trimmed.match(nestedRegex);
    if (nestedMatch) {
      const candidate = nestedMatch[1].trim();
      if (!/^https?:/i.test(candidate) && !candidate.includes('://')) {
        try {
          return LFB.fs.normalizeAndValidatePath(candidate);
        } catch {
          return '';
        }
      }
    }

    // Prioritas 2: nama file root (contoh: manifest.json, .lfb-rules.md, page.tsx)
    const rootRegex = new RegExp(
      `(?:^|[\\s\`"'(\\[])((?:\\.?[a-zA-Z0-9_-]+(?:\\.[a-zA-Z0-9_-]+)*)\\.${KNOWN_CODE_EXTENSIONS}|\\.lfb-rules\\.md|\\.gitignore|Dockerfile|Makefile)(?=$|[\\s\`"')\\]:,])`,
      'i'
    );
    const rootMatch = trimmed.match(rootRegex);
    if (rootMatch) {
      const candidate = rootMatch[1].trim();
      if (!/^https?:/i.test(candidate) && !candidate.startsWith('www.')) {
        try {
          return LFB.fs.normalizeAndValidatePath(candidate);
        } catch {
          return '';
        }
      }
    }

    return '';
  }

  function findHeadingPathAboveCodeBlock(pre) {
    if (!pre) return '';

    // Cari pembungkus terluar blok kode agar dapat mengecek elemen judul tepat di atasnya
    let anchor =
      pre.closest('code-block, .code-block, .formatted-code-block-internal-container') || pre;

    let climb = 0;
    while (
      anchor &&
      anchor.parentElement &&
      !anchor.previousElementSibling &&
      climb < 4 &&
      !['MODEL-RESPONSE', 'MESSAGE-CONTENT', 'MAIN', 'BODY'].includes(
        anchor.parentElement.tagName
      )
    ) {
      anchor = anchor.parentElement;
      climb++;
    }

    let sib = anchor ? anchor.previousElementSibling : null;
    let steps = 0;

    while (sib && steps < 3) {
      if (!sib.classList || !sib.classList.contains('lfb-code-bar')) {
        const tag = sib.tagName || '';
        const isHeadingOrShort =
          /^H[1-6]$/.test(tag) ||
          tag === 'P' ||
          tag === 'DIV' ||
          tag === 'STRONG' ||
          tag === 'LI';

        if (isHeadingOrShort) {
          // Cek elemen <code> inline dulu (misal: #### `src/main.js`)
          const inlineCodes = sib.querySelectorAll ? sib.querySelectorAll('code') : [];
          for (const ic of inlineCodes) {
            const p = extractFilePathFromHeadingText(ic.textContent || '');
            if (p) return p;
          }

          const rawSibText = (sib.textContent || '').trim();
          if (/^H[1-6]$/.test(tag) || rawSibText.length <= 120) {
            const p = extractFilePathFromHeadingText(rawSibText);
            if (p) return p;
          }
        }
        steps++;
      }
      sib = sib.previousElementSibling;
    }

    return '';
  }

  function detectFilePathForBlock(pre, rawText) {
    // Tahap 1A: komentar eksplisit `// FILE: path/file.ext` di baris pertama
    const directive = extractFullFileDirective(rawText || '');
    if (directive) {
      try {
        return {
          filePath: LFB.fs.normalizeAndValidatePath(directive),
          hasDirective: true,
          source: 'directive',
        };
      } catch {
        // Lanjut ke fallback
      }
    }

    // Tahap 1B: komentar path sederhana di baris pertama (misal `// src/main.js`)
    const simpleComment = extractSimpleCommentPath(rawText || '');
    if (simpleComment) {
      try {
        return {
          filePath: LFB.fs.normalizeAndValidatePath(simpleComment),
          hasDirective: true,
          source: 'comment',
        };
      } catch {
        // Lanjut ke fallback
      }
    }

    // Tahap 2: deteksi otomatis dari judul / teks tepat di atas blok kode pada DOM Gemini
    const headingPath = findHeadingPathAboveCodeBlock(pre);
    if (headingPath) {
      return {
        filePath: headingPath,
        hasDirective: false,
        source: 'heading',
      };
    }

    return { filePath: '', hasDirective: false, source: 'none' };
  }

  function parseSinglePatch(rawSegment) {
    const cleaned = rawSegment.replace(/^\r?\n+/, '').replace(/\r?\n$/, '');
    const sepMatch = cleaned.match(/\r?\n---\r?\n/);

    let headerPart = cleaned;
    let newCode = '';
    let hasCodeSeparator = false;

    if (sepMatch) {
      headerPart = cleaned.slice(0, sepMatch.index);
      newCode = cleaned.slice(sepMatch.index + sepMatch[0].length);
      hasCodeSeparator = true;
    } else if (/\r?\n---$/.test(cleaned)) {
      headerPart = cleaned.replace(/\r?\n---$/, '');
      newCode = '';
      hasCodeSeparator = true;
    }

    const headers = {};
    for (const line of headerPart.split(/\r?\n/)) {
      const colonIdx = line.indexOf(':');
      if (colonIdx !== -1) {
        const key = line.slice(0, colonIdx).trim().toUpperCase();
        const val = line.slice(colonIdx + 1).trim();
        headers[key] = val;
      }
    }

    if (!headers.FILE || !headers.LINES) {
      throw new Error('Header patch tidak lengkap. Wajib ada FILE dan LINES.');
    }

    const action = (headers.ACTION || 'REPLACE').toUpperCase();
    if (!['REPLACE', 'INSERT_AFTER', 'DELETE'].includes(action)) {
      throw new Error(`ACTION tidak dikenal: "${action}"`);
    }

    const [startStr, endStr] = headers.LINES.split('-').map((s) => s.trim());
    const startLine = parseInt(startStr, 10);
    const endLine = endStr ? parseInt(endStr, 10) : startLine;

    if (Number.isNaN(startLine) || Number.isNaN(endLine)) {
      throw new Error(`Format LINES tidak valid: "${headers.LINES}"`);
    }
    if (action !== 'INSERT_AFTER' && startLine < 1) {
      throw new Error(`Baris awal harus minimal 1 untuk ACTION ${action}.`);
    }
    if (endLine < startLine) {
      throw new Error(`Rentang LINES terbalik: ${startLine}-${endLine}.`);
    }

    return {
      filePath: LFB.fs.normalizeAndValidatePath(headers.FILE),
      action,
      startLine,
      endLine,
      anchor: headers.ANCHOR || '',
      newCode,
      hasCodeSeparator,
    };
  }

  function parsePatchBlocks(rawText) {
    const segments = rawText
      .split(/\r?\n===NEXT_PATCH===\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (segments.length === 0) throw new Error('Blok patch kosong.');
    return segments.map(parseSinglePatch);
  }

  function resolveStartIndex(lines, expectedIdx, anchor, tolerance = 3) {
    if (!anchor) return { index: expectedIdx, shifted: false };
    const target = anchor.trim();
    if (!target) return { index: expectedIdx, shifted: false };

    if (lines[expectedIdx] && lines[expectedIdx].includes(target)) {
      return { index: expectedIdx, shifted: false };
    }

    const matches = [];
    const min = Math.max(0, expectedIdx - tolerance);
    const max = Math.min(lines.length - 1, expectedIdx + tolerance);

    for (let i = min; i <= max; i++) {
      if (lines[i].includes(target)) matches.push(i);
    }

    if (matches.length === 1) {
      return { index: matches[0], shifted: true };
    }

    throw new Error(
      `Anchor "${target}" tidak ditemukan secara unik di sekitar baris ${expectedIdx + 1} (±${tolerance} baris).`
    );
  }

  async function preparePatchPlan(rootDir, patches) {
    const grouped = new Map();
    for (const p of patches) {
      if (!grouped.has(p.filePath)) grouped.set(p.filePath, []);
      grouped.get(p.filePath).push(p);
    }

    const filePlans = [];

    for (const [filePath, filePatches] of grouped.entries()) {
      const fileHandle = await LFB.fs.getFileHandleByPath(rootDir, filePath, { create: false });
      const file = await fileHandle.getFile();
      const previousContent = await file.text();
      const eol = previousContent.includes('\r\n') ? '\r\n' : '\n';
      const lines = previousContent.split(/\r?\n/);

      const sorted = [...filePatches].sort((a, b) => b.startLine - a.startLine);

      for (let i = 1; i < sorted.length; i++) {
        const lower = sorted[i - 1];
        const upper = sorted[i];
        if (upper.endLine >= lower.startLine) {
          throw new Error(
            `Overlap baris pada ${filePath}: ${upper.startLine}-${upper.endLine} dan ${lower.startLine}-${lower.endLine}.`
          );
        }
      }

      const previewEntries = [];

      for (const patch of sorted) {
        if (patch.action === 'INSERT_AFTER' && patch.startLine === 0) {
          const addedLines = patch.hasCodeSeparator ? patch.newCode.split(/\r?\n/) : [];
          lines.splice(0, 0, ...addedLines);
          previewEntries.push({
            filePath,
            action: patch.action,
            startLine: 0,
            endLine: 0,
            shifted: false,
            removedLines: [],
            addedLines,
          });
          continue;
        }

        const baseStartIdx = patch.startLine - 1;
        if (baseStartIdx < 0 || patch.endLine > lines.length) {
          throw new Error(
            `Rentang baris ${patch.startLine}-${patch.endLine} di luar panjang file ${filePath} (${lines.length} baris).`
          );
        }

        const { index: actualStartIdx, shifted } = resolveStartIndex(
          lines,
          baseStartIdx,
          patch.anchor
        );
        const shift = actualStartIdx - baseStartIdx;
        const actualEndIdx = patch.endLine - 1 + shift;

        if (actualEndIdx >= lines.length) {
          throw new Error(
            `Setelah penyesuaian anchor, baris akhir (${actualEndIdx + 1}) melewati akhir file ${filePath}.`
          );
        }

        const addedLines =
          patch.action === 'DELETE'
            ? []
            : patch.hasCodeSeparator
              ? patch.newCode.split(/\r?\n/)
              : [];

        let removedLines = [];

        if (patch.action === 'DELETE') {
          const deleteCount = actualEndIdx - actualStartIdx + 1;
          removedLines = lines.slice(actualStartIdx, actualEndIdx + 1);
          lines.splice(actualStartIdx, deleteCount);
        } else if (patch.action === 'INSERT_AFTER') {
          lines.splice(actualStartIdx + 1, 0, ...addedLines);
        } else {
          const deleteCount = actualEndIdx - actualStartIdx + 1;
          removedLines = lines.slice(actualStartIdx, actualEndIdx + 1);
          lines.splice(actualStartIdx, deleteCount, ...addedLines);
        }

        previewEntries.push({
          filePath,
          action: patch.action,
          startLine: actualStartIdx + 1,
          endLine: actualEndIdx + 1,
          shifted,
          removedLines,
          addedLines,
        });
      }

      previewEntries.reverse();

      filePlans.push({
        type: 'patch',
        filePath,
        fileHandle,
        previousContent,
        updatedContent: lines.join(eol),
        previewEntries,
      });
    }

    return filePlans;
  }

  function pushUndoSnapshot(filePath, previousContent) {
    const history = LFB.state.undoHistory;
    if (!history.has(filePath)) history.set(filePath, []);
    const stack = history.get(filePath);
    stack.push(previousContent);
    if (stack.length > 10) stack.shift();
  }

  function recordCheckpoint(label, ops) {
    if (!ops || ops.length === 0) return;
    LFB.state.checkpoints.unshift({
      id: Date.now() + Math.random(),
      time: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      label,
      ops,
    });
    if (LFB.state.checkpoints.length > 12) LFB.state.checkpoints.pop();
  }

  async function restoreCheckpoint(checkpointId) {
    const st = LFB.state;
    const idx = st.checkpoints.findIndex((c) => c.id === checkpointId);
    if (idx === -1) return;
    const cp = st.checkpoints[idx];
    const rootDir = await LFB.fs.ensureDirectoryAccess();

    for (const op of cp.ops) {
      if (op.type === 'restore') {
        const handle = await LFB.fs.getFileHandleByPath(rootDir, op.filePath, { create: true });
        await LFB.fs.writeTextToHandle(handle, op.content);
        const f = await handle.getFile();
        st.knownProjectFiles.set(op.filePath, { handle, lastModified: f.lastModified });
        st.pendingDeletedPaths.delete(op.filePath);
        if (st.watchedFiles.has(op.filePath)) {
          const info = st.watchedFiles.get(op.filePath);
          info.handle = handle;
          info.lastModified = f.lastModified;
          info.dirty = op.content !== info.lastSentContent;
        }
      } else if (op.type === 'delete') {
        try {
          await LFB.fs.removeFileByPath(rootDir, op.filePath);
        } catch {
          // File mungkin sudah terhapus
        }
        st.watchedFiles.delete(op.filePath);
        st.knownProjectFiles.delete(op.filePath);
        st.pendingNewPaths.delete(op.filePath);
        st.pendingModifiedPaths.delete(op.filePath);
      }
    }

    st.checkpoints.splice(idx, 1);
    LFB.ui.dock.update();
    LFB.dom.showToast(`Checkpoint "${cp.label}" berhasil dipulihkan (${cp.ops.length} file).`, 'ok');
  }

  async function performUndo(filePaths) {
    const st = LFB.state;
    const rootDir = await LFB.fs.ensureDirectoryAccess();
    let restored = 0;

    for (const filePath of filePaths) {
      const stack = st.undoHistory.get(filePath);
      if (!stack || stack.length === 0) continue;
      const prev = stack.pop();
      const handle = await LFB.fs.getFileHandleByPath(rootDir, filePath, { create: true });
      await LFB.fs.writeTextToHandle(handle, prev);
      const restoredFile = await handle.getFile();
      st.knownProjectFiles.set(filePath, { handle, lastModified: restoredFile.lastModified });
      restored++;

      if (st.watchedFiles.has(filePath)) {
        const info = st.watchedFiles.get(filePath);
        info.lastModified = restoredFile.lastModified;
        info.dirty = prev !== info.lastSentContent;
      }
    }

    LFB.ui.dock.update();
    if (restored > 0) {
      LFB.dom.showToast(`Undo berhasil: ${restored} file dikembalikan.`, 'ok');
    } else {
      LFB.dom.showToast('Tidak ada riwayat Undo untuk file ini.', 'err');
    }
  }

  async function executePlansWithCheckpoint(rootDir, plans, checkpointLabel) {
    const st = LFB.state;
    const cpOps = [];
    const modifiedPaths = [];

    for (const plan of plans) {
      if (plan.type === 'full') {
        if (plan.isNew) {
          cpOps.push({ type: 'delete', filePath: plan.filePath });
        } else {
          pushUndoSnapshot(plan.filePath, plan.previousContent);
          cpOps.push({ type: 'restore', filePath: plan.filePath, content: plan.previousContent });
        }
        const handle = await LFB.fs.getFileHandleByPath(rootDir, plan.filePath, { create: true });
        await LFB.fs.writeTextToHandle(handle, plan.updatedContent);
        const f = await handle.getFile();
        LFB.sync.registerWatchedFile(plan.filePath, handle, plan.updatedContent, f.lastModified);
        modifiedPaths.push(plan.filePath);
      } else if (plan.type === 'patch') {
        pushUndoSnapshot(plan.filePath, plan.previousContent);
        cpOps.push({ type: 'restore', filePath: plan.filePath, content: plan.previousContent });
        await LFB.fs.writeTextToHandle(plan.fileHandle, plan.updatedContent);
        const f = await plan.fileHandle.getFile();
        LFB.sync.registerWatchedFile(plan.filePath, plan.fileHandle, plan.updatedContent, f.lastModified);
        modifiedPaths.push(plan.filePath);
      } else if (plan.type === 'delete_file') {
        cpOps.push({ type: 'restore', filePath: plan.filePath, content: plan.previousContent });
        await LFB.fs.removeFileByPath(rootDir, plan.filePath);
        st.watchedFiles.delete(plan.filePath);
        st.knownProjectFiles.delete(plan.filePath);
        st.pendingNewPaths.delete(plan.filePath);
        st.pendingModifiedPaths.delete(plan.filePath);
        st.pendingDeletedPaths.delete(plan.filePath);
        modifiedPaths.push(`DEL:${plan.filePath}`);
      } else if (plan.type === 'rename_file') {
        cpOps.push({ type: 'restore', filePath: plan.fromPath, content: plan.sourceContent });
        if (plan.destExisted) {
          cpOps.push({ type: 'restore', filePath: plan.toPath, content: plan.destContent });
        } else {
          cpOps.push({ type: 'delete', filePath: plan.toPath });
        }
        const newHandle = await LFB.fs.getFileHandleByPath(rootDir, plan.toPath, { create: true });
        await LFB.fs.writeTextToHandle(newHandle, plan.sourceContent);
        await LFB.fs.removeFileByPath(rootDir, plan.fromPath);
        const newFile = await newHandle.getFile();

        st.watchedFiles.delete(plan.fromPath);
        st.knownProjectFiles.delete(plan.fromPath);
        st.pendingModifiedPaths.delete(plan.fromPath);
        LFB.sync.registerWatchedFile(plan.toPath, newHandle, plan.sourceContent, newFile.lastModified);
        modifiedPaths.push(`${plan.fromPath}->${plan.toPath}`);
      }
    }

    recordCheckpoint(checkpointLabel, cpOps);
    LFB.ui.dock.update();
    return modifiedPaths;
  }

  LFB.patch = {
    isPatchCodeBlock,
    extractFullFileDirective,
    detectFilePathForBlock,
    parsePatchBlocks,
    preparePatchPlan,
    pushUndoSnapshot,
    recordCheckpoint,
    restoreCheckpoint,
    performUndo,
    executePlansWithCheckpoint,
  };
})();