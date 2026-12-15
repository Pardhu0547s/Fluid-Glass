// Icon analysis: the symbol layer, the part of an icon drawn on top of its plates.
import { apart, fineAreas } from './colorAreas.js';
import { oklab, plateColor, smoothstep } from './colorFit.js';
import { shapeDistance } from './shapeFit.js';
import { BAND, GROUND_NEAR, SYMBOL_LOW } from './tuning.js';

const SYMBOL_HIGH = 0.11;
const TONE_STEP = 0.5;
const DETAIL_DIM = 0.45;
const TONE_GROUPS = 6;
const GRADIENT_SPREAD = 0.15;
const GRADIENT_TAIL = 0.05;
const TONE_LEVELS = 8;
const TONE_FULL = 0.3;
const TONE_SEEN = 0.2;
const TONE_ORDER = 0.12;
const PIECE_SHARE = 0.4;
const PIECE_MIN = 0.08;
const PIECE_APART = 0.07;
const REGION_MIN = 0.002;
const THICK = 0.4;
const GROUND_SHARE = 0.02;
const GROUND_EDGE = 0.015;
const GROUND_CLOSEST = 0.05;
const GROUND_BREADTH = 3;
const SHADOW_ALPHA = 0.6;
const SHADOW_LIGHTNESS = 0.3;
const EDGE_BAND = 0.09;
const EDGE_INSIDE = 0.8;
const EDGE_EVEN = 1.2;
const SEAM_STEP = 0.02;
const SEAM_MIN = 12;
const FADE_DEPTH = 2;
const FADE_GAMMA = 0.6;
const GLOSS_MIN = 0.05;
const GLOSS_MAX = 0.6;
const GLOSS_NEAR = 0.03;
const VEIL_MAX = 0.35;
const VEIL_MIN = 40;
const VEIL_NEAR = 0.04;
const VEIL_SPREAD = 0.08;
const STROKE_LOW = 0.6;
const STROKE_MIN = 3;
const FADE_CLOSEST = 0.05;
const REACH = [1, 2, 4, 8, 16, 32, 64];
const SURFACE_STEP = 0.012;

export function withoutPlates(plates, leftOut) {
    const index = [];
    const out = [];
    plates.forEach((plate, k) => {
        index[k] = -1;
        if (leftOut(plate) || (plate.parent >= 0 && index[plate.parent] < 0))
            return;
        index[k] = out.length;
        out.push({ ...plate, parent: plate.parent < 0 ? -1 : index[plate.parent] });
    });
    return out;
}

export function piecesOf(own, counts, most, labels, lab) {
    const big = [...counts].filter(([label, count]) => label >= 0 && count >= most * PIECE_SHARE && count >= own.length * PIECE_MIN)
        .map(([label]) => label);
    if (big.length < 3)
        return [];
    const sums = new Map(big.map(label => [label, [0, 0, 0]]));
    for (const i of own) {
        const sum = sums.get(labels[i]);
        if (sum)
            for (let c = 0; c < 3; c++)
                sum[c] += lab[i * 3 + c];
    }
    const colors = big.map(label => sums.get(label).map(v => v / counts.get(label)));
    const distinct = [];
    for (const c of colors) {
        if (distinct.every(d => Math.hypot(c[0] - d[0], c[1] - d[1], c[2] - d[2]) >= PIECE_APART))
            distinct.push(c);
    }
    return distinct.length >= 3 ? colors : [];
}

function segmentDistance(c, p, q) {
    const v = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const len2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
    const t = len2 > 0 ? Math.min(Math.max(((c[0] - p[0]) * v[0] + (c[1] - p[1]) * v[1] + (c[2] - p[2]) * v[2]) / len2, 0), 1) : 0;
    return Math.hypot(c[0] - p[0] - v[0] * t, c[1] - p[1] - v[1] * t, c[2] - p[2] - v[2] * t);
}

// The symbol layer is built in phases over one shared state object `c`
// (pixels, plate ownership, regions, then per-pixel results); each phase
// adds the fields it computes.
export function symbolLayer(plates, analysisWidth, pixels) {
    const c = readPixels(plates, analysisWidth, pixels);
    c.regions = regionsOf(c.lab, c.opaque, c.owner, c.depth, c.w, c.h, c.s);
    c.region = c.regions.region;
    c.list = c.regions.list;
    classifyRegions(c);
    growGround(c);
    regionShades(c);
    referenceColors(c);
    rawDistances(c);
    regionStrengths(c);
    dropVeils(c);
    c.like = glossed(c.list, c.main, c.regions, c.w, c.h);
    smoothAreas(c);
    strokes(c);
    coverage(c);
    fadeRings(c);
    pieceCover(c);
    tints(c);
    return finish(c);
}

const colorDistance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const plainPlate = (c, k) => k >= 0 && c.plates[k].plain;
const isBroad = (c, r) => r.count / Math.max(r.count - r.interior, 1) * c.s >= GROUND_BREADTH;
const quantile = (values, q) => values.sort((a, b) => a - b)[Math.floor((values.length - 1) * q)];

