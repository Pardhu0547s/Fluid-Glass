import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { isShellMoving } from './animation.js';
import { subscribeAppearance } from './appearance.js';
import { reportError } from '../core/log.js';

// Tells listeners when what lies behind the shell's surfaces may have changed
// (windows, workspace, overview, wallpaper, monitors, appearance). A burst of
// changes is reported once, after it settles and nothing moves any more.

const MOVING_RETRY_MS = 50;

const listeners = new Set();
let connections = [];
let focusConnections = [];
let unsubscribeAppearance = null;
let settleId = 0;

function emit() {
    for (const listener of [...listeners]) {
        try {
            listener();
        } catch (e) {
            reportError('glass/sceneEvents.js', e);
        }
    }
}

function changed(settleMs) {
    if (settleId)
        GLib.Source.remove(settleId);
    settleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, settleMs, () => {
        settleId = 0;
        if (isShellMoving()) {
            changed(MOVING_RETRY_MS);
            return GLib.SOURCE_REMOVE;
        }
        emit();
        return GLib.SOURCE_REMOVE;
    });
}

function unwatchFocusWindow() {
    for (const [win, id] of focusConnections)
        win.disconnect(id);
    focusConnections = [];
}

function watchFocusWindow() {
    unwatchFocusWindow();
    const win = global.display.focus_window;
    if (!win)
        return;
    const watch = (signal, fn) => focusConnections.push([win, win.connect(signal, fn)]);
    watch('position-changed', () => changed(180));
    watch('size-changed', () => changed(180));
    watch('unmanaged', () => {
        unwatchFocusWindow();
        changed(140);
    });
}

function attach() {
    const watch = (object, signal, fn) => connections.push([object, object.connect(signal, fn)]);
    unsubscribeAppearance = subscribeAppearance(emit);
    watch(new Gio.Settings({ schema_id: 'org.gnome.desktop.background' }), 'changed', () => changed(450));
    watch(global.display, 'notify::focus-window', () => {
        watchFocusWindow();
        changed(140);
    });
    watch(global.display, 'restacked', () => changed(140));
    watch(global.display, 'in-fullscreen-changed', () => changed(140));
    watch(global.display, 'window-created', () => changed(220));
    watch(global.workspace_manager, 'active-workspace-changed', () => changed(220));
    for (const signal of ['showing', 'shown', 'hiding', 'hidden'])
        watch(Main.overview, signal, () => changed(200));
    watch(Main.layoutManager, 'monitors-changed', () => changed(250));
    watchFocusWindow();
}

function detach() {
    if (settleId)
        GLib.Source.remove(settleId);
    settleId = 0;
    unwatchFocusWindow();
    for (const [object, id] of connections)
        object.disconnect(id);
    connections = [];
    unsubscribeAppearance();
    unsubscribeAppearance = null;
}

// Calls `listener` after each change; returns the unsubscribe function.
export function subscribeSceneEvents(listener) {
    if (listeners.size === 0)
        attach();
    listeners.add(listener);
    return () => {
        if (listeners.delete(listener) && listeners.size === 0)
            detach();
    };
}
