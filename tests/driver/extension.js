// Scripted end-to-end test for Fluid Glass, run inside a headless GNOME Shell
// by tests/run-headless.sh. Every result is logged with an [FG-TEST] prefix.
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {runSmoothness} from './smoothness.js';
import {runLoad} from './load.js';
import {runContrast} from './contrast.js';

const UUID = 'fluid-glass@pardhu0547s.github.io';
const SCHEMAS = [
    'org.gnome.shell.extensions.fluid-glass',
    'org.gnome.shell.extensions.fluid-glass.topbar',
    'org.gnome.shell.extensions.fluid-glass.glass',
    'org.gnome.shell.extensions.fluid-glass.dock',
];
// Keys whose change would legitimately tear the session down or that only
// carry messages; everything else gets fuzzed.
const SKIP_KEYS = new Set();

const log = (kind, msg) => console.log(`[FG-TEST] ${kind} ${msg}`);
const sleep = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));

let failures = 0;
let suiteStarted = false; // disabling Fluid Glass re-enables this driver
const CONTROL = GLib.getenv('FG_TEST_CONTROL') === '1';
// FG_TEST_PART=stress|ui: only the settings/cycle stress checks, or only the
// others, so the two can run side by side; contrast: only the measured text
// contrast (contrast.js). Unset: stress and ui, in one session.
const PART = GLib.getenv('FG_TEST_PART') ?? '';
const STRESS = PART !== 'ui', UI = PART !== 'stress';
// Whether a widget still exists (touching a destroyed one logs an error).
const _toString = GObject.Object.prototype.toString;
function alive(a) {
    return Boolean(a) && a instanceof GObject.Object && !/\((DISPOSED|FINALIZED)\)/.test(_toString.call(a));
}

function check(cond, what) {
    if (cond) {
        log('PASS', what);
    } else {
        failures++;
        log('FAIL', what);
    }
}

function walkTree(actor, out = []) {
    out.push(actor);
    for (const child of actor.get_children())
        walkTree(child, out);
    return out;
}

// Counts actors on stage, leaving out GNOME's Wi-Fi network rows: GNOME adds
// and removes them by itself as nearby networks appear, which is not a leak.
function countActors(actor = global.stage) {
    if (actor.constructor?.name === 'NMWirelessNetworkItem')
        return 0;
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

// ---------------------------------------------------------------------------
// FG_TEST_AUDIT=1: open every surface Fluid Glass should decorate and report,
// for each, whether new glass appeared and how it animated when opening.
const isGlass = a => /BackdropGlass|GlassActor|LiquidGlass/.test(a.constructor?.name ?? '');
const walk = (a, out = []) => { out.push(a); for (const c of a.get_children()) walk(c, out); return out; };
const shownGlass = () => new Set(walk(global.stage).filter(a => isGlass(a) && a.mapped && a.get_paint_opacity() > 0));

function chain(actor) {
    const out = [];
    for (let a = actor; a && a !== global.stage; a = a.get_parent())
        out.push(a);
    return out;
}

// Stage rect of the glass shape a BackdropGlass draws (null for tiled glass).
function glassRect(g) {
    const geom = g._renderer?.geometry;
    if (!geom || geom.multiRegion || !geom.rect)
        return null;
    const [gx, gy] = g.get_transformed_position();
    const [x, y, w, h] = geom.rect;
    return [gx + x, gy + y, w, h];
}

async function screenshot(path) {
    const file = Gio.File.new_for_path(path);
    const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
    await new Promise(r => new Shell.Screenshot().screenshot(false, stream, (o, res) => {
        try { o.screenshot_finish(res); } catch (_e) { /* the run goes on without this picture */ }
        stream.close(null);
        r();
    }));
}

// Samples scale/opacity/translation of the surface (its parents and the
// widgets inside it) while it opens, which glass appears, how far the glass
// shape trails the content, and (with FG_TEST_SHOTS) the text contrast.
async function measure(name, open, getActor, close) {
    const before = shownGlass();
    const seen = new Set();
    let actor = null;
    const frames = [];
    const trail = new Map(); // glass -> [[content rect, glass rect], ...]
    let wasShown = false;
    try {
        await open();
    } catch (e) {
        log('INFO', `AUDIT ${name}: could not open (${e.message})`);
        return;
    }
    for (let i = 0; i < 30; i++) {
        actor ??= getActor();
        if (alive(actor) && actor.mapped) {
            wasShown = true;
            const inside = walk(actor).filter(a => a.mapped).slice(0, 400);
            const all = [...chain(actor), ...inside];
            frames.push({
                s: Math.min(...all.map(a => Math.min(a.scale_x, a.scale_y))),
                o: actor.get_paint_opacity(),
                t: chain(actor).reduce((m, a) => Math.max(m, Math.abs(a.translation_x) + Math.abs(a.translation_y)), 0),
            });
            // Every widget's rect this frame, to find later which one the
            // glass wraps.
            const rects = new Map();
            for (const a of [actor, ...inside]) {
                const e = a.get_transformed_extents();
                rects.set(a, [e.origin.x, e.origin.y, e.size.width, e.size.height]);
            }
            for (const g of shownGlass()) {
                if (before.has(g))
                    continue;
                const r = glassRect(g);
                if (r && r.every(Number.isFinite)) {
                    if (!trail.has(g))
                        trail.set(g, []);
                    trail.get(g).push([rects, r]);
                }
            }
        }
        if (i % 5 === 4)
            for (const g of shownGlass()) if (!before.has(g)) seen.add(g);
        await sleep(16);
    }
    await sleep(300);
    for (const g of shownGlass()) if (!before.has(g)) seen.add(g);
    let motion = 'none';
    if (frames.length) {
        const smin = Math.min(...frames.map(f => f.s));
        const ds = Math.max(...frames.map(f => f.s)) - smin;
        const dop = Math.max(...frames.map(f => f.o)) - Math.min(...frames.map(f => f.o));
        const dt = Math.max(...frames.map(f => f.t)) - Math.min(...frames.map(f => f.t));
        const parts = [];
        if (ds > 0.02) parts.push(`scale ${smin.toFixed(2)}→1`);
        if (dop > 20) parts.push('fade');
        if (dt > 2) parts.push('slide');
        motion = parts.join('+') || 'none';
    } else {
        motion = wasShown ? 'none' : 'NOT SHOWN';
    }
    // Glass lag: how far the glass centre and size stray from the content's,
    // relative to how they sit once settled (the glass is padded).
    let lag = null;
    const best = [...trail.values()].sort((a, b) => b.length - a.length)[0];
    if (best && best.length > 3) {
        // The wrapped widget: the one whose settled rect best matches the
        // settled glass (the glass is padded, so compare centres and sizes).
        const [lastRects, g0] = best[best.length - 1];
        const fit = c => Math.hypot((g0[0] + g0[2] / 2) - (c[0] + c[2] / 2), (g0[1] + g0[3] / 2) - (c[1] + c[3] / 2)) +
            Math.abs((g0[2] - c[2]) - 40) + Math.abs((g0[3] - c[3]) - 40);
        let target = null, score = Infinity;
        for (const [a, c] of lastRects) {
            const v = fit(c);
            if (v < score) { score = v; target = a; }
        }
        const c0 = lastRects.get(target);
        const dx0 = (g0[0] + g0[2] / 2) - (c0[0] + c0[2] / 2), dy0 = (g0[1] + g0[3] / 2) - (c0[1] + c0[3] / 2);
        const dw0 = g0[2] - c0[2], dh0 = g0[3] - c0[3];
        lag = Math.max(...best.filter(([rects]) => rects.has(target)).map(([rects, g]) => {
            const c = rects.get(target);
            return Math.hypot((g[0] + g[2] / 2) - (c[0] + c[2] / 2) - dx0, (g[1] + g[3] / 2) - (c[1] + c[3] / 2) - dy0) +
                Math.abs((g[2] - c[2]) - dw0) + Math.abs((g[3] - c[3]) - dh0);
        }));
    }
    const shot = GLib.getenv('FG_TEST_SHOTS');
    if (shot && alive(actor) && actor.mapped) {
        const base = `${shot}/audit-${name.replace(/[^a-z0-9]+/gi, '-')}`;
        await screenshot(`${base}.png`);
        // Same picture without the text, to measure what the text sits on.
        const labels = walk(actor).filter(a => a instanceof St.Label && a.mapped && a.text?.trim() && a.get_paint_opacity() > 30);
        const info = labels.map(l => {
            const e = l.get_transformed_extents();
            const c = l.get_theme_node().get_foreground_color();
            return {x: Math.round(e.origin.x), y: Math.round(e.origin.y), w: Math.round(e.size.width), h: Math.round(e.size.height),
                r: c.red, g: c.green, b: c.blue, text: l.text.slice(0, 24)};
        });
        const saved = labels.map(l => l.opacity);
        labels.forEach(l => { l.opacity = 0; });
        await sleep(60);
        await screenshot(`${base}.bg.png`);
        labels.forEach((l, i) => { if (alive(l)) l.opacity = saved[i]; });
        log('INFO', `LABELS ${name} ${JSON.stringify(info)}`);
    }
    log('INFO', `AUDIT ${name.padEnd(28)} glass=${seen.size ? `yes(${seen.size})` : 'NO '} motion=${motion}${lag === null ? '' : ` lag=${lag.toFixed(1)}px`} blur=${[...seen].map(g => `${g._renderer?.blur?.radius ?? '?'}`).join('/')} tint=${[...seen].map(g => (g._renderer?._baseTint ?? -1).toFixed?.(2)).join('/')}`);
    // The Notification Center slides in from the right, like macOS; the rest
    // open with the spring. Applications zooms in from too large, which has its
    // own check.
    const wanted = { 'notification-center': 'slide', 'launcher:applications': 'fade' }[name] ?? 'scale';
    const opens = motion.includes(wanted);
    check(seen.size > 0 && opens, `${name}: has glass and opens with its animation (${motion})`);
    try {
        await close?.();
    } catch (_e) { /* already closed */ }
    await sleep(700);
}

// Tray icons from other apps (StatusNotifierItem, shown by Ubuntu's
// AppIndicator extension): each must sit centred in its highlight, with the
// same padding as Fluid Glass's own icons.
async function checkTrayIcons() {
    const here = Main.extensionManager.lookup('fg-test-driver@local')?.path;
    if (!Main.extensionManager.lookup('ubuntu-appindicators@ubuntu.com') || !here)
        return;
    // A theme icon; one with a blank label; one shipped as an image file
    // (as Claude and other Electron apps do).
    for (const args of [['software-update-available', '', '', 'Passive'], ['view-refresh-symbolic', ''], ['starred-symbolic', ' '], ['fake_status_icon', '', `${here}/tray-theme`]])
        GLib.spawn_async(null, ['gjs', '-m', `${here}/fake-tray-icon.js`, ...args], null, GLib.SpawnFlags.SEARCH_PATH, null);
    let trays = [];
    for (let i = 0; i < 40 && trays.length < 3; i++) {
        await sleep(250);
        trays = Object.entries(Main.panel.statusArea)
            .filter(([name, b]) => name.includes('StatusNotifierItem') && b?.visible && b.mapped)
            .map(([, b]) => b);
    }
    check(trays.length >= 3, `tray icons from other apps shown (${trays.length})`);
    const hidden = Object.entries(Main.panel.statusArea).filter(([n, b]) => n.includes('StatusNotifierItem') && !(b?.visible && b.mapped));
    for (const [n, b] of hidden) {
        const c = b.get_parent();
        log('INFO', `TRAY hidden ${n} button.visible=${b.visible} w=${b.width} container.visible=${c?.visible} cw=${c?.width}`);
        check(!c?.visible || c.width === 0 || !b.visible, 'a switched-off tray icon takes no space');
    }
    const own = Object.values(Main.panel.statusArea).find(b => b?.has_style_class_name?.('fluid-glass-status-button') && b.visible);
    const ownW = own ? own.width - (own.get_first_child()?.width ?? 0) : null;
    for (const b of trays) {
        b.add_style_pseudo_class('checked');
        await sleep(200);
        const icon = b._icon;
        const [bx] = b.get_transformed_position();
        const [ix] = icon.get_transformed_position();
        const left = ix - bx, right = bx + b.width - (ix + icon.width);
        const pad = b.width - icon.width;
        log('INFO', `TRAY ${icon.icon_name ?? icon.gicon?.to_string?.() ?? '?'} button=${b.width.toFixed(0)} icon=${icon.width.toFixed(0)} left=${left.toFixed(1)} right=${right.toFixed(1)} own-padding=${ownW?.toFixed?.(0)} box=${b._box?.width?.toFixed?.(0)} children=${b._box?.get_n_children?.()}`);
        check(Math.abs(left - right) <= 2, `tray icon centred in its highlight (left ${left.toFixed(1)} / right ${right.toFixed(1)})`);
        if (ownW !== null)
            check(Math.abs(pad - ownW) <= 4, `tray icon padding matches Fluid Glass icons (${pad.toFixed(0)} vs ${ownW.toFixed(0)})`);
        const shot = GLib.getenv('FG_TEST_SHOTS');
        if (shot)
            await screenshot(`${shot}/tray-${trays.indexOf(b)}.png`);
        b.remove_style_pseudo_class('checked');
    }
}

// A menu from another extension (like Wi-Fi Hotspot Router's device rows: a
// long name and two buttons) must fit its content, not a fixed width.
async function checkAppMenus() {
    const PanelMenu = await import('resource:///org/gnome/shell/ui/panelMenu.js');
    const PopupMenu = await import('resource:///org/gnome/shell/ui/popupMenu.js');
    const button = new PanelMenu.Button(0.5, 'fg-test-app-menu', false);
    button.add_child(new St.Icon({icon_name: 'network-wireless-hotspot-symbolic', style_class: 'system-status-icon'}));
    const row = new PopupMenu.PopupBaseMenuItem({activate: false, can_focus: false});
    const labels = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true});
    const name = new St.Label({text: 'Ioniq-Phone-of-Someone'});
    labels.add_child(name);
    labels.add_child(new St.Label({text: '10.42.0.123'}));
    row.add_child(labels);
    for (const text of ['Rename', 'Block'])
        row.add_child(new St.Button({style_class: 'button', child: new St.Label({text})}));
    button.menu.addMenuItem(row);
    Main.panel.addToStatusArea('fg-test-app-menu', button);
    await sleep(1500);
    const topbar = settingsFor(SCHEMAS[1]);
    const fits = () => {
        const [, natural] = name.get_preferred_width(-1);
        return name.width + 0.5 >= natural;
    };
    button.menu.open(false);
    await sleep(800);
    const styled = button.menu.box.has_style_class_name('fluid-glass-extra-status-menu-content');
    check(styled && fits(), `another app's menu fits its content (name ${name.width.toFixed(0)}px, menu ${button.menu.box.width.toFixed(0)}px)`);
    if (GLib.getenv('FG_TEST_SHOTS'))
        await screenshot(`${GLib.getenv('FG_TEST_SHOTS')}/app-menu.png`);
    const before = button.menu.box.width;
    topbar.set_int('app-menu-min-width', 480);
    await sleep(800);
    check(button.menu.box.width >= 470, `App Menu Width setting applies (${before.toFixed(0)} -> ${button.menu.box.width.toFixed(0)}px)`);
    topbar.reset('app-menu-min-width');
    button.menu.close(false);
    await sleep(300);
    button.destroy();
}

