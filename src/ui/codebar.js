(() => {
  'use strict';

  const LFB = window.LFB;

  function getResponseContainers() {
    const raw = Array.from(
      document.querySelectorAll('model-response, .response-container, message-content')
    );
    return raw.filter((c) => {
      if (LFB.gemini.isInsideUserQuery(c)) return false;
      if (c.tagName.toLowerCase() !== 'model-response' && c.closest('model-response')) {
        return false;
      }
      return true;
    });
  }

  function markExistingResponsesAsSeenForAutoApply() {
    const containers = getResponseContainers();
    for (const c of containers) {
      LFB.state.autoApplySkippedContainers.add(c);
    }
  }

  function detectShellSnippet(pre, codeEl) {
    const raw = (codeEl.textContent || '').trim();
    if (!raw || raw.split(/\r?\n/).length > 4) return '';
    if (LFB.patch.extractFullFileDirective(raw)) return '';

    const cls = (codeEl.className || '').toLowerCase();
    let isShell = /\b(language|lang)-(bash|sh|shell|zsh|powershell|ps1|cmd|bat)\b/.test(cls);

    if (!isShell) {
      const wrapper = pre.closest('code-block, .code-block');
      const headerSpan = wrapper
        ? wrapper.querySelector('.code-block-decoration span, .language-name')
        : null;
      const lang = (headerSpan && headerSpan.textContent ? headerSpan.textContent : '')
        .trim()
        .toLowerCase();
      if (['bash', 'sh', 'shell', 'zsh', 'powershell', 'cmd', 'terminal'].includes(lang)) {
        isShell = true;
      }
    }

    return isShell ? raw : '';
  }

  function markBlockApplied(pre, toolbarState, labelText = 'Diterapkan') {
    LFB.state.appliedCodeBlocks.add(pre);
    if (toolbarState) {
      toolbarState.actionBtn.style.display = 'none';
      toolbarState.statusBadge.textContent = labelText;
      toolbarState.statusBadge.style.display = 'inline-block';
    }
    enhanceResponseApplyAllBars();
  }

  function buildDiffCardsForPlans(plans) {
    const { el } = LFB.dom;
    const nodes = [];

    for (const plan of plans) {
      if (plan.type === 'full') {
        const lineCount = plan.updatedContent.split(/\r?\n/).length;
        nodes.push(
          el('div', { className: 'lfb-diff-card' }, [
            el('div', { className: 'lfb-diff-head' }, [
              el('span', {
                textContent: `${plan.filePath} — ${plan.isNew ? 'CREATE NEW FILE' : 'REPLACE FULL FILE'} (${lineCount} baris)`,
              }),
            ]),
            el('div', { className: 'lfb-diff-body' }, [
              el('div', {
                className: 'lfb-diff-line lfb-diff-add',
                textContent: `+ Menulis ${lineCount} baris ke ${plan.filePath}`,
              }),
            ]),
          ])
        );
        continue;
      }

      if (plan.type === 'delete_file') {
        nodes.push(
          el('div', { className: 'lfb-diff-card' }, [
            el('div', { className: 'lfb-diff-head lfb-diff-head-danger' }, [
              el('span', { textContent: `DELETE FILE — ${plan.filePath}` }),
            ]),
            el('div', { className: 'lfb-diff-body' }, [
              el('div', {
                className: 'lfb-diff-line lfb-diff-rem',
                textContent: `- File akan dihapus (otomatis dibackup ke Checkpoint)`,
              }),
            ]),
          ])
        );
        continue;
      }

      if (plan.type === 'rename_file') {
        nodes.push(
          el('div', { className: 'lfb-diff-card' }, [
            el('div', { className: 'lfb-diff-head' }, [
              el('span', { textContent: `RENAME / MOVE — ${plan.fromPath} -> ${plan.toPath}` }),
            ]),
            el('div', { className: 'lfb-diff-body' }, [
              el('div', { className: 'lfb-diff-line lfb-diff-rem', textContent: `- ${plan.fromPath}` }),
              el('div', { className: 'lfb-diff-line lfb-diff-add', textContent: `+ ${plan.toPath}` }),
            ]),
          ])
        );
        continue;
      }

      for (const entry of plan.previewEntries) {
        const title =
          entry.action === 'INSERT_AFTER'
            ? `${entry.filePath} — INSERT_AFTER baris ${entry.startLine}`
            : `${entry.filePath} — ${entry.action} baris ${entry.startLine}-${entry.endLine}`;
        const shiftTag = entry.shifted ? ' (Auto-shifted via Anchor)' : '';
        const bodyEl = el('div', { className: 'lfb-diff-body' });

        for (const line of entry.removedLines) {
          bodyEl.appendChild(
            el('div', { className: 'lfb-diff-line lfb-diff-rem', textContent: `- ${line}` })
          );
        }
        for (const line of entry.addedLines) {
          bodyEl.appendChild(
            el('div', { className: 'lfb-diff-line lfb-diff-add', textContent: `+ ${line}` })
          );
        }

        nodes.push(
          el('div', { className: 'lfb-diff-card' }, [
            el('div', { className: 'lfb-diff-head' }, [
              el('span', { textContent: title + shiftTag }),
            ]),
            bodyEl,
          ])
        );
      }
    }
    return nodes;
  }

  async function handleApplyPatchClick(pre, codeEl, toolbarState) {
    const { el, showToast } = LFB.dom;
    try {
      const rootDir = await LFB.fs.ensureDirectoryAccess();
      const patches = LFB.patch.parsePatchBlocks(codeEl.textContent || '');
      const filePlans = await LFB.patch.preparePatchPlan(rootDir, patches);
      const diffNodes = buildDiffCardsForPlans(filePlans);
      const closeModal = () => overlay.remove();

      const overlay = el('div', { className: 'lfb-overlay' }, [
        el('div', { className: 'lfb-modal' }, [
          el('div', { className: 'lfb-modal-header' }, [
            el('span', { textContent: `Preview Patch (${filePlans.length} file)` }),
            el('button', { className: 'lfb-btn', textContent: 'Batal', onClick: closeModal }),
          ]),
          el('div', { className: 'lfb-modal-body' }, diffNodes),
          el('div', { className: 'lfb-modal-footer' }, [
            el('button', { className: 'lfb-btn', textContent: 'Batal', onClick: closeModal }),
            el('button', {
              className: 'lfb-btn lfb-btn-success',
              textContent: 'Terapkan Patch ke File Lokal',
              onClick: async () => {
                try {
                  const modified = await LFB.patch.executePlansWithCheckpoint(
                    rootDir,
                    filePlans,
                    `Patch (${filePlans.map((p) => p.filePath).join(', ')})`
                  );
                  toolbarState.lastModifiedPaths = modified;
                  toolbarState.undoBtn.style.display = 'inline-block';
                  markBlockApplied(pre, toolbarState, 'Diterapkan');
                  closeModal();
                  showToast(`Patch diterapkan: ${modified.join(', ')}`, 'ok');
                } catch (err) {
                  showToast(`Gagal menulis file: ${err.message}`, 'err');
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
    } catch (err) {
      showToast(err.message, 'err');
    }
  }

  async function handleFullSaveClick(pre, codeEl, toolbarState) {
    const { el, showToast } = LFB.dom;
    try {
      const rootDir = await LFB.fs.ensureDirectoryAccess();
      const rawText = (codeEl.textContent || '').replace(/\r?\n$/, '');
      const detected = LFB.patch.detectFilePathForBlock(pre, rawText);

      const pathInput = el('input', {
        type: 'text',
        className: 'lfb-input',
        value: detected.filePath,
        placeholder: 'Contoh: src/app/page.tsx',
      });

      const stripDirectiveCb = el('input', { type: 'checkbox' });
      stripDirectiveCb.checked = detected.hasDirective;

      const sourceHint =
        detected.source === 'heading'
          ? 'Path terdeteksi otomatis dari judul di atas blok kode (folder baru akan dibuat otomatis).'
          : detected.source === 'directive' || detected.source === 'comment'
            ? 'Path terdeteksi otomatis dari komentar baris pertama (folder baru akan dibuat otomatis).'
            : 'Folder baru akan dibuat otomatis sesuai path yang Anda masukkan.';

      const closeModal = () => overlay.remove();

      const overlay = el('div', { className: 'lfb-overlay' }, [
        el('div', { className: 'lfb-modal', style: { width: 'min(540px, 100%)' } }, [
          el('div', { className: 'lfb-modal-header' }, [
            el('span', { textContent: 'Simpan / Replace Full File' }),
            el('button', { className: 'lfb-btn', textContent: 'Batal', onClick: closeModal }),
          ]),
          el('div', { className: 'lfb-modal-body' }, [
            el('div', {
              style: { fontSize: '12px', color: '#94a3b8' },
              textContent: `Folder target: ${rootDir.name}/`,
            }),
            pathInput,
            el('div', { className: 'lfb-hint', textContent: sourceHint }),
            el('label', { className: 'lfb-checkbox-label' }, [
              stripDirectiveCb,
              'Hapus baris pertama jika berisi komentar "// FILE: ..."',
            ]),
          ]),
          el('div', { className: 'lfb-modal-footer' }, [
            el('button', { className: 'lfb-btn', textContent: 'Batal', onClick: closeModal }),
            el('button', {
              className: 'lfb-btn lfb-btn-primary',
              textContent: 'Simpan ke Lokal',
              onClick: async () => {
                try {
                  const normalized = LFB.fs.normalizeAndValidatePath(pathInput.value);
                  let contentToWrite = rawText;

                  if (stripDirectiveCb.checked && detected.hasDirective) {
                    const lines = rawText.split(/\r?\n/);
                    lines.shift();
                    contentToWrite = lines.join('\n');
                  }

                  const existing = await LFB.fs.readFileIfExists(rootDir, normalized);
                  await LFB.patch.executePlansWithCheckpoint(
                    rootDir,
                    [
                      {
                        type: 'full',
                        filePath: normalized,
                        isNew: !existing.exists,
                        previousContent: existing.text,
                        updatedContent: contentToWrite,
                      },
                    ],
                    `${existing.exists ? 'Replace' : 'Create'} ${normalized}`
                  );

                  toolbarState.lastModifiedPaths = [normalized];
                  if (LFB.state.undoHistory.has(normalized)) {
                    toolbarState.undoBtn.style.display = 'inline-block';
                  }
                  markBlockApplied(pre, toolbarState, 'Tersimpan');
                  closeModal();
                  showToast(`File tersimpan & dipantau: ${normalized}`, 'ok');
                } catch (saveErr) {
                  showToast(saveErr.message, 'err');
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
      pathInput.focus();
    } catch (err) {
      showToast(err.message, 'err');
    }
  }

  async function handleApplyAllInContainer(container) {
    const { el, showToast } = LFB.dom;
    const st = LFB.state;
    const includeWriteTools = st.agentMode !== 'manual';

    try {
      const rootDir = await LFB.fs.ensureDirectoryAccess();
      const preNodes = Array.from(container.querySelectorAll('pre'));
      const allPatches = [];
      const fullPlans = [];
      const writeToolItems = [];
      const includedPreNodes = [];

      for (const pre of preNodes) {
        if (st.appliedCodeBlocks.has(pre)) continue;
        const codeEl = pre.querySelector('code');
        if (!codeEl) continue;
        const raw = (codeEl.textContent || '').replace(/\r?\n$/, '');

        if (LFB.tools.isToolCodeBlock(raw)) {
          if (includeWriteTools) {
            try {
              const parsedTools = LFB.tools.parseToolBlocks(raw);
              const writeOnly = parsedTools.filter((t) => LFB.config.WRITE_TOOLS.has(t.action));
              if (writeOnly.length > 0) {
                writeToolItems.push(...writeOnly);
                includedPreNodes.push(pre);
              }
            } catch {
              // Abaikan blok tool tidak valid
            }
          }
          continue;
        }

        if (detectShellSnippet(pre, codeEl)) continue;

        if (LFB.patch.isPatchCodeBlock(raw)) {
          allPatches.push(...LFB.patch.parsePatchBlocks(raw));
          includedPreNodes.push(pre);
        } else {
          const detected = LFB.patch.detectFilePathForBlock(pre, raw);
          if (detected.filePath) {
            let content = raw;
            if (detected.hasDirective) {
              const lines = raw.split(/\r?\n/);
              lines.shift();
              content = lines.join('\n');
            }
            const existing = await LFB.fs.readFileIfExists(rootDir, detected.filePath);
            fullPlans.push({
              type: 'full',
              filePath: detected.filePath,
              isNew: !existing.exists,
              previousContent: existing.text,
              updatedContent: content,
            });
            includedPreNodes.push(pre);
          }
        }
      }

      const patchPlans =
        allPatches.length > 0 ? await LFB.patch.preparePatchPlan(rootDir, allPatches) : [];
      const writeToolPlans =
        writeToolItems.length > 0
          ? await LFB.tools.prepareWriteToolPlans(rootDir, writeToolItems)
          : [];

      const combinedPlans = [...fullPlans, ...patchPlans, ...writeToolPlans];

      if (combinedPlans.length === 0) {
        showToast('Tidak ada perubahan file yang siap diterapkan pada respons ini.', 'warn');
        return;
      }

      const diffNodes = buildDiffCardsForPlans(combinedPlans);
      const closeModal = () => overlay.remove();

      const overlay = el('div', { className: 'lfb-overlay' }, [
        el('div', { className: 'lfb-modal' }, [
          el('div', { className: 'lfb-modal-header' }, [
            el('span', { textContent: `Apply All Changes (${combinedPlans.length} aksi)` }),
            el('button', { className: 'lfb-btn', textContent: 'Batal', onClick: closeModal }),
          ]),
          el('div', { className: 'lfb-modal-body' }, diffNodes),
          el('div', { className: 'lfb-modal-footer' }, [
            el('button', { className: 'lfb-btn', textContent: 'Batal', onClick: closeModal }),
            el('button', {
              className: 'lfb-btn lfb-btn-success',
              textContent: `Terapkan Semua (${combinedPlans.length} aksi)`,
              onClick: async () => {
                try {
                  const modified = await LFB.patch.executePlansWithCheckpoint(
                    rootDir,
                    combinedPlans,
                    `Apply All (${combinedPlans.length} aksi)`
                  );

                  st.appliedContainers.add(container);
                  st.autoApplySkippedContainers.add(container);
                  const existingBar = container.querySelector(':scope > .lfb-apply-all-bar');
                  if (existingBar) existingBar.remove();

                  for (const preNode of includedPreNodes) {
                    const tb = st.trackedBars.get(preNode);
                    st.appliedCodeBlocks.add(preNode);
                    if (tb) {
                      tb.actionBtn.style.display = 'none';
                      tb.statusBadge.textContent = 'Diterapkan';
                      tb.statusBadge.style.display = 'inline-block';
                    }
                  }

                  closeModal();
                  showToast(
                    `Apply All berhasil (${modified.length} aksi). Checkpoint tersimpan.`,
                    'ok'
                  );
                } catch (err) {
                  showToast(`Apply All gagal: ${err.message}`, 'err');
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
    } catch (err) {
      showToast(err.message, 'err');
    }
  }

  async function checkAutoApplyLoop() {
    const st = LFB.state;
    if (st.agentMode !== 'auto' || !st.rootDirHandle || st.isProgrammaticSubmit || st.isAutoApplying) {
      return;
    }
    if (LFB.gemini.isGeminiGenerating()) return;

    const containers = getResponseContainers();
    if (containers.length === 0) return;

    const latestContainer = containers[containers.length - 1];
    if (
      st.appliedContainers.has(latestContainer) ||
      st.autoApplySkippedContainers.has(latestContainer)
    ) {
      return;
    }

    const preNodes = Array.from(latestContainer.querySelectorAll('pre'));
    if (preNodes.length === 0) return;

    let hasPendingWriteTools = false;
    let candidateCodeBlocks = 0;
    let combinedSignature = '';

    for (const pre of preNodes) {
      if (st.appliedCodeBlocks.has(pre)) continue;
      const codeEl = pre.querySelector('code');
      if (!codeEl) continue;
      const raw = (codeEl.textContent || '').replace(/\r?\n$/, '');
      combinedSignature += `\n###\n${raw}`;

      if (LFB.tools.isToolCodeBlock(raw)) {
        try {
          const parsedTools = LFB.tools.parseToolBlocks(raw);
          const hasNonWrite = parsedTools.some((t) => !LFB.config.WRITE_TOOLS.has(t.action));
          if (hasNonWrite && !st.executedToolBlocks.has(pre)) {
            return;
          }
          if (parsedTools.some((t) => LFB.config.WRITE_TOOLS.has(t.action))) {
            hasPendingWriteTools = true;
          }
        } catch {
          return;
        }
        continue;
      }

      if (detectShellSnippet(pre, codeEl)) continue;

      if (LFB.patch.isPatchCodeBlock(raw) || LFB.patch.detectFilePathForBlock(pre, raw).filePath) {
        candidateCodeBlocks++;
      }
    }

    if (candidateCodeBlocks === 0) return;

    const now = Date.now();
    const stab = st.autoApplyStabilityState.get(latestContainer);
    if (!stab || stab.sig !== combinedSignature) {
      st.autoApplyStabilityState.set(latestContainer, {
        sig: combinedSignature,
        lastChangedAt: now,
      });
      return;
    }

    if (now - stab.lastChangedAt < LFB.config.AUTO_APPLY_STABLE_DELAY_MS) return;

    st.isAutoApplying = true;
    try {
      const perm = await st.rootDirHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') return;

      const allPatches = [];
      const fullPlans = [];
      const includedPreNodes = [];

      for (const pre of preNodes) {
        if (st.appliedCodeBlocks.has(pre)) continue;
        const codeEl = pre.querySelector('code');
        if (!codeEl) continue;
        const raw = (codeEl.textContent || '').replace(/\r?\n$/, '');

        if (LFB.tools.isToolCodeBlock(raw) || detectShellSnippet(pre, codeEl)) continue;

        if (LFB.patch.isPatchCodeBlock(raw)) {
          allPatches.push(...LFB.patch.parsePatchBlocks(raw));
          includedPreNodes.push(pre);
        } else {
          const detected = LFB.patch.detectFilePathForBlock(pre, raw);
          if (detected.filePath) {
            let content = raw;
            if (detected.hasDirective) {
              const lines = raw.split(/\r?\n/);
              lines.shift();
              content = lines.join('\n');
            }
            const existing = await LFB.fs.readFileIfExists(st.rootDirHandle, detected.filePath);
            fullPlans.push({
              type: 'full',
              filePath: detected.filePath,
              isNew: !existing.exists,
              previousContent: existing.text,
              updatedContent: content,
            });
            includedPreNodes.push(pre);
          }
        }
      }

      const patchPlans =
        allPatches.length > 0 ? await LFB.patch.preparePatchPlan(st.rootDirHandle, allPatches) : [];
      const combinedPlans = [...fullPlans, ...patchPlans];

      if (combinedPlans.length === 0) {
        st.autoApplySkippedContainers.add(latestContainer);
        return;
      }

      const modified = await LFB.patch.executePlansWithCheckpoint(
        st.rootDirHandle,
        combinedPlans,
        `Auto-Apply (${combinedPlans.length} file)`
      );
      const createdCheckpoint = st.checkpoints[0];

      st.autoApplySkippedContainers.add(latestContainer);
      if (!hasPendingWriteTools) {
        st.appliedContainers.add(latestContainer);
        const existingBar = latestContainer.querySelector(':scope > .lfb-apply-all-bar');
        if (existingBar) existingBar.remove();
      }

      for (const preNode of includedPreNodes) {
        const tb = st.trackedBars.get(preNode);
        st.appliedCodeBlocks.add(preNode);
        if (tb) {
          tb.actionBtn.style.display = 'none';
          tb.statusBadge.textContent = 'Auto Applied';
          tb.statusBadge.style.display = 'inline-block';
        }
      }

      enhanceResponseApplyAllBars();

      const summaryNames = modified.slice(0, 3).join(', ') + (modified.length > 3 ? ', ...' : '');
      LFB.dom.showToast(
        `Auto-Apply selesai (${modified.length} file: ${summaryNames}).`,
        'ok',
        createdCheckpoint
          ? {
              actionLabel: 'Undo',
              durationMs: 8000,
              onAction: () => LFB.patch.restoreCheckpoint(createdCheckpoint.id),
            }
          : {}
      );
    } catch (err) {
      st.autoApplySkippedContainers.add(latestContainer);

      if (st.consecutiveAutoSteps < LFB.config.MAX_AUTO_AGENT_STEPS) {
        st.consecutiveAutoSteps++;
        LFB.dom.showToast(`Auto-Apply gagal: ${err.message} — mengirim error ke AI...`, 'warn');
        const errReport = [
          `[AUTO-APPLY PATCH ERROR — Auto Retry ${st.consecutiveAutoSteps}/${LFB.config.MAX_AUTO_AGENT_STEPS}]`,
          `Error: ${err.message}`,
          'Periksa ulang nomor baris atau anchor file terkait (gunakan tool READ_LINES / READ_FILE bila ragu) lalu kirimkan ulang blok `patch` yang benar tanpa penjelasan.',
        ].join('\n\n');
        await LFB.gemini.sendContextToGemini(errReport, {
          autoSubmit: true,
          fileName: 'lfb-patch-error.txt',
          promptNote: 'Auto-Apply gagal. Baca lampiran lfb-patch-error.txt dan perbaiki patch-nya.',
        });
      } else {
        LFB.dom.showToast(`Auto-Apply gagal: ${err.message}`, 'err');
      }
    } finally {
      st.isAutoApplying = false;
    }
  }

  function updateCodeBarVisuals(pre, codeEl, toolbarState) {
    const text = codeEl.textContent || '';
    const isApplied = LFB.state.appliedCodeBlocks.has(pre);

    if (LFB.tools.isToolCodeBlock(text)) {
      let summary = 'Tool Request';
      let hasWrite = false;
      let hasCmd = false;
      try {
        const parsed = LFB.tools.parseToolBlocks(text);
        hasWrite = parsed.some((t) => LFB.config.WRITE_TOOLS.has(t.action));
        hasCmd = parsed.some((t) => LFB.config.CMD_TOOLS.has(t.action));
        summary = parsed
          .map(
            (t) =>
              `${t.action}${
                t.cmd ? ` "${t.cmd}"` : t.file ? ` ${t.file}` : t.query ? ` "${t.query}"` : ''
              }`
          )
          .join(' • ');
      } catch {
        // Streaming belum selesai
      }

      toolbarState.badge.className = hasWrite
        ? 'lfb-badge lfb-badge-tool-write'
        : hasCmd
          ? 'lfb-badge lfb-badge-dirty'
          : 'lfb-badge lfb-badge-tool';
      toolbarState.badge.textContent = hasWrite ? 'FILE OP' : hasCmd ? 'TERMINAL CMD' : 'AGENT TOOL';
      toolbarState.pathLabel.textContent = summary;
      toolbarState.actionBtn.className = hasWrite
        ? 'lfb-btn lfb-btn-danger'
        : 'lfb-btn lfb-btn-primary';

      if (isApplied) {
        toolbarState.actionBtn.style.display = 'none';
      } else if (!toolbarState.actionBtn.disabled) {
        toolbarState.actionBtn.style.display = 'inline-block';
        toolbarState.actionBtn.textContent = hasWrite
          ? 'Konfirmasi Operasi File'
          : hasCmd
            ? 'Jalankan di Terminal'
            : LFB.state.executedToolBlocks.has(pre)
              ? 'Jalankan Lagi'
              : 'Jalankan Tool & Balas AI';
      }
      toolbarState.mode = 'tool';
      return;
    }

    if (LFB.patch.isPatchCodeBlock(text)) {
      toolbarState.badge.className = 'lfb-badge lfb-badge-patch';
      toolbarState.badge.textContent = 'LINE PATCH';
      const fileMatch = text.match(/(?:^|\n)\s*FILE\s*:\s*([^\r\n]+)/i);
      const linesMatch = text.match(/(?:^|\n)\s*LINES\s*:\s*([^\r\n]+)/i);
      toolbarState.pathLabel.textContent = fileMatch
        ? `${fileMatch[1].trim()}${linesMatch ? ` (L${linesMatch[1].trim()})` : ''}`
        : 'Multi-patch';
      toolbarState.actionBtn.className = 'lfb-btn lfb-btn-success';
      toolbarState.actionBtn.textContent = 'Preview & Apply Patch';
      toolbarState.actionBtn.style.display = isApplied ? 'none' : 'inline-block';
      toolbarState.mode = 'patch';
      return;
    }

    const shellCmd = detectShellSnippet(pre, codeEl);
    if (shellCmd) {
      toolbarState.badge.className = 'lfb-badge lfb-badge-dirty';
      toolbarState.badge.textContent = 'TERMINAL';
      toolbarState.pathLabel.textContent = shellCmd.split(/\r?\n/)[0];
      toolbarState.actionBtn.className = 'lfb-btn lfb-btn-primary';
      toolbarState.actionBtn.textContent = 'Jalankan di Terminal';
      toolbarState.actionBtn.style.display = isApplied ? 'none' : 'inline-block';
      toolbarState.mode = 'shell';
      toolbarState.shellCmd = shellCmd;
      return;
    }

    toolbarState.badge.className = 'lfb-badge lfb-badge-full';
    toolbarState.badge.textContent = 'FULL FILE';
    const detected = LFB.patch.detectFilePathForBlock(pre, text);
    toolbarState.pathLabel.textContent = detected.filePath || 'Siap disimpan ke lokal';
    toolbarState.actionBtn.className = 'lfb-btn lfb-btn-primary';
    toolbarState.actionBtn.textContent = 'Save / Replace File';
    toolbarState.actionBtn.style.display = isApplied ? 'none' : 'inline-block';
    toolbarState.mode = 'full';
  }

  function enhanceResponseApplyAllBars() {
    const { el } = LFB.dom;
    const st = LFB.state;
    const includeWriteTools = st.agentMode !== 'manual';
    const containers = getResponseContainers();

    for (const container of containers) {
      let existingBar = container.querySelector(':scope > .lfb-apply-all-bar');

      if (st.appliedContainers.has(container)) {
        if (existingBar) existingBar.remove();
        continue;
      }

      const preNodes = Array.from(container.querySelectorAll('pre'));
      let actionableCount = 0;
      let includedWriteTools = 0;

      for (const pre of preNodes) {
        if (st.appliedCodeBlocks.has(pre)) continue;
        const codeEl = pre.querySelector('code');
        if (!codeEl) continue;
        const text = codeEl.textContent || '';

        if (LFB.tools.isToolCodeBlock(text)) {
          if (includeWriteTools) {
            try {
              const parsed = LFB.tools.parseToolBlocks(text);
              const writeCount = parsed.filter((t) => LFB.config.WRITE_TOOLS.has(t.action)).length;
              if (writeCount > 0) {
                actionableCount += writeCount;
                includedWriteTools += writeCount;
              }
            } catch {
              // Abaikan
            }
          }
          continue;
        }

        if (detectShellSnippet(pre, codeEl)) continue;

        if (LFB.patch.isPatchCodeBlock(text) || LFB.patch.detectFilePathForBlock(pre, text).filePath) {
          actionableCount++;
        }
      }

      const shouldShowApplyAll =
        actionableCount >= 2 ||
        (includeWriteTools && includedWriteTools >= 1 && actionableCount >= 1);

      if (shouldShowApplyAll) {
        if (!existingBar) {
          existingBar = el('div', { className: 'lfb-apply-all-bar' }, [
            el('span', { className: 'lfb-apply-all-label' }),
            el('button', {
              className: 'lfb-btn lfb-btn-success',
              textContent: 'Preview & Apply All Changes',
              onClick: () => handleApplyAllInContainer(container),
            }),
          ]);
          container.appendChild(existingBar);
        }
        const lbl = existingBar.querySelector('.lfb-apply-all-label');
        if (lbl) {
          const extra =
            includedWriteTools > 0 ? ` (termasuk ${includedWriteTools} hapus/rename file)` : '';
          lbl.textContent = `Terdeteksi ${actionableCount} aksi perubahan file${extra}.`;
        }
      } else if (existingBar) {
        existingBar.remove();
      }
    }
  }

  function enhanceAll() {
    const { el } = LFB.dom;
    const st = LFB.state;
    const preList = document.querySelectorAll('pre');

    for (const pre of preList) {
      if (LFB.gemini.isInsideUserQuery(pre)) continue;
      const codeEl = pre.querySelector('code');
      if (!codeEl || !pre.parentElement) continue;

      if (st.trackedBars.has(pre)) {
        updateCodeBarVisuals(pre, codeEl, st.trackedBars.get(pre));
        continue;
      }

      const badge = el('span', { className: 'lfb-badge lfb-badge-full' });
      const pathLabel = el('span', { className: 'lfb-path-label' });
      const statusBadge = el('span', {
        className: 'lfb-badge lfb-badge-applied',
        style: { display: 'none' },
      });
      const undoBtn = el('button', {
        className: 'lfb-btn lfb-btn-warn',
        textContent: 'Undo',
        style: { display: 'none' },
      });
      const actionBtn = el('button', { className: 'lfb-btn lfb-btn-primary' });

      const toolbarState = {
        badge,
        pathLabel,
        statusBadge,
        actionBtn,
        undoBtn,
        mode: 'full',
        shellCmd: '',
        lastModifiedPaths: [],
      };

      actionBtn.addEventListener('click', () => {
        updateCodeBarVisuals(pre, codeEl, toolbarState);
        if (toolbarState.mode === 'tool') {
          LFB.tools.runToolBlock(pre, codeEl, toolbarState, { isAuto: false });
        } else if (toolbarState.mode === 'shell') {
          const lines = toolbarState.shellCmd
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l && !l.startsWith('#'));
          const shellTools = lines.map((cmd) => ({
            action: LFB.tools.isLongRunningDevCommand(cmd) ? 'RUN_BG' : 'RUN_CMD',
            cmd,
            timeout: 25000,
          }));
          LFB.tools.openCmdConfirmModal(pre, shellTools, toolbarState);
        } else if (toolbarState.mode === 'patch') {
          handleApplyPatchClick(pre, codeEl, toolbarState);
        } else {
          handleFullSaveClick(pre, codeEl, toolbarState);
        }
      });

      undoBtn.addEventListener('click', async () => {
        if (toolbarState.lastModifiedPaths.length > 0) {
          await LFB.patch.performUndo(toolbarState.lastModifiedPaths);
          const stillHasUndo = toolbarState.lastModifiedPaths.some(
            (p) => (LFB.state.undoHistory.get(p) || []).length > 0
          );
          if (!stillHasUndo) undoBtn.style.display = 'none';
        }
      });

      const bar = el('div', { className: 'lfb-code-bar' }, [
        el('div', { className: 'lfb-code-bar-left' }, [badge, pathLabel]),
        el('div', { className: 'lfb-code-bar-actions' }, [statusBadge, undoBtn, actionBtn]),
      ]);

      pre.parentElement.insertBefore(bar, pre);
      st.trackedBars.set(pre, toolbarState);
      updateCodeBarVisuals(pre, codeEl, toolbarState);
    }

    enhanceResponseApplyAllBars();
  }

  LFB.ui.codebar = {
    enhanceAll,
    markBlockApplied,
    checkAutoApplyLoop,
    markExistingResponsesAsSeenForAutoApply,
  };
})();