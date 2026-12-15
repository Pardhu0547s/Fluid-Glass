import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import Shell from 'gi://Shell';
import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {
    DashIcon,
    DashItemContainer,
} from 'resource:///org/gnome/shell/ui/dash.js';

import { DockPosition, popupSideForPosition } from './position.js';
import { log } from '../core/log.js';

class DockItemMenu extends PopupMenu.PopupMenu {
    constructor(sourceActor, side = St.Side.TOP, params = {}) {
        if (Clutter.get_default_text_direction() === Clutter.TextDirection.RTL) {
            if (side === St.Side.LEFT) side = St.Side.RIGHT;
            else if (side === St.Side.RIGHT) side = St.Side.LEFT;
        }

        super(sourceActor, 0.5, side);

        let { desktopApp } = params;
        if (!desktopApp) return;

        this.desktopApp = desktopApp;

        this._newWindowItem = this.addAction('Open Window', () => {
            let workspaceManager = global.workspace_manager;
            let workspace = workspaceManager.get_active_workspace();
            let ctx = global.create_app_launch_context(0, workspace);
            desktopApp.launch([], ctx);
            this._onActivate();
        });

        desktopApp.list_actions().forEach((action) => {
            let name = desktopApp.get_action_name(action);
            this.addAction(name, () => {
                let workspaceManager = global.workspace_manager;
                let workspace = workspaceManager.get_active_workspace();
                let ctx = global.create_app_launch_context(0, workspace);
                desktopApp.launch_action(action, ctx);
                this.item.dock.extension.animate({ refresh: true });
            });
        });
    }

    _onActivate() {}

    popup() {
        if (this._boxPointer && this.item?.dock) {
            let side = popupSideForPosition(this.item.dock._position);
            if (Clutter.get_default_text_direction() === Clutter.TextDirection.RTL) {
                if (side === St.Side.LEFT) side = St.Side.RIGHT;
                else if (side === St.Side.RIGHT) side = St.Side.LEFT;
            }
            this._boxPointer._arrowSide = side;
        }
        this.open(BoxPointer.PopupAnimation.FULL);
        this._menuManager.ignoreRelease();
    }
}

const DockItemOverlay = GObject.registerClass(
    {
        GTypeName: 'FluidGlass_Dock_DockItemOverlay',},
    class DockItemOverlay extends St.Widget {
        _init(renderer, params) {
            super._init({
                name: 'DockItemContainer',
                ...params,
            });

            this.renderer = renderer;
            if (renderer) {
                this.add_child(renderer);
            }
        }
    }
);

export const DockItemDotsOverlay = GObject.registerClass(
    {
        GTypeName: 'FluidGlass_Dock_DockItemDotsOverlay',},
    class DockItemDotsOverlay extends DockItemOverlay {
        update(icon, data) {
            let renderer = this.renderer;
            let { appCount, position, vertical, extension, dock } = data;

            let rw = dock._iconSizeScaledDown || icon._icon.width;
            let rh = dock._iconSizeScaledDown || icon._icon.height;
            if (renderer.width !== rw) renderer.width = rw;
            if (renderer.height !== rh) renderer.height = rh;
            renderer.pivot_point = icon._icon.pivot_point;

            let canvasScale = rw / renderer._canvas.width;

            let scale = dock._monitor.geometry_scale || 1;
            canvasScale *= scale;
            if (renderer._canvas.scaleX !== canvasScale || renderer._canvas.scaleY !== canvasScale)
                renderer._canvas.set_scale(canvasScale, canvasScale);

            let offsetX = 0;
            let offsetY = rh * 0.125 * scale;
            if (vertical) {
                offsetX = -offsetY;
                if (position == DockPosition.RIGHT) {
                    offsetX = offsetY;
                }
                offsetY = 0;
            } else {
                if (position == DockPosition.TOP) {
                    offsetY = -offsetY;
                }
            }

            if (renderer.translationX !== offsetX) renderer.translationX = offsetX;
            if (renderer.translationY !== offsetY) renderer.translationY = offsetY;

            let options = extension.running_indicator_style_options;
            let runningIndicatorStyle = options[extension.running_indicator_style];
            let runningIndicatorColor = extension.running_indicator_color;

            renderer.set_state({
                count: appCount,
                color: runningIndicatorColor || [1, 1, 1, 1],
                style: runningIndicatorStyle || 'default',
                size: extension.running_indicator_size || 0,
                rotate: vertical
          ? position == DockPosition.RIGHT
            ? -90
            : 90
          : position == DockPosition.TOP
            ? 180
            : 0,
            });
        }
    }
);

