'use strict';

const { app, BrowserWindow, dialog, ipcMain, Notification, safeStorage, shell, utilityProcess } = require('electron');
const path = require('node:path');

// Pastikan identitas & AppUserModelId Windows cocok dengan appId NSIS agar Toast Notification
// menampilkan nama "WAKU" dan icon waku.ico, bukan default "Electron".
// Pin userData ke folder lama "waku-desktop" agar app.setName('WAKU') tidak memindahkan
// lokasi konfigurasi, vault, dan session dari %APPDATA%\waku-desktop saat update.
const LEGACY_USER_DATA_DIR = path.join(app.getPath('appData'), 'waku-desktop');
app.setName('WAKU');
app.setPath('userData', LEGACY_USER_DATA_DIR);
if (process.platform === 'win32') {
  app.setAppUserModelId('id.waku.desktop');
}
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const {
  encryptFileToVault,
  decryptVaultToFile,
  encryptJsonToVault,
  decryptJsonFromVault,
} = require('./vault.cjs');
const {
  checkLatestRelease,
  compareSemver,
  downloadAndVerifyRelease,
  scheduleWindowsPortableReplace,
} = require('./updater.cjs');

let electronAutoUpdater = null;
try {
  ({ autoUpdater: electronAutoUpdater } = require('electron-updater'));
} catch {
  electronAutoUpdater = null;
}

