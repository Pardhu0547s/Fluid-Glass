import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {isGreeterProcess, readGreeterPrefs} from './distroColors.js';

const GREETER_SYNC_PATHS = [
    '/usr/share/gnome-shell/extensions/fluid-glass@pardhu0547s.github.io/greeter-prefs.json',
    '/var/tmp/fluid-glass-greeter-prefs.json',
];

const GREETER_LOGO_DEST = '/usr/share/gnome-shell/extensions/fluid-glass@pardhu0547s.github.io/greeter-custom-logo';

const EXCLUDED_GLASS_KEYS = new Set([
    'detected-extra-menus',
    'blur-my-shell-popup-blur',
    'blur-my-shell-panel-blur',
    'blur-my-shell-dock-blur',
    'blur-my-shell-app-blur',
    'blur-my-shell-overridden-parts',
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
        } catch (_e) {}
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
        } catch (_e) {}
    }
}

function findIndexThemePath(themeName) {
    if (!themeName)
        return null;
    const roots = [
        GLib.build_filenamev([GLib.get_user_data_dir(), 'icons']),
        GLib.build_filenamev([GLib.get_home_dir(), '.icons']),
        '/usr/local/share/icons',
        '/usr/share/icons',
    ];
    for (const root of roots) {
        const p = GLib.build_filenamev([root, themeName, 'index.theme']);
        if (GLib.file_test(p, GLib.FileTest.EXISTS))
            return p;
    }
    return null;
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

        const idxPath = findIndexThemePath(trimmed);
        if (!idxPath)
            return;
        try {
            const kf = new GLib.KeyFile();
            kf.load_from_file(idxPath, GLib.KeyFileFlags.NONE);
            const inheritsRaw = kf.get_string('Icon Theme', 'Inherits') || '';
            for (const parent of inheritsRaw.split(','))
                visit(parent);
        } catch (_e) {}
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

function mirrorCustomLogoIfNeeded(rawLogo) {
    if (!rawLogo || typeof rawLogo !== 'string')
        return rawLogo;
    let srcPath = null;
    if (rawLogo.startsWith('~/'))
        srcPath = GLib.build_filenamev([GLib.get_home_dir(), rawLogo.slice(2)]);
    else if (rawLogo.startsWith('file://'))
        srcPath = rawLogo.slice(7);
    else if (rawLogo.startsWith('/'))
        srcPath = rawLogo;

    if (!srcPath || srcPath.startsWith('/usr/share/'))
        return rawLogo;

    try {
        if (!GLib.file_test(srcPath, GLib.FileTest.EXISTS))
            return rawLogo;
        const extMatch = srcPath.match(/\.[a-zA-Z0-9]+$/);
        const destPath = `${GREETER_LOGO_DEST}${extMatch ? extMatch[0] : '.svg'}`;
        const [ok, bytes] = GLib.file_get_contents(srcPath);
        if (ok && bytes) {
            GLib.file_set_contents(destPath, bytes);
            GLib.chmod(destPath, 0o644);
            return destPath;
        }
    } catch (_e) {}
    return rawLogo;
}

export function exportGreeterSnapshot({masterSettings = null, glassSettings = null, topbarSettings = null} = {}) {
    if (isGreeterProcess())
        return false;

    let iface = null;
    try {
        iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
    } catch (_e) {}

    const existing = readGreeterPrefs() ?? {};
    const rawLogo = topbarSettings?.settings_schema?.has_key('system-menu-icon')
        ? topbarSettings.get_string('system-menu-icon')
        : (existing['system-menu-icon'] ?? '');
    const greeterLogo = mirrorCustomLogoIfNeeded(rawLogo);
    const rawAccent = masterSettings?.settings_schema?.has_key('accent-color')
        ? masterSettings.get_string('accent-color')
        : (existing['accent-color'] ?? 'auto');

    const userIconTheme = iface?.settings_schema?.has_key('icon-theme')
        ? iface.get_string('icon-theme')
        : '';
    const userCursorTheme = iface?.settings_schema?.has_key('cursor-theme')
        ? iface.get_string('cursor-theme')
        : '';

    const ifaceDump = {};
    if (iface?.settings_schema) {
        for (const key of INTERFACE_SYNC_KEYS) {
            if (!iface.settings_schema.has_key(key))
                continue;
            try {
                ifaceDump[key] = iface.get_value(key).print(true);
            } catch (_e) {}
        }
    }

    const payloadObj = {
        ...existing,
        'accent-color': rawAccent,
        'system-menu-icon': greeterLogo,
        'user-icon-theme': userIconTheme,
        'icon-theme-candidates': collectIconThemeChain(userIconTheme),
        'cursor-theme': userCursorTheme,
        schemas: {
            master: masterSettings ? dumpSchemaValues(masterSettings) : (existing.schemas?.master ?? {}),
            glass: glassSettings ? dumpSchemaValues(glassSettings, EXCLUDED_GLASS_KEYS) : (existing.schemas?.glass ?? {}),
            topbar: topbarSettings ? dumpSchemaValues(topbarSettings) : (existing.schemas?.topbar ?? {}),
            interface: Object.keys(ifaceDump).length ? ifaceDump : (existing.schemas?.interface ?? {}),
        },
    };

    const jsonText = JSON.stringify(payloadObj, null, 2);
    let wroteAny = false;
    for (const path of GREETER_SYNC_PATHS) {
        try {
            GLib.file_set_contents(path, jsonText);
            GLib.chmod(path, 0o644);
            wroteAny = true;
        } catch (_e) {}
    }
    return wroteAny;
}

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
            ? new Gio.Settings({schema_id: 'org.gnome.desktop.interface'})
            : null);
        const ifaceSchema = iface?.settings_schema;
        if (iface && ifaceSchema && schemas.interface)
            applySchemaValues(iface, schemas.interface);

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
    } catch (_e) {}

    return true;
}

export class GreeterSyncWatcher {
    constructor(masterSettings, glassSettings, topbarSettings) {
        this._master = masterSettings;
        this._glass = glassSettings;
        this._topbar = topbarSettings;
        this._iface = null;
        this._signals = [];
        this._debounceId = 0;
    }

    enable() {
        if (isGreeterProcess())
            return;

        try {
            this._iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        } catch (_e) {
            this._iface = null;
        }

        const schedule = () => this._scheduleSync();
        for (const s of [this._master, this._glass, this._topbar]) {
            if (!s)
                continue;
            this._signals.push([s, s.connect('changed', schedule)]);
        }
        if (this._iface) {
            for (const key of ['icon-theme', 'cursor-theme', ...INTERFACE_SYNC_KEYS]) {
                if (this._iface.settings_schema?.has_key(key))
                    this._signals.push([this._iface, this._iface.connect(`changed::${key}`, schedule)]);
            }
        }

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
            } catch (_e) {}
        }
        this._signals = [];
        this._iface = null;
    }
}
