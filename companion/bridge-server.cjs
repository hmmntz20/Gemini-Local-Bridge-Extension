'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const args = process.argv.slice(2);
function getArg(name) {
  const prefix = `--${name}=`;
  const found = args.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
}

const PORT = parseInt(getArg('port') || process.env.LFB_PORT || '4321', 10);
let currentCwd = path.resolve(getArg('cwd') || process.cwd());
const TOKEN_FILE = path.join(__dirname, '.lfb-token');
const MAX_OUTPUT_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 25000;
const MAX_TIMEOUT_MS = 60000;

const SKIP_SEARCH_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  'dist',
  'build',
  'out',
  'appdata',
  'application data',
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  '$recycle.bin',
  'system volume information',
  'perflogs',
  '.cache',
  '.npm',
  '.nvm',
  '.vscode',
  '.cursor',
  '.gradle',
  '.m2',
  'library',
  'pictures',
  'videos',
  'music',
  'onedrivetemp',
  '__pycache__',
  '.venv',
  'venv',
]);

const bgProcesses = new Map();

function getBgProcessList() {
  return Array.from(bgProcesses.values()).map((p) => ({
    pid: p.pid,
    command: p.command,
    cwd: p.cwd,
    startedAt: p.startedAt,
  }));
}

function loadOrCreateToken() {
  const explicit = getArg('token') || process.env.LFB_TOKEN;
  if (explicit && explicit.trim()) return explicit.trim();
  try {
    if (fs.existsSync(TOKEN_FILE)) {
      const saved = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
      if (saved) return saved;
    }
  } catch {
    // Lanjut buat token baru
  }
  const generated = crypto.randomBytes(18).toString('hex');
  try {
    fs.writeFileSync(TOKEN_FILE, generated, { mode: 0o600 });
  } catch {
    // Tetap pakai token di memori
  }
  return generated;
}

const AUTH_TOKEN = loadOrCreateToken();

function stripAnsi(str) {
  return String(str || '').replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '');
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 64) {
        reject(new Error('Body terlalu besar.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('JSON tidak valid.'));
      }
    });
    req.on('error', reject);
  });
}

function scoreFolderFingerprint(dirPath, sampleEntries) {
  if (!Array.isArray(sampleEntries) || sampleEntries.length === 0) return 0.5;
  let hits = 0;
  for (const name of sampleEntries) {
    try {
      if (fs.existsSync(path.join(dirPath, name))) hits++;
    } catch {
      // Abaikan
    }
  }
  return hits / sampleEntries.length;
}

