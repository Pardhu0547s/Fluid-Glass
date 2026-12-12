import GLib from 'gi://GLib';
import St from 'gi://St';
import Meta from 'gi://Meta';
import { isActorValid } from './actors.js';
import { reportFrameLoopError } from './logger.js';

export function hexToColorArray(hex) {
    if (!hex || !hex.startsWith('#') || hex.length !== 7)
        return [1.0, 1.0, 1.0];
    return [
        parseInt(hex.slice(1, 3), 16) / 255.0,
        parseInt(hex.slice(3, 5), 16) / 255.0,
        parseInt(hex.slice(5, 7), 16) / 255.0,
    ];
}

export function hexToRgb(hex) {
    const value = parseInt(hex.replace('#', ''), 16);
    return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

export function rgbToHex(r, g, b) {
    return '#' + (1 << 24 | r << 16 | g << 8 | b).toString(16).slice(1);
}

export function crossFadeColorAt(start, startAlpha, target, targetAlpha, progress) {
    const p = Math.max(0, Math.min(1, progress));
    if (p < 0.5) {
        const local = p / 0.5;
        const a = startAlpha * (1 - local * local);
        return { r: start.r, g: start.g, b: start.b, a };
    }
    const local = (p - 0.5) / 0.5;
    const e = 1 - (1 - local) * (1 - local);
    return { r: target.r, g: target.g, b: target.b, a: targetAlpha * e };
}

const CROSS_FADE_LUMA_DELTA = 0.4;

export function shouldCrossFadeColors(start, target) {
    const luma = (c) => (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
    return Math.abs(luma(target) - luma(start)) > CROSS_FADE_LUMA_DELTA;
}

export function lerpColorAt(start, startAlpha, target, targetAlpha, progress) {
    const p = Math.max(0, Math.min(1, progress));
    const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    return {
        r: Math.round(start.r + (target.r - start.r) * e),
        g: Math.round(start.g + (target.g - start.g) * e),
        b: Math.round(start.b + (target.b - start.b) * e),
        a: startAlpha + (targetAlpha - startAlpha) * e,
    };
}

let _adaptiveColorMode = 'cross-fade';

export function resolveCrossFade(start, target) {
    return _adaptiveColorMode === 'cross-fade' && shouldCrossFadeColors(start, target);
}

class AdaptiveColorTweener {
    _entries = new Map();
    _laterId = 0;

    add(actor, entry, batchStart) {
        if (!actor)
            return;
        const prev = this._entries.get(actor);
        const startRgb = prev?.last
            ? { r: prev.last.r, g: prev.last.g, b: prev.last.b }
            : entry.startRgb;
        const startAlpha = prev?.last ? prev.last.a : entry.startAlpha;
        this._entries.set(actor, {
            ...entry,
            startRgb,
            startAlpha,
            crossFade: entry.crossFade && shouldCrossFadeColors(startRgb, entry.targetRgb),
            startTime: batchStart ?? GLib.get_monotonic_time(),
        });
        this._schedule();
    }

    cancel(actor) {
        this._entries.delete(actor);
    }

    stopAll() {
        this._entries.clear();
        this._unschedule();
    }

    isAnimating(actor) {
        return this._entries.has(actor);
    }

    _schedule() {
        if (this._laterId !== 0)
            return;
        this._laterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => { this._tick(); return false; });
    }

    _unschedule() {
        if (this._laterId === 0)
            return;
        global.compositor.get_laters().remove(this._laterId);
        this._laterId = 0;
    }

    _applyEntry(e, now) {
        const elapsedMs = (now - e.startTime) / 1000;
        const progress = e.durationMs > 0 ? Math.min(elapsedMs / e.durationMs, 1) : 1;
        const c = e.crossFade
            ? crossFadeColorAt(e.startRgb, e.startAlpha, e.targetRgb, e.targetAlpha, progress)
            : lerpColorAt(e.startRgb, e.startAlpha, e.targetRgb, e.targetAlpha, progress);
        const a = Math.max(0, Math.min(1, c.a));
        const same = e.coalesce !== false && e.last &&
            e.last.r === c.r && e.last.g === c.g && e.last.b === c.b &&
            Math.abs(e.last.a - a) < 0.002;
        if (!same) {
            e.last = { r: c.r, g: c.g, b: c.b, a };
            e.apply(c.r, c.g, c.b, a, progress);
        }
        return progress;
    }

    _tick() {
        this._laterId = 0;
        const now = GLib.get_monotonic_time();
        for (const [actor, e] of [...this._entries]) {
            if (!isActorValid(actor)) {
                this._entries.delete(actor);
                continue;
            }
            const progress = this._applyEntry(e, now);
            if (progress >= 1)
                this._entries.delete(actor);
        }
        if (this._entries.size > 0)
            this._schedule();
    }
}

export const adaptiveColorTweener = new AdaptiveColorTweener();
export const SAME_FRAME_WINDOW_US = 4000;
let _frameSyncFrozen = false;

export function isFrameSyncFrozen() {
    return _frameSyncFrozen;
}

export function addBeforeRedraw(callback) {
    return global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, callback);
}

