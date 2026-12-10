export const GLASS_SURFACES = [
    'dock', 'panel-menu', 'menu', 'quick-settings', 'top-bar', 'notification', 'osd', 'desktop-menu',
];

export const DEFAULT_ACCENT = '#007aff';

export const PRESETS = [
    {
        id: 'tahoe-crystal',
        title: 'Crystal',
        description: 'Recommended · clear refractive liquid glass',
        material: {'blur-radius': 0, 'tint-strength': 0.06, 'saturation': 1.0, 'brightness': 1.0},
        accent: DEFAULT_ACCENT,
        controlCenterMode: 'custom',
    },
    {
        id: 'deep-frosted',
        title: 'Deep Frosted',
        description: 'Heavier blur for bright or busy wallpapers',
        material: {'blur-radius': 20, 'tint-strength': 0.28, 'saturation': 1.4, 'brightness': 1.0},
        accent: DEFAULT_ACCENT,
    },
    {
        id: 'midnight-glass',
        title: 'Midnight Obsidian',
        description: 'Darker tint with luminous edges',
        material: {'blur-radius': 12, 'tint-strength': 0.08, 'saturation': 1.3, 'brightness': 0.85},
        accent: DEFAULT_ACCENT,
    },
    {
        id: 'electric-neon',
        title: 'Electric Neon',
        description: 'Vivid saturation with a cyan accent',
        material: {'blur-radius': 10, 'tint-strength': 0.18, 'saturation': 1.8, 'brightness': 1.05},
        accent: '#00c6ff',
        forceAccent: true,
    },
];

function hasKey(settings, key) {
    return Boolean(settings?.settings_schema?.has_key(key));
}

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

export function applyPreset(id, {master = null, glass = null, topbar = null} = {}) {
    const preset = PRESETS.find(p => p.id === id);
    if (!preset)
        return false;
    for (const [property, value] of Object.entries(preset.material))
        setOnAllSurfaces(glass, property, value);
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
