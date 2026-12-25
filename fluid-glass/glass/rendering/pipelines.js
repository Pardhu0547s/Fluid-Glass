import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';
import { setUniformArray, setUniformFloat, setUniformVector, coglContext, safeRegisterClass } from '../platform.js';

export function splitShader(src, warn) {
    const match = src.match(/void\s+main\s*\(\s*\)\s*\{/);
    if (!match || match.index === undefined) {
        warn?.('[Fluid Glass] void main() not found; treating entire source as decl.');
        return { decl: src, body: '' };
    }
    const decl = src.substring(0, match.index);
    const rest = src.substring(match.index + match[0].length);
    let depth = 1;
    let bodyEnd = 0;
    for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '{')
            depth++;
        else if (rest[i] === '}') {
            depth--;
            if (depth === 0) {
                bodyEnd = i;
                break;
            }
        }
    }
    return { decl, body: rest.substring(0, bodyEnd) };
}

export function computeGaussianKernel(sigma, fetchPairs) {
    const sideTaps = Math.max(2, fetchPairs * 2);
    const raw = [];
    let sum = 0;
    for (let i = 0; i <= sideTaps; i++) {
        const w = Math.exp(-(i * i) / (2 * sigma * sigma));
        raw.push(w);
        sum += (i === 0) ? w : w * 2;
    }
    for (let i = 0; i <= sideTaps; i++) {
        raw[i] /= sum;
    }
    const offsets = [0];
    const weights = [raw[0]];
    for (let p = 0; p < fetchPairs; p++) {
        const i = p * 2 + 1;
        const j = i + 1;
        const w0 = raw[i] ?? 0;
        const w1 = (j <= sideTaps) ? raw[j] : 0;
        const wSum = w0 + w1;
        const offset = wSum > 0 ? (i * w0 + j * w1) / wSum : i;
        offsets.push(offset);
        weights.push(wSum);
    }
    return { offsets, weights };
}

function gaussianPipeline(ctx, pairs) {
    const pipeline = Cogl.Pipeline.new(ctx);
    configureSamplerLayer(pipeline, 0);
    const count = pairs + 1;
    const snippet = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT,
        `uniform vec2 direction;\nuniform float offsets[${count}];\nuniform float weights[${count}];\n`, null);
    snippet.set_replace(`
    vec2 uv = cogl_tex_coord_in[0].st;
    vec4 color = texture2D(cogl_sampler0, uv) * weights[0];
    for (int i = 1; i < ${count}; i++) {
        vec2 offset = direction * offsets[i];
        color += (texture2D(cogl_sampler0, uv + offset) + texture2D(cogl_sampler0, uv - offset)) * weights[i];
    }
    cogl_color_out = color;
`);
    pipeline.add_snippet(snippet);
    return pipeline;
}

const GLASS_SHADER = 'glass.frag';
const shaderSources = new Map();
let _sharedPipelines = new WeakMap();

function _sharedForContext(ctx) {
    let entry = _sharedPipelines.get(ctx);
    if (!entry) {
        entry = {
            glassSrc: null,
            passthrough: null,
            boxDown: null,
            composite: null,
            contentLens: null,
            gaussian: new Map(),
        };
        _sharedPipelines.set(ctx, entry);
    }
    return entry;
}

function shaderPath(extensionPath) {
    return `${extensionPath}/shaders/${GLASS_SHADER}`;
}

export function clearShaderSources() {
    shaderSources.clear();
    _sharedPipelines = new WeakMap();
}

export class ShaderPipelines {
    _logger;
    composite = null;
    passthrough = null;
    boxDown = null;
    _glassSource = null;

    constructor(_logger) {
        this._logger = _logger;
    }

    async load(extensionPath, cancellable = null) {
        if (!extensionPath)
            throw new Error('Missing extension path for shader loading');
        this._glassSource = await this._readFileAsync(shaderPath(extensionPath), cancellable);
    }

    loadCached(extensionPath) {
        const source = shaderSources.get(shaderPath(extensionPath));
        if (!extensionPath || source === undefined)
            return false;
        this._glassSource = source;
        return true;
    }

    clear() {
        this.composite = null;
        this.passthrough = null;
        this.boxDown = null;
    }

    _readFileAsync(path, cancellable) {
        return new Promise((resolve, reject) => {
            const file = Gio.File.new_for_path(path);
            file.load_contents_async(cancellable, (_, res) => {
                try {
                    const [ok, bytes] = file.load_contents_finish(res);
                    if (!ok) {
                        reject(new Error(`load_contents_finish returned false for ${path}`));
                    }
                    else {
                        const source = new TextDecoder('utf-8').decode(bytes);
                        shaderSources.set(path, source);
                        resolve(source);
                    }
                }
                catch (e) {
                    reject(e);
                }
            });
        });
    }

