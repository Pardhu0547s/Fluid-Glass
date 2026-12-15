import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import { BackdropGlass } from './rendering/backdropGlass.js';
import { setDarkGlassSource } from './rendering/glassRenderer.js';
import { hexToColorArray, startSyncLoop, stopStageLoop } from './animation.js';
import {
    ensureGlassAllocated,
    getAllocatedSize,
    isActorValid,
    placeScreenGlass,
    GLASS_SHADOW_MAX_RADIUS,
} from './actors.js';
export { SHADER_PADDING } from './actors.js';
import { SHADER_PADDING } from './actors.js';
import { reportError } from '../core/log.js';


let _defaultExtensionPath = null;
let _defaultSettings = null;
let _defaultLogger = null;

export function initGlassResources(extensionPath, settings, logger) {
    _defaultExtensionPath = extensionPath;
    _defaultSettings = settings;
    _defaultLogger = logger;
    setDarkGlassSource(settings);
}

export function getDefaultExtensionPath() {
    if (_defaultExtensionPath)
        return _defaultExtensionPath;
    const ext = Main.extensionManager?.lookup('fluid-glass@pardhu0547s.github.io') ||
                Main.extensionManager?.lookup('fluid-glass@fedora');
    if (ext?.path)
        return ext.path;
    return GLib.build_filenamev([GLib.get_user_data_dir(), 'gnome-shell', 'extensions', 'fluid-glass@pardhu0547s.github.io']);
}

export function getDefaultSettings() {
    if (_defaultSettings)
        return _defaultSettings;
    try {
        _defaultSettings = new Gio.Settings({
            schema_id: 'org.gnome.shell.extensions.fluid-glass.glass',
        });
    } catch (_e) {
        _defaultSettings = null;
    }
    return _defaultSettings;
}

export class GlassHandle {
    constructor(glass, targetActor, options, syncFn) {
        this.glass = glass;
        this.targetActor = targetActor;
        this.options = { ...options };
        this._syncFn = syncFn;
        this._frameSyncId = 0;
        this._frameSignalId = 0;
        this._signals = [];
        this._destroyed = false;
        this._active = false;
    }

    get _frameSlot() {
        return { get: () => this._frameSyncId, set: id => { this._frameSyncId = id; } };
    }

    get _frameSignalSlot() {
        return { get: () => this._frameSignalId, set: id => { this._frameSignalId = id; } };
    }

    start() {
        if (this._active || this._destroyed)
            return;
        this._active = true;

        const updateVisibility = () => {
            if (!this.targetActor?.mapped) {
                this.stopLoop();
                if (this.glass)
                    this.glass.hide();
            } else {
                if (this.glass)
                    this.glass.show();
                this.startLoop();
            }
        };

        if (this.targetActor) {
            this._signals.push(
                [this.targetActor, this.targetActor.connect('notify::mapped', updateVisibility)],
                [this.targetActor, this.targetActor.connect('destroy', () => this.destroy())]
            );
        }

        if (this.options.menu) {
            this._signals.push(
                [this.options.menu, this.options.menu.connect('open-state-changed', (_m, isOpen) => {
                    if (isOpen) {
                        if (this.glass)
                            this.glass.show();
                        this.startLoop();
                    } else {
                        this.stopLoop();
                        if (this.glass)
                            this.glass.hide();
                    }
                })]
            );
        }

        updateVisibility();
    }

    startLoop() {
        if (this._frameSignalId !== 0 || !this.glass || this._destroyed)
            return;

        startSyncLoop(this._frameSignalSlot, this._frameSlot, {
            alive: () => !this._destroyed && !!this.glass && (!this.targetActor || this.targetActor.mapped),
            honourFreeze: true,
            errorTag: 'GlassHandle',
            step: () => {
                if (!this.glass || this._destroyed)
                    return;
                ensureGlassAllocated(this.glass);
                this._syncFn(this);
            },
        });
    }

