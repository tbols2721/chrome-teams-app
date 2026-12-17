#!/usr/bin/env bash
# Checks and builds the extension into dist/.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

npm ci --no-audit --no-fund
npm run typecheck
npm test
npm run build

echo "Built dist/. Load it in chrome://extensions with \"Load unpacked\"."
