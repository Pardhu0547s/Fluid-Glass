#!/usr/bin/env bash
# Checks fluid-glass/login/sync-gdm.sh in a throwaway root: the full sync, the
# automatic settings-only sync (a preset change reaches the login screen and
# no code is copied) and --remove.
set -uo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SYNC="${REPO}/fluid-glass/login/sync-gdm.sh"
UUID="fluid-glass@pardhu0547s.github.io"
T="$(mktemp -d -t fluid-glass-gdm.XXXXXX)"
trap 'rm -rf "${T}"' EXIT
R="${T}/root"; H="${T}/home"; mkdir -p "${R}" "${H}/.config/fluid-glass"
fail=0
ok() { if eval "$2"; then echo "PASS $1"; else echo "FAIL $1"; fail=1; fi; }
prefs() { printf '{"schemas": {"master": {"glass-preset": "%s"}, "glass": {"menu-tiles": "%s"}}}\n' "$1" "$2" > "${H}/.config/fluid-glass/greeter-prefs.json"; }

prefs "'tahoe-crystal'" false
bash "${SYNC}" --sys-root "${R}" --user-name "$(id -un)" --user-home "${H}" --ext-src "${REPO}/fluid-glass" --auto-sync >/dev/null 2>&1
KEYS="${R}/etc/dconf/db/gdm.d/99-fluid-glass"
ok "full sync copies the extension" "[[ -f '${R}/usr/share/gnome-shell/extensions/${UUID}/extension.js' ]]"
ok "full sync writes the settings" "grep -qx \"glass-preset='tahoe-crystal'\" '${KEYS}' && grep -qx 'menu-tiles=false' '${KEYS}'"
ok "automatic sync service installed" "grep -q -- '--prefs-only' '${R}/etc/systemd/system/fluid-glass-login-sync.service' && grep -q 'PathChanged=${H}/.config/fluid-glass/greeter-prefs.json' '${R}/etc/systemd/system/fluid-glass-login-sync.path'"

touch "${R}/usr/share/gnome-shell/extensions/${UUID}/marker"
prefs "'deep-frosted'" true
bash "${SYNC}" --sys-root "${R}" --user-name "$(id -un)" --user-home "${H}" --prefs-only --prefs-json "${H}/.config/fluid-glass/greeter-prefs.json" >/dev/null 2>&1
ok "a preset change reaches the login screen" "grep -qx \"glass-preset='deep-frosted'\" '${KEYS}' && grep -qx 'menu-tiles=true' '${KEYS}'"
ok "settings-only sync leaves the code alone" "[[ -f '${R}/usr/share/gnome-shell/extensions/${UUID}/marker' ]]"

# Settings saved while a sync is running must not be missed.
prefs "'midnight-glass'" true
bash "${SYNC}" --sys-root "${R}" --user-name "$(id -un)" --user-home "${H}" --prefs-only --prefs-json "${H}/.config/fluid-glass/greeter-prefs.json" >/dev/null 2>&1 &
sync_pid=$!
for _ in {1..100}; do grep -qx "glass-preset='midnight-glass'" "${KEYS}" && break; sleep 0.05; done
prefs "'electric-neon'" false
wait "${sync_pid}"
ok "settings saved during a sync still arrive" "grep -qx \"glass-preset='electric-neon'\" '${KEYS}' && grep -qx 'menu-tiles=false' '${KEYS}'"

# A bad value (wrong type) and an unknown key are skipped; the rest still
# reaches the login screen and dconf can compile it (TD-07 regression).
printf '{"schemas": {"master": {"glass-preset": "\x27crystal\x27"}, "glass": {"menu-tiles": "not-a-bool", "glass-text-blur": "0.4", "no-such-key": "1"}}}\n' > "${H}/.config/fluid-glass/greeter-prefs.json"
bash "${SYNC}" --sys-root "${R}" --user-name "$(id -un)" --user-home "${H}" --prefs-only --prefs-json "${H}/.config/fluid-glass/greeter-prefs.json" >/dev/null 2>"${T}/err"
ok "a value of the wrong type is skipped" "! grep -q 'menu-tiles=not-a-bool' '${KEYS}' && grep -q 'skipping' '${T}/err'"
ok "an unknown setting is skipped" "! grep -q 'no-such-key' '${KEYS}'"
ok "valid values still reach the login screen" "grep -qx 'glass-text-blur=0.4' '${KEYS}'"
ok "the login screen settings still compile" "dconf compile '${T}/compiled' '${R}/etc/dconf/db/gdm.d'"

# Turned off: GNOME's own login screen, until it is turned on again.
settings_sync() { bash "${SYNC}" --sys-root "${R}" --user-name "$(id -un)" --user-home "${H}" --prefs-only --prefs-json "${H}/.config/fluid-glass/greeter-prefs.json" >/dev/null 2>&1; }
OTHER="${R}/etc/dconf/db/gdm.d/95-other"
printf '[org/gnome/login-screen]\nbanner-message-enable=true\n' > "${OTHER}"
printf '{"turned-off": true, "schemas": {}}\n' > "${H}/.config/fluid-glass/greeter-prefs.json"
settings_sync
ok "turned off: the login screen is GNOME's own" "[[ ! -e '${KEYS}' && -e '${OTHER}' ]] && ! grep -q '${UUID}' '${R}/etc/dconf/db/gdm'"
prefs "'deep-frosted'" true
settings_sync
ok "turned on: the login screen look is back" "grep -q '${UUID}' '${KEYS}' && grep -q '${UUID}' '${R}/etc/dconf/db/gdm'"

bash "${SYNC}" --sys-root "${R}" --remove >/dev/null 2>&1
ok "--remove takes it all away" "[[ ! -e '${KEYS}' && ! -e '${R}/usr/share/gnome-shell/extensions/${UUID}' && ! -e '${R}/etc/systemd/system/fluid-glass-login-sync.path' ]]"
exit "${fail}"
