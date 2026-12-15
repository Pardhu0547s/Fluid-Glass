import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {
    findIconThemeIndex,
    getUserGreeterPrefsPath,
    isGreeterProcess,
    readGreeterPrefs,
} from '../core/distroColors.js';
import { reportError } from '../core/log.js';

const SYSTEM_EXT_DIR = '/usr/share/gnome-shell/extensions/fluid-glass@pardhu0547s.github.io';

const GREETER_LOGO_DEST = `${SYSTEM_EXT_DIR}/greeter-custom-logo`;
const GREETER_WALLPAPER_DEST = `${SYSTEM_EXT_DIR}/greeter-wallpaper`;

const EXCLUDED_GLASS_KEYS = new Set([
    'detected-extra-menus',
    'desktop-item-positions',
]);

const INTERFACE_SYNC_KEYS = [
    'accent-color',
    'color-scheme',
    'cursor-size',
    'font-name',
    'clock-format',
    'clock-show-date',
    'clock-show-seconds',
    'clock-show-weekday',
    'show-battery-percentage',
];

function dumpSchemaValues(settings, excluded = null) {
    if (!settings?.settings_schema)
        return {};
    const out = {};
    let keys = [];
    try {
        keys = settings.settings_schema.list_keys() ?? [];
    } catch (_e) {
        return out;
    }
    for (const key of keys) {
        if (excluded?.has(key))
            continue;
        try {
            const val = settings.get_value(key);
            if (val)
                out[key] = val.print(true);
        } catch (e) {
            reportError('login/greeterSync.js:45', e);
        }
    }
    return out;
}

function applySchemaValues(settings, dumped, overrides = null) {
    if (!settings?.settings_schema || !dumped || typeof dumped !== 'object')
        return;
    const schema = settings.settings_schema;
    for (const [key, printed] of Object.entries(dumped)) {
        if (typeof printed !== 'string' || !schema.has_key(key))
            continue;
        try {
            if (overrides && Object.prototype.hasOwnProperty.call(overrides, key)) {
                const ov = overrides[key];
                if (typeof ov === 'string' && settings.get_string(key) !== ov)
                    settings.set_string(key, ov);
                continue;
            }
            const parsed = GLib.Variant.parse(null, printed, null, null);
            if (!parsed)
                continue;
            const cur = settings.get_value(key);
            if (!cur || !cur.equal(parsed))
                settings.set_value(key, parsed);
        } catch (e) {
            reportError('login/greeterSync.js:61', e);
        }
    }
}

function collectIconThemeChain(startTheme) {
    const chain = [];
    const visited = new Set();

    const visit = name => {
        const trimmed = (name || '').trim();
        if (!trimmed || visited.has(trimmed))
            return;
        visited.add(trimmed);
        const lower = trimmed.toLowerCase();
        if (lower !== 'hicolor' && lower !== 'locolor')
            chain.push(trimmed);

        const idxPath = findIconThemeIndex(trimmed);
        if (!idxPath)
            return;
        try {
            const kf = new GLib.KeyFile();
            kf.load_from_file(idxPath, GLib.KeyFileFlags.NONE);
            // A theme without Inherits (hicolor, for one) ends the chain.
            if (!kf.has_group('Icon Theme') || !kf.get_keys('Icon Theme')[0].includes('Inherits'))
                return;
            const inheritsRaw = kf.get_string('Icon Theme', 'Inherits') || '';
            for (const parent of inheritsRaw.split(','))
                visit(parent);
        } catch (e) {
            reportError('login/greeterSync.js:94', e);
        }
    };

    visit(startTheme);
    if (!visited.has('MacTahoe'))
        chain.push('MacTahoe');
    if (!visited.has('Adwaita'))
        chain.push('Adwaita');
    return chain;
}

function isSystemIconThemeInstalled(themeName) {
    if (!themeName)
        return false;
    for (const root of ['/usr/local/share/icons', '/usr/share/icons']) {
        const idx = GLib.build_filenamev([root, themeName, 'index.theme']);
        if (GLib.file_test(idx, GLib.FileTest.EXISTS))
            return true;
    }
    return false;
}

