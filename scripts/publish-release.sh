#!/usr/bin/env bash
# GitHub-hosted release job only, after exact Build/root/security/CodeQL checks.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
: "${VERSION:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_REPOSITORY_ID:?}" "${GITHUB_SHA:?}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]]
[[ "$GITHUB_REPOSITORY_ID" == 1500809753 && "$GITHUB_REPOSITORY" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]
declared_version="$(jq -er .version package.json)"
[[ "$declared_version" == "$VERSION" ]]
tag="v${VERSION}"
zip="recap-export-${VERSION}.zip"
# Both locally checked bytes must agree; remote checksum is never a filename.
(cd release && sha256sum -- "$zip" | cmp - "${zip}.sha256")
sum="$(sha256sum -- "release/$zip" | cut -d' ' -f1)"
python3 -B scripts/changelog.py --verify-zip "release/$zip"
scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT
python3 -B scripts/changelog.py --notes "$sum" > "$scratch/notes.md"
current_main() { local actual; actual="$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)" || return 1; [[ "$actual" == "$GITHUB_SHA" ]]; }
tag_commit() { gh api "repos/$GITHUB_REPOSITORY/commits/$tag" --jq .sha; }
assert_tag() { local actual; actual="$(tag_commit)" || return 1; [[ "$actual" == "$1" ]]; }
# The authenticated releases list includes drafts. Count all paginated matches
# rather than mistaking failed or ambiguous tag lookup for absence.
select_release() {
  gh api --paginate "repos/$GITHUB_REPOSITORY/releases?per_page=100" | jq -ser --arg tag "$tag" '[.[][] | select(.tag_name==$tag)] | if length==0 then "absent" elif length==1 and (.[0].id|type)=="number" and .[0].id>0 and (.[0].id|floor)==.[0].id then .[0].id|tostring else error("ambiguous release identity") end'
}
release_metadata() { gh api "repos/$GITHUB_REPOSITORY/releases/$release_id" > "$scratch/state.json"; }
assert_release() { local selected; selected="$(select_release)" || return 1; [[ "$selected" == "$release_id" ]]; }
verify_remote() {
  local state="$1" target="$2" download name asset bytes
  assert_release
  release_metadata
  python3 -B scripts/changelog.py --verify-release "$scratch/state.json" "$scratch/notes.md" "$target" "$state" "$release_id" > "$scratch/assets-current.json"
  if [[ -e "$scratch/assets-pinned.json" ]]; then cmp "$scratch/assets-current.json" "$scratch/assets-pinned.json"; else cp "$scratch/assets-current.json" "$scratch/assets-pinned.json"; fi
  assert_tag "$target"
  download="$(mktemp -d "$scratch/assets.XXXXXX")"
  for name in "$zip" "$zip.sha256"; do
    asset="$(jq -er --arg name "$name" '.[$name]' "$scratch/assets-pinned.json")"
    [[ "$asset" =~ ^[1-9][0-9]{0,19}$ ]]
    bytes="$(stat -c %s "release/$name")"
    gh api "repos/$GITHUB_REPOSITORY/releases/assets/$asset" -H 'Accept: application/octet-stream' | head -c "$((bytes+1))" > "$download/$name"
    cmp "$download/$name" "release/$name"
  done
  python3 -B scripts/changelog.py --verify-zip "$download/$zip"
  assert_release
  release_metadata
  python3 -B scripts/changelog.py --verify-release "$scratch/state.json" "$scratch/notes.md" "$target" "$state" "$release_id" > "$scratch/assets-current.json"
  cmp "$scratch/assets-current.json" "$scratch/assets-pinned.json"
  assert_tag "$target"
}
current_main || { echo 'Tested SHA is no longer main.'; exit 1; }
release_id="$(select_release)"
if [[ "$release_id" != absent ]]; then
  [[ "$release_id" =~ ^[1-9][0-9]{0,19}$ ]]
  release_metadata
  target="$(tag_commit)"
  [[ "$target" =~ ^[0-9a-f]{40}$ ]]
  draft_state="$(jq -er '.draft | tostring' "$scratch/state.json")"
  if [[ "$draft_state" == false ]]; then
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
  reserved_ref="$(gh api "repos/$GITHUB_REPOSITORY/git/ref/tags/$tag" --jq .object.sha)"
  [[ "$reserved_ref" == "$GITHUB_SHA" ]]
  current_main || exit 1
  gh release create "$tag" --draft --verify-tag "release/$zip" "release/${zip}.sha256" \
    --target "$GITHUB_SHA" --title "Recap Export ${VERSION}" --notes-file "$scratch/notes.md"
  release_id="$(select_release)"
  [[ "$release_id" =~ ^[1-9][0-9]{0,19}$ ]]
fi
# Publication is permitted only after exact draft metadata, body and both
# downloaded asset bytes pass, and the immutable tag and current main agree.
verify_remote draft "$GITHUB_SHA"
current_main || exit 1
assert_tag "$GITHUB_SHA"
assert_release
gh api --method PATCH "repos/$GITHUB_REPOSITORY/releases/$release_id" -F draft=false --silent
verify_remote public "$GITHUB_SHA"
echo "Published and verified $tag."
