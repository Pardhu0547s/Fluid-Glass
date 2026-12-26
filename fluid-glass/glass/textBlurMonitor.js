import GLib from 'gi://GLib';
import { liveBackdropGlasses } from './rendering/glassRegistry.js';
import { readBackdropCopy } from './backdropSampling.js';
import { getTransformedRect, isActorValid } from './actors.js';
import { isShellMoving } from './animation.js';
import { scanForText } from './textDetect.js';
import { log } from '../core/log.js';

// Blur text that shows through the glass.
//
// A few times a second, for each visible glass surface that carries text, read
// the unblurred copy of what is behind it and look for text. Where text covers
// enough of the surface, raise that surface's real blur to a floor so the text
// turns into frost; drop the floor again when the text is gone. The check reads
// the copy taken before blurring, so the extra blur cannot hide the text from
// the check itself (no flicker).
// The detector itself is in textDetect.js.

const TICK_MS = 400;
// While something moves, the check waits and looks again this soon.
const MOVING_RETRY_MS = 50;
// Image pixels to read per tick. A large menu is ~200k px, a tile ~25k.
const PIXEL_BUDGET_PER_TICK = 240000;
// Looking for text in a picture works in slices this long, between frames.
const SLICE_US = 2000;
const READ_MAX_EDGE = 640;
const ON_FRACTION = 0.03;
const OFF_FRACTION = 0.012;
const MIN_SIDE_PX = 24;

// What the monitor last saw for each glass surface, for the tests:
// {reads, noCopy, tooSmall, fraction, boosted}.
export const textBlurStats = new WeakMap();

function statsOf(glass) {
    let s = textBlurStats.get(glass);
    if (!s) {
        s = { reads: 0, noCopy: 0, tooSmall: 0, fraction: -1, boosted: false };
        textBlurStats.set(glass, s);
    }
    return s;
}

