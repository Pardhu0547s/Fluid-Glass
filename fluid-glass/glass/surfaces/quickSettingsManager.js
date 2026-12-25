import { MenuGlass, SHADER_PADDING } from './menuGlass.js';
import { Spring } from '../animation.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import St from 'gi://St';
import GLib from 'gi://GLib';
import { BackdropGlass } from '../rendering/backdropGlass.js';
import { AdaptiveText, ClassPainter } from '../adaptiveText.js';
import { isActorValid, getAllocatedSize, resolveGlassOrigin, stackGlassBelow } from '../actors.js';
import { applyMaterial, materialKeys } from '../material.js';
const BUTTON_ALPHA = 0.8;

function _collectSubmenus(actor, into) {
    if (!actor)
        return;
    if (actor instanceof St.Widget && actor.has_style_class_name('quick-toggle-menu'))
        into.push(actor);
    for (let child of actor.get_children())
        _collectSubmenus(child, into);
}

function _layoutOrigin(actor, ancestor) {
    let x = 0, y = 0;
    let node = actor;
    for (; node && node !== ancestor; node = node.get_parent()) {
        const box = node.get_allocation_box();
        x += box.x1;
        y += box.y1;
    }
    return node && Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

function _recordSubmenuNeighbour(n, root, gap) {
    const origin = _layoutOrigin(n, root);
    let [nodeW, nodeH] = getAllocatedSize(n);
    if (!origin || Number.isNaN(nodeW) || Number.isNaN(nodeH) || nodeH <= 5 || nodeW <= 5)
        return false;
    const nodeY = origin[1];
    if (nodeY + (nodeH / 2) < gap.subCenterY) {
        if (nodeY + nodeH <= gap.subCenterY && nodeY + nodeH > gap.aboveMaxY)
            gap.aboveMaxY = nodeY + nodeH;
    }
    else if (nodeY >= gap.subCenterY && nodeY < gap.belowMinY) {
        gap.belowMinY = nodeY;
    }
    return true;
}

function _findSubmenuGap(n, submenu, root, gap) {
    if (!n || !n.visible || !n.mapped || n === submenu)
        return;
    if (!n.contains(submenu) && !_recordSubmenuNeighbour(n, root, gap))
        return;
    for (let child of n.get_children())
        _findSubmenuGap(child, submenu, root, gap);
}

export class QuickSettingsManager extends MenuGlass {
    _enableKey;
    _keyPrefix;
    _label;
    _ownsSettingsNamespace;
    extensionPath;
    _settings;
    _logger;
    targetActor;
    menu;
    animActor;
    glass;
    _lastScreenW;
    _lastScreenH;
    _isEffectActive;
    _buttonTimerId;
    _buttonIdleIds = new Set();
    _styledButtons;
    _buttonSignalIds;
    _signals;
    _animSignalId = 0;
    _glassExpand;
    _menuXoffset;
    _menuYoffset;
    _springScale;
    _enableAnimation;
    _tickId;
    _adaptive = null;
    _settingsSignals;
    _stableBaseW;
    _stableBaseH;
    _lastBgW;
    _lastBgH;
    _lastBgX;
    _lastBgY;
    _animationInterval = 16;
    _cachedSubmenus = null;
    _submenuAfterUpdateId = 0;
    _actorDestroyed = false;
    _destroySignalId = 0;

    constructor(extensionPath, settings, logger, _enableKey = 'enable-quick-settings-glass', _keyPrefix = 'quick-settings', _label = 'quick-settings', _ownsSettingsNamespace = true) {
        super();
        this._enableKey = _enableKey;
        this._keyPrefix = _keyPrefix;
        this._label = _label;
        this._ownsSettingsNamespace = _ownsSettingsNamespace;
        this.extensionPath = extensionPath;
        this._settings = settings;
        this._logger = logger;
        this.targetActor = Main.panel.statusArea.quickSettings.menu.actor;
        this.menu = Main.panel.statusArea.quickSettings.menu;
        this.animActor = Main.panel.statusArea.quickSettings.menu.box;
        this.glass = null;
        this._signals = [];
        this._frameSyncId = 0;
        this._isEffectActive = false;
        this._glassExpand = 0;
        this._menuXoffset = 0;
        this._menuYoffset = 0;
        this._springScale = new Spring(120, 8, 1.0);
        this._enableAnimation = true;
        this._tickId = 0;
        this._settingsSignals = [];
        this._buttonTimerId = 0;
        this._styledButtons = new Map();
        this._buttonSignalIds = new Map();
        this._destroySignalId = this.targetActor.connect('destroy', () => {
            this._actorDestroyed = true;
            this._destroySignalId = 0;
            this.cleanup();
        });
    }

    setup() {
        if (!this._settings)
            return;
        this._bindSettings();
        this._enableAnimation = this._settings.get_boolean(this._animationKey());
        if (this._settings.get_boolean(this._enableKey)) {
            this._applyEffect();
        }
    }

    _applyMenuOffsets() {
        if (!this.targetActor)
            return;
        this.targetActor.translation_y = this._menuYoffset;
        this.targetActor.translation_x = this._menuXoffset;
    }

    _bindSettings() {
        this._connectSetting(this._enableKey, () => {
            let enabled = this._settings.get_boolean(this._enableKey);
            if (enabled && !this._isEffectActive)
                this._applyEffect();
            else if (!enabled && this._isEffectActive)
                this._removeEffect();
        });
        this._connectSetting(this._animationKey(), () => {
            this._enableAnimation = this._settings.get_boolean(this._animationKey());
        });
        this._bindSpring();
        for (const key of materialKeys(this._settings, this._keyPrefix))
            this._connectSetting(key, () => this._applyMaterial());
        this._connectSetting(this._key('glass-expand'), () => {
            this._glassExpand = this._settings.get_int(this._key('glass-expand'));
            this.glass?.queue_redraw();
        });
        this._connectSetting(this._key('y-offset'), () => {
            if (this.targetActor) {
                this._menuYoffset = this._settings.get_int(this._key('y-offset'));
                this._applyMenuOffsets();
            }
        });
        this._connectSetting(this._key('x-offset'), () => {
            if (this.targetActor) {
                this._menuXoffset = this._settings.get_int(this._key('x-offset'));
                this._applyMenuOffsets();
            }
        });
    }

    _applyMaterial() {
        if (this.glass)
            applyMaterial(this.glass, this._settings, this._keyPrefix);
    }

    _applyClassStyles() {
        if (!this.targetActor)
            return;
        if (!this._hasStyleClass(this.targetActor, 'fluid-glass-transparent'))
            this.targetActor.add_style_class_name('fluid-glass-transparent');
        if (!this._hasStyleClass(this.animActor, 'fluid-glass-transparent'))
            this.animActor.add_style_class_name('fluid-glass-transparent');
    }

    _applyEffect() {
        if (this._isEffectActive)
            return;
        this._isEffectActive = true;
        if (!this.targetActor)
            return;
        this._menuYoffset = this._settings.get_int(this._key('y-offset'));
        this._menuXoffset = this._settings.get_int(this._key('x-offset'));
        this._glassExpand = this._settings.get_int(this._key('glass-expand'));
        this._createAdaptive();
        const glass = this._createGlass();
        this.animActor.set_pivot_point(0.5, 0.0);
        stackGlassBelow(glass, this.menu.actor);
        glass.setPadding(SHADER_PADDING);
        this._applyMaterial();
        glass.hide();
        const startFrameSync = () => this._startFrameSync(() => this._syncGeometry(), 'QuickSettingsManager', true);
        this._signals = [];
        this._animSignalId = this.menu.connect('open-state-changed', (menu, isOpen) => {
            if (isOpen) {
                this._forgetSubmenus();
                this._applyClassStyles();
                this._applyMenuOffsets();
                this._stableBaseW = undefined;
                this._stableBaseH = undefined;
                startFrameSync();
                this._adaptive.start();
                this._startButtonAlphaSampling();
                this._startAnimation(1);
                return;
            }
            this._applyClassStyles();
            this._applyMenuOffsets();
            this._adaptive.stop();
            this._stopButtonAlphaSampling();
            this._startAnimation(0);
        });
        this._signals.push({
            target: this.menu.actor,
            id: this.menu.actor.connect('notify::mapped', () => {
                if (!this.menu.actor.mapped) {
                    this._stopFrameSync();
                    this._forgetSubmenus();
                    this._hideWhenUnmapped();
                    this.animActor.opacity = 0;
                }
            })
        });
        this._updateResolution();
        if (this.targetActor.mapped) {
            startFrameSync();
        }
    }

    _createGlass() {
        const glass = new BackdropGlass({
            extensionPath: this.extensionPath, settings: this._settings, logger: this._logger,
            owner: 'quick-settings', outline: this._keyPrefix,
        });
        this.glass = glass;
        glass.set_size(1.0, 1.0);
        glass.set_pivot_point(0.0, 0.0);
        return glass;
    }

    _syncGeometry() {
        if (!this.glass || !this.targetActor || !this.targetActor.mapped) {
            if (this.glass && this.glass.visible)
                this.glass.hide();
            return;
        }
        if (!this.glass.visible)
            this.glass.show();
        if (!this._enableAnimation)
            this.glass.opacity = this.targetActor.get_first_child()?.opacity ?? 255;
        // Without our animation, GNOME's container inside the menu scales it.
        const container = this._enableAnimation ? this.targetActor : this.targetActor.get_first_child() ?? this.targetActor;
        const { w, h, scaleX, scaleY } = this._measureMenu(container);
        this._placeMenuGlass(...this._resolvePanelOrigin(w), w, h);
        this.glass.syncSources();
        this._applyGlassScale(scaleX, scaleY);
        this._adjustSubmenuPositions();
    }

    _resolvePanelOrigin(w) {
        return resolveGlassOrigin(this.animActor, this, () => {
            const monitor = Main.layoutManager.primaryMonitor;
            if (!monitor)
                return [0, 0];
            return [(monitor.width / 2) - (w / 2), (Main.panel.height || 27) + (this._menuYoffset ?? 0)];
        });
    }

    _collectAdaptivePods(actor, pods = [], inSystemItem = false) {
        if (!actor || !isActorValid(actor) || !actor.visible)
            return pods;
        if (actor instanceof St.Widget) {
            if (actor.has_style_class_name('quick-toggle-has-menu') ||
                actor.has_style_class_name('quick-toggle-has-menu') ||
                actor.has_style_class_name('quick-toggle') ||
                actor.has_style_class_name('quick-slider') ||
                actor.has_style_class_name('quick-toggle-menu')) {
                pods.push(actor);
                return pods;
            }
            if (inSystemItem && (actor instanceof St.Button ||
                actor.has_style_class_name('icon-button') ||
                actor.has_style_class_name('power-item') ||
                actor.has_style_class_name('button'))) {
                pods.push(actor);
                return pods;
            }
        }
        const nextSystemItem = inSystemItem ||
            (actor instanceof St.Widget && actor.has_style_class_name('quick-settings-system-item'));
        for (const child of actor.get_children())
            this._collectAdaptivePods(child, pods, nextSystemItem);
        return pods;
    }

    _createAdaptive() {
        this._adaptive = new AdaptiveText({
            settings: this._settings,
            prefix: this._keyPrefix,
            glasses: () => [this.glass],
            rect: () => {
                const body = this._menuBodyRect();
                return body && { x: body[0], y: body[1], width: body[2], height: body[3] };
            },
            painters: [new ClassPainter(() => this._collectAdaptivePods(this.menu.box), 'fluid-glass-qs-light', 'fluid-glass-qs-dark')],
        });
    }

    _findAllButtons(actor, foundButtons = []) {
        if (!actor)
            return foundButtons;
        let isQuickSlider = false;
        let isToggleContainer = false;
        let isButton = actor instanceof St.Button;
        if (actor instanceof St.Widget) {
            isQuickSlider = actor.has_style_class_name('quick-slider');
            isToggleContainer = actor.has_style_class_name('quick-toggle');
        }
        if (actor.visible && !isQuickSlider) {
            if (isButton || isToggleContainer)
                foundButtons.push(actor);
        }
        for (const child of actor.get_children())
            this._findAllButtons(child, foundButtons);
        return foundButtons;
    }

    _hasColoredToggleChild(button) {
        if (!(button instanceof St.Widget) || !button.has_style_class_name('quick-toggle'))
            return false;
        for (const child of button.get_children()) {
            if (!(child instanceof St.Widget) || child.has_style_class_name('quick-toggle-icon'))
                continue;
            if (child.get_theme_node().get_background_color().alpha > 0)
                return true;
        }
        return false;
    }

    _applyButtonAlpha(button, targetAlpha) {
        const origStyle = this._styledButtons.get(button) || '';
        button.set_style(origStyle || null);
        button.ensure_style();
        const bgColor = button.get_theme_node().get_background_color();
        if (this._hasColoredToggleChild(button)) {
            button.set_style(origStyle
                ? `${origStyle} background-color: transparent !important;`
                : 'background-color: transparent !important;');
            return;
        }
        if (bgColor.alpha === 0)
            return;
        if (bgColor.alpha / 255 > targetAlpha) {
            const rgbaStr = `rgba(${bgColor.red}, ${bgColor.green}, ${bgColor.blue}, ${targetAlpha})`;
            button.set_style(origStyle ? `${origStyle} background-color: ${rgbaStr};` : `background-color: ${rgbaStr};`);
        }
        const parent = button.get_parent();
        if (parent instanceof St.Widget && parent.has_style_class_name('quick-toggle'))
            this._updateSingleButtonAlpha(parent, targetAlpha);
    }

    _updateSingleButtonAlpha(button, targetAlpha) {
        if (!button || button._isUpdatingAlpha)
            return;
        button._isUpdatingAlpha = true;
        this._applyButtonAlpha(button, targetAlpha);
        button._isUpdatingAlpha = false;
    }

    _updateButtonAlpha() {
        if (!this.menu?.isOpen)
            return;
        const buttons = this._findAllButtons(this.menu?.actor);
        if (buttons.length === 0)
            return;
        const targetAlpha = BUTTON_ALPHA;
        for (let button of buttons) {
            if (!this._styledButtons.has(button)) {
                if (button instanceof St.Widget) {
                    this._styledButtons.set(button, button.get_style() || '');
                }
                const updateHandler = () => {
                    if (!this.menu?.isOpen)
                        return;
                    const id = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                        this._buttonIdleIds.delete(id);
                        this._updateSingleButtonAlpha(button, targetAlpha);
                        return GLib.SOURCE_REMOVE;
                    });
                    this._buttonIdleIds.add(id);
                };
                let signalIds = [];
                signalIds.push(button.connect('notify::hover', updateHandler));
                signalIds.push(button.connect('notify::active', updateHandler));
                signalIds.push(button.connect('notify::checked', updateHandler));
                signalIds.push(button.connect('notify::reactive', updateHandler));
                signalIds.push(button.connect('notify::mapped', updateHandler));
                signalIds.push(button.connect('key-focus-in', updateHandler));
                signalIds.push(button.connect('key-focus-out', updateHandler));
                signalIds.push(button.connect('destroy', () => {
                    this._buttonSignalIds.delete(button);
                    this._styledButtons.delete(button);
                }));
                this._buttonSignalIds.set(button, signalIds);
            }
            this._updateSingleButtonAlpha(button, targetAlpha);
        }
    }

    _startButtonAlphaSampling() {
        this._updateButtonAlpha();
        if (this._buttonTimerId !== 0)
            return;
        this._buttonTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
            if (!this.menu?.isOpen) {
                this._buttonTimerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._updateButtonAlpha();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopButtonAlphaSampling() {
        if (this._buttonTimerId !== 0) {
            GLib.source_remove(this._buttonTimerId);
            this._buttonTimerId = 0;
        }
        for (const id of this._buttonIdleIds)
            GLib.Source.remove(id);
        this._buttonIdleIds.clear();
    }

    _clearButtonStyles() {
        this._stopButtonAlphaSampling();
        this._disconnectButtonSignals();
        for (const [button, originalStyle] of this._styledButtons.entries()) {
            if (button instanceof St.Widget)
                button.set_style(originalStyle || null);
        }
        this._styledButtons.clear();
    }

    _disconnectButtonSignals() {
        for (const [button, signalIds] of this._buttonSignalIds.entries()) {
            for (const id of signalIds)
                button.disconnect(id);
        }
        this._buttonSignalIds.clear();
    }

    _adjustSubmenuPositions() {
        if (!this.menu?.isOpen || !this.animActor)
            return;
        if (!this._cachedSubmenus) {
            this._cachedSubmenus = [];
            _collectSubmenus(this.menu.actor, this._cachedSubmenus);
            this._submenuAfterUpdateId = global.stage.connect('after-update', () => this._adjustSubmenuPositions());
        }
        const root = this.targetActor;
        const parent = _layoutOrigin(this.animActor, root);
        let [parentW, parentH] = getAllocatedSize(this.animActor);
        if (!parent || Number.isNaN(parentW) || Number.isNaN(parentH) || parentW <= 0 || parentH <= 0)
            return;
        const gridOrigin = _layoutOrigin(this.menu._grid, root);
        const overlayOrigin = _layoutOrigin(this.menu._overlay, root);
        const overlayError = gridOrigin && overlayOrigin ? gridOrigin[1] - overlayOrigin[1] : 0;
        for (let submenu of this._cachedSubmenus)
            this._centerSubmenu(submenu, root, parent, parentW, parentH, overlayError);
    }

    _centerSubmenu(submenu, root, [parentX, parentY], parentW, parentH, overlayError) {
        if (!submenu.mapped || !submenu.visible)
            return;
        const origin = _layoutOrigin(submenu, root);
        let [subW, subH] = getAllocatedSize(submenu);
        if (!origin || Number.isNaN(subW) || Number.isNaN(subH) || subW <= 0 || subH <= 0)
            return;
        const [subX, subY] = origin;
        const translationX = parentX + (parentW - subW) / 2 - subX;
        if (Math.abs(submenu.translation_x - translationX) > 0.5)
            submenu.translation_x = translationX;
        const gap = { subCenterY: subY + overlayError + (subH / 2), aboveMaxY: parentY, belowMinY: parentY + parentH };
        for (let child of this.animActor.get_children())
            _findSubmenuGap(child, submenu, root, gap);
        const translationY = (gap.aboveMaxY + gap.belowMinY) / 2 - (subH / 2) - subY;
        if (Math.abs(submenu.translation_y - translationY) > 0.5)
            submenu.translation_y = translationY;
    }

    _forgetSubmenus() {
        if (this._submenuAfterUpdateId)
            global.stage.disconnect(this._submenuAfterUpdateId);
        this._submenuAfterUpdateId = 0;
        this._cachedSubmenus = null;
    }

    _clearSubmenuFix() {
        let foundMenus = this._cachedSubmenus || [];
        if (foundMenus.length === 0 && this.menu?.actor)
            _collectSubmenus(this.menu.actor, foundMenus);
        for (let submenu of foundMenus)
            submenu.set_translation(0, 0, 0);
        this._forgetSubmenus();
    }

    _removeEffect() {
        if (!this._isEffectActive)
            return;
        this._isEffectActive = false;
        this._adaptive?.destroy();
        this._adaptive = null;
        this._clearButtonStyles();
        this._clearSubmenuFix();
        this._disconnectEffectSignals();
        if (!this._actorDestroyed)
            this._resetMenuActors();
        this._destroyGlass();
        this._stableBaseW = undefined;
        this._stableBaseH = undefined;
        this._lastScreenW = undefined;
        this._lastScreenH = undefined;
        this._lastBgW = undefined;
        this._lastBgH = undefined;
        this._lastBgX = undefined;
        this._lastBgY = undefined;
    }

    _disconnectEffectSignals() {
        for (let sig of this._signals)
            sig.target.disconnect(sig.id);
        this._signals = [];
        if (this._animSignalId) {
            this.menu.disconnect(this._animSignalId);
            this._animSignalId = 0;
        }
        this._stopAnimation();
        this._stopFrameSync();
    }

    cleanup() {
        this._stopFrameSync();
        for (let sigId of this._settingsSignals)
            this._settings.disconnect(sigId);
        this._settingsSignals = [];
        if (this._destroySignalId) {
            this.targetActor.disconnect(this._destroySignalId);
            this._destroySignalId = 0;
        }
        this._removeEffect();
    }
}