    stopLoop() {
        stopStageLoop(this._frameSignalSlot, this._frameSlot);
    }

    update(newOptions = {}) {
        if (this._destroyed || !this.glass)
            return;
        this.options = { ...this.options, ...newOptions };
        applyGlassParameters(this.glass, this.options);
        if (this._syncFn)
            this._syncFn(this);
        this.glass.queue_redraw();
    }

    hide() {
        this.stopLoop();
        this.glass?.hide();
    }

    show() {
        this.glass?.show();
        this.startLoop();
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        this._active = false;

        this.stopLoop();

        for (const [source, id] of this._signals) {
            if (source && id) {
                try {
                    source.disconnect(id);
                } catch (_e) {
                    // Expected: the object may already be gone.
                }
            }
        }
        this._signals = [];

        if (this.glass) {
            try {
                if (isActorValid(this.glass)) {
                    this.glass.cleanup();
                    const parent = this.glass.get_parent();
                    if (parent)
                        parent.remove_child(this.glass);
                    this.glass.destroy();
                }
            } catch (e) {
                reportError('glass/glassEffect.js:176', e);
            }
            this.glass = null;
        }
    }
}

function applyGlassParameters(glass, options) {
    const cornerRadius = options.cornerRadius ?? 22.0;
    const blurRadius = options.blurRadius ?? 0;
    const tintColor = options.tintColor ?? '#ffffff';
    const tintStrength = options.tintStrength ?? 0.12;
    const brightness = options.brightness ?? 1.0;
    const contrast = options.contrast ?? 1.0;
    const saturation = options.saturation ?? 1.0;
    const padding = options.padding ?? SHADER_PADDING;

    glass.setPadding(padding);
    glass.setCornerRadius(cornerRadius);
    glass.setBlurRadius(blurRadius);
    glass.setTintColor(...hexToColorArray(tintColor));
    glass.setTintStrength(tintStrength);
    glass.setBrightness(brightness);
    glass.setContrast(contrast);
    glass.setSaturation(saturation);

    if (options.outlineWidth > 0) {
        const [or, og, ob] = hexToColorArray(options.outlineColor ?? '#ffffff');
        glass.setOutline?.(options.outlineWidth, or, og, ob);
    }
    if (options.tooltipPointerSide !== undefined) {
        glass.setTooltipPointer?.(
            options.tooltipPointerSide,
            options.tooltipPointerSize ?? 8.0,
            options.tooltipPointerOffset ?? 0.0
        );
    }
}

function getEffectiveOpacity(actor, stopParent = null) {
    let opacity = actor?.opacity ?? 255;
    for (let cur = actor?.get_parent?.(); cur && cur !== stopParent; cur = cur.get_parent?.()) {
        if (cur.opacity < 255)
            opacity = Math.round((opacity * cur.opacity) / 255);
        if (opacity <= 0)
            return 0;
    }
    return opacity;
}

function parentGlassActor(glass, targetActor) {
    let container = Main.layoutManager.uiGroup;
    if (Main.layoutManager.modalDialogGroup?.contains?.(targetActor)) {
        container = Main.layoutManager.modalDialogGroup;
    } else if (Main.screenShield?._dialog?._backgroundGroup &&
               Main.screenShield._dialog.contains?.(targetActor)) {
        container = Main.screenShield._dialog;
    } else if (Main.screenShield?._lockDialogGroup?.contains?.(targetActor)) {
        container = Main.screenShield._lockDialogGroup;
    } else if (Main.layoutManager.screenShieldGroup?.contains?.(targetActor)) {
        container = Main.layoutManager.screenShieldGroup;
    } else if (Main.screenshotUI?.contains?.(targetActor)) {
        // The screenshot tool paints its frozen screenshot first; the glass
        // goes inside it (it covers the whole stage) so it refracts that.
        container = Main.screenshotUI;
    } else if (Main.layoutManager.overviewGroup?.contains?.(targetActor)) {
        container = Main.layoutManager.overviewGroup;
    }

    if (targetActor === container) {
        if (container === Main.screenShield?._dialog && container._backgroundGroup) {
            container.insert_child_above(glass, container._backgroundGroup);
        } else {
            container.insert_child_at_index(glass, 0);
        }
        return;
    }

    let root = targetActor;
    while (root.get_parent() && root.get_parent() !== container) {
        root = root.get_parent();
    }

    if (root.get_parent() === container) {
        container.insert_child_below(glass, root);
    } else {
        container.add_child(glass);
    }
}

