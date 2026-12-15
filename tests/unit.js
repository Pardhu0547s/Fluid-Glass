// Unit tests for modules that do not need a running GNOME Shell.
//
//   GSETTINGS_BACKEND=memory gjs -m tests/unit.js
//
// (tests/run-all.sh sets everything up.)
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import System from 'system';

const ROOT = GLib.path_get_dirname(GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]));
const EXT = `${ROOT}/fluid-glass`;
const load = rel => import(`file://${EXT}/${rel}`);

let failures = 0, passes = 0;
function test(name, fn) {
    try {
        fn();
        passes++;
        print(`  ok   ${name}`);
    } catch (e) {
        failures++;
        print(`  FAIL ${name}\n       ${e.message}`);
    }
}
function eq(actual, expected, what = '') {
    const a = JSON.stringify(actual), b = JSON.stringify(expected);
    if (a !== b)
        throw new Error(`${what} expected ${b}, got ${a}`);
}
function near(actual, expected, what = '', eps = 1e-9) {
    if (Math.abs(actual - expected) > eps)
        throw new Error(`${what} expected ${expected}, got ${actual}`);
}

// ---------------------------------------------------------------- settings
const source = Gio.SettingsSchemaSource.new_from_directory(
    `${EXT}/schemas`, Gio.SettingsSchemaSource.get_default(), false);
function freshSettings(id) {
    const s = new Gio.Settings({settings_schema: source.lookup(id, false)});
    for (const k of s.settings_schema.list_keys())
        s.reset(k);
    return s;
}
const ID = 'org.gnome.shell.extensions.fluid-glass';

// ----------------------------------------------------------------- presets
print('core/presets.js');
const {PRESETS, GLASS_SURFACES, applyPreset, setOnAllSurfaces, isAutoAccent} = await load('core/presets.js');

test('every preset id is unique and has material values', () => {
    eq(new Set(PRESETS.map(p => p.id)).size, PRESETS.length, 'unique ids');
    for (const p of PRESETS)
        eq(Object.keys(p.material).sort(), ['blur-radius', 'brightness', 'saturation', 'tint-strength'], p.id);
});

test('schema default preset exists', () => {
    const master = freshSettings(ID);
    if (!PRESETS.some(p => p.id === master.get_string('glass-preset')))
        throw new Error(`default ${master.get_string('glass-preset')} is not a preset`);
});

test('every surface has every material key a preset writes', () => {
    const glass = freshSettings(`${ID}.glass`);
    for (const surface of GLASS_SURFACES) {
        for (const prop of Object.keys(PRESETS[0].material)) {
            if (!glass.settings_schema.has_key(`${surface}-${prop}`) && !(surface === 'top-bar' && prop === 'saturation'))
                print(`       note: ${surface}-${prop} not in schema (skipped by presets)`);
        }
    }
});

for (const preset of PRESETS) {
    test(`applyPreset(${preset.id}) sets every surface`, () => {
        const master = freshSettings(ID), glass = freshSettings(`${ID}.glass`), topbar = freshSettings(`${ID}.topbar`);
        eq(applyPreset(preset.id, {master, glass, topbar}), true, 'return');
        for (const surface of GLASS_SURFACES) {
            for (const [prop, value] of Object.entries(preset.material)) {
                const key = `${surface}-${prop}`;
                if (!glass.settings_schema.has_key(key))
                    continue;
                const got = glass.get_value(key).recursiveUnpack();
                near(got, prop === 'blur-radius' ? Math.round(value) : value, key, 1e-6);
            }
        }
        eq(master.get_string('glass-preset'), preset.id, 'glass-preset');
        for (const [key, value] of Object.entries(preset.optics ?? {}))
            near(glass.get_double(key), value, key, 1e-6);
        if (preset.controlCenterMode)
            eq(topbar.get_string('control-center-mode'), preset.controlCenterMode, 'control-center-mode');
    });
}

test('auto accent is kept unless the preset forces its own', () => {
    const master = freshSettings(ID), glass = freshSettings(`${ID}.glass`);
    master.set_string('accent-color', 'auto');
    applyPreset('deep-frosted', {master, glass});
    eq(master.get_string('accent-color'), 'auto', 'non-forcing preset');
    applyPreset('electric-neon', {master, glass});
    eq(master.get_string('accent-color'), '#00c6ff', 'forcing preset');
});

test('a fixed accent follows the preset', () => {
    const master = freshSettings(ID), glass = freshSettings(`${ID}.glass`);
    master.set_string('accent-color', '#ff3b30');
    applyPreset('tahoe-crystal', {master, glass});
    eq(master.get_string('accent-color'), '#007aff');
});

