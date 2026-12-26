import Clutter from 'gi://Clutter';
import { motionAllowed, Spring, stepMenuSpring } from '../animation.js';

const FADE_MS = 170;
const START_SCALE = 0.2;
// A closing window has faded away before it has shrunk this far.
const CLOSED_AT = 0.04;

// Grows a window with the same spring as the menus and the Control Center; its
// glass follows the rectangle step() returns. `root` holds both and fades with
// them. The window grows out of `home`, a point in `root`, or out of its own
// centre when that is null; close() shrinks it back there.
export class OpeningSpring {
    constructor(root, panel, now, home = null) {
        this._root = root;
        this._panel = panel;
        this._home = home;
        this._last = now;
        this._spring = null;
        this._closeOpacity = 255;
        panel.set_pivot_point(0.5, 0.5);
        if (motionAllowed()) {
            this._spring = new Spring(120, 22, 1.0);
            this._spring.target = 1;
        } else {
            root.ease({ opacity: 255, duration: FADE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD });
        }
    }

    // Something else sets the opacity from now on.
    stopFading() {
        this._root = null;
    }

    // Shrinks the window away, from wherever it is now.
    close(root, now) {
        if (!this._spring) {
            this._spring = new Spring(120, 22, 1.0);
            this._spring.value = 1;
        }
        this._spring.target = 0;
        this._last = now;
        this._root = root;
        this._closeOpacity = root.opacity;
    }

    get running() {
        return this._spring !== null;
    }

    // Where the window shows at `now`, given where it rests.
    step([x, y, width, height], now) {
        const { closing, stopped, opacity } = stepMenuSpring(this._spring, (now - this._last) / 1000);
        this._last = now;
        const done = stopped || (closing && this._spring.value < CLOSED_AT);
        const progress = done ? Number(!closing) : this._spring.value;
        const scale = START_SCALE + (1 - START_SCALE) * progress;
        const [restX, restY] = [x + width / 2, y + height / 2];
        const [homeX, homeY] = this._home ?? [restX, restY];
        const [moveX, moveY] = [(homeX - restX) * (1 - progress), (homeY - restY) * (1 - progress)];
        this._panel.set_scale(scale, scale);
        this._panel.set_translation(moveX, moveY, 0);
        if (this._root)
            this._root.opacity = closing ? Math.min(progress * 2, 1) * this._closeOpacity : opacity;
        if (done)
            this._spring = null;
        return [restX + moveX - width * scale / 2, restY + moveY - height * scale / 2, width * scale, height * scale];
    }
}
