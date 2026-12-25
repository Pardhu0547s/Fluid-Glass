import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import { isActorValid } from './actors.js';
import { addFrameTicker, crossFadeColorAt, hexToRgb, motionAllowed, removeFrameTicker } from './animation.js';
import { isDarkStyle, subscribeAppearance } from './appearance.js';
import { ownBackgroundLuminance } from './backdropSampling.js';
import { DARK_TEXT, LIGHT_TEXT, wantsDarkText } from './luminance.js';

// Colors the text on glass: light text in the system's dark style, dark text in
// its light style. The glass has the same choice (see glassRenderer.js), and its
// shader holds the backdrop on the right side of that text (see glass.frag).

const FADE_MS = 320;

// Gives actors one of two style classes; the stylesheet does the rest.
export class ClassPainter {
    constructor(actors, lightClass, darkClass) {
        this.actors = actors;
        this._classes = [darkClass, lightClass];
        this._styled = new Set();
    }

    paint(darkText) {
        for (const actor of this.actors()) {
            actor.remove_style_class_name(this._classes[Number(!darkText)]);
            actor.add_style_class_name(this._classes[Number(darkText)]);
            this._styled.add(actor);
        }
    }

    clear() {
        for (const actor of this._styled) {
            if (isActorValid(actor))
                this._classes.forEach(name => actor.remove_style_class_name(name));
        }
        this._styled.clear();
    }
}

// Colors every label and icon under some roots, including those added later.
// Text on an opaque background of its own (a selected row) is colored for that
// background. Options: `inherit` colors only the roots, for stylesheets that
// derive their colors from them; `skip` leaves out subtrees.
export class TextPainter {
    constructor(actors, { inherit = false, skip = () => false } = {}) {
        this.actors = actors;
        this._inherit = inherit;
        this._skip = skip;
        this._darkText = null;
        this._styled = new Map();
        this._watched = new Map();
        this._recolorId = 0;
        this._fadeId = 0;
        this._fading = [];
        this._writing = false;
    }

    get isFading() {
        return this._fadeId !== 0;
    }

    paint(darkText, animate) {
        this._darkText = darkText;
        this._recolor(animate);
    }

    clear() {
        this._finishFade();
        if (this._recolorId)
            global.compositor.get_laters().remove(this._recolorId);
        this._recolorId = 0;
        this._darkText = null;
        for (const [actor, ids] of this._watched)
            ids.forEach(id => actor.disconnect(id));
        this._watched.clear();
        for (const [actor, entry] of this._styled) {
            actor.disconnect(entry.destroyId);
            if (actor.get_style() === entry.written)
                actor.set_style(entry.style);
        }
        this._styled.clear();
    }

    _recolor(animate) {
        this._finishFade();
        for (const root of this.actors().filter(isActorValid)) {
            if (this._inherit)
                this._color(root, this._darkText);
            else
                this._colorTree(root, root, false);
        }
        if (this._fading.length === 0)
            return;
        if (!animate || !motionAllowed()) {
            this._finishFade();
            return;
        }
        const startedUs = GLib.get_monotonic_time();
        this._fadeId = addFrameTicker(() => {
            const progress = (GLib.get_monotonic_time() - startedUs) / 1000 / FADE_MS;
            if (progress >= 1) {
                this._fadeId = 0;
                this._finishFade();
                return GLib.SOURCE_REMOVE;
            }
            for (const { actor, from, to, alpha } of this._fading)
                this._write(actor, crossFadeColorAt(from, alpha, to, alpha, progress));
            return GLib.SOURCE_CONTINUE;
        });
    }

    _finishFade() {
        if (this._fadeId)
            removeFrameTicker(this._fadeId);
        this._fadeId = 0;
        for (const { actor, to, alpha } of this._fading)
            this._write(actor, { ...to, a: alpha });
        this._fading = [];
    }

