#!/usr/bin/env bash
# Boots an isolated, headless GNOME Shell in login-screen (gdm) mode with
# Fluid Glass enabled, as `./install.sh` (sync-gdm.sh) sets it up, and
# reports the checks from tests/login-driver plus any JS error.
#
#   tests/run-login-screen.sh               FG_TEST_SHOTS=<dir> saves a screenshot
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UUID="fluid-glass@pardhu0547s.github.io"
DRIVER="fg-login-test-driver@local"

SANDBOX="$(mktemp -d -t fluid-glass-login.XXXXXX)"
trap 'cp "${SANDBOX}/shell.log" "${FG_KEEP_LOG:-/dev/null}" 2>/dev/null; rm -rf "${SANDBOX}"' EXIT
export HOME="${SANDBOX}/home" XDG_CONFIG_HOME="${SANDBOX}/home/.config" \
       XDG_DATA_HOME="${SANDBOX}/home/.local/share" XDG_CACHE_HOME="${SANDBOX}/home/.cache" \
       XDG_RUNTIME_DIR="${SANDBOX}/run"
mkdir -p "${XDG_DATA_HOME}/gnome-shell/extensions" "${XDG_CONFIG_HOME}" "${XDG_CACHE_HOME}" "${XDG_RUNTIME_DIR}"
chmod 700 "${XDG_RUNTIME_DIR}"
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS

EXT="${XDG_DATA_HOME}/gnome-shell/extensions"
cp -r "${REPO}/fluid-glass" "${EXT}/${UUID}"
glib-compile-schemas "${EXT}/${UUID}/schemas"
cp -r "${REPO}/tests/login-driver" "${EXT}/${DRIVER}"
# The settings snapshot sync-gdm.sh gives the login screen, with a wallpaper.
wp=""
for f in /usr/share/backgrounds/*.{png,jpg}; do [[ -e "${f}" ]] && { wp="${f}"; break; }; done
mkdir -p "${XDG_CONFIG_HOME}/fluid-glass"
# Dark Glass off and a menu tint, as the user's preset would set them.
printf '{"wallpaper-path": "%s", "schemas": {"glass": {"glass-dark": "false", "menu-tint-strength": "0.27"}}}\n' "${wp}" > "${XDG_CONFIG_HOME}/fluid-glass/greeter-prefs.json"

LOG="${SANDBOX}/shell.log"
dbus-run-session -- bash -c "
  gsettings set org.gnome.shell disable-user-extensions false
  gsettings set org.gnome.shell enabled-extensions \"['${UUID}', '${DRIVER}']\"
  timeout --signal=TERM 90 gnome-shell --headless --wayland --no-x11 --virtual-monitor 1920x1080 --mode=gdm
" > "${LOG}" 2>&1 || true

grep -E '\[FG-LOGIN\]' "${LOG}" || echo "(driver produced no output)"
echo
echo "== JS errors"
grep -nE 'JS ERROR|Gjs-CRITICAL' "${LOG}" | head -40
echo
if grep -q 'JS ERROR' "${LOG}" && grep -E 'JS ERROR' "${LOG}" | grep -q "${UUID}\|fluid-glass"; then exit 1; fi
grep -q '\[FG-LOGIN\] FAIL' "${LOG}" && exit 1
grep -q '\[FG-LOGIN\] DONE' "${LOG}" || { echo "Driver did not finish"; tail -30 "${LOG}"; exit 1; }
