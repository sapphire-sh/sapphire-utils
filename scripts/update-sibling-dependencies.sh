#!/bin/zsh

setopt pipefail

DRY_RUN=false
[[ "$1" == "--dry-run" ]] && DRY_RUN=true

PARENT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
PACKAGE="@sapphire-sh/utils"
LATEST="$(npm view "$PACKAGE" version 2>/dev/null)"

LOCAL="$(sed -n 's/.*"version": *"\(.*\)".*/\1/p' "$PARENT_DIR/sapphire-utils/package.json" | head -1)"

if [[ -z "$LATEST" ]]; then
  echo "failed to fetch latest version of $PACKAGE"
  exit 1
fi

if [[ "$LOCAL" != "$LATEST" ]]; then
  if [[ "$(printf '%s\n%s' "$LOCAL" "$LATEST" | sort -V | head -1)" == "$LOCAL" ]]; then
    echo "version mismatch: local $LOCAL < npm $LATEST (pull first)"
  else
    echo "version mismatch: local $LOCAL > npm $LATEST (publish first)"
  fi
  exit 1
fi

install_dependencies() {
  (cd "$1" && npm install --no-audit --no-fund --ignore-scripts 2>&1 | tail -1)
}

run_bootstrap() {
  (cd "$1" && npm run bootstrap 2>&1 | tail -1)
}

# Prints whether the project has a bootstrap script and the version it declares for the package, or nothing when it does not depend on the package.
read_manifest() {
  node -e '
    const [, manifestPath, packageName] = process.argv;
    const manifest = require(manifestPath);
    const range = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]
      .map((field) => manifest[field]?.[packageName])
      .find((value) => value !== undefined);

    if (range !== undefined) {
      console.log(manifest.scripts?.bootstrap !== undefined, range.replace(/^\D+(?=\d)/, ""));
    }
  ' "$1" "$PACKAGE"
}

# package.json.previous stays until every step has succeeded, so the next run can undo a run that was cut off.
update_project() {
  local pkg="$1"
  local dir="$(dirname "$pkg")"
  local label="${dir#$PARENT_DIR/}"

  if [[ -f "$pkg.previous" ]]; then
    if $DRY_RUN; then
      echo "$label: package.json.previous found, a run without --dry-run restores it"
    else
      mv "$pkg.previous" "$pkg"
    fi
  fi

  local manifest
  manifest="$(read_manifest "$pkg")" || return
  [[ -z "$manifest" ]] && return

  local has_bootstrap current
  read -r has_bootstrap current <<< "$manifest"

  if [[ "$current" == "$LATEST" ]]; then
    echo "$label: already $LATEST ✓"
    return
  fi

  echo "$label: $current → $LATEST"
  $DRY_RUN && return

  sed -i .previous "s|\"$PACKAGE\": *\"[^\"]*\"|\"$PACKAGE\": \"^$LATEST\"|" "$pkg"

  local failed_step=""
  if ! install_dependencies "$dir"; then
    failed_step="npm install"
  elif $has_bootstrap; then
    local content_before_bootstrap="$(<"$pkg")"

    if ! run_bootstrap "$dir"; then
      failed_step="bootstrap"
    # bootstrap can add dependencies to package.json, so the lockfile is refreshed when it changed the file
    elif [[ "$(<"$pkg")" != "$content_before_bootstrap" ]] && ! install_dependencies "$dir"; then
      failed_step="npm install after bootstrap"
    fi
  fi

  if [[ -n "$failed_step" ]]; then
    mv "$pkg.previous" "$pkg"
    echo "$label: $failed_step failed, package.json restored"
    return
  fi

  rm "$pkg.previous"
}

echo "latest $PACKAGE: $LATEST"
$DRY_RUN && echo "(dry run)"
echo ""

find "$PARENT_DIR" -maxdepth 3 -name package.json -not -path '*/node_modules/*' -not -path '*/sapphire-utils/*' | while read -r pkg; do
  update_project "$pkg"
done
