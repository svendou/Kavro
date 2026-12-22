#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
echo "=> Syncing with origin/main (rebase)..."
git pull --rebase origin main
echo "=> Running lint hygiene check..."
npm run lint
echo "=> Running unit tests..."
npm test
echo "=> Running TypeScript check..."
./node_modules/.bin/tsc --noEmit
echo "=> Pre-release checks passed."
