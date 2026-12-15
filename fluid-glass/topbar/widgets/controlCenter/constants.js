// Control Center: settings keys and default tile layout shared by its files.
export const BACK_GLASS_KEY = 'control-center-back-glass';
export const ORDER_KEY = 'control-center-controls';
export const SIZES_KEY = 'control-center-control-sizes';

export const DEFAULT_ORDER = Object.freeze([
    'wifi', 'network', 'media', 'bluetooth', 'airdrop', 'stage-manager',
    'screen-mirroring', 'dark-mode', 'dark-glass', 'screenshot', 'focus', 'display', 'sound',
]);

export const DEFAULT_SIZES = Object.freeze({
    wifi: 'wide',
    network: 'wide',
    bluetooth: 'wide',
    airdrop: 'wide',
    'stage-manager': 'small',
    'screen-mirroring': 'small',
    'dark-mode': 'small',
    'dark-glass': 'small',
    screenshot: 'small',
    focus: 'wide',
    airplane: 'small',
    'power-mode': 'wide',
    'night-light': 'small',
});

export const POWER_PROFILES = new Set(['power-saver', 'balanced', 'performance']);

export const COLOR_SCHEMA = 'org.gnome.settings-daemon.plugins.color';

export const SIZE_LABELS = Object.freeze({small: '1×1', wide: '2×1', large: '2×2'});

export const AIRDROP_APP_IDS = [
    'localsend.desktop',
    'org.localsend.localsend_app.desktop',
    'org.gnome.Shell.Extensions.GSConnect.desktop',
    'org.kde.kdeconnect.app.desktop',
    'bluetooth-sendto.desktop',
];