let mainWindow = null;
let serverProc = null;
let activeVault = null;
let isQuitting = false;
let cachedReleaseInfo = null;
let updateInProgress = false;
let applyingUpdate = false;
let readyUpdate = null;
let nsisUpdateReady = null;
let nsisUpdaterInitialized = false;
let updateStatus = {
  stage: 'idle',
  percent: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  version: null,
  error: null,
};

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
          setTimeout(check, 80);
        }
      });
      req.on('error', () => {
        if (Date.now() - started > timeoutMs) {
          reject(new Error('Backend server gagal terhubung ke database dalam batas waktu.'));
        } else {
          setTimeout(check, 80);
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

function isPortableBuild() {
  return Boolean(process.env.PORTABLE_EXECUTABLE_FILE);
}

function getLaunchDir() {
  return process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
}

function isLaunchDirWritable() {
  try {
    fs.accessSync(getLaunchDir(), fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function getUserDataSubdir() {
  const dir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getPortableDataDir() {
  // Untuk versi installer (NSIS), simpan data terpisah di %APPDATA%\waku-desktop\data
  // agar tidak pernah tersentuh oleh proses update/uninstall NSIS.
  if (!isPortableBuild()) {
    return getUserDataSubdir();
  }
  const portableDataDir = path.join(getLaunchDir(), 'data');
  try {
    fs.mkdirSync(portableDataDir, { recursive: true });
    fs.accessSync(portableDataDir, fs.constants.W_OK);
    return portableDataDir;
  } catch {
    return getUserDataSubdir();
  }
}

function getDataDirCandidates() {
  const launchDir = getLaunchDir();
  const execDir = path.dirname(process.execPath);
  const userDataDir = app.getPath('userData');
  const userDataSubdir = path.join(userDataDir, 'data');
  // Fallback untuk instalasi baru v1.3.11 yang sempat menyimpan data di %APPDATA%\WAKU\data
  const v1311FallbackDataDir = path.join(app.getPath('appData'), 'WAKU', 'data');

  const raw = isPortableBuild()
    ? [path.join(launchDir, 'data'), path.join(execDir, 'data'), userDataSubdir, userDataDir, v1311FallbackDataDir]
    : [userDataSubdir, userDataDir, v1311FallbackDataDir, path.join(launchDir, 'data'), path.join(execDir, 'data')];

  return [...new Set(raw)];
}

function resolveVaultDir() {
  const candidates = getDataDirCandidates();
  return (
    candidates.find(
      (dir) =>
        fs.existsSync(path.join(dir, 'vault.meta.enc')) &&
        fs.existsSync(path.join(dir, 'waku.db.enc'))
    ) || null
  );
}

const CONFIG_MAGIC = Buffer.from('WAKU_CFG_V1\0', 'utf8');

function resolveEncryptedConfigPath() {
  const candidates = getDataDirCandidates().map((dir) => path.join(dir, 'config.enc'));
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function backupVaultBeforeUpdate(vaultDir, currentVersion) {
  if (!vaultDir || !fs.existsSync(vaultDir)) return null;
  const filesToBackup = ['waku.db.enc', 'vault.meta.enc', 'config.enc'].filter((name) =>
    fs.existsSync(path.join(vaultDir, name))
  );
  if (filesToBackup.length === 0) return null;

  const safeVer = String(currentVersion || 'unknown').replace(/[^0-9A-Za-z._-]/g, '_');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupsRoot = path.join(vaultDir, 'backups');
  const backupDir = path.join(backupsRoot, `pre-update-v${safeVer}-${stamp}`);

  try {
    fs.mkdirSync(backupDir, { recursive: true });
    for (const fileName of filesToBackup) {
      fs.copyFileSync(path.join(vaultDir, fileName), path.join(backupDir, fileName));
    }

    // Simpan maksimal 3 backup pre-update terbaru agar ruang disk tetap terjaga
    const existing = fs
      .readdirSync(backupsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('pre-update-'))
      .map((entry) => {
        const fullPath = path.join(backupsRoot, entry.name);
        return { fullPath, mtimeMs: fs.statSync(fullPath).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const stale of existing.slice(3)) {
      fs.rmSync(stale.fullPath, { recursive: true, force: true });
    }
    return backupDir;
  } catch {
    return null;
  }
}

function writeEncryptedConfig(targetPath, entries) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(
      'Enkripsi sistem operasi (Windows DPAPI / Keychain) tidak tersedia sehingga konfigurasi tidak dapat disimpan secara terenkripsi.'
    );
  }
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const encryptedPayload = safeStorage.encryptString(JSON.stringify(entries));
  const outBuf = Buffer.concat([CONFIG_MAGIC, encryptedPayload]);
  const tmpPath = `${targetPath}.tmp`;
  fs.writeFileSync(tmpPath, outBuf, { mode: 0o600 });
  fs.renameSync(tmpPath, targetPath);
}

function readEncryptedConfig(filePath) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Enkripsi sistem operasi (Windows DPAPI / Keychain) tidak tersedia.');
  }
  const raw = fs.readFileSync(filePath);
  if (raw.length <= CONFIG_MAGIC.length || !raw.subarray(0, CONFIG_MAGIC.length).equals(CONFIG_MAGIC)) {
    throw new Error('Format file config.enc tidak valid atau rusak.');
  }
  const payload = raw.subarray(CONFIG_MAGIC.length);
  const plaintext = safeStorage.decryptString(payload);
  const parsed = JSON.parse(plaintext);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Isi konfigurasi terenkripsi tidak valid.');
  }
  return parsed;
}

function resolveEnvPath() {
  const launchDir = getLaunchDir();
  const execDir = path.dirname(process.execPath);
  const candidates = [
    ...getDataDirCandidates().map((dir) => path.join(dir, '.env')),
    path.join(launchDir, '.env'),
  ];
  if (execDir !== launchDir) {
    candidates.push(path.join(execDir, '.env'));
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

function stopBackendSync() {
  if (serverProc) {
    try {
      serverProc.kill();
    } catch {
      // ignore
    }
    serverProc = null;
  }
}

function stopBackendGracefully(timeoutMs = 2500) {
  return new Promise((resolve) => {
    if (!serverProc) {
      resolve();
      return;
    }
    const proc = serverProc;
    serverProc = null;
    let settled = false;
    const done = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    const timer = setTimeout(done, timeoutMs);
    proc.once('exit', () => {
      clearTimeout(timer);
      done();
    });
    try {
      proc.kill();
    } catch {
      clearTimeout(timer);
      done();
    }
  });
}

function syncActiveVaultToDisk() {
  if (!activeVault) return;
  const { vaultDir, tempDbPath, passphrase } = activeVault;
  if (!fs.existsSync(tempDbPath)) return;
  encryptFileToVault(tempDbPath, path.join(vaultDir, 'waku.db.enc'), passphrase);
}

function cleanupVaultTemp(vaultObj) {
  if (!vaultObj) return;
  if (vaultObj.syncTimer) {
    clearInterval(vaultObj.syncTimer);
    vaultObj.syncTimer = null;
  }
  try {
    if (vaultObj.tempDir && fs.existsSync(vaultObj.tempDir)) {
      fs.rmSync(vaultObj.tempDir, { recursive: true, force: true });
    }
  } catch {
    // ignore cleanup failure
  }
}

async function lockAndCloseActiveVault() {
  if (!activeVault) {
    await stopBackendGracefully();
    return;
  }
  const vaultObj = activeVault;
  activeVault = null;
  if (vaultObj.syncTimer) {
    clearInterval(vaultObj.syncTimer);
    vaultObj.syncTimer = null;
  }
  await stopBackendGracefully();
  try {
    if (fs.existsSync(vaultObj.tempDbPath)) {
      encryptFileToVault(
        vaultObj.tempDbPath,
        path.join(vaultObj.vaultDir, 'waku.db.enc'),
        vaultObj.passphrase
      );
    }
  } catch {
    // best-effort final encrypt
  } finally {
    cleanupVaultTemp(vaultObj);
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
    icon: resolveUnpackedPath('waku.ico'),
    backgroundColor: '#f8fafc',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      plugins: true,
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

function showBootSplash(message = 'Menyiapkan WAKU...') {
  const win = ensureWindow();
  const safeMsg = String(message).replace(/[<>&"]/g, '');
  const html = `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>WAKU</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center;
    background: #f8fafc; color: #0f172a; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
    user-select: none;
  }
  .card { display: flex; flex-direction: column; align-items: center; gap: 14px; }
  .logo {
    width: 48px; height: 48px; border-radius: 12px; background: #ea580c; color: #fff;
    display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 20px;
    box-shadow: 0 8px 20px rgba(234, 88, 12, 0.22);
  }
  .spinner {
    width: 22px; height: 22px; border: 2.5px solid #e2e8f0; border-top-color: #ea580c;
    border-radius: 50%; animation: spin 0.75s linear infinite;
  }
  .label { font-size: 13px; color: #475569; font-weight: 500; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
</head>
<body>
  <div class="card">
    <div class="logo">W</div>
    <div class="spinner"></div>
    <div class="label">${safeMsg}</div>
  </div>
</body>
</html>`;
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  return win;
}

function openSetupWindow() {
  const win = ensureWindow();
  void win.loadFile(path.join(__dirname, 'setup.html'));
}

function openUnlockWindow() {
  const win = ensureWindow();
  void win.loadFile(path.join(__dirname, 'unlock.html'));
}

async function startBackendWithRuntimeEnv({ cwd, envPath, extraEnv = {} }) {
  stopBackendSync();
  const port = await findFreePort(3001);
  const serverScript = resolveUnpackedPath('server.cjs');
  const publicDir = resolveUnpackedPath('public');
  const prismaEngine = resolvePrismaWinEngine();

  const childEnv = {
    ...process.env,
    PORT: String(port),
    CLIENT_DIST_DIR: publicDir,
    CORS_ORIGIN: `http://127.0.0.1:${port}`,
    ...extraEnv,
  };

  if (envPath) {
    childEnv.WAKU_ENV_PATH = envPath;
    const parsedEnv = parseSimpleEnv(envPath);
    if (!childEnv.DATABASE_URL && parsedEnv.DATABASE_URL && parsedEnv.DATABASE_URL.startsWith('file:')) {
      const rawFile = parsedEnv.DATABASE_URL.slice(5);
      const isAbs = path.isAbsolute(rawFile) || /^[a-zA-Z]:[\\/]/.test(rawFile);
      const resolvedDb = isAbs
        ? rawFile.replace(/\\/g, '/')
        : path.resolve(path.dirname(envPath), rawFile).replace(/\\/g, '/');
      childEnv.DATABASE_URL = `file:${resolvedDb}`;
    }
  }

  if (prismaEngine) {
    childEnv.PRISMA_QUERY_ENGINE_LIBRARY = prismaEngine;
  }

  let stderrLog = '';
  let exitCode = null;
  serverProc = utilityProcess.fork(serverScript, [], {
    cwd,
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
    stopBackendSync();
    const detail = stderrLog.trim().slice(0, 500);
    const reason =
      detail ||
      (exitCode !== null ? `Proses backend berhenti (kode ${exitCode}).` : '') ||
      (err instanceof Error ? err.message : String(err));
    throw new Error(reason);
  }
}

function canUseNsisUpdater() {
  return (
    Boolean(electronAutoUpdater) &&
    !isPortableBuild() &&
    app.isPackaged &&
    process.platform === 'win32'
  );
}

function normalizeReleaseNotes(rawNotes) {
  if (typeof rawNotes === 'string') {
    return rawNotes.replace(/<[^>]+>/g, '').trim();
  }
  if (Array.isArray(rawNotes)) {
    return rawNotes
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item.note === 'string') return item.note;
        return '';
      })
      .filter(Boolean)
      .join('\n\n')
      .replace(/<[^>]+>/g, '')
      .trim();
  }
  return '';
}

function notifyUpdateReady(version) {
  try {
    if (Notification.isSupported()) {
      const iconPath = resolveUnpackedPath('waku.ico');
      const notif = new Notification({
        title: `WAKU v${version || ''} Siap Dipasang`,
        body: 'Unduhan update selesai diverifikasi. Klik untuk membuka aplikasi dan restart.',
        icon: fs.existsSync(iconPath) ? iconPath : undefined,
      });
      notif.on('click', () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
      });
      notif.show();
    }
  } catch {
    // ignore OS notification failure
  }
}

function initNsisAutoUpdater() {
  if (!canUseNsisUpdater() || nsisUpdaterInitialized) return;
  nsisUpdaterInitialized = true;

  electronAutoUpdater.autoDownload = false;
  electronAutoUpdater.autoInstallOnAppQuit = false;
  electronAutoUpdater.allowPrerelease = false;

  electronAutoUpdater.on('download-progress', (progressObj) => {
    const percent = Math.min(100, Math.max(0, Math.round(progressObj?.percent || 0)));
    emitUpdateStatus({
      stage: 'downloading',
      percent,
      downloadedBytes: Number(progressObj?.transferred) || 0,
      totalBytes: Number(progressObj?.total) || 0,
      version: cachedReleaseInfo?.latestVersion || updateStatus.version || null,
      error: null,
    });
  });

  electronAutoUpdater.on('update-downloaded', (info) => {
    const ver = typeof info?.version === 'string' ? info.version : cachedReleaseInfo?.latestVersion || '';
    nsisUpdateReady = { version: ver };
    updateInProgress = false;
    const totalBytes = updateStatus.totalBytes || updateStatus.downloadedBytes || 0;
    emitUpdateStatus({
      stage: 'ready',
      percent: 100,
      downloadedBytes: totalBytes,
      totalBytes,
      version: ver || null,
      error: null,
    });
    notifyUpdateReady(ver);
  });

  electronAutoUpdater.on('error', (err) => {
    updateInProgress = false;
    nsisUpdateReady = null;
    const message = err instanceof Error ? err.message : 'Gagal memproses pembaruan NSIS.';
    emitUpdateStatus({
      stage: 'error',
      percent: 0,
      error: message,
    });
  });
}

async function checkUpdatesUnified() {
  const currentVersion = app.getVersion();
  if (canUseNsisUpdater()) {
    initNsisAutoUpdater();
    const result = await electronAutoUpdater.checkForUpdates();
    const updateInfo = result?.updateInfo;
    const latestVersion =
      typeof updateInfo?.version === 'string'
        ? updateInfo.version.replace(/^v/i, '')
        : currentVersion;
    const hasUpdate = Boolean(latestVersion && compareSemver(latestVersion, currentVersion) > 0);
    const firstFile = Array.isArray(updateInfo?.files) ? updateInfo.files[0] : null;
    const tagName = latestVersion ? `v${latestVersion}` : '';
    const info = {
      currentVersion,
      latestVersion,
      tagName,
      hasUpdate,
      releaseUrl: tagName
        ? `https://github.com/kotajakarta/waku/releases/tag/${tagName}`
        : 'https://github.com/kotajakarta/waku/releases',
      releaseNotes: normalizeReleaseNotes(updateInfo?.releaseNotes),
      downloadUrl: '',
      assetSize: typeof firstFile?.size === 'number' ? firstFile.size : 0,
      expectedSha256: null,
    };
    cachedReleaseInfo = info;
    return info;
  }

  const info = await checkLatestRelease(currentVersion);
  cachedReleaseInfo = info;
  return info;
}

ipcMain.handle('waku:get-version', () => {
  return {
    version: app.getVersion(),
    isPortable: isPortableBuild(),
    platform: process.platform,
  };
});

ipcMain.handle('waku:show-notification', (event, payload) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    return { shown: false };
  }
  if (!Notification.isSupported()) {
    return { shown: false };
  }
  const title = typeof payload?.title === 'string' ? payload.title.trim().slice(0, 120) : 'WAKU';
  const body = typeof payload?.body === 'string' ? payload.body.slice(0, 180) : '';
  const tag = typeof payload?.tag === 'string' ? payload.tag.slice(0, 120) : '';
  const iconPath = resolveUnpackedPath('waku.ico');

  try {
    const notif = new Notification({
      title: title || 'WAKU',
      body,
      icon: fs.existsSync(iconPath) ? iconPath : undefined,
      silent: true,
    });
    notif.on('click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
        if (tag) {
          mainWindow.webContents.send('waku:notification-clicked', { tag });
        }
      }
    });
    notif.show();
    return { shown: true };
  } catch {
    return { shown: false };
  }
});

ipcMain.handle('waku:check-updates', async () => {
  try {
    const info = await checkUpdatesUnified();
    return { ok: true, ...info };
  } catch (err) {
    return {
      ok: false,
      currentVersion: app.getVersion(),
      error: err instanceof Error ? err.message : 'Gagal memeriksa pembaruan dari GitHub.',
    };
  }
});

function emitUpdateStatus(next) {
  updateStatus = {
    ...updateStatus,
    ...next,
  };
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('waku:update-progress', updateStatus);
  }
}

ipcMain.handle('waku:get-update-status', () => {
  return updateStatus;
});

ipcMain.handle('waku:download-update', async () => {
  if (applyingUpdate) {
    return { ok: false, error: 'Aplikasi sedang memulai ulang untuk memasang update.' };
  }
  if (updateInProgress) {
    return { ok: true, inProgress: true };
  }

  try {
    const info = cachedReleaseInfo?.hasUpdate ? cachedReleaseInfo : await checkUpdatesUnified();
    cachedReleaseInfo = info;

    if (!info.hasUpdate) {
      return { ok: false, error: 'Aplikasi sudah menggunakan versi terbaru.' };
    }

    if (process.platform !== 'win32') {
      return {
        ok: false,
        error: 'Auto-update otomatis hanya tersedia di Windows. Silakan unduh manual dari GitHub Releases.',
      };
    }

    // Alur NSIS (electron-updater): verifikasi SHA-512 otomatis + delta update (.blockmap)
    if (canUseNsisUpdater()) {
      initNsisAutoUpdater();
      if (nsisUpdateReady && nsisUpdateReady.version === info.latestVersion) {
        emitUpdateStatus({
          stage: 'ready',
          percent: 100,
          version: nsisUpdateReady.version,
          error: null,
        });
        return { ok: true, alreadyReady: true, version: nsisUpdateReady.version };
      }

      updateInProgress = true;
      nsisUpdateReady = null;
      emitUpdateStatus({
        stage: 'downloading',
        percent: 0,
        downloadedBytes: 0,
        totalBytes: info.assetSize || 0,
        version: info.latestVersion || null,
        error: null,
      });

      void electronAutoUpdater.downloadUpdate().catch((err) => {
        updateInProgress = false;
        nsisUpdateReady = null;
        const message = err instanceof Error ? err.message : 'Gagal mengunduh update.';
        emitUpdateStatus({
          stage: 'error',
          percent: 0,
          error: message,
        });
      });

      return { ok: true, started: true, version: info.latestVersion || null };
    }

    // Alur Portable legacy (1 file waku.exe)
    if (!info.downloadUrl) {
      return { ok: false, error: 'URL aset unduhan tidak tersedia pada rilis terbaru.' };
    }

    if (
      readyUpdate &&
      readyUpdate.version === info.latestVersion &&
      fs.existsSync(readyUpdate.downloadedExePath)
    ) {
      emitUpdateStatus({
        stage: 'ready',
        percent: 100,
        version: readyUpdate.version,
        error: null,
      });
      return { ok: true, alreadyReady: true, version: readyUpdate.version };
    }

    const currentExePath = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
    const downloadedExePath = path.join(path.dirname(currentExePath), 'waku.exe.new');

    updateInProgress = true;
    readyUpdate = null;
    emitUpdateStatus({
      stage: 'downloading',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: info.assetSize || 0,
      version: info.latestVersion || null,
      error: null,
    });

    // Jalankan unduhan & verifikasi SHA-256 di background agar IPC tidak memblokir UI
    void downloadAndVerifyRelease(
      info.downloadUrl,
      downloadedExePath,
      info.expectedSha256,
      `WAKU-Desktop/${app.getVersion()}`,
      ({ percent, downloadedBytes, totalBytes }) => {
        emitUpdateStatus({
          stage: 'downloading',
          percent,
          downloadedBytes,
          totalBytes,
          version: info.latestVersion || null,
          error: null,
        });
      }
    )
      .then(({ downloadedBytes }) => {
        readyUpdate = {
          version: info.latestVersion || '',
          currentExePath,
          downloadedExePath,
        };
        updateInProgress = false;
        emitUpdateStatus({
          stage: 'ready',
          percent: 100,
          downloadedBytes,
          totalBytes: downloadedBytes,
          version: info.latestVersion || null,
          error: null,
        });
        notifyUpdateReady(info.latestVersion || '');
      })
      .catch((err) => {
        updateInProgress = false;
        readyUpdate = null;
        const message = err instanceof Error ? err.message : 'Gagal mengunduh update.';
        emitUpdateStatus({
          stage: 'error',
          percent: 0,
          error: message,
        });
      });

    return { ok: true, started: true, version: info.latestVersion || null };
  } catch (err) {
    updateInProgress = false;
    const message = err instanceof Error ? err.message : 'Gagal memulai unduhan update.';
    emitUpdateStatus({ stage: 'error', percent: 0, error: message });
    return { ok: false, error: message };
  }
});

ipcMain.handle('waku:apply-update', async () => {
  if (applyingUpdate) {
    return { ok: false, error: 'Proses restart update sedang berjalan.' };
  }
  if (process.platform !== 'win32') {
    return {
      ok: false,
      error: 'Auto-update otomatis hanya tersedia di Windows.',
    };
  }

  // Alur NSIS (electron-updater)
  if (canUseNsisUpdater()) {
    if (!nsisUpdateReady) {
      emitUpdateStatus({ stage: 'idle', percent: 0, error: null });
      return { ok: false, error: 'File update belum tersedia. Silakan unduh ulang terlebih dahulu.' };
    }

    applyingUpdate = true;
    try {
      const version = nsisUpdateReady.version;
      const vaultDirToBackup = activeVault?.vaultDir || resolveVaultDir() || getPortableDataDir();
      emitUpdateStatus({ stage: 'syncing_vault', percent: 100, version: version || null, error: null });
      await lockAndCloseActiveVault();
      backupVaultBeforeUpdate(vaultDirToBackup, app.getVersion());

      emitUpdateStatus({ stage: 'restarting', percent: 100, version: version || null, error: null });
      isQuitting = true;
      setTimeout(() => {
        electronAutoUpdater.quitAndInstall(true, true);
      }, 250);
      return { ok: true };
    } catch (err) {
      applyingUpdate = false;
      const message = err instanceof Error ? err.message : 'Gagal memasang update.';
      emitUpdateStatus({ stage: 'error', percent: 0, error: message });
      return { ok: false, error: message };
    }
  }

  // Alur Portable legacy
  if (!readyUpdate || !fs.existsSync(readyUpdate.downloadedExePath)) {
    readyUpdate = null;
    emitUpdateStatus({ stage: 'idle', percent: 0, error: null });
    return { ok: false, error: 'File update belum tersedia. Silakan unduh ulang terlebih dahulu.' };
  }

  applyingUpdate = true;
  try {
    const { currentExePath, downloadedExePath, version } = readyUpdate;
    const vaultDirToBackup = activeVault?.vaultDir || resolveVaultDir() || getPortableDataDir();
    // Pastikan seluruh data SQLite Vault tersimpan & terenkripsi sebelum waku.exe diganti
    emitUpdateStatus({ stage: 'syncing_vault', percent: 100, version: version || null, error: null });
    await lockAndCloseActiveVault();
    backupVaultBeforeUpdate(vaultDirToBackup, app.getVersion());

    emitUpdateStatus({ stage: 'restarting', percent: 100, version: version || null, error: null });
    scheduleWindowsPortableReplace({ currentExePath, downloadedExePath });

    isQuitting = true;
    setTimeout(() => app.exit(0), 250);
    return { ok: true };
  } catch (err) {
    applyingUpdate = false;
    const message = err instanceof Error ? err.message : 'Gagal memasang update.';
    emitUpdateStatus({ stage: 'error', percent: 0, error: message });
    return { ok: false, error: message };
  }
});

ipcMain.handle('waku:get-setup-defaults', () => {
  const encPath = resolveEncryptedConfigPath();
  if (encPath) {
    try {
      const cfg = readEncryptedConfig(encPath);
      const dbUrl = typeof cfg.DATABASE_URL === 'string' ? cfg.DATABASE_URL : '';
      return {
        dbType:
          dbUrl.startsWith('postgresql://') || dbUrl.startsWith('postgres://')
            ? 'postgres'
            : 'sqlite',
        gowaUrl: typeof cfg.URL_API === 'string' ? cfg.URL_API : '',
        gowaDevice: typeof cfg.DEVICE_ID === 'string' ? cfg.DEVICE_ID : '',
      };
    } catch {
      // ignore unreadable encrypted config (e.g., copied from another machine)
    }
  }
  const existingPath = resolveEnvPath();
  const parsed = parseSimpleEnv(existingPath);
  const dbUrl = parsed.DATABASE_URL || '';
  return {
    dbType: dbUrl.startsWith('postgresql://') || dbUrl.startsWith('postgres://') ? 'postgres' : 'sqlite',
    gowaUrl: parsed.URL_API || '',
    gowaDevice: parsed.DEVICE_ID || '',
  };
});

ipcMain.handle('waku:test-postgres', async (_event, payload) => {
  const databaseUrl = typeof payload?.databaseUrl === 'string' ? payload.databaseUrl.trim() : '';
  if (
    (!databaseUrl.startsWith('postgresql://') && !databaseUrl.startsWith('postgres://')) ||
    /[\r\n]/.test(databaseUrl)
  ) {
    return {
      ok: false,
      error: 'DATABASE_URL tidak valid (harus diawali postgresql:// atau postgres://).',
    };
  }

  const serverScript = resolveUnpackedPath('server.cjs');
  const prismaEngine = resolvePrismaWinEngine();
  const childEnv = {
    ...process.env,
    DATABASE_URL: databaseUrl,
  };
  if (prismaEngine) {
    childEnv.PRISMA_QUERY_ENGINE_LIBRARY = prismaEngine;
  }

  return new Promise((resolve) => {
    let stdoutLog = '';
    let stderrLog = '';
    let settled = false;

    const finish = (result) => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };

    const proc = utilityProcess.fork(serverScript, ['--check-db'], {
      cwd: os.tmpdir(),
      env: childEnv,
      stdio: 'pipe',
    });

    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // ignore
      }
      finish({
        ok: false,
        error: 'Koneksi ke PostgreSQL timeout (12 detik). Periksa host, port, dan firewall.',
      });
    }, 12_000);

    proc.stdout?.on('data', (chunk) => {
      stdoutLog += chunk.toString('utf8');
    });
    proc.stderr?.on('data', (chunk) => {
      stderrLog += chunk.toString('utf8');
    });
    proc.on('exit', () => {
      clearTimeout(timer);
      const lines = stdoutLog
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        try {
          const parsed = JSON.parse(lines[i]);
          if (typeof parsed?.ok === 'boolean') {
            finish(parsed);
            return;
          }
        } catch {
          // continue scanning
        }
      }
      const fallbackErr = stderrLog.trim().slice(0, 280);
      finish({
        ok: false,
        error: fallbackErr || 'Gagal memeriksa koneksi ke PostgreSQL.',
      });
    });
  });
});

