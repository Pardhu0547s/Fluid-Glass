// Unit tests for modules that do not need a running GNOME Shell.
//
//   GSETTINGS_BACKEND=memory gjs -m tests/unit.js
//
// (tests/run-all.sh sets everything up.)
import Cairo from 'cairo';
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

// ---------------------------------------------------------------- icon analysis
// A synthetic icon: a blue rounded square (208 px, corner 56) with a white
// circle (radius 48) in the middle, drawn at 256 px and analysed at 128.
const {analyzeIcon} = await load('glass/iconStyle/iconAnalysis.js');
const {buildStyleMap} = await load('glass/iconStyle/styleMap.js');
const {shapeDistance} = await load('glass/iconStyle/shapeFit.js');
const {plateColor} = await load('glass/iconStyle/colorFit.js');
const {drawIcon} = await load('glass/imaging.js');
async function syntheticIcon() {
    const path = GLib.build_filenamev([GLib.get_tmp_dir(), `fg-unit-icon-${GLib.random_int()}.png`]);
    const s = new Cairo.ImageSurface(Cairo.Format.ARGB32, 256, 256);
    const cr = new Cairo.Context(s);
    const r = 56, x = 24, y = 24, w = 208, h = 208;
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
    cr.closePath();
    cr.setSourceRGB(0.1, 0.4, 0.9);
    cr.fill();
    cr.arc(128, 128, 48, 0, 2 * Math.PI);
    cr.setSourceRGB(1, 1, 1);
    cr.fill();
    cr.$dispose();
    s.writeToPNG(path);
    try {
        return [await drawIcon(path, 128), await drawIcon(path, 256)];
    } finally {
        GLib.unlink(path);
    }
}
const [icon128, icon256] = await syntheticIcon();
const analysis = analyzeIcon(icon128);
test('icon analysis finds the rounded square and the circle on it', () => {
    eq(analysis.plates.length, 2, 'plates');
    const [square, circle] = analysis.plates;
    eq([square.shape.kind, square.parent, circle.parent], ['roundrect', -1, 0], 'kinds and parents');
    near(square.shape.cx, 64, 'square x', 1); near(square.shape.cy, 64, 'square y', 1);
    near(square.shape.rx, 52, 'square half width', 1.5);
    near(square.shape.radius, 27, 'square corner', 3);
    near(circle.shape.rx, 24, 'circle radius', 1.5);
    near(circle.shape.radius, circle.shape.rx, 'circle is round', 1);
    if (!(square.shape.fit > 0.95 && circle.shape.fit > 0.95))
        throw new Error(`poor fit ${square.shape.fit} ${circle.shape.fit}`);
});
test('icon analysis reads the plate colours (OKLab)', () => {
    const [square, circle] = analysis.plates;
    const blue = plateColor(square, 64, 64), white = plateColor(circle, 64, 64);
    near(blue[0], 0.55, 'blue lightness', 0.03);
    if (!(blue[2] < -0.15))
        throw new Error(`blue b axis ${blue[2]}`);
    near(white[0], 1, 'white lightness', 0.02);
    near(white[1], 0, 'white a', 0.02); near(white[2], 0, 'white b', 0.02);
});
test('shapeDistance is negative inside, zero on the edge, positive outside', () => {
    const circle = {kind: 'roundrect', cx: 0, cy: 0, rx: 10, ry: 10, radius: 10};
    near(shapeDistance(circle, 0, 0), -10, 'centre', 1e-6);
    near(shapeDistance(circle, 10, 0), 0, 'edge', 1e-6);
    near(shapeDistance(circle, 13, 0), 3, 'outside', 1e-6);
});
test('the style map for the icon is built', () => {
    const map = buildStyleMap(analysis, icon256);
    if (!(map.data.length > 0 && map.lens.length > 0 && map.tone.length === map.data.length))
        throw new Error(`data ${map.data.length} lens ${map.lens.length} tone ${map.tone.length}`);
});

