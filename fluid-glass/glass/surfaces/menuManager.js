import { MenuGlass, SHADER_PADDING } from './menuGlass.js';
import { Spring, hexToColorArray, rgbToHex } from '../animation.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import St from 'gi://St';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Gio from 'gi://Gio';
import { BackdropGlass } from '../rendering/backdropGlass.js';
import { AdaptiveText, ClassPainter, TextPainter, restingRect } from '../adaptiveText.js';
import { UnpickableWidget, getAllocatedSize, isActorValid, resolveGlassOrigin, stackGlassBelow } from '../actors.js';
import { MENU_NO_ANIMATION, accentColors } from '../shellVersion.js';
import { applyMaterial, materialKeys } from '../material.js';
const TILE_OUTSET = 4;
const TILE_RADIUS = 13;
const TILED_MENU_CLASSES = ['fluid-glass-system-menu-content', 'fluid-glass-extra-status-menu-content'];
const MIN_MENU_SCALE = 0.5;
const MENU_MEASURE_FRAMES = 30;
const CARD_CLASSES = ['events-button', 'world-clocks-button', 'message'];
const MENU_MEASURE_STABLE_FRAMES = 3;
let _quickSettingsHeight = 0;
let _quickSettingsWaiting = null;

export class MenuManager extends MenuGlass {
    _enableKey;
    _keyPrefix;
    _label;
    _ownsSettingsNamespace;
    _motionKey;
    extensionPath;
    _settings;
    _logger;
    targetActor;
    menu;
    animActor;
    glass;
    _signals;
    _animSignalId = 0;
    _destroySignalId = 0;
    _actorDestroyed = false;
    _glassExpand;
    _menuXoffset;
    _menuYoffset;
    _menuScale = 1.0;
    _ownsAccentCss = true;
    _matchQuickSettingsHeight = false;
    _settledHeightScale = null;
    _measuringHeights = false;
    _ownOpenHeight = 0;
    _measureLaterIds = new Set();
    _restoreQuickSettings = null;
    _tickId;
    _adaptive = null;
    _settingsSignals;
    _isEffectActive;
    _stableBaseW;
    _stableBaseH;
    _lastValidAnimAbsX;
    _lastValidAnimAbsY;
    _lastBgW;
    _lastBgH;
    _lastBgX;
    _lastBgY;
    _springScale;
    _enableAnimation;
    _interfaceSettings = null;
    _accentColorSignalId = 0;
    _accentColorTimeoutId = 0;
    _dynamicCssFile = null;
    _cornerRadius = 0;
    _animationInterval = 16;
    _lastScreenW;
    _lastScreenH;
    _menuRoot = null;

