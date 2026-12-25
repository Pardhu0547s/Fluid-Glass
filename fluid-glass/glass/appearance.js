import Gio from 'gi://Gio';
import { reportError } from '../core/log.js';

// What every glass surface follows: the Liquid Glass slider (`glass-frost`),
// Dark Glass (`glass-dark`), the system's dark style and its high contrast.

const listeners = new Set();
let glassSettings = null;
let glassIds = [];
let a11y = null;
let a11yId = 0;
let desktop = null;
let desktopId = 0;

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
    if (glassSettings && glassIds.length === 0)
        glassIds = ['glass-dark', 'glass-frost'].map(key => glassSettings.connect(`changed::${key}`, emit));
    if (!a11y) {
        a11y = new Gio.Settings({ schema_id: 'org.gnome.desktop.a11y.interface' });
        a11yId = a11y.connect('changed::high-contrast', emit);
        desktop = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        desktopId = desktop.connect('changed::color-scheme', emit);
    }
}

function detach() {
    glassIds.forEach(id => glassSettings.disconnect(id));
    glassIds = [];
    a11y?.disconnect(a11yId);
    a11y = null;
    desktop?.disconnect(desktopId);
    desktop = null;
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

// Calls `listener` when any of them changes; returns the unsubscribe function.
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

// How frosted all glass is: 0 = clear, 1 = nearly solid.
export function glassFrost() {
    return glassSettings?.get_double('glass-frost') ?? 0;
}

// The next two are only meaningful while something is subscribed.
export function isDarkStyle() {
    return desktop?.get_string('color-scheme') === 'prefer-dark';
}

export function isHighContrast() {
    return a11y?.get_boolean('high-contrast') ?? false;
}