function resolveFolderPath(folderName, sampleEntries = []) {
  if (!folderName || typeof folderName !== 'string') return null;
  const targetLower = folderName.trim().toLowerCase();
  if (!targetLower) return null;

  if (path.basename(currentCwd).toLowerCase() === targetLower) {
    const score = scoreFolderFingerprint(currentCwd, sampleEntries);
    if (score >= 0.7 || sampleEntries.length === 0) return currentCwd;
  }

  const home = os.homedir();
  const seedList = [];

  let p = currentCwd;
  for (let i = 0; i < 4; i++) {
    const parent = path.dirname(p);
    if (!parent || parent === p) break;
    seedList.push({ dir: parent, maxDepth: 3 });
    p = parent;
  }

  const commonUserDirs = [
    path.join(home, 'Documents'),
    path.join(home, 'Desktop'),
    path.join(home, 'Projects'),
    path.join(home, 'projects'),
    path.join(home, 'Dev'),
    path.join(home, 'dev'),
    path.join(home, 'Workspace'),
    path.join(home, 'workspace'),
    path.join(home, 'Code'),
    path.join(home, 'Repos'),
    path.join(home, 'source', 'repos'),
    path.join(home, 'Downloads'),
    home,
  ];

  for (const d of commonUserDirs) {
    seedList.push({ dir: d, maxDepth: d === home ? 2 : 3 });
  }

  if (process.platform === 'win32') {
    for (const letter of ['C', 'D', 'E', 'F']) {
      seedList.push({ dir: `${letter}:\\`, maxDepth: 2 });
    }
  }

  const visited = new Set();
  const queue = [];
  for (const item of seedList) {
    try {
      const resolved = path.resolve(item.dir);
      const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
      if (visited.has(key)) continue;
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        visited.add(key);
        queue.push({ dir: resolved, depth: 0, maxDepth: item.maxDepth });
      }
    } catch {
      // Abaikan drive/folder yang tidak dapat diakses
    }
  }

  const deadline = Date.now() + 2500;
  let bestMatch = null;
  let bestScore = 0;

  while (queue.length > 0 && Date.now() < deadline) {
    const { dir, depth, maxDepth } = queue.shift();

    if (path.basename(dir).toLowerCase() === targetLower) {
      const score = scoreFolderFingerprint(dir, sampleEntries);
      if (score > bestScore) {
        bestScore = score;
        bestMatch = dir;
        if (score >= 0.99 && sampleEntries.length >= 2) {
          return bestMatch;
        }
      }
    }

    if (depth >= maxDepth) continue;

    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const lower = entry.name.toLowerCase();
      if (SKIP_SEARCH_DIRS.has(lower)) continue;
      if (lower.startsWith('.') && lower !== targetLower) continue;

      const nextDir = path.join(dir, entry.name);
      const key = process.platform === 'win32' ? nextDir.toLowerCase() : nextDir;
      if (visited.has(key)) continue;
      visited.add(key);

      if (lower === targetLower) {
        const score = scoreFolderFingerprint(nextDir, sampleEntries);
        if (score > bestScore) {
          bestScore = score;
          bestMatch = nextDir;
          if (score >= 0.99 && sampleEntries.length >= 2) {
            return bestMatch;
          }
        }
      }

      queue.push({ dir: nextDir, depth: depth + 1, maxDepth });
    }
  }

  if (bestMatch && (sampleEntries.length === 0 || bestScore >= 0.6)) {
    return bestMatch;
  }
  return null;
}

function killProcessTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
    } else {
      process.kill(pid, 'SIGTERM');
    }
  } catch {
    // Proses mungkin sudah berhenti
  }
}

function stopAllBgProcesses(reason = '') {
  let stopped = 0;
  for (const [pid, info] of bgProcesses.entries()) {
    console.log(`[STOP-BG${reason ? `:${reason}` : ''}] PID ${pid}: ${info.command}`);
    killProcessTree(pid);
    bgProcesses.delete(pid);
    stopped++;
  }
  return stopped;
}

function isSamePath(a, b) {
  const normA = path.resolve(a || '');
  const normB = path.resolve(b || '');
  return process.platform === 'win32'
    ? normA.toLowerCase() === normB.toLowerCase()
    : normA === normB;
}

