import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {isGreeterProcess, isIconThemeInstalled} from '../core/distroColors.js';
import { reportError } from '../core/log.js';

export function findGtkThemeDir(themeName) {
    if (!themeName)
        return null;
    const roots = [
        GLib.build_filenamev([GLib.get_home_dir(), '.themes']),
        GLib.build_filenamev([GLib.get_user_data_dir(), 'themes']),
        '/usr/local/share/themes',
        '/usr/share/themes',
    ];
    for (const root of roots) {
        const dir = GLib.build_filenamev([root, themeName]);
        if (GLib.file_test(dir, GLib.FileTest.IS_DIR))
            return dir;
    }
    return null;
}

export function updateGtkIni(path, updates) {
    try {
        const kf = new GLib.KeyFile();
        if (GLib.file_test(path, GLib.FileTest.EXISTS)) {
            try {
                kf.load_from_file(path, GLib.KeyFileFlags.KEEP_COMMENTS | GLib.KeyFileFlags.KEEP_TRANSLATIONS);
            } catch (_e) {
                // Expected: an unreadable file is rewritten from scratch.
            }
        }
        let changed = false;
        for (const [k, v] of Object.entries(updates)) {
            let cur = null;
            try {
                cur = kf.get_string('Settings', k);
            } catch (_e) {
                // Expected: the key is not in the file yet.
            }
            if (cur !== String(v)) {
                kf.set_string('Settings', k, String(v));
                changed = true;
            }
        }
        if (!changed && GLib.file_test(path, GLib.FileTest.EXISTS))
            return;
        GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
        const [data] = kf.to_data();
        GLib.file_set_contents(path, data);
    } catch (e) {
        reportError('theme/gtkThemeSync.js updateGtkIni', e);
    }
}

export function updateGtk2Rc(path, gtkTheme, iconTheme) {
    try {
        let lines = [];
        if (GLib.file_test(path, GLib.FileTest.EXISTS)) {
            const [ok, raw] = GLib.file_get_contents(path);
            if (ok && raw)
                lines = new TextDecoder().decode(raw).split('\n');
        }
        let sawGtk = false;
        let sawIcon = false;
        const nextLines = lines.map(line => {
            if (/^\s*gtk-theme-name\s*=/.test(line) && gtkTheme) {
                sawGtk = true;
                return `gtk-theme-name="${gtkTheme}"`;
            }
            if (/^\s*gtk-icon-theme-name\s*=/.test(line) && iconTheme) {
                sawIcon = true;
                return `gtk-icon-theme-name="${iconTheme}"`;
            }
            return line;
        });
        if (gtkTheme && !sawGtk)
            nextLines.push(`gtk-theme-name="${gtkTheme}"`);
        if (iconTheme && !sawIcon)
            nextLines.push(`gtk-icon-theme-name="${iconTheme}"`);
        const content = `${nextLines.filter((l, i, arr) => !(i === arr.length - 1 && l === '')).join('\n')}\n`;
        GLib.file_set_contents(path, content);
    } catch (e) {
        reportError('theme/gtkThemeSync.js updateGtk2Rc', e);
    }
}

function syncGtk4CssVariant(themeName) {
    try {
        const gtk4Conf = GLib.build_filenamev([GLib.get_user_config_dir(), 'gtk-4.0']);
        const marker = GLib.build_filenamev([gtk4Conf, '.fluid-glass-backup']);
        if (!GLib.file_test(marker, GLib.FileTest.IS_DIR))
            return;
        const themeDir = findGtkThemeDir(themeName);
        if (!themeDir)
            return;
        const srcCss = GLib.build_filenamev([themeDir, 'gtk-4.0', 'gtk.css']);
        const dstCss = GLib.build_filenamev([gtk4Conf, 'gtk.css']);
        if (!GLib.file_test(srcCss, GLib.FileTest.EXISTS))
            return;
        const [ok, bytes] = GLib.file_get_contents(srcCss);
        if (ok && bytes)
            GLib.file_set_contents(dstCss, bytes);
    } catch (e) {
        reportError('theme/gtkThemeSync.js syncGtk4CssVariant', e);
    }
}

export class GtkThemeSync {
    constructor() {
        this._iface = null;
        this._signals = [];
        this._syncing = false;
        this._debounceId = 0;
    }