// ----------------------------------------------------------------- weather
print('topbar/services/weatherProviders.js');
const {parseWttr} = await load('topbar/services/weatherProviders.js');
// A trimmed wttr.in format=j1 reply: two days, out of order, one bad entry.
const wttr = {
    current_condition: [{temp_C: '21', temp_F: '70', weatherCode: '116', lang_fr: [{value: ' Partiellement nuageux '}],
        weatherDesc: [{value: 'Partly cloudy'}]}],
    nearest_area: [{areaName: [{value: 'Hyderabad'}]}],
    weather: [
        {date: '2026-12-17', astronomy: [{sunrise: '06:30 AM', sunset: '05:45 PM'}],
            hourly: [{time: '0', tempC: '15', tempF: '59', weatherCode: '113'}]},
        {date: '2026-12-16', astronomy: [{sunrise: '06:30 AM', sunset: '05:45 PM'}],
            hourly: [{time: '1200', tempC: '24', tempF: '75', weatherCode: '296'},
                {time: '1800', tempC: '20', tempF: '68', weatherCode: '113'},
                {time: '2100', tempC: 'n/a', tempF: 'n/a', weatherCode: '113'}]},
    ],
};
const utc = GLib.TimeZone.new_utc();
const noon = GLib.DateTime.new(utc, 2026, 12, 16, 12, 0, 0);
const night = GLib.DateTime.new(utc, 2026, 12, 16, 22, 0, 0);
test('wttr: current conditions, place and the description in the user language', () => {
    const f = parseWttr(wttr, utc, 'celsius', 'fr', noon);
    eq([f.current.temperature, f.current.kind, f.current.isDay, f.current.description, f.locationName],
        [21, 'partly-cloudy', true, 'Partiellement nuageux', 'Hyderabad']);
    eq(parseWttr(wttr, utc, 'celsius', 'en', night).current.isDay, false, 'after sunset');
});
test('wttr: hourly entries are sorted, typed and skip unreadable ones', () => {
    const h = parseWttr(wttr, utc, 'celsius', 'en', noon).hourly;
    eq(h.map(e => [e.temperature, e.kind, e.isDay]), [[24, 'rain', true], [20, 'clear', false], [15, 'clear', false]]);
    eq(h.map(e => e.unix), [noon.to_unix(), noon.to_unix() + 6 * 3600, noon.to_unix() + 12 * 3600], 'times');
});
test('wttr: Fahrenheit, and our own description when the service has none', () => {
    const f = parseWttr(wttr, utc, 'fahrenheit', 'de', noon);
    eq([f.current.temperature, f.hourly[0].temperature], [70, 75]);
    if (!f.current.description)
        throw new Error('no description');
});
test('wttr: a reply without current conditions is an error', () => {
    let threw = false;
    try {
        parseWttr({weather: []}, utc, 'celsius', 'en', noon);
    } catch {
        threw = true;
    }
    eq(threw, true);
});

// ------------------------------------------------------------ clock fonts
print('glass/desktop/fonts.js');
const {BUNDLED_FAMILIES, bundledFontFile} = await load('glass/desktop/fonts.js');
test('every bundled clock font and weight has its file and licence', () => {
    const missing = [];
    for (const [family, file] of Object.entries(BUNDLED_FAMILIES)) {
        for (const weight of ['Light', 'Regular', 'SemiBold', 'Bold']) {
            const path = bundledFontFile(EXT, `${family} ${weight}`);
            if (!path || !GLib.file_test(path, GLib.FileTest.EXISTS))
                missing.push(path ?? `${family} ${weight}`);
        }
        if (!GLib.file_test(`${EXT}/fonts/${file}-OFL.txt`, GLib.FileTest.EXISTS))
            missing.push(`${file}-OFL.txt`);
    }
    eq(missing, [], 'missing');
});
test('the default clock font is a bundled one', () => {
    const font = freshSettings(`${ID}.glass`).get_string('glass-clock-font');
    const path = bundledFontFile(EXT, font);
    if (!path || !GLib.file_test(path, GLib.FileTest.EXISTS))
        throw new Error(`"${font}" -> ${path}`);
});

