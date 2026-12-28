#!/usr/bin/env bash
set -euo pipefail

EXT_UUID="fluid-glass@pardhu0547s.github.io"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXT_SRC="$(dirname "${SCRIPT_DIR}")"  # the extension folder this script is in
USER_HOME=""
USER_NAME=""
PREFS_JSON=""
SYS_ROOT=""
REMOVE="false"
PREFS_ONLY="false"
SYNCED_ICONS=()
AUTO_SYNC="false"
ARGS=("$@")

while [[ $# -gt 0 ]]; do
  case "$1" in
    --user-home)
      USER_HOME="${2:-}"; shift 2 ;;
    --user-name)
      USER_NAME="${2:-}"; shift 2 ;;
    --ext-src)
      EXT_SRC="${2:-}"; shift 2 ;;
    --prefs-json)
      PREFS_JSON="${2:-}"; shift 2 ;;
    --sys-root)
      SYS_ROOT="${2:-}"; shift 2 ;;
    --remove)
      REMOVE="true"; shift ;;
    --prefs-only)
      # Settings only (used by the automatic sync): no extension code,
      # themes or icons are copied.
      PREFS_ONLY="true"; shift ;;
    --auto-sync)
      # Also install a system service that re-runs --prefs-only whenever
      # the user's settings snapshot changes, so the login screen always
      # matches their preset.
      AUTO_SYNC="true"; shift ;;
    *)
      shift ;;
  esac
done

SYS_ROOT="${SYS_ROOT%/}"

if [[ -z "${USER_NAME}" ]]; then
  if [[ -n "${PKEXEC_UID:-}" && "${PKEXEC_UID}" != "0" ]]; then
    USER_NAME="$(getent passwd "${PKEXEC_UID}" | cut -d: -f1 || true)"
  elif [[ -n "${SUDO_USER:-}" && "${SUDO_USER}" != "root" ]]; then
    USER_NAME="${SUDO_USER}"
  fi
fi

if [[ -z "${USER_HOME}" && -n "${USER_NAME}" ]]; then
  USER_HOME="$(getent passwd "${USER_NAME}" | cut -d: -f6 || true)"
fi

if [[ -z "${USER_NAME}" && -n "${USER_HOME}" && -d "${USER_HOME}" ]]; then
  USER_NAME="$(stat -c '%U' "${USER_HOME}" 2>/dev/null || true)"
  [[ "${USER_NAME}" == "root" ]] && USER_NAME="" || true
fi

SYS_SHARE="${SYS_ROOT}/usr/share"
SYS_EXT_DIR="${SYS_SHARE}/gnome-shell/extensions/${EXT_UUID}"
SYS_THEMES_DIR="${SYS_SHARE}/themes"
SYS_ICONS_DIR="${SYS_SHARE}/icons"
DCONF_PROFILE_DIR="${SYS_ROOT}/etc/dconf/profile"
DCONF_DB_DIR="${SYS_ROOT}/etc/dconf/db"
DCONF_GDM_DIR="${DCONF_DB_DIR}/gdm.d"
DCONF_GDM_FILE="${DCONF_GDM_DIR}/99-fluid-glass"

# Rebuild only the login screen's settings database, and only when its
# sources changed. Never `dconf update`: that rewrites every system database
# (local, site, distro...), and the user's own session reads those, so every
# setting in the session looks changed. The User Themes extension then reloads
# the shell theme and Fluid Glass re-exports its snapshot, which re-triggers
# this script through fluid-glass-login-sync.path: an endless loop that froze
# the desktop. The greeter reads the new database the next time it starts.
gdm_dconf_sources_sum() {
  { [[ -d "${DCONF_GDM_DIR}" ]] && find "${DCONF_GDM_DIR}" -type f -print0 | sort -z | xargs -0r cat; } 2>/dev/null | sha256sum | cut -d' ' -f1
}