// Pixels in Oklab, and which plate (if any) each pixel lies on.
function readPixels(plates, analysisWidth, pixels) {
    const { width: w, height: h, data } = pixels;
    const n = w * h;
    const s = analysisWidth / w;
    const lab = new Float32Array(n * 3);
    const alpha = new Float32Array(n);
    const opaque = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
        oklab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2], lab, i * 3);
        alpha[i] = data[i * 4 + 3] / 255;
        opaque[i] = alpha[i] >= 0.5 ? 1 : 0;
    }
    const owner = new Int32Array(n).fill(-1);
    const depth = new Float32Array(n);
    const nearby = new Map();
    for (let i = 0; i < n; i++) {
        const x = (i % w + 0.5) * s, y = (Math.floor(i / w) + 0.5) * s;
        for (let k = plates.length - 1; k >= 0; k--) {
            const d = shapeDistance(plates[k].shape, x, y) / s;
            if (d < 0 && owner[i] < 0) {
                owner[i] = k;
                depth[i] = d;
            }
            else if (Math.abs(d) < 1.5) {
                nearby.set(i, [...nearby.get(i) ?? [], k]);
            }
        }
    }
    return { plates, w, h, n, s, lab, alpha, opaque, owner, depth, nearby };
}

// Each plate's main region, and which regions are edges, decided, ground.
function classifyRegions(c) {
    const { plates, w, n, s, lab, owner, depth, regions, region, list } = c;
    const own = plates.map(() => 0), band = plates.map(() => 0);
    const matching = new Float64Array(list.length);
    const lighter = new Float64Array(list.length);
    const fit = [0, 0, 0];
    for (let i = 0; i < n; i++) {
        const k = owner[i], j = region[i];
        if (j < 0 || k < 0)
            continue;
        plateColor(plates[k], (i % w + 0.5) * s, (Math.floor(i / w) + 0.5) * s, fit);
        if (colorDistance(lab.subarray(i * 3, i * 3 + 3), fit) < Math.max(SYMBOL_LOW, plates[k].noise * 3))
            matching[j]++;
        if (regions.inner[i])
            lighter[j] += lab[i * 3] - fit[0];
    }
    const main = plates.map(() => -1);
    list.forEach((r, j) => {
        if (r.owner < 0)
            return;
        own[r.owner] += r.count;
        band[r.owner] += r.band;
        if (main[r.owner] < 0 || matching[j] > matching[main[r.owner]])
            main[r.owner] = j;
    });
    const rim = new Float64Array(list.length);
    const deep = new Float64Array(list.length), deep2 = new Float64Array(list.length);
    const bandOf = (k) => Math.max(1.5, Math.min(plates[k].shape.rx, plates[k].shape.ry) * EDGE_BAND);
    for (let i = 0; i < n; i++) {
        const k = owner[i], j = region[i];
        if (j < 0 || k < 0)
            continue;
        if (-depth[i] * s < bandOf(k))
            rim[j]++;
        deep[j] -= depth[i] * s;
        deep2[j] += (depth[i] * s) ** 2;
    }
    const even = (r, j) => {
        const mean = deep[j] / r.count;
        return !isBroad(c, r) && mean < bandOf(r.owner) * 2 && deep2[j] / r.count - mean * mean < EDGE_EVEN ** 2 &&
            r.count >= plates[r.owner].shape.rx + plates[r.owner].shape.ry;
    };
    const pending = new Map();
    list.forEach((r, j) => {
        const plain = plainPlate(c, r.owner);
        r.edge = plain && j !== main[r.owner] && (rim[j] >= r.count * EDGE_INSIDE || even(r, j));
        r.decided = plain && !r.edge && r.count >= n * REGION_MIN && r.interior >= Math.max(8, r.count * THICK);
        r.ground = plain && j === main[r.owner];
        if (r.decided && !r.ground && isBroad(c, r) && r.count >= own[r.owner] * GROUND_SHARE && r.band >= band[r.owner] * GROUND_EDGE)
            pending.set(j, []);
    });
    Object.assign(c, { main, lighter, pending });
}

