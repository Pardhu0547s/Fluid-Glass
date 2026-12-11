import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Overview from 'resource:///org/gnome/shell/ui/overview.js';
import * as OverviewControls from 'resource:///org/gnome/shell/ui/overviewControls.js';
import * as SwipeTracker from 'resource:///org/gnome/shell/ui/swipeTracker.js';
import { InjectionManager } from 'resource:///org/gnome/shell/extensions/extension.js';

import { BackdropGlass } from './rendering/backdropGlass.js';
import { ensureGlassAllocated, isActorValid } from './actors.js';
import { startSyncLoop, stopStageLoop, RectTween, Spring, stepMenuSpring, springIn, motionAllowed } from './animation.js';
import {reportError} from '../core/report.js';

const SHADER_PADDING = 20;
const SHADOW_MARGIN = 60;
const CORNER_RADIUS = 28.0;
const SHAPE_MS = 180;
const OPEN_FADE_MS = 170;
const CLOSE_FADE_MS = 130;
const TICK_MS = 45;
const PAGE_EASE_MS = 240;
const DRAG_THRESHOLD_PX = 9;

const APP_FOLDERS_SCHEMA = 'org.gnome.desktop.app-folders';
const APP_FOLDER_CHILD_SCHEMA = 'org.gnome.desktop.app-folders.folder';

function listsIntersect(a, b) {
    if (!a?.length || !b?.length)
        return false;
    for (const item of a) {
        if (b.includes(item))
            return true;
    }
    return false;
}

function getAppCategories(appInfo) {
    const raw = appInfo?.get_categories?.();
    if (!raw)
        return [];
    return raw.split(';').filter(Boolean);
}

function slugifyFolderId(name, existingIds) {
    let base = (name || 'folder')
        .trim()
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '');
    if (!base)
        base = 'Folder';
    let candidate = base;
    let suffix = 2;
    while (existingIds.includes(candidate)) {
        candidate = `${base}-${suffix}`;
        suffix += 1;
    }
    return candidate;
}

export class LaunchWindow {
    static instance = null;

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

        this._root = null;
        this._glass = null;
        this._panel = null;
        this._entry = null;
        this._clearBtn = null;
        this._moreBtn = null;
        this._chipsWrap = null;
        this._chipsRow = null;
        this._chipItems = [];
        this._bodyBin = null;
        this._popupLayer = null;
        this._activeMenu = null;
        this._activeModal = null;
        this._toastActor = null;
        this._toastTimeoutId = 0;
        this._grab = null;
        this._ticker = null;
        this._shape = new RectTween(SHAPE_MS);
        this._shapeStarted = false;
        this._closing = false;
        this._closeSwipeTracker = null;
        this._pageSwipeTracker = null;

        this._frameSyncId = 0;
        this._frameSignalId = 0;

        this._activeCategory = '__all__';
        this._sessionCreatedFolders = new Set();
        this._searchQuery = '';
        this._currentAppsList = [];
        this._tiles = [];
        this._selectedIndex = -1;
        this._cols = 7;
        this._rows = 4;
        this._currentPage = 0;
        this._nPages = 1;
        this._pageScroll = null;
        this._pageDotsBox = null;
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
        return Boolean(this._root && !this._closing);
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
        if (this.isEnabled())
            this._installInterceptors();
        else
            this._removeInterceptors();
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
        if (this._root && !this._closing)
            return;
        if (this._closing)
            this._destroyImmediate();

        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;

        if (Main.overview?.visible)
            Main.overview.hide();