export const DockItemBadgeOverlay = GObject.registerClass(
    {
        GTypeName: 'FluidGlass_Dock_DockItemBadgeOverlay',},
    class DockItemBadgeOverlay extends DockItemOverlay {
        update(icon, data) {
            let renderer = this.renderer;
            let { noticesCount, extension } = data;

            let rw = icon._icon.width;
            let rh = icon._icon.height;
            if (renderer.width !== rw) renderer.width = rw;
            if (renderer.height !== rh) renderer.height = rh;
            let canvasScale = rw / renderer._canvas.width;
            if (renderer._canvas.scaleX !== canvasScale || renderer._canvas.scaleY !== canvasScale)
                renderer._canvas.set_scale(canvasScale, canvasScale);

            let options = extension.notification_badge_style_options;
            let notificationBadgeStyle =
                options[extension.notification_badge_style];
            let notificationBadgeColor = extension.notification_badge_color;

            let tx = rw / 1.5;
            if (renderer.translationX !== tx) renderer.translationX = tx;

            renderer.set_state({
                count: noticesCount,
                color: notificationBadgeColor || [1, 1, 1, 1],
                style: notificationBadgeStyle || 'default',
                size: extension.notification_badge_size || 0,
                translate: [0, -0.85],
            });
        }
    }
);

export const DockIcon = GObject.registerClass(
    {
        GTypeName: 'FluidGlass_Dock_DockIcon',},
    class DockIcon extends DashIcon {
        _init(app) {
            super._init(app);
            this._dot.visible = false;

            this._draggable._onButtonPress = () => {
                return Clutter.EVENT_PROPAGATE;
            };
            this._draggable._onTouchEvent = () => {
                return Clutter.EVENT_PROPAGATE;
            };
            this._draggable._grabActor = () => {};
        }

        _createIcon(size) {
            this._iconActor = new St.Icon({
                icon_name: this._default_icon_name || 'file',
                icon_size: size,
                style_class: this._default_icon_style_class || '',
                track_hover: true,
            });

            let container = this.get_parent();

            let icon = this._iconActor;
            icon.reactive = true;
            icon.track_hover = true;

            icon.connectObject(
                'enter-event',
                () => {
                    try {
                        container.showLabel();
                    } catch (err) {
                        log.warn(err);
                    }
                },
                'leave-event',
                () => {
                    try {
                        container.hideLabel();
                    } catch (err) {
                        log.warn(err);
                    }
                },
                'button-press-event',
                (actor, evt) => {
                    if (evt.get_button() != 1) {
                        if (container._menu) {
                            container._menu.popup();
                        }
                    } else {
                        if (container._onClick) {
                            container._onClick();
                        }
                    }
                },
                this
            );

            return this._iconActor;
        }
    }
);