compile_gdm_dconf() {
  local force="${1:-}"
  command -v dconf >/dev/null 2>&1 || return 0
  if [[ -d "${DCONF_GDM_DIR}" ]] && compgen -G "${DCONF_GDM_DIR}/*" >/dev/null; then
    if [[ "${force}" != "force" && -f "${DCONF_DB_DIR}/gdm" && "$(gdm_dconf_sources_sum)" == "${GDM_SOURCES_BEFORE:-}" ]]; then
      return 0
    fi
    local tmp_db
    tmp_db="$(mktemp "${DCONF_DB_DIR}/.gdm.XXXXXX")"
    if dconf compile "${tmp_db}" "${DCONF_GDM_DIR}"; then
      chmod 0644 "${tmp_db}"
      mv -f "${tmp_db}" "${DCONF_DB_DIR}/gdm"
    else
      rm -f "${tmp_db}"
    fi
  else
    rm -f "${DCONF_DB_DIR}/gdm"
  fi
}

SYSTEMD_DIR="${SYS_ROOT}/etc/systemd/system"
AUTO_UNIT="fluid-glass-login-sync"

remove_auto_sync() {
  if [[ -f "${SYSTEMD_DIR}/${AUTO_UNIT}.path" || -f "${SYSTEMD_DIR}/${AUTO_UNIT}.service" ]]; then
    if [[ -z "${SYS_ROOT}" ]] && command -v systemctl >/dev/null 2>&1; then
      systemctl disable --now "${AUTO_UNIT}.path" >/dev/null 2>&1 || true
    fi
    rm -f "${SYSTEMD_DIR}/${AUTO_UNIT}.path" "${SYSTEMD_DIR}/${AUTO_UNIT}.service"
    if [[ -z "${SYS_ROOT}" ]] && command -v systemctl >/dev/null 2>&1; then
      systemctl daemon-reload >/dev/null 2>&1 || true
    fi
  fi
}

if [[ "${REMOVE}" == "true" ]]; then
  remove_auto_sync
  rm -f "${DCONF_GDM_FILE}"
  rm -rf "${SYS_EXT_DIR}"
  compile_gdm_dconf force
  if [[ -z "${SYS_ROOT}" ]] && command -v restorecon >/dev/null 2>&1; then
    restorecon -RF "${DCONF_DB_DIR}" 2>/dev/null || true
  fi
  exit 0
fi

if [[ -z "${PREFS_JSON}" ]]; then
  if [[ -n "${USER_HOME}" && -f "${USER_HOME}/.config/fluid-glass/greeter-prefs.json" ]]; then
    PREFS_JSON="${USER_HOME}/.config/fluid-glass/greeter-prefs.json"
  elif [[ -f "${SYS_EXT_DIR}/greeter-prefs.json" ]]; then
    PREFS_JSON="${SYS_EXT_DIR}/greeter-prefs.json"
  fi
fi

if [[ "${PREFS_ONLY}" == "true" && ! -d "${SYS_EXT_DIR}" ]]; then
  echo "Fluid Glass is not on the login screen yet; run ./install.sh first." >&2
  exit 1
fi

PREFS_SUM_BEFORE="$(sha256sum 2>/dev/null < "${PREFS_JSON:-/dev/null}" || true)"

if [[ "${PREFS_ONLY}" != "true" ]]; then
mkdir -p "${SYS_EXT_DIR}"
SRC_REAL="$(realpath "${EXT_SRC}" 2>/dev/null || printf '%s' "${EXT_SRC}")"
DST_REAL="$(realpath "${SYS_EXT_DIR}" 2>/dev/null || printf '%s' "${SYS_EXT_DIR}")"

