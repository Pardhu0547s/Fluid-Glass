import Meta from 'gi://Meta';

import { DockPosition } from './position.js';
import { isInRect, isOverlapRect } from './utils.js';
import { reportError } from '../core/report.js';

const DEBOUNCE_HIDE_TIMEOUT = 120;
const PRESSURE_SENSE_DISTANCE = 40;

const handledWindowTypes = [
    Meta.WindowType.NORMAL,
    Meta.WindowType.DIALOG,
    Meta.WindowType.MODAL_DIALOG,
    Meta.WindowType.UTILITY,
];

export let AutoHide = class {
    enable() {
        if (this._enabled) return;
        this._enabled = true;
        this._shown = true;
        this._dwell = 0;
    }

    disable() {
        if (!this._enabled) return;
        if (this.extension._hiTimer) {
            this.extension._hiTimer.cancel(this._animationSeq);
        }

        this.show();

        this._enabled = false;

        let actors = global.get_window_actors();
        let windows = actors.map((a) => a.get_meta_window());
        windows.forEach((w) => {
            if (w._tracked) {
                this._untrack(w);
            }
        });
    }

    _getScaleFactor() {
        let scaleFactor = this.dock._monitor.geometry_scale;
        return scaleFactor;
    }

    _onMotionEvent() {
        if (this.extension.pressure_sense && !this._shown) {
            let monitor = this.dock._monitor;
            let pointer = global.get_pointer();
            if (this.extension.simulated_pointer) {
                pointer = [...this.extension.simulated_pointer];
            }

            let sw = monitor.width;
            let sh = monitor.height;
            let scale = this._getScaleFactor();
            let area = scale * (PRESSURE_SENSE_DISTANCE * PRESSURE_SENSE_DISTANCE);
            let dx = 0;
            let dy = 0;

            if (this.last_pointer) {
                dx = pointer[0] - this.last_pointer[0];
                dx = dx * dx;
                dy = pointer[1] - this.last_pointer[1];
                dy = dy * dy;
            }

            let dwellCount =
                80 - 60 * (this.extension.pressure_sense_sensitivity || 0);

            if (this.dock.isVertical()) {
                if (
                    (this.dock._position == DockPosition.RIGHT &&
            dy < area &&
            pointer[0] > monitor.x + sw - 4) ||
          (this.dock._position == DockPosition.LEFT &&
            dy < area &&
            pointer[0] < monitor.x + 4)
                ) {
                    this._dwell++;
                } else {
                    this._dwell = 0;
                    this.last_pointer = pointer;
                }
            } else {
                if (dx < area && pointer[1] + 4 > monitor.y + sh) {
                    this._dwell++;
                } else {
                    this._dwell = 0;
                    this.last_pointer = pointer;
                }
            }

            if (this._dwell > dwellCount) {
                this.show();
            }
        }
    }

    _onEnterEvent() {
        if (!this.extension.pressure_sense) {
            this.show();
        }
    }

    _onLeaveEvent() {
        if (this._shown) {
            this._dwell = 0;
            this._debounceCheckHide();
        }
    }

    _onFocusWindow() {
        this._debounceCheckHide();
    }

    _onFullScreen() {
        this._debounceCheckHide();
    }

    show() {
        if (!this.dock._monitor || this.dock._monitor.inFullscreen) {
            return;
        }
        this._dwell = 0;
        this.frameDelay = 0;
        this._shown = true;
        this.dock.slideIn();
    }

    hide() {
        this._dwell = 0;
        this.frameDelay = 10;
        this._shown = false;
        this.dock.slideOut();
    }

    _track(window) {
        if (!window._tracked) {
            window.connectObject(
                'position-changed',
                () => {
                    this.dock.extension.checkHide();
                },
                'size-changed',
                () => {
                    this.dock.extension.checkHide();
                },
                this
            );
            window._tracked = true;
        }
    }

    _untrack(window) {
        try {
            if (window && window._tracked) {
                window.disconnectObject(this);
                window._tracked = false;
            }
        } catch (e) {
            reportError('dock/autohide.js:158', e);
        }
    }

    _checkOverlap() {
        if (this.extension._inOverview) {
            return false;
        }
        let pointer = global.get_pointer();
        if (this.extension.simulated_pointer) {
            pointer = [...this.extension.simulated_pointer];
        }

        let pos = this.dock.struts.get_transformed_position();
        let rect = {
            x: pos[0],
            y: pos[1],
            w: this.dock.struts.width,
            h: this.dock.struts.height,
        };
        let arect = [rect.x, rect.y, rect.w, rect.h];

        if (!this.extension.autohide_dash) {
            return false;
        }

        if (this.dock._isWithinDash(pointer) || isInRect(arect, pointer)) {
            return false;
        }

        if (!this.extension.autohide_dodge) {
            return true;
        }

        if (this.dock._monitor && this.dock._monitor.inFullscreen) {
            return true;
        }

        let monitor = this.dock._monitor;
        let actors = global.get_window_actors();
        let windows = actors.map((a) => {
            let w = a.get_meta_window();
            w._parent = a;
            return w;
        });
        windows = windows.filter((w) => w.can_close());
        windows = windows.filter((w) => w.get_monitor() == monitor.index);
        let workspace = global.workspace_manager.get_active_workspace_index();
        windows = windows.filter(
            (w) =>
                workspace == w.get_workspace().index() && w.showing_on_its_workspace()
        );
        windows = windows.filter((w) => w.get_window_type() in handledWindowTypes);

        let isOverlapped = false;
        let dockRect = this.dock.struts.get_transformed_position();
        dockRect.push(this.dock.struts.width);
        dockRect.push(this.dock.struts.height);

        windows.forEach((w) => {
            this._track(w);
            if (isOverlapped) return;

            let frame = w.get_frame_rect();
            let win = [frame.x, frame.y, frame.width, frame.height];

            if (isOverlapRect(dockRect, win)) {
                isOverlapped = true;
            }
        });

        this.windows = windows;

        return isOverlapped;
    }

    _debounceCheckHide() {
        if (this.extension._loTimer) {
            if (!this._debounceCheckSeq) {
                this._debounceCheckSeq = this.extension._loTimer.runDebounced(
                    () => {
                        this._checkHide();
                    },
                    DEBOUNCE_HIDE_TIMEOUT,
                    'debounceCheckHide'
                );
            } else {
                this.extension._loTimer.runDebounced(this._debounceCheckSeq);
            }
        }
    }

    _checkHide() {
        if (this._enabled) {
            if (this._checkOverlap()) {
                this.hide();
            } else {
                this.show();
            }
        }
    }
};