// Grow the ground: broad regions close in colour to a plate's surface, or
// joined to it without a visible seam, are surface too.
function growGround(c) {
    const { plates, w, n, lab, regions, region, list, pending } = c;
    for (let i = 0; i < n; i++) {
        if (regions.inner[i])
            pending.get(region[i])?.push(i);
    }
    for (let grown = true; grown;) {
        grown = false;
        for (const [j, inside] of pending) {
            const surface = list.filter(r => r.ground && r.owner === list[j].owner);
            const near = inside.map(i => Math.min(...surface.map(r => colorDistance(lab.subarray(i * 3, i * 3 + 3), r.color))))
                .sort((a, b) => a - b)[Math.floor(inside.length * GROUND_CLOSEST)];
            if (!(near < GROUND_NEAR))
                continue;
            list[j].ground = grown = true;
            pending.delete(j);
        }
    }
    const surfaces = list.filter(r => r.ground);
    const closest = new Map();
    list.forEach((r, j) => {
        if (r.decided && !r.ground && isBroad(c, r))
            closest.set(j, []);
    });
    for (let i = 0; i < n; i++) {
        if (regions.inner[i])
            closest.get(region[i])?.push(i);
    }
    for (const [j, inside] of closest) {
        const r = list[j], surface = surfaces.filter(g => g.owner === r.owner);
        const near = inside.map(i => Math.min(...surface.map(g => colorDistance(lab.subarray(i * 3, i * 3 + 3), g.color))))
            .sort((a, b) => a - b)[Math.floor(inside.length / 2)];
        if (near < Math.max(SYMBOL_LOW, plates[r.owner].noise * 3))
            r.ground = true;
    }
    const seams = new Map();
    for (let i = 0; i < n; i++) {
        const j = region[i];
        if (j < 0)
            continue;
        for (const k of [i % w + 1 < w ? i + 1 : -1, i + w < n ? i + w : -1]) {
            if (k < 0 || region[k] < 0 || region[k] === j)
                continue;
            const key = Math.min(j, region[k]) * list.length + Math.max(j, region[k]);
            if (!seams.has(key))
                seams.set(key, []);
            seams.get(key).push(apart(lab, i, k));
        }
    }
    const seamless = [...seams].filter(([, steps]) => steps.length >= SEAM_MIN &&
        steps.sort((a, b) => a - b)[Math.floor(steps.length / 2)] < SEAM_STEP).map(([key]) => key);
    for (let grown = true; grown;) {
        grown = false;
        for (const key of seamless) {
            const a = list[Math.floor(key / list.length)], b = list[key % list.length];
            if (a.owner !== b.owner || a.ground === b.ground)
                continue;
            const r = a.ground ? b : a;
            if (r.decided && isBroad(c, r))
                r.ground = grown = true;
        }
    }
}

// How much lighter or darker each region is than its plate's main region.
function regionShades(c) {
    const { plates, list, main, lighter } = c;
    const step = (k) => Math.max(SURFACE_STEP, plates[k].noise * 2);
    const lift = (j) => (list[j].interior ? lighter[j] / list[j].interior : 0);
    c.shades = list.map((r, j) => {
        if (!plainPlate(c, r.owner))
            return 0;
        const d = lift(j) - lift(main[r.owner]);
        return Math.sign(d) * Math.max(Math.abs(d) - step(r.owner), 0);
    });
}

// The surface colour each pixel is compared with, and how far it must be.
function referenceColors(c) {
    const { plates, w, h, n, s, lab, owner, regions, region, list, shades } = c;
    const ref = new Float32Array(n * 3);
    const refShade = new Float32Array(n);
    const low = new Float32Array(n);
    const fit = [0, 0, 0];
    plates.forEach((plate, k) => {
        if (!plate.plain)
            return;
        const surface = new Float32Array(n * 5);
        for (let i = 0; i < n; i++) {
            const r = region[i] >= 0 ? list[region[i]] : null;
            if (owner[i] !== k || !r?.ground || !regions.inner[i])
                continue;
            surface.set([lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2], shades[region[i]], 1], i * 5);
        }
        const wanted = Uint8Array.from(owner, o => (o === k ? 1 : 0));
        const around = localMeans(surface, wanted, w, h, 5, REACH.map(radius => Math.max(1, Math.round(radius / s))));
        for (let i = 0; i < n; i++) {
            if (!wanted[i])
                continue;
            const inside = region[i] >= 0 && list[region[i]].ground && regions.inner[i];
            low[i] = Math.max(inside ? SYMBOL_HIGH : SYMBOL_LOW, plate.noise * 3);
            if (around[i * 5 + 4] > 0) {
                ref.set(around.subarray(i * 5, i * 5 + 3), i * 3);
                refShade[i] = around[i * 5 + 3];
            }
            else {
                ref.set(plateColor(plate, (i % w + 0.5) * s, (Math.floor(i / w) + 0.5) * s, fit), i * 3);
            }
        }
    });
    Object.assign(c, { ref, refShade, low });
}

// Each pixel's colour distance from its surface (Infinity off the plain plates).
function rawDistances(c) {
    const { plates, w, n, s, lab, owner, depth, nearby, ref } = c;
    const raw = new Float32Array(n);
    const other = [0, 0, 0];
    for (let i = 0; i < n; i++) {
        const k = owner[i];
        if (!plainPlate(c, k)) {
            raw[i] = Infinity;
            continue;
        }
        if (depth[i] > -1.2 && plates[k].parent < 0)
            continue;
        const color = lab.subarray(i * 3, i * 3 + 3), at = Array.from(ref.subarray(i * 3, i * 3 + 3));
        let d = colorDistance(color, at);
        for (const j of nearby.get(i) ?? []) {
            if (j === k || !plates[j].plain)
                continue;
            d = Math.min(d, segmentDistance(color, at, plateColor(plates[j], (i % w + 0.5) * s, (Math.floor(i / w) + 0.5) * s, other)));
        }
        raw[i] = d;
    }
    c.raw = raw;
}

