// Shared bookkeeping for adaptive text colour on glass surfaces whose text
// actors are restyled in place (OSD and notification banners).
//
// Mixed into a manager class with applyAdaptiveStyleMethods(); the host must
// provide `_styledActors` (Map actor -> original inline style),
// `_adaptiveUnsubscribe`, `_adaptiveTimerId` and
// `_animateActorColor(actor, color, durationMs, skipAnimations, batchStart)`.
import GLib from 'gi://GLib';
import St from 'gi://St';

import {adaptiveColorTweener} from './animation.js';

const COLOR_TRANSITION_MS = 380;

const methods = {
    _setActorColor(actor, color, skipAnimations = false, batchStart) {
        if (!(actor instanceof St.Widget))
            return;
        if (!this._styledActors.has(actor)) {
            this._styledActors.set(actor, actor.get_style() || '');
            actor.connect('destroy', () => {
                adaptiveColorTweener.cancel(actor);
                this._styledActors.delete(actor);
            });
        }
        if (actor._currentTargetColor === color)
            return;
        actor._currentTargetColor = color;
        this._animateActorColor(actor, color, COLOR_TRANSITION_MS, skipAnimations, batchStart);
    },

    _applyAdaptiveColorMap(colorMap, skipAnimations = false) {
        if (!colorMap?.size)
            return;
        const batchStart = GLib.get_monotonic_time();
        for (const [actor, color] of colorMap)
            this._setActorColor(actor, color, skipAnimations, batchStart);
    },

    _clearAdaptiveStyles() {
        for (const [actor, style] of this._styledActors) {
            adaptiveColorTweener.cancel(actor);
            actor._currentTargetColor = undefined;
            actor.set_style(style);
        }
        this._styledActors.clear();
    },

    _stopAdaptiveColorSampling() {
        this._adaptiveUnsubscribe?.();
        this._adaptiveUnsubscribe = null;
        if (this._adaptiveTimerId) {
            GLib.source_remove(this._adaptiveTimerId);
            this._adaptiveTimerId = 0;
        }
    },
};

export function applyAdaptiveStyleMethods(klass) {
    Object.assign(klass.prototype, methods);
    return klass;
}
