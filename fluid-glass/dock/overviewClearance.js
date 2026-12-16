// In the overview, keep the workspace previews clear of the dock: the
// previews' box is trimmed on the dock's side when there is room for it.

import { reportError } from '../core/log.js';

// How far the resting dock reaches in from the screen edge, in pixels:
// one icon slot, the background padding, the edge distance and the glass.
export function restingDockSpan(ext, dock, scaleFactor) {
    const iconSz = dock._iconSizeScaledDown || 52;
    const spread = ext.animation_spread ?? 0.75;
    const iconSlot = (iconSz + 2 + 8 * spread) * scaleFactor;
    const pad = iconSz * 0.1 * (ext.dock_padding || 0) * scaleFactor;
    const edgeDist = ext.panel_mode
        ? 0
        : (ext.edge_distance || 0) * 20 * scaleFactor;
    let glassExpand = 0;
    try {
        glassExpand =
            (ext.getGlassSettings?.()?.get_int('dock-glass-expand') ?? 0) *
            scaleFactor;
    } catch (e) {
        reportError('dock/overviewClearance.js', e);
    }
    return Math.ceil(
        iconSlot + pad + edgeDist + glassExpand + 10 * scaleFactor
    );
}

// Trim `workspaceBox` (changed in place) so it ends `span` pixels from the
// edge of `box` the dock is on, plus a gap (bigger at the bottom, where the
// window captions are), unless that would leave the previews too small.
export function keepClearOfDock(workspaceBox, box, position, span, scaleFactor) {
    const gap = Math.round(20 * scaleFactor);
    const minHeight = Math.round(120 * scaleFactor);
    const minWidth = Math.round(160 * scaleFactor);
    if (position === 'bottom') {
        const maxBottom = box.y2 - span - Math.round(64 * scaleFactor);
        if (workspaceBox.y2 > maxBottom && maxBottom > workspaceBox.y1 + minHeight)
            workspaceBox.y2 = maxBottom;
    } else if (position === 'top') {
        const minTop = box.y1 + span + gap;
        if (minTop > workspaceBox.y1 && workspaceBox.y2 > minTop + minHeight)
            workspaceBox.y1 = minTop;
    } else if (position === 'left') {
        const minLeft = box.x1 + span + gap;
        if (workspaceBox.x1 < minLeft && workspaceBox.x2 > minLeft + minWidth)
            workspaceBox.x1 = minLeft;
    } else if (position === 'right') {
        const maxRight = box.x2 - span - gap;
        if (workspaceBox.x2 > maxRight && maxRight > workspaceBox.x1 + minWidth)
            workspaceBox.x2 = maxRight;
    }
    return workspaceBox;
}
