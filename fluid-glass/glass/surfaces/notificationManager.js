import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import { BackdropGlass } from '../rendering/backdropGlass.js';
import { isActorValid, ensureGlassAllocated, getTransformedRect, resolveMonitorGeometry, setClipIfChanged, stackGlassBelow } from '../actors.js';
import { addFrameTicker, removeFrameTicker, addBeforeRedraw, removeBeforeRedraw, startSyncLoop, stopStageLoop, springIn } from '../animation.js';
import { AdaptiveText, TextPainter } from '../adaptiveText.js';
import { BANNER_TRANSPARENT_CLASS } from '../shellVersion.js';
import { SHADER_PADDING } from '../actors.js';
import { applyMaterial, materialKeys } from '../material.js';

export class NotificationManager {
    extensionPath;
    _settings;
    _logger;
    tray;
    currentBanner = null;
    glass = null;
    _signals;
    _settingsSignals;
    _frameSyncId;

    get _frameSlot() {
        return { get: () => this._frameSyncId, set: (id) => { this._frameSyncId = id; } };
    }

    _frameSignalId = 0;

    get _frameSignalSlot() {
        return { get: () => this._frameSignalId, set: (id) => { this._frameSignalId = id; } };
    }

    _tintTickId = 0;
    _isEffectActive;
    _bannerLaterId = 0;
    _pendingBanner = null;
    _originalBannerOffset = 0;
    _lastBgW;
    _lastBgH;
    _lastBgX;
    _lastBgY;
    _lastScreenW;
    _lastScreenH;
    _liveMonitorOrigin = null;
    _adaptive = null;
    _glassExpand;
    _baseTint;
    _currentTint;
    _notificationYOffset;

    constructor(extensionPath, settings, logger) {
        this.extensionPath = extensionPath;
        this._settings = settings;
        this._logger = logger;
        this.tray = Main.messageTray;
        this._signals = [];
        this._settingsSignals = [];
        this._frameSyncId = 0;
        this._isEffectActive = false;
        this._glassExpand = 12;
        this._baseTint = 0.08;
        this._currentTint = 0.08;
        this._notificationYOffset = 10;
    }

    setup() {
        if (!this._settings)
            return;
        this._bindSettings();
        if (this._settings.get_boolean('enable-notification-glass')) {
            this._applyEffect();
        }
    }

    _bindSettings() {
        const connectSetting = (key, callback) => {
            let id = this._settings.connect(`changed::${key}`, callback.bind(this));
            this._settingsSignals.push(id);
        };
        connectSetting('enable-notification-glass', () => {
            let enabled = this._settings.get_boolean('enable-notification-glass');
            if (enabled && !this._isEffectActive)
                this._applyEffect();
            else if (!enabled && this._isEffectActive)
                this._removeEffect();
        });
        for (const key of materialKeys(this._settings, 'notification'))
            connectSetting(key, () => this._applyMaterial());
        connectSetting('notification-glass-expand', () => {
            if (this._isEffectActive) {
                this._glassExpand = this._settings.get_int('notification-glass-expand');
                this.glass?.queue_redraw();
            }
        });
        connectSetting('notification-y-offset', () => {
            this._notificationYOffset = this._settings.get_int('notification-y-offset');
        });
    }

    _applyMaterial() {
        if (!this.glass)
            return;
        applyMaterial(this.glass, this._settings, 'notification');
        this._baseTint = this._currentTint = this._settings.get_double('notification-tint-strength');
    }

    _applyEffect() {
        if (this._isEffectActive)
            return;
        let bannerBin = this.tray._bannerBin;
        if (!bannerBin) {
            this._logger.error('_bannerBin is not found. GNOME internal structure might have changed.');
            return;
        }
        this._isEffectActive = true;
        this._glassExpand = this._settings.get_int('notification-glass-expand');
        this._notificationYOffset = this._settings.get_int('notification-y-offset');
        this._signals.push(bannerBin.connect('child-added', (container, actor) => {
            if (actor.get_name() === 'fluid-glass-bg-actor')
                return;
            removeBeforeRedraw(this._bannerLaterId);
            this._pendingBanner = actor;
            this._bannerLaterId = addBeforeRedraw(() => {
                this._bannerLaterId = 0;
                this._pendingBanner = null;
                if (!this._isEffectActive || actor.get_parent() !== bannerBin)
                    return GLib.SOURCE_REMOVE;
                if (actor !== this.currentBanner) {
                    this._cleanupCurrentBanner();
                    this.currentBanner = actor;
                    this._setupBannerEffect(actor);
                }
                return GLib.SOURCE_REMOVE;
            });
        }));
        this._signals.push(bannerBin.connect('child-removed', (container, actor) => {
            if (actor.get_name() === 'fluid-glass-bg-actor')
                return;
            if (actor === this._pendingBanner) {
                removeBeforeRedraw(this._bannerLaterId);
                this._bannerLaterId = 0;
                this._pendingBanner = null;
            }
            if (actor === this.currentBanner)
                this._cleanupCurrentBanner();
        }));
        if (this.tray._banner) {
            this.currentBanner = this.tray._banner;
            this._setupBannerEffect(this.tray._banner);
        }
    }

