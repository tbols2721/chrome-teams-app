#!/usr/bin/env bash
# Builds a release ZIP for the Chrome Web Store, with a SHA-256 checksum.
# Usage: scripts/release.sh [--e2e]
#   --e2e   also run the browser test and the speed test with its budgets
#           (needs Chrome for Testing or Chromium)
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

run_e2e=false
if [[ "${1:-}" == "--e2e" ]]; then
  run_e2e=true
fi

version="$(jq -r .version package.json)"
manifest_version="$(jq -r .version src/manifest.json)"
if [[ "${version}" != "${manifest_version}" ]]; then
  echo "package.json has version ${version}, but src/manifest.json has ${manifest_version}." >&2
  exit 1
fi

artifact="recap-export-${version}.zip"

npm ci --no-audit --no-fund
npm run typecheck
npm test
npm run build
if [[ "${run_e2e}" == true ]]; then
  npm run e2e
  npm run perf
fi

mkdir -p release
rm -f "release/${artifact}" "release/${artifact}.sha256"
# -X leaves out extra file attributes, so the ZIP is the same on each machine.
(cd dist && find . -type f | LC_ALL=C sort | zip -q -X "../release/${artifact}" -@)
(cd release && sha256sum "${artifact}" > "${artifact}.sha256")

echo "Built release/${artifact}"
cat "release/${artifact}.sha256"
