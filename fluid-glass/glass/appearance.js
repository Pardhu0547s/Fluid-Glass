import Gio from 'gi://Gio';
import { reportError } from '../core/log.js';

// The two switches every glass surface follows: Dark Glass (the extension's
// `glass-dark` setting) and the system's high contrast.

const listeners = new Set();
let glassSettings = null;
let glassId = 0;
let a11y = null;
let a11yId = 0;

function emit() {
    for (const listener of [...listeners]) {
        try {
            listener();
        } catch (e) {
            reportError('glass/appearance.js', e);
        }
    }
}

function attach() {
    if (glassSettings && !glassId)
        glassId = glassSettings.connect('changed::glass-dark', emit);
    if (!a11y) {
        a11y = new Gio.Settings({ schema_id: 'org.gnome.desktop.a11y.interface' });
        a11yId = a11y.connect('changed::high-contrast', emit);
    }
}

function detach() {
    if (glassId)
        glassSettings.disconnect(glassId);
    glassId = 0;
    if (a11yId)
        a11y.disconnect(a11yId);
    a11yId = 0;
    a11y = null;
}

export function setGlassSettings(settings) {
    if (settings === glassSettings)
        return;
    detach();
    glassSettings = settings;
    if (listeners.size === 0)
        return;
    attach();
    emit();
}

// Calls `listener` when either switch changes; returns the unsubscribe function.
export function subscribeAppearance(listener) {
    listeners.add(listener);
    attach();
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0)
            detach();
    };
}

export function isDarkGlass() {
    return glassSettings?.get_boolean('glass-dark') ?? false;
}

// Only meaningful while something is subscribed.
export function isHighContrast() {
    return a11y?.get_boolean('high-contrast') ?? false;
}
