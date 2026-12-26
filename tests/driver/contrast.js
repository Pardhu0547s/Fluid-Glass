// Measures the real contrast of every label and symbol Fluid Glass shows.
//
// For the dark and the light style, each backdrop (a white page, a terminal,
// ...) and each surface: open it, check that the glass has the style's color,
// note the text colors, hide the text, take a screenshot and compare each
// color with the pixels that were behind it. WCAG and Apple's guidelines ask
// for 4.5:1, or 3:1 for large text and symbols; dimmed secondary text is held
// to 3:1 as well.
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// Text colors fade in after a surface has opened.
const SETTLE_MS = 900;
const MAX_OPEN_MS = 5000;
const LARGE_TEXT_PX = 24;
const SECONDARY_ALPHA = 0.9;

const CODE = Array.from({length: 90}, (_, i) =>
    `${i} export function sample${i}(value) { return value * ${i} + offset; } // the quick brown fox jumps over the lazy dog, twice`).join('\n');

// The two text colors, as in glass/luminance.js.
const LIGHT = [245, 245, 247], DARK = [29, 29, 31];

const BACKDROPS = {
    // Only by name: FG_TEST_BACKDROPS=picture FG_TEST_PICTURE=/path/file.png.
    picture: wall => wall.set_style(`background-image: url("${GLib.getenv('FG_TEST_PICTURE')}"); background-size: cover;`),
    white: wall => wall.set_style('background-color: #ffffff;'),
    black: wall => wall.set_style('background-color: #000000;'),
    grey: wall => wall.set_style('background-color: #808080;'),
    // Dark toolbar over a white page: no text color suits both.
    browser: wall => {
        wall.set_style('background-color: #ffffff;');
        wall.add_child(new St.Widget({style: 'background-color: #2b2a33;', width: wall.width, height: 160}));
    },
    terminal: wall => {
        wall.set_style('background-color: #1e1e22;');
        wall.add_child(new St.Label({text: CODE, style: 'font-family: monospace; font-size: 15px; color: #e8e8e8;'}));
    },
    colors: wall => {
        const colors = ['#ff3b30', '#ffcc00', '#34c759', '#00c7be', '#007aff', '#af52de', '#ffffff', '#1c1c1e'];
        const size = 120;
        for (let y = 0; y < wall.height; y += size) {
            for (let x = 0; x < wall.width; x += size) {
                const color = colors[(x / size + 3 * y / size) % colors.length];
                wall.add_child(new St.Widget({style: `background-color: ${color};`, x, y, width: size, height: size}));
            }
        }
    },
};

const linear = v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const luminance = (r, g, b) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

function walk(actor, out = []) {
    out.push(actor);
    for (const child of actor.get_children())
        walk(child, out);
    return out;
}

// The on-screen part of an actor inside a surface, or null when it is
// scrolled or clipped away, or switched off (disabled text may be faint).
function shownRect(actor, root) {
    const extents = a => {
        const e = a.get_transformed_extents();
        return [e.origin.x, e.origin.y, e.origin.x + e.size.width, e.origin.y + e.size.height];
    };
    let [x0, y0, x1, y1] = extents(actor);
    for (let a = actor; a && a !== root.get_parent(); a = a.get_parent()) {
        if (a._sensitive === false || (a instanceof St.Button && !a.reactive))
            return null;
        if (a instanceof St.ScrollView || a.clip_to_allocation) {
            const [cx0, cy0, cx1, cy1] = extents(a);
            [x0, y0, x1, y1] = [Math.max(x0, cx0), Math.max(y0, cy0), Math.min(x1, cx1), Math.min(y1, cy1)];
        }
    }
    return x1 - x0 >= 3 && y1 - y0 >= 3 ? [x0, y0, x1, y1] : null;
}