export class TextBlurMonitor {
    constructor(settings) {
        this._settings = settings;
        this._timerId = 0;
        this._state = new WeakMap();
        this._boosted = new Set();
        this._cursor = 0;
        this._scans = new Set();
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
        this._scans.forEach(id => GLib.Source.remove(id));
        this._scans.clear();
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
            if (!this._timerId)
                this._schedule(TICK_MS);
            for (const glass of this._boosted)
                this._apply(glass, true);
        } else {
            this._stopTimer();
            this._clearAll();
        }
    }

    _schedule(ms) {
        this._timerId = GLib.timeout_add(GLib.PRIORITY_LOW, ms, () => {
            const moving = isShellMoving();
            if (!moving)
                this._tick();
            this._schedule(moving ? MOVING_RETRY_MS : TICK_MS);
            return GLib.SOURCE_REMOVE;
        });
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
        } catch {
            // The glass was destroyed meanwhile; _tick() drops it.
        }
    }

    _tick() {
        for (const glass of this._boosted) {
            if (!liveBackdropGlasses.has(glass))
                this._boosted.delete(glass);
        }
        const fresh = [], rest = [];
        for (const glass of liveBackdropGlasses) {
            if (!glass.carriesText || !isActorValid(glass))
                continue;
            const st = this._stateOf(glass);
            if (!glass.mapped || glass.get_paint_opacity() === 0) {
                st.fresh = true;
                if (this._boosted.has(glass)) {
                    this._apply(glass, false);
                    this._boosted.delete(glass);
                }
                continue;
            }
            (st.fresh ? fresh : rest).push(glass);
        }
        // Surfaces that just appeared first, so a menu opened over text frosts
        // at once; then the others in turn, within the pixel budget.
        const order = [...fresh];
        if (rest.length) {
            this._cursor %= rest.length;
            order.push(...rest.slice(this._cursor), ...rest.slice(0, this._cursor));
        }
        let budget = PIXEL_BUDGET_PER_TICK;
        for (const glass of order) {
            if (budget <= 0)
                break;
            const cost = this._check(glass);
            budget -= cost;
            if (cost > 0 && rest.includes(glass))
                this._cursor = (rest.indexOf(glass) + 1) % rest.length;
        }
    }

    _stateOf(glass) {
        let st = this._state.get(glass);
        if (!st) {
            st = { busy: false, fresh: true, serial: 0 };
            this._state.set(glass, st);
        }
        return st;
    }

    // A debug line (with "output-logs" on) at most every 2 s per surface.
    _debug(glass, st, msg) {
        const now = GLib.get_monotonic_time();
        if (now - (st.loggedUs ?? 0) < 2000000)
            return;
        st.loggedUs = now;
        log.debug(`[text blur] ${glass._owner ?? 'glass'}: ${msg}`);
    }

    // Resolves to the share of `shot` that looks like text. The glass actor can
    // be far bigger than the copy behind it (a full-screen actor drawing one
    // menu), so this takes the scale the copy was read at.
    _findText(shot) {
        const scan = scanForText(shot, shot.scale);
        return new Promise(resolve => {
            const id = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                const end = GLib.get_monotonic_time() + SLICE_US;
                let row;
                do
                    row = scan.next();
                while (!row.done && GLib.get_monotonic_time() < end);
                if (!row.done)
                    return GLib.SOURCE_CONTINUE;
                this._scans.delete(id);
                resolve(row.value);
                return GLib.SOURCE_REMOVE;
            });
            this._scans.add(id);
        });
    }

    // Starts one read of the backdrop behind `glass`; returns the image pixels
    // it will examine (0 when nothing was read).
    _check(glass) {
        const st = this._stateOf(glass);
        if (st.busy)
            return 0;
        const stats = statsOf(glass);
        const copy = glass.backdropCopy?.();
        if (!copy) {
            stats.noCopy++;
            this._debug(glass, st, 'no backdrop copy yet');
            return 0;
        }
        // Nothing behind it was drawn since the last look.
        if (!st.fresh && copy.serial === st.serial)
            return 0;
        const [x, y, w, h] = getTransformedRect(glass);
        if (w < MIN_SIDE_PX || h < MIN_SIDE_PX) {
            stats.tooSmall++;
            return 0;
        }
        const rect = { x, y, width: w, height: h };
        const [cx0, cy0, cx1, cy1] = copy.rect;
        const aw = Math.min(x + w, cx1) - Math.max(x, cx0);
        const ah = Math.min(y + h, cy1) - Math.max(y, cy0);
        if (!(aw > 0 && ah > 0))
            return 0;
        const k = Math.min(1, READ_MAX_EDGE / Math.max(aw, ah));
        st.fresh = false;
        st.serial = copy.serial;
        st.busy = true;
        this._look(glass, st, copy, rect).catch(e => {
            st.serial = 0;
            this._debug(glass, st, `reading the backdrop threw: ${e}`);
        }).finally(() => {
            st.busy = false;
        });
        return Math.max(1, Math.round(aw * k) * Math.round(ah * k));
    }

    async _look(glass, st, copy, rect) {
        const shot = await readBackdropCopy(copy, rect, READ_MAX_EDGE);
        if (!shot) {
            st.serial = 0;
            this._debug(glass, st, `reading the backdrop failed (copy ${copy.rect.map(Math.round)}, texture ${copy.texture?.get_width?.()}x${copy.texture?.get_height?.()})`);
            return;
        }
        if (!this._timerId)
            return;
        const fraction = await this._findText(shot);
        if (!this._timerId || !isActorValid(glass))
            return;
        const stats = statsOf(glass);
        stats.reads++;
        stats.fraction = fraction;
        this._debug(glass, st, `text ${(fraction * 100).toFixed(1)}% of ${shot.width}x${shot.height} px (on above ${ON_FRACTION * 100}%), floor ${this._boosted.has(glass) ? 'on' : 'off'}`);
        const was = this._boosted.has(glass);
        const now = was ? fraction > OFF_FRACTION : fraction > ON_FRACTION;
        if (now === was)
            return;
        if (now)
            this._boosted.add(glass);
        else
            this._boosted.delete(glass);
        stats.boosted = now;
        this._apply(glass, now);
    }
}
