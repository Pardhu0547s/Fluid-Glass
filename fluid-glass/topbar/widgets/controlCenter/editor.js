// Control Center: the layout editor (move, resize, remove tiles) and the stored order and sizes.
// These methods are added to ControlCenter.prototype in ../controlCenter.js.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {_} from '../../i18n.js';
import {CCTile} from '../ccTile.js';
import {
    DEFAULT_ORDER,
    DEFAULT_SIZES,
    ORDER_KEY,
    SIZES_KEY,
    SIZE_LABELS,
} from './constants.js';

export const EditorMethods = {
    _newSlot(control) {
        const slot = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        control.actor.x_expand = true;
        control.actor.y_expand = true;
        control.actor.x_align = Clutter.ActorAlign.FILL;
        slot.add_child(control.actor);

        control.shield = new St.Button({
            style_class: 'fluid-glass-cc-slot-shield',
            accessible_name: control.title,
            can_focus: true,
            x_expand: true,
            y_expand: true,
            visible: false,
        });
        control.shield.connect('clicked', () =>
            this._select(this._selected === control.id ? null : control.id));
        slot.add_child(control.shield);

        control.remove = new St.Button({
            style_class: 'fluid-glass-cc-slot-remove',
            icon_name: 'list-remove-symbolic',
            accessible_name: _('Remove %s').format(control.title),
            can_focus: true,
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.START,
            translation_x: -6,
            translation_y: -6,
            visible: false,
        });
        control.remove.connect('clicked', () => this._removeControl(control.id));
        slot.add_child(control.remove);

        control.slot = slot;
    },

    _buildEditor(content) {
        this._toolbar = new St.BoxLayout({
            style_class: 'fluid-glass-cc-edit-toolbar',
            visible: false,
        });
        this._toolbarTitle = new St.Label({
            style_class: 'fluid-glass-cc-edit-toolbar-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._toolbar.add_child(this._toolbarTitle);
        this._moveEarlier = this._editTool({icon_name: 'go-previous-symbolic'},
            () => this._moveControl(this._selected, -1));
        this._moveLater = this._editTool({icon_name: 'go-next-symbolic'},
            () => this._moveControl(this._selected, 1));
        this._moveUp = this._editTool({icon_name: 'go-up-symbolic'},
            () => this._moveControlVertical(this._selected, -1));
        this._moveDown = this._editTool({icon_name: 'go-down-symbolic'},
            () => this._moveControlVertical(this._selected, 1));
        this._sizeTool = this._editTool({label: ''},
            () => this._cycleSize(this._selected));
        for (const tool of [this._moveEarlier, this._moveLater, this._moveUp, this._moveDown, this._sizeTool])
            this._toolbar.add_child(tool);
        content.add_child(this._toolbar);

        this._gallery = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'fluid-glass-cc-gallery',
            visible: false,
        });
        content.add_child(this._gallery);
    },

    _editTool(params, callback) {
        const tool = new St.Button({
            style_class: 'fluid-glass-cc-edit-tool',
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            ...params,
        });
        tool.connect('clicked', () => {
            if (this._selected)
                callback();
        });
        return tool;
    },

    _setEditing(editing) {
        if (this._editing === editing)
            return;
        this._editing = editing;
        this._selected = null;
        this._galleryKey = null;

        this._editButton.label = editing ? _('Done') : _('Edit Controls');
        this._editButton.accessible_name = this._editButton.label;
        if (editing)
            this._editButton.add_style_class_name('fluid-glass-cc-edit-done');
        else
            this._editButton.remove_style_class_name('fluid-glass-cc-edit-done');

        for (const control of this._controls.values()) {
            control.shield.visible = editing;
            control.remove.visible = editing;
            if (control.actor instanceof CCTile) {
                control.actor.reactive = !editing;
                control.actor.can_focus = !editing;
            }
        }
        for (const tile of this._extensionTiles.values())
            tile.reactive = !editing;

        this._syncEditor();
    },

    _select(id) {
        this._selected = id;
        this._syncEditor();
    },

    _syncEditor() {
        if (!this._toolbar)
            return;
        const order = this._controlOrder();
        for (const control of this._controls.values())
            control.shield.checked = this._editing && control.id === this._selected;

        const selected = this._controls.get(this._selected);
        this._toolbar.visible = Boolean(this._editing && selected);
        if (selected) {
            const peers = this._peers(order, selected);
            const index = peers.indexOf(selected.id);
            this._toolbarTitle.text = selected.title;
            this._moveEarlier.reactive = index > 0;
            this._moveLater.reactive = index >= 0 && index < peers.length - 1;
            this._moveEarlier.accessible_name =
                _('Move %s earlier').format(selected.title);
            this._moveLater.accessible_name =
                _('Move %s later').format(selected.title);

            const canUp = this._canMoveVertical(selected, -1);
            const canDown = this._canMoveVertical(selected, 1);
            this._moveUp.reactive = canUp;
            this._moveDown.reactive = canDown;
            this._moveUp.accessible_name = _('Move %s up').format(selected.title);
            this._moveDown.accessible_name = _('Move %s down').format(selected.title);

            this._sizeTool.visible = selected.sizes.length > 1;
            this._sizeTool.label = SIZE_LABELS[selected.shape] ?? '';
            this._sizeTool.accessible_name =
                _('Change %s size').format(selected.title);
        }

        const hidden = this._editing
            ? [...this._controls.values()].filter(control =>
                control.available && !order.includes(control.id))
            : [];
        const key = hidden.map(control => control.id).join(',');
        if (key === this._galleryKey)
            return;
        this._galleryKey = key;
        this._gallery.destroy_all_children();
        this._gallery.visible = hidden.length > 0;
        if (!hidden.length)
            return;
        this._gallery.add_child(new St.Label({
            text: _('Add Controls'),
            style_class: 'fluid-glass-cc-gallery-title',
        }));
        for (const control of hidden) {
            const box = new St.BoxLayout({
                style_class: 'fluid-glass-cc-gallery-item-box',
                x_expand: true,
            });
            box.add_child(new St.Icon({
                icon_name: 'list-add-symbolic',
                style_class: 'fluid-glass-cc-gallery-add',
                y_align: Clutter.ActorAlign.CENTER,
            }));
            box.add_child(new St.Label({
                text: control.title,
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            }));
            const item = new St.Button({
                child: box,
                style_class: 'fluid-glass-cc-gallery-item',
                accessible_name: _('Add %s').format(control.title),
                can_focus: true,
                x_expand: true,
            });
            item.connect('clicked',
                () => this._setControlOrder([...this._controlOrder(), control.id]));
            this._gallery.add_child(item);
        }
    },

    _peers(order, control) {
        return order.filter(id => {
            const other = this._controls.get(id);
            return other && other.slider === control.slider && other.available;
        });
    },

    _canMoveVertical(control, dir) {
        if (!control)
            return false;
        const order = this._controlOrder();
        const peers = this._peers(order, control);
        const index = peers.indexOf(control.id);
        if (index < 0)
            return false;
        if (control.slider)
            return (dir < 0 && index > 0) || (dir > 0 && index < peers.length - 1);
        const step = 2;
        const targetIndex = index + dir * step;
        return targetIndex >= 0 && targetIndex < peers.length;
    },

    _moveControl(id, delta) {
        const control = this._controls.get(id);
        if (!control)
            return;
        const order = this._controlOrder();
        const peers = this._peers(order, control);
        const target = peers[peers.indexOf(id) + delta];
        if (!target)
            return;
        const from = order.indexOf(id);
        const to = order.indexOf(target);
        [order[from], order[to]] = [order[to], order[from]];
        this._setControlOrder(order);
    },

    _moveControlVertical(id, dir) {
        const control = this._controls.get(id);
        if (!control)
            return;
        const order = this._controlOrder();
        const peers = this._peers(order, control);
        const currentIndex = peers.indexOf(id);
        if (currentIndex < 0)
            return;
        const step = control.slider ? 1 : 2;
        let targetIndex = currentIndex + dir * step;
        if (targetIndex < 0)
            targetIndex = 0;
        if (targetIndex >= peers.length)
            targetIndex = peers.length - 1;
        if (targetIndex === currentIndex)
            return;
        const target = peers[targetIndex];
        if (!target)
            return;
        const from = order.indexOf(id);
        const to = order.indexOf(target);
        [order[from], order[to]] = [order[to], order[from]];
        this._setControlOrder(order);
    },

    _removeControl(id) {
        if (this._selected === id)
            this._selected = null;
        this._setControlOrder(this._controlOrder().filter(other => other !== id));
    },

    _cycleSize(id) {
        const control = this._controls.get(id);
        if (!control || control.sizes.length < 2)
            return;
        const sizes = this._controlSizes();
        const index = control.sizes.indexOf(control.shape);
        sizes[id] = control.sizes[(index + 1) % control.sizes.length];
        this._setControlSizes(sizes);
    },

    _hasKey(key) {
        return Boolean(this._settings?.settings_schema?.has_key(key));
    },

    // The glass settings, when they have the Dark Glass switch.
    _darkGlassSettings() {
        const glass = this._extension?.getGlassSettings?.() ?? null;
        return glass?.settings_schema?.has_key('glass-dark') ? glass : null;
    },

    // Dark Glass was added after people arranged their Control Center: put
    // the tile next to Dark Mode once (removing it in Edit Controls sticks).
    _addDarkGlassOnce() {
        const FLAG = 'control-center-dark-glass-added';
        if (!this._hasKey(ORDER_KEY) || !this._hasKey(FLAG) || this._settings.get_boolean(FLAG))
            return;
        const order = this._settings.get_strv(ORDER_KEY);
        if (!order.includes('dark-glass')) {
            const at = order.indexOf('dark-mode');
            order.splice(at >= 0 ? at + 1 : order.length, 0, 'dark-glass');
            this._settings.set_strv(ORDER_KEY, order);
        }
        this._settings.set_boolean(FLAG, true);
    },

    _controlOrder() {
        let order = this._localOrder ?? [...DEFAULT_ORDER];
        if (this._hasKey(ORDER_KEY))
            order = this._settings.get_strv(ORDER_KEY);
        const seen = new Set();
        return order.filter(id => {
            if (!this._controls.has(id) || seen.has(id))
                return false;
            seen.add(id);
            return true;
        });
    },

    _setControlOrder(order) {
        if (this._hasKey(ORDER_KEY)) {
            this._settings.set_strv(ORDER_KEY, order);
        } else {
            this._localOrder = order;
            this._sync();
        }
    },

    _controlSizes() {
        let stored = this._localSizes ?? {};
        if (this._hasKey(SIZES_KEY))
            stored = this._settings.get_value(SIZES_KEY).deep_unpack();
        return {...DEFAULT_SIZES, ...stored};
    },

    _setControlSizes(sizes) {
        if (this._hasKey(SIZES_KEY)) {
            this._settings.set_value(SIZES_KEY, new GLib.Variant('a{ss}', sizes));
        } else {
            this._localSizes = sizes;
            this._sync();
        }
    },

    _layoutControls() {
        const order = this._controlOrder();
        const sizes = this._controlSizes();
        const listed = new Set(order);
        const ordered = [
            ...order.map(id => this._controls.get(id)),
            ...[...this._controls.values()].filter(c => !listed.has(c.id)),
        ];

        const grid = [];
        let sliderIndex = 0;
        for (const control of ordered) {
            control.slot.visible = listed.has(control.id) && control.available;
            if (control.slider) {
                const parent = control.slot.get_parent();
                if (parent !== this._sliderBox) {
                    parent?.remove_child(control.slot);
                    this._sliderBox.add_child(control.slot);
                }
                if (this._sliderBox.get_child_at_index(sliderIndex) !== control.slot)
                    this._sliderBox.set_child_at_index(control.slot, sliderIndex);
                sliderIndex++;
                continue;
            }

            control.shape = control.sizes.includes(sizes[control.id])
                ? sizes[control.id]
                : control.sizes[0];
            control.actor.setCompact?.(control.shape === 'small');
            for (const shape of ['small', 'wide', 'large']) {
                if (shape === control.shape)
                    control.shield.add_style_class_name(`fluid-glass-cc-shape-${shape}`);
                else
                    control.shield.remove_style_class_name(`fluid-glass-cc-shape-${shape}`);
            }
            grid.push({actor: control.slot, shape: control.shape});
        }

        for (const key of this._extensionOrder) {
            const tile = this._extensionTiles.get(key);
            if (tile && tile.visible)
                grid.push({actor: tile, shape: 'wide'});
        }
        this._grid.setModules(grid);
        if (this._adaptive?.isEnabled()) {
            if (this.menu?.box)
                this._adaptive.applyPending([this.menu.box]);
            this._adaptive.invalidate();
        }
    },
};
