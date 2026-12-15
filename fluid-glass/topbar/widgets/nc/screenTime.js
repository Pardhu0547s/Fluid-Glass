// Notification Center: Screen Time widget.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {formatDuration, settingsText} from '../../compat/borrowedStrings.js';
import {ScreenTimeService} from '../../services/screenTime.js';

import {_firstCharacter, _label, _vbox, _spacer, _themeColor, _setSource, _roundedRect, _wrap, _tickWhileMapped, WidgetCard} from './common.js';
import { log } from '../../../core/log.js';

const BarChart = GObject.registerClass({
    GTypeName: 'FluidGlass_BarChart',
}, class BarChart extends St.DrawingArea {
    _init(styleClass) {
        super._init({
            style_class: `fluid-glass-nc-bar-chart ${styleClass}`,
            x_expand: true,
        });
        this._values = [];
        this._highlight = -1;
        this._reference = null;
        this._scaleMax = 0;
        this.connect('repaint', () => this._repaint());
    }

    setData(values, {highlight = -1, reference = null, scaleMax = 0} = {}) {
        this._values = values;
        this._highlight = highlight;
        this._reference = reference;
        this._scaleMax = scaleMax;
        this.queue_repaint();
    }

    _repaint() {
        const cr = this.get_context();
        try {
            const [width, height] = this.get_surface_size();
            const count = this._values.length;
            if (!count || !width || !height)
                return;

            const node = this.get_theme_node();
            const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor || 1;
            const max = Math.max(this._scaleMax, this._reference ?? 0,
                ...this._values, 1);
            const cell = width / count;
            const barWidth = Math.max(scale, cell * 0.62);
            const radius = Math.min(barWidth / 2, 3 * scale);
            const minHeight = 2 * scale;

            _setSource(cr, _themeColor(node, '-fluid-glass-bar-baseline'));
            cr.rectangle(0, height - scale, width, scale);
            cr.fill();

            const fill = _themeColor(node, '-fluid-glass-bar-fill');
            const highlight = _themeColor(node, '-fluid-glass-bar-highlight');
            this._values.forEach((value, i) => {
                if (!(value > 0))
                    return;
                const barHeight = Math.max(minHeight, height * value / max);
                _setSource(cr, i === this._highlight ? highlight : fill);
                _roundedRect(cr, i * cell + (cell - barWidth) / 2,
                    height - barHeight, barWidth, barHeight, radius);
                cr.fill();
            });

            if (this._reference !== null && this._reference > 0) {
                const y = Math.round(height - height * this._reference / max) + 0.5;
                _setSource(cr, _themeColor(node, '-fluid-glass-bar-reference'));
                cr.setLineWidth(scale);
                cr.setDash([3 * scale, 3 * scale], 0);
                cr.moveTo(0, y);
                cr.lineTo(width, y);
                cr.stroke();
            }
        } catch (e) {
            log.error('painting bar chart:', e);
        } finally {
            cr.$dispose();
        }
    }
});

const LimitMeter = GObject.registerClass({
    GTypeName: 'FluidGlass_LimitMeter',
}, class LimitMeter extends St.DrawingArea {
    _init() {
        super._init({style_class: 'fluid-glass-nc-limit-meter', x_expand: true});
        this._fraction = 0;
        this.connect('repaint', () => this._repaint());
    }

    setFraction(fraction) {
        this._fraction = Math.max(0, fraction);
        this.queue_repaint();
    }

    _repaint() {
        const cr = this.get_context();
        try {
            const [width, height] = this.get_surface_size();
            if (!width || !height)
                return;
            const node = this.get_theme_node();
            _setSource(cr, _themeColor(node, '-fluid-glass-meter-track'));
            _roundedRect(cr, 0, 0, width, height, height / 2);
            cr.fill();
            const over = this._fraction >= 1;
            _setSource(cr, _themeColor(node, over
                ? '-fluid-glass-meter-over'
                : '-fluid-glass-meter-fill'));
            _roundedRect(cr, 0, 0, Math.max(height, width * Math.min(1, this._fraction)),
                height, height / 2);
            cr.fill();
        } catch (e) {
            log.error('painting limit meter:', e);
        } finally {
            cr.$dispose();
        }
    }
});

function _axis(texts, align = Clutter.ActorAlign.CENTER) {
    const row = new St.BoxLayout({
        style_class: 'fluid-glass-nc-chart-axis',
        x_expand: true,
    });
    row.layout_manager.homogeneous = true;
    for (const text of texts) {
        row.add_child(_label(text, 'fluid-glass-nc-chart-axis-label', {
            x_expand: true,
            x_align: align,
        }));
    }
    return row;
}

