import { motionAllowed, Spring, stepMenuSpring } from '../animation.js';

// Grows a window from its centre with the same spring as the menus and the
// Control Center; its glass follows the rectangle step() returns.
export class OpeningSpring {
    constructor(panel, now) {
        this._panel = panel;
        this._last = now;
        this._spring = null;
        panel.set_pivot_point(0.5, 0.5);
        if (motionAllowed()) {
            this._spring = new Spring(120, 22, 1.0);
            this._spring.target = 1;
        }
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
        if (frame.stopped)
            this._spring = null;
        return [x + width * (1 - scale) / 2, y + height * (1 - scale) / 2, width * scale, height * scale];
    }
}
