// LaunchWindow (the Applications window): The app grid: pages, list rows, tiles, keyboard navigation and launching.
// These methods are added to LaunchWindow.prototype in ../launchWindowManager.js.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as SwipeTracker from 'resource:///org/gnome/shell/ui/swipeTracker.js';
import { isShellMoving, noteMotion } from '../../animation.js';
import { reportError } from '../../../core/log.js';

const PAGE_EASE_MS = 240;
// Pause between building one hidden page and the next.
const FILL_PAGE_MS = 200;

export const GridMethods = {

    _createStyledAppIcon(app, iconSize) {
        return app.create_icon_texture(iconSize);
    },
    _leavePages() {
        if (this._fillId)
            GLib.Source.remove(this._fillId);
        this._fillId = 0;
        this._pages = [];
        if (this._pageSwipeTracker) {
            try {
                this._pageSwipeTracker.destroy();
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._pageSwipeTracker = null;
        }
    },
    _rebuildGrid() {
        if (!this._bodyBin || !this._geom)
            return;

        this._leavePages();
        this._bodyBin.destroy_all_children();
        this._tiles = [];
        this._pageDots = [];
        this._pageScroll = null;
        this._scrollView = null;

        const apps = this._collectFilteredApps();
        this._currentAppsList = apps;
        const { logicalW, logicalH } = this._geom;

        const showCats = this._settings.get_boolean('launchwindow-show-categories');
        const headerReserve = showCats ? 104 : 60;
        const sidePad = 22;
        const bodyLogicalW = Math.max(320, logicalW - sidePad * 2);
        const bodyLogicalH = Math.max(200, logicalH - headerReserve);

        const viewMode = this._settings.get_string('launchwindow-view-mode') || 'page';

        if (apps.length === 0) {
            this._showEmptyGrid();
            return;
        }

        if (viewMode === 'list') {
            this._buildListView(apps, bodyLogicalW);
        } else {
            const m = this._gridMetrics(bodyLogicalW, bodyLogicalH, viewMode === 'page');
            if (viewMode === 'page')
                this._buildPageView(apps, m, bodyLogicalH);
            else
                this._buildScrollingView(apps, m);
        }

        if (this._selectedIndex >= 0 && this._selectedIndex < this._tiles.length)
            this._selectTile(this._selectedIndex, false);
    },

    _showEmptyGrid() {
        const emptyBox = new St.BoxLayout({
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            orientation: Clutter.Orientation.VERTICAL,
        });
        emptyBox.add_child(new St.Label({
            text: this._searchQuery ? 'No matching applications' : 'No applications in this folder',
            style_class: 'lw-empty-label',
            x_align: Clutter.ActorAlign.CENTER,
        }));
        this._bodyBin.add_child(emptyBox);
    },

    _createScrollView() {
        return new St.ScrollView({
            style_class: 'lw-scroll-view',
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.FILL,
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            enable_mouse_scrolling: true,
        });
    },

    _buildListView(apps, bodyLogicalW) {
        this._cols = 1;
        const scrollView = this._createScrollView();

        const listBox = new St.BoxLayout({
            style_class: 'lw-list-content',
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.START,
            orientation: Clutter.Orientation.VERTICAL,
        });

        const folders = this._getVisibleFolders(false);
        apps.forEach((app, idx) => {
            const rowBtn = this._createListRow(app, idx, bodyLogicalW, apps, folders);
            listBox.add_child(rowBtn);
            this._tiles.push({ actor: rowBtn, rowActor: rowBtn, app, index: idx });
        });

        scrollView.set_child(listBox);
        this._bodyBin.add_child(scrollView);
        this._scrollView = scrollView;
    },

    // Columns, rows, gaps and tile size for the window's size.
    _gridMetrics(bodyLogicalW, bodyLogicalH, isPageMode) {
        const { logicalW, monLogicalH } = this._geom;
        const cfgCols = this._settings.get_int('launchwindow-columns');
        const cols = cfgCols > 0 ? cfgCols : (bodyLogicalW >= 780 ? 7 : 6);
        this._cols = cols;

        const cfgRows = this._settings.get_int('launchwindow-rows');
        const rows = cfgRows > 0 ? cfgRows : (monLogicalH <= 740 ? 3 : 4);
        this._rows = rows;

        const colGap = 10;
        const rowGap = isPageMode ? 12 : 16;
        const cellW = Math.max(76, Math.floor((bodyLogicalW - (cols - 1) * colGap) / cols));
        const usedGridW = cols * cellW + (cols - 1) * colGap;
        const gridPadX = Math.max(18, Math.floor((logicalW - usedGridW) / 2));

        let iconSize = monLogicalH <= 740 ? 58 : 68;
        if (isPageMode) {
            const availPageH = bodyLogicalH - 38;
            const maxCellH = Math.floor((availPageH - (rows - 1) * rowGap) / rows);
            iconSize = Math.max(44, Math.min(iconSize, maxCellH - 44));
        }
        iconSize = Math.min(iconSize, cellW - 22);
        const cellH = iconSize + 44;
        return { cols, rows, colGap, rowGap, cellW, cellH, iconSize, gridPadX };
    },

    // One long grid that scrolls.
    _buildScrollingView(apps, { cols, colGap, rowGap, cellW, cellH, iconSize, gridPadX }) {
        const scrollView = this._createScrollView();

        const rowsBox = new St.BoxLayout({
            style_class: 'lw-grid-content',
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.START,
            style: `padding: 14px 0 18px 0; spacing: ${rowGap}px;`,
            orientation: Clutter.Orientation.VERTICAL,
        });

        const totalRows = Math.ceil(apps.length / cols);
        for (let r = 0; r < totalRows; r++) {
            const rowBox = new St.BoxLayout({
                orientation: Clutter.Orientation.HORIZONTAL,
                x_align: Clutter.ActorAlign.START,
                y_align: Clutter.ActorAlign.START,
                style: `margin-left: ${gridPadX}px; spacing: ${colGap}px;`,
            });
            for (let c = 0; c < cols; c++) {
                const idx = r * cols + c;
                if (idx >= apps.length)
                    break;
                const app = apps[idx];
                const tile = this._createAppTile(app, idx, iconSize, cellW, cellH, apps);
                rowBox.add_child(tile);
                this._tiles.push({ actor: tile, rowActor: rowBox, app, index: idx });
            }
            rowsBox.add_child(rowBox);
        }

        scrollView.set_child(rowsBox);
        this._bodyBin.add_child(scrollView);
        this._scrollView = scrollView;
    },

    // Pages side by side, with dots below.
    _buildPageView(apps, m, bodyLogicalH) {
        const { logicalW, scaleFactor } = this._geom;
        const perPage = Math.max(1, m.cols * m.rows);
        const nPages = Math.max(1, Math.ceil(apps.length / perPage));
        this._nPages = nPages;
        this._currentPage = Math.min(this._currentPage, nPages - 1);

        const pageWrap = new St.BoxLayout({
            reactive: true,
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.FILL,
            orientation: Clutter.Orientation.VERTICAL,
        });

        const dotsReserve = nPages > 1 ? 30 : 8;
        const pageLogicalW = logicalW;
        const pageLogicalH = Math.max(180, bodyLogicalH - dotsReserve);
        const pageStageW = Math.round(pageLogicalW * scaleFactor);

        const pageScroll = new St.ScrollView({
            style_class: 'lw-page-scroll',
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.START,
            reactive: true,
            clip_to_allocation: true,
            hscrollbar_policy: St.PolicyType.EXTERNAL,
            vscrollbar_policy: St.PolicyType.NEVER,
            enable_mouse_scrolling: false,
            style: `width: ${pageLogicalW}px; height: ${pageLogicalH}px;`,
        });
        if ('enable_touch_scrolling' in pageScroll)
            pageScroll.enable_touch_scrolling = false;

        const pagesRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.START,
        });

        this._tiles.length = apps.length;
        for (let p = 0; p < nPages; p++) {
            const box = this._createPage(m, pageLogicalW, pageLogicalH);
            pagesRow.add_child(box);
            this._pages.push({ box, fill: () => this._addPageTiles(box, p, apps, m) });
        }
        this._fillPage(this._currentPage);
        this._fillHiddenPages();

        pageScroll.set_child(pagesRow);
        pageScroll._pageStageW = pageStageW;

        const resolveStride = () => {
            const hadj = pageScroll.hadjustment;
            if (hadj && hadj.page_size > 1)
                return hadj.page_size;
            if (pageScroll.width > 1)
                return pageScroll.width;
            return pageScroll._pageStageW || 1;
        };

        pageScroll.hadjustment?.connect('notify::value', adj => {
            if (!this._pageDots.length)
                return;
            const pW = resolveStride();
            const activeIdx = Math.max(0, Math.min(nPages - 1, Math.round(adj.value / pW)));
            this._pageDots.forEach((dot, idx) => {
                dot.style_class = idx === activeIdx ? 'lw-page-dot lw-page-dot-active' : 'lw-page-dot';
            });
        });

        if (SwipeTracker.SwipeTracker && nPages > 1) {
            this._watchPageSwipes(pageScroll, nPages, resolveStride);
        }

        if (Clutter.ScrollController && nPages > 1) {
            this._watchPageWheel(pageWrap);
        }

        pageWrap.add_child(pageScroll);

        if (nPages > 1) {
            pageWrap.add_child(this._createPageDots(nPages));
        }

        this._bodyBin.add_child(pageWrap);
        this._pageScroll = pageScroll;
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (this._pageScroll)
                this._goToPage(this._currentPage, false);
            return GLib.SOURCE_REMOVE;
        });
    },

    _createPage({ rowGap }, pageLogicalW, pageLogicalH) {
        return new St.BoxLayout({
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.START,
            style: `width: ${pageLogicalW}px; height: ${Math.max(120, pageLogicalH - 14)}px; padding: 14px 0 0 0; spacing: ${rowGap}px;`,
            orientation: Clutter.Orientation.VERTICAL,
        });
    },

    // Builds a page's tiles, once.
    _fillPage(p) {
        const page = this._pages[p];
        const fill = page?.fill;
        if (!fill)
            return;
        page.fill = null;
        fill();
    },

    // Builds the pages that are not on screen one at a time while nothing
    // moves, so the window opens without waiting for them.
    _fillHiddenPages() {
        this._fillId = GLib.timeout_add(GLib.PRIORITY_LOW, FILL_PAGE_MS, () => {
            if (this._opening && !this._opening.running && !isShellMoving())
                this._fillPage(this._pages.findIndex(page => page.fill));
            if (this._pages.some(page => page.fill))
                return GLib.SOURCE_CONTINUE;
            this._fillId = 0;
            return GLib.SOURCE_REMOVE;
        });
    },

    _addPageTiles(pageRowsBox, p, apps, { cols, rows, colGap, cellW, cellH, iconSize, gridPadX }) {
        const perPage = Math.max(1, cols * rows);
        const startIdx = p * perPage;
        const pageApps = apps.slice(startIdx, startIdx + perPage);
        const pageRowCount = Math.ceil(pageApps.length / cols);

        for (let r = 0; r < pageRowCount; r++) {
            const rowBox = new St.BoxLayout({
                orientation: Clutter.Orientation.HORIZONTAL,
                x_align: Clutter.ActorAlign.START,
                y_align: Clutter.ActorAlign.START,
                style: `margin-left: ${gridPadX}px; spacing: ${colGap}px;`,
            });
            for (let c = 0; c < cols; c++) {
                const localIdx = r * cols + c;
                if (localIdx >= pageApps.length)
                    break;
                const globalIdx = startIdx + localIdx;
                const app = pageApps[localIdx];
                const tile = this._createAppTile(app, globalIdx, iconSize, cellW, cellH, apps);
                rowBox.add_child(tile);
                this._tiles[globalIdx] = { actor: tile, rowActor: rowBox, app, page: p, index: globalIdx };
            }
            pageRowsBox.add_child(rowBox);
        }
    },

    // Swipes between pages, with two or three fingers on the touchpad.
    _watchPageSwipes(pageScroll, nPages, resolveStride) {
        const points = Array.from({ length: nPages }, (_, idx) => idx);
        const hTracker = new SwipeTracker.SwipeTracker(
            pageScroll,
            Clutter.Orientation.HORIZONTAL,
            Shell.ActionMode.POPUP,
            {
                allowDrag: false,
                allowScroll: true,
                name: 'LaunchWindow page swipe tracker',
            }
        );
        hTracker.connect('begin', tracker => {
            const hadj = pageScroll.hadjustment;
            hadj?.remove_transition?.('value');
            this._fillPage(this._currentPage - 1);
            this._fillPage(this._currentPage + 1);
            const pW = resolveStride();
            const rawProg = hadj ? (hadj.value / pW) : this._currentPage;
            const curProg = Math.max(0, Math.min(nPages - 1, rawProg));
            tracker.confirmSwipe(pW, points, curProg, Math.round(curProg));
        });
        hTracker.connect('update', (_tracker, progress) => {
            const hadj = pageScroll.hadjustment;
            const pW = resolveStride();
            noteMotion(PAGE_EASE_MS);
            if (hadj)
                hadj.value = Math.max(0, Math.min(nPages - 1, progress)) * pW;
        });
        hTracker.connect('end', (_tracker, duration, endProgress) => {
            const dur = duration > 0 ? Math.min(Math.max(duration, 140), 340) : PAGE_EASE_MS;
            this._goToPage(endProgress, true, dur);
        });
        this._pageSwipeTracker = hTracker;
    },

    // One page per mouse wheel notch. This has to watch the parent of the page
    // view: on the view itself it takes two-finger scrolling away from the
    // swipe tracker.
    _watchPageWheel(pageWrap) {
        const F = Clutter.ScrollControllerFlags;
        const sc = new Clutter.ScrollController({
            flags: F.DISCRETE | F.SCROLL_VERTICAL | F.SCROLL_HORIZONTAL,
        });
        sc.connect('scroll', (_sc, _sprite, _source, dx, dy) => {
            dx = Number(dx) || 0;
            dy = Number(dy) || 0;
            const delta = Math.abs(dy) >= Math.abs(dx) ? dy : dx;
            if (this._scrollCooldownId || Math.abs(delta) < 0.15)
                return Clutter.EVENT_PROPAGATE;
            const next = delta > 0 ? this._currentPage + 1 : this._currentPage - 1;
            this._goToPage(next, true);
            this._scrollCooldownId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 220, () => {
                this._scrollCooldownId = 0;
                return GLib.SOURCE_REMOVE;
            });
            return Clutter.EVENT_STOP;
        });
        pageWrap.add_action(sc);
    },

    _createPageDots(nPages) {
        const dotsBox = new St.BoxLayout({
            style_class: 'lw-page-dots',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        for (let p = 0; p < nPages; p++) {
            const dot = new St.Button({
                style_class: p === this._currentPage ? 'lw-page-dot lw-page-dot-active' : 'lw-page-dot',
                reactive: true,
                can_focus: false,
            });
            dot.connect('clicked', () => this._goToPage(p, true));
            dotsBox.add_child(dot);
            this._pageDots.push(dot);
        }
        return dotsBox;
    },
    _goToPage(pageIndex, animate = true, customDuration = PAGE_EASE_MS) {
        if (!this._pageScroll)
            return;
        const clamped = Math.max(0, Math.min(pageIndex, this._nPages - 1));
        this._currentPage = clamped;
        this._fillPage(clamped);
        const hadj = this._pageScroll.hadjustment;
        const pageW = (hadj && hadj.page_size > 1)
            ? hadj.page_size
            : (this._pageScroll.width || this._pageScroll._pageStageW || 1);
        const targetVal = clamped * pageW;
        if (hadj) {
            hadj.remove_transition?.('value');
            if (animate && Math.abs(hadj.value - targetVal) > 0.5) {
                noteMotion(customDuration);
                hadj.ease(targetVal, {
                    duration: customDuration,
                    mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
                });
            } else {
                hadj.value = targetVal;
            }
        }
        this._pageDots.forEach((dot, idx) => {
            dot.style_class = idx === clamped ? 'lw-page-dot lw-page-dot-active' : 'lw-page-dot';
        });
    },
    _createListRow(app, index, rowWidth, currentAppsList, folders) {
        const iconSize = 40;
        const rowInner = new St.BoxLayout({
            style_class: 'lw-list-row-inner',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        rowInner.add_child(this._createStyledAppIcon(app, iconSize));

        const textCol = new St.BoxLayout({
            style_class: 'lw-list-text-col',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            orientation: Clutter.Orientation.VERTICAL,
        });

        const nameLbl = new St.Label({
            text: app.get_name() || '',
            style_class: 'lw-list-name',
            x_align: Clutter.ActorAlign.START,
        });
        nameLbl.clutter_text?.set({ ellipsize: Pango.EllipsizeMode.END, line_wrap: false });
        textCol.add_child(nameLbl);

        const desc = (app.get_description() || '').trim();
        if (desc) {
            const descLbl = new St.Label({
                text: desc,
                style_class: 'lw-list-desc',
                x_align: Clutter.ActorAlign.START,
            });
            descLbl.clutter_text?.set({ ellipsize: Pango.EllipsizeMode.END, line_wrap: false });
            textCol.add_child(descLbl);
        }

        rowInner.add_child(textCol);

        const folderName = this._folderLabelForApp(app, folders);
        if (folderName) {
            rowInner.add_child(new St.Label({
                text: folderName,
                style_class: 'lw-list-badge',
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }

        if (app.state === Shell.AppState.RUNNING) {
            rowInner.add_child(new St.Widget({
                style_class: 'lw-list-running-dot',
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }

        return this._createAppButton(app, index, 48, currentAppsList, {
            style_class: 'lw-list-row',
            style: `width: ${rowWidth}px;`,
            child: rowInner,
        });
    },
    _createAppTile(app, index, iconSize, cellW, cellH, currentAppsList) {
        const labelW = Math.max(48, cellW - 10);
        const box = new St.BoxLayout({
            style_class: 'lw-app-tile-inner',
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.START,
            orientation: Clutter.Orientation.VERTICAL,
        });

        const iconWrap = new St.Bin({
            style_class: 'lw-app-icon-bin',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            child: this._createStyledAppIcon(app, iconSize),
        });

        const label = new St.Label({
            text: app.get_name() || '',
            style_class: 'lw-app-label',
            style: `width: ${labelW}px; max-width: ${labelW}px;`,
            x_align: Clutter.ActorAlign.CENTER,
        });
        const ct = label.clutter_text ?? label.clutterText;
        if (ct) {
            ct.set({
                line_wrap: false,
                ellipsize: Pango.EllipsizeMode.END,
                x_align: Clutter.ActorAlign.CENTER,
            });
        }

        const isRunning = app.state === Shell.AppState.RUNNING;
        const dot = new St.Widget({
            style_class: isRunning ? 'lw-running-dot lw-running-dot-active' : 'lw-running-dot',
            x_align: Clutter.ActorAlign.CENTER,
        });

        box.add_child(iconWrap);
        box.add_child(label);
        box.add_child(dot);

        return this._createAppButton(app, index, iconSize, currentAppsList, {
            style_class: 'lw-app-tile',
            style: `width: ${cellW}px; min-width: ${cellW}px; max-width: ${cellW}px; height: ${cellH}px;`,
            clip_to_allocation: true,
            child: box,
        });
    },

    // A button that opens its app: middle click or Ctrl for a new window, right
    // click for its menu.
    _createAppButton(app, index, iconSize, currentAppsList, params) {
        const btn = new St.Button({
            reactive: true,
            can_focus: true,
            track_hover: true,
            button_mask: St.ButtonMask.PRIMARY | St.ButtonMask.MIDDLE,
            accessible_name: app.get_name() || '',
            ...params,
        });
        btn._lwAppData = { app, index, iconSize };

        btn.connect('button-press-event', (_actor, event) => {
            if (event.get_button() === Clutter.BUTTON_SECONDARY) {
                this._selectTile(index, false);
                this._openAppContextMenu(btn, app, index, currentAppsList);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        btn.connect('clicked', (_actor, clickedButton) => {
            if (this._activeMenu) {
                this._closeActiveMenu();
                return;
            }
            const ev = Clutter.get_current_event();
            const ts = ev?.get_time?.() || global.get_current_time();
            const mods = ev ? ev.get_state() : 0;
            const isCtrl = (mods & Clutter.ModifierType.CONTROL_MASK) !== 0;
            const forceNew = (clickedButton === Clutter.BUTTON_MIDDLE || isCtrl) &&
                Boolean(app.can_open_new_window?.());
            this._activateApp(app, ts, forceNew);
        });

        return btn;
    },

    _activateApp(app, eventTime = 0, forceNewWindow = false) {
        const ts = eventTime || Clutter.get_current_event()?.get_time?.() || global.get_current_time();
        this._closeActiveMenu();

        if (this._grab) {
            try {
                Main.popModal(this._grab);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._grab = null;
        }

        try {
            if (forceNewWindow && app.can_open_new_window?.()) {
                app.open_new_window(-1);
            } else {
                const windows = (app.get_windows?.() ?? []).filter(w => !w.skip_taskbar);
                if (windows.length > 0) {
                    const activeWs = global.workspace_manager?.get_active_workspace?.();
                    const onActiveWs = activeWs
                        ? windows.find(w => w.get_workspace() === activeWs)
                        : null;
                    Main.activateWindow(onActiveWs ?? windows[0], ts);
                } else {
                    app.activate();
                }
            }
        } catch (e) {
            reportError('glass/surfaces/launchWindow/grid.js _activateApp', e);
        }

        this.close();
    },
    _selectTile(index, scrollIntoView = true) {
        if (!this._tiles.length) {
            this._selectedIndex = -1;
            return;
        }
        const clamped = Math.max(0, Math.min(index, this._tiles.length - 1));
        if (this._selectedIndex >= 0 && this._tiles[this._selectedIndex])
            this._tiles[this._selectedIndex].actor.remove_style_class_name('lw-app-tile-selected');

        if (!this._tiles[clamped])
            this._fillPage(Math.floor(clamped / (this._cols * this._rows)));
        this._selectedIndex = clamped;
        const entry = this._tiles[clamped];
        entry.actor.add_style_class_name('lw-app-tile-selected');

        if (!scrollIntoView)
            return;

        if (this._pageScroll && entry.page !== undefined && entry.page !== this._currentPage)
            this._goToPage(entry.page, true);

        if (this._scrollView) {
            const vadj = this._scrollView.vadjustment;
            if (vadj) {
                const targetRow = entry.rowActor ?? entry.actor;
                const alloc = targetRow.get_allocation_box();
                const pageH = vadj.page_size || this._scrollView.height;
                if (alloc.y1 < vadj.value)
                    vadj.value = Math.max(0, alloc.y1 - 12);
                else if (alloc.y2 > vadj.value + pageH)
                    vadj.value = Math.min(vadj.upper - pageH, alloc.y2 - pageH + 12);
            }
        }
    },
    _onKeyPress(event) {
        const sym = event.get_key_symbol();

        if (this._dragState) {
            if (sym === Clutter.KEY_Escape)
                this._cancelActiveDrag();
            return Clutter.EVENT_STOP;
        }

        if (this._activeModal) {
            if (sym === Clutter.KEY_Escape) {
                this._closeActiveModal();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        }

        if (sym === Clutter.KEY_Escape) {
            this._dismissOneStep();
            return Clutter.EVENT_STOP;
        }

        if (sym === Clutter.KEY_Super_L || sym === Clutter.KEY_Super_R) {
            this.close();
            return Clutter.EVENT_STOP;
        }

        if (this._activateFromKey(sym, event) || this._moveSelectionFromKey(sym) || this._turnPageFromKey(sym))
            return Clutter.EVENT_STOP;

        // Typing anywhere goes to the search entry.
        if (this._entry?.clutter_text && global.stage.get_key_focus() !== this._entry.clutter_text) {
            const ch = event.get_key_unicode?.() || '';
            if (ch && ch.trim().length > 0)
                global.stage.set_key_focus(this._entry.clutter_text);
        }

        return Clutter.EVENT_PROPAGATE;
    },

    // Escape: close the open menu, else clear the search, else the window.
    _dismissOneStep() {
        if (this._activeMenu)
            this._closeActiveMenu();
        else if (this._entry && this._entry.text.length > 0)
            this._entry.text = '';
        else
            this.close();
    },

    // Enter opens the selected app (the first when none is selected).
    _activateFromKey(sym, event) {
        if (sym !== Clutter.KEY_Return && sym !== Clutter.KEY_KP_Enter)
            return false;
        const tile = this._tiles[this._selectedIndex >= 0 ? this._selectedIndex : 0];
        if (!tile)
            return false;
        this._activateApp(tile.app, event.get_time?.() || 0, false);
        return true;
    },

    // Arrow keys; false when the key does not move the selection.
    _moveSelectionFromKey(sym) {
        const count = this._tiles.length;
        const index = this._selectedIndex;
        if (count === 0)
            return false;
        let next;
        if (sym === Clutter.KEY_Right && this._cols > 1)
            next = index < 0 ? 0 : index + 1;
        else if (sym === Clutter.KEY_Left && this._cols > 1 && index > 0)
            next = index - 1;
        else if (sym === Clutter.KEY_Down)
            next = Math.min(count - 1, index < 0 ? 0 : index + this._cols);
        else if (sym === Clutter.KEY_Up && index >= 0)
            next = Math.max(0, index - this._cols);
        else
            return false;
        this._selectTile(next, true);
        return true;
    },

    _turnPageFromKey(sym) {
        if (!this._pageScroll || (sym !== Clutter.KEY_Page_Down && sym !== Clutter.KEY_Page_Up))
            return false;
        this._goToPage(this._currentPage + (sym === Clutter.KEY_Page_Down ? 1 : -1), true);
        return true;
    },
};
