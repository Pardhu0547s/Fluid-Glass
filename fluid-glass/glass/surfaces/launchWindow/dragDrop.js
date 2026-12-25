// LaunchWindow (the Applications window): Dragging apps and category chips to reorder them or move apps into folders.
// These methods are added to LaunchWindow.prototype in ../launchWindowManager.js.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import { isActorValid } from '../../actors.js';
import { verticalBoxParams } from '../../shellVersion.js';

const DRAG_THRESHOLD_PX = 9;

export const DragDropMethods = {
    _findTileOrChipFromActor(target) {
        let cur = target;
        while (cur && cur !== this._root) {
            if (cur._lwAppData)
                return { kind: 'app', actor: cur, ...cur._lwAppData };
            if (cur._lwChipData && cur._lwChipData.folder)
                return { kind: 'chip', actor: cur, ...cur._lwChipData };
            cur = cur.get_parent?.();
        }
        return null;
    },
    _onCapturedEvent(event) {
        if (this._activeModal || this._activeMenu)
            return Clutter.EVENT_PROPAGATE;

        const type = event.type();

        if (type === Clutter.EventType.BUTTON_PRESS) {
            if (event.get_button() !== Clutter.BUTTON_PRIMARY)
                return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();
            const target = global.stage.get_event_actor(event);
            const hit = this._findTileOrChipFromActor(target);
            if (hit) {
                this._dragCandidate = { ...hit, startX: x, startY: y };
            } else {
                this._dragCandidate = null;
            }
            return Clutter.EVENT_PROPAGATE;
        }

        if (type === Clutter.EventType.MOTION) {
            if (!this._dragCandidate && !this._dragState)
                return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();

            if (!this._dragState && this._dragCandidate) {
                const dx = x - this._dragCandidate.startX;
                const dy = y - this._dragCandidate.startY;
                if (this._dragCandidate.kind === 'app' && !this._searchQuery) {
                    if (Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
                        this._startAppDrag(this._dragCandidate, x, y);
                        this._dragCandidate = null;
                        return Clutter.EVENT_STOP;
                    }
                } else if (this._dragCandidate.kind === 'chip') {
                    if (Math.abs(dx) >= DRAG_THRESHOLD_PX) {
                        this._startChipDrag(this._dragCandidate, x, y);
                        this._dragCandidate = null;
                        return Clutter.EVENT_STOP;
                    }
                }
                return Clutter.EVENT_PROPAGATE;
            }

            if (this._dragState) {
                this._updateActiveDrag(x, y);
                return Clutter.EVENT_STOP;
            }
        }

        if (type === Clutter.EventType.BUTTON_RELEASE) {
            this._dragCandidate = null;
            if (this._dragState) {
                const [x, y] = event.get_coords();
                this._finishActiveDrag(x, y);
                return Clutter.EVENT_STOP;
            }
        }

        return Clutter.EVENT_PROPAGATE;
    },
    _startAppDrag(cand, stageX, stageY) {
        if (!this._popupLayer || !this._root)
            return;

        const ghostBox = new St.BoxLayout({
            style_class: 'lw-drag-ghost',
            x_align: Clutter.ActorAlign.CENTER,
            ...verticalBoxParams(),
        });
        ghostBox.add_child(this._createStyledAppIcon(cand.app, cand.iconSize || 56));
        const lbl = new St.Label({
            text: cand.app.get_name() || '',
            style_class: 'lw-app-label',
            x_align: Clutter.ActorAlign.CENTER,
        });
        ghostBox.add_child(lbl);

        this._popupLayer.add_child(ghostBox);
        cand.actor.opacity = 45;

        this._dragState = {
            kind: 'app',
            sourceActor: cand.actor,
            app: cand.app,
            fromIndex: cand.index,
            ghost: ghostBox,
            hoveredChip: null,
            hoveredTile: null,
        };
        this._updateActiveDrag(stageX, stageY);
    },
    _startChipDrag(cand, stageX, stageY) {
        if (!this._popupLayer || !this._root)
            return;

        const ghostChip = new St.Label({
            text: cand.folder.name,
            style_class: 'lw-chip lw-chip-active',
        });
        this._popupLayer.add_child(ghostChip);
        cand.actor.opacity = 55;

        this._dragState = {
            kind: 'chip',
            sourceActor: cand.actor,
            folder: cand.folder,
            fromChipIndex: cand.chipIndex,
            foldersList: cand.foldersList,
            ghost: ghostChip,
            targetChipIndex: cand.chipIndex,
            hoveredChip: null,
        };
        this._updateActiveDrag(stageX, stageY);
    },
    _actorContainsStagePoint(actor, stageX, stageY) {
        if (!actor || !actor.mapped)
            return false;
        const ext = actor.get_transformed_extents();
        const x0 = ext.get_x();
        const y0 = ext.get_y();
        return stageX >= x0 && stageX <= x0 + ext.get_width() &&
            stageY >= y0 && stageY <= y0 + ext.get_height();
    },
    _clearDragHighlights() {
        if (!this._dragState)
            return;
        if (this._dragState.hoveredChip) {
            this._dragState.hoveredChip.actor.remove_style_class_name('lw-chip-drop-target');
            this._dragState.hoveredChip = null;
        }
        if (this._dragState.hoveredTile) {
            this._dragState.hoveredTile.actor.remove_style_class_name('lw-app-tile-drop-target');
            this._dragState.hoveredTile = null;
        }
    },
    _updateActiveDrag(stageX, stageY) {
        const st = this._dragState;
        if (!st || !this._root)
            return;

        const [, gw] = st.ghost.get_preferred_width(-1);
        const [, gh] = st.ghost.get_preferred_height(gw);
        st.ghost.set_position(
            Math.round(stageX - this._root.x - gw / 2),
            Math.round(stageY - this._root.y - gh / 2)
        );

        this._clearDragHighlights();

        if (st.kind === 'chip') {
            this._highlightChipTarget(st, stageX, stageY);
            return;
        }
        if (this._highlightCategory(st, stageX, stageY))
            return;
        this._highlightTile(st, stageX, stageY);

        if (this._scrollView && this._bodyBin)
            this._scrollNearEdge(stageY);
        else if (this._pageScroll && this._nPages > 1 && this._bodyBin)
            this._turnPageNearEdge(stageX);
    },

    // Reordering categories: the chip under the pointer is the new place.
    _highlightChipTarget(st, stageX, stageY) {
        const ci = this._chipItems.find(c =>
            c.chipIndex >= 0 && this._actorContainsStagePoint(c.actor, stageX, stageY));
        if (!ci)
            return;
        st.targetChipIndex = ci.chipIndex;
        if (ci.chipIndex !== st.fromChipIndex) {
            ci.actor.add_style_class_name('lw-chip-drop-target');
            st.hoveredChip = ci;
        }
    },

    // Dragging an app over a category; true while the pointer is on one.
    _highlightCategory(st, stageX, stageY) {
        const ci = this._chipItems.find(c => this._actorContainsStagePoint(c.actor, stageX, stageY));
        if (!ci)
            return false;
        if (ci.catId !== this._activeCategory) {
            ci.actor.add_style_class_name('lw-chip-drop-target');
            st.hoveredChip = ci;
        }
        return true;
    },

    // Dragging an app over another on the same page.
    _highlightTile(st, stageX, stageY) {
        const tile = this._tiles.find(t =>
            t && (t.page === undefined || t.page === this._currentPage) &&
            this._actorContainsStagePoint(t.actor, stageX, stageY));
        if (tile && tile.index !== st.fromIndex) {
            tile.actor.add_style_class_name('lw-app-tile-drop-target');
            st.hoveredTile = tile;
        }
    },

    _scrollNearEdge(stageY) {
        const bodyExt = this._bodyBin.get_transformed_extents();
        const topY = bodyExt.get_y();
        const botY = topY + bodyExt.get_height();
        const vadj = this._scrollView.vadjustment;
        if (vadj) {
            if (stageY < topY + 42)
                vadj.value = Math.max(0, vadj.value - 12);
            else if (stageY > botY - 42)
                vadj.value = Math.min(Math.max(0, vadj.upper - vadj.page_size), vadj.value + 12);
        }
    },

    // Holding the pointer at a side for 420 ms turns the page.
    _turnPageNearEdge(stageX) {
        const bodyExt = this._bodyBin.get_transformed_extents();
        const leftX = bodyExt.get_x();
        const rightX = leftX + bodyExt.get_width();
        let edgeDir = 0;
        if (stageX < leftX + 38 && this._currentPage > 0)
            edgeDir = -1;
        else if (stageX > rightX - 38 && this._currentPage < this._nPages - 1)
            edgeDir = 1;

        if (edgeDir !== 0 && !this._dragEdgeTimerId) {
            this._dragEdgeTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 420, () => {
                this._dragEdgeTimerId = 0;
                if (this._dragState)
                    this._goToPage(this._currentPage + edgeDir, true);
                return GLib.SOURCE_REMOVE;
            });
        } else if (edgeDir === 0 && this._dragEdgeTimerId) {
            GLib.Source.remove(this._dragEdgeTimerId);
            this._dragEdgeTimerId = 0;
        }
    },
    _cancelActiveDrag() {
        if (this._dragEdgeTimerId) {
            GLib.Source.remove(this._dragEdgeTimerId);
            this._dragEdgeTimerId = 0;
        }
        const st = this._dragState;
        if (!st)
            return;
        this._clearDragHighlights();
        if (st.sourceActor && isActorValid(st.sourceActor))
            st.sourceActor.opacity = 255;
        if (st.ghost && isActorValid(st.ghost))
            st.ghost.destroy();
        this._dragState = null;
    },
    _finishActiveDrag(stageX, stageY) {
        this._updateActiveDrag(stageX, stageY);
        const st = this._dragState;
        if (!st)
            return;

        const hoveredChip = st.hoveredChip;
        const hoveredTile = st.hoveredTile;
        this._cancelActiveDrag();

        if (st.kind === 'chip') {
            if (hoveredChip && hoveredChip.chipIndex >= 0 && hoveredChip.chipIndex !== st.fromChipIndex) {
                const ids = st.foldersList.map(f => f.id);
                const [moved] = ids.splice(st.fromChipIndex, 1);
                ids.splice(hoveredChip.chipIndex, 0, moved);
                this._settings.set_int('launchwindow-folder-sort', 0);
                this._settings.set_strv('launchwindow-folder-order', ids);
                this._rebuildChips();
            }
            return;
        }

        if (hoveredChip) {
            if (hoveredChip.catId === '__all__') {
                const folders = this._getFoldersList();
                for (const folder of folders) {
                    if (this._appBelongsToFolder(st.app, folder))
                        this._toggleAppInFolder(st.app, folder, false, false);
                }
                this._rebuildChips();
                this._rebuildGrid();
                this._showToast(`Moved "${st.app.get_name()}" to All Apps`);
            } else if (hoveredChip.folder) {
                this._moveAppToFolderExclusive(st.app, hoveredChip.folder);
                this._showToast(`Moved "${st.app.get_name()}" to ${hoveredChip.folder.name}`);
            }
            return;
        }

        if (hoveredTile && hoveredTile.index !== st.fromIndex) {
            const fromIdx = st.fromIndex;
            const toIdx = hoveredTile.index;
            const sortMode = this._settings.get_int('launchwindow-sort-mode');
            const appsSnapshot = [...this._currentAppsList];

            if (sortMode !== 0) {
                this._openDisableAutoSortModal(() => {
                    this._settings.set_int('launchwindow-sort-mode', 0);
                    this._moveCustomApp(appsSnapshot, fromIdx, toIdx);
                });
            } else {
                this._moveCustomApp(appsSnapshot, fromIdx, toIdx);
            }
        }
    },
};
