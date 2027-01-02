#!/usr/bin/env bash
# Builds a release ZIP for the Chrome Web Store, with a SHA-256 checksum.
# Usage: scripts/release.sh [--e2e] [--dist-only]
#   --e2e   also run the browser test and the speed test with its budgets
#           (needs Chrome for Testing or Chromium)
#   --dist-only   CI runs the root browser check in a separate parallel job
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

run_e2e=false
dist_only=false
for arg in "$@"; do
  case "$arg" in
    --e2e) run_e2e=true ;;
    --dist-only) dist_only=true ;;
    *) echo "Unknown argument: $arg" >&2; exit 1 ;;
  esac
done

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
python3 -B scripts/changelog.py --check
if [[ "${run_e2e}" == true ]]; then
  npm run e2e
  if [[ "$dist_only" == false ]]; then RECAP_EXTENSION_DIR="$PWD" npm run e2e; fi
  npm run perf
fi

mkdir -p release
rm -f "release/${artifact}" "release/${artifact}.sha256"
# Use stable paths, order, metadata and uncompressed entries for byte reproducibility.
python3 - "$artifact" <<'PYZIP'
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_STORED
import sys
root = Path("dist")
with ZipFile(Path("release") / sys.argv[1], "w", compression=ZIP_STORED) as archive:
    for file in sorted(root.rglob("*")):
        if file.is_file():
            info = ZipInfo(file.relative_to(root).as_posix(), date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, file.read_bytes())
PYZIP
python3 -B scripts/changelog.py --verify-zip "release/${artifact}"
(cd release && sha256sum "${artifact}" > "${artifact}.sha256")

echo "Built release/${artifact}"
cat "release/${artifact}.sha256"
