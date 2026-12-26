// Runs inside a headless GNOME Shell in login-screen (gdm) mode: checks that
// Fluid Glass is active there, that the dock stayed off, that the login
// wallpaper and glass are in place, then takes a screenshot and quits.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const UUID = 'fluid-glass@pardhu0547s.github.io';
const log = (kind, msg) => console.log(`[FG-LOGIN] ${kind} ${msg}`);
const sleep = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { r(); return GLib.SOURCE_REMOVE; }));

function findAll(actor, test, out = []) {
    if (test(actor))
        out.push(actor);
    for (const c of actor.get_children())
        findAll(c, test, out);
    return out;
}

export default class LoginDriver extends Extension {
    enable() {
        this._run().catch(e => log('FAIL', `driver crashed: ${e}\n${e.stack}`));
    }

    async _run() {
        await sleep(9000);
        let failures = 0;
        const check = (ok, what) => { log(ok ? 'PASS' : 'FAIL', what); if (!ok) failures++; };

        check(Main.sessionMode.isGreeter, 'running in login-screen mode');
        const ext = Main.extensionManager.lookup(UUID);
        check(ext?.state === 1, `Fluid Glass ACTIVE on the login screen (state=${ext?.state} ${ext?.error ?? ''})`);
        check(!global.stage.get_children().some(a => a.name === 'dashtodockContainer') &&
            !findAll(global.stage, a => a.name === 'dashtodockContainer').length, 'dock not started');
        const style = Main.screenShield?._lockDialogGroup?.get_style?.() ?? '';
        check(!style.includes('background-image'), `login screen keeps GDM's own background untouched (${style.slice(0, 80)})`);
        const glass = findAll(global.stage, a => /BackdropGlass|GlassActor/.test(a.constructor.name));
        check(glass.length > 0, `glass actors present (${glass.length})`);
        const gs = ext?.stateObj?._glassSettings;
        check(gs?.get_boolean('menu-tiles') === true && Math.abs((gs?.get_double('menu-tint-strength') ?? 0) - 0.27) < 1e-6,
            `the user's preset is applied on the login screen (tiles=${gs?.get_boolean('menu-tiles')}, tint=${gs?.get_double('menu-tint-strength')})`);

        // Show the password box as GDM would (the real GDM service is not
        // there in a test session), then check it got glass.
        const dialog = Main.screenShield?._dialog;
        try {
            dialog?._hideUserList?.();
            dialog?._showPrompt?.();
            dialog?._authPrompt?.setQuestion?.('Password:');
        } catch (e) {
            log('INFO', `could not show the password box: ${e.message}`);
        }
        await sleep(1500);
        const entry = dialog ? findAll(dialog, a => a.has_style_class_name?.('login-dialog-prompt-entry') && a.mapped)[0] : null;
        check(Boolean(entry), 'password box shown');
        if (GLib.getenv('FG_LOGIN_DEBUG') && dialog?._authPrompt) {
            for (const a of findAll(dialog._authPrompt, x => x.mapped)) {
                const node = a.get_theme_node?.();
                const bg = node?.get_background_color?.();
                const e = a.get_transformed_extents();
                log('INFO', `TREE ${a.constructor.name} .${a.style_class ?? ''} bg=${bg ? `${bg.red},${bg.green},${bg.blue},${bg.alpha}` : '-'} ` +
                    `${Math.round(e.origin.x)},${Math.round(e.origin.y)} ${Math.round(e.size.width)}x${Math.round(e.size.height)} op=${a.opacity}`);
            }
        }
        if (entry) {
            const glassAfter = findAll(global.stage, a => /BackdropGlass|GlassActor/.test(a.constructor.name) && a.mapped && a.get_paint_opacity() > 0);
            const e = entry.get_transformed_extents();
            const cx = e.origin.x + e.size.width / 2, cy = e.origin.y + e.size.height / 2;
            const under = glassAfter.some(g => {
                const geom = g._renderer?.geometry;
                const [gx, gy] = g.get_transformed_position();
                if (geom?.multiRegion)
                    return true;
                const [x, y, w, h] = geom?.rect ?? [0, 0, 0, 0];
                return cx >= gx + x && cx <= gx + x + w && cy >= gy + y && cy <= gy + y + h;
            });
            check(under, 'password box has glass');
            const clocks = findAll(global.stage, a => a.has_style_class_name?.('fluid-glass-login-clock') && a.mapped);
            const box = clocks[0]?.get_transformed_extents();
            const time = clocks[0]?.get_last_child().text ?? '';
            check(clocks.length === 1 && /^\d{1,2}:\d\d$/.test(time) && box.origin.y > Main.panel.height &&
                box.origin.y + box.size.height < e.origin.y, `one large clock above the password box (${time})`);
        }

        const dir = GLib.getenv('FG_TEST_SHOTS');
        if (dir) {
            const file = Gio.File.new_for_path(`${dir}/login-screen.png`);
            const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
            await new Promise(r => new Shell.Screenshot().screenshot(false, stream, (o, res) => {
                try { o.screenshot_finish(res); } catch (e) { log('FAIL', `screenshot: ${e}`); }
                stream.close(null);
                r();
            }));
        }
        log('DONE', `failures=${failures}`);
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => { global.context.terminate(); return GLib.SOURCE_REMOVE; });
    }

    disable() {}
}
