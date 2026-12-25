import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import { isActorValid } from './actors.js';
import { createTarget } from './rendering/backdropGlass.js';
import { coglContext } from './platform.js';
import { linearChannel } from './luminance.js';

// Reads small, scaled-down images of what is behind a surface. Rectangles are
// {x, y, width, height} in stage pixels; images are {data, width, height,
// stride, channels}.

// Reading a picture back stops the shell until the graphics card has drawn it.
// After this long it normally has.
const DRAWN_MS = 40;
// Timeouts of the reads that are waiting, each with the function that ends its
// wait: true to go on, false to give up.
const waiting = new Map();

function waitUntilDrawn() {
    return new Promise(resolve => {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DRAWN_MS, () => {
            waiting.delete(id);
            resolve(true);
            return GLib.SOURCE_REMOVE;
        });
        waiting.set(id, resolve);
    });
}

export function cancelWaitingReads() {
    for (const [id, resolve] of waiting) {
        GLib.Source.remove(id);
        resolve(false);
    }
    waiting.clear();
}

let pipelineTemplate = null;
let pipelineContext = null;

function readPipeline() {
    const context = coglContext();
    if (!pipelineTemplate || pipelineContext !== context) {
        pipelineContext = context;
        pipelineTemplate = Cogl.Pipeline.new(context);
        pipelineTemplate.set_layer_filters(0, Cogl.PipelineFilter.LINEAR, Cogl.PipelineFilter.LINEAR);
    }
    return pipelineTemplate.copy();
}

function readTexture(texture, width, height) {
    return new Promise(resolve => {
        Shell.Screenshot.composite_to_stream(texture, 0, 0, width, height, 1, null, 0, 0, 1, Gio.MemoryOutputStream.new_resizable(), (_obj, res) => {
            try {
                const pixbuf = Shell.Screenshot.composite_to_stream_finish(res);
                resolve(pixbuf && {
                    data: pixbuf.get_pixels(), width: pixbuf.get_width(), height: pixbuf.get_height(),
                    stride: pixbuf.get_rowstride(), channels: pixbuf.get_n_channels(),
                });
            } catch {
                resolve(null);
            }
        });
    });
}

// Draw the [s0, t0, s1, t1] part of a texture at width x height and read it,
// at once or, with `patient`, when that no longer stops the shell.
async function readScaled(texture, [s0, t0, s1, t1], width, height, patient = false) {
    const target = createTarget(width, height);
    if (!target)
        return null;
    const pipeline = readPipeline();
    pipeline.set_layer_texture(0, texture);
    const fb = target.framebuffer;
    fb.orthographic(0, 0, width, height, -1, 1);
    fb.clear4f(Cogl.BufferBit.COLOR, 0, 0, 0, 0);
    fb.draw_textured_rectangle(pipeline, 0, 0, width, height, s0, t0, s1, t1);
    fb.flush();
    if (patient && !await waitUntilDrawn())
        return null;
    return readTexture(target.texture, width, height);
}

// The part of `rect` a backdrop copy covers, or null.
export function coveredBy(copy, rect) {
    const [x0, y0, x1, y1] = copy.rect;
    const x = Math.max(rect.x, x0);
    const y = Math.max(rect.y, y0);
    const width = Math.min(rect.x + rect.width, x1) - x;
    const height = Math.min(rect.y + rect.height, y1) - y;
    return width >= 1 && height >= 1 ? { x, y, width, height } : null;
}

// Read part of a glass surface's unblurred backdrop copy ({texture, rect} from
// BackdropGlass.backdropCopy()), at most `maxEdge` px on a side. Resolves to an
// image with `scale` (image pixels per stage pixel) added, or null. Only the
// part of `rect` the copy covers is read, so the image can be far smaller.
export async function readBackdropCopy(copy, rect, maxEdge) {
    const area = coveredBy(copy, rect);
    if (!area)
        return null;
    const scale = Math.min(1, maxEdge / Math.max(area.width, area.height));
    const [x0, y0, x1, y1] = copy.rect;
    const image = await readScaled(copy.texture, [
        (area.x - x0) / (x1 - x0), (area.y - y0) / (y1 - y0),
        (area.x + area.width - x0) / (x1 - x0), (area.y + area.height - y0) / (y1 - y0),
    ], Math.max(1, Math.round(area.width * scale)), Math.max(1, Math.round(area.height * scale)), true);
    return image && { ...image, scale };
}

// Read the stage as it is now, without the actors in `hidden`.
export async function readStage(rect, maxEdge, hidden) {
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));
    // Keep at least two pixels across the short side of a long strip.
    const scale = Math.min(1, Math.max(maxEdge / Math.max(width, height), 2 / Math.min(width, height)));
    const shown = hidden.filter(actor => isActorValid(actor) && actor.opacity > 0).map(actor => [actor, actor.opacity]);
    for (const [actor] of shown)
        actor.opacity = 0;
    let texture;
    try {
        texture = global.stage.paint_to_content(new Mtk.Rectangle({ x: Math.floor(rect.x), y: Math.floor(rect.y), width, height }), scale, null, Clutter.PaintFlag.NO_CURSORS)?.get_texture();
    } catch {
        return null;
    } finally {
        for (const [actor, opacity] of shown)
            actor.opacity = opacity;
    }
    if (!texture)
        return null;
    return readScaled(texture, [0, 0, 1, 1], Math.max(1, texture.get_width()), Math.max(1, texture.get_height()));
}

// Luminance of an opaque background color that `actor` or an ancestor up to
// `root` draws over the glass, or null when the glass itself is behind it.
export function ownBackgroundLuminance(actor, root) {
    const OPAQUE_ALPHA = 190;
    for (let node = actor; node; node = node.get_parent()) {
        const color = node.get_theme_node?.().get_background_color();
        if (color && color.alpha >= OPAQUE_ALPHA)
            return 0.2126 * linearChannel(color.red) + 0.7152 * linearChannel(color.green) + 0.0722 * linearChannel(color.blue);
        if (node === root)
            break;
    }
    return null;
}
