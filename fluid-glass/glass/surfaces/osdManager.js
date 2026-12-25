import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import St from 'gi://St';
import GLib from 'gi://GLib';
import { BackdropGlass } from '../rendering/backdropGlass.js';
import { isActorValid, ensureGlassAllocated, setClipIfChanged, getTransformedRect, stackGlassBelow } from '../actors.js';
import { AdaptiveText, TextPainter, restingRect } from '../adaptiveText.js';
import { isFrameSyncFrozen, SAME_FRAME_WINDOW_US, startStageLoop, stopStageLoop, springIn } from '../animation.js';
import { SHADER_PADDING } from '../actors.js';
import { reportFrameLoopError } from '../../core/log.js';
import { applyMaterial, materialKeys } from '../material.js';

export class OsdManager {
    extensionPath;
    _settings;
    _logger;
    _settingsSignals;
    _frameSyncId;
    _frameSignalId = 0;
    _lastTickUs = 0;
    _isEffectActive;
    _osdYOffset;
    _osdStates;
    _glassExpand;
    _monitorsChangedId;

    constructor(extensionPath, settings, logger) {
        this.extensionPath = extensionPath;
        this._settings = settings;
        this._logger = logger;
        this._osdStates = [];
        this._settingsSignals = [];
        this._frameSyncId = 0;
        this._monitorsChangedId = 0;
        this._isEffectActive = false;
        this._glassExpand = 12;
        this._osdYOffset = 0;
    }

    setup() {
        if (!this._settings)
            return;
        this._bindSettings();
        if (this._settings.get_boolean('enable-osd-glass')) {
            this._applyEffect();
        }
    }

    _bindSettings() {
        const connectSetting = (key, callback) => {
            let id = this._settings.connect(`changed::${key}`, callback.bind(this));
            this._settingsSignals.push(id);
        };
        connectSetting('enable-osd-glass', () => {
            let enabled = this._settings.get_boolean('enable-osd-glass');
            if (enabled && !this._isEffectActive)
                this._applyEffect();
            else if (!enabled && this._isEffectActive)
                this._removeEffect();
        });
        for (const key of materialKeys(this._settings, 'osd')) {
            connectSetting(key, () => {
                for (const state of this._osdStates)
                    applyMaterial(state.glass, this._settings, 'osd');
            });
        }
        connectSetting('osd-glass-expand', () => {
            if (this._isEffectActive) {
                this._glassExpand = this._settings.get_int('osd-glass-expand');
                for (const state of this._osdStates)
                    state.glass?.queue_redraw();
            }
        });
        connectSetting('osd-y-offset', () => {
            this._osdYOffset = this._settings.get_int('osd-y-offset');
            for (let state of this._osdStates) {
                if (state.targetBox) {
                    state.targetBox.translation_y = -this._osdYOffset;
                }
            }
        });
    }

