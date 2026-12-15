('use strict');

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Fav from 'resource:///org/gnome/shell/ui/appFavorites.js';

import Clutter from 'gi://Clutter';
import St from 'gi://St';
import Shell from 'gi://Shell';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { loadFile } from './utils.js';

import { Timer } from './timer.js';
import { Style } from './style.js';
import { Dock } from './dock.js';
import { Services } from './services.js';
import { Integrations } from './integrations.js';

import {
    Extension,
    gettext as _,
} from 'resource:///org/gnome/shell/extensions/extension.js';

import { schemaId, SettingsKeys } from './settings/keys.js';
import { log, reportError } from '../core/log.js';

const SERVICES_UPDATE_INTERVAL = 2500;

const ANIM_ICON_QUALITY = 2.0;
const ANIM_INTERVAL = 15;
const ANIM_INTERVAL_PAD = 15;

export default class FluidGlassDockExt extends Extension {
    createDock() {
        let d = new Dock({ extension: this });
        d.extension = this;
        d.opacity = 0;
        d.dock();
        this.dock = d;
        this.docks.push(this.dock);
        this.listeners = [this.services, ...this.docks];
        this._monitorIndex = 0;
        return d;
    }

    createTheDocks() {
        this.docks = this.docks ?? [];

        if (this._config.docks) {
            let count = this._config['docks'].length;
            if (count != this.docks.length) {
                this.destroyDocks();
            }
            this._config.docks.forEach((dc) => {
                let index = -1;
                let dMonitor = dc['monitor'] ?? {};
                for (let i = 0; i < Main.layoutManager.monitors.length; i++) {
                    let m = Main.layoutManager.monitors[i];
                    if (m.x == dMonitor['x'] && m.y == dMonitor['y']) {
                        index = m.index;
                        break;
                    }
                }
                if (index != -1) {
                    let d = this.createDock();
                    d._monitorIndex = index;
                    d._config = dc;
                }
            });
            return;
        }

        if (
            Main.layoutManager.monitors.length == 1 ||
      this.multi_monitor_preference == 0
        ) {
            if (this.docks.length > 1) {
                this.destroyDocks();
            }
            if (this.docks.length == 0) {
                this.createDock();
            }
            return;
        }

        if (
            Main.layoutManager.monitors.length > 0 &&
      this.multi_monitor_preference == 1
        ) {
            let count = Main.layoutManager.monitors.length;
            if (count != this.docks.length) {
                this.destroyDocks();
            }

            for (let i = 0; i < count; i++) {
                let d = this.createDock();
                d._monitorIndex = i;
            }
        }
    }

    destroyDocks() {
        (this.docks || []).forEach((dock) => {
            dock.undock();
            dock.cancelAnimations();
            dock.destroyDash();
            this.dock = null;
        });
        this.docks = [];
    }

    recreateAllDocks(delay = 750) {

        this.docks.forEach((d) => {
            d.recreateDash();
            d._beginAnimation();
            d._debounceEndAnimation();
        });
    }

    _showMainOverviewDash(show) {
        Main.overview.dash.opacity = show ? 255 : 0;
        Main.overview.dash._background.style = show
      ? ''
      : 'background: transparent !important;';

        let box = Main.overview.dash.__box || Main.overview.dash._box;
        box.get_children().forEach((c) => {
            c.opacity = show ? 255 : 0;
            c.visible = show;
            if (c.child) {
                c.child.reactive = show;
                c.child.track_hover = show;
            }
        });

        Main.overview.dash._showAppsIcon.opacity = show ? 255 : 0;
        Main.overview.dash._showAppsIcon.child.reactive = show;
        Main.overview.dash._showAppsIcon.child.track_hover = show;
    }

    // GNOME's own dash is hidden while this dock runs, so an app icon added to
    // it later is never styled and has no icon yet; GNOME's size check would
    // then fail on it. Skip that check until the icon exists.
    _guardOverviewDashSize() {
        const dash = Main.overview.dash;
        if (this._origAdjustIconSize || !dash?._adjustIconSize)
            return;
        const original = dash._adjustIconSize;
        this._origAdjustIconSize = original;
        dash._adjustIconSize = function (...args) {
            const first = this._box?.get_children().find(
                (a) => a.child?._delegate?.icon && !a.animatingOut
            );
            if (first && !first.child._delegate.icon.icon) return;
            return original.apply(this, args);
        };
    }

