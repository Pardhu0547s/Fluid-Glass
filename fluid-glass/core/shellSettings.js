import Gio from 'gi://Gio';
import { reportError } from './log.js';

const UUID = 'fluid-glass@pardhu0547s.github.io';

// Settings that are not on every system: null when their schema is missing.
export function lookupOptionalSettings(schemaId) {
    try {
        const source = Gio.SettingsSchemaSource.get_default();
        const schema = source?.lookup(schemaId, true);
        if (schema)
            return new Gio.Settings({settings_schema: schema});
    } catch (e) {
        reportError('core/shellSettings.js lookupOptionalSettings', e);
    }
    return null;
}

// Whether the user has turned Fluid Glass off. GNOME also calls disable() for
// a moment when another extension is turned off; that is not meant here.
export function isTurnedOff() {
    const shell = lookupOptionalSettings('org.gnome.shell');
    if (!shell)
        return false;
    return shell.get_boolean('disable-user-extensions') ||
        shell.get_strv('disabled-extensions').includes(UUID) ||
        !shell.get_strv('enabled-extensions').includes(UUID);
}
