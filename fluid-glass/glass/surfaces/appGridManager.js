import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as AppDisplay from 'resource:///org/gnome/shell/ui/appDisplay.js';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import * as IconGrid from 'resource:///org/gnome/shell/ui/iconGrid.js';
import * as PageIndicators from 'resource:///org/gnome/shell/ui/pageIndicators.js';
import * as WorkspaceAnimation from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';
import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import { reportError } from '../../core/report.js';

const ICON_SIZES = [256, 224, 208, 192, 176, 160, 144, 128, 112, 96, 80, 64, 48];
const ITEM_PADDING = 55;
const TITLE_EXPAND_MS = 200;
const TITLE_COLLAPSE_MS = 100;
const BG_GROUP_NAME = 'FluidGlass-AppGrid-Background';

function isFolderGrid(grid) {
    if (!grid)
        return false;
    const lm = grid.layout_manager ?? grid.layoutManager;
    return Boolean(
        grid._isFolder ||
        lm?._isFolder ||
        (AppDisplay.FolderView && grid._delegate instanceof AppDisplay.FolderView)
    );
}

const SETTINGS_KEYS = [
    'enable-launchwindow',
    'enable-custom-app-grid',
    'app-grid-columns',
    'app-grid-rows',
    'app-grid-icon-size',
    'app-grid-spacing',
    'app-grid-active-previews',
    'app-grid-search-width',
    'app-grid-hide-page-indicators',
    'app-grid-apple-style',
    'app-grid-wallpaper-bg',
    'app-grid-bg-blur',
    'app-grid-bg-brightness',
    'app-grid-page-width-scale',
    'app-grid-page-height-scale',
    'app-grid-order',
    'app-grid-names-mode',
    'app-grid-show-page-arrows',
    'app-grid-hide-ws-thumbnails',
];

class AppGridBackgroundController {
    constructor(settings) {
        this._settings = settings;
        this._bgGroup = null;
        this._bgManagers = [];
        this._wsInjection = null;
        this._monitorsConId = 0;
        this._showingConId = 0;
        this._stateConId = 0;
    }

    enable() {
        this._enableWorkspaceSwitchBg();

        const overviewGroup = Main.layoutManager?.overviewGroup;
        const controls = Main.overview?._overview?.controls;
        if (!overviewGroup || !controls)
            return;

        this._destroyBgGroup();
        overviewGroup.add_style_class_name?.('fluid-glass-vgrid-bg-active');

        this._bgGroup = new Meta.BackgroundGroup({
            name: BG_GROUP_NAME,
            opacity: Main.layoutManager._startingUp ? 0 : 255,
        });
        overviewGroup.add_child(this._bgGroup);
        this._restack();
        this._rebuildMonitors();

        if (!this._monitorsConId) {
            this._monitorsConId = Main.layoutManager.connect('monitors-changed', () => {
                if (this._bgGroup)
                    this._rebuildMonitors();
            });
        }
        if (!this._showingConId) {
            this._showingConId = Main.overview.connect('showing', () => {
                this._restack();
                this._syncState();
            });
        }
        if (!this._stateConId && controls._stateAdjustment) {
            this._stateConId = controls._stateAdjustment.connect('notify::value', () => {
                this._syncState();
            });
        }
        this._syncState();
    }

    _restack() {
        const overviewGroup = Main.layoutManager?.overviewGroup;
        if (!overviewGroup || !this._bgGroup || !Main.overview?._overview)
            return;
        try {
            overviewGroup.set_child_below_sibling(this._bgGroup, Main.overview._overview);
            overviewGroup.set_child_at_index(this._bgGroup, 0);
        } catch (e) {
            reportError('glass/surfaces/appGridManager.js:109', e);
        }
    }

    _rebuildMonitors() {
        this._destroyManagers();
        if (!this._bgGroup)
            return;
        for (const monitor of Main.layoutManager.monitors) {
            const bgm = new Background.BackgroundManager({
                monitorIndex: monitor.index,
                container: this._bgGroup,
                vignette: true,
            });
            if (bgm.backgroundActor?.content) {
                bgm.backgroundActor.content.vignette_sharpness = 0;
            }
            this._applyBlurAndBrightness(bgm);
            bgm._changedId = bgm.connect('changed', () => {
                GLib.idle_add(GLib.PRIORITY_LOW, () => {
                    if (this._bgGroup)
                        this._applyBlurAndBrightness(bgm);
                    return GLib.SOURCE_REMOVE;
                });
            });
            this._bgManagers.push(bgm);
        }
    }

    _applyBlurAndBrightness(bgm) {
        const actor = bgm?.backgroundActor;
        if (!actor)
            return;
        const blur = this._settings.get_int('app-grid-bg-blur');
        const brightness = this._settings.get_double('app-grid-bg-brightness');
        if (actor.content)
            actor.content.brightness = brightness;

        let effect = actor.get_effect('fg-vgrid-blur');
        if (blur <= 0) {
            if (effect)
                actor.remove_effect(effect);
            return;
        }
        if (!effect) {
            effect = new Shell.BlurEffect({mode: Shell.BlurMode.ACTOR});
            actor.add_effect_with_name('fg-vgrid-blur', effect);
        }
        if ('sigma' in effect)
            effect.sigma = blur;
        else if ('radius' in effect)
            effect.radius = blur * 2;
        if ('brightness' in effect)
            effect.brightness = brightness;
    }

    updateSettings() {
        for (const bgm of this._bgManagers)
            this._applyBlurAndBrightness(bgm);
        this._syncState();
    }

    _syncState() {
        if (!this._bgGroup)
            return;
        const adj = Main.overview?._overview?.controls?._stateAdjustment;
        const val = adj ? adj.value : 1;
        if (val <= 0) {
            this._bgGroup.visible = false;
            return;
        }
        this._bgGroup.visible = true;
        const alpha = Math.min(Math.max(val, 0), 1);
        this._bgGroup.opacity = Math.round(alpha * 255);
        const targetBrightness = this._settings.get_double('app-grid-bg-brightness');
        const curBrightness = 1.0 + (targetBrightness - 1.0) * alpha;
        for (const bgm of this._bgManagers) {
            if (bgm.backgroundActor?.content)
                bgm.backgroundActor.content.brightness = curBrightness;
        }
    }

