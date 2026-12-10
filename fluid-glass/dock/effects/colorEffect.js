// Dock icon colour effects (tint and monochrome).
//
// Each effect is one GLSL fragment snippet that rewrites `cogl_color_out`
// (premultiplied RGBA of the icon pixel) by mixing it with an RGB colour.
import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';

const DECLARATIONS = 'uniform float red;\nuniform float green;\nuniform float blue;\nuniform float blend;\n';

const SNIPPETS = {
    tint: `
        vec4 c = cogl_color_out;
        cogl_color_out = vec4(mix(c.rgb, vec3(red, green, blue) * c.a, blend), c.a * 0.85);`,
    monochrome: `
        vec4 c = cogl_color_out;
        float grey = dot(c.rgb, vec3(0.299, 0.587, 0.114));
        cogl_color_out = vec4(mix(vec3(grey), vec3(red, green, blue) * c.a, blend), c.a);`,
};

function defineEffect(kind) {
    const snippet = SNIPPETS[kind];
    const name = kind[0].toUpperCase() + kind.slice(1);

    // GJS can only subclass registered classes, so the shared base is
    // registered too, under its own type name.
    const ColorEffect = GObject.registerClass({GTypeName: `FluidGlass_Dock_${name}EffectBase`},
    class ColorEffect extends Clutter.ShaderEffect {
        _init(color) {
            super._init();
            this._rgb = [null, null, null];
            this._blend = 0;
            if (color)
                this.color = color;
            this.set_enabled(this._blend > 0);
        }

        set color([r, g, b, a]) {
            ['red', 'green', 'blue'].forEach((uniform, i) => {
                const v = [r, g, b][i];
                if (this._rgb[i] !== v) {
                    this._rgb[i] = v;
                    this.set_uniform_value(uniform, parseFloat(v - 1e-6));
                }
            });
            // Strong blends are softened so the icon shape stays readable.
            const blend = a > 0.5 ? Math.max(0.5, a * 0.75) : a;
            if (this._blend !== blend) {
                this._blend = blend;
                this.set_uniform_value('blend', parseFloat(blend - 1e-6));
            }
            this.set_enabled(this._blend > 0);
        }

        get color() {
            return [...this._rgb, this._blend];
        }
    });

    return GObject.registerClass({GTypeName: `FluidGlass_Dock_${name}Effect`},
    class extends ColorEffect {
        vfunc_get_static_snippet() {
            return Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, DECLARATIONS, snippet);
        }
    });
}

// Registered on first use, so a GPU/API problem only disables icon tinting
// instead of failing the whole extension at import time.
const classes = new Map();

function create(kind, color) {
    if (!classes.has(kind)) {
        try {
            classes.set(kind, defineEffect(kind));
        } catch (e) {
            console.error(`[fluid-glass-dock] ${kind} icon effect unavailable: ${e.message}`);
            classes.set(kind, null);
        }
    }
    const Klass = classes.get(kind);
    return Klass ? new Klass(color) : null;
}

export const createTintEffect = color => create('tint', color);
export const createMonochromeEffect = color => create('monochrome', color);
