#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NAME="Fluid-Glass"
DEST="${HOME}/.themes"
if [[ "${EUID:-$(id -u)}" -eq 0 ]]; then
  ICON_DEST="/usr/share/icons"
else
  ICON_DEST="${HOME}/.local/share/icons"
fi
COLOR=""
STYLE="normal"
HD="true"
REBUILD="false"
LIBADWAITA="true"
LEGACY_APPS="true"
INSTALL_ICONS="true"
UPDATE_ICONS="false"
APPLY="true"
INSTALL_EXT="true"
WITH_PRESETS="false"
SYNC_GDM="true"   # the login screen gets Fluid Glass too (asks for your password)
REMOVE="false"

GTK3_CONF="${HOME}/.config/gtk-3.0"
GTK4_CONF="${HOME}/.config/gtk-4.0"
GTK2_RC="${HOME}/.gtkrc-2.0"
BACKUP_DIR="${GTK4_CONF}/.fluid-glass-backup"
LEGACY_BACKUP_DIR="${HOME}/.config/fluid-glass-backup/legacy-gtk"
MACTAHOE_ICON_REPO="https://github.com/vinceliuice/MacTahoe-icon-theme.git"
MACTAHOE_ICON_SRC="${REPO_DIR}/vendor/MacTahoe-icon-theme"
MACTAHOE_ICON_REF=""
EXT_UUID="fluid-glass@pardhu0547s.github.io"
EXT_DEST="${HOME}/.local/share/gnome-shell/extensions/${EXT_UUID}"
GTK4_ITEMS=(gtk.css gtk-dark.css gtk-light.css assets windows-assets)

usage() {
  cat <<'EOF'
Fluid Glass for Linux installer

Usage: ./install.sh [OPTIONS]
  -c, --color   dark|light              Variant applied to GTK, icons & libadwaita apps
  -s, --style   clear|normal|frosted    Glass strength (default: normal)
  -d, --dest    DIR                     Install GTK/Shell themes here (default: ~/.themes)
      --icon-dest DIR                   Install MacTahoe icons here (default: ~/.local/share/icons)
      --laptop                          Compact laptop sizing
      --mac27, --hd                     macOS 27" Desktop proportions (default)
      --rebuild                         Rebuild themes from SCSS source even if ./dist exists
      --update-icons                    Fetch MacTahoe-icon-theme from GitHub instead of vendor/
      --icons-ref REF                   Tag or commit to fetch with --update-icons (pins the download)
      --no-icons                        Skip installing the MacTahoe icon theme
      --no-legacy                       Do not update GTK2/GTK3/Flatpak legacy application settings
      --no-libadwaita                   Do not touch ~/.config/gtk-4.0 CSS overrides
      --no-apply                        Install files only; do not change GNOME/GTK settings
      --no-extension                    Skip installing the Fluid Glass GNOME Shell extension
  -x, --extension-only                  Extension and login screen only: keep your current GTK theme and icons
  -p, --with-presets                    Load bundled default Fluid Glass dconf presets (backs up first)
      --gdm                             Sync the extension and your settings to the login screen (default)
      --no-login-screen, --no-gdm       Leave the login screen as it is
  -r, --remove, --uninstall             Remove Fluid Glass themes, icons, extension and restore backups
  -h, --help
EOF
}
info() { printf '==> %s\n' "$*"; }
warn() { printf 'Warning: %s\n' "$*" >&2; }
die()  { printf 'Error: %s\n' "$*" >&2; exit 1; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    -c|--color)
      v="${2:-}"; v="${v,,}"
      [[ "$v" == dark || "$v" == light ]] || die "--color must be dark or light"
      COLOR="$v"; shift 2 ;;
    -s|--style)
      v="${2:-}"; v="${v,,}"
      [[ "$v" == clear || "$v" == normal || "$v" == frosted ]] || die "--style must be clear, normal or frosted"
      STYLE="$v"; shift 2 ;;
    -d|--dest)
      [[ -n "${2:-}" ]] || die "--dest needs a directory"
      DEST="${2/#\~/$HOME}"; shift 2 ;;
    --icon-dest)
      [[ -n "${2:-}" ]] || die "--icon-dest needs a directory"
      ICON_DEST="${2/#\~/$HOME}"; shift 2 ;;
    --laptop)          HD="false"; shift ;;
    --mac27|--hd)      HD="true"; shift ;;
    -l|--libadwaita)   LIBADWAITA="true"; shift ;;  # the default; kept for old instructions
    --rebuild)         REBUILD="true"; shift ;;
    --update-icons)    UPDATE_ICONS="true"; shift ;;
    --icons-ref)
      [[ -n "${2:-}" ]] || die "--icons-ref needs a tag or commit"
      MACTAHOE_ICON_REF="$2"; shift 2 ;;
    --no-icons)        INSTALL_ICONS="false"; shift ;;
    --no-legacy)       LEGACY_APPS="false"; shift ;;
    --no-libadwaita)   LIBADWAITA="false"; shift ;;
    --no-apply)        APPLY="false"; shift ;;
    --no-extension)    INSTALL_EXT="false"; shift ;;
    -e|--with-extension) INSTALL_EXT="true"; shift ;;   # the default; kept for old instructions
    -x|--extension-only) APPLY="false"; INSTALL_ICONS="false"; shift ;;
    -p|--with-presets) WITH_PRESETS="true"; shift ;;
    --gdm)             SYNC_GDM="true"; shift ;;
    --no-login-screen|--no-gdm) SYNC_GDM="false"; shift ;;
    -r|--remove|--uninstall) REMOVE="true"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) warn "Unknown option '$1'"; usage; exit 1 ;;
  esac
