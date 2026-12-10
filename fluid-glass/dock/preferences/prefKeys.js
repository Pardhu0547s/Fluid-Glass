import GLib from 'gi://GLib';
import {reportError} from '../../core/report.js';

// Dock settings: each key has a type (`widget_type`), a default and its
// current value, kept in sync with GSettings.
export class PrefKeys {
  constructor() {
    this._keys = {};
    this._settings = null;
    this._settingsListeners = [];
  }

  setKeys(keys) {
    for (const [name, {default_value, widget_type, callback, options}] of Object.entries(keys))
      this._keys[name] = {name, default_value, widget_type, value: default_value, callback, options};
  }

  setValue(name, value) {
    const key = this._keys[name];
    key.value = value;
    const settings = this._settings;
    switch (settings ? key.widget_type : null) {
      case 'switch': settings.set_boolean(name, value); break;
      case 'dropdown': settings.set_int(name, value); break;
      case 'scale': settings.set_double(name, value); break;
      case 'color': settings.set_value(name, new GLib.Variant('(dddd)', value)); break;
    }
    key.callback?.(key.value);
  }

  getKey(name) {
    return this._keys[name];
  }

  getValue(name) {
    return this._keys[name].value;
  }

  _read(settings, key) {
    const name = key.name;
    switch (key.widget_type) {
      case 'json_array':
        try {
          return JSON.parse(settings.get_string(name));
        } catch (err) {
          reportError('dock/preferences/prefKeys.js _read', err);
          return [];
        }
      case 'switch': return settings.get_boolean(name);
      case 'dropdown': return settings.get_int(name);
      case 'scale': return settings.get_double(name);
      case 'string': return settings.get_string(name);
      case 'color': {
        const value = settings.get_value(name).deepUnpack();
        return value.length === 4 ? value : [1, 1, 1, 0];
      }
    }
    return key.value;
  }

  connectSettings(settings, callback) {
    this._settings = settings;
    this._settingsListeners = Object.values(this._keys).map(key => {
      key.value = this._read(settings, key);
      return settings.connect(`changed::${key.name}`, () => {
        key.value = this._read(settings, key);
        callback?.(key.name, key.value);
      });
    });
  }

  disconnectSettings() {
    for (const id of this._settingsListeners)
      this._settings.disconnect(id);
    this._settingsListeners = [];
  }
}
