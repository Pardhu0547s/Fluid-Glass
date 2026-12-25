import Clutter from 'gi://Clutter';
import { motionAllowed, Spring, stepMenuSpring } from '../animation.js';

const FADE_MS = 170;

// Grows a window from its centre with the same spring as the menus and the
// Control Center; its glass follows the rectangle step() returns. `root` holds
// both and fades in with them.
export class OpeningSpring {
    constructor(root, panel, now) {
        this._root = root;
        this._panel = panel;
        this._last = now;
        this._spring = null;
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

    get running() {
        return this._spring !== null;
    }

    // Where the window shows at `now`, given where it rests.
    step([x, y, width, height], now) {
        const frame = stepMenuSpring(this._spring, (now - this._last) / 1000);
        this._last = now;
        const scale = frame.stopped ? 1 : frame.scale;
        this._panel.set_scale(scale, scale);
        if (this._root)
            this._root.opacity = frame.opacity;
        if (frame.stopped)
            this._spring = null;
        return [x + width * (1 - scale) / 2, y + height * (1 - scale) / 2, width * scale, height * scale];
    }
}
