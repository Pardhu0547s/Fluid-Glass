import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageList from 'resource:///org/gnome/shell/ui/messageList.js';
import {ensureActorVisibleInScrollView} from
    'resource:///org/gnome/shell/misc/animationUtils.js';

import {_, pgettext} from '../i18n.js';
import {PanelAdapter} from '../gnome/panelAdapter.js';
import {
    BatteryWidget,
    CalendarWidget,
    ClockWidget,
    MediaWidget,
    ScreenTimeWidget,
    SystemWidget,
    UpNextWidget,
    WeatherWidget,
} from './ncWidgets.js';
import {attachMultiRegionGlass} from '../../glass/glassEffect.js';
import {Spring, stepMenuSpring, addFrameTicker, removeFrameTicker, motionAllowed} from '../../glass/animation.js';
import {AdaptiveClassContrast} from '../../glass/contrastSampler.js';
import {reportError} from '../../core/report.js';

const COLUMN_WIDTH = 345;
const SCREEN_INSET = 15;
const TOP_INSET = 50;
const BOTTOM_INSET = 15;
const MIN_NOTIFICATION_HEIGHT = 84;

const WIDGETS = Object.freeze([
    {id: 'calendar', title: _('Calendar')},
    {id: 'upnext', title: _('Up Next')},
    {id: 'weather', title: _('Weather')},
    {id: 'screentime', title: _('Screen Time')},
    {id: 'system', title: _('System')},
    {id: 'battery', title: _('Battery')},
    {id: 'media', title: _('Now Playing')},
    {id: 'clock', title: _('Clock')},
]);
const WIDGET_IDS = new Set(WIDGETS.map(widget => widget.id));
const WIDGET_SIZES = Object.freeze(['small', 'medium', 'large']);
const WIDGET_SIZE_LABELS = Object.freeze({
    small: pgettext('widget size', 'S'),
    medium: pgettext('widget size', 'M'),
    large: pgettext('widget size', 'L'),
});

export class FluidGlassNotificationCenter {
    constructor(extension) {
        this._extension = extension;
        this._settings = null;
        this._settingsIds = [];
        this._monitorsId = 0;
        this._overviewId = 0;
        this._sessionId = 0;
        this._rootEventId = 0;
        this._messageIds = [];
        this._notificationGroups = new Map();
        this._notificationMessages = new Map();
        this._root = null;
        this._chromeAdded = false;
        this._columnScroll = null;
        this._column = null;
        this._header = null;
        this._clearButton = null;
        this._notificationScroll = null;
        this._messageView = null;
        this._widgetsBox = null;
        this._gallery = null;
        this._editButton = null;
        this._widgetRows = new Map();
        this._glassHandle = null;
        this._hookedDateMenu = null;
        this._nativeClickGesture = null;
        this._nativeClickEnabled = true;
        this._hookedNativeMenu = null;
        this._nativeMenuOpenId = 0;
        this._clockClickGesture = null;
        this._clockKeyId = 0;
        this._clockMenuSetId = 0;
        this._calendarOverride = null;
        this._grab = null;
        this._bannerBlocked = false;
        this._bannerBlockedCaptured = false;
        this._editing = false;
        this._open = false;
        this._closing = false;
        this._enabled = false;
        this._adaptive = null;
        this._glassSettingsIds = [];
        this._masterSettingsIds = [];
    }

    get isOpen() {
        return this._open;
    }

    enable() {
        if (this._enabled) {
            this.reapply();
            return;
        }
        this._enabled = true;

        try {
            this._settings = this._extension?.getSettings?.() ?? null;
        } catch (_e) {
            this._settings = null;
        }
        for (const key of [
            'notification-center-widgets',
            'notification-center-widget-sizes',
        ]) {
            if (!this._settings)
                break;
            try {
                this._settingsIds.push(this._settings.connect(
                    `changed::${key}`, () => this._rebuildWidgets()));
            } catch (_e) {
                reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter.enable', _e);
            }
        }

        this._buildOverlay();
        this._installClockHook();

        this._monitorsId = Main.layoutManager.connect(
            'monitors-changed', () => this._position());
        this._overviewId = Main.overview.connect('showing', () => this.close(false));
        this._sessionId = Main.sessionMode.connect('updated', () => {
            if (Main.sessionMode.isGreeter || !Main.sessionMode.hasNotifications)
                this.close(false);
            this.reapply();
        });
    }

    reapply() {
        if (!this._enabled)
            return;
        if (PanelAdapter.dateMenu !== this._hookedDateMenu) {
            this.close(false);
            this._removeClockHook();
            this._installClockHook();
        }
        this._position();
    }

