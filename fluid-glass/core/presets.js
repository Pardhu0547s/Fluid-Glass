// Glass presets and the list of glass surfaces they apply to.
//
// Shared by the preferences window (GTK process) and the top-bar Fluid Glass
// menu (shell process), so this module must not import any shell or GTK
// library: it only talks to Gio.Settings objects handed in by the caller.

// Every surface whose material is configured by `<surface>-<property>` keys
// in the glass schema.
export const GLASS_SURFACES = [
    'dock', 'panel-menu', 'menu', 'quick-settings', 'top-bar', 'notification', 'osd',
    'launchwindow', 'launcher', 'desktop-widget',
];

export const DEFAULT_ACCENT = '#007aff';

// Shared glass optics a preset may change (glass schema keys). Every preset
// sets them, so switching away from Crystal puts them back.
const STANDARD_OPTICS = {'glass-legibility': 0.5, 'glass-displacement-scale': 13.5, 'glass-chroma-strength': 0.15};
// Crystal: clear glass. Nothing tones down what is behind it, and the edge
// bends the background more strongly, like real liquid glass.
const CRYSTAL_OPTICS = {'glass-legibility': 0.0, 'glass-displacement-scale': 20.0, 'glass-chroma-strength': 0.22};

// Titles are translated by the UI that shows them.
export const PRESETS = [
    {
        id: 'tahoe-crystal',
        title: 'Crystal',
        description: 'Recommended · clear refractive liquid glass',
        material: {'blur-radius': 0, 'tint-strength': 0.02, 'saturation': 1.0, 'brightness': 1.0},
        optics: CRYSTAL_OPTICS,
        accent: DEFAULT_ACCENT,
        controlCenterMode: 'custom',
    },
    {
        id: 'deep-frosted',
        title: 'Deep Frosted',
        description: 'Heavier blur for bright or busy wallpapers',
        material: {'blur-radius': 20, 'tint-strength': 0.28, 'saturation': 1.4, 'brightness': 1.0},
        optics: STANDARD_OPTICS,
        accent: DEFAULT_ACCENT,
    },
    {
        id: 'midnight-glass',
        title: 'Midnight Obsidian',
        description: 'Darker tint with luminous edges',
        material: {'blur-radius': 12, 'tint-strength': 0.08, 'saturation': 1.3, 'brightness': 0.85},
        optics: STANDARD_OPTICS,
        accent: DEFAULT_ACCENT,
    },
    {
        id: 'electric-neon',
        title: 'Electric Neon',
        description: 'Vivid saturation with a cyan accent',
        material: {'blur-radius': 10, 'tint-strength': 0.18, 'saturation': 1.8, 'brightness': 1.05},
        optics: STANDARD_OPTICS,
        accent: '#00c6ff',
        forceAccent: true,
    },
];

function hasKey(settings, key) {
    return Boolean(settings?.settings_schema?.has_key(key));
}

// Write `value` to `<surface>-<property>` for every surface that has the key,
// using the key's own type (int or double).
export function setOnAllSurfaces(glassSettings, property, value) {
    for (const surface of GLASS_SURFACES) {
        const key = `${surface}-${property}`;
        if (!hasKey(glassSettings, key))
            continue;
        const type = glassSettings.settings_schema.get_key(key).get_value_type().dup_string();
        if (type === 'i')
            glassSettings.set_int(key, Math.round(value));
        else
            glassSettings.set_double(key, value);
    }
}

export function isAutoAccent(value) {
    const v = (value ?? '').toLowerCase();
    return v === '' || v === 'auto' || v === 'system';
}

// Apply a preset. The accent colour is only changed if the user already picked
// a fixed accent, or if the preset insists on its own (Electric Neon).
export function applyPreset(id, {master = null, glass = null, topbar = null} = {}) {
    const preset = PRESETS.find(p => p.id === id);
    if (!preset)
        return false;
    for (const [property, value] of Object.entries(preset.material))
        setOnAllSurfaces(glass, property, value);
    for (const [key, value] of Object.entries(preset.optics ?? {})) {
        if (hasKey(glass, key))
            glass.set_double(key, value);
    }
    // Only write on change: the top bar rebuilds itself whenever this key is
    // written, which would tear down a menu the preset was picked from.
    if (preset.controlCenterMode && hasKey(topbar, 'control-center-mode') &&
        topbar.get_string('control-center-mode') !== preset.controlCenterMode)
        topbar.set_string('control-center-mode', preset.controlCenterMode);
    if (master) {
        if (preset.forceAccent || !isAutoAccent(master.get_string('accent-color')))
            master.set_string('accent-color', preset.accent);
        master.set_string('glass-preset', preset.id);
    }
    return true;
}
