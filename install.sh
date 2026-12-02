#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NAME="Fluid-Glass"
DEST="${HOME}/.themes"
COLOR=""
STYLE="normal"
HD="true"
REBUILD="false"
LIBADWAITA="true"
APPLY="true"
INSTALL_EXT="true"
WITH_EXT="false"
WITH_PRESETS="false"
SYNC_GDM="auto"
REMOVE="false"

GTK4_CONF="${HOME}/.config/gtk-4.0"
BACKUP_DIR="${GTK4_CONF}/.fluid-glass-backup"
EXT_UUID="fluid-glass@pardhu0547s.github.io"
EXT_DEST="${HOME}/.local/share/gnome-shell/extensions/${EXT_UUID}"
SYS_EXT_DEST="/usr/share/gnome-shell/extensions/${EXT_UUID}"
GTK4_ITEMS=(gtk.css gtk-dark.css gtk-light.css assets windows-assets)

usage() {
  cat <<'EOF'
Fluid Glass for Linux installer

Usage: ./install.sh [OPTIONS]
  -c, --color   dark|light              Variant applied to GTK4/libadwaita apps
  -s, --style   clear|normal|frosted    Glass strength (default: normal)
  -d, --dest    DIR                     Install themes here (default: ~/.themes)
      --laptop                          Compact laptop sizing
      --mac27, --hd                     macOS 27" Desktop proportions (default)
      --rebuild                         Rebuild themes from SCSS source even if ./dist exists
      --no-libadwaita                   Do not touch ~/.config/gtk-4.0
      --no-apply                        Install files only; do not change GNOME settings
      --no-extension                    Skip installing the Fluid Glass GNOME Shell extension
  -e, --with-extension                  Install and enable the Fluid Glass GNOME Shell extension
  -p, --with-presets                    Load bundled default Fluid Glass dconf presets (backs up first)
      --gdm                             Also sync extension and preferences snapshot to GDM login screen
  -r, --remove, --uninstall             Remove Fluid Glass theme/extension and restore gtk-4.0 files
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
    --laptop)          HD="false"; shift ;;
    --mac27|--hd)      HD="true"; shift ;;
    -l|--libadwaita)   LIBADWAITA="true"; shift ;;
    --rebuild)         REBUILD="true"; shift ;;
    --no-libadwaita)   LIBADWAITA="false"; shift ;;
    --no-apply)        APPLY="false"; shift ;;
    --no-extension)    INSTALL_EXT="false"; shift ;;
    -e|--with-extension) INSTALL_EXT="true"; WITH_EXT="true"; shift ;;
    -p|--with-presets) WITH_PRESETS="true"; shift ;;
    --gdm)             SYNC_GDM="true"; shift ;;
    -r|--remove|--uninstall) REMOVE="true"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) warn "Unknown option '$1'"; usage; exit 1 ;;
  esac
done

have_schema_key() { gsettings get "$1" "$2" >/dev/null 2>&1; }

