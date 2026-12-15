// Dock: what clicking or scrolling on an app icon does to its windows (minimize, focus, cycle) and the launch bounce.
// These methods are added to Dock.prototype in dock.js.
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { motionAllowed } from '../glass/animation.js';

const MIN_SCROLL_RESOLUTION = 4;
const MAX_SCROLL_RESOLUTION = 10;

export const WindowMethods = {
    _maybeMinimizeOrMaximize(app) {
        if (!app.get_windows) {
            return;
        }

        let windows = this.getAppWindowsFiltered(app);
        if (!windows.length) {
            return;
        }

        let event = Clutter.get_current_event();
        let modifiers = event ? event.get_state() : 0;
        let shift = (modifiers & Clutter.ModifierType.SHIFT_MASK) != 0;
        let isMiddleButton = (modifiers & Clutter.ModifierType.BUTTON2_MASK) != 0;
        let isCtrlPressed = (modifiers & Clutter.ModifierType.CONTROL_MASK) != 0;
        let openNewWindow =
            app.can_open_new_window() &&
      app.state == Shell.AppState.RUNNING &&
      (isCtrlPressed || isMiddleButton);
        if (openNewWindow) return;

        let focusedWindow = null;

        windows.forEach((w) => {
            if (w.has_focus()) {
                focusedWindow = w;
            }
        });

        if (focusedWindow) {
            this.extension._hiTimer.runOnce(() => {
                if (shift) {
                    if (
                        (focusedWindow.is_maximized && focusedWindow.is_maximized()) ||
            (focusedWindow.get_maximized &&
              focusedWindow.get_maximized() == 3)
                    ) {
                        focusedWindow.unmaximize(3);
                    } else {
                        focusedWindow.maximize(3);
                    }
                } else {
                    windows.forEach((w) => {
                        w.minimize();
                    });
                }
            }, 50);
        } else {
            const hidden = windows.filter((w) => {
                return w.is_hidden();
            });

            if (!hidden.length) {
                let windows = app.get_windows().filter((w) => {
                    return w.get_monitor() == this._monitor.index;
                });
                if (windows.length > 0) {
                    this.extension._hiTimer.runOnce(() => {
                        this._raiseAndFocus(windows[0]);
                    }, 50);
                }
                return;
            }

            this.extension._hiTimer.runOnce(() => {
                windows.forEach((w) => {
                    if (w.is_hidden()) {
                        w.unminimize();
                        if (w.has_focus()) {
                            w.raise();
                        }
                    }
                });
            }, 50);
        }
    },

    _pauseAllBounce(t = 250) {
        this._pauseBounce = t;
    },

    _maybeBounce(container, justDoIt) {
        if (this._pauseBounce && this._pauseBounce > 0) {
            return;
        }
        if (!this.extension.open_app_animation || !motionAllowed()) {
            return;
        }
        if (
            !container.child.app ||
      (container.child.app &&
        container.child.app.get_n_windows &&
        !container.child.app.get_n_windows())
        ) {
            if (container.child) {
                this.animator.bounceIcon(container.child);
                return;
            }
        }
        if (container.custom_icon || justDoIt) {
            this.animator.bounceIcon(container.child);
        }
    },

    getAppWindowsFiltered(app) {
        var applyFiltering = this.extension.multi_monitor_filter != 0;

        if (applyFiltering && this.extension.multi_monitor_preference == 0) {
            applyFiltering = false;
        }

        if (applyFiltering && Main.layoutManager.monitors.length == 1) {
            applyFiltering = false;
        }

        if (applyFiltering && this.extension.multi_monitor_filter == 2) {
            var onCurrentMonitor = false;
            var onOtherMonitor = false;

            app.get_windows().forEach((w) => {
                onCurrentMonitor =
                    onCurrentMonitor || w.get_monitor() == this._monitor.index;
                onOtherMonitor =
                    onOtherMonitor || w.get_monitor() != this._monitor.index;
            });

            if (!(onCurrentMonitor && onOtherMonitor)) {
                applyFiltering = false;
            }
        }

        if (applyFiltering) {
            return app.get_windows().filter((w) => {
                return w.get_monitor() == this._monitor.index;
            });
        }
        return app.get_windows();
    },

    _onScrollEvent(obj, evt) {
        this._lastScrollEvent = evt;
        let target = this._nearestIcon;
        if (target) {
            if (this._scrollCounter < -2 || this._scrollCounter > 2)
                this._scrollCounter = 0;

            let icon = target;

            let multiplier = 1;
            if (
                evt.get_source_device().get_device_type() == 5 ||
        evt.get_source_device().get_device_name().includes('Touch')
            ) {
                multiplier = 1;
            } else {
                multiplier = 5;
            }

            let SCROLL_RESOLUTION =
                MIN_SCROLL_RESOLUTION +
        MAX_SCROLL_RESOLUTION -
        (MAX_SCROLL_RESOLUTION * this.extension.scroll_sensitivity || 0);

            if (icon._appwell && icon._appwell.app) {
                this._lastScrollObject = icon;
                let direction = evt.get_scroll_direction();
                switch (direction) {
                    case Clutter.ScrollDirection.UP:
                    case Clutter.ScrollDirection.LEFT:
                        this._scrollCounter += (1 / SCROLL_RESOLUTION) * multiplier;
                        break;
                    case Clutter.ScrollDirection.DOWN:
                    case Clutter.ScrollDirection.RIGHT:
                        this._scrollCounter -= (1 / SCROLL_RESOLUTION) * multiplier;
                        break;
                }
                this._cycleWindows(icon._appwell.app, evt);
            }
        }
    },

    _lockCycle() {
        if (this._lockedCycle) return;
        this._lockedCycle = true;
        this.extension._hiTimer.runOnce(() => {
            this._lockedCycle = false;
        }, 150);
    },

    _raiseAndFocus(w) {
        let workspaceManager = global.workspace_manager;
        let activeWs = workspaceManager.get_active_workspace();
        if (activeWs == w.get_workspace()) {
            w.raise();
            w.focus(0);
        } else {
            activeWs.activate_with_focus(w, global.get_current_time());
        }
    },

    _cycleWindows(app, evt) {
        if (this._lockedCycle) {
            this._scrollCounter = 0;
            return false;
        }

        let focusId = 0;
        let workspaceManager = global.workspace_manager;
        let activeWs = workspaceManager.get_active_workspace();

        let windows = this.getAppWindowsFiltered(app);

        if (evt.modifier_state & Clutter.ModifierType.CONTROL_MASK) {
            windows = windows.filter((w) => {
                return activeWs == w.get_workspace();
            });
        }

        let nw = windows.length;
        windows.sort((w1, w2) => {
            return w1.get_id() > w2.get_id() ? -1 : 1;
        });

        if (nw > 1) {
            for (let i = 0; i < nw; i++) {
                if (windows[i].has_focus()) {
                    focusId = i;
                }
                if (windows[i].is_hidden()) {
                    windows[i].unminimize();
                    windows[i].raise();
                }
            }

            let currentFocus = focusId;

            if (this._scrollCounter < -1 || this._scrollCounter > 1) {
                focusId += Math.round(this._scrollCounter);
                if (focusId < 0) {
                    focusId = nw - 1;
                }
                if (focusId >= nw) {
                    focusId = 0;
                }
                this._scrollCounter = 0;
            }

            if (currentFocus == focusId) return;
        } else if (nw == 1) {
            if (windows[0].is_hidden()) {
                windows[0].unminimize();
                windows[0].raise();
            }
        }

        let window = windows[focusId];
        if (window) {
            this._lockCycle();
            this._raiseAndFocus(window);
        }
    },
};
