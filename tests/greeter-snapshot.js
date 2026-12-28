// What the login screen is given: exportGreeterSnapshot writes the user's
// look to greeter-prefs.json. Run by tests/run-all.sh as
//   GSETTINGS_SCHEMA_DIR=<tests/schemas, compiled> XDG_CONFIG_HOME=<empty temp dir> \
//   GSETTINGS_BACKEND=memory gjs -m tests/greeter-snapshot.js
// It refuses to run unless that file is under a temporary XDG_CONFIG_HOME,
// so it can never overwrite the real one.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import System from 'system';

const ROOT = GLib.path_get_dirname(GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]));
const EXT = `${ROOT}/fluid-glass`;
const cfg = GLib.getenv('XDG_CONFIG_HOME') ?? '';
const {getUserGreeterPrefsPath} = await import(`file://${EXT}/core/distroColors.js`);
const path = getUserGreeterPrefsPath();
if (!cfg.startsWith(GLib.get_tmp_dir()) || !path.startsWith(cfg)) {
    print(`REFUSING: ${path} is not under a temporary XDG_CONFIG_HOME`);
    System.exit(2);
}
const {exportGreeterSnapshot, applyGreeterPrefsInGdm} = await import(`file://${EXT}/login/greeterSync.js`);
const source = Gio.SettingsSchemaSource.new_from_directory(`${EXT}/schemas`, Gio.SettingsSchemaSource.get_default(), false);
const settings = id => new Gio.Settings({settings_schema: source.lookup(id, false)});
const ID = 'org.gnome.shell.extensions.fluid-glass';
const read = () => JSON.parse(new TextDecoder().decode(GLib.file_get_contents(path)[1]));

let failures = 0;
const check = (ok, what) => {
    print(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
    if (!ok)
        failures++;
};

print('login/greeterSync.js exportGreeterSnapshot');
// Every schema given, no earlier snapshot.
const master = settings(ID), glass = settings(`${ID}.glass`), topbar = settings(`${ID}.topbar`);
master.set_string('accent-color', 'blue');
glass.set_boolean('menu-tiles', true);  // the default is false
check(exportGreeterSnapshot({masterSettings: master, glassSettings: glass, topbarSettings: topbar}), 'writes the snapshot');
let snap = read();
check(snap['accent-color'] === 'blue', 'carries the accent colour');
check(snap.schemas.glass['menu-tiles'] === 'true', 'carries the glass settings');
check(!('detected-extra-menus' in snap.schemas.glass), 'leaves out session-only glass keys');
check(!('look-put-away' in snap.schemas.master), "leaves out what the user's own desktop goes back to");
check(Object.keys(snap.schemas.master).length > 0 && Object.keys(snap.schemas.topbar).length > 0, 'carries the master and top-bar settings');
check(Object.keys(snap.schemas.interface).length > 0, 'carries the desktop interface settings');
check(Array.isArray(snap['icon-theme-candidates']) && snap['icon-theme-candidates'].includes('MacTahoe'), 'lists the icon themes to copy');

// Tells the login screen whether Fluid Glass is on.
const shell = new Gio.Settings({schema_id: 'org.gnome.shell'});
const turnedOff = () => exportGreeterSnapshot({}) && read()['turned-off'];
check(turnedOff() === true, 'turned off: not an enabled extension');
shell.set_strv('enabled-extensions', ['fluid-glass@pardhu0547s.github.io']);
check(turnedOff() === false, 'turned on');
shell.set_strv('disabled-extensions', ['fluid-glass@pardhu0547s.github.io']);
check(turnedOff() === true, 'turned off: a disabled extension');
shell.reset('disabled-extensions');
shell.set_boolean('disable-user-extensions', true);
check(turnedOff() === true, 'turned off: every extension is');
shell.reset('disable-user-extensions');

// No schema given: the earlier snapshot supplies them.
GLib.file_set_contents(path, JSON.stringify({
    'accent-color': 'red', 'wallpaper-path': '/nonexistent.jpg', 'user-wallpaper-src': '/nonexistent.jpg', extra: 1,
    schemas: {master: {a: '1'}, glass: {b: '2'}, topbar: {c: '3'}},
}));
check(exportGreeterSnapshot({}), 'writes the snapshot without schemas');
snap = read();
check(snap['accent-color'] === 'red' && snap.extra === 1, 'keeps the earlier values');
check(snap.schemas.master.a === '1' && snap.schemas.glass.b === '2' && snap.schemas.topbar.c === '3', 'keeps the earlier schema values');
check(!('wallpaper-path' in snap) && !('user-wallpaper-src' in snap), "drops an older version's wallpaper");
// Every write starts the root login-sync service, so an unchanged snapshot
// must not be written again (that loop once froze the desktop).
const mtime = () => Gio.File.new_for_path(path).query_info('etag::value', 0, null).get_etag();
const before = mtime();
GLib.usleep(20000);
check(exportGreeterSnapshot({}) && mtime() === before, 'leaves the file alone when nothing changed');

print('login/greeterSync.js applyGreeterPrefsInGdm');
// Round trip: the login screen starts from defaults and takes on the snapshot.
master.set_string('accent-color', 'blue');
check(exportGreeterSnapshot({masterSettings: master, glassSettings: glass, topbarSettings: topbar}), 'writes a fresh snapshot');
const fresh = [settings(ID), settings(`${ID}.glass`), settings(`${ID}.topbar`)];
for (const s of fresh)
    for (const k of s.settings_schema.list_keys())
        s.reset(k);
check(fresh[0].get_string('accent-color') !== 'blue' && !fresh[1].get_boolean('menu-tiles'), 'the login screen starts from defaults');
check(!applyGreeterPrefsInGdm({masterSettings: fresh[0]}), 'does nothing outside the login screen');
check(applyGreeterPrefsInGdm({masterSettings: fresh[0], glassSettings: fresh[1], topbarSettings: fresh[2], allowNonGreeterForTest: true}),
    'applies the snapshot');
check(fresh[0].get_string('accent-color') === 'blue', 'the accent colour arrives');
check(fresh[1].get_boolean('menu-tiles'), 'Separate Tiles (on) arrives');

print(`\n${failures ? `${failures} failed` : 'all passed'}`);
System.exit(failures ? 1 : 0);
