'use strict';

const { app, BrowserWindow, dialog, ipcMain, shell, utilityProcess } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

let mainWindow = null;
let serverProc = null;

function findFreePort(preferred) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.listen(0, '127.0.0.1', () => {
        const addr = fallback.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3001;
        fallback.close(() => resolve(port));
      });
    });
    srv.listen(preferred, '127.0.0.1', () => {
      srv.close(() => resolve(preferred));
    });
  });
}

function waitForHealth(port, timeoutMs = 20000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        res.resume();
        if (res.statusCode === 200) {
          resolve();
        } else if (Date.now() - started > timeoutMs) {
          reject(new Error(`Server health returned ${res.statusCode}`));
        } else {
          setTimeout(check, 250);
        }
      });
      req.on('error', () => {
        if (Date.now() - started > timeoutMs) {
          reject(new Error('Backend server gagal terhubung ke database dalam batas waktu.'));
        } else {
          setTimeout(check, 250);
        }
      });
    };
    check();
  });
}

function httpJson(method, url, body) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method,
        headers: payload
          ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(payload),
            }
          : {},
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk.toString('utf8');
        });
        res.on('end', () => {
          let data = {};
          try {
            data = raw ? JSON.parse(raw) : {};
          } catch {
            data = {};
          }
          resolve({ status: res.statusCode || 0, data });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function resolveUnpackedPath(relPath) {
  const unpacked = path.join(process.resourcesPath, 'app.asar.unpacked', relPath);
  if (fs.existsSync(unpacked)) return unpacked;
  return path.join(__dirname, relPath);
}

function getLaunchDir() {
  return process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
}

function getPortableDataDir() {
  const portableDataDir = path.join(getLaunchDir(), 'data');
  try {
    fs.mkdirSync(portableDataDir, { recursive: true });
    fs.accessSync(portableDataDir, fs.constants.W_OK);
    return portableDataDir;
  } catch {
    return app.getPath('userData');
  }
}

function isLaunchDirWritable() {
  try {
    fs.accessSync(getLaunchDir(), fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveEnvPath() {
  const launchDir = getLaunchDir();
  const execDir = path.dirname(process.execPath);
  const candidates = [
    path.join(launchDir, 'data', '.env'),
    path.join(launchDir, '.env'),
  ];
  if (execDir !== launchDir) {
    candidates.push(path.join(execDir, 'data', '.env'), path.join(execDir, '.env'));
  }
  if (!isLaunchDirWritable()) {
    candidates.push(path.join(app.getPath('userData'), '.env'));
  }
  candidates.push(path.join(process.resourcesPath, '.env'), path.resolve(__dirname, '..', '.env'));
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function resolvePrismaWinEngine() {
  const candidates = [
    path.join(process.resourcesPath, 'prisma-win', 'query_engine-windows.dll.node'),
    path.join(path.dirname(process.execPath), 'query_engine-windows.dll.node'),
    path.join(__dirname, 'prisma-win', 'query_engine-windows.dll.node'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || '';
}

function parseSimpleEnv(filePath) {
  const out = {};
  if (!filePath || !fs.existsSync(filePath)) return out;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function sanitizeEnvValue(val) {
  return String(val ?? '')
    .replace(/[\r\n]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
}

function writeEnvFile(targetPath, entries) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const lines = Object.entries(entries).map(
    ([key, val]) => `${key}="${sanitizeEnvValue(val)}"`
  );
  fs.writeFileSync(targetPath, `${lines.join('\n')}\n`, { mode: 0o600 });
}

function stopBackend() {
  if (serverProc) {
    try {
      serverProc.kill();
    } catch {
      // ignore
    }
    serverProc = null;
  }
}

function ensureWindow() {
  if (mainWindow) return mainWindow;
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'WAKU — Enterprise Messaging',
    icon: path.join(__dirname, 'waku.ico'),
    backgroundColor: '#f8fafc',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow) mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (targetUrl.startsWith('http://') || targetUrl.startsWith('https://')) {
      void shell.openExternal(targetUrl);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  return mainWindow;
}

function openSetupWindow() {
  const win = ensureWindow();
  void win.loadFile(path.join(__dirname, 'setup.html'));
}

async function startBackend(envPath) {
  stopBackend();
  const port = await findFreePort(3001);
  const serverScript = resolveUnpackedPath('server.cjs');
  const publicDir = resolveUnpackedPath('public');
  const prismaEngine = resolvePrismaWinEngine();

  const parsedEnv = parseSimpleEnv(envPath);
  const childEnv = {
    ...process.env,
    WAKU_ENV_PATH: envPath,
    PORT: String(port),
    CLIENT_DIST_DIR: publicDir,
    CORS_ORIGIN: `http://127.0.0.1:${port}`,
  };
  // Resolve path SQLite relatif (mis. file:./waku.db) terhadap folder .env agar aman saat folder dipindah
  if (parsedEnv.DATABASE_URL && parsedEnv.DATABASE_URL.startsWith('file:')) {
    const rawFile = parsedEnv.DATABASE_URL.slice(5);
    const isAbs = path.isAbsolute(rawFile) || /^[a-zA-Z]:[\\/]/.test(rawFile);
    const resolvedDb = isAbs
      ? rawFile.replace(/\\/g, '/')
      : path.resolve(path.dirname(envPath), rawFile).replace(/\\/g, '/');
    childEnv.DATABASE_URL = `file:${resolvedDb}`;
  }
  if (prismaEngine) {
    childEnv.PRISMA_QUERY_ENGINE_LIBRARY = prismaEngine;
  }

  let stderrLog = '';
  let exitCode = null;
  serverProc = utilityProcess.fork(serverScript, [], {
    cwd: path.dirname(envPath),
    env: childEnv,
    stdio: 'pipe',
  });

  serverProc.stderr?.on('data', (chunk) => {
    stderrLog += chunk.toString('utf8');
  });
  serverProc.on('exit', (code) => {
    exitCode = code;
  });

  try {
    await waitForHealth(port, 20000);
    return { port };
  } catch (err) {
    stopBackend();
    const detail = stderrLog.trim().slice(0, 500);
    const reason =
      detail ||
      (exitCode !== null ? `Proses backend berhenti (kode ${exitCode}).` : '') ||
      (err instanceof Error ? err.message : String(err));
    throw new Error(reason);
  }
}

ipcMain.handle('waku:get-setup-defaults', () => {
  const existingPath = resolveEnvPath();
  const parsed = parseSimpleEnv(existingPath);
  const dbUrl = parsed.DATABASE_URL || '';
  return {
    dbType: dbUrl.startsWith('postgresql://') || dbUrl.startsWith('postgres://') ? 'postgres' : 'sqlite',
    gowaUrl: parsed.URL_API || '',
    gowaDevice: parsed.DEVICE_ID || '',
  };
});

ipcMain.handle('waku:save-and-start', async (_event, payload) => {
  const dbType = payload?.dbType === 'postgres' ? 'postgres' : 'sqlite';
  let databaseUrl = '';

  if (dbType === 'sqlite') {
    databaseUrl = 'file:./waku.db';
  } else {
    databaseUrl = typeof payload?.databaseUrl === 'string' ? payload.databaseUrl.trim() : '';
    if (!databaseUrl.startsWith('postgresql://') && !databaseUrl.startsWith('postgres://')) {
      return {
        ok: false,
        error: 'DATABASE_URL tidak valid (harus diawali postgresql:// atau postgres://).',
      };
    }
  }

  const gowa = payload?.gowa || {};
  const gowaBaseUrl = typeof gowa.baseUrl === 'string' ? gowa.baseUrl.trim() : '';
  if (gowaBaseUrl && !gowaBaseUrl.startsWith('http://') && !gowaBaseUrl.startsWith('https://')) {
    return { ok: false, error: 'URL Server GOWA harus diawali http:// atau https://' };
  }

  const targetEnvPath = path.join(getPortableDataDir(), '.env');
  const hadPrevious = fs.existsSync(targetEnvPath);
  const previousContent = hadPrevious ? fs.readFileSync(targetEnvPath, 'utf8') : '';
  const previousParsed = parseSimpleEnv(targetEnvPath);

  const jwtSecret =
    previousParsed.JWT_SECRET || crypto.randomBytes(32).toString('hex');
  const encryptionKey =
    previousParsed.APP_ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex');

  // Simpan hanya konfigurasi DB & kunci kriptografi di userData/.env;
  // kredensial GOWA disimpan terenkripsi AES-256-GCM di tabel gowa_servers lewat /api/auth/setup
  writeEnvFile(targetEnvPath, {
    DATABASE_URL: databaseUrl,
    JWT_SECRET: jwtSecret,
    APP_ENCRYPTION_KEY: encryptionKey,
  });

  let port;
  try {
    const started = await startBackend(targetEnvPath);
    port = started.port;
  } catch (err) {
    // Kembalikan state .env jika gagal konek ke database
    if (hadPrevious) {
      fs.writeFileSync(targetEnvPath, previousContent, { mode: 0o600 });
    } else if (fs.existsSync(targetEnvPath)) {
      fs.unlinkSync(targetEnvPath);
    }
    return {
      ok: false,
      error: `Gagal terhubung ke database:\n${err instanceof Error ? err.message : String(err)}`,
    };
  }

  try {
    const statusRes = await httpJson('GET', `http://127.0.0.1:${port}/api/auth/setup-status`);
    const needsSetup = Boolean(statusRes.data?.needsSetup);

    if (needsSetup) {
      const admin = payload?.admin || {};
      const adminName = typeof admin.name === 'string' ? admin.name.trim() : '';
      const adminUsername = typeof admin.username === 'string' ? admin.username.trim() : '';
      const adminEmail = typeof admin.email === 'string' ? admin.email.trim() : '';
      const adminPassword = typeof admin.password === 'string' ? admin.password : '';

      if (!adminName || adminUsername.length < 3 || adminPassword.length < 6) {
        stopBackend();
        return {
          ok: false,
          error:
            'Database belum memiliki akun. Isi Nama Lengkap, Username (min 3 karakter), dan Password Admin (min 6 karakter).',
        };
      }

      const setupBody = {
        name: adminName,
        username: adminUsername,
        email: adminEmail || undefined,
        password: adminPassword,
        ...(gowaBaseUrl
          ? {
              gowa: {
                baseUrl: gowaBaseUrl,
                username: typeof gowa.username === 'string' ? gowa.username.trim() : '',
                password: typeof gowa.password === 'string' ? gowa.password : '',
                deviceId: typeof gowa.deviceId === 'string' ? gowa.deviceId.trim() : '',
              },
            }
          : {}),
      };

      const setupRes = await httpJson('POST', `http://127.0.0.1:${port}/api/auth/setup`, setupBody);
      if (setupRes.status >= 400) {
        stopBackend();
        return {
          ok: false,
          error: setupRes.data?.error || 'Gagal membuat akun admin pertama.',
        };
      }
    }
  } catch (err) {
    stopBackend();
    return {
      ok: false,
      error: `Gagal menyelesaikan setup awal: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const win = ensureWindow();
  await win.loadURL(`http://127.0.0.1:${port}`);
  return { ok: true };
});

async function boot() {
  const envPath = resolveEnvPath();
  if (!envPath) {
    openSetupWindow();
    return;
  }

  try {
    const { port } = await startBackend(envPath);
    const win = ensureWindow();
    void win.loadURL(`http://127.0.0.1:${port}`);
  } catch (err) {
    const choice = await dialog.showMessageBox({
      type: 'error',
      title: 'WAKU — Gagal Terhubung ke Database',
      message: 'Backend gagal dijalankan dengan konfigurasi saat ini.',
      detail: err instanceof Error ? err.message : String(err),
      buttons: ['Pengaturan Koneksi', 'Tutup'],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice.response === 0) {
      openSetupWindow();
    } else {
      app.quit();
    }
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    void boot();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', () => {
    stopBackend();
  });
}
