import GLib from 'gi://GLib';

// The dock's settings: each key's type, default and current value, kept in
// step with GSettings. The dock reads the values as plain properties.
export class SettingsKeyStore {
    constructor(patch) {
        this._keys = {};
        this._settings = null;
        this._settingsListeners = [];
        if (patch) Object.assign(this, patch);
    }

    setKeys(keys) {
        for (const [name, key] of Object.entries(keys)) {
            this._keys[name] = {
                name,
                default_value: key.default_value,
                widget_type: key.widget_type,
                value: key.default_value,
                maps: key.key_maps,
                test: key.test,
                callback: key.callback,
                options: key.options,
                themed: key.themed || false,
            };
        }
    }

    getKey(name) {
        return this._keys[name];
    }

    getValue(name) {
        return this._keys[name].value;
    }

    setValue(name, value) {
        const key = this._keys[name];
        key.value = value;
        const settings = this._settings;
        if (settings) {
            switch (key.widget_type) {
                case 'switch':
                    settings.set_boolean(name, value);
                    break;
                case 'dropdown':
                    settings.set_int(name, value);
                    break;
                case 'scale':
                    settings.set_double(name, value);
                    break;
                case 'color':
                    settings.set_value(name, new GLib.Variant('(dddd)', value));
                    break;
            }
        }
        key.callback?.(key.value);
    }

    // The key's current value, read from GSettings by its type.
    _read(settings, name, type) {
        switch (type) {
            case 'json_array':
                try {
                    return JSON.parse(settings.get_string(name));
                } catch (_e) {
                    return [];
                }
            case 'switch':
                return settings.get_boolean(name);
            case 'dropdown':
                return settings.get_int(name);
            case 'scale':
                return settings.get_double(name);
            case 'string':
                return settings.get_string(name);
            case 'color': {
                const value = settings.get_value(name).deepUnpack();
                return value.length === 4 ? value : [1, 1, 1, 0];
            }
            default:
                return undefined;
        }
    }

    connectSettings(settings, callback) {
        this._settings = settings;
        this._settingsListeners = [];
        for (const [name, key] of Object.entries(this._keys)) {
            const value = this._read(settings, name, key.widget_type);
            if (value !== undefined)
                key.value = value;
            this._settingsListeners.push(settings.connect(`changed::${name}`, () => {
                const changed = this._read(settings, name, key.widget_type);
                if (changed !== undefined)
                    key.value = changed;
                callback?.(name, key.value);
            }));
        }
    }

    disconnectSettings() {
        for (const id of this._settingsListeners)
            this._settings.disconnect(id);
        this._settingsListeners = [];
    }
}