function runBackgroundCommand(command, startupWaitMs = 4000) {
  return new Promise((resolve) => {
    const normalizedCmd = command.trim().toLowerCase();
    for (const [oldPid, info] of bgProcesses.entries()) {
      if (info.command.trim().toLowerCase() === normalizedCmd) {
        console.log(`[STOP-DUPLICATE] PID ${oldPid}: ${info.command}`);
        killProcessTree(oldPid);
        bgProcesses.delete(oldPid);
      }
    }

    const startTime = Date.now();
    const logFile = path.join(currentCwd, '.lfb-terminal.log');
    let logStream = null;
    try {
      logStream = fs.createWriteStream(logFile, { flags: 'w' });
    } catch {
      logStream = null;
    }

    const child = spawn(command, {
      cwd: currentCwd,
      shell: true,
      windowsHide: true,
      env: process.env,
    });

    if (child.pid) {
      bgProcesses.set(child.pid, {
        pid: child.pid,
        command,
        cwd: currentCwd,
        startedAt: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        child,
      });
    }

    let stdout = '';
    let stderr = '';
    let settled = false;
    let exited = false;
    let exitCode = null;
    let readyTimer = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(maxTimer);
      clearTimeout(readyTimer);
      resolve({
        ok: true,
        background: true,
        pid: child.pid || null,
        running: !exited,
        exitCode: exited ? exitCode : 0,
        timedOut: false,
        durationMs: Date.now() - startTime,
        stdout: stripAnsi(stdout).trimEnd(),
        stderr: stripAnsi(stderr).trimEnd(),
        bgProcesses: getBgProcessList(),
      });
    };

    const appendAndLog = (text, isErr) => {
      if (logStream) logStream.write(stripAnsi(text));
      if (!settled) {
        if (isErr && stderr.length < MAX_OUTPUT_BYTES) {
          stderr += text.slice(0, MAX_OUTPUT_BYTES - stderr.length);
        } else if (!isErr && stdout.length < MAX_OUTPUT_BYTES) {
          stdout += text.slice(0, MAX_OUTPUT_BYTES - stdout.length);
        }
        if (/localhost:|127\.0\.0\.1:|ready in|listening on/i.test(text) && !readyTimer) {
          readyTimer = setTimeout(finish, 700);
        }
      }
    };

    child.stdout.on('data', (chunk) => appendAndLog(chunk.toString('utf8'), false));
    child.stderr.on('data', (chunk) => appendAndLog(chunk.toString('utf8'), true));

    const maxTimer = setTimeout(finish, Math.min(10000, Math.max(1500, startupWaitMs)));

    child.on('error', (err) => {
      exited = true;
      exitCode = -1;
      stderr += err.message;
      if (child.pid) bgProcesses.delete(child.pid);
      if (logStream) logStream.end();
      finish();
    });

    child.on('close', (code) => {
      exited = true;
      exitCode = code === null ? -1 : code;
      if (child.pid) bgProcesses.delete(child.pid);
      if (logStream) logStream.end();
      finish();
    });
  });
}

