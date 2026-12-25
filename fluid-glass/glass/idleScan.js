import GLib from 'gi://GLib';

// Runs `scan` once when the shell is idle, however often it is asked for.
export class IdleScan {
    constructor(scan) {
        this._scan = scan;
        this._id = 0;
    }

    schedule() {
        this._id ||= GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._id = 0;
            this._scan();
            return GLib.SOURCE_REMOVE;
        });
    }

    cancel() {
        if (this._id)
            GLib.Source.remove(this._id);
        this._id = 0;
    }
}
