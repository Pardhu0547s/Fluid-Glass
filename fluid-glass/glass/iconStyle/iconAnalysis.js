// Icon analysis: finds an icon's plates (backgrounds) and returns them with their shapes and colours.
// Colour areas are found in colorAreas.js, shapes fitted in shapeFit.js, colours in colorFit.js,
// and the symbol on top of the plates is built in symbolLayer.js.
import { areas, filled } from './colorAreas.js';
import { fitColor, oklab, plateColor } from './colorFit.js';
import { alongOutline, coverageOf, dilated, fitBasic, fitShape, fits, maskOf, overlap, sameShape, shapeDistance } from './shapeFit.js';
import { piecesOf, symbolLayer, withoutPlates } from './symbolLayer.js';
import { GROUND_NEAR, SYMBOL_LOW } from './tuning.js';

const PLAIN_RMS = 0.035;
const MIN_SURFACE = 0.3;
const MAX_GRAIN = 0.04;
const MIN_PLATE_AREA = 0.04;
const MIN_OPAQUE = 0.85;
const MIN_INNER_SHARE = 0.1;
const PEER_AREA = 0.012;
const PEER_SIZE = 0.3;
const ABSORB_SHARE = 0.7;
const ABSORB_INSIDE = 0.6;
const PIECE_FOREIGN = 0.14;
const ALONG_PARENT = 0.1;

function alike(a, b) {
    const near = (x, y) => Math.abs(x - y) <= PEER_SIZE * Math.max(x, y);
    return near(a.mask.area, b.mask.area) && near(a.shape.rx, b.shape.rx) && near(a.shape.ry, b.shape.ry);
}

