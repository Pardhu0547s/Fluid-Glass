// Control Center: tiles that other extensions add, and the helpers that update any tile or card.
// These methods are added to ControlCenter.prototype in ../controlCenter.js.
import {CCTile} from '../ccTile.js';

export const ExtensionTileMethods = {
    _extensionEntryList() {
        const entries = [];

        for (const entry of this._adapters.entries)
            entries.push(entry);

        for (const item of this._qsBridge.items) {
            if (this._adapters.claims(item))
                continue;
            entries.push({
                key: item,
                title: item.title ?? '',
                subtitle: item.subtitle ?? '',
                gicon: item.gicon,
                active: item.checked,
                visible: item.visible,
            });
        }

        return entries;
    },

    _activateExtensionEntry(key) {
        if (typeof key === 'string')
            this._adapters.toggle(key);
        else
            this._qsBridge.activate(key);
    },

    _syncExtensions() {
        const entries = this._extensionEntryList();
        const live = new Set(entries.map(entry => entry.key));

        for (const [key, tile] of this._extensionTiles) {
            if (live.has(key))
                continue;
            this._extensionTiles.delete(key);
            this._extensionEntries.delete(key);
            tile.destroy();
        }

        this._extensionOrder = [];
        for (const entry of entries) {
            const key = entry.key;
            this._extensionEntries.set(key, entry);

            let tile = this._extensionTiles.get(key);
            if (!tile) {
                tile = new CCTile(entry.iconName ?? 'applications-system-symbolic',
                    entry.title);
                tile.connect('clicked', () => {
                    if (!this._syncing)
                        this._activateExtensionEntry(key);
                });
                tile.reactive = !this._editing;
                this._extensionTiles.set(key, tile);
            }
            this._extensionOrder.push(key);

            tile.setTitle(entry.title);
            if (entry.iconName)
                tile.setIcon(entry.iconName);
            else
                tile.setGicon(entry.gicon);
            tile.setActive(entry.active, entry.subtitle);
            tile.visible = entry.visible;
        }
    },

    _destroyExtensionTiles() {
        for (const tile of this._extensionTiles.values())
            tile.destroy();
        this._extensionTiles.clear();
        this._extensionEntries.clear();
    },

    _setTile(id, available, active, status) {
        const control = this._controls.get(id);
        control.available = available;
        if (available)
            control.actor.setActive(active, status);
    },

    _setCard(id, available, value, iconName) {
        const control = this._controls.get(id);
        const card = control.actor;
        control.available = available;
        card.setAvailable(available);
        if (available) {
            card.setValue(value);
            card.setIcon(iconName);
        }
    },
};
