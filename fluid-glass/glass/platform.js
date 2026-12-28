import '../core/guard.js';
import Cogl from 'gi://Cogl';
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';

const SHELL_MAJOR = parseInt(Config.PACKAGE_VERSION, 10);
export const MENU_NO_ANIMATION = SHELL_MAJOR >= 51 ? { animate: false } : 0;
export const MENU_ANIMATION = SHELL_MAJOR >= 51 ? { animate: true } : ~0;

export function coglContext() {
    return global.stage.context.get_backend().get_cogl_context();
}

let _transparent = null;

export function newRootNode(framebuffer, colorState) {
    _transparent ??= new Cogl.Color();
    return Clutter.RootNode.new(framebuffer, colorState, _transparent, 0);
}

const _uniformLocationCache = new WeakMap();

function getUniformLocation(pipeline, name) {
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

export function setUniformArray(pipeline, name, values) {
    pipeline.set_uniform_float(getUniformLocation(pipeline, name), 1, values.length, values);
}

export function setUniformVector(pipeline, name, values) {
    pipeline.set_uniform_float(getUniformLocation(pipeline, name), values.length, 1, values);
}

export function setUniformFloat(pipeline, name, value) {
    pipeline.set_uniform_1f(getUniformLocation(pipeline, name), value);
}

export function safeRegisterClass(...args) {
    let metadata, classDef;
    if (args.length === 1) {
        metadata = {};
        classDef = args[0];
    } else {
        metadata = Object.assign({}, args[0]);
        classDef = args[1];
    }
    const baseName = metadata.GTypeName || classDef.name || 'GjsAnonymousClass';
    const cacheKey = '__fg_safe_gclass_' + baseName;
    if (globalThis[cacheKey]) {
        return globalThis[cacheKey];
    }
    let typeName = metadata.GTypeName || ('FluidGlass_' + baseName);
    let counter = 1;
    while (GObject.type_from_name(typeName)) {
        typeName = (metadata.GTypeName || ('FluidGlass_' + baseName)) + '_' + (counter++);
    }
    metadata.GTypeName = typeName;
    const registered = GObject.registerClass(metadata, classDef);
    globalThis[cacheKey] = registered;
    return registered;
}
