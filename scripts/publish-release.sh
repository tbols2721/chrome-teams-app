#!/usr/bin/env bash
# GitHub-hosted release job only, after exact Build/root/security/CodeQL checks.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
: "${VERSION:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_REPOSITORY_ID:?}" "${GITHUB_SHA:?}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]]
[[ "$GITHUB_REPOSITORY_ID" == 1500809753 && "$GITHUB_REPOSITORY" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]
[[ "$(jq -r .version package.json)" == "$VERSION" ]]
tag="v${VERSION}"
zip="recap-export-${VERSION}.zip"
# Both locally checked bytes must agree; remote checksum is never a filename.
(cd release && sha256sum -- "$zip" | cmp - "${zip}.sha256")
sum="$(sha256sum -- "release/$zip" | cut -d' ' -f1)"
python3 -B scripts/changelog.py --verify-zip "release/$zip"
scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT
python3 -B scripts/changelog.py --notes "$sum" > "$scratch/notes.md"
current_main() { [[ "$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)" == "$GITHUB_SHA" ]]; }
tag_commit() { gh api "repos/$GITHUB_REPOSITORY/commits/$tag" --jq .sha; }
release_metadata() { gh release view "$tag" --json tagName,targetCommitish,isDraft,isPrerelease,assets,body > "$scratch/state.json"; }
verify_remote() {
  local state="$1" target="$2" download
  release_metadata
  python3 -B scripts/changelog.py --verify-release "$scratch/state.json" "$scratch/notes.md" "$target" "$state"
  [[ "$(tag_commit)" == "$target" ]]
  download="$(mktemp -d "$scratch/assets.XXXXXX")"
  gh release download "$tag" --pattern "$zip" --pattern "${zip}.sha256" --dir "$download"
  [[ "$(find "$download" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort)" == "$(printf '%s\n' "$zip" "${zip}.sha256" | sort)" ]]
  [[ -f "$download/$zip" && ! -L "$download/$zip" && -f "$download/$zip.sha256" && ! -L "$download/$zip.sha256" ]]
  cmp "$download/$zip" "release/$zip"
  cmp "$download/$zip.sha256" "release/$zip.sha256"
  python3 -B scripts/changelog.py --verify-zip "$download/$zip"
  release_metadata
  python3 -B scripts/changelog.py --verify-release "$scratch/state.json" "$scratch/notes.md" "$target" "$state"
  [[ "$(tag_commit)" == "$target" ]]
}
current_main || { echo 'Tested SHA is no longer main.'; exit 1; }
if release_metadata 2>/dev/null; then
  target="$(tag_commit)"
  [[ "$target" =~ ^[0-9a-f]{40}$ ]]
  if [[ "$(jq -r .isDraft "$scratch/state.json")" == false ]]; then
    # Documentation-only main runs may reuse an existing identical published version.
    git merge-base --is-ancestor "$target" "$GITHUB_SHA"
    verify_remote public "$target"
    echo "Release $tag already contains identical bytes and notes."
    exit 0
  fi
  # Recover only a complete, byte-identical draft reserved for this exact SHA.
  # A partial or mismatched draft needs human review, never an overwrite.
  [[ "$target" == "$GITHUB_SHA" ]]
else
  if git ls-remote --exit-code --tags origin "refs/tags/$tag" >/dev/null; then
    echo "Tag $tag already exists without a visible release. Resolve explicitly."; exit 1
  else
    code=$?; [[ "$code" == 2 ]] || { echo 'Unable to verify tag state.'; exit 1; }
  fi
  current_main || exit 1
  gh api --method POST "repos/$GITHUB_REPOSITORY/git/refs" -f "ref=refs/tags/$tag" -f "sha=$GITHUB_SHA" --silent
  [[ "$(gh api "repos/$GITHUB_REPOSITORY/git/ref/tags/$tag" --jq .object.sha)" == "$GITHUB_SHA" ]]
  current_main || exit 1
  gh release create "$tag" --draft --verify-tag "release/$zip" "release/${zip}.sha256" \
    --target "$GITHUB_SHA" --title "Recap Export ${VERSION}" --notes-file "$scratch/notes.md"
fi
# Publication is permitted only after exact draft metadata, body and both
# downloaded asset bytes pass, and the immutable tag and current main agree.
verify_remote draft "$GITHUB_SHA"
current_main || exit 1
[[ "$(tag_commit)" == "$GITHUB_SHA" ]]
gh release edit "$tag" --draft=false
verify_remote public "$GITHUB_SHA"
echo "Published and verified $tag."
