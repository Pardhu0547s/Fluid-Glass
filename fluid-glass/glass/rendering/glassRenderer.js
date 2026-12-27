import Cogl from 'gi://Cogl';
import GLib from 'gi://GLib';
import { BlurRenderer, ShaderPipelines, RenderPasses } from './pipelines.js';
import { setUniformArray, setUniformFloat } from '../platform.js';
import { glassFrost, isAbsoluteClear, isDarkStyle, isHighContrast, subscribeAppearance } from '../appearance.js';
import { addFrameTicker, hexToColorArray, motionAllowed, removeFrameTicker } from '../animation.js';
import { reportError } from '../../core/log.js';

const MAX_GLASS_REGIONS = 64;
const HIGH_CONTRAST_TINT = 0.85;

const NEUTRAL_DARK = [0.11, 0.11, 0.12];
// The Liquid Glass slider at its right end. The tint grows slowly at first, so
// that the middle still shows the colors behind the glass.
const FULL_FROST_BLUR = 24;
const FULL_FROST_TINT = 0.85;
const FROST_TINT_CURVE = 1.8;
const SCHEME_FADE_MS = 320;

// The same values as in glass.frag.
const SHADOW_RADIUS = 50;
const EDGE_FEATHER = 0.75;
// Depth of the glass, which shrinks with the surface while that opens.
const MAX_Z = 92;

export class GlassRenderer {
    passes;
    pipelines;
    blur;
    uniforms;
    geometry;
    material;
    _outline = null;
    _baseOutline = [0.0, 1.0, 1.0, 1.0];
    _repaint;
    _compositeColor = new Cogl.Color();
    _lastPaintOpacity = -1;
    _boundLayerTex = null;
    _regionScratch = null;
    _lastRegionCount = -1;
    _colors = { brightness: 1.0, contrast: 1.0, saturation: 1.0 };

    constructor(params) {
        this._repaint = params.repaint;
        // Glass that carries text holds its brightness on the other side of the
        // text's, so that it stays readable; clear glass shows the backdrop as it is.
        this._carriesText = params.carriesText ?? true;
        // For surfaces whose text is always light.
        this._alwaysDark = params.alwaysDark ?? false;
        this._schemeTickId = 0;
        this._baseTint = 0;
        this._unsubscribeAppearance = subscribeAppearance(() => this._applyAppearance(true));
        this.passes = new RenderPasses();
        this.pipelines = new ShaderPipelines(params.logger);
        this.blur = new BlurRenderer(this.pipelines, this.passes, () => this._repaint());
        this.uniforms = new UniformState();
        this.geometry = new GlassGeometry(this.uniforms.values);
        this.material = new MaterialSettings(params.settings, this.uniforms, () => this._repaintIfDirty());
        this.material.initialize();
        this.uniforms.set('light_scheme', 0.0);
        this._applyAppearance(false);
        if (params.settings && params.outline) {
            this._outline = new OutlineBinding(params.settings, params.outline, () => this._applyOutline());
            this._outline.initialize();
        }
        this._applyOutline();
    }

    _applyOutline() {
        const [width, r, g, b] = this._outline?.override() ?? this._baseOutline;
        this.uniforms.set('outline_width', width);
        this.uniforms.set('outline_r', r);
        this.uniforms.set('outline_g', g);
        this.uniforms.set('outline_b', b);
        this._repaintIfDirty();
    }

    prepare(ctx) {
        if (!this.pipelines.composite) {
            this.pipelines.initialize(ctx);
            this._boundLayerTex = null;
            this._lastPaintOpacity = -1;
            this.uniforms.attach(this.pipelines.composite);
        }
        if (this.blur.needsCompile)
            this.blur.compilePending(ctx);
    }

