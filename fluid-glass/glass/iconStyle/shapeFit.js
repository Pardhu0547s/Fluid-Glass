// Icon analysis: fitting an icon's outline to a rounded shape (squircle, circle, ripple).
import { BAND } from './tuning.js';

const FIT_PLATE = 0.94;
const FIT_POINTED = 0.96;
const PEER_FIT = 0.88;

export function shapeDistance(shape, x, y) {
    const dx = x - shape.cx, dy = y - shape.cy;
    let d;
    if (shape.kind === 'roundrect') {
        const r = Math.min(shape.radius, shape.rx, shape.ry);
        const qx = Math.abs(dx) - shape.rx + r, qy = Math.abs(dy) - shape.ry + r;
        d = Math.min(Math.max(qx, qy), 0) + cornerLength(Math.max(qx, 0), Math.max(qy, 0), r, shape.corner ?? 2) - r;
    }
    else {
        const n = shape.exponent;
        const f = (Math.abs(dx / shape.rx) ** n + Math.abs(dy / shape.ry) ** n) ** (1 / n);
        d = (f - 1) * Math.min(shape.rx, shape.ry);
    }
    if (!shape.ripple)
        return d;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6)
        return d;
    const base = len - d;
    return len - base * rippleFactor(shape.ripple, Math.atan2(dy, dx));
}

function cornerLength(px, py, r, n) {
    if (n === 2)
        return Math.hypot(px, py);
    const m = Math.max(px, py);
    if (m <= 0)
        return 0;
    const len = m * ((px / m) ** n + (py / m) ** n) ** (1 / n);
    const grad = Math.hypot((px / len) ** (n - 1), (py / len) ** (n - 1));
    const gradLen = 1 + (grad - 1) * Math.min(len / Math.max(r, 1e-3), 1);
    return r + (len - r) / Math.max(gradLen, 0.5);
}

function rippleFactor(ripple, angle) {
    let f = 1;
    ripple.harmonics.forEach(([amp, phase], i) => {
        f += amp * Math.cos((i + 1) * ripple.count * angle - phase);
    });
    return ripple.scale * f;
}

export function coverageOf(shape, x, y) {
    return Math.min(Math.max(0.5 - shapeDistance(shape, x + 0.5, y + 0.5), 0), 1);
}

export function maskOf(data, w, h) {
    let x1 = w, y1 = h, x2 = -1, y2 = -1, area = 0;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            if (!data[y * w + x])
                continue;
            area++;
            x1 = Math.min(x1, x);
            x2 = Math.max(x2, x);
            y1 = Math.min(y1, y);
            y2 = Math.max(y2, y);
        }
    }
    return { data, x1, y1, x2, y2, area };
}

export function overlap(shape, mask, w, h, step = 1) {
    let inter = 0, union = 0;
    const reach = shape.ripple ? 1.3 : 1;
    const x1 = Math.max(Math.floor(Math.min(mask.x1, shape.cx - shape.rx * reach)) - 2, 0);
    const x2 = Math.min(Math.ceil(Math.max(mask.x2, shape.cx + shape.rx * reach)) + 2, w - 1);
    const y1 = Math.max(Math.floor(Math.min(mask.y1, shape.cy - shape.ry * reach)) - 2, 0);
    const y2 = Math.min(Math.ceil(Math.max(mask.y2, shape.cy + shape.ry * reach)) + 2, h - 1);
    for (let y = y1; y <= y2; y += step) {
        for (let x = x1; x <= x2; x += step) {
            const c = coverageOf(shape, x, y);
            const m = mask.data[y * w + x];
            inter += Math.min(c, m);
            union += Math.max(c, m);
        }
    }
    return union > 0 ? inter / union : 0;
}

const MIN_TEETH = 7;
const REFINE_BELOW = 0.985;
const REFINE_ROUNDS = 12;
const REFINE_GAIN = 0.008;
const EXPONENTS = [1, 1.25, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 8];
const RADII = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];

export function fits(shape) {
    return shape.fit >= (shape.kind === 'superellipse' && shape.exponent < 2 ? FIT_POINTED : FIT_PLATE);
}

export function fitBasic(mask, w, h, refine = false, exponents = EXPONENTS) {
    const base = {
        cx: (mask.x1 + mask.x2 + 1) / 2, cy: (mask.y1 + mask.y2 + 1) / 2,
        rx: (mask.x2 - mask.x1 + 1) / 2, ry: (mask.y2 - mask.y1 + 1) / 2,
        radius: 0, exponent: 2, ripple: null, fit: 0,
    };
    let best = { ...base, kind: 'roundrect' };
    const consider = (shape) => {
        shape.fit = overlap(shape, mask, w, h, 2);
        if (shape.fit > best.fit)
            best = shape;
    };
    for (const t of RADII)
        consider({ ...base, kind: 'roundrect', radius: t * Math.min(base.rx, base.ry) });
    for (const n of exponents)
        consider({ ...base, kind: 'superellipse', exponent: n });
    best.fit = overlap(best, mask, w, h);
    return !refine || best.fit < FIT_PLATE || best.fit >= REFINE_BELOW ? best : refined(best, mask, w, h);
}

