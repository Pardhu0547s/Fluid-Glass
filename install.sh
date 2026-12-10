#!/usr/bin/env bash
# Installs the Fluid Glass GNOME Shell extension for the current user.
# Your own GTK, shell and icon themes are left as they are.
#
#   ./install.sh               install or update, then enable
#   ./install.sh --uninstall   disable and remove
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="${REPO_DIR}/fluid-glass"
UUID="fluid-glass@pardhu0547s.github.io"
DEST="${XDG_DATA_HOME:-${HOME}/.local/share}/gnome-shell/extensions/${UUID}"

info() { printf '==> %s\n' "$*"; }
die()  { printf 'Error: %s\n' "$*" >&2; exit 1; }

usage() {
  sed -n '2,6p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

case "${1:-}" in
  ""|-x|--extension-only) ;;   # --extension-only is kept for old instructions
  -r|--remove|--uninstall)
    gnome-extensions disable "${UUID}" 2>/dev/null || true
    rm -rf "${DEST}"
    info "Removed ${DEST}. Log out and back in to finish."
    exit 0 ;;
  -h|--help) usage; exit 0 ;;
  *) usage; die "unknown option '$1'" ;;
esac

command -v glib-compile-schemas >/dev/null || die "glib-compile-schemas is required (package libglib2.0-bin)"

info "Installing Fluid Glass to ${DEST}"
mkdir -p "${DEST}"
if command -v rsync >/dev/null; then
  rsync -a --delete --exclude='pack.sh' --exclude='*.zip' "${SRC}/" "${DEST}/"
else
  rm -rf "${DEST}"
  cp -a "${SRC}" "${DEST}"
  rm -f "${DEST}/pack.sh" "${DEST}"/*.zip
fi
glib-compile-schemas --strict "${DEST}/schemas/"

gnome-extensions enable "${UUID}" 2>/dev/null || true
info "Done. Log out and back in to load the new version."
info "Settings: gnome-extensions prefs ${UUID}"