done

have_schema_key() { gsettings get "$1" "$2" >/dev/null 2>&1; }

has_icon_theme() {
  local name="$1"
  local root
  for root in "${ICON_DEST}" "${HOME}/.local/share/icons" "${HOME}/.icons" "/usr/local/share/icons" "/usr/share/icons"; do
    [[ -f "${root}/${name}/index.theme" ]] && return 0
  done
  return 1
}

install_mactahoe_icons() {
  local src_dir="${MACTAHOE_ICON_SRC}"
  local tmp_clone=""
  if [[ "${UPDATE_ICONS}" == "true" || ! -f "${src_dir}/install.sh" ]]; then
    command -v git >/dev/null || die "git is required to fetch ${MACTAHOE_ICON_REPO}"
    tmp_clone="$(mktemp -d)"
    # Its install.sh is run below, so the code fetched must be the code meant:
    # pin it with --icons-ref <tag or commit>. Unpinned, show the commit and
    # ask first (refuse when nobody can answer).
    if [[ -n "${MACTAHOE_ICON_REF}" ]]; then
      info "Fetching MacTahoe Icon Theme ${MACTAHOE_ICON_REF} from ${MACTAHOE_ICON_REPO}"
      git -C "${tmp_clone}" init -q
      git -C "${tmp_clone}" fetch -q --depth 1 "${MACTAHOE_ICON_REPO}" "${MACTAHOE_ICON_REF}"
      git -C "${tmp_clone}" checkout -q FETCH_HEAD
    else
      if [[ ! -t 0 ]]; then
        rm -rf "${tmp_clone}"
        die "refusing to fetch and run an unpinned download without a terminal; pass --icons-ref <tag or commit>"
      fi
      info "Fetching the latest MacTahoe Icon Theme from ${MACTAHOE_ICON_REPO} (not pinned)"
      git clone -q --depth 1 "${MACTAHOE_ICON_REPO}" "${tmp_clone}"
      fetched="$(git -C "${tmp_clone}" rev-parse HEAD)"
      warn "Fetched commit ${fetched}; to pin it next time: --icons-ref ${fetched}"
      read -r -p "Run its install script? [y/N] " answer
      [[ "${answer,,}" == y* ]] || { rm -rf "${tmp_clone}"; die "icon theme not installed"; }
    fi
    src_dir="${tmp_clone}"
  fi

  info "Installing MacTahoe Icon Theme to ${ICON_DEST}"
  mkdir -p "${ICON_DEST}"
  bash "${src_dir}/install.sh" -d "${ICON_DEST}"

  for variant in MacTahoe MacTahoe-light MacTahoe-dark; do
    local idx="${ICON_DEST}/${variant}/index.theme"
    if [[ -f "${idx}" ]]; then
      if [[ "${variant}" == "MacTahoe" ]]; then
        sed -i "s/^Inherits=.*/Inherits=hicolor,Adwaita,breeze/" "${idx}"
      else
        sed -i "s/^Inherits=.*/Inherits=MacTahoe,hicolor,Adwaita,breeze/" "${idx}"
      fi
    fi
  done

  if [[ "${ICON_DEST}" != "/usr/share/icons" && -w "/usr/share/icons" ]]; then
    info "Syncing MacTahoe Icon Theme to /usr/share/icons for system/GDM"
    bash "${src_dir}/install.sh" -d "/usr/share/icons" || true
  fi

  if [[ -n "${tmp_clone}" ]]; then
    rm -rf "${tmp_clone}"
  fi
}

