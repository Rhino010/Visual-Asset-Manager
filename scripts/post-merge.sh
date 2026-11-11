#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

npm ci --no-audit --no-fund

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "DATABASE_URL is required to apply the development database schema." >&2
  exit 1
fi

npm run db:push
npm run build
