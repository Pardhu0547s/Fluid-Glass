import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Slider from 'resource:///org/gnome/shell/ui/slider.js';

import {_} from '../i18n.js';
import {styleStatusMenu} from './statusMenu.js';
import {PRESETS, applyPreset, setOnAllSurfaces} from '../../presets.js';
import {getDesktopLook, setDesktopLook} from '../../desktopLook.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

class SliderItem extends PopupMenu.PopupBaseMenuItem {
    static {
        GObject.registerClass(this);
    }

    _init(title, min, max, initialValue, formatFn, onValueChanged) {
        super._init({
            activate: false,
            hover: false,
            can_focus: false,
            style_class: 'fluid-glass-fg-slider-item',
        });

        this._min = min;
        this._max = max;
        this._formatFn = formatFn;
        this._onValueChanged = onValueChanged;
        this._updating = false;

        const box = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });

        const header = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            x_expand: true,
            style_class: 'fluid-glass-fg-slider-header',
        });

        const label = new St.Label({
            text: title,
            x_expand: true,
            style_class: 'fluid-glass-fg-slider-title',
        });
        this._valLabel = new St.Label({
            text: formatFn(initialValue),
            style_class: 'fluid-glass-fg-slider-val',
        });
        header.add_child(label);
        header.add_child(this._valLabel);
        box.add_child(header);

        const norm = (initialValue - min) / (max - min);
        this._slider = new Slider.Slider(Math.max(0, Math.min(1, norm)));
        this._slider.add_style_class_name('fluid-glass-fg-track');
        this._slider.x_expand = true;
        this._slider.x_align = Clutter.ActorAlign.FILL;

        this._slider.connect('notify::value', () => {
            if (this._updating)
                return;
            const currentVal = this._min + this._slider.value * (this._max - this._min);
            this._valLabel.text = this._formatFn(currentVal);
            this._onValueChanged(currentVal);
        });

        box.add_child(this._slider);
        this.add_child(box);
    }

    setValue(val) {
        this._updating = true;
        const norm = (val - this._min) / (this._max - this._min);
        this._slider.value = Math.max(0, Math.min(1, norm));
        this._valLabel.text = this._formatFn(val);
        this._updating = false;
    }
}