remove_mactahoe_icons() {
  local variant
  for variant in MacTahoe MacTahoe-light MacTahoe-dark; do
    if [[ -d "${ICON_DEST}/${variant}" ]]; then
      rm -rf "${ICON_DEST:?}/${variant}"
    fi
  done
  for legacy_icon in MacOS27 MacOS27-Dark MacOS27-Light; do
    if [[ -d "${ICON_DEST}/${legacy_icon}" ]]; then
      rm -rf "${ICON_DEST:?}/${legacy_icon}"
    fi
  done
  info "Removed MacTahoe icons from ${ICON_DEST}"
}

backup_file_once() {
  local src="$1" key="$2"
  mkdir -p "${LEGACY_BACKUP_DIR}"
  if [[ -e "${LEGACY_BACKUP_DIR}/${key}" || -e "${LEGACY_BACKUP_DIR}/${key}.missing" ]]; then
    return 0
  fi
  if [[ -e "${src}" || -L "${src}" ]]; then
    cp -a "${src}" "${LEGACY_BACKUP_DIR}/${key}"
  else
    touch "${LEGACY_BACKUP_DIR}/${key}.missing"
  fi
}

restore_file_once() {
  local dst="$1" key="$2"
  if [[ -e "${LEGACY_BACKUP_DIR}/${key}" || -L "${LEGACY_BACKUP_DIR}/${key}" ]]; then
    mkdir -p "$(dirname "${dst}")"
    cp -a "${LEGACY_BACKUP_DIR}/${key}" "${dst}"
    rm -f "${LEGACY_BACKUP_DIR}/${key}"
  elif [[ -e "${LEGACY_BACKUP_DIR}/${key}.missing" ]]; then
    rm -f "${dst}" "${LEGACY_BACKUP_DIR}/${key}.missing"
  fi
}

update_gtk_ini() {
  local ini_file="$1" gtk_theme="$2" icon_theme="$3" prefer_dark="$4"
  mkdir -p "$(dirname "${ini_file}")"
  if command -v python3 >/dev/null 2>&1; then
    python3 - "${ini_file}" "${gtk_theme}" "${icon_theme}" "${prefer_dark}" <<'PY'
import configparser, os, sys
path, gtk_theme, icon_theme, prefer_dark = sys.argv[1:5]
cp = configparser.RawConfigParser()
cp.optionxform = str
if os.path.exists(path):
    try:
        cp.read(path, encoding='utf-8')
    except Exception:
        pass
if not cp.has_section('Settings'):
    cp.add_section('Settings')
if gtk_theme:
    cp.set('Settings', 'gtk-theme-name', gtk_theme)
if icon_theme:
    cp.set('Settings', 'gtk-icon-theme-name', icon_theme)
cp.set('Settings', 'gtk-application-prefer-dark-theme', prefer_dark)
with open(path, 'w', encoding='utf-8') as f:
    cp.write(f, space_around_delimiters=False)
PY
  else
    cat > "${ini_file}" <<EOF
[Settings]
gtk-theme-name=${gtk_theme}
gtk-icon-theme-name=${icon_theme}
gtk-application-prefer-dark-theme=${prefer_dark}
EOF
  fi
}

