// Is there text in this picture? Used by textBlurMonitor.js to blur text
// that shows through the glass. No imports, so the unit tests can load it.
//
// Text is told apart from wallpapers, photos, gradients and drawn outlines by
// its signature along a short horizontal run of 8 samples, 3 px apart: a flat
// background dominates, few shades sit between background and ink, and the
// run crosses several thin strokes (letters).

function smoothstep(a, b, x) {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
}

function rowScore(l) {
    let hi = -1, lo = 2;
    for (let i = 0; i < 8; i++) {
        if (l[i] > hi)
            hi = l[i];
        if (l[i] < lo)
            lo = l[i];
    }
    const range = hi - lo;
    if (range < 0.16)
        return 0;
    const cut = 0.3 * range;
    let nearHi = 0, nearLo = 0, mids = 0;
    for (let i = 0; i < 8; i++) {
        const h = hi - l[i] <= cut, w = l[i] - lo <= cut;
        if (h)
            nearHi++;
        if (w)
            nearLo++;
        if (!h && !w)
            mids++;
    }
    const bg = nearHi >= nearLo ? hi : lo;
    const half = 0.5 * range;
    let strokes = 0, changes = 0, prev = -1;
    for (let i = 0; i < 8; i++) {
        const s = Math.abs(l[i] - bg) >= half ? 1 : 0;
        strokes += s;
        if (prev >= 0 && s !== prev)
            changes++;
        prev = s;
    }
    return smoothstep(0.16, 0.30, range) *
        smoothstep(2.5, 4.5, changes) *
        (1 - smoothstep(4.4, 6.4, strokes)) *
        (1 - smoothstep(3.5, 5.5, mids)) *
        smoothstep(2.5, 4.0, Math.max(nearHi, nearLo));
}

// Points to look at in one picture: enough to tell, whatever its size.
const MAX_POINTS = 24000;

// Share of sample points in `shot` that look like text (0..1). `scale` is
// shot pixels per screen pixel, so the taps stay ~3 screen px apart. Pauses
// after each row, so that a caller can spread the work over several frames.
export function* scanForText({ data, width, height, stride, channels }, scale = 1) {
    const sp = Math.max(1, 3 * scale);
    const reach = 3.5 * sp;
    const x0 = Math.ceil(reach), x1 = Math.floor(width - 1 - reach);
    if (!data || width < 8 || height < 4 || x1 <= x0)
        return 0;
    const stepX = Math.max(1, Math.round(2 * scale));
    const perRow = Math.floor((x1 - x0) / stepX) + 1;
    const stepY = Math.max(1, Math.round(3 * scale), Math.ceil(height * perRow / MAX_POINTS));
    const taps = Array.from({ length: 8 }, (_, i) => (i - 3.5) * sp);
    const levels = new Float32Array(width);
    const l = new Float32Array(8);
    let hits = 0, total = 0;
    for (let y = 0; y < height; y += stepY) {
        for (let x = 0, o = y * stride; x < width; x++, o += channels)
            levels[x] = (0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]) / 255;
        for (let x = x0; x <= x1; x += stepX) {
            for (let i = 0; i < 8; i++)
                l[i] = levels[Math.round(x + taps[i])];
            total++;
            if (rowScore(l) > 0.5)
                hits++;
        }
        yield;
    }
    return hits / total;
}