    _getOverviewControlsLayout() {
        const controls =
            Main.overview?._overview?._controls ?? Main.overview?._controls ?? null;
        return controls?.layout_manager ?? null;
    }

    _notifyOverviewLayout() {
        try {
            this._getOverviewControlsLayout()?.layout_changed?.();
        } catch (e) {
            reportError('dock/extension.js:165', e);
        }
    }

    _patchOverviewLayout() {
        const layout = this._getOverviewControlsLayout();
        if (!layout || this._origComputeWorkspacesBox)
            return;
        const origCompute = layout._computeWorkspacesBoxForState;
        if (typeof origCompute !== 'function')
            return;

        this._origComputeWorkspacesBox = origCompute;
        this._patchedControlsLayout = layout;
        const ext = this;

        // eslint-disable-next-line complexity -- TD-06 backlog (docs/ARCHITECTURE.md)
        layout._computeWorkspacesBoxForState = function (
            state,
            box,
            searchHeight,
            dashHeight,
            thumbnailsHeight,
            spacing
        ) {
            const workspaceBox = origCompute.call(
                this,
                state,
                box,
                searchHeight,
                dashHeight,
                thumbnailsHeight,
                spacing
            );
            if (state !== 1 || !workspaceBox)
                return workspaceBox;

            const primaryIdx = Main.layoutManager.primaryIndex;
            const dock =
                (ext.docks || []).find((d) => d && d._monitorIndex === primaryIdx) ??
        ext.docks?.[0] ??
        null;
            if (!dock)
                return workspaceBox;

            const scaleFactor =
                St.ThemeContext.get_for_stage(global.stage).scale_factor || 1;
            const iconSz = dock._iconSizeScaledDown || 52;
            const spread = ext.animation_spread ?? 0.75;
            const iconSlot = (iconSz + 2 + 8 * spread) * scaleFactor;
            const pad = iconSz * 0.1 * (ext.dock_padding || 0) * scaleFactor;
            const edgeDist = ext.panel_mode
        ? 0
        : (ext.edge_distance || 0) * 20 * scaleFactor;
            let glassExpand = 0;
            try {
                glassExpand =
                    (ext.getGlassSettings?.()?.get_int('dock-glass-expand') ?? 0) *
          scaleFactor;
            } catch (e) {
                reportError('dock/extension.js:220', e);
            }
            const restingDockSpan = Math.ceil(
                iconSlot + pad + edgeDist + glassExpand + 10 * scaleFactor
            );

            const pos = dock._position || 'bottom';
            if (pos === 'bottom') {
                const captionClearance = Math.round(64 * scaleFactor);
                const maxBottom = box.y2 - restingDockSpan - captionClearance;
                if (
                    workspaceBox.y2 > maxBottom &&
          maxBottom > workspaceBox.y1 + Math.round(120 * scaleFactor)
                ) {
                    workspaceBox.y2 = maxBottom;
                }
            } else if (pos === 'top') {
                const minTop = box.y1 + restingDockSpan + Math.round(20 * scaleFactor);
                if (
                    minTop > workspaceBox.y1 &&
          workspaceBox.y2 > minTop + Math.round(120 * scaleFactor)
                ) {
                    workspaceBox.y1 = minTop;
                }
            } else if (pos === 'left') {
                const minLeft = box.x1 + restingDockSpan + Math.round(20 * scaleFactor);
                if (
                    workspaceBox.x1 < minLeft &&
          workspaceBox.x2 > minLeft + Math.round(160 * scaleFactor)
                ) {
                    workspaceBox.x1 = minLeft;
                }
            } else if (pos === 'right') {
                const maxRight =
                    box.x2 - restingDockSpan - Math.round(20 * scaleFactor);
                if (
                    workspaceBox.x2 > maxRight &&
          maxRight > workspaceBox.x1 + Math.round(160 * scaleFactor)
                ) {
                    workspaceBox.x2 = maxRight;
                }
            }

            return workspaceBox;
        };

        this._notifyOverviewLayout();
    }