function isSystemCursorThemeInstalled(themeName) {
    if (!themeName)
        return false;
    for (const root of ['/usr/local/share/icons', '/usr/share/icons']) {
        const cursorsDir = GLib.build_filenamev([root, themeName, 'cursors']);
        if (GLib.file_test(cursorsDir, GLib.FileTest.IS_DIR))
            return true;
    }
    return false;
}

function isSystemGtkThemeInstalled(themeName) {
    if (!themeName)
        return false;
    for (const root of ['/usr/local/share/themes', '/usr/share/themes']) {
        const gtkDir = GLib.build_filenamev([root, themeName, 'gtk-3.0']);
        if (GLib.file_test(gtkDir, GLib.FileTest.IS_DIR))
            return true;
    }
    return false;
}

function resolveLocalFileFromSetting(rawValue) {
    if (!rawValue || typeof rawValue !== 'string')
        return null;
    if (rawValue.startsWith('~/'))
        return GLib.build_filenamev([GLib.get_home_dir(), rawValue.slice(2)]);
    if (rawValue.startsWith('file://')) {
        try {
            return Gio.File.new_for_uri(rawValue).get_path();
        } catch (_e) {
            return decodeURIComponent(rawValue.slice(7));
        }
    }
    if (rawValue.startsWith('/'))
        return rawValue;
    return null;
}

function mirrorAssetIfWritable(srcPath, destPrefix, defaultExt) {
    if (!srcPath)
        return null;
    if (srcPath.startsWith('/usr/share/') && GLib.file_test(srcPath, GLib.FileTest.EXISTS))
        return srcPath;
    try {
        if (!GLib.file_test(srcPath, GLib.FileTest.EXISTS))
            return null;
        const extMatch = srcPath.match(/\.[a-zA-Z0-9]+$/);
        const destPath = `${destPrefix}${extMatch ? extMatch[0] : defaultExt}`;
        const [ok, bytes] = GLib.file_get_contents(srcPath);
        if (ok && bytes) {
            GLib.file_set_contents(destPath, bytes);
            GLib.chmod(destPath, 0o644);
            return destPath;
        }
    } catch (e) {
        reportError('login/greeterSync.js:166', e);
    }
    return null;
}

function lookupOptionalSettings(schemaId) {
    try {
        const source = Gio.SettingsSchemaSource.get_default();
        const schema = source?.lookup(schemaId, true);
        if (schema)
            return new Gio.Settings({settings_schema: schema});
    } catch (e) {
        reportError('login/greeterSync.js:182', e);
    }
    return null;
}

function readUserShellTheme(iface) {
    const userTheme = lookupOptionalSettings('org.gnome.shell.extensions.user-theme');
    if (userTheme?.settings_schema?.has_key('name')) {
        try {
            const name = (userTheme.get_string('name') || '').trim();
            if (name)
                return name;
        } catch (e) {
            reportError('login/greeterSync.js:194', e);
        }
    }
    if (iface?.settings_schema?.has_key('gtk-theme')) {
        try {
            const gtk = (iface.get_string('gtk-theme') || '').trim();
            if (gtk.startsWith('Fluid-Glass'))
                return gtk;
        } catch (e) {
            reportError('login/greeterSync.js:201', e);
        }
    }
    const scheme = iface?.settings_schema?.has_key('color-scheme')
        ? iface.get_string('color-scheme')
        : 'prefer-dark';
    return scheme === 'prefer-light' ? 'Fluid-Glass-Light' : 'Fluid-Glass-Dark';
}

function readUserWallpaperPath(preferDark) {
    const bg = lookupOptionalSettings('org.gnome.desktop.background');
    if (!bg?.settings_schema)
        return null;
    const keys = preferDark
        ? ['picture-uri-dark', 'picture-uri']
        : ['picture-uri', 'picture-uri-dark'];
    for (const key of keys) {
        if (!bg.settings_schema.has_key(key))
            continue;
        try {
            const raw = bg.get_string(key);
            const path = resolveLocalFileFromSetting(raw);
            if (path && GLib.file_test(path, GLib.FileTest.EXISTS))
                return path;
        } catch (e) {
            reportError('login/greeterSync.js:223', e);
        }
    }
    return null;
}

