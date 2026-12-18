import GLib from 'gi://GLib';
import { liveBackdropGlasses } from './rendering/glassRegistry.js';
import { readBackdropCopy } from './contrastSampler.js';
import { getTransformedRect, isActorValid } from './actors.js';
import { textFraction } from './textDetect.js';

// Blur text that shows through the glass.
//
// A few times a second, for each visible glass surface (never the dock), read
// the unblurred copy of what is behind it and look for text. Where text covers
// enough of the surface, raise that surface's real blur to a floor so the text
// turns into frost; drop the floor again when the text is gone. The check reads
// the copy taken before blurring, so the extra blur cannot hide the text from
// the check itself (no flicker).
// The detector itself is in textDetect.js.

const TICK_MS = 650;
const MAX_READS_PER_TICK = 2;
const READ_MAX_EDGE = 640;
const ON_FRACTION = 0.03;
const OFF_FRACTION = 0.012;
const MIN_SIDE_PX = 24;

export class TextBlurMonitor {
    constructor(settings) {
        this._settings = settings;
        this._timerId = 0;
        this._state = new WeakMap();
        this._boosted = new Set();
        this._cursor = 0;
        this._settingId = 0;
    }

    start() {
        if (!this._settings?.settings_schema?.has_key('glass-text-blur'))
            return;
        this._settingId = this._settings.connect('changed::glass-text-blur', () => this._sync());
        this._sync();
    }

    stop() {
        if (this._settingId) {
            this._settings.disconnect(this._settingId);
            this._settingId = 0;
        }
        this._stopTimer();
        this._clearAll();
        this._settings = null;
    }

    _strength() {
        try {
            return this._settings?.get_double('glass-text-blur') ?? 0;
        } catch {
            return 0;
        }
    }

    // Blur floor while text is behind the glass: 0.5 gives 24 px, 1 gives 40 px.
    _floorRadius() {
        return Math.round(8 + 32 * this._strength());
    }

    _sync() {
        if (this._strength() > 0) {
            if (!this._timerId) {
                this._timerId = GLib.timeout_add(GLib.PRIORITY_LOW, TICK_MS, () => {
                    this._tick();
                    return GLib.SOURCE_CONTINUE;
                });
            }
            for (const glass of this._boosted)
                this._apply(glass, true);
        } else {
            this._stopTimer();
            this._clearAll();
        }
    }

    _stopTimer() {
        if (this._timerId) {
            GLib.Source.remove(this._timerId);
            this._timerId = 0;
        }
    }

    _clearAll() {
        for (const glass of this._boosted)
            this._apply(glass, false);
        this._boosted.clear();
        this._state = new WeakMap();
    }

    _apply(glass, on) {
        if (!isActorValid(glass))
            return;
        try {
            glass.setTextBlurFloor(on ? this._floorRadius() : 0);
        } catch {}
    }

    _tick() {
        for (const glass of this._boosted) {
            if (!liveBackdropGlasses.has(glass))
                this._boosted.delete(glass);
        }
        const candidates = [];
        for (const glass of liveBackdropGlasses) {
            if (glass._owner === 'dock' || !isActorValid(glass))
                continue;
            if (!glass.mapped || glass.get_paint_opacity() === 0) {
                if (this._boosted.has(glass)) {
                    this._apply(glass, false);
                    this._boosted.delete(glass);
                }
                continue;
            }
            candidates.push(glass);
        }
        if (candidates.length === 0)
            return;
        // Round-robin, a few reads per tick, so many surfaces never pile up.
        const n = Math.min(MAX_READS_PER_TICK, candidates.length);
        for (let i = 0; i < n; i++) {
            this._cursor = (this._cursor + 1) % candidates.length;
            this._check(candidates[this._cursor]);
        }
    }

    _check(glass) {
        let st = this._state.get(glass);
        if (!st) {
            st = { busy: false };
            this._state.set(glass, st);
        }
        if (st.busy)
            return;
        const copy = glass.backdropCopy?.();
        if (!copy)
            return;
        const [x, y, w, h] = getTransformedRect(glass);
        if (w < MIN_SIDE_PX || h < MIN_SIDE_PX)
            return;
        const rect = { x, y, width: w, height: h };
        const scale = Math.min(1, READ_MAX_EDGE / Math.max(w, h));
        st.busy = true;
        readBackdropCopy(copy, rect, READ_MAX_EDGE).then(shot => {
            st.busy = false;
            if (!shot || !this._timerId || !isActorValid(glass))
                return;
            const fraction = textFraction(shot, scale);
            const was = this._boosted.has(glass);
            const now = was ? fraction > OFF_FRACTION : fraction > ON_FRACTION;
            if (now === was)
                return;
            if (now)
                this._boosted.add(glass);
            else
                this._boosted.delete(glass);
            this._apply(glass, now);
        }).catch(() => {
            st.busy = false;
        });
    }
}