if [[ -d "${EXT_SRC}" && "${SRC_REAL}" != "${DST_REAL}" ]]; then
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --delete \
      --exclude='*.zip' \
      --exclude='greeter-prefs.json' \
      --exclude='greeter-custom-logo*' \
      "${EXT_SRC}/" "${SYS_EXT_DIR}/"
  else
    tmp_keep="$(mktemp -d)"
    for keep in greeter-prefs.json greeter-custom-logo*; do
      if [[ -e "${SYS_EXT_DIR}/${keep}" ]]; then
        cp -a "${SYS_EXT_DIR}/${keep}" "${tmp_keep}/"
      fi
    done
    rm -rf "${SYS_EXT_DIR}"
    mkdir -p "$(dirname "${SYS_EXT_DIR}")"
    cp -a "${EXT_SRC}" "${SYS_EXT_DIR}"
    rm -f "${SYS_EXT_DIR}"/*.zip
    if compgen -G "${tmp_keep}/*" >/dev/null; then
      cp -a "${tmp_keep}/"* "${SYS_EXT_DIR}/"
    fi
    rm -rf "${tmp_keep}"
  fi
fi

if command -v glib-compile-schemas >/dev/null 2>&1 && [[ -d "${SYS_EXT_DIR}/schemas" ]]; then
  glib-compile-schemas "${SYS_EXT_DIR}/schemas/" || true
fi
# The login screen runs this code, so only root may change it.
if [[ -z "${SYS_ROOT}" && "${EUID:-$(id -u)}" -eq 0 ]]; then
  chown -R root:root "${SYS_EXT_DIR}"
  chmod -R go-w "${SYS_EXT_DIR}"
fi
chmod -R a+rX "${SYS_EXT_DIR}"
[[ -f "${SYS_EXT_DIR}/login/sync-gdm.sh" ]] && chmod 0755 "${SYS_EXT_DIR}/login/sync-gdm.sh" || true

sync_dir_clean() {
  local s="$1" d="$2"
  mkdir -p "$(dirname "${d}")"
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --delete "${s}/" "${d}/"
  else
    rm -rf "${d}"
    cp -r "${s}" "${d}"
  fi
  chmod -R a+rX "${d}"
}

mkdir -p "${SYS_THEMES_DIR}"
for variant in Fluid-Glass-Dark Fluid-Glass-Light; do
  for troot in "${USER_HOME:+$USER_HOME/.themes}" "${USER_HOME:+$USER_HOME/.local/share/themes}" "${EXT_SRC}/../dist"; do
    [[ -n "${troot}" && -d "${troot}/${variant}" ]] || continue
    sync_dir_clean "${troot}/${variant}" "${SYS_THEMES_DIR}/${variant}"
    break
  done
done

update_icon_cache() {
  local dir="$1"
  [[ -f "${dir}/index.theme" ]] || return 0
  if command -v gtk-update-icon-cache >/dev/null 2>&1; then
    gtk-update-icon-cache -f -t "${dir}" >/dev/null 2>&1 || true
  elif command -v gtk4-update-icon-cache >/dev/null 2>&1; then
    gtk4-update-icon-cache -f -t "${dir}" >/dev/null 2>&1 || true
  fi
}

EXTRA_ICON_THEMES=()
if [[ -n "${PREFS_JSON}" && -f "${PREFS_JSON}" ]] && command -v python3 >/dev/null 2>&1; then
  while IFS= read -r line; do
    [[ -n "${line}" ]] && EXTRA_ICON_THEMES+=("${line}")
  done < <(python3 - "${PREFS_JSON}" <<'PY'
import json, re, sys
try:
    with open(sys.argv[1], encoding='utf-8') as f:
        d = json.load(f)
    seen = set()
    for item in [d.get('user-icon-theme'), *(d.get('icon-theme-candidates') or []), d.get('cursor-theme')]:
        if isinstance(item, str):
            t = item.strip()
            if (t and t not in seen and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._+-]*', t)
                    and t not in ('Adwaita', 'hicolor', 'locolor', 'default')):
                seen.add(t)
                print(t)
except Exception:
    pass
PY
  )
fi

mkdir -p "${SYS_ICONS_DIR}"
for iname in MacTahoe MacTahoe-dark MacTahoe-light "${EXTRA_ICON_THEMES[@]}"; do
  # Names come from a user-writable file; never let one escape the icons dir.
  [[ "${iname}" =~ ^[A-Za-z0-9][A-Za-z0-9._+-]*$ ]] || continue
  already="false"
  for s in "${SYNCED_ICONS[@]}"; do
    [[ "${s}" == "${iname}" ]] && already="true" && break
  done
  [[ "${already}" == "true" ]] && continue
  for iroot in "${USER_HOME:+$USER_HOME/.local/share/icons}" "${USER_HOME:+$USER_HOME/.icons}"; do
    [[ -n "${iroot}" && -d "${iroot}/${iname}" ]] || continue
    sync_dir_clean "${iroot}/${iname}" "${SYS_ICONS_DIR}/${iname}"
    update_icon_cache "${SYS_ICONS_DIR}/${iname}"
    SYNCED_ICONS+=("${iname}")
    break
  done
done

fi  # PREFS_ONLY

mkdir -p "${DCONF_GDM_DIR}" "${DCONF_PROFILE_DIR}"

GDM_SOURCES_BEFORE="$(gdm_dconf_sources_sum)"

python3 - "${PREFS_JSON}" "${SYS_EXT_DIR}" "${SYS_SHARE}" "${DCONF_GDM_DIR}" "${DCONF_GDM_FILE}" "${EXT_UUID}" "${USER_HOME}" "${USER_NAME}" <<'PY'
import ast
import configparser
import glob
import json
import os
import pwd
import re
import stat
import sys

prefs_path, sys_ext_dir, sys_share, gdm_dir, gdm_file, ext_uuid, user_home, user_name = sys.argv[1:9]
runtime_ext_dir = f'/usr/share/gnome-shell/extensions/{ext_uuid}'

prefs = {}
if prefs_path and os.path.isfile(prefs_path):
    try:
        with open(prefs_path, encoding='utf-8') as f:
            loaded = json.load(f)
            if isinstance(loaded, dict):
                prefs = loaded
    except Exception:
        prefs = {}

# Only these extensions may be copied into the system extension directory.
ALLOWED_ASSET_EXTS = {'.svg', '.png', '.jpg', '.jpeg', '.webp', '.jxl', '.avif', '.bmp', '.gif', '.tif', '.tiff'}
MAX_ASSET_BYTES = 64 * 1024 * 1024

try:
    user_uid = pwd.getpwnam(user_name).pw_uid if user_name else None
except KeyError:
    user_uid = None
user_home_real = os.path.realpath(user_home) if user_home and os.path.isdir(user_home) else None

def is_world_readable_system_file(path):
    # A file already under /usr/share that anyone can read reveals nothing new.
    real = os.path.realpath(path)
    if not real.startswith('/usr/share/'):
        return False
    try:
        st = os.stat(real)
    except OSError:
        return False
    return stat.S_ISREG(st.st_mode) and bool(st.st_mode & 0o004)

def mirror_asset(src_key, prefix_name, fallback_ext):
    """Copy a user-chosen image into the system extension dir for the greeter.

    This runs as root on a path taken from a user-writable JSON file, so the
    source must be a regular file owned by the invoking user inside their home
    directory, opened without following symlinks. Anything else is ignored.
    """
    src = prefs.get(src_key)
    if not isinstance(src, str) or not src.strip():
        return None
    src = src.strip()
    if is_world_readable_system_file(src):
        return os.path.realpath(src)
    if user_uid is None or user_home_real is None or not os.path.isabs(src):
        return None
    real = os.path.realpath(src)
    if os.path.commonpath([real, user_home_real]) != user_home_real:
        return None
    _, ext = os.path.splitext(real)
    ext = ext.lower()
    if ext not in ALLOWED_ASSET_EXTS:
        return None
    try:
        fd = os.open(real, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    except OSError:
        return None
    try:
        st = os.fstat(fd)
        if (not stat.S_ISREG(st.st_mode) or st.st_uid != user_uid
                or st.st_nlink != 1 or st.st_size > MAX_ASSET_BYTES):
            return None
        with os.fdopen(fd, 'rb', closefd=False) as f:
            data = f.read(MAX_ASSET_BYTES + 1)
    finally:
        os.close(fd)
    if len(data) > MAX_ASSET_BYTES:
        return None
    for old in glob.glob(os.path.join(sys_ext_dir, f'{prefix_name}.*')):
        try:
            os.remove(old)
        except Exception:
            pass
    dest_fs = os.path.join(sys_ext_dir, f'{prefix_name}{ext}')
    fd = os.open(dest_fs, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644)
    with os.fdopen(fd, 'wb') as f:
        f.write(data)
    os.chmod(dest_fs, 0o644)
    return f'{runtime_ext_dir}/{prefix_name}{ext}'

mirrored_logo = mirror_asset('user-logo-src', 'greeter-custom-logo', '.svg')
if mirrored_logo:
    prefs['system-menu-icon'] = mirrored_logo

prefs.pop('user-wallpaper-src', None)
prefs.pop('wallpaper-path', None)
for old_wp in glob.glob(os.path.join(sys_ext_dir, 'greeter-wallpaper*')):
    try:
        os.remove(old_wp)
    except Exception:
        pass

out_prefs_fs = os.path.join(sys_ext_dir, 'greeter-prefs.json')
# Replace rather than rewrite in place, so a file left user-owned by older
# versions ends up owned by root.
tmp_prefs_fs = out_prefs_fs + '.tmp'
try:
    os.remove(tmp_prefs_fs)
except FileNotFoundError:
    pass
fd = os.open(tmp_prefs_fs, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644)
with os.fdopen(fd, 'w', encoding='utf-8') as f:
    json.dump(prefs, f, indent=2)
os.chmod(tmp_prefs_fs, 0o644)
os.replace(tmp_prefs_fs, out_prefs_fs)

# Fluid Glass is turned off: the login screen is GNOME's own again. The
# extension stays installed there and comes back with the next snapshot.
if prefs.get('turned-off') is True:
    if os.path.exists(gdm_file):
        os.remove(gdm_file)
    sys.exit(0)

existing_exts = []
for entry in sorted(os.listdir(gdm_dir)):
    if entry == '99-fluid-glass' or entry == 'locks':
        continue
    full = os.path.join(gdm_dir, entry)
    if not os.path.isfile(full):
        continue
    try:
        cp = configparser.RawConfigParser(strict=False)
        cp.read(full, encoding='utf-8')
        if cp.has_section('org/gnome/shell') and cp.has_option('org/gnome/shell', 'enabled-extensions'):
            raw = cp.get('org/gnome/shell', 'enabled-extensions').strip()
            if raw.startswith('['):
                parsed = ast.literal_eval(raw)
                if isinstance(parsed, list):
                    for item in parsed:
                        if isinstance(item, str) and item not in existing_exts:
                            existing_exts.append(item)
    except Exception:
        pass

if ext_uuid not in existing_exts:
    existing_exts.append(ext_uuid)

def gvariant_str(val):
    escaped = val.replace('\\', '\\\\').replace("'", "\\'")
    return f"'{escaped}'"

def has_icon_theme(name):
    if not name or '/' in name:
        return False
    for root in (os.path.join(sys_share, 'icons'), '/usr/local/share/icons', '/usr/share/icons'):
        if os.path.isfile(os.path.join(root, name, 'index.theme')):
            return True
    return False

def has_cursor_theme(name):
    if not name or '/' in name:
        return False
    for root in (os.path.join(sys_share, 'icons'), '/usr/local/share/icons', '/usr/share/icons'):
        if os.path.isdir(os.path.join(root, name, 'cursors')):
            return True
    return False

def has_gtk_theme(name):
    if not name or '/' in name:
        return False
    for root in (os.path.join(sys_share, 'themes'), '/usr/local/share/themes', '/usr/share/themes'):
        if os.path.isdir(os.path.join(root, name, 'gtk-3.0')):
            return True
    return False

schemas = prefs.get('schemas') if isinstance(prefs.get('schemas'), dict) else {}
iface_dump = dict(schemas.get('interface') or {})
master_dump = dict(schemas.get('master') or {})
topbar_dump = dict(schemas.get('topbar') or {})
glass_dump = dict(schemas.get('glass') or {})

scheme_raw = iface_dump.get('color-scheme', "'prefer-dark'")
prefer_dark = 'prefer-light' not in str(scheme_raw)

candidates = list(prefs.get('icon-theme-candidates') or [])
if not candidates:
    candidates = ['MacTahoe-dark' if prefer_dark else 'MacTahoe-light', 'MacTahoe', 'Adwaita']

expanded_icons = []
for base in candidates:
    if not isinstance(base, str) or not base.strip():
        continue
    base = base.strip()
    if prefer_dark and not re.search(r'[-_](dark|light)$', base, re.I):
        expanded_icons.extend([f'{base}-dark', f'{base}-Dark', base])
    else:
        expanded_icons.append(base)

chosen_icon = next((c for c in expanded_icons if has_icon_theme(c)), None)
if chosen_icon:
    iface_dump['icon-theme'] = gvariant_str(chosen_icon)

gtk_candidate = prefs.get('gtk-theme')
if not isinstance(gtk_candidate, str) or not has_gtk_theme(gtk_candidate.strip()):
    fallback_gtk = 'Fluid-Glass-Dark' if prefer_dark else 'Fluid-Glass-Light'
    gtk_candidate = fallback_gtk if has_gtk_theme(fallback_gtk) else ''
else:
    gtk_candidate = gtk_candidate.strip()
if gtk_candidate:
    iface_dump['gtk-theme'] = gvariant_str(gtk_candidate)

cursor_candidate = prefs.get('cursor-theme')
if isinstance(cursor_candidate, str) and has_cursor_theme(cursor_candidate.strip()):
    iface_dump['cursor-theme'] = gvariant_str(cursor_candidate.strip())

logo_override = prefs.get('system-menu-icon')
if isinstance(logo_override, str):
    topbar_dump['system-menu-icon'] = gvariant_str(logo_override)

ext_list_str = '[' + ', '.join(gvariant_str(u) for u in existing_exts) + ']'

lines = [
    '[org/gnome/shell]',
    'disable-user-extensions=false',
    f'enabled-extensions={ext_list_str}',
    'disabled-extensions=@as []',
    '',
]

# Each value must parse as the setting's own type (for example 'd' for a
# number), or `dconf update` would reject the whole file and leave the login
# screen on old settings. Unknown keys and values that do not parse are
# skipped and reported. Without PyGObject only the basic checks run.
try:
    import gi
    gi.require_version('Gio', '2.0')
    from gi.repository import Gio, GLib
    _sources = [Gio.SettingsSchemaSource.get_default()]
    _ext_schemas = os.path.join(sys_ext_dir, 'schemas')
    if os.path.isdir(_ext_schemas):
        _sources.insert(0, Gio.SettingsSchemaSource.new_from_directory(_ext_schemas, _sources[0], False))
except Exception:
    Gio = GLib = None
    _sources = []

def _key_type(schema_id, key):
    for src in _sources:
        schema = src.lookup(schema_id, True) if src else None
        if schema and schema.has_key(key):
            return schema.get_key(key).get_value_type()
    return None

def value_ok(header, key, value):
    if not _sources:
        return True
    vtype = _key_type(header.replace('/', '.'), key)
    if vtype is None:
        print(f'sync-gdm: skipping unknown setting {header} {key}', file=sys.stderr)
        return False
    try:
        GLib.Variant.parse(vtype, value, None, None)
        return True
    except Exception:
        print(f'sync-gdm: skipping {header} {key}: not a valid {vtype.dup_string()}', file=sys.stderr)
        return False

def write_section(header, mapping):
    valid = [(k, v) for k, v in sorted(mapping.items())
             if isinstance(k, str) and re.fullmatch(r'[a-z0-9][a-z0-9-]*', k)
             and isinstance(v, str) and '\n' not in v and v.strip()
             and value_ok(header, k, v)]
    if not valid:
        return
    lines.append(f'[{header}]')
    for k, v in valid:
        lines.append(f'{k}={v}')
    lines.append('')

write_section('org/gnome/desktop/interface', iface_dump)
write_section('org/gnome/shell/extensions/fluid-glass', master_dump)
write_section('org/gnome/shell/extensions/fluid-glass/topbar', topbar_dump)
write_section('org/gnome/shell/extensions/fluid-glass/glass', glass_dump)

with open(gdm_file, 'w', encoding='utf-8') as f:
    f.write('\n'.join(lines).rstrip() + '\n')
os.chmod(gdm_file, 0o644)
PY

# The greeter trusts these files, so they stay root-owned. Older versions
# handed them to the user; take them back.
if [[ "${EUID:-$(id -u)}" -eq 0 ]]; then
  rm -f "${SYS_EXT_DIR}"/greeter-wallpaper*
  for greeter_file in "${SYS_EXT_DIR}/greeter-prefs.json" "${SYS_EXT_DIR}"/greeter-custom-logo*; do
    if [[ -f "${greeter_file}" && ! -L "${greeter_file}" ]]; then
      chown root:root "${greeter_file}" || true
      chmod 0644 "${greeter_file}" || true
    elif [[ -L "${greeter_file}" ]]; then
      rm -f "${greeter_file}"
    fi
  done
fi

GDM_PROFILE_FILE="${DCONF_PROFILE_DIR}/gdm"
if [[ ! -f "${GDM_PROFILE_FILE}" ]]; then
  {
    printf 'user-db:user\n'
    printf 'system-db:gdm\n'
    if [[ -f "${SYS_SHARE}/gdm/greeter-dconf-defaults" || ( -z "${SYS_ROOT}" && -f "/usr/share/gdm/greeter-dconf-defaults" ) ]]; then
      printf 'file-db:/usr/share/gdm/greeter-dconf-defaults\n'
    fi
  } > "${GDM_PROFILE_FILE}"
  chmod 0644 "${GDM_PROFILE_FILE}"
elif ! grep -qx 'system-db:gdm' "${GDM_PROFILE_FILE}"; then
  tmp_prof="$(mktemp)"
  inserted="false"
  while IFS= read -r line || [[ -n "${line}" ]]; do
    printf '%s\n' "${line}" >> "${tmp_prof}"
    if [[ "${inserted}" == "false" && "${line}" == "user-db:user" ]]; then
      printf 'system-db:gdm\n' >> "${tmp_prof}"
      inserted="true"
    fi
  done < "${GDM_PROFILE_FILE}"
  if [[ "${inserted}" == "false" ]]; then
    {
      printf 'user-db:user\n'
      printf 'system-db:gdm\n'
      cat "${GDM_PROFILE_FILE}"
    } > "${tmp_prof}"
  fi
  mv -f "${tmp_prof}" "${GDM_PROFILE_FILE}"
  chmod 0644 "${GDM_PROFILE_FILE}"
fi

compile_gdm_dconf

if [[ "${AUTO_SYNC}" == "true" && -n "${USER_NAME}" && -n "${USER_HOME}" ]]; then
  watched="${USER_HOME}/.config/fluid-glass/greeter-prefs.json"
  mkdir -p "${SYSTEMD_DIR}"
  cat > "${SYSTEMD_DIR}/${AUTO_UNIT}.path" <<UNIT
[Unit]
Description=Keep the Fluid Glass login screen in step with ${USER_NAME}'s settings
StartLimitIntervalSec=0

[Path]
PathChanged=${watched}
Unit=${AUTO_UNIT}.service

[Install]
WantedBy=multi-user.target
UNIT
  cat > "${SYSTEMD_DIR}/${AUTO_UNIT}.service" <<UNIT
[Unit]
Description=Copy ${USER_NAME}'s Fluid Glass settings to the login screen
StartLimitIntervalSec=0

[Service]
Type=oneshot
ExecStart=/bin/bash ${SYS_EXT_DIR#"${SYS_ROOT}"}/login/sync-gdm.sh --prefs-only --user-name ${USER_NAME} --user-home ${USER_HOME} --prefs-json ${watched}
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=read-only
UNIT
  chmod 0644 "${SYSTEMD_DIR}/${AUTO_UNIT}.path" "${SYSTEMD_DIR}/${AUTO_UNIT}.service"
  if [[ -z "${SYS_ROOT}" ]] && command -v systemctl >/dev/null 2>&1; then
    systemctl daemon-reload >/dev/null 2>&1 || true
    systemctl reset-failed "${AUTO_UNIT}.path" "${AUTO_UNIT}.service" >/dev/null 2>&1 || true
    systemctl enable --now "${AUTO_UNIT}.path" >/dev/null 2>&1 || true
  fi
fi

if [[ -z "${SYS_ROOT}" ]] && command -v restorecon >/dev/null 2>&1; then
  restorecon -RF "${SYS_EXT_DIR}" "${DCONF_PROFILE_DIR}/gdm" "${DCONF_GDM_DIR}" "${DCONF_DB_DIR}/gdm" 2>/dev/null || true
  for variant in Fluid-Glass-Dark Fluid-Glass-Light; do
    [[ -d "${SYS_THEMES_DIR}/${variant}" ]] && restorecon -RF "${SYS_THEMES_DIR}/${variant}" 2>/dev/null || true
  done
  for iname in "${SYNCED_ICONS[@]}"; do
    [[ -d "${SYS_ICONS_DIR}/${iname}" ]] && restorecon -RF "${SYS_ICONS_DIR}/${iname}" 2>/dev/null || true
  done
fi

# systemd does not notice settings saved while this runs. Give a save that
# belongs to the same change a moment to arrive, and start over if one did (a
# few times at most, so that nothing can keep this going forever).
if [[ "${PREFS_ONLY}" == "true" ]]; then
  sleep 1
  round="${FG_SYNC_ROUND:-1}"
  if (( round < 5 )) && [[ "$(sha256sum 2>/dev/null < "${PREFS_JSON:-/dev/null}" || true)" != "${PREFS_SUM_BEFORE}" ]]; then
    FG_SYNC_ROUND=$((round + 1)) exec bash "${BASH_SOURCE[0]}" "${ARGS[@]}"
  fi
fi
