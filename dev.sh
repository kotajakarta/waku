#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [ ! -f "$ROOT_DIR/.env" ]; then
  echo "[ERROR] File .env tidak ditemukan di $ROOT_DIR"
  exit 1
fi

echo "==> Memeriksa dependensi..."
if [ ! -d "$ROOT_DIR/node_modules" ]; then
  npm install
fi
if [ ! -d "$ROOT_DIR/server/node_modules" ]; then
  npm --prefix "$ROOT_DIR/server" install
fi
if [ ! -d "$ROOT_DIR/client/node_modules" ]; then
  npm --prefix "$ROOT_DIR/client" install
fi

echo "==> Memastikan Prisma Client tersedia..."
npm --prefix "$ROOT_DIR/server" run db:generate >/dev/null

echo ""
echo "=========================================="
echo "  WhatsApp Web — GOWA (Mode Development)"
echo "  Frontend : http://localhost:5173"
echo "  Backend  : http://localhost:3001"
echo "=========================================="
echo ""

exec npm run dev