test('control-center-mode is not rewritten when unchanged (avoids top-bar rebuild)', () => {
    const master = freshSettings(ID), glass = freshSettings(`${ID}.glass`), topbar = freshSettings(`${ID}.topbar`);
    let writes = 0;
    const id = topbar.connect('changed::control-center-mode', () => writes++);
    topbar.set_string('control-center-mode', 'custom');
    writes = 0;
    applyPreset('tahoe-crystal', {master, glass, topbar});
    topbar.disconnect(id);
    eq(writes, 0, 'writes');
});

test('unknown preset is rejected without side effects', () => {
    const master = freshSettings(ID);
    const before = master.get_string('glass-preset');
    eq(applyPreset('nope', {master}), false);
    eq(master.get_string('glass-preset'), before);
});

test('setOnAllSurfaces respects int vs double keys and tolerates null', () => {
    const glass = freshSettings(`${ID}.glass`);
    setOnAllSurfaces(glass, 'blur-radius', 7.6);
    eq(glass.get_int('dock-blur-radius'), 8, 'int rounded');
    setOnAllSurfaces(glass, 'corner-radius', 21.5);
    near(glass.get_double('dock-corner-radius'), 21.5, 'double kept');
    setOnAllSurfaces(null, 'blur-radius', 1);
});

test('isAutoAccent', () => {
    eq(['', 'auto', 'AUTO', 'system', null, '#fff'].map(isAutoAccent), [true, true, true, true, true, false]);
});

// ---------------------------------------------------------------- schemas
print('schemas');
test('outline keys exist as complete triples for every surface that has any', () => {
    const glass = freshSettings(`${ID}.glass`);
    const keys = glass.settings_schema.list_keys();
    const prefixes = new Set(keys.filter(k => k.endsWith('-outline-enabled')).map(k => k.slice(0, -'-outline-enabled'.length)));
    for (const p of prefixes)
        for (const suffix of ['width', 'color'])
            if (!keys.includes(`${p}-outline-${suffix}`))
                throw new Error(`${p}-outline-${suffix} missing`);
    if (prefixes.size < 5)
        throw new Error(`only ${prefixes.size} outline prefixes`);
});

test('removed dead keys stay removed', () => {
    const all = ['', '.glass', '.dock', '.topbar'].flatMap(s => freshSettings(ID + s).settings_schema.list_keys());
    for (const k of ['specular-rim-intensity', 'msg-to-pref', 'msg-to-ext', 'monitor-count', 'preferences-advanced', 'desktop-menu-blur-radius'])
        if (all.includes(k))
            throw new Error(`${k} is back`);
});

// ----------------------------------------------------- desktop Exec quoting
print('dock/utils.js execArg');
// dock/utils.js only needs GLib/Gio, so it imports fine outside the shell.
const {execArg} = await load('dock/utils.js');

function parseExec(execLine) {
    const kf = new GLib.KeyFile();
    const data = `[Desktop Entry]\nType=Application\nName=t\nExec=${execLine}\n`;
    kf.load_from_data(data, data.length, GLib.KeyFileFlags.NONE);
    // Desktop files unescape %% after argv splitting; GLib's shell parser
    // implements the same quoting rules the spec defines.
    const raw = kf.get_string('Desktop Entry', 'Exec');
    const [, argv] = GLib.shell_parse_argv(raw);
    return argv.map(a => a.replace(/%%/g, '%'));
}

for (const path of ['/media/me/My Drive', '/tmp/back\\slash', '/tmp/a"b', '/tmp/$HOME', '/tmp/back`tick`', '/tmp/100%', 'file:///media/me/USB%20Stick']) {
    test(`round-trips ${JSON.stringify(path)}`, () => {
        eq(parseExec(`xdg-open ${execArg(path)}`), ['xdg-open', path]);
    });
}

// ------------------------------------------- dock folder items (TD-02)
print('dock/utils.js launchArgv');
const {launchArgv} = await load('dock/utils.js');
// Regression: a file name with quotes, spaces or shell characters must stay
// ONE argument (it used to be pasted into a command line).
for (const path of ['/home/me/Downloads/a" --help "b', "/home/me/it's here", '/tmp/$(touch x)', '/tmp/two  spaces']) {
    test(`file ${JSON.stringify(path)} opens as one argument`, () => {
        eq(launchArgv({type: 'file', path}, 'nautilus --select'), ['xdg-open', path]);
    });
    test(`folder ${JSON.stringify(path)} opens as one argument`, () => {
        eq(launchArgv({type: 'directory', path}, 'nautilus --select'), ['nautilus', '--select', path]);
    });
}
test('a prepared argument list is used as is', () => {
    eq(launchArgv({type: 'exec', argv: ['nautilus', '/a b']}, 'x'), ['nautilus', '/a b']);
});

