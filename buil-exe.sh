#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP_DIR="$ROOT_DIR/desktop"
DIST_WIN="$ROOT_DIR/dist-win"

cd "$ROOT_DIR"

echo "==> [1/6] Memeriksa dependensi..."
if [ ! -d "$ROOT_DIR/node_modules" ]; then
  npm install
fi
if [ ! -d "$ROOT_DIR/server/node_modules" ]; then
  npm --prefix "$ROOT_DIR/server" install
fi
if [ ! -d "$ROOT_DIR/client/node_modules" ]; then
  npm --prefix "$ROOT_DIR/client" install
fi
if [ ! -d "$DESKTOP_DIR/node_modules" ]; then
  npm --prefix "$DESKTOP_DIR" install
fi

echo "==> [2/6] Generate Prisma Client (termasuk binary target Windows)..."
npm --prefix "$ROOT_DIR/server" run db:generate

echo "==> [3/6] Build frontend React + Vite..."
npm --prefix "$ROOT_DIR/client" run build

echo "==> [4/6] Bundle backend Express ke CommonJS (esbuild)..."
rm -rf "$DESKTOP_DIR/server.cjs" "$DESKTOP_DIR/public" "$DESKTOP_DIR/prisma-win" "$DIST_WIN"
mkdir -p "$DESKTOP_DIR/prisma-win"

npx esbuild "$ROOT_DIR/server/src/index.ts" \
  --bundle \
  --platform=node \
  --target=node22 \
  --format=cjs \
  --external:*.node \
  --external:cpu-features \
  --outfile="$DESKTOP_DIR/server.cjs"

echo "==> [5/6] Menyiapkan aset frontend, icon, Prisma Windows engine, & template .env..."
cp -r "$ROOT_DIR/client/dist" "$DESKTOP_DIR/public"
if [ -f "$ROOT_DIR/waku.ico" ]; then
  python3 - "$ROOT_DIR/waku.ico" "$DESKTOP_DIR/waku.ico" << 'PYEOF'
import sys
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
img = Image.open(src).convert("RGBA")
if img.width < 256 or img.height < 256:
    img = img.resize((256, 256), Image.Resampling.LANCZOS)
img.save(dst, format="ICO", sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
PYEOF
fi

WIN_ENGINE="$(find "$ROOT_DIR/server/node_modules/.prisma/client" -maxdepth 2 -name "query_engine-windows.dll.node" | head -n 1 || true)"
if [ -n "$WIN_ENGINE" ] && [ -f "$WIN_ENGINE" ]; then
  cp "$WIN_ENGINE" "$DESKTOP_DIR/prisma-win/query_engine-windows.dll.node"
else
  echo "[ERROR] query_engine-windows.dll.node tidak ditemukan!"
  exit 1
fi

cat > "$DESKTOP_DIR/.env.example" << 'EOF'
URL_API=https://gowa.example.com
SERVICE_USER_GOWA=your_gowa_user
SERVICE_PASSWORD_GOWA=your_gowa_password
DEVICE_ID=your_device_id
DATABASE_URL="postgresql://user:password@host:5432/wa-js"
PORT=3001
JWT_SECRET=ganti_dengan_rahasia_minimal_32_karakter
APP_ENCRYPTION_KEY=ganti_dengan_kunci_enkripsi_minimal_32_karakter
EOF

echo "==> [6/6] Packaging Installer Desktop Windows (NSIS + Auto-Update)..."
npm --prefix "$DESKTOP_DIR" run build:win

# Salin .env.example ke folder output
cp "$DESKTOP_DIR/.env.example" "$DIST_WIN/.env.example"

APP_VERSION="$(node -p "require('$DESKTOP_DIR/package.json').version")"

echo ""
echo "=========================================================="
echo "  Build Installer Desktop Windows (WAKU v$APP_VERSION) selesai!"
echo "  Installer NSIS  : $DIST_WIN/WAKU-Setup-$APP_VERSION.exe"
echo "  Metadata Update : $DIST_WIN/latest.yml"
echo "  Delta Blockmap  : $DIST_WIN/WAKU-Setup-$APP_VERSION.exe.blockmap"
echo ""
echo "  Upload ke GitHub Releases (kotajakarta/waku) untuk auto-update:"
echo "  - WAKU-Setup-$APP_VERSION.exe"
echo "  - WAKU-Setup-$APP_VERSION.exe.blockmap"
echo "  - latest.yml"
echo ""
echo "  Data & Database Vault disimpan terpisah & aman di:"
echo "  %APPDATA%\\waku-desktop\\data (tidak tersentuh saat update/uninstall)"
echo "=========================================================="
