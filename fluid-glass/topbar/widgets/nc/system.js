// Notification Center: System monitor widget (CPU, memory, temperature, network).
import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {calculatorText, perSecond, settingsText} from '../../compat/borrowedStrings.js';
import {HISTORY_LENGTH, SystemStatsService} from '../../services/systemStats.js';
import {localeTemperatureUnit} from '../../services/weather.js';

import {_activateApp, _label, _vbox, _spacer, _themeColor, _setSource, WidgetCard, RingGauge} from './common.js';
import { log } from '../../../core/log.js';

const ALERT_FRACTION = 0.9;
const HOT_CELSIUS = 90;
const TEMPERATURE_SCALE_CELSIUS = 100;
const NETWORK_SCALE_FLOOR = 64 * 1024;
const SYSTEM_MONITORS = Object.freeze([
    'io.missioncenter.MissionCenter.desktop',
    'net.nokyan.Resources.desktop',
    'org.gnome.SystemMonitor.desktop',
]);

function _percent(fraction) {
    return `${Math.round(fraction * 100)}%`;
}

function _usage(pair) {
    return pair && pair.total > 0 ? pair.used / pair.total : null;
}

function _temperatureText(celsius) {
    const value = localeTemperatureUnit() === 'fahrenheit'
        ? celsius * 9 / 5 + 32
        : celsius;
    return `${Math.round(value)}°`;
}

function _ratesText(network) {
    if (!network)
        return '';
    const rate = bytes => perSecond(GLib.format_size(Math.round(bytes)));
    return `↓ ${rate(network.rx)}   ↑ ${rate(network.tx)}`;
}

const Sparkline = GObject.registerClass({
    GTypeName: 'FluidGlass_Sparkline',
}, class Sparkline extends St.DrawingArea {
    _init(styleClass) {
        super._init({
            style_class: `fluid-glass-nc-sparkline ${styleClass}`,
            x_expand: true,
        });
        this._series = [];
        this._max = 1;
        this.connect('repaint', () => this._repaint());
    }

    setData(series, max) {
        this._series = series;
        this._max = Math.max(max, Number.EPSILON);
        this.queue_repaint();
    }

    _repaint() {
        const cr = this.get_context();
        try {
            const [width, height] = this.get_surface_size();
            if (!width || !height)
                return;
            const node = this.get_theme_node();
            const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor || 1;
            const lineWidth = 1.5 * scale;

            _setSource(cr, _themeColor(node, '-fluid-glass-spark-baseline'));
            cr.rectangle(0, height - scale, width, scale);
            cr.fill();

            const step = width / (HISTORY_LENGTH - 1);
            const y = value => height - lineWidth / 2 -
                Math.min(1, Math.max(0, value / this._max)) * (height - lineWidth);
            cr.setLineWidth(lineWidth);
            cr.setLineJoin(Cairo.LineJoin.ROUND);

            this._series.forEach((values, index) => {
                if (values.length < 2)
                    return;
                const color = _themeColor(node, index === 0
                    ? '-fluid-glass-spark-primary'
                    : '-fluid-glass-spark-secondary');
                const left = width - (values.length - 1) * step;
                cr.moveTo(left, y(values[0]));
                values.forEach((value, i) => cr.lineTo(left + i * step, y(value)));
                _setSource(cr, color);
                if (index > 0) {
                    cr.stroke();
                    return;
                }
                cr.strokePreserve();
                cr.lineTo(width, height);
                cr.lineTo(left, height);
                cr.closePath();
                _setSource(cr, color, 0.22);
                cr.fill();
            });
        } catch (e) {
            log.error('painting sparkline:', e);
        } finally {
            cr.$dispose();
        }
    }
});

