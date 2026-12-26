// Shared by the Notification Center widgets: the card every widget sits on, a ring gauge, drawing and label helpers.
import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {_} from '../../i18n.js';
import { log } from '../../../core/log.js';


export const LOW_BATTERY_PERCENT = 20;
export const MINUTE_MS = 60 * 1000;

export const UP_NEXT_ROWS = Object.freeze({small: 2, medium: 3, large: 12});

export const WEATHER_PLACEHOLDERS = Object.freeze({
    'loading': ['content-loading-symbolic', _('Updating…')],
    'locating': ['find-location-symbolic', _('Finding your location…')],
    'no-location': ['find-location-symbolic', _('Choose a city in Fluid Glass settings')],
    'location-disabled': ['location-services-disabled-symbolic',
        _('Location Services are off. Choose a city in settings')],
    'location-error': ['location-services-disabled-symbolic',
        _('Location unavailable. Choose a city in settings')],
    'error': ['weather-severe-alert-symbolic', _('Weather is unavailable right now')],
});

export function _activateApp(id) {
    const app = Shell.AppSystem.get_default().lookup_app(id);
    if (!app)
        return false;
    app.activate();
    return true;
}

export function _activateCalendar() {
    if (_activateApp('org.gnome.Calendar.desktop'))
        return;
    const app = Gio.AppInfo.get_default_for_type('text/calendar', false);
    app?.launch([], global.create_app_launch_context(0, -1));
}

export function _firstCharacter(text) {
    return Array.from(text || '')[0] ?? '';
}

export function _capitalize(text) {
    const characters = Array.from(text || '');
    if (!characters.length)
        return '';
    return `${characters[0].toLocaleUpperCase()}${characters.slice(1).join('')}`;
}

export function _label(text, styleClass, params = {}) {
    return new St.Label({
        text: text ?? '',
        style_class: styleClass,
        x_align: Clutter.ActorAlign.START,
        ...params,
    });
}

export function _vbox(styleClass, params = {}) {
    return new St.BoxLayout({
        style_class: styleClass,
        orientation: Clutter.Orientation.VERTICAL,
        ...params,
    });
}

export function _spacer() {
    return new St.Widget({x_expand: true, y_expand: true});
}

export function _themeColor(node, name) {
    const [found, color] = node.lookup_color(name, true);
    return found ? color : node.get_foreground_color();
}

export function _setSource(cr, color, alpha = 1) {
    cr.setSourceRGBA(color.red / 255, color.green / 255, color.blue / 255,
        (color.alpha / 255) * alpha);
}

export function _roundedRect(cr, x, y, width, height, radius) {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    cr.newSubPath();
    cr.arc(x + width - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + width - r, y + height - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + height - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 3 * Math.PI / 2);
    cr.closePath();
}

export function _wrap(label) {
    label.clutter_text.line_wrap = true;
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return label;
}

export function _tickWhileMapped(actor, callback) {
    let timerId = 0;
    const sync = () => {
        if (actor.mapped && !timerId) {
            timerId = GLib.timeout_add(GLib.PRIORITY_LOW, MINUTE_MS, () => {
                callback();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!actor.mapped && timerId) {
            GLib.Source.remove(timerId);
            timerId = 0;
        }
    };
    actor.connect('notify::mapped', sync);
    actor.connect('destroy', () => {
        if (timerId)
            GLib.Source.remove(timerId);
        timerId = 0;
    });
    sync();
}

export const CLEAR_THEME_STYLE = 'background: transparent !important; background-color: transparent !important; background-gradient-direction: none !important; border: none !important; box-shadow: none !important;';

export const WidgetCard = GObject.registerClass({
    GTypeName: 'FluidGlass_WidgetCard',
}, class WidgetCard extends St.Button {
    _init(kind, size, onActivated) {
        super._init({
            style_class: `fluid-glass-nc-widget-card fluid-glass-nc-widget-${size} ` +
                `fluid-glass-nc-${kind}-widget`,
            style: CLEAR_THEME_STYLE,
            can_focus: true,
            x_expand: true,
            clip_to_allocation: true,
        });
        this._size = size;
        this._onActivated = onActivated;
        this._disposed = false;
        this.connect('destroy', () => this._dispose());
    }

    setContent(child) {
        this.child?.destroy();
        this.child = child;
    }

    refresh() {
    }

    vfunc_clicked() {
        this._onActivated?.();
        this._launch();
    }

    _launch() {
    }

    _dispose() {
        if (this._disposed)
            return;
        this._disposed = true;
        this._onDispose();
        this._onActivated = null;
    }

    // Follows the service this card shows, and owns it.
    _follow(service) {
        this._service = service;
        this._serviceId = service.connect('changed', () => this._sync());
    }

    _onDispose() {
        this._service?.disconnect(this._serviceId);
        this._service?.destroy();
        this._service = null;
    }
});

export const RingGauge = GObject.registerClass({
    GTypeName: 'FluidGlass_RingGauge',
}, class RingGauge extends St.Widget {
    _init(styleClass, center = null) {
        super._init({
            style_class: `fluid-glass-nc-ring ${styleClass}`,
            layout_manager: new Clutter.BinLayout(),
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._level = 0;
        this._alert = false;

        this._area = new St.DrawingArea({x_expand: true, y_expand: true});
        this._area.connect('repaint', area => this._repaint(area));
        this.add_child(this._area);
        if (center) {
            center.x_align = Clutter.ActorAlign.CENTER;
            center.y_align = Clutter.ActorAlign.CENTER;
            this.add_child(center);
        }
    }

    setLevel(fraction, alert = false) {
        const level = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
        if (level === this._level && alert === this._alert)
            return;
        this._level = level;
        this._alert = alert;
        this._area.queue_repaint();
    }

    _repaint(area) {
        const cr = area.get_context();
        try {
            const [width, height] = area.get_surface_size();
            const size = Math.min(width, height);
            if (!size)
                return;
            const node = this.get_theme_node();
            const lineWidth = Math.max(2, size * 0.085);
            const radius = (size - lineWidth) / 2;
            const start = -Math.PI / 2;

            cr.setLineWidth(lineWidth);
            cr.setLineCap(Cairo.LineCap.ROUND);
            _setSource(cr, _themeColor(node, '-fluid-glass-ring-track'));
            cr.arc(width / 2, height / 2, radius, 0, 2 * Math.PI);
            cr.stroke();

            if (this._level > 0) {
                _setSource(cr, _themeColor(node, this._alert
                    ? '-fluid-glass-ring-low'
                    : '-fluid-glass-ring-fill'));
                cr.arc(width / 2, height / 2, radius,
                    start, start + 2 * Math.PI * this._level);
                cr.stroke();
            }
        } catch (e) {
            log.error('painting ring gauge:', e);
        } finally {
            cr.$dispose();
        }
    }
});