// Which decided regions stand out from their surface, and how strongly.
function regionStrengths(c) {
    const { plates, n, region, list, raw } = c;
    const distances = list.map(r => (r.decided && !r.ground ? [] : null));
    for (let i = 0; i < n; i++) {
        const j = region[i];
        if (j >= 0 && raw[i] !== Infinity)
            distances[j]?.push(raw[i]);
    }
    list.forEach((r, j) => {
        const d = distances[j]?.sort((a, b) => a - b);
        if (!d)
            return;
        const lo = Math.max(SYMBOL_LOW, plates[r.owner].noise * 3);
        r.decided = d.length > 0 && d[Math.floor(d.length * FADE_CLOSEST)] >= lo;
        r.fades = !r.decided;
        if (!r.decided)
            return;
        r.contrast = d[Math.floor(d.length / 2)];
        r.strength = smoothstep(lo * 0.8, lo * 1.3, r.contrast);
    });
}

// A region that is the surface under an even white or black veil is not a
// symbol; and fading regions need a larger distance to count.
function dropVeils(c) {
    const { n, s, lab, regions, region, list, ref, low, raw } = c;
    const veiled = list.map(() => []);
    for (let i = 0; i < n; i++) {
        const r = region[i] >= 0 ? list[region[i]] : null;
        if (r?.decided && r.strength > 0 && regions.inner[i] && raw[i] !== Infinity && isBroad(c, r))
            veiled[region[i]].push(i);
    }
    veiled.forEach((inside, j) => {
        if (inside.length < VEIL_MIN / (s * s))
            return;
        const white = quantile(inside.map(i => lab[i * 3] - ref[i * 3]), 0.5) > 0;
        const alpha = quantile(inside.map(i => (white ? (lab[i * 3] - ref[i * 3]) / (1 - ref[i * 3]) : 1 - lab[i * 3] / ref[i * 3])), 0.5);
        if (alpha < GLOSS_MIN || alpha > VEIL_MAX)
            return;
        const off = quantile(inside.map(i => Math.hypot(lab[i * 3] - (ref[i * 3] + ((white ? 1 : 0) - ref[i * 3]) * alpha), lab[i * 3 + 1] - ref[i * 3 + 1] * (1 - alpha), lab[i * 3 + 2] - ref[i * 3 + 2] * (1 - alpha))), 0.75);
        const spread = Math.max(...[0, 1, 2].map(ch => {
            const values = inside.map(i => ref[i * 3 + ch]);
            return quantile(values, 0.9) - quantile(values, 0.1);
        }));
        if (off < VEIL_NEAR && spread >= VEIL_SPREAD)
            list[j].strength = 0;
    });
    for (let i = 0; i < n; i++) {
        if (region[i] >= 0 && list[region[i]].fades)
            low[i] = Math.max(low[i], SYMBOL_HIGH);
    }
}

// True when the pixels of `group` change into their neighbours (those
// `rest` accepts) without a visible step: a smooth shading, not a mark.
function stepless(c, group, rest) {
    const { w, n, lab, region, list } = c;
    const steps = [];
    for (const i of group) {
        const r = region[i], x = i % w;
        if (r < 0 || list[r].ground || !(list[r].decided || list[r].fades))
            continue;
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
            if (j >= 0 && j < n && region[j] === r && rest(j))
                steps.push(apart(lab, i, j));
        }
    }
    return steps.length >= SEAM_MIN && steps.sort((a, b) => a - b)[Math.floor(steps.length / 2)] < SEAM_STEP;
}

// Pixels in fading regions that are far from the surface only through a
// smooth shading.
function smoothAreas(c) {
    const { w, n, region, list, low, raw } = c;
    const smooth = new Uint8Array(n);
    const far = (i) => region[i] >= 0 && list[region[i]].fades && raw[i] !== Infinity && raw[i] > low[i];
    const seen = new Uint8Array(n);
    for (let start = 0; start < n; start++) {
        if (seen[start] || !far(start))
            continue;
        const group = [start];
        seen[start] = 1;
        for (let g = 0; g < group.length; g++) {
            const i = group[g], x = i % w;
            for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
                if (j >= 0 && j < n && !seen[j] && region[j] === region[i] && far(j)) {
                    seen[j] = 1;
                    group.push(j);
                }
            }
        }
        if (group.length < list[region[start]].count / 2 && stepless(c, group, j => !far(j)))
            for (const i of group)
                smooth[i] = 1;
    }
    c.smooth = smooth;
}

// Thin marks drawn across regions (strokes), with their strength.
function strokes(c) {
    const { w, n, s, lab, owner, region, list, low, raw, like } = c;
    const stroke = new Float32Array(n).fill(-1);
    const out = Float32Array.from(raw, (d, i) => {
        const r = region[i] >= 0 ? list[region[i]] : null;
        return r?.decided && !r.ground ? Math.min(d, colorDistance(lab.subarray(i * 3, i * 3 + 3), r.color)) : d;
    });
    const loose = (i) => {
        const r = region[i] >= 0 ? list[region[i]] : null;
        return out[i] !== Infinity && out[i] > low[i] * STROKE_LOW && !r?.edge && !(r?.decided && !r.ground && r.strength >= 0.5) &&
            like[region[i]] < 0;
    };
    const seen = new Uint8Array(n);
    for (let start = 0; start < n; start++) {
        if (seen[start] || !loose(start))
            continue;
        const group = [start];
        seen[start] = 1;
        for (let g = 0; g < group.length; g++) {
            const i = group[g], x = i % w;
            for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
                if (j >= 0 && j < n && !seen[j] && owner[j] === owner[i] && loose(j)) {
                    seen[j] = 1;
                    group.push(j);
                }
            }
        }
        if (group.length * s * s < STROKE_MIN || stepless(c, group, j => !seen[j]))
            continue;
        const d = group.map(i => out[i]).sort((a, b) => a - b);
        const typical = d[Math.floor(d.length * 0.75)];
        const lo = low[group[0]];
        const strength = smoothstep(lo * 0.8, lo * 1.3, typical);
        for (const i of group)
            stroke[i] = strength * Math.min(out[i] / typical, 1);
    }
    c.stroke = stroke;
}