export const ScreenTimeWidget = GObject.registerClass({
    GTypeName: 'FluidGlass_ScreenTimeWidget',
}, class ScreenTimeWidget extends WidgetCard {
    _init(size, onActivated) {
        super._init('screentime', size, onActivated);
        this._service = new ScreenTimeService();
        this._serviceId = this._service.connect('changed', () => this._sync());
        _tickWhileMapped(this, () => this.refresh());
        this._sync();
    }

    refresh() {
        this._service?.refresh();
    }

    _launch() {
        try {
            Gio.Subprocess.new(['gnome-control-center', 'wellbeing'],
                Gio.SubprocessFlags.NONE);
        } catch (e) {
            log.error('opening Wellbeing settings:', e);
        }
    }

    _sync() {
        const service = this._service;
        if (!service)
            return;

        const title = _label(settingsText('Screen Time'),
            'fluid-glass-nc-screentime-title');
        const summary = service.status === 'ok' ? service.summary : null;
        if (!summary) {
            const box = _vbox(null, {x_expand: true, y_expand: true});
            box.add_child(title);
            box.add_child(_spacer());
            if (service.status === 'disabled') {
                box.add_child(_wrap(_label(
                    settingsText('Screen Time Recording Disabled'),
                    'fluid-glass-nc-screentime-message')));
            } else {
                box.add_child(_label('—', 'fluid-glass-nc-screentime-total'));
            }
            this.setContent(box);
            return;
        }

        const total = _label(formatDuration(summary.today),
            'fluid-glass-nc-screentime-total');
        const limit = service.dailyLimit;
        const meter = limit ? new LimitMeter() : null;
        meter?.setFraction(summary.today / limit);

        if (this._size === 'small') {
            const box = _vbox('fluid-glass-nc-screentime-stack', {
                x_expand: true,
                y_expand: true,
            });
            box.add_child(title);
            box.add_child(total);
            if (meter)
                box.add_child(meter);
            box.add_child(_spacer());
            box.add_child(this._weekChart(summary, false));
            this.setContent(box);
            return;
        }

        if (this._size === 'medium') {
            const box = new St.BoxLayout({
                style_class: 'fluid-glass-nc-screentime-split',
                x_expand: true,
                y_expand: true,
            });
            const left = _vbox('fluid-glass-nc-screentime-summary', {y_expand: true});
            left.add_child(title);
            left.add_child(total);
            left.add_child(_spacer());
            if (meter)
                left.add_child(meter);
            box.add_child(left);
            box.add_child(this._weekChart(summary, true));
            this.setContent(box);
            return;
        }

        const box = _vbox('fluid-glass-nc-screentime-stack', {
            x_expand: true,
            y_expand: true,
        });
        box.add_child(title);
        box.add_child(total);
        if (meter)
            box.add_child(meter);
        box.add_child(_spacer());
        box.add_child(this._hourChart(summary));
        box.add_child(this._weekChart(summary, true));
        this.setContent(box);
    }

    _weekChart(summary, withAxis) {
        const box = _vbox('fluid-glass-nc-chart', {x_expand: true, y_expand: withAxis});
        const chart = new BarChart('fluid-glass-nc-week-chart');
        chart.y_expand = withAxis && this._size === 'medium';
        chart.setData(summary.week.map(day => day.known ? day.seconds : 0), {
            highlight: summary.week.length - 1,
            reference: summary.average,
        });
        box.add_child(chart);
        if (withAxis) {
            box.add_child(_axis(summary.week.map(day => _firstCharacter(
                GLib.DateTime.new_from_unix_local(day.start).format('%a') ?? '')
                .toLocaleUpperCase())));
        }
        return box;
    }

    _hourChart(summary) {
        const box = _vbox('fluid-glass-nc-chart', {x_expand: true});
        const chart = new BarChart('fluid-glass-nc-hour-chart');
        chart.setData(summary.hours.map(hour => hour.seconds), {
            scaleMax: 60 * 60,
        });
        box.add_child(chart);
        const format = this._service.uses12h ? '%-l %p' : '%H';
        const labels = [0, 6, 12, 18].map(h => GLib.DateTime.new_from_unix_local(
            summary.hours[h].start).format(format) ?? '');
        box.add_child(_axis(labels, Clutter.ActorAlign.START));
        return box;
    }

    _onDispose() {
        if (this._serviceId && this._service)
            this._service.disconnect(this._serviceId);
        this._serviceId = 0;
        this._service?.destroy();
        this._service = null;
    }
});