    _unpatchOverviewLayout() {
        if (this._patchedControlsLayout && this._origComputeWorkspacesBox) {
            this._patchedControlsLayout._computeWorkspacesBoxForState =
                this._origComputeWorkspacesBox;
            try {
                this._patchedControlsLayout.layout_changed?.();
            } catch (e) {
                reportError('dock/extension.js:276', e);
            }
        }
        this._patchedControlsLayout = null;
        this._origComputeWorkspacesBox = null;
    }

    enable() {
        Main.overview.fluidGlassDock = this;

        try {
            if (!this.uuid) {
                this._customUuid = GLib.get_user_name();
            }
        } catch (e) {
            reportError('dock/extension.js:287', e);
        }

        this._timer = new Timer('loop timer');
        this._timer.initialize(3500);

        this._hiTimer = new Timer('hi-res timer');
        this._hiTimer.initialize(15);

        this._loTimer = new Timer('lo-res timer');
        this._loTimer.initialize(750);

        this.listeners = [];
        this.scale = 1.0;
        this.icon_size = 0;
        this.icon_quality = ANIM_ICON_QUALITY;

        this._style = new Style();

        this._enableSettings();
        this._loadConfig();

        if (!this._settingsKeys.getValue('animate-icons')) {
            this._settingsKeys.setValue('animate-icons', true);
        }

        Main.overview.dash.__box = Main.overview.dash._box;
        this._showMainOverviewDash(false);
        this._guardOverviewDashSize();
        this._patchOverviewLayout();
        this.docks = [];

        this.icon_theme = St.IconTheme.new();

        this.integrations = new Integrations();
        this.integrations.extension = this;
        this.integrations.enable();

        this.services = new Services();
        this.services.extension = this;
        this.services.setupFolderIcons();

        this.services.enable();
        this._onCheckServices();

        this._updateAnimationFPS();
        this._updateShrink();
        this._updateIconResolution();
        this._updateStyle();
        this._updateBlurredBackground();

        this._addEvents();
        this._queryDisplay();

        this._loTimer.runOnce(() => {
            this.startUp();
        }, 250);
    }

    disable() {
        this._timer?.shutdown();
        this._hiTimer?.shutdown();
        this._loTimer?.shutdown();

        this._removeEvents();
        this._disableSettings();

        this._updateShrink(true);
        this._updateLayout(true);
        this._updateAutohide(true);
        this._unloadConfig();

        this._unpatchOverviewLayout();
        this._showMainOverviewDash(true);
        if (this._origAdjustIconSize) {
            Main.overview.dash._adjustIconSize = this._origAdjustIconSize;
            this._origAdjustIconSize = null;
        }

        this.destroyDocks();
        this.docks = [];

        this.integrations.disable();
        this.integrations = null;

        this.services.disable();
        this.services = null;

        this._timer = null;
        this._hiTimer = null;
        this._loTimer = null;
        this._diagnosticTimer = null;

        this._style.unloadAll();
        this._style = null;

        delete this.icon_theme;
        this.icon_theme = null;

        Main.overview.fluidGlassDock = null;
    }

    animate(settings = {}) {
        this.docks.forEach((dock) => {
            if (settings && settings.preview) {
                dock.preview();
            }
            if (settings.refresh) {
                dock._icons = null;
                dock.layout();
            }
            dock._beginAnimation();
        });
    }

    checkHide() {
        this.docks.forEach((dock) => {
            if (dock.autohider) {
                dock.autohider._debounceCheckHide();
            }
        });
    }

    startUp() {
        this.createTheDocks();
        this._patchOverviewLayout();
        this._loTimer.runOnce(() => {
            this._updateWidgetStyle();
            this.animate({ refresh: true });
            this._notifyOverviewLayout();
            this.docks.forEach((dock) => {
                dock._beginAnimation();
                dock._debounceEndAnimation();
            });
        }, 10);
    }

    _autohiders() {
        return this.docks.map((d) => {
            return d.autohider;
        });
    }

    _queryDisplay(currentMonitorIndex) {
        if (
            Main.layoutManager.monitors.length > 0 &&
      this.multi_monitor_preference > 0
        ) {
            return currentMonitorIndex;
        }

        let idx = this.preferred_monitor || 0;
        if (idx == 0) {
            idx = Main.layoutManager.primaryIndex;
        } else if (idx == Main.layoutManager.primaryIndex) {
            idx = 0;
        }

        if (!Main.layoutManager.monitors[idx]) {
            idx = Main.layoutManager.primaryIndex;
        }

        return idx;
    }