    _setupBannerEffect(targetActor) {
        targetActor.add_style_class_name(BANNER_TRANSPARENT_CLASS);
        // Same opening spring as the Control Center, growing from the corner
        // by the clock; GNOME's own slide/fade still runs alongside it.
        // Grow from the top edge, at the side the banner is aligned to.
        const align = this.tray.bannerAlignment;
        const pivotX = align === Clutter.ActorAlign.START ? 0.0 : align === Clutter.ActorAlign.END ? 1.0 : 0.5;
        this._stopBannerSpring = springIn(targetActor, pivotX, 0.0);
        if (this.tray._bannerBin) {
            this._originalBannerOffset = this.tray._bannerBin.translation_y;
            this.tray._bannerBin.translation_y = this._originalBannerOffset + this._notificationYOffset;
        }
        const glass = new BackdropGlass({
            extensionPath: this.extensionPath, settings: this._settings, logger: this._logger, owner: 'notification',
            outline: 'notification',
        });
        this.glass = glass;
        glass.set_size(1.0, 1.0);
        glass.hide();
        glass.set_pivot_point(0.0, 0.0);
        stackGlassBelow(glass, this.tray._bannerBin ?? targetActor);
        glass.setPadding(SHADER_PADDING);
        this._applyMaterial();
        glass.setLiveGeometryHook(() => this._syncGlassGeometryLive());
        stopStageLoop(this._frameSignalSlot, this._frameSlot);
        startSyncLoop(this._frameSignalSlot, this._frameSlot, {
            alive: () => !!this.glass && !!this.currentBanner,
            honourFreeze: true,
            errorTag: 'NotificationManager',
            step: () => this._syncFrame(),
        });
        this._syncFrame();
        this._adaptive = new AdaptiveText({
            settings: this._settings,
            prefix: 'notification',
            glasses: () => [this.glass],
            rect: () => this._restRect(),
            painters: [new TextPainter(() => [targetActor])],
        });
        this._adaptive.start();
    }

    _syncFrame() {
        ensureGlassAllocated(this.glass);
        this._syncGeometry();
        this._syncHoverTint();
    }

    _hoverTint() {
        return this.currentBanner?.hover ? this._baseTint + 0.1 : this._baseTint;
    }

    _syncHoverTint() {
        if (this._tintTickId || Math.abs(this._currentTint - this._hoverTint()) <= 0.001)
            return;
        this._tintTickId = addFrameTicker(() => {
            if (!this.currentBanner || !this.glass) {
                this._tintTickId = 0;
                return false;
            }
            const target = this._hoverTint();
            this._currentTint += (target - this._currentTint) * 0.1;
            this.glass.setTintStrength(this._currentTint);
            if (Math.abs(this._currentTint - target) > 0.001)
                return true;
            this._tintTickId = 0;
            return false;
        });
    }

    _stopHoverTint() {
        if (!this._tintTickId)
            return;
        removeFrameTicker(this._tintTickId);
        this._tintTickId = 0;
    }

    _syncGeometry() {
        if (!this.glass || !this.currentBanner)
            return;
        const bannerBin = this.tray._bannerBin;
        const offset = Math.fround(this._originalBannerOffset + this._notificationYOffset);
        if (bannerBin.translation_y !== offset)
            bannerBin.translation_y = offset;
        const [absX, absY, w, h] = getTransformedRect(this.currentBanner);
        const opacity = this.currentBanner.get_paint_opacity();
        if (!this.currentBanner.mapped || !this.tray.visible || opacity === 0 ||
            ![absX, absY, w, h].every(Number.isFinite) || w <= 0 || h <= 0) {
            this.glass.hide();
            return;
        }
        this.glass.opacity = opacity;
        this.glass.show();
        let bgW = w + this._glassExpand * 2 + SHADER_PADDING * 2;
        const bgH = h + this._glassExpand * 2 + SHADER_PADDING * 2;
        const bgXAbs = absX - this._glassExpand - SHADER_PADDING;
        const bgYAbs = absY - this._glassExpand - SHADER_PADDING;
        const monitor = resolveMonitorGeometry([this.currentBanner, this.tray]);
        let monitorX = monitor?.x ?? 0;
        let monitorY = monitor?.y ?? 0;
        let screenW = Math.max(1, monitor?.width ?? 1);
        let screenH = Math.max(1, monitor?.height ?? 1);
        let localBgY = bgYAbs - monitorY;
        const [localBgX, clampedW] = this._fitOnScreen(bgXAbs - monitorX, bgW, screenW);
        bgW = clampedW;
        this._liveMonitorOrigin = [monitorX, monitorY];
        if (this._lastBgW !== bgW || this._lastBgH !== bgH ||
            this._lastBgX !== bgXAbs || this._lastBgY !== bgYAbs ||
            this._lastScreenW !== screenW || this._lastScreenH !== screenH) {
            this.glass.remove_transition('size');
            this.glass.remove_transition('position');
            this.glass.set_position(monitorX, monitorY);
            this.glass.set_size(screenW, screenH);
            this.glass.remove_transition('size');
            this.glass.remove_transition('position');
            const CLIP_PADDING = 200;
            setClipIfChanged(this.glass, localBgX - CLIP_PADDING, localBgY - CLIP_PADDING, bgW + CLIP_PADDING * 2, bgH + CLIP_PADDING * 2);
            const SHADOW_MAX_RADIUS = CLIP_PADDING - 20;
            this.glass.setShadowMaxRadius(SHADOW_MAX_RADIUS);
            this.glass.setResolution(screenW, screenH);
            this.glass.setGlassGeometry(localBgX, localBgY, bgW, bgH);
            this._lastBgW = bgW;
            this._lastBgH = bgH;
            this._lastBgX = bgXAbs;
            this._lastBgY = bgYAbs;
            this._lastScreenW = screenW;
            this._lastScreenH = screenH;
        }
        this.glass.syncSources();
    }

