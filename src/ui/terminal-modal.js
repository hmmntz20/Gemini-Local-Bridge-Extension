(() => {
  'use strict';

  const LFB = window.LFB;

  async function open() {
    const { el, showToast } = LFB.dom;
    const rootDir = LFB.state.rootDirHandle;
    const projectLabel = rootDir ? rootDir.name : 'Belum ada folder proyek';

    const closeModal = () => overlay.remove();

    const statusBadge = el('span', {
      className: 'lfb-badge lfb-badge-dirty',
      textContent: 'Mengecek server...',
    });
    const cwdLabel = el('span', { className: 'lfb-hint', textContent: '' });

    const tokenInput = el('input', {
      type: 'password',
      className: 'lfb-input',
      value: LFB.state.companion.token,
      placeholder: 'Tempel Token dari bridge-server.cjs',
      style: { flex: '1' },
    });

    const bgPanel = el('div', {
      className: 'lfb-diff-card',
      style: { display: 'none' },
    });

    const cmdInput = el('input', {
      type: 'text',
      className: 'lfb-input',
      placeholder: 'Jalankan perintah manual (contoh: npm run dev, npx tsc --noEmit, git status)',
      style: { flex: '1' },
    });

    const stopServiceBtn = el('button', {
      className: 'lfb-btn lfb-btn-danger',
      textContent: 'Stop Service',
      title: 'Hentikan service yang sedang berjalan di terminal',
      onClick: async () => {
        stopServiceBtn.disabled = true;
        try {
          const res = await LFB.tools.stopCompanionBg(null);
          showToast(`Berhasil menghentikan ${res.stopped || 0} service.`, 'ok');
          renderBgProcesses();
        } catch (err) {
          showToast(err.message, 'err');
          renderBgProcesses();
        }
      },
    });
    stopServiceBtn.disabled = true;

    const outputPreview = el('pre', {
      className: 'lfb-code-preview',
      textContent: 'Memuat status terminal...',
    });

    let latestOutputForChat = '';

    function renderBgProcesses() {
      const list = LFB.state.companion.bgProcesses || [];
      const hasRunning = LFB.state.companion.online && list.length > 0;

      stopServiceBtn.disabled = !hasRunning;
      stopServiceBtn.textContent = hasRunning
        ? `Stop Service (${list.length})`
        : 'Stop Service';

      bgPanel.replaceChildren();
      if (list.length === 0) {
        bgPanel.style.display = 'none';
        return;
      }

      bgPanel.style.display = 'block';
      const header = el('div', { className: 'lfb-diff-head' }, [
        el('span', { textContent: `Service Aktif (${list.length})` }),
      ]);

      const rows = list.map((p) =>
        el('div', { className: 'lfb-list-row' }, [
          el('span', {
            textContent: `[PID ${p.pid}] ${p.command}${p.startedAt ? ` (mulai ${p.startedAt})` : ''}`,
          }),
          el('button', {
            className: 'lfb-btn lfb-btn-sm lfb-btn-danger',
            textContent: 'Stop',
            onClick: async () => {
              try {
                await LFB.tools.stopCompanionBg(p.pid);
                showToast(`PID ${p.pid} (${p.command}) dihentikan.`, 'ok');
                renderBgProcesses();
              } catch (err) {
                showToast(err.message, 'err');
              }
            },
          }),
        ])
      );

      bgPanel.append(header, ...rows);
    }

    async function checkServer() {
      const res = await LFB.tools.pingCompanionServer();
      if (res.ok) {
        statusBadge.className = 'lfb-badge lfb-badge-clean';
        statusBadge.textContent = 'SERVER ONLINE';
        const currentPath = (res.data && res.data.cwd) || '';
        cwdLabel.textContent = currentPath ? `Direktori aktif: ${currentPath}` : '';
      } else {
        statusBadge.className = 'lfb-badge lfb-badge-tool-write';
        statusBadge.textContent = 'SERVER OFFLINE';
        cwdLabel.textContent = res.error || '';
      }
      renderBgProcesses();
    }

    async function loadLogFallback() {
      const activeDir = LFB.state.rootDirHandle;
      if (!activeDir) {
        latestOutputForChat = '';
        outputPreview.textContent =
          'Jalankan Companion Server di PowerShell:\n' +
          '  node "path/ke/companion/bridge-server.cjs"\n\n' +
          'Pilih folder proyek di dock agar direktori terminal tersinkron otomatis.';
        return;
      }
      const res = await LFB.fs.readTerminalLogTail(activeDir, 80);
      if (res.exists && res.text) {
        latestOutputForChat = `[LOG TERMINAL (${LFB.config.TERMINAL_LOG_FILENAME})]\n\`\`\`text\n${res.text}\n\`\`\``;
        outputPreview.textContent = res.text;
      } else {
        latestOutputForChat = '';
        outputPreview.textContent =
          'Siap menjalankan perintah terminal.\n' +
          'Service background seperti `npm run dev` otomatis berhenti saat Anda berganti folder proyek, atau klik tombol Stop Service di atas.';
      }
    }

    async function executeManualCmd() {
      const cmd = cmdInput.value.trim();
      if (!cmd) return;
      outputPreview.textContent = `$ ${cmd}\nMenjalankan...`;
      try {
        const isBg = LFB.tools.isLongRunningDevCommand(cmd);
        const result = await LFB.tools.runCompanionCommand(cmd, {
          timeoutMs: 25000,
          background: isBg,
        });
        const formatted = LFB.tools.formatCommandResultBlock(cmd, result);
        latestOutputForChat = formatted;
        outputPreview.textContent =
          `$ ${cmd} (${result.background ? `BG PID ${result.pid || '-'}` : `exit ${result.exitCode}`}, ${result.durationMs}ms)\n\n` +
          [result.stdout, result.stderr].filter(Boolean).join('\n--- STDERR ---\n');
        renderBgProcesses();
      } catch (err) {
        outputPreview.textContent = `Error: ${err.message}`;
        renderBgProcesses();
      }
    }

    cmdInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') executeManualCmd();
    });

    const saveServerBtn = el('button', {
      className: 'lfb-btn lfb-btn-primary',
      textContent: 'Simpan & Test',
      onClick: async () => {
        await LFB.storage.saveCompanionConfig(
          LFB.config.DEFAULT_SERVER_URL,
          tokenInput.value
        );
        await checkServer();
        if (LFB.state.companion.online) {
          if (LFB.state.rootDirHandle) {
            await LFB.tools.syncCompanionCwdWithFolder(LFB.state.rootDirHandle, { silent: true });
            await checkServer();
          }
          showToast('Terhubung ke Companion Server.', 'ok');
        } else {
          showToast('Token disimpan, tetapi server belum terjangkau.', 'warn');
        }
      },
    });

    const overlay = el('div', { className: 'lfb-overlay' }, [
      el('div', { className: 'lfb-modal' }, [
        el('div', { className: 'lfb-modal-header' }, [
          el('span', { textContent: `Terminal — ${projectLabel}` }),
          el('button', { className: 'lfb-btn', textContent: 'Tutup', onClick: closeModal }),
        ]),
        el('div', { className: 'lfb-modal-body' }, [
          el('div', { className: 'lfb-row-inline' }, [statusBadge, cwdLabel]),
          el('div', { className: 'lfb-row-inline' }, [tokenInput, saveServerBtn]),
          bgPanel,
          el('div', { className: 'lfb-row-inline' }, [
            cmdInput,
            el('button', {
              className: 'lfb-btn lfb-btn-primary',
              textContent: 'Jalankan',
              onClick: executeManualCmd,
            }),
            stopServiceBtn,
          ]),
          outputPreview,
        ]),
        el('div', { className: 'lfb-modal-footer' }, [
          el('button', {
            className: 'lfb-btn',
            textContent: 'Baca .lfb-terminal.log',
            onClick: loadLogFallback,
          }),
          el('button', {
            className: 'lfb-btn lfb-btn-success',
            textContent: 'Kirim Output ke Chat',
            onClick: async () => {
              if (!latestOutputForChat) {
                showToast('Belum ada output terminal untuk dikirim.', 'warn');
                return;
              }
              closeModal();
              await LFB.gemini.sendContextToGemini(latestOutputForChat, {
                autoSubmit: false,
                fileName: 'lfb-terminal-log.txt',
              });
            },
          }),
        ]),
      ]),
    ]);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal();
    });
    document.body.appendChild(overlay);

    await Promise.all([checkServer(), loadLogFallback()]);
    cmdInput.focus();
  }

  LFB.ui.terminalModal = { open };
})();