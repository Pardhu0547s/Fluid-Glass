import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Overview from 'resource:///org/gnome/shell/ui/overview.js';
import * as OverviewControls from 'resource:///org/gnome/shell/ui/overviewControls.js';
import * as SwipeTracker from 'resource:///org/gnome/shell/ui/swipeTracker.js';
import { InjectionManager } from 'resource:///org/gnome/shell/extensions/extension.js';

import { BackdropGlass } from '../rendering/backdropGlass.js';
import { ensureGlassAllocated, isActorValid } from '../actors.js';
import { isShellMoving, motionAllowed, startSyncLoop, stopStageLoop, RectTween, springIn } from '../animation.js';
import { APP_FOLDERS_SCHEMA } from './launchWindow/appFolders.js';
import { GridMethods } from './launchWindow/grid.js';
import { FoldersMethods } from './launchWindow/folders.js';
import { DragDropMethods } from './launchWindow/dragDrop.js';
import { MenusMethods } from './launchWindow/menus.js';
import { SHADER_PADDING } from '../actors.js';
import { OpeningSpring, ZOOM } from './openingSpring.js';

const SHADOW_MARGIN = 60;
const CORNER_RADIUS = 28.0;
const SHAPE_MS = 180;
const CLOSE_FADE_MS = 130;
const TICK_MS = 45;
// How often to look for a quiet moment to prepare the window, how long the
// mouse and keyboard must have been still, and how long preparing may take.
const PREPARE_MS = 1000;

export class LaunchWindow {
    static instance = null;

    // Forget the window's widgets (they are built on open, destroyed on close).
    _clearUi() {
        this._root = null;
        this._glass = null;
        this._panel = null;
        this._entry = null;
        this._moreBtn = null;
        this._chipsWrap = null;
        this._chipsRow = null;
        this._chipItems = [];
        this._bodyBin = null;
        this._popupLayer = null;
        this._activeMenu = null;
        this._activeModal = null;
    }

    constructor(path, settings, logger, openPreferencesFn) {
        this._path = path;
        this._settings = settings;
        this._logger = logger;
        this._openPreferences = openPreferencesFn || (() => {});
        this._injection = null;
        this._settingsIds = [];
        this._appSysId = 0;
        this._folderSettings = null;
        this._folderSettingsId = 0;

        this._clearUi();
        this._toastActor = null;
        this._toastTimeoutId = 0;
        this._grab = null;
        this._ticker = null;
        this._shape = new RectTween(SHAPE_MS);
        this._shapeStarted = false;
        this._closing = false;
        this._prepareId = 0;
        this._preparing = false;
        this._closeSwipeTracker = null;
        this._pageSwipeTracker = null;

        this._frameSyncId = 0;
        this._frameSignalId = 0;

        this._activeCategory = '__all__';
        this._sessionCreatedFolders = new Set();
        this._searchQuery = '';
        this._currentAppsList = [];
        this._tiles = [];
        this._pages = [];
        this._fillId = 0;
        this._selectedIndex = -1;
        this._cols = 7;
        this._currentPage = 0;
        this._nPages = 1;
        this._pageScroll = null;
        this._pageDots = [];
        this._scrollView = null;
        this._scrollCooldownId = 0;

        this._dragCandidate = null;
        this._dragState = null;
        this._dragEdgeTimerId = 0;
    }

    get _frameSlot() {
        return {
            get: () => this._frameSyncId,
            set: id => { this._frameSyncId = id; },
        };
    }

    get _frameSignalSlot() {
        return {
            get: () => this._frameSignalId,
            set: id => { this._frameSignalId = id; },
        };
    }

    isEnabled() {
        return Boolean(this._settings?.get_boolean('enable-launchwindow'));
    }

    isOpen() {
        return Boolean(this._root && !this._closing && !this._preparing);
    }

