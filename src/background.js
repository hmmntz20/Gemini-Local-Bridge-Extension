'use strict';

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  const baseUrl = String(message.url || 'http://127.0.0.1:4321').replace(/\/+$/, '');
  const token = String(message.token || '');

  function handleFetch(endpoint, options) {
    fetch(`${baseUrl}${endpoint}`, options)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          sendResponse({ ok: false, error: data.error || `HTTP ${res.status}` });
          return;
        }
        sendResponse({ ok: true, data });
      })
      .catch(() => {
        sendResponse({
          ok: false,
          error: 'Companion Server tidak aktif atau tidak dapat dijangkau.',
        });
      });
  }

  if (message.type === 'LFB_PING_SERVER') {
    handleFetch('/health', {
      method: 'GET',
      headers: { 'X-LFB-Token': token },
    });
    return true;
  }

  if (message.type === 'LFB_SET_CWD') {
    handleFetch('/set-cwd', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LFB-Token': token,
      },
      body: JSON.stringify({ cwd: message.cwd }),
    });
    return true;
  }

  if (message.type === 'LFB_RESOLVE_CWD') {
    handleFetch('/resolve-cwd', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LFB-Token': token,
      },
      body: JSON.stringify({
        folderName: message.folderName,
        sampleEntries: message.sampleEntries || [],
      }),
    });
    return true;
  }

  if (message.type === 'LFB_RUN_CMD') {
    handleFetch('/exec', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LFB-Token': token,
      },
      body: JSON.stringify({
        command: message.command,
        timeoutMs: message.timeoutMs || 25000,
        background: Boolean(message.background),
      }),
    });
    return true;
  }

  if (message.type === 'LFB_STOP_BG') {
    handleFetch('/stop-bg', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LFB-Token': token,
      },
      body: JSON.stringify({
        pid: message.pid || null,
      }),
    });
    return true;
  }

  return false;
});