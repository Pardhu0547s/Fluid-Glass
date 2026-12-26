// GNOME's airplane mode service, shared by the network and Bluetooth services.
import Gio from 'gi://Gio';

import { RFKILL_NAME, RFKILL_PATH } from '../../core/dbusNames.js';

const RfkillProxy = Gio.DBusProxy.makeProxyWrapper(`
<node><interface name="${RFKILL_NAME}">
  <property name="AirplaneMode" type="b" access="readwrite"/>
  <property name="HasAirplaneMode" type="b" access="read"/>
  <property name="BluetoothAirplaneMode" type="b" access="readwrite"/>
  <property name="BluetoothHasAirplaneMode" type="b" access="read"/>
</interface></node>`);

// Gives `service` its _rfkill proxy, and emits 'changed' on it when airplane
// mode changes. The service disconnects _rfkillId when it is destroyed.
export function connectRfkill(service) {
    new RfkillProxy(Gio.DBus.session, RFKILL_NAME, RFKILL_PATH, (proxy, error) => {
        if (error || service._destroyed)
            return;
        service._rfkill = proxy;
        service._rfkillId = proxy.connect('g-properties-changed', () => service.emit('changed'));
        service.emit('changed');
    });
}
