import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Fav from 'resource:///org/gnome/shell/ui/appFavorites.js';

import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import { Dash } from 'resource:///org/gnome/shell/ui/dash.js';

import { createTintEffect, createMonochromeEffect } from './effects/colorEffect.js';

import { DockItemContainer, DockBackground } from './dockItems.js';
import { AutoHide } from './autohide.js';
import { Animator } from './animator.js';
import { DockGlass } from './dockGlass.js';
import { DockTooltip } from './dockTooltip.js';
import { isInRect } from './utils.js';
import { DockPosition } from './position.js';
import { IconMethods } from './dockIcons.js';
import { WindowMethods } from './dockWindows.js';
import { log, logger, reportError } from '../core/log.js';

const PREVIEW_FRAMES = 64;
const ANIM_DEBOUNCE_END_DELAY = 750;


export let Dock = GObject.registerClass(
    {
        GTypeName: 'FluidGlass_Dock_DashToDock',},
    class DashToDock extends St.Widget {
        _init(params) {
            super._init({
                name: 'dashtodockContainer',
                style_class: 'bottom',
                reactive: false,
                track_hover: false,
                width: 0,
                height: 0,
                clip_to_allocation: true,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });

            this.extension = params.extension;
            this.connect('destroy', () => {
                this._disposed = true;
                this.extension._hiTimer?.cancel(this._animationSeq);
                this.extension._loTimer?.cancel(this.debounceEndSeq);
                this.extension._hiTimer?.cancel(this.autohider?._animationSeq);
                this.extension._loTimer?.cancel(this.autohider?._debounceCheckSeq);
            });
            this._dockGlass = null;
            this._tooltip = null;

            this._monitorIndex = Main.layoutManager.primaryIndex;

            this._background = new DockBackground({ name: 'fluidGlassDockBackground' });
            // The background and the icons move on every animation frame. Without
            // `no_layout` each move would lay out the whole shell again.
            const backgroundLayer = new Clutter.Actor();
            backgroundLayer.set_no_layout(true);
            backgroundLayer.add_child(this._background);
            this.add_child(backgroundLayer);

            this._slider = {
                get_child: () => {
                    return this;
                },
                get_parent: () => {
                    return this;
                },
            };

            this.fake_dash = new St.Widget({ name: 'dash' });
            this.add_child(this.fake_dash);
            this.fake_dash_background = new St.Widget({
                style_class: 'dash-background',
            });
            this.fake_dash.add_child(this.fake_dash_background);
            this.fake_dash._background = this.fake_dash_background;
            this.fake_dash.visible = false;

            this.renderArea = new St.Widget({
                name: 'DockRenderArea',
                reactive: false,
                track_hover: false,
            });
            this.renderArea.set_no_layout(true);
            this.renderArea.opacity = 0;
            this.add_child(this.renderArea);

            this.add_child(this.createDash());
            this._scrollCounter = 0;

            this.animator = new Animator();
            this.animator.dock = this;
            this.animator.extension = this.extension;
            this.animator.enable();

            this.autohider = new AutoHide();
            this.autohider.dock = this;
            this.autohider.extension = this.extension;
            if (this.extension.autohide_dash) {
                this.autohider.enable();
            }

            this.struts = new St.Widget({
                name: 'DockStruts',
            });
            this.dwell = new St.Widget({
                name: 'DockDwell',
                reactive: true,
                track_hover: true,
            });
            this.dwell.connectObject(
                'motion-event',
                this.autohider._onMotionEvent.bind(this.autohider),
                'enter-event',
                this.autohider._onEnterEvent.bind(this.autohider),
                'leave-event',
                this.autohider._onLeaveEvent.bind(this.autohider),
                this
            );
        }

        // Stop a dash's icons from reloading their textures: a theme or icon
        // change while the dash is being destroyed crashed GNOME Shell.
        _silenceDashIcons(actor) {
            if (!actor) return;
            if (typeof actor._createIconTexture === 'function') {
                try {
                    St.TextureCache.get_default().disconnectObject(actor);
                } catch (e) {
                    reportError('dock/dock.js:silenceDashIcons', e);
                }
                actor._createIconTexture = () => {};
                actor.vfunc_style_changed = () => {};
            }
            for (const child of actor.get_children?.() ?? [])
                this._silenceDashIcons(child);
        }

        destroyDash() {
            if (!this.dash) return;
            const dash = this.dash;
            this._icons = null;
            this._findIcons();
            this._icons.forEach((i) => this._cleanupIcon(i));
            this._icons = null;
            this.dash = null;
            this._extraIcons = null;
            this._trashIcon = null;
            this._recentFilesIcon = null;
            this._downloadsIcon = null;
            this._silenceDashIcons(dash);
            if (dash.get_parent() === this)
                this.remove_child(dash);
            dash.destroy();
        }

        recreateDash() {
            this._hidden = false;
            this.opacity = 0;
            this.renderArea.opacity = 0;
            this.add_child(this.createDash());
            this._icons = null;
            this._trashIcon = null;
            this._recentFilesIcon = null;
            this._downloadsIcon = null;
            this._beginAnimation();
        }

        createItem(appinfoFilename) {
            let item = new DockItemContainer({
                appinfo_filename: appinfoFilename,
            });
            item.dock = this;
            item._menu._onActivate = () => {
                this._maybeBounce(item);
            };
            this._extraIcons.add_child(item);
            return item;
        }

        dock() {
            if (!this.dash) {
                this.add_child(this.createDash());
            }
            this.animator.enable();
            this.addToChrome();
            this.layout();
            this._beginAnimation();

            if (!this._dockGlass && this.extension?.getGlassSettings) {
                try {
                    const glassSettings = this.extension.getGlassSettings();
                    if (glassSettings) {
                        const path = this.extension.getExtensionPath?.() ?? '';
                        this._dockGlass = new DockGlass(path, this, this._background, glassSettings, logger);
                    }
                } catch (e) {
                    log.error('Dock glass initialization error:', e);
                }
            }
            if (!this._tooltip) {
                try {
                    const glassSettings = this.extension?.getGlassSettings?.() ?? null;
                    this._tooltip = new DockTooltip(this, glassSettings, logger);
                } catch (e) {
                    log.error('Dock tooltip initialization error:', e);
                }
            }
        }

        undock() {
            this._tooltip?.destroy();
            this._tooltip = null;
            this._dockGlass?.cleanup();
            this._dockGlass = null;
            this._destroyList();
            this._endAnimation();
            this.dash._box.remove_effect_by_name('icon-effect');
            this.autohider.disable();
            this.removeFromChrome();
            this.animator.disable();
        }

        _onButtonPressEvent(evt) {
            return Clutter.EVENT_PROPAGATE;
        }

        _onMotionEvent(evt) {
            if (!this._monitor.inFullscreen) {
                this._beginAnimation();
            }
            this.autohider._debounceCheckHide();
            return Clutter.EVENT_PROPAGATE;
        }
        _onEnterEvent(evt) {
            if (!this._monitor.inFullscreen) {
                this._beginAnimation();
            }
            return Clutter.EVENT_PROPAGATE;
        }
        _onLeaveEvent(evt) {
            if (!this._isWithinDash(global.get_pointer())) {
                this._tooltip?.hideTooltip();
            }
            this.autohider._debounceCheckHide();
            this._debounceEndAnimation();
            return Clutter.EVENT_PROPAGATE;
        }

        _onFocusWindow(evt) {
            this._beginAnimation();
            this.autohider._debounceCheckHide();
            return Clutter.EVENT_PROPAGATE;
        }
        _onFullScreen() {
            this._beginAnimation();
            this.autohider._debounceCheckHide();
            return Clutter.EVENT_PROPAGATE;
        }
        _onRestacked() {
            this._beginAnimation();
            this.autohider._debounceCheckHide();
            return Clutter.EVENT_PROPAGATE;
        }
        _onAppsChanged(evt) {
            this._favorite_ids = Fav.getAppFavorites()._getIds();
            this._icons = null;
            this._fast_forward = 20;
            this._beginAnimation();
            this.autohider._debounceCheckHide();
            return Clutter.EVENT_PROPAGATE;
        }
        _onClock() {
            this._clock?.redraw();
        }
        _onCalendar() {
            this._calendar?.redraw();
        }

        _createEffect(idx) {
            const color = this.extension.icon_effect_color;
            if (idx === 1) return createTintEffect(color);
            if (idx === 2) return createMonochromeEffect(color);
            return null;
        }

        _effectTargets() {
            return [this.renderArea, this._list?._box];
        }

        _updateIconEffect() {
            let targets = this._effectTargets();
            targets.forEach((target) => {
                if (!target) return;
                target.remove_effect_by_name('icon-effect');
                let effect = this._createEffect(this.extension.icon_effect);
                if (effect) {
                    effect.color = this.extension.icon_effect_color;
                    target.add_effect_with_name('icon-effect', effect);
                }
                target.iconEffect = effect;
            });
        }

        _updateIconEffectColor(color) {
            let targets = this._effectTargets();
            targets.forEach((target) => {
                try {
                    if (target && target.iconEffect) {
                        target.iconEffect.color = color;
                    }
                } catch (e) {
                    reportError('dock/dock.js _updateIconEffectColor', e);
                }
            });
        }

        slideIn() {
            if (this._hidden) {
                this._hidden = false;
                this._beginAnimation();
            }
        }

        slideOut() {
            if (this._list && this._list.visible) {
                return;
            }
            this._tooltip?.hideTooltip();
            if (!this._hidden) {
                this._hidden = true;
                this._beginAnimation();
            }
        }

        getMonitor() {
            this._monitorIndex = this.extension._queryDisplay(this._monitorIndex);
            let m =
                Main.layoutManager.monitors[this._monitorIndex] ||
        Main.layoutManager.primaryMonitor;
            this._monitor = m;
            return m;
        }

        createDash() {
            this._pauseAllBounce(1500);
            if (this.dash) {
                this.destroyDash();
            }

            this.Dash = Dash;
            let dash = new Dash();

            dash._adjustIconSize = () => {};
            let orig = dash._createAppItem;
            orig = orig.bind(dash);
            dash._createAppItem = function (app) {
                let item = orig.call(this, app);
                this.opacity = 0;
                item.child.visible = false;
                return item;
            };

            this.dash = dash;
            this.dash._background.visible = false;
            this.dash._box.clip_to_allocation = false;

            this._extraIcons = new St.BoxLayout();
            this.dash._box.add_child(this._extraIcons);

            this._trashIcon = null;

            this._separator = new St.Widget({
                style_class: 'dash-separator',
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                height: 48,
            });
            this._separator.name = 'separator';
            this._extraIcons.add_child(this._separator);

            this.dash.reactive = true;
            this.dash.track_hover = true;
            this.dash.connectObject(
                'scroll-event',
                this._onScrollEvent.bind(this),
                'button-press-event',
                this._onButtonPressEvent.bind(this),
                'motion-event',
                this._onMotionEvent.bind(this),
                'enter-event',
                this._onEnterEvent.bind(this),
                'leave-event',
                this._onLeaveEvent.bind(this),
                'destroy',
                () => {},
                this
            );

            this.dash.opacity = 0;
            return dash;
        }

        addToChrome() {
            if (this._onChrome) {
                return;
            }

            this._updateIconEffect();

            Main.layoutManager.addChrome(this.struts, {
                affectsStruts: !this.extension.autohide_dash,
                trackFullscreen: false,
            });

            Main.layoutManager.addChrome(this, {
                affectsStruts: false,
                trackFullscreen: true,
            });

            Main.layoutManager.addChrome(this.dwell, {
                affectsStruts: false,
                trackFullscreen: false,
            });

            this._onChrome = true;
        }

        removeFromChrome() {
            if (!this._onChrome) {
                return;
            }
            Main.layoutManager.removeChrome(this.struts);
            Main.layoutManager.removeChrome(this);
            Main.layoutManager.removeChrome(this.dwell);
            this._onChrome = false;
            this.dash._box.get_parent().remove_effect_by_name('icon-effect');
        }

        isVertical() {
            return (
                this._position == DockPosition.LEFT ||
        this._position == DockPosition.RIGHT
            );
        }

        _snapToContainerEdge(container, child, edge = true) {
            let tx = container.width / 2 - child.width / 2;
            let ty = container.height / 2 - child.height / 2;
            if (edge) {
                if (this.isVertical()) {
                    if (this._position == DockPosition.LEFT) {
                        tx = 0;
                    } else {
                        tx = container.width - child.width;
                    }
                } else {
                    if (this._position == DockPosition.TOP) {
                        ty = 0;
                    } else {
                        ty = container.height - child.height;
                    }
                }
            }
            if (child.x !== tx) child.x = tx;
            if (child.y !== ty) child.y = ty;
        }

        // Size and place the dock for its monitor and position: icon size
        // (scaled down to fit), spacing, edge distance, orientation, the dock
        // itself and its dwell strip. False when there is no monitor.
        layout() {
            if (!this.dash || !this.dash.last_child) return;
            this._syncTextDirection();
            this._position = this._configuredPosition();
            this._refreshExtraIcons();

            let m = this.getMonitor();
            if (!m) {
                return false;
            }

            let scaleFactor = m.geometry_scale;
            let vertical = this.isVertical();
            this._scaleFactor = scaleFactor;

            this._icons = this._findIcons();

            const { iconSize, iconSizeSpaced, iconStyle, scaleDown } = this._iconSizing(m, vertical, scaleFactor);
            this._edge_distance = this._edgeDistance(iconSize, scaleFactor);
            this._sizeIcons(Math.floor(iconSizeSpaced * scaleFactor), iconStyle);
            this._setOrientation(vertical);
            this._placeDock(m, vertical, iconSize, scaleFactor);

            this._iconSizeScaledDown = iconSize;

            this._placeDwell(m, vertical);
            return true;
        }

        _syncTextDirection() {
            const targetDir = this.extension.apps_icon_front ? 2 : 1;
            if (this.dash.last_child.text_direction !== targetDir)
                this.dash.last_child.text_direction = targetDir;
            if (this.dash._box.text_direction !== 1)
                this.dash._box.text_direction = 1;
        }

        _configuredPosition() {
            const locations = [
                DockPosition.BOTTOM,
                DockPosition.LEFT,
                DockPosition.RIGHT,
                DockPosition.TOP,
            ];
            let position = locations[this.extension.dock_location] || DockPosition.BOTTOM;
            if (this._config && this._config['position']) {
                position = this._config['position'];
            }
            return position;
        }

        // Mounts, Downloads and Trash icons, rebuilt when any of them changes.
        _refreshExtraIcons() {
            const mountsVersion = this.extension.services?._mountsVersion ?? 0;
            const extraKey = `${mountsVersion}|${this.extension.downloads_icon ? 1 : 0}|${this.extension.trash_icon ? 1 : 0}`;
            if (this._icons === null || this._lastExtraKey !== extraKey) {
                this._lastExtraKey = extraKey;
                this._updateExtraIcons();
            }
        }

        // The icon size, scaled down so the dock fits its monitor, and the
        // spacing style between icons.
        _iconSizing(m, vertical, scaleFactor) {
            let animationSpread = this.extension.animation_spread;

            let iconMargins = 0;
            let iconStyle = '';
            if (this.extension.icon_spacing > 0) {
                let margin = 8 * this.extension.icon_spacing;
                if (vertical) {
                    iconStyle = `margin-top: ${margin}px; margin-bottom: ${margin}px;`;
                } else {
                    iconStyle = `margin-left: ${margin}px; margin-right: ${margin}px;`;
                }
                iconMargins = margin * 2 * this._icons.length;
            }

            let iconSize = this._preferredIconSize();
            let iconSizeSpaced = iconSize + 2 + 8 * animationSpread;

            let projectedWidth =
                iconSize +
                iconSizeSpaced * (this._icons.length > 3 ? this._icons.length : 3);
            projectedWidth += iconMargins;

            let scaleDown = 1.0;
            let maxSpan = vertical ? m.height : m.width;
            if (
                vertical &&
                m === Main.layoutManager.primaryMonitor &&
                Main.panel?.visible
            ) {
                const panelClear = Math.max(0, Main.panel.height + 8);
                maxSpan = Math.max(200, m.height - panelClear * 2);
            }
            let limit = vertical ? 0.96 : 0.98;
            let maxWidth = maxSpan * limit;
            if (projectedWidth * scaleFactor > maxWidth * 0.98) {
                scaleDown = (maxWidth - iconSize / 2) / (projectedWidth * scaleFactor);
            }

            iconSize *= scaleDown;
            iconSizeSpaced *= scaleDown;
            projectedWidth *= scaleDown;

            iconSize = Math.floor(iconSize / 2) * 2;
            iconSizeSpaced = Math.floor(iconSizeSpaced / 2) * 2;

            return { iconSize, iconSizeSpaced, iconStyle, scaleDown };
        }

        // How far the icons sit from the screen edge (0 in panel mode).
        _edgeDistance(iconSize, scaleFactor) {
            if (this.extension.panel_mode)
                return 0;
            const bgOverhang =
                (1.5 * iconSize * 0.1 * (this.extension.dock_padding || 0) + 2) *
                scaleFactor;
            const rawEdgeDist =
                (this.extension.edge_distance ?? 0.72) * 20 * scaleFactor;
            return Math.max(
                bgOverhang + 6 * scaleFactor,
                rawEdgeDist
            );
        }

        _sizeIcons(iconDim, iconStyle) {
            for (let i = 0; i < this._icons.length; i++) {
                const icon = this._icons[i];
                if (icon.width !== iconDim) icon.width = iconDim;
                if (icon.height !== iconDim) icon.height = iconDim;
                if (icon.style != iconStyle) {
                    icon.style = iconStyle;
                }
            }
        }

        _setOrientation(vertical) {
            const orientation = vertical
                ? Clutter.Orientation.VERTICAL
                : Clutter.Orientation.HORIZONTAL;
            if (this.dash.last_child.layout_manager.orientation !== orientation)
                this.dash.last_child.layout_manager.orientation = orientation;
            if (this.dash._box.layout_manager.orientation !== orientation)
                this.dash._box.layout_manager.orientation = orientation;
            if (this._extraIcons && this._extraIcons.layout_manager.orientation !== orientation) {
                this._extraIcons.layout_manager.orientation = orientation;
            }
        }

        // The dock spans its monitor's edge, deep enough for magnified icons.
        _placeDock(m, vertical, iconSize, scaleFactor) {
            let magnify = this.extension.animation_magnify * 1.8;
            let fp = iconSize * 2 + iconSize * (0.6 * (1 + magnify));
            const targetW = vertical ? fp * scaleFactor : m.width;
            const targetH = vertical ? m.height : fp * scaleFactor;
            let targetX = m.x + m.width / 2 - targetW / 2;
            let targetY = m.y + m.height / 2 - targetH / 2;
            if (vertical) {
                targetX = this._position == DockPosition.LEFT ? m.x : (m.x + m.width - targetW);
            } else {
                targetY = this._position == DockPosition.TOP ? m.y : (m.y + m.height - targetH);
            }
            if (this.width !== targetW) this.width = targetW;
            if (this.height !== targetH) this.height = targetH;
            if (this.x !== targetX) this.x = targetX;
            if (this.y !== targetY) this.y = targetY;
            this._snapToContainerEdge(this, this.dash, true);
        }

        // A thin strip on the screen edge that reveals a hidden dock.
        _placeDwell(m, vertical) {
            let dwellHeight = 2;
            let dw, dh, dx, dy;
            if (vertical) {
                dw = dwellHeight;
                dh = this.height;
                dx = this._position == DockPosition.RIGHT ? m.x + m.width - dwellHeight : m.x;
                dy = this.y;
            } else {
                dw = this.width;
                dh = dwellHeight;
                dx = this.x;
                dy = this._position == DockPosition.TOP ? this.y : this.y + this.height - dwellHeight;
            }
            if (this.dwell.width !== dw) this.dwell.width = dw;
            if (this.dwell.height !== dh) this.dwell.height = dh;
            if (this.dwell.x !== dx) this.dwell.x = dx;
            if (this.dwell.y !== dy) this.dwell.y = dy;
        }

        _updateTransparenies() {
            let transparent =
                (Main.overview.visible || this.extension._inOverview) &&
        this.extension.overview_transparent_background;

            // The glass is drawn in its place.
            const opacity = transparent || this._dockGlass?.glass ? 0 : 255;
            if (this._background.opacity !== opacity) this._background.opacity = opacity;

            if (this.animator._bms && this.animator._bms.first_child) {
                this.animator._bms.first_child.visible =
                    !transparent && this.extension.blur_background;
            }

            if (this.extension.customize_topbar) {
                let transparentTopbar =
                    (Main.overview.visible || this.extension._inOverview) &&
          this.extension.overview_transparent_topbar_background;

                if (
                    transparentTopbar &&
          (Main.panel.style == '' || Main.panel.style == null)
                ) {
                    Main.panel.style = 'border: 0px; background: transparent;';
                } else if (!(Main.panel.style == '' || Main.panel.style == null)) {
                    Main.panel.style = '';
                }
            }
        }

        preview() {
            this._preview = PREVIEW_FRAMES;
            this.animator._computed = null;
        }

        animate(dt = 15) {
            if (this._disposed) return;
            if (this._preview) {
                let p = null;

                if (this._icons && this._icons.length) {
                    let icon = this._icons[this._icons.length >> 1];
                    p = icon._icon.get_transformed_position();
                    let s = icon._icon.get_transformed_size();
                    p[0] += s[0] / 2;
                    p[1] += s[1] / 2;
                }

                if (!p) {
                    p = this.dash.get_transformed_position();
                    p[0] += this.dash.width / 2;
                    p[1] += this.dash.height / 2;
                }

                this.simulated_pointer = p;
                this._preview--;
            }

            this.animator.animate(dt);

            if (!this._pauseBounce || this._pauseBounce <= 0) {
                while (this._fast_forward && this._fast_forward-- > 0) {
                    this.animate(dt);
                    // Gone while the display layout changes.
                    if (this.dash) this.dash.opacity = 0;
                }
            }
            this.simulated_pointer = null;

            if (this._pauseBounce && this._pauseBounce > 0) {
                this._pauseBounce -= dt;
            }
        }

        _isWithinDash(p) {
            if (this._hidden) {
                return false;
            }
            let xy = this.struts.get_transformed_position();
            let wh = [this.struts.width, this.struts.height];
            if (isInRect([xy[0], xy[1], wh[0], wh[1]], p, 20)) {
                return true;
            }
            return false;
        }

        _beginAnimation(caller) {
            if (this._disposed) return;
            if (this.extension.debug_visual) {
                this.add_style_class_name('hi');
                this.struts.add_style_class_name('hi');
                this.dwell.add_style_class_name('hi');
            }

            if (!this._favorite_ids) {
                this._favorite_ids = Fav.getAppFavorites()._getIds();
            }

            this._lastBeginAt = Date.now();
            this.animationInterval = this.extension.animationInterval;
            this._debounceEndAnimation();

            if (this.extension._hiTimer) {
                if (!this._animationSeq) {
                    this._animationSeq = this.extension._hiTimer.runLoop(
                        (s) => {
                            this.animate(s._delay);
                        },
                        this.animationInterval,
                        'animationTimer'
                    );
                } else if (!this.extension._hiTimer.isSubscribed(this._animationSeq)) {
                    this.extension._hiTimer.runLoop(this._animationSeq);
                }
            }
        }

        _endAnimation() {
            if (this._disposed) return;
            if (this.extension.debug_visual) {
                this.remove_style_class_name('hi');
                this.struts.remove_style_class_name('hi');
                this.dwell.remove_style_class_name('hi');
            }

            this._updateFocusedIcon();

            if (this.extension._hiTimer) {
                this.extension._hiTimer.cancel(this._animationSeq);
                this.extension._loTimer.cancel(this.debounceEndSeq);
            }
            this.autohider._debounceCheckHide();
            this._icons = null;
            this._dragged = null;
            this._lastHoveredIcon = null;
            if (!this._isWithinDash(global.get_pointer()) || !this._nearestIcon) {
                this._tooltip?.hideTooltip();
            }
        }

        _destroyList() {
            this._list?.destroy();
            this._list = null;
        }

        _debounceEndAnimation() {
            if (this.extension._loTimer) {
                if (!this.debounceEndSeq) {
                    this.debounceEndSeq = this.extension._loTimer.runOnce(
                        () => {
                            this._endAnimation();
                        },
                        ANIM_DEBOUNCE_END_DELAY + this.animationInterval,
                        'debounceEndAnimation'
                    );
                } else {
                    this.extension._loTimer.runOnce(this.debounceEndSeq);
                }
            }
        }

        cancelAnimations() {
            this.extension._hiTimer.cancel(this._animationSeq);
            this._animationSeq = null;
            this.extension._hiTimer.cancel(this.autohider._animationSeq);
            this.autohider._animationSeq = null;
        }

        _updateFocusedIcon() {
            this._icons?.forEach((icon) => {
                if (!icon._renderer) return;
                let focused = false;
                if (icon._appwell?.app && icon._appwell.app.get_windows) {
                    let windows = this.getAppWindowsFiltered(icon._appwell.app);
                    for (let i = 0; i < windows.length; i++) {
                        if (windows[i].has_focus()) {
                            focused = true;
                            break;
                        }
                    }
                }
                const cls = focused ? 'icon-focused' : '';
                if (icon._renderer.style_class !== cls) {
                    icon._renderer.set_style_class_name(cls);
                }
            });
        }

    }
);

Object.assign(Dock.prototype, IconMethods, WindowMethods);
