import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {reportError} from './report.js';

const DISTRO_ACCENT_COLORS = {
    'fedora': '#007aff',
    'ubuntu': '#ff9500',
    'manjaro': '#34c759',
    'arch': '#1793d1',
    'debian': '#d70a53',
    'opensuse': '#73ba25',
    'pop-os': '#48b9c7',
    'pop': '#48b9c7',
    'redhat': '#ff3b30',
    'centos': '#af52de',
    'rocky': '#10b981',
    'rockylinux': '#10b981',
    'alma': '#ff9500',
    'almalinux': '#ff9500',
    'kali': '#557cbf',
    'gentoo': '#af52de',
    'zorin': '#1ba6f5',
    'mint': '#87cf3e',
    'linuxmint': '#87cf3e',
    'void': '#478061',
    'bazzite': '#6c5ce7',
    'endeavouros': '#7f3fbf',
    'nixos': '#5277c3',
    'solus': '#4a90e2',
    'cachyos': '#00aa88',
    'garuda': '#007aff',
    'nobara': '#007aff',
    'ublue': '#007aff',
    'asahilinux': '#d70a53',
    'steam-deck': '#1a9fff',
    'mx': '#333333',
    'pureos': '#34c759',
    'raspbian': '#c51a4a',
    'vanilla': '#e5a50a',
    'clear-linux': '#007aff',
    'freebsd': '#ff3b30',
    'openbsd': '#e5a50a',
    'netbsd': '#ff9500',
    'tux': '#007aff',
    'gnome': '#007aff',
};

const YARU_ACCENT_COLORS = {
    'blue': '#007aff',
    'prussiangreen': '#21a499',
    'viridian': '#03875b',
    'sage': '#657b69',
    'olive': '#4b8501',
    'bark': '#787859',
    'purple': '#af52de',
    'magenta': '#d56199',
    'red': '#ff3b30',
    'wartybrown': '#b39169',
    'yellow': '#e5a50a',
    'orange': '#ff9500',
};

const GNOME_ACCENT_COLORS = {
    'blue': '#007aff',
    'teal': '#21a499',
    'green': '#34c759',
    'yellow': '#e5a50a',
    'orange': '#ff9500',
    'red': '#ff3b30',
    'pink': '#d56199',
    'purple': '#af52de',
    'slate': '#545458',
};

export function resolveDistroLogoFile(extensionDir, value) {
    if (!extensionDir || !value)
        return null;
    const cleanName = value.endsWith('.svg') ? value.slice(0, -4) : value;
    const iconsDir = extensionDir.get_child('icons');
    const distrosDir = iconsDir?.get_child('distros');
    const systemMenuDir = iconsDir?.get_child('systemMenu');
    const dirs = [distrosDir, systemMenuDir, iconsDir].filter(Boolean);
    const candidates = [
        `${cleanName}.svg`,
        `${cleanName}-symbolic.svg`,
        `${cleanName}-logo-symbolic.svg`,
        `${cleanName}-logo.svg`,
    ];
    for (const filename of candidates) {
        for (const dir of dirs) {
            const file = dir.get_child(filename);
            if (file?.query_exists(null))
                return file;
        }
    }
    return null;
}

function getDistroAccentColor(distroNameOrLogo) {
    if (!distroNameOrLogo)
        return null;
    const clean = distroNameOrLogo.toLowerCase().replace(/[-_]?(logo|symbolic|icon)/g, '').trim();
    for (const [key, color] of Object.entries(DISTRO_ACCENT_COLORS)) {
        if (clean === key || clean.includes(key))
            return color;
    }
    return null;
}

function getHostSystemAccentColor() {
    try {
        const iface = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        const schema = iface.settings_schema;
        if (schema?.has_key('accent-color')) {
            const gnomeAccent = iface.get_string('accent-color');
            if (gnomeAccent && GNOME_ACCENT_COLORS[gnomeAccent] && gnomeAccent !== 'blue')
                return GNOME_ACCENT_COLORS[gnomeAccent];
        }
        if (schema?.has_key('gtk-theme')) {
            const gtkTheme = (iface.get_string('gtk-theme') || '').toLowerCase();
            if (gtkTheme.startsWith('yaru-')) {
                for (const [variant, color] of Object.entries(YARU_ACCENT_COLORS)) {
                    if (gtkTheme.includes(`-${variant}`))
                        return color;
                }
            }
        }
    } catch (_e) {
        reportError('distroColors.js getHostSystemAccentColor', _e);
    }

    try {
        const id = (GLib.get_os_info('ID') || '').toLowerCase();
        const logo = (GLib.get_os_info('LOGO') || '').toLowerCase();
        const idLike = (GLib.get_os_info('ID_LIKE') || '').toLowerCase();
        const direct = getDistroAccentColor(id) || getDistroAccentColor(logo);
        if (direct)
            return direct;
        for (const token of idLike.split(/\s+/)) {
            const liked = getDistroAccentColor(token);
            if (liked)
                return liked;
        }
    } catch (_e) {
        reportError('distroColors.js getHostSystemAccentColor', _e);
    }

    return '#007aff';
}

export function resolveAccentColor(masterSettings, topbarSettings = null) {
    const raw = masterSettings?.get_string('accent-color')?.trim().toLowerCase() || 'auto';
    const logo = topbarSettings?.get_string('system-menu-icon') ?? '';

    if (raw && raw !== 'auto' && raw !== 'system' && raw !== 'default' && raw.startsWith('#'))
        return raw;

    if (logo) {
        const color = getDistroAccentColor(logo);
        if (color)
            return color;
    }

    return getHostSystemAccentColor();
}
