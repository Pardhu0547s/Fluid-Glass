#!/usr/bin/env bash
# Installs the Fluid Glass GNOME Shell extension for the current user, and
# puts it on the login screen too (that part asks for your password once).
# Your own GTK, shell and icon themes are left as they are.
#
#   ./install.sh                    install or update, then enable
#   ./install.sh --no-login-screen  the same, without the login screen
#   ./install.sh --uninstall        disable and remove (login screen too)
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="${REPO_DIR}/fluid-glass"
UUID="fluid-glass@pardhu0547s.github.io"
DEST="${XDG_DATA_HOME:-${HOME}/.local/share}/gnome-shell/extensions/${UUID}"
LOGIN_SCREEN="${REPO_DIR}/login-screen.sh"

info() { printf '==> %s\n' "$*"; }
warn() { printf 'Warning: %s\n' "$*" >&2; }
die()  { printf 'Error: %s\n' "$*" >&2; exit 1; }

usage() {
  sed -n '2,8p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

WITH_LOGIN_SCREEN=true
UNINSTALL=false
for arg in "$@"; do
  case "${arg}" in
    -x|--extension-only) ;;   # kept for old instructions
    --no-login-screen) WITH_LOGIN_SCREEN=false ;;
    -r|--remove|--uninstall) UNINSTALL=true ;;
    -h|--help) usage; exit 0 ;;
    *) usage; die "unknown option '${arg}'" ;;
  esac
done

if ${UNINSTALL}; then
  if [[ -d /var/lib/fluid-glass ]]; then
    info "Removing Fluid Glass from the login screen (asks for your password)"
    sudo "${LOGIN_SCREEN}" --remove || warn "could not remove it from the login screen; run: sudo ${LOGIN_SCREEN} --remove"
  fi
  gnome-extensions disable "${UUID}" 2>/dev/null || true
  rm -rf "${DEST}"
  info "Removed ${DEST}. Log out and back in to finish."
  exit 0
fi

command -v glib-compile-schemas >/dev/null || die "glib-compile-schemas is required (package libglib2.0-bin)"

info "Installing Fluid Glass to ${DEST}"
mkdir -p "${DEST}"
if command -v rsync >/dev/null; then
  rsync -a --delete --exclude='pack.sh' --exclude='*.zip' --exclude='login-wallpaper' "${SRC}/" "${DEST}/"
else
  rm -rf "${DEST}"
  cp -a "${SRC}" "${DEST}"
  rm -f "${DEST}/pack.sh" "${DEST}"/*.zip "${DEST}/login-wallpaper"
fi
glib-compile-schemas --strict "${DEST}/schemas/"
gnome-extensions enable "${UUID}" 2>/dev/null || true

if ${WITH_LOGIN_SCREEN}; then
  info "Setting up the login screen (asks for your password; skip with --no-login-screen)"
  sudo "${LOGIN_SCREEN}" --install ||
    warn "the login screen was not set up; run later: sudo ${LOGIN_SCREEN} --install"
fi

info "Done. Log out and back in to load the new version."
info "Settings: gnome-extensions prefs ${UUID}"
