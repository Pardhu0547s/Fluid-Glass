import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { launchArgv, spawnArgv } from './utils.js';

import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import { DockPosition } from './position.js';
import { Vector } from './vector.js';
import { log } from '../core/log.js';

const ANIM_POSITION_PER_SEC = 450 / 1000;

export const DockItemList = GObject.registerClass(
    {
        GTypeName: 'FluidGlass_Dock_DockItemList',},
    class DockItemList extends St.Widget {
        _init(renderer, params) {
            super._init({
                name: 'DockItemList',
                reactive: true,
                ...params,
            });

            this._box = null;
            this._labels = null;

            this.connect('button-press-event', (obj, evt) => {
                if (!this._box || !this._box.get_children().length) {
                    return Clutter.EVENT_PROPAGATE;
                }
                this.slideOut();
                return Clutter.EVENT_PROPAGATE;
            });
        }

        static createItem(dock, f) {
            let fileExplorer = dock.extension.file_explorer();
            let target = dock.createItem(f.path);
            target._onClick = () => {
                if (
                    dock._position != DockPosition.BOTTOM &&
          dock._position != DockPosition.TOP
                ) {
                    target.activateNewWindow();
                    return;
                }
                if (!dock.extension.services[f.items]) {
                    f.prepare();
                }
                let files = [...(dock.extension.services[f.items] || [])];
                if (!files.length) return;
                if (files.length < dock.extension.services[f.itemsLength]) {
                    files = [
                        {
                            index: -1,
                            name: 'More...',
                            argv: launchArgv({ type: 'directory', path: f.folder }, fileExplorer),
                            icon: target._icon.icon_name,
                            type: 'exec',
                        },
                        ...files,
                    ];
                }
                files = files.sort(function (a, b) {
                    return a.index > b.index ? 1 : -1;
                });

                if (!dock._list) {
                    dock._list = new DockItemList();
                    dock._list.dock = dock;
                    Main.uiGroup.add_child(dock._list);
                } else if (dock._list.visible) {
                    dock._list.slideOut();
                } else {
                    Main.uiGroup.remove_child(dock._list);
                    Main.uiGroup.add_child(dock._list);
                    dock._list.visible = true;
                }

                if (dock._list && dock._list.visible && !dock._list._hidden) {
                    dock._list.slideIn(target, files);
                }
            };

            return target;
        }

        slideIn(target, list) {
            if (this._box) {
                this._box.destroy();
                this._box = null;
                this._labels?.destroy();
                this._labels = null;
            }

            if (!list.length) return;

            this.opacity = 0;

            let dock = this.dock;
            this.x = dock._monitor.x;
            this.y = dock._monitor.y;
            this.width = dock._monitor.width;
            this.height = dock._monitor.height;

            this._hidden = false;
            this._hiddenFrames = 0;

            this._target = target;

            this._box = new St.Widget({});
            this.add_child(this._box);
            this._labels = new St.Widget({});
            this.add_child(this._labels);

            dock._updateIconEffect();

            let iconSize = dock._iconSizeScaledDown * dock._monitor.geometry_scale;

            let iconAdjust = 1;

            let fileExplorer = dock.extension.file_explorer();

            let adjustedIconSize = iconSize * iconAdjust;
            list.forEach((l) => {
                let w = new St.Widget({});
                let wl = new St.Widget({});
                let icon = new St.Widget({
                    name: 'icon_placeholder',
                    reactive: true,
                    track_hover: true,
                });
                icon.set_size(adjustedIconSize, adjustedIconSize);

                this._box.add_child(w);
                this._labels.add_child(wl);

                let short = (l.name ?? '').replace(/(.{32})..+/, '$1...');
                let label = new St.Label({ style_class: 'dash-label', text: short });
                w.add_child(icon);
                w._label_container = wl;
                wl.add_child(label);
                w._icon = icon;
                w._label = label;
                w.createActualIcon = () => {
                    let _icon = new St.Icon({
                        name: 'icon',
                        icon_name: l.icon,
                        icon_size: adjustedIconSize,
                    });
                    w._icon.add_child(_icon);
                };
                label.opacity = 0;

                icon.connect('button-press-event', () => {
                    const argv = launchArgv(l, fileExplorer);

                    this.visible = false;
                    this.dock._maybeBounce(this._target);

                    spawnArgv(argv).catch((err) => {
                        log.warn(err);
                    });
                });
            });

            let tp = this._target.get_transformed_position();
            let angleInc = 0 + 2.5 * dock.extension.items_pullout_angle;
            let startAngle = 270 + 1 * angleInc;
            let angle = startAngle;
            let rad = iconSize;

            if (
                dock._position == DockPosition.TOP ||
        dock._position == DockPosition.RIGHT
            ) {
                rad = -iconSize;
            }

            let ox = 0;
            let oy = 0;

            this._iconSize = adjustedIconSize;
            let dirAngle = 0;

            switch (dock._position) {
                case DockPosition.BOTTOM:
                    ox = 0;
                    oy = -adjustedIconSize / 4;
                    break;
                case DockPosition.TOP:
                    ox = 0;
                    oy = adjustedIconSize * 2;
                    break;
                case DockPosition.LEFT:
                    oy = adjustedIconSize / 4;
                    ox = adjustedIconSize;
                    dirAngle = 90;
                    break;
                case DockPosition.RIGHT:
                    oy = adjustedIconSize / 4;
                    ox = -adjustedIconSize;
                    dirAngle = 90;
                    break;
            }

            let children = this._box.get_children();
            children.reverse();
            children.forEach((l) => {
                let hX = Math.cos((angle + dirAngle) * 0.0174533);
                let hY = Math.sin((angle + dirAngle) * 0.0174533);
                let hl = Math.sqrt(hX * hX + hY * hY);
                hX /= hl;
                hY /= hl;
                hX *= rad;
                hY *= rad;

                l.x = tp[0] - this.x + ox;
                l.y = tp[1] - this.y + oy;

                ox += hX;
                oy += hY;

                if (
                    dock._position == DockPosition.TOP ||
          dock._position == DockPosition.LEFT
                ) {
                    angle -= angleInc;
                } else {
                    angle += angleInc;
                }

                l.rotation_angle_z = angle - startAngle;

                l._label_container.x = l.x;
                l._label_container.y = l.y;
                if (dock._position == DockPosition.TOP) {
                    l._label_container.y = l.y + -rad / 4;
                }
            });

            if (children.length == 0) return;

            let first = children[0];
            children.forEach((l) => {
                l._ox = first.x;
                l._oy = first.y;
                l._oz = 0;
                l._label.opacity = 0;
                l._x = l.x;
                l._y = l.y;

                switch (dock._position) {
                    case DockPosition.BOTTOM:
                        l._y = l.y - rad * 0.9;
                        break;
                }

                l._rotation_angle_z = l.rotation_angle_z;
                l.x = first.x;
                l.y = first.y;
                l._label_container.x = l.x;
                l._label_container.y = l.y;
                l.rotation_angle_z = 0;
            });

            for (let i = 0; i < children.length; i++) {
                let target = children[i];
                let wp = new Vector([first._x, first._y, 0]);
                wp.rotation_angle_z = target._rotation_angle_z;
                target._waypointsIn = [wp];
                target._waypointsOut = [wp];
                for (let j = 0; j <= i; j++) {
                    let wp = new Vector([children[j]._x, children[j]._y, 0]);
                    wp.rotation_angle_z = children[j]._rotation_angle_z;
                    target._waypointsIn.push(wp);
                    target._waypointsOut.unshift(wp);
                }

                let start = new Vector([tp[0] - this.x, tp[1] - this.y, 0]);
                target._waypointsIn.unshift(start);
                target._waypointsOut.push(start);
            }
        }

        slideOut() {
            if (!this._hidden) {
                this._hidden = true;
                this._hiddenFrames = 80;
            }
        }

        animate(dt) {
            for (let i = 0; i < 3; i++) {
                this._animate(dt / 2);
                this._animate(dt / 2);
            }
        }

        _animate(dt) {
            let dock = this.dock;
            let list = dock._list;
            if (!list) return;

            let target = list._target;

            let speed = 3 * ANIM_POSITION_PER_SEC;
            let didAnimate = false;

            if (dock.isVertical()) {
                list.translationY = target._icon.translationY;
                list.translationX =
                    -((dock._iconSizeScaledDown / 4) * target._scale) *
            (dock._position == 'left' ? -1 : 1) +
          target._icon.translationX;
            } else {
                list.translationX = target._icon.translationX;
                list.translationY =
                    -((dock._iconSizeScaledDown / 4) * target._scale) +
          target._icon.translationY;
            }


            if (list._box) {
                list._labels.x = list._box.x;
                list._labels.y = list._box.y;
            }

            list._box?.get_children().forEach((c) => {
                let waypoints = list._hidden ? c._waypointsOut : c._waypointsIn;
                if (!waypoints || !waypoints.length) {
                    return;
                }

                if (list._hidden) {
                    c._icon.reactive = false;
                }

                let posVector = new Vector([c.x, c.y]);
                let wp = waypoints[0];

                didAnimate = true;

                let dir = wp.subtract(posVector);
                let mag = dir.magnitude();
                if (mag > 0) {
                    dir = dir.normalize();
                }
                let delta = dir.multiplyScalar(speed * dt);
                posVector = posVector.add(delta);
                if (delta.magnitude() > mag || mag == 0) {
                    waypoints.shift();
                    posVector = wp;
                }
                c.x = posVector.x;
                c.y = posVector.y;

                c._label_container.x = c.x;
                c._label_container.y = c.y;

                switch (dock._position) {
                    case DockPosition.BOTTOM:
                        c._label_container.y = c.y;
                        break;
                    case DockPosition.TOP:
                        c._label_container.y = c.y + -this._iconSize / 4;
                        break;
                    case DockPosition.RIGHT:
                        c._label_container.x = c.x;
                        break;
                    case DockPosition.LEFT:
                        c._label_container.x = c.x + -this._iconSize / 4;
                        break;
                }

                let lsz = c._label.get_transformed_size();

                if (dock.isVertical()) {
                    c._label.translationX = -lsz[0];
                } else {
                    c._label.translationX = -lsz[0];
                }

                if (list._hidden) {
                    c._label.opacity = 0;
                } else {
                    c._label.opacity = 255;
                }
                c.rotation_angle_z =
                    (c.rotation_angle_z + (wp.rotation_angle_z || 0)) / 2;

                if (dock.extension.downloads_icon_rotate_labels) {
                    c._label_container.rotation_angle_z = c.rotation_angle_z;
                    if (dock.isVertical()) {
                        c._label_container.rotation_angle_z += 90;
                    }
                }

                if (!c._icon.first_child) {
                    c.createActualIcon();
                }
            });

            if (list._hidden) {
                let opacity = list.opacity - 2;
                if (opacity < 0) opacity = 0;
                list.opacity = opacity;
            } else {
                list.opacity = 255;
            }

            if (!didAnimate && list._hidden) {
                dock._destroyList();
            }

            target._label.hide();
        }
    }
);
