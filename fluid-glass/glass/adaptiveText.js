import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import { getTransformedRect, isActorValid } from './actors.js';
import { addFrameTicker, crossFadeColorAt, hexToRgb, motionAllowed, removeFrameTicker } from './animation.js';
import { isDarkGlass } from './appearance.js';
import { coveredBy, ownBackgroundLuminance, readBackdropCopy, readStage } from './backdropSampling.js';
import { DARK_TEXT, LIGHT_TEXT, meanLuminance, throughGlass, wantsDarkText, weightedMean } from './luminance.js';
import { subscribeSceneEvents } from './sceneEvents.js';
import { reportError } from '../core/log.js';

// Keeps the text on a glass surface readable.
//
// Each surface makes one choice: light text on dark glass, or dark text on
// light glass, whichever is closer to what is behind it. The glass shader then
// holds the backdrop on the right side of that text (see glass.frag), so the
// whole surface reads as one piece wherever its text sits.

const SAMPLE_MAX_EDGE = 32;
const FADE_MS = 320;
const INVALIDATE_MS = 100;
const LAYOUT_RETRIES = 10;

// Where `actor` rests on the stage, ignoring its own scale and translation
// (an opening animation), or null before it has been laid out.
export function restingRect(actor) {
    const parent = actor?.get_parent();
    if (!parent || !actor.has_allocation())
        return null;
    const [px, py] = parent.get_transformed_position();
    const box = actor.get_allocation_box();
    const rect = { x: px + box.x1, y: py + box.y1, width: box.get_width(), height: box.get_height() };
    return Object.values(rect).every(Number.isFinite) ? rect : null;
}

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
        if (!actor.visible || this._skip(actor))
            return;
        disabled ||= actor._sensitive === false || (actor instanceof St.Button && !actor.reactive);
        if (actor instanceof St.Label || actor instanceof St.Icon || actor instanceof St.Button ||
            (actor instanceof St.Widget && actor.has_style_class_name('level'))) {
            const own = ownBackgroundLuminance(actor, root);
            this._color(actor, own === null ? this._darkText : wantsDarkText(own), disabled);
        }
        if (actor instanceof St.Label || actor instanceof St.Icon)
            return;
        this._watch(actor);
        for (const child of actor.get_children())
            this._colorTree(child, root, disabled);
    }

    _watch(container) {
        if (this._watched.has(container))
            return;
        const ids = [
            container.connect('child-added', () => this._queueRecolor()),
            container.connect('destroy', () => this._watched.delete(container)),
        ];
        // A row gains or loses its own background when it is pointed at.
        if (container instanceof St.Widget)
            ids.push(container.connect('style-changed', () => this._queueRecolor()));
        this._watched.set(container, ids);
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

// Options:
//   settings, prefix  where `<prefix>-enable-adaptive-text-color` and
//                     `<prefix>-adaptive-text-preference` live
//   glasses()         the surface's glass actors
//   rect()            the part of the stage the surface covers when at rest;
//                     by default, each of the first painter's actors counts
//                     for the area it covers
//   painters          ClassPainter / TextPainter objects that show the choice
export class AdaptiveText {
    constructor({ settings, prefix, glasses, rect, painters }) {
        this._settings = settings;
        this._keys = { enable: `${prefix}-enable-adaptive-text-color`, preference: `${prefix}-adaptive-text-preference` };
        this._glasses = glasses;
        this._rects = rect ? () => [rect()] : () => this._paintedRects();
        this._painters = painters;
        this._darkText = null;
        this._run = 0;
        this._measuring = false;
        this._measureAgain = false;
        this._delayId = 0;
        this._retries = 0;
        this._unsubscribe = null;
        this._settingsIds = Object.values(this._keys).map(key => settings.connect(`changed::${key}`, () => this._update()));
    }

    get isFading() {
        return this._painters.some(painter => painter.isFading);
    }

    // The surface is being shown. Its last choice is used until the new
    // measurement arrives, which is normally before the first frame.
    start() {
        this.stop();
        this._unsubscribe = subscribeSceneEvents(() => this._update());
        this._show(this._darkText ?? false, false);
        this._retries = LAYOUT_RETRIES;
        this._delayId = GLib.idle_add(GLib.PRIORITY_HIGH, () => {
            this._delayId = 0;
            this._update(false);
            return GLib.SOURCE_REMOVE;
        });
    }

    // The surface is being hidden; it keeps its look while it fades out.
    stop() {
        this._run++;
        this._measuring = this._measureAgain = false;
        this._unsubscribe?.();
        this._unsubscribe = null;
        this._cancelDelay();
    }

    // The surface moved or was resized.
    invalidate() {
        this._retries = LAYOUT_RETRIES;
        this._updateSoon();
    }

    _updateSoon() {
        if (!this._unsubscribe || this._delayId)
            return;
        this._delayId = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, INVALIDATE_MS, () => {
            this._delayId = 0;
            this._update();
            return GLib.SOURCE_REMOVE;
        });
    }

    // The surface has new actors or new glass: give them the current choice.
    refresh() {
        if (this._unsubscribe)
            this._show(this._darkText ?? false, false);
    }

    // Give the actors their own look back.
    clear() {
        this.stop();
        this._painters.forEach(painter => painter.clear());
    }

    destroy() {
        this.clear();
        this._settingsIds.forEach(id => this._settings.disconnect(id));
        this._settingsIds = [];
    }

    _cancelDelay() {
        if (this._delayId)
            GLib.Source.remove(this._delayId);
        this._delayId = 0;
    }

    _show(darkText, animate) {
        this._darkText = darkText;
        this._liveGlasses().forEach(glass => glass.setLightScheme(darkText, animate));
        this._painters.forEach(painter => painter.paint(darkText, animate));
    }

    _liveGlasses() {
        return this._glasses().filter(glass => glass && isActorValid(glass));
    }

    async _update(animate = true) {
        if (!this._unsubscribe)
            return;
        if (this._measuring) {
            this._measureAgain = true;
            return;
        }
        const run = this._run;
        this._measuring = true;
        let darkText = this._darkText ?? false;
        try {
            darkText = await this._decide();
        } catch (e) {
            reportError('glass/adaptiveText.js', e);
        }
        if (run !== this._run)
            return;
        this._measuring = false;
        this._show(darkText, animate);
        if (this._measureAgain) {
            this._measureAgain = false;
            this._update();
        }
    }

    async _decide() {
        const glasses = this._liveGlasses();
        if (!this._settings.get_boolean(this._keys.enable) || (isDarkGlass() && glasses.some(glass => glass.carriesText)))
            return false;
        const rects = this._rects().filter(rect => rect?.width >= 1 && rect.height >= 1);
        if (rects.length === 0) {
            // Not laid out yet: look again shortly.
            if (this._retries-- > 0)
                this._updateSoon();
            return this._darkText ?? false;
        }
        const areas = rects.map(rect => rect.width * rect.height);
        const measured = await Promise.all(rects.map(rect => this._measure(rect, glasses)));
        const luminance = weightedMean(measured, areas);
        if (luminance === null)
            return this._darkText ?? false;
        return wantsDarkText(luminance, this._settings.get_string(this._keys.preference), this._darkText);
    }

    // Mean luminance behind `rect`, as the glass shows it.
    async _measure(rect, glasses) {
        const copy = glasses.map(glass => glass.backdropCopy()).find(c => {
            const area = c && coveredBy(c, rect);
            return area && area.width * area.height >= rect.width * rect.height * 0.9;
        });
        const image = copy
            ? await readBackdropCopy(copy, rect, SAMPLE_MAX_EDGE)
            : await readStage(rect, SAMPLE_MAX_EDGE, [...glasses, ...this._painters.flatMap(painter => painter.actors())]);
        const luminance = image && meanLuminance(image);
        const glass = glasses.find(g => g.carriesText);
        return luminance !== null && glass ? throughGlass(luminance, glass.uniformValues) : luminance;
    }

    _paintedRects() {
        return this._painters[0].actors().filter(actor => actor.mapped).map(actor => {
            const [x, y, width, height] = getTransformedRect(actor);
            return { x, y, width, height };
        });
    }
}