    async _loadConfig() {
        this._config = {};
        let fnConfig = Gio.File.new_for_path('.config/fluid-glass-dock/config.json');
        if (fnConfig.query_exists(null)) {
            try {
                const contents = await loadFile(fnConfig);
                this._config = JSON.parse(contents);
            } catch (err) {
                log.warn(err);
            }

            {
                let iconSize = this._config['icon-size'] ?? 0;
                if (typeof iconSize == 'string') {
                    iconSize = parseInt(iconSize);
                }
                this._config.icon_size = iconSize > 0 ? iconSize : null;
            }

            {
                let speedUp = this._config['speed-up'] ?? 1;
                if (typeof speedUp == 'string') {
                    speedUp = parseFloat(speedUp);
                }
                if (speedUp > 4) {
                    speedUp = 4;
                }
                if (speedUp < 0.5) {
                    speedUp = 0.5;
                }
                this._config.speed_up = speedUp;
            }
        }

        let fnIcons = Gio.File.new_for_path('.config/fluid-glass-dock/icons.json');
        if (fnIcons.query_exists(null)) {
            try {
                const contents = await loadFile(fnIcons);
                let json = JSON.parse(contents);
                if (json['icons']) {
                    this.icon_map = json['icons'];
                    this.icon_map_cache = {};
                    Object.keys(this.icon_map).forEach((k) => {
                        let path = this.icon_map[k];
                        if (path.toLowerCase().endsWith('.svg')) {
                            let file = Gio.File.new_for_path(`.config/fluid-glass-dock/${path}`);
                            if (file.query_exists(null)) {
                                this.icon_map_cache[k] = new Gio.FileIcon({ file: file });
                            }
                        }
                    });
                }
                if (json['apps']) {
                    this.app_map = json['apps'];
                    this.app_map_cache = {};
                    Object.keys(this.app_map).forEach((k) => {
                        let path = this.app_map[k];
                        if (path.toLowerCase().endsWith('.svg')) {
                            let file = Gio.File.new_for_path(`.config/fluid-glass-dock/${path}`);
                            if (file.query_exists(null)) {
                                this.app_map_cache[k] = new Gio.FileIcon({ file: file });
                            }
                        }
                    });
                }
            } catch (err) {
                log.warn(err);
            }
        }

        let fnStyle = Gio.File.new_for_path('.config/fluid-glass-dock/style.css');
        if (fnStyle.query_exists(null)) {
            let ctx = St.ThemeContext.get_for_stage(global.stage);
            let theme = ctx.get_theme();
            theme.load_stylesheet(fnStyle);
        }
    }

    _unloadConfig() {
        this.icon_map = {};
        this.icon_map_cache = {};
        this.app_map_cache = {};

        let fnStyle = Gio.File.new_for_path('.config/fluid-glass-dock/style.css');
        if (fnStyle.query_exists(null)) {
            let ctx = St.ThemeContext.get_for_stage(global.stage);
            let theme = ctx.get_theme();
            theme.unload_stylesheet(fnStyle);
        }
    }