copy_extension_clean() {
  local src="$1" dst="$2"
  mkdir -p "${dst}"
  if command -v rsync >/dev/null; then
    rsync -a --delete \
      --exclude='pack.sh' \
      --exclude='*.zip' \
      --exclude='greeter-prefs.json' \
      --exclude='greeter-custom-logo*' \
      "${src}/" "${dst}/"
  else
    local tmp_greeter=""
    if [[ -f "${dst}/greeter-prefs.json" ]]; then
      tmp_greeter="$(mktemp)"
      cp -a "${dst}/greeter-prefs.json" "${tmp_greeter}"
    fi
    rm -rf "${dst}"
    cp -a "${src}" "${dst}"
    rm -f "${dst}/pack.sh" "${dst}"/*.zip
    if [[ -n "${tmp_greeter}" ]]; then
      mv -f "${tmp_greeter}" "${dst}/greeter-prefs.json"
      chmod 0644 "${dst}/greeter-prefs.json" || true
    fi
  fi
  if command -v glib-compile-schemas >/dev/null && [[ -d "${dst}/schemas" ]]; then
    glib-compile-schemas "${dst}/schemas/" || true
  fi
}

export_greeter_snapshot() {
  local ext_dir="$1"
  command -v gjs >/dev/null || return 0
  [[ -f "${ext_dir}/greeterSync.js" && -d "${ext_dir}/schemas" ]] || return 0
  local tmp_js
  tmp_js="$(mktemp --suffix=.js)"
  cat > "${tmp_js}" <<EOF
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {exportGreeterSnapshot} from '${ext_dir// /%20}/greeterSync.js';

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
  sed -i "s|'${ext_dir// /%20}/greeterSync.js'|'file://${ext_dir// /%20}/greeterSync.js'|" "${tmp_js}"
  gjs -m "${tmp_js}" >/dev/null 2>&1 || true
  rm -f "${tmp_js}"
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
  for n in "${NAME}" Liquid-Tahoe; do
    rm -rf "${DEST:?}/${n}-Dark" "${DEST:?}/${n}-Light"
  done
  restore_gtk4

  if [[ "${APPLY}" == "true" ]]; then
    gtk_now="$(gsettings get org.gnome.desktop.interface gtk-theme 2>/dev/null || true)"
    [[ "${gtk_now}" == *"${NAME}"* || "${gtk_now}" == *Liquid-Tahoe* ]] \
      && gsettings reset org.gnome.desktop.interface gtk-theme
    shell_now="$(gsettings get org.gnome.shell.extensions.user-theme name 2>/dev/null || true)"
    [[ "${shell_now}" == *"${NAME}"* || "${shell_now}" == *Liquid-Tahoe* ]] \
      && gsettings reset org.gnome.shell.extensions.user-theme name
  fi

  if [[ "${INSTALL_EXT}" == "true" && -d "${EXT_DEST}" ]]; then
    if command -v gnome-extensions >/dev/null; then
      gnome-extensions disable "${EXT_UUID}" 2>/dev/null || true
    fi
    rm -rf "${EXT_DEST}"
    info "Removed Fluid Glass extension from ${EXT_DEST}"
  fi
  info "Done."
  exit 0
fi

SRC_DIST="${REPO_DIR}/dist"
need_build="false"
[[ "${REBUILD}" == "true" || "${STYLE}" != "normal" || "${HD}" != "true" ]] && need_build="true"
[[ -d "${SRC_DIST}/${NAME}-Dark" && -d "${SRC_DIST}/${NAME}-Light" ]] || need_build="true"

if [[ "${need_build}" == "true" ]]; then
  command -v sassc >/dev/null || die "sassc is required to build the theme (apt/dnf/pacman/zypper install sassc), or use a release tarball that ships prebuilt themes."
  SRC_DIST="$(mktemp -d)"
  trap 'rm -rf "${SRC_DIST}"' EXIT
  build_args=(-c all -s "${STYLE}" -o "${SRC_DIST}")
  [[ "${HD}" == "false" ]] && build_args+=(--laptop)
  info "Building themes (style: ${STYLE})"
  "${REPO_DIR}/build.sh" "${build_args[@]}" >/dev/null
fi

info "Installing GTK/Shell themes to ${DEST}"
mkdir -p "${DEST}"
for c in Dark Light; do
  rm -rf "${DEST:?}/${NAME}-${c}"
  cp -r "${SRC_DIST}/${NAME}-${c}" "${DEST}/"
done

THEME_NAME="${NAME}-${COLOR:+${COLOR^}}"
if [[ -z "${COLOR}" ]]; then
  scheme="$(gsettings get org.gnome.desktop.interface color-scheme 2>/dev/null || true)"
  [[ "${scheme}" == *prefer-light* || "${scheme}" == *default* ]] && THEME_NAME="${NAME}-Light" || THEME_NAME="${NAME}-Dark"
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
  if have_schema_key org.gnome.desktop.interface gtk-theme; then
    gsettings set org.gnome.desktop.interface gtk-theme "${THEME_NAME}" || true
    info "Applied GTK theme: ${THEME_NAME}"
  fi
fi

if [[ "${INSTALL_EXT}" == "true" && -d "${REPO_DIR}/fluid-glass" ]]; then
  info "Installing Fluid Glass Extension (${EXT_UUID})"
  if command -v glib-compile-schemas >/dev/null && [[ -d "${REPO_DIR}/fluid-glass/schemas" ]]; then
    glib-compile-schemas "${REPO_DIR}/fluid-glass/schemas/" || true
  fi
  mkdir -p "${HOME}/.local/share/gnome-shell/extensions"
  copy_extension_clean "${REPO_DIR}/fluid-glass" "${EXT_DEST}"

  if [[ "${SYNC_GDM}" == "true" || ( "${SYNC_GDM}" == "auto" && -d "${SYS_EXT_DEST}" && -w "${SYS_EXT_DEST}" ) ]]; then
    if [[ -w "${SYS_EXT_DEST}" || ( ! -e "${SYS_EXT_DEST}" && -w "$(dirname "${SYS_EXT_DEST}")" ) ]]; then
      info "Updating system-wide GDM extension (${SYS_EXT_DEST})"
      copy_extension_clean "${REPO_DIR}/fluid-glass" "${SYS_EXT_DEST}"
    else
      warn "Cannot write to ${SYS_EXT_DEST} without privileges; skipping system-wide GDM extension copy."
    fi
  fi

  if [[ "${WITH_PRESETS}" == "true" && -d "${REPO_DIR}/fluid-glass/presets" ]] && command -v dconf >/dev/null; then
    info "Backing up existing GNOME extensions settings before applying presets..."
    mkdir -p "${HOME}/.config/fluid-glass-backup"
    BACKUP_FILE="${HOME}/.config/fluid-glass-backup/extensions-backup-$(date +%s).dconf"
    dconf dump /org/gnome/shell/extensions/ > "${BACKUP_FILE}" 2>/dev/null || true
    info "Backup saved to ${BACKUP_FILE}"

    info "Applying unified Fluid Glass default theme presets..."
    [[ -f "${REPO_DIR}/fluid-glass/presets/lintel.dconf" ]] && dconf load /org/gnome/shell/extensions/fluid-glass/topbar/ < "${REPO_DIR}/fluid-glass/presets/lintel.dconf" || true
    [[ -f "${REPO_DIR}/fluid-glass/presets/liquid-glass.dconf" ]] && dconf load /org/gnome/shell/extensions/fluid-glass/glass/ < "${REPO_DIR}/fluid-glass/presets/liquid-glass.dconf" || true
    [[ -f "${REPO_DIR}/fluid-glass/presets/dock.dconf" ]] && dconf load /org/gnome/shell/extensions/fluid-glass/dock/ < "${REPO_DIR}/fluid-glass/presets/dock.dconf" || true
  fi

  if [[ "${APPLY}" == "true" ]] && command -v dconf >/dev/null; then
    cur_edge="$(dconf read /org/gnome/shell/extensions/fluid-glass/dock/edge-distance 2>/dev/null || true)"
    if [[ "${cur_edge}" == "0.0" || "${cur_edge}" == "0" ]]; then
      dconf reset /org/gnome/shell/extensions/fluid-glass/dock/edge-distance 2>/dev/null || true
    fi
  fi

  if [[ "${APPLY}" == "true" ]]; then
    export_greeter_snapshot "${EXT_DEST}"
  fi

  if [[ "${APPLY}" == "true" || "${WITH_EXT}" == "true" ]] && command -v gnome-extensions >/dev/null; then
    if gnome-extensions info "${EXT_UUID}" >/dev/null 2>&1; then
      gnome-extensions enable "${EXT_UUID}" 2>/dev/null && info "Enabled extension: ${EXT_UUID}" || true
    else
      info "Extension installed to ${EXT_DEST}. Log out and back in on Wayland, then run: gnome-extensions enable ${EXT_UUID}"
    fi
  fi
fi

info "Done. Configure Fluid Glass anytime via GNOME Extensions or by running: gnome-extensions prefs ${EXT_UUID}"
