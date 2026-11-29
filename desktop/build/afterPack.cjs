const fs = require('node:fs');
const path = require('node:path');
const ResEdit = require('resedit');

function parseVersionTuple(versionStr) {
  const parts = String(versionStr || '1.0.0')
    .replace(/[^0-9.]/g, '')
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  while (parts.length < 4) parts.push(0);
  return parts.slice(0, 4);
}

/**
 * Electron-builder afterPack hook:
 * Embeds waku.ico and WAKU PE metadata into WAKU.exe using pure-JS resedit
 * so Linux/WSL2 builds produce the proper application icon without Wine.
 */
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  const productFilename = context.packager.appInfo.productFilename;
  const exePath = path.join(context.appOutDir, `${productFilename}.exe`);
  const iconPath = path.resolve(__dirname, '..', 'waku.ico');

  if (!fs.existsSync(exePath)) {
    throw new Error(`[afterPack] Executable not found: ${exePath}`);
  }
  if (!fs.existsSync(iconPath)) {
    throw new Error(`[afterPack] Icon file not found: ${iconPath}`);
  }

  const exeBuffer = fs.readFileSync(exePath);
  const exe = ResEdit.NtExecutable.from(exeBuffer, { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);

  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(iconPath));
  const existingGroups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const targetGroups =
    existingGroups.length > 0
      ? existingGroups.map((g) => ({ id: g.id, lang: g.lang }))
      : [{ id: 1, lang: 1033 }];

  for (const group of targetGroups) {
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
      res.entries,
      group.id,
      group.lang,
      iconFile.icons.map((item) => item.data)
    );
  }

  const viList = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  if (viList.length > 0) {
    const vi = viList[0];
    const [major, minor, patch, build] = parseVersionTuple(context.packager.appInfo.version);
    const langs = vi.getAllLanguagesForStringValues();
    const langInfo = langs[0] || { lang: 1033, codepage: 1200 };

    vi.setFileVersion(major, minor, patch, build, langInfo.lang);
    vi.setProductVersion(major, minor, patch, build, langInfo.lang);
    vi.setStringValues(langInfo, {
      ProductName: 'WAKU',
      FileDescription: 'WAKU — Enterprise Messaging',
      OriginalFilename: `${productFilename}.exe`,
      InternalName: productFilename,
      CompanyName: 'WAKU',
    });
    vi.outputToResourceEntries(res.entries);
  }

  res.outputResource(exe);
  const newBinary = Buffer.from(exe.generate());
  const tmpPath = `${exePath}.resedit.tmp`;
  fs.writeFileSync(tmpPath, newBinary);
  fs.renameSync(tmpPath, exePath);

  console.log(
    `[afterPack] Embedded waku.ico (${iconFile.icons.length} sizes) and WAKU metadata into ${path.basename(exePath)}`
  );
};
