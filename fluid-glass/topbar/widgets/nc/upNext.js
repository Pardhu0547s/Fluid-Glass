// Notification Center: Up Next (calendar events) widget.
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {shellContextText, shellText} from '../../compat/borrowedStrings.js';
import {UpNextService, formatEventTime} from '../../services/upNext.js';

import {UP_NEXT_ROWS, _activateCalendar, _capitalize, _label, _vbox, _wrap, _tickWhileMapped, WidgetCard} from './common.js';

function _dayHeader(now) {
    const header = _vbox('fluid-glass-nc-upnext-header');
    header.add_child(_label((now.format('%A') ?? '').toLocaleUpperCase(),
        'fluid-glass-nc-calendar-month'));
    header.add_child(_label(`${now.get_day_of_month()}`,
        'fluid-glass-nc-calendar-big-day'));
    return header;
}

function _dayName(day, format) {
    if (day.offset === 0)
        return shellText('Today');
    if (day.offset === 1)
        return shellText('Tomorrow');
    return _capitalize(GLib.DateTime.new_from_unix_local(
        Math.floor(day.date.getTime() / 1000)).format(format) ?? '');
}

export const UpNextWidget = GObject.registerClass({
    GTypeName: 'FluidGlass_UpNextWidget',
}, class UpNextWidget extends WidgetCard {
    _init(size, onActivated) {
        super._init('upnext', size, onActivated);
        this._service = new UpNextService();
        this._serviceId = this._service.connect('changed', () => this._sync());
        _tickWhileMapped(this, () => this.refresh());
        this._sync();
    }

    refresh() {
        this._service?.refresh();
        this._sync();
    }

    _launch() {
        _activateCalendar();
    }

    _sync() {
        const service = this._service;
        if (!service)
            return;
        const now = GLib.DateTime.new_now_local();
        const list = this._eventList(service.agenda);

        if (this._size === 'medium') {
            const box = new St.BoxLayout({
                style_class: 'fluid-glass-nc-upnext-split',
                x_expand: true,
                y_expand: true,
            });
            box.add_child(_dayHeader(now));
            box.add_child(list);
            this.setContent(box);
            return;
        }

        const box = _vbox('fluid-glass-nc-upnext-stack', {
            x_expand: true,
            y_expand: true,
        });
        box.add_child(_dayHeader(now));
        box.add_child(list);
        this.setContent(box);
    }

    _eventList(agenda) {
        const list = _vbox('fluid-glass-nc-upnext-list', {
            x_expand: true,
            y_expand: true,
        });
        if (!agenda.length) {
            list.add_child(_wrap(_label(shellText('No Events'),
                'fluid-glass-nc-upnext-empty')));
            return list;
        }

        const grouped = this._size === 'large';
        let budget = UP_NEXT_ROWS[this._size] ?? UP_NEXT_ROWS.medium;
        for (const day of agenda) {
            if (grouped) {
                if (budget < 3)
                    break;
                list.add_child(_label(_dayName(day, '%A, %-d %B'),
                    'fluid-glass-nc-upnext-section'));
                budget -= 1;
            }
            for (const event of day.events) {
                const cost = grouped ? 2 : 1;
                if (budget < cost)
                    return list;
                list.add_child(this._eventRow(event, day, !grouped));
                budget -= cost;
            }
        }
        return list;
    }

    _eventRow(event, day, withDay) {
        const row = new St.BoxLayout({
            style_class: 'fluid-glass-nc-event',
            x_expand: true,
        });
        row.add_child(new St.Widget({
            style_class: 'fluid-glass-nc-event-bar',
            y_expand: true,
        }));
        const text = _vbox('fluid-glass-nc-event-text', {x_expand: true});
        text.add_child(_label(event.summary, 'fluid-glass-nc-event-title'));
        const when = this._when(event);
        text.add_child(_label(withDay && day.offset > 0
            ? `${_dayName(day, '%a')}, ${when}`
            : when, 'fluid-glass-nc-event-time'));
        row.add_child(text);
        return row;
    }

    _when(event) {
        if (event.allDay)
            return shellContextText('event list time', 'All Day');
        if (event.start.getTime() === event.end.getTime())
            return formatEventTime(event.start);
        const start = event.startsBefore ? '…' : formatEventTime(event.start);
        const end = event.endsAfter ? '…' : formatEventTime(event.end);
        return `${start} – ${end}`;
    }

    _onDispose() {
        if (this._serviceId && this._service)
            this._service.disconnect(this._serviceId);
        this._serviceId = 0;
        this._service?.destroy();
        this._service = null;
    }
});

