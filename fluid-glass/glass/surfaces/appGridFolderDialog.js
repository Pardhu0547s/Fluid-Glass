// App grid: sizing an open app folder's popup to its apps and the screen.
// These methods are added to AppGridManager.prototype in appGridManager.js.
import St from 'gi://St';

export const FolderDialogMethods = {
    // eslint-disable-next-line complexity -- TD-06 backlog (docs/ARCHITECTURE.md)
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

        const nItems = Math.max(1, items.length);
        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
        const monIdx = global.display.get_primary_monitor();
        const mon = global.display.get_monitor_geometry(monIdx);
        const monW = (mon?.width || 1024) / scaleFactor;
        const monH = (mon?.height || 640) / scaleFactor;

        const maxDialogW = Math.max(360, Math.min(Math.round(monW * 0.78), monW - 72));
        const maxDialogH = Math.max(280, Math.min(Math.round(monH * 0.82), monH - 80));

        let cols;
        let rows;
        if (nItems === 1) {
            cols = 1;
            rows = 1;
        } else if (nItems === 2) {
            cols = 2;
            rows = 1;
        } else if (nItems === 3) {
            cols = 3;
            rows = 1;
        } else if (nItems === 4) {
            cols = 2;
            rows = 2;
        } else if (nItems <= 6) {
            cols = 3;
            rows = 2;
        } else if (nItems <= 9) {
            cols = 3;
            rows = 3;
        } else {
            cols = maxDialogW >= 560 ? 4 : 3;
            rows = 3;
        }

        const folderSpacing = 16;
        const padH = 48;
        const padV = 44;
        const entryNatH = dialog._entryBox
            ? dialog._entryBox.get_preferred_height(-1)[1] / scaleFactor
            : 48;
        const headerH = Math.max(46, Math.ceil(entryNatH));

        let multiPage = nItems > cols * rows;
        const hideDotsCfg = this._settings.get_boolean('app-grid-hide-page-indicators');
        const showArrowsCfg = this._settings.get_boolean('app-grid-show-page-arrows');

        const cfgIconSize = this._settings.get_int('app-grid-icon-size');
        const maxFolderIcon = cfgIconSize > 0
            ? Math.min(cfgIconSize, 96)
            : (monH <= 740 ? 64 : 80);
        const candidates = [96, 80, 64, 48].filter(s => s <= maxFolderIcon);
        if (!candidates.length)
            candidates.push(48);

        const sampleItems = items.slice(0, Math.min(items.length, cols * rows));
        const measureCellSize = size => {
            const minTileW = size + 44;
            const minTileH = size + 48;
            let maxDim = minTileH;
            for (const item of sampleItems) {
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
        };

        let chosenSize = candidates[candidates.length - 1];
        let cellSize = measureCellSize(chosenSize);

        for (const size of candidates) {
            const cSize = measureCellSize(size);
            const sideInd = multiPage ? (showArrowsCfg ? 44 : 14) : 8;
            const dotsH = (!hideDotsCfg && multiPage) ? 26 : 0;
            const reqW = cols * cSize + Math.max(0, cols - 1) * folderSpacing + padH + 2 * sideInd + 16;
            const reqH = rows * cSize + Math.max(0, rows - 1) * folderSpacing + padV + headerH + dotsH + 16;
            if (reqW <= maxDialogW && reqH <= maxDialogH) {
                chosenSize = size;
                cellSize = cSize;
                break;
            }
        }

        while (rows > 1) {
            multiPage = nItems > cols * rows;
            const dotsH = (!hideDotsCfg && multiPage) ? 26 : 0;
            const reqH = rows * cellSize + Math.max(0, rows - 1) * folderSpacing + padV + headerH + dotsH + 16;
            if (reqH <= maxDialogH)
                break;
            rows -= 1;
        }

        multiPage = nItems > cols * rows;
        const sideInd = multiPage ? (showArrowsCfg ? 44 : 14) : 8;
        const dotsH = (!hideDotsCfg && multiPage) ? 26 : 0;

        const minTileW = chosenSize + 44;
        for (const item of items) {
            item?.set_style?.(`min-width: ${minTileW}px; min-height: ${cellSize}px;`);
            item?.icon?.setIconSize?.(chosenSize);
        }

        const gridW = cols * cellSize + Math.max(0, cols - 1) * folderSpacing;
        const gridH = rows * cellSize + Math.max(0, rows - 1) * folderSpacing;

        if (dialog._entry)
            dialog._entry.set_style('width: 170px; min-width: 0;');
        const entryMinW = dialog._entryBox
            ? Math.ceil(dialog._entryBox.get_preferred_width(-1)[0] / scaleFactor) + padH + 12
            : 340;

        const dialogW = Math.min(maxDialogW, Math.max(340, entryMinW, Math.ceil(gridW + padH + 2 * sideInd + 16)));
        const dialogH = Math.min(maxDialogH, Math.max(240, Math.ceil(gridH + padV + headerH + dotsH + 16)));

        grid.set_style(
            `column-spacing: ${folderSpacing}px; ` +
            `max-column-spacing: ${folderSpacing}px; ` +
            `row-spacing: ${folderSpacing}px; ` +
            `max-row-spacing: ${folderSpacing}px;`
        );

        lm.allow_incomplete_pages = false;
        lm.columns_per_page = cols;
        lm.rows_per_page = rows;
        lm.fixedIconSize = chosenSize;
        lm._childrenMaxSize = -1;
        grid._gridModes = [{columns: cols, rows}];
        grid._currentMode = 0;

        lm.updateIconSize?.();
        view._redisplay?.();

        const showDots = !hideDotsCfg && multiPage;
        if (view._pageIndicators) {
            view._pageIndicators.visible = showDots;
            view._pageIndicators.opacity = showDots ? 220 : 0;
        }
        const arrowScale = (multiPage && showArrowsCfg) ? 1 : 0;
        view._prevPageArrow?.set_scale(arrowScale, arrowScale);
        view._nextPageArrow?.set_scale(arrowScale, arrowScale);

        dialog._viewBox?.set_style(`width: ${dialogW}px; height: ${dialogH}px;`);
    },
};
