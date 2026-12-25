// Shared by the glass behind top-bar menus (menuManager.js) and behind Quick
// Settings (quickSettingsManager.js): settings keys, where the glass sits on
// screen and the opening animation.
import GLib from 'gi://GLib';
import St from 'gi://St';

import { applyGlassScale, ensureGlassAllocated, getAllocatedSize, isActorValid, placeScreenGlass, resolveMonitorGeometry, GLASS_SHADOW_MAX_RADIUS, SHADER_PADDING } from '../actors.js';
import { addFrameTicker, applyMenuFrame, motionAllowed, normalizeAnimationIntervalMs, removeFrameTicker, showMenuAtRest, startSyncLoop, stepMenuSpring, stopStageLoop } from '../animation.js';
import { MENU_NO_ANIMATION } from '../shellVersion.js';
export { SHADER_PADDING };

// How many frames to wait for a menu to appear before showing it at rest.
export const INTRO_WAIT_FRAMES = 30;
// GNOME's own menu animation properties, which the glass animation replaces.
export const BOXPOINTER_EASED = ['opacity', 'translation-x', 'translation-y', 'scale-x', 'scale-y'];

export class MenuGlass {
    _frameSyncId = 0;
    _frameSignalId = 0;

    // Slots the stage frame loop (animation.js startSyncLoop) keeps its ids in.
    get _frameSlot() {
        return {get: () => this._frameSyncId, set: id => { this._frameSyncId = id; }};
    }

    get _frameSignalSlot() {
        return {get: () => this._frameSignalId, set: id => { this._frameSignalId = id; }};
    }

    _key(suffix) {
        return `${this._keyPrefix}-${suffix}`;
    }

    _animationKey() {
        return `enable-${this._keyPrefix}-animation`;
    }

    _getMenuMonitorGeometry() {
        return resolveMonitorGeometry([this.menu?.sourceActor, this.targetActor]);
    }

    _applyGlassScale(scaleX, scaleY) {
        applyGlassScale(this.glass, this._cornerRadius, scaleX, scaleY);
    }

