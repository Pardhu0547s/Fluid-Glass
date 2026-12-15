// Notification Center: Battery widget.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {_} from '../../i18n.js';
import {BatteryService} from '../../services/battery.js';

import {LOW_BATTERY_PERCENT, _label, _vbox, _spacer, WidgetCard, RingGauge} from './common.js';

export const BatteryWidget = GObject.registerClass({
    GTypeName: 'FluidGlass_BatteryWidget',
}, class BatteryWidget extends WidgetCard {
    _init(size, onActivated) {
        super._init('battery', size, onActivated);
        this._ring = new RingGauge('fluid-glass-nc-battery-ring', new St.Icon({
            icon_name: 'computer-laptop-symbolic',
            fallback_icon_name: 'computer-symbolic',
            style_class: 'fluid-glass-nc-battery-device',
        }));
        this._percentage = _label('', 'fluid-glass-nc-battery-percentage');
        this._status = _label('', 'fluid-glass-nc-widget-subtitle');

        if (size === 'small') {
            const box = _vbox(null, {x_expand: true, y_expand: true});
            this._ring.x_align = Clutter.ActorAlign.START;
            box.add_child(this._ring);
            box.add_child(_spacer());
            box.add_child(this._percentage);
            box.add_child(this._status);
            this.setContent(box);
        } else {
            const box = new St.BoxLayout({
                style_class: 'fluid-glass-nc-battery-row',
                x_expand: true,
                y_expand: true,
            });
            box.add_child(this._ring);
            const labels = _vbox(null, {
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            labels.add_child(_label(_('Battery'), 'fluid-glass-nc-widget-title'));
            labels.add_child(this._percentage);
            labels.add_child(this._status);
            box.add_child(labels);
            this.setContent(box);
        }

        this._service = new BatteryService();
        this._serviceId = this._service.connect('changed', () => this._sync());
        this._sync();
    }

    refresh() {
        this._sync();
    }

    _launch() {
        Gio.AppInfo.launch_default_for_uri(
            'gnome-control-center://power',
            global.create_app_launch_context(0, -1));
    }

    _sync() {
        const service = this._service;
        if (!service)
            return;
        this.visible = service.available;
        if (!this.visible)
            return;
        this._ring.setLevel(service.percentage / 100,
            !service.charging && service.percentage <= LOW_BATTERY_PERCENT);
        this._percentage.text = `${service.percentage}%`;
        this._status.text = this._size === 'small'
            ? service.statusText
            : service.timeText || service.statusText;
    }

    _onDispose() {
        if (this._serviceId && this._service)
            this._service.disconnect(this._serviceId);
        this._serviceId = 0;
        this._service?.destroy();
        this._service = null;
    }
});

