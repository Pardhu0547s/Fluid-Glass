#!/usr/bin/env bash
# Boot an isolated, headless GNOME Shell with Fluid Glass (and the scripted
# test-driver extension) enabled, then report every JS error it logged.
#
#   tests/run-headless.sh [seconds]          (default: 60)
#   FG_TEST_PART=stress|ui tests/run-headless.sh  half the suite (its log is
#                                            last-run-<part>.log)
#   FG_TEST_PART=smooth tests/run-headless.sh  time the frames of every
#                                            animation (needs an idle machine)
#   FG_TEST_PART=load tests/run-headless.sh  measure processor time and memory
#                                            (needs an idle machine)
#   FG_TEST_CONTROL=1 tests/run-headless.sh  same suite without Fluid Glass,
#                                            to see the shell's own noise
#
# Nothing touches the real session: dbus, dconf, XDG data/config/cache and the
# Wayland socket are all private to a temporary directory.
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DURATION="${1:-60}"
UUID="fluid-glass@pardhu0547s.github.io"
DRIVER_UUID="fg-test-driver@local"

SANDBOX="$(mktemp -d -t fluid-glass-test.XXXXXX)"
trap 'rm -rf "${SANDBOX}"' EXIT
export HOME="${SANDBOX}/home"
export XDG_CONFIG_HOME="${HOME}/.config"
export XDG_DATA_HOME="${HOME}/.local/share"
export XDG_CACHE_HOME="${HOME}/.cache"
export XDG_RUNTIME_DIR="${SANDBOX}/run"
mkdir -p "${XDG_DATA_HOME}/gnome-shell/extensions" "${XDG_CONFIG_HOME}" "${XDG_CACHE_HOME}" "${XDG_RUNTIME_DIR}"
chmod 700 "${XDG_RUNTIME_DIR}"
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
# Only the sandbox's own settings, not this machine's system-wide defaults.
echo "user-db:user" > "${SANDBOX}/dconf-profile"
export DCONF_PROFILE="${SANDBOX}/dconf-profile"

EXT_DIR="${XDG_DATA_HOME}/gnome-shell/extensions"
cp -r "${REPO}/fluid-glass" "${EXT_DIR}/${UUID}"
glib-compile-schemas "${EXT_DIR}/${UUID}/schemas"
cp -r "${REPO}/tests/driver" "${EXT_DIR}/${DRIVER_UUID}"

LOG="${SANDBOX}/shell.log"
dbus-run-session -- bash -c "
  gsettings set org.gnome.shell disable-user-extensions false
  if [ \"${FG_TEST_CONTROL:-0}\" = 1 ]; then
    gsettings set org.gnome.shell enabled-extensions \"['${DRIVER_UUID}']\"
  else
    gsettings set org.gnome.shell enabled-extensions \"['${UUID}', '${DRIVER_UUID}']\"
  fi
  export FG_TEST_CONTROL=${FG_TEST_CONTROL:-0}
  gsettings set org.gnome.shell welcome-dialog-last-shown-version '999'
  # FG_TEST_UBUNTU=1: Ubuntu session (Yaru shell theme), dark style, Ubuntu
  # Dock and desktop icons off — the setup Fluid Glass usually runs in.
  # FG_TEST_DCONF=<file>: start with these Fluid Glass settings (a dump of
  # /org/gnome/shell/extensions/fluid-glass/), e.g. to reproduce a user's look.
  if [ -n \"${FG_TEST_DCONF:-}\" ]; then
    dconf load /org/gnome/shell/extensions/fluid-glass/ < '${FG_TEST_DCONF:-/dev/null}'
  fi
  # FG_TEST_FAVORITES=\"['a.desktop']\": the dock's pinned apps (default: GNOME's)
  if [ -n \"${FG_TEST_FAVORITES:-}\" ]; then
    gsettings set org.gnome.shell favorite-apps \"${FG_TEST_FAVORITES:-}\"
  fi
  if [ -n \"${FG_TEST_UBUNTU:-}\" ]; then
    gsettings set org.gnome.desktop.interface color-scheme prefer-dark
    gsettings set org.gnome.desktop.interface gtk-theme Yaru-dark
    gsettings set org.gnome.desktop.interface icon-theme Yaru-dark
    if [ -n \"${FG_TEST_WALLPAPER:-}\" ]; then
      gsettings set org.gnome.desktop.background picture-uri \"file://${FG_TEST_WALLPAPER:-}\"
      gsettings set org.gnome.desktop.background picture-uri-dark \"file://${FG_TEST_WALLPAPER:-}\"
    fi
    if [ -n \"${FG_TEST_LIGHT:-}\" ]; then
      gsettings set org.gnome.desktop.interface color-scheme prefer-light
      gsettings set org.gnome.desktop.interface gtk-theme Yaru
      gsettings set org.gnome.desktop.interface icon-theme Yaru
    fi
    gsettings set org.gnome.shell disabled-extensions \"['ubuntu-dock@ubuntu.com', 'ding@rastersoft.com', 'myna-shell@canonical.com', 'snapd-search-provider@canonical.com']\"
  fi
  export FG_TEST_DURATION=${DURATION}
  timeout --signal=TERM $((DURATION + 120)) gnome-shell --headless --wayland --no-x11 \
      --virtual-monitor 1920x1080 ${FG_TEST_MONITORS:+--virtual-monitor 1920x1080} --force-animations ${FG_TEST_UBUNTU:+--mode=ubuntu}
" > "${LOG}" 2>&1 || true

# Our own output, plus anything that looks like a JS error from any source.
OUT="${REPO}/tests/last-run${FG_TEST_CONTROL:+-control}${FG_TEST_PART:+-${FG_TEST_PART}}${FG_TEST_BACKDROPS:+-${FG_TEST_BACKDROPS//,/-}}${FG_TEST_STYLE:+-${FG_TEST_STYLE}}${FG_TEST_AUDIT:+-audit}.log"
cp "${LOG}" "${OUT}"
echo "== Driver results"
grep -E '\[FG-TEST\]' "${LOG}" || echo "(driver produced no output)"
echo
echo "== JS errors / warnings mentioning the extension"
grep -nE 'JS ERROR|JS WARNING|Error:|TypeError|ReferenceError|SyntaxError|Exception|Gjs-CRITICAL|Gjs-WARNING|g_closure|assertion' "${LOG}" \
  | grep -vE '\[FG-TEST\] (PASS|INFO)' | head -200
echo
echo "Full log: ${OUT}"
# An error Fluid Glass catches is only logged, so it has to fail the run here.
# "unable to lay out" is the dock waiting for its first size.
CAUGHT="$(grep -aE '\[Fluid Glass\]' "${LOG}" | grep -av 'dock: unable to lay out' | sort | uniq -c || true)"
if [ -n "${CAUGHT}" ]; then echo "FAIL errors Fluid Glass logged:"; echo "${CAUGHT}"; exit 1; fi
if grep -q '\[FG-TEST\] FAIL' "${LOG}" || grep -q 'JS ERROR' "${LOG}"; then exit 1; fi
grep -q '\[FG-TEST\] DONE' "${LOG}" || { echo "Driver did not finish"; exit 1; }