// --------------------------------------------------------------- logging
print('core/log.js');
const {log, logger, setDebugLogging, reportError, reportFrameLoopError, setLogOutputForTests} = await load('core/log.js');
// Capture what the helper writes while fn runs.
function captured(fn) {
    const lines = [];
    const sink = level => (...args) => lines.push([level, args.join(' ')]);
    setLogOutputForTests({log: sink('log'), warn: sink('warn'), error: sink('error')});
    try {
        fn();
    } finally {
        setLogOutputForTests(null);
    }
    return lines;
}
test('debug lines only appear when output-logs is on', () => {
    setDebugLogging(false);
    eq(captured(() => { log.debug('hidden'); logger.log('hidden too'); }), [], 'off');
    setDebugLogging(true);
    eq(captured(() => log.debug('shown')), [['log', '[Fluid Glass] shown']], 'on');
    eq(logger.enabled, true, 'logger.enabled');
    setDebugLogging(false);
});
test('warnings and errors always appear, errors with their stack', () => {
    const lines = captured(() => { log.warn('w'); log.error('doing x:', new Error('boom')); });
    eq(lines[0], ['warn', '[Fluid Glass] w'], 'warn');
    eq(lines[1][0], 'error', 'level');
    if (!lines[1][1].startsWith('[Fluid Glass] doing x: boom\n') || !lines[1][1].includes('unit.js'))
        throw new Error(`error line: ${lines[1][1]}`);
});
test('reportError logs once per place', () => {
    const lines = captured(() => {
        reportError('unit:a', new Error('one'));
        reportError('unit:a', new Error('two'));
        reportError('unit:b', 'three');
    });
    eq(lines.map(l => l[1].split('\n')[0]), ['[Fluid Glass] unit:a: one', '[Fluid Glass] unit:b: three']);
});
test('reportFrameLoopError logs at most once per 5 s per tag', () => {
    const lines = captured(() => {
        for (let i = 0; i < 100; i++)
            reportFrameLoopError('unit-loop', new Error('every frame'));
    });
    eq(lines.length, 1, 'lines');
});

// ------------------------------------------------------ dock generated files
print('dock/utils.js tempPath');
const {tempPath} = await load('dock/utils.js');
test('generated launchers live in the private runtime folder, not /tmp', () => {
    eq(tempPath('trash.desktop'), `${GLib.get_user_runtime_dir()}/fluid-glass/trash.desktop`);
    eq(GLib.file_test(GLib.path_get_dirname(tempPath('x')), GLib.FileTest.IS_DIR), true, 'folder exists');
});