// A symbol's actor can be larger than the symbol, reaching its button's edge.
function shrinkToSymbol(rect, size) {
    for (const [low, high] of [[0, 2], [1, 3]]) {
        const extra = Math.max(0, rect[high] - rect[low] - size) / 2;
        rect[low] += extra;
        rect[high] -= extra;
    }
}

function textOf(root) {
    const found = [];
    for (const actor of walk(root)) {
        if (!actor.mapped || actor.get_paint_opacity() < 30)
            continue;
        const label = actor instanceof St.Label && actor.text?.trim();
        const symbol = actor instanceof St.Icon && (actor.icon_name ?? actor.gicon?.to_string() ?? '').includes('-symbolic');
        const rect = label || symbol ? shownRect(actor, root) : null;
        if (!rect)
            continue;
        if (symbol)
            shrinkToSymbol(rect, actor.icon_size);
        const node = actor.get_theme_node();
        const color = symbol ? node.get_icon_colors().foreground : node.get_foreground_color();
        const alpha = color.alpha / 255 * actor.get_paint_opacity() / 255;
        const large = symbol || node.get_font().get_size() / 1024 * (node.get_font().get_size_is_absolute() ? 1 : 4 / 3) >= LARGE_TEXT_PX;
        found.push({
            actor, rect, alpha, own: node.get_background_color(), color: [color.red, color.green, color.blue],
            name: label ? actor.text.trim().split('\n')[0].slice(0, 24) : `<${actor.icon_name ?? 'symbol'}>`,
            wanted: large || alpha < SECONDARY_ALPHA ? 3 : 4.5,
        });
    }
    return found;
}

// Contrast of one label against the picture; the worst 5% of pixels are
// ignored (glass edges and highlights under a letter's corner).
function contrastOf({rect, alpha, color, own}, picture, scale) {
    const {pixels, width, height, stride, channels} = picture;
    const [x0, y0, x1, y1] = rect.map(v => Math.round(v * scale));
    const values = [];
    for (let y = Math.max(0, y0); y < Math.min(height, y1); y += 2) {
        for (let x = Math.max(0, x0); x < Math.min(width, x1); x += 2) {
            const i = y * stride + x * channels;
            // A symbol's own disc was hidden with it.
            const disc = own.alpha / 255;
            const behind = [own.red, own.green, own.blue].map((c, k) => c * disc + pixels[i + k] * (1 - disc));
            const a = luminance(...behind);
            const b = luminance(...color.map((c, k) => c * alpha + behind[k] * (1 - alpha)));
            values.push((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05));
        }
    }
    values.sort((p, q) => p - q);
    return values[Math.floor(values.length * 0.05)] ?? Infinity;
}

// Waits until a surface keeps its place and size (its opening animation ended).
async function stopsMoving(root, sleep) {
    let last = null;
    for (let still = 0, waited = 0; still < 3 && waited < MAX_OPEN_MS; waited += 100) {
        const e = root()?.mapped ? root().get_transformed_extents() : null;
        const now = e && [e.origin.x, e.origin.y, e.size.width, e.size.height].map(Math.round).join();
        still = now !== null && now === last ? still + 1 : 0;
        last = now;
        await sleep(100);
    }
}

