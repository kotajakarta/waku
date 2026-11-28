'use strict';

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');

const GITHUB_REPO = 'kotajakarta/waku';
const ASSET_NAME = 'waku.exe';

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

function isAllowedGithubUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_DOWNLOAD_HOSTS.has(host) || host.endsWith('.githubusercontent.com');
  } catch {
    return false;
  }
}

function parseSemver(ver) {
  const clean = String(ver || '')
    .trim()
    .replace(/^v/i, '')
    .split('-')[0];
  const parts = clean.split('.').map((n) => Number.parseInt(n, 10) || 0);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

function extractExpectedSha256(releaseNotes) {
  if (typeof releaseNotes !== 'string') return null;
  const match = releaseNotes.match(/SHA-256:\s*`?([a-fA-F0-9]{64})`?/i);
  return match ? match[1].toLowerCase() : null;
}

function httpsGetJson(url, userAgent) {
  return new Promise((resolve, reject) => {
    if (!isAllowedGithubUrl(url)) {
      reject(new Error('URL rilis tidak berada pada domain GitHub resmi.'));
      return;
    }
    const req = https.get(
      url,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': userAgent,
        },
        timeout: 15_000,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk.toString('utf8');
        });
        res.on('end', () => {
          if ((res.statusCode || 0) >= 400) {
            reject(new Error(`GitHub API error (${res.statusCode})`));
            return;
          }
          try {
            resolve(JSON.parse(raw));
          } catch {
            reject(new Error('Respons GitHub API tidak valid.'));
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Koneksi ke GitHub timeout.'));
    });
    req.on('error', reject);
  });
}

async function checkLatestRelease(currentVersion) {
  const apiUrl = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
  const data = await httpsGetJson(apiUrl, `WAKU-Desktop/${currentVersion}`);

  const latestTag = typeof data.tag_name === 'string' ? data.tag_name : '';
  const latestVersion = latestTag.replace(/^v/i, '');
  const assets = Array.isArray(data.assets) ? data.assets : [];
  const exeAsset = assets.find(
    (a) => typeof a?.name === 'string' && a.name.toLowerCase() === ASSET_NAME
  );

  const downloadUrl =
    typeof exeAsset?.browser_download_url === 'string' ? exeAsset.browser_download_url : '';
  if (downloadUrl && !isAllowedGithubUrl(downloadUrl)) {
    throw new Error('URL unduhan aset tidak valid.');
  }

  const releaseNotes = typeof data.body === 'string' ? data.body : '';
  const expectedSha256 = extractExpectedSha256(releaseNotes);
  const hasUpdate = Boolean(latestVersion && downloadUrl && compareSemver(latestVersion, currentVersion) > 0);

  return {
    currentVersion,
    latestVersion: latestVersion || currentVersion,
    tagName: latestTag,
    hasUpdate,
    releaseUrl: typeof data.html_url === 'string' ? data.html_url : `https://github.com/${GITHUB_REPO}/releases`,
    releaseNotes,
    downloadUrl,
    assetSize: typeof exeAsset?.size === 'number' ? exeAsset.size : 0,
    expectedSha256,
  };
}

function downloadFileWithRedirects(url, destPath, userAgent, onProgress, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    if (!isAllowedGithubUrl(url)) {
      reject(new Error('URL unduhan diblokir (bukan domain GitHub HTTPS resmi).'));
      return;
    }

    const req = https.get(
      url,
      {
        headers: { 'User-Agent': userAgent },
        timeout: 30_000,
      },
      (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            reject(new Error('Terlalu banyak redirect saat mengunduh update.'));
            return;
          }
          const nextUrl = new URL(res.headers.location, url).toString();
          downloadFileWithRedirects(nextUrl, destPath, userAgent, onProgress, redirectsLeft - 1)
            .then(resolve)
            .catch(reject);
          return;
        }

        if (status !== 200) {
          res.resume();
          reject(new Error(`Gagal mengunduh update (HTTP ${status}).`));
          return;
        }

        const totalBytes = Number.parseInt(res.headers['content-length'] || '0', 10) || 0;
        let downloadedBytes = 0;
        const hash = crypto.createHash('sha256');
        const out = fs.createWriteStream(destPath, { mode: 0o700 });

        res.on('data', (chunk) => {
          downloadedBytes += chunk.length;
          hash.update(chunk);
          if (onProgress) {
            const percent = totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
            onProgress({ percent, downloadedBytes, totalBytes });
          }
        });

        res.pipe(out);

        out.on('finish', () => {
          out.close(() => {
            resolve({ sha256: hash.digest('hex'), downloadedBytes });
          });
        });

        out.on('error', (err) => {
          fs.rmSync(destPath, { force: true });
          reject(err);
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Unduhan update timeout.'));
    });
    req.on('error', (err) => {
      fs.rmSync(destPath, { force: true });
      reject(err);
    });
  });
}

async function downloadAndVerifyRelease(downloadUrl, destPath, expectedSha256, userAgent, onProgress) {
  const { sha256, downloadedBytes } = await downloadFileWithRedirects(
    downloadUrl,
    destPath,
    userAgent,
    onProgress
  );
  if (downloadedBytes < 1024 * 1024) {
    fs.rmSync(destPath, { force: true });
    throw new Error('File update terlalu kecil atau tidak lengkap.');
  }
  if (expectedSha256 && sha256.toLowerCase() !== expectedSha256.toLowerCase()) {
    fs.rmSync(destPath, { force: true });
    throw new Error('Verifikasi integritas SHA-256 gagal! Update dibatalkan demi keamanan.');
  }
  return { sha256, downloadedBytes };
}

function escapeBatchPath(p) {
  return String(p).replace(/%/g, '%%').replace(/"/g, '');
}

function scheduleWindowsPortableReplace({ currentExePath, downloadedExePath }) {
  const scriptPath = path.join(
    os.tmpdir(),
    `waku-update-${crypto.randomBytes(6).toString('hex')}.cmd`
  );
  const safeTarget = escapeBatchPath(currentExePath);
  const safeNew = escapeBatchPath(downloadedExePath);

  // Hanya menimpa file waku.exe; folder data/ (waku.db.enc & vault.meta.enc) tidak tersentuh sama sekali
  const script = [
    '@echo off',
    'setlocal',
    'set "COUNT=0"',
    ':RETRY',
    'timeout /t 1 /nobreak >nul',
    `move /y "${safeNew}" "${safeTarget}" >nul 2>&1`,
    'if not errorlevel 1 goto LAUNCH',
    'set /a COUNT+=1',
    'if %COUNT% LSS 30 goto RETRY',
    'goto CLEANUP',
    ':LAUNCH',
    `start "" "${safeTarget}"`,
    ':CLEANUP',
    'del "%~f0" >nul 2>&1',
    '',
  ].join('\r\n');

  fs.writeFileSync(scriptPath, script, 'utf8');

  const child = spawn('cmd.exe', ['/c', scriptPath], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
}

module.exports = {
  isAllowedGithubUrl,
  compareSemver,
  extractExpectedSha256,
  checkLatestRelease,
  downloadAndVerifyRelease,
  scheduleWindowsPortableReplace,
};
