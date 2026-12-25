import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { reportError } from '../core/log.js';

export class NotificationAlignment {
    constructor() {
        this._original = null;
    }

    static get _tray() {
        return Main.messageTray ?? null;
    }

    capture() {
        this._original = NotificationAlignment._tray?.bannerAlignment ?? null;
    }

    apply(align = Clutter.ActorAlign.END) {
        const tray = NotificationAlignment._tray;
        if (!tray)
            return;
        try {
            if (tray.bannerAlignment !== align)
                tray.bannerAlignment = align;
        } catch (e) {
            reportError('topbar/notificationAlignment.js apply', e);
        }
    }

    restore() {
        const tray = NotificationAlignment._tray;
        if (!tray)
            return;
        try {
            tray.bannerAlignment = this._original ?? Clutter.ActorAlign.CENTER;
        } catch (e) {
            reportError('topbar/notificationAlignment.js restore', e);
        }
    }

    destroy() {
        this._original = null;
    }
}
