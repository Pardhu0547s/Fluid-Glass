import * as IconGrid from 'resource:///org/gnome/shell/ui/iconGrid.js';

// Keep GNOME Shell from aborting while an app icon is torn down.
//
// GNOME's BaseIcon rebuilds its picture (_createIconTexture) on a style change
// whenever its holder (_iconBin) has no child. While an icon is being
// destroyed, Clutter destroys the holder's child first, so the holder is empty
// for a moment; a style change at that moment (our dock and glass restyle dash
// icons) adds a new picture to a holder that is being emptied, and Clutter
// aborts the whole shell ("clutter_actor_destroy_all_children: assertion
// failed"). It happened when an app left the dock's dash and when the dock
// was rebuilt.
//
// The guard marks each icon when its destruction starts (the 'destroy' signal
// runs before its children are destroyed) and makes _createIconTexture do
// nothing from then on.

const dying = new WeakSet();
const watched = new WeakSet();
let original = null;

function watch(icon) {
    if (watched.has(icon))
        return;
    watched.add(icon);
    try {
        icon.connect('destroy', () => dying.add(icon));
    } catch {
        // Already disposed: there is nothing left to watch.
    }
}

function watchTree(actor) {
    if (actor instanceof IconGrid.BaseIcon)
        watch(actor);
    for (const child of actor.get_children?.() ?? [])
        watchTree(child);
}

export function installIconTeardownGuard() {
    const proto = IconGrid.BaseIcon?.prototype;
    if (original || typeof proto?._createIconTexture !== 'function')
        return;
    original = proto._createIconTexture;
    const base = original;
    proto._createIconTexture = function (size) {
        if (dying.has(this))
            return;
        watch(this);
        base.call(this, size);
    };
    // Icons made before the extension started.
    try {
        watchTree(global.stage);
    } catch {
        // An icon went away meanwhile; the rest are watched when they redraw.
    }
}

export function removeIconTeardownGuard() {
    if (!original)
        return;
    IconGrid.BaseIcon.prototype._createIconTexture = original;
    original = null;
}