// How much of each pixel is symbol (0..1).
function coverage(c) {
    const { w, h, n, s, lab, alpha, owner, regions, region, list, ref, low, raw, like, smooth, stroke } = c;
    const reach = Math.max(1, Math.ceil(1 / s));
    const cover = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        const d = raw[i];
        if (d === Infinity) {
            cover[i] = owner[i] < 0 && alpha[i] < SHADOW_ALPHA && lab[i * 3] < SHADOW_LIGHTNESS ? 0 : 1;
            continue;
        }
        const r = region[i] >= 0 ? list[region[i]] : null;
        if (r?.edge || smooth[i])
            continue;
        if (r && like[region[i]] >= 0) {
            cover[i] = list[like[region[i]]].strength;
            continue;
        }
        if (stroke[i] >= 0) {
            cover[i] = stroke[i];
            continue;
        }
        if (r?.decided && !r.ground) {
            cover[i] = regions.inner[i] ? r.strength : r.strength * Math.min(d / Math.max(r.contrast, 1e-3), 1);
            continue;
        }
        if (!(d > low[i]))
            continue;
        const x = i % w, y = Math.floor(i / w);
        const dx = lab[i * 3] - ref[i * 3], dy = lab[i * 3 + 1] - ref[i * 3 + 1], dz = lab[i * 3 + 2] - ref[i * 3 + 2];
        let full = d;
        for (let v = Math.max(0, y - reach); v <= Math.min(h - 1, y + reach); v++) {
            for (let u = Math.max(0, x - reach); u <= Math.min(w - 1, x + reach); u++) {
                const j = v * w + u;
                if (raw[j] === Infinity || !(raw[j] > full) || owner[j] !== owner[i])
                    continue;
                const ex = lab[j * 3] - ref[i * 3], ey = lab[j * 3 + 1] - ref[i * 3 + 1], ez = lab[j * 3 + 2] - ref[i * 3 + 2];
                const dot = dx * ex + dy * ey + dz * ez;
                if (dot > 0.9 * d * Math.hypot(ex, ey, ez))
                    full = raw[j];
            }
        }
        full = Math.max(full, low[i] + SYMBOL_HIGH - SYMBOL_LOW);
        cover[i] = Math.min(Math.max((d - low[i]) / (full - low[i]), 0), 1);
    }
    c.cover = cover;
}

// Rings of symbol colour along a plate's edge are its rim, not a symbol:
// fade them out.
function fadeRings(c) {
    const { plates, n, s, lab, owner, depth, ref, cover } = c;
    plates.forEach((plate, k) => {
        if (!plate.plain)
            return;
        const deepest = Math.max(6, Math.min(plate.shape.rx, plate.shape.ry) * 0.15) / s;
        const bins = Math.ceil(deepest * 2);
        const total = new Float64Array(bins), marked = new Float64Array(bins), means = new Float64Array(bins * 3);
        for (let i = 0; i < n; i++) {
            if (owner[i] !== k || -depth[i] >= deepest)
                continue;
            const b = Math.floor(-depth[i] * 2);
            total[b]++;
            if (cover[i] <= 0.5)
                continue;
            marked[b]++;
            for (let ch = 0; ch < 3; ch++)
                means[b * 3 + ch] += lab[i * 3 + ch];
        }
        const ring = (b) => b >= 0 && b < bins && total[b] >= 20 / s && marked[b] > total[b] * 0.6;
        const spread = Math.ceil(1 / s);
        for (let i = 0; i < n; i++) {
            if (owner[i] !== k || -depth[i] >= deepest || !cover[i])
                continue;
            const b = Math.floor(-depth[i] * 2);
            let r = -1;
            for (let o = 0; o <= spread * 2 && r < 0; o++) {
                if (ring(b - o))
                    r = b - o;
                else if (ring(b + o))
                    r = b + o;
            }
            if (r < 0)
                continue;
            const mean = [means[r * 3] / marked[r], means[r * 3 + 1] / marked[r], means[r * 3 + 2] / marked[r]];
            const d = segmentDistance(lab.subarray(i * 3, i * 3 + 3), Array.from(ref.subarray(i * 3, i * 3 + 3)), mean);
            cover[i] *= smoothstep(0.04, 0.1, d);
        }
    });
}