// ---- Per-frame helpers shared by attachGlass and attachMultiRegionGlass.

// The monitor `actor` is on (re-found when `refresh` is set or the cached
// one is gone), with its position and size (at least 1x1).
function monitorFor(actor, cached, refresh) {
    let monitor = cached;
    if (!monitor || refresh || !Main.layoutManager.monitors.includes(monitor))
        monitor = Main.layoutManager.findMonitorForActor(actor) ?? Main.layoutManager.primaryMonitor;
    return {
        monitor,
        x: monitor?.x ?? 0,
        y: monitor?.y ?? 0,
        w: Math.max(1, monitor?.width ?? 1),
        h: Math.max(1, monitor?.height ?? 1),
    };
}

// The product of the scales from `actor` up to `stop` (not included) or the
// stage; `reached` says whether `stop` was met on the way.
function scaleUpTo(actor, stop = null) {
    let x = 1.0, y = 1.0;
    for (let a = actor; a && a !== global.stage; a = a.get_parent?.()) {
        if (a === stop)
            return { x, y, reached: true };
        const [ax, ay] = a.get_scale?.() ?? [1.0, 1.0];
        if (Number.isFinite(ax) && ax > 0)
            x *= ax;
        if (Number.isFinite(ay) && ay > 0)
            y *= ay;
    }
    return { x, y, reached: false };
}

// What the glass was last placed at, so it is only moved when this changes.
function freshPlacement() {
    return { rect: null, screen: null, monitor: null, opacity: -1 };
}

function sameValues(values, last) {
    return last !== null && values.every((v, i) => v === last[i]);
}

function hideGlass(handle, reset) {
    if (handle.glass?.visible) {
        handle.glass.hide();
        reset();
    }
}

function placeGlass(glass, screen, x, y, w, h) {
    placeScreenGlass(glass, screen.x, screen.y, screen.w, screen.h, { x, y, w, h });
    glass.setShadowMaxRadius(GLASS_SHADOW_MAX_RADIUS);
    glass.setResolution(screen.w, screen.h);
    glass.setGlassGeometry(x, y, w, h);
}

function showGlass(handle, opacity, placed, moved) {
    handle.glass.syncSources(moved);
    if (opacity !== placed.opacity) {
        handle.glass.opacity = opacity;
        placed.opacity = opacity;
    }
    if (!handle.glass.visible)
        handle.glass.show();
    handle.options.onSync?.(handle, moved);
}

