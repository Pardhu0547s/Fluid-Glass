import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {_} from '../i18n.js';
import {settingsText, shellText} from '../compat/borrowedStrings.js';
import {VolumeService} from '../services/volume.js';
import {BrightnessService} from '../services/brightness.js';
import {ConnectivityService} from '../services/connectivity.js';
import {MediaService} from '../services/media.js';
import {QuickSettingsBridge} from '../services/quickSettingsBridge.js';
import {ExtensionAdapters} from '../services/extensionAdapters.js';
import {
    PowerProfilesService,
    powerProfileShortLabel,
} from '../services/powerProfiles.js';
import {
    CCMediaCard,
    CCSlider,
    CCTile,
} from './ccTile.js';
import {CCGrid} from './ccGrid.js';
import {bundledIcon} from '../icons.js';
import {attachGlass, attachMultiRegionGlass} from '../../glass/glassEffect.js';
import {AdaptiveClassContrast} from '../../glass/contrastSampler.js';
import {Spring, stepMenuSpring, addFrameTicker, removeFrameTicker, motionAllowed } from '../../glass/animation.js';
import { reportError } from '../../core/report.js';

import {
    AIRDROP_APP_IDS,
    BACK_GLASS_KEY,
    COLOR_SCHEMA,
    ORDER_KEY,
    POWER_PROFILES,
    SIZES_KEY,
} from './controlCenter/constants.js';
import {EditorMethods} from './controlCenter/editor.js';
import {ExtensionTileMethods} from './controlCenter/extensionTiles.js';
import {newControlCenterIcon} from './controlCenter/icon.js';

