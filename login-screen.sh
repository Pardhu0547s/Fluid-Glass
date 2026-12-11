#!/usr/bin/env bash
# Puts Fluid Glass on the login screen (GDM) as well. install.sh runs this for
# you (skip with ./install.sh --no-login-screen); it needs sudo.
#
#   sudo ./login-screen.sh --install   copy Fluid Glass and your current look
#                                      (settings and wallpaper) to the login screen
#   sudo ./login-screen.sh --remove    put the login screen back as it was
#
# Run --install again after changing Fluid Glass settings, the wallpaper or
# updating the extension, so the login screen picks up the changes.
# Everything this script changes is listed in ${STATE_DIR}/changes and is
# undone by --remove. Log out to see the result.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UUID="fluid-glass@pardhu0547s.github.io"
# FG_LOGIN_TEST_ROOT: tests only; every system path goes under this folder.
ROOT="${FG_LOGIN_TEST_ROOT:-}"
SYS_EXT="${ROOT}/usr/share/gnome-shell/extensions/${UUID}"
GDM_PROFILE="${ROOT}/etc/dconf/profile/gdm"
GDM_DB_DIR="${ROOT}/etc/dconf/db/gdm.d"
GDM_KEYFILE="${GDM_DB_DIR}/99-fluid-glass"
STATE_DIR="${ROOT}/var/lib/fluid-glass"
CHANGES="${STATE_DIR}/changes"

info() { printf '==> %s\n' "$*"; }
die()  { printf 'Error: %s\n' "$*" >&2; exit 1; }

usage() { sed -n '2,11p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

dconf_update() { if [[ -n "${ROOT}" ]]; then dconf update "${ROOT}/etc/dconf/db"; else dconf update; fi; }

[[ "${EUID}" -eq 0 || -n "${ROOT}" ]] || die "run with sudo: sudo $0 ${1:---install}"
command -v dconf >/dev/null || die "dconf is required (package dconf-cli)"

remove() {
  rm -rf "${SYS_EXT}"
  rm -f "${GDM_KEYFILE}"
  if [[ -f "${CHANGES}" ]]; then
    if grep -qx 'profile-created' "${CHANGES}"; then
      rm -f "${GDM_PROFILE}"
    elif grep -qx 'profile-edited' "${CHANGES}" && [[ -f "${STATE_DIR}/gdm-profile.orig" ]]; then
      cp -a "${STATE_DIR}/gdm-profile.orig" "${GDM_PROFILE}"
    fi
  fi
  rmdir "${GDM_DB_DIR}" 2>/dev/null || true
  dconf_update
  rm -rf "${STATE_DIR}"
}

case "${1:-}" in
  --install) ;;
  --remove)
    remove
    info "Fluid Glass removed from the login screen. Log out to see the normal login screen."
    exit 0 ;;
  -h|--help|"") usage; exit 0 ;;
  *) usage; die "unknown option '$1'" ;;
esac

# The person who ran sudo: their settings and wallpaper are copied.
USER_NAME="${SUDO_USER:-}"
[[ -n "${ROOT}" ]] && USER_NAME="${USER_NAME:-$(id -un)}"
[[ -n "${USER_NAME}" && "${USER_NAME}" != root ]] || die "run it with sudo from your own account, not as root"
USER_HOME="$(getent passwd "${USER_NAME}" | cut -d: -f6)"
as_user() {
  if [[ "$(id -un)" == "${USER_NAME}" ]]; then "$@"; else sudo -u "${USER_NAME}" env HOME="${USER_HOME}" "$@"; fi
}

[[ -f "${REPO_DIR}/fluid-glass/metadata.json" ]] || die "run this from the Fluid Glass project folder"

# Start from a clean state so a re-install never leaves stale files behind.
if [[ -f "${CHANGES}" ]]; then
  remove >/dev/null
fi
mkdir -p "${STATE_DIR}"
: > "${CHANGES}"

info "Installing Fluid Glass for the login screen in ${SYS_EXT}"
rm -rf "${SYS_EXT}"
mkdir -p "$(dirname "${SYS_EXT}")"
cp -a "${REPO_DIR}/fluid-glass" "${SYS_EXT}"
rm -f "${SYS_EXT}/pack.sh" "${SYS_EXT}"/*.zip
glib-compile-schemas --strict "${SYS_EXT}/schemas"
[[ -n "${ROOT}" ]] || chown -R root:root "${SYS_EXT}"
chmod -R u=rwX,go=rX "${SYS_EXT}"

# Wallpaper: the one shown for the user's current light/dark style.
scheme="$(as_user gsettings get org.gnome.desktop.interface color-scheme 2>/dev/null || true)"
key=picture-uri
[[ "${scheme}" == *prefer-dark* ]] && key=picture-uri-dark
uri="$(as_user gsettings get org.gnome.desktop.background "${key}" 2>/dev/null | tr -d "'")"
wallpaper="$(python3 -c 'import sys, urllib.parse as u; p = u.urlparse(sys.argv[1]); print(u.unquote(p.path) if p.scheme == "file" else "")' "${uri}")"
if [[ -f "${wallpaper}" ]] && [[ "${wallpaper,,}" =~ \.(jpe?g|png|webp|jxl|svg)$ ]]; then
  install -m 644 "${wallpaper}" "${SYS_EXT}/login-wallpaper"
  info "Login wallpaper: ${wallpaper}"
else
  info "Your wallpaper (${uri:-none}) is not a single image; the login screen keeps its own background"
fi

# GDM reads settings from the "gdm" dconf profile; make sure it uses the
# system database where our settings go.
if [[ ! -f "${GDM_PROFILE}" ]]; then
  mkdir -p "$(dirname "${GDM_PROFILE}")"
  printf 'user-db:user\nsystem-db:gdm\nfile-db:/usr/share/gdm/greeter-dconf-defaults\n' > "${GDM_PROFILE}"
  echo profile-created >> "${CHANGES}"
elif ! grep -qx 'system-db:gdm' "${GDM_PROFILE}"; then
  cp -a "${GDM_PROFILE}" "${STATE_DIR}/gdm-profile.orig"
  sed -i '1a system-db:gdm' "${GDM_PROFILE}"
  echo profile-edited >> "${CHANGES}"
fi

# Enable the extension for GDM and give it the user's Fluid Glass settings.
mkdir -p "${GDM_DB_DIR}"
{
  echo "# Written by Fluid Glass login-screen.sh; removed by: sudo ./login-screen.sh --remove"
  echo "[org/gnome/shell]"
  echo "enabled-extensions=['${UUID}']"
  echo
  as_user dconf dump /org/gnome/shell/extensions/fluid-glass/ | python3 -c '
import re, sys
base = "org/gnome/shell/extensions/fluid-glass"
for line in sys.stdin:
    m = re.match(r"^\[(.*)\]$", line.strip())
    if m:
        sub = m.group(1).strip("/")
        print(f"[{base}/{sub}]" if sub else f"[{base}]")
    else:
        print(line, end="")
'
} > "${GDM_KEYFILE}"
chmod 644 "${GDM_KEYFILE}"
echo keyfile >> "${CHANGES}"
dconf_update

info "Done. Log out to see Fluid Glass on the login screen."
info "To undo: sudo $0 --remove"
