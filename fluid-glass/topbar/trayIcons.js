// Tray icons from other apps (shown by Ubuntu's AppIndicator extension).
// Some apps, Electron ones such as Claude among them, send a label that is
// blank or only spaces. GNOME still lays it out with a 12px gap, so the
// icon's highlight grows wider and the icon sits off centre. Blank labels
// are hidden here; a label with real text shows as usual.
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import St from 'gi://St';

import {isActorValid} from '../glass/actors.js';

export class TrayIcons {
    constructor() {
        this._watched = new Map();   // actor -> [signal ids]
        this._boxId = 0;
    }

    enable() {
        const box = Main.panel?._rightBox;
        if (!box)
            return;
        this._box = box;
        this._boxId = box.connect('child-added', () => this._scan());
        this._scan();
    }

    _scan() {
        for (const [name, button] of Object.entries(Main.panel.statusArea)) {
            if (name.startsWith('appindicator-') && isActorValid(button?._box))
                this._watchBox(button._box);
        }
    }

    _watchBox(box) {
        if (this._watched.has(box))
            return;
        this._watched.set(box, [box.connect('child-added', () => this._tidy(box))]);
        this._tidy(box);
    }

    _tidy(box) {
        for (const bin of box.get_children()) {
            const label = bin instanceof St.Bin ? bin.child : null;
            if (!(label instanceof St.Label))
                continue;
            if (!this._watched.has(label))
                this._watched.set(label, [label.connect('notify::text', () => this._sync(bin, label))]);
            this._sync(bin, label);
        }
    }

    _sync(bin, label) {
        if (isActorValid(bin) && isActorValid(label))
            bin.visible = (label.text ?? '').trim() !== '';
    }

    destroy() {
        if (this._boxId && isActorValid(this._box))
            this._box.disconnect(this._boxId);
        this._boxId = 0;
        this._box = null;
        for (const [actor, ids] of this._watched) {
            if (!isActorValid(actor))
                continue;
            for (const id of ids)
                actor.disconnect(id);
            if (actor instanceof St.Label && isActorValid(actor.get_parent()))
                actor.get_parent().visible = true;
        }
        this._watched.clear();
    }
}