    _enableSettings() {
        try {
            this._interfaceSettings = new Gio.Settings({
                schema_id: 'org.gnome.desktop.interface',
            });
            this._interfaceSettings.connectObject(
                'changed::color-scheme',
                () => {
                },
                this
            );
        } catch (err) {
            log.warn(err);
            this._interfaceSettings = null;
        }

        this._settings = this.getSettings(schemaId);
        this._settingsKeys = SettingsKeys();

        // eslint-disable-next-line complexity -- TD-06 backlog (docs/ARCHITECTURE.md)
        this._settingsKeys.connectSettings(this._settings, (name, value) => {
            let n = name.replace(/-/g, '_');
            this[n] = value;

            switch (name) {
                case 'lamp-app-animation': {
                    this.integrations.hookCompiz();
                    break;
                }
                case 'animation-fps': {
                    this._updateAnimationFPS();
                    break;
                }
                case 'debug-visual':
                    this.animate();
                    break;
                case 'mounted-icon': {
                    this.services.checkMounts();
                    this.services._commitMounts();
                    this.animate({ refresh: true });
                    break;
                }
                case 'peek-hidden-icons': {
                    this.animate();
                    break;
                }
                case 'animation-magnify':
                case 'animation-spread':
                case 'animation-rise':
                case 'animation-rise-curve':
                case 'animation-bounce-height': {
                    if (this.animate_icons) {
                        this.animate({ preview: true });
                    }
                    break;
                }
                case 'notification-badge-size':
                case 'notification-badge-color':
                case 'notification-badge-style':
                case 'running-indicator-size':
                case 'running-indicator-color':
                case 'running-indicator-style': {
                    this.animate();
                    break;
                }
                case 'clock-style':
                case 'calendar-style':
                    this._updateWidgetStyle();
                    break;
                case 'max-recent-items':
                    this.services._debounceCheckDownloads();
                    this.services._debounceCheckRecents();
                    break;
                case 'apps-icon':
                case 'apps-icon-front':
                case 'calendar-icon':
                case 'clock-icon':
                case 'favorites-only': {
                    this.animate({ refresh: true });
                    break;
                }
                case 'downloads-path':
                    this.services.setupDownloads();
                    break;
                case 'dock-location':
                    this.recreateAllDocks();
                    this.animate({ preview: true });
                    break;
                case 'icon-resolution': {
                    this._updateIconResolution();
                    this._updateStyle();
                    this._updateLayout();
                    this._updateIconSpacing();
                    this.animate();
                    break;
                }
                case 'icon-effect': {
                    this.docks.forEach((dock) => {
                        dock._updateIconEffect();
                    });
                    break;
                }
                case 'icon-effect-color': {
                    this.docks.forEach((dock) => {
                        dock._updateIconEffectColor(this.icon_effect_color);
                    });
                    this.animate();
                    break;
                }
                case 'icon-spacing': {
                    this._updateIconSpacing();
                    break;
                }
                case 'multi-monitor-preference':
                    this._updateMultiMonitorPreference();
                    break;
                case 'icon-size':
                case 'preferred-monitor': {
                    this._updateLayout();
                    this.animate({ refresh: true });
                    break;
                }
                case 'autohide-dodge':
                case 'autohide-dash': {
                    this._updateAutohide();
                    break;
                }
                case 'dock-padding':
                case 'edge-distance': {
                    this.animate();
                    break;
                }
                case 'shrink-icons': {
                    this._updateShrink();
                    this.animate();
                    break;
                }
                case 'border-radius':
                    this._debouncedUpdateStyle();
                    this.animate();
                    break;
                case 'separator-thickness':
                    this._updateStyle();
                    this.recreateAllDocks();
                    this.animate({ preview: true });
                    break;
                case 'icon-border-color':
                case 'icon-border-thickness':
                case 'icon-border-radius':
                case 'icon-background-color':
                case 'separator-color':
                case 'border-color':
                case 'border-thickness':
                case 'customize-topbar':
                case 'icon-shadow':
                case 'topbar-border-color':
                case 'topbar-border-thickness':
                case 'topbar-background-color':
                case 'topbar-foreground-color':
                case 'customize-label':
                case 'label-border-radius':
                case 'label-border-color':
                case 'label-border-thickness':
                case 'label-background-color':
                case 'label-foreground-color':
                case 'panel-mode': {
                    this._updateStyle();
                    this._updateLayout();
                    this.animate();
                    break;
                }
                case 'background-color':
                case 'blur-resolution':
                case 'blur-background':
                    this.integrations.hookBms();
                    this._updateBlurredBackground();
                    this._updateStyle();
                    this._updateLayout();
                    this.animate();
                    break;
                case 'pressure-sense': {
                    break;
                }
                case 'downloads-icon': {
                    this.services.setupDownloads();
                    this._updateLayout();
                    this.animate({ refresh: true });
                    break;
                }
                case 'trash-icon': {
                    this.services.setupTrash();
                    this._updateLayout();
                    this.animate({ refresh: true });
                    break;
                }
                case 'documents-icon': {
                    this._updateLayout();
                    this.animate({ refresh: true });
                    break;
                }
            }
        });

        Object.keys(this._settingsKeys._keys).forEach((k) => {
            let key = this._settingsKeys.getKey(k);
            let name = k.replace(/-/g, '_');
            this[name] = key.value;
            if (key.options) {
                this[`${name}_options`] = key.options;
            }
        });
    }

