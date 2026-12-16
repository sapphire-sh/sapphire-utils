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

echo "latest $PACKAGE: $LATEST"
$DRY_RUN && echo "(dry run)"
echo ""

find "$PARENT_DIR" -maxdepth 3 -name package.json -not -path '*/node_modules/*' -not -path '*/sapphire-utils/*' | while read -r pkg; do
  dir="$(dirname "$pkg")"
  label="${dir#$PARENT_DIR/}"

  if grep -q "\"$PACKAGE\"" "$pkg" 2>/dev/null; then
    current="$(grep -o "\"$PACKAGE\": *\"[^\"]*\"" "$pkg" | head -1 | sed 's/.*"[^0-9]*\([0-9][^"]*\)".*/\1/')"

    if [[ "$current" == "$LATEST" ]]; then
      echo "$label: already $LATEST ✓"
    else
      echo "$label: $current → $LATEST"
      if ! $DRY_RUN; then
        sed -i .previous "s|\"$PACKAGE\": *\"[^\"]*\"|\"$PACKAGE\": \"^$LATEST\"|" "$pkg"
        if install_dependencies "$dir"; then
          rm "$pkg.previous"
          # bootstrap can add dependencies to package.json, so the lockfile is refreshed after it
          if grep -q '"bootstrap"' "$pkg" && ! { run_bootstrap "$dir" && install_dependencies "$dir"; }; then
            echo "$label: bootstrap failed (manual fix needed)"
          fi
        else
          mv "$pkg.previous" "$pkg"
          echo "$label: npm install failed, package.json restored"
        fi
      fi
    fi
  fi
done