// Pixels in one of a plate's distinct colour pieces are symbol.
function pieceCover(c) {
    const { plates, n, lab, owner, depth, raw, cover } = c;
    for (let i = 0; i < n; i++) {
        const k = owner[i];
        if (k < 0 || raw[i] === Infinity || !plates[k].pieces.length || (depth[i] > -1.2 && plates[k].parent < 0))
            continue;
        const nearest = Math.min(...plates[k].pieces.map(p => colorDistance(lab.subarray(i * 3, i * 3 + 3), p)));
        cover[i] = Math.max(cover[i], 1 - smoothstep(0.03, 0.07, nearest));
    }
}

// The symbol's own colour at each pixel, with the surface taken out.
function tints(c) {
    const { n, lab, regions, region, list, ref, raw, like, cover } = c;
    const symbolic = new Float64Array(list.length);
    for (let i = 0; i < n; i++) {
        if (region[i] >= 0)
            symbolic[region[i]] += cover[i];
    }
    const big = (j) => list[j].count >= n * REGION_MIN && symbolic[j] >= list[j].count * 0.5;
    const gradients = gradientsOf(regions, lab, big);
    const tint = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
        const j = region[i];
        if (j >= 0 && like[j] >= 0) {
            tint.set(list[like[j]].color, i * 3);
        }
        else if (gradients.has(j)) {
            tint.set(lab.subarray(i * 3, i * 3 + 3), i * 3);
        }
        else if (j >= 0 && big(j)) {
            tint.set(list[j].color, i * 3);
        }
        else if (raw[i] === Infinity || cover[i] <= 0) {
            tint.set(lab.subarray(i * 3, i * 3 + 3), i * 3);
        }
        else {
            for (let ch = 0; ch < 3; ch++)
                tint[i * 3 + ch] = ref[i * 3 + ch] + (lab[i * 3 + ch] - ref[i * 3 + ch]) / Math.max(cover[i], 0.25);
        }
    }
    Object.assign(c, { big, gradients, tint });
}

// The tone mapping between the symbol's big parts (from where they touch).
function toneOf(c) {
    const { w, h, n, lab, region, list, big } = c;
    const touching = new Map();
    for (let i = 0; i < n; i++) {
        const j = region[i];
        if (j < 0 || !big(j))
            continue;
        const x = i % w, y = (i - x) / w;
        for (const [dx, dy] of [[1, 0], [2, 0], [0, 1], [0, 2]]) {
            if (x + dx >= w || y + dy >= h)
                continue;
            const k = region[i + dy * w + dx];
            if (k < 0 || k === j || !big(k))
                continue;
            if (apart(lab, i, i + dy * w + dx) < colorDistance(list[j].color, list[k].color) * TONE_STEP)
                continue;
            const key = Math.min(j, k) * list.length + Math.max(j, k);
            touching.set(key, (touching.get(key) ?? 0) + 1);
        }
    }
    const edges = [...touching].map(([key, length]) => [list[Math.floor(key / list.length)].color, list[key % list.length].color, length]);
    return symbolTone(list.filter((_, j) => big(j)), edges);
}

function finish(c) {
    const { n, s, lab, alpha, owner, depth, region, list, shades, refShade, cover, gradients, tint } = c;
    const tone = toneOf(c);
    const symbol = new Float32Array(n);
    const intensity = new Float32Array(n);
    const surface = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        const seen = owner[i] >= 0 && -depth[i] * s >= FADE_DEPTH ? alpha[i] ** FADE_GAMMA : alpha[i];
        symbol[i] = seen * cover[i];
        const gradient = gradients.get(region[i]);
        intensity[i] = tone ? tone(tint.subarray(i * 3, i * 3 + 3)) : gradient ? 1 - DETAIL_DIM * (1 - gradient(lab, i)) : 1;
        const k = owner[i];
        if (!plainPlate(c, k))
            continue;
        const r = region[i] >= 0 ? list[region[i]] : null;
        surface[i] = r?.edge ? 0 : r?.decided && r.strength < 0.5 && cover[i] < 0.5 ? shades[region[i]] : refShade[i];
    }
    return { symbol, intensity, surface };
}

function glossed(list, main, regions, w, h) {
    const like = list.map(() => -1);
    const near = new Map();
    const { region } = regions;
    for (let i = 0; i < w * h; i++) {
        const a = region[i];
        if (a < 0)
            continue;
        const x = i % w;
        for (const j of [x + 1 < w ? i + 1 : -1, x + 2 < w ? i + 2 : -1, i + w, i + 2 * w]) {
            const b = j < w * h && j >= 0 ? region[j] : -1;
            if (b < 0 || b === a)
                continue;
            if (!near.has(a))
                near.set(a, new Set());
            if (!near.has(b))
                near.set(b, new Set());
            near.get(a).add(b);
            near.get(b).add(a);
        }
    }
    const symbol = (r) => r.decided && !r.ground && r.strength >= 0.5;
    list.forEach((y, j) => {
        if (symbol(y) || y.edge || y.owner < 0 || main[y.owner] < 0 || y.count < 8)
            return;
        const ground = list[main[y.owner]].color;
        for (const k of near.get(j) ?? []) {
            const over = list[k];
            if (!over.ground || k === main[y.owner])
                continue;
            const white = over.color[0] > ground[0];
            const alpha = white ? (over.color[0] - ground[0]) / (1 - ground[0]) : (ground[0] - over.color[0]) / ground[0];
            if (alpha < GLOSS_MIN || alpha > GLOSS_MAX)
                continue;
            const to = white ? [1, 0, 0] : [0, 0, 0];
            for (const m of near.get(j) ?? []) {
                const under = list[m];
                if (!symbol(under))
                    continue;
                const expected = under.color.map((v, c) => v + (to[c] - v) * alpha);
                if (Math.hypot(...expected.map((v, c) => v - y.color[c])) < GLOSS_NEAR)
                    like[j] = m;
            }
        }
    });
    return like;
}