async function runAudit() {
    const ModalDialog = await import('resource:///org/gnome/shell/ui/modalDialog.js');
    const Dialog = await import('resource:///org/gnome/shell/ui/dialog.js');
    const WorkspaceSwitcherPopup = await import('resource:///org/gnome/shell/ui/workspaceSwitcherPopup.js');
    const AltTab = await import('resource:///org/gnome/shell/ui/altTab.js');
    const MessageTray = await import('resource:///org/gnome/shell/ui/messageTray.js');
    Main.overview.hide();
    await sleep(1500);

    // Top-bar menus and Control Center.
    for (const [name, button] of Object.entries(Main.panel.statusArea)) {
        const menu = button?.menu;
        const ncActive = Boolean(Main.extensionManager.lookup(UUID)?.stateObj?._subsystems?.topbar?.instance?._notificationCenter);
        if (!menu?.open || menu.constructor.name === 'PopupDummyMenu' || !button.visible || !button.mapped || (name === 'dateMenu' && ncActive) ||
            (name.includes('StatusNotifierItem') && menu.isEmpty?.()))
            continue;  // (a button without a real menu, like the app title, is skipped)
        await measure(`panel:${name}`, () => menu.open(true), () => menu.actor, () => menu.close());
    }

    // Notification Center (opens through Fluid Glass's own code).
    const nc = Main.extensionManager.lookup(UUID)?.stateObj?._subsystems?.topbar?.instance?._notificationCenter;
    if (nc)
        await measure('notification-center', () => nc.open(), () => nc._column ?? null, () => nc.close());

    // Notification banner.
    await measure('notification', () => {
        const source = new MessageTray.Source({title: 'Audit', iconName: 'dialog-information-symbolic'});
        Main.messageTray.add(source);
        source.addNotification(new MessageTray.Notification({source, title: 'Fluid Glass audit', body: 'Banner'}));
    }, () => Main.messageTray._bannerBin?.get_first_child() ?? null, () => Main.messageTray._hideNotification?.(true));

    // Volume pop-up.
    await measure('osd', () => Main.osdWindowManager.showAll(Gio.ThemedIcon.new('audio-volume-medium-symbolic'), 'Volume', 0.5, 1),
        () => Main.osdWindowManager._osdWindows?.find(w => w.visible) ?? null);

    // Dialogs.
    let dialog = null;
    await measure('dialog:generic', () => {
        dialog = new ModalDialog.ModalDialog();
        dialog.contentLayout.add_child(new Dialog.MessageDialogContent({title: 'Audit dialog', description: 'Glass check'}));
        dialog.addButton({label: 'OK', action: () => dialog.close()});
        dialog.open();
    }, () => dialog?.dialogLayout ?? null, () => dialog?.close());
    await measure('dialog:run (Alt+Finish)', () => Main.openRunDialog(),
        () => Main.layoutManager.modalDialogGroup.get_children().find(c => c.visible) ?? null,
        () => Main.layoutManager.modalDialogGroup.get_children().forEach(c => c._delegate?.close?.() ?? c.close?.()));

    // Desktop (background) right-click menu.
    const bgActor = walk(Main.layoutManager._backgroundGroup).find(a => a._backgroundMenu);
    if (bgActor)
        await measure('desktop:right-click', () => bgActor._backgroundMenu.open(true), () => bgActor._backgroundMenu.actor, () => bgActor._backgroundMenu.close());

    // Text-field right-click menu (overview search entry).
    const entry = Main.overview.searchEntry ?? Main.overview._overview?.controls?._searchEntry;
    if (entry?.menu) {
        await measure('entry:right-click', async () => { Main.overview.show(); await sleep(900); entry.menu.open(true); },
            () => entry.menu.actor, async () => { entry.menu.close(); Main.overview.hide(); await sleep(800); });
    }

    // Dock icon right-click menu (GNOME's app menu, created on first use).
    const dockRoot = walk(global.stage).find(a => a.name === 'dashtodockContainer' && a.mapped);
    const dockIcon = dockRoot ? walk(dockRoot).find(a => typeof a.popupMenu === 'function' && a.app && a.mapped) : null;
    if (dockIcon) {
        await measure('dock:right-click', () => dockIcon.popupMenu(), () => dockIcon._menu?.actor ?? null, () => dockIcon._menu?.close());
    } else {
        log('INFO', 'AUDIT dock:right-click: no dock app icon found');
    }

    // Workspace switcher pop-up.
    let wsPopup = null;
    await measure('workspace-switcher', () => {
        wsPopup = new WorkspaceSwitcherPopup.WorkspaceSwitcherPopup();
        wsPopup.display(global.workspace_manager.get_active_workspace_index());
    }, () => (alive(wsPopup) ? wsPopup : null), () => alive(wsPopup) && wsPopup.destroy());

    // Fluid Glass launchers.
    const ext = Main.extensionManager.lookup(UUID);
    const lwMod = await import(`file://${ext.path}/glass/surfaces/launchWindowManager.js`);
    const lcMod = await import(`file://${ext.path}/glass/surfaces/launcherManager.js`);
    const lw = lwMod.LaunchWindow.instance;
    if (lw) {
        await measure('launcher:applications', () => Main.overview.showApps(), () => lw._root ?? null, async () => {});
        const tile = lw._root ? walk(lw._root).find(a => a.has_style_class_name?.('lw-app-tile') && a.mapped) : null;
        const app = Shell.AppSystem.get_default().get_installed().map(i => Shell.AppSystem.get_default().lookup_app(i.get_id())).find(Boolean);
        if (tile && app)
            await measure('launcher:right-click', () => lw._openAppContextMenu(tile, app, 0, [app]), () => lw._activeMenu ?? null, () => lw._closeActiveMenu());
        // Like Launchpad: the window comes to rest from slightly too large
        // around its centre, and goes back the same way.
        lw.close(true);
        const path = [];
        const frame = global.stage.connect('after-update', () => {
            const panel = lw._panel;
            if (!panel?.mapped || !lw._opening)
                return;
            const e = panel.get_transformed_extents();
            path.push({scale: panel.scale_x, opacity: lw._root.opacity, x: e.origin.x + e.size.width / 2, y: e.origin.y + e.size.height / 2});
        });
        lw.open();
        await sleep(500);
        for (let i = 0; i < 30 && lw._opening?.running; i++)
            await sleep(100);
        await sleep(100);
        const opened = path.length;
        const rest = path.at(-1);
        lw.close();
        await sleep(700);
        global.stage.disconnect(frame);
        const [first, last] = [path[0], path.at(-1)];
        const drift = Math.max(...path.map(f => Math.hypot(f.x - rest.x, f.y - rest.y)));
        check(first?.scale > 1.08 && first.opacity < 150 && rest.scale === 1 && rest.opacity === 255 && last.scale > 1.1 &&
            last.opacity < 60 && drift < 1 && lw._root === null,
        `Applications zooms in and out around its centre (scale ${first?.scale.toFixed(2)}→${rest?.scale.toFixed(2)}→${last?.scale.toFixed(2)}, opacity ${first?.opacity}→${rest?.opacity}→${last?.opacity}, drift ${drift.toFixed(1)}px, ${opened} + ${path.length - opened} frames, closed: ${lw._root === null})`);
        // Preparing the window after login is invisible, lets clicks through,
        // cleans up, and gives way to a real opening.
        const prepared = async () => {
            lw._prepareWhenQuiet();
            for (let i = 0; i < 40 && !lw._preparing; i++)
                await sleep(100);
            return lw._preparing;
        };
        const began = await prepared();
        await sleep(100);
        const under = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, global.stage.width / 2, global.stage.height / 2);
        const unseen = lw._root?.mapped && lw._root.opacity === 0 && !lw._root.contains(under) && !lw.isOpen() && Main.modalCount === 0;
        for (let i = 0; i < 40 && lw._prepareId; i++)
            await sleep(100);
        const cleaned = !lw._root && !lw._preparing && !lw._prepareId;
        const again = await prepared();
        lw.open();
        await sleep(900);
        const gaveWay = again && lw.isOpen() && lw._root.opacity === 255 && !lw._prepareId;
        lw.close(true);
        check(began && unseen && cleaned && gaveWay,
            `Applications is prepared out of sight (began ${began}, unseen ${unseen}, cleaned up ${cleaned}, gives way ${gaveWay})`);
        // A mouse wheel notch over the grid turns the page, and back. A 2x2
        // grid makes sure there is more than one page.
        const lwSettings = settingsFor(SCHEMAS[2]);
        lwSettings.set_int('launchwindow-columns', 2);
        lwSettings.set_int('launchwindow-rows', 2);
        await sleep(600);
        if (!lw._root?.mapped)
            Main.overview.showApps();
        await sleep(1200);
        const nPages = lw._nPages ?? 0;
        if (lw._root?.mapped && nPages > 1) {
            // Drive the page view's wheel controller directly: injected
            // pointer events are unreliable here (the Ubuntu layout's dock
            // barrier holds a virtual pointer at the screen edge). The real
            // bug was the controller's axis flags, so check those too.
            const pageScroll = walk(lw._root).find(x => x.has_style_class_name?.('lw-page-scroll'));
            const sc = pageScroll?.get_parent().get_actions().find(x => x instanceof Clutter.ScrollController);
            const F = Clutter.ScrollControllerFlags;
            const axes = sc ? (sc.flags & (F.SCROLL_VERTICAL | F.SCROLL_HORIZONTAL)) : 0;
            const before = lw._currentPage;
            sc?.emit('scroll', null, Clutter.ScrollSource.WHEEL, 0, 1);
            await sleep(400);
            const down = lw._currentPage;
            sc?.emit('scroll', null, Clutter.ScrollSource.WHEEL, 0, -1);
            await sleep(400);
            check(Boolean(sc) && axes === (F.SCROLL_VERTICAL | F.SCROLL_HORIZONTAL) &&
                down === before + 1 && lw._currentPage === before,
            `mouse wheel turns the Applications pages (axes ${axes}, ${before} -> ${down} -> ${lw._currentPage} of ${nPages})`);
            // Two fingers on the touchpad, as real events: they have to get
            // past the wheel controller to the swipe tracker.
            const touchpad = global.stage.context.get_backend().get_default_seat()
                .create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
            const Finish = Clutter.ScrollFinishFlags;
            const swipe = async dx => {
                const [x, y] = pageScroll.get_transformed_position(), [w, h] = pageScroll.get_transformed_size();
                // The barrier at the screen's edge can hold the first move back.
                const away = () => {
                    const [px, py] = global.get_pointer();
                    return Math.hypot(px - x - w / 2, py - y - h / 2) > 2;
                };
                for (let i = 0; i < 5 && away(); i++) {
                    touchpad.notify_absolute_motion(GLib.get_monotonic_time(), x + w / 2, y + h / 2);
                    await sleep(200);
                }
                for (let i = 0; i < 24; i++) {
                    touchpad.notify_scroll_continuous(GLib.get_monotonic_time(), dx, 0, Clutter.ScrollSource.FINGER, Finish.NONE);
                    await sleep(12);
                }
                touchpad.notify_scroll_continuous(GLib.get_monotonic_time(), 0, 0, Clutter.ScrollSource.FINGER, Finish.HORIZONTAL | Finish.VERTICAL);
                await sleep(700);
                return lw._currentPage;
            };
            const right = await swipe(10), left = await swipe(-10);
            check(right === before + 1 && left === before,
                `a two-finger swipe turns the Applications pages (${before} -> ${right} -> ${left})`);
            // Only the page on screen is built when the window opens. Going to
            // another shows its apps at once; the rest follow by themselves.
            lw._rebuildGrid();
            const built = () => lw._pages.map(page => page.box.get_n_children() > 0);
            const atOpen = built();
            lw._goToPage(nPages - 1);
            const atTurn = built();
            await sleep(300 * nPages);
            check(atOpen.filter(Boolean).length === 1 && atOpen[before] && atTurn[nPages - 1] &&
                built().every(Boolean) && lw._tiles.every((tile, i) => tile?.index === i) &&
                Object.keys(lw._tiles).length === lw._currentAppsList.length,
            `Applications pages are built when needed (${atOpen.filter(Boolean).length} at first, then ${built().filter(Boolean).length} of ${nPages})`);
        } else {
            log('INFO', `mouse wheel paging not checked: ${nPages} page(s)`);
        }
        lwSettings.reset('launchwindow-columns');
        lwSettings.reset('launchwindow-rows');
        Main.overview.showApps();
        Main.overview.hide();
        await sleep(1000);
    }
    const lc = lcMod.Launcher.instance;
    if (lc)
        await measure('launcher:search', () => lc.open(), () => lc._root ?? null, () => lc.close());

    // Alt+Tab and the window menu need a window: start an app.
    const appSys = Shell.AppSystem.get_default();
    const app = ['org.gnome.TextEditor.desktop', 'org.gnome.Calculator.desktop', 'org.gnome.Characters.desktop'].map(id => appSys.lookup_app(id)).find(Boolean);
    if (app) {
        app.activate();
        for (let i = 0; i < 40 && !global.display.get_tab_list(0, null).length; i++)
            await sleep(250);
        await sleep(1500);
        const win = global.display.get_tab_list(0, null)[0];
        if (win) {
            let switcher = null;
            await measure('alt-tab', () => {
                switcher = new AltTab.AppSwitcherPopup();
                // No modifier mask: GNOME then keeps it up for a moment
                // instead of closing it at once (no key is really held).
                switcher.show(false, 'switch-applications', 0);
            }, () => (alive(switcher) ? switcher : null), () => alive(switcher) && switcher.destroy());
            await measure('window-menu', () => {
                const r = win.get_frame_rect();
                Main.wm._windowMenuManager.showWindowMenuForWindow(win, 0, {x: r.x + 40, y: r.y + 10, width: 1, height: 1});
            }, () => Main.wm._windowMenuManager._manager?.activeMenu?.actor ?? null,
            () => Main.wm._windowMenuManager._manager?.activeMenu?.close());
            win.delete(global.get_current_time());
        }
    }

    // Screenshot tool: its panel has one edge (the glass's) and clears the Dock.
    if (Main.screenshotUI) {
        await Main.screenshotUI.open();
        await sleep(900);
        const panel = Main.screenshotUI._panel;
        const bottom = panel.get_transformed_position()[1] + panel.get_transformed_size()[1];
        const node = panel.get_theme_node();
        const { liveBackdropGlasses } = await import(`file://${ext.path}/glass/rendering/glassRegistry.js`);
        const dark = [...liveBackdropGlasses].some(g => g.mapped && g._owner === 'uiSurfaceGlass' && g.uniformValues.get('light_scheme') === 0);
        const dockTop = dockRoot ? Math.min(...walk(dockRoot).filter(a => a.mapped && a.app).map(a => a.get_transformed_position()[1])) : Infinity;
        check(node.get_border_width(St.Side.TOP) === 0 && node.get_background_color().alpha === 0 && bottom < dockTop && dark,
            `screenshot panel is dark, has one edge and clears the Dock (dark ${dark}, border ${node.get_border_width(St.Side.TOP)}, background ${node.get_background_color().alpha}, ends at ${Math.round(bottom)}, dock icons from ${Math.round(dockTop)})`);
        Main.screenshotUI.close();
        await sleep(600);
    }
    if (Main.screenshotUI)
        await measure('screenshot-ui', () => Main.screenshotUI.open(), () => Main.screenshotUI._panel ?? null, () => Main.screenshotUI.close(true));

    log('DONE', `failures=${failures}`);
    global.context.terminate();
}