    _syncGlassGeometryLive() {
        const banner = this.currentBanner;
        const origin = this._liveMonitorOrigin;
        if (!banner || !this.glass || !origin)
            return;
        if (!banner.mapped)
            return;
        const [absX, absY, w, h] = getTransformedRect(banner);
        if (![absX, absY, w, h].every(Number.isFinite) || w <= 0 || h <= 0)
            return;
        const bgH = h + this._glassExpand * 2 + SHADER_PADDING * 2;
        const [x, bgW] = this._fitOnScreen(absX - this._glassExpand - SHADER_PADDING - origin[0],
            w + this._glassExpand * 2 + SHADER_PADDING * 2, this._lastScreenW ?? Infinity);
        this.glass.setGlassGeometry(x, absY - this._glassExpand - SHADER_PADDING - origin[1], bgW, bgH);
    }

    _fitOnScreen(x, width, screenW) {
        const EDGE_GAP = 8;
        const left = Math.max(x + SHADER_PADDING, EDGE_GAP);
        const right = Math.min(x + width - SHADER_PADDING, screenW - EDGE_GAP);
        if (!(right > left))
            return [x, width];
        return [left - SHADER_PADDING, right - left + SHADER_PADDING * 2];
    }

    _cleanupCurrentBanner() {
        this._stopBannerSpring?.();
        this._stopBannerSpring = null;
        this._adaptive?.destroy();
        this._adaptive = null;
        if (this.currentBanner && this.tray._bannerBin) {
            this.tray._bannerBin.translation_y = this._originalBannerOffset;
        }
        if (this.currentBanner) {
            this.currentBanner.remove_style_class_name(BANNER_TRANSPARENT_CLASS);
            this.currentBanner = null;
        }
        stopStageLoop(this._frameSignalSlot, this._frameSlot);
        this._stopHoverTint();
        const glass = this.glass;
        this.glass = null;
        if (glass) {
            glass.cleanup();
            if (isActorValid(glass))
                glass.destroy();
        }
        this._lastBgW = undefined;
        this._lastBgH = undefined;
        this._lastBgX = undefined;
        this._lastBgY = undefined;
        this._lastScreenW = undefined;
        this._lastScreenH = undefined;
    }

    _removeEffect() {
        if (!this._isEffectActive)
            return;
        this._isEffectActive = false;
        removeBeforeRedraw(this._bannerLaterId);
        this._bannerLaterId = 0;
        this._pendingBanner = null;
        let bannerBin = this.tray._bannerBin;
        for (let sigId of this._signals)
            bannerBin.disconnect(sigId);
        this._signals = [];
        this._cleanupCurrentBanner();
    }

    cleanup() {
        this._liveMonitorOrigin = null;
        stopStageLoop(this._frameSignalSlot, this._frameSlot);
        this._stopHoverTint();
        for (let sigId of this._settingsSignals)
            this._settings.disconnect(sigId);
        this._settingsSignals = [];
        this._removeEffect();
    }

    _restRect() {
        const banner = this.currentBanner;
        const bin = this.tray._bannerBin;
        const parent = bin.get_parent();
        if (!banner || !parent || !banner.has_allocation())
            return null;
        const [px, py] = parent.get_transformed_position();
        const box = banner.get_allocation_box();
        const y = Number(bin.get_transition('y')?.get_interval().peek_final_value() ?? bin.y);
        const rect = { x: px + bin.x + bin.translation_x + box.x1, y: py + y + bin.translation_y + box.y1,
            width: box.get_width(), height: box.get_height() };
        return [rect.x, rect.y].every(Number.isFinite) && rect.width > 0 && rect.height > 0 ? rect : null;
    }
}
