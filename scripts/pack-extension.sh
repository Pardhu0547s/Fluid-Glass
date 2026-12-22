#!/usr/bin/env bash
# Packs the extension into <uuid>.shell-extension.zip, written inside the
# extension folder.
#
#   scripts/pack-extension.sh [--ego] [extension folder]   (default: ./fluid-glass)
#
# --ego  The build for extensions.gnome.org: leaves out the login screen
#        (no `gdm` session mode, no login/sync-gdm.sh). The login screen look
#        is only available from `./install.sh`.
set -euo pipefail

EGO="false"
if [[ "${1:-}" == "--ego" ]]; then
    EGO="true"
    shift
fi

EXT_DIR="$(cd "${1:-$(dirname "${BASH_SOURCE[0]}")/../fluid-glass}" && pwd)"
rm -f "${EXT_DIR}"/*.shell-extension.zip

glib-compile-schemas --strict "${EXT_DIR}/schemas/"

SRC="${EXT_DIR}"
if [[ "${EGO}" == "true" ]]; then
    SRC="$(mktemp -d)"
    trap 'rm -rf "${SRC}"' EXIT
    cp -r "${EXT_DIR}/." "${SRC}/"
    rm -f "${SRC}/login/sync-gdm.sh"
    python3 - "${SRC}/metadata.json" <<'PY'
import json, sys
path = sys.argv[1]
with open(path) as f:
    meta = json.load(f)
meta['session-modes'] = [m for m in meta.get('session-modes', []) if m != 'gdm']
with open(path, 'w') as f:
    json.dump(meta, f, indent=2)
    f.write('\n')
PY
fi

cd "${SRC}"
extra=()
for entry in *; do
    case "${entry}" in
        extension.js|prefs.js|metadata.json|stylesheet.css|schemas|*.zip) ;;
        *) extra+=("--extra-source=${entry}") ;;
    esac
done

gnome-extensions pack --force --out-dir="${EXT_DIR}" "${extra[@]}" .
echo "Packaged: $(ls "${EXT_DIR}"/*.shell-extension.zip)"
