import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop';
import St from 'gi://St';
import * as Layout from 'resource:///org/gnome/shell/ui/layout.js';

// Share of the screen's height above the clock.
const TOP_SHARE = 0.09;

// A large date and time at the top of the login screen, in the lock screen's
// style. It shows and fades with the login dialog. Returns a function that
// removes it.
export function addLoginClock(dialog) {
    const date = new St.Label({ style_class: 'unlock-dialog-clock-date', x_align: Clutter.ActorAlign.CENTER });
    const time = new St.Label({ style_class: 'unlock-dialog-clock-time', x_align: Clutter.ActorAlign.CENTER });
    const clock = new St.BoxLayout({
        style_class: 'unlock-dialog-clock fluid-glass-login-clock', orientation: Clutter.Orientation.VERTICAL,
        x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.START, x_expand: true, y_expand: true,
    });
    clock.add_child(date);
    clock.add_child(time);
    // Covers the main monitor and lets every click through.
    const screen = new St.Widget({ layout_manager: new Clutter.BinLayout(), reactive: false });
    screen.add_constraint(new Layout.MonitorConstraint({ primary: true }));
    screen.add_child(clock);
    screen.connect('notify::height', () => { clock.translation_y = Math.round(screen.height * TOP_SHARE); });

    const desktop = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
    const wallClock = new GnomeDesktop.WallClock({ time_only: true });
    const update = () => {
        const now = GLib.DateTime.new_now_local();
        date.text = now.format('%A, %-d %B');
        time.text = now.format(desktop.get_string('clock-format') === '12h' ? '%-I:%M' : '%H:%M');
    };
    const clockId = wallClock.connect('notify::clock', update);
    const formatId = desktop.connect('changed::clock-format', update);
    update();

    // The administrator's login message, if there is one, takes the same place.
    const banner = dialog._bannerLabel;
    const follow = () => {
        screen.opacity = dialog.opacity;
        screen.visible = dialog.visible && !banner?.visible;
    };
    const dialogIds = ['notify::opacity', 'notify::visible'].map(signal => dialog.connect(signal, follow));
    const bannerId = banner?.connect('notify::visible', follow);
    follow();
    dialog.get_parent().add_child(screen);

    return dialogAlive => {
        wallClock.disconnect(clockId);
        desktop.disconnect(formatId);
        if (dialogAlive) {
            dialogIds.forEach(id => dialog.disconnect(id));
            if (bannerId)
                banner.disconnect(bannerId);
        }
        screen.destroy();
    };
}