    _updateResolution() {
        if (!this.glass)
            return;
        let [width, height] = this.glass.get_size();
        if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
            this.glass.setResolution(width, height);
        }
    }

    _hasStyleClass(actor, className) {
        return actor instanceof St.Widget &&
            actor.has_style_class_name(className);
    }

    // Where the menu box sits once its open animation has finished: its
    // on-screen position with the animation's translation taken out.
    _menuRest() {
        if (!this.targetActor?.mapped || !this.animActor)
            return null;
        const a = this.animActor;
        const [w, h] = getAllocatedSize(a);
        const [tx, ty] = a.get_transformed_position();
        const k = this.targetActor.get_scale()[0] || 1;
        const x = tx - a.translation_x * k;
        const y = ty - a.translation_y * k;
        if (!Number.isFinite(x) || !Number.isFinite(y) || !(w > 1) || !(h > 1))
            return null;
        return { x, y, w: w * k, h: h * k, k };
    }

    _menuBodyRect() {
        const rest = this._menuRest();
        if (!rest)
            return null;
        const e = this._glassExpand;
        return [rest.x - e, rest.y - e, rest.w + e * 2, rest.h + e * 2];
    }

    _applyGlassBounds(glass, bgX, bgY, bgW, bgH, monitorX, monitorY, screenW, screenH) {
        if (this._lastBgW === bgW && this._lastBgH === bgH &&
            this._lastBgX === bgX && this._lastBgY === bgY &&
            this._lastScreenW === screenW && this._lastScreenH === screenH)
            return;
        let localBgX = bgX - monitorX;
        let localBgY = bgY - monitorY;
        placeScreenGlass(glass, monitorX, monitorY, screenW, screenH, { x: localBgX, y: localBgY, w: bgW, h: bgH });
        glass.setShadowMaxRadius(GLASS_SHADOW_MAX_RADIUS);
        glass.setResolution(screenW, screenH);
        glass.setGlassGeometry(localBgX, localBgY, bgW, bgH);
        this._lastBgW = bgW;
        this._lastBgH = bgH;
        this._lastBgX = bgX;
        this._lastBgY = bgY;
        this._lastScreenW = screenW;
        this._lastScreenH = screenH;
    }

    _connectSetting(key, callback) {
        this._settingsSignals.push(this._settings.connect(`changed::${key}`, callback));
    }

    // Reads the opening spring from the settings and follows them.
    _bindSpring() {
        const read = () => {
            const [stiffness, damping, mass] = ['stiffness', 'damping', 'mass']
                .map(name => this._settings.get_double(this._key(`spring-${name}`)));
            this._springScale.updateParams(stiffness, damping, mass);
        };
        for (const name of ['stiffness', 'damping', 'mass'])
            this._connectSetting(this._key(`spring-${name}`), read);
        read();
        const interval = this._key('animation-interval-ms');
        const readInterval = () => { this._animationInterval = this._settings.get_int(interval); };
        this._connectSetting(interval, readInterval);
        readInterval();
    }

    // Springs the menu and its glass to open (1) or closed (0).
    _startAnimation(targetValue) {
        this._stopAnimation();
        if (!this._enableAnimation || !motionAllowed()) {
            showMenuAtRest(this.glass, this.animActor);
            return;
        }
        this.animActor.remove_all_transitions();
        this.animActor.set_pivot_point(0.5, 0);
        this.glass?.remove_all_transitions();
        this._springScale.target = targetValue;
        let last = GLib.get_monotonic_time();
        this._tickId = addFrameTicker(() => {
            if (!this.glass || !this.targetActor) {
                this._tickId = 0;
                return GLib.SOURCE_REMOVE;
            }
            const now = GLib.get_monotonic_time();
            const frame = stepMenuSpring(this._springScale, (now - last) / 1000);
            last = now;
            if (frame.stopped)
                this._tickId = 0;
            applyMenuFrame(frame, this.animActor, this.glass, this.menu.actor, () => this._syncGeometry());
            return frame.stopped ? GLib.SOURCE_REMOVE : GLib.SOURCE_CONTINUE;
        }, normalizeAnimationIntervalMs(this._animationInterval));
    }

    _stopAnimation() {
        if (this._tickId)
            removeFrameTicker(this._tickId);
        this._tickId = 0;
    }

    _startFrameSync(sync, errorTag, honourFreeze) {
        if (this._frameSignalId !== 0)
            return;
        startSyncLoop(this._frameSignalSlot, this._frameSlot, {
            alive: () => !!this.glass && this.targetActor.mapped,
            honourFreeze,
            errorTag,
            step: () => {
                ensureGlassAllocated(this.glass);
                sync();
            },
        });
    }

    _stopFrameSync() {
        stopStageLoop(this._frameSignalSlot, this._frameSlot);
    }

    // The size of the menu box as it shows, scaled by its own animation and by
    // the container around it.
    _measureMenu(container = this.targetActor) {
        let [width, height] = getAllocatedSize(this.animActor);
        width = width > 0 ? width : (this._stableBaseW || 1);
        height = height > 0 ? height : (this._stableBaseH || 1);
        this._stableBaseW = Math.round(width);
        this._stableBaseH = Math.round(height);
        const [outerX, outerY] = container.get_scale(), [innerX, innerY] = this.animActor.get_scale();
        const scaleX = innerX * outerX, scaleY = innerY * outerY;
        return {
            w: Math.max(1, this._stableBaseW * scaleX),
            h: Math.max(1, this._stableBaseH * scaleY),
            scaleX,
            scaleY,
        };
    }

    // Puts the glass behind a menu box of w x h at x, y. Returns the monitor.
    _placeMenuGlass(x, y, w, h) {
        const pad = this._glassExpand + SHADER_PADDING;
        const monitor = this._getMenuMonitorGeometry();
        const monitorX = monitor?.x ?? 0, monitorY = monitor?.y ?? 0;
        const rest = this._tickId ? this._menuBodyRect() : null;
        this.glass.setRestGeometry(rest && [rest[0] - monitorX - SHADER_PADDING, rest[1] - monitorY - SHADER_PADDING,
            rest[2] + SHADER_PADDING * 2, rest[3] + SHADER_PADDING * 2]);
        if (Number.isFinite(x) && Number.isFinite(y))
            this._applyGlassBounds(this.glass, x - pad, y - pad, w + pad * 2, h + pad * 2, monitorX, monitorY,
                Math.max(1, monitor?.width ?? 1), Math.max(1, monitor?.height ?? 1));
        return { monitorX, monitorY };
    }

    _hideWhenUnmapped() {
        this.glass?.hide();
        if (this.glass)
            this.glass.opacity = 0;
    }

    // Undoes what the animation and the offsets did to the menu's actors.
    _resetMenuActors() {
        const { targetActor, animActor, menu } = this;
        for (const actor of [targetActor, animActor]) {
            actor.remove_style_class_name('fluid-glass-transparent');
            actor.set_translation(0, 0, 0);
            actor.set_scale(1.0, 1.0);
            actor.opacity = 255;
        }
        if (menu.isOpen)
            menu.close(MENU_NO_ANIMATION);
    }

    _destroyGlass() {
        const glass = this.glass;
        this.glass = null;
        if (!glass)
            return;
        glass.cleanup();
        if (isActorValid(glass))
            glass.destroy();
    }
}