async function surfaces(extension, sleep) {
    const ModalDialog = await import('resource:///org/gnome/shell/ui/modalDialog.js');
    const Dialog = await import('resource:///org/gnome/shell/ui/dialog.js');
    const {LaunchWindow} = await import(`file://${extension.path}/glass/surfaces/launchWindowManager.js`);
    const {Launcher} = await import(`file://${extension.path}/glass/surfaces/launcherManager.js`);
    const area = Main.panel.statusArea;
    const showVolume = () => Main.osdWindowManager.showAll(Gio.ThemedIcon.new('audio-volume-high-symbolic'), 'Speakers', 0.5, 1);
    let dialog = null;
    return [
        {name: 'top bar', open: () => global.display.emit('restacked'), root: () => Main.panel, close() {}, clear: true},
        {
            name: 'system menu', open: () => area['fluid-glass-system-menu'].menu.open(false),
            root: () => area['fluid-glass-system-menu'].menu.actor, close: () => area['fluid-glass-system-menu'].menu.close(false),
        },
        {
            name: 'Control Center', open: () => Main.panel.toggleQuickSettings(),
            root: () => Main.layoutManager.uiGroup.get_children().find(a => a.mapped && a.has_style_class_name?.('fluid-glass-cc-menu')) ?? area.quickSettings.menu.actor,
            close: () => Main.panel.closeQuickSettings(),
        },
        {
            // GNOME's own menu. Its button only shows for an item another
            // extension adds that the Control Center cannot show.
            name: 'Quick Settings', root: () => area.quickSettings.menu.actor,
            open: () => {
                area.quickSettings.container.show();
                area.quickSettings.menu.open(false);
            },
            close: () => {
                area.quickSettings.menu.close(false);
                area.quickSettings.container.hide();
            },
        },
        {
            name: 'Notification Center', open: () => Main.panel.toggleCalendar(),
            root: () => extension.stateObj._subsystems.topbar.instance._notificationCenter?._column ?? area.dateMenu.menu.actor,
            close: () => Main.panel.closeCalendar(),
        },
        {
            name: 'banner', open: () => Main.notify('Contrast test', 'The body of a notification'),
            root: () => Main.messageTray._bannerBin.get_first_child(), close: () => Main.messageTray._hideNotification(false),
        },
        {
            name: 'top bar in the overview', open: () => Main.overview.show(), root: () => Main.panel, close: () => Main.overview.hide(), clear: true,
        },
        {
            name: 'banner in the overview', root: () => Main.messageTray._bannerBin.get_first_child(),
            open: async () => {
                Main.overview.show();
                await sleep(700);
                Main.notify('Contrast test', 'A notification over the search box');
            },
            close: async () => {
                Main.messageTray._hideNotification(false);
                Main.overview.hide();
                await sleep(500);
            },
        },
        {
            name: 'volume pop-up', open: showVolume, keepOpen: showVolume,
            root: () => Main.osdWindowManager._osdWindows.find(w => w.visible), close: () => sleep(1200),
        },
        {
            name: 'dialog', root: () => dialog.dialogLayout, close: () => dialog.close(),
            open: () => {
                dialog = new ModalDialog.ModalDialog();
                dialog.contentLayout.add_child(new Dialog.MessageDialogContent({title: 'Contrast test', description: 'The text of a dialog'}));
                dialog.addButton({label: 'OK', action: () => dialog.close()});
                dialog.open();
            },
        },
        Launcher.instance && {name: 'launcher', open: () => Launcher.instance.open(), root: () => Launcher.instance._panel, close: () => Launcher.instance.close()},
        LaunchWindow.instance && {
            name: 'Applications', alwaysDark: true, open: () => Main.overview.showApps(), root: () => LaunchWindow.instance._panel,
            close: () => { Main.overview.showApps(); Main.overview.hide(); },
        },
    ].filter(Boolean);
}