export function attachGlass(targetActor, options = {}) {
    const extensionPath = options.extensionPath ?? getDefaultExtensionPath();
    const settings = options.settings ?? getDefaultSettings();
    const logger = options.logger ?? _defaultLogger;

    const glass = new BackdropGlass({
        extensionPath,
        settings,
        logger,
        owner: options.owner ?? 'glassEffect',
        outline: options.outline ?? 'panel-menu',
    });

    glass.set_size(1, 1);
    glass.set_pivot_point(0, 0);
    applyGlassParameters(glass, options);
    parentGlassActor(glass, targetActor);
    glass.hide();

    let placed = freshPlacement();
    const resetCache = () => {
        placed = freshPlacement();
    };

    const syncFn = handle => {
        const actor = handle.targetActor;
        if (!actor || !actor.mapped) {
            hideGlass(handle, resetCache);
            return;
        }

        const effOpacity = getEffectiveOpacity(actor, handle.glass?.get_parent?.() ?? null);
        if (effOpacity <= 0) {
            hideGlass(handle, resetCache);
            return;
        }

        const [x, y] = actor.get_transformed_position();
        const [w, h] = actor.get_transformed_size();
        if (Number.isNaN(x) || Number.isNaN(y) || !(w >= 1) || !(h >= 1))
            return;

        const pad = handle.options.padding ?? SHADER_PADDING;
        const expand = handle.options.expand ?? 0;
        const rect = [x, y, w, h, pad, expand];
        const rectChanged = !sameValues(rect, placed.rect);
        const screen = monitorFor(actor, placed.monitor, rectChanged);
        placed.monitor = screen.monitor;
        const screenValues = [screen.x, screen.y, screen.w, screen.h];
        const moved = rectChanged || !sameValues(screenValues, placed.screen);

        if (moved) {
            const bgW = w + expand * 2 + pad * 2;
            const bgH = h + expand * 2 + pad * 2;
            const bgX = x - expand - pad;
            const bgY = y - expand - pad;
            placeGlass(handle.glass, screen, bgX - screen.x, bgY - screen.y, bgW, bgH);
            placed.rect = rect;
            placed.screen = screenValues;
        }
        showGlass(handle, effOpacity, placed, moved);
    };

    const handle = new GlassHandle(glass, targetActor, options, syncFn);
    handle.start();
    return handle;
}

// Control Center sliders can be laid out narrower than their row for a
// frame; use the row's width then, or the last good width.
function sliderWidth(item, parent, width, height, scaleX, lastGoodSizes) {
    let iw = width;
    const [puw] = parent ? getAllocatedSize(parent) : [0];
    const pw = puw * scaleX;
    if (iw < 40 && pw >= 40)
        iw = pw;
    else if (pw >= 40 && iw > pw)
        iw = pw;
    const prev = lastGoodSizes.get(item);
    if (iw < 40 && prev && prev.w >= 40)
        iw = prev.w;
    else if (iw >= 40)
        lastGoodSizes.set(item, { w: iw, h: height });
    return iw;
}

function cornerRadiusFor(options, item, uw, uh, isSlider) {
    const customR = options.getCornerRadius?.(item, uw, uh);
    if (Number.isFinite(customR) && customR > 0)
        return customR;
    const halfMinUnscaled = Math.min(uw, uh) * 0.5;
    if (item.has_style_class_name?.('fluid-glass-cc-media') || halfMinUnscaled > 45.0)
        return Math.min(options.cornerRadius ?? 26.0, 26.0);
    if (isSlider || (uw * 0.5) > 105.0)
        return Math.min(halfMinUnscaled, 22.0);
    return halfMinUnscaled;
}

// One item's glass region in monitor coordinates, or null when it has no
// visible size. `frame` holds what is shared by all items of this frame.
function itemRegion(item, frame) {
    const { options, container, baseScale, screen, pad, lastGoodSizes } = frame;
    const [ix, iy] = item.get_transformed_position();
    const [uw, uh] = getAllocatedSize(item);
    const up = scaleUpTo(item, container);
    const scaleX = up.reached ? up.x * baseScale.x : up.x;
    const scaleY = up.reached ? up.y * baseScale.y : up.y;
    let iw = uw * scaleX;
    const ih = uh * scaleY;
    const parent = item.get_parent?.();
    const isSlider = item.has_style_class_name?.('fluid-glass-cc-slider') ||
        parent?.has_style_class_name?.('fluid-glass-cc-sliders');
    if (isSlider)
        iw = sliderWidth(item, parent, iw, ih, scaleX, lastGoodSizes);
    if (Number.isNaN(ix) || Number.isNaN(iy) || !(iw >= 1) || !(ih >= 1))
        return null;

    const isActiveCompact = Boolean(
        item.has_style_class_name?.('fluid-glass-cc-tile-compact') && item.checked
    );
    const baseR = cornerRadiusFor(options, item, uw, uh, isSlider);
    return {
        x: (ix - screen.x) - pad,
        y: (iy - screen.y) - pad,
        w: iw + (pad * 2),
        h: ih + (pad * 2),
        tintR: 1.0,
        tintG: 1.0,
        tintB: 1.0,
        baseStrength: isActiveCompact ? 0.92 : 0.0,
        cornerRadius: baseR * Math.min(scaleX, scaleY),
    };
}

