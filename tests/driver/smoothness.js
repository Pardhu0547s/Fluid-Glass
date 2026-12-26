// Times every frame while Fluid Glass's surfaces open, move and close, and
// reports the pauses (FG_TEST_PART=smooth).
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const RUNS = 3;
const FRAME_MS = 1000 / 60;

// Frames drawn while `action` plays out: when each began and how long the
// shell worked on it.
async function record(action, playMs, sleep) {
    const frames = [];
    // Keeps frames coming, so that a pause is never just a still screen.
    const dot = new St.Widget({width: 1, height: 1, style: 'background-color: #000;'});
    global.stage.add_child(dot);
    const clock = new Clutter.Timeline({actor: dot, duration: 1000, repeat_count: -1});
    clock.connect('new-frame', () => dot.queue_redraw());
    clock.start();
    let begun = 0;
    const ids = [
        global.stage.connect('before-update', () => { begun = GLib.get_monotonic_time(); }),
        global.stage.connect('after-update', () => frames.push([begun, GLib.get_monotonic_time()])),
    ];
    const t0 = GLib.get_monotonic_time();
    action();
    const callMs = (GLib.get_monotonic_time() - t0) / 1000;
    await sleep(playMs);
    ids.forEach(id => global.stage.disconnect(id));
    clock.stop();
    dot.destroy();
    const at = frames.map(([, end]) => (end - t0) / 1000);
    const gaps = at.slice(1).map((t, i) => t - at[i]);
    return {
        callMs,
        firstMs: at[0] ?? Infinity,
        worstMs: Math.max(0, ...gaps),
        late: gaps.filter(gap => gap > FRAME_MS * 1.6).length,
        frames: frames.length,
    };
}

function motions({ launchWindow, launcher, topbar }) {
    const area = Main.panel.statusArea;
    const list = [
        ['overview opens', () => Main.overview.show(), 700],
        ['overview closes', () => Main.overview.hide(), 700],
    ];
    if (launchWindow) {
        list.push(
            ['Applications opens', () => launchWindow.open(), 800],
            ['Applications next page', () => launchWindow._goToPage(1), 450],
            ['Applications previous page', () => launchWindow._goToPage(0), 450],
            ['Applications search', () => { launchWindow._entry.text = 'e'; }, 400],
            ['Applications closes', () => launchWindow.close(), 400],
        );
    }
    if (launcher)
        list.push(['launcher opens', () => launcher.open(), 700], ['launcher closes', () => launcher.close(), 500]);
    for (const [name, id] of [['system menu', 'fluid-glass-system-menu'], ['Control Center', 'fluid-glass-control-center']]) {
        if (area[id]?.menu)
            list.push([`${name} opens`, () => area[id].menu.open(true), 700], [`${name} closes`, () => area[id].menu.close(true), 500]);
    }
    const nc = topbar?._notificationCenter;
    if (nc)
        list.push(['Notification Center opens', () => nc.open(), 700], ['Notification Center closes', () => nc.close(), 500]);
    list.push(
        ['banner shows', () => Main.notify('Smoothness', 'A banner'), 800],
        ['banner hides', () => Main.messageTray._hideNotification(true), 500],
        ['volume pop-up', () => Main.osdWindowManager.showAll(Gio.ThemedIcon.new('audio-volume-high-symbolic'), 'Volume', 0.5, 1), 700],
    );
    return list;
}

const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

export async function runSmoothness({ extension, log, check, sleep }) {
    const path = extension?.path;
    const load = file => import(`file://${path}/${file}`);
    const subsystems = extension?.stateObj?._subsystems;
    const launchWindow = path && (await load('glass/surfaces/launchWindowManager.js')).LaunchWindow.instance;
    const list = motions({
        launchWindow,
        launcher: path && (await load('glass/surfaces/launcherManager.js')).Launcher.instance,
        topbar: subsystems?.topbar?.instance,
    });
    Main.overview.hide();
    await sleep(2500);
    // The window is prepared once in the first quiet moment after login.
    for (let i = 0; i < 50 && launchWindow?._prepareId; i++)
        await sleep(200);
    const results = new Map(list.map(([name]) => [name, []]));
    for (let run = 0; run < RUNS; run++) {
        for (const [name, action, playMs] of list) {
            results.get(name).push(await record(action, playMs, sleep));
            await sleep(350);
        }
    }
    for (const [name, runs] of results) {
        const of = key => runs.map(run => run[key]);
        log('INFO', `smooth ${name}: first frame ${of('firstMs').map(Math.round).join('/')} ms, ` +
            `longest pause ${of('worstMs').map(Math.round).join('/')} ms, late frames ${of('late').join('/')} of ${median(of('frames'))}`);
    }
    check(results.size > 0, 'animations timed');
    log('DONE', 'failures=0');
    global.context.terminate();
}
