// WCAG luminance of images and the choice of text color. No shell imports, so
// the unit tests can load it.

export const LIGHT_TEXT = '#f5f5f7';
export const DARK_TEXT = '#1d1d1f';

// Backdrop luminance above which text turns dark: here both text colors
// contrast equally well.
const PIVOT = 0.19;
// How far past the pivot the backdrop must go before a color already chosen
// changes, so text does not flicker between the two.
const HYSTERESIS = 0.03;
const MIN_ALPHA = 32;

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

// Whether dark text suits a backdrop. `previous` is the last answer, or null.
export function wantsDarkText(luminance, previous = null) {
    if (previous === null)
        return luminance > PIVOT;
    return luminance > (previous ? PIVOT - HYSTERESIS : PIVOT + HYSTERESIS);
}
