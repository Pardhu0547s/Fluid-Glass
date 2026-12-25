// Desktop look: switches the whole desktop between the Mac look that
// install.sh sets up (Fluid Glass GTK theme, MacTahoe icons and its GTK4 app
// styling) and the system's own look (Yaru on Ubuntu, Adwaita elsewhere), and
// back. Used by the Settings window. Nothing is deleted: the Mac styling for GTK4
// apps is moved aside to ~/.config/fluid-glass-backup/gtk4-mac and moved back.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {isIconThemeInstalled} from '../core/distroColors.js';
import {findGtkThemeDir, updateGtkIni, updateGtk2Rc} from './gtkThemeSync.js';
import { reportError } from '../core/log.js';

const GTK4_ITEMS = ['gtk.css', 'gtk-dark.css', 'gtk-light.css', 'assets', 'windows-assets'];
const MAC_GTK = /^Fluid-Glass-(Dark|Light)$/i;

const gtk4Dir = () => GLib.build_filenamev([GLib.get_user_config_dir(), 'gtk-4.0']);
const macBackupDir = () => GLib.build_filenamev([GLib.get_user_config_dir(), 'fluid-glass-backup', 'gtk4-mac']);

function iface() {
    return new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
}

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

// Switches to 'mac' or 'system'. Throws an Error with a readable message if
// it cannot (for example the Mac look was never installed).
export function setDesktopLook(look) {
    const settings = iface();
    const dark = settings.get_string('color-scheme') === 'prefer-dark';
    let gtkTheme, iconTheme;

    if (look === 'mac') {
        gtkTheme = dark ? 'Fluid-Glass-Dark' : 'Fluid-Glass-Light';
        const themeDir = findGtkThemeDir(gtkTheme) ?? findGtkThemeDir(dark ? 'Fluid-Glass-Light' : 'Fluid-Glass-Dark');
        if (!themeDir)
            throw new Error('The Mac look is not installed. Run ./install.sh from the Fluid Glass folder first.');
        gtkTheme = GLib.path_get_basename(themeDir);
        iconTheme = pickIcon(dark ? ['MacTahoe-dark', 'MacTahoe'] : ['MacTahoe-light', 'MacTahoe']);

        // GTK4 apps: the styling moved aside earlier, or a fresh copy.
        if (moveItems(macBackupDir(), gtk4Dir()) === 0) {
            const src = GLib.build_filenamev([themeDir, 'gtk-4.0']);
            for (const name of GTK4_ITEMS) {
                const from = Gio.File.new_for_path(GLib.build_filenamev([src, name]));
                if (from.query_exists(null)) {
                    const to = Gio.File.new_for_path(GLib.build_filenamev([gtk4Dir(), name]));
                    removeTree(to);
                    copyTree(from, to);
                }
            }
        }
    } else {
        [gtkTheme, iconTheme] = systemThemes(settings, dark);
        // GTK4 apps: take the Mac styling out of ~/.config/gtk-4.0.
        if (exists(gtk4Dir()))
            moveItems(gtk4Dir(), macBackupDir());
    }

    settings.set_string('gtk-theme', gtkTheme);
    if (iconTheme)
        settings.set_string('icon-theme', iconTheme);

    // Older GTK2/GTK3 and Flatpak apps read these files.
    const cfg = GLib.get_user_config_dir();
    const updates = {'gtk-theme-name': gtkTheme, 'gtk-application-prefer-dark-theme': dark ? '1' : '0'};
    if (iconTheme)
        updates['gtk-icon-theme-name'] = iconTheme;
    for (const sub of ['gtk-3.0', 'gtk-4.0']) {
        const ini = GLib.build_filenamev([cfg, sub, 'settings.ini']);
        if (exists(ini))
            updateGtkIni(ini, updates);
    }
    const rc = GLib.build_filenamev([GLib.get_home_dir(), '.gtkrc-2.0']);
    if (exists(rc))
        updateGtk2Rc(rc, gtkTheme, iconTheme);
    Gio.Settings.sync();
    return look;
}