// eslint-disable-next-line complexity -- TD-06 backlog (docs/ARCHITECTURE.md)
export function exportGreeterSnapshot({masterSettings = null, glassSettings = null, topbarSettings = null} = {}) {
    if (isGreeterProcess())
        return false;

    const iface = lookupOptionalSettings('org.gnome.desktop.interface');
    const existing = readGreeterPrefs() ?? {};

    const rawLogo = topbarSettings?.settings_schema?.has_key('system-menu-icon')
        ? topbarSettings.get_string('system-menu-icon')
        : (existing['system-menu-icon'] ?? '');
    const logoSrc = resolveLocalFileFromSetting(rawLogo);
    const mirroredLogo = logoSrc ? mirrorAssetIfWritable(logoSrc, GREETER_LOGO_DEST, '.svg') : null;
    const greeterLogo = mirroredLogo ?? (logoSrc && existing['system-menu-icon']?.startsWith('/usr/share/')
        ? existing['system-menu-icon']
        : rawLogo);

    const rawAccent = masterSettings?.settings_schema?.has_key('accent-color')
        ? masterSettings.get_string('accent-color')
        : (existing['accent-color'] ?? 'auto');

    const colorScheme = iface?.settings_schema?.has_key('color-scheme')
        ? iface.get_string('color-scheme')
        : 'prefer-dark';
    const preferDark = colorScheme !== 'prefer-light';

    const userIconTheme = iface?.settings_schema?.has_key('icon-theme')
        ? iface.get_string('icon-theme')
        : (existing['user-icon-theme'] ?? '');
    const userCursorTheme = iface?.settings_schema?.has_key('cursor-theme')
        ? iface.get_string('cursor-theme')
        : (existing['cursor-theme'] ?? '');
    const userGtkTheme = iface?.settings_schema?.has_key('gtk-theme')
        ? iface.get_string('gtk-theme')
        : (existing['gtk-theme'] ?? '');
    const shellTheme = readUserShellTheme(iface);

    const wallpaperSrc = readUserWallpaperPath(preferDark) ?? existing['user-wallpaper-src'] ?? null;
    const mirroredWallpaper = wallpaperSrc
        ? mirrorAssetIfWritable(wallpaperSrc, GREETER_WALLPAPER_DEST, '.jpg')
        : null;
    const greeterWallpaper = mirroredWallpaper ?? (existing['wallpaper-path'] && GLib.file_test(existing['wallpaper-path'], GLib.FileTest.EXISTS)
        ? existing['wallpaper-path']
        : null);

    const ifaceDump = {};
    if (iface?.settings_schema) {
        for (const key of INTERFACE_SYNC_KEYS) {
            if (!iface.settings_schema.has_key(key))
                continue;
            try {
                ifaceDump[key] = iface.get_value(key).print(true);
            } catch (e) {
                reportError('login/greeterSync.js:282', e);
            }
        }
    }

    const payloadObj = {
        ...existing,
        'accent-color': rawAccent,
        'system-menu-icon': greeterLogo,
        'user-logo-src': logoSrc || '',
        'shell-theme': shellTheme,
        'gtk-theme': userGtkTheme,
        'user-icon-theme': userIconTheme,
        'icon-theme-candidates': collectIconThemeChain(userIconTheme),
        'cursor-theme': userCursorTheme,
        'user-wallpaper-src': wallpaperSrc || '',
        'wallpaper-path': greeterWallpaper || '',
        schemas: {
            master: masterSettings ? dumpSchemaValues(masterSettings) : (existing.schemas?.master ?? {}),
            glass: glassSettings ? dumpSchemaValues(glassSettings, EXCLUDED_GLASS_KEYS) : (existing.schemas?.glass ?? {}),
            topbar: topbarSettings ? dumpSchemaValues(topbarSettings) : (existing.schemas?.topbar ?? {}),
            interface: Object.keys(ifaceDump).length ? ifaceDump : (existing.schemas?.interface ?? {}),
        },
    };

    const jsonText = JSON.stringify(payloadObj, null, 2);
    let wroteAny = false;
    // Only the user's own copy is written here; sync-gdm.sh (as root) copies
    // it into the root-owned system extension directory for the greeter.
    for (const path of [getUserGreeterPrefsPath()]) {
        try {
            const parent = GLib.path_get_dirname(path);
            if (parent && !GLib.file_test(parent, GLib.FileTest.IS_DIR))
                GLib.mkdir_with_parents(parent, 0o755);
            GLib.file_set_contents(path, jsonText);
            GLib.chmod(path, 0o644);
            wroteAny = true;
        } catch (e) {
            reportError('login/greeterSync.js:313', e);
        }
    }
    return wroteAny;
}