    _disableSettings() {
        this._settingsKeys.disconnectSettings();
        this._settingsKeys = null;
        this._settings = null;

        if (this._interfaceSettings) {
            this._interfaceSettings.disconnectObject(this);
            this._interfaceSettings = null;
        }
    }

    _addEvents() {
        this._appSystem = Shell.AppSystem.get_default();

        this._appSystem.connectObject(
            'installed-changed',
            () => {
                this._onAppsChanged();
            },
            'app-state-changed',
            () => {
                this._onAppsChanged();
            },
            this
        );

        this._appFavorites = Fav.getAppFavorites();
        this._appFavorites.connectObject(
            'changed',
            () => {
                this._onAppsChanged();
            },
            this
        );

        Main.sessionMode.connectObject(
            'updated',
            this._onSessionUpdated.bind(this),
            this
        );

        Main.extensionManager.connectObject(
            'extensions-loaded',
            (manager) => {
                this.integrations.hookCompiz(true);
                this.integrations.hookBms(true);
            },
            'extension-state-changed',
            (manager, extension) => {
                switch (extension.uuid) {
                    case 'compiz-alike-magic-lamp-effect@hermes83.github.com':
                        this.integrations.hookCompiz(extension.state == 1);
                        break;
                    case 'blur-my-shell@aunetx':
                        this.integrations.hookBms(extension.state == 1);
                        if (extension.state == 1) {
                            this.animate();
                        }
                        break;
                }
            },
            this
        );

        Main.layoutManager.connectObject(
            'startup-complete',
            () => {
                Main.overview.dash.last_child.visible = false;
                Main.overview.dash.opacity = 0;
                this._updateBlurredBackground();
            },
            'monitors-changed',
            () => {
                this._updateMultiMonitorPreference();
            },
            this
        );

        Main.messageTray.connectObject(
            'queue-changed',
            (count) => {
                this.services.checkNotifications();
                this.animate();
            },
            this
        );

        global.display.connectObject(
            'notify::focus-window',
            this._onFocusWindow.bind(this),
            'in-fullscreen-changed',
            this._onFullScreen.bind(this),
            'restacked',
            this._onRestacked.bind(this),
            this
        );

        Main.overview.connectObject(
            'showing',
            this._onOverviewShowing.bind(this),
            'hidden',
            this._onOverviewHidden.bind(this),
            this
        );

        St.TextureCache.get_default().connectObject(
            'icon-theme-changed',
            this._onIconThemeChanged.bind(this),
            this
        );

        St.ThemeContext.get_for_stage(global.stage).connectObject(
            'notify::scale-factor',
            this.recreateAllDocks.bind(this),
            this
        );

        this._timer.runLoop(
            () => {
                this._onCheckServices();
            },
            SERVICES_UPDATE_INTERVAL,
            'services'
        );
    }

    _removeEvents() {
        this._appSystem.disconnectObject(this);
        this._appSystem = null;
        this._appFavorites.disconnectObject(this);
        this._appFavorites = null;
        Main.extensionManager.disconnectObject(this);
        Main.messageTray.disconnectObject(this);
        Main.overview.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        Main.sessionMode.disconnectObject(this);
        global.display.disconnectObject(this);
        global.stage.disconnectObject(this);
        St.TextureCache.get_default().disconnectObject(this);
        St.ThemeContext.get_for_stage(global.stage).disconnectObject(this);
    }

    _onKeyPressed(evt) {
        this.docks.forEach((d) => {
            if (d._list && d._list.visible) {
                d._list.slideOut();
            }
        });
        return Clutter.EVENT_PROPAGATE;
    }

    _onIconThemeChanged() {
        if (this.animate_icons) {
            this.services.disable();
            this.services.enable();
        }
        this._iconTheme = St.IconTheme.new();
        this._updateStyle();
        this.recreateAllDocks();
    }

    _onFocusWindow() {
        let listeners = [...this.listeners];
        listeners.forEach((l) => {
            if (l._onFocusWindow) l._onFocusWindow();
        });
    }

    _onFullScreen(display) {
        let listeners = [...this.listeners];
        listeners.forEach((l) => {
            if (l._onFullScreen) l._onFullScreen();
        });
    }