export function removeBeforeRedraw(id) {
    if (!id)
        return;
    global.compositor.get_laters().remove(id);
}

export function stopLaterLoop(slot) {
    const id = slot.get();
    slot.set(0);
    removeBeforeRedraw(id);
}

export function startStageLoop(signal, first, tick) {
    if (signal.get() !== 0)
        return false;
    signal.set(global.stage.connect('before-update', tick));
    first.set(addBeforeRedraw(() => {
        first.set(0);
        tick();
        return GLib.SOURCE_REMOVE;
    }));
    return true;
}

export function stopStageLoop(signal, first) {
    const signalId = signal.get();
    signal.set(0);
    if (signalId)
        global.stage.disconnect(signalId);
    stopLaterLoop(first);
}

export function startSyncLoop(signal, first, loop) {
    let lastUs = 0;
    return startStageLoop(signal, first, () => {
        if (!loop.alive()) {
            stopStageLoop(signal, first);
            return;
        }
        if (loop.honourFreeze && isFrameSyncFrozen())
            return;
        const nowUs = GLib.get_monotonic_time();
        if (nowUs - lastUs < SAME_FRAME_WINDOW_US)
            return;
        lastUs = nowUs;
        try {
            loop.step();
        }
        catch (e) {
            reportFrameLoopError(loop.errorTag, e);
        }
    });
}

const MAX_INTERVAL_MS = 50;
let _nextId = 0;
const _tickers = new Map();

export function addFrameTicker(cb, minIntervalMs = 0) {
    const id = ++_nextId;
    const ticker = { laterId: 0, cb, minUs: Math.max(0, minIntervalMs || 0) * 1000, last: 0 };
    _tickers.set(id, ticker);
    const schedule = () => {
        ticker.laterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            ticker.laterId = 0;
            if (_tickers.get(id) !== ticker)
                return GLib.SOURCE_REMOVE;
            let keep = true;
            const now = GLib.get_monotonic_time();
            const due = ticker.last === 0 ||
                now - ticker.last >= Math.max(SAME_FRAME_WINDOW_US, ticker.minUs - SAME_FRAME_WINDOW_US);
            if (due) {
                ticker.last = now;
                try {
                    keep = !!ticker.cb();
                }
                catch (e) {
                    keep = false;
                    reportFrameLoopError('frameTicker', e);
                }
            }
            if (_tickers.get(id) !== ticker)
                return GLib.SOURCE_REMOVE;
            if (keep)
                schedule();
            else
                _tickers.delete(id);
            return GLib.SOURCE_REMOVE;
        });
    };
    schedule();
    return id;
}

export function removeFrameTicker(id) {
    const ticker = _tickers.get(id);
    if (!ticker)
        return;
    _tickers.delete(id);
    if (!ticker.laterId)
        return;
    global.compositor.get_laters().remove(ticker.laterId);
    ticker.laterId = 0;
}

export function normalizeAnimationIntervalMs(v) {
    if (!Number.isFinite(v) || v <= 16)
        return 0;
    return Math.min(Math.round(v), MAX_INTERVAL_MS);
}

export const MAX_STEP_S = 0.066;
const SUB_STEP_S = 0.002;

export class Spring {
    stiffness;
    damping;
    mass;
    value;
    velocity;
    target;

    constructor(stiffness, damping, mass) {
        this.stiffness = stiffness;
        this.damping = damping;
        this.mass = mass;
        this.value = 0;
        this.velocity = 0;
        this.target = 0;
    }

    updateParams(stiffness, damping, mass) {
        this.stiffness = stiffness;
        this.damping = damping;
        this.mass = mass;
    }

