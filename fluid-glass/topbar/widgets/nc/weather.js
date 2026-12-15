// Notification Center: Weather widget.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {_} from '../../i18n.js';
import {WeatherService} from '../../services/weather.js';

import {WEATHER_PLACEHOLDERS, _activateApp, _label, _vbox, _spacer, WidgetCard} from './common.js';

export const WeatherWidget = GObject.registerClass({
    GTypeName: 'FluidGlass_WeatherWidget',
}, class WeatherWidget extends WidgetCard {
    _init(size, onActivated, {settings = null, openPreferences = null} = {}) {
        super._init('weather', size, onActivated);
        this._sky = '';
        this._openPreferences = openPreferences;
        this._service = new WeatherService(settings);
        this._serviceId = this._service.connect('changed', () => this._sync());
        this._sync();
    }

    refresh() {
        this._service?.refresh();
    }

    _launch() {
        if (this._service?.valid && _activateApp('org.gnome.Weather.desktop'))
            return;
        this._openPreferences?.();
    }

    _setSky(sky) {
        if (this._sky === sky)
            return;
        if (this._sky)
            this.remove_style_class_name(`fluid-glass-nc-weather-${this._sky}`);
        this._sky = sky;
        if (sky)
            this.add_style_class_name(`fluid-glass-nc-weather-${sky}`);
    }

    _icon(name, sunny, styleClass, xAlign = Clutter.ActorAlign.START) {
        const icon = new St.Icon({
            icon_name: name,
            style_class: styleClass,
            x_align: xAlign,
        });
        if (sunny)
            icon.add_style_class_name('fluid-glass-nc-weather-sunny');
        return icon;
    }

    _sync() {
        const service = this._service;
        if (!service)
            return;

        if (!service.valid) {
            this._setSky('');
            this.setContent(this._placeholder(service));
            return;
        }

        this._setSky(service.sky);
        const sunny = service.sky === 'clear';
        const box = _vbox(null, {x_expand: true, y_expand: true});
        const top = new St.BoxLayout({x_expand: true});
        const left = _vbox(null, {x_expand: true});
        left.add_child(_label(service.locationName || _('Weather'),
            'fluid-glass-nc-weather-location'));
        left.add_child(_label(service.temperature,
            'fluid-glass-nc-weather-temperature'));
        top.add_child(left);
        box.add_child(top);

        if (this._size === 'small') {
            box.add_child(_spacer());
            box.add_child(this._icon(service.iconName, sunny,
                'fluid-glass-nc-weather-icon'));
            box.add_child(_label(service.conditions,
                'fluid-glass-nc-weather-conditions'));
        } else {
            const right = _vbox(null, {y_expand: true});
            right.add_child(this._icon(service.iconName, sunny,
                'fluid-glass-nc-weather-icon', Clutter.ActorAlign.END));
            right.add_child(_spacer());
            right.add_child(_label(service.conditions,
                'fluid-glass-nc-weather-conditions', {
                    x_align: Clutter.ActorAlign.END,
                }));
            top.add_child(right);
            box.add_child(_spacer());
            box.add_child(this._forecastRow(service.forecasts));
        }
        this.setContent(box);
    }

    _placeholder(service) {
        const box = _vbox('fluid-glass-nc-weather-placeholder', {
            x_expand: true,
            y_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const [iconName, text] = WEATHER_PLACEHOLDERS[service.status] ??
            WEATHER_PLACEHOLDERS.error;
        box.add_child(new St.Icon({
            icon_name: iconName,
            fallback_icon_name: 'weather-few-clouds-symbolic',
            style_class: 'fluid-glass-nc-weather-placeholder-icon',
            x_align: Clutter.ActorAlign.START,
        }));
        box.add_child(_label(service.locationName || _('Weather'),
            'fluid-glass-nc-widget-title'));
        const subtitle = _label(text, 'fluid-glass-nc-widget-subtitle');
        subtitle.clutter_text.line_wrap = true;
        subtitle.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        box.add_child(subtitle);
        return box;
    }

    _forecastRow(forecasts) {
        const row = new St.BoxLayout({
            style_class: 'fluid-glass-nc-weather-forecasts',
            x_expand: true,
        });
        for (const forecast of forecasts) {
            const item = _vbox('fluid-glass-nc-forecast', {x_expand: true});
            item.add_child(_label(forecast.time, 'fluid-glass-nc-forecast-time', {
                x_align: Clutter.ActorAlign.CENTER,
            }));
            item.add_child(this._icon(forecast.iconName, forecast.sunny,
                'fluid-glass-nc-forecast-icon', Clutter.ActorAlign.CENTER));
            item.add_child(_label(forecast.temperature,
                'fluid-glass-nc-forecast-temperature', {
                    x_align: Clutter.ActorAlign.CENTER,
                }));
            row.add_child(item);
        }
        return row;
    }

    _onDispose() {
        if (this._serviceId && this._service)
            this._service.disconnect(this._serviceId);
        this._serviceId = 0;
        this._service?.destroy();
        this._service = null;
    }
});