    _onRestacked() {
        let listeners = [...this.listeners];
        listeners.forEach((l) => {
            if (l._onRestacked) l._onRestacked();
        });
    }

    _onAppsChanged() {
        let listeners = [...this.listeners];
        listeners.forEach((l) => {
            if (l._onAppsChanged) l._onAppsChanged();
        });
    }

    _onOverviewShowing() {
        this._showMainOverviewDash(false);
        this._patchOverviewLayout();
        this._notifyOverviewLayout();
        this._inOverview = true;
        this._autohiders().forEach((autohider) => {
            autohider._debounceCheckHide();
        });
        this.animate();
        this.docks.forEach((dock) => {
            dock._updateTransparenies();
        });
    }

    _onOverviewHidden() {
        this._inOverview = false;
        this._autohiders().forEach((autohider) => {
            autohider._debounceCheckHide();
        });
        this.docks.forEach((dock) => {
            dock._updateTransparenies();
        });
    }

    _onSessionUpdated() {
        this.animate();
    }

    _onCheckServices() {
        if (!this.services) return;
        this.services.update(SERVICES_UPDATE_INTERVAL);
    }

    _updateWidgetStyle() {
        this._widgetStyle = {
            dark_color: this.drawing_dark_color,
            light_color: this.drawing_light_color,
            accent_color: this.drawing_accent_color,
            dark_foreground: this.drawing_dark_foreground,
            light_foreground: this.drawing_light_foreground,
            secondary_color: this.drawing_secondary_color,
            clock_style: this.clock_style,
        };
        this.docks.forEach((dock) => {
            let widgets = [dock._clock, dock._calendar];
            widgets.forEach((w) => {
                if (w) {
                    w.settings = this._widgetStyle;
                    w.redraw();
                }
            });
        });
        this.animate();
    }

    _updateBlurredBackground() {}

    _getPreferredColorScheme() {
        let scheme = 'light';

        if (this._interfaceSettings) {
            try {
                scheme = this._interfaceSettings.get_string('color-scheme') || 'light';
            } catch (err) {
                log.warn(err);
            }
        } else if (Main.panel?.has_style_pseudo_class?.('dark')) {
            return 'dark';
        }

        if (scheme === 'prefer-dark') {
            return 'dark';
        }

        if (scheme === 'default' && Main.panel?.has_style_pseudo_class?.('dark')) {
            return 'dark';
        }

        return 'light';
    }

    _updateAnimationFPS() {
        this.docks.forEach((dock) => {
            dock.cancelAnimations();
        });
        this.animationInterval =
            ANIM_INTERVAL + (this.animation_fps || 0) * ANIM_INTERVAL_PAD;
        this._hiTimer.shutdown();
        this._hiTimer.initialize(this.animationInterval);
    }

    _updateShrink(disable) {
        if (this.shrink_icons && !disable) {
            this.scale = 0.8;
        } else {
            this.scale = 1.0;
        }
    }

    _updateMultiMonitorPreference() {
        this.destroyDocks();
        this._loTimer.runOnce(() => {
            this.startUp();
        }, 500);
    }

    _updateIconResolution(disable) {
        this.icon_quality = 1 + [2, 0, 1, 2, 3][this.icon_resolution || 0];
    }

    _debouncedUpdateStyle(disable) {
        if (disable) return;
        if (!this._debounceStyleSeq) {
            this._debounceStyleSeq = this._hiTimer.runDebounced(
                () => {
                    this._updateStyle();
                },
                500,
                'debounceStyle'
            );
        } else {
            this._hiTimer.runDebounced(this._debounceStyleSeq);
        }
    }