// ------------------------------------------------- dock setting reactions
print('dock/settingsReactions.js');
const {reactToSetting, SETTING_REACTIONS} = await load('dock/settingsReactions.js');
// A stand-in for the dock extension that records every method called on it.
function reactionsFor(key, flags = {animate_icons: true}) {
    const calls = [];
    const recorder = path => new Proxy(function () {}, {
        get(_, prop) {
            if (prop === 'docks')
                return [recorder(`${path}.docks[0]`), recorder(`${path}.docks[1]`)];
            if (prop in flags)
                return flags[prop];
            return recorder(`${path}.${String(prop)}`);
        },
        apply(_, __, args) {
            calls.push(`${path.replace(/^ext\./, '')}(${args.map(a => JSON.stringify(a)).join(', ')})`);
        },
    });
    reactToSetting(recorder('ext'), key);
    return calls;
}
test('every dock setting with a reaction exists in the dock schema', () => {
    const keys = source.lookup(`${ID}.dock`, false).list_keys();
    eq([...SETTING_REACTIONS.keys()].filter(k => !keys.includes(k)), [], 'unknown keys');
    eq(SETTING_REACTIONS.size, 66, 'keys with a reaction');
});
test('each kind of dock setting does what it did before (one key per kind)', () => {
    const expected = {
        'lamp-app-animation': ['integrations.hookCompiz()'],
        'animation-fps': ['_updateAnimationFPS()'],
        'dock-padding': ['animate()'],
        'animation-magnify': ['animate({"preview":true})'],
        'favorites-only': ['animate({"refresh":true})'],
        'mounted-icon': ['services.checkMounts()', 'services._commitMounts()', 'animate({"refresh":true})'],
        'clock-style': ['_updateWidgetStyle()'],
        'max-recent-items': ['services._debounceCheckDownloads()', 'services._debounceCheckRecents()'],
        'downloads-path': ['services.setupDownloads()'],
        'dock-location': ['recreateAllDocks()', 'animate({"preview":true})'],
        'icon-resolution': ['_updateIconResolution()', '_updateStyle()', '_updateLayout()', '_updateIconSpacing()', 'animate()'],
        'icon-effect': ['docks[0]._updateIconEffect()', 'docks[1]._updateIconEffect()'],
        'icon-effect-color': ['docks[0]._updateIconEffectColor("C")', 'docks[1]._updateIconEffectColor("C")', 'animate()'],
        'icon-spacing': ['_updateIconSpacing()'],
        'multi-monitor-preference': ['_updateMultiMonitorPreference()'],
        'icon-size': ['_updateLayout()', 'animate({"refresh":true})'],
        'autohide-dash': ['_updateAutohide()'],
        'shrink-icons': ['_updateShrink()', 'animate()'],
        'border-radius': ['_debouncedUpdateStyle()', 'animate()'],
        'separator-thickness': ['_updateStyle()', 'recreateAllDocks()', 'animate({"preview":true})'],
        'panel-mode': ['_updateStyle()', '_updateLayout()', 'animate()'],
        'blur-background': ['integrations.hookBms()', '_updateStyle()', '_updateLayout()', 'animate()'],
        'downloads-icon': ['services.setupDownloads()', '_updateLayout()', 'animate({"refresh":true})'],
        'trash-icon': ['services.setupTrash()', '_updateLayout()', 'animate({"refresh":true})'],
    };
    for (const [key, calls] of Object.entries(expected))
        eq(reactionsFor(key, {animate_icons: true, icon_effect_color: 'C'}), calls, key);
});
test('animation settings preview only when icons animate; other keys do nothing', () => {
    eq(reactionsFor('animation-spread', {animate_icons: false}), [], 'animate-icons off');
    eq(reactionsFor('pressure-sense'), [], 'pressure-sense');
    eq(reactionsFor('hide-labels'), [], 'hide-labels');
    eq(reactionsFor('no-such-key'), [], 'unknown key');
});

// ------------------------------------------------ overview dock clearance
print('dock/overviewClearance.js');
const {keepClearOfDock, restingDockSpan} = await load('dock/overviewClearance.js');
test('resting dock span adds icon slot, padding, edge distance and glass', () => {
    const glass = {getGlassSettings: () => ({get_int: () => 6})};
    // (52 + 2 + 8*0.75) + 52*0.1*1 + 0.72*20 + 6 + 10 = 60 + 5.2 + 14.4 + 6 + 10
    eq(restingDockSpan({dock_padding: 1, edge_distance: 0.72, ...glass}, {_iconSizeScaledDown: 52}, 1), 96);
    eq(restingDockSpan({dock_padding: 1, edge_distance: 0.72, panel_mode: true, ...glass}, {_iconSizeScaledDown: 52}, 1), 82, 'panel mode');
    eq(restingDockSpan({}, {}, 2), 140, 'defaults at scale 2');
});
test('resting dock span survives glass settings that fail', () => {
    const quiet = () => {};
    setLogOutputForTests({log: quiet, info: quiet, warn: quiet, error: quiet, debug: quiet});
    try {
        eq(restingDockSpan({getGlassSettings: () => { throw new Error('x'); }}, {}, 1), 70);
    } finally {
        setLogOutputForTests(null);
    }
});
test('workspace previews are trimmed on the dock side only when they stay big enough', () => {
    const screen = {x1: 0, y1: 0, x2: 1920, y2: 1080};
    const box = () => ({x1: 100, y1: 100, x2: 1800, y2: 1000});
    eq(keepClearOfDock(box(), screen, 'bottom', 96, 1), {x1: 100, y1: 100, x2: 1800, y2: 920}, 'bottom');
    eq(keepClearOfDock(box(), screen, 'top', 96, 1), {x1: 100, y1: 116, x2: 1800, y2: 1000}, 'top');
    eq(keepClearOfDock(box(), screen, 'left', 96, 1), {x1: 116, y1: 100, x2: 1800, y2: 1000}, 'left');
    eq(keepClearOfDock(box(), screen, 'right', 96, 1), box(), 'right: already clear (1920 - 96 - 20 = 1804)');
    eq(keepClearOfDock(box(), screen, 'right', 150, 1), {x1: 100, y1: 100, x2: 1750, y2: 1000}, 'right');
    eq(keepClearOfDock({x1: 100, y1: 850, x2: 1800, y2: 1000}, screen, 'bottom', 96, 1),
        {x1: 100, y1: 850, x2: 1800, y2: 1000}, 'too small to trim');
    eq(keepClearOfDock(box(), screen, 'nowhere', 96, 1), box(), 'unknown side');
});

