import Clutter from 'gi://Clutter';
import { motionAllowed, Spring, stepMenuSpring } from '../animation.js';

const FADE_MS = 170;
// A closing window has faded away before it is this close to its first size.
const CLOSED_AT = 0.04;

// How a window opens: the size it starts from, and how much of the way it has
// gone when it has fully faded in.
// GROW: out of its centre, like the menus and the Control Center.
export const GROW = { startScale: 0.2, fadeBy: 0.3 };
// ZOOM: comes to rest from slightly too large, like Launchpad on macOS.
export const ZOOM = { startScale: 1.18, fadeBy: 0.7 };

// Opens a window around its centre with the menus' spring; its glass follows
// the rectangle step() returns. `root` holds both and fades with them. close()
// plays it backwards.
export class OpeningSpring {
    constructor(root, panel, now, style) {
        this._root = root;
        this._panel = panel;
        this._style = style;
        this._last = now;
        this._spring = null;
        this._fullOpacity = 255;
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

    // Plays the opening backwards, from wherever the window is now.
    close(root, now) {
        if (!this._spring) {
            this._spring = new Spring(120, 22, 1.0);
            this._spring.value = 1;
        }
        this._spring.target = 0;
        this._last = now;
        this._root = root;
        this._fullOpacity = root.opacity / Math.max(this._faded(this._spring.value), 0.01);
    }

    get running() {
        return this._spring !== null;
    }

    // The largest the window gets on its way, given where it rests. The glass
    // keeps one set of textures for all of it.
    largest(rest) {
        return this._scaled(rest, Math.max(this._style.startScale, 1));
    }

    // Where the window shows at `now`, given where it rests.
    step(rest, now) {
        const { closing, stopped } = stepMenuSpring(this._spring, (now - this._last) / 1000);
        this._last = now;
        const done = stopped || (closing && this._spring.value < CLOSED_AT);
        const progress = done ? Number(!closing) : this._spring.value;
        const { startScale } = this._style;
        const scale = startScale + (1 - startScale) * progress;
        this._panel.set_scale(scale, scale);
        if (this._root)
            this._root.opacity = Math.min(Math.round(this._faded(progress) * this._fullOpacity), 255);
        if (done)
            this._spring = null;
        return this._scaled(rest, scale);
    }

    // How visible the window is, from 0 to 1, after `progress` of the way.
    _faded(progress) {
        return Math.min(Math.max(progress, 0) / this._style.fadeBy, 1);
    }

    _scaled([x, y, width, height], scale) {
        return [x + width * (1 - scale) / 2, y + height * (1 - scale) / 2, width * scale, height * scale];
    }
}
