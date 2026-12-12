// A minimal tray icon (StatusNotifierItem), like the ones apps such as
// Claude or Slack put in the top bar, so tests can check how Fluid Glass
// lays them out. Run with: gjs -m fake-tray-icon.js <icon-name>
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const iconName = ARGV[0] || 'view-refresh-symbolic';
// Some apps (Electron ones such as Claude) also send a label, often blank.
const label = ARGV[1] ?? '';
// Electron apps give an image in a folder of their own instead of a theme icon.
const themePath = ARGV[2] ?? '';
// 'Passive': registered but hidden, like Ubuntu's update notifier when idle.
const status = ARGV[3] || 'Active';
const XML = `<node><interface name="org.kde.StatusNotifierItem">
  <property name="Category" type="s" access="read"/>
  <property name="Id" type="s" access="read"/>
  <property name="Title" type="s" access="read"/>
  <property name="Status" type="s" access="read"/>
  <property name="IconName" type="s" access="read"/>
  <property name="IconThemePath" type="s" access="read"/>
  <property name="Menu" type="o" access="read"/>
  <property name="ItemIsMenu" type="b" access="read"/>
  <property name="XAyatanaLabel" type="s" access="read"/>
  <method name="Activate"><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
</interface></node>`;
const props = {
    Category: new GLib.Variant('s', 'ApplicationStatus'),
    Id: new GLib.Variant('s', `fake-${iconName}`),
    Title: new GLib.Variant('s', 'Fake tray icon'),
    Status: new GLib.Variant('s', status),
    IconName: new GLib.Variant('s', iconName),
    IconThemePath: new GLib.Variant('s', themePath),
    Menu: new GLib.Variant('o', '/NO_DBUSMENU'),
    ItemIsMenu: new GLib.Variant('b', false),
    XAyatanaLabel: new GLib.Variant('s', label),
};
const bus = Gio.DBus.session;
const info = Gio.DBusNodeInfo.new_for_xml(XML).interfaces[0];
bus.register_object('/StatusNotifierItem', info,
    (_c, _s, _p, _i, _m, _a, inv) => inv.return_value(null),
    (_c, _s, _p, _i, name) => props[name] ?? null, null);
const name = `org.kde.StatusNotifierItem-${new Gio.Credentials().get_unix_pid()}-1`;
Gio.bus_own_name_on_connection(bus, name, Gio.BusNameOwnerFlags.NONE, () => {
    const tryRegister = () => {
        bus.call('org.kde.StatusNotifierWatcher', '/StatusNotifierWatcher', 'org.kde.StatusNotifierWatcher',
            'RegisterStatusNotifierItem', new GLib.Variant('(s)', [name]), null, Gio.DBusCallFlags.NONE, -1, null,
            (c, res) => {
                try {
                    c.call_finish(res);
                } catch (_e) {
                    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => { tryRegister(); return GLib.SOURCE_REMOVE; });
                }
            });
    };
    tryRegister();
}, null);
new GLib.MainLoop(null, false).run();