function anyMapped(items) {
    for (let i = 0; i < items.length; i++) {
        if (items[i]?.mapped)
            return true;
    }
    return false;
}

export function attachMultiRegionGlass(containerActor, getItems, options = {}) {
    const extensionPath = options.extensionPath ?? getDefaultExtensionPath();
    const settings = options.settings ?? getDefaultSettings();
    const logger = options.logger ?? _defaultLogger;

    const glass = new BackdropGlass({
        extensionPath,
        settings,
        logger,
        owner: options.owner ?? 'multiRegionGlass',
        outline: options.outline ?? 'panel-menu',
    });

    glass.set_size(1, 1);
    glass.set_pivot_point(0, 0);
    applyGlassParameters(glass, options);
    glass.setMultiRegionMode(true);
    parentGlassActor(glass, containerActor);
    glass.hide();

    const getActors = typeof getItems === 'function' ? getItems : () => (getItems ?? []);

    let placed = freshPlacement();
    const resetCache = () => {
        placed = freshPlacement();
    };

    const syncFn = handle => {
        if (!containerActor || !containerActor.mapped) {
            hideGlass(handle, resetCache);
            return;
        }

        const rawItems = getActors();
        if (!anyMapped(rawItems)) {
            hideGlass(handle, resetCache);
            return;
        }

        const screen = monitorFor(containerActor, placed.monitor, false);
        placed.monitor = screen.monitor;
        const frame = {
            options: handle.options,
            container: containerActor,
            baseScale: scaleUpTo(containerActor),
            screen,
            pad: handle.options.padding ?? SHADER_PADDING,
            lastGoodSizes: handle._lastGoodSizes ?? (handle._lastGoodSizes = new WeakMap()),
        };
        const stopParent = handle.glass?.get_parent?.() ?? null;

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        const regions = [];
        let maxOpacity = 0;

        for (let idx = 0; idx < rawItems.length; idx++) {
            const item = rawItems[idx];
            if (!item || !item.mapped)
                continue;
            const effOpacity = getEffectiveOpacity(item, stopParent);
            if (effOpacity <= 0)
                continue;
            if (effOpacity > maxOpacity)
                maxOpacity = effOpacity;

            const region = itemRegion(item, frame);
            if (!region)
                continue;
            regions.push(region);
            if (region.x < minX) minX = region.x;
            if (region.y < minY) minY = region.y;
            if (region.x + region.w > maxX) maxX = region.x + region.w;
            if (region.y + region.h > maxY) maxY = region.y + region.h;
        }

        if (regions.length === 0 || maxOpacity <= 0 || !Number.isFinite(minX)) {
            hideGlass(handle, resetCache);
            return;
        }

        const union = [minX, minY, maxX - minX, maxY - minY];
        handle.glass.setGlassRegions(regions);
        const screenValues = [screen.x, screen.y, screen.w, screen.h];
        const moved = !sameValues(union, placed.rect) || !sameValues(screenValues, placed.screen);
        if (moved) {
            placeGlass(handle.glass, screen, ...union);
            placed.rect = union;
            placed.screen = screenValues;
        }
        showGlass(handle, maxOpacity, placed, moved);
    };

    const handle = new GlassHandle(glass, containerActor, options, syncFn);
    handle.start();
    return handle;
}
