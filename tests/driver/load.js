// Measures what the running shell costs (FG_TEST_PART=load): processor time
// while nothing happens, while a window behind the glass redraws on every
// frame and while the pointer moves, then the memory in use.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const SECONDS = 12;

const read = path => new TextDecoder().decode(GLib.file_get_contents(path)[1]);

// Processor seconds used by the shell so far, all threads.
function cpuSeconds() {
    const fields = read('/proc/self/stat').split(') ')[1].split(' ');
    return (Number(fields[11]) + Number(fields[12])) / 100;
}

const privateMb = pid => Number(/^Pss_Anon:\s+(\d+)/m.exec(read(`/proc/${pid}/smaps_rollup`))[1]) / 1024;

// Helper programs the extension started, as [name, pid].
function helpers(path) {
    const [, out] = GLib.spawn_command_line_sync('ps -eo pid=,args=');
    return new TextDecoder().decode(out).split('\n')
        .filter(line => line.includes('gjs') && line.includes(path))
        .map(line => [line.split('/').pop(), line.trim().split(' ')[0]]);
}

export async function runLoad({ extension, log, check, sleep, here }) {
    const measure = async (name, tick = null) => {
        let frames = 0;
        const id = global.stage.connect('after-update', () => frames++);
        const start = cpuSeconds();
        const t0 = GLib.get_monotonic_time();
        while (GLib.get_monotonic_time() - t0 < SECONDS * 1e6) {
            tick?.();
            await sleep(tick ? 16 : 1000);
        }
        const seconds = (GLib.get_monotonic_time() - t0) / 1e6;
        global.stage.disconnect(id);
        log('INFO', `load ${name}: ${((cpuSeconds() - start) / seconds * 100).toFixed(1)}% of one core, ${(frames / seconds).toFixed(0)} frames/s`);
    };
    // The test's pointer starts in the corner that opens the overview.
    new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' }).set_boolean('enable-hot-corners', false);
    // The shell opens the overview once it has started.
    while (Main.layoutManager._startingUp)
        await sleep(200);
    await sleep(2000);
    Main.overview.hide();
    await sleep(2000);
    check(!Main.overview.visible, 'the overview is closed');
    await measure('idle desktop');
    const pointer = global.stage.context.get_backend().get_default_seat()
        .create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    let step = 0;
    await measure('pointer over the bar and Dock', () => {
        step++;
        const y = step % 200 < 100 ? 12 : global.stage.height - 45;
        pointer.notify_absolute_motion(GLib.get_monotonic_time(), 600 + (step * 7) % 700, y);
    });
    pointer.notify_absolute_motion(GLib.get_monotonic_time(), 900, 500);
    const client = Gio.Subprocess.new(['gjs', '-m', `${here}/busy-window.js`], Gio.SubprocessFlags.NONE);
    await sleep(3000);
    await measure('window redrawing every frame');
    const shown = global.get_window_actors().length > 0;
    client.force_exit();
    await sleep(1500);
    for (let i = 0; i < 2; i++) {
        System.gc();
        await sleep(300);
    }
    const others = extension ? helpers(extension.path) : [];
    const sizes = [['shell', 'self'], ...others].map(([name, pid]) => `${name} ${privateMb(pid).toFixed(0)} MB`);
    log('INFO', `load memory: ${sizes.join(', ')}`);
    check(shown, 'the busy window opened');
    log('DONE', 'failures=0');
    global.context.terminate();
}