    setup() {
        LaunchWindow.instance = this;

        const watchKeys = [
            'enable-launchwindow',
            'launchwindow-view-mode',
            'launchwindow-sort-mode',
            'launchwindow-show-categories',
            'launchwindow-folder-sort',
            'launchwindow-folder-order',
            'launchwindow-columns',
            'launchwindow-rows',
            'launchwindow-width-scale',
            'launchwindow-height-scale',
            'launchwindow-blur-radius',
            'launchwindow-tint-strength',
            'launchwindow-saturation',
            'launchwindow-brightness',
        ];
        for (const key of watchKeys) {
            this._settingsIds.push(
                this._settings.connect(`changed::${key}`, () => this._onSettingChanged(key))
            );
        }

        try {
            this._folderSettings = new Gio.Settings({ schema_id: APP_FOLDERS_SCHEMA });
            this._folderSettingsId = this._folderSettings.connect('changed::folder-children', () => {
                if (this.isOpen()) {
                    this._rebuildChips();
                    this._rebuildGrid();
                }
            });
        } catch (_e) {
            this._folderSettings = null;
        }

        const appSys = Shell.AppSystem.get_default();
        if (appSys) {
            this._appSysId = appSys.connect('installed-changed', () => {
                if (this.isOpen()) {
                    this._rebuildChips();
                    this._rebuildGrid();
                }
            });
        }

        this._syncInterceptors();
    }

    _onSettingChanged(key) {
        if (key === 'enable-launchwindow') {
            this._syncInterceptors();
            if (!this.isEnabled())
                this.close(true);
            return;
        }
        if (!this.isOpen())
            return;
        if (['launchwindow-blur-radius', 'launchwindow-tint-strength',
            'launchwindow-saturation', 'launchwindow-brightness'].includes(key)) {
            this._applyMaterial();
            return;
        }
        if (key === 'launchwindow-width-scale' || key === 'launchwindow-height-scale') {
            this._updatePanelBounds();
            this._rebuildGrid();
            return;
        }
        if (
            key === 'launchwindow-show-categories' ||
            key === 'launchwindow-folder-sort' ||
            key === 'launchwindow-folder-order'
        ) {
            this._rebuildChips();
            this._rebuildGrid();
            return;
        }
        this._rebuildChips();
        this._rebuildGrid();
    }

    _syncInterceptors() {
        if (this.isEnabled()) {
            this._installInterceptors();
            this._prepareWhenQuiet();
        } else {
            this._removeInterceptors();
            this._stopPreparing();
        }
    }

    // The first time, the shell has to work out every style, load every icon and
    // set up the glass, which held up the first opening. So build the whole
    // window once, unseen, while nothing moves and nobody uses the computer.
    _prepareWhenQuiet() {
        if (this._prepareId)
            return;
        this._prepareId = GLib.timeout_add(GLib.PRIORITY_LOW, PREPARE_MS, () => {
            if (!this._preparing) {
                if (!this._isQuiet())
                    return GLib.SOURCE_CONTINUE;
                this._preparing = this._build();
                if (this._preparing) {
                    Shell.util_set_hidden_from_pick(this._root, true);
                    return GLib.SOURCE_CONTINUE;
                }
            }
            this._prepareId = 0;
            this._stopPreparing();
            return GLib.SOURCE_REMOVE;
        });
    }

    _isQuiet() {
        return !isShellMoving() && !Main.layoutManager._startingUp && !Main.overview.visible &&
            Main.modalCount === 0 && !Main.sessionMode.isLocked &&
            global.backend.get_core_idle_monitor().get_idletime() >= PREPARE_MS;
    }

    _stopPreparing() {
        if (this._prepareId)
            GLib.Source.remove(this._prepareId);
        this._prepareId = 0;
        if (this._preparing)
            this._destroyImmediate();
    }

