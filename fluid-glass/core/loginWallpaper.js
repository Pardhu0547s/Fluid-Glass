// On the login screen (GDM), shows the user's wallpaper behind the login box
// so the glass has something to refract. `login-screen.sh --install` copies
// the wallpaper into the system-wide extension folder as `login-wallpaper`.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {reportError} from './report.js';

export class LoginWallpaper {
    constructor(extensionPath) {
        // (GNOME centres background images itself; St rejects
        // `background-position: center`.)
        const file = Gio.File.new_for_path(GLib.build_filenamev([extensionPath, 'login-wallpaper']));
        this._style = file.query_exists(null)
            ? `background-image: url("${file.get_uri()}"); background-size: cover;`
            : null;
        this._idleId = 0;
        this._group = null;
    }

    enable() {
        if (!this._style)
            return;
        this._apply();
        // The login dialog is built after extensions load; apply again once
        // the shell has settled.
        this._idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._idleId = 0;
            this._apply();
            return GLib.SOURCE_REMOVE;
        });
    }

    _apply() {
        const group = Main.screenShield?._lockDialogGroup;
        if (!group)
            return;
        try {
            group.set_style(this._style);
            this._group = group;
        } catch (e) {
            reportError('core/loginWallpaper.js apply', e);
        }
    }

    disable() {
        if (this._idleId) {
            GLib.Source.remove(this._idleId);
            this._idleId = 0;
        }
        try {
            this._group?.set_style(null);
        } catch (e) {
            reportError('core/loginWallpaper.js disable', e);
        }
        this._group = null;
    }
}