function gradientsOf(regions, lab, big) {
    const inside = new Map();
    regions.region.forEach((j, i) => {
        if (j < 0 || !regions.inner[i] || !big(j))
            return;
        if (!inside.has(j))
            inside.set(j, []);
        inside.get(j).push(i);
    });
    const out = new Map();
    for (const [j, pixels] of inside) {
        if (pixels.length < 8)
            continue;
        const mean = [0, 1, 2].map(c => pixels.reduce((sum, i) => sum + lab[i * 3 + c], 0) / pixels.length);
        let axis = [1, 0, 0];
        for (let round = 0; round < 12; round++) {
            const next = [0, 0, 0];
            for (const i of pixels) {
                const v0 = lab[i * 3] - mean[0], v1 = lab[i * 3 + 1] - mean[1], v2 = lab[i * 3 + 2] - mean[2];
                const dot = v0 * axis[0] + v1 * axis[1] + v2 * axis[2];
                next[0] += v0 * dot;
                next[1] += v1 * dot;
                next[2] += v2 * dot;
            }
            const len = Math.hypot(...next);
            if (len < 1e-9)
                break;
            axis = next.map(v => v / len);
        }
        if (axis[0] < 0)
            axis = axis.map(v => -v);
        const along = (data, i) => (data[i * 3] - mean[0]) * axis[0] + (data[i * 3 + 1] - mean[1]) * axis[1] + (data[i * 3 + 2] - mean[2]) * axis[2];
        const sorted = pixels.map(i => along(lab, i)).sort((a, b) => a - b);
        const lo = sorted[Math.floor((sorted.length - 1) * GRADIENT_TAIL)];
        const hi = sorted[Math.floor((sorted.length - 1) * (1 - GRADIENT_TAIL))];
        if (hi - lo < GRADIENT_SPREAD)
            continue;
        out.set(j, (data, i) => Math.min(Math.max((along(data, i) - lo) / (hi - lo), 0), 1));
    }
    return out;
}

function regionsOf(lab, opaque, owner, depth, w, h, s) {
    const labels = fineAreas(lab, opaque, w, h, 1 / (s * s));
    const n = w * h;
    const region = new Int32Array(n).fill(-1);
    const keys = new Map();
    const list = [];
    for (let i = 0; i < n; i++) {
        if (labels[i] < 0)
            continue;
        const key = `${labels[i]}/${owner[i]}`;
        let j = keys.get(key);
        if (j === undefined) {
            j = list.length;
            keys.set(key, j);
            list.push({
                owner: owner[i], count: 0, interior: 0, color: [0, 0, 0], band: 0, ground: false, strength: 0, contrast: 0,
                decided: false, fades: false, edge: false
            });
        }
        region[i] = j;
    }
    const inner = new Uint8Array(n);
    const pixels = list.map(() => []), inside = list.map(() => []);
    for (let i = 0; i < n; i++) {
        const j = region[i];
        if (j < 0)
            continue;
        const r = list[j];
        const x = i % w, y = (i - x) / w;
        r.count++;
        pixels[j].push(i);
        if (r.owner >= 0 && -depth[i] * s < BAND)
            r.band++;
        if (x > 0 && x < w - 1 && y > 0 && y < h - 1 && region[i - 1] === j && region[i + 1] === j && region[i - w] === j &&
            region[i + w] === j) {
            inner[i] = 1;
            r.interior++;
            inside[j].push(i);
        }
    }
    list.forEach((r, j) => {
        const from = inside[j].length ? inside[j] : pixels[j];
        const middle = from.sort((a, b) => lab[a * 3] - lab[b * 3])[Math.floor(from.length / 2)];
        r.color = Array.from(lab.subarray(middle * 3, middle * 3 + 3));
    });
    return { region, inner, list };
}

function localMeans(values, wanted, w, h, channels, radii) {
    const W = w + 1;
    const table = new Float64Array(W * (h + 1) * channels);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            for (let c = 0; c < channels; c++) {
                table[((y + 1) * W + x + 1) * channels + c] = values[(y * w + x) * channels + c] +
                    table[(y * W + x + 1) * channels + c] + table[((y + 1) * W + x) * channels + c] - table[(y * W + x) * channels + c];
            }
        }
    }
    const sum = (x1, y1, x2, y2, c) => table[(y2 * W + x2) * channels + c] -
        table[(y1 * W + x2) * channels + c] - table[(y2 * W + x1) * channels + c] + table[(y1 * W + x1) * channels + c];
    const out = new Float32Array(w * h * channels);
    const weight = channels - 1;
    const totals = new Float64Array(channels);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            if (!wanted[y * w + x])
                continue;
            totals.fill(0);
            for (const r of radii) {
                const x1 = Math.max(x - r, 0), y1 = Math.max(y - r, 0), x2 = Math.min(x + r + 1, w), y2 = Math.min(y + r + 1, h);
                const area = (x2 - x1) * (y2 - y1);
                for (let c = 0; c < channels; c++)
                    totals[c] += sum(x1, y1, x2, y2, c) / area;
            }
            if (!totals[weight])
                continue;
            const at = (y * w + x) * channels;
            for (let c = 0; c < weight; c++)
                out[at + c] = totals[c] / totals[weight];
            out[at + weight] = totals[weight];
        }
    }
    return out;
}