    initialize(ctx) {
        const shared = _sharedForContext(ctx);
        if (!shared.passthrough) {
            const p = Cogl.Pipeline.new(ctx);
            configureSamplerLayer(p, 0);
            shared.passthrough = p;
        }
        this.passthrough = shared.passthrough;

        if (!shared.boxDown) {
            const p = Cogl.Pipeline.new(ctx);
            configureSamplerLayer(p, 0);
            const boxSnip = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, 'uniform vec2 inv_size;\n', null);
            boxSnip.set_replace('vec2 uv = cogl_tex_coord_in[0].st;\n' +
                'vec4 c  = texture2D(cogl_sampler0, uv + vec2( 1.0,  1.0) * inv_size);\n' +
                'c += texture2D(cogl_sampler0, uv + vec2( 1.0, -1.0) * inv_size);\n' +
                'c += texture2D(cogl_sampler0, uv + vec2(-1.0,  1.0) * inv_size);\n' +
                'c += texture2D(cogl_sampler0, uv + vec2(-1.0, -1.0) * inv_size);\n' +
                'cogl_color_out = c * 0.25;\n');
            p.add_snippet(boxSnip);
            shared.boxDown = p;
        }
        this.boxDown = shared.boxDown;

        if (shared.glassSrc !== this._glassSource) {
            shared.composite = null;
            shared.glassSrc = this._glassSource;
        }
        if (!shared.composite) {
            const p = Cogl.Pipeline.new(ctx);
            configureSamplerLayer(p, 0);
            p.set_blend('RGBA = ADD(SRC_COLOR, DST_COLOR * (1 - SRC_COLOR[A]))');
            this._attachCompositeShader(p);
            shared.composite = p;
        }
        this.composite = shared.composite.copy();
    }

    _attachCompositeShader(pipeline) {
        if (!pipeline || !this._glassSource)
            return;
        const { decl, body } = splitShader(this._glassSource, message => this._logger?.warn(message));
        const snippet = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, decl, null);
        snippet.set_replace(body);
        pipeline.add_snippet(snippet);
    }
}

export function configureSamplerLayer(pipeline, layer) {
    pipeline.set_layer_wrap_mode(layer, Cogl.PipelineWrapMode.CLAMP_TO_EDGE);
    pipeline.set_layer_filters(layer, Cogl.PipelineFilter.LINEAR, Cogl.PipelineFilter.LINEAR);
}

export class RenderPasses {
    _passPipelines = new Map();

    clear() {
        this._passPipelines.clear();
    }

    pipeline(key, base) {
        const cached = this._passPipelines.get(key);
        if (cached && cached.base === base)
            return cached.copy;
        const copy = base.copy();
        copy.set_blend('RGBA = ADD(SRC_COLOR, 0)');
        this._passPipelines.set(key, { base, copy });
        return copy;
    }

    add(parentNode, targetFbo, pipeline, destW, destH) {
        targetFbo.orthographic(0, 0, destW, destH, -1, 1);
        const layerNode = Clutter.LayerNode.new_to_framebuffer(targetFbo, pipeline);
        parentNode.add_child(layerNode);
        const drawNode = Clutter.PipelineNode.new(pipeline);
        layerNode.add_child(drawNode);
        drawNode.add_texture_rectangle(new Clutter.ActorBox({ x1: 0, y1: 0, x2: destW, y2: destH }), 0, 0, 1, 1);
    }

    composite(parentNode, pipeline, dest, uv) {
        const drawNode = Clutter.PipelineNode.new(pipeline);
        parentNode.add_child(drawNode);
        drawNode.add_texture_rectangle(new Clutter.ActorBox({ x1: dest[0], y1: dest[1], x2: dest[2], y2: dest[3] }), uv[0], uv[1], uv[2], uv[3]);
    }
}

// From this radius on, the blur is soft enough to work on a quarter of the
// size: a sixteenth of the pixels.
const QUARTER_SIZE_RADIUS = 8;
const MAX_SIGMA_TEXEL = 15;
const MIN_SIGMA_TEXEL = 0.5;

// Gaussian blur of one backdrop: shrink it, then blur sideways and downwards.
// Each step has its own texture: Cogl refuses two that draw from each other.
export class BlurRenderer {
    _pipelines;
    _passes;
    _repaint;
    _targets = [];
    _result = null;
    _renderedKey = null;
    _kernel = null;
    _pair = null;
    _radius = 0;
    _shift = 1;
    _width = 0;
    _height = 0;

