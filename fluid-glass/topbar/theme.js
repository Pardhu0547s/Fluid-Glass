import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {sanitizeFontFamily, sanitizeFontWeight} from './cssValues.js';
import {resolveAccentColor} from '../core/distroColors.js';
import {
    captureBackdropStripSamples,
    decideUseDarkText,
    isHighContrast,
    subscribeContrastEvents,
} from '../glass/contrastSampler.js';
import { reportError } from '../core/report.js';

const FILE_NAME = 'fluid-glass-dynamic.css';
const OVERVIEW_CLASS = 'fluid-glass-overview-transparent';
const SECTION_DARK_CLASS = 'fluid-glass-bar-dark';
const SECTION_LIGHT_CLASS = 'fluid-glass-bar-light';

const clamp01 = v => Math.max(0, Math.min(1, v));

export class ThemeManager {
    constructor(extension) {
        this._extension = extension;
        this._enabled = false;
        this._settings = null;
        this._settingsId = 0;
        this._glassSettings = null;
        this._glassSettingsId = 0;
        this._masterSettings = null;
        this._masterSettingsId = 0;
        this._desktop = null;
        this._desktopId = 0;
        this._desktopAccentId = 0;
        this._background = null;
        this._backgroundId = 0;
        this._fullscreenId = 0;
        this._monitorsId = 0;
        this._contrastId = 0;
        this._contrastSerial = 0;
        this._autoTextIsDark = null;
        this._sectionDark = {left: null, center: null, right: null};
        this._unsubscribeContrast = null;
        this._themeContext = null;
        this._themeChangedId = 0;
        this._overviewShowingId = 0;
        this._overviewHidingId = 0;
        this._file = null;
        this._loaded = false;
        this._applying = false;
        this._lastCss = null;
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;

        try {
            this._settings = this._extension?.getSettings?.() ?? null;
        } catch (_e) {
            this._settings = null;
        }
        if (this._settings) {
            this._settingsId = this._settings.connect('changed', () => {
                if (!this._usesAdaptiveContrast())
                    this._clearSectionContrastClasses();
                this._rebuild();
                this.requestContrastUpdate(80);
            });
        }

        try {
            this._glassSettings = this._extension?.getGlassSettings?.() ?? null;
        } catch (_e) {
            this._glassSettings = null;
        }
        if (this._glassSettings?.settings_schema?.has_key('top-bar-enable-adaptive-text-color')) {
            this._glassSettingsId = this._glassSettings.connect(
                'changed::top-bar-enable-adaptive-text-color', () => {
                    this._autoTextIsDark = null;
                    this._clearSectionContrastClasses();
                    this._rebuild();
                    this.requestContrastUpdate(80);
                });
        }

        try {
            this._masterSettings = this._extension?.getMasterSettings?.() ?? null;
        } catch (_e) {
            this._masterSettings = null;
        }
        if (this._masterSettings) {
            this._masterSettingsId = this._masterSettings.connect(
                'changed::accent-color', () => this._rebuild());
        }

        this._desktop = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._desktopAccentId = this._desktop.connect(
            'changed::accent-color', () => {
                this._rebuild();
            });
        this._desktopGtkThemeId = this._desktop.connect(
            'changed::gtk-theme', () => {
                this._rebuild();
            });

        this._background = new Gio.Settings({
            schema_id: 'org.gnome.desktop.background',
        });
        this._backgroundId = this._background.connect(
            'changed', () => this.requestContrastUpdate(600));

        this._fullscreenId = global.display.connect(
            'in-fullscreen-changed', () => this.requestContrastUpdate(200));
        this._monitorsId = Main.layoutManager.connect(
            'monitors-changed', () => this.requestContrastUpdate(200));

        this._unsubscribeContrast = subscribeContrastEvents((reason) => {
            if (reason === 'theme') {
                this._autoTextIsDark = null;
                this._clearSectionContrastClasses();
            }
            this.requestContrastUpdate(reason === 'theme' ? 60 : 160);
        });

        this._themeContext = St.ThemeContext.get_for_stage(global.stage);
        this._themeChangedId = this._themeContext.connect('changed', () => {
            if (!this._applying)
                this._reload();
        });

        this._overviewShowingId = Main.overview.connect('showing', () => {
            this._setOverview(true);
            this.requestContrastUpdate(300);
        });
        this._overviewHidingId = Main.overview.connect('hiding', () => {
            this._setOverview(false);
            this.requestContrastUpdate(300);
        });

        const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'fluid-glass']);
        GLib.mkdir_with_parents(dir, 0o755);
        this._file = Gio.File.new_for_path(GLib.build_filenamev([dir, FILE_NAME]));

        this._rebuild();
        this._setOverview(Main.overview.visible);
        this.requestContrastUpdate(250);
    }

    _rebuild() {
        const css = this._generate();
        if (css === this._lastCss && this._loaded)
            return;
        try {
            const bytes = new TextEncoder().encode(css);
            this._file.replace_contents(
                bytes, null, false,
                Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        } catch (e) {
            logError(e, 'fluid-glass: writing dynamic stylesheet');
            return;
        }
        this._lastCss = css;
        this._reload();
    }

    _reload() {
        const theme = this._themeContext?.get_theme();
        if (!theme || !this._file)
            return;
        this._applying = true;
        try {
            if (this._loaded)
                theme.unload_stylesheet(this._file);
            theme.load_stylesheet(this._file);
            this._loaded = true;
        } catch (e) {
            logError(e, 'fluid-glass: loading dynamic stylesheet');
        } finally {
            this._applying = false;
        }
    }

    requestContrastUpdate(delay = 180) {
        if (!this._enabled)
            return;
        this._contrastSerial++;
        if (this._contrastId) {
            GLib.Source.remove(this._contrastId);
            this._contrastId = 0;
        }
        if (!this._usesAdaptiveContrast())
            return;

        this._contrastId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, Math.max(0, delay), () => {
                this._contrastId = 0;
                this._sampleContrast().catch(e =>
                    logError(e, 'fluid-glass: sampling panel contrast'));
                return GLib.SOURCE_REMOVE;
            });
    }

    _settingString(key, fallback) {
        try {
            return this._settings ? this._settings.get_string(key) : fallback;
        } catch (_e) {
            return fallback;
        }
    }

    _panelIsTransparentNow() {
        if (this._settingString('appearance', 'tahoe-transparent') ===
            'tahoe-transparent')
            return true;
        if (!Main.overview.visible)
            return false;
        return this._settingString('overview-mode', 'transparent') !== 'keep';
    }

    _usesAdaptiveContrast() {
        try {
            if (this._glassSettings?.settings_schema?.has_key('top-bar-enable-adaptive-text-color') &&
                !this._glassSettings.get_boolean('top-bar-enable-adaptive-text-color'))
                return false;
        } catch (e) {
            reportError('topbar/theme.js:224', e);
        }
        return this._panelIsTransparentNow();
    }

    _clearSectionContrastClasses() {
        this._sectionDark = {left: null, center: null, right: null};
        const p = Main.panel;
        if (!p)
            return;
        for (const box of [p._leftBox, p._centerBox, p._rightBox]) {
            box?.remove_style_class_name?.(SECTION_DARK_CLASS);
            box?.remove_style_class_name?.(SECTION_LIGHT_CLASS);
        }
    }

    _applySectionClass(box, useDark) {
        if (!box)
            return;
        if (useDark) {
            box.remove_style_class_name(SECTION_LIGHT_CLASS);
            box.add_style_class_name(SECTION_DARK_CLASS);
        } else {
            box.remove_style_class_name(SECTION_DARK_CLASS);
            box.add_style_class_name(SECTION_LIGHT_CLASS);
        }
    }

    async _sampleContrast() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!this._enabled || !monitor || !this._usesAdaptiveContrast()) {
            this._clearSectionContrastClasses();
            return;
        }

        const serial = ++this._contrastSerial;
        const panel = Main.panel;
        const rawH = panel?.height > 0 ? panel.height : 24;
        const rect = {
            x: monitor.x,
            y: Math.round(monitor.y),
            width: Math.max(1, monitor.width),
            height: Math.max(8, Math.min(48, Math.round(rawH))),
        };
        const samples = await captureBackdropStripSamples(rect, panel ? [panel] : null, 96);
        if (!this._enabled || serial !== this._contrastSerial || !samples)
            return;

        const darkText = decideUseDarkText(samples.overall, 'auto', this._autoTextIsDark);

        if (panel && rect.width > 0) {
            const sections = [
                ['left', panel._leftBox],
                ['center', panel._centerBox],
                ['right', panel._rightBox],
            ];
            for (const [slot, box] of sections) {
                if (!box || !box.mapped || box.width <= 0)
                    continue;
                let bx = 0;
                try {
                    [bx] = box.get_transformed_position();
                } catch (_e) {
                    continue;
                }
                const rel0 = clamp01((bx - rect.x) / rect.width);
                const rel1 = clamp01((bx + box.width - rect.x) / rect.width);
                const secLuma = rel1 > rel0 ? samples.sliceLuminance(rel0, rel1) : samples.overall;
                const secDark = decideUseDarkText(secLuma, 'auto', this._sectionDark[slot]);
                this._sectionDark[slot] = secDark;
                this._applySectionClass(box, secDark);
            }
        }

        if (darkText === this._autoTextIsDark)
            return;
        this._autoTextIsDark = darkText;
        this._rebuild();
    }

    _generate() {
        const s = this._settings;
        const gi = (k, d) => {
            try { return s ? s.get_int(k) : d; } catch (_e) { return d; }
        };
        const gd = (k, d) => {
            try { return s ? s.get_double(k) : d; } catch (_e) { return d; }
        };
        const gs = (k, d) => {
            try { return s ? s.get_string(k) : d; } catch (_e) { return d; }
        };
        const gb = (k, d) => {
            try { return s ? s.get_boolean(k) : d; } catch (_e) { return d; }
        };

        const appearance = gs('appearance', 'tahoe-transparent');
        const hc = isHighContrast();
        const lightFg = hc ? '255, 255, 255' : '245, 245, 247';
        const darkFg = hc ? '0, 0, 0' : '29, 29, 31';

        const useDarkFg = Boolean(this._usesAdaptiveContrast() && this._autoTextIsDark);
        const fg = useDarkFg ? darkFg : lightFg;

        const lines = [];
        const panel = [];

        if (appearance === 'tahoe-transparent')
            panel.push('background-color: transparent;');
        else if (appearance === 'translucent') {
            panel.push('background-color: rgba(22, 28, 38, 0.45);');
            panel.push('border-bottom: 1px solid rgba(255, 255, 255, 0.18);');
            panel.push('box-shadow: 0 4px 16px rgba(0, 0, 0, 0.28);');
        } else if (appearance === 'solid')
            panel.push('background-color: #12141a;');

        panel.push(`color: rgb(${fg}) !important;`);

        const h = gi('panel-height', 24);
        if (h > 0)
            panel.push(`height: ${h}px !important;`);

        const fam = sanitizeFontFamily(gs('font-family', ''));
        panel.push(`font-family: "${fam || 'Cantarell'}";`);
        const fs = gd('font-size-pt', 10.5);
        if (fs > 0)
            panel.push(`font-size: ${fs}pt;`);
        const fw = sanitizeFontWeight(gs('font-weight', 'normal'));
        if (fw)
            panel.push(`font-weight: ${fw};`);

        lines.push(`#panel.fluid-glass { ${panel.join(' ')} }`);

        // Other apps' top-bar menus: at least this wide (they grow to fit
        // their content) and this text size.
        const appMenuWidth = gi('app-menu-min-width', 260);
        const appMenuFont = gd('app-menu-font-size', 9.0);
        lines.push(`.popup-menu-content.fluid-glass-extra-status-menu-content { min-width: ${appMenuWidth}px; font-size: ${appMenuFont}pt; }`);
        lines.push(`.popup-menu-content.fluid-glass-extra-status-menu-content .popup-menu-item { font-size: ${appMenuFont}pt; }`);

        const buttonText = [`color: rgb(${fg}) !important;`];
        if (fs > 0)
            buttonText.push(`font-size: ${fs}pt;`);
        if (fw)
            buttonText.push(`font-weight: ${fw};`);
        lines.push(`#panel.fluid-glass .panel-button { ${buttonText.join(' ')} }`);
        lines.push(`#panel.fluid-glass .panel-button StLabel, #panel.fluid-glass .fluid-glass-system-logo-glyph, #panel.fluid-glass .fluid-glass-system-logo-silhouette { color: rgb(${fg}) !important; }`);
        lines.push('#panel.fluid-glass .panel-button .fluid-glass-active-app ' +
            `{ font-weight: 600; color: rgb(${fg}) !important; }`);
        lines.push(`#panel.fluid-glass .system-status-icon, #panel.fluid-glass StIcon { color: rgb(${fg}) !important; }`);
        lines.push(`#panel.fluid-glass .clock-display-box .clock { color: rgb(${fg}) !important; }`);
        lines.push(`#panel.fluid-glass .fluid-glass-battery-percentage { color: rgb(${fg}) !important; }`);
        lines.push(`.fluid-glass-control-center-icon { color: rgb(${fg}) !important; }`);

        // No shadows on top-bar text and icons: they blur the letters.
        const shadow = 'none';
        lines.push(`#panel.fluid-glass { text-shadow: ${shadow}; }`);
        lines.push(`#panel.fluid-glass StIcon { icon-shadow: ${shadow}; }`);

        lines.push(`#panel.fluid-glass.${OVERVIEW_CLASS} { background-color: transparent; }`);

        const pad = gi('h-padding', 10);
        const spacing = gi('item-spacing', 0);
        const radius = Math.max(0, gi('corner-radius', 99));
        const ms = Math.max(0, gi('transition-ms', 120));

        const base = [
            'background-color: transparent;',
            `border-radius: ${radius}px;`,
            `transition-duration: ${ms}ms;`,
        ];
        if (pad >= 0) {
            const minimumPad = Math.min(pad, 5);
            base.push(`-natural-hpadding: ${pad}px; ` +
                `-minimum-hpadding: ${minimumPad}px;`);
        }
        if (spacing >= 0)
            base.push(`margin-left: ${spacing}px; margin-right: ${spacing}px;`);
        lines.push(`#panel.fluid-glass .panel-button { ${base.join(' ')} }`);

        const hov = clamp01(gd('hover-opacity', 0.12));
        const act = clamp01(gd('active-opacity', 0.20));
        const showMenuBg = gb('show-menu-background', true);
        lines.push(`#panel.fluid-glass .panel-button:hover { background-color: rgba(${fg}, ${hov}); }`);
        if (showMenuBg) {
            lines.push(`#panel.fluid-glass .panel-button:active, #panel.fluid-glass .panel-button:checked, #panel.fluid-glass .panel-button:focus { background-color: rgba(${fg}, ${act}); }`);
            lines.push(`#panel.fluid-glass .panel-button:checked:hover, #panel.fluid-glass .panel-button:active:hover { background-color: rgba(${fg}, ${clamp01(act + 0.04)}); }`);
        } else {
            lines.push('#panel.fluid-glass .panel-button:active, #panel.fluid-glass .panel-button:checked { background-color: transparent; }');
        }

        for (const [cls, col, sh] of [
            [SECTION_DARK_CLASS, darkFg, 'none'],
            [SECTION_LIGHT_CLASS, lightFg, 'none'],
        ]) {
            lines.push(`#panel.fluid-glass .${cls}, #panel.fluid-glass .${cls} .panel-button, #panel.fluid-glass .${cls} .panel-button StLabel, #panel.fluid-glass .${cls} .panel-button .fluid-glass-active-app, #panel.fluid-glass .${cls} .fluid-glass-system-logo-glyph, #panel.fluid-glass .${cls} .fluid-glass-system-logo-silhouette, #panel.fluid-glass .${cls} .system-status-icon, #panel.fluid-glass .${cls} StIcon, #panel.fluid-glass .${cls} .clock-display-box .clock, #panel.fluid-glass .${cls} .fluid-glass-battery-percentage, #panel.fluid-glass .${cls} .fluid-glass-control-center-icon { color: rgb(${col}) !important; text-shadow: ${sh}; }`);
            lines.push(`#panel.fluid-glass .${cls} StIcon { icon-shadow: ${sh}; }`);
            lines.push(`#panel.fluid-glass .${cls} .panel-button:hover { background-color: rgba(${col}, ${hov}); }`);
            if (showMenuBg) {
                lines.push(`#panel.fluid-glass .${cls} .panel-button:active, #panel.fluid-glass .${cls} .panel-button:checked, #panel.fluid-glass .${cls} .panel-button:focus { background-color: rgba(${col}, ${act}); }`);
                lines.push(`#panel.fluid-glass .${cls} .panel-button:checked:hover, #panel.fluid-glass .${cls} .panel-button:active:hover { background-color: rgba(${col}, ${clamp01(act + 0.04)}); }`);
            }
        }

        const accent = resolveAccentColor(this._masterSettings, this._settings);
        const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(accent);
        const [r, g, b] = match
            ? [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)]
            : [0, 122, 255];

        lines.push(`
.fluid-glass-cc-tile-icon:checked,
.fluid-glass-cc-tile:checked .fluid-glass-cc-tile-icon,
.fluid-glass-cc-tile.fluid-glass-cc-tile-compact:checked .fluid-glass-cc-tile-icon,
.fluid-glass-cc-tile-compact .fluid-glass-cc-tile-icon:checked,
.fluid-glass-cc-light .fluid-glass-cc-tile-icon:checked,
.fluid-glass-cc-light .fluid-glass-cc-tile:checked .fluid-glass-cc-tile-icon,
.fluid-glass-cc-light .fluid-glass-cc-tile.fluid-glass-cc-tile-compact:checked .fluid-glass-cc-tile-icon,
.fluid-glass-cc-light .fluid-glass-cc-tile-compact .fluid-glass-cc-tile-icon:checked {
    color: ${accent} !important;
}

.fluid-glass-ui-popup-content .quick-toggle:checked,
.fluid-glass-ui-popup-content .quick-toggle-has-menu .quick-toggle:checked,
.fluid-glass-ui-popup-content .quick-toggle-menu-button:checked {
    background-color: rgba(${r}, ${g}, ${b}, 0.78) !important;
}

.fluid-glass-ui-popup-content .quick-toggle:checked:hover,
.fluid-glass-ui-popup-content .quick-toggle:checked:focus,
.fluid-glass-ui-popup-content .quick-toggle-has-menu .quick-toggle:checked:hover,
.fluid-glass-ui-popup-content .quick-toggle-has-menu .quick-toggle:checked:focus,
.fluid-glass-ui-popup-content .quick-toggle-menu-button:checked:hover,
.fluid-glass-ui-popup-content .quick-toggle-menu-button:checked:focus {
    background-color: rgba(${r}, ${g}, ${b}, 0.90) !important;
}

.modal-dialog.fluid-glass-modal-dialog .modal-dialog-button-box .modal-dialog-linked-button.default,
.modal-dialog.fluid-glass-modal-dialog .modal-dialog-button-box .modal-dialog-button.default,
.modal-dialog.fluid-glass-modal-dialog .modal-dialog-linked-button.default,
.modal-dialog.fluid-glass-modal-dialog .modal-dialog-button.default {
    background-color: rgba(${r}, ${g}, ${b}, 0.72) !important;
}

.modal-dialog.fluid-glass-modal-dialog .modal-dialog-button-box .modal-dialog-linked-button.default:hover,
.modal-dialog.fluid-glass-modal-dialog .modal-dialog-button-box .modal-dialog-button.default:hover,
.modal-dialog.fluid-glass-modal-dialog .modal-dialog-button-box .modal-dialog-linked-button.default:focus,
.modal-dialog.fluid-glass-modal-dialog .modal-dialog-button-box .modal-dialog-button.default:focus,
.modal-dialog.fluid-glass-modal-dialog .modal-dialog-button-box .modal-dialog-linked-button.default:focus:hover,
.modal-dialog.fluid-glass-modal-dialog .modal-dialog-button-box .modal-dialog-button.default:focus:hover,
.modal-dialog.fluid-glass-modal-dialog .modal-dialog-linked-button.default:hover,
.modal-dialog.fluid-glass-modal-dialog .modal-dialog-button.default:hover,
.modal-dialog.fluid-glass-modal-dialog .modal-dialog-linked-button.default:focus,
.modal-dialog.fluid-glass-modal-dialog .modal-dialog-button.default:focus {
    background-color: rgba(${r}, ${g}, ${b}, 0.86) !important;
}

.fluid-glass-fg-track,
.fluid-glass-system-menu-content.fluid-glass-light .fluid-glass-fg-track {
    -barlevel-active-background-color: ${accent} !important;
}

.toggle-switch:checked {
    background-color: ${accent} !important;
}

.fluid-glass-cc-slot-shield:checked,
.fluid-glass-cc-slot-shield:focus {
    border-color: ${accent} !important;
}

.fluid-glass-nc-widget-size-control,
.fluid-glass-nc-ring-cpu,
.fluid-glass-nc-light .fluid-glass-nc-ring-cpu {
    -fluid-glass-ring-fill: ${accent} !important;
}

.fluid-glass-nc-widget-size-control {
    background-color: ${accent} !important;
}

.fluid-glass-nc-bar-chart,
.fluid-glass-nc-dark .fluid-glass-nc-bar-chart,
.fluid-glass-nc-light .fluid-glass-nc-bar-chart {
    -fluid-glass-bar-fill: rgba(${r}, ${g}, ${b}, 0.55) !important;
    -fluid-glass-bar-highlight: ${accent} !important;
}

.fluid-glass-nc-sparkline,
.fluid-glass-nc-dark .fluid-glass-nc-sparkline,
.fluid-glass-nc-light .fluid-glass-nc-sparkline {
    -fluid-glass-spark-primary: ${accent} !important;
}

.fluid-glass-status-menu-content .popup-menu-item:checked,
.fluid-glass-extra-status-menu-content .popup-menu-item:checked,
.fluid-glass-system-menu-content .popup-menu-item:checked,
.fluid-glass-system-menu-content.fluid-glass-dark .popup-menu-item:checked,
.fluid-glass-system-menu-content.fluid-glass-light .popup-menu-item:checked {
    color: ${accent} !important;
}

.popup-menu-ornament:checked,
.popup-menu-item:checked .popup-menu-ornament {
    color: ${accent} !important;
}

.popup-menu-content.fluid-glass-menu-root .calendar-today,
.popup-menu-content.fluid-glass-menu-root .calendar-today:hover,
.popup-menu-content.fluid-glass-menu-root .calendar-today:active,
.popup-menu-content.fluid-glass-menu-root .calendar-today:checked,
.popup-menu-content.fluid-glass-menu-root .calendar-today:selected,
.popup-menu-content.fluid-glass-menu-root .calendar-today:focus,
.fluid-glass-menu-root .calendar-today,
.fluid-glass-menu-root .calendar-today:hover,
.fluid-glass-menu-root .calendar-today:active,
.fluid-glass-menu-root .calendar-today:checked,
.fluid-glass-menu-root .calendar-today:selected,
.fluid-glass-menu-root .calendar-today:focus {
    background-color: ${accent} !important;
}
`);

        return lines.join('\n');
    }

    _setOverview(showing) {
        const panel = Main.panel;
        if (!panel)
            return;
        let mode = 'transparent';
        try {
            mode = this._settings ? this._settings.get_string('overview-mode') : 'transparent';
        } catch (_e) {
            mode = 'transparent';
        }
        const transparent = showing && mode !== 'keep';
        if (transparent)
            panel.add_style_class_name(OVERVIEW_CLASS);
        else
            panel.remove_style_class_name(OVERVIEW_CLASS);
    }

    destroy() {
        this._enabled = false;
        this._contrastSerial++;

        if (this._unsubscribeContrast) {
            this._unsubscribeContrast();
            this._unsubscribeContrast = null;
        }
        if (this._contrastId) {
            GLib.Source.remove(this._contrastId);
            this._contrastId = 0;
        }

        if (this._settingsId) {
            this._settings.disconnect(this._settingsId);
            this._settingsId = 0;
        }
        if (this._glassSettingsId && this._glassSettings) {
            this._glassSettings.disconnect(this._glassSettingsId);
            this._glassSettingsId = 0;
        }
        if (this._masterSettingsId && this._masterSettings) {
            this._masterSettings.disconnect(this._masterSettingsId);
            this._masterSettingsId = 0;
        }
        if (this._desktopAccentId && this._desktop) {
            this._desktop.disconnect(this._desktopAccentId);
            this._desktopAccentId = 0;
        }
        if (this._desktopGtkThemeId && this._desktop) {
            this._desktop.disconnect(this._desktopGtkThemeId);
            this._desktopGtkThemeId = 0;
        }
        if (this._backgroundId && this._background) {
            this._background.disconnect(this._backgroundId);
            this._backgroundId = 0;
        }
        if (this._fullscreenId) {
            global.display.disconnect(this._fullscreenId);
            this._fullscreenId = 0;
        }
        if (this._monitorsId) {
            Main.layoutManager.disconnect(this._monitorsId);
            this._monitorsId = 0;
        }
        if (this._themeChangedId && this._themeContext) {
            this._themeContext.disconnect(this._themeChangedId);
            this._themeChangedId = 0;
        }
        if (this._overviewShowingId) {
            Main.overview.disconnect(this._overviewShowingId);
            this._overviewShowingId = 0;
        }
        if (this._overviewHidingId) {
            Main.overview.disconnect(this._overviewHidingId);
            this._overviewHidingId = 0;
        }

        this._clearSectionContrastClasses();
        Main.panel?.remove_style_class_name(OVERVIEW_CLASS);

        const theme = this._themeContext?.get_theme();
        if (this._loaded && theme && this._file) {
            this._applying = true;
            try {
                theme.unload_stylesheet(this._file);
            } catch (_e) {
                // Expected: the object may already be gone.
            } finally {
                this._applying = false;
            }
        }
        this._loaded = false;
        this._lastCss = null;

        try {
            this._file?.delete(null);
        } catch (_e) {
            // Expected: the object may already be gone.
        }

        this._themeContext = null;
        this._desktop = null;
        this._background = null;
        this._settings = null;
        this._glassSettings = null;
        this._masterSettings = null;
        this._file = null;
        this._extension = null;
    }
}
