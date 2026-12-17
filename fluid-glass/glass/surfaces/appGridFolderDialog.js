// App grid: sizing an open app folder's popup to its apps and the screen.
// These methods are added to AppGridManager.prototype in appGridManager.js.
import St from 'gi://St';

const SPACING = 16;  // between tiles
const PAD_H = 48;    // popup padding, left and right together
const PAD_V = 44;    // and top and bottom

// Columns and rows for a folder of `n` apps.
function folderColumnsRows(n, maxW) {
    if (n <= 3)
        return [n, 1];
    if (n === 4)
        return [2, 2];
    if (n <= 6)
        return [3, 2];
    if (n <= 9)
        return [3, 3];
    return [maxW >= 560 ? 4 : 3, 3];
}

// The popup size a grid of tiles needs, with room for the page arrows at the
// sides and the page dots below when there are several pages.
function folderDialogNeeds(cols, rows, cell, multiPage, {headerH, dots, arrows}) {
    const side = multiPage ? (arrows ? 44 : 14) : 8;
    const dotsH = dots && multiPage ? 26 : 0;
    return {
        w: cols * cell + (cols - 1) * SPACING + PAD_H + 2 * side + 16,
        h: rows * cell + (rows - 1) * SPACING + PAD_V + headerH + dotsH + 16,
    };
}

// The square tile that holds every sample app at an icon size.
function measureFolderCell(samples, size, scaleFactor) {
    const minTileW = size + 44;
    const minTileH = size + 48;
    let maxDim = minTileH;
    for (const item of samples) {
        if (!item?.icon?.setIconSize)
            continue;
        item.set_style(`min-width: ${minTileW}px; min-height: ${minTileH}px;`);
        item.icon.setIconSize(size);
        const [minW] = item.get_preferred_width(-1);
        const [minH, natH] = item.get_preferred_height(minTileW * scaleFactor);
        const w = minW / scaleFactor;
        const h = Math.max(minH, natH) / scaleFactor;
        maxDim = Math.max(maxDim, w, h);
    }
    return Math.ceil(maxDim);
}

export const FolderDialogMethods = {
    _updateFolderDialogSize(dialog) {
        const view = dialog?._view;
        const grid = view?._grid;
        const lm = grid?.layout_manager ?? grid?.layoutManager;
        if (!view || !grid || !lm)
            return;

        grid._isFolder = true;
        grid._view = view;
        lm._isFolder = true;

        const items = view._orderedItems ?? [];
        for (const item of items)
            item?._updateMultiline?.();

        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
        const entryNatH = dialog._entryBox
            ? dialog._entryBox.get_preferred_height(-1)[1] / scaleFactor
            : 48;
        const room = {
            ...this._folderDialogLimits(scaleFactor),
            headerH: Math.max(46, Math.ceil(entryNatH)),
            dots: !this._settings.get_boolean('app-grid-hide-page-indicators'),
            arrows: this._settings.get_boolean('app-grid-show-page-arrows'),
        };
        const nItems = Math.max(1, items.length);
        const fit = this._fitFolderTiles(items, nItems, room, scaleFactor);
        const {cols, rows, iconSize, cellSize} = fit;
        const multiPage = nItems > cols * rows;
        const need = folderDialogNeeds(cols, rows, cellSize, multiPage, room);

        for (const item of items) {
            item?.set_style?.(`min-width: ${iconSize + 44}px; min-height: ${cellSize}px;`);
            item?.icon?.setIconSize?.(iconSize);
        }

        if (dialog._entry)
            dialog._entry.set_style('width: 170px; min-width: 0;');
        const entryMinW = dialog._entryBox
            ? Math.ceil(dialog._entryBox.get_preferred_width(-1)[0] / scaleFactor) + PAD_H + 12
            : 340;
        const dialogW = Math.min(room.maxW, Math.max(340, entryMinW, Math.ceil(need.w)));
        const dialogH = Math.min(room.maxH, Math.max(240, Math.ceil(need.h)));

        this._setFolderGrid(grid, lm, fit);
        lm.updateIconSize?.();
        view._redisplay?.();
        this._showFolderPaging(view, multiPage, room);

        dialog._viewBox?.set_style(`width: ${dialogW}px; height: ${dialogH}px;`);
    },

    // The largest popup the primary monitor has room for.
    _folderDialogLimits(scaleFactor) {
        const monIdx = global.display.get_primary_monitor();
        const mon = global.display.get_monitor_geometry(monIdx);
        const monW = (mon?.width || 1024) / scaleFactor;
        const monH = (mon?.height || 640) / scaleFactor;
        return {
            monH,
            maxW: Math.max(360, Math.min(Math.round(monW * 0.78), monW - 72)),
            maxH: Math.max(280, Math.min(Math.round(monH * 0.82), monH - 80)),
        };
    },

    // The biggest icon size that fits, then fewer rows if it still does not.
    _fitFolderTiles(items, nItems, room, scaleFactor) {
        let [cols, rows] = folderColumnsRows(nItems, room.maxW);
        const samples = items.slice(0, Math.min(items.length, cols * rows));
        const candidates = this._folderIconSizes(room.monH);

        let iconSize = candidates[candidates.length - 1];
        let cellSize = measureFolderCell(samples, iconSize, scaleFactor);
        for (const size of candidates) {
            const cell = measureFolderCell(samples, size, scaleFactor);
            const need = folderDialogNeeds(cols, rows, cell, nItems > cols * rows, room);
            if (need.w <= room.maxW && need.h <= room.maxH) {
                iconSize = size;
                cellSize = cell;
                break;
            }
        }

        while (rows > 1 && folderDialogNeeds(cols, rows, cellSize, nItems > cols * rows, room).h > room.maxH)
            rows -= 1;
        return {cols, rows, iconSize, cellSize};
    },

    _folderIconSizes(monH) {
        const cfgIconSize = this._settings.get_int('app-grid-icon-size');
        const maxFolderIcon = cfgIconSize > 0
            ? Math.min(cfgIconSize, 96)
            : (monH <= 740 ? 64 : 80);
        const sizes = [96, 80, 64, 48].filter(s => s <= maxFolderIcon);
        return sizes.length ? sizes : [48];
    },

    _setFolderGrid(grid, lm, {cols, rows, iconSize}) {
        grid.set_style(
            `column-spacing: ${SPACING}px; ` +
            `max-column-spacing: ${SPACING}px; ` +
            `row-spacing: ${SPACING}px; ` +
            `max-row-spacing: ${SPACING}px;`
        );

        lm.allow_incomplete_pages = false;
        lm.columns_per_page = cols;
        lm.rows_per_page = rows;
        lm.fixedIconSize = iconSize;
        lm._childrenMaxSize = -1;
        grid._gridModes = [{columns: cols, rows}];
        grid._currentMode = 0;
    },

    _showFolderPaging(view, multiPage, {dots, arrows}) {
        const showDots = dots && multiPage;
        if (view._pageIndicators) {
            view._pageIndicators.visible = showDots;
            view._pageIndicators.opacity = showDots ? 220 : 0;
        }
        const arrowScale = (multiPage && arrows) ? 1 : 0;
        view._prevPageArrow?.set_scale(arrowScale, arrowScale);
        view._nextPageArrow?.set_scale(arrowScale, arrowScale);
    },
};