// Settings window, presets, menu tiles and desktop look.
async function checkPrefsAndPresets() {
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
        // FG_TEST_PREFSHOT=<dir>: a picture of each Settings page.
        const prefShot = GLib.getenv('FG_TEST_PREFSHOT');
        if (win && prefShot) {
            win.move_resize_frame(false, 600, 40, 720, 1020);
            await sleep(1500);
            await screenshot(`${prefShot}/settings-1.png`);
            // Click each page's tab in the header bar (found by its title).
            const seat = global.stage.context.get_backend().get_default_seat();
            const mouse = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
            const r = win.get_frame_rect();
            const tabs = (GLib.getenv('FG_TEST_PREFTABS') ?? '').split(',').filter(Boolean).map(Number);
            for (const [i, x] of tabs.entries()) {
                const t = GLib.get_monotonic_time();
                mouse.notify_absolute_motion(t, r.x + x, r.y + 22);
                mouse.notify_button(t + 10, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
                mouse.notify_button(t + 20, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
                await sleep(1200);
                await screenshot(`${prefShot}/settings-${i + 2}.png`);
            }
        }
        await sleep(3000); // let every page build
        win?.delete(global.get_current_time());
        await sleep(1000);
    } catch (e) { failures++; log('FAIL', `preferences: ${e}`); }

    // 2c. Shared presets, menu tiles switch, and desktop look switching.
    try {
        const glassSettings = settingsFor(SCHEMAS[2]);
        const masterSettings = settingsFor(SCHEMAS[0]);
        const ps = await import(`file://${Main.extensionManager.lookup(UUID).path}/core/presets.js`);
        for (const p of ps.PRESETS) {
            ps.applyPreset(p.id, {master: masterSettings, glass: glassSettings});
            await sleep(200);
            check(masterSettings.get_string('glass-preset') === p.id, `preset ${p.id} applied`);
        }
        const sysMenu = Main.panel.statusArea['fluid-glass-system-menu'];
        if (sysMenu?.menu) {
            sysMenu.menu.open(false);
            await sleep(800);
            const tiled = () => sysMenu.menu.box.has_style_class_name('fluid-glass-tiles');
            // The glass takes the switch on its next redraw: wait for it.
            const within = async want => {
                const t0 = GLib.get_monotonic_time();
                while (tiled() !== want && GLib.get_monotonic_time() - t0 < 3000000)
                    await sleep(50);
                return tiled() === want ? Math.round((GLib.get_monotonic_time() - t0) / 1000) : null;
            };
            const separate = glassSettings.get_boolean('menu-tiles');
            glassSettings.set_boolean('menu-tiles', true);
            const wasTiled = await within(true);
            // On a still screen, only the switch itself can cause that redraw.
            await sleep(1000);
            glassSettings.set_boolean('menu-tiles', false);
            const merged = await within(false);
            await sleep(1000);
            glassSettings.set_boolean('menu-tiles', true);
            const again = await within(true);
            check([wasTiled, merged, again].every(ms => ms !== null),
                `menu tiles separate and merge (ms until shown: tiled=${wasTiled}, merged=${merged}, again=${again})`);
            glassSettings.set_boolean('menu-tiles', separate);
            sysMenu.menu.close(false);
            await sleep(300);
        }
        try {
            const home = GLib.get_home_dir();
            const cfg = GLib.get_user_config_dir();
            GLib.mkdir_with_parents(`${home}/.themes/Fluid-Glass-Dark/gtk-4.0`, 0o755);
            GLib.file_set_contents(`${home}/.themes/Fluid-Glass-Dark/gtk-4.0/gtk.css`, '/* mac */');
            GLib.mkdir_with_parents(`${cfg}/gtk-4.0`, 0o755);
            GLib.file_set_contents(`${cfg}/gtk-4.0/gtk.css`, '/* mac */');
            const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
            iface.set_string('color-scheme', 'prefer-dark');
            iface.set_string('gtk-theme', 'Fluid-Glass-Dark');
            await sleep(400);
            const look = await import(`file://${Main.extensionManager.lookup(UUID).path}/theme/desktopLook.js`);
            look.setDesktopLook('system');
            await sleep(400);
            const toSystem = look.getDesktopLook() === 'system' && /^(Yaru-dark|Adwaita)$/.test(iface.get_string('gtk-theme')) &&
                !GLib.file_test(`${cfg}/gtk-4.0/gtk.css`, GLib.FileTest.EXISTS) &&
                GLib.file_test(`${cfg}/fluid-glass-backup/gtk4-mac/gtk.css`, GLib.FileTest.EXISTS);
            look.setDesktopLook('mac');
            await sleep(400);
            const toMac = iface.get_string('gtk-theme') === 'Fluid-Glass-Dark' &&
                GLib.file_test(`${cfg}/gtk-4.0/gtk.css`, GLib.FileTest.EXISTS);
            check(toSystem && toMac, `desktop look switches macOS -> system -> macOS (system=${toSystem}, mac=${toMac})`);
            iface.reset('gtk-theme');
            iface.reset('icon-theme');
            iface.reset('color-scheme');
        } catch (e) { failures++; log('FAIL', `desktop look: ${e}\n${e.stack}`); }
        masterSettings.reset('glass-preset');
        masterSettings.reset('accent-color');
        for (const k of glassSettings.settings_schema.list_keys())
            glassSettings.reset(k);
        await sleep(1000);
    } catch (e) { failures++; log('FAIL', `presets & tiles: ${e}\n${e.stack}`); }
}

// Turned off, the desktop looks as it did before Fluid Glass; turned on, the
// look is back. Turning off another extension must not count as either.
async function checkTurnedOffLook(master) {
    const hasUserTheme = Gio.SettingsSchemaSource.get_default().lookup('org.gnome.shell.extensions.user-theme', true);
    const shellTheme = hasUserTheme ? new Gio.Settings({schema_id: 'org.gnome.shell.extensions.user-theme'}) : null;
    const USER_THEME = 'user-theme@gnome-shell-extensions.gcampax.github.com';
    const themed = shellTheme && Main.extensionManager.lookup(USER_THEME);
    if (themed) {
        // Started before us, as on most systems.
        Main.extensionManager.disableExtension(UUID);
        await sleep(1000);
        Main.extensionManager.enableExtension(USER_THEME);
        await sleep(1000);
        Main.extensionManager.enableExtension(UUID);
        await sleep(2000);
    }

    const home = GLib.get_home_dir(), cfg = GLib.get_user_config_dir();
    const css = `${cfg}/gtk-4.0/gtk.css`;
    const write = (path, text) => {
        GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
        GLib.file_set_contents(path, text);
    };
    const read = path => new TextDecoder().decode(GLib.file_get_contents(path)[1]);
    const shellCss = `${home}/.themes/Fluid-Glass-Dark/gnome-shell/gnome-shell.css`;
    write(`${home}/.themes/Fluid-Glass-Dark/gtk-4.0/gtk.css`, '/* mac */');
    write(shellCss, 'stage { color: white; }');
    write(`${home}/.local/share/icons/MacTahoe-dark/index.theme`, '[Icon Theme]\nName=MacTahoe-dark\nInherits=Adwaita\nDirectories=\n');
    write(css, '/* mac */');
    write(`${cfg}/gtk-4.0/.fluid-glass-backup/gtk.css`, '/* own */');
    write(`${cfg}/gtk-3.0/settings.ini`, '[Settings]\ngtk-theme-name=Fluid-Glass-Dark\n');

    const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
    const look = () => [
        iface.get_string('gtk-theme'), iface.get_string('icon-theme'), shellTheme?.get_string('name') ?? null,
        GLib.file_test(css, GLib.FileTest.EXISTS) ? read(css) : null,
    ].join(' | ');
    iface.set_string('color-scheme', 'prefer-dark');
    iface.set_string('gtk-theme', 'Fluid-Glass-Dark');
    iface.set_string('icon-theme', 'MacTahoe-dark');
    shellTheme?.set_string('name', 'Fluid-Glass-Dark');
    master.set_string('icon-theme-before', 'Papirus-Dark');
    await sleep(1000);
    const on = look();
    const own = ['Adwaita', 'Papirus-Dark', shellTheme ? '' : null, '/* own */'].join(' | ');
    const themeInUse = () => Main.getThemeStylesheet()?.get_path() === shellCss;
    if (themed)
        check(themeInUse(), 'the Fluid Glass shell theme is in use before turning off');

    // What GNOME does to us when an extension that started earlier is turned off.
    const us = Main.extensionManager.lookup(UUID).stateObj;
    us.disable();
    check(look() === on, `another extension turned off: the look stays (${look()})`);
    await us.enable();
    await sleep(1000);

    Main.extensionManager.disableExtension(UUID);
    await sleep(2000);
    check(look() === own, `turned off: the desktop has its own look (${look()})`);
    check(read(`${cfg}/gtk-3.0/settings.ini`).includes('gtk-theme-name=Adwaita'), 'turned off: older apps have their own look');
    if (themed)
        check(!themeInUse(), "turned off: GNOME's own shell theme is in use");
    const snapshot = `${cfg}/fluid-glass/greeter-prefs.json`;
    const synced = GLib.file_test(`/usr/share/gnome-shell/extensions/${UUID}/login/sync-gdm.sh`, GLib.FileTest.EXISTS);
    if (synced)
        check(JSON.parse(read(snapshot))['turned-off'] === true, 'turned off: the login screen is told');

    write(css, '/* new own */');
    Main.extensionManager.enableExtension(UUID);
    await sleep(3000);
    check(look() === on, `turned on: the look is back (${look()})`);
    if (synced)
        check(JSON.parse(read(snapshot))['turned-off'] === false, 'turned on: the login screen is told');
    Main.extensionManager.disableExtension(UUID);
    await sleep(2000);
    check(read(css) === '/* new own */', 'app styling added while turned off is kept');

    if (themed)
        Main.extensionManager.disableExtension(USER_THEME);
    for (const key of ['gtk-theme', 'icon-theme', 'color-scheme'])
        iface.reset(key);
    shellTheme?.reset('name');
    for (const key of master.settings_schema.list_keys().filter(k => /-before$|^look-/.test(k)))
        master.reset(key);
    Main.extensionManager.enableExtension(UUID);
    await sleep(3000);
}

// Subsystem switches, every settings key, and disable/enable cycles.
async function checkTogglesAndCycles(master, panelChildren) {
    let state, error;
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

    try {
        await checkTurnedOffLook(master);
    } catch (e) { failures++; log('FAIL', `turned off look: ${e}\n${e.stack}`); }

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
}

// Dock, Control Center, widgets, folders, Applications window, lock screen.
// Text behind a glass menu frosts the whole menu: a terminal-like wall of
// monospace text under Quick Settings and the system menu raises their blur.
async function checkTextBlur() {
    const dir = Main.extensionManager.lookup(UUID).dir;
    const uri = rel => dir.resolve_relative_path(rel).get_uri();
    const { liveBackdropGlasses } = await import(uri('glass/rendering/glassRegistry.js'));
    const { textBlurStats } = await import(uri('glass/textBlurMonitor.js'));
    const glassSettings = settingsFor(SCHEMAS[2]);
    glassSettings.set_double('glass-text-blur', 0.5);
    const line = '100% | 120.7 KiB/s |  15.1 KiB | 00m00s  cups-libs-1:2.4.21-3.fc45  [12/64] ';
    const text = Array(60).fill(line.repeat(3)).join('\n');
    // FG_TEST_TEXTWINDOW=1: the text in a real, maximized app window (zenity)
    // instead of a shell actor, as with a terminal on a real desktop.
    let wall, proc = null;
    if (GLib.getenv('FG_TEST_TEXTWINDOW')) {
        const [, path] = GLib.file_open_tmp('fg-text-XXXXXX.txt');
        GLib.file_set_contents(path, text);
        const before = new Set(global.get_window_actors().map(a => a.meta_window));
        proc = Gio.Subprocess.new(['zenity', '--text-info', `--filename=${path}`, '--title=text'], Gio.SubprocessFlags.NONE);
        let win = null;
        for (let i = 0; i < 50 && !win; i++) {
            await sleep(200);
            win = global.get_window_actors().map(a => a.meta_window).find(w => !before.has(w)) ?? null;
        }
        win?.maximize?.(Meta.MaximizeFlags?.BOTH ?? 3);
        await sleep(1500);
        log('INFO', `text window: ${win ? win.get_frame_rect().width + 'x' + win.get_frame_rect().height : 'none'}`);
        wall = { destroy: () => proc?.force_exit() };
    } else {
        wall = new St.Label({
            text,
            style: 'font-family: monospace; font-size: 15px; color: #e8e8e8; background-color: #1e1e22;',
            x: 0, y: 0, width: global.stage.width, height: global.stage.height,
        });
        Main.layoutManager.uiGroup.insert_child_above(wall, global.window_group);
    }
    const report = () => [...liveBackdropGlasses]
        .filter(g => g.mapped)
        .map(g => {
            const st = textBlurStats.get(g);
            const floor = g._renderer?._textBlurFloor ?? 0;
            return `${g._owner}: floor ${floor}, read ${st?.reads ?? 0}, noCopy ${st?.noCopy ?? 0}, small ${st?.tooSmall ?? 0}, text ${((st?.fraction ?? -1) * 100).toFixed(1)}%`;
        });
    const menus = [
        ['Quick Settings', Main.panel.statusArea.quickSettings?.menu],
        ['system menu', Main.panel.statusArea['fluid-glass-system-menu']?.menu],
    ];
    for (const [name, menu] of menus) {
        if (!menu)
            continue;
        menu.open(false);
        await sleep(1500);
        const lines = report();
        for (const l of lines)
            log('INFO', `text blur, ${name}: ${l}`);
        const shot = GLib.getenv('FG_TEST_TEXTSHOTS');
        if (shot)
            await screenshot(`${shot}/text-blur-${name.replace(/ /g, '-')}.png`);
        if (shot) {
            const { readBackdropCopy } = await import(uri('glass/backdropSampling.js'));
            const { getTransformedRect } = await import(uri('glass/actors.js'));
            const GdkPixbuf = (await import('gi://GdkPixbuf')).default;
            for (const g of liveBackdropGlasses) {
                if (!g.mapped || g._owner === 'dock')
                    continue;
                const copy = g.backdropCopy();
                const [x, y, w, h] = getTransformedRect(g);
                const img = await readBackdropCopy(copy, { x, y, width: w, height: h }, 640);
                log('INFO', `text blur dump ${g._owner}: glass ${[x, y, w, h].map(Math.round)} copy ${copy?.rect?.map(Math.round)} tex ${copy?.texture?.get_width?.()}x${copy?.texture?.get_height?.()} shot ${img?.width}x${img?.height} ch ${img?.channels}`);
                if (img) {
                    const pb = GdkPixbuf.Pixbuf.new_from_bytes(img.data instanceof Uint8Array ? img.data : new Uint8Array(img.data), GdkPixbuf.Colorspace.RGB, img.channels === 4, 8, img.width, img.height, img.stride);
                    pb.savev(`${shot}/read-${name.replace(/ /g, '-')}-${g._owner.replace(/[^a-z-]/gi, '')}.png`, 'png', [], []);
                }
            }
        }
        const boosted = [...liveBackdropGlasses].filter(g => g.mapped && g._owner !== 'dock' && (g._renderer?._textBlurFloor ?? 0) > 0);
        check(boosted.length > 0, `text behind ${name} frosts its glass (${boosted.length} of ${lines.length} surfaces boosted)`);
        menu.close(false);
        await sleep(500);
    }
    wall.destroy();
    glassSettings.reset('glass-text-blur');
}

// An app icon that restyles itself while it is torn down must not abort the
// shell (Clutter's destroy_all_children assertion; seen when an app left the
// dock's dash). The inner picture's destroy handler plays the style change
// that rebuilds the picture mid-teardown.
async function checkIconTeardown() {
    const IconGrid = await import('resource:///org/gnome/shell/ui/iconGrid.js');
    const icon = new IconGrid.BaseIcon('teardown test', {
        createIcon: size => new St.Icon({ icon_name: 'application-x-executable', icon_size: size }),
        setSizeManually: true,
    });
    icon.setIconSize(48);
    Main.uiGroup.add_child(icon);
    await sleep(100);
    let rebuilt = false;
    const picture = icon.icon;
    picture.connect('destroy', () => {
        icon._createIconTexture(48);
        rebuilt = icon.icon !== picture;
    });
    icon.destroy();
    check(!rebuilt, 'an app icon torn down mid-restyle does not grow a new picture (no shell abort)');
}

async function checkFeatures(master) {
    let state, error;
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

    // The Liquid Glass slider frosts every glass surface, the dock included,
    // and clears them again.
    {
        const glassSettings = settingsFor('org.gnome.shell.extensions.fluid-glass.glass');
        const glasses = [...(await import(`file://${Main.extensionManager.lookup(UUID).path}/glass/rendering/glassRegistry.js`)).liveBackdropGlasses];
        const isFrosted = g => g.uniformValues.get('tint_strength') >= 0.8 && g._renderer.blur.radius >= 24;
        const before = glassSettings.get_double('glass-frost');
        glassSettings.set_double('glass-frost', 0);
        const was = glasses.map(g => g.uniformValues.get('tint_strength'));
        glassSettings.set_double('glass-frost', 1);
        const clear = glasses.filter(g => !isFrosted(g));
        glassSettings.set_double('glass-frost', 0);
        const stuck = glasses.filter((g, i) => g.uniformValues.get('tint_strength') !== was[i]);
        // Absolute Clear leaves the backdrop alone even with the slider at its
        // right end, and turning it off brings everything back.
        glassSettings.set_double('glass-frost', 1);
        const neutral = { tint_strength: 0, carries_text: 0, brightness: 1, contrast: 1, saturation: 1 };
        const look = g => JSON.stringify([...Object.keys(neutral).map(k => g.uniformValues.get(k)), g._renderer.blur.radius]);
        const frosted = glasses.map(look);
        glassSettings.set_boolean('glass-absolute-clear', true);
        const shaded = glasses.filter(g => look(g) !== JSON.stringify([...Object.values(neutral), 0]));
        glassSettings.set_boolean('glass-absolute-clear', false);
        const lost = glasses.filter((g, i) => look(g) !== frosted[i]);
        glassSettings.set_double('glass-frost', before);
        const owners = list => list.map(g => g._owner).join(', ');
        check(glasses.some(g => g._owner === 'dock') && clear.length === 0 && stuck.length === 0,
            `the Liquid Glass slider changes every glass (${glasses.length} surfaces)${clear.length ? `; not frosted: ${owners(clear)}` : ''}${stuck.length ? `; still frosted: ${owners(stuck)}` : ''}`);
        check(glasses.length > 0 && shaded.length === 0 && lost.length === 0,
            `Absolute Clear removes all blur, tint and shading, and gives it back (${glasses.length} surfaces)${shaded.length ? `; not clear: ${owners(shaded)}` : ''}${lost.length ? `; not restored: ${owners(lost)}` : ''}`);
        const cc = Main.extensionManager.lookup(UUID)?.stateObj?._subsystems?.topbar?.instance?._controlCenter;

        // Edit Controls: resize, move and remove a tile, then put the
        // layout back the way it was.
        if (cc?._setEditing) {
            const order0 = cc._controlOrder();
            const sizes0 = cc._controlSizes();
            const pick = order0.map(id => cc._controls.get(id))
                .find(c => c && !c.slider && c.available && c.sizes.length > 1);
            // The Control Center only redraws while its menu is open.
            cc.menu.open(false);
            await sleep(400);
            // Its glass is one region per tile (attachMultiRegionGlass):
            // record the regions it is given and check they sit on the tiles.
            const ccGlass = cc._glassHandle?.glass;
            if (typeof ccGlass?.setGlassRegions === 'function') {
                let given = null;
                const setRegions = ccGlass.setGlassRegions;
                ccGlass.setGlassRegions = regions => {
                    given = regions;
                    return setRegions.call(ccGlass, regions);
                };
                await sleep(300);
                ccGlass.setGlassRegions = setRegions;
                const modules = cc._getVisibleModules().filter(m => m.mapped && m.width >= 1 && m.height >= 1);
                const monitor = Main.layoutManager.findMonitorForActor(cc.menu.box) ?? Main.layoutManager.primaryMonitor;
                // Tiles (not sliders, whose width can be widened to their row):
                // the region's centre is the tile's centre.
                const off = modules.filter(m => !m.has_style_class_name?.('fluid-glass-cc-slider') &&
                    !m.get_parent()?.has_style_class_name?.('fluid-glass-cc-sliders')).map(m => {
                    const [mx, my] = m.get_transformed_position();
                    const [mw, mh] = m.get_transformed_size();
                    const cx = mx + mw / 2, cy = my + mh / 2;
                    const hit = (given ?? []).find(r => Math.abs(monitor.x + r.x + r.w / 2 - cx) < 2 &&
                        Math.abs(monitor.y + r.y + r.h / 2 - cy) < 2);
                    return hit ? null : `${m.style_class}@${Math.round(cx)},${Math.round(cy)}`;
                }).filter(Boolean);
                check(ccGlass.visible && given !== null && given.length === modules.length && off.length === 0,
                    `Control Center glass has a region on each tile (visible ${ccGlass.visible}, ` +
                    `${given?.length ?? 'no'} regions for ${modules.length} tiles${off.length ? `; missed ${off.join(' ')}` : ''})`);
            }
            cc._setEditing(true);
            await sleep(200);
            const editing = cc._editButton.has_style_class_name('fluid-glass-cc-edit-done') &&
                [...cc._controls.values()].every(c => c.shield.visible);
            if (pick) {
                const shape0 = pick.shape;
                cc._cycleSize(pick.id);
                await sleep(300);
                const resized = pick.shape !== shape0;
                const at0 = cc._peers(cc._controlOrder(), pick).indexOf(pick.id);
                const delta = at0 > 0 ? -1 : 1;
                cc._moveControl(pick.id, delta);
                await sleep(300);
                const moved = cc._peers(cc._controlOrder(), pick).indexOf(pick.id) === at0 + delta;
                cc._removeControl(pick.id);
                await sleep(300);
                const removed = !cc._controlOrder().includes(pick.id) && !pick.slot.visible &&
                    cc._gallery.visible;
                cc._select(order0.find(id => cc._controlOrder().includes(id)));
                const box = cc.menu.box;
                const styled = ['fluid-glass-cc-light', 'fluid-glass-cc-dark'].filter(c => box.has_style_class_name(c));
                const paint = light => {
                    styled.forEach(c => box.remove_style_class_name(c));
                    box.add_style_class_name(light ? 'fluid-glass-cc-light' : 'fluid-glass-cc-dark');
                    const ok = [cc._gallery, cc._toolbar].every(panel => panel.get_theme_node().get_background_color().alpha === 0 &&
                        walk(panel).filter(a => a instanceof St.Label).every(l => (l.get_theme_node().get_foreground_color().red < 128) === light));
                    box.remove_style_class_name(light ? 'fluid-glass-cc-light' : 'fluid-glass-cc-dark');
                    return ok;
                };
                const lightOk = paint(true), darkOk = paint(false);
                styled.forEach(c => box.add_style_class_name(c));
                check(lightOk && darkOk,
                    `Add Controls and its toolbar are plain glass with matching text (light ${lightOk}, dark ${darkOk})`);
                cc._setControlOrder(order0);
                cc._setControlSizes(sizes0);
                cc._setEditing(false);
                await sleep(300);
                const restored = JSON.stringify(cc._controlOrder()) === JSON.stringify(order0) &&
                    pick.shape === shape0 && pick.slot.visible && !cc._editing;
                check(editing && resized && moved && removed && restored,
                    `Control Center editing works on ${pick.id} (edit ${editing}, resize ${resized}, move ${moved}, remove ${removed}, restore ${restored})`);
            } else {
                cc._setEditing(false);
                check(editing, 'Control Center edit mode turns on');
            }
            cc.menu.close(false);
            await sleep(300);
        }

        // Dock: icon discovery and the window actions (dockIcons.js,
        // dockWindows.js) run on a real app that has no windows open.
        const dock0 = Main.extensionManager.lookup(UUID)?.stateObj?._subsystems?.dock?.instance?.docks?.[0];
        if (dock0) {
            const appSys = Shell.AppSystem.get_default();
            const app = appSys.get_installed().map(i => appSys.lookup_app(i.get_id()))
                .find(a => a && a.get_n_windows() === 0);
            let icons = 0, result = 'no app';
            try {
                icons = dock0._findIcons().length;
                if (app) {
                    const windows = dock0.getAppWindowsFiltered(app);
                    dock0._maybeMinimizeOrMaximize(app);
                    dock0._cycleWindows(app, {modifier_state: 0});
                    result = Array.isArray(windows) && windows.length === 0 ? 'ok' : `windows=${windows}`;
                }
            } catch (e) {
                result = `${e}`;
            }
            dock0._lockedCycle = false;
            check(icons > 0 && result === 'ok',
                `dock finds its icons and window actions run (${icons} icons, ${app?.get_id() ?? 'no app'}: ${result})`);
        }

        // FG_TEST_DOCKTRACE=1: drive the dock animation by hand with a
        // scripted pointer and a fixed frame time, and log a hash of
        // everything it sets. Used to check that a refactor of
        // dock/animator.js changes nothing (compare the hash before/after).
        if (dock0 && GLib.getenv('FG_TEST_DOCKTRACE')) {
            const dockSettings = settingsFor('org.gnome.shell.extensions.fluid-glass.dock');
            const keys = {'animate-icons-unmute': true, 'animation-magnify': 0.5, 'animation-spread': 0.5, 'animation-rise': 0.3};
            const saved = Object.fromEntries(Object.keys(keys).map(k => [k, dockSettings.get_value(k)]));
            for (const [k, v] of Object.entries(keys))
                typeof v === 'boolean' ? dockSettings.set_boolean(k, v) : dockSettings.set_double(k, v);
            await sleep(800);
            const ext = dock0.extension;
            ext._hiTimer.cancel(dock0._animationSeq);
            const stubs = {begin: 0, debounceEnd: 0, end: 0, checkHide: 0};
            const orig = [dock0._beginAnimation, dock0._debounceEndAnimation, dock0._endAnimation, dock0.autohider._debounceCheckHide];
            dock0._beginAnimation = () => stubs.begin++;
            dock0._debounceEndAnimation = () => stubs.debounceEnd++;
            dock0._endAnimation = () => stubs.end++;
            dock0.autohider._debounceCheckHide = () => stubs.checkHide++;
            dock0._lastBeginAt = 0;
            const r = v => (typeof v === 'number' ? v : v ?? null);
            const actorState = a => a ? [r(a.x), r(a.y), r(a.width), r(a.height), r(a.scale_x), r(a.scale_y),
                r(a.translation_x), r(a.translation_y), r(a.opacity), a.visible] : null;
            const frames = [];
            const tip = dock0._tooltip;
            const frame = () => {
                const icons0 = dock0._icons ?? [];
                frames.push(JSON.stringify([
                    dock0._position, dock0.isVertical(), actorState(dock0), actorState(dock0.dwell),
                    r(dock0._edge_distance), r(dock0._iconSizeScaledDown),
                    dock0.opacity, dock0.renderArea.opacity, dock0.animated, r(dock0.dash.translation_x), r(dock0.dash.translation_y),
                    actorState(dock0.struts), icons0.indexOf(dock0._nearestIcon), icons0.indexOf(dock0._hoveredIcon),
                    icons0.map(i => [r(i._targetScale), r(i._scale), r(i._translate), r(i._translateRise), r(i._hoverProgress),
                        r(i._deltaSize), r(i._px), r(i._py), i._locked ?? null, r(i.width), r(i.height), i.style ?? null,
                        actorState(i._icon), actorState(i._icon?.get_parent?.()), actorState(i._renderer), i._renderer?.icon_size ?? null]),
                    dock0.animator._badges.map(actorState), dock0.animator._dots.map(actorState),
                    dock0._separators.map(actorState),
                    tip ? [tip._shown, r(tip._boxX), r(tip._boxY), r(tip._boxW), r(tip._boxH), r(tip._pointerSide),
                        r(tip._pointerOffset), tip._positionClass, tip._label?.text ?? null] : null,
                    r(dock0.animator._dwellTick), Object.values(stubs),
                ]));
            };
            // Bottom, then left (with icon spacing), right and top: the
            // extension's cached settings are set directly, so the dock is
            // not rebuilt.
            const saved0 = {loc: ext.dock_location, spacing: ext.icon_spacing};
            for (const [loc, spacing] of [[0, saved0.spacing], [1, 0.5], [2, saved0.spacing], [3, saved0.spacing]]) {
                ext.dock_location = loc;
                ext.icon_spacing = spacing;
                for (let f = 0; f < 3; f++) {
                    dock0.simulated_pointer = [0, 0];
                    dock0.animator.animate(16);
                    frame();
                }
                const [bx, by] = dock0._background.get_transformed_position();
                const bw = dock0._background.width, bh = dock0._background.height;
                const vertical = dock0.isVertical();
                const path = [];
                for (let f = 0; f <= 120; f++) {
                    path.push(vertical
                        ? [bx + bw / 2, by - 40 + (bh + 80) * f / 120]
                        : [bx - 40 + (bw + 80) * f / 120, by + bh / 2]);
                }
                for (let f = 0; f < 40; f++)
                    path.push(vertical ? [bx + (loc === 1 ? 600 : -600), by + bh / 2] : [bx + bw / 2, by + (loc === 3 ? 400 : -400)]);
                for (const pt of path) {
                    dock0.simulated_pointer = pt;
                    dock0.animator.animate(16);
                    frame();
                }
            }
            ext.dock_location = saved0.loc;
            ext.icon_spacing = saved0.spacing;
            dock0.animator.animate(16);
            const icons0 = dock0._icons;
            dock0.simulated_pointer = null;
            [dock0._beginAnimation, dock0._debounceEndAnimation, dock0._endAnimation, dock0.autohider._debounceCheckHide] = orig;
            for (const [k, v] of Object.entries(saved))
                dockSettings.set_value(k, v);
            dock0._beginAnimation();
            const sum = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, frames.join('\n'), -1);
            const peak = Math.max(...icons0.map(i => i._targetScale ?? 0));
            log('INFO', `dock-trace ${sum.slice(0, 16)} frames=${frames.length} icons=${icons0.length} stubs=${JSON.stringify(stubs)} last-peak=${peak}`);
            const out = GLib.getenv('FG_TEST_DOCKTRACE');
            if (out.startsWith('/'))
                GLib.file_set_contents(out, frames.join('\n'));
        }

        // Desktop widgets (TD-04): the Settings switch turns them on; each
        // chosen widget shows inside the monitor; unticking one removes it.
        const layer = Main.extensionManager.lookup(UUID)?.stateObj?._subsystems?.glass?.instance?._desktopLayer;
        if (layer) {
            const ds = settingsFor('org.gnome.shell.extensions.fluid-glass.glass');
            const before = [ds.get_boolean('enable-desktop-widgets'), ds.get_strv('desktop-widgets')];
            let report;
            try {
                ds.set_strv('desktop-widgets', ['weather', 'events', 'media']);
                ds.set_boolean('enable-desktop-widgets', true);
                await sleep(2500);
                const mon = Main.layoutManager.primaryMonitor;
                const shown = ['weather', 'events', 'media'].filter(id => {
                    const a = layer._items.get(id)?.actor;
                    if (!a?.mapped)
                        return false;
                    const [x, y] = a.get_transformed_position();
                    const [w, h] = a.get_transformed_size();
                    return w > 20 && h > 20 && x >= mon.x && y >= mon.y &&
                        x + w <= mon.x + mon.width && y + h <= mon.y + mon.height;
                });
                if (GLib.getenv('FG_TEST_DESKSHOT'))
                    await new Promise(resolve => {
                        const file = Gio.File.new_for_path(`${GLib.getenv('FG_TEST_DESKSHOT')}/desktop-widgets.png`);
                        const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
                        new Shell.Screenshot().screenshot(false, stream, (o, res) => {
                            try { o.screenshot_finish(res); } catch (_e) { /* the run goes on without this picture */ }
                            stream.close(null);
                            resolve();
                        });
                    });
                // Now Playing stays hidden until a player runs; it only has to exist.
                const mediaMade = layer._items.has('media');
                const {liveBackdropGlasses} = await import(`file://${Main.extensionManager.lookup(UUID).path}/glass/rendering/glassRegistry.js`);
                layer._openMenu(layer._items.get('events'), 400, 400);
                await sleep(1200);
                const menuGlasses = [...liveBackdropGlasses].filter(g => g.mapped && /^(menu:|uiPopup)/.test(g._owner)).map(g => g._owner);
                check(layer._menu.isOpen && menuGlasses.length === 1, `a widget's menu has one glass (${menuGlasses.join(', ')})`);
                layer._menu.close(false);
                ds.set_strv('desktop-widgets', ['weather', 'events']);
                await sleep(800);
                const mediaGone = !layer._items.has('media');
                report = {ok: shown.includes('weather') && shown.includes('events') && mediaMade && mediaGone,
                    text: `shown: ${shown.join(', ') || 'none'}; Now Playing made: ${mediaMade}, removed: ${mediaGone}`};
            } catch (e) {
                report = {ok: false, text: `${e}`};
            }
            ds.set_strv('desktop-widgets', before[1]);
            ds.set_boolean('enable-desktop-widgets', before[0]);
            await sleep(800);
            const off = before[0] || !['weather', 'events', 'media'].some(id => layer._items.has(id));
            check(report.ok && off, `desktop widgets switch on, show and switch off (${report.text}; off again: ${off})`);
        }

        // App folders (appGridFolderDialog.js): with the custom app grid on
        // (Applications launcher off), opening a GNOME app folder sizes its
        // popup to fit the apps.
        const gridSettings = settingsFor('org.gnome.shell.extensions.fluid-glass.glass');
        const gridBefore = ['enable-launchwindow', 'enable-custom-app-grid'].map(k => gridSettings.get_boolean(k));
        gridSettings.set_boolean('enable-launchwindow', false);
        gridSettings.set_boolean('enable-custom-app-grid', true);
        await sleep(1500);
        const appDisplay = Main.overview._overview?._controls?._appDisplay;
        const folder = appDisplay?._folderIcons?.find(f => f?.visible) ?? appDisplay?._folderIcons?.[0];
        if (!folder) {
            log('INFO', 'no app folder to open; folder popup sizing not checked');
        } else {
            let sized = false, why = '';
            try {
                Main.overview.show();
                await sleep(1200);
                folder.open();
                await sleep(1200);
                const style = folder._dialog?._viewBox?.get_style?.() ?? '';
                sized = /width: \d+px; height: \d+px/.test(style);
                why = style || `open=${folder._dialog?._isOpen}`;
                folder._dialog?.popdown?.();
                await sleep(500);
            } catch (e) {
                why = `${e}`;
            }
            Main.overview.hide();
            await sleep(800);
            check(sized, `app folder popup is sized to its apps (${folder._name ?? folder.id ?? '?'}: ${why})`);
        }
        gridSettings.set_boolean('enable-launchwindow', gridBefore[0]);
        gridSettings.set_boolean('enable-custom-app-grid', gridBefore[1]);
        await sleep(1500);

        // Applications window (launchWindow/dragDrop.js, folders.js): drag an
        // app onto a folder chip, then put the layout back from a backup.
        const lw = Main.extensionManager.lookup(UUID)?.stateObj?._subsystems?.glass?.instance?._launchWindow;
        if (lw) {
            const centre = a => {
                const [x, y] = a.get_transformed_position();
                const [w, h] = a.get_transformed_size();
                return [x + w / 2, y + h / 2];
            };
            let report = 'no folder chip with an app outside it';
            let ok = false;
            try {
                lw.open();
                await sleep(1500);
                lw._saveLayoutBackup();
                const chip = lw._chipItems.find(c => c.folder && c.actor.mapped);
                const tile = chip && lw._tiles.find(t => t.actor.mapped && !lw._appBelongsToFolder(t.app, chip.folder));
                if (chip && tile) {
                    const folderNow = () => lw._getFoldersList().find(f => f.id === chip.folder.id);
                    const app = tile.app;
                    lw._startAppDrag({actor: tile.actor, app, index: tile.index, iconSize: 56}, ...centre(tile.actor));
                    lw._finishActiveDrag(...centre(chip.actor));
                    await sleep(500);
                    const moved = lw._appBelongsToFolder(app, folderNow());
                    lw._restoreLayoutBackup();
                    await sleep(500);
                    const restored = !lw._appBelongsToFolder(app, folderNow());
                    ok = moved && restored;
                    report = `${app.get_id()} -> ${chip.folder.id}: moved ${moved}, restored ${restored}`;
                }
            } catch (e) {
                report = `${e}`;
            }
            lw.close(true);
            await sleep(500);
            if (report.startsWith('no folder chip'))
                log('INFO', `Applications window drag not checked: ${report}`);
            else
                check(ok, `Applications window: drag an app into a folder, then restore the backup (${report})`);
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
        // The lock screen looks like the login screen: sharp wallpaper and a
        // glass password box.
        const unlock = Main.screenShield._dialog;
        const blurs = (unlock?._backgroundGroup?.get_children() ?? []).map(w => w.get_effect('blur')).filter(Boolean);
        check(blurs.length > 0 && blurs.every(b => !b.enabled), 'lock screen wallpaper is sharp (no GNOME blur)');
        // GNOME drops the prompt after 2 minutes without input
        // (unlockDialog.js IDLE_TIMEOUT), and a headless run has none, so
        // move the pointer first, as a person would.
        const nudge = global.stage.context.get_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        nudge.notify_relative_motion(GLib.get_monotonic_time(), 5, 5);
        await sleep(100);
        try {
            unlock?._showPrompt?.();
        } catch (e) {
            log('INFO', `could not show the lock screen password box: ${e.message}`);
        }
        // The prompt can take a moment (shaders may still be loading after
        // the lock), so wait up to 6 s for the glass password box.
        const findLockEntry = () => (unlock ? walkTree(unlock).find(a => a.has_style_class_name?.('login-dialog-prompt-entry') && a.mapped) : null);
        let lockEntry = null;
        for (let waited = 0; waited < 6000; waited += 300) {
            await sleep(300);
            lockEntry = findLockEntry();
            if (lockEntry?.has_style_class_name('fluid-glass-login-glass'))
                break;
        }
        check(Boolean(lockEntry) && lockEntry.has_style_class_name('fluid-glass-login-glass'), `lock screen password box has glass (${lockEntry ? `classes: ${lockEntry.get_style_class_name()}` : `no mapped entry; prompt entries: ${unlock ? walkTree(unlock).filter(a => a.has_style_class_name?.('login-dialog-prompt-entry')).map(a => `mapped=${a.mapped} visible=${a.visible}`).join(', ') || 'none' : 'no unlock dialog'}`})`);
        // FG_TEST_LOCKSHOT=<dir>: save a picture of the lock screen.
        if (GLib.getenv('FG_TEST_LOCKSHOT'))
            await new Promise(resolve => {
                const file = Gio.File.new_for_path(`${GLib.getenv('FG_TEST_LOCKSHOT')}/lock-screen.png`);
                const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
                new Shell.Screenshot().screenshot(false, stream, (o, res) => {
                    try { o.screenshot_finish(res); } catch (_e) { /* the run goes on without this picture */ }
                    stream.close(null);
                    resolve();
                });
            });
        Main.screenShield.deactivate(false);
        await sleep(3000);
        check(!Main.sessionMode.isLocked && Boolean(subs().dock?.instance), 'dock restarts after unlock');
    } else {
        log('INFO', 'no screen shield in this session; lock test skipped');
    }
}

// FG_TEST_SCALE=<n>: run the checks with the monitor at this display scale
// (e.g. 1.25), as on laptops with fractional scaling.
async function applyDisplayScale(scale) {
    const call = (method, params) => new Promise((resolve, reject) => Gio.DBus.session.call(
        'org.gnome.Mutter.DisplayConfig', '/org/gnome/Mutter/DisplayConfig',
        'org.gnome.Mutter.DisplayConfig', method, params, null,
        Gio.DBusCallFlags.NONE, -1, null, (conn, res) => {
            try {
                resolve(conn.call_finish(res).deepUnpack());
            } catch (e) {
                reject(e);
            }
        }));
    const [serial, monitors] = await call('GetCurrentState', null);
    const [[connector], modes] = monitors[0];
    const mode = modes.find(m => m[6]['is-current']?.deepUnpack?.() ?? m[6]['is-current']) ?? modes[0];
    const scales = mode[5];
    const pick = scales.reduce((a, b) => (Math.abs(b - scale) < Math.abs(a - scale) ? b : a), scales[0]);
    await call('ApplyMonitorsConfig', new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', [
        serial, 1, [[0, 0, pick, 0, true, [[connector, mode[0], {}]]]], {},
    ]));
    await sleep(1500);
    log('INFO', `display scale ${pick} (${global.stage.width}x${global.stage.height} logical)`);
}