    _buildOverlay() {
        this._root = new St.Widget({
            name: 'lintelNotificationCenterRoot',
            style_class: 'fluid-glass-notification-center-root',
            layout_manager: new Clutter.FixedLayout(),
            reactive: true,
            can_focus: true,
            visible: false,
        });
        // At logout GNOME destroys this overlay before the extension is
        // disabled; stop the text-colour sampler then, so it never reads the
        // destroyed widgets.
        this._root.connect('destroy', () => {
            this._open = false;
            this._adaptive?.stop(false);
        });
        this._column = new St.BoxLayout({
            name: 'lintelNotificationCenter',
            style_class: 'fluid-glass-notification-center',
            orientation: Clutter.Orientation.VERTICAL,
            reactive: true,
            can_focus: true,
            width: COLUMN_WIDTH,
        });
        this._columnScroll = new St.ScrollView({
            style_class: 'fluid-glass-nc-column-scroll',
            overlay_scrollbars: true,
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.NEVER,
            width: COLUMN_WIDTH,
            child: this._column,
        });
        this._root.add_child(this._columnScroll);

        this._header = new St.BoxLayout({
            style_class: 'fluid-glass-nc-header',
            x_expand: true,
        });
        this._header.add_child(new St.Label({
            text: _('Notification Center'),
            style_class: 'fluid-glass-nc-heading',
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        this._clearButton = new St.Button({
            icon_name: 'window-close-symbolic',
            style_class: 'fluid-glass-nc-clear-button',
            accessible_name: _('Clear all notifications'),
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._clearButton.connect('clicked', () => this._messageView?.clear());
        this._header.add_child(this._clearButton);
        this._column.add_child(this._header);

        this._messageView = new MessageList.MessageView();
        this._notificationScroll = new St.ScrollView({
            style_class: 'fluid-glass-nc-notifications vfade',
            overlay_scrollbars: true,
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.NEVER,
            x_expand: true,
            y_expand: false,
            child: this._messageView,
        });
        this._column.add_child(this._notificationScroll);

        this._messageIds.push(this._messageView.connect(
            'notify::empty', () => this._syncNotifications()));
        this._messageIds.push(this._messageView.connect(
            'notify::can-clear', () => this._syncNotifications()));
        this._messageIds.push(this._messageView.connect(
            'message-focused', (_view, message) => {
                ensureActorVisibleInScrollView(this._notificationScroll, message);
            }));
        this._messageIds.push(this._messageView.connect(
            'child-added', (_view, item) => {
                this._trackNotificationGroup(item.child);
            }));
        for (const message of this._messageView.messages)
            this._trackNotificationGroup(message);

        this._widgetsBox = new St.BoxLayout({
            style_class: 'fluid-glass-nc-widgets',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        this._column.add_child(this._widgetsBox);

        this._gallery = new St.BoxLayout({
            style_class: 'fluid-glass-nc-widget-gallery',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            visible: false,
        });
        this._column.add_child(this._gallery);

        this._editButton = new St.Button({
            label: _('Edit Widgets'),
            style_class: 'fluid-glass-nc-edit-button',
            accessible_name: _('Edit Widgets'),
            can_focus: true,
            x_align: Clutter.ActorAlign.CENTER,
        });
        this._editButton.connect('clicked', () => this._setEditing(!this._editing));
        this._column.add_child(this._editButton);

        this._rootEventId = this._root.connect(
            'captured-event', (_actor, event) => this._onCapturedEvent(event));

        Main.layoutManager.addTopChrome(this._root, {
            affectsStruts: false,
            trackFullscreen: false,
        });
        this._chromeAdded = true;
        this._syncAppearance();
        this._rebuildWidgets();
        this._syncNotifications();
        this._position();

        this._rebuildGlass();

        this._adaptive = new AdaptiveClassContrast({
            label: 'notificationCenter',
            logger: console,
            perElement: true,
            intervalMs: 280,
            lightClass: 'fluid-glass-nc-light',
            darkClass: 'fluid-glass-nc-dark',
            getRoot: () => this._column,
            getTargets: () => this._getAdaptiveTargets(),
            getGlasses: () => (this._glassHandle?.glass ? [this._glassHandle.glass] : []),
            getEnabled: () => this._isAdaptiveTextEnabled(),
            getPreference: () => this._getAdaptiveTextPreference(),
            shouldDefer: () => !this._open || Math.abs(1 - (this._column?.scale_x ?? 1)) > 0.01,
            getInitialRect: () => {
                if (!this._columnScroll || !this._columnScroll.visible)
                    return null;
                const [x, y] = this._columnScroll.get_transformed_position();
                const [w, h] = this._columnScroll.get_size();
                if (!Number.isFinite(x) || !Number.isFinite(y) || w < 2 || h < 2)
                    return null;
                return {x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h)};
            },
        });

        const glassSettings = this._extension?.getGlassSettings?.();
        if (glassSettings) {
            const onAdaptiveSetting = () => {
                if (this._adaptive?.isEnabled()) {
                    if (this._open)
                        this._adaptive.start(false);
                    else
                        this._syncAppearance();
                } else {
                    this._adaptive?.stop(true);
                    this._syncAppearance();
                }
            };
            for (const k of ['notification-enable-adaptive-text-color', 'notification-adaptive-text-preference']) {
                if (glassSettings.settings_schema.has_key(k))
                    this._glassSettingsIds.push(glassSettings.connect(`changed::${k}`, onAdaptiveSetting));
            }

            const updateGlassParams = () => {
                if (!this._glassHandle)
                    return;
                const cornerRadius = glassSettings.get_double('notification-corner-radius') || 24.0;
                this._glassHandle.update({
                    blurRadius: glassSettings.get_int('notification-blur-radius'),
                    tintColor: glassSettings.get_string('notification-tint-color') || '#ffffff',
                    tintStrength: glassSettings.get_double('notification-tint-strength'),
                    brightness: glassSettings.get_double('notification-brightness'),
                    contrast: glassSettings.get_double('notification-contrast'),
                    saturation: glassSettings.get_double('notification-saturation'),
                    cornerRadius,
                    getCornerRadius: (item, uw, uh) => {
                        if (item.has_style_class_name?.('fluid-glass-nc-edit-button') ||
                            item.has_style_class_name?.('fluid-glass-nc-clear-button'))
                            return Math.min(uw, uh) * 0.5;
                        return Math.min(cornerRadius, 24.0);
                    },
                });
            };
            for (const k of [
                'notification-blur-radius',
                'notification-tint-color',
                'notification-tint-strength',
                'notification-brightness',
                'notification-contrast',
                'notification-saturation',
                'notification-corner-radius',
            ]) {
                if (glassSettings.settings_schema.has_key(k))
                    this._glassSettingsIds.push(glassSettings.connect(`changed::${k}`, updateGlassParams));
            }
            if (glassSettings.settings_schema.has_key('enable-notification-glass')) {
                this._glassSettingsIds.push(
                    glassSettings.connect('changed::enable-notification-glass', () => this._rebuildGlass())
                );
            }
        }

        const masterSettings = this._extension?.getMasterSettings?.();
        if (masterSettings?.settings_schema?.has_key?.('enable-glass-shaders')) {
            this._masterSettingsIds.push(
                masterSettings.connect('changed::enable-glass-shaders', () => this._rebuildGlass())
            );
        }
    }

    _rebuildGlass() {
        if (this._glassHandle) {
            try {
                this._glassHandle.destroy();
            } catch (_e) {
                reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter._rebuildGlass', _e);
            }
            this._glassHandle = null;
        }

        const masterSettings = this._extension?.getMasterSettings?.();
        const glassSettings = this._extension?.getGlassSettings?.();
        const shadersEnabled = masterSettings?.get_boolean?.('enable-glass-shaders') ?? true;
        const ncGlassEnabled = glassSettings?.settings_schema?.has_key?.('enable-notification-glass')
            ? glassSettings.get_boolean('enable-notification-glass')
            : true;
        if (!shadersEnabled || !ncGlassEnabled || !this._column)
            return;

        const blurRadius = glassSettings?.get_int('notification-blur-radius') ?? 0;
        const tintColor = glassSettings?.get_string('notification-tint-color') || '#ffffff';
        const tintStrength = glassSettings?.get_double('notification-tint-strength') ?? 0.06;
        const brightness = glassSettings?.get_double('notification-brightness') ?? 1.0;
        const contrast = glassSettings?.get_double('notification-contrast') ?? 1.0;
        const saturation = glassSettings?.get_double('notification-saturation') ?? 1.0;
        const cornerRadius = glassSettings?.get_double('notification-corner-radius') || 24.0;

        try {
            this._glassHandle = attachMultiRegionGlass(
                this._column,
                () => this._getVisibleGlassTargets(),
                {
                    owner: 'notificationCenter',
                    outline: 'notification',
                    extensionPath: this._extension?.path,
                    settings: glassSettings,
                    cornerRadius,
                    blurRadius,
                    tintColor,
                    tintStrength,
                    brightness,
                    contrast,
                    saturation,
                    getCornerRadius: (item, uw, uh) => {
                        if (item.has_style_class_name?.('fluid-glass-nc-edit-button') ||
                            item.has_style_class_name?.('fluid-glass-nc-clear-button'))
                            return Math.min(uw, uh) * 0.5;
                        return Math.min(cornerRadius, 24.0);
                    },
                }
            );
            if (this._open)
                this._glassHandle?.show();
        } catch (e) {
            logError(e, 'fluid-glass: attachMultiRegionGlass notificationCenter');
        }
    }

    _isWithinScrollViewport(actor) {
        if (!actor || !this._columnScroll || !this._columnScroll.mapped)
            return true;
        const [, sy] = this._columnScroll.get_transformed_position();
        const [, sh] = this._columnScroll.get_size();
        if (!Number.isFinite(sy) || !(sh > 1))
            return true;
        const [, ay] = actor.get_transformed_position();
        const [, ah] = actor.get_size();
        if (!Number.isFinite(ay) || !(ah > 0))
            return true;
        return (ay + ah) > (sy + 2) && ay < (sy + sh - 2);
    }

    _getAdaptiveTargets() {
        const targets = [];
        if (this._header?.visible)
            targets.push(this._header);
        for (const item of this._getVisibleGlassTargets()) {
            if (item !== this._clearButton)
                targets.push(item);
        }
        return targets;
    }

    _getVisibleGlassTargets() {
        const targets = [];

        if (this._header?.visible && this._clearButton?.visible && this._isWithinScrollViewport(this._clearButton))
            targets.push(this._clearButton);

        if (this._notificationScroll?.visible) {
            for (const message of this._notificationMessages.keys()) {
                if (!message.visible || !message.mapped)
                    continue;
                if (message.has_style_pseudo_class('second-in-stack') ||
                    message.has_style_pseudo_class('lower-in-stack'))
                    continue;
                if (this._isWithinScrollViewport(message))
                    targets.push(message);
            }
        }

        for (const slot of this._widgetRows.values()) {
            if (!slot.visible)
                continue;
            const card = slot._lintelWidget?.visible
                ? slot._lintelWidget
                : slot._lintelPlaceholder;
            if (card && card.visible && this._isWithinScrollViewport(card))
                targets.push(card);
        }

        if (this._gallery?.visible && this._isWithinScrollViewport(this._gallery))
            targets.push(this._gallery);

        if (this._editButton?.visible && this._isWithinScrollViewport(this._editButton))
            targets.push(this._editButton);

        return targets;
    }

    _trackNotificationGroup(group) {
        if (!group?.has_style_class_name?.('message-notification-group') ||
            this._notificationGroups.has(group))
            return;

        const ids = [
            group.connect('child-added', () => {
                this._syncNotificationGroup(group);
            }),
            group.connect('child-removed', () => {
                this._syncNotificationGroup(group);
            }),
            group.connect('notification-added', () => {
                this._syncNotificationGroup(group);
            }),
            group.connect('notify::expanded', () => {
                this._syncNotificationGroup(group);
            }),
            group.connect('destroy', () => {
                this._notificationGroups.delete(group);
            }),
        ];
        this._notificationGroups.set(group, ids);
        this._syncNotificationGroup(group);
    }

    _syncNotificationGroup(group) {
        for (const item of group.get_children()) {
            const message = item.child;
            if (!message?.has_style_class_name?.('message'))
                continue;
            this._trackNotificationMessage(message, group);
            this._syncNotificationMessage(message);
        }
    }

    _trackNotificationMessage(message, group) {
        if (this._notificationMessages.has(message))
            return;

        const content = message.get_child?.();
        if (!content)
            return;
        const record = {
            content,
            group,
            opacity: content.opacity,
            ids: [],
        };
        record.ids.push(message.connect('style-changed', () => {
            this._syncNotificationMessage(message);
        }));
        record.ids.push(message.connect('destroy', () => {
            this._notificationMessages.delete(message);
        }));
        this._notificationMessages.set(message, record);
    }

    _syncNotificationMessage(message) {
        const record = this._notificationMessages.get(message);
        if (!record)
            return;

        const stacked = message.has_style_pseudo_class('second-in-stack') ||
            message.has_style_pseudo_class('lower-in-stack');
        record.content.opacity = stacked ? 0 : record.opacity;
        message.opacity = stacked ? 0 : 255;

        const collapsedFront = !record.group.expanded && !stacked;
        if (collapsedFront)
            message.add_style_class_name('fluid-glass-nc-collapsed-stack-front');
        else
            message.remove_style_class_name('fluid-glass-nc-collapsed-stack-front');
    }

    _installClockHook() {
        const dateMenu = PanelAdapter.dateMenu;
        if (!dateMenu)
            return;

        this._hookedDateMenu = dateMenu;
        this._nativeClickGesture = PanelAdapter.dateMenuClickGesture;
        if (this._nativeClickGesture) {
            try {
                dateMenu.remove_action(this._nativeClickGesture);
            } catch (_e) {
                try {
                    this._nativeClickGesture.set_enabled(false);
                } catch (_e2) {
                    reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter._installClockHook', _e2);
                }
            }
        }

        this._clockClickGesture = new Clutter.ClickGesture();
        this._clockClickGesture.set_recognize_on_press(true);
        this._clockClickGesture.connect('recognize', () => this.toggle());
        dateMenu.add_action(this._clockClickGesture);
        this._clockKeyId = dateMenu.connect('key-press-event', (_actor, event) => {
            const symbol = event.get_key_symbol();
            if (symbol !== Clutter.KEY_Return &&
                symbol !== Clutter.KEY_KP_Enter &&
                symbol !== Clutter.KEY_space)
                return Clutter.EVENT_PROPAGATE;
            this.toggle();
            return Clutter.EVENT_STOP;
        });
        this._clockMenuSetId = dateMenu.connect('menu-set', () => {
            if (this._nativeClickGesture) {
                try {
                    dateMenu.remove_action(this._nativeClickGesture);
                } catch (_e) {
                    try {
                        this._nativeClickGesture.set_enabled(false);
                    } catch (_e2) {
                        reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter._installClockHook', _e2);
                    }
                }
            }
            this._installNativeMenuRedirect();
        });
        this._installNativeMenuRedirect();

        this._calendarOverride = PanelAdapter.overrideCalendarHandlers(
            () => this.toggle(), () => this.close());
    }

    _installNativeMenuRedirect() {
        this._removeNativeMenuRedirect();
        const menu = this._hookedDateMenu?.menu;
        if (!menu)
            return;

        this._hookedNativeMenu = menu;
        this._origMenuOpen = menu.open;
        this._origMenuToggle = menu.toggle;

        menu.isOpen = false;
        try {
            menu.actor?.hide();
            menu.close({animate: false});
        } catch (_e) {
            reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter._installNativeMenuRedirect', _e);
        }

        try {
            Main.panel?.menuManager?.removeMenu(menu);
        } catch (_e) {
            reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter._installNativeMenuRedirect', _e);
        }

        menu.open = params => {
            if (this._enabled) {
                if (!this._open)
                    this.open();
                return false;
            }
            return this._origMenuOpen ? this._origMenuOpen.call(menu, params) : false;
        };

        menu.toggle = params => {
            if (this._enabled) {
                this.toggle();
                return false;
            }
            return this._origMenuToggle ? this._origMenuToggle.call(menu, params) : false;
        };
    }

    _removeNativeMenuRedirect() {
        if (this._hookedNativeMenu) {
            if (this._origMenuOpen) {
                this._hookedNativeMenu.open = this._origMenuOpen;
                this._origMenuOpen = null;
            }
            if (this._origMenuToggle) {
                this._hookedNativeMenu.toggle = this._origMenuToggle;
                this._origMenuToggle = null;
            }
            try {
                Main.panel?.menuManager?.addMenu(this._hookedNativeMenu);
            } catch (_e) {
                reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter._removeNativeMenuRedirect', _e);
            }
        }
        this._hookedNativeMenu = null;
    }

    _removeClockHook() {
        this._calendarOverride?.restore();
        this._calendarOverride = null;
        this._removeNativeMenuRedirect();

        if (this._clockKeyId && this._hookedDateMenu) {
            try {
                this._hookedDateMenu.disconnect(this._clockKeyId);
            } catch (_e) {
                reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter._removeClockHook', _e);
            }
        }
        this._clockKeyId = 0;

        if (this._clockMenuSetId && this._hookedDateMenu) {
            try {
                this._hookedDateMenu.disconnect(this._clockMenuSetId);
            } catch (_e) {
                reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter._removeClockHook', _e);
            }
        }
        this._clockMenuSetId = 0;

        if (this._clockClickGesture && this._hookedDateMenu) {
            try {
                this._hookedDateMenu.remove_action(this._clockClickGesture);
            } catch (_e) {
                reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter._removeClockHook', _e);
            }
        }
        this._clockClickGesture = null;

        if (this._nativeClickGesture && this._hookedDateMenu) {
            try {
                this._hookedDateMenu.add_action(this._nativeClickGesture);
            } catch (_e) {
                reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter._removeClockHook', _e);
            }
            try {
                this._nativeClickGesture.set_enabled(true);
            } catch (_e) {
                reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter._removeClockHook', _e);
            }
        }
        this._nativeClickGesture = null;
        this._hookedDateMenu = null;
    }

    _position() {
        if (!this._root || !this._column || !this._columnScroll)
            return;
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;

        this._root.set_position(0, 0);
        this._root.set_size(global.stage.width, global.stage.height);
        this._columnScroll.set_position(
            monitor.x + monitor.width - SCREEN_INSET - COLUMN_WIDTH,
            monitor.y + TOP_INSET);
        this._columnScroll.set_size(
            COLUMN_WIDTH, monitor.height - TOP_INSET - BOTTOM_INSET);

        const [, widgetHeight] = this._widgetsBox?.get_preferred_height(
            COLUMN_WIDTH) ?? [0, 0];
        const [, galleryHeight] = this._gallery?.visible
            ? this._gallery.get_preferred_height(COLUMN_WIDTH)
            : [0, 0];
        const fixedHeight = widgetHeight + galleryHeight + 82;
        const available = monitor.height - TOP_INSET - BOTTOM_INSET - fixedHeight;
        const messageHeight = Math.max(
            MIN_NOTIFICATION_HEIGHT,
            Math.min(430, available));
        if (this._notificationScroll)
            this._notificationScroll.style = `max-height: ${messageHeight}px;`;
    }

    _isAdaptiveTextEnabled() {
        const gs = this._extension?.getGlassSettings?.();
        if (!gs)
            return true;
        try {
            if (gs.settings_schema.has_key('notification-enable-adaptive-text-color'))
                return gs.get_boolean('notification-enable-adaptive-text-color');
        } catch (_e) {
            reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter._isAdaptiveTextEnabled', _e);
        }
        return true;
    }

    _getAdaptiveTextPreference() {
        const gs = this._extension?.getGlassSettings?.();
        if (!gs)
            return 'auto';
        try {
            if (gs.settings_schema.has_key('notification-adaptive-text-preference'))
                return gs.get_string('notification-adaptive-text-preference');
        } catch (_e) {
            reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter._getAdaptiveTextPreference', _e);
        }
        return 'auto';
    }

    _syncAppearance() {
        if (!this._column)
            return;
        if (this._adaptive?.isEnabled() && this._open)
            return;
        this._column.remove_style_class_name('fluid-glass-nc-light');
        this._column.add_style_class_name('fluid-glass-nc-dark');
    }

    _syncNotifications() {
        if (!this._messageView)
            return;
        for (const message of this._messageView.messages) {
            this._trackNotificationGroup(message);
            this._syncNotificationGroup(message);
        }
        const hasMessages = !this._messageView.empty;
        this._header.visible = hasMessages;
        this._notificationScroll.visible = hasMessages;
        this._clearButton.reactive = this._messageView.canClear;
        this._clearButton.can_focus = this._messageView.canClear;
        this._clearButton.opacity = this._messageView.canClear ? 255 : 110;
        this._position();
    }

    _widgetOrder() {
        let order = ['calendar', 'weather', 'battery'];
        try {
            order = this._settings?.get_strv('notification-center-widgets') ?? order;
        } catch (_e) {
            reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter._widgetOrder', _e);
        }
        const seen = new Set();
        return order.filter(id => {
            if (!WIDGET_IDS.has(id) || seen.has(id))
                return false;
            seen.add(id);
            return true;
        });
    }

    _widgetSizes() {
        const fallback = {
            calendar: 'large',
            upnext: 'medium',
            weather: 'medium',
            screentime: 'small',
            system: 'medium',
            battery: 'small',
            media: 'medium',
            clock: 'small',
        };
        try {
            const stored = this._settings
                ?.get_value('notification-center-widget-sizes')
                ?.deep_unpack() ?? {};
            const sizes = {...fallback};
            for (const {id} of WIDGETS) {
                if (WIDGET_SIZES.includes(stored[id]))
                    sizes[id] = stored[id];
            }
            return sizes;
        } catch (_e) {
            return fallback;
        }
    }

    _setWidgetOrder(order) {
        try {
            this._settings?.set_strv('notification-center-widgets', order);
        } catch (e) {
            logError(e, 'fluid-glass: saving Notification Center widgets');
        }
    }

    _setWidgetSize(id, size) {
        try {
            const sizes = this._widgetSizes();
            sizes[id] = size;
            this._settings?.set_value(
                'notification-center-widget-sizes',
                new GLib.Variant('a{ss}', sizes));
        } catch (e) {
            logError(e, 'fluid-glass: saving Notification Center widget size');
        }
    }

    _newWidget(id, size) {
        const close = () => this.close();
        switch (id) {
        case 'calendar':
            return new CalendarWidget(size, close);
        case 'upnext':
            return new UpNextWidget(size, close);
        case 'screentime':
            return new ScreenTimeWidget(size, close);
        case 'system':
            return new SystemWidget(size, close);
        case 'weather':
            return new WeatherWidget(size, close, {
                settings: this._settings,
                openPreferences: () => this._extension?.openPreferences(),
            });
        case 'battery':
            return new BatteryWidget(size, close);
        case 'media':
            return new MediaWidget(size);
        case 'clock':
            return new ClockWidget(size, close);
        default:
            return null;
        }
    }

    _newEditButton(iconName, accessibleName, callback,
        styleClass = 'fluid-glass-nc-widget-edit-control') {
        const button = new St.Button({
            icon_name: iconName,
            style_class: styleClass,
            accessible_name: accessibleName,
            can_focus: true,
        });
        button.connect('clicked', callback);
        return button;
    }

    _newWidgetSlot(id, order, size) {
        const widget = this._newWidget(id, size);
        if (!widget)
            return null;

        const title = WIDGETS.find(candidate => candidate.id === id)?.title ?? id;
        const slot = new St.Widget({
            style_class: `fluid-glass-nc-widget-slot fluid-glass-nc-slot-${size}`,
            layout_manager: new Clutter.BinLayout(),
            x_expand: size !== 'small',
        });

        const placeholder = new St.Bin({
            style_class: `fluid-glass-nc-widget-card fluid-glass-nc-widget-${size} ` +
                'fluid-glass-nc-widget-placeholder',
            child: new St.Label({
                text: title,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            }),
            x_expand: true,
            visible: false,
        });
        slot.add_child(placeholder);
        slot.add_child(widget);

        const controls = new St.BoxLayout({
            style_class: 'fluid-glass-nc-widget-edit-bar',
            x_expand: true,
            y_expand: true,
            y_align: Clutter.ActorAlign.START,
            visible: false,
        });
        controls.add_child(this._newEditButton(
            'list-remove-symbolic', _('Remove %s').format(title), () => {
                this._setWidgetOrder(order.filter(widgetId => widgetId !== id));
            }, 'fluid-glass-nc-widget-remove'));
        controls.add_child(new St.Widget({x_expand: true}));
        const pill = new St.BoxLayout({style_class: 'fluid-glass-nc-widget-edit-pill'});
        pill.add_child(this._newEditButton(
            'go-up-symbolic', _('Move %s up').format(title),
            () => this._moveWidget(id, -1)));
        pill.add_child(this._newEditButton(
            'go-down-symbolic', _('Move %s down').format(title),
            () => this._moveWidget(id, 1)));
        const sizeButton = new St.Button({
            label: WIDGET_SIZE_LABELS[size],
            style_class: 'fluid-glass-nc-widget-size-control',
            accessible_name: _('Change %s widget size').format(title),
            can_focus: true,
        });
        sizeButton.connect('clicked', () => this._cycleWidgetSize(id));
        pill.add_child(sizeButton);
        controls.add_child(pill);
        slot.add_child(controls);

        slot._lintelWidget = widget;
        slot._lintelControls = controls;
        slot._lintelPlaceholder = placeholder;
        widget.connectObject('notify::visible', () => this._syncSlot(slot), slot);
        return slot;
    }

    _syncSlot(slot) {
        const widget = slot._lintelWidget;
        slot._lintelControls.visible = this._editing;
        slot._lintelPlaceholder.visible = this._editing && !widget.visible;
        widget.reactive = !this._editing;
        slot.visible = this._editing || widget.visible;

        const pair = slot.get_parent();
        if (pair?._lintelPair)
            pair.visible = pair.get_children().some(child => child.visible);
    }

    _rebuildWidgets() {
        if (!this._widgetsBox || !this._gallery)
            return;
        this._widgetsBox.destroy_all_children();
        this._gallery.destroy_all_children();
        this._widgetRows.clear();

        const order = this._widgetOrder();
        const sizes = this._widgetSizes();
        let pair = null;
        for (const id of order) {
            const size = sizes[id] ?? 'medium';
            const slot = this._newWidgetSlot(id, order, size);
            if (!slot)
                continue;
            this._widgetRows.set(id, slot);
            if (size !== 'small') {
                pair = null;
                this._widgetsBox.add_child(slot);
            } else if (pair) {
                pair.add_child(slot);
                pair = null;
            } else {
                pair = new St.BoxLayout({
                    style_class: 'fluid-glass-nc-widget-pair',
                    x_expand: true,
                });
                pair._lintelPair = true;
                pair.add_child(slot);
                this._widgetsBox.add_child(pair);
            }
        }
        for (const slot of this._widgetRows.values())
            this._syncSlot(slot);

        const disabled = WIDGETS.filter(widget => !order.includes(widget.id));
        if (disabled.length) {
            this._gallery.add_child(new St.Label({
                text: _('Add Widgets'),
                style_class: 'fluid-glass-nc-gallery-title',
                x_align: Clutter.ActorAlign.START,
            }));
        }
        for (const widget of disabled) {
            const content = new St.BoxLayout({
                style_class: 'fluid-glass-nc-gallery-item-box',
                x_expand: true,
            });
            content.add_child(new St.Icon({
                icon_name: 'list-add-symbolic',
                style_class: 'fluid-glass-nc-gallery-add',
                y_align: Clutter.ActorAlign.CENTER,
            }));
            content.add_child(new St.Label({
                text: widget.title,
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            }));
            const button = new St.Button({
                child: content,
                style_class: 'fluid-glass-nc-gallery-item',
                accessible_name: _('Add %s').format(widget.title),
                can_focus: true,
                x_expand: true,
            });
            button.connect('clicked', () => this._setWidgetOrder([...order, widget.id]));
            this._gallery.add_child(button);
        }
        this._gallery.visible = this._editing && disabled.length > 0;
        this._position();
        if (this._open && this._adaptive?.isEnabled()) {
            this._adaptive.applyPending(this._getAdaptiveTargets());
            this._adaptive.invalidate();
        }
    }

    _moveWidget(id, delta) {
        const order = this._widgetOrder();
        const from = order.indexOf(id);
        const to = Math.max(0, Math.min(order.length - 1, from + delta));
        if (from < 0 || from === to)
            return;
        [order[from], order[to]] = [order[to], order[from]];
        this._setWidgetOrder(order);
    }

    _cycleWidgetSize(id) {
        const current = this._widgetSizes()[id] ?? 'medium';
        const index = WIDGET_SIZES.indexOf(current);
        const next = WIDGET_SIZES[(index + 1) % WIDGET_SIZES.length];
        this._setWidgetSize(id, next);
    }

    _setEditing(editing) {
        this._editing = editing;
        this._editButton.label = editing ? _('Done') : _('Edit Widgets');
        this._editButton.accessible_name = this._editButton.label;
        if (editing)
            this._editButton.add_style_class_name('fluid-glass-nc-edit-done');
        else
            this._editButton.remove_style_class_name('fluid-glass-nc-edit-done');
        for (const slot of this._widgetRows.values())
            this._syncSlot(slot);
        this._gallery.visible = editing && this._gallery.get_n_children() > 0;
        this._position();
        if (this._open && this._adaptive?.isEnabled()) {
            this._adaptive.applyPending(this._getAdaptiveTargets());
            this._adaptive.invalidate();
        }
    }

    _refreshWidgets() {
        for (const row of this._widgetRows.values())
            row._lintelWidget.refresh?.();
    }

    _onCapturedEvent(event) {
        const type = event.type();
        if (type === Clutter.EventType.KEY_PRESS) {
            if (event.get_key_symbol() !== Clutter.KEY_Escape)
                return Clutter.EVENT_PROPAGATE;
            if (this._messageView?.expandedGroup) {
                this._messageView.collapse();
                return Clutter.EVENT_STOP;
            }
            this.close();
            return Clutter.EVENT_STOP;
        }

        if (type !== Clutter.EventType.BUTTON_PRESS &&
            type !== Clutter.EventType.TOUCH_BEGIN)
            return Clutter.EVENT_PROPAGATE;

        const target = global.stage.get_event_actor(event);
        if (this._columnScroll?.contains(target)) {
            const group = this._messageView?.expandedGroup;
            if (group && !group.contains(target))
                this._messageView.collapse();
            return Clutter.EVENT_PROPAGATE;
        }

        this.close();
        return Clutter.EVENT_STOP;
    }

    toggle() {
        if (this._open)
            this.close();
        else
            this.open();
    }

    open() {
        if (!this._enabled || this._open || !this._root ||
            Main.sessionMode.isGreeter)
            return;

        PanelAdapter.closeActiveMenu();
        PanelAdapter.closeNativeDateMenu();
        this._open = true;
        this._closing = false;
        this._setEditing(false);
        this._refreshWidgets();
        this._position();

        this._bannerBlockedCaptured = false;
        try {
            const prior = PanelAdapter.messageTrayBannerBlocked;
            if (prior !== null) {
                this._bannerBlocked = prior;
                this._bannerBlockedCaptured = true;
            }
            Main.messageTray.bannerBlocked = true;
        } catch (_e) {
            reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter.open', _e);
        }

        this._root.remove_all_transitions();
        this._column.remove_all_transitions();
        this._root.reactive = true;
        this._root.show();
        this._glassHandle?.show();
        this._column.opacity = 0;
        this._hookedDateMenu?.add_style_pseudo_class('active');
        try {
            this._grab = Main.pushModal(this._root, {
                actionMode: Shell.ActionMode.POPUP,
            });
        } catch (e) {
            logError(e, 'fluid-glass: acquire Notification Center input grab');
            this.close(false);
            return;
        }
        if (!this._grab) {
            this.close(false);
            return;
        }
        this._animate(1, () => {
            if (this._open) {
                this._adaptive?.update();
                this._column.navigate_focus(
                    null, St.DirectionType.TAB_FORWARD, false);
            }
        });
        this._adaptive?.start(true);
    }

    close(animate = true) {
        if (!this._open && !this._closing)
            return;

        this._open = false;
        this._closing = animate;
        this._adaptive?.stop(false);
        this._hookedDateMenu?.remove_style_pseudo_class('active');

        if (this._grab) {
            try {
                Main.popModal(this._grab);
            } catch (_e) {
                reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter.close', _e);
            }
            this._grab = null;
        }

        if (this._bannerBlockedCaptured) {
            try {
                Main.messageTray.bannerBlocked = this._bannerBlocked;
            } catch (_e) {
                reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter.close', _e);
            }
        }
        this._bannerBlockedCaptured = false;

        const finish = () => {
            if (this._open || !this._root)
                return;
            this._closing = false;
            this._glassHandle?.hide();
            this._root.hide();
            this._root.reactive = true;
            this._column.opacity = 255;
            this._column.set_scale(1.0, 1.0);
        };

        if (!animate || !this._root?.visible) {
            this._stopSpring();
            finish();
            return;
        }

        this._root.reactive = false;
        this._animate(0, finish);
    }

    // Same spring as the Control Center: grows out of the clock it opens from
    // and settles, then shrinks back into it when closing.
    _animate(target, onDone) {
        this._stopSpring();
        const column = this._column;
        if (!column)
            return;
        column.set_pivot_point(1.0, 0.0);
        if (!motionAllowed()) {
            column.set_scale(1.0, 1.0);
            column.opacity = target === 1 ? 255 : 0;
            onDone?.();
            return;
        }
        if (!this._spring)
            this._spring = new Spring(120, 22, 1.0);
        this._spring.target = target;
        let last = GLib.get_monotonic_time();
        this._springTickId = addFrameTicker(() => {
            if (!this._enabled || this._column !== column) {
                this._springTickId = 0;
                return GLib.SOURCE_REMOVE;
            }
            const now = GLib.get_monotonic_time();
            const frame = stepMenuSpring(this._spring, (now - last) / 1000);
            last = now;
            column.set_scale(frame.scale, frame.scale);
            column.opacity = frame.opacity;
            if (!frame.stopped)
                return GLib.SOURCE_CONTINUE;
            this._springTickId = 0;
            if (!frame.closing) {
                column.set_scale(1.0, 1.0);
                column.opacity = 255;
            }
            onDone?.();
            return GLib.SOURCE_REMOVE;
        }, 16);
    }

    _stopSpring() {
        if (this._springTickId) {
            removeFrameTicker(this._springTickId);
            this._springTickId = 0;
        }
    }

    destroy() {
        if (!this._enabled)
            return;
        this._enabled = false;
        this.close(false);
        this._stopSpring();
        if (this._adaptive) {
            this._adaptive.destroy();
            this._adaptive = null;
        }
        const gs = this._extension?.getGlassSettings?.();
        for (const id of this._glassSettingsIds)
            gs?.disconnect(id);
        this._glassSettingsIds = [];
        const ms = this._extension?.getMasterSettings?.();
        for (const id of this._masterSettingsIds)
            ms?.disconnect(id);
        this._masterSettingsIds = [];
        this._glassHandle?.destroy();
        this._glassHandle = null;
        this._removeClockHook();

        for (const id of this._settingsIds)
            this._settings?.disconnect(id);
        this._settingsIds = [];
        if (this._monitorsId)
            Main.layoutManager.disconnect(this._monitorsId);
        this._monitorsId = 0;
        if (this._overviewId)
            Main.overview.disconnect(this._overviewId);
        this._overviewId = 0;
        if (this._sessionId)
            Main.sessionMode.disconnect(this._sessionId);
        this._sessionId = 0;

        for (const id of this._messageIds)
            this._messageView?.disconnect(id);
        this._messageIds = [];
        for (const [group, ids] of this._notificationGroups) {
            for (const id of ids) {
                try {
                    group.disconnect(id);
                } catch (_e) {
                    reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter.destroy', _e);
                }
            }
        }
        this._notificationGroups.clear();
        for (const [message, record] of this._notificationMessages) {
            for (const id of record.ids) {
                try {
                    message.disconnect(id);
                } catch (_e) {
                    reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter.destroy', _e);
                }
            }
        }
        this._notificationMessages.clear();
        if (this._rootEventId && this._root)
            this._root.disconnect(this._rootEventId);
        this._rootEventId = 0;

        if (this._root) {
            if (this._chromeAdded) {
                try {
                    Main.layoutManager.removeChrome(this._root);
                } catch (_e) {
                    reportError('topbar/widgets/notificationCenter.js FluidGlassNotificationCenter.destroy', _e);
                }
            }
            this._chromeAdded = false;
            this._root.destroy();
        }

        this._widgetRows.clear();
        this._root = null;
        this._columnScroll = null;
        this._column = null;
        this._header = null;
        this._clearButton = null;
        this._notificationScroll = null;
        this._messageView = null;
        this._widgetsBox = null;
        this._gallery = null;
        this._editButton = null;
        this._settings = null;
        this._extension = null;
    }
}
