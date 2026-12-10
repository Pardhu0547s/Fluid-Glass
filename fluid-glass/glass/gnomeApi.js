// Small helpers around GNOME Shell 51 APIs used by the glass engine.
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import St from 'gi://St';

export function coglContext() {
    return global.stage.context.get_backend().get_cogl_context();
}

let _zeroClearColor = null;

export function newRootNode(framebuffer, colorState) {
    _zeroClearColor ??= new Cogl.Color();
    return Clutter.RootNode.new(framebuffer, colorState, _zeroClearColor, 0);
}

export function paintStageToContent(rect, scale) {
    return global.stage.paint_to_content(rect, scale, null, Clutter.PaintFlag.NO_CURSORS);
}

// The system accent colour and its foreground, or null.
export function accentColors() {
    const [accent, accentFg] = St.ThemeContext.get_for_stage(global.stage).get_accent_color();
    return accent && accentFg ? [accent, accentFg] : null;
}

export function watchAccentColor(callback) {
    const context = St.ThemeContext.get_for_stage(global.stage);
    const id = context.connect('notify::accent-color', callback);
    return () => context.disconnect(id);
}

const _uniformLocationCache = new WeakMap();

export function getUniformLocation(pipeline, name) {
    let locs = _uniformLocationCache.get(pipeline);
    if (!locs) {
        locs = new Map();
        _uniformLocationCache.set(pipeline, locs);
    }
    let loc = locs.get(name);
    if (loc === undefined) {
        loc = pipeline.get_uniform_location(name);
        locs.set(name, loc);
    }
    return loc;
}

export function setUniformArray(pipeline, location, values) {
    pipeline.set_uniform_float(location, 1, values.length, values);
}

export function setUniformVector(pipeline, name, values) {
    pipeline.set_uniform_float(getUniformLocation(pipeline, name), values.length, 1, values);
}

// GObject classes cannot be registered twice in one shell session, so a
// class registered by an earlier enable of the extension is reused.
export function safeRegisterClass(...args) {
    const [metadata, classDef] = args.length === 1 ? [{}, args[0]] : [{...args[0]}, args[1]];
    const baseName = metadata.GTypeName || classDef.name || 'GjsAnonymousClass';
    const cacheKey = `__fg_safe_gclass_${baseName}`;
    if (globalThis[cacheKey])
        return globalThis[cacheKey];
    const base = metadata.GTypeName || `FluidGlass_${baseName}`;
    let typeName = base;
    for (let counter = 1; GObject.type_from_name(typeName); counter++)
        typeName = `${base}_${counter}`;
    metadata.GTypeName = typeName;
    const registered = GObject.registerClass(metadata, classDef);
    globalThis[cacheKey] = registered;
    return registered;
}
