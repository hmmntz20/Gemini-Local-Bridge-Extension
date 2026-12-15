(() => {
  'use strict';

  const LFB = window.LFB;

  async function open() {
    const { el, showToast } = LFB.dom;
    const st = LFB.state;

    await LFB.sync.pollProjectChanges();
    const closeModal = () => overlay.remove();

    const bodyContainer = el('div', { className: 'lfb-modal-body' });
    const footerContainer = el('div', { className: 'lfb-modal-footer' });
    const tabBtns = {};

    function setTab(name) {
      for (const [k, b] of Object.entries(tabBtns)) {
        b.className = k === name ? 'lfb-tab lfb-tab-active' : 'lfb-tab';
      }
      if (name === 'watch') renderWatchTab();
      else renderCheckpointTab();
    }

    function renderWatchTab() {
      bodyContainer.replaceChildren();
      footerContainer.replaceChildren();

      const toggleSyncCb = el('input', { type: 'checkbox' });
      toggleSyncCb.checked = st.autoSyncEnabled;
      toggleSyncCb.addEventListener('change', () => {
        st.autoSyncEnabled = toggleSyncCb.checked;
        LFB.ui.dock.update();
      });

      const listEl = el('div', { className: 'lfb-file-list' });

      function drawRows() {
        listEl.replaceChildren();

        for (const newPath of st.pendingNewPaths) {
          listEl.appendChild(
            el('div', { className: 'lfb-list-row' }, [
              el('div', { className: 'lfb-row-inline' }, [
                el('span', { className: 'lfb-badge lfb-badge-dirty', textContent: 'FILE BARU' }),
                el('span', { textContent: newPath }),
              ]),
            ])
          );
        }

        for (const modPath of st.pendingModifiedPaths) {
          listEl.appendChild(
            el('div', { className: 'lfb-list-row' }, [
              el('div', { className: 'lfb-row-inline' }, [
                el('span', { className: 'lfb-badge lfb-badge-dirty', textContent: 'DIUBAH LOKAL' }),
                el('span', { textContent: modPath }),
              ]),
            ])
          );
        }

        for (const delPath of st.pendingDeletedPaths) {
          listEl.appendChild(
            el('div', { className: 'lfb-list-row' }, [
              el('div', { className: 'lfb-row-inline' }, [
                el('span', {
                  className: 'lfb-badge lfb-badge-tool-write',
                  textContent: 'DIHAPUS LOKAL',
                }),
                el('span', { textContent: delPath }),
              ]),
            ])
          );
        }

        for (const [path, info] of st.watchedFiles.entries()) {
          listEl.appendChild(
            el('div', { className: 'lfb-list-row' }, [
              el('div', { className: 'lfb-row-inline' }, [
                el('span', {
                  className: info.dirty ? 'lfb-badge lfb-badge-dirty' : 'lfb-badge lfb-badge-clean',
                  textContent: info.dirty ? 'BERUBAH DI LOKAL' : 'SINKRON',
                }),
                el('span', { textContent: path }),
              ]),
              el('button', {
                className: 'lfb-btn lfb-btn-sm',
                textContent: 'Hapus',
                onClick: () => {
                  st.watchedFiles.delete(path);
                  LFB.ui.dock.update();
                  drawRows();
                },
              }),
            ])
          );
        }

        if (listEl.childElementCount === 0) {
          listEl.appendChild(
            el('div', {
              style: { padding: '14px', color: '#64748b', fontSize: '12px' },
              textContent:
                'Belum ada perubahan. Edit atau buat file mana pun di folder proyek untuk melihatnya muncul otomatis di sini.',
            })
          );
        }
      }

      drawRows();

      bodyContainer.append(
        el('label', { className: 'lfb-checkbox-label' }, [
          toggleSyncCb,
          'Aktifkan Just-in-Time Auto-Sync (melampirkan perubahan lokal otomatis sebagai file virtual saat mengirim prompt)',
        ]),
        listEl
      );

      footerContainer.append(
        el('button', {
          className: 'lfb-btn lfb-btn-danger',
          textContent: 'Kosongkan Watchlist',
          onClick: () => {
            st.watchedFiles.clear();
            LFB.ui.dock.update();
            drawRows();
          },
        }),
        el('button', {
          className: 'lfb-btn lfb-btn-primary',
          textContent: 'Force Re-Sync Semua',
          onClick: async () => {
            const payload = await LFB.sync.collectSyncPayload({ forceAll: true });
            if (!payload) {
              showToast('Watchlist kosong.', 'info');
              return;
            }
            closeModal();
            await LFB.gemini.sendContextToGemini(payload.text, {
              autoSubmit: false,
              fileName: 'lfb-resync-all.txt',
            });
          },
        }),
        el('button', {
          className: 'lfb-btn lfb-btn-success',
          textContent: 'Sync Perubahan ke Chat',
          onClick: async () => {
            const payload = await LFB.sync.collectSyncPayload({ forceAll: false });
            if (!payload) {
              showToast('Semua file sudah sinkron.', 'info');
              return;
            }
            closeModal();
            await LFB.gemini.sendContextToGemini(payload.text, {
              autoSubmit: false,
              fileName: 'lfb-autosync.txt',
            });
          },
        })
      );
    }

    function renderCheckpointTab() {
      bodyContainer.replaceChildren();
      footerContainer.replaceChildren();

      const listEl = el('div', { className: 'lfb-file-list' });

      function drawCheckpoints() {
        listEl.replaceChildren();
        if (st.checkpoints.length === 0) {
          listEl.appendChild(
            el('div', {
              style: { padding: '14px', color: '#64748b', fontSize: '12px' },
              textContent:
                'Belum ada Checkpoint. Setiap Apply Patch, Save File, Apply All, atau Rename/Delete otomatis membuat Checkpoint di sini.',
            })
          );
          return;
        }

        for (const cp of st.checkpoints) {
          const filesSummary = cp.ops.map((o) => o.filePath).join(', ');
          listEl.appendChild(
            el('div', { className: 'lfb-list-row' }, [
              el('div', { style: { overflow: 'hidden' } }, [
                el('div', {
                  style: { fontWeight: '600', color: '#f8fafc' },
                  textContent: `[${cp.time}] ${cp.label}`,
                }),
                el('div', {
                  style: {
                    color: '#94a3b8',
                    fontSize: '11px',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  },
                  textContent: filesSummary,
                }),
              ]),
              el('button', {
                className: 'lfb-btn lfb-btn-sm lfb-btn-warn',
                textContent: 'Restore',
                onClick: async () => {
                  try {
                    await LFB.patch.restoreCheckpoint(cp.id);
                    drawCheckpoints();
                  } catch (err) {
                    showToast(err.message, 'err');
                  }
                },
              }),
            ])
          );
        }
      }

      drawCheckpoints();

      bodyContainer.append(
        el('div', {
          className: 'lfb-hint',
          textContent:
            'Restore Checkpoint akan mengembalikan seluruh file yang berubah pada satu aksi (termasuk memulihkan file yang terhapus dan menghapus kembali file baru yang dibuat dalam batch tersebut).',
        }),
        listEl
      );
    }

    tabBtns.watch = el('button', {
      className: 'lfb-tab lfb-tab-active',
      textContent: `Watchlist (${st.watchedFiles.size})`,
      onClick: () => setTab('watch'),
    });
    tabBtns.cp = el('button', {
      className: 'lfb-tab',
      textContent: `Checkpoints (${st.checkpoints.length})`,
      onClick: () => setTab('cp'),
    });

    const overlay = el('div', { className: 'lfb-overlay' }, [
      el('div', { className: 'lfb-modal', style: { width: 'min(660px, 100%)' } }, [
        el('div', { className: 'lfb-modal-header' }, [
          el('span', { textContent: 'Auto-Sync & Turn Checkpoints' }),
          el('button', { className: 'lfb-btn', textContent: 'Tutup', onClick: closeModal }),
        ]),
        el('div', { className: 'lfb-tabs' }, [tabBtns.watch, tabBtns.cp]),
        bodyContainer,
        footerContainer,
      ]),
    ]);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal();
    });
    document.body.appendChild(overlay);
    setTab('watch');
  }

  LFB.ui.syncModal = { open };
})();