export async function runContrast({extension, log, check, sleep, screenshot}) {
    // FG_TEST_BACKDROPS=white,black: only these backdrops.
    const names = (GLib.getenv('FG_TEST_BACKDROPS') ?? Object.keys(BACKDROPS).filter(name => name !== 'picture').join(',')).split(',');
    // FG_TEST_STYLE=dark: only this style.
    const styles = (GLib.getenv('FG_TEST_STYLE') ?? 'dark,light').split(',');
    const shots = GLib.getenv('FG_TEST_SHOTS');
    const dir = shots ?? GLib.dir_make_tmp('fg-contrast-XXXXXX');
    Main.overview.hide();
    await sleep(1000);
    const list = await surfaces(extension, sleep);
    const {liveBackdropGlasses} = await import(`file://${extension.path}/glass/rendering/glassRegistry.js`);
    const desktop = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
    for (const [scheme, name] of styles.flatMap(style => names.map(backdrop => [style, backdrop]))) {
        desktop.set_string('color-scheme', `prefer-${scheme}`);
        const wall = new St.Widget({
            layout_manager: new Clutter.FixedLayout(), clip_to_allocation: true,
            width: global.stage.width, height: global.stage.height,
        });
        BACKDROPS[name](wall);
        Main.layoutManager.uiGroup.insert_child_above(wall, global.window_group);
        await sleep(300);
        for (const surface of list) {
            await surface.open();
            await sleep(200);
            await stopsMoving(surface.root, sleep);
            surface.keepOpen?.();
            await sleep(SETTLE_MS);
            const root = surface.root();
            const where = `${surface.name} over ${name}, ${scheme} style`;
            if (!root?.mapped) {
                check(false, `${where}: opens`);
                continue;
            }
            const isLight = g => scheme === 'light' && !(surface.alwaysDark && g._owner.startsWith('launcher'));
            const switched = [...liveBackdropGlasses].filter(g => g.mapped && g.get_paint_opacity() > 0 && g.uniformValues.get('light_scheme') !== Number(isLight(g)));
            check(switched.length === 0, `${where}: glass follows the system style${switched.map(g => `; not ${g._owner}`).join('')}`);
            if (shots)
                await screenshot(`${dir}/${where.replace(/,? /g, '-')}.png`);
            const texts = textOf(root);
            const opacities = texts.map(t => t.actor.opacity);
            texts.forEach(t => { t.actor.opacity = 0; });
            await sleep(80);
            const file = `${dir}/behind.png`;
            await screenshot(file);
            texts.forEach((t, i) => { t.actor.opacity = opacities[i]; });
            const pixbuf = GdkPixbuf.Pixbuf.new_from_file(file);
            const picture = {
                pixels: pixbuf.get_pixels(), width: pixbuf.width, height: pixbuf.height,
                stride: pixbuf.rowstride, channels: pixbuf.n_channels,
            };
            for (const text of texts)
                text.contrast = contrastOf(text, picture, pixbuf.width / global.stage.width);
            if (surface.clear) {
                // The bar has no glass to hold the backdrop back, so on a busy
                // one no color reads everywhere: it must use the better one. (Near
                // the middle it keeps the one it has, which costs up to 20%.)
                const scale = pixbuf.width / global.stage.width;
                const pairs = texts.map(t => [t.contrast, contrastOf({...t, color: luminance(...t.color) > 0.5 ? DARK : LIGHT}, picture, scale)])
                    .filter(pair => pair.every(Number.isFinite));
                const [used, unused] = [0, 1].map(k => pairs.reduce((sum, pair) => sum + pair[k], 0) / pairs.length);
                check(used >= Math.min(4.5, unused * 0.8), `${where}: uses the more readable text color (${pairs.length} texts, ${used.toFixed(1)}:1, the other ${unused.toFixed(1)}:1)`);
                await surface.close();
                await sleep(350);
                continue;
            }
            const faint = texts.filter(t => t.contrast < t.wanted).sort((a, b) => a.contrast - b.contrast);
            const worst = Math.min(...texts.map(t => t.contrast));
            check(faint.length === 0, `${where}: text is readable (${texts.length} texts, lowest ${worst.toFixed(1)}:1)${
                faint.slice(0, 6).map(t => `; ${t.name} ${t.contrast.toFixed(1)} of ${t.wanted}, rgb ${t.color} alpha ${t.alpha.toFixed(2)}`).join('')}`);
            await surface.close();
            await sleep(350);
        }
        wall.destroy();
        await sleep(200);
    }
    desktop.reset('color-scheme');
    log('INFO', `contrast measured in the ${styles.join(' and ')} style over ${names.join(', ')}`);
}
