// Dock: icon size, finding the app icons in the dash, inspecting them for effects, and the extra icons (mounts, Downloads, Trash).
// These methods are added to Dock.prototype in dock.js.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Graphene from 'gi://Graphene';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { DockItemList } from './dockItemMenu.js';
import { LaunchWindow } from '../glass/surfaces/launchWindowManager.js';
import { tempPath } from './utils.js';
import { popupSideForPosition } from './position.js';
import { reportError } from '../core/log.js';

const Point = Graphene.Point;

export const IconMethods = {
    _preferredIconSize() {
        let preferredIconSizes = this._preferredIconSizes;
        let iconSize = 64;
        if (!preferredIconSizes) {
            preferredIconSizes = [32];
            for (let i = 16; i <= 128; i += 4) {
                preferredIconSizes.push(i);
            }
            this._preferredIconSizes = preferredIconSizes;
        }

        let upscale = 1 + (2 - this._scaleFactor) || 1;
        if (upscale < 1) {
            upscale = 1;
        }
        iconSize =
            upscale *
      (preferredIconSizes[
          Math.floor(this.extension.icon_size * preferredIconSizes.length)
      ] || 64);
        iconSize *= this.extension.scale;

        if (this.extension._config.icon_size) {
            iconSize = this.extension._config.icon_size;
        }

        this._iconSize = iconSize;
        return iconSize;
    },

    _getStIconFromAppwell(appwell) {
        if (!appwell || !appwell.icon) return null;
        let baseIcon = appwell.icon;

        if (baseIcon instanceof St.Icon) return baseIcon;

        if (baseIcon.icon) return baseIcon.icon;
        if (baseIcon._iconBin && baseIcon._iconBin.child) return baseIcon._iconBin.child;
        try {
            if (baseIcon.setIconSize) {
                let size = (typeof baseIcon.iconSize === 'number' && baseIcon.iconSize > 0) ? baseIcon.iconSize : 48;
                baseIcon._createIconTexture(size);
                if (baseIcon.icon) return baseIcon.icon;
                if (baseIcon._iconBin && baseIcon._iconBin.child) return baseIcon._iconBin.child;
            }
        } catch (e) {
            reportError('dock/dockIcons.js _getStIconFromAppwell', e);
        }
        return null;
    },
  
    _inspectIcon(c) {
        if (!c.visible) return false;

        if (!c._destroyConnectId) {
            c._destroyConnectId = c.connect('destroy', () => {
                this._icons = null;
                c._label = null;
                c._icon = null;
                c._appwell = null;
            });
        }

        c._cls = c._cls || c.get_style_class_name();
        if (c._cls === 'dash-separator') {
            this._separators.push(c);
            this._dashItems.push(c);
            c.visible = true;
            c.style = this.isVertical()
        ? 'margin-top: 8px; margin-bottom: 8px;'
        : 'margin-left: 8px; margin-right: 8px;';
            return false;
        }

        if (c.icon ) {
            let stIcon = null;
            stIcon = this._getStIconFromAppwell(c);
            if (!stIcon && c.icon.icon) {
                stIcon = c.icon.icon;
            }
            if (stIcon) {
                c._icon = stIcon;
                c._button = c.child;
                try {
                    c.icon.style = 'background-color: transparent !important;';
                } catch (e) {
                    reportError('dock/dockIcons.js _inspectIcon', e);
                }
            }
        }

        if (c.child ) {
            let appwell = c.child;
            let stIcon = null;
            if (appwell.icon ) {
                stIcon = this._getStIconFromAppwell(appwell);
                if (!stIcon && appwell.icon.icon) {
                    stIcon = appwell.icon.icon;
                }
            }
            if (stIcon) {
                c._grid = appwell.icon;
                c._icon = stIcon;
                c._appwell = appwell;
                if (c._appwell) {
                    c._appwell.visible = true;
                    c._dot = c._appwell._dot;

                    let app = c._appwell.app;
                    let appId = app ? app.get_id() : '';

                    if (
                        !c.custom_icon &&
            this._favorite_ids &&
            !this._favorite_ids.includes(appId)
                    ) {
                        if (this.extension.favorites_only) {
                            c._appwell.visible = false;
                            c.width = -1;
                            c.height = -1;
                            return false;
                        } else if (!c._found) {
                            c._found = true;
                        }
                    }
                }
                if (c._dot) {
                    c._dot.opacity = 0;
                }
            }
        }
    
        if (c._icon) {
            c._icon.opacity = 0;
            c._label = c.label;

            if (c._label && !c._destroyLabelConnectId) {
                c._destroyLabelConnectId = c._label.connect('destroy', () => {
                    c._label = null;
                });
            }

            if (
                c == this.dash._showAppsIcon &&
        this.extension.apps_icon_front &&
        !this.isVertical()
            ) {
                this._icons.unshift(c);
                this._dashItems.unshift(c);
            } else {
                this._icons.push(c);
                this._dashItems.push(c);
            }
            return true;
        }

        return false;
    },

    _cleanupIcon(c) {
        if (c._image) {
            for (const owner of [c, this]) {
                if (owner._clock === c._image) owner._clock = null;
                if (owner._calendar === c._image) owner._calendar = null;
            }
            c._image.destroy();
            c._image = null;
        }
        if (c._menu) {
            c._menu.destroy();
            c._menu = null;
        }
        c._label?.get_parent()?.remove_child(c._label);
    },

    _findIcons() {
        if (this._icons && !this._dragging) {
            let _boxIconsLength = this.dash._box.get_children().length;
            if (_boxIconsLength != this._boxIconsLength) {
                this._icons = null;
            }
            this._boxIconsLength = _boxIconsLength;
            if (this._extraIcons) {
                let _extraIconsLength = this._extraIcons.get_children().length;
                if (_extraIconsLength != this._extraIconsLength) {
                    this._icons = null;
                }
                this._extraIconsLength = _extraIconsLength;
            }
        }

        if (this._icons) {
            return this._icons;
        }

        this._dashItems = [];
        this._separators = [];
        this._icons = [];

        if (!this.dash) return [];

        this.dash._box.get_children().forEach((icon) => {
            this._inspectIcon(icon);
        });

        if (this._separators.length > 1) {
            while (this._separators.length > 0) {
                this.dash._box.remove_child(this._separators[0]);
                this._separators.shift();
            }
        }

        if (this.extension.favorites_only) {
            if (this._separators.length) {
                this._separators[0].visible = false;
                this._separators = [];
            }
        } else {
            if (this._separators.length) {
                this._separators[0].visible = true;
            }
        }

        if (this._extraIcons) {
            this._extraIcons.get_children().forEach((icon) => {
                this._inspectIcon(icon);
            });
            this._extraIcons.visible = this._extraIcons.get_children().length > 1;
        }

        if (this.dash._showAppsIcon) {
            this.dash._showAppsIcon.visible = this.extension.apps_icon;
            if (this._inspectIcon(this.dash._showAppsIcon)) {
                let icon = this.dash._showAppsIcon._icon;
                if (!icon._connected) {
                    icon._connected = true;
                    icon.connectObject(
                        'button-press-event',
                        () => {
                            if (LaunchWindow.instance?.isEnabled?.()) {
                                if (Main.overview?.visible)
                                    Main.overview.hide();
                                LaunchWindow.instance.toggle();
                                return Clutter.EVENT_STOP;
                            }
                            let overview = Main.uiGroup
                                .get_children()
                                .find((c) => c.name == 'overviewGroup')
                                .get_children()
                                .find((c) => c.name == 'overview');
                            if (overview._delegate.visible) {
                                overview._delegate.toggle();
                            } else {
                                overview._delegate.showApps();
                            }
                            return Clutter.EVENT_PROPAGATE;
                        },
                        'enter-event',
                        () => {
                            this.dash._showAppsIcon.showLabel();
                        },
                        'leave-event',
                        () => {
                            this.dash._showAppsIcon.hideLabel();
                        },
                        this
                    );
                }
            }
        }

        let noAnimation = !this.extension.animate_icons_unmute;

        let pv = new Point();
        pv.x = 0.5;
        pv.y = 0.5;
        this._icons.forEach((c) => {
            if (!c._showLabel && c.showLabel) {
                c._showLabel = c.showLabel;
                c.showLabel = () => {
                    if (this.extension.hide_labels) {
                        return;
                    }
                    if (c._label) {
                        c._showLabel();
                        c._label.remove_all_transitions?.();
                        c._label.opacity = 0;
                        c._label.hide();
                    }
                };
            }
            c._icon.track_hover = true;
            c._icon.reactive = true;
            c._icon.pivot_point = pv;
            if (c._button) {
                c._button.reactive = noAnimation;
                c._button.track_hover = noAnimation;
                c.toggle_mode = false;
            }
            if (c._grid) {
                c._grid.style = 'background: none !important;';
            }
            if (c._appwell) {
                const popupSide = popupSideForPosition(this._position);
                c._appwell._popupMenuSide = popupSide;
                if (c._appwell._menu?._boxPointer) {
                    c._appwell._menu._boxPointer._arrowSide = popupSide;
                }
            }
            if (c._appwell && !c._appwell._activate) {
                c._appwell._activate = c._appwell.activate;
                c._appwell.activate = () => {
                    try {
                        if (!c._menu) {
                            this._maybeBounce(c);
                        }
                        this._maybeMinimizeOrMaximize(c._appwell.app);
                        c._appwell._activate();
                    } catch (e) {
                        reportError('dock/dockIcons.js _findIcons', e);
                    }
                };
            }
            let icon = c._icon;
            if (icon && !icon._destroyConnectId) {
                icon._destroyConnectId = icon.connect('destroy', () => {
                    this._cleanupIcon(c);
                });
            }
            let { _draggable } = c.child;
            if (_draggable && !_draggable._dragBeginId) {
                _draggable._dragBeginId = _draggable.connect('drag-begin', () => {
                    this._dragging = true;
                    this._dragged = icon;
                });
                _draggable._dragEndId = _draggable.connect('drag-end', () => {
                    this._dragging = false;
                    this._icons = null;
                });
            }
        });

        let prev = null;
        this._dashItems.forEach((c) => {
            if (prev) {
                prev._next = c;
            }
            c._prev = prev;
            prev = c;
        });

        return this._icons;
    },

    _updateExtraIcons() {
        if (!this._extraIcons) {
            return;
        }

        {
            let extras = [...this._extraIcons.get_children()];
            let extraMountPaths = extras.map((e) => e._mountPath);
            let mounted = Object.keys(this.extension.services._mounts);

            extras.forEach((extra) => {
                if (!extra._mountType) {
                    return;
                }
                if (!mounted.includes(extra._mountPath)) {
                    extra.destroy();
                    this._icons = null;
                }
            });

            mounted.forEach((mount) => {
                if (!extraMountPaths.includes(mount)) {
                    let mountedIcon = this.createItem(mount);
                    mountedIcon._mountType = true;
                    mountedIcon._mountPath = mount;
                    this._icons = null;
                }
            });
        }

        let folders = [
            {
                icon: '_recentFilesIcon',
                folder: 'recent:///',
                path: tempPath('recents-fluid-glass-dock.desktop'),
                show: false,
                prepare: this.extension.services.checkRecents.bind(
                    this.extension.services
                ),
                items: '_recentFiles',
                itemsLength: '_recentFilesLength',
                cleanup: (() => {
                }).bind(this),
            },
            {
                icon: '_downloadsIcon',
                folder: Gio.File.new_for_path('Downloads').get_path(),
                path: tempPath('downloads-fluid-glass-dock.desktop'),
                show: this.extension.downloads_icon,
                items: '_downloadFiles',
                itemsLength: '_downloadFilesLength',
                prepare: (() => {
                    this.extension.services._debounceCheckDownloads();
                }).bind(this),
                cleanup: () => {},
            },
        ];

        folders.forEach((f) => {
            if (!this[f.icon] && f.show) {
                this[f.icon] = DockItemList.createItem(this, f);
                this._icons = null;
            } else if (this[f.icon] && !f.show) {
                this[f.icon].destroy();
                this[f.icon] = null;
                this._icons = null;
            }
            f.cleanup();
        });

        if (!this._trashIcon && this.extension.trash_icon) {
            this._trashIcon = this.createItem(
                tempPath('trash-fluid-glass-dock.desktop')
            );
            this._icons = null;
        } else if (this._trashIcon && !this.extension.trash_icon) {
            this._trashIcon.destroy();
            this._trashIcon = null;
            this._icons = null;
        } else if (this._trashIcon && this.extension.trash_icon) {
            if (this._extraIcons.last_child != this._trashIcon) {
                this._extraIcons.remove_child(this._trashIcon);
                this._extraIcons.add_child(this._trashIcon);
            }
        }
    },
};