    _colorTree(actor, root, disabled) {
        if (this._skip(actor))
            return;
        const leaf = actor instanceof St.Label || actor instanceof St.Icon;
        if (!leaf || !actor.visible)
            this._watch(actor);
        if (!actor.visible)
            return;
        disabled ||= actor._sensitive === false || (actor instanceof St.Button && !actor.reactive);
        if (leaf || actor instanceof St.Button ||
            (actor instanceof St.Widget && actor.has_style_class_name('level'))) {
            const own = ownBackgroundLuminance(actor, root);
            this._color(actor, own === null ? this._darkText : wantsDarkText(own), disabled);
        }
        if (leaf)
            return;
        for (const child of actor.get_children())
            this._colorTree(child, root, disabled);
    }

    _watch(actor) {
        if (this._watched.has(actor))
            return;
        const ids = [
            actor.connect('child-added', () => this._queueRecolor()),
            actor.connect('notify::visible', () => this._queueRecolor()),
            actor.connect('destroy', () => this._watched.delete(actor)),
        ];
        // A row gains or loses its own background when it is pointed at.
        if (actor instanceof St.Widget)
            ids.push(actor.connect('style-changed', () => this._queueRecolor()));
        this._watched.set(actor, ids);
    }

    _queueRecolor() {
        if (this._recolorId || this._writing || this._darkText === null)
            return;
        this._recolorId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._recolorId = 0;
            if (!this.isFading)
                this._recolor(false);
            return GLib.SOURCE_REMOVE;
        });
    }

    _color(actor, darkText, disabled = false) {
        let entry = this._styled.get(actor);
        if (!entry) {
            entry = { style: null, written: undefined, color: null, alpha: 1 };
            entry.destroyId = actor.connect('destroy', () => {
                this._styled.delete(actor);
                this._fading = this._fading.filter(fade => fade.actor !== actor);
            });
            this._styled.set(actor, entry);
        }
        const color = darkText ? DARK_TEXT : LIGHT_TEXT;
        const alpha = disabled ? 0.5 : 1;
        if (entry.color === color && entry.alpha === alpha && actor.get_style() === entry.written)
            return;
        const from = entry.color;
        entry.color = color;
        entry.alpha = alpha;
        const to = hexToRgb(color);
        if (from === null || from === color)
            this._write(actor, { ...to, a: alpha });
        else
            this._fading.push({ actor, from: hexToRgb(from), to, alpha });
    }

    _write(actor, { r, g, b, a }) {
        const entry = this._styled.get(actor);
        // Someone else restyled the actor: build on their style from now on.
        if (actor.get_style() !== entry.written)
            entry.style = actor.get_style();
        const color = `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
        const own = entry.style ? `${entry.style.trim().replace(/;$/, '')}; ` : '';
        // No text shadow: it blurs the letters, and a dark one smudges dark text.
        const css = actor.has_style_class_name('level')
            ? `-barlevel-active-background-color: ${color}; -barlevel-background-color: rgba(${r}, ${g}, ${b}, ${(a * 0.3).toFixed(3)});`
            : `color: ${color}; -st-icon-foreground-color: ${color}; text-shadow: none;`;
        entry.written = own + css;
        this._writing = true;
        actor.set_style(entry.written);
        this._writing = false;
    }
}

// Keeps the text of one surface in the right color while the surface is shown.
// `painters` are ClassPainter / TextPainter objects.
export class GlassText {
    constructor(...painters) {
        this._painters = painters;
        this._unsubscribe = null;
    }

    // The surface is being shown.
    start() {
        this._unsubscribe ??= subscribeAppearance(() => this._paint(true));
        this._paint(false);
    }

    // The surface is being hidden; it keeps its look while it fades out.
    stop() {
        this._unsubscribe?.();
        this._unsubscribe = null;
    }

    // The surface has new actors.
    refresh() {
        if (this._unsubscribe)
            this._paint(false);
    }

    // Give the actors their own look back.
    clear() {
        this.stop();
        this._painters.forEach(painter => painter.clear());
    }

    _paint(animate) {
        this._painters.forEach(painter => painter.paint(!isDarkStyle(), animate));
    }
}