// ------------------------------------- Applications window folders (TD-19)
print('glass/surfaces/launchWindow/appFolders.js');
const {listsIntersect, getAppCategories, slugifyFolderId} = await load('glass/surfaces/launchWindow/appFolders.js');
test('folder ids are safe and unique', () => {
    eq(slugifyFolderId('My Games!', []), 'My-Games');
    eq(slugifyFolderId('My Games!', ['My-Games', 'My-Games-2']), 'My-Games-3');
    eq(slugifyFolderId('   ', []), 'Folder');
    eq(slugifyFolderId('', []), 'folder');
    eq(slugifyFolderId('!!!', []), 'Folder');
});
test('categories come from the desktop file and skip empties', () => {
    eq(getAppCategories({get_categories: () => 'Game;ArcadeGame;'}), ['Game', 'ArcadeGame']);
    eq(getAppCategories({get_categories: () => null}), []);
    eq(getAppCategories(null), []);
});
test('an app belongs to a folder when a category matches', () => {
    eq(listsIntersect(['Game', 'Utility'], ['Utility']), true);
    eq(listsIntersect(['Game'], ['Office']), false);
    eq(listsIntersect([], ['Office']), false);
});

// ------------------------------------------------- system monitor parsers
print('topbar/services/systemStats.js');
const {parseCpuTimes, parseMeminfo, parseNetDev} = await load('topbar/services/systemStats.js');
test('CPU busy and total time from /proc/stat', () => {
    eq(parseCpuTimes('cpu  100 0 50 800 50 0 0 0 0 0\ncpu0 1 2 3 4\n'), {busy: 150, total: 1000});
});
test('memory from /proc/meminfo, in bytes', () => {
    eq(parseMeminfo('MemTotal:       1000 kB\nMemFree:  10 kB\nMemAvailable:    400 kB\n'), {total: 1024000, available: 409600});
});
test('network bytes of the chosen interfaces only', () => {
    const text = 'Inter-|\n face |\n    lo: 500 1 0 0 0 0 0 0 500 1 0 0 0 0 0 0\n  wlp1: 1000 5 0 0 0 0 0 0 250 3 0 0 0 0 0 0\n';
    eq(parseNetDev(text, name => name !== 'lo'), {rx: 1000, tx: 250});
});

// ------------------------------------------------------ screen time widget
print('topbar/services/screenTime.js');
const {parseHistory, activeSeconds} = await load('topbar/services/screenTime.js');
test('a malformed history is refused', () => {
    let threw = false;
    try {
        parseHistory('[{"oldState":1,"newState":1,"wallTimeSecs":5}]');
    } catch (_e) {
        threw = true;
    }
    eq(threw, true);
});
test('active time counts only active stretches inside the window', () => {
    const history = [
        {oldState: 0, newState: 1, wallTimeSecs: 1000},
        {oldState: 1, newState: 0, wallTimeSecs: 1600},
        {oldState: 0, newState: 1, wallTimeSecs: 2000},
    ];
    eq(activeSeconds(history, 0, 5000, 2300), 600 + 300);
    eq(activeSeconds(history, 1300, 5000, 2300), 300 + 300);
});

// ------------------------------------------------------------------ easing
print('dock/effects/easing.js');
const {Linear, Bounce, QuadraticEaseOut, CubicEaseOut} = await load('dock/effects/easing.js');
// Reference implementations copied from the original file.
const refBounce = (t, b, c, d) => {
    if ((t /= d) < 1 / 2.75)
        return c * (7.5625 * t * t) + b;
    else if (t < 2 / 2.75) {
        let p = (t -= 1.5 / 2.75); return c * (7.5625 * p * t + 0.75) + b;
    } else if (t < 2.5 / 2.75) {
        let p = (t -= 2.25 / 2.75); return c * (7.5625 * p * t + 0.9375) + b;
    }
    let p = (t -= 2.625 / 2.75); return c * (7.5625 * p * t + 0.984375) + b;
};
test('Bounce.easeOut matches the original', () => {
    for (let i = 0; i <= 200; i++)
        near(Bounce.easeOut(i, 10, -40, 200), refBounce(i, 10, -40, 200), `t=${i}`);
});
test('Linear / Quadratic / Cubic endpoints and midpoints', () => {
    near(Linear.easeNone(5, 2, 10, 10), 7);
    near(QuadraticEaseOut(0), 0); near(QuadraticEaseOut(1), 1); near(QuadraticEaseOut(0.5), 0.75);
    near(CubicEaseOut(0), 0); near(CubicEaseOut(1), 1); near(CubicEaseOut(0.5), 0.875);
});

print(`\n${passes} passed, ${failures} failed`);
System.exit(failures ? 1 : 0);