function refined(shape, mask, w, h) {
    let best = shape;
    const moves = [[1, 0, 0, 0], [-1, 0, 0, 0], [0, 1, 0, 0], [0, -1, 0, 0], [0, 0, 1, 0], [0, 0, -1, 0], [0, 0, 0, 1],
        [0, 0, 0, -1]];
    for (let round = 0; round < REFINE_ROUNDS; round++) {
        let next = best;
        for (const [dx, dy, drx, dry] of moves) {
            const rx = best.rx + drx, ry = best.ry + dry;
            if (rx < 3 || ry < 3)
                continue;
            const k = best.kind === 'roundrect' ? Math.min(rx, ry) / Math.min(best.rx, best.ry) : 1;
            const candidate = { ...best, cx: best.cx + dx, cy: best.cy + dy, rx, ry, radius: best.radius * k };
            candidate.fit = overlap(candidate, mask, w, h);
            if (candidate.fit > next.fit + 1e-4)
                next = candidate;
        }
        if (next === best)
            break;
        best = next;
    }
    return best.fit - shape.fit >= REFINE_GAIN ? best : shape;
}

export function radii(mask, w, h, cx, cy, count) {
    const out = new Float64Array(count);
    const reach = Math.hypot(mask.x2 - mask.x1 + 2, mask.y2 - mask.y1 + 2);
    let bent = 0;
    for (let i = 0; i < count; i++) {
        const angle = (i / count) * 2 * Math.PI;
        const ux = Math.cos(angle), uy = Math.sin(angle);
        let last = 0, inside = true, exits = 0;
        for (let r = 0; r <= reach; r += 0.25) {
            const x = Math.floor(cx + ux * r), y = Math.floor(cy + uy * r);
            const now = x >= 0 && y >= 0 && x < w && y < h && mask.data[y * w + x] > 0;
            if (now)
                last = r;
            else if (inside)
                exits++;
            inside = now;
        }
        if (exits > 1)
            bent++;
        out[i] = last;
    }
    return bent > count * 0.03 ? null : out;
}

function fitRipple(mask, w, h, basic) {
    const N = 256;
    const measured = radii(mask, w, h, basic.cx, basic.cy, N);
    if (!measured)
        return null;
    const ratio = new Float64Array(N);
    let mean = 0;
    for (let i = 0; i < N; i++) {
        const angle = (i / N) * 2 * Math.PI;
        const ux = Math.cos(angle), uy = Math.sin(angle);
        let lo = 0, hi = Math.max(basic.rx, basic.ry) * 2;
        const plain = { ...basic, ripple: null };
        for (let k = 0; k < 24; k++) {
            const mid = (lo + hi) / 2;
            if (shapeDistance(plain, basic.cx + ux * mid, basic.cy + uy * mid) < 0)
                lo = mid;
            else
                hi = mid;
        }
        ratio[i] = measured[i] / Math.max(lo, 1);
        mean += ratio[i];
    }
    mean /= N;
    const amps = [0], phases = [0];
    let total = 0;
    for (let k = 1; k <= N / 4; k++) {
        let re = 0, im = 0;
        for (let i = 0; i < N; i++) {
            const a = (k * i / N) * 2 * Math.PI;
            re += (ratio[i] / mean - 1) * Math.cos(a);
            im += (ratio[i] / mean - 1) * Math.sin(a);
        }
        amps[k] = Math.hypot(re, im) * 2 / N;
        phases[k] = Math.atan2(im, re);
        total += amps[k] ** 2;
    }
    let best = 0, bestEnergy = 0;
    for (let k = MIN_TEETH; 3 * k <= N / 4; k++) {
        const energy = amps[k] ** 2 + amps[2 * k] ** 2 + amps[3 * k] ** 2;
        if (energy > bestEnergy) {
            best = k;
            bestEnergy = energy;
        }
    }
    if (!best || amps[best] < 0.015 || bestEnergy < total * 0.75)
        return null;
    const shape = {
        ...basic,
        ripple: { count: best, scale: mean, harmonics: [1, 2, 3].map(n => [amps[n * best], phases[n * best]]) },
    };
    shape.fit = overlap(shape, mask, w, h);
    return shape.fit >= FIT_PLATE ? shape : null;
}

export function fitShape(mask, w, h, refine = false) {
    if (mask.x2 - mask.x1 < 6 || mask.y2 - mask.y1 < 6)
        return null;
    const basic = fitBasic(mask, w, h, refine);
    if (fits(basic))
        return basic;
    const round = basic.kind === 'superellipse' && basic.exponent < 2
        ? fitBasic(mask, w, h, refine, EXPONENTS.filter(n => n >= 2)) : basic;
    return fitRipple(mask, w, h, round) ?? (basic.fit >= PEER_FIT ? basic : null);
}

export function dilated(mask, w, h, steps) {
    let out = mask;
    for (let k = 0; k < steps; k++) {
        const from = out;
        out = from.map((v, i) => {
            const x = i % w;
            return v || (x > 0 && from[i - 1]) || (x < w - 1 && from[i + 1]) || (i >= w && from[i - w]) || (i < w * (h - 1) && from[i + w])
                ? 1 : 0;
        });
    }
    return out;
}

export function sameShape(a, b) {
    return [a.cx - b.cx, a.cy - b.cy, a.rx - b.rx, a.ry - b.ry].every(d => Math.abs(d) <= 1.5);
}

export function alongOutline(mask, shape, w, h) {
    let edge = 0, on = 0;
    for (let y = mask.y1; y <= mask.y2; y++) {
        for (let x = mask.x1; x <= mask.x2; x++) {
            const i = y * w + x;
            if (!mask.data[i])
                continue;
            if (x > 0 && x < w - 1 && y > 0 && y < h - 1 && mask.data[i - 1] && mask.data[i + 1] && mask.data[i - w] && mask.data[i + w])
                continue;
            edge++;
            if (Math.abs(shapeDistance(shape, x + 0.5, y + 0.5)) < BAND)
                on++;
        }
    }
    return edge ? on / edge : 0;
}
