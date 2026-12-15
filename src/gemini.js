(() => {
  'use strict';

  const LFB = window.LFB;

  function getGeminiEditor() {
    return (
      document.querySelector('div.ql-editor[contenteditable="true"]') ||
      document.querySelector('rich-textarea [contenteditable="true"]') ||
      document.querySelector('[contenteditable="true"][role="textbox"]')
    );
  }

  function getComposerContainer(editor) {
    if (!editor) return document.body;
    return (
      editor.closest(
        'input-area-v2, .input-area-container, .input-area, fieldset, form, .bottom-container'
      ) ||
      (editor.parentElement && editor.parentElement.parentElement) ||
      document.body
    );
  }

  function getGeminiSendButton() {
    return (
      document.querySelector('button.send-button:not([disabled])') ||
      document.querySelector('button[data-test-id="send-button"]:not([disabled])') ||
      document.querySelector('button[aria-label*="Send" i]:not([disabled])') ||
      document.querySelector('button[aria-label*="Kirim" i]:not([disabled])')
    );
  }

  function isGeminiGenerating() {
    return Boolean(
      document.querySelector('button[aria-label*="Stop" i]') ||
      document.querySelector('button[aria-label*="Hentikan" i]') ||
      document.querySelector('mat-icon[fonticon="stop"]') ||
      document.querySelector('.stop-icon')
    );
  }

  function isInsideUserQuery(node) {
    return Boolean(
      node.closest('user-query, .user-query, .user-query-container, [data-test-id="user-query"]')
    );
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function insertTextViaSyntheticPaste(editor, text, { atStart = false, allowLongFallback = false } = {}) {
    if (!editor) return false;
    editor.focus();

    if (atStart) {
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.setStart(editor, 0);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }

    const beforeLen = (editor.innerText || '').length;
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      editor.dispatchEvent(pasteEvent);
    } catch {
      // Lanjut ke fallback execCommand
    }

    if ((editor.innerText || '').length > beforeLen) {
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }

    if (allowLongFallback || text.length <= 2000) {
      const ok = document.execCommand('insertText', false, text);
      if (ok) {
        editor.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return ok;
    }
    return false;
  }

  function getAttachmentSnapshot(composer, editor) {
    if (!composer) return { count: 0, text: '' };
    const chipNodes = composer.querySelectorAll(
      'uploader-file-preview, [class*="file-preview"], [class*="attachment"], [data-test-id*="file-preview"], button[aria-label*="Remove" i], button[aria-label*="Hapus" i]'
    );
    const fullText = composer.textContent || '';
    const editorText = editor ? editor.textContent || '' : '';
    return {
      count: chipNodes.length,
      text: fullText.replace(editorText, ''),
    };
  }

  function didAttachmentAppear(composer, editor, beforeSnap, fileName) {
    const afterSnap = getAttachmentSnapshot(composer, editor);
    if (afterSnap.count > beforeSnap.count) return true;
    const probe = fileName.slice(0, Math.min(12, fileName.length));
    if (afterSnap.text.includes(probe) && !beforeSnap.text.includes(probe)) {
      return true;
    }
    return false;
  }

  function sanitizeFileName(name) {
    const clean = String(name || 'lfb-context.txt')
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .replace(/-+/g, '-');
    return clean.endsWith('.txt') ? clean : `${clean}.txt`;
  }

  async function attachVirtualFileToGemini(text, fileName = 'lfb-context.txt') {
    const editor = getGeminiEditor();
    if (!editor) return false;

    const safeName = sanitizeFileName(fileName);
    const composer = getComposerContainer(editor);
    const beforeSnap = getAttachmentSnapshot(composer, editor);

    const buildTransfer = () => {
      const file = new File([text], safeName, { type: 'text/plain' });
      const dt = new DataTransfer();
      dt.items.add(file);
      return dt;
    };

    try {
      editor.focus();
      const dt = buildTransfer();
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      editor.dispatchEvent(pasteEvent);
    } catch {
      // Lanjut strategi berikutnya
    }

    await sleep(280);
    if (didAttachmentAppear(composer, editor, beforeSnap, safeName)) {
      return true;
    }

    try {
      const fileInputs = Array.from(document.querySelectorAll('input[type="file"]'));
      const targetInput =
        fileInputs.find((inp) => composer.contains(inp)) || fileInputs[fileInputs.length - 1];
      if (targetInput) {
        const dt = buildTransfer();
        targetInput.files = dt.files;
        targetInput.dispatchEvent(new Event('change', { bubbles: true }));
        await sleep(280);
        if (didAttachmentAppear(composer, editor, beforeSnap, safeName)) {
          return true;
        }
      }
    } catch {
      // Lanjut strategi berikutnya
    }

    try {
      const dt = buildTransfer();
      const dropTarget = composer || editor;
      dropTarget.dispatchEvent(
        new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt })
      );
      dropTarget.dispatchEvent(
        new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })
      );
      dropTarget.dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })
      );
    } catch {
      // Gagal semua strategi attachment
    }

    await sleep(320);
    return didAttachmentAppear(composer, editor, beforeSnap, safeName);
  }

  async function waitUntilSendReady(editor, maxWaitMs = 6000) {
    const composer = getComposerContainer(editor);
    const deadline = Date.now() + maxWaitMs;

    while (Date.now() < deadline) {
      const uploading = composer
        ? Boolean(
            composer.querySelector(
              'mat-progress-spinner, [role="progressbar"], [aria-label*="Uploading" i], [aria-label*="Mengupload" i]'
            )
          )
        : false;
      const sendBtn = getGeminiSendButton();
      if (!uploading && sendBtn) {
        await sleep(160);
        return sendBtn;
      }
      await sleep(150);
    }
    return getGeminiSendButton();
  }

  async function sendContextToGemini(
    text,
    { autoSubmit = false, fileName = 'lfb-context.txt', promptNote = '', asText = false } = {}
  ) {
    const editor = getGeminiEditor();
    if (!editor) {
      LFB.dom.showToast('Kotak prompt Gemini tidak ditemukan.', 'err');
      return false;
    }

    if (asText) {
      const ok = insertTextViaSyntheticPaste(editor, text, { allowLongFallback: true });
      if (!ok) {
        LFB.dom.showToast('Gagal menempelkan teks ke kotak prompt Gemini.', 'err');
        return false;
      }
      if (!autoSubmit) {
        LFB.dom.showToast('Init Chat ditempel langsung ke kotak prompt Gemini.', 'ok');
        return true;
      }
    } else {
      const safeName = sanitizeFileName(fileName);
      const attached = await attachVirtualFileToGemini(text, safeName);

      if (attached) {
        if (promptNote) {
          insertTextViaSyntheticPaste(editor, promptNote);
        } else if (autoSubmit && !(editor.innerText || '').trim()) {
          insertTextViaSyntheticPaste(
            editor,
            `Baca lampiran ${safeName} dan lanjutkan sesuai instruksi.`
          );
        }

        if (!autoSubmit) {
          LFB.dom.showToast(`Terlampir sebagai file virtual: ${safeName}`, 'ok');
          return true;
        }
      } else {
        const pasted = insertTextViaSyntheticPaste(
          editor,
          promptNote ? `${promptNote}\n\n${text}` : text,
          { allowLongFallback: true }
        );
        if (!pasted) {
          LFB.dom.showToast('Gagal melampirkan konteks ke Gemini.', 'err');
          return false;
        }
        if (!autoSubmit) {
          LFB.dom.showToast('Upload file virtual tidak terdeteksi — dimasukkan sebagai teks.', 'warn');
          return true;
        }
      }
    }

    LFB.state.isProgrammaticSubmit = true;
    try {
      const btn = await waitUntilSendReady(editor, 6000);
      if (btn) {
        btn.click();
      } else {
        editor.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            code: 'Enter',
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true,
          })
        );
      }
    } finally {
      setTimeout(() => {
        LFB.state.isProgrammaticSubmit = false;
      }, 250);
    }
    return true;
  }

  async function runJustInTimeSyncAndSubmit(editor, triggerButton = null) {
    const st = LFB.state;
    if (st.isProgrammaticSubmit) return;
    st.isProgrammaticSubmit = true;

    try {
      const payload = await LFB.sync.collectSyncPayload({ forceAll: false });
      if (payload) {
        const attached = await attachVirtualFileToGemini(payload.text, 'lfb-autosync.txt');
        if (attached) {
          insertTextViaSyntheticPaste(
            editor,
            '[AUTO-SYNC LOKAL: baca file lampiran lfb-autosync.txt sebagai versi terbaru]\n',
            { atStart: true }
          );
          LFB.dom.showToast(`Auto-Sync dilampirkan (${payload.summary})`, 'ok');
        } else {
          insertTextViaSyntheticPaste(editor, `${payload.text}\n\n`, {
            atStart: true,
            allowLongFallback: true,
          });
          LFB.dom.showToast(`Auto-Sync disisipkan sebagai teks (${payload.summary})`, 'warn');
        }
      }

      const btn = await waitUntilSendReady(editor, 6000);
      const finalBtn = btn || (triggerButton && !triggerButton.disabled ? triggerButton : null);
      if (finalBtn) {
        finalBtn.click();
      } else {
        editor.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            code: 'Enter',
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true,
          })
        );
      }
    } catch (err) {
      LFB.dom.showToast(`Auto-Sync gagal: ${err.message}`, 'err');
    } finally {
      setTimeout(() => {
        st.isProgrammaticSubmit = false;
      }, 250);
    }
  }

  function setupSubmitInterceptors() {
    document.addEventListener(
      'keydown',
      (e) => {
        const st = LFB.state;
        if (st.isProgrammaticSubmit) return;
        if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) {
          return;
        }

        const editor = getGeminiEditor();
        if (!editor || !editor.contains(e.target)) return;
        if (!editor.innerText || editor.innerText.trim().length === 0) return;

        st.consecutiveAutoSteps = 0;

        if (!st.autoSyncEnabled || !st.rootDirHandle) return;
        if (LFB.sync.getPendingChangeCount() === 0) return;

        e.preventDefault();
        e.stopImmediatePropagation();
        runJustInTimeSyncAndSubmit(editor);
      },
      true
    );

    document.addEventListener(
      'click',
      (e) => {
        const st = LFB.state;
        if (st.isProgrammaticSubmit) return;
        const targetBtn = e.target && e.target.closest ? e.target.closest('button') : null;
        if (!targetBtn || targetBtn.disabled) return;

        const sendBtn = getGeminiSendButton();
        if (!sendBtn || targetBtn !== sendBtn) return;

        const editor = getGeminiEditor();
        if (!editor || !editor.innerText || editor.innerText.trim().length === 0) return;

        st.consecutiveAutoSteps = 0;

        if (!st.autoSyncEnabled || !st.rootDirHandle) return;
        if (LFB.sync.getPendingChangeCount() === 0) return;

        e.preventDefault();
        e.stopImmediatePropagation();
        runJustInTimeSyncAndSubmit(editor, sendBtn);
      },
      true
    );
  }

  async function handleInitChatClick() {
    try {
      const rootDir = await LFB.fs.ensureDirectoryAccess();
      LFB.dom.showToast('Menyiapkan konteks Init Chat...', 'info');

      await LFB.sync.refreshKnownProjectPaths(rootDir);
      const [allFiles, serverStatus] = await Promise.all([
        LFB.fs.scanProjectFiles(rootDir),
        LFB.tools.pingCompanionServer(),
      ]);
      allFiles.sort((a, b) => a.path.localeCompare(b.path));
      LFB.ui.dock.update();

      const tree = LFB.fs.buildDirectoryTreeText(allFiles.map((f) => f.path));
      const sections = [LFB.config.AGENTIC_SYSTEM_RULE];

      if (serverStatus.ok) {
        const serverCwd = (serverStatus.data && serverStatus.data.cwd) || '';
        sections.push(
          [
            '[AKSES TERMINAL LOKAL: AKTIF (COMPANION SERVER ONLINE)]',
            `Kamu dapat mengeksekusi perintah terminal lokal di folder: ${serverCwd || rootDir.name}`,
            '- Gunakan `ACTION: RUN_CMD` untuk perintah singkat (build, tsc, lint, install, git).',
            '- Gunakan `ACTION: RUN_BG` untuk menjalankan dev server (`npm run dev`, `npm start`) agar tetap menyala tanpa timeout.',
            '- Jangan tulis perintah dalam blok `bash` biasa saat diminta mengeksekusinya.',
          ].join('\n')
        );
      } else {
        sections.push(
          '[AKSES TERMINAL LOKAL: OFFLINE]\nCompanion Server belum aktif. Jangan memanggil RUN_CMD/RUN_BG kecuali saya sudah menyalakannya.'
        );
      }

      const rulesInfo = await LFB.fs.readFileIfExists(rootDir, LFB.config.RULES_FILENAME);
      if (rulesInfo.exists && rulesInfo.text.trim()) {
        sections.push(`[ATURAN PROYEK (${LFB.config.RULES_FILENAME})]\n${rulesInfo.text.trim()}`);
      }

      sections.push(
        `STRUKTUR PROYEK (${rootDir.name} — ${allFiles.length} file):\n\`\`\`text\n${tree}\n\`\`\``
      );

      const pkg = allFiles.find((f) => f.path === 'package.json');
      if (pkg) {
        const { body } = await LFB.fs.readFileFormatted(pkg.handle, { withLineNumbers: false });
        sections.push(`FILE: package.json\n\`\`\`json\n${body}\n\`\`\``);
      }

      sections.push('--- TULIS TUJUAN / PERTANYAAN DI BAWAH INI ---\n');

      // Langsung paste ke kolom input (bukan file lampiran virtual)
      await sendContextToGemini(sections.join('\n\n'), {
        autoSubmit: false,
        asText: true,
      });
    } catch (err) {
      LFB.dom.showToast(err.message, 'err');
    }
  }

  function checkChatNavigation() {
    const st = LFB.state;
    if (window.location.pathname === st.lastKnownPathname) return;
    st.lastKnownPathname = window.location.pathname;
    st.consecutiveAutoSteps = 0;

    if (st.rootDirHandle && st.watchedFiles.size > 0) {
      LFB.dom.showToast(
        'Sesi chat berubah. Klik "Init Chat" untuk proyek baru, atau buka "Sync" untuk kelola Watchlist.',
        'warn'
      );
    }
  }

  LFB.gemini = {
    getGeminiEditor,
    getGeminiSendButton,
    isGeminiGenerating,
    isInsideUserQuery,
    attachVirtualFileToGemini,
    sendContextToGemini,
    setupSubmitInterceptors,
    handleInitChatClick,
    checkChatNavigation,
  };
})();