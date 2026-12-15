(() => {
  'use strict';

  const LFB = window.LFB;

  function buildFileTree(files) {
    const root = {
      name: '',
      path: '',
      type: 'dir',
      children: new Map(),
      filePaths: [],
    };

    for (const item of files) {
      const parts = item.path.split('/');
      let curr = root;
      let accPath = '';

      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        accPath = accPath ? `${accPath}/${part}` : part;
        const isFile = i === parts.length - 1;

        if (isFile) {
          curr.children.set(part, {
            name: part,
            path: item.path,
            type: 'file',
            item,
          });
        } else {
          if (!curr.children.has(part)) {
            curr.children.set(part, {
              name: part,
              path: accPath,
              type: 'dir',
              children: new Map(),
              filePaths: [],
            });
          }
          curr = curr.children.get(part);
        }
      }
    }

    function finalize(node) {
      if (node.type === 'file') return [node.path];
      const sortedEntries = Array.from(node.children.values()).sort((a, b) => {
        if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      node.sortedChildren = sortedEntries;
      const paths = [];
      for (const child of sortedEntries) {
        paths.push(...finalize(child));
      }
      node.filePaths = paths;
      return paths;
    }

    finalize(root);
    return root;
  }

  async function open() {
    const { el, showToast } = LFB.dom;

    let rootDir;
    try {
      rootDir = await LFB.fs.ensureDirectoryAccess();
    } catch (err) {
      showToast(err.message, 'err');
      return;
    }

    showToast('Memindai folder proyek...', 'info');
    let allFiles;
    try {
      allFiles = await LFB.fs.scanProjectFiles(rootDir);
      allFiles.sort((a, b) => a.path.localeCompare(b.path));
    } catch (err) {
      showToast(`Gagal memindai folder: ${err.message}`, 'err');
      return;
    }

    const closeModal = () => overlay.remove();
    const bodyContainer = el('div', { className: 'lfb-modal-body' });
    const footerContainer = el('div', { className: 'lfb-modal-footer' });
    const tabBtns = {};

    function setTab(tabName) {
      for (const [key, btn] of Object.entries(tabBtns)) {
        btn.className = key === tabName ? 'lfb-tab lfb-tab-active' : 'lfb-tab';
      }
      if (tabName === 'files') renderFilesTab();
      else renderGrepTab();
    }

    const selectedPaths = new Set();
    const collapsedDirs = new Set();

    function renderFilesTab() {
      bodyContainer.replaceChildren();
      footerContainer.replaceChildren();

      const searchInput = el('input', {
        type: 'text',
        className: 'lfb-input',
        placeholder: 'Cari file atau folder... (contoh: page.tsx, components/ui)',
      });

      const treeContainer = el('div', { className: 'lfb-file-list' });
      const countLabel = el('span', { style: { fontSize: '12px', color: '#94a3b8' } });

      let visibleFiles = allFiles;
      let currentTree = buildFileTree(allFiles);

      function updateCount() {
        const suffix =
          visibleFiles.length !== allFiles.length
            ? ` (menampilkan ${visibleFiles.length} hasil)`
            : '';
        countLabel.textContent = `${selectedPaths.size} dari ${allFiles.length} file dipilih${suffix}`;
      }

      function renderTreeNode(node, isSearching, isNested) {
        let contentNode;

        if (node.type === 'file') {
          const cb = el('input', { type: 'checkbox' });
          cb.checked = selectedPaths.has(node.path);
          cb.addEventListener('change', () => {
            if (cb.checked) selectedPaths.add(node.path);
            else selectedPaths.delete(node.path);
            renderTree();
            updateCount();
          });

          const children = [cb, el('span', { textContent: node.name })];
          if (LFB.state.watchedFiles.has(node.path)) {
            const dirty = LFB.state.watchedFiles.get(node.path).dirty;
            children.push(
              el('span', {
                className: dirty ? 'lfb-badge lfb-badge-dirty' : 'lfb-badge lfb-badge-clean',
                textContent: dirty ? 'berubah' : 'dipantau',
              })
            );
          } else if (LFB.state.pendingNewPaths.has(node.path)) {
            children.push(
              el('span', { className: 'lfb-badge lfb-badge-dirty', textContent: 'baru' })
            );
          } else if (LFB.state.pendingModifiedPaths.has(node.path)) {
            children.push(
              el('span', { className: 'lfb-badge lfb-badge-dirty', textContent: 'diubah' })
            );
          }

          contentNode = el('label', { className: 'lfb-file-row', title: node.path }, children);
        } else {
          const isCollapsed = !isSearching && collapsedDirs.has(node.path);
          const selectedInDir = node.filePaths.filter((p) => selectedPaths.has(p)).length;
          const allSelected = selectedInDir === node.filePaths.length && node.filePaths.length > 0;
          const someSelected = selectedInDir > 0 && selectedInDir < node.filePaths.length;

          const dirCb = el('input', { type: 'checkbox' });
          dirCb.checked = allSelected;
          dirCb.indeterminate = someSelected;
          dirCb.addEventListener('change', () => {
            if (dirCb.checked) {
              for (const p of node.filePaths) selectedPaths.add(p);
            } else {
              for (const p of node.filePaths) selectedPaths.delete(p);
            }
            renderTree();
            updateCount();
          });

          const toggleDir = () => {
            if (isSearching) return;
            if (collapsedDirs.has(node.path)) collapsedDirs.delete(node.path);
            else collapsedDirs.add(node.path);
            renderTree();
          };

          const toggleBtn = el('button', {
            type: 'button',
            className: 'lfb-tree-toggle',
            textContent: isCollapsed ? '▸' : '▾',
            title: isCollapsed ? 'Buka folder' : 'Tutup folder',
            onClick: toggleDir,
          });

          const dirLabel = el(
            'span',
            { className: 'lfb-tree-dir-name', onClick: toggleDir, title: node.path },
            [
              el('span', { textContent: `${node.name}/` }),
              el('span', {
                className: 'lfb-tree-dir-count',
                textContent: `(${node.filePaths.length})`,
              }),
            ]
          );

          const dirRow = el('div', { className: 'lfb-tree-dir-row' }, [
            toggleBtn,
            dirCb,
            dirLabel,
          ]);

          const wrapperChildren = [dirRow];
          if (!isCollapsed && node.sortedChildren && node.sortedChildren.length > 0) {
            const childrenBox = el(
              'div',
              { className: 'lfb-tree-children' },
              node.sortedChildren.map((child) => renderTreeNode(child, isSearching, true))
            );
            wrapperChildren.push(childrenBox);
          }

          contentNode = el('div', { className: 'lfb-tree-node' }, wrapperChildren);
        }

        return isNested ? el('div', { className: 'lfb-tree-branch' }, [contentNode]) : contentNode;
      }

      function renderTree() {
        const q = searchInput.value.trim().toLowerCase();
        const isSearching = Boolean(q);
        visibleFiles = isSearching
          ? allFiles.filter((f) => f.path.toLowerCase().includes(q))
          : allFiles;
        currentTree = buildFileTree(visibleFiles);

        treeContainer.replaceChildren();
        if (visibleFiles.length === 0) {
          treeContainer.appendChild(
            el('div', {
              style: { padding: '12px', color: '#64748b', fontSize: '12px' },
              textContent: isSearching
                ? `Tidak ada file yang cocok dengan "${searchInput.value.trim()}".`
                : 'Folder proyek kosong.',
            })
          );
          return;
        }

        for (const child of currentTree.sortedChildren) {
          treeContainer.appendChild(renderTreeNode(child, isSearching, false));
        }
      }

      searchInput.addEventListener('input', () => {
        renderTree();
        updateCount();
      });

      renderTree();
      updateCount();

      async function attachSelectedToChat() {
        if (selectedPaths.size === 0) {
          showToast('Pilih minimal satu file terlebih dahulu.', 'err');
          return;
        }

        const chunks = [];
        const pickedNames = [];
        for (const item of allFiles) {
          if (!selectedPaths.has(item.path)) continue;
          const data = await LFB.fs.readFileFormatted(item.handle, {
            withLineNumbers: true,
          });
          LFB.sync.registerWatchedFile(item.path, item.handle, data.rawContent, data.lastModified);
          chunks.push(`FILE: ${item.path} (${data.totalLines} baris)\n\`\`\`\n${data.body}\n\`\`\``);
          pickedNames.push(item.path.split('/').pop());
        }

        const fileName =
          pickedNames.length === 1
            ? `lfb-${pickedNames[0]}.txt`
            : `lfb-files-${pickedNames.length}.txt`;

        closeModal();
        await LFB.gemini.sendContextToGemini(chunks.join('\n\n'), {
          autoSubmit: false,
          fileName,
        });
      }

      bodyContainer.append(
        searchInput,
        el('div', { className: 'lfb-row-inline', style: { justifyContent: 'space-between' } }, [
          countLabel,
          el('div', { className: 'lfb-row-inline' }, [
            el('button', {
              className: 'lfb-btn lfb-btn-sm lfb-btn-primary',
              textContent: 'Select All',
              onClick: () => {
                for (const item of visibleFiles) selectedPaths.add(item.path);
                renderTree();
                updateCount();
              },
            }),
            el('button', {
              className: 'lfb-btn lfb-btn-sm',
              textContent: 'Batal Pilih',
              onClick: () => {
                selectedPaths.clear();
                renderTree();
                updateCount();
              },
            }),
          ]),
        ]),
        treeContainer
      );

      footerContainer.append(
        el('button', {
          className: 'lfb-btn lfb-btn-success',
          textContent: 'Masukkan ke Chat',
          onClick: attachSelectedToChat,
        })
      );

      searchInput.focus();
    }

    function renderGrepTab() {
      bodyContainer.replaceChildren();
      footerContainer.replaceChildren();

      const queryInput = el('input', {
        type: 'text',
        className: 'lfb-input',
        placeholder: 'Cari teks tombol, nama fungsi, atau class Tailwind...',
      });
      const resultsEl = el('div', { className: 'lfb-file-list' });
      const statusEl = el('div', {
        className: 'lfb-hint',
        textContent:
          'Cari teks di seluruh proyek, lalu klik "Kirim ±40 Baris" untuk melampirkan konteks tepat di sekitar baris target.',
      });

      async function doSearch() {
        const q = queryInput.value.trim();
        if (!q) return;
        statusEl.textContent = 'Mencari...';
        resultsEl.replaceChildren();

        try {
          const matches = await LFB.fs.grepProject(rootDir, q, '', 80);
          statusEl.textContent = `Ditemukan ${matches.length} kecocokan untuk "${q}".`;

          if (matches.length === 0) {
            resultsEl.appendChild(
              el('div', {
                style: { padding: '12px', color: '#64748b', fontSize: '12px' },
                textContent: 'Tidak ada hasil.',
              })
            );
            return;
          }

          for (const m of matches) {
            const sendSliceBtn = el('button', {
              className: 'lfb-btn lfb-btn-sm lfb-btn-success',
              textContent: 'Kirim ±40 Baris',
              onClick: async () => {
                const start = Math.max(1, m.lineNumber - 40);
                const end = m.lineNumber + 40;
                const data = await LFB.fs.readFileFormatted(m.handle, {
                  withLineNumbers: true,
                  fromLine: start,
                  toLine: end,
                });
                LFB.sync.registerWatchedFile(m.path, m.handle, data.rawContent, data.lastModified);
                const text = `FILE: ${m.path} (baris ${data.start}-${data.end} dari ${data.totalLines}, hasil cari "${q}" di baris ${m.lineNumber})\n\`\`\`\n${data.body}\n\`\`\``;
                const base = m.path.split('/').pop();
                closeModal();
                await LFB.gemini.sendContextToGemini(text, {
                  autoSubmit: false,
                  fileName: `lfb-grep-${base}.txt`,
                });
              },
            });

            resultsEl.appendChild(
              el('div', { className: 'lfb-list-row' }, [
                el('div', { style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, [
                  el('div', {
                    style: { color: '#f8fafc', fontWeight: '600' },
                    textContent: `${m.path}:${m.lineNumber}`,
                  }),
                  el('div', {
                    style: {
                      color: '#94a3b8',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    },
                    textContent: m.lineText,
                  }),
                ]),
                sendSliceBtn,
              ])
            );
          }
        } catch (err) {
          statusEl.textContent = `Error: ${err.message}`;
        }
      }

      queryInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') doSearch();
      });

      bodyContainer.append(
        el('div', { className: 'lfb-row-inline' }, [
          el('div', { style: { flex: '1' } }, [queryInput]),
          el('button', {
            className: 'lfb-btn lfb-btn-primary',
            textContent: 'Cari',
            onClick: doSearch,
          }),
        ]),
        statusEl,
        resultsEl
      );
      queryInput.focus();
    }

    tabBtns.files = el('button', {
      className: 'lfb-tab lfb-tab-active',
      textContent: 'File Proyek',
      onClick: () => setTab('files'),
    });
    tabBtns.grep = el('button', {
      className: 'lfb-tab',
      textContent: 'Cari di Proyek (Grep)',
      onClick: () => setTab('grep'),
    });

    const overlay = el('div', { className: 'lfb-overlay' }, [
      el('div', { className: 'lfb-modal' }, [
        el('div', { className: 'lfb-modal-header' }, [
          el('span', { textContent: `Explore Proyek — ${rootDir.name}` }),
          el('button', { className: 'lfb-btn', textContent: 'Tutup', onClick: closeModal }),
        ]),
        el('div', { className: 'lfb-tabs' }, [tabBtns.files, tabBtns.grep]),
        bodyContainer,
        footerContainer,
      ]),
    ]);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal();
    });
    document.body.appendChild(overlay);
    setTab('files');
  }

  LFB.ui.explore = { open };
})();