    update(elapsedMs) {
        let dt = elapsedMs / 1000;
        if (dt > MAX_STEP_S)
            dt = MAX_STEP_S;
        const mass = this.mass > 1e-3 ? this.mass : 1e-3;
        let remaining = dt;
        while (remaining > 1e-6) {
            const h = Math.min(remaining, SUB_STEP_S);
            const springForce = -this.stiffness * (this.value - this.target);
            const dampingForce = -this.damping * this.velocity;
            const acceleration = (springForce + dampingForce) / mass;
            this.velocity += acceleration * h;
            this.value += this.velocity * h;
            remaining -= h;
        }
        return Math.abs(this.velocity) < 0.01 && Math.abs(this.value - this.target) < 0.001;
    }
}

export class SwiftSpring {
    response = 0.4;
    dampingFraction = 0.7;
    mass = 1.0;
    value = 0;
    velocity = 0;
    target = 0;

    constructor(response, dampingFraction, mass = 1.0) {
        this.updateParams(response, dampingFraction, mass);
    }

    updateParams(response, dampingFraction, mass = 1.0) {
        if (response > 0.01)
            this.response = response;
        if (dampingFraction >= 0)
            this.dampingFraction = dampingFraction;
        if (mass > 0.01)
            this.mass = mass;
    }

    update(elapsedMs) {
        let dt = elapsedMs / 1000;
        if (!(dt > 0))
            return false;
        if (dt > 0.1)
            dt = 0.1;
        if (!Number.isFinite(this.value) || !Number.isFinite(this.velocity)) {
            this.value = this.target;
            this.velocity = 0;
            return true;
        }
        const x0 = this.value - this.target;
        const v0 = this.velocity;
        if (Math.abs(x0) < 0.001 && Math.abs(v0) < 0.001) {
            this.value = this.target;
            this.velocity = 0;
            return true;
        }
        const omega0 = (2 * Math.PI) / this.response;
        const zeta = this.dampingFraction;
        let x_t = 0;
        let v_t = 0;
        if (zeta < 0.999) {
            const omegaD = omega0 * Math.sqrt(1.0 - zeta * zeta);
            const alpha = zeta * omega0;
            const exp = Math.exp(-alpha * dt);
            const cos = Math.cos(omegaD * dt);
            const sin = Math.sin(omegaD * dt);
            x_t = exp * (x0 * cos + ((v0 + alpha * x0) / omegaD) * sin);
            v_t = exp * (v0 * cos - ((alpha * v0 + omega0 * omega0 * x0) / omegaD) * sin);
        }
        else if (zeta > 1.001) {
            const beta = omega0 * Math.sqrt(zeta * zeta - 1.0);
            const gamma1 = -zeta * omega0 + beta;
            const gamma2 = -zeta * omega0 - beta;
            const exp1 = Math.exp(gamma1 * dt);
            const exp2 = Math.exp(gamma2 * dt);
            const c1 = (v0 - gamma2 * x0) / (gamma1 - gamma2);
            const c2 = x0 - c1;
            x_t = c1 * exp1 + c2 * exp2;
            v_t = c1 * gamma1 * exp1 + c2 * gamma2 * exp2;
        }
        else {
            const exp = Math.exp(-omega0 * dt);
            x_t = exp * (x0 + (v0 + omega0 * x0) * dt);
            v_t = exp * (v0 - omega0 * (v0 + omega0 * x0) * dt);
        }
        this.value = x_t + this.target;
        this.velocity = v_t;
        if (!Number.isFinite(this.value)) {
            this.value = this.target;
            this.velocity = 0;
            return true;
        }
        this.value = Math.max(-0.5, Math.min(2.5, this.value));
        if (Math.abs(this.value - this.target) < 0.001 && Math.abs(this.velocity) < 0.001) {
            this.value = this.target;
            this.velocity = 0;
            return true;
        }
        return false;
    }
}

export class RectSpring {
    _from;
    _to;
    _progress;
    _lastUs = 0;

    constructor(rect, response = 0.42, dampingFraction = 0.72) {
        this._from = [...rect];
        this._to = [...rect];
        this._progress = new SwiftSpring(response, dampingFraction);
        this._progress.value = 1;
        this._progress.target = 1;
    }

    setTarget(target, nowUs) {
        if (target.every((v, i) => Math.abs(v - this._to[i]) < 0.5))
            return;
        this._from = this.rect(nowUs);
        this._to = [...target];
        this._progress.value = 0;
        this._progress.velocity = 0;
    }

    rect(nowUs) {
        if (this._lastUs)
            this._progress.update((nowUs - this._lastUs) / 1000);
        this._lastUs = nowUs;
        const p = this._progress.value;
        return this._from.map((v, i) => v + (this._to[i] - v) * p);
    }

    settled() {
        return this._progress.value === this._progress.target && this._progress.velocity === 0;
    }
}

