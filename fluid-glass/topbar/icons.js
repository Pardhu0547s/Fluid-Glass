// Bundled Control Center icons (topbar/icons/*.svg).
//
// Returns a Gio.FileIcon for a bundled SVG, or the fallback themed icon name
// when the file is missing, so callers can pass the result straight to
// St.Icon's `gicon` / `icon_name` via setIconValue().
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const ICON_DIR = GLib.build_filenamev([
    GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]), 'icons',
]);
const cache = new Map();

export function bundledIcon(filename, fallbackName = '') {
    const key = `${filename}|${fallbackName}`;
    if (!cache.has(key)) {
        const file = Gio.File.new_for_path(GLib.build_filenamev([ICON_DIR, filename]));
        cache.set(key, file.query_exists(null) ? new Gio.FileIcon({file}) : fallbackName);
    }
    return cache.get(key);
}