export function resolveSessionShellStylesheet({inGreeter = false} = {}) {
    let themeName = '';
    if (inGreeter) {
        const prefs = readGreeterPrefs();
        if (typeof prefs?.['shell-theme'] === 'string' && prefs['shell-theme'].trim()) {
            themeName = prefs['shell-theme'].trim();
        } else {
            const schemeRaw = prefs?.schemas?.interface?.['color-scheme'] ?? '';
            themeName = schemeRaw.includes('prefer-light') ? 'Fluid-Glass-Light' : 'Fluid-Glass-Dark';
        }
    } else {
        const iface = lookupOptionalSettings('org.gnome.desktop.interface');
        themeName = readUserShellTheme(iface);
    }

    if (!themeName || !themeName.toLowerCase().startsWith('fluid-glass'))
        return null;

    const roots = inGreeter
        ? ['/usr/local/share/themes', '/usr/share/themes']
        : [
            GLib.build_filenamev([GLib.get_home_dir(), '.themes']),
            GLib.build_filenamev([GLib.get_user_data_dir(), 'themes']),
            '/usr/local/share/themes',
            '/usr/share/themes',
        ];

    for (const root of roots) {
        const cssPath = GLib.build_filenamev([root, themeName, 'gnome-shell', 'gnome-shell.css']);
        if (GLib.file_test(cssPath, GLib.FileTest.EXISTS))
            return cssPath;
    }
    return null;
}

export function resolveGreeterWallpaperStyle() {
    // The user's own wallpaper first (synced from their session), so the
    // login screen looks like their desktop; GNOME's built-in login
    // background only when there is none.
    const prefs = readGreeterPrefs();
    const wpPath = typeof prefs?.['wallpaper-path'] === 'string' ? prefs['wallpaper-path'].trim() : '';
    if (wpPath && GLib.file_test(wpPath, GLib.FileTest.EXISTS)) {
        try {
            const uri = Gio.File.new_for_path(wpPath).get_uri();
            return `background-image: url('${uri}'); background-position: center; background-size: cover;`;
        } catch (e) {
            reportError('login/greeterSync.js:367', e);
        }
    }

    try {
        const info = Gio.resources_get_info(
            '/org/gnome/shell/theme/background',
            Gio.ResourceLookupFlags.NONE
        );
        if (info)
            return "background-image: url('resource:///org/gnome/shell/theme/background'); background-position: center; background-size: cover;";
    } catch (e) {
        reportError('login/greeterSync.js:373', e);
    }
    return null;
}