export const FluidGlassMenu = GObject.registerClass({
    GTypeName: 'FluidGlass_Menu',
}, class FluidGlassMenu extends PanelMenu.Button {
    _init(extension) {
        super._init(0.5, _('Fluid Glass'), false);
        this.connect('destroy', () => this._release());
        this.add_style_class_name('fluid-glass-status-button');
        this._extension = extension;
        this._disposed = false;
        this._settingsIds = [];

        try {
            this._glassSettings = extension?.getGlassSettings?.() ?? null;
        } catch (_e) {
            this._glassSettings = null;
        }

        try {
            this._masterSettings = extension?.getSettings?.('org.gnome.shell.extensions.fluid-glass') ?? null;
        } catch (_e) {
            this._masterSettings = null;
        }

        try {
            this._dockSettings = extension?.getSettings?.('org.gnome.shell.extensions.fluid-glass.dock') ?? null;
        } catch (_e) {
            this._dockSettings = null;
        }

        try {
            this._topbarSettings = extension?.getSettings?.('org.gnome.shell.extensions.fluid-glass.topbar') ?? null;
        } catch (_e) {
            this._topbarSettings = null;
        }

        const iconFile = Gio.File.new_for_path(GLib.build_filenamev([
            extension.path, 'icons', 'fluid-glass-symbolic.svg',
        ]));
        this._panelIcon = new St.Icon({
            style_class: 'system-status-icon',
            gicon: new Gio.FileIcon({file: iconFile}),
        });
        this.add_child(this._panelIcon);

        styleStatusMenu(this.menu, 'fluid-glass-menu-content');
        this._buildMenu();
        this._bindSettings();
    }

    _buildMenu() {
        const isEnabled = this._masterSettings?.get_boolean('enable-glass-shaders') ?? true;
        this._toggle = new PopupMenu.PopupSwitchMenuItem(_('Liquid Glass'), isEnabled);
        this._toggle.add_style_class_name('fluid-glass-status-toggle');
        this._toggle.connect('toggled', (_item, state) => {
            if (this._masterSettings)
                this._masterSettings.set_boolean('enable-glass-shaders', state);
        });
        this.menu.addMenuItem(this._toggle);

        // Dark glass: the dark, frosted backing behind text (off = clear glass).
        this._darkToggle = new PopupMenu.PopupSwitchMenuItem(_('Dark Glass'),
            this._glassSettings?.get_boolean('glass-dark') ?? true);
        this._darkToggle.add_style_class_name('fluid-glass-status-toggle');
        this._darkToggle.connect('toggled', (_item, state) =>
            this._glassSettings?.set_boolean('glass-dark', state));
        this.menu.addMenuItem(this._darkToggle);

        // Separate tiles (on) or one merged sheet (off) for top-bar menus.
        this._tilesToggle = new PopupMenu.PopupSwitchMenuItem(_('Separate Tiles'),
            this._glassSettings?.get_boolean('menu-tiles') ?? true);
        this._tilesToggle.add_style_class_name('fluid-glass-status-toggle');
        this._tilesToggle.connect('toggled', (_item, state) =>
            this._glassSettings?.set_boolean('menu-tiles', state));
        this.menu.addMenuItem(this._tilesToggle);

        // Desktop look: Mac (Fluid Glass GTK theme, MacTahoe icons) or Ubuntu (Yaru).
        this._macLookToggle = new PopupMenu.PopupSwitchMenuItem(_('macOS Look (off: Ubuntu)'),
            getDesktopLook() === 'mac');
        this._macLookToggle.add_style_class_name('fluid-glass-status-toggle');
        this._macLookToggle.connect('toggled', (_item, state) => {
            try {
                setDesktopLook(state ? 'mac' : 'ubuntu');
            } catch (e) {
                this._macLookToggle.setToggleState(getDesktopLook() === 'mac');
                Main.notify(_('Fluid Glass'), e.message);
            }
        });
        this.menu.addMenuItem(this._macLookToggle);
        const matHeader = new PopupMenu.PopupMenuItem(_('Material Adjustments'), {
            reactive: false,
            can_focus: false,
        });
        matHeader.add_style_class_name('fluid-glass-status-section-title');
        this.menu.addMenuItem(matHeader);

        const currentBlur = this._glassSettings?.get_int('dock-blur-radius') ?? 0;
        this._blurSlider = new SliderItem(
            _('Blur Radius'),
            0, 32,
            currentBlur,
            v => `${Math.round(v)}px`,
            v => {
                const val = Math.round(v);
                setOnAllSurfaces(this._glassSettings, 'blur-radius', val);
            }
        );
        this.menu.addMenuItem(this._blurSlider);

        const currentTint = this._glassSettings?.get_double('dock-tint-strength') || 0.12;
        this._tintSlider = new SliderItem(
            _('Tint Strength'),
            0, 0.35,
            currentTint,
            v => `${Math.round(v * 100)}%`,
            v => {
                const val = Number(v.toFixed(2));
                setOnAllSurfaces(this._glassSettings, 'tint-strength', val);
            }
        );
        this.menu.addMenuItem(this._tintSlider);

        const currentSat = this._glassSettings?.get_double('dock-saturation') || 1.5;
        this._satSlider = new SliderItem(
            _('Saturation'),
            1.0, 2.0,
            currentSat,
            v => `${v.toFixed(2)}×`,
            v => {
                const val = Number(v.toFixed(2));
                setOnAllSurfaces(this._glassSettings, 'saturation', val);
            }
        );
        this.menu.addMenuItem(this._satSlider);

        const currentFrost = this._glassSettings?.get_double('glass-menu-frost') ?? 0.0;
        this._frostSlider = new SliderItem(
            _('Menu Frost'),
            0, 1,
            currentFrost,
            v => `${Math.round(v * 100)}%`,
            v => this._glassSettings?.set_double('glass-menu-frost', Number(v.toFixed(2)))
        );
        this.menu.addMenuItem(this._frostSlider);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const presetHeader = new PopupMenu.PopupMenuItem(_('Presets'), {
            reactive: false,
            can_focus: false,
        });
        presetHeader.add_style_class_name('fluid-glass-status-section-title');
        this.menu.addMenuItem(presetHeader);

        this._presetItems = new Map();
        const activePreset = this._masterSettings?.get_string('glass-preset') ?? 'tahoe-crystal';

        for (const preset of PRESETS) {
            const item = new PopupMenu.PopupMenuItem(_(preset.title));
            item.setOrnament(preset.id === activePreset
                ? PopupMenu.Ornament.CHECK
                : PopupMenu.Ornament.NONE);
            item.connect('activate', () => {
                this._applyPreset(preset.id);
            });
            this._presetItems.set(preset.id, item);
            this.menu.addMenuItem(item);
        }

        this._dockPositionItems = new Map();
        if (this._dockSettings?.settings_schema?.has_key('dock-location')) {
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            const dockPosSub = new PopupMenu.PopupSubMenuMenuItem(_('Dock Position'));
            const positions = [
                [0, _('Bottom')],
                [1, _('Left')],
                [2, _('Right')],
            ];
            const activeLoc = this._dockSettings.get_int('dock-location');
            for (const [loc, label] of positions) {
                const posItem = new PopupMenu.PopupMenuItem(label);
                posItem.setOrnament(loc === activeLoc
                    ? PopupMenu.Ornament.CHECK
                    : PopupMenu.Ornament.NONE);
                posItem.connect('activate', () => {
                    this._dockSettings?.set_int('dock-location', loc);
                });
                this._dockPositionItems.set(loc, posItem);
                dockPosSub.menu.addMenuItem(posItem);
            }
            this.menu.addMenuItem(dockPosSub);
        }

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const prefsItem = new PopupMenu.PopupMenuItem(_('Fluid Glass Settings…'));
        prefsItem.connect('activate', () => {
            this.menu.close();
            if (typeof this._extension?.openPreferences === 'function') {
                this._extension.openPreferences();
            } else {
                try {
                    GLib.spawn_command_line_async('gnome-extensions prefs fluid-glass@pardhu0547s.github.io');
                } catch (e) {
                    logError(e, 'fluid-glass: openPreferences');
                }
            }
        });
        this.menu.addMenuItem(prefsItem);
    }

    _applyPreset(presetId) {
        applyPreset(presetId, {
            master: this._masterSettings,
            glass: this._glassSettings,
            topbar: this._topbarSettings,
        });
        this._syncPresets(presetId);
    }

    _syncPresets(activeId) {
        for (const [id, item] of this._presetItems) {
            item.setOrnament(id === activeId
                ? PopupMenu.Ornament.CHECK
                : PopupMenu.Ornament.NONE);
        }
    }

    _syncDockPositions(activeLoc) {
        for (const [loc, item] of this._dockPositionItems) {
            item.setOrnament(loc === activeLoc
                ? PopupMenu.Ornament.CHECK
                : PopupMenu.Ornament.NONE);
        }
    }

    _bindSettings() {
        this._ifaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._settingsIds.push([
            this._ifaceSettings,
            this._ifaceSettings.connect('changed::gtk-theme', () =>
                this._macLookToggle?.setToggleState(getDesktopLook() === 'mac')),
        ]);
        if (this._masterSettings) {
            this._settingsIds.push([
                this._masterSettings,
                this._masterSettings.connect('changed::enable-glass-shaders', () => {
                    const en = this._masterSettings.get_boolean('enable-glass-shaders');
                    this._toggle.setToggleState(en);
                })
            ]);
            this._settingsIds.push([
                this._masterSettings,
                this._masterSettings.connect('changed::glass-preset', () => {
                    const preset = this._masterSettings.get_string('glass-preset');
                    this._syncPresets(preset);
                })
            ]);
        }

        if (this._glassSettings) {
            this._settingsIds.push([
                this._glassSettings,
                this._glassSettings.connect('changed::glass-dark', () =>
                    this._darkToggle?.setToggleState(this._glassSettings.get_boolean('glass-dark'))),
            ]);
            this._settingsIds.push([
                this._glassSettings,
                this._glassSettings.connect('changed::menu-tiles', () =>
                    this._tilesToggle?.setToggleState(this._glassSettings.get_boolean('menu-tiles'))),
            ]);
            this._settingsIds.push([
                this._glassSettings,
                this._glassSettings.connect('changed::dock-blur-radius', () => {
                    this._blurSlider.setValue(this._glassSettings.get_int('dock-blur-radius'));
                })
            ]);
            this._settingsIds.push([
                this._glassSettings,
                this._glassSettings.connect('changed::dock-tint-strength', () => {
                    this._tintSlider.setValue(this._glassSettings.get_double('dock-tint-strength'));
                })
            ]);
            this._settingsIds.push([
                this._glassSettings,
                this._glassSettings.connect('changed::dock-saturation', () => {
                    this._satSlider.setValue(this._glassSettings.get_double('dock-saturation'));
                })
            ]);
            if (this._glassSettings.settings_schema?.has_key('glass-menu-frost')) {
                this._settingsIds.push([
                    this._glassSettings,
                    this._glassSettings.connect('changed::glass-menu-frost', () => {
                        this._frostSlider.setValue(this._glassSettings.get_double('glass-menu-frost'));
                    })
                ]);
            }
        }

        if (this._dockSettings?.settings_schema?.has_key('dock-location')) {
            this._settingsIds.push([
                this._dockSettings,
                this._dockSettings.connect('changed::dock-location', () => {
                    this._syncDockPositions(this._dockSettings.get_int('dock-location'));
                })
            ]);
        }
    }

    _release() {
        if (this._disposed)
            return;
        this._disposed = true;
        for (const [settings, id] of this._settingsIds) {
            try { settings.disconnect(id); } catch (_e) {}
        }
        this._settingsIds = [];
        this._presetItems?.clear();
        this._dockPositionItems?.clear();
        this._glassSettings = null;
        this._masterSettings = null;
        this._dockSettings = null;
        this._topbarSettings = null;
        this._extension = null;
    }

    destroy() {
        this._release();
        super.destroy();
    }
});