    bindBackdrop(unblurredTex, blurRect) {
        const compPipeline = this.pipelines.composite;
        const haveBlur = this.blur.active && this.blur.result !== null;
        this.uniforms.set('blur_rect_x', blurRect[0]);
        this.uniforms.set('blur_rect_y', blurRect[1]);
        this.uniforms.set('blur_rect_w', blurRect[2]);
        this.uniforms.set('blur_rect_h', blurRect[3]);
        const layerTex = haveBlur ? this.blur.result : unblurredTex;
        this.uniforms.set('blur_tex_w', layerTex.get_width());
        this.uniforms.set('blur_tex_h', layerTex.get_height());
        if (layerTex !== this._boundLayerTex) {
            compPipeline.set_layer_texture(0, layerTex);
            this._boundLayerTex = layerTex;
        }
    }

    addComposite(node, drawRect, drawUV, paintOpacity) {
        if (paintOpacity !== this._lastPaintOpacity) {
            const opacity = paintOpacity / 255;
            this._compositeColor.init_from_4f(opacity, opacity, opacity, opacity);
            this.pipelines.composite.set_color(this._compositeColor);
            this._lastPaintOpacity = paintOpacity;
        }
        this.passes.composite(node, this.pipelines.composite, drawRect, drawUV);
    }

    cleanup() {
        this._unsubscribeAppearance();
        this._stopSchemeFade();
        this._boundLayerTex = null;
        this._lastPaintOpacity = -1;
        this._regionScratch = null;
        this._lastRegionCount = -1;
        this._outline?.clear();
        this._outline = null;
        this.material.clear();
        this.blur.clear();
        this.passes.clear();
        this.pipelines.clear();
        this.uniforms.clear();
    }

    _repaintIfDirty() {
        if (this.uniforms.takeDirty())
            this._repaint();
    }

    getResolution() {
        return [
            this.uniforms.values.get('resolution_x') ?? 0,
            this.uniforms.values.get('resolution_y') ?? 0,
        ];
    }

    setIsDock(isDock) {
        this.uniforms.set('isDock', isDock ? 1.0 : 0.0);
    }

    setPadding(pad) {
        this.uniforms.set('padding', pad);
    }

    setShadowMaxRadius(radius) {
        this.uniforms.set('shadow_max_radius', radius);
    }

    get carriesText() {
        return this._carriesText;
    }

    _applyAppearance(animate) {
        this._applyScheme(animate);
        this._applyBlur();
        this._applyTint();
        this._applyColors();
    }

    _isDark() {
        return this._alwaysDark || isDarkStyle();
    }