update_gtk2_rc() {
  local rc_file="$1" gtk_theme="$2" icon_theme="$3"
  local tmp_rc
  tmp_rc="$(mktemp)"
  if [[ -f "${rc_file}" ]]; then
    grep -v -E '^\s*(gtk-theme-name|gtk-icon-theme-name)\s*=' "${rc_file}" > "${tmp_rc}" || true
  fi
  {
    if [[ -n "${gtk_theme}" ]]; then
      printf 'gtk-theme-name="%s"\n' "${gtk_theme}"
    fi
    if [[ -n "${icon_theme}" ]]; then
      printf 'gtk-icon-theme-name="%s"\n' "${icon_theme}"
    fi
  } >> "${tmp_rc}"
  mv -f "${tmp_rc}" "${rc_file}"
}

apply_legacy_apps() {
  local gtk_theme="$1" icon_theme="$2" prefer_dark="$3"
  info "Applying theme & MacTahoe icons for Legacy Applications (GTK2 / GTK3 / GTK4 / Flatpak)"

  backup_file_once "${GTK3_CONF}/settings.ini" "gtk3-settings.ini"
  backup_file_once "${GTK4_CONF}/settings.ini" "gtk4-settings.ini"
  backup_file_once "${GTK2_RC}" "gtkrc-2.0"

  update_gtk_ini "${GTK3_CONF}/settings.ini" "${gtk_theme}" "${icon_theme}" "${prefer_dark}"
  update_gtk_ini "${GTK4_CONF}/settings.ini" "${gtk_theme}" "${icon_theme}" "${prefer_dark}"
  update_gtk2_rc "${GTK2_RC}" "${gtk_theme}" "${icon_theme}"

  if command -v flatpak >/dev/null 2>&1; then
    mkdir -p "${LEGACY_BACKUP_DIR}"
    if [[ ! -f "${LEGACY_BACKUP_DIR}/flatpak-applied" ]]; then
      touch "${LEGACY_BACKUP_DIR}/flatpak-applied"
    fi
    flatpak override --user \
      --filesystem="${DEST}:ro" \
      --filesystem=~/.themes:ro \
      --filesystem=xdg-data/icons:ro \
      --filesystem=~/.icons:ro \
      --filesystem=xdg-config/gtk-3.0:ro \
      --filesystem=xdg-config/gtk-4.0:ro >/dev/null 2>&1 || true
  fi
}

restore_legacy_apps() {
  if [[ -d "${LEGACY_BACKUP_DIR}" ]]; then
    restore_file_once "${GTK3_CONF}/settings.ini" "gtk3-settings.ini"
    restore_file_once "${GTK4_CONF}/settings.ini" "gtk4-settings.ini"
    restore_file_once "${GTK2_RC}" "gtkrc-2.0"
    if [[ -f "${LEGACY_BACKUP_DIR}/flatpak-applied" ]] && command -v flatpak >/dev/null 2>&1; then
      flatpak override --user \
        --nofilesystem="${DEST}" \
        --nofilesystem=~/.themes \
        --nofilesystem=xdg-data/icons \
        --nofilesystem=~/.icons \
        --nofilesystem=xdg-config/gtk-3.0 \
        --nofilesystem=xdg-config/gtk-4.0 >/dev/null 2>&1 || true
      rm -f "${LEGACY_BACKUP_DIR}/flatpak-applied"
    fi
    rmdir "${LEGACY_BACKUP_DIR}" 2>/dev/null || true
    info "Restored legacy GTK2/GTK3/Flatpak configuration"
  fi
}

