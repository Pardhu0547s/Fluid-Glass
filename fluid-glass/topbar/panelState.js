import {PanelAdapter} from './compat/panelAdapter.js';
import { reportError } from '../core/log.js';

// Reading a property of a disposed GObject in GJS only logs "has already been
// disposed" and returns undefined; it does not throw. So liveness cannot be
// probed after the fact: every actor the snapshot holds is watched through its
// 'destroy' signal, and anything that fired it is never touched again.
// Re-parenting a destroyed actor crashes gnome-shell inside Clutter.

export class PanelSnapshot {
    constructor() {
        this._boxes = new Map();
        this._panelStyleClasses = null;
        this._destroyed = new WeakSet();
        this._destroyIds = new Map();
    }

    _track(actor) {
        if (!actor || this._destroyIds.has(actor) || this._destroyed.has(actor))
            return;
        try {
            const id = actor.connect('destroy', () => {
                this._destroyed.add(actor);
                this._destroyIds.delete(actor);
            });
            this._destroyIds.set(actor, id);
        } catch (_e) {
            this._destroyed.add(actor);
        }
    }

    _isAlive(actor) {
        return Boolean(actor) && this._destroyIds.has(actor) && !this._destroyed.has(actor);
    }

    _untrackAll() {
        for (const [actor, id] of this._destroyIds) {
            try {
                actor.disconnect(id);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
        }
        this._destroyIds.clear();
    }

    static capture() {
        const snap = new PanelSnapshot();
        for (const box of PanelAdapter.boxes) {
            if (!box)
                continue;
            snap._track(box);
            const children = box.get_children();
            const visible = new Map();
            for (const child of children) {
                snap._track(child);
                visible.set(child, child.visible);
            }
            snap._boxes.set(box, {children, visible});
        }

        const panel = PanelAdapter.actor;
        if (panel) {
            snap._track(panel);
            try {
                snap._panelStyleClasses = panel.get_style_class_name();
            } catch (_e) {
                snap._panelStyleClasses = null;
            }
        }
        return snap;
    }

    restore() {
        for (const [box, state] of this._boxes) {
            if (!this._isAlive(box))
                continue;

            const {children, visible} = state;
            children.forEach((child, idx) => {
                if (!this._isAlive(child))
                    return;

                const currentParent = child.get_parent();
                if (currentParent !== box) {
                    if (currentParent) {
                        currentParent.remove_child(child);
                        // Some widgets destroy themselves when unparented.
                        if (!this._isAlive(child))
                            return;
                    }
                    const at = Math.min(idx, box.get_n_children());
                    box.insert_child_at_index(child, at);
                } else {
                    const at = Math.min(idx, box.get_n_children() - 1);
                    box.set_child_at_index(child, at);
                }

                if (visible.has(child))
                    child.visible = visible.get(child);
            });
        }

        const panel = PanelAdapter.actor;
        if (this._panelStyleClasses !== null && this._isAlive(panel)) {
            try {
                panel.set_style_class_name(this._panelStyleClasses);
            } catch (e) {
                reportError('topbar/panelState.js restore', e);
            }
        }
    }

    destroy() {
        this._untrackAll();
        this._boxes.clear();
        this._panelStyleClasses = null;
    }
}