ipcMain.handle('waku:unlock-vault', async (_event, payload) => {
  const passphrase = typeof payload?.passphrase === 'string' ? payload.passphrase : '';
  if (passphrase.length < 8) {
    return { ok: false, error: 'Master Passphrase minimal 8 karakter.' };
  }

  const vaultDir = resolveVaultDir();
  if (!vaultDir) {
    return { ok: false, error: 'File vault terenkripsi tidak ditemukan.' };
  }

  let meta;
  try {
    meta = decryptJsonFromVault(path.join(vaultDir, 'vault.meta.enc'), passphrase);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Master Passphrase salah.' };
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waku-vault-'));
  try {
    fs.chmodSync(tempDir, 0o700);
  } catch {
    // ignore on Windows
  }
  const tempDbPath = path.join(tempDir, 'waku.db');

  try {
    decryptVaultToFile(path.join(vaultDir, 'waku.db.enc'), tempDbPath, passphrase);
  } catch (err) {
    cleanupVaultTemp({ tempDir });
    return { ok: false, error: err instanceof Error ? err.message : 'Gagal mendekripsi database vault.' };
  }

  try {
    const dbUrl = `file:${tempDbPath.replace(/\\/g, '/')}`;
    const { port } = await startBackendWithRuntimeEnv({
      cwd: tempDir,
      extraEnv: {
        DATABASE_URL: dbUrl,
        JWT_SECRET: meta.jwtSecret,
        APP_ENCRYPTION_KEY: meta.encryptionKey,
      },
    });

    activeVault = {
      vaultDir,
      tempDir,
      tempDbPath,
      passphrase,
      syncTimer: setInterval(() => {
        try {
          syncActiveVaultToDisk();
        } catch {
          // retry on next tick or quit
        }
      }, 30_000),
    };

    const win = ensureWindow();
    await win.loadURL(`http://127.0.0.1:${port}`);
    return { ok: true };
  } catch (err) {
    cleanupVaultTemp({ tempDir });
    return {
      ok: false,
      error: `Gagal menjalankan backend:\n${err instanceof Error ? err.message : String(err)}`,
    };
  }
});

ipcMain.handle('waku:save-and-start', async (_event, payload) => {
  const dbType = payload?.dbType === 'postgres' ? 'postgres' : 'sqlite';
  const gowa = payload?.gowa || {};
  const gowaBaseUrl = typeof gowa.baseUrl === 'string' ? gowa.baseUrl.trim() : '';
  if (gowaBaseUrl && !gowaBaseUrl.startsWith('http://') && !gowaBaseUrl.startsWith('https://')) {
    return { ok: false, error: 'URL Server GOWA harus diawali http:// atau https://' };
  }

  const admin = payload?.admin || {};
  const adminName = typeof admin.name === 'string' ? admin.name.trim() : '';
  const adminUsername = typeof admin.username === 'string' ? admin.username.trim() : '';
  const adminEmail = typeof admin.email === 'string' ? admin.email.trim() : '';
  const adminPassword = typeof admin.password === 'string' ? admin.password : '';

  if (dbType === 'sqlite') {
    const vaultPassphrase =
      typeof payload?.vaultPassphrase === 'string' ? payload.vaultPassphrase : '';
    if (vaultPassphrase.length < 8) {
      return { ok: false, error: 'Master Passphrase Vault minimal 8 karakter.' };
    }
    if (!adminName || adminUsername.length < 3 || adminPassword.length < 6) {
      return {
        ok: false,
        error:
          'Isi Nama Lengkap, Username (min 3 karakter), dan Password Admin (min 6 karakter).',
      };
    }

    const vaultDir = getPortableDataDir();
    const jwtSecret = crypto.randomBytes(32).toString('hex');
    const encryptionKey = crypto.randomBytes(32).toString('hex');

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waku-vault-'));
    try {
      fs.chmodSync(tempDir, 0o700);
    } catch {
      // ignore on Windows
    }
    const tempDbPath = path.join(tempDir, 'waku.db');
    const dbUrl = `file:${tempDbPath.replace(/\\/g, '/')}`;

    let port;
    try {
      const started = await startBackendWithRuntimeEnv({
        cwd: tempDir,
        extraEnv: {
          DATABASE_URL: dbUrl,
          JWT_SECRET: jwtSecret,
          APP_ENCRYPTION_KEY: encryptionKey,
        },
      });
      port = started.port;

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
        throw new Error(setupRes.data?.error || 'Gagal membuat akun admin pertama.');
      }

      // Enkripsi metadata & file SQLite ke folder data/ (AES-256-GCM + scrypt)
      encryptJsonToVault(
        { jwtSecret, encryptionKey, createdAt: new Date().toISOString() },
        path.join(vaultDir, 'vault.meta.enc'),
        vaultPassphrase
      );
      encryptFileToVault(tempDbPath, path.join(vaultDir, 'waku.db.enc'), vaultPassphrase);

      activeVault = {
        vaultDir,
        tempDir,
        tempDbPath,
        passphrase: vaultPassphrase,
        syncTimer: setInterval(() => {
          try {
            syncActiveVaultToDisk();
          } catch {
            // retry next tick
          }
        }, 30_000),
      };
    } catch (err) {
      stopBackendSync();
      cleanupVaultTemp({ tempDir });
      return {
        ok: false,
        error: `Gagal menyiapkan SQLite Vault:\n${err instanceof Error ? err.message : String(err)}`,
      };
    }

    const win = ensureWindow();
    await win.loadURL(`http://127.0.0.1:${port}`);
    return { ok: true };
  }

  // PostgreSQL flow
  const databaseUrl = typeof payload?.databaseUrl === 'string' ? payload.databaseUrl.trim() : '';
  if (!databaseUrl.startsWith('postgresql://') && !databaseUrl.startsWith('postgres://')) {
    return {
      ok: false,
      error: 'DATABASE_URL tidak valid (harus diawali postgresql:// atau postgres://).',
    };
  }

  const customEncryptionKey =
    typeof payload?.appEncryptionKey === 'string' ? payload.appEncryptionKey.trim() : '';
  if (customEncryptionKey) {
    if (customEncryptionKey.length < 16) {
      return {
        ok: false,
        error: 'APP_ENCRYPTION_KEY minimal 16 karakter (atau kosongkan untuk auto-generate).',
      };
    }
    if (/\s/.test(customEncryptionKey)) {
      return {
        ok: false,
        error: 'APP_ENCRYPTION_KEY tidak boleh mengandung spasi atau baris baru.',
      };
    }
  }

  if (!safeStorage.isEncryptionAvailable()) {
    return {
      ok: false,
      error:
        'Enkripsi sistem operasi (Windows DPAPI / Keychain) tidak tersedia. Konfigurasi PostgreSQL tidak disimpan dalam bentuk plaintext.',
    };
  }

  const dataDir = getPortableDataDir();
  const targetConfigPath = path.join(dataDir, 'config.enc');
  const legacyEnvPath = path.join(dataDir, '.env');

  let previousParsed = {};
  if (fs.existsSync(targetConfigPath)) {
    try {
      previousParsed = readEncryptedConfig(targetConfigPath);
    } catch {
      previousParsed = {};
    }
  } else if (fs.existsSync(legacyEnvPath)) {
    previousParsed = parseSimpleEnv(legacyEnvPath);
  }

  const jwtSecret =
    (typeof previousParsed.JWT_SECRET === 'string' && previousParsed.JWT_SECRET) ||
    crypto.randomBytes(32).toString('hex');
  const encryptionKey =
    customEncryptionKey ||
    (typeof previousParsed.APP_ENCRYPTION_KEY === 'string' && previousParsed.APP_ENCRYPTION_KEY) ||
    crypto.randomBytes(32).toString('hex');

  const runtimeEnv = {
    DATABASE_URL: databaseUrl,
    JWT_SECRET: jwtSecret,
    APP_ENCRYPTION_KEY: encryptionKey,
  };

  let port;
  try {
    const started = await startBackendWithRuntimeEnv({
      cwd: dataDir,
      extraEnv: runtimeEnv,
    });
    port = started.port;
  } catch (err) {
    return {
      ok: false,
      error: `Gagal terhubung ke database:\n${err instanceof Error ? err.message : String(err)}`,
    };
  }

  try {
    const statusRes = await httpJson('GET', `http://127.0.0.1:${port}/api/auth/setup-status`);
    if (statusRes.status >= 400) {
      stopBackendSync();
      return {
        ok: false,
        error:
          statusRes.data?.error ||
          'Database terhubung tetapi tabel aplikasi belum siap. Pastikan schema PostgreSQL sudah dimigrasi.',
      };
    }
  } catch (err) {
    stopBackendSync();
    return {
      ok: false,
      error: `Gagal memeriksa status database: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  try {
    writeEncryptedConfig(targetConfigPath, runtimeEnv);
    if (fs.existsSync(legacyEnvPath)) {
      try {
        fs.unlinkSync(legacyEnvPath);
      } catch {
        // best-effort cleanup of legacy plaintext .env
      }
    }
  } catch (err) {
    stopBackendSync();
    return {
      ok: false,
      error: `Gagal menyimpan konfigurasi terenkripsi: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const win = ensureWindow();
  await win.loadURL(`http://127.0.0.1:${port}`);
  return { ok: true };
});

async function boot() {
  const vaultDir = resolveVaultDir();
  if (vaultDir) {
    openUnlockWindow();
    return;
  }

  const encConfigPath = resolveEncryptedConfigPath();
  if (encConfigPath) {
    let runtimeEnv;
    try {
      runtimeEnv = readEncryptedConfig(encConfigPath);
    } catch (err) {
      const choice = await dialog.showMessageBox({
        type: 'error',
        title: 'WAKU — Konfigurasi Terenkripsi Tidak Dapat Dibuka',
        message:
          'File konfigurasi terenkripsi (data/config.enc) tidak dapat didekripsi di komputer atau akun Windows ini.',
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
      return;
    }

    try {
      const win = showBootSplash('Menghubungkan ke database & layanan WAKU...');
      const { port } = await startBackendWithRuntimeEnv({
        cwd: path.dirname(encConfigPath),
        extraEnv: runtimeEnv,
      });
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
    return;
  }

  const envPath = resolveEnvPath();
  if (!envPath) {
    openSetupWindow();
    return;
  }

  // Migrasi otomatis data/.env lama ke data/config.enc terenkripsi (Windows DPAPI / Keychain)
  const devRepoEnvPath = path.resolve(__dirname, '..', '.env');
  const isPortableLegacyEnv = path.resolve(envPath) !== devRepoEnvPath;
  if (isPortableLegacyEnv && safeStorage.isEncryptionAvailable()) {
    try {
      const parsedLegacy = parseSimpleEnv(envPath);
      if (parsedLegacy.DATABASE_URL) {
        const migratedConfigPath = path.join(getPortableDataDir(), 'config.enc');
        writeEncryptedConfig(migratedConfigPath, parsedLegacy);
        try {
          fs.unlinkSync(envPath);
        } catch {
          // ignore if read-only
        }
        const win = showBootSplash('Menghubungkan ke database & layanan WAKU...');
        const { port } = await startBackendWithRuntimeEnv({
          cwd: path.dirname(migratedConfigPath),
          extraEnv: parsedLegacy,
        });
        void win.loadURL(`http://127.0.0.1:${port}`);
        return;
      }
    } catch {
      // fall back to reading envPath directly if migration fails
    }
  }

  try {
    const win = showBootSplash('Menghubungkan ke database & layanan WAKU...');
    const { port } = await startBackendWithRuntimeEnv({
      cwd: path.dirname(envPath),
      envPath,
    });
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

  app.on('before-quit', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    isQuitting = true;
    void lockAndCloseActiveVault().finally(() => {
      app.exit(0);
    });
  });
}