    constructor(extensionPath, settings, logger, panelButton = Main.panel.statusArea.dateMenu, ownsAccentCss = true, _enableKey = 'enable-menu-glass',
        _keyPrefix = 'menu',
        _label = 'menu', _ownsSettingsNamespace = true,
        _motionKey = null) {
        super();
        this._enableKey = _enableKey;
        this._keyPrefix = _keyPrefix;
        this._label = _label;
        this._ownsSettingsNamespace = _ownsSettingsNamespace;
        this._motionKey = _motionKey;
        this.extensionPath = extensionPath;
        this._settings = settings;
        this._logger = logger;
        this._ownsAccentCss = ownsAccentCss;
        this.targetActor = panelButton.menu.actor;
        this.menu = panelButton.menu;
        this.animActor = panelButton.menu.box;
        this.glass = null;
        this._signals = [];
        this._frameSyncId = 0;
        this._glassExpand = 0;
        this._menuXoffset = 0;
        this._menuYoffset = 0;
        this._springScale = new Spring(120, 22, 1.0);
        this._enableAnimation = false;
        this._tickId = 0;
        this._settingsSignals = [];
        this._isEffectActive = false;
        this._animSignalId = this.menu.connect('open-state-changed', (menu, isOpen) => {
            if (!this._isEffectActive)
                return;
            if (isOpen) {
                this._applyMenuScale();
                this._startAnimation(1);
            }
            else {
                this._startAnimation(0);
            }
        });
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
        this._readMotion();
        this._menuScale = this._settings.get_double(this._key('scale'));
        this._matchQuickSettingsHeight = this._settings.get_boolean(this._key('match-quick-settings-height'));
        const remembered = this._ownsSettingsNamespace
            ? this._settings.get_double(this._key('settled-height-scale')) : 0;
        this._settledHeightScale = remembered > 0 ? remembered : null;
        this._applyMenuScale();
        this._interfaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        this._accentColorSignalId = this._interfaceSettings.connect('changed::accent-color', () => {
            if (this._accentColorTimeoutId)
                GLib.Source.remove(this._accentColorTimeoutId);
            this._accentColorTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
                this._accentColorTimeoutId = 0;
                this._applySystemAccentColor();
                return GLib.SOURCE_REMOVE;
            });
        });
        this._applySystemAccentColor();
        if (this._settings.get_boolean(this._enableKey)) {
            this._applyEffect();
        }
    }

    _resolveAccentColors() {
        const accent = accentColors();
        if (accent)
            return [rgbToHex(accent[0].red, accent[0].green, accent[0].blue),
                rgbToHex(accent[1].red, accent[1].green, accent[1].blue)];
        const parent = new UnpickableWidget({ style_class: 'calendar' });
        const child = new UnpickableWidget({ style_class: 'calendar-day calendar-today' });
        child.add_style_pseudo_class('selected');
        parent.add_child(child);
        Main.layoutManager.uiGroup.add_child(parent);
        child.ensure_style();
        const bgColor = child.get_theme_node().get_background_color();
        Main.layoutManager.uiGroup.remove_child(parent);
        parent.destroy();
        return [rgbToHex(bgColor.red, bgColor.green, bgColor.blue), '#ffffff'];
    }

    _applySystemAccentColor() {
        if (!this._ownsAccentCss || !this.targetActor)
            return;
        const [colorStr, fgStr] = this._resolveAccentColors();
        const cssContent = `
      .fluid-glass-menu-root .calendar-today,
      .fluid-glass-menu-root .calendar-today:hover,
      .fluid-glass-menu-root .calendar-today:active,
      .fluid-glass-menu-root .calendar-today:checked,
      .fluid-glass-menu-root .calendar-today:selected,
      .fluid-glass-menu-root .calendar-today:focus {
        background-color: ${colorStr} !important;
        color: ${fgStr} !important;
      }
    `;
        try {
            const cacheDir = GLib.get_user_cache_dir();
            const filePath = GLib.build_filenamev([cacheDir, 'fluid-glass-accent.css']);
            GLib.file_set_contents(filePath, cssContent);
            const themeContext = St.ThemeContext.get_for_stage(global.stage);
            const theme = themeContext.get_theme();
            if (this._dynamicCssFile) {
                theme.unload_stylesheet(this._dynamicCssFile);
            }
            this._dynamicCssFile = Gio.File.new_for_path(filePath);
            theme.load_stylesheet(this._dynamicCssFile);
            this._logger.log(`[MenuManager] System accent color applied: ${colorStr}`);
        }
        catch (e) {
            this._logger.error(`[MenuManager] Failed to apply system accent color: ${e}`);
        }
    }

    _allocatedHeightOf(actor) {
        if (!actor || !isActorValid(actor) || !actor.has_allocation())
            return 0;
        const [, allocated] = getAllocatedSize(actor);
        return allocated > 1 ? allocated : 0;
    }

    _firstHeight(actors, measure) {
        for (const actor of actors) {
            const height = measure(actor);
            if (height > 0)
                return height;
        }
        return 0;
    }

    _settleHeight(menu, done) {
        const actor = menu?.actor;
        if (!actor || !isActorValid(actor)) {
            done(0);
            return;
        }
        let framesLeft = MENU_MEASURE_FRAMES;
        let tallest = 0;
        let repeats = 0;
        const tick = () => {
            const height = this._firstHeight([menu.box, actor], a => this._allocatedHeightOf(a));
            repeats = height > 0 && height === tallest ? repeats + 1 : 0;
            if (height > tallest)
                tallest = height;
            if (repeats < MENU_MEASURE_STABLE_FRAMES && --framesLeft > 0)
                this._addMeasureLater(tick);
            else
                done(tallest);
        };
        this._addMeasureLater(tick);
    }

    _addMeasureLater(callback) {
        const id = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._measureLaterIds.delete(id);
            callback();
            return GLib.SOURCE_REMOVE;
        });
        this._measureLaterIds.add(id);
    }

    _cancelHeightMeasurement() {
        for (const id of this._measureLaterIds)
            global.compositor.get_laters().remove(id);
        this._measureLaterIds.clear();
        const restore = this._restoreQuickSettings;
        this._restoreQuickSettings = null;
        if (restore) {
            restore();
            _quickSettingsWaiting = null;
        }
    }

    _withQuickSettingsHeight(done) {
        if (_quickSettingsHeight > 0) {
            done(_quickSettingsHeight);
            return;
        }
        if (_quickSettingsWaiting) {
            _quickSettingsWaiting.push(done);
            return;
        }
        const menu = Main.panel.statusArea.quickSettings?.menu;
        const actor = menu?.actor;
        if (!menu || !actor || !isActorValid(actor)) {
            done(0);
            return;
        }
        _quickSettingsWaiting = [done];
        const settle = (height) => {
            _quickSettingsHeight = height;
            const waiting = _quickSettingsWaiting ?? [];
            _quickSettingsWaiting = null;
            for (const callback of waiting)
                callback(height);
        };
        if (menu.isOpen) {
            this._settleHeight(menu, settle);
            return;
        }
        const opacity = actor.opacity;
        let restored = false;
        const restore = () => {
            if (restored)
                return;
            restored = true;
            menu.close(MENU_NO_ANIMATION);
            actor.opacity = opacity;
        };
        menu.open(MENU_NO_ANIMATION);
        actor.opacity = 0;
        this._restoreQuickSettings = restore;
        this._settleHeight(menu, height => {
            this._restoreQuickSettings = null;
            restore();
            settle(height);
        });
    }

    _measureHeightScale() {
        if (!this.menu)
            return;
        _quickSettingsHeight = 0;
        this._ownOpenHeight = 0;
        this._withQuickSettingsHeight(() => this._rememberRatioWhenBothKnown());
    }

    _noteOwnOpenedHeight() {
        if (!this._matchQuickSettingsHeight)
            return;
        if (this._measuringHeights || _quickSettingsHeight <= 0)
            return;
        this._measuringHeights = true;
        this._settleHeight(this.menu, height => {
            this._measuringHeights = false;
            if (height > 0) {
                this._ownOpenHeight = height;
                this._rememberRatioWhenBothKnown();
            }
        });
    }

    _rememberRatioWhenBothKnown() {
        if (_quickSettingsHeight <= 0 || this._ownOpenHeight <= 0)
            return;
        const ratio = _quickSettingsHeight / this._ownOpenHeight;
        if (!Number.isFinite(ratio) || ratio <= 0 || ratio >= 1)
            return;
        this._rememberHeightScale(ratio);
        this._applyMenuScale();
    }

    _quickSettingsHeightScale() {
        const quickSettings = Main.panel.statusArea.quickSettings?.menu;
        if (!quickSettings)
            return this._settledHeightScale;
        const targetHeight = this._firstHeight([quickSettings.box, quickSettings.actor], actor => this._allocatedHeightOf(actor));
        const ownHeight = this._firstHeight([this.animActor, this.targetActor], actor => this._allocatedHeightOf(actor));
        if (targetHeight <= 0 || ownHeight <= 0)
            return this._settledHeightScale;
        const ratio = targetHeight / ownHeight;
        if (!Number.isFinite(ratio) || ratio <= 0)
            return this._settledHeightScale;
        this._rememberHeightScale(ratio);
        return ratio;
    }

    _rememberHeightScale(ratio) {
        if (this._settledHeightScale !== null && Math.abs(this._settledHeightScale - ratio) < 0.005)
            return;
        this._settledHeightScale = ratio;
        if (!this._ownsSettingsNamespace)
            return;
        this._settings.set_double(this._key('settled-height-scale'), ratio);
    }

    _applyMenuScale() {
        if (!this.targetActor || !isActorValid(this.targetActor))
            return;
        let requested = this._menuScale;
        if (this._matchQuickSettingsHeight) {
            const matched = this._quickSettingsHeightScale();
            if (matched !== null)
                requested = matched;
        }
        const scale = Number.isFinite(requested)
            ? Math.min(1.0, Math.max(MIN_MENU_SCALE, requested))
            : 1.0;
        this.targetActor.set_pivot_point(0.5, 0.0);
        this.targetActor.set_scale(scale, scale);
    }

    _restackGlass() {
        const uiGroup = Main.layoutManager.uiGroup;
        const root = this._menuRoot;
        if (!this.glass || !root)
            return;
        if (!isActorValid(root) || root.get_parent() !== uiGroup)
            return;
        if (this.glass.get_parent() !== uiGroup)
            return;
        if (this.glass.get_next_sibling() === root)
            return;
        uiGroup.set_child_below_sibling(this.glass, root);
    }

    // The menu's own material, with at least the frost chosen for all menus.
    _applyMaterial() {
        if (!this.glass)
            return;
        applyMaterial(this.glass, this._settings, this._keyPrefix);
        this._cornerRadius = this._settings.get_double(this._key('corner-radius'));
        const frost = this._settings.settings_schema.has_key('glass-menu-frost')
            ? this._settings.get_double('glass-menu-frost') : 0;
        this.glass.setBlurRadius(Math.max(this._settings.get_int(this._key('blur-radius')), Math.round(24 * frost)));
        const minStrength = 0.36 * frost;
        if (this._settings.get_double(this._key('tint-strength')) < minStrength) {
            this.glass.setTintColor(...hexToColorArray('#1c1c1e'));
            this.glass.setTintStrength(minStrength);
        }
    }

    _readMotion() {
        this._enableAnimation = this._motionKey
            ? this._settings.get_string(this._motionKey) !== 'off'
            : this._settings.get_boolean(this._animationKey());
    }

    _bindSettings() {
        this._connectSetting(this._enableKey, () => {
            let enabled = this._settings.get_boolean(this._enableKey);
            if (enabled && !this._isEffectActive)
                this._applyEffect();
            else if (!enabled && this._isEffectActive)
                this._removeEffect();
        });
        this._connectSetting(this._motionKey ?? this._animationKey(), () => this._readMotion());
        this._bindSpring();
        const keys = materialKeys(this._settings, this._keyPrefix);
        if (this._settings.settings_schema.has_key('glass-menu-frost'))
            keys.push('glass-menu-frost');
        for (const key of keys)
            this._connectSetting(key, () => this._applyMaterial());
        this._connectSetting(this._key('glass-expand'), () => {
            this._glassExpand = this._settings.get_int(this._key('glass-expand'));
            this.glass?.queue_redraw();
        });
        // An open menu places its tiles when it is drawn.
        this._connectSetting('menu-tiles', () => this.glass?.queue_redraw());
        this._connectSetting(this._key('x-offset'), () => {
            if (this.animActor) {
                this._menuXoffset = this._settings.get_int(this._key('x-offset'));
                this.animActor.translation_x = this._menuXoffset;
            }
        });
        this._connectSetting(this._key('scale'), () => {
            this._menuScale = this._settings.get_double(this._key('scale'));
            this._applyMenuScale();
        });
        this._connectSetting(this._key('match-quick-settings-height'), () => {
            this._matchQuickSettingsHeight = this._settings.get_boolean(this._key('match-quick-settings-height'));
            this._applyMenuScale();
            if (this._matchQuickSettingsHeight)
                this._measureHeightScale();
        });
        this._connectSetting(this._key('y-offset'), () => {
            if (this.animActor) {
                this._menuYoffset = this._settings.get_int(this._key('y-offset'));
                this.animActor.translation_y = this._menuYoffset;
            }
        });
    }

    _applyEffect() {
        if (this._isEffectActive)
            return;
        this._isEffectActive = true;
        if (!this.targetActor)
            return;
        this.targetActor.add_style_class_name('fluid-glass-transparent');
        this.menu?._boxPointer?.bin?.add_style_class_name?.('fluid-glass-transparent');
        this.animActor.add_style_class_name('fluid-glass-transparent');
        this.animActor.add_style_class_name('fluid-glass-menu-root');
        this._menuXoffset = this._settings.get_int(this._key('x-offset'));
        this._menuYoffset = this._settings.get_int(this._key('y-offset'));
        this.animActor.translation_x = this._menuXoffset;
        this.animActor.translation_y = this._menuYoffset;
        this._glassExpand = this._settings.get_int(this._key('glass-expand'));
        this._adaptive = new AdaptiveText({
            settings: this._settings,
            prefix: this._keyPrefix,
            glasses: () => [this.glass],
            rect: () => restingRect(this.animActor),
            painters: [
                new ClassPainter(() => [this.animActor], 'fluid-glass-light', 'fluid-glass-dark'),
                new TextPainter(() => [this.menu.actor], { skip: actor => this._isCard(actor) }),
            ],
        });
        const glass = new BackdropGlass({
            extensionPath: this.extensionPath, settings: this._settings, logger: this._logger, owner: this._label,
            outline: this._keyPrefix,
        });
        this.glass = glass;
        glass.set_size(1.0, 1.0);
        this.animActor.set_pivot_point(0.5, 0.0);
        glass.set_pivot_point(0.0, 0.0);
        this._menuRoot = stackGlassBelow(glass, this.menu.actor);
        glass.setPadding(SHADER_PADDING);
        this._applyMaterial();
        glass.hide();
        const startFrameSync = () => {
            this._restackGlass();
            this._startFrameSync(() => this._syncGeometry(), 'MenuManager', true);
        };
        this._signals.push({
            target: this.menu,
            id: this.menu.connect('open-state-changed', (menu, isOpen) => {
                if (isOpen) {
                    this._noteOwnOpenedHeight();
                    this._stableBaseW = undefined;
                    this._stableBaseH = undefined;
                    startFrameSync();
                    this._adaptive.start();
                }
                else {
                    this._adaptive.stop();
                }
            })
        });
        this._signals.push({
            target: this.menu.actor,
            id: this.menu.actor.connect('notify::mapped', () => {
                if (!this.menu.actor.mapped) {
                    this._stopFrameSync();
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

    _syncGeometry() {
        if (!this._syncBgVisibility())
            return;
        const { w, h, scaleX, scaleY } = this._measureMenu();
        const { monitorX, monitorY } = this._placeMenuGlass(...this._resolveMenuOrigin(w), w, h);
        this._syncTiles(monitorX, monitorY, scaleX);
        this._applyGlassScale(scaleX, scaleY);
        this.glass.syncSources();
    }

    // Top-bar menus (our own and app icons' menus) are drawn as separate
    // glass tiles, like the Control Center: each group of rows between two
    // dividers gets its own rounded tile, and the dividers become gaps. The
    // "menu-tiles" setting merges them back into one sheet. Other menus
    // always stay one sheet.
    _tileGroups() {
        const box = this.menu?.box;
        if (!box || !TILED_MENU_CLASSES.some(cls => box.has_style_class_name?.(cls)))
            return null;
        if (this._settings?.settings_schema?.has_key('menu-tiles') &&
            !this._settings.get_boolean('menu-tiles'))
            return null;
        const groups = [];
        let group = [];
        for (const child of box.get_children()) {
            if (!child.visible)
                continue;
            if (child.has_style_class_name?.('popup-separator-menu-item')) {
                if (group.length)
                    groups.push(group);
                group = [];
                continue;
            }
            group.push(child);
        }
        if (group.length)
            groups.push(group);
        return groups.length > 1 ? groups : null;
    }

    _syncTiles(monitorX, monitorY, scale) {
        const groups = this._tileGroups();
        const box = this.menu?.box;
        if (!groups) {
            if (this._tilesOn) {
                this._tilesOn = false;
                this.glass.setMultiRegionMode(false);
                box?.remove_style_class_name('fluid-glass-tiles');
            }
            return;
        }
        if (!this._tilesOn) {
            this._tilesOn = true;
            this.glass.setMultiRegionMode(true);
            box.add_style_class_name('fluid-glass-tiles');
        }
        const inset = TILE_OUTSET * scale;
        const regions = [];
        for (const group of groups) {
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            for (const actor of group) {
                if (!actor.mapped)
                    continue;
                const ext = actor.get_transformed_extents();
                if (!(ext.size.width > 0 && ext.size.height > 0))
                    continue;
                x0 = Math.min(x0, ext.origin.x);
                y0 = Math.min(y0, ext.origin.y);
                x1 = Math.max(x1, ext.origin.x + ext.size.width);
                y1 = Math.max(y1, ext.origin.y + ext.size.height);
            }
            if (!(x1 > x0 && y1 > y0))
                continue;
            regions.push({
                x: x0 - inset - monitorX - SHADER_PADDING,
                y: y0 - inset - monitorY - SHADER_PADDING,
                w: x1 - x0 + 2 * inset + 2 * SHADER_PADDING,
                h: y1 - y0 + 2 * inset + 2 * SHADER_PADDING,
                cornerRadius: TILE_RADIUS * scale,
            });
        }
        this.glass.setGlassRegions(regions);
    }

    _syncBgVisibility() {
        if (!this.glass || !this.targetActor || !this.targetActor.mapped) {
            if (this.glass && this.glass.visible) {
                this.glass.hide();
            }
            return false;
        }
        if (!this.glass.visible) {
            this.glass.show();
        }
        if (!this._enableAnimation) {
            this.glass.opacity = this.targetActor.opacity;
        }
        return true;
    }

    _resolveMenuOrigin(w) {
        return resolveGlassOrigin(this.animActor, this, () => {
            const monitor = this._getMenuMonitorGeometry();
            if (!monitor)
                return [0, 0];
            return [monitor.x + (monitor.width / 2) - (w / 2) + this._menuXoffset,
                monitor.y + (Main.panel.height || 27) + this._menuYoffset];
        });
    }

    _isCard(actor) {
        return CARD_CLASSES.some(name => this._hasStyleClass(actor, name)) &&
            !!this.animActor?.has_style_class_name('fluid-glass-menu-root');
    }

    _removeEffect() {
        if (!this._isEffectActive)
            return;
        this._isEffectActive = false;
        this._adaptive?.destroy();
        this._adaptive = null;
        this._disconnectEffectSources();
        this._restoreMenuActors();
        this._releaseGlass();
    }

    _disconnectEffectSources() {
        for (let sig of this._signals)
            sig.target.disconnect(sig.id);
        this._signals = [];
        this._stopAnimation();
        this._stopFrameSync();
        this._disconnectAccentColor();
    }

    _disconnectAccentColor() {
        if (this._accentColorTimeoutId) {
            GLib.Source.remove(this._accentColorTimeoutId);
            this._accentColorTimeoutId = 0;
        }
        if (this._interfaceSettings && this._accentColorSignalId) {
            this._interfaceSettings.disconnect(this._accentColorSignalId);
            this._accentColorSignalId = 0;
            this._interfaceSettings = null;
        }
    }

    _restoreMenuActors() {
        if (this._dynamicCssFile) {
            St.ThemeContext.get_for_stage(global.stage).get_theme().unload_stylesheet(this._dynamicCssFile);
            this._dynamicCssFile = null;
        }
        if (this._actorDestroyed)
            return;
        this.menu._boxPointer?.bin?.remove_style_class_name?.('fluid-glass-transparent');
        this.animActor.remove_style_class_name('fluid-glass-menu-root');
        this._resetMenuActors();
    }

    _releaseGlass() {
        this._destroyGlass();
        this._tilesOn = false;
        this.menu?.box?.remove_style_class_name?.('fluid-glass-tiles');
        this._menuRoot = null;
        this._stableBaseW = undefined;
        this._stableBaseH = undefined;
    }

    cleanup() {
        this._cancelHeightMeasurement();
        this._stopFrameSync();
        for (let sigId of this._settingsSignals)
            this._settings.disconnect(sigId);
        this._settingsSignals = [];
        if (this._animSignalId) {
            this.menu.disconnect(this._animSignalId);
            this._animSignalId = 0;
        }
        if (this._destroySignalId) {
            this.targetActor.disconnect(this._destroySignalId);
            this._destroySignalId = 0;
        }
        this._disconnectAccentColor();
        this._removeEffect();
    }
}