    _installInterceptors() {
        if (this._injection)
            return;
        this._injection = new InjectionManager();
        const self = this;

        if (Overview.Overview?.prototype?.show) {
            this._injection.overrideMethod(Overview.Overview.prototype, 'show', original => {
                return function (controlsState = OverviewControls.ControlsState.WINDOW_PICKER) {
                    if (self.isEnabled() && controlsState === OverviewControls.ControlsState.APP_GRID) {
                        if (this._visible)
                            this.hide();
                        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                            self.toggle();
                            return GLib.SOURCE_REMOVE;
                        });
                        return;
                    }
                    original.call(this, controlsState);
                };
            });
        }

        if (Overview.Overview?.prototype?.showApps) {
            this._injection.overrideMethod(Overview.Overview.prototype, 'showApps', original => {
                return function () {
                    if (self.isEnabled()) {
                        if (this._visible)
                            this.hide();
                        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                            self.toggle();
                            return GLib.SOURCE_REMOVE;
                        });
                        return;
                    }
                    original.call(this);
                };
            });
        }

        const cmProto = OverviewControls.ControlsManager?.prototype;
        if (cmProto?._updateAppDisplayVisibility) {
            this._injection.overrideMethod(cmProto, '_updateAppDisplayVisibility', original => {
                return function (stateTransitionParams = null) {
                    if (self.isEnabled()) {
                        if (this._appDisplay)
                            this._appDisplay.visible = false;
                        return;
                    }
                    original.call(this, stateTransitionParams);
                };
            });
        }

        if (cmProto?.gestureBegin) {
            this._injection.overrideMethod(cmProto, 'gestureBegin', original => {
                return function (tracker) {
                    if (!self.isEnabled()) {
                        original.call(this, tracker);
                        return;
                    }
                    const baseDistance = global.screen_height;
                    const progress = Math.min(
                        this._stateAdjustment.value,
                        OverviewControls.ControlsState.WINDOW_PICKER
                    );
                    const points = [
                        OverviewControls.ControlsState.HIDDEN,
                        OverviewControls.ControlsState.WINDOW_PICKER,
                    ];
                    const transition = this._stateAdjustment.get_transition('value');
                    const cancelProgress = Math.min(
                        transition
                            ? transition.get_interval().peek_final_value()
                            : Math.round(progress),
                        OverviewControls.ControlsState.WINDOW_PICKER
                    );
                    this._stateAdjustment.remove_transition('value');
                    tracker.confirmSwipe(baseDistance, points, progress, cancelProgress);
                    this.prepareToEnterOverview();
                    this._stateAdjustment.gestureInProgress = true;
                };
            });
        }

        if (cmProto?.gestureProgress) {
            this._injection.overrideMethod(cmProto, 'gestureProgress', original => {
                return function (progress) {
                    const clamped = self.isEnabled()
                        ? Math.min(progress, OverviewControls.ControlsState.WINDOW_PICKER)
                        : progress;
                    original.call(this, clamped);
                };
            });
        }

        if (cmProto?.gestureEnd) {
            this._injection.overrideMethod(cmProto, 'gestureEnd', original => {
                return function (target, duration, onComplete) {
                    const clampedTarget = self.isEnabled()
                        ? Math.min(target, OverviewControls.ControlsState.WINDOW_PICKER)
                        : target;
                    original.call(this, clampedTarget, duration, onComplete);
                };
            });
        }

        if (cmProto?._onShowAppsButtonToggled) {
            this._injection.overrideMethod(cmProto, '_onShowAppsButtonToggled', original => {
                return function () {
                    if (!self.isEnabled()) {
                        original.call(this);
                        return;
                    }
                    if (this._ignoreShowAppsButtonToggle)
                        return;
                    if (this.dash?.showAppsButton?.checked) {
                        this._ignoreShowAppsButtonToggle = true;
                        this.dash.showAppsButton.checked = false;
                        this._ignoreShowAppsButtonToggle = false;
                        if (Main.overview?.visible)
                            Main.overview.hide();
                        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                            self.open();
                            return GLib.SOURCE_REMOVE;
                        });
                    }
                };
            });
        }

        if (cmProto?._shiftState) {
            this._injection.overrideMethod(cmProto, '_shiftState', original => {
                return function (direction) {
                    if (self.isEnabled() && direction === Meta.MotionDirection.UP) {
                        const { finalState } = this._stateAdjustment.getStateTransitionParams();
                        if (finalState >= OverviewControls.ControlsState.WINDOW_PICKER)
                            return;
                    }
                    original.call(this, direction);
                };
            });
        }

        if (Main.overview?._overview?.controls?._appDisplay)
            Main.overview._overview.controls._appDisplay.visible = false;
    }

    _removeInterceptors() {
        if (this._injection) {
            this._injection.clear();
            this._injection = null;
        }
    }

    toggle() {
        if (this.isOpen())
            this.close();
        else
            this.open();
    }

    _computeWindowGeometry(monitor) {
        const { scaleFactor } = St.ThemeContext.get_for_stage(global.stage);
        const monLogicalW = monitor.width / scaleFactor;
        const monLogicalH = monitor.height / scaleFactor;

        const wScale = this._settings.get_int('launchwindow-width-scale') / 100.0;
        const hScale = this._settings.get_int('launchwindow-height-scale') / 100.0;

        const logicalW = Math.round(
            Math.min(
                Math.max(monLogicalW * wScale, 620),
                Math.max(540, Math.min(monLogicalW - 64, 1080))
            )
        );
        const logicalH = Math.round(
            Math.min(
                Math.max(monLogicalH * hScale, 400),
                Math.max(360, Math.min(monLogicalH - 84, 720))
            )
        );

        const stageW = Math.round(logicalW * scaleFactor);
        const stageH = Math.round(logicalH * scaleFactor);
        const stageX = Math.round((monitor.width - stageW) / 2);
        const stageY = Math.max(
            Math.round(32 * scaleFactor),
            Math.round((monitor.height - stageH) * 0.46)
        );

        return { scaleFactor, monLogicalW, monLogicalH, logicalW, logicalH, stageW, stageH, stageX, stageY };
    }

    _updatePanelBounds() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this._panel || !this._root)
            return;
        this._root.set_position(monitor.x, monitor.y);
        this._root.set_size(monitor.width, monitor.height);
        this._popupLayer?.set_size(monitor.width, monitor.height);

        const geom = this._computeWindowGeometry(monitor);
        this._geom = geom;
        this._panel.set_position(geom.stageX, geom.stageY);
        this._panel.set_size(geom.stageW, geom.stageH);
        this._panel.set_style(`width: ${geom.logicalW}px; height: ${geom.logicalH}px;`);
    }

    open() {
        if (this.isOpen())
            return;
        this._stopPreparing();
        if (this._closing)
            this._destroyImmediate();

        if (Main.overview?.visible)
            Main.overview.hide();
        if (this._build())
            this._show();
    }

    // Builds the window, still invisible. Returns whether that worked.
    _build() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return false;

        this._searchQuery = '';
        this._selectedIndex = -1;
        this._currentPage = 0;

        const root = new St.Widget({
            name: 'fluid-glass-launchwindow-root',
            style_class: 'lw-root-backdrop',
            reactive: true,
            x: monitor.x,
            y: monitor.y,
            width: monitor.width,
            height: monitor.height,
            opacity: 0,
        });

        const glass = new BackdropGlass({
            extensionPath: this._path,
            settings: this._settings,
            logger: this._logger,
            owner: 'launcher',
            outline: 'launcher',
            alwaysDark: true,
        });
        glass.setPadding(SHADER_PADDING);
        glass.setShadowMaxRadius(SHADOW_MARGIN - 10);

        root.add_child(glass);

        const geom = this._computeWindowGeometry(monitor);
        this._geom = geom;

        const panel = new St.BoxLayout({
            style_class: 'lw-window',
            reactive: true,
            can_focus: true,
            clip_to_allocation: true,
            x: geom.stageX,
            y: geom.stageY,
            width: geom.stageW,
            height: geom.stageH,
            style: `width: ${geom.logicalW}px; height: ${geom.logicalH}px;`,
            orientation: Clutter.Orientation.VERTICAL,
        });

        this._buildHeader(panel);
        this._buildChipsArea(panel);

        const bodyBin = new St.BoxLayout({
            style_class: 'lw-body-bin',
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.FILL,
            orientation: Clutter.Orientation.VERTICAL,
        });
        panel.add_child(bodyBin);

        const popupLayer = new St.Widget({
            width: monitor.width,
            height: monitor.height,
            reactive: false,
        });

        root.add_child(panel);
        root.add_child(popupLayer);

        // Glass under the launcher's own right-click menus and dialogs.
        const floatGlass = new BackdropGlass({
            extensionPath: this._path,
            settings: this._settings,
            logger: this._logger,
            owner: 'launcherMenu',
            outline: 'launcher',
            alwaysDark: true,
        });
        floatGlass.setPadding(SHADER_PADDING);
        floatGlass.setShadowMaxRadius(SHADOW_MARGIN - 10);
        floatGlass.hide();
        root.insert_child_below(floatGlass, popupLayer);
        this._floatGlass = floatGlass;
        Main.layoutManager.uiGroup.add_child(root);

        this._root = root;
        this._glass = glass;
        this._panel = panel;
        this._bodyBin = bodyBin;
        this._popupLayer = popupLayer;

        root.connect('captured-event', (_actor, event) => this._onCapturedEvent(event));

        root.connect('button-press-event', (_actor, event) => {
            const target = global.stage.get_event_actor(event);
            if (this._activeMenu) {
                if (this._activeMenu.contains(target) || (this._moreBtn && this._moreBtn.contains(target)))
                    return Clutter.EVENT_PROPAGATE;
                this._closeActiveMenu();
                return Clutter.EVENT_STOP;
            }
            if (this._activeModal) {
                if (this._activeModal.contains(target))
                    return Clutter.EVENT_PROPAGATE;
                this._closeActiveModal();
                return Clutter.EVENT_STOP;
            }
            if (panel.contains(target))
                return Clutter.EVENT_PROPAGATE;
            this.close();
            return Clutter.EVENT_STOP;
        });

        root.connect('key-press-event', (_actor, event) => this._onKeyPress(event));

        const ticker = new Clutter.Timeline({ actor: root, duration: TICK_MS });
        ticker.connect('completed', () => this._keepTicking());
        panel.connect('notify::allocation', () => {
            if (!ticker.is_playing()) {
                ticker.set_duration(TICK_MS);
                ticker.start();
            }
        });
        this._ticker = ticker;

        this._applyMaterial();
        try {
            this._rebuildChips();
            this._rebuildGrid();
        } catch (e) {
            this._logger?.error?.(`[LaunchWindow] failed to build: ${e}\n${e?.stack ?? ''}`);
            this._destroyImmediate();
            return false;
        }
        return true;
    }

    // Takes the keyboard and mouse, and starts the opening animation.
    _show() {
        const root = this._root;
        this._grab = Main.pushModal(root, { actionMode: Shell.ActionMode.POPUP });
        if (this._entry?.clutter_text)
            global.stage.set_key_focus(this._entry.clutter_text);

        if (SwipeTracker.SwipeTracker) {
            const closeTracker = new SwipeTracker.SwipeTracker(
                root,
                Clutter.Orientation.VERTICAL,
                Shell.ActionMode.POPUP,
                {
                    allowDrag: false,
                    allowScroll: false,
                    phase: Clutter.EventPhase.CAPTURE,
                    name: 'LaunchWindow close swipe tracker',
                }
            );
            closeTracker.connect('begin', tracker => {
                root.remove_all_transitions();
                this._opening?.stopFading();
                tracker.confirmSwipe(Math.max(200, root.height * 0.42), [0, 1], 1, 1);
            });
            closeTracker.connect('update', (_tracker, progress) => {
                const p = Math.max(0, Math.min(1, progress));
                root.opacity = Math.round(p * 255);
            });
            closeTracker.connect('end', (_tracker, duration, endProgress) => {
                if (endProgress === 0) {
                    this.close();
                } else if (this._root && !this._closing) {
                    root.ease({
                        opacity: 255,
                        duration: Math.min(Math.max(duration, 80), 180),
                        mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
                    });
                }
            });
            this._closeSwipeTracker = closeTracker;
        }

        this._shapeStarted = false;
        startSyncLoop(this._frameSignalSlot, this._frameSlot, {
            alive: () => Boolean(this._root),
            honourFreeze: true,
            errorTag: 'LaunchWindow',
            step: () => this._syncGlass(),
        });
    }

    _buildHeader(panel) {
        const header = new St.BoxLayout({
            style_class: 'lw-header',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const gridIcon = new St.Icon({
            icon_name: 'view-app-grid-symbolic',
            icon_size: 20,
            style_class: 'lw-header-grid-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
        header.add_child(gridIcon);

        const entry = new St.Entry({
            style_class: 'lw-search-entry',
            hint_text: 'Applications',
            can_focus: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        if (entry.hint_actor)
            entry.hint_actor.opacity = 205;

        const clearBtn = new St.Button({
            style_class: 'lw-clear-btn',
            visible: false,
            reactive: true,
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({
                icon_name: 'window-close-symbolic',
                icon_size: 12,
            }),
        });
        clearBtn.connect('clicked', () => {
            entry.text = '';
            if (entry.clutter_text)
                global.stage.set_key_focus(entry.clutter_text);
        });

        const moreIconFile = Gio.File.new_for_path(`${this._path}/icons/more-horizontal-symbolic.svg`);
        const moreBtn = new St.Button({
            style_class: 'lw-more-btn',
            reactive: true,
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({
                gicon: new Gio.FileIcon({ file: moreIconFile }),
                icon_size: 15,
            }),
        });
        moreBtn.connect('clicked', () => this._toggleOptionsMenu());

        entry.clutter_text.connect('text-changed', () => {
            const txt = entry.text || '';
            clearBtn.visible = txt.length > 0;
            this._searchQuery = txt.trim().toLowerCase();
            this._currentPage = 0;
            this._selectedIndex = this._searchQuery ? 0 : -1;
            this._rebuildGrid();
        });

        header.add_child(entry);
        header.add_child(clearBtn);
        header.add_child(moreBtn);

        panel.add_child(header);
        panel.add_child(new St.Widget({
            style_class: 'lw-divider',
            x_expand: true,
        }));

        this._entry = entry;
        this._moreBtn = moreBtn;
    }

    _buildChipsArea(panel) {
        const chipsWrap = new St.BoxLayout({
            style_class: 'lw-chips-wrap',
            x_expand: true,
            orientation: Clutter.Orientation.VERTICAL,
        });

        const chipsScroll = new St.ScrollView({
            style_class: 'lw-chips-scroll',
            x_expand: true,
            hscrollbar_policy: St.PolicyType.EXTERNAL,
            vscrollbar_policy: St.PolicyType.NEVER,
            enable_mouse_scrolling: true,
        });

        const chipsRow = new St.BoxLayout({
            style_class: 'lw-chips-row',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        chipsScroll.set_child(chipsRow);

        chipsWrap.add_child(chipsScroll);
        chipsWrap.add_child(new St.Widget({
            style_class: 'lw-divider',
            x_expand: true,
        }));

        panel.add_child(chipsWrap);
        this._chipsWrap = chipsWrap;
        this._chipsRow = chipsRow;
    }
    _applyMaterial() {
        const glass = this._glass;
        if (!glass)
            return;
        const blur = this._settings.get_int('launchwindow-blur-radius');
        const tint = this._settings.get_double('launchwindow-tint-strength');
        glass.setTintColor(0.09, 0.10, 0.16);
        glass.setTintStrength(tint);
        glass.setBlurRadius(blur);
        glass.setCornerRadius(CORNER_RADIUS);
        const saturation = this._settings.get_double('launchwindow-saturation');
        const brightness = this._settings.get_double('launchwindow-brightness');
        glass.setBrightness(brightness);
        glass.setContrast(1.04);
        glass.setSaturation(saturation);

        // Right-click menus and dialogs use the same glass as the window.
        const floatGlass = this._floatGlass;
        if (floatGlass) {
            floatGlass.setTintColor(0.09, 0.10, 0.16);
            floatGlass.setTintStrength(tint);
            floatGlass.setBlurRadius(blur);
            floatGlass.setBrightness(brightness);
            floatGlass.setContrast(1.04);
            floatGlass.setSaturation(saturation);
        }
    }

    _syncGlass() {
        const glass = this._glass;
        const panel = this._panel;
        const root = this._root;
        if (!glass || !panel || !root)
            return;

        const [w, h] = [panel.width, panel.height];
        if (!(w >= 1) || !(h >= 1))
            return;

        const rest = [panel.x, panel.y, w, h];
        const now = GLib.get_monotonic_time();

        if (!this._shapeStarted) {
            this._shapeStarted = true;
            this._shape.start(rest, rest, now);
            this._opening = new OpeningSpring(root, panel, now, ZOOM);
        } else {
            this._shape.setTarget(rest, now);
        }

        let x, y, gw, gh;
        if (this._opening.running) {
            [x, y, gw, gh] = this._opening.step(rest, now);
            if (this._closing && !this._opening.running) {
                this._destroyImmediate();
                return;
            }
        } else {
            [x, y, gw, gh] = this._shape.rect(now);
        }
        const p = SHADER_PADDING;

        glass.set_position(0, 0);
        glass.set_size(root.width, root.height);
        glass.setResolution(root.width, root.height);
        const [lx, ly, lw, lh] = this._opening.largest(rest);
        glass.setRestGeometry(this._opening.running ? [lx - p, ly - p, lw + p * 2, lh + p * 2] : null);
        glass.setGlassGeometry(x - p, y - p, gw + p * 2, gh + p * 2);

        this._keepTicking();
        ensureGlassAllocated(glass);
        glass.syncSources();
        this._syncFloatGlass();
    }

    // Keeps the glass under the open right-click menu or dialog (if any).
    _syncFloatGlass() {
        const glass = this._floatGlass;
        const root = this._root;
        if (!glass || !root)
            return;
        const target = [this._activeMenu, this._activeModal].find(a => a && isActorValid(a) && a.mapped);
        const [tw, th] = target ? target.get_transformed_size() : [0, 0];
        if (!target || !(tw >= 1) || !(th >= 1)) {
            if (glass.visible)
                glass.hide();
            return;
        }
        const [rx, ry] = root.get_transformed_position();
        const [tx, ty] = target.get_transformed_position();
        const scale = target.width > 0 ? tw / target.width : 1;
        const radius = target.get_theme_node().get_border_radius(St.Corner.TOPLEFT) * scale;
        const p = SHADER_PADDING;
        glass.set_position(0, 0);
        glass.set_size(root.width, root.height);
        glass.setResolution(root.width, root.height);
        glass.setGlassGeometry(tx - rx - p, ty - ry - p, tw + p * 2, th + p * 2);
        glass.setCornerRadius(Math.min(radius, tw / 2, th / 2));
        glass.opacity = target.get_paint_opacity();
        if (!glass.visible)
            glass.show();
        ensureGlassAllocated(glass);
        glass.syncSources();
    }

    // Opens a menu or dialog with the shared spring.
    _popFloating(actor, pivotX, pivotY) {
        this._stopFloatSpring?.();
        this._stopFloatSpring = springIn(actor, pivotX, pivotY);
    }

    _keepTicking() {
        const ticker = this._ticker;
        const left = this._opening?.running ? TICK_MS : this._shape.remaining(GLib.get_monotonic_time());
        if (!ticker || ticker.is_playing() || left <= 0)
            return;
        ticker.set_duration(Math.ceil(left) + TICK_MS);
        ticker.start();
    }

    close(immediate = false) {
        if (!this.isOpen())
            return;

        this._cancelActiveDrag();
        this._closeActiveMenu();
        this._closeActiveModal();

        if (this._grab) {
            try {
                Main.popModal(this._grab);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._grab = null;
        }

        if (immediate) {
            this._destroyImmediate();
            return;
        }

        this._closing = true;
        const root = this._root;
        root.remove_all_transitions();
        if (this._opening && motionAllowed()) {
            this._opening.close(root, GLib.get_monotonic_time());
            this._keepTicking();
            return;
        }
        root.ease({
            opacity: 0,
            duration: CLOSE_FADE_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                this._destroyImmediate();
            },
        });
    }

    _destroyImmediate() {
        this._cancelActiveDrag();
        this._leavePages();

        if (this._toastTimeoutId) {
            GLib.Source.remove(this._toastTimeoutId);
            this._toastTimeoutId = 0;
        }
        this._toastActor = null;

        if (this._scrollCooldownId) {
            GLib.Source.remove(this._scrollCooldownId);
            this._scrollCooldownId = 0;
        }
        if (this._closeSwipeTracker) {
            try {
                this._closeSwipeTracker.destroy();
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._closeSwipeTracker = null;
        }
        stopStageLoop(this._frameSignalSlot, this._frameSlot);
        this._ticker?.stop();
        this._ticker = null;

        if (this._grab) {
            try {
                Main.popModal(this._grab);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._grab = null;
        }

        const root = this._root;
        const glass = this._glass;
        const floatGlass = this._floatGlass;
        this._stopFloatSpring?.();
        this._stopFloatSpring = null;
        this._opening = null;
        this._floatGlass = null;
        this._clearUi();
        this._tiles = [];
        this._currentAppsList = [];
        this._pageDots = [];
        this._pageScroll = null;
        this._scrollView = null;
        this._closing = false;
        this._preparing = false;

        root?.remove_all_transitions?.();
        glass?.cleanup?.();
        floatGlass?.cleanup?.();
        if (root && isActorValid(root))
            root.destroy();
    }

    cleanup() {
        this.close(true);
        this._stopPreparing();
        this._removeInterceptors();

        if (this._appSysId) {
            try {
                Shell.AppSystem.get_default()?.disconnect(this._appSysId);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._appSysId = 0;
        }

        if (this._folderSettings && this._folderSettingsId) {
            try {
                this._folderSettings.disconnect(this._folderSettingsId);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._folderSettingsId = 0;
        }
        this._folderSettings = null;

        for (const id of this._settingsIds) {
            try {
                this._settings.disconnect(id);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
        }
        this._settingsIds = [];

        if (LaunchWindow.instance === this)
            LaunchWindow.instance = null;
    }
}

// The window's other parts live in ./launchWindow/ (grid, folders, drag and
// drop, menus) and share this class's state.
Object.assign(LaunchWindow.prototype, GridMethods, FoldersMethods, DragDropMethods, MenusMethods);
