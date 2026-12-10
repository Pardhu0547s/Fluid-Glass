// Scripted end-to-end test for Fluid Glass, run inside a headless GNOME Shell
// by tests/run-headless.sh. Every result is logged with an [FG-TEST] prefix.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const UUID = 'fluid-glass@pardhu0547s.github.io';
const SCHEMAS = [
    'org.gnome.shell.extensions.fluid-glass',
    'org.gnome.shell.extensions.fluid-glass.topbar',
    'org.gnome.shell.extensions.fluid-glass.glass',
    'org.gnome.shell.extensions.fluid-glass.dock',
];
// Keys whose change would legitimately tear the session down or that only
// carry messages; everything else gets fuzzed.
const SKIP_KEYS = new Set(['msg-to-ext']);

const log = (kind, msg) => console.log(`[FG-TEST] ${kind} ${msg}`);
const sleep = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));

let failures = 0;
let suiteStarted = false; // disabling Fluid Glass re-enables this driver
const CONTROL = GLib.getenv('FG_TEST_CONTROL') === '1';
function check(cond, what) {
    if (cond) {
        log('PASS', what);
    } else {
        failures++;
        log('FAIL', what);
    }
}

function countActors(actor = global.stage) {
    let n = 1;
    for (const child of actor.get_children())
        n += countActors(child);
    return n;
}

function extState() {
    const ext = Main.extensionManager.lookup(UUID);
    return {state: ext?.state, error: ext?.error ?? ''};
}

function settingsFor(schemaId) {
    const ext = Main.extensionManager.lookup(UUID);
    const source = Gio.SettingsSchemaSource.new_from_directory(
        ext.dir.get_child('schemas').get_path(),
        Gio.SettingsSchemaSource.get_default(), false);
    return new Gio.Settings({settings_schema: source.lookup(schemaId, true)});
}

