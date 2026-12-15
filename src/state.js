(() => {
  'use strict';

  const LFB = window.LFB;

  LFB.state = {
    rootDirHandle: null,
    savedDirHandle: null,

    dockExpanded: false,
    agentMenuOpen: false,
    // 'manual' | 'semiauto' | 'auto'
    agentMode: 'manual',
    autoSyncEnabled: true,
    consecutiveAutoSteps: 0,

    isProgrammaticSubmit: false,
    isCheckingWatchlist: false,
    isAutoApplying: false,
    lastKnownPathname: window.location.pathname,

    companion: {
      url: LFB.config.DEFAULT_SERVER_URL,
      token: '',
      online: false,
      cwd: '',
      bgProcesses: [],
    },

    watchedFiles: new Map(),
    knownProjectFiles: new Map(),
    pendingNewPaths: new Set(),
    pendingModifiedPaths: new Set(),
    pendingDeletedPaths: new Set(),

    undoHistory: new Map(),
    checkpoints: [],

    trackedBars: new WeakMap(),
    executedToolBlocks: new WeakSet(),
    appliedCodeBlocks: new WeakSet(),
    appliedContainers: new WeakSet(),
    autoApplySkippedContainers: new WeakSet(),
    toolStabilityState: new WeakMap(),
    autoApplyStabilityState: new WeakMap(),
  };

  LFB.ui = LFB.ui || {};
})();