copy_extension_clean() {
  local src="$1" dst="$2"
  mkdir -p "${dst}"
  if command -v rsync >/dev/null; then
    rsync -a --delete \
      --exclude='*.zip' \
      --exclude='greeter-prefs.json' \
      --exclude='greeter-custom-logo*' \
      --exclude='greeter-wallpaper*' \
      "${src}/" "${dst}/"
  else
    local tmp_greeter=""
    if [[ -f "${dst}/greeter-prefs.json" ]]; then
      tmp_greeter="$(mktemp)"
      cp -a "${dst}/greeter-prefs.json" "${tmp_greeter}"
    fi
    rm -rf "${dst}"
    cp -a "${src}" "${dst}"
    rm -f "${dst}"/*.zip
    if [[ -n "${tmp_greeter}" ]]; then
      mv -f "${tmp_greeter}" "${dst}/greeter-prefs.json"
      chmod 0644 "${dst}/greeter-prefs.json" || true
    fi
  fi
  [[ -f "${dst}/login/sync-gdm.sh" ]] && chmod 0755 "${dst}/login/sync-gdm.sh" || true
  if command -v glib-compile-schemas >/dev/null && [[ -d "${dst}/schemas" ]]; then
    glib-compile-schemas "${dst}/schemas/" || true
  fi
}

run_privileged_gdm_sync() {
  local script_path="$1"
  shift
  if [[ "${EUID:-$(id -u)}" -eq 0 ]]; then
    bash "${script_path}" "$@"
  elif [[ -t 0 ]] && command -v sudo >/dev/null 2>&1; then
    sudo bash "${script_path}" "$@"
  elif command -v pkexec >/dev/null 2>&1; then
    pkexec bash "${script_path}" "$@"
  else
    warn "Root privileges (sudo or pkexec) are required to configure the GDM login screen."
    return 1
  fi
}

export_greeter_snapshot() {
  local ext_dir="$1"
  command -v gjs >/dev/null || return 0
  [[ -f "${ext_dir}/login/greeterSync.js" && -d "${ext_dir}/schemas" ]] || return 0
  local tmp_js
  tmp_js="$(mktemp --suffix=.js)"
  cat > "${tmp_js}" <<EOF
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {exportGreeterSnapshot} from '${ext_dir// /%20}/login/greeterSync.js';

const extDir = '${ext_dir}';
const src = Gio.SettingsSchemaSource.new_from_directory(
    GLib.build_filenamev([extDir, 'schemas']),
    Gio.SettingsSchemaSource.get_default(),
    false
);
const mk = id => {
    const schema = src.lookup(id, true);
    return schema ? new Gio.Settings({settings_schema: schema}) : null;
};
exportGreeterSnapshot({
    masterSettings: mk('org.gnome.shell.extensions.fluid-glass'),
    glassSettings: mk('org.gnome.shell.extensions.fluid-glass.glass'),
    topbarSettings: mk('org.gnome.shell.extensions.fluid-glass.topbar'),
});
EOF
  sed -i "s|'${ext_dir// /%20}/login/greeterSync.js'|'file://${ext_dir// /%20}/login/greeterSync.js'|" "${tmp_js}"
  gjs -m "${tmp_js}" >/dev/null 2>&1 || true
  rm -f "${tmp_js}"
}

# The themes in use before Fluid Glass, which come back when it is turned off
# or removed. Kept in the extension's settings: <name>-before.
LOOK_SETTINGS=(
  "gtk-theme org.gnome.desktop.interface gtk-theme"
  "icon-theme org.gnome.desktop.interface icon-theme"
  "shell-theme org.gnome.shell.extensions.user-theme name"
)
LOOK_DCONF="/org/gnome/shell/extensions/fluid-glass"
is_own_look() { [[ "$1" == *"${NAME}"* || "$1" == *MacTahoe* || "$1" == *Liquid-Tahoe* || "$1" == *MacOS27* ]]; }

remember_look() {
  command -v dconf >/dev/null || return 0
  local entry name schema key now
  for entry in "${LOOK_SETTINGS[@]}"; do
    read -r name schema key <<< "${entry}"
    now="$(gsettings get "${schema}" "${key}" 2>/dev/null)" || continue
    is_own_look "${now}" || dconf write "${LOOK_DCONF}/${name}-before" "${now}" || true
  done
}

restore_look() {
  local entry name schema key now before
  for entry in "${LOOK_SETTINGS[@]}"; do
    read -r name schema key <<< "${entry}"
    now="$(gsettings get "${schema}" "${key}" 2>/dev/null)" || continue
    is_own_look "${now}" || continue
    before="$(dconf read "${LOOK_DCONF}/${name}-before" 2>/dev/null || true)"
    if [[ -n "${before}" && "${before}" != "''" ]]; then
      gsettings set "${schema}" "${key}" "${before}" || true
    else
      gsettings reset "${schema}" "${key}" || true
    fi
  done
}

backup_gtk4() {
  [[ -d "${BACKUP_DIR}" ]] && return 0
  mkdir -p "${BACKUP_DIR}"
  local item
  for item in "${GTK4_ITEMS[@]}"; do
    if [[ -e "${GTK4_CONF}/${item}" || -L "${GTK4_CONF}/${item}" ]]; then
      cp -a "${GTK4_CONF}/${item}" "${BACKUP_DIR}/${item}"
    fi
  done
}

restore_gtk4() {
  local item
  if [[ -d "${BACKUP_DIR}" ]]; then
    for item in "${GTK4_ITEMS[@]}"; do
      rm -rf "${GTK4_CONF:?}/${item}"
      if [[ -e "${BACKUP_DIR}/${item}" || -L "${BACKUP_DIR}/${item}" ]]; then
        cp -a "${BACKUP_DIR}/${item}" "${GTK4_CONF}/${item}"
      fi
    done
    rm -rf "${BACKUP_DIR}"
    info "Restored your original ~/.config/gtk-4.0 files"
    return 0
  fi
  local legacy
  # The oldest backup by time; ls -t is the simplest way to sort by it.
  # shellcheck disable=SC2012
  legacy="$(ls -tr "${GTK4_CONF}"/gtk.css.backup.* 2>/dev/null | head -n1 || true)"
  if [[ -n "${legacy}" ]]; then
    rm -rf "${GTK4_CONF:?}/gtk.css" "${GTK4_CONF:?}/gtk-dark.css" "${GTK4_CONF:?}/gtk-light.css" \
           "${GTK4_CONF:?}/assets" "${GTK4_CONF:?}/windows-assets"
    cp -a "${legacy}" "${GTK4_CONF}/gtk.css"
    info "Restored ${legacy##*/}"
  else
    warn "No backup found; ~/.config/gtk-4.0 was left untouched."
    warn "If Fluid Glass styled your GTK4 apps, delete gtk.css, gtk-dark.css, gtk-light.css, assets and windows-assets there by hand."
  fi
}