function runCommand(command, timeoutMs) {
  return new Promise((resolve) => {
    const startTime = Date.now();
    const safeTimeout = Math.min(
      MAX_TIMEOUT_MS,
      Math.max(1000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS)
    );

    const child = spawn(command, {
      cwd: currentCwd,
      shell: true,
      windowsHide: true,
      env: process.env,
    });

    let stdout = '';
    let stderr = '';
    let truncated = false;
    let timedOut = false;

    const append = (target, chunk) => {
      const text = chunk.toString('utf8');
      if (target.length + text.length > MAX_OUTPUT_BYTES) {
        truncated = true;
        return target + text.slice(0, Math.max(0, MAX_OUTPUT_BYTES - target.length));
      }
      return target + text;
    };

    child.stdout.on('data', (chunk) => {
      stdout = append(stdout, chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr = append(stderr, chunk);
    });

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child.pid);
    }, safeTimeout);

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        background: false,
        exitCode: -1,
        timedOut,
        truncated,
        durationMs: Date.now() - startTime,
        stdout: stripAnsi(stdout),
        stderr: stripAnsi(stderr || err.message),
      });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        ok: true,
        background: false,
        exitCode: code === null ? -1 : code,
        timedOut,
        truncated,
        durationMs: Date.now() - startTime,
        stdout: stripAnsi(stdout).trimEnd(),
        stderr: stripAnsi(stderr).trimEnd(),
      });
    });
  });
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin || '';
  if (
    origin &&
    !origin.startsWith('chrome-extension://') &&
    !origin.startsWith('extension://')
  ) {
    return sendJson(res, 403, { ok: false, error: 'Origin tidak diizinkan.' });
  }

  const providedToken = req.headers['x-lfb-token'] || '';
  if (providedToken !== AUTH_TOKEN) {
    return sendJson(res, 401, { ok: false, error: 'Token tidak cocok (X-LFB-Token).' });
  }

  if (req.method === 'GET' && req.url === '/health') {
    return sendJson(res, 200, {
      ok: true,
      cwd: currentCwd,
      platform: process.platform,
      nodeVersion: process.version,
      bgRunning: bgProcesses.size,
      bgProcesses: getBgProcessList(),
    });
  }

  if (req.method === 'POST' && req.url === '/set-cwd') {
    try {
      const body = await readJsonBody(req);
      const rawDir = typeof body.cwd === 'string' ? body.cwd.trim().replace(/^["']|["']$/g, '') : '';
      if (!rawDir) {
        return sendJson(res, 400, { ok: false, error: 'Path folder kosong.' });
      }
      const resolved = path.resolve(rawDir);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        return sendJson(res, 400, { ok: false, error: `Folder tidak ditemukan: ${resolved}` });
      }
      let stoppedBg = 0;
      if (!isSamePath(resolved, currentCwd)) {
        stoppedBg = stopAllBgProcesses('CHANGE_CWD');
      }
      currentCwd = resolved;
      console.log(`[CWD] Diubah ke: ${currentCwd}`);
      return sendJson(res, 200, {
        ok: true,
        cwd: currentCwd,
        stoppedBg,
        bgProcesses: getBgProcessList(),
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === 'POST' && req.url === '/resolve-cwd') {
    try {
      const body = await readJsonBody(req);
      const found = resolveFolderPath(body.folderName, body.sampleEntries || []);
      let stoppedBg = 0;
      if (found) {
        if (!isSamePath(found, currentCwd)) {
          stoppedBg = stopAllBgProcesses('SWITCH_PROJECT');
        }
        currentCwd = found;
        console.log(`[CWD] Auto-deteksi berhasil: ${currentCwd}`);
        return sendJson(res, 200, {
          ok: true,
          found: true,
          cwd: currentCwd,
          stoppedBg,
          bgProcesses: getBgProcessList(),
        });
      }
      return sendJson(res, 200, {
        ok: true,
        found: false,
        cwd: currentCwd,
        stoppedBg: 0,
        bgProcesses: getBgProcessList(),
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === 'POST' && req.url === '/exec') {
    try {
      const body = await readJsonBody(req);
      const command = typeof body.command === 'string' ? body.command.trim() : '';
      if (!command) {
        return sendJson(res, 400, { ok: false, error: 'Perintah (command) kosong.' });
      }
      if (body.background) {
        console.log(`[EXEC-BG] (${currentCwd}) ${command}`);
        const result = await runBackgroundCommand(command, body.startupWaitMs || 4000);
        return sendJson(res, 200, result);
      }
      console.log(`[EXEC] (${currentCwd}) ${command}`);
      const result = await runCommand(command, body.timeoutMs);
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === 'POST' && req.url === '/stop-bg') {
    try {
      const body = await readJsonBody(req);
      const targetPid = body && body.pid ? Number(body.pid) : null;
      let stopped = 0;

      if (targetPid) {
        if (bgProcesses.has(targetPid)) {
          const info = bgProcesses.get(targetPid);
          console.log(`[STOP-BG] PID ${targetPid}: ${info.command}`);
          killProcessTree(targetPid);
          bgProcesses.delete(targetPid);
          stopped = 1;
        }
      } else {
        stopped = stopAllBgProcesses('MANUAL');
      }

      return sendJson(res, 200, {
        ok: true,
        stopped,
        bgProcesses: getBgProcessList(),
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  return sendJson(res, 404, { ok: false, error: 'Endpoint tidak ditemukan.' });
});

process.on('SIGINT', () => {
  stopAllBgProcesses('SIGINT');
  process.exit(0);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('======================================================');
  console.log(' Gemini Local File Bridge — Companion Terminal Server ');
  console.log('======================================================');
  console.log(` URL     : http://127.0.0.1:${PORT}`);
  console.log(` Folder  : ${currentCwd}`);
  console.log(` Token   : ${AUTH_TOKEN}`);
  console.log('======================================================');
});