import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

// Generated launchers and styles go in the user's private runtime folder
// (/run/user/<id>, cleared at logout), never in the shared /tmp, where
// another user could put a launcher of the same name first.
export const tempPath = (path) => {
    const dir = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'fluid-glass']);
    GLib.mkdir_with_parents(dir, 0o700);
    return GLib.build_filenamev([dir, path]);
};

export const replaceFile = (file, content) =>
    file.replace_contents(content, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);

export const getDistanceSqr = (pos1, pos2) => {
    let a = pos1[0] - pos2[0];
    let b = pos1[1] - pos2[1];
    return a * a + b * b;
};

export const isOverlapRect = (r1, r2) => {
    let [r1x, r1y, r1w, r1h] = r1;
    let [r2x, r2y, r2w, r2h] = r2;
    if (
        r1x + r1w >= r2x &&
    r1x <= r2x + r2w &&
    r1y + r1h >= r2y &&
    r1y <= r2y + r2h
    ) {
        return true;
    }
    return false;
};

export const isInRect = (r, p, pad) => {
    let [x1, y1, w, h] = r;
    let x2 = x1 + w;
    let y2 = y1 + h;
    let [px, py] = p;
    return px + pad >= x1 && px - pad < x2 && py + pad >= y1 && py - pad < y2;
};

// The command that opens a dock folder-list item, as an argument list: a
// file name is always ONE argument, whatever quotes or spaces it holds (a
// command line built from it could gain extra arguments).
//   item: {type, path, argv?}   explorer: e.g. 'nautilus --select'
export const launchArgv = function (item, explorer) {
    if (Array.isArray(item.argv)) return [...item.argv];
    const [, explorerArgv] = GLib.shell_parse_argv(explorer || 'nautilus --select');
    if ((item.type || '').includes('directory')) return [...explorerArgv, item.path];
    return ['xdg-open', item.path];
};

export const spawnArgv = function (argv) {
    return new Promise((resolve, reject) => {
        try {
            GLib.spawn_async(null, argv, null, GLib.SpawnFlags.SEARCH_PATH, null);
            resolve();
        } catch (err) {
            reject(err);
        }
    });
};

export const loadFile = function (fn) {
    return new Promise((resolve, reject) => {
        if (typeof fn == 'string') {
            fn = Gio.File.new_for_path(fn);
        }
        if (fn.query_exists(null)) {
            fn.load_contents_async(null, (f, res) => {
                let [ok, contents] = f.load_contents_finish(res);
                if (!ok) {
                    reject('unable to load file');
                }
                const decoder = new TextDecoder();
                let contentsString = decoder.decode(contents);
                resolve(contentsString);
            });
        } else {
            reject('file not found');
        }
    });
};

export function execArg(value) {
    const quoted = String(value)
        .replace(/[\\"`$]/g, (c) => `\\${c}`)
        .replace(/%/g, '%%');
    return `"${quoted.replace(/\\/g, '\\\\')}"`;
}