if [[ "${REMOVE}" == "true" ]]; then
  info "Removing Fluid Glass from ${DEST}"
  # Liquid-Tahoe / MacOS27: names older versions of this project installed as.
  for n in "${NAME}" Liquid-Tahoe; do
    rm -rf "${DEST:?}/${n}-Dark" "${DEST:?}/${n}-Light"
  done
  restore_gtk4
  restore_legacy_apps

  if [[ "${INSTALL_ICONS}" == "true" ]]; then
    remove_mactahoe_icons
  fi

  if [[ "${APPLY}" == "true" ]]; then
    restore_look
  fi

  if [[ "${INSTALL_EXT}" == "true" && -d "${EXT_DEST}" ]]; then
    if command -v gnome-extensions >/dev/null; then
      gnome-extensions disable "${EXT_UUID}" 2>/dev/null || true
    fi
    rm -rf "${EXT_DEST}"
    info "Removed Fluid Glass extension from ${EXT_DEST}"
  fi
  rm -rf "${HOME}/.config/fluid-glass" 2>/dev/null || true
  if [[ -f "${REPO_DIR}/fluid-glass/login/sync-gdm.sh" ]]; then
    if [[ "${EUID:-$(id -u)}" -eq 0 || "${SYNC_GDM}" == "true" ]]; then
      info "Removing Fluid Glass from GDM login screen"
      run_privileged_gdm_sync "${REPO_DIR}/fluid-glass/login/sync-gdm.sh" --remove || true
    fi
  fi
  info "Done."
  exit 0
fi

SRC_DIST="${REPO_DIR}/dist"
need_build="false"
[[ "${REBUILD}" == "true" || "${STYLE}" != "normal" || "${HD}" != "true" ]] && need_build="true" || true
[[ -d "${SRC_DIST}/${NAME}-Dark" && -d "${SRC_DIST}/${NAME}-Light" ]] || need_build="true"

if [[ "${need_build}" == "true" ]]; then
  command -v sassc >/dev/null || die "sassc is required to build the theme (apt/dnf/pacman/zypper install sassc), or use a release tarball that ships prebuilt themes."
  SRC_DIST="$(mktemp -d)"
  trap 'rm -rf "${SRC_DIST}"' EXIT
  build_args=(-c all -s "${STYLE}" -o "${SRC_DIST}")
  [[ "${HD}" == "false" ]] && build_args+=(--laptop) || true
  info "Building themes (style: ${STYLE})"
  "${REPO_DIR}/scripts/build-themes.sh" "${build_args[@]}" >/dev/null
