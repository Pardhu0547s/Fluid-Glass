// Icon analysis: splitting an icon's pixels into areas of similar colour.

const SAME_AREA = 0.035;
const EDGE_SLOTS = 2 ** 21;
const FINE_JOIN = 0.6;
const FINE_MAX = 0.1;
const FINE_DRIFT = 0.25;

export function areas(lab, opaque, w, h) {
    const parent = new Int32Array(w * h).map((_, i) => i);
    const find = (i) => {
        while (parent[i] !== i) {
            parent[i] = parent[parent[i]];
            i = parent[i];
        }
        return i;
    };
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = y * w + x;
            if (!opaque[i])
                continue;
            for (const j of [x + 1 < w ? i + 1 : -1, y + 1 < h ? i + w : -1]) {
                if (j >= 0 && opaque[j] && apart(lab, i, j) < SAME_AREA)
                    parent[find(i)] = find(j);
            }
        }
    }
    const labels = new Int32Array(w * h).fill(-1);
    for (let i = 0; i < w * h; i++) {
        if (opaque[i])
            labels[i] = find(i);
    }
    return labels;
}

export function apart(lab, i, j) {
    return Math.hypot(lab[i * 3] - lab[j * 3], lab[i * 3 + 1] - lab[j * 3 + 1], lab[i * 3 + 2] - lab[j * 3 + 2]);
}

export function fineAreas(lab, opaque, w, h, pixel) {
    const n = w * h;
    const keys = new Float64Array(n * 2);
    let edges = 0;
    for (let i = 0; i < n; i++) {
        if (!opaque[i])
            continue;
        if (i % w + 1 < w && opaque[i + 1])
            keys[edges++] = Math.round(apart(lab, i, i + 1) * 1e6) * EDGE_SLOTS + i * 2;
        if (i + w < n && opaque[i + w])
            keys[edges++] = Math.round(apart(lab, i, i + w) * 1e6) * EDGE_SLOTS + i * 2 + 1;
    }
    const order = keys.subarray(0, edges).sort();
    const parent = new Int32Array(n).map((_, i) => i);
    const size = new Float64Array(n).fill(1);
    const inside = new Float64Array(n);
    const sums = Float64Array.from(lab.subarray(0, n * 3));
    const find = (i) => {
        while (parent[i] !== i) {
            parent[i] = parent[parent[i]];
            i = parent[i];
        }
        return i;
    };
    const join = FINE_JOIN * pixel;
    for (const key of order) {
        const slot = key % EDGE_SLOTS, i = Math.floor(slot / 2);
        const a = find(i), b = find(slot % 2 ? i + w : i + 1), step = Math.floor(key / EDGE_SLOTS) / 1e6;
        if (a === b || step > FINE_MAX || step > Math.min(inside[a] + join / size[a], inside[b] + join / size[b]))
            continue;
        const drift = Math.hypot(...[0, 1, 2].map(c => sums[a * 3 + c] / size[a] - sums[b * 3 + c] / size[b]));
        if (drift > FINE_DRIFT)
            continue;
        parent[a] = b;
        size[b] += size[a];
        inside[b] = step;
        for (let c = 0; c < 3; c++)
            sums[b * 3 + c] += sums[a * 3 + c];
    }
    const labels = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
        if (opaque[i])
            labels[i] = find(i);
    }
    return labels;
}

export function filled(data, w, h) {
    const outside = new Uint8Array(w * h);
    const stack = [];
    const push = (i) => {
        if (!data[i] && !outside[i]) {
            outside[i] = 1;
            stack.push(i);
        }
    };
    for (let x = 0; x < w; x++) {
        push(x);
        push((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
        push(y * w);
        push(y * w + w - 1);
    }
    while (stack.length) {
        const i = stack.pop();
        const x = i % w, y = (i - x) / w;
        if (x > 0)
            push(i - 1);
        if (x < w - 1)
            push(i + 1);
        if (y > 0)
            push(i - w);
        if (y < h - 1)
            push(i + w);
    }
    return outside.map(v => 1 - v);
}