    constructor(_pipelines, _passes, _repaint) {
        this._pipelines = _pipelines;
        this._passes = _passes;
        this._repaint = _repaint;
    }

    get active() { return this._radius > 0; }

    get radius() { return this._radius; }

    get result() { return this._result; }

    get ready() { return this._targets.length > 0; }

    get needsCompile() { return this.active && this._pair === null; }

    setBlurRadius(radius) {
        if (radius === this._radius)
            return;
        this._radius = Math.max(0, radius);
        const shift = radius >= QUARTER_SIZE_RADIUS ? 2 : 1;
        if (shift !== this._shift || !this.active)
            this._dropTargets();
        this._shift = shift;
        this._renderedKey = null;
        if (this.active) {
            const sigma = Math.min(Math.max((radius * 0.65) / (1 << shift), MIN_SIGMA_TEXEL), MAX_SIGMA_TEXEL);
            if (sigma !== this._kernel?.sigma) {
                this._kernel = { sigma, pairs: Math.max(2, Math.ceil(sigma * 1.5)) };
                this._pair = null;
            }
        }
        this._repaint();
    }

    compilePending(ctx) {
        if (!this.needsCompile)
            return;
        const { sigma, pairs } = this._kernel;
        const { gaussian } = _sharedForContext(ctx);
        // The shader depends on the number of samples only; their distances
        // and weights are uniforms.
        if (!gaussian.has(pairs))
            gaussian.set(pairs, gaussianPipeline(ctx, pairs));
        const kernel = computeGaussianKernel(sigma, pairs);
        this._pair = ['h', 'v'].map(() => {
            const pipeline = gaussian.get(pairs).copy();
            pipeline.set_blend('RGBA = ADD(SRC_COLOR, 0)');
            setUniformArray(pipeline, 'offsets', kernel.offsets);
            setUniformArray(pipeline, 'weights', kernel.weights);
            return pipeline;
        });
    }

    fits(w, h) { return this._width === w && this._height === h; }

    resize(ctx, w, h) {
        this._dropTargets();
        const pw = Math.max(w >> this._shift, 1);
        const ph = Math.max(h >> this._shift, 1);
        for (let i = 0; i < 3; i++) {
            const texture = Cogl.Texture2D.new_with_size(ctx, pw, ph);
            this._targets.push({ texture, framebuffer: Cogl.Offscreen.new_with_texture(texture) });
        }
        this._width = w;
        this._height = h;
    }

    render(parent, source, serial) {
        this._result = null;
        if (!this._pair)
            return;
        const [small, sideways, blurred] = this._targets;
        const w = small.texture.get_width();
        const h = small.texture.get_height();
        const shrink = this._shift > 1
            ? this._passes.pipeline('shrink-box', this._pipelines.boxDown)
            : this._passes.pipeline('shrink', this._pipelines.passthrough);
        shrink.set_layer_texture(0, source);
        if (this._shift > 1)
            setUniformVector(shrink, 'inv_size', [1 / source.get_width(), 1 / source.get_height()]);
        this._passes.add(parent, small.framebuffer, shrink, w, h);
        const [across, down] = this._pair;
        across.set_layer_texture(0, small.texture);
        setUniformVector(across, 'direction', [1 / w, 0]);
        this._passes.add(parent, sideways.framebuffer, across, w, h);
        down.set_layer_texture(0, sideways.texture);
        setUniformVector(down, 'direction', [0, 1 / h]);
        this._passes.add(parent, blurred.framebuffer, down, w, h);
        this._result = blurred.texture;
        this._renderedKey = { source, serial };
    }

    // Whether the last result is still the blur of this copy of the backdrop.
    holds(source, serial) {
        return this._result !== null && this._renderedKey?.source === source && this._renderedKey.serial === serial;
    }

    clear() {
        this._dropTargets();
        this._pair = null;
    }

    _dropTargets() {
        this._targets = [];
        this._result = null;
        this._renderedKey = null;
        this._width = 0;
        this._height = 0;
    }
}

