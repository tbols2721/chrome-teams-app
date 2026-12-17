#!/usr/bin/env bash
# Updates this copy of the source to the newest version on GitHub, then checks
# and builds it into dist/ (scripts/build.sh). Chrome does not let a script
# reload an extension: the script says what to select in Chrome after it.
# Usage: scripts/update.sh
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
root="$(pwd)"

version() { node -p "require('./package.json').version"; }

# A pull could mix the update with your own changes: stop before it does.
if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  echo "This folder has changes that are not committed:" >&2
  git status --short --untracked-files=no >&2
  echo "Commit them, or put them aside with \"git stash\", then run this again." >&2
  exit 1
fi

if ! git rev-parse --abbrev-ref --symbolic-full-name '@{upstream}' >/dev/null 2>&1; then
  echo "The branch $(git rev-parse --abbrev-ref HEAD) does not follow a branch on GitHub." >&2
  echo "Run \"git checkout main\", then run this again." >&2
  exit 1
fi

before_commit="$(git rev-parse HEAD)"
before_version="$(version)"

git fetch --quiet
# The update applies only when it follows on from this copy, so nothing is merged by surprise.
if ! git merge-base --is-ancestor HEAD '@{upstream}' && ! git merge-base --is-ancestor '@{upstream}' HEAD; then
  echo "This copy has commits that GitHub does not have, so the update does not follow on from it." >&2
  echo "Nothing changed. To put your commits after the update, run \"git pull --rebase\", then run this again." >&2
  exit 1
fi
if ! git merge --ff-only --quiet '@{upstream}'; then
  echo "Git could not apply the update: see its message above. Nothing changed." >&2
  exit 1
fi

after_version="$(version)"

# Built each time, also with nothing new from GitHub: dist/ can be older than
# the source (after a "git pull" by hand), and a build cannot tell.
scripts/build.sh

echo
if [[ "$(git rev-parse HEAD)" == "${before_commit}" ]]; then
  echo "No new version on GitHub. Recap Export ${after_version} is built again in:"
elif [[ "${before_version}" == "${after_version}" ]]; then
  echo "Recap Export ${after_version} (with the newest changes) is built in:"
else
  echo "Recap Export ${before_version} -> ${after_version} is built in:"
fi
echo "  ${root}/dist"
echo
echo "Now, in Chrome:"
echo "  1. Open chrome://extensions and select the reload arrow on the Recap Export card."
echo "     Its Details > Source must be the folder above. If it is another folder, that"
echo "     is the copy Chrome uses: update that one instead. Loading this folder as a"
echo "     new extension starts with empty settings and no saved meetings."
echo "  2. Load your Teams tabs again, so that they get the new version."