// A different, valid value for a key, or null when we can't produce one.
function altValue(schemaKey, current) {
    const type = schemaKey.get_value_type().dup_string();
    const [rangeType, rangeVal] = schemaKey.get_range().recursiveUnpack();
    if (rangeType === 'enum')
        return new GLib.Variant(type, rangeVal.find(v => v !== current.recursiveUnpack()) ?? rangeVal[0]);
    if (rangeType === 'range') {
        const [lo, hi] = rangeVal;
        const v = current.recursiveUnpack() === hi ? lo : hi;
        return new GLib.Variant(type, v);
    }
    const cur = current.recursiveUnpack();
    switch (type) {
    case 'b': return new GLib.Variant('b', !cur);
    case 'i': case 'u': case 'x': case 't': case 'n': case 'q': case 'y':
        return new GLib.Variant(type, cur === 0 ? 1 : 0);
    case 'd': return new GLib.Variant('d', cur === 0 ? 0.5 : cur / 2);
    case 's':
        if (/^#[0-9a-f]{6,8}$/i.test(cur))
            return new GLib.Variant('s', '#336699');
        return null; // free-form strings are often JSON/state; leave them
    case 'as': return new GLib.Variant('as', []);
    default: return null;
    }
}

async function runSuite() {
    const duration = Number(GLib.getenv('FG_TEST_DURATION') ?? 60) * 1000;
    const started = GLib.get_monotonic_time();
    await sleep(4000);

    // FG_TEST_MOTIONLOG=1: record how the Control Center and a top-bar menu
    // open (scale and opacity of what moves, every 16 ms).
    if (GLib.getenv('FG_TEST_MOTIONLOG')) {
        Main.overview.hide();
        await sleep(2000);
        const record = async (name, menu) => {
            const box = menu.box;
            const rows = [];
            menu.open(true);
            const t0 = GLib.get_monotonic_time();
            for (let i = 0; i < 36; i++) {
                const actor = [box, box.get_parent(), menu.actor].find(a => a && (a.scale_x !== 1 || a.opacity !== 255)) ?? box;
                rows.push(`${Math.round((GLib.get_monotonic_time() - t0) / 1000)}ms s=${actor.scale_x.toFixed(2)} o=${actor.get_paint_opacity()} who=${actor === box ? 'box' : actor === menu.actor ? 'actor' : 'parent'}`);
                await sleep(16);
            }
            log('INFO', `${name}: ${rows.filter((_, i) => i % 3 === 0).join(' | ')}`);
            menu.close();
            await sleep(800);
        };
        const cc = Main.panel.statusArea['fluid-glass-control-center'];
        if (cc)
            await record('control-center', cc.menu);
        await record('wifi-menu', Main.panel.statusArea['fluid-glass-wifi'].menu);
        log('DONE', 'failures=0');
        global.context.terminate();
        return;
    }

    // FG_TEST_MONITORS=2: report where the docks are.
    if (GLib.getenv('FG_TEST_MONITORS')) {
        const walkAll = a => [a, ...a.get_children().flatMap(walkAll)];
        const docks = walkAll(global.stage).filter(a => a.name === 'dashtodockContainer' && a.mapped);
        log('INFO', `monitors: ${Main.layoutManager.monitors.map(m => `${m.x},${m.y} ${m.width}x${m.height}`).join(' | ')}`);
        log('INFO', `docks: ${docks.map(d => Main.layoutManager.findIndexForActor(d)).join(', ')}`);
        log('DONE', 'failures=0');
        global.context.terminate();
        return;
    }

    // FG_TEST_IDLE=<s>: measure the shell's CPU time while nothing happens.
    const idle = Number(GLib.getenv('FG_TEST_IDLE') ?? 0);
    if (idle > 0) {
        const cpu = () => {
            const f = new TextDecoder().decode(GLib.file_get_contents('/proc/self/stat')[1]).split(') ')[1].split(' ');
            return (Number(f[11]) + Number(f[12])) / 100; // utime + stime, seconds
        };
        Main.overview.hide();
        await sleep(3000);
        const c0 = cpu();
        await sleep(idle * 1000);
        log('INFO', `idle cpu: ${((cpu() - c0) / idle * 100).toFixed(2)}% of one core over ${idle}s`);
        log('DONE', 'failures=0');
        global.context.terminate();
        return;
    }

    let state, error;
    if (CONTROL) {
        log('INFO', 'control run: Fluid Glass not loaded');
    } else {
        // 1. Extension loads and is active.
        ({state, error} = extState());
        check(state === 1, `extension ACTIVE after startup (state=${state} ${error})`);
        if (state !== 1) return;
    }
    const panelChildren = () => Main.panel.get_n_children();

    // 2. UI surfaces open and close without throwing.
    const surfaces = [
        ['overview show/hide', async () => { Main.overview.show(); await sleep(1200); Main.overview.hide(); }],
        ['app grid show/hide', async () => {
            // With Fluid Glass the launcher replaces the app grid; a second
            // showApps() (Super+A again) closes it.
            Main.overview.showApps(); await sleep(1200);
            Main.overview.showApps(); await sleep(800);
            Main.overview.hide();
        }],
        ['Super+S opens the visible quick settings menu', async () => {
            // Same call as the keyboard shortcut.
            Main.panel.toggleQuickSettings(); await sleep(800);
            const open = Object.values(Main.panel.statusArea).filter(i => i?.menu?.isOpen);
            const ok = open.length === 1 && open[0].mapped;
            Main.panel.closeQuickSettings(); await sleep(500);
            if (!ok)
                throw new Error(`expected one visible open menu, got ${open.map(i => `${i.constructor.name} mapped=${i.mapped}`)}`);
            if (open.some(i => i.menu.isOpen))
                throw new Error('closeQuickSettings left the menu open');
        }],
        ['date menu open/close', async () => {
            const dm = Main.panel.statusArea.dateMenu;
            dm?.menu?.open(false); await sleep(800); dm?.menu?.close(false);
        }],
        ['every panel indicator menu', async () => {
            for (const [name, ind] of Object.entries(Main.panel.statusArea)) {
                if (!ind?.menu?.open || name === 'quickSettings' || name === 'dateMenu') continue;
                try { ind.menu.open(false); await sleep(300); ind.menu.close(false); } catch (e) {
                    failures++; log('FAIL', `menu ${name}: ${e}`);
                }
            }
        }],
        ['OSD popup', async () => {
            const icon = Gio.ThemedIcon.new('audio-volume-medium-symbolic');
            if (Main.osdWindowManager.showAll)
                Main.osdWindowManager.showAll(icon, 'Test', 0.5, 1);
            else
                Main.osdWindowManager.show(-1, icon, 'Test', 0.5, 1);
            await sleep(1500);
        }],
        ['notification', async () => {
            Main.notify('Fluid Glass test', 'Notification body');
            await sleep(1500);
        }],
    ];
    for (const [name, fn] of surfaces) {
        try { await fn(); log('PASS', name); } catch (e) { failures++; log('FAIL', `${name}: ${e}\n${e.stack}`); }
    }

    // Optional screenshots for comparing the look (FG_TEST_SHOTS=<dir>).
    const shotDir = GLib.getenv('FG_TEST_SHOTS');
    if (shotDir && GLib.getenv('FG_TEST_LIVE')) {
        // Real-time check: a block behind the left half of the dock flips
        // between red and blue. Only that block is repainted, so the glass
        // gets a partial redraw; live glass must still pick up the new colour.
        const shot = name => new Promise((resolve, reject) => {
            const file = Gio.File.new_for_path(`${shotDir}/${name}.png`);
            const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
            new Shell.Screenshot().screenshot(false, stream, (o, res) => {
                try { o.screenshot_finish(res); stream.close(null); resolve(); } catch (e) { reject(e); }
            });
        });
        Main.overview.hide();
        await sleep(1500);
        const block = new St.Widget({x: 700, y: 960, width: 260, height: 120,
            style: 'background-color: rgb(230,30,30);'});
        global.window_group.add_child(block);
        await sleep(1000);
        await shot('live-red');
        block.set_style('background-color: rgb(30,60,230);');
        await sleep(700);
        await shot('live-blue');
        block.set_style('background-color: rgb(230,30,30);');
        await sleep(700);
        await shot('live-red-again');
        block.destroy();
        log('INFO', `live screenshots written to ${shotDir}`);
        return;
    }
    if (shotDir) {
        const shot = name => new Promise((resolve, reject) => {
            const file = Gio.File.new_for_path(`${shotDir}/${name}.png`);
            const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
            new Shell.Screenshot().screenshot(false, stream, (o, res) => {
                try { o.screenshot_finish(res); stream.close(null); resolve(); } catch (e) { reject(e); }
            });
        });
        Main.overview.hide();
        Main.panel.closeCalendar();
        await sleep(1500);
        await shot('desktop');
        // Reveal an auto-hidden dock the way a user does: pointer to the bottom edge.
        {
            const seat = global.stage.context.get_backend().get_default_seat();
            const pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
            const at = (x, y) => pointer.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
            // FG_TEST_LAUNCH=<desktop id>: run an app first, so it shows in the dock.
            const launch = GLib.getenv('FG_TEST_LAUNCH');
            if (launch) {
                Shell.AppSystem.get_default().lookup_app(launch)?.activate();
                await sleep(6000);
                log('INFO', `running apps: ${Shell.AppSystem.get_default().get_running().map(a => a.get_id())}`);
            }
            at(960, 600); await sleep(300);
            at(960, 1079); await sleep(2500);
            const dock = Main.extensionManager.lookup(UUID)?.stateObj?._subsystems?.dock?.instance?.docks?.[0];
            const icons = dock?._findIcons?.() ?? [];
            log('INFO', `dock revealed: ${icons.length} icons, visible=${icons.filter(i => i.visible && i.opacity > 0).length}`);
            const dockExt = Main.extensionManager.lookup(UUID)?.stateObj?._subsystems?.dock?.instance;
            const describe = a => a ? `${a.constructor.name}(${a.name ?? ''}) vis=${a.visible} mapped=${a.mapped} op=${a.opacity} ` +
                `pos=${a.get_transformed_position().map(Math.round)} size=${a.get_size().map(Math.round)}` : 'none';
            log('INFO', `dock actor ${describe(dock)}`);
            log('INFO', `dock bg ${describe(dock?._background)} dash ${describe(dock?.dash)}`);
            for (const i of icons)
                log('INFO', `icon ${describe(i)} child ${describe(i.child)} img ${describe(i._icon)} ` +
                    `renderer ${describe(i._renderer)} gicon=${i._renderer?.gicon?.to_string?.() ?? null} name=${i._renderer?.icon_name ?? null}`);
            const glasses = global.stage.get_children().flatMap(function walk(a) { return [a, ...a.get_children().flatMap(walk)]; })
                .filter(a => /Glass/.test(a.constructor.name));
            for (const g of glasses.filter(g => g.mapped))
                log('INFO', `glass ${describe(g)}`);
            void dockExt;
            await shot('dock');
            at(960, 500); await sleep(800);
        }
        Main.panel.toggleQuickSettings(); await sleep(1500);
        await shot('quick-settings');
        Main.panel.closeQuickSettings(); await sleep(600);
        // A top-bar menu: the first indicator on the left that has one.
        log('INFO', `panel indicators: ${Object.keys(Main.panel.statusArea).join(', ')}`);
        const menuButton = Main.panel.statusArea['fluid-glass-wifi'] ?? Main.panel.statusArea['fluid-glass-battery'] ??
            Object.entries(Main.panel.statusArea)
                .find(([name, ind]) => ind?.menu?.open && /system-menu|fluid-glass-fluid-glass|activities/.test(name))?.[1];
        if (menuButton) {
            menuButton.menu.open(false); await sleep(1200);
            await shot('panel-menu');
            menuButton.menu.close(false); await sleep(600);
        }
        for (const role of ['fluid-glass-fluid-glass', 'fluid-glass-battery']) {
            const button = Main.panel.statusArea[role];
            if (!button)
                continue;
            button.menu.open(false); await sleep(1200);
            await shot(role);
            button.menu.close(false); await sleep(600);
        }
        const systemButton = Main.panel.statusArea['fluid-glass-system-menu'];
        if (systemButton) {
            systemButton.menu.open(false); await sleep(1200);
            await shot('system-menu');
            systemButton.menu.close(false); await sleep(600);
        }
        Main.overview.showApps(); await sleep(1500);
        await shot('launcher');
        Main.overview.hide(); await sleep(800);
        {
            const icon = Gio.ThemedIcon.new('audio-volume-medium-symbolic');
            if (Main.osdWindowManager.showAll)
                Main.osdWindowManager.showAll(icon, 'Volume', 0.6, 1);
            else
                Main.osdWindowManager.show(-1, icon, 'Volume', 0.6, 1);
            await sleep(700);
            await shot('osd');
            await sleep(2500);
        }
        Main.notify('Software Updates', 'Updated software is available for this computer.');
        await sleep(1200);
        {
            const bin = Main.messageTray._bannerBin;
            const describe = a => {
                const [x, y] = a.get_transformed_position();
                const node = a.get_theme_node?.();
                const m = node ? ['left', 'right'].map(sd => node.get_margin(St.Side[sd.toUpperCase()])) : [];
                return `${a.constructor.name}.${a.style_class ?? ''} x=${Math.round(x)} w=${Math.round(a.width)} margin=${m}`;
            };
            log('INFO', `bannerBin ${describe(bin)} align=${Main.messageTray.bannerAlignment}`);
            for (const c of bin.get_children())
                log('INFO', `banner child ${describe(c)}`);
        }
        await shot('notification');
        await sleep(5000);
        // Every glass layer on screen, to spot surfaces drawn twice.
        const glassLayers = label => {
            const walk = a => [a, ...a.get_children().flatMap(walk)];
            for (const g of walk(global.stage).filter(a => a.mapped && a.get_paint_opacity() > 0 &&
                /BackdropGlass|GlassActor|LiquidGlass/.test(a.constructor.name))) {
                const [x, y] = g.get_transformed_position();
                const regions = g._regions?.length ?? g._renderer?._regionCount ?? '?';
                log('INFO', `${label}: ${g.constructor.name}(${g.name ?? ''}) parent=${g.get_parent()?.constructor.name}(${g.get_parent()?.name ?? ''}) ` +
                    `at ${Math.round(x)},${Math.round(y)} ${Math.round(g.width)}x${Math.round(g.height)} regions=${regions}`);
                const u = g._renderer?.uniforms?.values;
                if (u)
                    log('INFO', `${label}:   tint=${u.get('tint_strength')} rgb=${[u.get('tint_r'), u.get('tint_g'), u.get('tint_b')]} ` +
                        `brightness=${u.get('brightness')} contrast=${u.get('contrast')} saturation=${u.get('saturation')} ` +
                        `multi=${u.get('multi_region_mode')} regions=${u.get('region_count')} highlight=${u.get('highlight_backdrop_color')} ` +
                        `base=${g._renderer?.uniforms?._pendingUniformArrays?.get('region_base_strength')?.slice(0, 6)}`);
            }
        };
        // Opaque/translucent CSS backgrounds painted on top of the glass.
        const painted = (label, root) => {
            const walk = a => [a, ...a.get_children().flatMap(walk)];
            for (const a of walk(root).filter(a => a.mapped && a instanceof St.Widget)) {
                const c = a.get_theme_node().get_background_color();
                if (c.alpha > 0 && a.width * a.height > 2000)
                    log('INFO', `${label} bg: ${a.constructor.name}.${a.style_class ?? ''}#${a.name ?? ''} ` +
                        `rgba(${c.red},${c.green},${c.blue},${(c.alpha / 255).toFixed(2)}) ${Math.round(a.width)}x${Math.round(a.height)}`);
            }
        };
        // FG_TEST_FLATBG=1: an even grey behind everything, so surfaces can be
        // compared without the wallpaper's light and dark areas.
        let flat = null;
        if (GLib.getenv('FG_TEST_FLATBG')) {
            flat = new St.Widget({x: 0, y: 0, width: 1920, height: 1080, style: `background-color: ${GLib.getenv('FG_TEST_FLATBG_COLOR') ?? 'rgb(60,60,60)'};`});
            global.window_group.add_child(flat);
            await sleep(800);
        }
        Main.panel.toggleQuickSettings(); await sleep(1200);
        if (flat)
            await shot('flat-control-center');
        glassLayers('control-center');
        painted('control-center', Main.layoutManager.uiGroup);
        Main.panel.closeQuickSettings(); await sleep(600);
        if (GLib.getenv('FG_TEST_MOTION')) {
            Main.panel.toggleQuickSettings(); await sleep(90);
            await shot('motion-control-center');
            await sleep(1200);
            Main.panel.closeQuickSettings(); await sleep(800);
            Main.panel.toggleCalendar(); await sleep(90);
            await shot('motion-notification-center');
            await sleep(1200);
            Main.panel.closeCalendar(); await sleep(800);
            await sleep(8000); // let earlier banners finish
            Main.notify('Spring test', 'Banner opening');
            await sleep(140);
            await shot('motion-banner');
            await sleep(6000);
            const osdIcon = Gio.ThemedIcon.new('audio-volume-high-symbolic');
            Main.osdWindowManager.showAll(osdIcon, 'Volume', 0.8, 1);
            await sleep(90);
            await shot('motion-osd');
            await sleep(3000);
        }
        Main.panel.toggleCalendar(); await sleep(1500);
        glassLayers('notification-center');
        painted('notification-center', Main.layoutManager.uiGroup);
        if (flat) {
            await shot('flat-notification-center');
            Main.panel.closeCalendar(); await sleep(600);
            flat.destroy();
            Main.panel.toggleCalendar(); await sleep(1500);
        }
        await shot('notification-center');
        Main.panel.closeCalendar(); await sleep(600);
        log('INFO', `screenshots written to ${shotDir}`);
        return;
    }

    if (CONTROL) {
        await sleep(Math.max(0, duration - (GLib.get_monotonic_time() - started) / 1000));
        return;
    }
    const master = settingsFor(SCHEMAS[0]);

    // 2b. The preferences window (separate GTK process) opens and builds.
    try {
        const findPrefs = () => global.display.list_all_windows()
            .find(w => (w.get_title() ?? '').includes('Fluid Glass') || w.get_gtk_application_id?.() === 'org.gnome.Shell.Extensions');
        Main.extensionManager.openExtensionPrefs(UUID, '', {});
        let win = null;
        for (let i = 0; i < 40 && !win; i++) {
            await sleep(500);
            win = findPrefs();
        }
        check(Boolean(win), `preferences window opened (${win?.get_title() ?? 'none'})`);
        await sleep(3000); // let every page build
        win?.delete(global.get_current_time());
        await sleep(1000);
    } catch (e) { failures++; log('FAIL', `preferences: ${e}`); }

    // 2c. Presets from the top-bar Fluid Glass menu write the shared values.
    const topbarSettings = settingsFor(SCHEMAS[1]);
    try {
        topbarSettings.set_boolean('show-fluid-glass-menu', true); // off by default
        await sleep(1500);
        const glassMenu = Object.values(Main.panel.statusArea).find(i => i?._presetItems instanceof Map);
        check(Boolean(glassMenu), 'top-bar Fluid Glass menu present');
        if (glassMenu) {
            const glassSettings = settingsFor(SCHEMAS[2]);
            const masterSettings = settingsFor(SCHEMAS[0]);
            for (const [id, item] of glassMenu._presetItems) {
                item.emit('activate', null);
                await sleep(300);
                check(masterSettings.get_string('glass-preset') === id, `preset ${id} applied from top-bar menu`);
            }
            const ps = await import(`file://${Main.extensionManager.lookup(UUID).path}/core/presets.js`);
            const neon = ps.PRESETS.find(p => p.id === 'electric-neon');
            check(Math.abs(glassSettings.get_double('menu-saturation') - neon.material.saturation) < 1e-6,
                'top-bar menu and Settings use the same preset values');
            masterSettings.reset('glass-preset');
            masterSettings.reset('accent-color');
            for (const k of glassSettings.settings_schema.list_keys())
                glassSettings.reset(k);
            await sleep(1000);
        }
    } catch (e) { failures++; log('FAIL', `top-bar presets: ${e}\n${e.stack}`); }
    topbarSettings.reset('show-fluid-glass-menu');
    await sleep(1000);

    // 3. Master subsystem toggles.
    for (const key of ['enable-dock', 'enable-glass-shaders', 'enable-topbar']) {
        try {
            master.set_boolean(key, false); await sleep(1500);
            master.set_boolean(key, true); await sleep(2000);
            ({state, error} = extState());
            check(state === 1, `toggle ${key} off/on keeps extension ACTIVE ${error}`);
        } catch (e) { failures++; log('FAIL', `toggle ${key}: ${e}`); }
    }

    // 4. Fuzz every key of every schema.
    for (const id of SCHEMAS) {
        const s = settingsFor(id);
        let changed = 0;
        for (const key of s.settings_schema.list_keys()) {
            if (SKIP_KEYS.has(key) || (id === SCHEMAS[0] && key.startsWith('enable-')))
                continue;
            const schemaKey = s.settings_schema.get_key(key);
            const cur = s.get_value(key);
            const alt = altValue(schemaKey, cur);
            if (!alt) continue;
            try {
                s.set_value(key, alt);
                await sleep(25);
                s.reset(key);
                await sleep(10);
                changed++;
            } catch (e) {
                failures++; log('FAIL', `fuzz ${id}::${key}: ${e}`);
            }
        }
        await sleep(1500);
        ({state, error} = extState());
        check(state === 1, `fuzzed ${changed} keys of ${id}; extension still ACTIVE ${error}`);
    }

    // 5. Disable/enable cycles must not leak actors or panel items.
    await sleep(1500);
    const baseActors = countActors();
    const basePanel = panelChildren();
    Main.extensionManager.disableExtension(UUID);
    await sleep(2000);
    ({state} = extState());
    check(state === 2, `extension disables (state=${state})`);
    const disabledActors = countActors();
    const census = () => {
        const counts = {};
        const walkAll = a => [a, ...a.get_children().flatMap(walkAll)];
        for (const a of walkAll(global.stage)) {
            const k = `${a.constructor.name}.${a.style_class ?? ''}#${a.name ?? ''}`;
            counts[k] = (counts[k] ?? 0) + 1;
        }
        return counts;
    };
    const disabledKinds = census();
    log('INFO', `actors: enabled=${baseActors} disabled=${disabledActors}`);
    for (let i = 0; i < 3; i++) {
        Main.extensionManager.enableExtension(UUID);
        await sleep(3000);
        Main.extensionManager.disableExtension(UUID);
        await sleep(2000);
    }
    const afterActors = countActors();
    if (afterActors > disabledActors + 2) {
        const now = census();
        const extra = Object.fromEntries(Object.entries(now).filter(([k, n]) => n > (disabledKinds[k] ?? 0))
            .map(([k, n]) => [k, n - (disabledKinds[k] ?? 0)]));
        log('INFO', `left over: ${JSON.stringify(extra)}`);
    }
    check(afterActors <= disabledActors + 2,
        `no actor leak over 3 enable/disable cycles (before=${disabledActors} after=${afterActors})`);
    Main.extensionManager.enableExtension(UUID);
    await sleep(3000);
    ({state, error} = extState());
    check(state === 1, `re-enabled after cycles ${error}`);
    check(panelChildren() === basePanel, `panel layout restored (${basePanel} -> ${panelChildren()})`);

    // Dock icon colour effects construct (they are only made when the user
    // picks tint or monochrome, so the fuzz above may not reach them).
    {
        const dir = Main.extensionManager.lookup(UUID).dir;
        const fx = await import(dir.resolve_relative_path('dock/effects/colorEffect.js').get_uri());
        for (const [kind, make] of [['tint', fx.createTintEffect], ['monochrome', fx.createMonochromeEffect]]) {
            const effect = make([1, 0, 0, 0.6]);
            check(effect instanceof Clutter.ShaderEffect && effect.get_enabled(), `dock ${kind} icon effect constructs`);
        }
    }

    // Lock screen: only the visual subsystems keep running while locked.
    if (Main.screenShield) {
        const subs = () => Main.extensionManager.lookup(UUID)?.stateObj?._subsystems ?? {};
        Main.screenShield.lock(false);
        await sleep(3000);
        ({state, error} = extState());
        check(Main.sessionMode.isLocked && state === 1, `stays ACTIVE on the lock screen ${error}`);
        check(!subs().dock?.instance, 'dock is stopped while locked');
        check(Boolean(subs().glass?.instance), 'glass keeps running while locked');
        Main.screenShield.deactivate(false);
        await sleep(3000);
        check(!Main.sessionMode.isLocked && Boolean(subs().dock?.instance), 'dock restarts after unlock');
    } else {
        log('INFO', 'no screen shield in this session; lock test skipped');
    }

    // Leave the shell running until the requested duration so late timers fire.
    const elapsed = (GLib.get_monotonic_time() - started) / 1000;
    if (elapsed < duration) await sleep(duration - elapsed);

    // Disable before shutdown so teardown problems are attributed to us.
    Main.extensionManager.disableExtension(UUID);
    await sleep(2000);
}

export default class TestDriver extends Extension {
    enable() {
        if (suiteStarted)
            return;
        suiteStarted = true;
        const go = () => runSuite()
            .catch(e => { failures++; log('FAIL', `suite crashed: ${e}\n${e.stack}`); })
            .finally(() => {
                log('DONE', `failures=${failures}`);
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
                    global.context.terminate?.() ?? Clutter.main_quit?.();
                    return GLib.SOURCE_REMOVE;
                });
            });
        if (Main.layoutManager._startingUp)
            Main.layoutManager.connect('startup-complete', go);
        else
            go();
    }

    disable() {}
}