const CLOSE_SPEED = 15.0;
const CLOSED_BELOW = 0.005;
const OPEN_SNAP_DISTANCE = 0.002;
const OPEN_SNAP_VELOCITY = 0.03;

function clampOpacity(v) {
    return Math.min(255, Math.max(0, v));
}

function stepClosing(scale, elapsedMs) {
    const dt = Math.min(elapsedMs / 1000, MAX_STEP_S);
    const k = 1.0 - Math.exp(-CLOSE_SPEED * dt);
    scale.value += (0 - scale.value) * k;
    if (scale.value < CLOSED_BELOW)
        return { s: 0, stopped: true };
    return { s: scale.value, stopped: false };
}

function stepOpening(scale, elapsedMs) {
    const settled = scale.update(elapsedMs);
    const s = scale.value;
    if (Math.abs(1.0 - s) < OPEN_SNAP_DISTANCE && Math.abs(scale.velocity) < OPEN_SNAP_VELOCITY)
        return { s: 1.0, stopped: true };
    return { s, stopped: settled };
}

export function stepMenuSpring(scale, elapsedMs) {
    const closing = scale.target === 0;
    const { s, stopped } = closing ? stepClosing(scale, elapsedMs) : stepOpening(scale, elapsedMs);
    if (closing)
        return { closing, stopped, scale: Math.max(0.001, s), opacity: clampOpacity((s - 0.3) / 0.7 * 255) };
    return { closing, stopped, scale: 0.2 + s * 0.8, opacity: clampOpacity((s / 0.3) * 255) };
}

export function applyMenuFrame(frame, animActor, glass, menuActor, sync) {
    animActor.set_scale(frame.scale, frame.scale);
    glass.opacity = frame.opacity;
    animActor.opacity = frame.opacity;
    sync();
    if (!frame.stopped)
        return;
    if (frame.closing) {
        if (!menuActor)
            return;
        menuActor.hide();
        glass.opacity = 0;
        animActor.opacity = 0;
        return;
    }
    animActor.set_scale(1.0, 1.0);
    animActor.opacity = 255;
    glass.opacity = 255;
    sync();
}

export function showMenuAtRest(glass, animActor) {
    if (!glass)
        return;
    glass.remove_all_transitions();
    glass.opacity = 255;
    glass.set_scale(1.0, 1.0);
    if (!animActor)
        return;
    animActor.set_scale(1.0, 1.0);
    animActor.opacity = 255;
}

function easeOutCubic(t) {
    return 1 - (1 - t) ** 3;
}

export class RectTween {
    _durationMs;
    _from = [0, 0, 1, 1];
    _to = [0, 0, 1, 1];
    _startUs = 0;

    constructor(_durationMs) {
        this._durationMs = _durationMs;
    }

    start(rect, target, nowUs) {
        this._from = [...rect];
        this._to = [...target];
        this._startUs = nowUs;
    }

    setTarget(target, nowUs) {
        if (target.every((v, i) => Math.abs(v - this._to[i]) < 0.5))
            return;
        this.start(this.rect(nowUs), target, nowUs);
    }

    remaining(nowUs) {
        return Math.max(this._durationMs - (nowUs - this._startUs) / 1000, 0);
    }

    rect(nowUs) {
        const t = Math.min(Math.max((nowUs - this._startUs) / (this._durationMs * 1000), 0), 1);
        const k = easeOutCubic(t);
        return this._from.map((v, i) => v + (this._to[i] - v) * k);
    }
}

const START_SCALE = 0.7;
const RESPONSE_S = 0.27;
const DAMPING_FRACTION = 0.66;
const START_VELOCITY = 4;
const SLOWEST_SPEED = 0.65;
const SETTLE_S = Math.log(500) / (DAMPING_FRACTION * 2 * Math.PI / RESPONSE_S);
export const MIN_GLASS_GAP = 3;
const YIELD_POWER = 8;

export function introProgress(t) {
    if (t <= 0)
        return 0;
    const omega0 = 2 * Math.PI / RESPONSE_S;
    const zeta = DAMPING_FRACTION;
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
    const decay = Math.exp(-zeta * omega0 * t);
    return 1 - decay * (Math.cos(omegaD * t) + (zeta * omega0 - START_VELOCITY) / omegaD * Math.sin(omegaD * t));
}

export class ToggleIntro {
    _rects;
    _center;
    _speeds;
    _pairs = [];