        this._closing = false;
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
        });
        glass.setPadding(SHADER_PADDING);
        glass.setIsDock(false);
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
        });
        floatGlass.setPadding(SHADER_PADDING);
        floatGlass.setIsDock(false);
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
            return;
        }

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
                tracker.confirmSwipe(Math.max(200, monitor.height * 0.42), [0, 1], 1, 1);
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
            errorTag: 'LaunchWindow',
            step: () => this._syncGlass(),
        });

        root.ease({
            opacity: 255,
            duration: OPEN_FADE_MS,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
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
        this._clearBtn = clearBtn;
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

    _getFoldersList() {
        if (!this._folderSettings)
            return [];
        const ids = this._folderSettings.get_strv('folder-children') || [];
        const basePath = `${this._folderSettings.path}folders/`;
        const result = [];
        for (const id of ids) {
            try {
                const fSettings = new Gio.Settings({
                    schema_id: APP_FOLDER_CHILD_SCHEMA,
                    path: `${basePath}${id}/`,
                });
                let name = fSettings.get_string('name') || id;
                const translate = fSettings.get_boolean('translate');
                if (translate) {
                    const translated = Shell.util_get_translated_folder_name?.(name);
                    if (translated)
                        name = translated;
                }
                const apps = fSettings.get_strv('apps') || [];
                const categories = fSettings.get_strv('categories') || [];
                const excluded = fSettings.get_strv('excluded-apps') || [];
                result.push({ id, name, rawName: fSettings.get_string('name') || id, translate, settings: fSettings, apps, categories, excluded });
            } catch (_e) {
                reportError('glass/launchWindowManager.js LaunchWindow._getFoldersList', _e);
            }
        }
        return result;
    }

    _appBelongsToFolder(app, folder) {
        const appId = app.get_id();
        if (folder.excluded.includes(appId))
            return false;
        if (folder.apps.includes(appId))
            return true;
        if (folder.categories.length > 0) {
            const appCats = getAppCategories(app.get_app_info());
            if (listsIntersect(folder.categories, appCats))
                return true;
        }
        return false;
    }

    _getVisibleFolders(includeEmptyCustom = false) {
        const allFolders = this._getFoldersList();
        const appSys = Shell.AppSystem.get_default();
        const visibleApps = (appSys?.get_installed?.() ?? [])
            .filter(info => info?.should_show?.())
            .map(info => appSys.lookup_app(info.get_id()))
            .filter(Boolean);

        const filtered = allFolders.filter(folder => {
            if (folder.name.endsWith('.directory'))
                return false;
            if (this._sessionCreatedFolders.has(folder.id))
                return true;
            const hasApps = visibleApps.some(app => this._appBelongsToFolder(app, folder));
            if (hasApps)
                return true;
            if (includeEmptyCustom && folder.categories.length === 0)
                return true;
            return false;
        });

        const chipSort = this._settings.get_int('launchwindow-folder-sort');
        if (chipSort === 1) {
            return [...filtered].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
        }

        const customOrder = this._settings.get_strv('launchwindow-folder-order') || [];
        if (customOrder.length > 0) {
            const pos = new Map();
            customOrder.forEach((id, idx) => pos.set(id, idx));
            return [...filtered].sort((a, b) => {
                const pa = pos.has(a.id) ? pos.get(a.id) : 999999;
                const pb = pos.has(b.id) ? pos.get(b.id) : 999999;
                return pa - pb;
            });
        }

        return filtered;
    }

    _rebuildChips() {
        if (!this._chipsWrap || !this._chipsRow)
            return;

        this._chipItems = [];
        const showCats = this._settings.get_boolean('launchwindow-show-categories');
        this._chipsWrap.visible = showCats;
        if (!showCats) {
            this._activeCategory = '__all__';
            return;
        }

        this._chipsRow.destroy_all_children();
        const folders = this._getVisibleFolders(false);

        if (this._activeCategory !== '__all__' && !folders.some(f => f.id === this._activeCategory))
            this._activeCategory = '__all__';

        const makeChip = (label, catId, folderObj = null, chipIndex = -1) => {
            const active = this._activeCategory === catId;
            const btn = new St.Button({
                style_class: active ? 'lw-chip lw-chip-active' : 'lw-chip',
                label,
                reactive: true,
                can_focus: true,
                y_align: Clutter.ActorAlign.CENTER,
                button_mask: St.ButtonMask.PRIMARY,
            });
            btn._lwChipData = { catId, folder: folderObj, chipIndex, foldersList: folders };

            btn.connect('button-press-event', (_actor, event) => {
                if (event.get_button() === Clutter.BUTTON_SECONDARY && folderObj) {
                    this._openFolderChipMenu(btn, folderObj);
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            });

            btn.connect('clicked', () => {
                this._closeActiveMenu();
                this._activeCategory = catId;
                this._currentPage = 0;
                this._selectedIndex = -1;
                this._rebuildChips();
                this._rebuildGrid();
            });

            this._chipItems.push({ actor: btn, catId, folder: folderObj, chipIndex });
            return btn;
        };

        this._chipsRow.add_child(makeChip('All Apps', '__all__', null, -1));

        folders.forEach((folder, idx) => {
            this._chipsRow.add_child(makeChip(folder.name, folder.id, folder, idx));
        });

        const addBtn = new St.Button({
            style_class: 'lw-chip lw-chip-add',
            reactive: true,
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({
                icon_name: 'list-add-symbolic',
                icon_size: 13,
            }),
        });
        addBtn.connect('clicked', () => {
            this._closeActiveMenu();
            this._openFolderModal(null);
        });
        this._chipsRow.add_child(addBtn);
    }

    _folderLabelForApp(app, folders) {
        for (const folder of folders) {
            if (this._appBelongsToFolder(app, folder))
                return folder.name;
        }
        return '';
    }

    _collectFilteredApps() {
        const appSys = Shell.AppSystem.get_default();
        const installed = appSys?.get_installed?.() ?? [];
        const visibleFolders = this._getVisibleFolders(false);
        const activeFolder = this._activeCategory === '__all__'
            ? null
            : visibleFolders.find(f => f.id === this._activeCategory);

        const apps = [];
        const seen = new Set();

        for (const appInfo of installed) {
            if (!appInfo?.should_show?.())
                continue;
            const id = appInfo.get_id();
            if (!id || seen.has(id))
                continue;
            const app = appSys.lookup_app(id);
            if (!app)
                continue;
            seen.add(id);

            if (activeFolder && !this._appBelongsToFolder(app, activeFolder))
                continue;

            if (this._searchQuery) {
                const q = this._searchQuery;
                const name = (app.get_name() || '').toLowerCase();
                const desc = (app.get_description() || '').toLowerCase();
                const genericName = (appInfo.get_generic_name?.() || '').toLowerCase();
                const keywords = (appInfo.get_keywords?.() || []).join(' ').toLowerCase();
                if (!name.includes(q) && !genericName.includes(q) && !keywords.includes(q) && !desc.includes(q))
                    continue;
            }

            apps.push(app);
        }

        const sortMode = this._settings.get_int('launchwindow-sort-mode');

        if (this._searchQuery) {
            const q = this._searchQuery;
            apps.sort((a, b) => {
                const an = (a.get_name() || '').toLowerCase();
                const bn = (b.get_name() || '').toLowerCase();
                const aStarts = an.startsWith(q) ? 0 : 1;
                const bStarts = bn.startsWith(q) ? 0 : 1;
                if (aStarts !== bStarts)
                    return aStarts - bStarts;
                return an.localeCompare(bn);
            });
            return apps;
        }

        if (sortMode === 1) {
            apps.sort((a, b) => (a.get_name() || '').toLowerCase().localeCompare((b.get_name() || '').toLowerCase()));
        } else if (sortMode === 2) {
            const usage = Shell.AppUsage.get_default();
            apps.sort((a, b) => {
                const cmp = usage.compare(a.get_id(), b.get_id());
                if (cmp !== 0)
                    return cmp;
                return (a.get_name() || '').toLowerCase().localeCompare((b.get_name() || '').toLowerCase());
            });
        } else {
            const customOrder = this._settings.get_strv('launchwindow-custom-order') || [];
            const posMap = new Map();
            customOrder.forEach((id, idx) => posMap.set(id, idx));
            apps.sort((a, b) => {
                const pa = posMap.has(a.get_id()) ? posMap.get(a.get_id()) : 999999;
                const pb = posMap.has(b.get_id()) ? posMap.get(b.get_id()) : 999999;
                if (pa !== pb)
                    return pa - pb;
                return (a.get_name() || '').toLowerCase().localeCompare((b.get_name() || '').toLowerCase());
            });
        }

        return apps;
    }

    _createStyledAppIcon(app, iconSize) {
        return app.create_icon_texture(iconSize);
    }

    _destroyPageSwipeTracker() {
        if (this._pageSwipeTracker) {
            try {
                this._pageSwipeTracker.destroy();
            } catch (_e) {
                reportError('glass/launchWindowManager.js LaunchWindow._destroyPageSwipeTracker', _e);
            }
            this._pageSwipeTracker = null;
        }
    }

    _rebuildGrid() {
        if (!this._bodyBin || !this._geom)
            return;

        this._destroyPageSwipeTracker();
        this._bodyBin.destroy_all_children();
        this._tiles = [];
        this._pageDots = [];
        this._pageScroll = null;
        this._scrollView = null;

        const apps = this._collectFilteredApps();
        this._currentAppsList = apps;
        const { logicalW, logicalH, monLogicalH, scaleFactor } = this._geom;

        const showCats = this._settings.get_boolean('launchwindow-show-categories');
        const headerReserve = showCats ? 104 : 60;
        const sidePad = 22;
        const bodyLogicalW = Math.max(320, logicalW - sidePad * 2);
        const bodyLogicalH = Math.max(200, logicalH - headerReserve);

        const viewMode = this._settings.get_string('launchwindow-view-mode') || 'scroll';

        if (apps.length === 0) {
            const emptyBox = new St.BoxLayout({
                x_expand: true,
                y_expand: true,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                orientation: Clutter.Orientation.VERTICAL,
            });
            emptyBox.add_child(new St.Label({
                text: this._searchQuery ? 'No matching applications' : 'No applications in this folder',
                style_class: 'lw-empty-label',
                x_align: Clutter.ActorAlign.CENTER,
            }));
            this._bodyBin.add_child(emptyBox);
            return;
        }

        if (viewMode === 'list') {
            this._cols = 1;
            const scrollView = new St.ScrollView({
                style_class: 'lw-scroll-view',
                x_expand: true,
                y_expand: true,
                x_align: Clutter.ActorAlign.FILL,
                y_align: Clutter.ActorAlign.FILL,
                hscrollbar_policy: St.PolicyType.NEVER,
                vscrollbar_policy: St.PolicyType.AUTOMATIC,
                overlay_scrollbars: true,
                enable_mouse_scrolling: true,
            });

            const listBox = new St.BoxLayout({
                style_class: 'lw-list-content',
                x_expand: true,
                x_align: Clutter.ActorAlign.START,
                y_align: Clutter.ActorAlign.START,
                orientation: Clutter.Orientation.VERTICAL,
            });

            const folders = this._getVisibleFolders(false);
            apps.forEach((app, idx) => {
                const rowBtn = this._createListRow(app, idx, bodyLogicalW, apps, folders);
                listBox.add_child(rowBtn);
                this._tiles.push({ actor: rowBtn, rowActor: rowBtn, app, index: idx });
            });

            scrollView.set_child(listBox);
            this._bodyBin.add_child(scrollView);
            this._scrollView = scrollView;

            if (this._selectedIndex >= 0 && this._selectedIndex < this._tiles.length)
                this._selectTile(this._selectedIndex, false);
            return;
        }

        const isPageMode = viewMode === 'page';

        const cfgCols = this._settings.get_int('launchwindow-columns');
        const cols = cfgCols > 0 ? cfgCols : (bodyLogicalW >= 780 ? 7 : 6);
        this._cols = cols;

        const cfgRows = this._settings.get_int('launchwindow-rows');
        const rows = cfgRows > 0 ? cfgRows : (monLogicalH <= 740 ? 3 : 4);
        this._rows = rows;

        const colGap = 10;
        const rowGap = isPageMode ? 12 : 16;
        const cellW = Math.max(76, Math.floor((bodyLogicalW - (cols - 1) * colGap) / cols));
        const usedGridW = cols * cellW + (cols - 1) * colGap;
        const gridPadX = Math.max(18, Math.floor((logicalW - usedGridW) / 2));

        let iconSize = monLogicalH <= 740 ? 58 : 68;
        if (isPageMode) {
            const availPageH = bodyLogicalH - 38;
            const maxCellH = Math.floor((availPageH - (rows - 1) * rowGap) / rows);
            iconSize = Math.max(44, Math.min(iconSize, maxCellH - 44));
        }
        iconSize = Math.min(iconSize, cellW - 22);
        const cellH = iconSize + 44;

        if (!isPageMode) {
            const scrollView = new St.ScrollView({
                style_class: 'lw-scroll-view',
                x_expand: true,
                y_expand: true,
                x_align: Clutter.ActorAlign.FILL,
                y_align: Clutter.ActorAlign.FILL,
                hscrollbar_policy: St.PolicyType.NEVER,
                vscrollbar_policy: St.PolicyType.AUTOMATIC,
                overlay_scrollbars: true,
                enable_mouse_scrolling: true,
            });

            const rowsBox = new St.BoxLayout({
                style_class: 'lw-grid-content',
                x_expand: true,
                x_align: Clutter.ActorAlign.FILL,
                y_align: Clutter.ActorAlign.START,
                style: `padding: 14px 0 18px 0; spacing: ${rowGap}px;`,
                orientation: Clutter.Orientation.VERTICAL,
            });

            const totalRows = Math.ceil(apps.length / cols);
            for (let r = 0; r < totalRows; r++) {
                const rowBox = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    x_align: Clutter.ActorAlign.START,
                    y_align: Clutter.ActorAlign.START,
                    style: `margin-left: ${gridPadX}px; spacing: ${colGap}px;`,
                });
                for (let c = 0; c < cols; c++) {
                    const idx = r * cols + c;
                    if (idx >= apps.length)
                        break;
                    const app = apps[idx];
                    const tile = this._createAppTile(app, idx, iconSize, cellW, cellH, apps);
                    rowBox.add_child(tile);
                    this._tiles.push({ actor: tile, rowActor: rowBox, app, index: idx });
                }
                rowsBox.add_child(rowBox);
            }

            scrollView.set_child(rowsBox);
            this._bodyBin.add_child(scrollView);
            this._scrollView = scrollView;
        } else {
            const perPage = Math.max(1, cols * rows);
            const nPages = Math.max(1, Math.ceil(apps.length / perPage));
            this._nPages = nPages;
            this._currentPage = Math.min(this._currentPage, nPages - 1);

            const pageWrap = new St.BoxLayout({
                x_expand: true,
                y_expand: true,
                x_align: Clutter.ActorAlign.FILL,
                y_align: Clutter.ActorAlign.FILL,
                orientation: Clutter.Orientation.VERTICAL,
            });

            const dotsReserve = nPages > 1 ? 30 : 8;
            const pageLogicalW = logicalW;
            const pageLogicalH = Math.max(180, bodyLogicalH - dotsReserve);
            const pageStageW = Math.round(pageLogicalW * scaleFactor);

            const pageScroll = new St.ScrollView({
                style_class: 'lw-page-scroll',
                x_expand: true,
                y_expand: true,
                x_align: Clutter.ActorAlign.FILL,
                y_align: Clutter.ActorAlign.START,
                reactive: true,
                clip_to_allocation: true,
                hscrollbar_policy: St.PolicyType.EXTERNAL,
                vscrollbar_policy: St.PolicyType.NEVER,
                enable_mouse_scrolling: false,
                enable_touch_scrolling: false,
                style: `width: ${pageLogicalW}px; height: ${pageLogicalH}px;`,
            });

            const pagesRow = new St.BoxLayout({
                orientation: Clutter.Orientation.HORIZONTAL,
                x_align: Clutter.ActorAlign.START,
                y_align: Clutter.ActorAlign.START,
            });

            for (let p = 0; p < nPages; p++) {
                const pageRowsBox = new St.BoxLayout({
                    x_align: Clutter.ActorAlign.START,
                    y_align: Clutter.ActorAlign.START,
                    style: `width: ${pageLogicalW}px; height: ${Math.max(120, pageLogicalH - 14)}px; padding: 14px 0 0 0; spacing: ${rowGap}px;`,
                    orientation: Clutter.Orientation.VERTICAL,
                });

                const startIdx = p * perPage;
                const pageApps = apps.slice(startIdx, startIdx + perPage);
                const pageRowCount = Math.ceil(pageApps.length / cols);

                for (let r = 0; r < pageRowCount; r++) {
                    const rowBox = new St.BoxLayout({
                        orientation: Clutter.Orientation.HORIZONTAL,
                        x_align: Clutter.ActorAlign.START,
                        y_align: Clutter.ActorAlign.START,
                        style: `margin-left: ${gridPadX}px; spacing: ${colGap}px;`,
                    });
                    for (let c = 0; c < cols; c++) {
                        const localIdx = r * cols + c;
                        if (localIdx >= pageApps.length)
                            break;
                        const globalIdx = startIdx + localIdx;
                        const app = pageApps[localIdx];
                        const tile = this._createAppTile(app, globalIdx, iconSize, cellW, cellH, apps);
                        rowBox.add_child(tile);
                        this._tiles.push({ actor: tile, rowActor: rowBox, app, page: p, index: globalIdx });
                    }
                    pageRowsBox.add_child(rowBox);
                }

                pagesRow.add_child(pageRowsBox);
            }

            pageScroll.set_child(pagesRow);
            pageScroll._pageStageW = pageStageW;
            pageScroll._pagesRow = pagesRow;

            const resolveStride = () => {
                const hadj = pageScroll.hadjustment;
                if (hadj && hadj.page_size > 1)
                    return hadj.page_size;
                if (pageScroll.width > 1)
                    return pageScroll.width;
                return pageScroll._pageStageW || 1;
            };

            pageScroll.hadjustment?.connect('notify::value', adj => {
                if (!this._pageDots.length)
                    return;
                const pW = resolveStride();
                const activeIdx = Math.max(0, Math.min(nPages - 1, Math.round(adj.value / pW)));
                this._pageDots.forEach((dot, idx) => {
                    dot.style_class = idx === activeIdx ? 'lw-page-dot lw-page-dot-active' : 'lw-page-dot';
                });
            });

            if (SwipeTracker.SwipeTracker && nPages > 1) {
                const points = Array.from({ length: nPages }, (_, idx) => idx);
                const hTracker = new SwipeTracker.SwipeTracker(
                    pageScroll,
                    Clutter.Orientation.HORIZONTAL,
                    Shell.ActionMode.POPUP,
                    {
                        allowDrag: false,
                        allowScroll: true,
                        name: 'LaunchWindow page swipe tracker',
                    }
                );
                hTracker.connect('begin', tracker => {
                    const hadj = pageScroll.hadjustment;
                    hadj?.remove_transition?.('value');
                    const pW = resolveStride();
                    const rawProg = hadj ? (hadj.value / pW) : this._currentPage;
                    const curProg = Math.max(0, Math.min(nPages - 1, rawProg));
                    tracker.confirmSwipe(pW, points, curProg, Math.round(curProg));
                });
                hTracker.connect('update', (_tracker, progress) => {
                    const hadj = pageScroll.hadjustment;
                    const pW = resolveStride();
                    if (hadj)
                        hadj.value = Math.max(0, Math.min(nPages - 1, progress)) * pW;
                });
                hTracker.connect('end', (_tracker, duration, endProgress) => {
                    const dur = duration > 0 ? Math.min(Math.max(duration, 140), 340) : PAGE_EASE_MS;
                    this._goToPage(endProgress, true, dur);
                });
                this._pageSwipeTracker = hTracker;
            }

            if (Clutter.ScrollController && nPages > 1) {
                const sc = new Clutter.ScrollController({
                    flags: Clutter.ScrollControllerFlags.DISCRETE |
                        Clutter.ScrollControllerFlags.SCROLL_BOTH,
                });
                sc.connect('scroll', (...args) => {
                    const dy = Number(args[args.length - 1]) || 0;
                    const dx = Number(args[args.length - 2]) || 0;
                    const delta = Math.abs(dy) >= Math.abs(dx) ? dy : dx;
                    if (this._scrollCooldownId || Math.abs(delta) < 0.15)
                        return Clutter.EVENT_PROPAGATE;
                    const next = delta > 0 ? this._currentPage + 1 : this._currentPage - 1;
                    this._goToPage(next, true);
                    this._scrollCooldownId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 220, () => {
                        this._scrollCooldownId = 0;
                        return GLib.SOURCE_REMOVE;
                    });
                    return Clutter.EVENT_STOP;
                });
                pageScroll.add_action(sc);
            }

            pageWrap.add_child(pageScroll);

            if (nPages > 1) {
                const dotsBox = new St.BoxLayout({
                    style_class: 'lw-page-dots',
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                for (let p = 0; p < nPages; p++) {
                    const dot = new St.Button({
                        style_class: p === this._currentPage ? 'lw-page-dot lw-page-dot-active' : 'lw-page-dot',
                        reactive: true,
                        can_focus: false,
                    });
                    dot.connect('clicked', () => this._goToPage(p, true));
                    dotsBox.add_child(dot);
                    this._pageDots.push(dot);
                }
                pageWrap.add_child(dotsBox);
                this._pageDotsBox = dotsBox;
            }

            this._bodyBin.add_child(pageWrap);
            this._pageScroll = pageScroll;
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                if (this._pageScroll)
                    this._goToPage(this._currentPage, false);
                return GLib.SOURCE_REMOVE;
            });
        }

        if (this._selectedIndex >= 0 && this._selectedIndex < this._tiles.length)
            this._selectTile(this._selectedIndex, false);
    }

    _goToPage(pageIndex, animate = true, customDuration = PAGE_EASE_MS) {
        if (!this._pageScroll)
            return;
        const clamped = Math.max(0, Math.min(pageIndex, this._nPages - 1));
        this._currentPage = clamped;
        const hadj = this._pageScroll.hadjustment;
        const pageW = (hadj && hadj.page_size > 1)
            ? hadj.page_size
            : (this._pageScroll.width || this._pageScroll._pageStageW || 1);
        const targetVal = clamped * pageW;
        if (hadj) {
            hadj.remove_transition?.('value');
            if (animate && Math.abs(hadj.value - targetVal) > 0.5) {
                hadj.ease(targetVal, {
                    duration: customDuration,
                    mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
                });
            } else {
                hadj.value = targetVal;
            }
        }
        this._pageDots.forEach((dot, idx) => {
            dot.style_class = idx === clamped ? 'lw-page-dot lw-page-dot-active' : 'lw-page-dot';
        });
    }

    _createListRow(app, index, rowWidth, currentAppsList, folders) {
        const iconSize = 40;
        const rowInner = new St.BoxLayout({
            style_class: 'lw-list-row-inner',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        rowInner.add_child(this._createStyledAppIcon(app, iconSize));

        const textCol = new St.BoxLayout({
            style_class: 'lw-list-text-col',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            orientation: Clutter.Orientation.VERTICAL,
        });

        const nameLbl = new St.Label({
            text: app.get_name() || '',
            style_class: 'lw-list-name',
            x_align: Clutter.ActorAlign.START,
        });
        nameLbl.clutter_text?.set({ ellipsize: Pango.EllipsizeMode.END, line_wrap: false });
        textCol.add_child(nameLbl);

        const desc = (app.get_description() || '').trim();
        if (desc) {
            const descLbl = new St.Label({
                text: desc,
                style_class: 'lw-list-desc',
                x_align: Clutter.ActorAlign.START,
            });
            descLbl.clutter_text?.set({ ellipsize: Pango.EllipsizeMode.END, line_wrap: false });
            textCol.add_child(descLbl);
        }

        rowInner.add_child(textCol);

        const folderName = this._folderLabelForApp(app, folders);
        if (folderName) {
            rowInner.add_child(new St.Label({
                text: folderName,
                style_class: 'lw-list-badge',
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }

        if (app.state === Shell.AppState.RUNNING) {
            rowInner.add_child(new St.Widget({
                style_class: 'lw-list-running-dot',
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }

        const btn = new St.Button({
            style_class: 'lw-list-row',
            style: `width: ${rowWidth}px;`,
            reactive: true,
            can_focus: true,
            track_hover: true,
            button_mask: St.ButtonMask.PRIMARY | St.ButtonMask.MIDDLE,
            child: rowInner,
        });
        btn._lwAppData = { app, index, iconSize: 48 };

        btn.connect('button-press-event', (_actor, event) => {
            if (event.get_button() === Clutter.BUTTON_SECONDARY) {
                this._selectTile(index, false);
                this._openAppContextMenu(btn, app, index, currentAppsList);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        btn.connect('clicked', (_actor, clickedButton) => {
            if (this._activeMenu) {
                this._closeActiveMenu();
                return;
            }
            const ev = Clutter.get_current_event();
            const ts = ev?.get_time?.() || global.get_current_time();
            const mods = ev ? ev.get_state() : 0;
            const isCtrl = (mods & Clutter.ModifierType.CONTROL_MASK) !== 0;
            const forceNew = (clickedButton === Clutter.BUTTON_MIDDLE || isCtrl) &&
                Boolean(app.can_open_new_window?.());
            this._activateApp(app, ts, forceNew);
        });

        return btn;
    }

    _createAppTile(app, index, iconSize, cellW, cellH, currentAppsList) {
        const labelW = Math.max(48, cellW - 10);
        const box = new St.BoxLayout({
            style_class: 'lw-app-tile-inner',
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.START,
            orientation: Clutter.Orientation.VERTICAL,
        });

        const iconWrap = new St.Bin({
            style_class: 'lw-app-icon-bin',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            child: this._createStyledAppIcon(app, iconSize),
        });

        const label = new St.Label({
            text: app.get_name() || '',
            style_class: 'lw-app-label',
            style: `width: ${labelW}px; max-width: ${labelW}px;`,
            x_align: Clutter.ActorAlign.CENTER,
        });
        const ct = label.clutter_text ?? label.clutterText;
        if (ct) {
            ct.set({
                line_wrap: false,
                ellipsize: Pango.EllipsizeMode.END,
                x_align: Clutter.ActorAlign.CENTER,
            });
        }

        const isRunning = app.state === Shell.AppState.RUNNING;
        const dot = new St.Widget({
            style_class: isRunning ? 'lw-running-dot lw-running-dot-active' : 'lw-running-dot',
            x_align: Clutter.ActorAlign.CENTER,
        });

        box.add_child(iconWrap);
        box.add_child(label);
        box.add_child(dot);

        const btn = new St.Button({
            style_class: 'lw-app-tile',
            style: `width: ${cellW}px; min-width: ${cellW}px; max-width: ${cellW}px; height: ${cellH}px;`,
            clip_to_allocation: true,
            reactive: true,
            can_focus: true,
            track_hover: true,
            button_mask: St.ButtonMask.PRIMARY | St.ButtonMask.MIDDLE,
            child: box,
        });
        btn._lwAppData = { app, index, iconSize };

        btn.connect('button-press-event', (_actor, event) => {
            if (event.get_button() === Clutter.BUTTON_SECONDARY) {
                this._selectTile(index, false);
                this._openAppContextMenu(btn, app, index, currentAppsList);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        btn.connect('clicked', (_actor, clickedButton) => {
            if (this._activeMenu) {
                this._closeActiveMenu();
                return;
            }
            const ev = Clutter.get_current_event();
            const ts = ev?.get_time?.() || global.get_current_time();
            const mods = ev ? ev.get_state() : 0;
            const isCtrl = (mods & Clutter.ModifierType.CONTROL_MASK) !== 0;
            const forceNew = (clickedButton === Clutter.BUTTON_MIDDLE || isCtrl) &&
                Boolean(app.can_open_new_window?.());
            this._activateApp(app, ts, forceNew);
        });

        return btn;
    }

    _findTileOrChipFromActor(target) {
        let cur = target;
        while (cur && cur !== this._root) {
            if (cur._lwAppData)
                return { kind: 'app', actor: cur, ...cur._lwAppData };
            if (cur._lwChipData && cur._lwChipData.folder)
                return { kind: 'chip', actor: cur, ...cur._lwChipData };
            cur = cur.get_parent?.();
        }
        return null;
    }

    _onCapturedEvent(event) {
        if (this._activeModal || this._activeMenu)
            return Clutter.EVENT_PROPAGATE;

        const type = event.type();

        if (type === Clutter.EventType.BUTTON_PRESS) {
            if (event.get_button() !== Clutter.BUTTON_PRIMARY)
                return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();
            const target = global.stage.get_event_actor(event);
            const hit = this._findTileOrChipFromActor(target);
            if (hit) {
                this._dragCandidate = { ...hit, startX: x, startY: y };
            } else {
                this._dragCandidate = null;
            }
            return Clutter.EVENT_PROPAGATE;
        }

        if (type === Clutter.EventType.MOTION) {
            if (!this._dragCandidate && !this._dragState)
                return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();

            if (!this._dragState && this._dragCandidate) {
                const dx = x - this._dragCandidate.startX;
                const dy = y - this._dragCandidate.startY;
                if (this._dragCandidate.kind === 'app' && !this._searchQuery) {
                    if (Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
                        this._startAppDrag(this._dragCandidate, x, y);
                        this._dragCandidate = null;
                        return Clutter.EVENT_STOP;
                    }
                } else if (this._dragCandidate.kind === 'chip') {
                    if (Math.abs(dx) >= DRAG_THRESHOLD_PX) {
                        this._startChipDrag(this._dragCandidate, x, y);
                        this._dragCandidate = null;
                        return Clutter.EVENT_STOP;
                    }
                }
                return Clutter.EVENT_PROPAGATE;
            }

            if (this._dragState) {
                this._updateActiveDrag(x, y);
                return Clutter.EVENT_STOP;
            }
        }

        if (type === Clutter.EventType.BUTTON_RELEASE) {
            this._dragCandidate = null;
            if (this._dragState) {
                const [x, y] = event.get_coords();
                this._finishActiveDrag(x, y);
                return Clutter.EVENT_STOP;
            }
        }

        return Clutter.EVENT_PROPAGATE;
    }

    _startAppDrag(cand, stageX, stageY) {
        if (!this._popupLayer || !this._root)
            return;

        const ghostBox = new St.BoxLayout({
            style_class: 'lw-drag-ghost',
            x_align: Clutter.ActorAlign.CENTER,
            orientation: Clutter.Orientation.VERTICAL,
        });
        ghostBox.add_child(this._createStyledAppIcon(cand.app, cand.iconSize || 56));
        const lbl = new St.Label({
            text: cand.app.get_name() || '',
            style_class: 'lw-app-label',
            x_align: Clutter.ActorAlign.CENTER,
        });
        ghostBox.add_child(lbl);

        this._popupLayer.add_child(ghostBox);
        cand.actor.opacity = 45;

        this._dragState = {
            kind: 'app',
            sourceActor: cand.actor,
            app: cand.app,
            fromIndex: cand.index,
            ghost: ghostBox,
            hoveredChip: null,
            hoveredTile: null,
        };
        this._updateActiveDrag(stageX, stageY);
    }

    _startChipDrag(cand, stageX, stageY) {
        if (!this._popupLayer || !this._root)
            return;

        const ghostChip = new St.Label({
            text: cand.folder.name,
            style_class: 'lw-chip lw-chip-active',
        });
        this._popupLayer.add_child(ghostChip);
        cand.actor.opacity = 55;

        this._dragState = {
            kind: 'chip',
            sourceActor: cand.actor,
            folder: cand.folder,
            fromChipIndex: cand.chipIndex,
            foldersList: cand.foldersList,
            ghost: ghostChip,
            targetChipIndex: cand.chipIndex,
            hoveredChip: null,
        };
        this._updateActiveDrag(stageX, stageY);
    }

    _actorContainsStagePoint(actor, stageX, stageY) {
        if (!actor || !actor.mapped)
            return false;
        const ext = actor.get_transformed_extents();
        const x0 = ext.get_x();
        const y0 = ext.get_y();
        return stageX >= x0 && stageX <= x0 + ext.get_width() &&
            stageY >= y0 && stageY <= y0 + ext.get_height();
    }

    _clearDragHighlights() {
        if (!this._dragState)
            return;
        if (this._dragState.hoveredChip) {
            this._dragState.hoveredChip.actor.remove_style_class_name('lw-chip-drop-target');
            this._dragState.hoveredChip = null;
        }
        if (this._dragState.hoveredTile) {
            this._dragState.hoveredTile.actor.remove_style_class_name('lw-app-tile-drop-target');
            this._dragState.hoveredTile = null;
        }
    }

    _updateActiveDrag(stageX, stageY) {
        const st = this._dragState;
        if (!st || !this._root)
            return;

        const [, gw] = st.ghost.get_preferred_width(-1);
        const [, gh] = st.ghost.get_preferred_height(gw);
        st.ghost.set_position(
            Math.round(stageX - this._root.x - gw / 2),
            Math.round(stageY - this._root.y - gh / 2)
        );

        this._clearDragHighlights();

        if (st.kind === 'chip') {
            for (const ci of this._chipItems) {
                if (ci.chipIndex >= 0 && this._actorContainsStagePoint(ci.actor, stageX, stageY)) {
                    st.targetChipIndex = ci.chipIndex;
                    if (ci.chipIndex !== st.fromChipIndex) {
                        ci.actor.add_style_class_name('lw-chip-drop-target');
                        st.hoveredChip = ci;
                    }
                    break;
                }
            }
            return;
        }

        for (const ci of this._chipItems) {
            if (this._actorContainsStagePoint(ci.actor, stageX, stageY)) {
                if (ci.catId !== this._activeCategory) {
                    ci.actor.add_style_class_name('lw-chip-drop-target');
                    st.hoveredChip = ci;
                }
                return;
            }
        }

        for (const t of this._tiles) {
            if (t.page !== undefined && t.page !== this._currentPage)
                continue;
            if (this._actorContainsStagePoint(t.actor, stageX, stageY)) {
                if (t.index !== st.fromIndex) {
                    t.actor.add_style_class_name('lw-app-tile-drop-target');
                    st.hoveredTile = t;
                }
                break;
            }
        }

        if (this._scrollView && this._bodyBin) {
            const bodyExt = this._bodyBin.get_transformed_extents();
            const topY = bodyExt.get_y();
            const botY = topY + bodyExt.get_height();
            const vadj = this._scrollView.vadjustment;
            if (vadj) {
                if (stageY < topY + 42)
                    vadj.value = Math.max(0, vadj.value - 12);
                else if (stageY > botY - 42)
                    vadj.value = Math.min(Math.max(0, vadj.upper - vadj.page_size), vadj.value + 12);
            }
        } else if (this._pageScroll && this._nPages > 1 && this._bodyBin) {
            const bodyExt = this._bodyBin.get_transformed_extents();
            const leftX = bodyExt.get_x();
            const rightX = leftX + bodyExt.get_width();
            let edgeDir = 0;
            if (stageX < leftX + 38 && this._currentPage > 0)
                edgeDir = -1;
            else if (stageX > rightX - 38 && this._currentPage < this._nPages - 1)
                edgeDir = 1;

            if (edgeDir !== 0 && !this._dragEdgeTimerId) {
                this._dragEdgeTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 420, () => {
                    this._dragEdgeTimerId = 0;
                    if (this._dragState)
                        this._goToPage(this._currentPage + edgeDir, true);
                    return GLib.SOURCE_REMOVE;
                });
            } else if (edgeDir === 0 && this._dragEdgeTimerId) {
                GLib.Source.remove(this._dragEdgeTimerId);
                this._dragEdgeTimerId = 0;
            }
        }
    }

    _cancelActiveDrag() {
        if (this._dragEdgeTimerId) {
            GLib.Source.remove(this._dragEdgeTimerId);
            this._dragEdgeTimerId = 0;
        }
        const st = this._dragState;
        if (!st)
            return;
        this._clearDragHighlights();
        if (st.sourceActor && isActorValid(st.sourceActor))
            st.sourceActor.opacity = 255;
        if (st.ghost && isActorValid(st.ghost))
            st.ghost.destroy();
        this._dragState = null;
    }

    _finishActiveDrag(stageX, stageY) {
        this._updateActiveDrag(stageX, stageY);
        const st = this._dragState;
        if (!st)
            return;

        const hoveredChip = st.hoveredChip;
        const hoveredTile = st.hoveredTile;
        this._cancelActiveDrag();

        if (st.kind === 'chip') {
            if (hoveredChip && hoveredChip.chipIndex >= 0 && hoveredChip.chipIndex !== st.fromChipIndex) {
                const ids = st.foldersList.map(f => f.id);
                const [moved] = ids.splice(st.fromChipIndex, 1);
                ids.splice(hoveredChip.chipIndex, 0, moved);
                this._settings.set_int('launchwindow-folder-sort', 0);
                this._settings.set_strv('launchwindow-folder-order', ids);
                this._rebuildChips();
            }
            return;
        }

        if (hoveredChip) {
            if (hoveredChip.catId === '__all__') {
                const folders = this._getFoldersList();
                for (const folder of folders) {
                    if (this._appBelongsToFolder(st.app, folder))
                        this._toggleAppInFolder(st.app, folder, false, false);
                }
                this._rebuildChips();
                this._rebuildGrid();
                this._showToast(`Moved "${st.app.get_name()}" to All Apps`);
            } else if (hoveredChip.folder) {
                this._moveAppToFolderExclusive(st.app, hoveredChip.folder);
                this._showToast(`Moved "${st.app.get_name()}" to ${hoveredChip.folder.name}`);
            }
            return;
        }

        if (hoveredTile && hoveredTile.index !== st.fromIndex) {
            const fromIdx = st.fromIndex;
            const toIdx = hoveredTile.index;
            const sortMode = this._settings.get_int('launchwindow-sort-mode');
            const appsSnapshot = [...this._currentAppsList];

            if (sortMode !== 0) {
                this._openDisableAutoSortModal(() => {
                    this._settings.set_int('launchwindow-sort-mode', 0);
                    this._moveCustomApp(appsSnapshot, fromIdx, toIdx);
                });
            } else {
                this._moveCustomApp(appsSnapshot, fromIdx, toIdx);
            }
        }
    }

    _moveAppToFolderExclusive(app, targetFolder) {
        const allFolders = this._getFoldersList();
        for (const folder of allFolders) {
            if (folder.id !== targetFolder.id && this._appBelongsToFolder(app, folder))
                this._toggleAppInFolder(app, folder, false, false);
        }
        this._toggleAppInFolder(app, targetFolder, true, false);
        this._rebuildChips();
        this._rebuildGrid();
    }

    _activateApp(app, eventTime = 0, forceNewWindow = false) {
        const ts = eventTime || Clutter.get_current_event()?.get_time?.() || global.get_current_time();
        this._closeActiveMenu();

        if (this._grab) {
            try {
                Main.popModal(this._grab);
            } catch (_e) {
                reportError('glass/launchWindowManager.js LaunchWindow._activateApp', _e);
            }
            this._grab = null;
        }

        try {
            if (forceNewWindow && app.can_open_new_window?.()) {
                app.open_new_window(-1);
            } else {
                const windows = (app.get_windows?.() ?? []).filter(w => !w.skip_taskbar);
                if (windows.length > 0) {
                    const activeWs = global.workspace_manager?.get_active_workspace?.();
                    const onActiveWs = activeWs
                        ? windows.find(w => w.get_workspace() === activeWs)
                        : null;
                    Main.activateWindow(onActiveWs ?? windows[0], ts);
                } else {
                    app.activate();
                }
            }
        } catch (_e) {
            reportError('glass/launchWindowManager.js LaunchWindow._activateApp', _e);
        }

        this.close();
    }

    _selectTile(index, scrollIntoView = true) {
        if (!this._tiles.length) {
            this._selectedIndex = -1;
            return;
        }
        const clamped = Math.max(0, Math.min(index, this._tiles.length - 1));
        if (this._selectedIndex >= 0 && this._tiles[this._selectedIndex])
            this._tiles[this._selectedIndex].actor.remove_style_class_name('lw-app-tile-selected');

        this._selectedIndex = clamped;
        const entry = this._tiles[clamped];
        entry.actor.add_style_class_name('lw-app-tile-selected');

        if (!scrollIntoView)
            return;

        if (this._pageScroll && entry.page !== undefined && entry.page !== this._currentPage)
            this._goToPage(entry.page, true);

        if (this._scrollView) {
            const vadj = this._scrollView.vadjustment;
            if (vadj) {
                const targetRow = entry.rowActor ?? entry.actor;
                const alloc = targetRow.get_allocation_box();
                const pageH = vadj.page_size || this._scrollView.height;
                if (alloc.y1 < vadj.value)
                    vadj.value = Math.max(0, alloc.y1 - 12);
                else if (alloc.y2 > vadj.value + pageH)
                    vadj.value = Math.min(vadj.upper - pageH, alloc.y2 - pageH + 12);
            }
        }
    }

    _onKeyPress(event) {
        const sym = event.get_key_symbol();

        if (this._dragState) {
            if (sym === Clutter.KEY_Escape) {
                this._cancelActiveDrag();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_STOP;
        }

        if (this._activeModal) {
            if (sym === Clutter.KEY_Escape) {
                this._closeActiveModal();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        }

        if (this._activeMenu) {
            if (sym === Clutter.KEY_Escape) {
                this._closeActiveMenu();
                return Clutter.EVENT_STOP;
            }
        }

        if (sym === Clutter.KEY_Escape) {
            if (this._entry && this._entry.text.length > 0) {
                this._entry.text = '';
                return Clutter.EVENT_STOP;
            }
            this.close();
            return Clutter.EVENT_STOP;
        }

        if (sym === Clutter.KEY_Super_L || sym === Clutter.KEY_Super_R) {
            this.close();
            return Clutter.EVENT_STOP;
        }

        if (sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter) {
            const idx = this._selectedIndex >= 0 ? this._selectedIndex : 0;
            if (this._tiles[idx]) {
                this._activateApp(this._tiles[idx].app, event.get_time?.() || 0, false);
                return Clutter.EVENT_STOP;
            }
        }

        if (sym === Clutter.KEY_Right) {
            if (this._tiles.length > 0 && this._cols > 1) {
                this._selectTile(this._selectedIndex < 0 ? 0 : this._selectedIndex + 1, true);
                return Clutter.EVENT_STOP;
            }
        }
        if (sym === Clutter.KEY_Left) {
            if (this._tiles.length > 0 && this._cols > 1 && this._selectedIndex > 0) {
                this._selectTile(this._selectedIndex - 1, true);
                return Clutter.EVENT_STOP;
            }
        }
        if (sym === Clutter.KEY_Down) {
            if (this._tiles.length > 0) {
                const next = this._selectedIndex < 0 ? 0 : this._selectedIndex + this._cols;
                this._selectTile(Math.min(this._tiles.length - 1, next), true);
                return Clutter.EVENT_STOP;
            }
        }
        if (sym === Clutter.KEY_Up) {
            if (this._tiles.length > 0 && this._selectedIndex >= 0) {
                const prev = Math.max(0, this._selectedIndex - this._cols);
                this._selectTile(prev, true);
                return Clutter.EVENT_STOP;
            }
        }
        if (sym === Clutter.KEY_Page_Down && this._pageScroll) {
            this._goToPage(this._currentPage + 1, true);
            return Clutter.EVENT_STOP;
        }
        if (sym === Clutter.KEY_Page_Up && this._pageScroll) {
            this._goToPage(this._currentPage - 1, true);
            return Clutter.EVENT_STOP;
        }

        if (this._entry?.clutter_text && global.stage.get_key_focus() !== this._entry.clutter_text) {
            const ch = event.get_key_unicode?.() || '';
            if (ch && ch.trim().length > 0)
                global.stage.set_key_focus(this._entry.clutter_text);
        }

        return Clutter.EVENT_PROPAGATE;
    }

    _showToast(message) {
        if (!this._popupLayer || !this._panel)
            return;
        if (this._toastTimeoutId) {
            GLib.Source.remove(this._toastTimeoutId);
            this._toastTimeoutId = 0;
        }
        if (this._toastActor && isActorValid(this._toastActor))
            this._toastActor.destroy();

        const toast = new St.Label({
            text: message,
            style_class: 'lw-toast',
        });
        this._popupLayer.add_child(toast);
        this._toastActor = toast;

        const [, tw] = toast.get_preferred_width(-1);
        const [, th] = toast.get_preferred_height(tw);
        const tx = Math.round(this._panel.x + (this._panel.width - tw) / 2);
        const ty = Math.round(this._panel.y + this._panel.height - th - 20);
        toast.set_position(tx, ty);
        toast.opacity = 0;
        toast.ease({
            opacity: 255,
            duration: 140,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });

        this._toastTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2200, () => {
            this._toastTimeoutId = 0;
            if (this._toastActor && isActorValid(this._toastActor)) {
                const actor = this._toastActor;
                this._toastActor = null;
                actor.ease({
                    opacity: 0,
                    duration: 180,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    onComplete: () => {
                        if (isActorValid(actor))
                            actor.destroy();
                    },
                });
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _closeActiveMenu() {
        if (this._activeMenu) {
            if (isActorValid(this._activeMenu))
                this._activeMenu.destroy();
            this._activeMenu = null;
        }
    }

    _showFloatingMenu(anchorActor, items, parentItems = null, fixedCoords = null) {
        this._closeActiveMenu();
        if (!this._popupLayer || !this._root)
            return;

        const menu = new St.BoxLayout({
            style_class: 'lw-popup-menu',
            reactive: true,
            orientation: Clutter.Orientation.VERTICAL,
        });

        if (parentItems) {
            const backBtn = new St.Button({
                style_class: 'lw-menu-item lw-menu-back',
                label: '‹  Back',
                reactive: true,
                can_focus: true,
                x_expand: true,
            });
            backBtn.connect('clicked', () => {
                const pos = [menu.x, menu.y];
                this._showFloatingMenu(anchorActor, parentItems, null, pos);
            });
            menu.add_child(backBtn);
            menu.add_child(new St.Widget({
                style_class: 'lw-menu-separator',
                x_expand: true,
            }));
        }

        for (const item of items) {
            if (item.separator) {
                menu.add_child(new St.Widget({
                    style_class: 'lw-menu-separator',
                    x_expand: true,
                }));
                continue;
            }
            if (item.header) {
                menu.add_child(new St.Label({
                    text: item.header,
                    style_class: 'lw-menu-section-label',
                }));
                continue;
            }

            const row = new St.BoxLayout({
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const lbl = new St.Label({
                text: item.label,
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            row.add_child(lbl);

            if (item.submenu) {
                row.add_child(new St.Label({
                    text: '›',
                    style_class: 'lw-menu-chevron',
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            } else if (item.checked) {
                row.add_child(new St.Label({
                    text: '✓',
                    style_class: 'lw-menu-check',
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            }

            const btn = new St.Button({
                style_class: item.destructive ? 'lw-menu-item lw-menu-item-danger' : 'lw-menu-item',
                reactive: true,
                can_focus: true,
                x_expand: true,
                child: row,
            });
            btn.connect('clicked', () => {
                if (item.submenu) {
                    const pos = [menu.x, menu.y];
                    this._showFloatingMenu(anchorActor, item.submenu, items, pos);
                    return;
                }
                this._closeActiveMenu();
                item.action?.();
            });
            menu.add_child(btn);
        }

        this._popupLayer.add_child(menu);
        this._activeMenu = menu;

        const [, menuW] = menu.get_preferred_width(-1);
        const [, menuH] = menu.get_preferred_height(menuW);

        let mx;
        let my;
        if (fixedCoords) {
            mx = Math.max(12, Math.min(fixedCoords[0], this._root.width - menuW - 12));
            my = Math.max(12, Math.min(fixedCoords[1], this._root.height - menuH - 12));
        } else {
            const [ax, ay] = anchorActor.get_transformed_position();
            const [aw, ah] = anchorActor.get_transformed_size();
            const relAx = ax - this._root.x;
            const relAy = ay - this._root.y;

            mx = Math.round(relAx + aw - menuW);
            if (mx < 16)
                mx = Math.round(relAx);
            mx = Math.max(12, Math.min(mx, this._root.width - menuW - 12));

            my = Math.round(relAy + ah + 6);
            if (my + menuH > this._root.height - 12)
                my = Math.max(12, Math.round(relAy - menuH - 6));
        }

        menu.set_position(mx, my);
        menu.opacity = 0;
        menu.ease({
            opacity: 255,
            duration: 110,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
        // Grows out of the item it was opened from.
        if (fixedCoords) {
            this._popFloating(menu, 0, 0);
        } else {
            const [ax, ay] = anchorActor.get_transformed_position();
            const [aw] = anchorActor.get_transformed_size();
            const pivotX = Math.max(0, Math.min(1, (ax + aw / 2 - this._root.x - mx) / Math.max(1, menuW)));
            this._popFloating(menu, pivotX, my < ay - this._root.y ? 1 : 0);
        }
    }

    _toggleOptionsMenu() {
        if (this._activeMenu) {
            this._closeActiveMenu();
            return;
        }
        if (!this._moreBtn)
            return;

        const sortMode = this._settings.get_int('launchwindow-sort-mode');
        const chipSort = this._settings.get_int('launchwindow-folder-sort');
        const viewMode = this._settings.get_string('launchwindow-view-mode') || 'scroll';
        const showCats = this._settings.get_boolean('launchwindow-show-categories');
        const folders = this._getVisibleFolders(true);

        const folderManageItems = [
            {
                label: 'New Folder…',
                action: () => this._openFolderModal(null),
            },
            { separator: true },
            {
                label: 'Show Category Bar',
                checked: showCats,
                action: () => this._settings.set_boolean('launchwindow-show-categories', !showCats),
            },
        ];

        if (folders.length > 0) {
            folderManageItems.push({ separator: true });
            folderManageItems.push({ header: 'Manage Folders' });
            for (const f of folders) {
                folderManageItems.push({
                    label: f.name,
                    submenu: [
                        {
                            label: `Rename "${f.name}"…`,
                            action: () => this._openFolderModal(f),
                        },
                        { separator: true },
                        {
                            label: `Delete "${f.name}"`,
                            destructive: true,
                            action: () => this._deleteFolder(f),
                        },
                    ],
                });
            }
        }

        const items = [
            {
                label: 'Refresh Apps',
                action: () => {
                    this._rebuildChips();
                    this._rebuildGrid();
                    this._showToast('Applications refreshed');
                },
            },
            { separator: true },
            {
                label: 'Sort',
                submenu: [
                    { header: 'Applications' },
                    {
                        label: 'Custom Order',
                        checked: sortMode === 0,
                        action: () => this._settings.set_int('launchwindow-sort-mode', 0),
                    },
                    {
                        label: 'Alphabetical (A–Z)',
                        checked: sortMode === 1,
                        action: () => this._settings.set_int('launchwindow-sort-mode', 1),
                    },
                    {
                        label: 'Most Used',
                        checked: sortMode === 2,
                        action: () => this._settings.set_int('launchwindow-sort-mode', 2),
                    },
                    { separator: true },
                    { header: 'Folder Chips' },
                    {
                        label: 'Custom Chip Order',
                        checked: chipSort === 0,
                        action: () => this._settings.set_int('launchwindow-folder-sort', 0),
                    },
                    {
                        label: 'Alphabetical Chips (A–Z)',
                        checked: chipSort === 1,
                        action: () => this._settings.set_int('launchwindow-folder-sort', 1),
                    },
                ],
            },
            {
                label: 'Custom Folders',
                submenu: folderManageItems,
            },
            {
                label: 'Layout Backup',
                submenu: [
                    {
                        label: 'Save Layout Backup',
                        action: () => this._saveLayoutBackup(),
                    },
                    {
                        label: 'Restore Layout Backup',
                        action: () => this._restoreLayoutBackup(),
                    },
                    { separator: true },
                    {
                        label: 'Reset Custom Layout…',
                        destructive: true,
                        action: () => this._openResetLayoutModal(),
                    },
                ],
            },
            { separator: true },
            {
                label: viewMode === 'page' ? 'Switch to Scroll View' : 'Switch to Page View',
                action: () => {
                    this._settings.set_string('launchwindow-view-mode', viewMode === 'page' ? 'scroll' : 'page');
                },
            },
            {
                label: viewMode === 'list' ? 'Switch to Grid View' : 'Switch to List View',
                action: () => {
                    this._settings.set_string('launchwindow-view-mode', viewMode === 'list' ? 'scroll' : 'list');
                },
            },
            { separator: true },
            {
                label: 'LaunchWindow Settings…',
                action: () => {
                    this.close();
                    GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                        this._openPreferences();
                        return GLib.SOURCE_REMOVE;
                    });
                },
            },
        ];

        this._showFloatingMenu(this._moreBtn, items);
    }

    _backupFilePath() {
        return GLib.build_filenamev([GLib.get_user_config_dir(), 'fluid-glass', 'launchwindow-backup.json']);
    }

    _saveLayoutBackup() {
        try {
            const filePath = this._backupFilePath();
            GLib.mkdir_with_parents(GLib.path_get_dirname(filePath), 0o755);
            const folders = this._getFoldersList()
                .filter(f => !f.name.endsWith('.directory'))
                .map(f => ({
                    id: f.id,
                    rawName: f.rawName,
                    translate: f.translate,
                    apps: f.apps,
                    categories: f.categories,
                    excluded: f.excluded,
                }));

            const payload = {
                version: 1,
                savedAt: new Date().toISOString(),
                viewMode: this._settings.get_string('launchwindow-view-mode'),
                sortMode: this._settings.get_int('launchwindow-sort-mode'),
                folderSort: this._settings.get_int('launchwindow-folder-sort'),
                showCategories: this._settings.get_boolean('launchwindow-show-categories'),
                customOrder: this._settings.get_strv('launchwindow-custom-order') || [],
                folderOrder: this._settings.get_strv('launchwindow-folder-order') || [],
                folders,
            };

            const bytes = new TextEncoder().encode(JSON.stringify(payload, null, 2));
            GLib.file_set_contents(filePath, bytes);
            this._showToast('Layout backup saved ✓');
        } catch (e) {
            this._logger?.error?.(`[LaunchWindow] Backup save failed: ${e}`);
            this._showToast('Failed to save backup');
        }
    }

    _restoreLayoutBackup() {
        try {
            const filePath = this._backupFilePath();
            if (!GLib.file_test(filePath, GLib.FileTest.EXISTS)) {
                this._showToast('No backup found yet');
                return;
            }
            const [ok, rawBytes] = GLib.file_get_contents(filePath);
            if (!ok) {
                this._showToast('Could not read backup');
                return;
            }
            const payload = JSON.parse(new TextDecoder().decode(rawBytes));

            if (typeof payload.viewMode === 'string')
                this._settings.set_string('launchwindow-view-mode', payload.viewMode);
            if (typeof payload.sortMode === 'number')
                this._settings.set_int('launchwindow-sort-mode', payload.sortMode);
            if (typeof payload.folderSort === 'number')
                this._settings.set_int('launchwindow-folder-sort', payload.folderSort);
            if (typeof payload.showCategories === 'boolean')
                this._settings.set_boolean('launchwindow-show-categories', payload.showCategories);
            if (Array.isArray(payload.customOrder))
                this._settings.set_strv('launchwindow-custom-order', payload.customOrder);
            if (Array.isArray(payload.folderOrder))
                this._settings.set_strv('launchwindow-folder-order', payload.folderOrder);

            if (this._folderSettings && Array.isArray(payload.folders)) {
                const currentIds = new Set(this._folderSettings.get_strv('folder-children') || []);
                const basePath = `${this._folderSettings.path}folders/`;
                for (const fd of payload.folders) {
                    if (!fd?.id)
                        continue;
                    const fSettings = new Gio.Settings({
                        schema_id: APP_FOLDER_CHILD_SCHEMA,
                        path: `${basePath}${fd.id}/`,
                    });
                    if (typeof fd.rawName === 'string')
                        fSettings.set_string('name', fd.rawName);
                    if (typeof fd.translate === 'boolean')
                        fSettings.set_boolean('translate', fd.translate);
                    if (Array.isArray(fd.apps))
                        fSettings.set_strv('apps', fd.apps);
                    if (Array.isArray(fd.categories))
                        fSettings.set_strv('categories', fd.categories);
                    if (Array.isArray(fd.excluded))
                        fSettings.set_strv('excluded-apps', fd.excluded);
                    currentIds.add(fd.id);
                    this._sessionCreatedFolders.add(fd.id);
                }
                this._folderSettings.set_strv('folder-children', [...currentIds]);
            }

            this._rebuildChips();
            this._rebuildGrid();
            this._showToast('Layout backup restored ✓');
        } catch (e) {
            this._logger?.error?.(`[LaunchWindow] Backup restore failed: ${e}`);
            this._showToast('Invalid backup file');
        }
    }

    _openFolderChipMenu(chipActor, folder) {
        this._showFloatingMenu(chipActor, [
            {
                label: `Rename "${folder.name}"…`,
                action: () => this._openFolderModal(folder),
            },
            { separator: true },
            {
                label: `Delete "${folder.name}"`,
                destructive: true,
                action: () => this._deleteFolder(folder),
            },
        ]);
    }

    _openAppContextMenu(tileActor, app, index, currentAppsList) {
        const appId = app.get_id();
        const favs = AppFavorites.getAppFavorites();
        const isFav = favs.isFavorite(appId);
        const sortMode = this._settings.get_int('launchwindow-sort-mode');
        const folders = this._getVisibleFolders(true);

        const items = [
            {
                label: 'Open',
                action: () => this._activateApp(app),
            },
        ];

        if (app.can_open_new_window?.()) {
            items.push({
                label: 'New Window',
                action: () => this._activateApp(app, 0, true),
            });
        }

        items.push({
            label: isFav ? 'Remove from Dock' : 'Keep in Dock',
            action: () => {
                if (isFav)
                    favs.removeFavorite(appId);
                else
                    favs.addFavorite(appId);
            },
        });

        if (sortMode === 0 && !this._searchQuery && currentAppsList.length > 1) {
            items.push({ separator: true });
            if (index > 0) {
                items.push({
                    label: 'Move Earlier',
                    action: () => this._moveCustomApp(currentAppsList, index, index - 1),
                });
            }
            if (index < currentAppsList.length - 1) {
                items.push({
                    label: 'Move Later',
                    action: () => this._moveCustomApp(currentAppsList, index, index + 1),
                });
            }
        }

        if (folders.length > 0) {
            items.push({ separator: true });
            items.push({ header: 'Move to Category' });
            const inAny = folders.some(f => this._appBelongsToFolder(app, f));
            if (inAny) {
                items.push({
                    label: 'All Apps (Remove from Folder)',
                    action: () => {
                        for (const f of folders) {
                            if (this._appBelongsToFolder(app, f))
                                this._toggleAppInFolder(app, f, false, false);
                        }
                        this._rebuildChips();
                        this._rebuildGrid();
                    },
                });
            }
            for (const folder of folders) {
                const inFolder = this._appBelongsToFolder(app, folder);
                items.push({
                    label: folder.name,
                    checked: inFolder,
                    action: () => {
                        if (inFolder)
                            this._toggleAppInFolder(app, folder, false, true);
                        else
                            this._moveAppToFolderExclusive(app, folder);
                    },
                });
            }
        }

        this._showFloatingMenu(tileActor, items);
    }

    _moveCustomApp(appsList, fromIdx, toIdx) {
        const ids = appsList.map(a => a.get_id());
        const [moved] = ids.splice(fromIdx, 1);
        ids.splice(toIdx, 0, moved);

        const existing = this._settings.get_strv('launchwindow-custom-order') || [];
        const rest = existing.filter(id => !ids.includes(id));
        this._settings.set_strv('launchwindow-custom-order', [...ids, ...rest]);
        this._selectedIndex = toIdx;
        this._rebuildGrid();
    }

    _toggleAppInFolder(app, folder, shouldInclude, rebuild = true) {
        const appId = app.get_id();
        const apps = new Set(folder.settings.get_strv('apps') || []);
        const excluded = new Set(folder.settings.get_strv('excluded-apps') || []);

        if (shouldInclude) {
            apps.add(appId);
            excluded.delete(appId);
        } else {
            apps.delete(appId);
            if (folder.categories.length > 0)
                excluded.add(appId);
        }

        folder.settings.set_strv('apps', [...apps]);
        folder.settings.set_strv('excluded-apps', [...excluded]);
        if (rebuild) {
            this._rebuildChips();
            this._rebuildGrid();
        }
    }

    _closeActiveModal() {
        if (this._activeModal) {
            if (isActorValid(this._activeModal))
                this._activeModal.destroy();
            this._activeModal = null;
        }
        if (this._entry?.clutter_text && this._root && !this._closing)
            global.stage.set_key_focus(this._entry.clutter_text);
    }

    _centerModalCard(card) {
        const [, cw] = card.get_preferred_width(-1);
        const [, ch] = card.get_preferred_height(cw);
        const cx = Math.round(this._panel.x + (this._panel.width - cw) / 2);
        const cy = Math.round(this._panel.y + Math.max(36, (this._panel.height - ch) * 0.36));
        card.set_position(cx, cy);
        this._popFloating(card, 0.5, 0.5);
    }

    _openDisableAutoSortModal(onConfirm) {
        this._closeActiveModal();
        if (!this._popupLayer || !this._root)
            return;

        const card = new St.BoxLayout({
            style_class: 'lw-modal-card',
            reactive: true,
            orientation: Clutter.Orientation.VERTICAL,
        });

        card.add_child(new St.Bin({
            style_class: 'lw-modal-badge',
            x_align: Clutter.ActorAlign.START,
            child: new St.Icon({
                icon_name: 'view-app-grid-symbolic',
                icon_size: 24,
            }),
        }));

        card.add_child(new St.Label({
            text: 'Disable Auto-Sort?',
            style_class: 'lw-modal-title',
        }));

        const sub = new St.Label({
            text: 'Moving apps manually will disable auto-sorting.',
            style_class: 'lw-modal-subtitle',
        });
        sub.clutter_text?.set({ line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR });
        card.add_child(sub);

        const stackActions = new St.BoxLayout({
            style_class: 'lw-modal-actions-vertical',
            x_expand: true,
            orientation: Clutter.Orientation.VERTICAL,
        });

        const confirmBtn = new St.Button({
            style_class: 'lw-modal-btn lw-modal-btn-primary',
            label: 'Disable Auto-Sort',
            reactive: true,
            can_focus: true,
            x_expand: true,
        });
        const cancelBtn = new St.Button({
            style_class: 'lw-modal-btn lw-modal-btn-cancel',
            label: 'Cancel',
            reactive: true,
            can_focus: true,
            x_expand: true,
        });

        confirmBtn.connect('clicked', () => {
            this._closeActiveModal();
            onConfirm?.();
        });
        cancelBtn.connect('clicked', () => this._closeActiveModal());

        stackActions.add_child(confirmBtn);
        stackActions.add_child(cancelBtn);
        card.add_child(stackActions);

        this._popupLayer.add_child(card);
        this._activeModal = card;
        this._centerModalCard(card);
        global.stage.set_key_focus(confirmBtn);
    }

    _openResetLayoutModal() {
        this._closeActiveModal();
        if (!this._popupLayer || !this._root)
            return;

        const card = new St.BoxLayout({
            style_class: 'lw-modal-card',
            reactive: true,
            orientation: Clutter.Orientation.VERTICAL,
        });

        card.add_child(new St.Bin({
            style_class: 'lw-modal-badge',
            x_align: Clutter.ActorAlign.START,
            child: new St.Icon({
                icon_name: 'view-app-grid-symbolic',
                icon_size: 24,
            }),
        }));

        card.add_child(new St.Label({
            text: 'Reset Custom Layout?',
            style_class: 'lw-modal-title',
        }));

        const sub = new St.Label({
            text: 'This resets custom app ordering and restores A-Z sorting.',
            style_class: 'lw-modal-subtitle',
        });
        sub.clutter_text?.set({ line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR });
        card.add_child(sub);

        const actions = new St.BoxLayout({
            style_class: 'lw-modal-actions',
            x_expand: true,
        });

        const cancelBtn = new St.Button({
            style_class: 'lw-modal-btn lw-modal-btn-cancel',
            label: 'Cancel',
            reactive: true,
            can_focus: true,
            x_expand: true,
        });
        const resetBtn = new St.Button({
            style_class: 'lw-modal-btn lw-modal-btn-danger',
            label: 'Reset',
            reactive: true,
            can_focus: true,
            x_expand: true,
        });

        cancelBtn.connect('clicked', () => this._closeActiveModal());
        resetBtn.connect('clicked', () => {
            this._settings.set_strv('launchwindow-custom-order', []);
            this._settings.set_strv('launchwindow-folder-order', []);
            this._settings.set_int('launchwindow-sort-mode', 1);
            this._closeActiveModal();
            this._rebuildChips();
            this._rebuildGrid();
            this._showToast('Layout reset to defaults');
        });

        actions.add_child(cancelBtn);
        actions.add_child(resetBtn);
        card.add_child(actions);

        this._popupLayer.add_child(card);
        this._activeModal = card;
        this._centerModalCard(card);
    }

    _openFolderModal(existingFolder = null) {
        this._closeActiveModal();
        if (!this._popupLayer || !this._root || !this._folderSettings)
            return;

        const card = new St.BoxLayout({
            style_class: 'lw-modal-card',
            reactive: true,
            orientation: Clutter.Orientation.VERTICAL,
        });

        const badge = new St.Bin({
            style_class: 'lw-modal-badge',
            x_align: Clutter.ActorAlign.START,
            child: new St.Icon({
                icon_name: 'view-app-grid-symbolic',
                icon_size: 24,
            }),
        });

        const title = new St.Label({
            text: existingFolder ? 'Rename Folder' : 'New Folder',
            style_class: 'lw-modal-title',
        });

        const subtitle = new St.Label({
            text: existingFolder
                ? 'Enter a new name for this folder:'
                : 'Enter a name for the new folder:',
            style_class: 'lw-modal-subtitle',
        });

        const input = new St.Entry({
            style_class: 'lw-modal-entry',
            text: existingFolder ? existingFolder.name : '',
            hint_text: 'Folder name',
            can_focus: true,
            x_expand: true,
        });

        const actions = new St.BoxLayout({
            style_class: 'lw-modal-actions',
            x_expand: true,
        });

        const cancelBtn = new St.Button({
            style_class: 'lw-modal-btn lw-modal-btn-cancel',
            label: 'Cancel',
            reactive: true,
            can_focus: true,
            x_expand: true,
        });

        const submitBtn = new St.Button({
            style_class: 'lw-modal-btn lw-modal-btn-primary',
            label: existingFolder ? 'Save' : 'Create',
            reactive: true,
            can_focus: true,
            x_expand: true,
        });

        const commit = () => {
            const name = (input.text || '').trim();
            if (!name)
                return;
            if (existingFolder) {
                existingFolder.settings.set_string('name', name);
                existingFolder.settings.set_boolean('translate', false);
            } else {
                const currentIds = this._folderSettings.get_strv('folder-children') || [];
                const newId = slugifyFolderId(name, currentIds);
                const path = `${this._folderSettings.path}folders/${newId}/`;
                const fSettings = new Gio.Settings({
                    schema_id: APP_FOLDER_CHILD_SCHEMA,
                    path,
                });
                fSettings.set_string('name', name);
                fSettings.set_boolean('translate', false);
                fSettings.set_strv('apps', []);
                fSettings.set_strv('categories', []);
                fSettings.set_strv('excluded-apps', []);
                this._sessionCreatedFolders.add(newId);
                this._folderSettings.set_strv('folder-children', [...currentIds, newId]);
                this._activeCategory = newId;
                if (!this._settings.get_boolean('launchwindow-show-categories'))
                    this._settings.set_boolean('launchwindow-show-categories', true);
            }
            this._closeActiveModal();
            this._rebuildChips();
            this._rebuildGrid();
        };

        cancelBtn.connect('clicked', () => this._closeActiveModal());
        submitBtn.connect('clicked', commit);
        input.clutter_text.connect('activate', commit);

        actions.add_child(cancelBtn);
        actions.add_child(submitBtn);

        card.add_child(badge);
        card.add_child(title);
        card.add_child(subtitle);
        card.add_child(input);
        card.add_child(actions);

        this._popupLayer.add_child(card);
        this._activeModal = card;
        this._centerModalCard(card);

        if (input.clutter_text) {
            global.stage.set_key_focus(input.clutter_text);
            input.clutter_text.set_selection(0, -1);
        }
    }

    _deleteFolder(folder) {
        if (!this._folderSettings)
            return;
        try {
            const keys = folder.settings.settings_schema.list_keys();
            for (const key of keys)
                folder.settings.reset(key);
            const children = (this._folderSettings.get_strv('folder-children') || [])
                .filter(id => id !== folder.id);
            this._folderSettings.set_strv('folder-children', children);
        } catch (_e) {
            reportError('glass/launchWindowManager.js LaunchWindow._deleteFolder', _e);
        }

        if (this._activeCategory === folder.id)
            this._activeCategory = '__all__';
        this._sessionCreatedFolders.delete(folder.id);
        this._rebuildChips();
        this._rebuildGrid();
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

        // Right-click menus and dialogs use the same glass as the window
        // (Dark Glass adds the frosted backing when it is on).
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
            // Opens with the same spring as the menus and the Control Center:
            // the window and its glass grow together from the centre.
            this._shapeStarted = true;
            this._shape.start(rest, rest, now);
            panel.set_pivot_point(0.5, 0.5);
            if (motionAllowed()) {
                const spring = new Spring(120, 22, 1.0);
                spring.target = 1;
                this._pop = {spring, last: now};
            }
        } else {
            this._shape.setTarget(rest, now);
        }

        let x, y, gw, gh;
        if (this._pop) {
            const frame = stepMenuSpring(this._pop.spring, (now - this._pop.last) / 1000);
            this._pop.last = now;
            const k = frame.stopped ? 1 : frame.scale;
            panel.set_scale(k, k);
            [x, y, gw, gh] = [rest[0] + w * (1 - k) / 2, rest[1] + h * (1 - k) / 2, w * k, h * k];
            if (frame.stopped)
                this._pop = null;
        } else {
            [x, y, gw, gh] = this._shape.rect(now);
        }
        const p = SHADER_PADDING;

        glass.set_position(0, 0);
        glass.set_size(root.width, root.height);
        glass.setResolution(root.width, root.height);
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
        const left = this._pop ? TICK_MS : this._shape.remaining(GLib.get_monotonic_time());
        if (!ticker || ticker.is_playing() || left <= 0)
            return;
        ticker.set_duration(Math.ceil(left) + TICK_MS);
        ticker.start();
    }

    close(immediate = false) {
        if (!this._root || this._closing)
            return;

        this._cancelActiveDrag();
        this._closeActiveMenu();
        this._closeActiveModal();

        if (this._grab) {
            try {
                Main.popModal(this._grab);
            } catch (_e) {
                reportError('glass/launchWindowManager.js LaunchWindow.close', _e);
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
        this._destroyPageSwipeTracker();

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
                reportError('glass/launchWindowManager.js LaunchWindow._destroyImmediate', _e);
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
                reportError('glass/launchWindowManager.js LaunchWindow._destroyImmediate', _e);
            }
            this._grab = null;
        }

        const root = this._root;
        const glass = this._glass;
        const floatGlass = this._floatGlass;
        this._stopFloatSpring?.();
        this._stopFloatSpring = null;
        this._pop = null;
        this._floatGlass = null;
        this._root = null;
        this._glass = null;
        this._panel = null;
        this._entry = null;
        this._clearBtn = null;
        this._moreBtn = null;
        this._chipsWrap = null;
        this._chipsRow = null;
        this._chipItems = [];
        this._bodyBin = null;
        this._popupLayer = null;
        this._activeMenu = null;
        this._activeModal = null;
        this._tiles = [];
        this._currentAppsList = [];
        this._pageDots = [];
        this._pageScroll = null;
        this._scrollView = null;
        this._closing = false;

        root?.remove_all_transitions?.();
        glass?.cleanup?.();
        floatGlass?.cleanup?.();
        if (root && isActorValid(root))
            root.destroy();
    }

    cleanup() {
        this.close(true);
        this._removeInterceptors();

        if (this._appSysId) {
            try {
                Shell.AppSystem.get_default()?.disconnect(this._appSysId);
            } catch (_e) {
                reportError('glass/launchWindowManager.js LaunchWindow.cleanup', _e);
            }
            this._appSysId = 0;
        }

        if (this._folderSettings && this._folderSettingsId) {
            try {
                this._folderSettings.disconnect(this._folderSettingsId);
            } catch (_e) {
                reportError('glass/launchWindowManager.js LaunchWindow.cleanup', _e);
            }
            this._folderSettingsId = 0;
        }
        this._folderSettings = null;

        for (const id of this._settingsIds) {
            try {
                this._settings.disconnect(id);
            } catch (_e) {
                reportError('glass/launchWindowManager.js LaunchWindow.cleanup', _e);
            }
        }
        this._settingsIds = [];

        if (LaunchWindow.instance === this)
            LaunchWindow.instance = null;
    }
}