export function analyzeIcon(icon) {
    const { width: w, height: h, data } = icon;
    const n = w * h;
    const lab = new Float32Array(n * 3);
    const alpha = new Float32Array(n);
    const opaque = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
        oklab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2], lab, i * 3);
        alpha[i] = data[i * 4 + 3] / 255;
        opaque[i] = alpha[i] >= 0.5 ? 1 : 0;
    }
    const candidates = [];
    const add = (fill, absorbed = false, refine = false) => {
        const mask = maskOf(fill, w, h);
        if (mask.area < n * PEER_AREA)
            return;
        let solid = 0;
        for (let i = 0; i < n; i++)
            solid += fill[i] & opaque[i];
        if (solid < mask.area * MIN_OPAQUE)
            return;
        const shape = fitShape(mask, w, h, refine);
        if (shape)
            candidates.push({ mask, shape, strict: mask.area >= n * MIN_PLATE_AREA && fits(shape), absorbed });
    };
    add(filled(opaque, w, h), false, true);
    const labels = areas(lab, opaque, w, h);
    const sizes = new Map();
    for (let i = 0; i < n; i++) {
        if (labels[i] >= 0)
            sizes.set(labels[i], (sizes.get(labels[i]) ?? 0) + 1);
    }
    const absorbed = (fill) => {
        const mask = maskOf(fill, w, h);
        if (mask.area < n * PEER_AREA || mask.x2 - mask.x1 < 6 || mask.y2 - mask.y1 < 6)
            return null;
        const basic = fitBasic(mask, w, h);
        if (fits(basic))
            return null;
        const inside = new Map();
        for (let i = 0; i < n; i++) {
            if (fill[i] || labels[i] < 0 || coverageOf(basic, i % w, Math.floor(i / w)) <= 0.5)
                continue;
            inside.set(labels[i], (inside.get(labels[i]) ?? 0) + 1);
        }
        const taken = [...inside].filter(([label, count]) => count >= sizes.get(label) * ABSORB_INSIDE).map(([label]) => label);
        const added = taken.reduce((sum, label) => sum + sizes.get(label), 0);
        if (!added || added > mask.area * ABSORB_SHARE)
            return null;
        const out = Uint8Array.from(fill);
        for (let i = 0; i < n; i++) {
            if (taken.includes(labels[i]))
                out[i] = 1;
        }
        return out;
    };
    for (const [label, size] of sizes) {
        if (size < n * PEER_AREA * 0.5)
            continue;
        const area = new Uint8Array(n);
        for (let i = 0; i < n; i++)
            area[i] = labels[i] === label ? 1 : 0;
        const fill = filled(area, w, h);
        add(fill);
        const whole = absorbed(fill);
        if (whole)
            add(filled(whole, w, h), true);
    }
    const platesFrom = (pool) => {
        const sorted = [...pool].sort((a, b) => b.mask.area - a.mask.area);
        const kept = [];
        const parents = [];
        const share = (mask, shape) => {
            let inside = 0;
            for (let i = 0; i < n; i++) {
                if (mask.data[i] && coverageOf(shape, i % w, Math.floor(i / w)) > 0.5)
                    inside++;
            }
            return inside / mask.area;
        };
        const medianOf = (mask, ch) => {
            const values = [];
            for (let i = 0; i < n; i++) {
                if (mask[i] && opaque[i])
                    values.push(lab[i * 3 + ch]);
            }
            return values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
        };
        const placeOf = (c) => {
            if (kept.some(k => overlap(k.shape, c.mask, w, h) > 0.95 || sameShape(k.shape, c.shape)))
                return null;
            const shares = kept.map(k => share(c.mask, k.shape));
            if (shares.some(share => share > 0.1 && share < 0.9))
                return null;
            let parent = -1;
            for (let k = kept.length - 1; k >= 0 && parent < 0; k--) {
                if (shares[k] >= 0.9)
                    parent = k;
            }
            if (parent >= 0) {
                const around = dilated(c.mask.data, w, h, 6).map((v, i) => v & kept[parent].mask.data[i] & (1 - c.mask.data[i]));
                const near = Math.hypot(...[0, 1, 2].map(ch => medianOf(c.mask.data, ch) - medianOf(around, ch)));
                if (near < SYMBOL_LOW || (near < GROUND_NEAR && alongOutline(c.mask, kept[parent].shape, w, h) > ALONG_PARENT))
                    return null;
            }
            return parent;
        };
        const loose = sorted.filter(candidate => !candidate.strict);
        for (const c of sorted.filter(candidate => candidate.strict)) {
            const parent = placeOf(c);
            if (parent === null)
                continue;
            if (parent >= 0 && c.mask.area < kept[parent].mask.area * MIN_INNER_SHARE) {
                loose.push(c);
                continue;
            }
            kept.push(c);
            parents.push(parent);
        }
        loose.sort((a, b) => b.mask.area - a.mask.area);
        for (const c of loose) {
            const parent = placeOf(c);
            if (parent === null || !kept.some((k, i) => parents[i] === parent && alike(k, c)))
                continue;
            if (kept.some(k => k.mask.area < c.mask.area && share(k.mask, c.shape) >= 0.9))
                continue;
            kept.push(c);
            parents.push(parent);
        }
        const owner = new Int32Array(n).fill(-1);
        for (let i = 0; i < n; i++) {
            const x = i % w + 0.5, y = Math.floor(i / w) + 0.5;
            for (let k = kept.length - 1; k >= 0; k--) {
                if (shapeDistance(kept[k].shape, x, y) < 0) {
                    owner[i] = k;
                    break;
                }
            }
        }
        const plates = kept.map((c, k) => {
            const own = [];
            const counts = new Map();
            for (let i = 0; i < n; i++) {
                if (owner[i] !== k || !opaque[i])
                    continue;
                own.push(i);
                counts.set(labels[i], (counts.get(labels[i]) ?? 0) + 1);
            }
            let main = -1, most = 0;
            for (const [label, count] of counts) {
                if (count > most) {
                    main = label;
                    most = count;
                }
            }
            const share = own.length ? most / own.length : 0;
            const fit = fitColor(c.shape, share >= MIN_SURFACE ? own.filter(i => labels[i] === main) : own, lab, w);
            const plate = {
                shape: c.shape, color: fit.color, plain: false, parent: parents[k], surface: 0, error: fit.rms,
                share, noise: fit.noise, pieces: piecesOf(own, counts, most, labels, lab)
            };
            let surface = 0;
            const at = [0, 0, 0];
            const near = Math.max(SYMBOL_LOW, fit.noise * 3);
            for (const i of own) {
                plateColor(plate, i % w + 0.5, Math.floor(i / w) + 0.5, at);
                if (Math.hypot(at[0] - lab[i * 3], at[1] - lab[i * 3 + 1], at[2] - lab[i * 3 + 2]) < near)
                    surface++;
            }
            plate.surface = own.length ? surface / own.length : 0;
            plate.plain = plate.surface >= MIN_SURFACE && (fit.rms < PLAIN_RMS || fit.noise < MAX_GRAIN);
            return plate;
        });
        return { plates, kept };
    };
    const picture = (plates) => plates.some(plate => !plate.plain);
    let { plates } = platesFrom(candidates);
    if (picture(plates) && candidates.some(c => c.absorbed)) {
        const without = platesFrom(candidates.filter(c => !c.absorbed)).plates;
        if (!picture(without))
            plates = without;
    }
    const cut = plates;
    plates = withoutPlates(plates, plate => plate.parent >= 0 && cut[plate.parent].pieces.length > 0 &&
        cut[plate.parent].pieces.every(p => Math.hypot(...plateColor(plate, plate.shape.cx, plate.shape.cy).map((v, c) => v - p[c])) >= PIECE_FOREIGN));
    const { symbol, intensity } = symbolLayer(plates, w, icon);
    return { width: w, height: h, plates, symbol, intensity };
}