export const SystemWidget = GObject.registerClass({
    GTypeName: 'FluidGlass_SystemWidget',
}, class SystemWidget extends WidgetCard {
    _init(size, onActivated) {
        super._init('system', size, onActivated);
        this._rates = null;
        this._cpuChart = null;
        this._networkChart = null;
        this._cpu = this._gauge('cpu', settingsText('Processor'));
        this._memory = this._gauge('memory', settingsText('Memory'), true);
        this._storage = this._gauge('storage', settingsText('Storage'), true);
        this._temperature = this._gauge('temperature', calculatorText('Temperature'));

        if (size === 'small')
            this.setContent(this._smallLayout());
        else if (size === 'medium')
            this.setContent(this._mediumLayout());
        else
            this.setContent(this._largeLayout());

        this._service = new SystemStatsService();
        this._serviceId = this._service.connect('changed', () => this._sync());
        this.connect('notify::mapped', () => this._service?.setActive(this.mapped));
        this._service.setActive(this.mapped);
        this._sync();
    }

    refresh() {
        this._sync();
    }

    _launch() {
        for (const id of SYSTEM_MONITORS) {
            if (_activateApp(id))
                return;
        }
    }

    _gauge(kind, caption, withDetail = false) {
        const value = _label('—', 'fluid-glass-nc-ring-value');
        const ring = new RingGauge(
            `fluid-glass-nc-system-ring fluid-glass-nc-ring-${kind}`, value);
        ring.x_align = Clutter.ActorAlign.CENTER;

        const box = _vbox('fluid-glass-nc-gauge', {
            x_expand: true,
            y_align: Clutter.ActorAlign.START,
        });
        box.add_child(ring);
        box.add_child(_label(caption, 'fluid-glass-nc-gauge-caption', {
            x_align: Clutter.ActorAlign.CENTER,
        }));
        let detail = null;
        if (withDetail && this._size === 'large') {
            detail = _label('', 'fluid-glass-nc-gauge-detail', {
                x_align: Clutter.ActorAlign.CENTER,
            });
            box.add_child(detail);
        }
        return {box, ring, value, detail};
    }

    _gauges() {
        return [this._cpu, this._memory, this._storage, this._temperature];
    }

    _header(withRates) {
        const header = new St.BoxLayout({
            style_class: 'fluid-glass-nc-system-header',
            x_expand: true,
        });
        header.add_child(_label(settingsText('System'), 'fluid-glass-nc-system-title', {
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        if (withRates) {
            this._rates = _label('', 'fluid-glass-nc-system-rates', {
                y_align: Clutter.ActorAlign.CENTER,
            });
            header.add_child(this._rates);
        }
        return header;
    }

    _gaugeRow() {
        const row = new St.BoxLayout({
            style_class: 'fluid-glass-nc-system-row',
            x_expand: true,
        });
        row.layout_manager.homogeneous = true;
        for (const gauge of this._gauges())
            row.add_child(gauge.box);
        return row;
    }

    _smallLayout() {
        const layout = new Clutter.GridLayout({
            column_homogeneous: true,
            row_homogeneous: true,
            column_spacing: 6,
            row_spacing: 8,
        });
        const grid = new St.Widget({
            layout_manager: layout,
            x_expand: true,
            y_expand: true,
        });
        this._gauges().forEach((gauge, i) =>
            layout.attach(gauge.box, i % 2, Math.floor(i / 2), 1, 1));
        return grid;
    }

    _mediumLayout() {
        const box = _vbox('fluid-glass-nc-system-stack', {
            x_expand: true,
            y_expand: true,
        });
        box.add_child(this._header(true));
        box.add_child(_spacer());
        box.add_child(this._gaugeRow());
        return box;
    }

    _chart(caption, styleClass) {
        const section = _vbox('fluid-glass-nc-system-chart', {x_expand: true});
        const header = new St.BoxLayout({x_expand: true});
        header.add_child(_label(caption, 'fluid-glass-nc-gauge-caption', {
            x_expand: true,
        }));
        const value = _label('', 'fluid-glass-nc-system-rates');
        header.add_child(value);
        section.add_child(header);
        const chart = new Sparkline(styleClass);
        section.add_child(chart);
        return {section, value, chart};
    }

    _largeLayout() {
        const box = _vbox('fluid-glass-nc-system-stack', {
            x_expand: true,
            y_expand: true,
        });
        box.add_child(this._header(false));
        box.add_child(this._gaugeRow());
        box.add_child(_spacer());
        this._cpuChart = this._chart(settingsText('Processor'),
            'fluid-glass-nc-sparkline-cpu');
        this._networkChart = this._chart(settingsText('Network'),
            'fluid-glass-nc-sparkline-network');
        this._rates = this._networkChart.value;
        box.add_child(this._cpuChart.section);
        box.add_child(this._networkChart.section);
        return box;
    }

    _showUsage(gauge, fraction, detail = '') {
        const known = fraction !== null;
        gauge.ring.setLevel(known ? fraction : 0, known && fraction >= ALERT_FRACTION);
        gauge.value.text = known ? _percent(fraction) : '—';
        if (gauge.detail)
            gauge.detail.text = detail;
    }

    _sync() {
        const service = this._service;
        if (!service)
            return;

        const {cpu, memory, storage, temperature, network} = service;
        this._showUsage(this._cpu, cpu);
        this._showUsage(this._memory, _usage(memory),
            memory ? GLib.format_size(memory.used) : '');
        this._showUsage(this._storage, _usage(storage),
            storage ? GLib.format_size(storage.used) : '');

        this._temperature.box.visible = temperature !== null;
        if (temperature !== null) {
            this._temperature.ring.setLevel(temperature / TEMPERATURE_SCALE_CELSIUS,
                temperature >= HOT_CELSIUS);
            this._temperature.value.text = _temperatureText(temperature);
        }

        if (this._rates)
            this._rates.text = _ratesText(network);
        if (this._cpuChart) {
            this._cpuChart.value.text = cpu === null ? '' : _percent(cpu);
            this._cpuChart.chart.setData([service.cpuHistory], 1);
        }
        if (this._networkChart) {
            const rx = service.rxHistory;
            const tx = service.txHistory;
            this._networkChart.chart.setData([rx, tx],
                Math.max(NETWORK_SCALE_FLOOR, ...rx, ...tx));
        }
    }

    _onDispose() {
        if (this._serviceId && this._service)
            this._service.disconnect(this._serviceId);
        this._serviceId = 0;
        this._service?.destroy();
        this._service = null;
    }
});

