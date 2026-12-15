(() => {
  'use strict';

  const LFB = window.LFB;

  function sendBackgroundMessage(payload) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(payload, (response) => {
          if (chrome.runtime.lastError) {
            const msg = chrome.runtime.lastError.message || 'Gagal menghubungi background script.';
            reject(
              new Error(
                msg.includes('invalidated')
                  ? 'Ekstensi baru di-reload. Refresh tab Gemini sekali.'
                  : msg
              )
            );
            return;
          }
          resolve(response || { ok: false, error: 'Tidak ada respons dari background script.' });
        });
      } catch {
        reject(new Error('Ekstensi baru di-reload. Refresh tab Gemini sekali.'));
      }
    });
  }

  async function pingCompanionServer() {
    const { url, token } = LFB.state.companion;
    try {
      const res = await sendBackgroundMessage({
        type: 'LFB_PING_SERVER',
        url,
        token,
      });
      if (res.ok) {
        LFB.state.companion.online = true;
        LFB.state.companion.cwd = (res.data && res.data.cwd) || '';
        LFB.state.companion.bgProcesses = Array.isArray(res.data && res.data.bgProcesses)
          ? res.data.bgProcesses
          : [];
        LFB.ui.dock.update();
        return { ok: true, data: res.data };
      }
      LFB.state.companion.online = false;
      LFB.state.companion.bgProcesses = [];
      LFB.ui.dock.update();
      return { ok: false, error: res.error || 'Server offline.' };
    } catch (err) {
      LFB.state.companion.online = false;
      LFB.state.companion.bgProcesses = [];
      LFB.ui.dock.update();
      return { ok: false, error: err.message };
    }
  }

  async function stopCompanionBg(pid = null) {
    const { url, token } = LFB.state.companion;
    if (!token) {
      throw new Error('Token Companion Server belum diisi.');
    }
    const res = await sendBackgroundMessage({
      type: 'LFB_STOP_BG',
      url,
      token,
      pid,
    });
    if (!res.ok) {
      throw new Error(res.error || 'Gagal menghentikan proses terminal.');
    }
    LFB.state.companion.bgProcesses = Array.isArray(res.data && res.data.bgProcesses)
      ? res.data.bgProcesses
      : [];
    LFB.ui.dock.update();
    return res.data;
  }

  async function setCompanionCwd(newCwd) {
    const { url, token } = LFB.state.companion;
    if (!token) {
      throw new Error('Token Companion Server belum diisi.');
    }
    const res = await sendBackgroundMessage({
      type: 'LFB_SET_CWD',
      url,
      token,
      cwd: newCwd,
    });
    if (!res.ok) {
      throw new Error(res.error || 'Gagal mengganti folder server.');
    }
    LFB.state.companion.online = true;
    LFB.state.companion.cwd = (res.data && res.data.cwd) || newCwd;
    if (res.data && Array.isArray(res.data.bgProcesses)) {
      LFB.state.companion.bgProcesses = res.data.bgProcesses;
    }
    LFB.ui.dock.update();
    return res.data;
  }

  async function syncCompanionCwdWithFolder(dirHandle, { silent = false } = {}) {
    const { url, token } = LFB.state.companion;
    if (!dirHandle || !token) return { ok: false, skipped: true };

    const sampleEntries = [];
    try {
      for await (const [name] of dirHandle.entries()) {
        if (name === '.lfb-terminal.log') continue;
        sampleEntries.push(name);
        if (sampleEntries.length >= 12) break;
      }
    } catch {
      // Lanjut dengan nama folder saja
    }

    try {
      const res = await sendBackgroundMessage({
        type: 'LFB_RESOLVE_CWD',
        url,
        token,
        folderName: dirHandle.name,
        sampleEntries,
      });

      if (!res.ok) return { ok: false, error: res.error };

      LFB.state.companion.online = true;
      if (res.data && res.data.cwd) {
        LFB.state.companion.cwd = res.data.cwd;
      }
      if (res.data && Array.isArray(res.data.bgProcesses)) {
        LFB.state.companion.bgProcesses = res.data.bgProcesses;
      }
      LFB.ui.dock.update();

      if (res.data && res.data.found) {
        if (!silent) {
          LFB.dom.showToast(`Folder Server otomatis diarahkan ke: ${res.data.cwd}`, 'ok');
        }
        return { ok: true, found: true, cwd: res.data.cwd };
      }

      if (!silent) {
        LFB.dom.showToast(
          `Server aktif, tetapi path "${dirHandle.name}" belum ditemukan otomatis.`,
          'warn'
        );
      }
      return { ok: true, found: false, cwd: LFB.state.companion.cwd };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async function switchProjectOnCompanion(dirHandle) {
    if (!LFB.state.companion.token) return;

    try {
      const stopRes = await stopCompanionBg(null);
      if (stopRes && stopRes.stopped > 0) {
        LFB.dom.showToast(
          `Service terminal sebelumnya (${stopRes.stopped}) otomatis dihentikan karena ganti folder.`,
          'info'
        );
      }
    } catch {
      // Abaikan bila Companion Server sedang offline
    }

    await syncCompanionCwdWithFolder(dirHandle, { silent: false });
  }

  async function runCompanionCommand(command, optionsOrTimeout = 25000) {
    const { url, token } = LFB.state.companion;
    if (!token) {
      throw new Error('Token Companion Server belum diisi. Buka menu Terminal di dock.');
    }

    const opts =
      typeof optionsOrTimeout === 'object' && optionsOrTimeout !== null
        ? optionsOrTimeout
        : { timeoutMs: optionsOrTimeout, background: false };

    const res = await sendBackgroundMessage({
      type: 'LFB_RUN_CMD',
      url,
      token,
      command,
      timeoutMs: opts.timeoutMs || 25000,
      background: Boolean(opts.background),
    });
    if (!res.ok) {
      throw new Error(res.error || 'Gagal menjalankan perintah di Companion Server.');
    }

    if (res.data && Array.isArray(res.data.bgProcesses)) {
      LFB.state.companion.bgProcesses = res.data.bgProcesses;
      LFB.ui.dock.update();
    } else if (opts.background) {
      pingCompanionServer();
    }

    return res.data;
  }

  function isLongRunningDevCommand(cmd) {
    return /\b(npm\s+run\s+(dev|start|watch)|yarn\s+(dev|start)|pnpm\s+(dev|start)|next\s+dev|vite(\s|$)|nodemon)\b/i.test(
      String(cmd || '')
    );
  }

  function isSafeAutoCommand(cmd) {
    if (!cmd || typeof cmd !== 'string') return false;
    const trimmed = cmd.trim();
    if (/[;&|><`\n\r]|\$\(/.test(trimmed)) return false;
    return LFB.config.SAFE_AUTO_CMD_PATTERNS.some((re) => re.test(trimmed));
  }

  function formatCommandResultBlock(command, result) {
    const modeTag = result.background
      ? `BACKGROUND (PID: ${result.pid || '-'}, ${result.running ? 'RUNNING' : `EXITED ${result.exitCode}`})`
      : `EXIT_CODE: ${result.exitCode}${result.timedOut ? ' (TIMEOUT)' : ''}`;

    const lines = [
      `[TOOL RESULT: ${result.background ? 'RUN_BG' : 'RUN_CMD'}]`,
      `CMD: ${command}`,
      `STATUS: ${modeTag} (${result.durationMs}ms)`,
    ];
    if (result.stdout) {
      lines.push(`STDOUT:\n\`\`\`text\n${result.stdout}\n\`\`\``);
    }
    if (result.stderr) {
      lines.push(`STDERR:\n\`\`\`text\n${result.stderr}\n\`\`\``);
    }
    if (!result.stdout && !result.stderr) {
      lines.push('(Tidak ada output teks)');
    }
    return lines.join('\n');
  }

  function isToolCodeBlock(text) {
    if (!text) return false;
    if (text.includes('LIST_DIR | GREP | OUTLINE')) return false;
    const match = text.match(/(?:^|\n)\s*ACTION\s*:\s*([A-Z_]+)/i);
    if (!match) return false;
    const action = match[1].toUpperCase();
    return (
      LFB.config.READ_ONLY_TOOLS.has(action) ||
      LFB.config.WRITE_TOOLS.has(action) ||
      LFB.config.CMD_TOOLS.has(action)
    );
  }

  function parseToolBlocks(rawText) {
    const segments = rawText
      .split(/\r?\n===NEXT_TOOL===\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (segments.length === 0) throw new Error('Blok tool kosong.');

    return segments.map((seg) => {
      const headers = {};
      for (const line of seg.split(/\r?\n/)) {
        const colonIdx = line.indexOf(':');
        if (colonIdx !== -1) {
          const key = line.slice(0, colonIdx).trim().toUpperCase();
          const val = line.slice(colonIdx + 1).trim();
          headers[key] = val;
        }
      }
      const action = (headers.ACTION || '').toUpperCase();
      if (
        !LFB.config.READ_ONLY_TOOLS.has(action) &&
        !LFB.config.WRITE_TOOLS.has(action) &&
        !LFB.config.CMD_TOOLS.has(action)
      ) {
        throw new Error(`Tool ACTION tidak dikenal: "${action}"`);
      }
      return {
        action,
        file: headers.FILE || '',
        path: headers.PATH || '',
        lines: headers.LINES || '',
        query: headers.QUERY || '',
        cmd: headers.CMD || headers.COMMAND || '',
        timeout: parseInt(headers.TIMEOUT || '25000', 10) || 25000,
        from: headers.FROM || '',
        to: headers.TO || '',
      };
    });
  }

  async function prepareWriteToolPlans(rootDir, tools) {
    const plans = [];
    for (const t of tools) {
      if (t.action === 'DELETE_FILE') {
        const norm = LFB.fs.normalizeAndValidatePath(t.file);
        const existing = await LFB.fs.readFileIfExists(rootDir, norm);
        if (!existing.exists) throw new Error(`File tidak ditemukan: ${norm}`);
        plans.push({
          type: 'delete_file',
          filePath: norm,
          previousContent: existing.text,
        });
      } else if (t.action === 'RENAME_FILE') {
        const fromNorm = LFB.fs.normalizeAndValidatePath(t.from);
        const toNorm = LFB.fs.normalizeAndValidatePath(t.to);
        const src = await LFB.fs.readFileIfExists(rootDir, fromNorm);
        if (!src.exists) throw new Error(`File asal tidak ditemukan: ${fromNorm}`);
        const dst = await LFB.fs.readFileIfExists(rootDir, toNorm);
        plans.push({
          type: 'rename_file',
          fromPath: fromNorm,
          toPath: toNorm,
          sourceContent: src.text,
          destExisted: dst.exists,
          destContent: dst.text,
        });
      }
    }
    return plans;
  }

  async function executeSingleReadTool(rootDir, tool) {
    if (tool.action === 'LIST_DIR') {
      const targetDir = tool.path
        ? await LFB.fs.getDirectoryHandleByPath(rootDir, tool.path, { create: false })
        : rootDir;
      const prefix = tool.path ? LFB.fs.normalizeAndValidatePath(tool.path) : '';
      const files = await LFB.fs.scanProjectFiles(targetDir, prefix);
      files.sort((a, b) => a.path.localeCompare(b.path));
      const tree = LFB.fs.buildDirectoryTreeText(files.map((f) => f.path));
      return `[TOOL RESULT: LIST_DIR ${prefix || rootDir.name}] (${files.length} file)\n\`\`\`text\n${tree}\n\`\`\``;
    }

    if (tool.action === 'GREP') {
      const matches = await LFB.fs.grepProject(rootDir, tool.query, tool.path, 50);
      if (matches.length === 0) {
        return `[TOOL RESULT: GREP "${tool.query}"] Tidak ditemukan kecocokan.`;
      }
      const body = matches
        .map((m) => `${m.path}:${m.lineNumber} | ${m.lineText}`)
        .join('\n');
      return `[TOOL RESULT: GREP "${tool.query}"] (${matches.length} hasil)\n\`\`\`text\n${body}\n\`\`\``;
    }

    if (tool.action === 'OUTLINE') {
      const normalized = LFB.fs.normalizeAndValidatePath(tool.file);
      const handle = await LFB.fs.getFileHandleByPath(rootDir, normalized, { create: false });
      const file = await handle.getFile();
      const raw = await file.text();
      const totalLines = raw.split(/\r?\n/).length;
      const outline = LFB.fs.extractCodeOutline(raw);
      return `[TOOL RESULT: OUTLINE ${normalized}] (total ${totalLines} baris)\n\`\`\`text\n${outline}\n\`\`\``;
    }

    if (tool.action === 'READ_LINES' || tool.action === 'READ_FILE') {
      const normalized = LFB.fs.normalizeAndValidatePath(tool.file);
      const handle = await LFB.fs.getFileHandleByPath(rootDir, normalized, { create: false });
      let fromLine = null;
      let toLine = null;

      if (tool.action === 'READ_LINES' && tool.lines) {
        const [s, e] = tool.lines.split('-').map((x) => parseInt(x.trim(), 10));
        if (!Number.isNaN(s)) fromLine = Math.max(1, s);
        if (!Number.isNaN(e)) toLine = e;
        else if (fromLine) toLine = fromLine + 120;
      }

      const data = await LFB.fs.readFileFormatted(handle, {
        withLineNumbers: true,
        fromLine,
        toLine,
      });

      LFB.sync.registerWatchedFile(normalized, handle, data.rawContent, data.lastModified);
      return `[TOOL RESULT: ${tool.action} ${normalized}] (baris ${data.start}-${data.end} dari ${data.totalLines})\n\`\`\`\n${data.body}\n\`\`\``;
    }

    if (tool.action === 'READ_TERMINAL') {
      const count = parseInt(tool.lines, 10) || 60;
      const log = await LFB.fs.readTerminalLogTail(rootDir, Math.min(200, Math.max(10, count)));
      if (!log.exists) {
        return `[TOOL RESULT: READ_TERMINAL] File ${LFB.config.TERMINAL_LOG_FILENAME} belum ditemukan di root proyek.`;
      }
      return `[TOOL RESULT: READ_TERMINAL] (${Math.min(count, log.totalLines)} baris terakhir)\n\`\`\`text\n${log.text}\n\`\`\``;
    }

    throw new Error(`Tool "${tool.action}" bukan operasi baca.`);
  }

  function openCmdConfirmModal(pre, tools, toolbarState) {
    const { el, showToast } = LFB.dom;
    const closeModal = () => overlay.remove();
    const cmdTools = tools.filter((t) => LFB.config.CMD_TOOLS.has(t.action));

    const cmdInputs = cmdTools.map((t) =>
      el('input', {
        type: 'text',
        className: 'lfb-input',
        value: t.cmd,
      })
    );

    const bgCb = el('input', { type: 'checkbox' });
    bgCb.checked = cmdTools.some(
      (t) => t.action === 'RUN_BG' || isLongRunningDevCommand(t.cmd)
    );

    const projectName = LFB.state.rootDirHandle ? LFB.state.rootDirHandle.name : '';
    const serverInfoEl = el('div', { className: 'lfb-hint' });
    const mismatchBanner = el('div', {
      className: 'lfb-toast lfb-toast-warn',
      style: { display: 'none', fontSize: '12px', padding: '8px 10px' },
    });

    function refreshServerHeader() {
      const cwd = LFB.state.companion.cwd || '';
      serverInfoEl.textContent = `Folder target server: ${cwd || '(belum terhubung)'}`;
      const serverLeaf = cwd.replace(/\\/g, '/').split('/').filter(Boolean).pop() || '';
      if (projectName && serverLeaf && serverLeaf.toLowerCase() !== projectName.toLowerCase()) {
        mismatchBanner.style.display = 'block';
        mismatchBanner.textContent = `Perhatian: Folder Server (${serverLeaf}) berbeda dari proyek yang terbuka (${projectName}). Pilih ulang folder di dock agar tersinkron.`;
      } else {
        mismatchBanner.style.display = 'none';
      }
    }

    refreshServerHeader();

    const statusBadge = el('span', { className: 'lfb-badge lfb-badge-dirty' });
    const statusInfo = el('span', { className: 'lfb-hint' });
    const outputPreview = el('pre', { className: 'lfb-code-preview' });
    const outputSection = el(
      'div',
      { style: { display: 'none', flexDirection: 'column', gap: '8px' } },
      [
        el('div', { className: 'lfb-row-inline' }, [statusBadge, statusInfo]),
        outputPreview,
      ]
    );

    let latestReplyText = '';
    let activeBgPid = null;

    const stopBgBtn = el('button', {
      className: 'lfb-btn lfb-btn-danger',
      textContent: 'Stop Service',
      style: { display: 'none' },
      onClick: async () => {
        try {
          await stopCompanionBg(activeBgPid);
          activeBgPid = null;
          stopBgBtn.style.display = 'none';
          statusBadge.className = 'lfb-badge lfb-badge-dirty';
          statusBadge.textContent = 'DIHENTIKAN';
          statusInfo.textContent = 'Proses background telah dihentikan.';
          showToast('Proses background berhasil dihentikan.', 'ok');
        } catch (err) {
          showToast(err.message, 'err');
        }
      },
    });

    const sendAiBtn = el('button', {
      className: 'lfb-btn lfb-btn-success',
      textContent: 'Kirim ke AI',
      style: { display: 'none' },
      onClick: async () => {
        if (!latestReplyText) return;
        LFB.state.executedToolBlocks.add(pre);
        LFB.ui.codebar.markBlockApplied(pre, toolbarState, 'Dikirim ke AI');
        closeModal();
        await LFB.gemini.sendContextToGemini(latestReplyText, {
          autoSubmit: true,
          fileName: 'lfb-terminal-result.txt',
          promptNote:
            'Baca lampiran lfb-terminal-result.txt dan lanjutkan (berikan hanya kode sesuai aturan).',
        });
        showToast('Output terminal dilampirkan ke AI.', 'ok');
      },
    });

    const runBtn = el('button', {
      className: 'lfb-btn lfb-btn-primary',
      textContent: 'Jalankan',
      onClick: async () => {
        runBtn.disabled = true;
        runBtn.textContent = 'Menjalankan...';
        sendAiBtn.style.display = 'none';
        stopBgBtn.style.display = 'none';
        outputSection.style.display = 'flex';
        statusBadge.className = 'lfb-badge lfb-badge-dirty';
        statusBadge.textContent = 'MENJALANKAN...';
        statusInfo.textContent = '';
        outputPreview.textContent = 'Menunggu output dari Companion Server...';

        try {
          const outputs = [];
          const previewBlocks = [];
          let hasError = false;
          let totalDuration = 0;
          activeBgPid = null;

          for (let i = 0; i < cmdTools.length; i++) {
            const cmdStr = cmdInputs[i].value.trim();
            if (!cmdStr) continue;

            const res = await runCompanionCommand(cmdStr, {
              timeoutMs: cmdTools[i].timeout,
              background: bgCb.checked,
            });

            totalDuration += res.durationMs || 0;
            if (res.background && res.running && res.pid) {
              activeBgPid = res.pid;
            }

            const failed =
              !res.ok ||
              res.timedOut ||
              (res.background ? !res.running && res.exitCode !== 0 : res.exitCode !== 0);
            if (failed) hasError = true;

            outputs.push(formatCommandResultBlock(cmdStr, res));

            const headStatus = res.background
              ? res.running
                ? `BG RUNNING (PID ${res.pid || '-'})`
                : `BG EXITED (${res.exitCode})`
              : `exit ${res.exitCode}${res.timedOut ? ' TIMEOUT' : ''}`;

            const bodyText = [res.stdout, res.stderr ? `--- STDERR ---\n${res.stderr}` : '']
              .filter(Boolean)
              .join('\n\n');

            previewBlocks.push(
              `$ ${cmdStr}  [${headStatus}, ${res.durationMs}ms]\n${bodyText || '(Tidak ada output teks)'}`
            );
          }

          outputPreview.textContent = previewBlocks.join('\n\n====================\n\n');

          latestReplyText = [
            ...outputs,
            hasError
              ? 'Terjadi error saat menjalankan perintah di atas. Perbaiki masalahnya dengan blok `patch`, `// FILE:`, atau `tool` lanjutan tanpa penjelasan kecuali diminta.'
              : 'Lanjutkan berdasarkan output terminal di atas. Berikan hanya kode (patch / // FILE: / tool) tanpa penjelasan kecuali diminta.',
          ].join('\n\n');

          if (hasError) {
            statusBadge.className = 'lfb-badge lfb-badge-tool-write';
            statusBadge.textContent = 'ADA ERROR';
            statusInfo.textContent = `Selesai dalam ${totalDuration}ms — klik "Kirim Error ke AI" bila ingin AI memperbaikinya.`;
            sendAiBtn.className = 'lfb-btn lfb-btn-danger';
            sendAiBtn.textContent = 'Kirim Error ke AI';
          } else if (bgCb.checked) {
            statusBadge.className = 'lfb-badge lfb-badge-clean';
            statusBadge.textContent = 'BERJALAN DI BACKGROUND';
            statusInfo.textContent = `Service aktif (${totalDuration}ms) — Anda bisa menghentikannya kapan saja via Stop Service.`;
            sendAiBtn.className = 'lfb-btn lfb-btn-success';
            sendAiBtn.textContent = 'Kirim Output ke AI';
            if (activeBgPid) {
              stopBgBtn.textContent = `Stop Service (PID ${activeBgPid})`;
              stopBgBtn.style.display = 'inline-block';
            }
            LFB.state.executedToolBlocks.add(pre);
            LFB.ui.codebar.markBlockApplied(pre, toolbarState, 'BG Berjalan');
          } else {
            statusBadge.className = 'lfb-badge lfb-badge-clean';
            statusBadge.textContent = 'SUKSES (EXIT 0)';
            statusInfo.textContent = `Selesai dalam ${totalDuration}ms — kirim ke AI hanya jika diperlukan.`;
            sendAiBtn.className = 'lfb-btn lfb-btn-success';
            sendAiBtn.textContent = 'Kirim Output ke AI';
            LFB.state.executedToolBlocks.add(pre);
            LFB.ui.codebar.markBlockApplied(pre, toolbarState, 'Selesai');
          }

          sendAiBtn.style.display = 'inline-block';
          runBtn.disabled = false;
          runBtn.textContent = 'Jalankan Ulang';
        } catch (err) {
          statusBadge.className = 'lfb-badge lfb-badge-tool-write';
          statusBadge.textContent = 'GAGAL TERHUBUNG';
          statusInfo.textContent = '';
          outputPreview.textContent = err.message;
          runBtn.disabled = false;
          runBtn.textContent = 'Coba Lagi';
          showToast(err.message, 'err');
        }
      },
    });

    const overlay = el('div', { className: 'lfb-overlay' }, [
      el('div', { className: 'lfb-modal', style: { width: 'min(660px, 100%)' } }, [
        el('div', { className: 'lfb-modal-header' }, [
          el('span', { textContent: 'Konfirmasi Perintah Terminal' }),
          el('button', { className: 'lfb-btn', textContent: 'Tutup', onClick: closeModal }),
        ]),
        el('div', { className: 'lfb-modal-body' }, [
          serverInfoEl,
          mismatchBanner,
          ...cmdInputs,
          el('label', { className: 'lfb-checkbox-label' }, [
            bgCb,
            'Jalankan di Background (centang untuk dev server seperti `npm run dev` agar tidak timeout)',
          ]),
          outputSection,
        ]),
        el('div', { className: 'lfb-modal-footer' }, [
          el('button', { className: 'lfb-btn', textContent: 'Tutup', onClick: closeModal }),
          stopBgBtn,
          runBtn,
          sendAiBtn,
        ]),
      ]),
    ]);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal();
    });
    document.body.appendChild(overlay);
  }

  function openWriteToolConfirmModal(pre, rootDir, tools, toolbarState) {
    const { el, showToast } = LFB.dom;
    const closeModal = () => overlay.remove();

    const cards = tools.map((t) => {
      let desc = '';
      if (t.action === 'DELETE_FILE') desc = `HAPUS FILE: ${t.file}`;
      else if (t.action === 'RENAME_FILE') desc = `PINDAH / RENAME: ${t.from} -> ${t.to}`;
      else desc = `TOOL: ${t.action} ${t.file || t.query || t.path || ''}`;
      return el('div', { className: 'lfb-diff-card' }, [
        el('div', { className: 'lfb-diff-head lfb-diff-head-danger', textContent: desc }),
      ]);
    });

    const overlay = el('div', { className: 'lfb-overlay' }, [
      el('div', { className: 'lfb-modal', style: { width: 'min(580px, 100%)' } }, [
        el('div', { className: 'lfb-modal-header' }, [
          el('span', { textContent: 'Konfirmasi Operasi File (Checkpoint Otomatis)' }),
          el('button', { className: 'lfb-btn', textContent: 'Batal', onClick: closeModal }),
        ]),
        el('div', { className: 'lfb-modal-body' }, [
          el('div', {
            className: 'lfb-hint',
            textContent:
              'Operasi hapus/rename file akan menyimpan Checkpoint otomatis sehingga bisa dipulihkan kembali lewat menu Sync / Checkpoints.',
          }),
          ...cards,
        ]),
        el('div', { className: 'lfb-modal-footer' }, [
          el('button', { className: 'lfb-btn', textContent: 'Batal', onClick: closeModal }),
          el('button', {
            className: 'lfb-btn lfb-btn-danger',
            textContent: 'Eksekusi Operasi File',
            onClick: async () => {
              try {
                const plans = await prepareWriteToolPlans(rootDir, tools);
                const results = await LFB.patch.executePlansWithCheckpoint(
                  rootDir,
                  plans,
                  `File Ops (${plans.length})`
                );
                LFB.ui.codebar.markBlockApplied(pre, toolbarState, 'Dieksekusi');
                closeModal();
                showToast(`Selesai: ${results.join(' | ')}`, 'ok');
              } catch (err) {
                showToast(err.message, 'err');
              }
            },
          }),
        ]),
      ]),
    ]);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal();
    });
    document.body.appendChild(overlay);
  }

  async function runToolBlock(pre, codeEl, toolbarState, { isAuto = false } = {}) {
    const st = LFB.state;
    try {
      const tools = parseToolBlocks(codeEl.textContent || '');
      const hasWriteTools = tools.some((t) => LFB.config.WRITE_TOOLS.has(t.action));
      const hasCmdTools = tools.some((t) => LFB.config.CMD_TOOLS.has(t.action));

      if (hasWriteTools) {
        if (isAuto) return;
        const rootDir = await LFB.fs.ensureDirectoryAccess();
        openWriteToolConfirmModal(pre, rootDir, tools, toolbarState);
        return;
      }

      if (hasCmdTools && !isAuto) {
        openCmdConfirmModal(pre, tools, toolbarState);
        return;
      }

      const needsFs = tools.some((t) => LFB.config.READ_ONLY_TOOLS.has(t.action));
      const rootDir = needsFs ? await LFB.fs.ensureDirectoryAccess() : null;

      if (isAuto) {
        st.consecutiveAutoSteps++;
      }

      st.executedToolBlocks.add(pre);
      toolbarState.actionBtn.textContent = 'Menjalankan...';
      toolbarState.actionBtn.disabled = true;

      const outputs = [];
      for (const tool of tools) {
        try {
          if (tool.action === 'RUN_CMD' || tool.action === 'RUN_BG') {
            const res = await runCompanionCommand(tool.cmd, {
              timeoutMs: tool.timeout,
              background: tool.action === 'RUN_BG' || isLongRunningDevCommand(tool.cmd),
            });
            outputs.push(formatCommandResultBlock(tool.cmd, res));
          } else {
            outputs.push(await executeSingleReadTool(rootDir, tool));
          }
        } catch (toolErr) {
          outputs.push(`[TOOL ERROR: ${tool.action}] ${toolErr.message}`);
        }
      }

      const replyText = [
        `[HASIL TOOL LOKAL${isAuto ? ` — Auto Step ${st.consecutiveAutoSteps}/${LFB.config.MAX_AUTO_AGENT_STEPS}` : ''}]`,
        ...outputs,
        'Lanjutkan berdasarkan hasil di atas. Berikan hanya kode (patch / // FILE: / tool lanjutan) tanpa penjelasan kecuali diminta.',
      ].join('\n\n');

      toolbarState.actionBtn.disabled = false;

      if (isAuto) {
        LFB.ui.codebar.markBlockApplied(pre, toolbarState, 'Auto Selesai');
      } else {
        toolbarState.actionBtn.textContent = 'Selesai (Jalankan Lagi)';
      }

      await LFB.gemini.sendContextToGemini(replyText, {
        autoSubmit: true,
        fileName: 'lfb-tool-result.txt',
        promptNote:
          'Baca file lampiran lfb-tool-result.txt sebagai hasil tool lokal dan lanjutkan (output kode saja sesuai aturan).',
      });
      LFB.dom.showToast(
        `${isAuto ? 'Agent Auto-Run' : 'Tool'} selesai (${tools.map((t) => t.action).join(', ')}).`,
        'ok'
      );
    } catch (err) {
      toolbarState.actionBtn.disabled = false;
      toolbarState.actionBtn.textContent = 'Jalankan Tool & Balas AI';
      LFB.dom.showToast(err.message, 'err');
    }
  }

  function checkAutoAgentToolLoop() {
    const st = LFB.state;
    const isAutoReadActive = st.agentMode === 'semiauto' || st.agentMode === 'auto';
    if (!isAutoReadActive || !st.rootDirHandle || st.isProgrammaticSubmit) return;
    if (st.consecutiveAutoSteps >= LFB.config.MAX_AUTO_AGENT_STEPS) return;
    if (LFB.gemini.isGeminiGenerating()) return;

    const allPre = Array.from(document.querySelectorAll('pre')).filter(
      (p) => !LFB.gemini.isInsideUserQuery(p)
    );
    if (allPre.length === 0) return;

    const latestPre = allPre[allPre.length - 1];
    if (st.executedToolBlocks.has(latestPre) || st.appliedCodeBlocks.has(latestPre)) return;

    const codeEl = latestPre.querySelector('code');
    if (!codeEl) return;
    const text = codeEl.textContent || '';
    if (!isToolCodeBlock(text)) return;

    const now = Date.now();
    const stab = st.toolStabilityState.get(latestPre);
    if (!stab || stab.text !== text) {
      st.toolStabilityState.set(latestPre, { text, lastChangedAt: now });
      return;
    }

    if (now - stab.lastChangedAt < LFB.config.TOOL_STABLE_DELAY_MS) return;

    try {
      const parsed = parseToolBlocks(text);
      const canAutoRun = parsed.every((t) => {
        if (LFB.config.READ_ONLY_TOOLS.has(t.action)) return true;
        if (t.action === 'RUN_CMD' && st.companion.token && isSafeAutoCommand(t.cmd)) {
          return true;
        }
        return false;
      });
      if (!canAutoRun) return;

      const toolbarState = st.trackedBars.get(latestPre);
      if (toolbarState) {
        runToolBlock(latestPre, codeEl, toolbarState, { isAuto: true });
      }
    } catch {
      // Format masih streaming
    }
  }

  LFB.tools = {
    pingCompanionServer,
    stopCompanionBg,
    setCompanionCwd,
    syncCompanionCwdWithFolder,
    switchProjectOnCompanion,
    runCompanionCommand,
    isLongRunningDevCommand,
    formatCommandResultBlock,
    openCmdConfirmModal,
    isToolCodeBlock,
    parseToolBlocks,
    prepareWriteToolPlans,
    runToolBlock,
    checkAutoAgentToolLoop,
  };
})();