const DECL = `
uniform vec4 lens_box;
uniform vec2 lens_px;
uniform float lens_radius;
uniform float lens_band;
uniform float lens_depth;
uniform float lens_ior;
uniform float lens_opacity;

float lensBox(vec2 p) {
    vec2 q = abs(p) - (lens_box.zw - lens_box.xy) * lens_px * 0.5 + lens_radius;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - lens_radius;
}

float lensHeight(vec2 p) {
    float t = clamp(-lensBox(p) / lens_band, 0.0, 1.0);
    return sqrt(1.0 - (1.0 - t) * (1.0 - t)) * lens_band;
}
`;
const BODY = `
vec2 uv = cogl_tex_coord_in[0].st;
vec2 p = (uv - (lens_box.xy + lens_box.zw) * 0.5) * lens_px;
vec2 slope = vec2(lensHeight(p + vec2(0.5, 0.0)) - lensHeight(p - vec2(0.5, 0.0)),
                  lensHeight(p + vec2(0.0, 0.5)) - lensHeight(p - vec2(0.0, 0.5)));
vec3 ray = refract(vec3(0.0, 0.0, -1.0), normalize(vec3(-slope, 1.0)), 1.0 / max(lens_ior, 1.001));
vec2 shift = ray.xy / max(-ray.z, 0.15) * lens_depth;
vec4 color = texture2D(cogl_sampler0, clamp(uv + shift / lens_px, lens_box.xy, lens_box.zw));
float inside = 1.0 - smoothstep(-0.5, 0.5, lensBox(p));
cogl_color_out = color * (lens_opacity * inside);
`;
const DEPTH = 80;
const IOR = 1.5;
const BAND = 70;

export function rectInOffscreen(actor, rect) {
    const volume = actor.get_paint_volume();
    if (!volume)
        return null;
    const origin = volume.get_origin();
    const w = Math.round(volume.get_width()) + 3, h = Math.round(volume.get_height()) + 3;
    const x0 = Math.ceil(origin.x + volume.get_width() + 0.75) - w;
    const y0 = Math.ceil(origin.y + volume.get_height() + 0.75) - h;
    const [cx, cy, cw, ch] = rect;
    return { box: [(cx - x0) / w, (cy - y0) / h, (cx + cw - x0) / w, (cy + ch - y0) / h], width: w, height: h };
}

export const ContentLens = safeRegisterClass(class ContentLens extends Clutter.OffscreenEffect {
    _init() {
        super._init();
        this._pipeline = null;
        this._uniforms = { box: [0, 0, 1, 1], px: [1, 1], radius: 0, band: 1, depth: 0, ior: IOR };
        this._clip = [0, 0, 1, 1];
        this._scale = 1;
    }

    vfunc_paint_target(node, _paintContext) {
        const texture = this.get_texture();
        if (!texture)
            return;
        if (!this._pipeline) {
            const ctx = coglContext();
            const shared = _sharedForContext(ctx);
            if (!shared.contentLens) {
                const p = Cogl.Pipeline.new(ctx);
                configureSamplerLayer(p, 0);
                const snippet = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, DECL, null);
                snippet.set_replace(BODY);
                p.add_snippet(snippet);
                shared.contentLens = p;
            }
            this._pipeline = shared.contentLens.copy();
            this._apply();
        }
        this._locate();
        const pipeline = this._pipeline;
        pipeline.set_layer_texture(0, texture);
        setUniformFloat(pipeline, 'lens_opacity', this.get_actor().get_paint_opacity() / 255);
        const drawNode = Clutter.PipelineNode.new(pipeline);
        node.add_child(drawNode);
        drawNode.add_rectangle(new Clutter.ActorBox({ x1: 0, y1: 0, x2: texture.get_width(), y2: texture.get_height() }));
    }

    shape(clip, scale, radius, depth) {
        const u = this._uniforms;
        this._clip = clip;
        this._scale = scale;
        const half = Math.min(clip[2], clip[3]) * scale / 2;
        u.radius = Math.min(Math.max(radius, 0), half);
        u.band = Math.max(Math.min(BAND, half), 1);
        u.depth = DEPTH * depth;
        u.ior = 1 + (IOR - 1) * depth;
        this._apply();
        this.queue_repaint();
    }

    _locate() {
        const box = rectInOffscreen(this.get_actor(), this._clip);
        if (!box)
            return;
        const u = this._uniforms;
        u.box = box.box;
        u.px = [box.width * this._scale, box.height * this._scale];
        this._apply();
    }

    _apply() {
        const p = this._pipeline;
        if (!p)
            return;
        const u = this._uniforms;
        setUniformVector(p, 'lens_box', u.box);
        setUniformVector(p, 'lens_px', u.px);
        setUniformFloat(p, 'lens_radius', u.radius);
        setUniformFloat(p, 'lens_band', u.band);
        setUniformFloat(p, 'lens_depth', u.depth);
        setUniformFloat(p, 'lens_ior', u.ior);
    }
});