export const ControlCenter = GObject.registerClass({
    GTypeName: 'FluidGlass_ControlCenter',
}, class ControlCenter extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, _('Control Center'), false);
        this.add_style_class_name('fluid-glass-control-center-button');

        this._extension = extension;
        this._openId = 0;
        this._springOpenId = 0;
        this._springTickId = 0;
        this._serviceIds = [];
        this._gsettingsIds = [];
        this._extensionTiles = new Map();
        this._extensionEntries = new Map();
        this._extensionOrder = [];
        this._controls = new Map();
        this._settings = null;
        this._settingsIds = [];
        this._glassSettingsIds = [];
        this._localOrder = null;
        this._localSizes = null;
        this._editing = false;
        this._selected = null;
        this._galleryKey = null;
        this._syncing = false;
        this._syncDirty = false;
        this._disposed = false;
        this._glassHandle = null;
        this._adaptive = null;

        this.connect('destroy', () => {
            this._disposed = true;
        });

        this._buildCustom();
    }

    _buildCustom() {
        this.add_child(newControlCenterIcon());

        try {
            this._volume = new VolumeService();
        } catch (e) {
            logError(e, 'fluid-glass: VolumeService');
            this._volume = { available: false, level: 0, setLevel() {}, inputAvailable: false, inputLevel: 0, setInputLevel() {}, toggleMute() {}, connect() { return 0; }, disconnect() {} };
        }
        try {
            this._brightness = new BrightnessService();
        } catch (e) {
            logError(e, 'fluid-glass: BrightnessService');
            this._brightness = { available: false, level: 0, setLevel() {}, refresh() {}, connect() { return 0; }, disconnect() {} };
        }
        try {
            this._net = new ConnectivityService();
        } catch (e) {
            logError(e, 'fluid-glass: ConnectivityService');
            this._net = { connect() { return 0; }, disconnect() {} };
        }
        try {
            this._media = new MediaService();
        } catch (e) {
            logError(e, 'fluid-glass: MediaService');
            this._media = { connect() { return 0; }, disconnect() {} };
        }
        try {
            this._powerProfiles = new PowerProfilesService();
        } catch (e) {
            logError(e, 'fluid-glass: PowerProfilesService');
            this._powerProfiles = { connect() { return 0; }, disconnect() {} };
        }
        try {
            this._qsBridge = new QuickSettingsBridge();
            this._qsBridge.enable();
        } catch (e) {
            logError(e, 'fluid-glass: QuickSettingsBridge');
            this._qsBridge = { items: [], enable() {}, destroy() {}, connect() { return 0; }, disconnect() {} };
        }
        try {
            this._adapters = new ExtensionAdapters();
            this._adapters.enable();
        } catch (e) {
            logError(e, 'fluid-glass: ExtensionAdapters');
            this._adapters = { entries: [], enable() {}, destroy() {}, connect() { return 0; }, disconnect() {} };
        }

        this._iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._notif = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
        const color = Gio.SettingsSchemaSource.get_default()
            ?.lookup(COLOR_SCHEMA, true);
        this._color = color?.has_key('night-light-enabled')
            ? new Gio.Settings({schema_id: COLOR_SCHEMA})
            : null;
        try {
            this._settings = this._extension?.getSettings?.() ?? null;
        } catch (_e) {
            this._settings = null;
        }
        this._addDarkGlassOnce();

        if (this._settings) {
            this._settingsIds.push(
                this._settings.connect(`changed::${BACK_GLASS_KEY}`, () => {
                    this._syncAppearance();
                    this._rebuildGlass();
                })
            );
        }

        this._buildPopup();

        if (this._volume && typeof this._volume.connect === 'function') {
            this._serviceIds.push([this._volume, this._volume.connect('changed', () => {
                if (this._disposed)
                    return;
                if (!this.menu?.isOpen) {
                    this._syncDirty = true;
                    return;
                }
                const prevVolAvail = this._controls.get('sound')?.available;
                const prevMicAvail = this._controls.get('microphone')?.available;
                this._setCard('sound', this._volume.available,
                    this._volume.level, this._soundSfIcon(this._volume.iconName));
                this._setCard('microphone', this._volume.inputAvailable,
                    this._volume.inputLevel, this._volume.inputIconName);
                if (prevVolAvail !== this._volume.available || prevMicAvail !== this._volume.inputAvailable)
                    this._layoutControls();
            })]);
        }
        if (this._brightness && typeof this._brightness.connect === 'function') {
            this._serviceIds.push([this._brightness, this._brightness.connect('changed', () => {
                if (this._disposed)
                    return;
                if (!this.menu?.isOpen) {
                    this._syncDirty = true;
                    return;
                }
                const prevAvail = this._controls.get('display')?.available;
                this._setCard('display', this._brightness.available,
                    this._brightness.level,
                    this._tahoeIcon('tahoe-brightness-low-symbolic.svg', 'display-brightness-symbolic'));
                if (prevAvail !== this._brightness.available)
                    this._layoutControls();
            })]);
        }
        if (this._media && typeof this._media.connect === 'function') {
            this._serviceIds.push([this._media, this._media.connect('changed', () => {
                if (this._disposed)
                    return;
                if (!this.menu?.isOpen) {
                    this._syncDirty = true;
                    return;
                }
                this._mediaCard.setTrack(this._media.title, this._media.artist,
                    this._media.artUrl, this._media.playing);
            })]);
        }
        for (const svc of [this._net,
            this._powerProfiles, this._qsBridge, this._adapters]) {
            if (svc && typeof svc.connect === 'function')
                this._serviceIds.push([svc, svc.connect('changed', () => this._requestSync())]);
        }
        for (const s of [this._iface, this._notif, this._color].filter(Boolean))
            this._gsettingsIds.push([s, s.connect('changed', () => this._requestSync())]);
        const glassSettings = this._darkGlassSettings();
        if (glassSettings)
            this._gsettingsIds.push([glassSettings, glassSettings.connect('changed::glass-dark', () => this._requestSync())]);
        const appSystem = Shell.AppSystem.get_default();
        this._serviceIds.push([appSystem,
            appSystem.connect('installed-changed', () => this._requestSync())]);
        this._serviceIds.push([Main.sessionMode,
            Main.sessionMode.connect('updated', () => {
                if (!Main.sessionMode.allowSettings && this._editing)
                    this._setEditing(false);
                this._sync();
            })]);
        for (const key of [ORDER_KEY, SIZES_KEY]) {
            if (this._settings)
                this._settingsIds.push(this._settings.connect(`changed::${key}`,
                    () => this._requestSync()));
        }

        this._openId = this.menu.connect('open-state-changed', (_m, open) => {
            if (!open) {
                this._setEditing(false);
            } else {
                this._brightness.refresh?.();
                this._qsBridge.enable();
                this._adapters.enable();
                this._sync();
            }
        });

        this._sync();
    }

    _requestSync() {
        if (this._disposed)
            return;
        if (!this.menu?.isOpen) {
            this._syncDirty = true;
            return;
        }
        this._sync();
    }

    _buildPopup() {
        this.menu.actor.add_style_class_name('fluid-glass-cc-menu');
        this.menu.actor.set_style('background: transparent !important; background-color: transparent !important; box-shadow: none !important; border: none !important;');
        this.menu.box.remove_style_class_name('popup-menu-content');
        this.menu.box.add_style_class_name('fluid-glass-cc-popup');
        this.menu.box.set_style('background: transparent !important; background-color: transparent !important; box-shadow: none !important; border: none !important; padding: 6px !important;');
        if (this.menu._boxPointer?.bin)
            this.menu._boxPointer.bin.set_style('background: transparent !important; background-color: transparent !important; box-shadow: none !important; border: none !important; padding: 0 !important;');
        this._syncAppearance();

        const content = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'fluid-glass-cc-content',
        });

        this._wifiTile = this._tile(
            this._tahoeIcon('tahoe-wifi-symbolic.svg', 'network-wireless-signal-good-symbolic'),
            _('Wi-Fi'), () => this._net.setWifi(this._wifiTile.checked));
        this._wiredTile = this._tile('network-wired-symbolic',
            settingsText('Network'), () => this._openSettings('network'), false);
        this._btTile = this._tile('bluetooth-active-symbolic', _('Bluetooth'),
            () => this._net.setBluetooth(this._btTile.checked));
        this._airDropTile = this._tile(
            this._tahoeIcon('tahoe-airdrop-symbolic.svg', 'network-transmit-receive-symbolic'),
            _('Share'), () => this._openAirDrop(), false);
        const stageManager = this._tile(
            this._tahoeIcon('tahoe-stage-manager-symbolic.svg', 'preferences-desktop-multitasking-symbolic'),
            _('Stage Manager'),
            () => {
                if (!Main.sessionMode?.hasOverview)
                    return;
                this.menu.close();
                Main.overview.toggle();
            }, false);
        const mirroring = this._tile(
            this._tahoeIcon('tahoe-screen-mirroring-symbolic.svg', 'video-joined-displays-symbolic'),
            _('Screen Mirroring'), () => this._openSettings('display'), false);
        this._darkTile = this._tile(
            this._tahoeIcon('tahoe-dark-mode-symbolic.svg', 'dark-mode-symbolic'),
            _('Dark Mode'),
            () => {
                try {
                    this._iface.set_string('color-scheme',
                        this._darkTile.checked ? 'prefer-dark' : 'default');
                } catch (e) {
                    reportError('topbar/widgets/controlCenter.js:322', e);
                }
            });
        this._darkGlassTile = this._tile(
            this._tahoeIcon('tahoe-dark-glass-symbolic.svg', 'weather-clear-night-symbolic'),
            _('Dark Glass'),
            () => this._darkGlassSettings()?.set_boolean('glass-dark', this._darkGlassTile.checked));
        const screenshot = this._tile(
            this._tahoeIcon('tahoe-screenshot-symbolic.svg', 'screenshot-selection-symbolic'),
            _('Screenshot'), () => {
                if (Main.sessionMode?.isLocked || Main.sessionMode?.isGreeter)
                    return;
                this.menu.close();
                Main.screenshotUI?.open();
            }, false);
        this._focusTile = this._tile(
            this._tahoeIcon('tahoe-focus-symbolic.svg', 'weather-clear-night-symbolic'),
            _('Focus'),
            () => {
                try {
                    this._notif.set_boolean(
                        'show-banners', !this._focusTile.checked);
                } catch (e) {
                    reportError('topbar/widgets/controlCenter.js:343', e);
                }
            });
        this._airplaneTile = this._tile('airplane-mode-symbolic',
            shellText('Airplane Mode'),
            () => this._net.setAirplane(this._airplaneTile.checked));
        this._powerTile = this._tile('power-profile-balanced-symbolic',
            settingsText('Power'), () => this._cyclePowerProfile(), false);
        this._nightLightTile = this._tile('night-light-symbolic',
            shellText('Night Light'),
            () => {
                try {
                    this._color?.set_boolean('night-light-enabled',
                        this._nightLightTile.checked);
                } catch (e) {
                    reportError('topbar/widgets/controlCenter.js:356', e);
                }
            });

        this._mediaCard = new CCMediaCard();
        this._mediaCard.connect('previous', () => this._media.previous());
        this._mediaCard.connect('play-pause', () => this._media.playPause());
        this._mediaCard.connect('next', () => this._media.next());

        this._brightCard = new CCSlider(
            _('Display'),
            this._tahoeIcon('tahoe-brightness-low-symbolic.svg', 'display-brightness-symbolic'),
            this._tahoeIcon('tahoe-brightness-high-symbolic.svg', 'display-brightness-symbolic'),
            false,
            this._tahoeIcon('tahoe-display-symbolic.svg', 'video-display-symbolic'));
        this._brightCard.connect('moved', (_c, v) => this._brightness.setLevel(v));
        this._brightCard.connect('accessory-clicked',
            () => this._openSettings('display'));
        this._volCard = new CCSlider(
            _('Sound'),
            this._tahoeIcon('tahoe-sound-low-symbolic.svg', 'audio-volume-low-symbolic'),
            this._tahoeIcon('tahoe-sound-high-symbolic.svg', 'audio-volume-high-symbolic'),
            true,
            this._tahoeIcon('tahoe-airplay-audio-symbolic.svg', 'audio-speakers-symbolic'));
        this._volCard.connect('moved', (_c, v) => this._volume.setLevel(v));
        this._volCard.connect('icon-clicked', () => this._volume.toggleMute());
        this._volCard.connect('accessory-clicked',
            () => this._openSettings('sound'));
        this._micCard = new CCSlider(
            shellText('Microphone'), 'microphone-sensitivity-medium-symbolic',
            'microphone-sensitivity-high-symbolic', true);
        this._micCard.connect('moved',
            (_c, v) => this._volume.setInputLevel(v));
        this._micCard.connect('icon-clicked',
            () => this._volume.toggleInputMute());

        const wide = ['wide', 'small'];
        for (const [id, actor, title, sizes] of [
            ['wifi', this._wifiTile, _('Wi-Fi'), wide],
            ['network', this._wiredTile, settingsText('Network'), wide],
            ['media', this._mediaCard, _('Now Playing'), ['large']],
            ['bluetooth', this._btTile, _('Bluetooth'), wide],
            ['airdrop', this._airDropTile, _('Share'), wide],
            ['stage-manager', stageManager, _('Stage Manager'), wide],
            ['screen-mirroring', mirroring, _('Screen Mirroring'), wide],
            ['dark-mode', this._darkTile, _('Dark Mode'), wide],
            ['dark-glass', this._darkGlassTile, _('Dark Glass'), wide],
            ['screenshot', screenshot, _('Screenshot'), wide],
            ['focus', this._focusTile, _('Focus'), wide],
            ['airplane', this._airplaneTile, shellText('Airplane Mode'), wide],
            ['power-mode', this._powerTile, settingsText('Power Mode'), wide],
            ['night-light', this._nightLightTile, shellText('Night Light'), wide],
            ['display', this._brightCard, _('Display'), []],
            ['sound', this._volCard, _('Sound'), []],
            ['microphone', this._micCard, shellText('Microphone'), []],
        ]) {
            const control = {
                id, actor, title, sizes,
                slider: sizes.length === 0,
                available: true,
                shape: sizes[0] ?? null,
            };
            this._newSlot(control);
            this._controls.set(id, control);
        }

        this._grid = new CCGrid();
        content.add_child(this._grid);
        this._sliderBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'fluid-glass-cc-sliders',
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        content.add_child(this._sliderBox);
        this._buildEditor(content);

        this._editButton = new St.Button({
            style_class: 'fluid-glass-cc-edit-controls',
            accessible_name: _('Edit Controls'),
            label: _('Edit Controls'),
            can_focus: true,
            x_align: Clutter.ActorAlign.CENTER,
        });
        this._editButton.connect('clicked',
            () => this._setEditing(!this._editing));
        content.add_child(this._editButton);

        this.menu.box.add_child(content);

        this._rebuildGlass();

        this._adaptive = new AdaptiveClassContrast({
            label: 'controlCenter',
            logger: console,
            perElement: false,
            intervalMs: 280,
            lightClass: 'fluid-glass-cc-light',
            darkClass: 'fluid-glass-cc-dark',
            getTargets: () => (this.menu?.box ? [this.menu.box] : []),
            getGlasses: () => (this._glassHandle?.glass ? [this._glassHandle.glass] : []),
            getEnabled: () => this._isAdaptiveTextEnabled(),
            getPreference: () => this._getAdaptiveTextPreference(),
            shouldDefer: () => {
                if (!this.menu?.isOpen)
                    return true;
                const [sx, sy] = this.menu.box.get_scale?.() ?? [1, 1];
                return sx < 0.99 || sy < 0.99;
            },
            getInitialRect: () => {
                const box = this.menu?.box;
                if (!box || !box.visible)
                    return null;
                const [px, py] = box.get_transformed_position();
                const [aw, ah] = box.get_size();
                if (!Number.isFinite(px) || !Number.isFinite(py) || aw < 2 || ah < 2)
                    return null;
                const [sx] = box.get_scale?.() ?? [1, 1];
                const scaleX = Number.isFinite(sx) && sx > 0 ? sx : 1;
                const x = Math.round(px - aw * (1 - scaleX) * 0.5);
                return {x, y: Math.round(py), width: Math.round(aw), height: Math.round(ah)};
            },
        });

        const glassSettings = this._extension?.getGlassSettings?.();
        if (glassSettings) {
            const updateAdaptive = () => {
                this._syncAppearance();
                if (this._adaptive.isEnabled()) {
                    if (this.menu?.isOpen)
                        this._adaptive.start(false);
                } else {
                    this._adaptive.stop(true);
                }
            };
            for (const k of [
                'panel-menu-enable-adaptive-text-color',
                'panel-menu-adaptive-text-preference',
                'quick-settings-enable-adaptive-text-color',
                'quick-settings-adaptive-text-preference',
            ]) {
                if (glassSettings.settings_schema.has_key(k))
                    this._glassSettingsIds.push(glassSettings.connect(`changed::${k}`, updateAdaptive));
            }
            const updateGlass = () => {
                const blur = glassSettings.get_int('panel-menu-blur-radius');
                const tintCol = glassSettings.get_string('panel-menu-tint-color') || '#ffffff';
                const tintStr = glassSettings.get_double('panel-menu-tint-strength');
                const bright = glassSettings.get_double('panel-menu-brightness');
                const contrast = glassSettings.get_double('panel-menu-contrast');
                const sat = glassSettings.get_double('panel-menu-saturation');
                const corner = glassSettings.get_double('panel-menu-corner-radius');
                const useBack = this._settings?.get_boolean(BACK_GLASS_KEY) ?? false;
                const exp = useBack ? glassSettings.get_int('panel-menu-glass-expand') : 0;

                this._glassHandle?.update({
                    blurRadius: blur,
                    tintColor: tintCol,
                    tintStrength: tintStr,
                    brightness: bright,
                    contrast,
                    saturation: sat,
                    cornerRadius: corner,
                    expand: exp,
                });
            };
            for (const k of [
                'panel-menu-blur-radius', 'panel-menu-tint-color',
                'panel-menu-tint-strength', 'panel-menu-brightness',
                'panel-menu-contrast', 'panel-menu-saturation',
                'panel-menu-corner-radius', 'panel-menu-glass-expand',
                'dock-blur-radius', 'dock-tint-color',
                'dock-tint-strength', 'dock-brightness',
                'dock-contrast', 'dock-saturation',
            ]) {
                if (glassSettings.settings_schema.has_key(k))
                    this._glassSettingsIds.push(glassSettings.connect(`changed::${k}`, updateGlass));
            }
        }

        const spring = new Spring(120, 22, 1.0);
        let lastTime = 0;

        const startSpring = targetValue => {
            if (this._springTickId !== 0) {
                removeFrameTicker(this._springTickId);
                this._springTickId = 0;
            }
            if (!motionAllowed()) {
                this.menu.box.set_scale(1.0, 1.0);
                this.menu.box.opacity = targetValue === 1 ? 255 : 0;
                return;
            }
            spring.target = targetValue;
            lastTime = GLib.get_monotonic_time();
            this._springTickId = addFrameTicker(() => {
                if (this._disposed || !this.menu?.box) {
                    this._springTickId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                const currentTime = GLib.get_monotonic_time();
                const elapsedMs = (currentTime - lastTime) / 1000;
                lastTime = currentTime;
                const frame = stepMenuSpring(spring, elapsedMs);
                if (frame.stopped)
                    this._springTickId = 0;

                this.menu.box.set_scale(frame.scale, frame.scale);
                this.menu.box.opacity = frame.opacity;

                if (frame.stopped && frame.closing) {
                    this.menu.actor.hide();
                    this.menu.box.opacity = 0;
                } else if (frame.stopped && !frame.closing) {
                    this.menu.box.set_scale(1.0, 1.0);
                    this.menu.box.opacity = 255;
                    this._adaptive?.update();
                }
                return frame.stopped ? GLib.SOURCE_REMOVE : GLib.SOURCE_CONTINUE;
            }, 16);
        };

        this._springOpenId = this.menu.connect('open-state-changed', (_m, isOpen) => {
            if (isOpen) {
                this.menu.box.set_pivot_point(0.5, 0);
                this._syncAppearance();
                startSpring(1);
                this._adaptive?.start(true);
            } else {
                this._adaptive?.stop(false);
                startSpring(0);
            }
        });
    }

    _rebuildGlass() {
        if (this._glassHandle) {
            try {
                this._glassHandle.destroy();
            } catch (e) {
                logError(e, 'fluid-glass: destroy glass handle');
            }
            this._glassHandle = null;
        }

        const glassSettings = this._extension?.getGlassSettings?.();
        const blurRadius = glassSettings?.get_int('panel-menu-blur-radius') ?? 0;
        const tintColor = glassSettings?.get_string('panel-menu-tint-color') ?? '#ffffff';
        const tintStrength = glassSettings?.get_double('panel-menu-tint-strength') ?? 0.12;
        const brightness = glassSettings?.get_double('panel-menu-brightness') ?? 1.0;
        const contrast = glassSettings?.get_double('panel-menu-contrast') ?? 1.0;
        const saturation = glassSettings?.get_double('panel-menu-saturation') ?? 1.5;
        const cornerRadius = glassSettings?.get_double('panel-menu-corner-radius') ?? 26.0;
        const expand = glassSettings?.get_int('panel-menu-glass-expand') ?? 3;

        const useBackGlass = this._settings?.get_boolean(BACK_GLASS_KEY) ?? false;

        const options = {
            owner: 'controlCenter',
            menu: this.menu,
            outline: 'panel-menu',
            settings: glassSettings,
            cornerRadius,
            blurRadius,
            tintColor,
            tintStrength,
            brightness,
            contrast,
            saturation,
            expand: useBackGlass ? expand : 0,
        };

        try {
            if (useBackGlass) {
                this._glassHandle = attachGlass(this.menu.box, options);
            } else {
                this._glassHandle = attachMultiRegionGlass(
                    this.menu.box,
                    () => this._getVisibleModules(),
                    options
                );
            }
        } catch (e) {
            logError(e, 'fluid-glass: attachGlass / attachMultiRegionGlass');
        }
    }

    _getVisibleModules() {
        const modules = [];
        if (this._grid) {
            for (const child of this._grid.get_children()) {
                if (!child.visible || !child.mapped)
                    continue;
                const actor = child.has_style_class_name?.('fluid-glass-cc-tile')
                    ? child
                    : (child.get_first_child?.() ?? child);
                if (actor.visible && actor.mapped)
                    modules.push(actor);
            }
        }
        if (this._sliderBox) {
            for (const child of this._sliderBox.get_children()) {
                if (!child.visible || !child.mapped)
                    continue;
                const actor = child.get_first_child?.() ?? child;
                if (actor.visible && actor.mapped)
                    modules.push(actor);
            }
        }
        if (this._toolbar && this._toolbar.visible && this._toolbar.mapped)
            modules.push(this._toolbar);
        if (this._gallery && this._gallery.visible && this._gallery.mapped)
            modules.push(this._gallery);
        if (this._editButton && this._editButton.visible && this._editButton.mapped)
            modules.push(this._editButton);
        return modules;
    }

    _soundSfIcon(iconName) {
        if (!iconName || iconName.includes('muted'))
            return this._tahoeIcon('tahoe-sound-muted-symbolic.svg', iconName || 'audio-volume-muted-symbolic');
        if (iconName.includes('high') || iconName.includes('overamplified'))
            return this._tahoeIcon('tahoe-sound-high-symbolic.svg', iconName);
        if (iconName.includes('medium'))
            return this._tahoeIcon('tahoe-sound-medium-symbolic.svg', iconName);
        return this._tahoeIcon('tahoe-sound-low-symbolic.svg', iconName);
    }

    _tahoeIcon(filename, fallbackName = '') {
        return bundledIcon(filename, fallbackName);
    }

    _tile(iconName, title, onClick, toggleMode = true) {
        const tile = new CCTile(iconName, title);
        tile.toggle_mode = toggleMode;
        tile.connect('clicked', () => {
            if (!this._syncing && !this._editing)
                onClick();
        });
        return tile;
    }


    _airDropApp() {
        const appSystem = Shell.AppSystem.get_default();
        for (const id of AIRDROP_APP_IDS) {
            if (id === 'bluetooth-sendto.desktop' && !this._net.bluetoothAvailable)
                continue;
            const app = appSystem.lookup_app(id);
            if (app)
                return app;
        }
        return null;
    }

    _openAirDrop() {
        if (!Main.sessionMode?.allowSettings)
            return;
        const app = this._airDropApp();
        if (!app) {
            this._openSettings('sharing');
            return;
        }
        this.menu.close();
        app.activate();
    }

    _cyclePowerProfile() {
        const profiles = this._powerProfiles.profiles;
        const index = profiles.indexOf(this._powerProfiles.activeProfile);
        const next = profiles[(index + 1) % profiles.length];
        if (next)
            this._powerProfiles.setProfile(next);
    }

    _openSettings(panel = '') {
        if (!Main.sessionMode?.allowSettings)
            return;
        if (!GLib.find_program_in_path('gnome-control-center'))
            return;
        try {
            const command = panel
                ? `gnome-control-center ${panel}`
                : 'gnome-control-center';
            Gio.AppInfo.create_from_commandline(command, null,
                Gio.AppInfoCreateFlags.NONE).launch([], null);
            this.menu.close();
        } catch (e) {
            logError(e, 'fluid-glass: launch settings');
        }
    }

    _isAdaptiveTextEnabled() {
        const gs = this._extension?.getGlassSettings?.();
        if (!gs)
            return true;
        try {
            if (gs.settings_schema.has_key('panel-menu-enable-adaptive-text-color'))
                return gs.get_boolean('panel-menu-enable-adaptive-text-color');
            if (gs.settings_schema.has_key('quick-settings-enable-adaptive-text-color'))
                return gs.get_boolean('quick-settings-enable-adaptive-text-color');
        } catch (e) {
            reportError('topbar/widgets/controlCenter.js:1145', e);
        }
        return true;
    }

    _getAdaptiveTextPreference() {
        const gs = this._extension?.getGlassSettings?.();
        if (!gs)
            return 'auto';
        try {
            if (gs.settings_schema.has_key('panel-menu-adaptive-text-preference'))
                return gs.get_string('panel-menu-adaptive-text-preference');
            if (gs.settings_schema.has_key('quick-settings-adaptive-text-preference'))
                return gs.get_string('quick-settings-adaptive-text-preference');
        } catch (e) {
            reportError('topbar/widgets/controlCenter.js:1158', e);
        }
        return 'auto';
    }

    _syncAppearance() {
        if (!this.menu?.box)
            return;
        this.menu.box.remove_style_class_name('popup-menu-content');
        if (this._adaptive?.isEnabled()) {
            this.menu.box.remove_style_class_name('fluid-glass-cc-light');
            this.menu.box.remove_style_class_name('fluid-glass-cc-dark');
            this.menu.actor?.remove_style_class_name('fluid-glass-cc-light');
            this.menu.actor?.remove_style_class_name('fluid-glass-cc-dark');
            this._adaptive.applyPending([this.menu.box]);
        } else {
            this._adaptive?.clearClasses();
            this.menu.box.remove_style_class_name('fluid-glass-cc-light');
            this.menu.box.add_style_class_name('fluid-glass-cc-dark');
            if (this.menu.actor) {
                this.menu.actor.remove_style_class_name('fluid-glass-cc-light');
                this.menu.actor.add_style_class_name('fluid-glass-cc-dark');
            }
        }
        const useBackGlass = this._settings?.get_boolean(BACK_GLASS_KEY) ?? false;
        if (useBackGlass)
            this.menu.box.add_style_class_name('fluid-glass-cc-back-glass');
        else
            this.menu.box.remove_style_class_name('fluid-glass-cc-back-glass');

        const pad = useBackGlass ? '6px' : '0';
        this.menu.box.set_style(`background: transparent !important; background-color: transparent !important; box-shadow: none !important; border: none !important; padding: ${pad} !important;`);
        if (this.menu.actor)
            this.menu.actor.set_style('background: transparent !important; background-color: transparent !important; box-shadow: none !important; border: none !important;');
        if (this.menu._boxPointer?.bin)
            this.menu._boxPointer.bin.set_style('background: transparent !important; background-color: transparent !important; box-shadow: none !important; border: none !important; padding: 0 !important;');
    }

    _sync() {
        if (this._disposed)
            return;
        this._syncDirty = false;
        this._syncAppearance();
        this._syncing = true;
        try {
            const wifi = this._net.wifiAvailable;
            this._setTile('wifi', wifi,
                this._net.wifiEnabled,
                this._net.wifiEnabled
                    ? (this._net.wifiSsid || _('On'))
                    : _('Off'));
            const wired = this._net.wiredState;
            this._setTile('network', !wifi && this._net.wiredAvailable,
                wired === 'connected', {
                    connected: settingsText('Connected'),
                    connecting: settingsText('Connecting'),
                    unplugged: settingsText('Cable unplugged'),
                }[wired] ?? '');
            const isUserSession = Boolean(
                Main.sessionMode?.allowSettings &&
                !Main.sessionMode?.isLocked &&
                !Main.sessionMode?.isGreeter
            );
            const notGreeter = !Main.sessionMode?.isGreeter;

            this._setTile('bluetooth', this._net.bluetoothAvailable,
                this._net.bluetoothEnabled,
                this._net.bluetoothEnabled ? _('On') : _('Off'));
            this._setTile('airdrop', isUserSession, true,
                this._airDropApp()?.get_name() || _('Contacts Only'));

            const dark = this._iface.get_string('color-scheme') === 'prefer-dark';
            this._setTile('dark-mode', true, dark, '');
            const glassSettings = this._darkGlassSettings();
            this._setTile('dark-glass', Boolean(glassSettings),
                glassSettings?.get_boolean('glass-dark') ?? false, '');
            const dnd = !this._notif.get_boolean('show-banners');
            this._setTile('focus', notGreeter, dnd, dnd ? _('On') : '');

            this._setTile('airplane', this._net.airplaneAvailable,
                this._net.airplaneEnabled,
                this._net.airplaneEnabled ? _('On') : _('Off'));
            const profile = this._powerProfiles.activeProfile;
            this._setTile('power-mode', this._powerProfiles.available,
                profile !== 'balanced', powerProfileShortLabel(profile));
            this._powerTile.setIcon(POWER_PROFILES.has(profile)
                ? `power-profile-${profile}-symbolic`
                : 'power-profile-balanced-symbolic');
            const night = this._color?.get_boolean('night-light-enabled') ?? false;
            this._setTile('night-light', Boolean(this._color), night,
                night ? _('On') : _('Off'));
            this._controls.get('stage-manager').available = Boolean(
                Main.sessionMode?.hasOverview && isUserSession);
            this._controls.get('screen-mirroring').available = isUserSession;
            this._controls.get('screenshot').available = Boolean(
                Main.screenshotUI && isUserSession);
            this._controls.get('media').available = true;
            if (this._editButton)
                this._editButton.visible = isUserSession;

            this._mediaCard.setTrack(this._media.title, this._media.artist,
                this._media.artUrl, this._media.playing);
            this._mediaCard.setControlsSensitive(isUserSession || Boolean(this._media.title));
            this._brightCard.setAccessoryVisible(isUserSession);
            this._volCard.setAccessoryVisible(isUserSession);

            this._setCard('display', this._brightness.available,
                this._brightness.level,
                this._tahoeIcon('tahoe-brightness-low-symbolic.svg', 'display-brightness-symbolic'));
            this._setCard('sound', this._volume.available,
                this._volume.level, this._soundSfIcon(this._volume.iconName));
            this._setCard('microphone', this._volume.inputAvailable,
                this._volume.inputLevel, this._volume.inputIconName);

            this._syncExtensions();
            this._layoutControls();
            if (this._editing)
                this._syncEditor();
        } catch (e) {
            logError(e, 'fluid-glass: control center sync');
        } finally {
            this._syncing = false;
        }
    }

    destroy() {
        if (this._springTickId) {
            removeFrameTicker(this._springTickId);
            this._springTickId = 0;
        }
        if (this._springOpenId) {
            this.menu.disconnect(this._springOpenId);
            this._springOpenId = 0;
        }
        if (this._openId) {
            this.menu.disconnect(this._openId);
            this._openId = 0;
        }
        for (const [obj, id] of this._serviceIds)
            obj.disconnect(id);
        this._serviceIds = [];
        for (const [obj, id] of this._gsettingsIds)
            obj.disconnect(id);
        this._gsettingsIds = [];
        for (const id of this._glassSettingsIds) {
            const gs = this._extension?.getGlassSettings?.();
            gs?.disconnect(id);
        }
        this._glassSettingsIds = [];
        for (const id of this._settingsIds)
            this._settings?.disconnect(id);
        this._settingsIds = [];
        this._settings = null;

        this._destroyExtensionTiles();
        this._controls.clear();
        this._grid = this._sliderBox = null;
        this._toolbar = this._gallery = this._editButton = null;

        this._volume?.destroy();
        this._brightness?.destroy();
        this._net?.destroy();
        this._media?.destroy();
        this._powerProfiles?.destroy();
        this._powerProfiles = null;
        this._color = null;
        this._qsBridge?.destroy();
        this._adapters?.destroy();
        this._volume = this._brightness = this._net = null;
        this._media = null;
        this._qsBridge = null;
        this._adapters = null;
        this._iface = this._notif = null;
        this._extension = null;
        if (this._adaptive) {
            this._adaptive.destroy();
            this._adaptive = null;
        }
        if (this._glassHandle) {
            this._glassHandle.destroy();
            this._glassHandle = null;
        }

        super.destroy();
    }
});

Object.assign(ControlCenter.prototype, EditorMethods, ExtensionTileMethods);