fi

info "Installing GTK/Shell themes to ${DEST}"
mkdir -p "${DEST}"
for c in Dark Light; do
  rm -rf "${DEST:?}/${NAME}-${c}"
  cp -r "${SRC_DIST}/${NAME}-${c}" "${DEST}/"
done

if [[ "${INSTALL_ICONS}" == "true" ]]; then
  install_mactahoe_icons
  for legacy_icon in MacOS27 MacOS27-Dark MacOS27-Light; do
    rm -rf "${ICON_DEST:?}/${legacy_icon}" 2>/dev/null || true
  done
fi

THEME_NAME="${NAME}-${COLOR:+${COLOR^}}"
if [[ -z "${COLOR}" ]]; then
  scheme="$(gsettings get org.gnome.desktop.interface color-scheme 2>/dev/null || true)"
  [[ "${scheme}" == *prefer-light* || "${scheme}" == *default* ]] && THEME_NAME="${NAME}-Light" || THEME_NAME="${NAME}-Dark"
fi

if [[ "${THEME_NAME}" == *-Dark ]]; then
  PREFER_DARK="1"
  COLOR_SCHEME="prefer-dark"
  ICON_THEME_NAME="MacTahoe-dark"
else
  PREFER_DARK="0"
  COLOR_SCHEME="prefer-light"
  ICON_THEME_NAME="MacTahoe-light"
fi

if ! has_icon_theme "${ICON_THEME_NAME}"; then
  if has_icon_theme "MacTahoe"; then
    ICON_THEME_NAME="MacTahoe"
  else
    ICON_THEME_NAME=""
  fi
fi

if [[ "${LIBADWAITA}" == "true" ]]; then
  info "Applying to GTK4/libadwaita apps (${THEME_NAME})"
  mkdir -p "${GTK4_CONF}"
  backup_gtk4
  for item in "${GTK4_ITEMS[@]}"; do rm -rf "${GTK4_CONF:?}/${item}"; done
  cp -r  "${DEST}/${THEME_NAME}/gtk-4.0/assets"          "${GTK4_CONF}/assets"
  cp -r  "${DEST}/${THEME_NAME}/gtk-4.0/windows-assets"  "${GTK4_CONF}/windows-assets"
  cp     "${DEST}/${THEME_NAME}/gtk-4.0/gtk.css"         "${GTK4_CONF}/gtk.css"
  cp     "${DEST}/${THEME_NAME}/gtk-4.0/gtk-dark.css"    "${GTK4_CONF}/gtk-dark.css"
  cp     "${DEST}/${THEME_NAME}/gtk-4.0/gtk-light.css"   "${GTK4_CONF}/gtk-light.css"
fi

if [[ "${APPLY}" == "true" ]]; then
  remember_look
  if [[ -n "${COLOR}" ]] && have_schema_key org.gnome.desktop.interface color-scheme; then
    gsettings set org.gnome.desktop.interface color-scheme "${COLOR_SCHEME}" || true
  fi
  if have_schema_key org.gnome.desktop.interface gtk-theme; then
    gsettings set org.gnome.desktop.interface gtk-theme "${THEME_NAME}" || true
    info "Applied GTK / Legacy Applications theme: ${THEME_NAME}"
  fi
  if [[ -n "${ICON_THEME_NAME}" ]] && have_schema_key org.gnome.desktop.interface icon-theme; then
    gsettings set org.gnome.desktop.interface icon-theme "${ICON_THEME_NAME}" || true
    info "Applied Icon theme: ${ICON_THEME_NAME}"
  fi
  if have_schema_key org.gnome.shell.extensions.user-theme name; then
    gsettings set org.gnome.shell.extensions.user-theme name "${THEME_NAME}" || true
  fi
  if [[ "${LEGACY_APPS}" == "true" ]]; then
    apply_legacy_apps "${THEME_NAME}" "${ICON_THEME_NAME}" "${PREFER_DARK}"
  fi
fi

