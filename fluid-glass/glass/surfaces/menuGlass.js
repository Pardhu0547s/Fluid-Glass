// Shared by the glass behind top-bar menus (uiManager.js) and behind Quick
// Settings (quickSettingsManager.js): settings keys, where the glass sits on
// screen and its scale while opening.
import St from 'gi://St';

import { getAllocatedSize, resolveMonitorGeometry, placeScreenGlass, applyGlassScale, GLASS_SHADOW_MAX_RADIUS } from '../actors.js';
export { SHADER_PADDING } from '../actors.js';
import { SHADER_PADDING } from '../actors.js';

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

}
