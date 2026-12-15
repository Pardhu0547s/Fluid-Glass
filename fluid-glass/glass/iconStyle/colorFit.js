// Icon analysis: colour maths (OKLab, smoothstep) and fitting a plate's colour or gradient.

const LINEAR = new Float32Array(256).map((_, i) => {
    const c = i / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

export function oklab(r, g, b, out, at) {
    const lr = LINEAR[r], lg = LINEAR[g], lb = LINEAR[b];
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    out[at] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    out[at + 1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    out[at + 2] = 0.0259040371 * l + 0.7827717662 * m - 0.808650822 * s;
}

export function smoothstep(lo, hi, x) {
    const t = Math.min(Math.max((x - lo) / (hi - lo), 0), 1);
    return t * t * (3 - 2 * t);
}

const TERMS = 6;

function terms(shape, x, y, out) {
    const u = (x - shape.cx) / shape.rx, v = (y - shape.cy) / shape.ry;
    out[0] = 1;
    out[1] = u;
    out[2] = v;
    out[3] = u * u;
    out[4] = u * v;
    out[5] = v * v;
}

export function plateColor(plate, x, y, out = [0, 0, 0]) {
    const t = new Float64Array(TERMS);
    terms(plate.shape, x, y, t);
    for (let c = 0; c < 3; c++) {
        let v = 0;
        for (let k = 0; k < TERMS; k++)
            v += plate.color[c][k] * t[k];
        out[c] = v;
    }
    return out;
}

function solve(a, b, n) {
    const m = Float64Array.from(a);
    const x = Float64Array.from(b);
    for (let col = 0; col < n; col++) {
        let pivot = col;
        for (let r = col + 1; r < n; r++) {
            if (Math.abs(m[r * n + col]) > Math.abs(m[pivot * n + col]))
                pivot = r;
        }
        if (Math.abs(m[pivot * n + col]) < 1e-9)
            return null;
        for (let k = 0; k < n; k++)
            [m[col * n + k], m[pivot * n + k]] = [m[pivot * n + k], m[col * n + k]];
        [x[col], x[pivot]] = [x[pivot], x[col]];
        for (let r = 0; r < n; r++) {
            if (r === col)
                continue;
            const f = m[r * n + col] / m[col * n + col];
            for (let k = col; k < n; k++)
                m[r * n + k] -= f * m[col * n + k];
            x[r] -= f * x[col];
        }
    }
    for (let r = 0; r < n; r++)
        x[r] /= m[r * n + r];
    return x;
}

export function fitColor(shape, pixels, lab, w) {
    const median = [0, 1, 2].map(ch => {
        const values = pixels.map(i => lab[i * 3 + ch]).sort((a, b) => a - b);
        return values[Math.floor(values.length / 2)] ?? 0;
    });
    let weights = Float64Array.from(pixels, i => (Math.hypot(lab[i * 3] - median[0], lab[i * 3 + 1] - median[1], lab[i * 3 + 2] - median[2]) < 0.15 ? 1 : 0));
    let color = [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]];
    let rms = 1, kept = 0, noise = 1;
    const t = new Float64Array(TERMS);
    for (let round = 0; round < 3; round++) {
        const ata = new Float64Array(TERMS * TERMS);
        const atb = [new Float64Array(TERMS), new Float64Array(TERMS), new Float64Array(TERMS)];
        pixels.forEach((i, n) => {
            if (!weights[n])
                return;
            terms(shape, i % w + 0.5, Math.floor(i / w) + 0.5, t);
            for (let r = 0; r < TERMS; r++) {
                for (let c = 0; c < TERMS; c++)
                    ata[r * TERMS + c] += t[r] * t[c];
                for (let ch = 0; ch < 3; ch++)
                    atb[ch][r] += t[r] * lab[i * 3 + ch];
            }
        });
        for (let r = 1; r < TERMS; r++)
            ata[r * TERMS + r] += r >= 3 ? 2 : 0.5;
        const solved = atb.map(b => solve(ata, b, TERMS));
        if (solved.some(s => !s))
            break;
        color = solved.map(s => Array.from(s));
        const residuals = pixels.map(i => {
            terms(shape, i % w + 0.5, Math.floor(i / w) + 0.5, t);
            let d2 = 0;
            for (let ch = 0; ch < 3; ch++) {
                let v = 0;
                for (let k = 0; k < TERMS; k++)
                    v += color[ch][k] * t[k];
                d2 += (v - lab[i * 3 + ch]) ** 2;
            }
            return Math.sqrt(d2);
        });
        const sorted = [...residuals].sort((a, b) => a - b);
        noise = sorted[Math.floor(sorted.length * 0.5)] ?? 1;
        const limit = Math.max(noise * 3, 0.03);
        weights = Float64Array.from(residuals, r => (r <= limit ? 1 : 0));
        let sum = 0;
        kept = 0;
        residuals.forEach((r, n) => {
            if (!weights[n])
                return;
            sum += r * r;
            kept++;
        });
        rms = kept ? Math.sqrt(sum / kept) : 1;
    }
    return { color, rms, kept: pixels.length ? kept / pixels.length : 0, noise };
}
