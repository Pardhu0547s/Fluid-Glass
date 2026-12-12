import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {_} from '../i18n.js';
import {styleStatusMenu} from './statusMenu.js';
import {PRESETS, applyPreset} from '../../presets.js';
import {getDesktopLook, setDesktopLook} from '../../desktopLook.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';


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
        this._macLookToggle = new PopupMenu.PopupSwitchMenuItem(_('macOS Look'),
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

        // Kept short: the sliders, dock position and everything else are in
        // Fluid Glass Settings.
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._presetItems = new Map();
        this._dockPositionItems = new Map();
        const activePreset = this._masterSettings?.get_string('glass-preset') ?? 'tahoe-crystal';
        this._presetSub = new PopupMenu.PopupSubMenuMenuItem(_('Preset'));
        this._presetSub.add_style_class_name('fluid-glass-preset-row');
        this._presetValue = new St.Label({
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'fluid-glass-preset-value',
        });
        this._presetSub.insert_child_below(this._presetValue, this._presetSub._triangleBin);
        for (const preset of PRESETS) {
            const item = new PopupMenu.PopupMenuItem(_(preset.title));
            item.connect('activate', () => this._applyPreset(preset.id));
            this._presetItems.set(preset.id, item);
            this._presetSub.menu.addMenuItem(item);
        }
        this.menu.addMenuItem(this._presetSub);
        this._syncPresets(activePreset);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const prefsItem = new PopupMenu.PopupMenuItem(_('Settings…'));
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
        const active = PRESETS.find(p => p.id === activeId);
        this._presetValue?.set_text(active ? _(active.title) : _('Custom'));
        for (const [id, item] of this._presetItems) {
            item.setOrnament(id === activeId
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
