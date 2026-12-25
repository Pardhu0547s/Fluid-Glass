// WCAG luminance of images and the choice of text color. No shell imports, so
// the unit tests can load it.

export const LIGHT_TEXT = '#f5f5f7';
export const DARK_TEXT = '#1d1d1f';

// Backdrop luminance above which text turns dark. At 0.19 both text colors
// contrast equally well; a preferred color is kept for longer.
const PIVOTS = { auto: 0.19, dark: 0.13, light: 0.38 };
// How far past the pivot the backdrop must go before a color already chosen
// changes, so text does not flicker between the two.
const HYSTERESIS = 0.03;
const MIN_ALPHA = 32;
// Backdrop level (0 to 1, as displayed) at which each text color has 4.5:1.
const BACKDROP_FOR_LIGHT_TEXT = 0.43;
const BACKDROP_FOR_DARK_TEXT = 0.52;

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
    const c = i / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

export function linearChannel(value) {
    return LINEAR[value];
}

const pixelLuminance = (data, i) =>
    0.2126 * LINEAR[data[i]] + 0.7152 * LINEAR[data[i + 1]] + 0.0722 * LINEAR[data[i + 2]];

// Mean luminance of columns x0..x1 of an image, or null when it is transparent.
export function meanLuminance({ data, width, height, stride, channels }, x0 = 0, x1 = width) {
    let sum = 0, weight = 0;
    for (let y = 0; y < height; y++) {
        for (let x = x0; x < x1; x++) {
            const i = y * stride + x * channels;
            const alpha = channels > 3 ? data[i + 3] : 255;
            if (alpha < MIN_ALPHA)
                continue;
            sum += alpha * pixelLuminance(data, i);
            weight += alpha;
        }
    }
    return weight > 0 ? sum / weight : null;
}

// Mean of the values that are not null, or null when none is known.
export function weightedMean(values, weights) {
    let sum = 0, weight = 0;
    values.forEach((value, i) => {
        if (value === null)
            return;
        sum += value * weights[i];
        weight += weights[i];
    });
    return weight > 0 ? sum / weight : null;
}

// Luminance of a backdrop as seen through glass with these shader uniforms.
export function throughGlass(luminance, uniforms) {
    const get = (name, fallback) => uniforms.get(name) ?? fallback;
    const level = Math.max(0, 0.5 + (luminance ** (1 / 2.2) * get('brightness', 1) - 0.5) * get('contrast', 1));
    const tint = 0.2126 * get('tint_r', 1) + 0.7152 * get('tint_g', 1) + 0.0722 * get('tint_b', 1);
    const strength = get('tint_strength', 0);
    return Math.min(1, level * (1 - strength) + tint * strength) ** 2.2;
}

// Whether dark text suits a backdrop. `previous` is the last answer, or null.
export function wantsDarkText(luminance, preference = 'auto', previous = null) {
    const pivot = PIVOTS[preference] ?? PIVOTS.auto;
    if (previous === null)
        return luminance > pivot;
    return luminance > (previous ? pivot - HYSTERESIS : pivot + HYSTERESIS);
}

// Opacity (0 to 1) a black layer behind light text, or a white one behind dark
// text, needs for 4.5:1 contrast on columns x0..x1 of an image. The most
// extreme 2% of the pixels are ignored.
export function backingOpacity({ data, width, height, stride, channels }, darkText, x0 = 0, x1 = width) {
    const values = [];
    for (let y = 0; y < height; y++) {
        for (let x = x0; x < x1; x++)
            values.push(pixelLuminance(data, y * stride + x * channels));
    }
    if (!values.length)
        return 0;
    values.sort((a, b) => a - b);
    const worst = values[Math.floor((values.length - 1) * (darkText ? 0.02 : 0.98))];
    const level = worst <= 0.0031308 ? worst * 12.92 : 1.055 * worst ** (1 / 2.4) - 0.055;
    const wanted = darkText ? BACKDROP_FOR_DARK_TEXT : BACKDROP_FOR_LIGHT_TEXT;
    const opacity = darkText ? (wanted - level) / (1 - level) : 1 - wanted / level;
    return Math.max(0, Math.min(1, opacity));
}