    enable() {
        if (isGreeterProcess())
            return;
        try {
            this._iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        } catch (_e) {
            this._iface = null;
            return;
        }
        for (const key of ['color-scheme', 'gtk-theme', 'icon-theme']) {
            if (this._iface.settings_schema?.has_key(key)) {
                this._signals.push(this._iface.connect(`changed::${key}`, () => this._scheduleSync(key)));
            }
        }
        this._syncNow('init');
    }

    _scheduleSync(triggerKey) {
        if (this._syncing)
            return;
        if (this._debounceId)
            GLib.Source.remove(this._debounceId);
        this._debounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, 120, () => {
            this._debounceId = 0;
            this._syncNow(triggerKey);
            return GLib.SOURCE_REMOVE;
        });
    }

    _syncNow(triggerKey) {
        if (!this._iface?.settings_schema || this._syncing)
            return;
        this._syncing = true;
        try {
            const schema = this._iface.settings_schema;
            const scheme = schema.has_key('color-scheme')
                ? this._iface.get_string('color-scheme')
                : 'prefer-dark';
            const preferDark = scheme === 'prefer-dark';

            let gtkTheme = schema.has_key('gtk-theme')
                ? this._iface.get_string('gtk-theme')
                : '';
            let iconTheme = schema.has_key('icon-theme')
                ? this._iface.get_string('icon-theme')
                : '';

            if (triggerKey === 'color-scheme' || triggerKey === 'init') {
                if (/^Fluid-Glass-(Dark|Light)$/i.test(gtkTheme)) {
                    const targetGtk = preferDark ? 'Fluid-Glass-Dark' : 'Fluid-Glass-Light';
                    if (findGtkThemeDir(targetGtk) && gtkTheme !== targetGtk) {
                        this._iface.set_string('gtk-theme', targetGtk);
                        gtkTheme = targetGtk;
                        syncGtk4CssVariant(targetGtk);
                    }
                }
                // Ubuntu look (Fluid Glass menu / Settings): Yaru follows dark mode too.
                const yaru = gtkTheme.match(/^(Yaru(?:-(?!dark$)[a-z]+)?)(?:-dark)?$/);
                if (yaru) {
                    const targetGtk = preferDark ? `${yaru[1]}-dark` : yaru[1];
                    if (findGtkThemeDir(targetGtk) && gtkTheme !== targetGtk) {
                        this._iface.set_string('gtk-theme', targetGtk);
                        gtkTheme = targetGtk;
                    }
                }
                if (/^MacTahoe(-dark|-light)?$/i.test(iconTheme)) {
                    const targetIcon = preferDark
                        ? (isIconThemeInstalled('MacTahoe-dark') ? 'MacTahoe-dark' : 'MacTahoe')
                        : (isIconThemeInstalled('MacTahoe-light') ? 'MacTahoe-light' : 'MacTahoe');
                    if (isIconThemeInstalled(targetIcon) && iconTheme !== targetIcon) {
                        this._iface.set_string('icon-theme', targetIcon);
                        iconTheme = targetIcon;
                    }
                }
            }

            const managedGtk = /^Fluid-Glass-(Dark|Light)$/i.test(gtkTheme);
            const managedIcon = /^MacTahoe/i.test(iconTheme);
            if (managedGtk || managedIcon) {
                const updates = {
                    'gtk-application-prefer-dark-theme': preferDark ? '1' : '0',
                };
                if (gtkTheme)
                    updates['gtk-theme-name'] = gtkTheme;
                if (iconTheme)
                    updates['gtk-icon-theme-name'] = iconTheme;

                const cfgDir = GLib.get_user_config_dir();
                updateGtkIni(GLib.build_filenamev([cfgDir, 'gtk-3.0', 'settings.ini']), updates);
                updateGtkIni(GLib.build_filenamev([cfgDir, 'gtk-4.0', 'settings.ini']), updates);
                updateGtk2Rc(
                    GLib.build_filenamev([GLib.get_home_dir(), '.gtkrc-2.0']),
                    gtkTheme,
                    iconTheme
                );
            }
        } catch (e) {
            reportError('theme/gtkThemeSync.js _syncNow', e);
        } finally {
            this._syncing = false;
        }
    }

    disable() {
        if (this._debounceId) {
            GLib.Source.remove(this._debounceId);
            this._debounceId = 0;
        }
        if (this._iface) {
            for (const id of this._signals) {
                try {
                    this._iface.disconnect(id);
                } catch (_e) {
                    // Expected: the object may already be gone.
                }
            }
        }
        this._signals = [];
        this._iface = null;
    }
}
