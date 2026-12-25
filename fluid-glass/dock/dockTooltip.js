import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { attachGlass, SHADER_PADDING } from '../glass/glassEffect.js';
import { GlassText, ClassPainter } from '../glass/glassText.js';
import { isActorValid } from '../glass/actors.js';
import { motionAllowed } from '../glass/animation.js';

const POINTER_DEPTH_PX = 9;
const POINTER_GAP_PX = 6;
const SCREEN_MARGIN_PX = 8;
const SHOW_FADE_MS = 110;
const HIDE_FADE_MS = 90;

const POINTER_CONFIG = {
    bottom: { side: 1.0, cls: 'fluid-glass-dock-tooltip-bottom' },
    top:    { side: 2.0, cls: 'fluid-glass-dock-tooltip-top' },
    left:   { side: 3.0, cls: 'fluid-glass-dock-tooltip-left' },
    right:  { side: 4.0, cls: 'fluid-glass-dock-tooltip-right' },
};

export const DockTooltip = GObject.registerClass(
    {
        GTypeName: 'FluidGlass_Dock_DockTooltip',
    },
    class DockTooltip extends St.Widget {
        _init(dock, glassSettings, logger) {
            super._init({
                name: 'FluidGlassDockTooltip',
                style_class: 'fluid-glass-dock-tooltip',
                layout_manager: new Clutter.BinLayout(),
                reactive: false,
                can_focus: false,
                visible: false,
                opacity: 0,
            });

            this._settings = glassSettings;
            this._logger = logger;
            this._shown = false;
            this._destroyed = false;
            this._positionClass = null;
            this._pointerSide = 1.0;
            this._pointerSize = POINTER_DEPTH_PX;
            this._pointerOffset = 0.0;
            this._boxW = 0;
            this._boxH = 0;

            this._label = new St.Label({
                style_class: 'fluid-glass-dock-tooltip-label',
                text: '',
                y_align: Clutter.ActorAlign.CENTER,
                x_align: Clutter.ActorAlign.CENTER,
            });
            this.add_child(this._label);

            Main.layoutManager.uiGroup.add_child(this);

            this._glassHandle = attachGlass(this, {
                extensionPath: dock?.extension?.getExtensionPath?.() ?? '',
                settings: glassSettings,
                logger,
                owner: 'dockTooltip',
                cornerRadius: 999,
                blurRadius: 14,
                tintColor: '#f5f7fb',
                tintStrength: 0.34,
                brightness: 1.08,
                contrast: 0.98,
                saturation: 1.25,
                padding: SHADER_PADDING,
                outlineWidth: 0.7,
                outlineColor: '#ffffff',
                tooltipPointerSide: this._pointerSide,
                tooltipPointerSize: this._pointerSize,
                tooltipPointerOffset: this._pointerOffset,
                onSync: (handle) => {
                    handle.glass?.setTooltipPointer?.(
                        this._pointerSide,
                        this._pointerSize,
                        this._pointerOffset
                    );
                },
            });

            this._glassText = new GlassText(new ClassPainter(() => [this], 'fluid-glass-dock-tooltip-light', 'fluid-glass-dock-tooltip-dark'));
        }

        get isActive() {
            return this._shown;
        }

        _applyPositionClass(cls) {
            if (this._positionClass === cls)
                return false;
            if (this._positionClass)
                this.remove_style_class_name(this._positionClass);
            this.add_style_class_name(cls);
            this._positionClass = cls;
            return true;
        }

        _raiseAboveDock() {
            const parent = this.get_parent();
            if (!parent)
                return;
            parent.set_child_above_sibling(this, null);
            const glass = this._glassHandle?.glass;
            if (glass && isActorValid(glass) && glass.get_parent() === parent)
                parent.set_child_below_sibling(glass, this);
        }

        // Re-measure the box when its text or side changed.
        _measureBox(force) {
            if (!force && this._boxW > 0 && this._boxH > 0)
                return;
            this.set_size(-1, -1);
            this.ensure_style();
            this._label.ensure_style();
            const [, prefW] = this.get_preferred_width(-1);
            const [, prefH] = this.get_preferred_height(prefW);
            this._boxW = Math.max(1, Math.ceil(prefW));
            this._boxH = Math.max(1, Math.ceil(prefH));
            this.set_size(this._boxW, this._boxH);
        }

        // Beside the icon, past the dock's background, on the side away from
        // the screen edge (side 1 above, 2 below, 3 right, else left).
        _besideIcon(side, iconRect, dockRect, w, h, gap) {
            const [ix, iy, iw, ih] = iconRect;
            const icx = ix + iw * 0.5;
            const icy = iy + ih * 0.5;
            if (side === 1.0) {
                const anchor = dockRect ? Math.min(iy, dockRect[1]) : iy;
                return [icx - w * 0.5, anchor - gap - h];
            }
            if (side === 2.0) {
                const anchor = dockRect ? Math.max(iy + ih, dockRect[1] + dockRect[3]) : (iy + ih);
                return [icx - w * 0.5, anchor + gap];
            }
            if (side === 3.0) {
                const anchor = dockRect ? Math.max(ix + iw, dockRect[0] + dockRect[2]) : (ix + iw);
                return [anchor + gap, icy - h * 0.5];
            }
            const anchor = dockRect ? Math.min(ix, dockRect[0]) : ix;
            return [anchor - gap - w, icy - h * 0.5];
        }

        _keepOnMonitor(x, y, w, h, monitor, margin) {
            const minX = monitor.x + margin;
            const maxX = Math.max(minX, monitor.x + monitor.width - margin - w);
            const minY = monitor.y + margin;
            const maxY = Math.max(minY, monitor.y + monitor.height - margin - h);
            return [
                Math.round(Math.min(maxX, Math.max(minX, x))),
                Math.round(Math.min(maxY, Math.max(minY, y))),
            ];
        }

        _revealTooltip() {
            if (!this._shown) {
                this._shown = true;
                this._raiseAboveDock();
                this.show();
                this._glassHandle?.show?.();
                this.remove_all_transitions();
                if (motionAllowed()) {
                    this.ease({
                        opacity: 255,
                        duration: SHOW_FADE_MS,
                        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    });
                } else {
                    this.opacity = 255;
                }
                this._glassText.start();
            }
        }

        showTooltip(text, iconRect, position, monitor, dockRect = null) {
            if (this._destroyed || !text || !iconRect || !monitor)
                return;

            const cfg = POINTER_CONFIG[position] ?? POINTER_CONFIG.bottom;
            const scaleFactor = St.ThemeContext.get_for_stage(global.stage).scale_factor || 1;
            const sideChanged = this._applyPositionClass(cfg.cls);
            const textChanged = this._label.text !== text;

            if (textChanged)
                this._label.text = text;
            this._measureBox(sideChanged || textChanged);

            const w = this._boxW;
            const h = this._boxH;
            const gap = POINTER_GAP_PX * scaleFactor;
            const margin = SCREEN_MARGIN_PX * scaleFactor;
            const [ix, iy, iw, ih] = iconRect;
            const icx = ix + iw * 0.5;
            const icy = iy + ih * 0.5;
            const [x, y] = this._keepOnMonitor(...this._besideIcon(cfg.side, iconRect, dockRect, w, h, gap), w, h, monitor, margin);

            this.set_position(x, y);

            this._pointerSide = cfg.side;
            this._pointerSize = POINTER_DEPTH_PX * scaleFactor;
            this._pointerOffset = cfg.side <= 2.5
                ? icx - (x + w * 0.5)
                : icy - (y + h * 0.5);

            this._glassHandle?.glass?.setTooltipPointer?.(
                this._pointerSide,
                this._pointerSize,
                this._pointerOffset
            );

            this._revealTooltip();
        }

        hideTooltip() {
            if (!this._shown || this._destroyed)
                return;
            this._shown = false;
            this._glassText.stop();
            this.remove_all_transitions();
            if (!motionAllowed()) {
                this.opacity = 0;
                this.hide();
                this._glassHandle?.hide?.();
                return;
            }
            this.ease({
                opacity: 0,
                duration: HIDE_FADE_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => {
                    if (!this._shown && !this._destroyed && isActorValid(this)) {
                        this.hide();
                        this._glassHandle?.hide?.();
                    }
                },
            });
        }

        destroy() {
            if (this._destroyed)
                return;
            this._destroyed = true;
            this._shown = false;
            try { this.remove_all_transitions(); } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._glassText.clear();
            this._glassText = null;
            this._glassHandle?.destroy();
            this._glassHandle = null;
            super.destroy();
        }
    }
);
