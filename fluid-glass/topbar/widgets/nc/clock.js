// Notification Center: Clock widget.
import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';


import {_activateApp, _capitalize, _label, _vbox, _themeColor, _setSource, WidgetCard} from './common.js';
import { log } from '../../../core/log.js';

export const ClockWidget = GObject.registerClass({
    GTypeName: 'FluidGlass_ClockWidget',
}, class ClockWidget extends WidgetCard {
    _init(size, onActivated) {
        super._init('clock', size, onActivated);
        this._timerId = 0;
        this._face = new St.DrawingArea({
            style_class: 'fluid-glass-nc-clock-face',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._face.connect('repaint', area => this._repaintFace(area));
        this._time = _label('', 'fluid-glass-nc-clock-time');
        this._date = _label('', 'fluid-glass-nc-widget-subtitle');

        if (size === 'small') {
            const box = _vbox(null, {x_expand: true, y_expand: true});
            this._face.y_expand = true;
            box.add_child(this._face);
            this.setContent(box);
        } else if (size === 'medium') {
            const box = new St.BoxLayout({
                style_class: 'fluid-glass-nc-clock-row',
                x_expand: true,
                y_expand: true,
            });
            box.add_child(this._face);
            const labels = _vbox(null, {
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            labels.add_child(this._time);
            labels.add_child(this._date);
            box.add_child(labels);
            this.setContent(box);
        } else {
            const box = _vbox(null, {x_expand: true, y_expand: true});
            this._face.y_expand = true;
            this._time.x_align = Clutter.ActorAlign.CENTER;
            this._date.x_align = Clutter.ActorAlign.CENTER;
            box.add_child(this._face);
            box.add_child(this._time);
            box.add_child(this._date);
            this.setContent(box);
        }

        this.connect('notify::mapped', () => this._syncTimer());
        this.refresh();
    }

    refresh() {
        const now = GLib.DateTime.new_now_local();
        this._time.text = now.format('%H:%M') ?? '';
        this._date.text = _capitalize(now.format('%A, %-d %B') ?? '');
        this._face.queue_repaint();
    }

    _launch() {
        _activateApp('org.gnome.clocks.desktop');
    }

    _syncTimer() {
        if (this.mapped && !this._timerId) {
            this.refresh();
            this._timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
                this.refresh();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!this.mapped && this._timerId) {
            GLib.Source.remove(this._timerId);
            this._timerId = 0;
        }
    }

    _repaintFace(area) {
        const cr = area.get_context();
        try {
            const [width, height] = area.get_surface_size();
            const size = Math.min(width, height);
            if (!size)
                return;
            const node = area.get_theme_node();
            const radius = size / 2;
            cr.translate(width / 2, height / 2);

            _setSource(cr, _themeColor(node, '-fluid-glass-clock-face'));
            cr.arc(0, 0, radius, 0, 2 * Math.PI);
            cr.fill();

            cr.setLineCap(Cairo.LineCap.ROUND);
            const tick = _themeColor(node, '-fluid-glass-clock-tick');
            for (let i = 0; i < 60; i++) {
                const hour = i % 5 === 0;
                const angle = i * Math.PI / 30;
                const outer = radius * 0.88;
                const inner = radius * (hour ? 0.74 : 0.82);
                cr.setLineWidth(size * (hour ? 0.022 : 0.008));
                _setSource(cr, tick, hour ? 1 : 0.5);
                cr.moveTo(Math.sin(angle) * inner, -Math.cos(angle) * inner);
                cr.lineTo(Math.sin(angle) * outer, -Math.cos(angle) * outer);
                cr.stroke();
            }

            const now = GLib.DateTime.new_now_local();
            const seconds = Math.floor(now.get_seconds());
            const minutes = now.get_minute() + seconds / 60;
            const hours = now.get_hour() % 12 + minutes / 60;
            const hand = _themeColor(node, '-fluid-glass-clock-hand');
            const second = _themeColor(node, '-fluid-glass-clock-second');

            this._hand(cr, hand, hours * Math.PI / 6, radius * 0.48, size * 0.045);
            this._hand(cr, hand, minutes * Math.PI / 30, radius * 0.72, size * 0.03);
            this._hand(cr, second, seconds * Math.PI / 30, radius * 0.80,
                size * 0.012, radius * 0.16);

            _setSource(cr, hand);
            cr.arc(0, 0, size * 0.035, 0, 2 * Math.PI);
            cr.fill();
            _setSource(cr, second);
            cr.arc(0, 0, size * 0.018, 0, 2 * Math.PI);
            cr.fill();
        } catch (e) {
            log.error('painting clock face:', e);
        } finally {
            cr.$dispose();
        }
    }

    _hand(cr, color, angle, length, width, tail = 0) {
        _setSource(cr, color);
        cr.setLineWidth(width);
        cr.moveTo(-Math.sin(angle) * tail, Math.cos(angle) * tail);
        cr.lineTo(Math.sin(angle) * length, -Math.cos(angle) * length);
        cr.stroke();
    }

    _onDispose() {
        if (this._timerId)
            GLib.Source.remove(this._timerId);
        this._timerId = 0;
    }
});