    _applyEffect() {
        if (this._isEffectActive)
            return;
        this._isEffectActive = true;
        this._glassExpand = this._settings.get_int('osd-glass-expand');
        this._osdYOffset = this._settings.get_int('osd-y-offset');
        let osdWindows = Main.osdWindowManager._osdWindows;
        if (!osdWindows)
            return;
        for (let osdWindow of osdWindows) {
            this._setupOsdEffect(osdWindow);
        }
        this._updateLoopState();
        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => {
            this._removeEffect();
            if (this._settings.get_boolean('enable-osd-glass')) {
                this._applyEffect();
            }
        });
    }

    _startFrameSync() {
        if (this._frameSignalId !== 0 || !this._isEffectActive)
            return;
        const frameTick = () => {
            if (!this._isEffectActive)
                return;
            if (isFrameSyncFrozen())
                return;
            const nowUs = GLib.get_monotonic_time();
            if (nowUs - this._lastTickUs < SAME_FRAME_WINDOW_US)
                return;
            this._lastTickUs = nowUs;
            for (let state of this._osdStates) {
                ensureGlassAllocated(state.glass);
                try {
                    this._syncGeometry(state);
                }
                catch (e) {
                    reportFrameLoopError('OSDManager', e);
                }
            }
        };
        startStageLoop(this._frameSignalSlot, this._frameSlot, frameTick);
    }

    _updateLoopState() {
        if (!this._isEffectActive)
            return;
        const anyActive = this._osdStates.some(s => s.osdWindow && (s.osdWindow.visible || s.osdWindow.mapped));
        if (anyActive) {
            this._startFrameSync();
        }
        else {
            this._stopFrameSync();
            for (const state of this._osdStates) {
                state._wasVisible = false;
                state.adaptive.stop();
                if (state.glass?.visible)
                    state.glass.hide();
            }
        }
    }

    _setupOsdEffect(osdWindow) {
        const targetBox = osdWindow._hbox ?? null;
        if (!targetBox) {
            this._logger.warn('OSD UI container not found.');
            return;
        }
        targetBox.add_style_class_name('fluid-glass-transparent');
        targetBox.translation_y = -this._osdYOffset;
        const glass = new BackdropGlass({
            extensionPath: this.extensionPath, settings: this._settings, logger: this._logger, owner: 'osd', outline: 'osd',
        });
        glass.set_size(1.0, 1.0);
        glass.set_pivot_point(0.0, 0.0);
        stackGlassBelow(glass, osdWindow);
        glass.setPadding(SHADER_PADDING);
        applyMaterial(glass, this._settings, 'osd');
        glass.hide();
        let state = {
            osdWindow,
            targetBox,
            glass,
            _lastBgW: undefined,
            _lastBgH: undefined,
            _lastBgX: undefined,
            _lastBgY: undefined,
            _lastScreenW: undefined,
            _lastScreenH: undefined,
            _stableBaseH: undefined,
            _wasVisible: false,
            adaptive: null,
            _destroyId: 0,
            _visibleId: 0,
            _mappedId: 0,
        };
        state.adaptive = new AdaptiveText({
            settings: this._settings,
            prefix: 'osd',
            glasses: () => [state.glass],
            rect: () => restingRect(targetBox),
            painters: [new TextPainter(() => [targetBox])],
        });
        this._osdStates.push(state);
        state._visibleId = osdWindow.connect('notify::visible', () => {
            state._stopSpring?.();
            state._stopSpring = osdWindow.visible ? springIn(targetBox, 0.5, 0.5) : null;
            this._updateLoopState();
        });
        state._mappedId = osdWindow.connect('notify::mapped', () => this._updateLoopState());
        state._destroyId = osdWindow.connect('destroy', () => {
            this._osdStates = this._osdStates.filter(s => s !== state);
            this._destroyGlass(state);
            this._updateLoopState();
        });
    }

    _syncGeometry(state) {
        const glass = state.glass;
        if (!glass || !state.targetBox)
            return;
        let [, h] = state.targetBox.get_size();
        const [absX, absY, w, scaledH] = getTransformedRect(state.targetBox);
        if (Number.isNaN(absX) || Number.isNaN(absY))
            return;
        const scale = h > 0 ? scaledH / h : 1;
        if (!this._syncVisibility(state))
            return;
        const visualH = this._osdVisualHeight(state, h) * scale;
        this._placeGlass(state, {
            bgW: w + (this._glassExpand * 2) + (SHADER_PADDING * 2),
            bgH: visualH + (this._glassExpand * 2) + (SHADER_PADDING * 2),
            bgXAbs: absX - this._glassExpand - SHADER_PADDING,
            bgYAbs: absY - this._glassExpand - SHADER_PADDING,
        }, this._monitorRect(state.osdWindow));
        glass.syncSources();
    }

    // Follow the popup's visibility and opacity; false while it is hidden.
    _syncVisibility(state) {
        const glass = state.glass;
        let osdWindowVisible = state.osdWindow.visible && state.osdWindow.mapped;
        let targetBoxVisible = state.targetBox.visible && state.targetBox.mapped;
        let currentOpacity = (osdWindowVisible && targetBoxVisible)
            ? Math.min(state.osdWindow.opacity, state.targetBox.opacity)
            : 0;
        let isVisible = currentOpacity > 0;
        if (isVisible && !state._wasVisible) {
            state._wasVisible = true;
            state.adaptive.start();
        }
        else if (!isVisible && state._wasVisible) {
            state._wasVisible = false;
            state.adaptive.stop();
        }
        glass.opacity = currentOpacity;
        if (!isVisible) {
            glass.hide();
            return false;
        }
        if (!glass.visible) {
            glass.show();
        }
        return true;
    }

    _monitorRect(actor) {
        let monitorIndex = Main.layoutManager.findIndexForActor(actor);
        if (monitorIndex < 0)
            monitorIndex = Main.layoutManager.primaryIndex;
        let monitor = Main.layoutManager.monitors[monitorIndex] || Main.layoutManager.primaryMonitor;
        let monitorX = monitor?.x ?? 0;
        let monitorY = monitor?.y ?? 0;
        let screenW = Math.max(1, monitor?.width ?? 1);
        let screenH = Math.max(1, monitor?.height ?? 1);
        return { monitorX, monitorY, screenW, screenH };
    }

    // The glass covers the monitor and draws behind the popup's box; it is
    // only touched when that box or the monitor changed.
    _placeGlass(state, { bgW, bgH, bgXAbs, bgYAbs }, { monitorX, monitorY, screenW, screenH }) {
        const glass = state.glass;
        let localBgX = bgXAbs - monitorX;
        let localBgY = bgYAbs - monitorY;
        if (state._lastBgW !== bgW || state._lastBgH !== bgH ||
            state._lastBgX !== bgXAbs || state._lastBgY !== bgYAbs ||
            state._lastScreenW !== screenW || state._lastScreenH !== screenH) {
            glass.remove_transition('size');
            glass.remove_transition('position');
            glass.set_position(monitorX, monitorY);
            glass.set_size(screenW, screenH);
            glass.remove_transition('size');
            glass.remove_transition('position');
            const CLIP_PADDING = 200;
            setClipIfChanged(glass, localBgX - CLIP_PADDING, localBgY - CLIP_PADDING, bgW + CLIP_PADDING * 2, bgH + CLIP_PADDING * 2);
            const SHADOW_MAX_RADIUS = CLIP_PADDING - 20;
            glass.setShadowMaxRadius(SHADOW_MAX_RADIUS);
            glass.setResolution(screenW, screenH);
            glass.setGlassGeometry(localBgX, localBgY, bgW, bgH);
            state._lastBgW = bgW;
            state._lastBgH = bgH;
            state._lastBgX = bgXAbs;
            state._lastBgY = bgYAbs;
            state._lastScreenW = screenW;
            state._lastScreenH = screenH;
        }
    }

    _osdVisualHeight(state, h) {
        let mB = state.targetBox.get_theme_node().get_margin(St.Side.BOTTOM);
        if (state._stableBaseH === undefined) {
            let [, naturalH] = state.targetBox.get_preferred_height(-1);
            state._stableBaseH = naturalH > 0 ? naturalH : h;
        }
        let isHeightBloated = Math.abs(h - (state._stableBaseH + mB)) <= 1;
        let visualH = isHeightBloated ? h - mB : h;
        if (!isHeightBloated)
            state._stableBaseH = h;
        return visualH;
    }

    _removeEffect() {
        if (!this._isEffectActive)
            return;
        this._isEffectActive = false;
        if (this._monitorsChangedId !== 0) {
            Main.layoutManager.disconnect(this._monitorsChangedId);
            this._monitorsChangedId = 0;
        }
        this._stopFrameSync();
        for (let state of this._osdStates) {
            this._cleanupOsdState(state);
        }
        this._osdStates = [];
    }

    _cleanupOsdState(state) {
        this._restoreOsdTarget(state);
        this._destroyGlass(state);
    }

    _destroyGlass(state) {
        state._stopSpring?.();
        state._stopSpring = null;
        state.adaptive?.destroy();
        state.adaptive = null;
        const glass = state.glass;
        if (!glass)
            return;
        state.glass = null;
        glass.cleanup();
        if (isActorValid(glass))
            glass.destroy();
    }

    _restoreOsdTarget(state) {
        if (state.osdWindow) {
            if (state._visibleId) {
                state.osdWindow.disconnect(state._visibleId);
                state._visibleId = 0;
            }
            if (state._mappedId) {
                state.osdWindow.disconnect(state._mappedId);
                state._mappedId = 0;
            }
            if (state._destroyId) {
                state.osdWindow.disconnect(state._destroyId);
                state._destroyId = 0;
            }
        }
        if (state.targetBox) {
            state.targetBox.remove_style_class_name('fluid-glass-transparent');
            state.targetBox.translation_y = 0;
        }
    }

    cleanup() {
        this._stopFrameSync();
        for (let sigId of this._settingsSignals)
            this._settings.disconnect(sigId);
        this._settingsSignals = [];
        this._removeEffect();
    }

    get _frameSlot() {
        return { get: () => this._frameSyncId, set: (id) => { this._frameSyncId = id; } };
    }

    get _frameSignalSlot() {
        return { get: () => this._frameSignalId, set: (id) => { this._frameSignalId = id; } };
    }

    _stopFrameSync() {
        stopStageLoop(this._frameSignalSlot, this._frameSlot);
    }
}
