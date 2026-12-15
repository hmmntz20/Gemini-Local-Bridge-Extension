(() => {
  'use strict';

  const LFB = window.LFB;

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, val] of Object.entries(attrs)) {
      if (key === 'className') {
        node.className = val;
      } else if (key === 'textContent') {
        node.textContent = val;
      } else if (key === 'style' && typeof val === 'object') {
        Object.assign(node.style, val);
      } else if (key.startsWith('on') && typeof val === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), val);
      } else if (val !== undefined && val !== null) {
        node.setAttribute(key, String(val));
      }
    }
    const list = Array.isArray(children) ? children : [children];
    for (const child of list) {
      if (child === null || child === undefined) continue;
      node.appendChild(
        typeof child === 'string' ? document.createTextNode(child) : child
      );
    }
    return node;
  }

  function showToast(message, type = 'info', options = {}) {
    let wrap = document.getElementById('lfb-toast-wrap');
    if (!wrap) {
      wrap = el('div', { id: 'lfb-toast-wrap', className: 'lfb-toast-wrap' });
      document.body.appendChild(wrap);
    }
    const cls =
      type === 'ok'
        ? 'lfb-toast lfb-toast-ok'
        : type === 'err'
          ? 'lfb-toast lfb-toast-err'
          : type === 'warn'
            ? 'lfb-toast lfb-toast-warn'
            : 'lfb-toast';

    const children = [el('span', { textContent: message })];

    if (options && options.actionLabel && typeof options.onAction === 'function') {
      const actionBtn = el('button', {
        className: 'lfb-btn lfb-btn-sm lfb-btn-warn',
        textContent: options.actionLabel,
        onClick: async () => {
          actionBtn.disabled = true;
          try {
            await options.onAction();
          } finally {
            toast.remove();
          }
        },
      });
      children.push(actionBtn);
    }

    const toast = el('div', { className: cls }, children);
    wrap.appendChild(toast);

    const duration = Number(options && options.durationMs) || 4500;
    setTimeout(() => {
      if (toast.isConnected) toast.remove();
    }, duration);
  }

  LFB.dom = { el, showToast };
})();