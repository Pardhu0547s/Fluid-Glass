// Notification Center: Calendar widget.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {_} from '../../i18n.js';

import {_activateCalendar, _firstCharacter, _capitalize, _label, _vbox, _spacer, _tickWhileMapped, CLEAR_THEME_STYLE} from './common.js';

export const CalendarWidget = GObject.registerClass({
    GTypeName: 'FluidGlass_CalendarWidget',
}, class CalendarWidget extends St.BoxLayout {
    _init(size, onActivated) {
        super._init({
            style_class: `fluid-glass-nc-widget-card fluid-glass-nc-widget-${size} ` +
                'fluid-glass-nc-calendar-widget',
            style: CLEAR_THEME_STYLE,
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            clip_to_allocation: true,
            reactive: true,
        });
        this._size = size;
        this._onActivated = onActivated;
        this._disposed = false;
        this._now = GLib.DateTime.new_now_local();
        this._displayedDate = this._now;
        this._selectedDay = null;
        this._attachScroll(this);
        _tickWhileMapped(this, () => {
            const now = GLib.DateTime.new_now_local();
            if (now.get_year() !== this._now.get_year() ||
                now.get_month() !== this._now.get_month() ||
                now.get_day_of_month() !== this._now.get_day_of_month()) {
                const wasCurrent = this._displayedDate.get_year() === this._now.get_year() &&
                    this._displayedDate.get_month() === this._now.get_month();
                this._now = now;
                if (wasCurrent)
                    this._displayedDate = now;
                this._render();
            }
        });
        this.connect('destroy', () => {
            this._disposed = true;
            this._onActivated = null;
        });
        this.refresh();
    }

    setContent(child) {
        this.destroy_all_children();
        if (child)
            this.add_child(child);
    }

    refresh() {
        if (this._disposed)
            return;
        const now = GLib.DateTime.new_now_local();
        const wasCurrent = this._displayedDate.get_year() === this._now.get_year() &&
            this._displayedDate.get_month() === this._now.get_month();
        this._now = now;
        if (wasCurrent)
            this._displayedDate = now;
        this._render();
    }

    _openCalendarApp() {
        this._onActivated?.();
        _activateCalendar();
    }

    _createNavButton(iconName, accessibleName, onClick) {
        const iconSize = this._size === 'large' ? 13 : (this._size === 'medium' ? 11 : 10);
        const btn = new St.Button({
            style_class: 'fluid-glass-nc-calendar-nav-btn',
            accessible_name: accessibleName,
            child: new St.Icon({
                icon_name: iconName,
                icon_size: iconSize,
            }),
            can_focus: true,
            reactive: true,
            track_hover: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        btn.connect('clicked', () => onClick());
        return btn;
    }

    _prevMonth() {
        this._displayedDate = this._displayedDate.add_months(-1);
        this._selectedDay = null;
        this._render();
    }

    _nextMonth() {
        this._displayedDate = this._displayedDate.add_months(1);
        this._selectedDay = null;
        this._render();
    }

    _resetOrLaunch() {
        const isCurrentMonth = this._displayedDate.get_year() === this._now.get_year() &&
            this._displayedDate.get_month() === this._now.get_month();
        if (!isCurrentMonth || this._selectedDay !== null) {
            this._displayedDate = GLib.DateTime.new_now_local();
            this._now = this._displayedDate;
            this._selectedDay = null;
            this._render();
            return;
        }
        this._openCalendarApp();
    }

    _attachScroll(actor) {
        actor.reactive = true;
        actor.connect('scroll-event', (_a, event) => {
            const dir = event.get_scroll_direction();
            if (dir === Clutter.ScrollDirection.UP) {
                this._prevMonth();
                return Clutter.EVENT_STOP;
            } else if (dir === Clutter.ScrollDirection.DOWN) {
                this._nextMonth();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _render() {
        const displayed = this._displayedDate;
        const now = this._now;
        const month = displayed.format('%OB') || displayed.format('%B') || '';
        const shortMonth = displayed.format('%b') || month;
        const isCurrentMonth = displayed.get_year() === now.get_year() &&
                               displayed.get_month() === now.get_month();

        const prevBtn = this._createNavButton('go-previous-symbolic', _('Previous month'), () => this._prevMonth());
        const nextBtn = this._createNavButton('go-next-symbolic', _('Next month'), () => this._nextMonth());

        const navBox = new St.BoxLayout({
            style_class: 'fluid-glass-nc-calendar-nav-box',
            y_align: Clutter.ActorAlign.CENTER,
        });
        navBox.add_child(prevBtn);
        navBox.add_child(nextBtn);

        if (this._size === 'medium') {
            const box = new St.BoxLayout({
                style_class: 'fluid-glass-nc-calendar-split',
                x_expand: true,
                y_expand: true,
            });
            const summary = _vbox('fluid-glass-nc-calendar-summary', {
                x_expand: true,
                y_expand: true,
            });

            const activeDay = this._selectedDay ?? (isCurrentMonth ? now.get_day_of_month() : 1);
            const activeDate = GLib.DateTime.new_local(
                displayed.get_year(), displayed.get_month(), activeDay, 12, 0, 0);
            const summaryWeekday = activeDate.format('%A') || month;

            summary.add_child(_label(summaryWeekday.toLocaleUpperCase(), 'fluid-glass-nc-calendar-month'));
            const bigDayBtn = new St.Button({
                style_class: 'fluid-glass-nc-calendar-title-btn',
                child: _label(`${activeDay}`, 'fluid-glass-nc-calendar-big-day'),
                can_focus: true,
                reactive: true,
                track_hover: true,
                x_align: Clutter.ActorAlign.START,
            });
            bigDayBtn.connect('clicked', () => this._openCalendarApp());
            summary.add_child(bigDayBtn);
            summary.add_child(_spacer());

            const footer = new St.BoxLayout({
                style_class: 'fluid-glass-nc-calendar-medium-footer',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const subtitleBtn = new St.Button({
                style_class: 'fluid-glass-nc-calendar-title-btn',
                child: _label(`${_capitalize(shortMonth)} ${displayed.get_year()}`, 'fluid-glass-nc-widget-subtitle'),
                can_focus: true,
                reactive: true,
                track_hover: true,
                x_expand: true,
                x_align: Clutter.ActorAlign.START,
            });
            subtitleBtn.connect('clicked', () => this._resetOrLaunch());
            footer.add_child(subtitleBtn);
            footer.add_child(navBox);

            summary.add_child(footer);
            box.add_child(summary);
            box.add_child(this._monthGrid(displayed, now));

            this.setContent(box);
            return;
        }

        const box = _vbox(null, {x_expand: true, y_expand: true});
        const header = new St.BoxLayout({
            style_class: 'fluid-glass-nc-calendar-header',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const headerText = this._size === 'small'
            ? (isCurrentMonth ? month.toLocaleUpperCase() : `${shortMonth.toLocaleUpperCase()} '${String(displayed.get_year()).slice(-2)}`)
            : month.toLocaleUpperCase();
        const titleBtn = new St.Button({
            style_class: 'fluid-glass-nc-calendar-title-btn',
            child: _label(headerText, 'fluid-glass-nc-calendar-month'),
            can_focus: true,
            reactive: true,
            track_hover: true,
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
        });
        titleBtn.connect('clicked', () => this._resetOrLaunch());
        header.add_child(titleBtn);

        if (this._size === 'large') {
            header.add_child(_label(`${displayed.get_year()}`, 'fluid-glass-nc-calendar-year'));
        }

        header.add_child(navBox);
        box.add_child(header);
        box.add_child(this._monthGrid(displayed, now));

        this.setContent(box);
    }

    _monthGrid(displayed, now) {
        const layout = new Clutter.GridLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            column_homogeneous: true,
            row_homogeneous: true,
        });
        const grid = new St.Widget({
            style_class: 'fluid-glass-nc-calendar-grid',
            layout_manager: layout,
            x_expand: this._size !== 'medium',
            y_expand: true,
            y_align: Clutter.ActorAlign.FILL,
        });

        const weekStart = Shell.util_get_week_start();
        const baseSunday = GLib.DateTime.new_local(2023, 1, 1, 12, 0, 0);
        const isWeekend = dayIndex => dayIndex === 0 || dayIndex === 6;

        for (let col = 0; col < 7; col++) {
            const dayIndex = (weekStart + col) % 7;
            const weekday = baseSunday.add_days(dayIndex).format('%a') ?? '';
            const label = _label(_firstCharacter(weekday).toLocaleUpperCase(),
                'fluid-glass-nc-calendar-weekday', {
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                });
            if (isWeekend(dayIndex))
                label.add_style_class_name('fluid-glass-nc-calendar-weekend');
            layout.attach(this._cell(label), col, 0, 1, 1);
        }

        const isCurrentMonth = displayed.get_year() === now.get_year() &&
                               displayed.get_month() === now.get_month();
        const today = now.get_day_of_month();
        const first = GLib.DateTime.new_local(
            displayed.get_year(), displayed.get_month(), 1, 12, 0, 0);
        const offset = (7 + first.get_day_of_week() % 7 - weekStart) % 7;
        const days = first.add_months(1).add_days(-1).get_day_of_month();

        for (let cell = offset; cell < offset + days; cell++) {
            const day = cell - offset + 1;
            const label = _label(`${day}`, 'fluid-glass-nc-calendar-day-number', {
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });

            const disc = new St.Button({
                style_class: 'fluid-glass-nc-calendar-day',
                child: label,
                can_focus: true,
                reactive: true,
                track_hover: true,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });

            const isToday = isCurrentMonth && day === today;
            if (isToday) {
                disc.add_style_class_name('fluid-glass-nc-calendar-today');
            } else if (this._selectedDay === day) {
                disc.add_style_class_name('fluid-glass-nc-calendar-selected');
            } else if (isWeekend((weekStart + cell) % 7)) {
                label.add_style_class_name('fluid-glass-nc-calendar-weekend');
            }

            disc.connect('clicked', () => {
                if (this._selectedDay === day || (this._selectedDay === null && isToday)) {
                    this._openCalendarApp();
                    return;
                }
                this._selectedDay = day;
                this._render();
            });

            layout.attach(this._cell(disc), cell % 7, Math.floor(cell / 7) + 1, 1, 1);
        }
        return grid;
    }

    _cell(child) {
        return new St.Bin({
            style_class: 'fluid-glass-nc-calendar-cell',
            child,
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.FILL,
        });
    }
});

