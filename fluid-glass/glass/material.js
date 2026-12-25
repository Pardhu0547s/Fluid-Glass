// The glass settings every surface has: `<surface>-tint-color` and so on.
import { hexToColorArray } from './animation.js';

const PROPERTIES = {
    'tint-color': (glass, settings, key) => glass.setTintColor(...hexToColorArray(settings.get_string(key))),
    'tint-strength': (glass, settings, key) => glass.setTintStrength(settings.get_double(key)),
    'blur-radius': (glass, settings, key) => glass.setBlurRadius(settings.get_int(key)),
    'corner-radius': (glass, settings, key) => glass.setCornerRadius(settings.get_double(key)),
    'brightness': (glass, settings, key) => glass.setBrightness(settings.get_double(key)),
    'contrast': (glass, settings, key) => glass.setContrast(settings.get_double(key)),
    'saturation': (glass, settings, key) => glass.setSaturation(settings.get_double(key)),
};

// The surface's material settings (some surfaces have no corner radius).
export function materialKeys(settings, prefix) {
    return Object.keys(PROPERTIES).map(name => `${prefix}-${name}`)
        .filter(key => settings.settings_schema.has_key(key));
}

export function applyMaterial(glass, settings, prefix) {
    for (const key of materialKeys(settings, prefix))
        PROPERTIES[key.slice(prefix.length + 1)](glass, settings, key);
}