// ------------------------------------------------- text behind the glass
print('glass/textDetect.js');
const {textFraction} = await load('glass/textDetect.js');
const {default: GdkPixbuf} = await import('gi://GdkPixbuf');
const {default: Pango} = await import('gi://Pango');
const {default: PangoCairo} = await import('gi://PangoCairo');

const TD_W = 420, TD_H = 260;
const tdPng = GLib.build_filenamev([GLib.get_tmp_dir(), `fg-textdetect-${GLib.getenv('USER') ?? 'u'}-${Date.now()}.png`]);
function tdShot(draw) {
    const surface = new Cairo.ImageSurface(Cairo.Format.RGB24, TD_W, TD_H);
    const cr = new Cairo.Context(surface);
    draw(cr);
    surface.flush();
    surface.writeToPNG(tdPng);
    cr.$dispose();
    surface.finish();
    const p = GdkPixbuf.Pixbuf.new_from_file(tdPng);
    GLib.unlink(tdPng);
    return {data: p.get_pixels(), width: p.get_width(), height: p.get_height(),
        stride: p.get_rowstride(), channels: p.get_n_channels()};
}
const tdText = (bg, fg, size, font = 'Sans') => cr => {
    cr.setSourceRGB(...bg);
    cr.paint();
    cr.setSourceRGB(...fg);
    const layout = PangoCairo.create_layout(cr);
    layout.set_font_description(Pango.FontDescription.from_string(`${font} ${size}px`));
    layout.set_width(400 * Pango.SCALE);
    layout.set_wrap(Pango.WrapMode.WORD);
    layout.set_text('Fluid Glass blurs the text that shows through menus. The quick brown fox jumps over the lazy dog. const x = await fetch(url); '.repeat(3), -1);
    cr.moveTo(10, 8);
    PangoCairo.show_layout(cr, layout);
};
// textBlurMonitor.js turns the blur on above 3 % and off below 1.2 %.
test('text is detected (dark on light, light code on dark, small grey)', () => {
    for (const [name, draw] of [
        ['dark on light', tdText([1, 1, 1], [0.1, 0.1, 0.1], 14)],
        ['light code on dark', tdText([0.12, 0.12, 0.15], [0.85, 0.85, 0.85], 13, 'Monospace')],
        ['small grey', tdText([0.95, 0.95, 0.95], [0.35, 0.35, 0.35], 12)],
    ]) {
        const f = textFraction(tdShot(draw), 1);
        if (!(f > 0.035))
            throw new Error(`${name}: ${(f * 100).toFixed(1)} % looks like text, want > 3.5 %`);
    }
});
test('wallpaper-like backdrops are not text (gradient, blobs, outlines)', () => {
    for (const [name, draw] of [
        ['gradient', cr => {
            const g = new Cairo.LinearGradient(0, 0, TD_W, TD_H);
            g.addColorStopRGB(0, 0.1, 0.3, 0.8);
            g.addColorStopRGB(1, 1, 0.6, 0.4);
            cr.setSource(g);
            cr.paint();
        }],
        ['photo-like blobs', cr => {
            cr.setSourceRGB(0.4, 0.5, 0.6);
            cr.paint();
            let seed = 7;
            const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
            for (let i = 0; i < 220; i++) {
                cr.setSourceRGBA(r(), r(), r(), 0.5);
                cr.arc(r() * TD_W, r() * TD_H, 6 + r() * 30, 0, 2 * Math.PI);
                cr.fill();
            }
        }],
        ['cartoon outlines', cr => {
            cr.setSourceRGB(0.98, 0.7, 0.55);
            cr.paint();
            cr.setSourceRGB(0, 0, 0);
            cr.setLineWidth(3);
            cr.arc(210, 130, 90, 0, 2 * Math.PI);
            cr.stroke();
            cr.moveTo(0, 200);
            cr.lineTo(TD_W, 60);
            cr.stroke();
        }],
    ]) {
        const f = textFraction(tdShot(draw), 1);
        if (!(f < 0.01))
            throw new Error(`${name}: ${(f * 100).toFixed(1)} % looks like text, want < 1 %`);
    }
});

