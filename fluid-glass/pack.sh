#!/usr/bin/env bash
# Build the installable extension zip.
#
# Every top-level directory and source file is included automatically, so a
# new module can never be silently left out of the package.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
rm -f ./*.shell-extension.zip

glib-compile-schemas --strict schemas/

extra=()
for entry in *; do
    case "${entry}" in
        # Packed by gnome-extensions itself, or not part of the extension.
        extension.js|prefs.js|metadata.json|stylesheet.css|schemas|pack.sh|*.zip) ;;
        *) extra+=("--extra-source=${entry}") ;;
    esac
done

gnome-extensions pack --force "${extra[@]}" .
echo "Packaged: $(ls ./*.shell-extension.zip)"