function symbolTone(parts, edges) {
    const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const groups = [];
    for (const r of [...parts].sort((a, b) => b.count - a.count)) {
        const near = groups.find(g => distance(g.color, r.color) < PIECE_APART);
        if (near) {
            near.color = near.color.map((v, c) => (v * near.count + r.color[c] * r.count) / (near.count + r.count));
            near.count += r.count;
        }
        else {
            groups.push({ color: [...r.color], count: r.count });
        }
    }
    groups.sort((a, b) => b.count - a.count);
    const kept = groups.slice(0, TONE_GROUPS);
    if (kept.length < 2)
        return null;
    const nearest = (c) => {
        let best = 0;
        kept.forEach((g, k) => {
            if (distance(g.color, c) < distance(kept[best].color, c))
                best = k;
        });
        return best;
    };
    const meet = new Map();
    for (const [a, b, length] of edges) {
        const p = nearest(a), q = nearest(b);
        if (p === q)
            continue;
        const key = Math.min(p, q) * TONE_GROUPS + Math.max(p, q);
        meet.set(key, (meet.get(key) ?? 0) + length);
    }
    const pairs = [...meet].map(([key, length]) => {
        const p = Math.floor(key / TONE_GROUPS), q = key % TONE_GROUPS;
        const apart = distance(kept[p].color, kept[q].color);
        return {
            p, q, weight: Math.sqrt(length), want: TONE_SEEN * Math.min(apart / TONE_FULL, 1),
            lighter: Math.sign(kept[p].color[0] - kept[q].color[0])
        };
    });
    if (!pairs.length)
        return null;
    const levels = Array.from({ length: TONE_LEVELS }, (_, k) => 1 - DETAIL_DIM * k / (TONE_LEVELS - 1));
    const order = [];
    kept.forEach((a, p) => kept.forEach((b, q) => {
        if (a.color[0] - b.color[0] >= TONE_ORDER)
            order.push([p, q]);
    }));
    const scoreOf = (strength) => {
        if (order.some(([p, q]) => strength[p] < strength[q]))
            return -Infinity;
        let score = 0;
        for (const { p, q, weight, want, lighter } of pairs) {
            const step = strength[p] - strength[q];
            score += weight * (Math.min(Math.abs(step) / want, 1) + 0.01 * lighter * Math.sign(step));
        }
        return score;
    };
    const lightness = kept.map(g => g.color[0]);
    const lo = Math.min(...lightness), hi = Math.max(...lightness);
    const spread = (k) => Math.round((hi - lightness[k]) / Math.max(hi - lo, 1e-6) * (TONE_LEVELS - 1));
    let best = kept.map(() => 1), bestScore = -Infinity;
    for (const start of [kept.map(() => 0), kept.map((_, k) => spread(k)), kept.map((_, k) => Math.round(spread(k) / 2))]) {
        const steps = start.slice();
        let score = scoreOf(steps.map(k => levels[k]));
        for (let moved = true; moved;) {
            moved = false;
            for (let k = 0; k < kept.length; k++) {
                for (let level = 0; level < TONE_LEVELS; level++) {
                    if (level === steps[k])
                        continue;
                    const tried = steps.slice();
                    tried[k] = level;
                    const value = scoreOf(tried.map(t => levels[t]));
                    if (value > score + 1e-9) {
                        steps[k] = level;
                        score = value;
                        moved = true;
                    }
                }
            }
        }
        if (score > bestScore + 1e-9) {
            best = steps.map(t => levels[t]);
            bestScore = score;
        }
    }
    const known = new Map();
    return c => {
        const key = Math.round(c[0] * 200) * 160000 + Math.round(c[1] * 200 + 200) * 400 + Math.round(c[2] * 200 + 200);
        const cached = known.get(key);
        if (cached !== undefined)
            return cached;
        const a = nearest(c);
        let b = -1;
        kept.forEach((g, k) => {
            if (k !== a && (b < 0 || distance(g.color, c) < distance(kept[b].color, c)))
                b = k;
        });
        const ab = kept[b].color.map((v, i) => v - kept[a].color[i]);
        const len2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
        const u = Math.min(Math.max(((c[0] - kept[a].color[0]) * ab[0] + (c[1] - kept[a].color[1]) * ab[1] +
            (c[2] - kept[a].color[2]) * ab[2]) / Math.max(len2, 1e-9), 0), 0.5);
        const value = best[a] + (best[b] - best[a]) * u;
        known.set(key, value);
        return value;
    };
}