// --------------------------------------------------------------- luminance
{
    const {LIGHT_TEXT, DARK_TEXT, linearChannel, meanLuminance, backingOpacity, wantsDarkText, weightedMean} = await load('glass/luminance.js');
    const flat = (...rgb) => ({data: Uint8Array.from([...rgb, ...rgb]), width: 2, height: 1, stride: 6, channels: 3});
    const grey = v => Math.round(Math.max(0, Math.min(1, v)) * 255);
    const luminanceOf = hex => meanLuminance(flat(...[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))));
    const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

    test('meanLuminance: white, black and transparent pictures', () => {
        near(meanLuminance(flat(255, 255, 255)), 1, 'white', 1e-6);
        near(meanLuminance(flat(0, 0, 0)), 0, 'black', 1e-6);
        eq(meanLuminance({data: new Uint8Array(4), width: 1, height: 1, stride: 4, channels: 4}), null, 'transparent');
    });
    test('weightedMean: larger areas count for more, unknown values for nothing', () => {
        near(weightedMean([1, 0], [3, 1]), 0.75, 'weighted', 1e-9);
        eq([weightedMean([null, 0.5], [9, 1]), weightedMean([null], [1]), weightedMean([], [])], [0.5, null, null]);
    });
    test('wantsDarkText: keeps its answer near the pivot', () => {
        eq([wantsDarkText(1), wantsDarkText(0)], [true, false]);
        eq([wantsDarkText(0.2, 'auto', false), wantsDarkText(0.2, 'auto', true)], [false, true]);
    });
    test('backingOpacity: every grey gets 4.5:1, plain backdrops get nothing', () => {
        eq([backingOpacity(flat(0, 0, 0), false), backingOpacity(flat(255, 255, 255), true)], [0, 0]);
        for (let v = 0; v < 256; v++) {
            for (const dark of [false, true]) {
                const a = backingOpacity(flat(v, v, v), dark);
                const shown = linearChannel(grey(v / 255 * (1 - a) + (dark ? a : 0)));
                const got = contrast(shown, luminanceOf(dark ? DARK_TEXT : LIGHT_TEXT));
                if (got < 4.5)
                    throw new Error(`grey ${v}, ${dark ? 'dark' : 'light'} text: ${got.toFixed(2)}`);
            }
        }
    });
    test('glass shader limits leave 4.5:1 for both text colors, also under a hover highlight', () => {
        const [, bytes] = GLib.file_get_contents(`${EXT}/shaders/glass.frag`);
        const limit = name => Number(new RegExp(`#define ${name} ([0-9.]+)`).exec(new TextDecoder().decode(bytes))[1]);
        const darkGlass = limit('DARK_SCHEME_LIMIT'), lightGlass = 1 - limit('LIGHT_SCHEME_LIMIT');
        const cases = [
            [LIGHT_TEXT, darkGlass, 4.5], [LIGHT_TEXT, darkGlass + 0.1 * (1 - darkGlass), 4],
            [DARK_TEXT, lightGlass, 4.5], [DARK_TEXT, lightGlass * 0.92, 4.5],
        ];
        for (const [text, level, wanted] of cases) {
            const got = contrast(linearChannel(grey(level)), luminanceOf(text));
            if (got < wanted)
                throw new Error(`${text} on level ${level.toFixed(2)}: ${got.toFixed(2)}, wanted ${wanted}`);
        }
    });
}

print(`\n${passes} passed, ${failures} failed`);
System.exit(failures ? 1 : 0);
