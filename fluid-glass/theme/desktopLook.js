// Desktop look: switches the whole desktop between the Mac look that
// install.sh sets up (Fluid Glass GTK theme, MacTahoe icons and its GTK4 app
// styling) and the system's own look (Yaru on Ubuntu, Adwaita elsewhere), and
// back. Used by the Settings window, and by the extension itself when it is
// turned off and on again. Nothing is deleted: the Mac styling for GTK4 apps is
// moved aside to ~/.config/fluid-glass-backup/gtk4-mac and moved back.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {isIconThemeInstalled} from '../core/distroColors.js';
import {lookupOptionalSettings} from '../core/shellSettings.js';
import {findGtkThemeDir, syncGtk4CssVariant, updateGtkIni, updateGtk2Rc} from './gtkThemeSync.js';
import { reportError } from '../core/log.js';

const GTK4_ITEMS = ['gtk.css', 'gtk-dark.css', 'gtk-light.css', 'assets', 'windows-assets'];
const MAC_GTK = /^Fluid-Glass-(Dark|Light)$/i;
const MAC_ICONS = /^MacTahoe(-dark|-light)?$/i;

const gtk4Dir = () => GLib.build_filenamev([GLib.get_user_config_dir(), 'gtk-4.0']);
const macBackupDir = () => GLib.build_filenamev([GLib.get_user_config_dir(), 'fluid-glass-backup', 'gtk4-mac']);
// The user's own GTK4 styling, where install.sh keeps it too.
const gtk4OwnDir = () => GLib.build_filenamev([gtk4Dir(), '.fluid-glass-backup']);

function iface() {
    return new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
}

const isDark = settings => settings.get_string('color-scheme') === 'prefer-dark';

function exists(path) {
    return GLib.file_test(path, GLib.FileTest.EXISTS);
}