// eslint-disable-next-line complexity -- TD-06 backlog (docs/ARCHITECTURE.md)
export function applyGreeterPrefsInGdm({
    masterSettings = null,
    glassSettings = null,
    topbarSettings = null,
    interfaceSettings = null,
    onIconsUpdated = null,
    allowNonGreeterForTest = false,
} = {}) {
    if (!allowNonGreeterForTest && !isGreeterProcess())
        return false;

    const prefs = readGreeterPrefs();
    if (!prefs || typeof prefs !== 'object')
        return false;

    const schemas = prefs.schemas ?? {};
    if (masterSettings && schemas.master)
        applySchemaValues(masterSettings, schemas.master);
    if (glassSettings && schemas.glass)
        applySchemaValues(glassSettings, schemas.glass);
    if (topbarSettings && schemas.topbar) {
        const topbarOverrides = typeof prefs['system-menu-icon'] === 'string'
            ? {'system-menu-icon': prefs['system-menu-icon']}
            : null;
        applySchemaValues(topbarSettings, schemas.topbar, topbarOverrides);
    }

    try {
        const iface = interfaceSettings ?? (isGreeterProcess()
            ? lookupOptionalSettings('org.gnome.desktop.interface')
            : null);
        const ifaceSchema = iface?.settings_schema;
        if (iface && ifaceSchema && schemas.interface)
            applySchemaValues(iface, schemas.interface);

        if (ifaceSchema?.has_key('gtk-theme') && typeof prefs['gtk-theme'] === 'string') {
            const gtkName = prefs['gtk-theme'].trim();
            if (isSystemGtkThemeInstalled(gtkName) && iface.get_string('gtk-theme') !== gtkName)
                iface.set_string('gtk-theme', gtkName);
        }

        let iconThemeChanged = false;
        if (ifaceSchema?.has_key('icon-theme')) {
            const candidates = Array.isArray(prefs['icon-theme-candidates'])
                ? prefs['icon-theme-candidates']
                : [];
            const colorScheme = ifaceSchema.has_key('color-scheme')
                ? iface.get_string('color-scheme')
                : 'prefer-dark';
            const preferDark = colorScheme !== 'prefer-light';
            const expanded = [];
            for (const base of candidates) {
                if (!base || typeof base !== 'string')
                    continue;
                if (preferDark && !/[-_](dark|light)$/i.test(base))
                    expanded.push(`${base}-dark`, `${base}-Dark`, base);
                else
                    expanded.push(base);
            }
            const chosenIconTheme = expanded.find(c => isSystemIconThemeInstalled(c));
            if (chosenIconTheme && iface.get_string('icon-theme') !== chosenIconTheme) {
                iface.set_string('icon-theme', chosenIconTheme);
                iconThemeChanged = true;
            }
        }

        if (ifaceSchema?.has_key('cursor-theme') && typeof prefs['cursor-theme'] === 'string') {
            const cursorName = prefs['cursor-theme'];
            if (isSystemCursorThemeInstalled(cursorName) && iface.get_string('cursor-theme') !== cursorName)
                iface.set_string('cursor-theme', cursorName);
        }

        if (iconThemeChanged && typeof onIconsUpdated === 'function')
            onIconsUpdated();
    } catch (e) {
        reportError('login/greeterSync.js:411', e);
    }

    return true;
}

export class GreeterSyncWatcher {
    constructor(masterSettings, glassSettings, topbarSettings) {
        this._master = masterSettings;
        this._glass = glassSettings;
        this._topbar = topbarSettings;
        this._iface = null;
        this._bg = null;
        this._userTheme = null;
        this._signals = [];
        this._debounceId = 0;
    }

    enable() {
        if (isGreeterProcess())
            return;

        this._iface = lookupOptionalSettings('org.gnome.desktop.interface');
        this._bg = lookupOptionalSettings('org.gnome.desktop.background');
        this._userTheme = lookupOptionalSettings('org.gnome.shell.extensions.user-theme');

        const schedule = () => this._scheduleSync();
        for (const s of [this._master, this._glass, this._topbar]) {
            if (!s)
                continue;
            this._signals.push([s, s.connect('changed', schedule)]);
        }
        if (this._iface) {
            for (const key of ['gtk-theme', 'icon-theme', 'cursor-theme', ...INTERFACE_SYNC_KEYS]) {
                if (this._iface.settings_schema?.has_key(key))
                    this._signals.push([this._iface, this._iface.connect(`changed::${key}`, schedule)]);
            }
        }
        if (this._bg) {
            for (const key of ['picture-uri', 'picture-uri-dark']) {
                if (this._bg.settings_schema?.has_key(key))
                    this._signals.push([this._bg, this._bg.connect(`changed::${key}`, schedule)]);
            }
        }
        if (this._userTheme?.settings_schema?.has_key('name'))
            this._signals.push([this._userTheme, this._userTheme.connect('changed::name', schedule)]);

        exportGreeterSnapshot({
            masterSettings: this._master,
            glassSettings: this._glass,
            topbarSettings: this._topbar,
        });
    }

    _scheduleSync() {
        if (this._debounceId)
            GLib.Source.remove(this._debounceId);
        this._debounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, 250, () => {
            this._debounceId = 0;
            exportGreeterSnapshot({
                masterSettings: this._master,
                glassSettings: this._glass,
                topbarSettings: this._topbar,
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    disable() {
        if (this._debounceId) {
            GLib.Source.remove(this._debounceId);
            this._debounceId = 0;
        }
        for (const [obj, id] of this._signals) {
            try {
                obj.disconnect(id);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
        }
        this._signals = [];
        this._iface = null;
        this._bg = null;
        this._userTheme = null;
    }
}
