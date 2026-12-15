(() => {
  'use strict';

  const LFB = window.LFB;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const AGENT_MODES = [
    {
      id: 'manual',
      label: 'Manual',
      shortCode: 'M',
      btnClass: 'lfb-icon-btn',
      desc: 'Semua tool eksplorasi dan penerapan kode menunggu klik Anda.',
    },
    {
      id: 'semiauto',
      label: 'Semi-Auto',
      shortCode: 'S',
      btnClass: 'lfb-icon-btn lfb-btn-warn',
      desc: 'Baca file & cek terminal otomatis; apply perubahan kode tetap manual.',
    },
    {
      id: 'auto',
      label: 'Auto (Full)',
      shortCode: 'A',
      btnClass: 'lfb-icon-btn lfb-btn-success',
      desc: 'Eksplorasi & apply patch/file otomatis dengan Checkpoint + tombol Undo cepat.',
    },
  ];

  function createSvgIcon(shapes) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    for (const shape of shapes) {
      const node = document.createElementNS(SVG_NS, shape.tag);
      for (const [k, v] of Object.entries(shape)) {
        if (k === 'tag') continue;
        node.setAttribute(k, String(v));
      }
      svg.appendChild(node);
    }
    return svg;
  }

  const ICONS = {
    chevronUp: () =>
      createSvgIcon([{ tag: 'polyline', points: '18 15 12 9 6 15' }]),

    folder: () =>
      createSvgIcon([
        {
          tag: 'path',
          d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z',
        },
      ]),

    initChat: () =>
      createSvgIcon([
        {
          tag: 'path',
          d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
        },
        { tag: 'line', x1: '12', y1: '7', x2: '12', y2: '13' },
        { tag: 'line', x1: '9', y1: '10', x2: '15', y2: '10' },
      ]),

    explore: () =>
      createSvgIcon([
        { tag: 'circle', cx: '11', cy: '11', r: '7' },
        { tag: 'line', x1: '21', y1: '21', x2: '16.65', y2: '16.65' },
      ]),

    terminal: () =>
      createSvgIcon([
        { tag: 'polyline', points: '4 17 10 11 4 5' },
        { tag: 'line', x1: '12', y1: '19', x2: '20', y2: '19' },
      ]),

    sync: () =>
      createSvgIcon([
        { tag: 'path', d: 'M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' },
        { tag: 'polyline', points: '3 3 3 8 8 8' },
        { tag: 'path', d: 'M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16' },
        { tag: 'polyline', points: '16 16 21 16 21 21' },
      ]),

    agent: () =>
      createSvgIcon([
        { tag: 'rect', x: '3', y: '10', width: '18', height: '10', rx: '2' },
        { tag: 'circle', cx: '12', cy: '5', r: '2' },
        { tag: 'line', x1: '12', y1: '7', x2: '12', y2: '10' },
        { tag: 'line', x1: '9', y1: '15', x2: '9.01', y2: '15' },
        { tag: 'line', x1: '15', y1: '15', x2: '15.01', y2: '15' },
      ]),

    stop: () =>
      createSvgIcon([
        {
          tag: 'rect',
          x: '6',
          y: '6',
          width: '12',
          height: '12',
          rx: '2',
          fill: 'currentColor',
        },
      ]),
  };

  let dockEl = null;
  let toggleBtnRef = null;
  let toggleTipRef = null;

  let folderBtnRef = null;
  let folderTipRef = null;

  let initChatBtnRef = null;
  let initChatTipRef = null;

  let exploreBtnRef = null;
  let exploreTipRef = null;

  let terminalBtnRef = null;
  let terminalDotRef = null;
  let terminalTipRef = null;

  let syncBtnRef = null;
  let syncBadgeRef = null;
  let syncTipRef = null;

  let agentWrapRef = null;
  let agentBtnRef = null;
  let agentBadgeRef = null;
  let agentTipRef = null;
  let agentMenuRef = null;

  let stopBgBtnRef = null;
  let stopBgBadgeRef = null;
  let stopBgTipRef = null;

  function setLockedState(btn, isLocked) {
    if (!btn) return;
    btn.classList.toggle('lfb-is-disabled', isLocked);
    btn.setAttribute('aria-disabled', isLocked ? 'true' : 'false');
    btn.tabIndex = isLocked ? -1 : 0;
  }

  function renderAgentMenu() {
    if (!agentMenuRef || !agentWrapRef) return;
    const { el, showToast } = LFB.dom;
    const st = LFB.state;
    const isOpen = st.agentMenuOpen && st.dockExpanded && Boolean(st.rootDirHandle);

    agentMenuRef.style.display = isOpen ? 'flex' : 'none';
    agentWrapRef.classList.toggle('lfb-agent-open', isOpen);
    agentMenuRef.replaceChildren();

    agentMenuRef.appendChild(
      el('div', { className: 'lfb-agent-menu-title', textContent: 'Pilih Mode Agent' })
    );

    for (const mode of AGENT_MODES) {
      const isActive = st.agentMode === mode.id;
      const headChildren = [el('span', { textContent: mode.label })];
      if (isActive) {
        headChildren.push(
          el('span', { className: 'lfb-badge lfb-badge-clean', textContent: 'AKTIF' })
        );
      }

      const optBtn = el(
        'button',
        {
          type: 'button',
          className: isActive
            ? 'lfb-agent-option lfb-agent-option-active'
            : 'lfb-agent-option',
          onClick: (e) => {
            e.stopPropagation();
            const prevMode = st.agentMode;
            st.agentMode = mode.id;
            st.agentMenuOpen = false;
            st.consecutiveAutoSteps = 0;

            if (mode.id === 'auto' && prevMode !== 'auto') {
              LFB.ui.codebar.markExistingResponsesAsSeenForAutoApply();
            }

            update();
            LFB.ui.codebar.enhanceAll();
            showToast(`Mode Agent: ${mode.label} — ${mode.desc}`, 'info');
          },
        },
        [
          el('div', { className: 'lfb-agent-option-head' }, headChildren),
          el('div', { className: 'lfb-agent-option-desc', textContent: mode.desc }),
        ]
      );

      agentMenuRef.appendChild(optBtn);
    }
  }

  function update() {
    const st = LFB.state;
    const hasFolder = Boolean(st.rootDirHandle);
    const pendingCount = LFB.sync.getPendingChangeCount();
    const bgCount = Array.isArray(st.companion.bgProcesses)
      ? st.companion.bgProcesses.length
      : 0;

    if (!hasFolder) {
      st.agentMenuOpen = false;
    }

    if (dockEl && toggleBtnRef && toggleTipRef) {
      toggleBtnRef.classList.toggle('lfb-dock-toggle-connected', hasFolder);

      if (st.dockExpanded) {
        dockEl.classList.remove('lfb-dock-collapsed');
        toggleTipRef.textContent = 'Tutup Menu';
        toggleBtnRef.setAttribute('aria-expanded', 'true');
        toggleBtnRef.classList.remove('lfb-dock-toggle-dot');
      } else {
        dockEl.classList.add('lfb-dock-collapsed');
        st.agentMenuOpen = false;
        toggleTipRef.textContent = hasFolder
          ? `Terhubung: ${st.rootDirHandle.name}`
          : 'Buka Local Bridge';
        toggleBtnRef.setAttribute('aria-expanded', 'false');
        if (hasFolder && ((st.autoSyncEnabled && pendingCount > 0) || bgCount > 0)) {
          toggleBtnRef.classList.add('lfb-dock-toggle-dot');
        } else {
          toggleBtnRef.classList.remove('lfb-dock-toggle-dot');
        }
      }
    }

    // 1. Folder button (selalu bisa diklik)
    if (folderBtnRef && folderTipRef) {
      if (hasFolder) {
        folderBtnRef.className = 'lfb-icon-btn lfb-btn-success';
        folderTipRef.textContent = `Terhubung: ${st.rootDirHandle.name} (Ganti)`;
      } else if (st.savedDirHandle) {
        folderBtnRef.className = 'lfb-icon-btn lfb-btn-warn';
        folderTipRef.textContent = `Hubungkan Ulang: ${st.savedDirHandle.name}`;
      } else {
        folderBtnRef.className = 'lfb-icon-btn lfb-btn-primary';
        folderTipRef.textContent = 'Pilih Folder Proyek';
      }
    }

    // 2. Init Chat
    if (initChatBtnRef && initChatTipRef) {
      setLockedState(initChatBtnRef, !hasFolder);
      initChatTipRef.textContent = hasFolder ? 'Init Chat' : 'Init Chat (Pilih folder dulu)';
    }

    // 3. Explore / Grep
    if (exploreBtnRef && exploreTipRef) {
      setLockedState(exploreBtnRef, !hasFolder);
      exploreTipRef.textContent = hasFolder
        ? 'Explore / Grep'
        : 'Explore / Grep (Pilih folder dulu)';
    }

    // 4. Terminal
    if (terminalBtnRef && terminalDotRef && terminalTipRef) {
      setLockedState(terminalBtnRef, !hasFolder);
      terminalDotRef.className =
        hasFolder && st.companion.online
          ? 'lfb-icon-dot lfb-icon-dot-online'
          : 'lfb-icon-dot';
      terminalTipRef.textContent = !hasFolder
        ? 'Terminal (Pilih folder dulu)'
        : st.companion.online
          ? 'Terminal (Online)'
          : 'Terminal (Offline)';
    }

    // 5. Sync & Checkpoints
    if (syncBtnRef && syncBadgeRef && syncTipRef) {
      if (!hasFolder) {
        syncBtnRef.className = 'lfb-icon-btn';
        setLockedState(syncBtnRef, true);
        syncBadgeRef.style.display = 'none';
        syncTipRef.textContent = 'Sync (Pilih folder dulu)';
      } else {
        const total = st.watchedFiles.size;
        if (!st.autoSyncEnabled) {
          syncBtnRef.className = 'lfb-icon-btn';
          syncBadgeRef.style.display = 'none';
          syncTipRef.textContent = `Sync: OFF (${total})`;
        } else if (pendingCount > 0) {
          syncBtnRef.className = 'lfb-icon-btn lfb-btn-warn';
          syncBadgeRef.style.display = 'inline-block';
          syncBadgeRef.textContent = pendingCount > 99 ? '99+' : String(pendingCount);
          syncTipRef.textContent = `Sync (${pendingCount} berubah)`;
        } else {
          syncBtnRef.className = 'lfb-icon-btn';
          syncBadgeRef.style.display = 'none';
          syncTipRef.textContent = `Sync (${total} dipantau)`;
        }
        setLockedState(syncBtnRef, false);
      }
    }

    // 6. Agent Mode
    if (agentBtnRef && agentBadgeRef && agentTipRef) {
      if (!hasFolder) {
        agentBtnRef.className = 'lfb-icon-btn';
        setLockedState(agentBtnRef, true);
        agentBadgeRef.textContent = 'M';
        agentTipRef.textContent = 'Agent (Pilih folder dulu)';
      } else {
        const activeMode = AGENT_MODES.find((m) => m.id === st.agentMode) || AGENT_MODES[0];
        agentBtnRef.className = activeMode.btnClass;
        setLockedState(agentBtnRef, false);
        agentBadgeRef.textContent = activeMode.shortCode;
        agentTipRef.textContent = `Agent: ${activeMode.label}`;
      }
    }

    renderAgentMenu();

    // 7. Stop Service (hanya tampil saat folder terhubung & ada service aktif)
    if (stopBgBtnRef && stopBgBadgeRef && stopBgTipRef) {
      if (hasFolder && bgCount > 0) {
        stopBgBtnRef.style.display = 'inline-flex';
        stopBgBadgeRef.textContent = String(bgCount);
        stopBgTipRef.textContent = `Stop Service (${bgCount} aktif)`;
      } else {
        stopBgBtnRef.style.display = 'none';
      }
    }
  }

  function mount() {
    if (document.getElementById('lfb-dock')) return;
    const { el, showToast } = LFB.dom;

    // 1. Folder
    folderTipRef = el('span', { className: 'lfb-tooltip', textContent: 'Pilih Folder Proyek' });
    folderBtnRef = el(
      'button',
      {
        type: 'button',
        className: 'lfb-icon-btn lfb-btn-primary',
        'aria-label': 'Pilih Folder Proyek',
        onClick: async (e) => {
          try {
            if (!LFB.state.rootDirHandle && LFB.state.savedDirHandle && !e.shiftKey) {
              await LFB.fs.ensureDirectoryAccess();
              showToast(`Terhubung kembali ke folder: ${LFB.state.rootDirHandle.name}`, 'ok');
            } else {
              await LFB.fs.connectNewFolder();
              showToast(`Terhubung ke folder: ${LFB.state.rootDirHandle.name}`, 'ok');
            }
          } catch (err) {
            if (err.name !== 'AbortError') showToast(err.message, 'err');
          }
        },
      },
      [ICONS.folder(), folderTipRef]
    );

    // 2. Init Chat
    initChatTipRef = el('span', { className: 'lfb-tooltip', textContent: 'Init Chat' });
    initChatBtnRef = el(
      'button',
      {
        type: 'button',
        className: 'lfb-icon-btn',
        'aria-label': 'Init Chat',
        onClick: () => {
          if (!LFB.state.rootDirHandle) return;
          LFB.gemini.handleInitChatClick();
        },
      },
      [ICONS.initChat(), initChatTipRef]
    );

    // 3. Explore / Grep
    exploreTipRef = el('span', { className: 'lfb-tooltip', textContent: 'Explore / Grep' });
    exploreBtnRef = el(
      'button',
      {
        type: 'button',
        className: 'lfb-icon-btn',
        'aria-label': 'Explore / Grep',
        onClick: () => {
          if (!LFB.state.rootDirHandle) return;
          LFB.ui.explore.open();
        },
      },
      [ICONS.explore(), exploreTipRef]
    );

    // 4. Terminal
    terminalDotRef = el('span', { className: 'lfb-icon-dot' });
    terminalTipRef = el('span', { className: 'lfb-tooltip', textContent: 'Terminal' });
    terminalBtnRef = el(
      'button',
      {
        type: 'button',
        className: 'lfb-icon-btn',
        'aria-label': 'Terminal',
        onClick: () => {
          if (!LFB.state.rootDirHandle) return;
          LFB.ui.terminalModal.open();
        },
      },
      [ICONS.terminal(), terminalDotRef, terminalTipRef]
    );

    // 5. Sync & Checkpoints
    syncBadgeRef = el('span', {
      className: 'lfb-icon-badge',
      style: { display: 'none' },
    });
    syncTipRef = el('span', { className: 'lfb-tooltip', textContent: 'Sync & Checkpoints' });
    syncBtnRef = el(
      'button',
      {
        type: 'button',
        className: 'lfb-icon-btn',
        'aria-label': 'Sync & Checkpoints',
        onClick: () => {
          if (!LFB.state.rootDirHandle) return;
          LFB.ui.syncModal.open();
        },
      },
      [ICONS.sync(), syncBadgeRef, syncTipRef]
    );

    // 6. Agent Mode
    agentBadgeRef = el('span', {
      className: 'lfb-icon-badge lfb-icon-badge-mode',
      textContent: 'M',
    });
    agentTipRef = el('span', { className: 'lfb-tooltip', textContent: 'Agent: Manual' });
    agentBtnRef = el(
      'button',
      {
        type: 'button',
        className: 'lfb-icon-btn',
        'aria-label': 'Mode Agent',
        onClick: (e) => {
          e.stopPropagation();
          if (!LFB.state.rootDirHandle) return;
          LFB.state.agentMenuOpen = !LFB.state.agentMenuOpen;
          renderAgentMenu();
        },
      },
      [ICONS.agent(), agentBadgeRef, agentTipRef]
    );

    agentMenuRef = el('div', {
      className: 'lfb-agent-menu',
      style: { display: 'none' },
    });

    agentWrapRef = el('div', { className: 'lfb-agent-wrap' }, [
      agentMenuRef,
      agentBtnRef,
    ]);

    // 7. Stop Service
    stopBgBadgeRef = el('span', {
      className: 'lfb-icon-badge lfb-icon-badge-danger',
      textContent: '0',
    });
    stopBgTipRef = el('span', { className: 'lfb-tooltip', textContent: 'Stop Service' });
    stopBgBtnRef = el(
      'button',
      {
        type: 'button',
        className: 'lfb-icon-btn lfb-btn-danger',
        'aria-label': 'Stop Service',
        style: { display: 'none' },
        onClick: async () => {
          if (!LFB.state.rootDirHandle) return;
          stopBgBtnRef.disabled = true;
          try {
            const res = await LFB.tools.stopCompanionBg(null);
            showToast(`Berhasil menghentikan ${res.stopped || 0} service.`, 'ok');
          } catch (err) {
            showToast(err.message, 'err');
          } finally {
            stopBgBtnRef.disabled = false;
          }
        },
      },
      [ICONS.stop(), stopBgBadgeRef, stopBgTipRef]
    );

    const contentWrap = el('div', { className: 'lfb-dock-content' }, [
      stopBgBtnRef,
      folderBtnRef,
      initChatBtnRef,
      exploreBtnRef,
      terminalBtnRef,
      syncBtnRef,
      agentWrapRef,
    ]);

    toggleTipRef = el('span', { className: 'lfb-tooltip', textContent: 'Buka Local Bridge' });
    toggleBtnRef = el(
      'button',
      {
        type: 'button',
        className: 'lfb-dock-toggle',
        'aria-label': 'Toggle Gemini Local File Bridge',
        'aria-expanded': 'false',
        onClick: () => {
          LFB.state.dockExpanded = !LFB.state.dockExpanded;
          if (!LFB.state.dockExpanded) LFB.state.agentMenuOpen = false;
          update();
        },
      },
      [ICONS.chevronUp(), toggleTipRef]
    );

    dockEl = el('div', { id: 'lfb-dock', className: 'lfb-dock lfb-dock-collapsed' }, [
      contentWrap,
      toggleBtnRef,
    ]);

    document.addEventListener('click', (e) => {
      if (LFB.state.agentMenuOpen && !agentWrapRef.contains(e.target)) {
        LFB.state.agentMenuOpen = false;
        renderAgentMenu();
      }
    });

    document.body.appendChild(dockEl);
    update();
  }

  LFB.ui.dock = { mount, update };
})();