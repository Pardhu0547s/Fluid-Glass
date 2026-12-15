#!/usr/bin/env bash
# Packs the extension into <uuid>.shell-extension.zip (for extensions.gnome.org
# or a manual install), written inside the extension folder.
#
#   scripts/pack-extension.sh [extension folder]   (default: ./fluid-glass)
set -euo pipefail

EXT_DIR="$(cd "${1:-$(dirname "${BASH_SOURCE[0]}")/../fluid-glass}" && pwd)"
cd "${EXT_DIR}"
rm -f ./*.shell-extension.zip

glib-compile-schemas --strict schemas/

extra=()
for entry in *; do
    case "${entry}" in
        extension.js|prefs.js|metadata.json|stylesheet.css|schemas|*.zip) ;;
        *) extra+=("--extra-source=${entry}") ;;
    esac
done

gnome-extensions pack --force "${extra[@]}" .
echo "Packaged: ${EXT_DIR}/$(ls ./*.shell-extension.zip)"