    // Light glass (for dark text) in the system's light style, dark glass (for
    // light text) in its dark style.
    _applyScheme(animate) {
        const target = this._isDark() ? 0.0 : 1.0;
        const start = this.uniforms.values.get('light_scheme') ?? 0.0;
        this._stopSchemeFade();
        if (start === target)
            return;
        if (!animate || !motionAllowed()) {
            this.uniforms.set('light_scheme', target);
            this._repaintIfDirty();
            return;
        }
        const startedUs = GLib.get_monotonic_time();
        this._schemeTickId = addFrameTicker(() => {
            const t = Math.min(1, (GLib.get_monotonic_time() - startedUs) / 1000 / SCHEME_FADE_MS);
            this.uniforms.set('light_scheme', start + (target - start) * t * t * (3 - 2 * t));
            this._repaintIfDirty();
            if (t < 1)
                return GLib.SOURCE_CONTINUE;
            this._schemeTickId = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    _stopSchemeFade() {
        if (this._schemeTickId)
            removeFrameTicker(this._schemeTickId);
        this._schemeTickId = 0;
    }

    setBlurRadius(radius) {
        this._baseBlur = radius;
        this._applyBlur();
    }

    // While text shows through the glass, blur at least this much (0 = off).
    setTextBlurFloor(radius) {
        const floor = Math.max(0, radius || 0);
        if (floor === (this._textBlurFloor ?? 0))
            return;
        this._textBlurFloor = floor;
        this._applyBlur();
    }

    _applyBlur() {
        let radius = Math.max(this._baseBlur ?? 24, Math.round(FULL_FROST_BLUR * glassFrost()));
        radius = Math.max(radius, this._textBlurFloor ?? 0);
        this.blur.setBlurRadius(isAbsoluteClear() ? 0 : radius);
        this._repaintIfDirty();
    }

    setTintColor(r, g, b) {
        this._tintColor = [r, g, b];
        this._applyTint();
    }

    _applyTint() {
        const neutral = this._isDark() ? NEUTRAL_DARK : [1, 1, 1];
        let least = FULL_FROST_TINT * glassFrost() ** FROST_TINT_CURVE;
        // Nearly opaque, in the color the surface's text is meant for.
        if (isHighContrast())
            least = Math.max(least, HIGH_CONTRAST_TINT);
        const tint = Math.max(this._baseTint, least);
        // White would turn dark glass milky.
        const color = this._baseTint < least || this._isDark() ? neutral : this._tintColor ?? [1, 1, 1];
        const [r, g, b] = color;
        this.uniforms.set('tint_r', r);
        this.uniforms.set('tint_g', g);
        this.uniforms.set('tint_b', b);
        this.uniforms.set('tint_strength', isAbsoluteClear() ? 0.0 : tint);
        this._repaintIfDirty();
    }

    setTintStrength(strength) {
        this._baseTint = strength;
        this._applyTint();
    }

    setCornerRadius(radius) {
        this.uniforms.set('corner_radius', radius);
        this._repaintIfDirty();
    }

    setOutline(width, r = 1.0, g = 1.0, b = 1.0) {
        this._baseOutline = [width, r, g, b];
        this._applyOutline();
    }

    setTooltipPointer(side, size, offset = 0.0) {
        this.uniforms.set('tooltip_pointer_side', side);
        this.uniforms.set('tooltip_pointer_size', size);
        this.uniforms.set('tooltip_pointer_offset', offset);
        this._repaintIfDirty();
    }

    setAnimationScale(scale) {
        this.material.setAnimationScale(scale);
        this._repaintIfDirty();
    }

    setResolution(width, height) {
        this.uniforms.set('resolution_x', width);
        this.uniforms.set('resolution_y', height);
        this._repaintIfDirty();
    }

    setGlassGeometry(x, y, w, h) {
        this.uniforms.set('dock_x', x);
        this.uniforms.set('dock_y', y);
        this.uniforms.set('dock_w', w);
        this.uniforms.set('dock_h', h);
        this.geometry.rect[0] = x;
        this.geometry.rect[1] = y;
        this.geometry.rect[2] = w;
        this.geometry.rect[3] = h;
        this._repaintIfDirty();
    }

    setMultiRegionMode(enabled) {
        this.uniforms.set('multi_region_mode', enabled ? 1.0 : 0.0);
        this.geometry.multiRegion = enabled;
        this._repaintIfDirty();
    }

    setGlassRegions(regions) {
        const count = Math.min(regions.length, MAX_GLASS_REGIONS);
        if (regions.length > MAX_GLASS_REGIONS) {
            reportError('glassRenderer.setGlassRegions', `${regions.length} regions exceed MAX_GLASS_REGIONS (${MAX_GLASS_REGIONS}); extra regions are not drawn`);
        }
        let s = this._regionScratch;
        if (!s) {
            s = {
                rx: new Array(MAX_GLASS_REGIONS).fill(0.0),
                ry: new Array(MAX_GLASS_REGIONS).fill(0.0),
                rw: new Array(MAX_GLASS_REGIONS).fill(0.0),
                rh: new Array(MAX_GLASS_REGIONS).fill(0.0),
                rBaseStrength: new Array(MAX_GLASS_REGIONS).fill(0.0),
                rRadius: new Array(MAX_GLASS_REGIONS).fill(0.0),
            };
            this._regionScratch = s;
        }
        let changed = count !== this._lastRegionCount;
        for (let i = 0; i < count; i++) {
            const region = regions[i];
            const baseStrength = region.baseStrength ?? 0.0;
            const cornerRadius = region.cornerRadius ?? 0.0;
            if (!changed &&
                s.rx[i] === region.x && s.ry[i] === region.y &&
                s.rw[i] === region.w && s.rh[i] === region.h &&
                s.rBaseStrength[i] === baseStrength && s.rRadius[i] === cornerRadius)
                continue;
            changed = true;
            s.rx[i] = region.x;
            s.ry[i] = region.y;
            s.rw[i] = region.w;
            s.rh[i] = region.h;
            s.rBaseStrength[i] = baseStrength;
            s.rRadius[i] = cornerRadius;
        }
        if (!changed)
            return;
        for (let i = count; i < this._lastRegionCount; i++) {
            s.rx[i] = 0.0;
            s.ry[i] = 0.0;
            s.rw[i] = 0.0;
            s.rh[i] = 0.0;
            s.rBaseStrength[i] = 0.0;
            s.rRadius[i] = 0.0;
        }
        this._lastRegionCount = count;
        const geomRegions = new Array(count);
        for (let i = 0; i < count; i++)
            geomRegions[i] = [s.rx[i], s.ry[i], s.rw[i], s.rh[i]];
        this.geometry.regions = geomRegions;
        this.uniforms.set('region_count', count);
        this.uniforms.setArray('region_x', s.rx);
        this.uniforms.setArray('region_y', s.ry);
        this.uniforms.setArray('region_w', s.rw);
        this.uniforms.setArray('region_h', s.rh);
        this.uniforms.setArray('region_base_strength', s.rBaseStrength);
        this.uniforms.setArray('region_r', s.rRadius);
        this._repaintIfDirty();
    }

    // The surface's own colors, and the hold on the backdrop's brightness that
    // keeps text readable.
    _applyColors() {
        const clear = isAbsoluteClear();
        for (const [name, value] of Object.entries(this._colors))
            this.uniforms.set(name, clear ? 1.0 : value);
        this.uniforms.set('carries_text', this._carriesText && !clear ? 1.0 : 0.0);
        this._repaintIfDirty();
    }

    setBrightness(brightness) {
        this._colors.brightness = brightness;
        this._applyColors();
    }

    setContrast(contrast) {
        this._colors.contrast = contrast;
        this._applyColors();
    }

    setSaturation(saturation) {
        this._colors.saturation = saturation;
        this._applyColors();
    }
}

export class GlassGeometry {
    _uniforms;

    constructor(_uniforms) {
        this._uniforms = _uniforms;
    }

    rect = [0, 0, 0, 0];
    // Where the glass is when its opening or closing animation is not running.
    restRect = null;
    regions = [];
    multiRegion = false;
    static EDGE_LENS_REACH = 96;
    static EDGE_FOOTPRINT_SPREAD = 0.9 * 32;
    static BLUR_RECT_MIN_MARGIN = 12;
    static BLUR_RECT_MIN_SAVING = 0.95;
    static BLUR_RECT_QUANTUM = 64;
    static COMPOSITE_RECT_MIN_SAVING = 0.95;

    compositeRect() {
        const drawn = this._drawnArea();
        if (!drawn)
            return null;
        const { resW, resH } = drawn;
        let [x0, y0, x1, y1] = drawn.body;
        const shadowMax = Math.max(this._uniforms.get('shadow_max_radius') ?? 0, 5);
        const reach = Math.min(SHADOW_RADIUS, this.multiRegion ? 8 : shadowMax);
        const m = Math.ceil(reach + EDGE_FEATHER + 2);
        x0 -= m;
        y0 -= m;
        x1 += m;
        y1 += m;
        const maxW = Math.round(resW);
        const maxH = Math.round(resH);
        const bx = Math.max(0, Math.floor(x0));
        const by = Math.max(0, Math.floor(y0));
        const bw = Math.min(maxW, Math.ceil(x1)) - bx;
        const bh = Math.min(maxH, Math.ceil(y1)) - by;
        if (!(bw >= 2) || !(bh >= 2))
            return null;
        if (bw * bh >= maxW * maxH * GlassGeometry.COMPOSITE_RECT_MIN_SAVING)
            return null;
        return [bx, by, bw, bh];
    }

    // The surface's resolution and the box around the glass on it, or null.
    _drawnArea(rects = this.multiRegion ? this.regions : [this.rect]) {
        const resW = this._uniforms.get('resolution_x') ?? 0;
        const resH = this._uniforms.get('resolution_y') ?? 0;
        if (!(resW >= 1) || !(resH >= 1))
            return null;
        const body = this._glassBodyUnion(rects);
        return body && { resW, resH, body };
    }

    _glassBodyUnion(rects) {
        const pad = Math.max(this._uniforms.get('padding') ?? 0, 0);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const r of rects) {
            const [rx, ry, rw, rh] = r;
            if (!(rw > 0) || !(rh > 0))
                continue;
            const ix = Math.min(pad, Math.max(rw / 2 - 1, 0));
            const iy = Math.min(pad, Math.max(rh / 2 - 1, 0));
            if (rx + ix < x0)
                x0 = rx + ix;
            if (ry + iy < y0)
                y0 = ry + iy;
            if (rx + rw - ix > x1)
                x1 = rx + rw - ix;
            if (ry + rh - iy > y1)
                y1 = ry + rh - iy;
        }
        if (!(x1 > x0) || !(y1 > y0))
            return null;
        return [x0, y0, x1, y1];
    }

    _samplingReachPx(resW, resH) {
        const chroma = Math.min(Math.max(this._uniforms.get('chroma_strength') ?? 0, 0), 1);
        const minRes = Math.max(Math.min(resW, resH), 1);
        return Math.min(0.30 * minRes, GlassGeometry.EDGE_LENS_REACH * (1 + chroma) + GlassGeometry.EDGE_FOOTPRINT_SPREAD);
    }

    // The part of the backdrop to sample. It always covers the resting place, so
    // that it keeps one size (and one set of textures) while the glass grows.
    blurRect() {
        const drawn = this.restRect && !this.multiRegion
            ? this._drawnArea([this.rect, this.restRect])
            : this._drawnArea();
        if (!drawn)
            return null;
        const { resW, resH } = drawn;
        const [x0, y0, x1, y1] = drawn.body;
        const dispPx = this._samplingReachPx(resW, resH);
        const extra = GlassGeometry.BLUR_RECT_MIN_MARGIN + EDGE_FEATHER + 2.5;
        const mx = Math.ceil(dispPx + extra);
        const my = Math.ceil(dispPx + extra);
        const maxW = Math.round(resW);
        const maxH = Math.round(resH);
        let bx = Math.max(0, Math.floor(x0 - mx));
        let by = Math.max(0, Math.floor(y0 - my));
        let bw = Math.min(maxW, Math.ceil(x1 + mx)) - bx;
        let bh = Math.min(maxH, Math.ceil(y1 + my)) - by;
        if (!(bw >= 2) || !(bh >= 2))
            return null;
        const q = GlassGeometry.BLUR_RECT_QUANTUM;
        bw = Math.min(maxW, Math.ceil(bw / q) * q);
        bh = Math.min(maxH, Math.ceil(bh / q) * q);
        bx = Math.max(0, Math.min(bx, maxW - bw));
        by = Math.max(0, Math.min(by, maxH - bh));
        if (bw * bh >= resW * resH * GlassGeometry.BLUR_RECT_MIN_SAVING)
            return null;
        return [bx, by, bw, bh];
    }
}

// The shader's values. They are kept while there is no pipeline yet, and from
// then on go to it only when they change.
export class UniformState {
    values = new Map();
    _arrays = new Map();
    _pipeline = null;
    _dirty = false;

    attach(pipeline) {
        this._pipeline = pipeline;
        if (!pipeline)
            return;
        for (const [name, value] of this.values)
            setUniformFloat(pipeline, name, value);
        for (const [name, values] of this._arrays)
            setUniformArray(pipeline, name, values);
    }

    // Whether anything changed since the last call.
    takeDirty() {
        const dirty = this._dirty;
        this._dirty = false;
        return dirty;
    }

    clear() {
        this.attach(null);
        this.values.clear();
        this._arrays.clear();
        this._dirty = false;
    }

    set(name, value) {
        if (this.values.get(name) === value)
            return;
        this.values.set(name, value);
        this._dirty = true;
        if (this._pipeline)
            setUniformFloat(this._pipeline, name, value);
    }

    setArray(name, values) {
        if (this._arrays.get(name)?.every((v, i) => v === values[i]))
            return;
        this._arrays.set(name, values.slice());
        this._dirty = true;
        if (this._pipeline)
            setUniformArray(this._pipeline, name, values);
    }
}

// Optics the presets change: setting and shader value.
const OPTICS = [
    ['glass-displacement-scale', 'displacement_scale'],
    ['glass-chroma-strength', 'chroma_strength'],
];

class MaterialSettings {
    _settings;
    _uniforms;
    _repaintIfDirty;
    _settingsIds = [];

    constructor(_settings, _uniforms, _repaintIfDirty) {
        this._settings = _settings;
        this._uniforms = _uniforms;
        this._repaintIfDirty = _repaintIfDirty;
    }

    initialize() {
        this._uniforms.set('resolution_x', 0.0);
        this._uniforms.set('resolution_y', 0.0);
        this._uniforms.set('corner_radius', 60.0);
        this._uniforms.set('brightness', 1.0);
        this._uniforms.set('contrast', 1.0);
        this._uniforms.set('saturation', 1.0);
        this._uniforms.set('padding', 20.0);
        this._uniforms.set('shadow_max_radius', 180.0);
        this._uniforms.set('isDock', 0.0);
        this._uniforms.set('outline_width', 0.0);
        this._uniforms.set('outline_r', 1.0);
        this._uniforms.set('outline_g', 1.0);
        this._uniforms.set('outline_b', 1.0);
        this._uniforms.set('dock_x', 0.0);
        this._uniforms.set('dock_y', 0.0);
        this._uniforms.set('dock_w', 0.0);
        this._uniforms.set('dock_h', 0.0);
        this._uniforms.set('multi_region_mode', 0.0);
        this._uniforms.set('region_count', 0.0);
        this._uniforms.set('tooltip_pointer_side', 0.0);
        this._uniforms.set('tooltip_pointer_size', 0.0);
        this._uniforms.set('tooltip_pointer_offset', 0.0);
        this._uniforms.set('blur_rect_x', 0.0);
        this._uniforms.set('blur_rect_y', 0.0);
        this._uniforms.set('blur_rect_w', 0.0);
        this._uniforms.set('blur_rect_h', 0.0);
        this._uniforms.set('blur_tex_w', 0.0);
        this._uniforms.set('blur_tex_h', 0.0);
        this._uniforms.set('tint_strength', 0.0);
        this._uniforms.set('tint_r', 1.0);
        this._uniforms.set('tint_g', 1.0);
        this._uniforms.set('tint_b', 1.0);
        this._uniforms.set('max_z', MAX_Z);
        for (const [key, uniform] of OPTICS) {
            const apply = () => this._uniforms.set(uniform, this._settings.get_double(key));
            apply();
            this._settingsIds.push(this._settings.connect(`changed::${key}`, () => {
                apply();
                this._repaintIfDirty();
            }));
        }
    }

    clear() {
        this._settingsIds.forEach(id => this._settings.disconnect(id));
        this._settingsIds = [];
    }

    setAnimationScale(scale) {
        this._uniforms.set('displacement_scale', this._settings.get_double('glass-displacement-scale') * scale);
        this._uniforms.set('max_z', MAX_Z * scale);
    }
}

export class OutlineBinding {
    _settings;
    _keys = null;
    _onChange;
    _ids = [];

    constructor(settings, prefix, onChange) {
        this._settings = settings;
        this._onChange = onChange;
        const keys = {
            enabled: `${prefix}-outline-enabled`,
            width: `${prefix}-outline-width`,
            color: `${prefix}-outline-color`,
        };
        const schema = settings.settings_schema;
        if (Object.values(keys).every(k => schema?.has_key(k)))
            this._keys = keys;
    }

    initialize() {
        if (!this._keys)
            return;
        this._ids = Object.values(this._keys).map(key =>
            this._settings.connect(`changed::${key}`, () => this._onChange()));
    }

    clear() {
        this._ids.forEach(id => this._settings.disconnect(id));
        this._ids = [];
    }

    override() {
        if (!this._keys || !this._settings.get_boolean(this._keys.enabled))
            return null;
        return [
            this._settings.get_double(this._keys.width),
            ...hexToColorArray(this._settings.get_string(this._keys.color)),
        ];
    }
}