if [[ "${INSTALL_EXT}" == "true" && -d "${REPO_DIR}/fluid-glass" ]]; then
  info "Installing Fluid Glass Extension (${EXT_UUID})"
  if command -v glib-compile-schemas >/dev/null && [[ -d "${REPO_DIR}/fluid-glass/schemas" ]]; then
    glib-compile-schemas "${REPO_DIR}/fluid-glass/schemas/" || true
  fi
  mkdir -p "${HOME}/.local/share/gnome-shell/extensions"
  copy_extension_clean "${REPO_DIR}/fluid-glass" "${EXT_DEST}"

  if [[ "${WITH_PRESETS}" == "true" && -d "${REPO_DIR}/fluid-glass/presets" ]] && command -v dconf >/dev/null; then
    info "Backing up existing GNOME extensions settings before applying presets..."
    mkdir -p "${HOME}/.config/fluid-glass-backup"
    BACKUP_FILE="${HOME}/.config/fluid-glass-backup/extensions-backup-$(date +%s).dconf"
    dconf dump /org/gnome/shell/extensions/ > "${BACKUP_FILE}" 2>/dev/null || true
    info "Backup saved to ${BACKUP_FILE}"

    info "Applying unified Fluid Glass default theme presets..."
    [[ -f "${REPO_DIR}/fluid-glass/presets/topbar.dconf" ]] && dconf load /org/gnome/shell/extensions/fluid-glass/topbar/ < "${REPO_DIR}/fluid-glass/presets/topbar.dconf" || true
    [[ -f "${REPO_DIR}/fluid-glass/presets/glass.dconf" ]] && dconf load /org/gnome/shell/extensions/fluid-glass/glass/ < "${REPO_DIR}/fluid-glass/presets/glass.dconf" || true
    [[ -f "${REPO_DIR}/fluid-glass/presets/dock.dconf" ]] && dconf load /org/gnome/shell/extensions/fluid-glass/dock/ < "${REPO_DIR}/fluid-glass/presets/dock.dconf" || true
  fi

  if [[ "${APPLY}" == "true" ]] && command -v dconf >/dev/null; then
    cur_edge="$(dconf read /org/gnome/shell/extensions/fluid-glass/dock/edge-distance 2>/dev/null || true)"
    if [[ "${cur_edge}" == "0.0" || "${cur_edge}" == "0" ]]; then
      dconf reset /org/gnome/shell/extensions/fluid-glass/dock/edge-distance 2>/dev/null || true
    fi
  fi

  # The extension is switched on whenever it is installed, also with --no-apply.
  # Before the login screen is set up: that only gets the look while it is on.
  if command -v gnome-extensions >/dev/null; then
    if gnome-extensions info "${EXT_UUID}" >/dev/null 2>&1; then
      gnome-extensions enable "${EXT_UUID}" 2>/dev/null && info "Enabled extension: ${EXT_UUID}" || true
    else
      info "Extension installed to ${EXT_DEST}. Log out and back in on Wayland, then run: gnome-extensions enable ${EXT_UUID}"
    fi
  fi

  if [[ "${APPLY}" == "true" || "${SYNC_GDM}" == "true" ]]; then
    export_greeter_snapshot "${EXT_DEST}"
  fi

  if [[ "${SYNC_GDM}" == "true" ]]; then
    info "Synchronizing Fluid Glass to GDM login screen"
    target_user="${SUDO_USER:-$(id -un)}"
    target_home="${HOME}"
    if [[ "${EUID:-$(id -u)}" -eq 0 && -n "${SUDO_USER:-}" ]]; then
      target_home="$(getent passwd "${SUDO_USER}" | cut -d: -f6 || printf '%s' "${HOME}")"
    fi
    run_privileged_gdm_sync "${EXT_DEST}/login/sync-gdm.sh" \
      --user-home "${target_home}" \
      --user-name "${target_user}" \
      --ext-src "${EXT_DEST}" \
      --prefs-json "${target_home}/.config/fluid-glass/greeter-prefs.json" \
      --auto-sync
    info "The login screen now follows your Fluid Glass settings automatically"
  fi
fi

info "Done. Configure Fluid Glass anytime via GNOME Extensions or by running: gnome-extensions prefs ${EXT_UUID}"