export const DockItemContainer = GObject.registerClass(
    {
        GTypeName: 'FluidGlass_Dock_DockItemContainer',},
    class DockItemContainer extends DashItemContainer {
        _init(params) {
            super._init({
                name: 'DockItemContainer',
                style_class: 'dash-item-container',
                ...params,
                scale_x: 1,
                scale_y: 1,
            });

            this.custom_icon = true;

            let DesktopAppInfo = Main.overview.fluidGlassDock.DesktopAppInfo;
            if (!DesktopAppInfo) {
                try {
                    DesktopAppInfo =
                        Shell.AppSystem.get_default().get_installed()[0].constructor;
                } catch (err) {
                    log.warn(err);
                }
                Main.overview.fluidGlassDock.DesktopAppInfo = DesktopAppInfo;
            }

            let desktopApp = params.app;
            if (desktopApp) {
                if (!desktopApp.get_icon) {
                    desktopApp.can_open_new_window = () => false;
                    desktopApp.create_icon_texture = () => null;
                    desktopApp.get_windows = () => null;
                    desktopApp.get_icon = () => {
                        return {
                            get_names: () => [],
                        };
                    };
                }
            } else {
                desktopApp = DesktopAppInfo.new_from_filename(params.appinfo_filename);
            }

            let dashIcon = new DockIcon(desktopApp, {
                name: 'DockItemContainer',
                style_class: 'dash-item-container',
                ...(params || {}),
            });
            this.set_scale(1, 1);
            this.setChild(dashIcon);

            try {
                this.setLabelText(desktopApp.get_name());
                dashIcon._default_icon_name = desktopApp.get_icon().get_names()[0];
            } catch (err) {
                log.warn(err);
            }

            if (params.appinfo_filename) {
                this._menu = new DockItemMenu(this, St.Side.TOP, {
                    desktopApp,
                });
                this._menu.item = this;
                this._menuManager = new PopupMenu.PopupMenuManager(this);
                this._menu._menuManager = this._menuManager;
                Main.uiGroup.add_child(this._menu.actor);
                this._menuManager.addMenu(this._menu);
                this._menu.close();
                dashIcon._menu = this._menu;
            }
        }

        activateNewWindow() {
            if (this._menu && this._menu._newWindowItem) {
                this._menu._newWindowItem.emit('activate', null);
            }
        }

        _onClick() {
            this.activateNewWindow();
        }
    }
);

export const DockBackground = GObject.registerClass(
    {
        GTypeName: 'FluidGlass_Dock_DockBackground',},
    class DockBackground extends St.Widget {
        _init(params) {
            super._init({
                name: 'DockBackground',
                ...(params || {}),
            });
        }

        update(params) {
            let {
                first,
                last,
                iconSize,
                scaleFactor,
                vertical,
                panel_mode: panelMode,
                dock,
            } = params;

            this._padding = 0;

            if (!first || !last || first == last) {
                if (this.opacity !== 0) this.opacity = 0;
                return;
            }

            let dp = dock.dash.get_transformed_position();
            if (isNaN(dp[0]) || isNaN(dp[1])) return;

            let padding =
                iconSize * 0.1 * (dock.extension.dock_padding || 0) * scaleFactor;

            if (first && last) {
                let tx = first._icon.translationX;
                let ty = first._icon.translationY;
                let tx2 = last._icon.translationX;
                let ty2 = last._icon.translationY;

                let bx = dp[0];
                let by = dp[1];
                let bw = dock.dash.width;
                let bh = dock.dash.height;

                if (dock.isVertical()) {
                    by += ty;
                    bh += ty2 - ty;
                } else {
                    bx += tx;
                    bw += tx2 - tx;
                }

                bx -= padding;
                bw += padding * 2;
                by -= padding;
                bh += padding * 2;

                bx -= dock.x;
                by -= dock.y;
                this._padding = padding;

                let az = -padding;
                bx += az / 2;
                bw -= az * (1 + !vertical);
                by += az / 2;
                bh -= az * (1 + vertical);

                if (panelMode) {
                    if (vertical) {
                        by = dock.y;
                        bh = dock.height;
                    } else {
                        bx = dock.x;
                        bw = dock.width;
                    }
                }

                if (this.x !== bx) this.x = bx;
                if (this.y !== by) this.y = by;
                if (!isNaN(bw) && this.width !== bw) this.width = bw;
                if (!isNaN(bh) && this.height !== bh) this.height = bh;
                if (this.opacity !== 255) this.opacity = 255;
                if (dock.dash.opacity !== 255) dock.dash.opacity = 255;
            }
        }
    }
);