    constructor(_rects, anchor, expand) {
        this._rects = _rects;
        const x0 = Math.min(..._rects.map(r => r[0]));
        const y0 = Math.min(..._rects.map(r => r[1]));
        const x1 = Math.max(..._rects.map(r => r[0] + r[2]));
        const y1 = Math.max(..._rects.map(r => r[1] + r[3]));
        this._center = [(x0 + x1) / 2, (y0 + y1) / 2];
        const distances = _rects.map(r => Math.hypot(r[0] + r[2] / 2 - anchor[0], r[1] + r[3] / 2 - anchor[1]));
        const near = Math.min(...distances);
        const span = Math.max(...distances) - near;
        this._speeds = distances.map(d => span > 0 ? 1 - (1 - SLOWEST_SPEED) * (d - near) / span : 1);
        for (let i = 0; i < _rects.length; i++) {
            for (let j = i + 1; j < _rects.length; j++) {
                const rest = distance(_rects[i], _rects[j]);
                if (rest - 2 * expand < 0)
                    continue;
                this._pairs.push({ i, j, gap: Math.min(rest, 2 * expand + MIN_GLASS_GAP) });
            }
        }
    }

    frame(t) {
        const [cx, cy] = this._center;
        const progress = this._speeds.map(speed => introProgress(t * speed));
        const rects = this._rects.map((r, i) => {
            const k = START_SCALE + (1 - START_SCALE) * progress[i];
            const mx = cx + (r[0] + r[2] / 2 - cx) * k;
            const my = cy + (r[1] + r[3] / 2 - cy) * k;
            return [mx - r[2] * k / 2, my - r[3] * k / 2, r[2] * k, r[3] * k];
        });
        this._keepApart(rects);
        return {
            rects,
            opacity: progress.map(p => Math.min(Math.max(p, 0), 1)),
            done: t >= SETTLE_S / SLOWEST_SPEED,
        };
    }

    _keepApart(rects) {
        for (let pass = 0; pass < 3; pass++) {
            for (const { i, j, gap } of this._pairs) {
                const short = gap - distance(rects[i], rects[j]);
                if (short <= 0)
                    continue;
                const [gx, gy] = axisGaps(rects[i], rects[j]);
                const [wi, wj] = [i, j].map(n => (rects[n][2] / this._rects[n][2]) ** YIELD_POWER);
                for (const [n, weight] of [[i, wi / (wi + wj)], [j, wj / (wi + wj)]]) {
                    const r = rects[n];
                    const shrink = (axis) => (r[axis + 2] - 2 * short * weight) / r[axis + 2];
                    const k = Math.max(gx > 0 && gy > 0 ? Math.min(shrink(0), shrink(1)) : shrink(gx > gy ? 0 : 1), 0.5);
                    const [mx, my] = [r[0] + r[2] / 2, r[1] + r[3] / 2];
                    rects[n] = [mx - r[2] * k / 2, my - r[3] * k / 2, r[2] * k, r[3] * k];
                }
            }
        }
    }
}

function axisGaps(a, b) {
    return [Math.max(a[0], b[0]) - Math.min(a[0] + a[2], b[0] + b[2]), Math.max(a[1], b[1]) - Math.min(a[1] + a[3], b[1] + b[3])];
}

function distance(a, b) {
    const [gx, gy] = axisGaps(a, b);
    return gx > 0 && gy > 0 ? Math.hypot(gx, gy) : Math.max(gx, gy);
}

export function springIn(actor, pivotX, pivotY) {
    if (!actor || !motionAllowed())
        return () => {};
    const spring = new Spring(120, 22, 1.0);
    spring.target = 1;
    actor.set_pivot_point(pivotX, pivotY);
    let last = GLib.get_monotonic_time();
    let id = 0;
    const stop = () => {
        if (id) {
            removeFrameTicker(id);
            id = 0;
        }
        if (isActorValid(actor))
            actor.set_scale(1.0, 1.0);
    };
    id = addFrameTicker(() => {
        if (!isActorValid(actor)) {
            id = 0;
            return GLib.SOURCE_REMOVE;
        }
        const now = GLib.get_monotonic_time();
        const frame = stepMenuSpring(spring, (now - last) / 1000);
        last = now;
        if (frame.stopped) {
            id = 0;
            actor.set_scale(1.0, 1.0);
            return GLib.SOURCE_REMOVE;
        }
        actor.set_scale(frame.scale, frame.scale);
        return GLib.SOURCE_CONTINUE;
    }, 16);
    return stop;
}

export function motionAllowed() {
    const settings = St.Settings.get();
    if (!settings.enable_animations)
        return false;
    return !(St.ReducedMotion && settings.reduced_motion === St.ReducedMotion.REDUCE);
}
