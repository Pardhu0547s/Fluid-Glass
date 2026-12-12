#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
rm -f ./*.shell-extension.zip

glib-compile-schemas --strict schemas/

extra=()
for entry in *; do
    case "${entry}" in
        extension.js|prefs.js|metadata.json|stylesheet.css|schemas|pack.sh|*.zip) ;;
        *) extra+=("--extra-source=${entry}") ;;
    esac
done

gnome-extensions pack --force "${extra[@]}" .
echo "Packaged: $(ls ./*.shell-extension.zip)"