async function runSuite() {
    const duration = Number(GLib.getenv('FG_TEST_DURATION') ?? 60) * 1000;
    const started = GLib.get_monotonic_time();
    await sleep(4000);
    if (GLib.getenv('FG_TEST_SCALE'))
        await applyDisplayScale(Number(GLib.getenv('FG_TEST_SCALE')));

    if (GLib.getenv('FG_TEST_AUDIT')) {
        await checkTrayIcons();
        await checkAppMenus();
        await runAudit();
        return;
    }

    const extension = Main.extensionManager.lookup(UUID);
    check(CONTROL || extension?.stateObj, `Fluid Glass loads${extension?.error ? `: ${extension.error}` : ''}`);
    if (PART === 'smooth') {
        await runSmoothness({extension, log, check, sleep});
        return;
    }
    if (PART === 'load') {
        const here = Main.extensionManager.lookup('fg-test-driver@local').path;
        await runLoad({extension, log, check, sleep, here});
        return;
    }
    if (PART === 'contrast') {
        await runContrast({extension, log, check, sleep, screenshot});
        return;
    }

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
    for (const [name, fn] of STRESS && !UI ? [] : surfaces) {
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
                .find(([name, ind]) => ind?.menu?.open && /system-menu|activities/.test(name))?.[1];
        if (menuButton) {
            menuButton.menu.open(false); await sleep(1200);
            await shot('panel-menu');
            menuButton.menu.close(false); await sleep(600);
        }
        for (const role of ['fluid-glass-battery']) {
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
                const [x] = a.get_transformed_position();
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

    if (UI)
        await checkPrefsAndPresets();
    if (STRESS)
        await checkTogglesAndCycles(master, panelChildren);
    if (UI)
        await checkFeatures(master);
    await checkIconTeardown();
    if (UI) {
        await checkTextBlur();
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
