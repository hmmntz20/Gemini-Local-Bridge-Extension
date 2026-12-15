(() => {
  'use strict';

  const LFB = (window.LFB = window.LFB || {});

  LFB.config = {
    DB_NAME: 'lfb-agentic-db',
    DB_STORE: 'handles',
    DB_KEY_ROOT: 'rootDirHandle',

    RULES_FILENAME: '.lfb-rules.md',
    TERMINAL_LOG_FILENAME: '.lfb-terminal.log',

    DEFAULT_SERVER_URL: 'http://127.0.0.1:4321',
    POLL_INTERVAL_MS: 2000,
    MAX_AUTO_AGENT_STEPS: 4,
    TOOL_STABLE_DELAY_MS: 1800,
    AUTO_APPLY_STABLE_DELAY_MS: 2000,
    AUTO_READ_MAX_LINES: 350,
    AUTO_READ_MAX_FILES: 2,

    READ_ONLY_TOOLS: new Set([
      'LIST_DIR',
      'GREP',
      'OUTLINE',
      'READ_LINES',
      'READ_FILE',
      'READ_TERMINAL',
    ]),

    WRITE_TOOLS: new Set([
      'DELETE_FILE',
      'RENAME_FILE',
    ]),

    CMD_TOOLS: new Set([
      'RUN_CMD',
      'RUN_BG',
    ]),

    SAFE_AUTO_CMD_PATTERNS: [
      /^npx\s+tsc\b/i,
      /^npm\s+run\s+(lint|typecheck|check|test|build)\b/i,
      /^git\s+(status|diff|log|branch)\b/i,
      /^(ls|dir|pwd|node\s+-v|npm\s+-v)\b/i,
    ],
  };
})();