    _destroyManagers() {
        for (const bgm of this._bgManagers) {
            try {
                if (bgm._changedId)
                    bgm.disconnect(bgm._changedId);
                bgm.destroy();
            } catch (_e) {
                // Expected: the object may already be gone.
            }
        }
        this._bgManagers = [];
    }

    _destroyBgGroup() {
        this._destroyManagers();
        if (this._bgGroup) {
            try {
                this._bgGroup.destroy();
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._bgGroup = null;
        }
    }

    _enableWorkspaceSwitchBg() {
        if (this._wsInjection)
            return;
        this._wsInjection = new InjectionManager();
        if (!WorkspaceAnimation.MonitorGroup?.prototype?._init)
            return;
        const controller = this;
        this._wsInjection.overrideMethod(WorkspaceAnimation.MonitorGroup.prototype, '_init', original => {
            return function (...args) {
                original.apply(this, args);
                controller._attachWorkspaceSwitchBg(this);
            };
        });
    }

    _disableWorkspaceSwitchBg() {
        if (!this._wsInjection)
            return;
        this._wsInjection.clear();
        this._wsInjection = null;
    }

    _applyWorkspaceActorBlur(bgm, monitor) {
        const actor = bgm?.backgroundActor;
        if (!actor)
            return;
        if (actor.content)
            actor.content.vignette_sharpness = 0;
        this._applyBlurAndBrightness(bgm);
        const blur = this._settings.get_int('app-grid-bg-blur');
        if (blur > 0 && monitor?.width > 0 && monitor?.height > 0) {
            const padScale = 1 + (blur * 2.4) / Math.min(monitor.width, monitor.height);
            actor.set_pivot_point(0.5, 0.5);
            actor.set_scale(padScale, padScale);
        } else {
            actor.set_scale(1, 1);
        }
    }

    _attachWorkspaceSwitchBg(monitorGroup) {
        const monitor = monitorGroup?._monitor;
        if (!monitor)
            return;
        monitorGroup.set_style('background-color: #0b0e14 !important;');

        const bgGroup = new Meta.BackgroundGroup({
            name: 'FluidGlass-WorkspaceSwitch-Background',
            reactive: false,
        });
        const firstChild = monitorGroup.get_first_child();
        if (firstChild)
            monitorGroup.insert_child_below(bgGroup, firstChild);
        else
            monitorGroup.add_child(bgGroup);

        const bgm = new Background.BackgroundManager({
            container: bgGroup,
            monitorIndex: monitor.index,
            controlPosition: false,
            vignette: true,
        });
        this._applyWorkspaceActorBlur(bgm, monitor);

        const changedId = bgm.connect('changed', () => {
            GLib.idle_add(GLib.PRIORITY_LOW, () => {
                if (bgm.backgroundActor)
                    this._applyWorkspaceActorBlur(bgm, monitor);
                return GLib.SOURCE_REMOVE;
            });
        });

        monitorGroup.connect('destroy', () => {
            try {
                if (changedId)
                    bgm.disconnect(changedId);
                bgm.destroy();
            } catch (_e) {
                // Expected: the object may already be gone.
            }
        });
    }

    disable() {
        this._disableWorkspaceSwitchBg();
        if (this._monitorsConId) {
            try {
                Main.layoutManager.disconnect(this._monitorsConId);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._monitorsConId = 0;
        }
        if (this._showingConId) {
            try {
                Main.overview.disconnect(this._showingConId);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._showingConId = 0;
        }
        if (this._stateConId) {
            try {
                Main.overview?._overview?.controls?._stateAdjustment?.disconnect(this._stateConId);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._stateConId = 0;
        }
        this._destroyBgGroup();
        Main.layoutManager?.overviewGroup?.remove_style_class_name?.('fluid-glass-vgrid-bg-active');
    }
}

export class AppGridManager {
    constructor(path, settings, logger) {
        this._path = path;
        this._settings = settings;
        this._logger = logger;
        this._settingsIds = [];
        this._injection = null;
        this._layoutConId = 0;
        this._tmbStateConId = 0;
        this._reapplyIdleId = 0;
        this._redisplayIdleId = 0;
        this._savedSearchWidth = null;
        this._savedPageIndicatorsVisible = null;
        this._savedAppDisplayName = null;
        this._bgController = new AppGridBackgroundController(settings);
        this._applied = false;
    }

    setup() {
        for (const key of SETTINGS_KEYS) {
            this._settingsIds.push(
                this._settings.connect(`changed::${key}`, () => this._scheduleApply())
            );
        }
        this._apply();
    }

    _appDisplay() {
        return Main.overview?._overview?.controls?._appDisplay ?? null;
    }

    _searchEntry() {
        return Main.overview?.searchEntry ?? Main.overview?._overview?.controls?._searchEntry ?? null;
    }

    _scheduleApply() {
        if (this._reapplyIdleId)
            return;
        this._reapplyIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._reapplyIdleId = 0;
            this._apply();
            return GLib.SOURCE_REMOVE;
        });
    }

    _scheduleRedisplay() {
        if (this._redisplayIdleId)
            return;
        this._redisplayIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._redisplayIdleId = 0;
            try {
                const appDisplay = this._appDisplay();
                if (appDisplay) {
                    appDisplay._folderIcons?.forEach(f => f.view?._redisplay?.());
                    appDisplay._redisplay?.();
                    appDisplay._folderIcons?.forEach(f => {
                        if (f?.icon?.iconSize > 0)
                            f.icon.update?.();
                    });
                }
            } catch (e) {
                reportError('glass/surfaces/appGridManager.js:369', e);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _installOverrides(appDisplay) {
        if (this._injection)
            return;
        this._injection = new InjectionManager();
        const mgr = this;

        if (AppDisplay.FolderView?.prototype?._createGrid) {
            this._injection.overrideMethod(AppDisplay.FolderView.prototype, '_createGrid', original => {
                return function (...args) {
                    const grid = original.apply(this, args);
                    if (grid) {
                        grid._isFolder = true;
                        grid._view = this;
                        const lm = grid.layout_manager ?? grid.layoutManager;
                        if (lm)
                            lm._isFolder = true;
                    }
                    return grid;
                };
            });
        }

        const gridTargets = [IconGrid.IconGrid.prototype];
        if (appDisplay._grid)
            gridTargets.push(appDisplay._grid);

        for (const target of gridTargets) {
            if (typeof target._findBestModeForSize === 'function') {
                this._injection.overrideMethod(target, '_findBestModeForSize', () => {
                    return function (width, height) {
                        if (isFolderGrid(this))
                            return;
                        const lm = this.layout_manager ?? this.layoutManager;
                        const range = 5;
                        if (this._currentMode !== -1 &&
                            Math.abs(width - (this._fgGridForWidth ?? 0)) <= range &&
                            Math.abs(height - (this._fgGridForHeight ?? 0)) <= range)
                            return;

                        this._fgGridForWidth = width;
                        this._fgGridForHeight = height;

                        const {pagePadding} = lm;
                        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
                        const padH = pagePadding ? (pagePadding.left + pagePadding.right) : 0;
                        const padV = pagePadding ? (pagePadding.top + pagePadding.bottom) : 0;
                        const availW = (width - padH) / scaleFactor;
                        const availH = (height - padV) / scaleFactor;

                        lm._fgGridWidth = width - padH;
                        lm._fgGridHeight = height - padV;
                        lm._fgGridSizeChanged = true;

                        const spacing = mgr._settings.get_int('app-grid-spacing');
                        const cfgIconSize = mgr._settings.get_int('app-grid-icon-size');
                        const iconSize = cfgIconSize > 0 ? cfgIconSize : 96;
                        const itemSize = iconSize + ITEM_PADDING;

                        let columns = mgr._settings.get_int('app-grid-columns');
                        let rows = mgr._settings.get_int('app-grid-rows');

                        if (!columns) {
                            columns = Math.max(1, Math.floor(availW / itemSize) + 1);
                            let unused = -1;
                            while (unused < 0 && columns > 1) {
                                columns -= 1;
                                unused = availW - columns * itemSize - (columns - 1) * spacing;
                            }
                        }
                        if (!rows) {
                            rows = Math.max(1, Math.floor(availH / itemSize) + 1);
                            let unused = -1;
                            while (unused < 0 && rows > 1) {
                                rows -= 1;
                                unused = availH - rows * itemSize - (rows - 1) * spacing;
                            }
                        }

                        this._gridModes = [{columns, rows}];
                        this._currentMode = -1;
                        this._setGridMode(0);
                        lm.updateIconSize?.();
                        mgr._scheduleRedisplay();
                    };
                });
            }

            if (typeof target._setGridMode === 'function') {
                this._injection.overrideMethod(target, '_setGridMode', () => {
                    return function (modeIndex) {
                        if (this._currentMode === modeIndex)
                            return;
                        this._currentMode = modeIndex;
                        if (modeIndex !== -1 && this._gridModes?.[modeIndex]) {
                            const mode = this._gridModes[modeIndex];
                            const lm = this.layout_manager ?? this.layoutManager;
                            if (lm) {
                                lm.rows_per_page = mode.rows;
                                lm.columns_per_page = mode.columns;
                            }
                        }
                    };
                });
            }

            if (typeof target.vfunc_allocate === 'function') {
                this._injection.overrideMethod(target, 'vfunc_allocate', () => {
                    return function (box) {
                        const [width, height] = box.get_size();
                        this._findBestModeForSize?.(width, height);
                        (this.layout_manager ?? this.layoutManager)?.adaptToSize?.(width, height);
                        St.Viewport.prototype.vfunc_allocate.bind(this)(box);
                    };
                });
            }
        }

        const lmTargets = [IconGrid.IconGridLayout.prototype];
        if (appDisplay._grid?.layout_manager)
            lmTargets.push(appDisplay._grid.layout_manager);

        for (const lmTarget of lmTargets) {
            if (typeof lmTarget._findBestIconSize === 'function') {
                this._injection.overrideMethod(lmTarget, '_findBestIconSize', original => {
                    return function () {
                        if (this._isFolder || isFolderGrid(this._container)) {
                            if (this.fixedIconSize !== -1)
                                return this.fixedIconSize;
                            return original.call(this);
                        }
                        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
                        const nCols = this.columnsPerPage ?? this.columns_per_page ?? 6;
                        const nRows = this.rowsPerPage ?? this.rows_per_page ?? 4;
                        const spacing = mgr._settings.get_int('app-grid-spacing');
                        const width = (this._fgGridWidth || this._pageWidth || 0) / scaleFactor;
                        const height = (this._fgGridHeight || this._pageHeight || 0) / scaleFactor;
                        const cfgSize = mgr._settings.get_int('app-grid-icon-size');
                        if (!width || !height || nCols < 1 || nRows < 1)
                            return cfgSize > 0 ? cfgSize : 80;

                        const maxCap = cfgSize > 0 ? cfgSize : 128;
                        const candidates = cfgSize > 0
                            ? [cfgSize, ...ICON_SIZES.filter(s => s < cfgSize)]
                            : ICON_SIZES.filter(s => s <= maxCap);

                        let firstItem = null;
                        if (this._container?.get_first_child) {
                            for (const ch of this._container.get_children()) {
                                if (ch?.visible && ch?.icon?.setIconSize) {
                                    firstItem = ch;
                                    break;
                                }
                            }
                        }

                        const colSpacing = spacing * Math.max(0, nCols - 1);
                        const rowSpacing = spacing * Math.max(0, nRows - 1);

                        for (const size of candidates) {
                            let itemW = size + 24;
                            let itemH = size + 44;
                            if (firstItem) {
                                firstItem.icon.setIconSize(size);
                                const [, prefW] = firstItem.get_preferred_width(-1);
                                const [, prefH] = firstItem.get_preferred_height(prefW);
                                if (prefW > 0 && prefH > 0) {
                                    itemW = Math.max(prefW / scaleFactor, size + 16);
                                    itemH = Math.max(prefH / scaleFactor, size + 36);
                                }
                            }
                            const usedW = itemW * nCols + colSpacing;
                            const usedH = itemH * nRows + rowSpacing;
                            if (usedW <= width && usedH <= height)
                                return size;
                        }
                        return 48;
                    };
                });
            }
        }

        const controls = Main.overview?._overview?.controls;
        const controlsLm = controls?.layout_manager;
        if (controlsLm && typeof controlsLm.vfunc_allocate === 'function') {
            this._injection.overrideMethod(controlsLm, 'vfunc_allocate', original => {
                return function (container, box) {
                    original.call(this, container, box);
                    const adj = this._stateAdjustment;
                    const val = adj ? adj.value : 0;
                    const searchActive = Boolean(controls?._searchController?.searchActive);
                    if (val <= 1.0) {
                        if (controls?._workspacesDisplay && val > 0 && !searchActive) {
                            controls._workspacesDisplay.opacity = 255;
                            controls._workspacesDisplay.scale_x = 1;
                            controls._workspacesDisplay.scale_y = 1;
                            controls._workspacesDisplay.reactive = true;
                            controls._workspacesDisplay.visible = true;
                        }
                        return;
                    }

                    const progress = Math.min(Math.max(val - 1.0, 0.0), 1.0);

                    if (controls?._workspacesDisplay) {
                        const wsOp = Math.round(Math.max(0, 1.0 - progress * 1.6) * 255);
                        controls._workspacesDisplay.opacity = wsOp;
                        controls._workspacesDisplay.reactive = wsOp > 0;
                        const wsScale = wsOp === 0 ? 0 : 1;
                        controls._workspacesDisplay.scale_x = wsScale;
                        controls._workspacesDisplay.scale_y = wsScale;
                    }

                    const [boxW, boxH] = box.get_size();
                    const searchBottom = this._searchEntry?.allocation?.y2 ?? (box.y1 + 56);
                    const dashActor = Main.overview?.dash;
                    const dashReserve = (dashActor?.visible && dashActor.height > 10)
                        ? (dashActor.height + 16)
                        : 76;
                    const bottomEdge = box.y2 - dashReserve;

                    const hideWsTmb = mgr._settings.get_boolean('app-grid-hide-ws-thumbnails');
                    let appBottom = bottomEdge;

                    const tmb = this._workspacesThumbnails ?? controls?._thumbnailsBox;
                    if (tmb) {
                        if (hideWsTmb || searchActive || !tmb.shouldShow) {
                            tmb.opacity = 0;
                        } else {
                            const tmbH = Math.max(44, Math.round(boxH * 0.094));
                            let [, tmbW] = tmb.get_preferred_width(tmbH);
                            tmbW = Math.min(Math.max(tmbW, 80), Math.round(boxW * 0.72));
                            const tmbX = Math.round(box.x1 + (boxW - tmbW) / 2);
                            const tmbY = Math.round(bottomEdge - tmbH);
                            const curBox = tmb.allocation;
                            const targetTmbBox = new Clutter.ActorBox();
                            targetTmbBox.set_origin(tmbX, tmbY);
                            targetTmbBox.set_size(tmbW, tmbH);
                            const interpTmb = progress >= 0.99
                                ? targetTmbBox
                                : curBox.interpolate(targetTmbBox, progress);
                            tmb.visible = true;
                            tmb.opacity = Math.round(progress * 255);
                            tmb.scale_x = 1;
                            tmb.scale_y = 1;
                            tmb.translation_y = 0;
                            tmb.allocate(interpTmb);
                            appBottom = tmbY - 8;
                        }
                    }

                    if (this._appDisplay && !searchActive) {
                        const curAd = this._appDisplay.allocation;
                        const targetAd = new Clutter.ActorBox();
                        targetAd.x1 = curAd.x1;
                        targetAd.x2 = curAd.x2;
                        targetAd.y1 = Math.round(searchBottom + 14);
                        targetAd.y2 = Math.max(targetAd.y1 + 120, Math.round(appBottom));
                        const finalAd = progress >= 0.99
                            ? targetAd
                            : curAd.interpolate(targetAd, progress);
                        this._appDisplay.allocate(finalAd);
                    }
                };
            });
        }

        const aglProto = appDisplay._appGridLayout
            ? Object.getPrototypeOf(appDisplay._appGridLayout)
            : null;
        if (aglProto) {
            if (typeof aglProto._getIndicatorsWidth === 'function') {
                this._injection.overrideMethod(aglProto, '_getIndicatorsWidth', () => {
                    return function (box) {
                        const [width, height] = box.get_size();
                        const showArrows = mgr._settings.get_boolean('app-grid-show-page-arrows');
                        if (isFolderGrid(this._grid)) {
                            const nPages = this._grid?.nPages ?? 1;
                            if (nPages <= 1)
                                return 8;
                            if (!showArrows)
                                return 14;
                            let minArrowW = 36;
                            for (const arrow of [this._nextPageArrow, this._previousPageArrow]) {
                                if (arrow) {
                                    const [min] = arrow.get_preferred_width(height);
                                    minArrowW = Math.max(minArrowW, min);
                                }
                            }
                            return Math.round(minArrowW);
                        }
                        let minArrowsWidth = 0;
                        if (showArrows) {
                            for (const arrow of [this._nextPageArrow, this._previousPageArrow]) {
                                if (arrow) {
                                    const [min] = arrow.get_preferred_width(height);
                                    minArrowsWidth = Math.max(minArrowsWidth, min);
                                }
                            }
                        }
                        const widthScale = mgr._settings.get_int('app-grid-page-width-scale') / 100.0;
                        const indicatorW = minArrowsWidth + ((width - minArrowsWidth) * (1.0 - widthScale)) / 2.0;
                        return Math.round(indicatorW);
                    };
                });
            }

            if (typeof aglProto.vfunc_allocate === 'function') {
                this._injection.overrideMethod(aglProto, 'vfunc_allocate', () => {
                    return function (container, box) {
                        const ltr = container.get_text_direction() !== Clutter.TextDirection.RTL;
                        const indicatorsWidth = this._getIndicatorsWidth(box);
                        if (isFolderGrid(this._grid)) {
                            this._grid.indicatorsPadding = new Clutter.Margin({
                                left: indicatorsWidth,
                                right: indicatorsWidth,
                                top: 4,
                                bottom: 4,
                            });
                        } else {
                            const showDots = !mgr._settings.get_boolean('app-grid-hide-page-indicators');
                            const dotsH = showDots ? 20 : 0;
                            const availH = box.get_height() - dotsH;
                            const heightScale = mgr._settings.get_int('app-grid-page-height-scale') / 100.0;
                            const vPad = Math.max(0, Math.round((availH - availH * heightScale) / 2.0));
                            this._grid.indicatorsPadding = new Clutter.Margin({
                                left: indicatorsWidth,
                                right: indicatorsWidth,
                                top: vPad,
                                bottom: vPad,
                            });
                        }

                        this._scrollView.allocate(box);

                        const leftBox = box.copy();
                        leftBox.x2 = leftBox.x1 + indicatorsWidth;
                        const rightBox = box.copy();
                        rightBox.x1 = rightBox.x2 - indicatorsWidth;

                        this._previousPageIndicator?.allocate(ltr ? leftBox : rightBox);
                        this._previousPageArrow?.allocate_align_fill(ltr ? leftBox : rightBox, 0.5, 0.5, false, false);
                        this._nextPageIndicator?.allocate(ltr ? rightBox : leftBox);
                        this._nextPageArrow?.allocate_align_fill(ltr ? rightBox : leftBox, 0.5, 0.5, false, false);

                        this._pageWidth = box.get_width();
                    };
                });
            }
        }

        if (AppDisplay.AppDisplay?.prototype?._compareItems) {
            this._injection.overrideMethod(AppDisplay.AppDisplay.prototype, '_compareItems', original => {
                return function (a, b) {
                    const order = mgr._settings.get_int('app-grid-order');
                    if (order === 0)
                        return original.call(this, a, b);
                    if (order === 1) {
                        if (Boolean(a._folder) !== Boolean(b._folder))
                            return a._folder ? -1 : 1;
                        return (a.name || '').toLowerCase().localeCompare((b.name || '').toLowerCase());
                    }
                    if (order === 2) {
                        if (Boolean(a._folder) !== Boolean(b._folder))
                            return a._folder ? 1 : -1;
                        return (a.name || '').toLowerCase().localeCompare((b.name || '').toLowerCase());
                    }
                    if (order === 3) {
                        return Shell.AppUsage.get_default().compare(a.app?.id ?? '', b.app?.id ?? '');
                    }
                    return original.call(this, a, b);
                };
            });
        }

        for (const ItemClass of [AppDisplay.AppIcon, AppDisplay.FolderIcon]) {
            if (ItemClass?.prototype?._init) {
                this._injection.overrideMethod(ItemClass.prototype, '_init', original => {
                    return function (...args) {
                        original.apply(this, args);
                        this._updateMultiline?.();
                    };
                });
            }
        }

        if (AppDisplay.AppViewItem?.prototype?._updateMultiline) {
            this._injection.overrideMethod(AppDisplay.AppViewItem.prototype, '_updateMultiline', () => {
                return function () {
                    const label = this.icon?.label;
                    if (!label)
                        return;
                    const namesMode = mgr._settings.get_int('app-grid-names-mode');
                    const isHighlighted = this.has_key_focus?.() || this.hover || this._forcedHighlight;

                    if (namesMode === 2 && this._expandTitleOnHover) {
                        label.opacity = (isHighlighted || !this.app) ? 255 : 0;
                    } else {
                        label.opacity = 255;
                    }

                    if (!this._expandTitleOnHover)
                        return;

                    const clutterText = label.clutter_text ?? label.clutterText;
                    if (!clutterText)
                        return;

                    if (namesMode === 0) {
                        const layout = clutterText.get_layout?.();
                        if (layout && !layout.is_wrapped() && !layout.is_ellipsized())
                            return;
                    }

                    const expand = namesMode === 1 || isHighlighted;
                    const targetEllipsize = expand ? Pango.EllipsizeMode.NONE : Pango.EllipsizeMode.END;
                    if (clutterText.line_wrap === expand && clutterText.ellipsize === targetEllipsize)
                        return;

                    label.remove_transition?.('allocation');
                    const id = label.connect('notify::allocation', () => {
                        label.restore_easing_state();
                        label.disconnect(id);
                    });
                    label.save_easing_state();
                    label.set_easing_duration(expand ? TITLE_EXPAND_MS : TITLE_COLLAPSE_MS);
                    clutterText.set({
                        line_wrap: expand,
                        line_wrap_mode: expand ? Pango.WrapMode.WORD_CHAR : Pango.WrapMode.NONE,
                        ellipsize: targetEllipsize,
                    });
                };
            });
        }

        if (AppDisplay.FolderView?.prototype?.createFolderIcon) {
            this._injection.overrideMethod(AppDisplay.FolderView.prototype, 'createFolderIcon', () => {
                return function (size) {
                    const activePreview = mgr._settings.get_boolean('app-grid-active-previews');
                    const items = this._orderedItems ?? [];
                    const numItems = items.length;
                    const gridSize = numItems > 4 ? 3 : 2;

                    const boxSize = Math.max(24, Math.round(size * 0.875));
                    const radius = Math.max(6, Math.round(boxSize * 0.225));
                    const gap = gridSize === 2
                        ? Math.max(4, Math.round(boxSize * 0.06))
                        : Math.max(3, Math.round(boxSize * 0.045));
                    const innerSpan = Math.round(boxSize * 0.74);
                    const subSize = Math.max(
                        10,
                        Math.floor((innerSpan - (gridSize - 1) * gap) / gridSize)
                    );

                    const layout = new Clutter.GridLayout({
                        row_homogeneous: true,
                        column_homogeneous: true,
                        row_spacing: gap,
                        column_spacing: gap,
                    });
                    const gridWidget = new St.Widget({
                        layout_manager: layout,
                        x_align: Clutter.ActorAlign.CENTER,
                        y_align: Clutter.ActorAlign.CENTER,
                    });

                    const box = new St.Bin({
                        style_class: 'fluid-glass-vgrid-folder-box',
                        x_align: Clutter.ActorAlign.CENTER,
                        y_align: Clutter.ActorAlign.CENTER,
                        style: `width: ${boxSize}px; height: ${boxSize}px; border-radius: ${radius}px;`,
                        child: gridWidget,
                    });

                    const outer = new St.Bin({
                        x_align: Clutter.ActorAlign.CENTER,
                        y_align: Clutter.ActorAlign.CENTER,
                        style: `width: ${size}px; height: ${size}px;`,
                        child: box,
                    });

                    const rtl = outer.get_text_direction() === Clutter.TextDirection.RTL;

                    for (let i = 0; i < gridSize * gridSize; i++) {
                        const hasItem = i < numItems && Boolean(items[i]?.app);
                        const bin = new St.Bin({
                            style: `width: ${subSize}px; height: ${subSize}px;`,
                            x_align: Clutter.ActorAlign.CENTER,
                            y_align: Clutter.ActorAlign.CENTER,
                            reactive: activePreview && hasItem,
                        });
                        bin.set_pivot_point(0.5, 0.5);
                        if (hasItem) {
                            const app = items[i].app;
                            if (!activePreview) {
                                bin.child = app.create_icon_texture(subSize);
                            } else {
                                const child = new AppDisplay.AppIcon(app, {
                                    setSizeManually: true,
                                    showLabel: false,
                                });
                                child._sourceItem = items[i];
                                child._sourceFolder = this;
                                child.icon.style_class = '';
                                child.set_style_class_name('');
                                child.icon.set_style('margin: 0; padding: 0;');
                                if (child._dot)
                                    child._dot.set_style('margin-bottom: 1px;');
                                child.icon.setIconSize(subSize);
                                child._canAccept = () => false;
                                bin.child = child;
                                bin.connect('enter-event', () => {
                                    bin.ease({
                                        duration: 100,
                                        translation_y: -2,
                                        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                                    });
                                });
                                bin.connect('leave-event', () => {
                                    bin.ease({
                                        duration: 100,
                                        translation_y: 0,
                                        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                                    });
                                });
                            }
                        }
                        const col = rtl ? gridSize - 1 - (i % gridSize) : (i % gridSize);
                        const row = Math.floor(i / gridSize);
                        layout.attach(bin, col, row, 1, 1);
                    }
                    return outer;
                };
            });
        }

        if (AppDisplay.AppFolderDialog?.prototype?._init) {
            this._injection.overrideMethod(AppDisplay.AppFolderDialog.prototype, '_init', original => {
                return function (...args) {
                    original.apply(this, args);
                    this._viewBox?.add_style_class_name?.('app-folder-dialog-translucent');
                    if (this._view)
                        this._view._dialog = this;
                    if (this.child) {
                        this.child.reactive = true;
                        if (Clutter.ClickGesture) {
                            const gesture = new Clutter.ClickGesture({
                                required_button: Clutter.BUTTON_SECONDARY,
                            });
                            gesture.connect('recognize', () => this.popdown?.());
                            this.child.add_action(gesture);
                        }
                    }
                    this._source?.connectObject?.('apps-changed', () => {
                        if (this._isOpen)
                            mgr._updateFolderDialogSize(this);
                    }, this);
                    Main.overview?.connectObject?.('hiding', () => this.hide?.(), this);
                };
            });
        }

        if (AppDisplay.AppFolderDialog?.prototype?.popup) {
            this._injection.overrideMethod(AppDisplay.AppFolderDialog.prototype, 'popup', original => {
                return function (...args) {
                    const wasOpen = this._isOpen;
                    original.apply(this, args);
                    if (!wasOpen && this._isOpen)
                        mgr._updateFolderDialogSize(this);
                };
            });
        }

        if (PageIndicators.PageIndicators?.prototype?.setNPages) {
            this._injection.overrideMethod(PageIndicators.PageIndicators.prototype, 'setNPages', original => {
                return function (...args) {
                    original.apply(this, args);
                    const hideDots = mgr._settings.get_boolean('app-grid-hide-page-indicators');
                    this.visible = !hideDots;
                    this.opacity = (!hideDots && this._nPages > 1) ? 220 : 0;
                };
            });
        }
    }

    _updateFolderDialogSize(dialog) {
        const view = dialog?._view;
        const grid = view?._grid;
        const lm = grid?.layout_manager ?? grid?.layoutManager;
        if (!view || !grid || !lm)
            return;

        grid._isFolder = true;
        grid._view = view;
        lm._isFolder = true;

        const items = view._orderedItems ?? [];
        for (const item of items)
            item?._updateMultiline?.();

        const nItems = Math.max(1, items.length);
        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
        const monIdx = global.display.get_primary_monitor();
        const mon = global.display.get_monitor_geometry(monIdx);
        const monW = (mon?.width || 1024) / scaleFactor;
        const monH = (mon?.height || 640) / scaleFactor;

        const maxDialogW = Math.max(360, Math.min(Math.round(monW * 0.78), monW - 72));
        const maxDialogH = Math.max(280, Math.min(Math.round(monH * 0.82), monH - 80));

        let cols;
        let rows;
        if (nItems === 1) {
            cols = 1;
            rows = 1;
        } else if (nItems === 2) {
            cols = 2;
            rows = 1;
        } else if (nItems === 3) {
            cols = 3;
            rows = 1;
        } else if (nItems === 4) {
            cols = 2;
            rows = 2;
        } else if (nItems <= 6) {
            cols = 3;
            rows = 2;
        } else if (nItems <= 9) {
            cols = 3;
            rows = 3;
        } else {
            cols = maxDialogW >= 560 ? 4 : 3;
            rows = 3;
        }

        const folderSpacing = 16;
        const padH = 48;
        const padV = 44;
        const entryNatH = dialog._entryBox
            ? dialog._entryBox.get_preferred_height(-1)[1] / scaleFactor
            : 48;
        const headerH = Math.max(46, Math.ceil(entryNatH));

        let multiPage = nItems > cols * rows;
        const hideDotsCfg = this._settings.get_boolean('app-grid-hide-page-indicators');
        const showArrowsCfg = this._settings.get_boolean('app-grid-show-page-arrows');

        const cfgIconSize = this._settings.get_int('app-grid-icon-size');
        const maxFolderIcon = cfgIconSize > 0
            ? Math.min(cfgIconSize, 96)
            : (monH <= 740 ? 64 : 80);
        const candidates = [96, 80, 64, 48].filter(s => s <= maxFolderIcon);
        if (!candidates.length)
            candidates.push(48);

        const sampleItems = items.slice(0, Math.min(items.length, cols * rows));
        const measureCellSize = size => {
            const minTileW = size + 44;
            const minTileH = size + 48;
            let maxDim = minTileH;
            for (const item of sampleItems) {
                if (!item?.icon?.setIconSize)
                    continue;
                item.set_style(`min-width: ${minTileW}px; min-height: ${minTileH}px;`);
                item.icon.setIconSize(size);
                const [minW] = item.get_preferred_width(-1);
                const [minH, natH] = item.get_preferred_height(minTileW * scaleFactor);
                const w = minW / scaleFactor;
                const h = Math.max(minH, natH) / scaleFactor;
                maxDim = Math.max(maxDim, w, h);
            }
            return Math.ceil(maxDim);
        };

        let chosenSize = candidates[candidates.length - 1];
        let cellSize = measureCellSize(chosenSize);

        for (const size of candidates) {
            const cSize = measureCellSize(size);
            const sideInd = multiPage ? (showArrowsCfg ? 44 : 14) : 8;
            const dotsH = (!hideDotsCfg && multiPage) ? 26 : 0;
            const reqW = cols * cSize + Math.max(0, cols - 1) * folderSpacing + padH + 2 * sideInd + 16;
            const reqH = rows * cSize + Math.max(0, rows - 1) * folderSpacing + padV + headerH + dotsH + 16;
            if (reqW <= maxDialogW && reqH <= maxDialogH) {
                chosenSize = size;
                cellSize = cSize;
                break;
            }
        }

        while (rows > 1) {
            multiPage = nItems > cols * rows;
            const dotsH = (!hideDotsCfg && multiPage) ? 26 : 0;
            const reqH = rows * cellSize + Math.max(0, rows - 1) * folderSpacing + padV + headerH + dotsH + 16;
            if (reqH <= maxDialogH)
                break;
            rows -= 1;
        }

        multiPage = nItems > cols * rows;
        const sideInd = multiPage ? (showArrowsCfg ? 44 : 14) : 8;
        const dotsH = (!hideDotsCfg && multiPage) ? 26 : 0;

        const minTileW = chosenSize + 44;
        for (const item of items) {
            item?.set_style?.(`min-width: ${minTileW}px; min-height: ${cellSize}px;`);
            item?.icon?.setIconSize?.(chosenSize);
        }

        const gridW = cols * cellSize + Math.max(0, cols - 1) * folderSpacing;
        const gridH = rows * cellSize + Math.max(0, rows - 1) * folderSpacing;

        if (dialog._entry)
            dialog._entry.set_style('width: 170px; min-width: 0;');
        const entryMinW = dialog._entryBox
            ? Math.ceil(dialog._entryBox.get_preferred_width(-1)[0] / scaleFactor) + padH + 12
            : 340;

        const dialogW = Math.min(maxDialogW, Math.max(340, entryMinW, Math.ceil(gridW + padH + 2 * sideInd + 16)));
        const dialogH = Math.min(maxDialogH, Math.max(240, Math.ceil(gridH + padV + headerH + dotsH + 16)));

        grid.set_style(
            `column-spacing: ${folderSpacing}px; ` +
            `max-column-spacing: ${folderSpacing}px; ` +
            `row-spacing: ${folderSpacing}px; ` +
            `max-row-spacing: ${folderSpacing}px;`
        );

        lm.allow_incomplete_pages = false;
        lm.columns_per_page = cols;
        lm.rows_per_page = rows;
        lm.fixedIconSize = chosenSize;
        lm._childrenMaxSize = -1;
        grid._gridModes = [{columns: cols, rows}];
        grid._currentMode = 0;

        lm.updateIconSize?.();
        view._redisplay?.();

        const showDots = !hideDotsCfg && multiPage;
        if (view._pageIndicators) {
            view._pageIndicators.visible = showDots;
            view._pageIndicators.opacity = showDots ? 220 : 0;
        }
        const arrowScale = (multiPage && showArrowsCfg) ? 1 : 0;
        view._prevPageArrow?.set_scale(arrowScale, arrowScale);
        view._nextPageArrow?.set_scale(arrowScale, arrowScale);

        dialog._viewBox?.set_style(`width: ${dialogW}px; height: ${dialogH}px;`);
    }

    _captureOriginals(appDisplay) {
        if (this._savedAppDisplayName === null)
            this._savedAppDisplayName = appDisplay.name ?? '';
        if (this._savedPageIndicatorsVisible === null && appDisplay._pageIndicators)
            this._savedPageIndicatorsVisible = appDisplay._pageIndicators.visible;
        const searchEntry = this._searchEntry();
        if (this._savedSearchWidth === null && searchEntry)
            this._savedSearchWidth = searchEntry.width;
    }

    _syncOverviewStyling() {
        const wallpaperBg = this._settings.get_boolean('app-grid-wallpaper-bg');
        const appleStyle = this._settings.get_boolean('app-grid-apple-style');
        const searchWidth = this._settings.get_int('app-grid-search-width');

        if (wallpaperBg) {
            if (!this._bgController._bgGroup)
                this._bgController.enable();
            else
                this._bgController.updateSettings();
        } else {
            this._bgController.disable();
        }

        const searchEntry = this._searchEntry();
        if (searchEntry) {
            if (searchWidth > 0)
                searchEntry.set_width(searchWidth);
            if (appleStyle)
                searchEntry.add_style_class_name?.('fluid-glass-vgrid-search');
            else
                searchEntry.remove_style_class_name?.('fluid-glass-vgrid-search');
        }
    }

    _restoreOverviewStyling() {
        this._bgController.disable();
        const searchEntry = this._searchEntry();
        if (searchEntry) {
            searchEntry.remove_style_class_name?.('fluid-glass-vgrid-search');
            if (this._savedSearchWidth !== null && this._savedSearchWidth > 0)
                searchEntry.set_width(this._savedSearchWidth);
        }
    }

    _apply() {
        const appDisplay = this._appDisplay();
        if (!appDisplay)
            return;

        this._captureOriginals(appDisplay);

        const lwEnabled = this._settings.get_boolean('enable-launchwindow');
        const customGridEnabled = this._settings.get_boolean('enable-custom-app-grid');

        if (lwEnabled) {
            this._restoreGridOnly();
            this._syncOverviewStyling();
            return;
        }

        if (!customGridEnabled) {
            this._restoreGridOnly();
            this._syncOverviewStyling();
            return;
        }

        this._installOverrides(appDisplay);
        this._applied = true;

        appDisplay.name = 'app-display';

        const spacing = this._settings.get_int('app-grid-spacing');
        const order = this._settings.get_int('app-grid-order');
        const hideIndicators = this._settings.get_boolean('app-grid-hide-page-indicators');
        const showArrows = this._settings.get_boolean('app-grid-show-page-arrows');
        const appleStyle = this._settings.get_boolean('app-grid-apple-style');

        this._syncOverviewStyling();

        const grid = appDisplay._grid;
        const lm = grid?.layout_manager ?? grid?.layoutManager;
        if (lm) {
            lm.fixedIconSize = -1;
            lm._fgGridSizeChanged = true;
            lm.allow_incomplete_pages = order === 0;
        }

        if (grid) {
            grid.set_style(
                `column-spacing: ${spacing}px; ` +
                `max-column-spacing: ${spacing}px; ` +
                `row-spacing: ${spacing}px; ` +
                `max-row-spacing: ${spacing}px;`
            );
            grid._fgGridForWidth = 0;
            grid._fgGridForHeight = 0;
            grid._currentMode = -1;
            lm?.updateIconSize?.();
            grid.queue_relayout();
        }

        const controls = Main.overview?._overview?.controls;
        if (controls?._stateAdjustment && !this._tmbStateConId) {
            this._tmbStateConId = controls._stateAdjustment.connect('notify::value', () => {
                controls.queue_relayout?.();
            });
        }
        controls?.queue_relayout?.();

        const arrowScale = showArrows ? 1 : 0;
        appDisplay._prevPageArrow?.set_scale(arrowScale, arrowScale);
        appDisplay._nextPageArrow?.set_scale(arrowScale, arrowScale);

        if (appleStyle)
            appDisplay.add_style_class_name?.('fluid-glass-vgrid-root');
        else
            appDisplay.remove_style_class_name?.('fluid-glass-vgrid-root');

        if (appDisplay._pageIndicators) {
            appDisplay._pageIndicators.visible = !hideIndicators;
            appDisplay._pageIndicators.opacity = (!hideIndicators && appDisplay._pageIndicators._nPages > 1) ? 220 : 0;
        }

        if (!this._layoutConId && global.settings) {
            this._layoutConId = global.settings.connect('changed::app-picker-layout', () => {
                this._scheduleRedisplay();
            });
        }

        for (const item of appDisplay._orderedItems ?? []) {
            item?._updateMultiline?.();
        }

        for (const folderIcon of appDisplay._folderIcons ?? []) {
            const fView = folderIcon?.view;
            const fGrid = fView?._grid;
            const fLm = fGrid?.layout_manager ?? fGrid?.layoutManager;
            if (fGrid) {
                fGrid._isFolder = true;
                fGrid._view = fView;
            }
            if (fLm)
                fLm._isFolder = true;
            for (const fItem of fView?._orderedItems ?? [])
                fItem?._updateMultiline?.();
            if (folderIcon?.icon?.iconSize > 0)
                folderIcon.icon.update?.();
            const dlg = folderIcon?._dialog ?? fView?._dialog;
            if (dlg?._isOpen)
                this._updateFolderDialogSize(dlg);
        }

        this._scheduleRedisplay();
    }

    _restoreGridOnly() {
        if (!this._applied)
            return;
        this._applied = false;

        if (this._tmbStateConId) {
            try {
                Main.overview?._overview?.controls?._stateAdjustment?.disconnect(this._tmbStateConId);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._tmbStateConId = 0;
        }
        const controls = Main.overview?._overview?.controls;
        if (controls?._thumbnailsBox)
            controls._thumbnailsBox.opacity = 255;
        if (controls?._workspacesDisplay) {
            controls._workspacesDisplay.opacity = 255;
            controls._workspacesDisplay.scale_x = 1;
            controls._workspacesDisplay.scale_y = 1;
            controls._workspacesDisplay.reactive = true;
            if ((controls._stateAdjustment?.value ?? 0) > 0)
                controls._workspacesDisplay.visible = true;
        }

        if (this._layoutConId && global.settings) {
            try {
                global.settings.disconnect(this._layoutConId);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._layoutConId = 0;
        }

        if (this._injection) {
            this._injection.clear();
            this._injection = null;
        }

        const appDisplay = this._appDisplay();
        if (appDisplay) {
            appDisplay.name = this._savedAppDisplayName || null;
            const grid = appDisplay._grid;
            const lm = grid?.layout_manager ?? grid?.layoutManager;
            if (lm) {
                lm.fixedIconSize = -1;
                lm.allow_incomplete_pages = true;
            }
            if (grid) {
                delete grid._fgGridForWidth;
                delete grid._fgGridForHeight;
                grid._currentMode = -1;
                grid.set_style('');
                grid.setGridModes?.();
                grid.queue_relayout();
            }
            for (const folderIcon of appDisplay._folderIcons ?? []) {
                const fView = folderIcon?.view;
                const fGrid = fView?._grid;
                const fLm = fGrid?.layout_manager ?? fGrid?.layoutManager;
                if (fGrid) {
                    delete fGrid._isFolder;
                    fGrid.set_style('');
                    fGrid.setGridModes?.([{rows: 3, columns: 3}]);
                }
                if (fLm) {
                    delete fLm._isFolder;
                    fLm.fixedIconSize = -1;
                    fLm.columns_per_page = 3;
                    fLm.rows_per_page = 3;
                    fLm._childrenMaxSize = -1;
                }
                for (const fItem of fView?._orderedItems ?? [])
                    fItem?.set_style?.('');
                fView?._prevPageArrow?.set_scale(1, 1);
                fView?._nextPageArrow?.set_scale(1, 1);
                const dlg = folderIcon?._dialog ?? fView?._dialog;
                dlg?._viewBox?.set_style('');
                dlg?._viewBox?.remove_style_class_name?.('app-folder-dialog-translucent');
            }
            appDisplay._prevPageArrow?.set_scale(1, 1);
            appDisplay._nextPageArrow?.set_scale(1, 1);
            appDisplay.remove_style_class_name?.('fluid-glass-vgrid-root');
            if (appDisplay._pageIndicators) {
                if (this._savedPageIndicatorsVisible !== null)
                    appDisplay._pageIndicators.visible = this._savedPageIndicatorsVisible;
                appDisplay._pageIndicators.opacity = 255;
            }
            this._scheduleRedisplay();
        }
    }

    _restore() {
        this._restoreGridOnly();
        this._restoreOverviewStyling();
    }

    cleanup() {
        if (this._reapplyIdleId) {
            GLib.Source.remove(this._reapplyIdleId);
            this._reapplyIdleId = 0;
        }
        if (this._redisplayIdleId) {
            GLib.Source.remove(this._redisplayIdleId);
            this._redisplayIdleId = 0;
        }
        for (const id of this._settingsIds) {
            try {
                this._settings.disconnect(id);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
        }
        this._settingsIds = [];
        this._restore();
    }
}