function removeTree(file) {
    try {
        const type = file.query_file_type(Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        if (type === Gio.FileType.UNKNOWN)
            return; // not there
        if (type === Gio.FileType.DIRECTORY) {
            const children = file.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
            let info;
            while ((info = children.next_file(null)))
                removeTree(file.get_child(info.get_name()));
            children.close(null);
        }
        file.delete(null);
    } catch (e) {
        reportError('theme/desktopLook.js removeTree', e);
    }
}

function copyTree(src, dst) {
    if (src.query_file_type(Gio.FileQueryInfoFlags.NONE, null) === Gio.FileType.DIRECTORY) {
        dst.make_directory_with_parents(null);
        const children = src.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        let info;
        while ((info = children.next_file(null)))
            copyTree(src.get_child(info.get_name()), dst.get_child(info.get_name()));
        children.close(null);
    } else {
        src.copy(dst, Gio.FileCopyFlags.OVERWRITE, null, null);
    }
}

// Moves the GTK4 styling items from one folder to another, replacing any
// older copy there.
function moveItems(fromDir, toDir) {
    GLib.mkdir_with_parents(toDir, 0o755);
    let moved = 0;
    for (const name of GTK4_ITEMS) {
        const from = Gio.File.new_for_path(GLib.build_filenamev([fromDir, name]));
        if (!from.query_exists(null))
            continue;
        const to = Gio.File.new_for_path(GLib.build_filenamev([toDir, name]));
        removeTree(to);
        from.move(to, Gio.FileCopyFlags.NOFOLLOW_SYMLINKS, null, null);
        moved++;
    }
    return moved;
}

// 'mac' while the Fluid Glass GTK theme is in use, otherwise 'system'.
export function getDesktopLook() {
    try {
        return MAC_GTK.test(iface().get_string('gtk-theme')) ? 'mac' : 'system';
    } catch (_e) {
        return 'system';
    }
}

// Whether install.sh has put the Mac look (the Fluid Glass GTK theme) here.
export function isMacLookInstalled() {
    return Boolean(findGtkThemeDir('Fluid-Glass-Dark') || findGtkThemeDir('Fluid-Glass-Light'));
}

function pickIcon(names) {
    return names.find(n => isIconThemeInstalled(n)) ?? null;
}

// The GTK and icon themes this computer came with. Where Fluid Glass was made
// the default for every user, that is GNOME's own look.
function systemThemes(settings, dark) {
    const replaced = MAC_GTK.test(settings.get_default_value('gtk-theme').unpack());
    const [gtkTheme, iconTheme] = ['gtk-theme', 'icon-theme'].map(key => (replaced
        ? settings.settings_schema.get_key(key).get_default_value()
        : settings.get_default_value(key)).unpack());
    const darkTheme = `${gtkTheme}-dark`;
    // Yaru has a dark twin; Adwaita follows the dark style by itself.
    return [dark && gtkTheme.startsWith('Yaru') && findGtkThemeDir(darkTheme) ? darkTheme : gtkTheme, iconTheme];
}

// The Mac look's GTK and icon themes; null when install.sh has not put them here.
function macThemes(dark) {
    const themeDir = findGtkThemeDir(dark ? 'Fluid-Glass-Dark' : 'Fluid-Glass-Light') ??
        findGtkThemeDir(dark ? 'Fluid-Glass-Light' : 'Fluid-Glass-Dark');
    if (!themeDir)
        return null;
    return {
        themeDir,
        gtkTheme: GLib.path_get_basename(themeDir),
        iconTheme: pickIcon(dark ? ['MacTahoe-dark', 'MacTahoe'] : ['MacTahoe-light', 'MacTahoe']),
    };
}

function readText(path) {
    return exists(path) ? new TextDecoder().decode(GLib.file_get_contents(path)[1]) : null;
}

// Whether GTK4 apps wear the Mac styling, and not the user's own.
function isGtk4Mac() {
    const css = readText(GLib.build_filenamev([gtk4Dir(), 'gtk.css']));
    return css !== null && ['Fluid-Glass-Dark', 'Fluid-Glass-Light'].some(theme => {
        const dir = findGtkThemeDir(theme);
        return dir && css === readText(GLib.build_filenamev([dir, 'gtk-4.0', 'gtk.css']));
    });
}

// GTK4 apps: the Mac styling, with the user's own kept for later.
function putGtk4On({themeDir, gtkTheme}) {
    if (isGtk4Mac())
        return;
    moveItems(gtk4Dir(), gtk4OwnDir());
    // The styling moved aside earlier, or a fresh copy.
    if (moveItems(macBackupDir(), gtk4Dir()) === 0) {
        for (const name of GTK4_ITEMS) {
            const from = Gio.File.new_for_path(GLib.build_filenamev([themeDir, 'gtk-4.0', name]));
            if (from.query_exists(null))
                copyTree(from, Gio.File.new_for_path(GLib.build_filenamev([gtk4Dir(), name])));
        }
    }
    syncGtk4CssVariant(gtkTheme);
}

// GTK4 apps: the user's own styling again. False when they wore it already.
function takeGtk4Off() {
    if (!isGtk4Mac())
        return false;
    moveItems(gtk4Dir(), macBackupDir());
    moveItems(gtk4OwnDir(), gtk4Dir());
    // Its folder tells install.sh that the Mac styling is on.
    removeTree(Gio.File.new_for_path(gtk4OwnDir()));
    return true;
}

// Older GTK2/GTK3 and Flatpak apps read the themes from these files.
function updateThemeFiles(settings) {
    const gtkTheme = settings.get_string('gtk-theme');
    const iconTheme = settings.get_string('icon-theme');
    const updates = {
        'gtk-theme-name': gtkTheme,
        'gtk-icon-theme-name': iconTheme,
        'gtk-application-prefer-dark-theme': isDark(settings) ? '1' : '0',
    };
    for (const sub of ['gtk-3.0', 'gtk-4.0']) {
        const ini = GLib.build_filenamev([GLib.get_user_config_dir(), sub, 'settings.ini']);
        if (exists(ini))
            updateGtkIni(ini, updates);
    }
    const rc = GLib.build_filenamev([GLib.get_home_dir(), '.gtkrc-2.0']);
    if (exists(rc))
        updateGtk2Rc(rc, gtkTheme, iconTheme);
    Gio.Settings.sync();
}

// Switches to 'mac' or 'system'. Throws an Error with a readable message if
// it cannot (for example the Mac look was never installed).
export function setDesktopLook(look) {
    const settings = iface();
    const dark = isDark(settings);
    let gtkTheme, iconTheme;

    if (look === 'mac') {
        const mac = macThemes(dark);
        if (!mac)
            throw new Error('The Mac look is not installed. Run ./install.sh from the Fluid Glass folder first.');
        ({gtkTheme, iconTheme} = mac);
        putGtk4On(mac);
    } else {
        [gtkTheme, iconTheme] = systemThemes(settings, dark);
        takeGtk4Off();
    }

    settings.set_string('gtk-theme', gtkTheme);
    if (iconTheme)
        settings.set_string('icon-theme', iconTheme);
    updateThemeFiles(settings);
    return look;
}

// The theme settings Fluid Glass changes, and how to tell that it did. What
// they were before is kept in its `<name>-before` settings (install.sh writes
// them too).
function themeSettings(settings) {
    return [
        {name: 'gtk-theme', store: settings, key: 'gtk-theme', mac: MAC_GTK},
        {name: 'icon-theme', store: settings, key: 'icon-theme', mac: MAC_ICONS},
        {name: 'shell-theme', store: lookupOptionalSettings('org.gnome.shell.extensions.user-theme'), key: 'name', mac: MAC_GTK},
    ].filter(({store}) => store);
}

// Fluid Glass was turned off: takes off every part of the Mac look that is on,
// and remembers which, for bringLookBack().
export function putLookAway(master) {
    if (!isMacLookInstalled())
        return;
    const settings = iface();
    const [gtkTheme, iconTheme] = systemThemes(settings, isDark(settings));
    const own = {'gtk-theme': gtkTheme, 'icon-theme': iconTheme, 'shell-theme': ''};
    const away = [];
    for (const {name, store, key, mac} of themeSettings(settings)) {
        if (!mac.test(store.get_string(key)))
            continue;
        // Not reset(): the system-wide default may be Fluid Glass as well.
        store.set_string(key, master.get_string(`${name}-before`) || own[name]);
        away.push(name);
    }
    if (takeGtk4Off())
        away.push('gtk4');
    if (!away.length)
        return;
    master.set_strv('look-put-away', away);
    updateThemeFiles(settings);
}

// Fluid Glass was turned on again: puts back on what putLookAway() took off.
export function bringLookBack(master) {
    const away = master.get_strv('look-put-away');
    if (!away.length)
        return;
    master.reset('look-put-away');
    const settings = iface();
    const mac = macThemes(isDark(settings));
    if (!mac)
        return;
    const themes = {'gtk-theme': mac.gtkTheme, 'icon-theme': mac.iconTheme, 'shell-theme': mac.gtkTheme};
    for (const {name, store, key, mac: isMac} of themeSettings(settings)) {
        const current = store.get_string(key);
        if (!away.includes(name) || !themes[name] || isMac.test(current))
            continue;
        master.set_string(`${name}-before`, current);
        store.set_string(key, themes[name]);
    }
    if (away.includes('gtk4'))
        putGtk4On(mac);
    updateThemeFiles(settings);
}
