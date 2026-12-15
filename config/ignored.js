(() => {
  'use strict';

  const LFB = window.LFB;

  LFB.config.IGNORED_DIRS = new Set([
    'node_modules',
    '.git',
    '.next',
    'dist',
    'build',
    'out',
    '.vercel',
    '.turbo',
    'coverage',
    '__pycache__',
    '.venv',
    'venv',
    '.idea',
    '.vscode',
  ]);

  LFB.config.IGNORED_FILES = new Set([
    'package-lock.json',
    'yarn.lock',
    'pnpm-lock.yaml',
    'bun.lockb',
    '.DS_Store',
    'Thumbs.db',
    '.lfb-token',
    LFB.config.TERMINAL_LOG_FILENAME,
  ]);

  LFB.config.BINARY_EXTENSIONS = new Set([
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tiff',
    '.mp4', '.webm', '.mov', '.mp3', '.wav', '.ogg',
    '.pdf', '.zip', '.tar', '.gz', '.rar', '.7z',
    '.woff', '.woff2', '.ttf', '.eot', '.otf',
    '.exe', '.dll', '.so', '.dylib', '.wasm', '.sqlite', '.db',
  ]);
})();