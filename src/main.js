(() => {
  'use strict';

  if (window.__GEMINI_LOCAL_BRIDGE_V3_4__) return;
  window.__GEMINI_LOCAL_BRIDGE_V3_4__ = true;

  const LFB = window.LFB;

  function isIgnoredMutationTarget(node) {
    const elem = node && node.nodeType === 1 ? node : node && node.parentElement;
    if (!elem || !elem.closest) return false;
    return Boolean(
      elem.closest(
        'rich-textarea, .ql-editor, [contenteditable="true"], input-area-v2, #lfb-dock, .lfb-agent-menu, .lfb-overlay, #lfb-toast-wrap, .lfb-code-bar, .lfb-apply-all-bar'
      )
    );
  }

  LFB.ui.dock.mount();
  LFB.storage.loadCompanionConfig().then(async () => {
    await LFB.storage.initSavedFolderHandle();
    if (LFB.state.companion.token) {
      await LFB.tools.pingCompanionServer();
    }
  });
  LFB.ui.codebar.enhanceAll();
  LFB.gemini.setupSubmitInterceptors();

  let debounceTimer = null;
  const observer = new MutationObserver((mutations) => {
    const relevant = mutations.some((m) => !isIgnoredMutationTarget(m.target));
    if (!relevant) return;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => LFB.ui.codebar.enhanceAll(), 250);
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  window.addEventListener('focus', () => {
    LFB.sync.pollProjectChanges();
    if (LFB.state.companion.token) {
      LFB.tools.pingCompanionServer();
    }
  });

  setInterval(() => {
    LFB.gemini.checkChatNavigation();
    LFB.sync.pollProjectChanges();
    LFB.tools.checkAutoAgentToolLoop();
    LFB.ui.codebar.checkAutoApplyLoop();
  }, LFB.config.POLL_INTERVAL_MS);
})();