    _updateStyle(disable) {
        let styles = [];

        let rads = [0, 8, 16, 20, 24, 28, 32, 36, 40, 42];

        if (this.icon_shadow) {
            styles.push(
                '#fluidGlassDockIcon, #DockItemList StIcon {icon-shadow: rgba(0, 0, 0, 0.32) 0 2px 6px;}'
            );
        }

        {
            let r = rads[Math.floor(this.border_radius)];
            let ss = [];
            if (this.panel_mode) {
                r = 0;
            }
            ss.push(`border-radius: ${r}px;`);
            this.computed_border_radius = r;
            ss.push(`background: transparent !important; background-color: transparent !important; border: none !important; box-shadow: none !important;`);
            styles.push(`#fluidGlassDockBackground { ${ss.join(' ')}}`);
        }

        {
            let ss = [];
            ss.push(`margin: 2px;`);

            let r = rads[Math.floor(this.icon_border_radius)];
            ss.push(`border-radius: ${r}px;`);

            {
                let rgba = this._style.rgba(this.icon_background_color);
                ss.push(`background: rgba(${rgba});`);
            }

        }

        if (this.customize_label) {
            let rads = [0, 2, 6, 10, 12, 16, 20];
            let r = rads[Math.floor(this.label_border_radius)];
            let ss = [];
            ss.push(`border-radius: ${r}px;`);

            {
                let rgba = this._style.rgba(this.label_background_color);
                ss.push(`background: rgba(${rgba});`);
            }

            {
                let rgba = this._style.rgba(this.label_border_color);
                let t = this.label_border_thickness;
                ss.push(`border: ${t}px rgba(${rgba});`);
            }

            {
                let rgba = this._style.rgba(this.label_foreground_color);
                ss.push(`color: rgba(${rgba});`);
            }

            styles.push(`.dash-label { ${ss.join(' ')}}`);
        }

        if (this.customize_topbar) {
            let ss = [];
            if (this.topbar_border_thickness) {
                let rgba = this._style.rgba(this.topbar_border_color);
                ss.push(
                    `border: ${this.topbar_border_thickness}px solid rgba(${rgba}); border-top: 0px; border-left: 0px; border-right: 0px;`
                );
            }

            {
                let rgba = this._style.rgba(this.topbar_background_color);
                ss.push(`background: rgba(${rgba});`);
            }
            styles.push(`#panelBox #panel {${ss.join(' ')}}`);
            ss = [];

            if (this.topbar_foreground_color && this.topbar_foreground_color[3] > 0) {
                let rgba = this._style.rgba(this.topbar_foreground_color);
                styles.push(
                    `.panel-status-indicator-icon, #panelBox #panel * { color: rgba(${rgba}) }`
                );
            } else {
                let rgba = this._style.rgba([0, 0, 0, 1]);
                let bg = this.topbar_background_color;
                if (0.3 * bg[0] + 0.59 * bg[1] + 0.11 * bg[2] < 0.5) {
                    rgba = this._style.rgba([1, 1, 1, 1]);
                }
                styles.push(
                    `.panel-status-indicator-icon, #panelBox #panel * { color: rgba(${rgba}) }`
                );
            }
        }

        if (this.separator_thickness) {
            let rgba = this._style.rgba(this.separator_color);
            styles.push(`.dash-separator { background-color: rgba(${rgba}); }`);
        }

        this._style.build('custom-fluid-glass-dock', styles);

        this._updateBorderStyle();
    }

    _updateBorderStyle() {
        this._backgroundStyle = 'background: transparent !important; background-color: transparent !important; border: none !important; box-shadow: none !important;';
    }

    _updateLayout(disable) {
        this.docks.forEach((dock) => {
            dock.layout();
        });
        if (!disable)
            this._notifyOverviewLayout();
    }

    _updateIconSpacing(disable) {
        if (!this._iconSpacingDebounceSeq) {
            this._iconSpacingDebounceSeq = this._loTimer.runDebounced(() => {
                this.animate({ refresh: true });
            }, 750);
        } else {
            this._loTimer.runDebounced(this._iconSpacingDebounceSeq);
        }
    }

    _updateAutohide(disable) {
        if (this.autohide_dash && !disable) {
            this._autohiders().forEach((autohider) => {
                autohider.enable();
            });
        } else {
            this._autohiders().forEach((autohider) => {
                autohider.disable();
            });
        }

        if (!disable) {
            this.docks.forEach((dock) => {
                dock.removeFromChrome();
                dock.addToChrome();
            });
        }

        if (this.animate_icons && !disable) {
            this.animate();
        }
    }

    lookup_icon_from_names(names) {
        for (let i = 0; i < names.length; i++) {
            if (this.icon_theme.lookup_icon(names[i], 16, 1)) {
                return names[i];
            }
        }
        return null;
    }

    file_explorer() {
        let fe = 'nautilus --select';
        if (this._config && this._config['file-explorer']) {
            fe = this._config['file-explorer'];
        }
        return fe;
    }
}
