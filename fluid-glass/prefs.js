import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {getUserGreeterPrefsPath, resolveAccentColor} from './core/distroColors.js';
import {exportGreeterSnapshot} from './login/greeterSync.js';
import {PRESETS, applyPreset, setOnAllSurfaces} from './core/presets.js';
import {getDesktopLook, setDesktopLook, isMacLookInstalled} from './theme/desktopLook.js';
import { log, reportError } from './core/log.js';

const EXTENSION_UUID = 'fluid-glass@pardhu0547s.github.io';

// The login-screen sync script as `./install.sh` installs it: owned by root
// and not writable by anyone else. The copy in the user's own extension
// folder is never run as root, since any program the user runs could change
// it while the password prompt is up. Builds from extensions.gnome.org do not
// include the script at all, so the Sync Login Screen row is then left out.
const SYSTEM_SYNC_SCRIPT = `/usr/share/gnome-shell/extensions/${EXTENSION_UUID}/login/sync-gdm.sh`;

function systemSyncScript() {
    try {
        const info = Gio.File.new_for_path(SYSTEM_SYNC_SCRIPT).query_info(
            'standard::type,unix::uid,unix::mode', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        const rootOnly = info.get_attribute_uint32('unix::uid') === 0 &&
            (info.get_attribute_uint32('unix::mode') & 0o022) === 0;
        return info.get_file_type() === Gio.FileType.REGULAR && rootOnly ? SYSTEM_SYNC_SCRIPT : null;
    } catch {
        // Expected when the login screen sync was never installed.
        return null;
    }
}

const SCHEMA_MASTER = 'org.gnome.shell.extensions.fluid-glass';
const SCHEMA_TOPBAR = 'org.gnome.shell.extensions.fluid-glass.topbar';
const SCHEMA_GLASS = 'org.gnome.shell.extensions.fluid-glass.glass';
const SCHEMA_DOCK = 'org.gnome.shell.extensions.fluid-glass.dock';


const ACCENT_COLORS = [
    ['Auto (Distro Default)', 'auto'],
    ['Blue', '#007aff'],
    ['Purple', '#af52de'],
    ['Green', '#34c759'],
    ['Orange', '#ff9500'],
    ['Red', '#ff3b30'],
    ['Graphite', '#545458'],
];

const DISTRO_ICONS_SYMBOLIC = [
    { id: 'fedora-logo-symbolic', name: 'Fedora' },
    { id: 'arch-logo-symbolic', name: 'Arch Linux' },
    { id: 'debian-logo-symbolic', name: 'Debian' },
    { id: 'ubuntu-logo-symbolic', name: 'Ubuntu' },
    { id: 'pop-os-logo-symbolic', name: 'Pop!_OS' },
    { id: 'manjaro-logo-symbolic', name: 'Manjaro' },
    { id: 'opensuse-logo-symbolic', name: 'openSUSE' },
    { id: 'tux-logo-symbolic', name: 'Linux Tux' },
    { id: 'nixos-logo-symbolic', name: 'NixOS' },
    { id: 'cachyos-logo-symbolic', name: 'CachyOS' },
    { id: 'endeavouros_logo-symbolic', name: 'EndeavourOS' },
    { id: 'redhat-logo-symbolic', name: 'Red Hat' },
    { id: 'centos-logo-symbolic', name: 'CentOS' },
    { id: 'rockylinux-logo-symbolic', name: 'Rocky Linux' },
    { id: 'almalinux-logo-symbolic', name: 'AlmaLinux' },
    { id: 'kali-linux-logo-symbolic', name: 'Kali Linux' },
    { id: 'gentoo-logo-symbolic', name: 'Gentoo' },
    { id: 'void-logo-symbolic', name: 'Void Linux' },
    { id: 'zorin-logo-symbolic', name: 'Zorin OS' },
    { id: 'nobara-logo-symbolic', name: 'Nobara' },
    { id: 'steam-deck-logo-symbolic', name: 'Steam Deck' },
    { id: 'ublue-logo-symbolic', name: 'Universal Blue' },
    { id: 'solus-logo-symbolic', name: 'Solus' },
    { id: 'raspbian-logo-symbolic', name: 'Raspberry Pi' },
    { id: 'pureos-logo-symbolic', name: 'PureOS' },
    { id: 'budgie-logo-symbolic', name: 'Budgie' },
    { id: 'garuda-logo-symbolic', name: 'Garuda' },
    { id: 'asahilinux-logo-symbolic', name: 'Asahi Linux' },
    { id: 'mx-logo-symbolic', name: 'MX Linux' },
    { id: 'freebsd-logo-symbolic', name: 'FreeBSD' },
    { id: 'voyager-logo-symbolic', name: 'Voyager' },
    { id: 'shastraos-logo-symbolic', name: 'Shastra OS' },
];

const DISTRO_ICONS_COLOURED = [
    { id: 'fedora-logo', name: 'Fedora' },
    { id: 'arch-logo', name: 'Arch Linux' },
    { id: 'debian-logo', name: 'Debian' },
    { id: 'ubuntu-logo', name: 'Ubuntu' },
    { id: 'pop-os-logo', name: 'Pop!_OS' },
    { id: 'manjaro-logo', name: 'Manjaro' },
    { id: 'opensuse-logo', name: 'openSUSE' },
    { id: 'tux-logo', name: 'Linux Tux' },
    { id: 'nixos-logo', name: 'NixOS' },
    { id: 'cachyos-logo', name: 'CachyOS' },
    { id: 'endeavouros_logo', name: 'EndeavourOS' },
    { id: 'redhat-logo', name: 'Red Hat' },
    { id: 'centos-logo', name: 'CentOS' },
    { id: 'rockylinux-logo', name: 'Rocky Linux' },
    { id: 'almalinux-logo', name: 'AlmaLinux' },
    { id: 'kali-linux-logo', name: 'Kali Linux' },
    { id: 'gentoo-logo', name: 'Gentoo' },
    { id: 'void-logo', name: 'Void Linux' },
    { id: 'zorin-logo', name: 'Zorin OS' },
    { id: 'bazzite-logo', name: 'Bazzite' },
    { id: 'steam-deck-logo', name: 'Steam Deck' },
    { id: 'steam-deck-le-logo', name: 'Steam Deck LE' },
    { id: 'ublue-logo', name: 'Universal Blue' },
    { id: 'solus-logo', name: 'Solus' },
    { id: 'gnome-logo', name: 'GNOME' },
    { id: 'clear-linux-logo', name: 'Clear Linux' },
    { id: 'vanilla-logo', name: 'Vanilla OS' },
    { id: 'freebsd-logo', name: 'FreeBSD' },
    { id: 'openbsd-logo', name: 'OpenBSD' },
    { id: 'netbsd-logo', name: 'NetBSD' },
    { id: 'asahilinux-logo', name: 'Asahi Linux' },
    { id: 'shastraos-logo', name: 'Shastra OS' },
];

export default class FluidGlassPreferences extends ExtensionPreferences {
    _tryGetSettings(schemaId) {
        try {
            return this.getSettings(schemaId);
        } catch (_e) {
            try {
                const schemaDir = this.dir.get_child('schemas');
                const source = Gio.SettingsSchemaSource.new_from_directory(
                    schemaDir.get_path(),
                    Gio.SettingsSchemaSource.get_default(),
                    false
                );
                const schema = source.lookup(schemaId, true);
                if (schema)
                    return new Gio.Settings({ settings_schema: schema });
            } catch (e) {
                reportError('prefs.js:105', e);
            }
        }
        return null;
    }

    fillPreferencesWindow(window) {
        window.set_default_size(720, 780);
        window.set_search_enabled(true);

        const display = Gdk.Display.get_default();
        if (display) {
            try {
                const iconTheme = Gtk.IconTheme.get_for_display(display);
                const iconsPath = this.dir.get_child('icons').get_path();
                iconTheme.add_search_path(iconsPath);
                const distrosPath = this.dir.get_child('icons').get_child('distros').get_path();
                iconTheme.add_search_path(distrosPath);
            } catch (e) {
                reportError('prefs.js:126', e);
            }
            this._installCss(display);
        }

        this.sMaster = this._tryGetSettings(SCHEMA_MASTER);
        this.sTopbar = this._tryGetSettings(SCHEMA_TOPBAR);
        this.sGlass = this._tryGetSettings(SCHEMA_GLASS);
        this.sDock = this._tryGetSettings(SCHEMA_DOCK);

        this._syncLoginScreen();
        window.connect('close-request', () => {
            this._syncLoginScreen();
            return false;
        });

        // Four pages: everyday choices first, fine-tuning on Advanced.
        const addPage = (name, title, icon) => {
            const page = new Adw.PreferencesPage({name, title, icon_name: icon});
            window.add(page);
            return page;
        };
        this._pages = {
            general: addPage('general', _('General'), 'fluid-glass-symbolic'),
            topbar: addPage('topbar', _('Top Bar'), 'open-menu-symbolic'),
            dock: addPage('dock', _('Dock & Apps'), 'dock-bottom-symbolic'),
            advanced: addPage('advanced', _('Advanced'), 'preferences-other-symbolic'),
        };

        this._buildPresetsPage(window);
        this._buildTopBarPage(window);
        this._buildControlCenterPage(window);
        this._buildGlassPage(window);
        this._buildLogoIconPicker(this._pages.topbar);
        this._buildDockPage(window);
        this._buildAppGridPage(window);
        this._pages.advanced.add(this._maintenanceGroup);
        this._buildAboutPage(window);
    }

    _installCss(display) {
        const css = `
            .fg-swatch,
            button.fg-swatch,
            button.fg-swatch:hover,
            button.fg-swatch:active,
            button.fg-swatch:checked {
                min-width: 24px;
                min-height: 24px;
                padding: 0;
                margin: 0;
                border-radius: 9999px;
                border: 1px solid alpha(black, 0.20);
                box-shadow: inset 0 1px 0 0 alpha(white, 0.28),
                            0 0 0 1px alpha(white, 0.14);
            }
            button.fg-swatch:hover {
                box-shadow: inset 0 1px 0 0 alpha(white, 0.35),
                            0 0 0 2px alpha(@window_fg_color, 0.25);
            }
            .fg-swatch:checked,
            button.fg-swatch:checked {
                outline: 2px solid @window_fg_color;
                outline-offset: 2px;
            }
            .fg-swatch-0,
            button.fg-swatch-0,
            button.fg-swatch-0:hover,
            button.fg-swatch-0:active,
            button.fg-swatch-0:checked {
                background-image: linear-gradient(135deg, #007aff 0%, #ff9500 50%, #34c759 100%);
                background-color: transparent;
            }
            ${ACCENT_COLORS.slice(1).map((c, i) => `
            .fg-swatch-${i + 1},
            button.fg-swatch-${i + 1},
            button.fg-swatch-${i + 1}:hover,
            button.fg-swatch-${i + 1}:active,
            button.fg-swatch-${i + 1}:checked {
                background-image: none;
                background-color: ${c[1]};
            }`).join('\n')}
            .fg-scale,
            scale.fg-scale {
                min-width: 230px;
            }
            scale.fg-scale > trough {
                min-width: 150px;
                min-height: 6px;
            }
            scale.fg-scale > value {
                min-width: 38px;
                font-variant-numeric: tabular-nums;
                margin-right: 12px;
            }
            .fg-hero-title { font-size: 22pt; font-weight: 800; }
        `;
        try {
            const provider = new Gtk.CssProvider();
            if (provider.load_from_string)
                provider.load_from_string(css);
            else
                provider.load_from_data(css, -1);
            Gtk.StyleContext.add_provider_for_display(
                display, provider, Gtk.STYLE_PROVIDER_PRIORITY_USER + 1);
        } catch (e) {
            reportError('prefs.js:228', e);
        }
    }

    _hasKey(settings, key) {
        try {
            return !!settings && settings.settings_schema.has_key(key);
        } catch (_e) {
            return false;
        }
    }

    // Desktop: the glass widgets (off by default) and the glass clock.
    _buildDesktopGroup(page) {
        const s = this.sGlass;
        const group = new Adw.PreferencesGroup({
            title: _('Desktop'),
            description: _('Glass widgets and a clock on the wallpaper'),
        });
        page.add(group);

        const widgetsRow = new Adw.ExpanderRow({
            title: _('Desktop Widgets'),
            subtitle: _('Weather, Up Next and Now Playing on the desktop; drag them to move'),
            show_enable_switch: true,
        });
        s.bind('enable-desktop-widgets', widgetsRow, 'enable-expansion', Gio.SettingsBindFlags.DEFAULT);
        group.add(widgetsRow);

        const widgets = [
            ['weather', _('Weather')],
            ['events', _('Up Next')],
            ['media', _('Now Playing')],
        ];
        for (const [id, title] of widgets) {
            const row = new Adw.SwitchRow({title, active: s.get_strv('desktop-widgets').includes(id)});
            row.connect('notify::active', r => {
                const chosen = s.get_strv('desktop-widgets').filter(w => w !== id);
                if (r.get_active())
                    chosen.push(id);
                // Keep the widgets in their usual order.
                s.set_strv('desktop-widgets', widgets.map(([w]) => w).filter(w => chosen.includes(w)));
            });
            widgetsRow.add_row(row);
        }

        if (this._hasKey(s, 'desktop-widgets-position')) {
            const places = [
                ['top-left', _('Top Left')],
                ['top-right', _('Top Right')],
                ['bottom-left', _('Bottom Left')],
                ['bottom-right', _('Bottom Right')],
                ['center', _('Center')],
            ];
            const posRow = new Adw.ComboRow({
                title: _('Position'),
                model: Gtk.StringList.new(places.map(([, label]) => label)),
                selected: Math.max(0, places.findIndex(([v]) => v === s.get_string('desktop-widgets-position'))),
            });
            posRow.connect('notify::selected', r => s.set_string('desktop-widgets-position', places[r.get_selected()][0]));
            widgetsRow.add_row(posRow);
        }

        this._switchRow(group, s, 'enable-glass-clock',
            _('Glass Clock'), _('A clock with glass digits on the desktop'));
    }

    _switchRow(group, settings, key, title, subtitle) {
        if (!this._hasKey(settings, key))
            return null;
        const row = new Adw.SwitchRow({title, subtitle});
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(row);
        return row;
    }

    _scaleRow(group, {title, subtitle, min, max, step, digits, value, onChange}) {
        const row = new Adw.ActionRow({title, subtitle});
        const scale = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, min, max, step);
        scale.set_draw_value(true);
        scale.set_value_pos(Gtk.PositionType.LEFT);
        scale.set_digits(digits);
        scale.set_valign(Gtk.Align.CENTER);
        scale.set_hexpand(false);
        scale.set_size_request(230, -1);
        scale.add_css_class('fg-scale');
        scale.set_value(value);
        scale.connect('value-changed', s => onChange(s.get_value()));
        row.add_suffix(scale);
        group.add(row);
        return row;
    }

    _buildPresetsPage(window) {
        const page = this._pages.general;

        // Desktop look: the whole desktop as macOS (Fluid Glass GTK theme,
        // MacTahoe icons) or as Ubuntu (Yaru). The glass top bar, dock and
        // menus stay either way.
        const groupLook = new Adw.PreferencesGroup({
            title: _('Look'),
        });
        page.add(groupLook);
        const lookRow = new Adw.ComboRow({
            title: _('Desktop Style'),
            subtitle: isMacLookInstalled()
                ? _('Switch apps and icons between macOS and Ubuntu (reopen apps to see it)')
                : _('Ubuntu only: run ./install.sh to add the macOS look'),
            model: Gtk.StringList.new([_('macOS'), _('Ubuntu')]),
        });
        const looks = ['mac', 'ubuntu'];
        let settingLook = false;
        const showLook = () => {
            settingLook = true;
            lookRow.selected = looks.indexOf(getDesktopLook());
            settingLook = false;
        };
        showLook();
        lookRow.connect('notify::selected', () => {
            if (settingLook)
                return;
            try {
                setDesktopLook(looks[lookRow.selected]);
            } catch (e) {
                window.add_toast?.(new Adw.Toast({title: e.message, timeout: 6}));
                showLook();
            }
        });
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        const ifaceId = iface.connect('changed::gtk-theme', showLook);
        window.connect('close-request', () => {
            iface.disconnect(ifaceId);
            return false;
        });
        groupLook.add(lookRow);

        const presetIds = PRESETS.map(p => p.id);
        const presetRow = new Adw.ComboRow({
            title: _('Preset'),
            subtitle: _('Sets blur, tint and accent on every glass surface at once'),
            model: Gtk.StringList.new([...PRESETS.map(p => _(p.title)), _('Custom')]),
        });
        const showPreset = () => {
            const i = presetIds.indexOf(this.sMaster?.get_string('glass-preset') ?? '');
            presetRow.selected = i >= 0 ? i : PRESETS.length;
        };
        showPreset();
        presetRow.connect('notify::selected', () => {
            const id = presetIds[presetRow.selected];
            if (id && id !== this.sMaster?.get_string('glass-preset'))
                this._applyPreset(id);
        });
        groupLook.add(presetRow);

        const rowAcc = new Adw.ActionRow({
            title: _('Accent Color'),
            subtitle: _('Used for active toggles and highlights'),
        });
        groupLook.add(rowAcc);

        const boxColors = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 8,
            valign: Gtk.Align.CENTER,
            margin_start: 10,
        });
        const currentAccent = (this.sMaster?.get_string('accent-color') ?? 'auto').toLowerCase();
        let firstSwatch = null;
        ACCENT_COLORS.forEach(([name, hex], i) => {
            const tip = hex === 'auto'
                ? _('Auto (Fedora Blue, Ubuntu Orange, Manjaro Green)')
                : _(name);
            const btn = new Gtk.ToggleButton({
                tooltip_text: tip,
                valign: Gtk.Align.CENTER,
                halign: Gtk.Align.CENTER,
                width_request: 24,
                height_request: 24,
                css_classes: ['fg-swatch', `fg-swatch-${i}`],
            });
            if (firstSwatch)
                btn.set_group(firstSwatch);
            else
                firstSwatch = btn;
            const isMatch = (hex === currentAccent) || (hex === 'auto' && (currentAccent === 'auto' || currentAccent === '' || currentAccent === 'system'));
            btn.set_active(isMatch);
            btn.connect('toggled', b => {
                if (b.get_active())
                    this._setAccentColor(hex);
            });
            boxColors.append(btn);
        });
        rowAcc.add_suffix(boxColors);

        const updateAccentSubtitle = () => {
            const val = (this.sMaster?.get_string('accent-color') ?? 'auto').toLowerCase();
            if (val === 'auto' || val === '' || val === 'system') {
                const resolved = resolveAccentColor(this.sMaster, this.sTopbar);
                rowAcc.set_subtitle(_('Auto: %s (matches OS / distro theme)').format(resolved));
            } else {
                rowAcc.set_subtitle(_('Custom accent: %s').format(val));
            }
        };
        updateAccentSubtitle();
        if (this.sMaster)
            this.sMaster.connect('changed::accent-color', updateAccentSubtitle);
        if (this.sTopbar)
            this.sTopbar.connect('changed::system-menu-icon', updateAccentSubtitle);

        if (this.sGlass) {
            this._switchRow(groupLook, this.sGlass, 'glass-dark',
                _('Dark Glass'),
                _('Dark, frosted glass behind text so it reads on any wallpaper. Off: clear glass'));
            this._switchRow(groupLook, this.sGlass, 'menu-tiles',
                _('Separate Menu Tiles'),
                _('Top-bar menus as separate glass tiles. Off: one glass sheet per menu'));
        }

        if (this.sMaster) {
            const groupSub = new Adw.PreferencesGroup({
                title: _('Parts'),
                description: _('Turn whole parts of Fluid Glass on or off'),
            });
            page.add(groupSub);

            this._switchRow(groupSub, this.sMaster, 'enable-dock',
                _('Dock'), _('Magnifying dock with a liquid glass backdrop'));
            this._switchRow(groupSub, this.sMaster, 'enable-glass-shaders',
                _('Liquid Glass Shaders'), _('Real-time blur, refraction and specular rims'));
            this._switchRow(groupSub, this.sMaster, 'enable-topbar',
                _('Menu Bar'), _('macOS-style top bar with logo, app name and clock'));
            this._switchRow(groupSub, this.sMaster, 'enable-control-center',
                _('Control Center'), _('Tahoe-style floating glass modules'));
        }

        if (this.sGlass && this._hasKey(this.sGlass, 'enable-desktop-widgets'))
            this._buildDesktopGroup(page);

        const groupActions = new Adw.PreferencesGroup({title: _('Maintenance')});
        this._maintenanceGroup = groupActions;

        const reloadRow = new Adw.ActionRow({
            title: _('Reload Extension'),
            subtitle: _('Apply low-level compositor changes'),
        });
        const reloadBtn = new Gtk.Button({
            label: _('Reload'),
            valign: Gtk.Align.CENTER,
        });
        reloadBtn.connect('clicked', () => {
            try {
                GLib.spawn_command_line_async(
                    `sh -c "gnome-extensions disable ${EXTENSION_UUID}; sleep 1; gnome-extensions enable ${EXTENSION_UUID}"`);
            } catch (err) {
                log.error('Failed to reload:', err);
            }
        });
        reloadRow.add_suffix(reloadBtn);
        groupActions.add(reloadRow);

        if (!systemSyncScript())
            return;
        const syncGreeterRow = new Adw.ActionRow({
            title: _('Sync Login Screen'),
            subtitle: _('Match GDM login screen theme, icons, logo, top bar and liquid glass'),
        });
        const syncGreeterBtn = new Gtk.Button({
            label: _('Sync Now'),
            valign: Gtk.Align.CENTER,
        });
        syncGreeterBtn.connect('clicked', () => {
            this._syncLoginScreenPrivileged(window, syncGreeterBtn);
        });
        syncGreeterRow.add_suffix(syncGreeterBtn);
        groupActions.add(syncGreeterRow);
    }

    _buildGlassPage(window) {
        const page = this._pages.advanced;

        if (this.sGlass) {
            const groupShaders = new Adw.PreferencesGroup({
                title: _('Glass Material'),
                description: _('Fine-tuning; a preset on the General page sets all of these'),
            });
            page.add(groupShaders);

            const setAll = (property, value) => setOnAllSurfaces(this.sGlass, property, value);

            this._scaleRow(groupShaders, {
                title: _('Blur Radius'),
                subtitle: _('Backdrop blur strength (px)'),
                min: 0, max: 32, step: 1, digits: 0,
                value: this.sGlass.get_int('dock-blur-radius'),
                onChange: v => setAll('blur-radius', Math.round(v)),
            });
            this._scaleRow(groupShaders, {
                title: _('Tint Strength'),
                subtitle: _('Amount of white frost in the glass'),
                min: 0.04, max: 0.35, step: 0.01, digits: 2,
                value: this.sGlass.get_double('dock-tint-strength') || 0.12,
                onChange: v => setAll('tint-strength', Number(v.toFixed(2))),
            });
            this._scaleRow(groupShaders, {
                title: _('Saturation'),
                subtitle: _('Vibrancy of colors seen through the glass'),
                min: 1.0, max: 2.0, step: 0.05, digits: 2,
                value: this.sGlass.get_double('dock-saturation') || 1.5,
                onChange: v => setAll('saturation', Number(v.toFixed(2))),
            });
            this._scaleRow(groupShaders, {
                title: _('Menu Frost'),
                subtitle: _('Frost behind menus so their text stays readable over busy windows (0 = clear)'),
                min: 0, max: 1, step: 0.05, digits: 2,
                value: this.sGlass.get_double('glass-menu-frost'),
                onChange: v => this.sGlass.set_double('glass-menu-frost', Number(v.toFixed(2))),
            });
            this._scaleRow(groupShaders, {
                title: _('Legibility'),
                subtitle: _('Tone down bright, busy areas behind the glass so text stays readable'),
                min: 0, max: 1, step: 0.05, digits: 2,
                value: this.sGlass.get_double('glass-legibility'),
                onChange: v => this.sGlass.set_double('glass-legibility', Number(v.toFixed(2))),
            });
            this._scaleRow(groupShaders, {
                title: _('Blur Text Behind Glass'),
                subtitle: _('When text shows through a menu or panel, frost it (0 = off)'),
                min: 0, max: 1, step: 0.05, digits: 2,
                value: this.sGlass.get_double('glass-text-blur'),
                onChange: v => this.sGlass.set_double('glass-text-blur', Number(v.toFixed(2))),
            });
            this._scaleRow(groupShaders, {
                title: _('Corner Radius'),
                subtitle: _('Roundness of glass surfaces (px)'),
                min: 14, max: 36, step: 1, digits: 0,
                value: this.sGlass.get_double('dock-corner-radius') || 26.0,
                onChange: v => setAll('corner-radius', Math.round(v)),
            });

            if (this._hasKey(this.sGlass, 'panel-menu-enable-adaptive-text-color')) {
                const adaptiveRow = new Adw.SwitchRow({
                    title: _('Adaptive Text Color'),
                    subtitle: _('Automatically switch text and icons between dark and light based on the background behind glass'),
                    active: this.sGlass.get_boolean('panel-menu-enable-adaptive-text-color'),
                });
                adaptiveRow.connect('notify::active', r => {
                    const enabled = r.get_active();
                    setAll('enable-adaptive-text-color', k => this.sGlass.set_boolean(k, enabled));
                    for (const extra of ['desktop-widget-enable-adaptive-text-color', 'launcher-enable-adaptive-text-color']) {
                        if (this._hasKey(this.sGlass, extra))
                            this.sGlass.set_boolean(extra, enabled);
                    }
                });
                groupShaders.add(adaptiveRow);
            }

            const groupTargets = new Adw.PreferencesGroup({
                title: _('Surfaces'),
                description: _('Where the liquid glass effect is drawn'),
            });
            page.add(groupTargets);

            const targets = [
                ['enable-dock-glass', _('Dock'), null],
                ['enable-extra-menu-glass', _('Panel Menus'), _('Wi-Fi, Bluetooth, Battery and other indicators')],
                ['enable-menu-glass', _('Calendar'), null],
                ['enable-desktop-menu-glass', _('Desktop Context Menu'), null],
                ['enable-notification-glass', _('Notifications'), null],
                ['enable-osd-glass', _('Volume and Brightness OSD'), null],
            ];
            for (const [key, title, subtitle] of targets)
                this._switchRow(groupTargets, this.sGlass, key, title, subtitle);
        }

    }

    _buildControlCenterPage(window) {
        const page = this._pages.topbar;

        if (!this.sTopbar)
            return;

        const groupCC = new Adw.PreferencesGroup({
            title: _('Control Center'),
            description: _('To add, remove or reorder modules, open the Control Center and click “Edit Controls”'),
        });
        page.add(groupCC);

        const modeRow = new Adw.ComboRow({
            title: _('Style'),
            subtitle: _('Tahoe modules or the standard GNOME Quick Settings'),
            model: Gtk.StringList.new([_('Tahoe'), _('GNOME')]),
        });
        modeRow.set_selected(this.sTopbar.get_string('control-center-mode') === 'custom' ? 0 : 1);
        modeRow.connect('notify::selected', () => {
            this.sTopbar.set_string('control-center-mode', modeRow.get_selected() === 0 ? 'custom' : 'native');
        });
        groupCC.add(modeRow);

        const backGlassRow = this._switchRow(groupCC, this.sTopbar, 'control-center-back-glass',
            _('Background Glass Card'),
            _('Wrap all modules in one frosted card instead of floating them'));
        const syncSensitive = () => {
            if (backGlassRow)
                backGlassRow.set_sensitive(modeRow.get_selected() === 0);
        };
        modeRow.connect('notify::selected', syncSensitive);
        syncSensitive();
    }

    _buildDockPage(window) {
        const page = this._pages.dock;

        if (!this.sDock)
            return;

        const groupDock = new Adw.PreferencesGroup({title: _('Dock')});
        page.add(groupDock);

        if (this._hasKey(this.sDock, 'dock-location')) {
            const posRow = new Adw.ComboRow({
                title: _('Position on Screen'),
                subtitle: _('Place the dock at the bottom, left, or right edge'),
                model: Gtk.StringList.new([_('Bottom'), _('Left'), _('Right')]),
            });
            const syncPosRow = () => {
                const loc = this.sDock.get_int('dock-location');
                const target = loc >= 0 && loc <= 2 ? loc : 0;
                if (posRow.get_selected() !== target)
                    posRow.set_selected(target);
            };
            syncPosRow();
            posRow.connect('notify::selected', () => {
                const sel = posRow.get_selected();
                if (sel >= 0 && sel <= 2 && this.sDock.get_int('dock-location') !== sel)
                    this.sDock.set_int('dock-location', sel);
            });
            const locChangedId = this.sDock.connect('changed::dock-location', syncPosRow);
            window.connect('close-request', () => {
                try {
                    this.sDock?.disconnect(locChangedId);
                } catch (_e) {
                    // Expected: the object may already be gone.
                }
                return false;
            });
            groupDock.add(posRow);
        }

        this._scaleRow(groupDock, {
            title: _('Magnification'),
            subtitle: _('Zoom applied to icons under the pointer'),
            min: 0.0, max: 0.60, step: 0.05, digits: 2,
            value: this.sDock.get_double('animation-magnify'),
            onChange: v => this.sDock.set_double('animation-magnify', Number(v.toFixed(2))),
        });
        if (this._hasKey(this.sDock, 'edge-distance')) {
            this._scaleRow(groupDock, {
                title: _('Screen Edge Gap'),
                subtitle: _('Floating distance between the dock and the screen edge'),
                min: 0.35, max: 1.50, step: 0.05, digits: 2,
                value: Math.max(0.35, this.sDock.get_double('edge-distance') || 0.72),
                onChange: v => this.sDock.set_double('edge-distance', Number(v.toFixed(2))),
            });
        }
        const hideRow = this._switchRow(groupDock, this.sDock, 'autohide-dash',
            _('Auto-hide'), _('Slide the dock away when not in use'));
        const dodgeRow = this._switchRow(groupDock, this.sDock, 'autohide-dodge',
            _('Hide Only When Overlapped'), _('Hide only when a window covers the dock'));
        if (hideRow && dodgeRow)
            hideRow.bind_property('active', dodgeRow, 'sensitive', 2 );
    }

    _buildAppGridPage(window) {
        const page = this._pages.dock;

        if (!this.sGlass)
            return;

        const groupLw = new Adw.PreferencesGroup({
            title: _('Applications Window'),
            description: _('The floating glass window that replaces the app grid (Super+A)'),
        });
        page.add(groupLw);

        this._switchRow(groupLw, this.sGlass, 'enable-launchwindow',
            _('Use the Applications Window'),
            _('Off: GNOME’s own app grid'));

        const lwModes = ['scroll', 'page', 'list'];
        const lwViewRow = new Adw.ComboRow({
            title: _('Default View Mode'),
            subtitle: _('Scroll grid, horizontal pages, or flowing list view'),
            model: Gtk.StringList.new([
                _('Scroll Grid View'),
                _('Page View'),
                _('Flowing List View'),
            ]),
        });
        const curViewIdx = lwModes.indexOf(this.sGlass.get_string('launchwindow-view-mode'));
        lwViewRow.set_selected(curViewIdx >= 0 ? curViewIdx : 0);
        lwViewRow.connect('notify::selected', r => {
            this.sGlass.set_string('launchwindow-view-mode', lwModes[r.get_selected()] || 'page');
        });
        groupLw.add(lwViewRow);

        const lwSortRow = new Adw.ComboRow({
            title: _('Sort Order'),
            subtitle: _('Order of applications inside LaunchWindow'),
            model: Gtk.StringList.new([
                _('Custom Order (Drag and Drop)'),
                _('Alphabetical (A-Z)'),
                _('Most Used'),
            ]),
        });
        lwSortRow.set_selected(this.sGlass.get_int('launchwindow-sort-mode'));
        lwSortRow.connect('notify::selected', r => {
            this.sGlass.set_int('launchwindow-sort-mode', r.get_selected());
        });
        groupLw.add(lwSortRow);

        this._switchRow(groupLw, this.sGlass, 'launchwindow-show-categories',
            _('Show Category Folder Chips'),
            _('Display All Apps and folder category pills below the search bar'));

        const groupLwSize = new Adw.PreferencesGroup({title: _('Applications Window Size and Glass')});
        this._pages.advanced.add(groupLwSize);
        this._scaleRow(groupLwSize, {
            title: _('Columns'),
            subtitle: _('0 = automatic'),
            min: 0, max: 10, step: 1, digits: 0,
            value: this.sGlass.get_int('launchwindow-columns'),
            onChange: v => this.sGlass.set_int('launchwindow-columns', Math.round(v)),
        });

        this._scaleRow(groupLwSize, {
            title: _('Rows per Page (Page View)'),
            subtitle: _('0 = automatic'),
            min: 0, max: 8, step: 1, digits: 0,
            value: this.sGlass.get_int('launchwindow-rows'),
            onChange: v => this.sGlass.set_int('launchwindow-rows', Math.round(v)),
        });

        this._scaleRow(groupLwSize, {
            title: _('Window Width (%)'),
            subtitle: _('Percentage of screen width'),
            min: 50, max: 90, step: 2, digits: 0,
            value: this.sGlass.get_int('launchwindow-width-scale'),
            onChange: v => this.sGlass.set_int('launchwindow-width-scale', Math.round(v)),
        });

        this._scaleRow(groupLwSize, {
            title: _('Window Height (%)'),
            subtitle: _('Percentage of screen height'),
            min: 50, max: 90, step: 2, digits: 0,
            value: this.sGlass.get_int('launchwindow-height-scale'),
            onChange: v => this.sGlass.set_int('launchwindow-height-scale', Math.round(v)),
        });

        this._scaleRow(groupLwSize, {
            title: _('Blur'),
            subtitle: _('Blur behind the window (0 = clear glass)'),
            min: 0, max: 64, step: 2, digits: 0,
            value: this.sGlass.get_int('launchwindow-blur-radius'),
            onChange: v => this.sGlass.set_int('launchwindow-blur-radius', Math.round(v)),
        });

        this._scaleRow(groupLwSize, {
            title: _('Glass Tint Strength'),
            subtitle: _('Dark glass tint contrast behind app labels'),
            min: 0.0, max: 0.85, step: 0.02, digits: 2,
            value: this.sGlass.get_double('launchwindow-tint-strength'),
            onChange: v => this.sGlass.set_double('launchwindow-tint-strength', v),
        });

        const groupBg = new Adw.PreferencesGroup({
            title: _('Overview Background'),
            description: _('Blurred wallpaper behind the Overview and workspace switching'),
        });
        this._pages.advanced.add(groupBg);

        this._switchRow(groupBg, this.sGlass, 'app-grid-wallpaper-bg',
            _('Show Wallpaper Background'),
            _('Replace flat dark overview background with your blurred desktop wallpaper'));

        this._scaleRow(groupBg, {
            title: _('Wallpaper Blur'),
            subtitle: _('Blur sigma applied to the overview wallpaper'),
            min: 0, max: 100, step: 2, digits: 0,
            value: this.sGlass.get_int('app-grid-bg-blur'),
            onChange: v => this.sGlass.set_int('app-grid-bg-blur', Math.round(v)),
        });

        this._scaleRow(groupBg, {
            title: _('Wallpaper Brightness'),
            subtitle: _('Brightness of the blurred overview wallpaper'),
            min: 0.2, max: 1.0, step: 0.05, digits: 2,
            value: this.sGlass.get_double('app-grid-bg-brightness'),
            onChange: v => this.sGlass.set_double('app-grid-bg-brightness', v),
        });
    }

    _buildTopBarPage(window) {
        const page = this._pages.topbar;

        if (!this.sTopbar)
            return;

        const groupBar = new Adw.PreferencesGroup({title: _('Layout')});
        this._switchRow(groupBar, this.sTopbar, 'show-system-menu',
            _('System Logo Menu'), _('Logo menu on the far left'));
        this._switchRow(groupBar, this.sTopbar, 'show-active-app',
            _('Active App Name'), _('Focused app title next to the logo'));
        this._switchRow(groupBar, this.sTopbar, 'notification-center-enabled',
            _('Notification Center'), _('Open widgets and notifications from the clock when it is on the right'));
        this._switchRow(groupBar, this.sTopbar, 'fullscreen-reveal',
            _('Reveal in Fullscreen'), _('Show the bar when the pointer hits the top edge'));

        const groupClock = new Adw.PreferencesGroup({title: _('Clock')});
        page.add(groupClock);
        this._switchRow(groupClock, this.sTopbar, 'clock-on-right',
            _('Clock on Right'), _('On: macOS style, opens the Notification Center. Off: clock in the centre, opens the calendar and notifications, like Ubuntu'));
        this._switchRow(groupClock, this.sTopbar, 'clock-show-weekday',
            _('Show Weekday'), null);
        this._switchRow(groupClock, this.sTopbar, 'clock-show-seconds',
            _('Show Seconds'), null);
        page.add(groupBar);

        if (this._hasKey(this.sTopbar, 'app-menu-min-width')) {
            const groupApps = new Adw.PreferencesGroup({
                title: _('Other Apps’ Menus'),
                description: _('Menus from other extensions and tray icons; they grow to fit what they show'),
            });
            page.add(groupApps);
            this._scaleRow(groupApps, {
                title: _('Minimum Width'),
                subtitle: _('px'),
                min: 180, max: 600, step: 10, digits: 0,
                value: this.sTopbar.get_int('app-menu-min-width'),
                onChange: v => this.sTopbar.set_int('app-menu-min-width', Math.round(v)),
            });
            this._scaleRow(groupApps, {
                title: _('Text Size'),
                subtitle: _('pt'),
                min: 7, max: 14, step: 0.5, digits: 1,
                value: this.sTopbar.get_double('app-menu-font-size'),
                onChange: v => this.sTopbar.set_double('app-menu-font-size', Number(v.toFixed(1))),
            });
        }
    }

    _formatLogoSubtitle(val) {
        if (!val)
            return _('System Default (Auto-detected)');
        const sym = DISTRO_ICONS_SYMBOLIC.find(d => d.id === val);
        if (sym)
            return `${sym.name} (Symbolic)`;
        const col = DISTRO_ICONS_COLOURED.find(d => d.id === val);
        if (col)
            return `${col.name} (Coloured)`;
        return val;
    }

    _updateLogoPreview(img, val) {
        if (!val) {
            img.set_from_icon_name('start-here-symbolic');
        } else if (val.startsWith('/') || val.startsWith('~') || val.startsWith('file:')) {
            const path = val.startsWith('~')
                ? GLib.build_filenamev([GLib.get_home_dir(), val.slice(1)])
                : (val.startsWith('file://') ? val.slice(7) : val);
            const file = Gio.File.new_for_path(path);
            img.set_from_gicon(Gio.FileIcon.new(file));
        } else {
            const cleanName = val.endsWith('.svg') ? val.slice(0, -4) : val;
            const iconsDir = this.dir.get_child('icons');
            const distrosDir = iconsDir.get_child('distros');
            let distroFile = iconsDir.get_child(`${cleanName}.svg`);
            if (!distroFile.query_exists(null))
                distroFile = distrosDir.get_child(`${cleanName}.svg`);
            if (!distroFile.query_exists(null))
                distroFile = iconsDir.get_child(`${cleanName}-logo-symbolic.svg`);
            if (!distroFile.query_exists(null))
                distroFile = distrosDir.get_child(`${cleanName}-logo-symbolic.svg`);
            if (!distroFile.query_exists(null))
                distroFile = iconsDir.get_child(`${cleanName}-logo.svg`);
            if (!distroFile.query_exists(null))
                distroFile = distrosDir.get_child(`${cleanName}-logo.svg`);

            if (distroFile.query_exists(null)) {
                img.set_from_gicon(Gio.FileIcon.new(distroFile));
            } else {
                img.set_from_icon_name(val);
            }
        }
    }

    _buildLogoIconPicker(page) {
        if (!this.sTopbar)
            return;

        const groupLogo = new Adw.PreferencesGroup({
            title: _('System Menu Logo'),
            description: _('Select an icon from popular Linux distributions or use your system default'),
        });
        page.add(groupLogo);

        const currentVal = this.sTopbar.get_string('system-menu-icon');
        const previewRow = new Adw.ActionRow({
            title: _('Current Logo'),
            subtitle: this._formatLogoSubtitle(currentVal),
        });
        groupLogo.add(previewRow);

        const previewImg = new Gtk.Image({
            pixel_size: 32,
        });
        this._updateLogoPreview(previewImg, currentVal);
        previewRow.add_prefix(previewImg);

        const resetBtn = new Gtk.Button({
            label: _('Reset to Default'),
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        resetBtn.connect('clicked', () => {
            this.sTopbar.set_string('system-menu-icon', '');
        });
        previewRow.add_suffix(resetBtn);

        const allDistroButtons = new Map();

        const updateActiveDistro = (activeId) => {
            for (const [id, b] of allDistroButtons) {
                if (id === activeId)
                    b.add_css_class('suggested-action');
                else
                    b.remove_css_class('suggested-action');
            }
        };

        const expanderSymbolic = new Adw.ExpanderRow({
            title: _('Symbolic Distribution Icons'),
            subtitle: _('Monochrome icons that adapt to top bar text styling'),
        });
        groupLogo.add(expanderSymbolic);

        const symFlow = new Gtk.FlowBox({
            row_spacing: 8,
            column_spacing: 8,
            max_children_per_line: 8,
            selection_mode: Gtk.SelectionMode.NONE,
            margin_top: 10,
            margin_bottom: 10,
            margin_start: 10,
            margin_end: 10,
            valign: Gtk.Align.START,
            halign: Gtk.Align.CENTER,
        });
        DISTRO_ICONS_SYMBOLIC.forEach(distro => {
            const btn = new Gtk.Button({
                tooltip_text: distro.name,
                css_classes: ['flat'],
            });
            let file = this.dir.get_child('icons').get_child(`${distro.id}.svg`);
            if (!file.query_exists(null))
                file = this.dir.get_child('icons').get_child('distros').get_child(`${distro.id}.svg`);
            const img = new Gtk.Image({
                pixel_size: 28,
            });
            if (file.query_exists(null))
                img.set_from_gicon(Gio.FileIcon.new(file));
            else
                img.set_from_icon_name(distro.id);

            btn.set_child(img);
            if (distro.id === currentVal)
                btn.add_css_class('suggested-action');

            btn.connect('clicked', () => {
                this.sTopbar.set_string('system-menu-icon', distro.id);
            });
            allDistroButtons.set(distro.id, btn);
            symFlow.append(btn);
        });
        const symPrefRow = new Adw.PreferencesRow();
        symPrefRow.set_child(symFlow);
        expanderSymbolic.add_row(symPrefRow);

        const expanderColoured = new Adw.ExpanderRow({
            title: _('Coloured Distribution Icons'),
            subtitle: _('Full-colour original distribution artwork'),
        });
        groupLogo.add(expanderColoured);

        const colFlow = new Gtk.FlowBox({
            row_spacing: 8,
            column_spacing: 8,
            max_children_per_line: 8,
            selection_mode: Gtk.SelectionMode.NONE,
            margin_top: 10,
            margin_bottom: 10,
            margin_start: 10,
            margin_end: 10,
            valign: Gtk.Align.START,
            halign: Gtk.Align.CENTER,
        });
        DISTRO_ICONS_COLOURED.forEach(distro => {
            const btn = new Gtk.Button({
                tooltip_text: distro.name,
                css_classes: ['flat'],
            });
            let file = this.dir.get_child('icons').get_child(`${distro.id}.svg`);
            if (!file.query_exists(null))
                file = this.dir.get_child('icons').get_child('distros').get_child(`${distro.id}.svg`);
            const img = new Gtk.Image({
                pixel_size: 28,
            });
            if (file.query_exists(null))
                img.set_from_gicon(Gio.FileIcon.new(file));
            else
                img.set_from_icon_name(distro.id);

            btn.set_child(img);
            if (distro.id === currentVal)
                btn.add_css_class('suggested-action');

            btn.connect('clicked', () => {
                this.sTopbar.set_string('system-menu-icon', distro.id);
            });
            allDistroButtons.set(distro.id, btn);
            colFlow.append(btn);
        });
        const colPrefRow = new Adw.PreferencesRow();
        colPrefRow.set_child(colFlow);
        expanderColoured.add_row(colPrefRow);

        const customEntry = new Adw.EntryRow({
            title: _('Custom Icon, Emoji, or File Path'),
            text: currentVal,
        });
        customEntry.connect('apply', () => {
            this.sTopbar.set_string('system-menu-icon', customEntry.get_text().trim());
        });
        customEntry.connect('entry-activated', () => {
            this.sTopbar.set_string('system-menu-icon', customEntry.get_text().trim());
        });
        groupLogo.add(customEntry);

        this.sTopbar.connect('changed::system-menu-icon', () => {
            const val = this.sTopbar.get_string('system-menu-icon');
            this._syncLoginScreen();
            previewRow.set_subtitle(this._formatLogoSubtitle(val));
            this._updateLogoPreview(previewImg, val);
            updateActiveDistro(val);
            if (customEntry.get_text() !== val)
                customEntry.set_text(val);
        });
    }

    _buildAboutPage(window) {
        const page = this._pages.advanced;

        const version = this.metadata?.['version-name'] ?? this.metadata?.version ?? '1.0.0';
        const groupInfo = new Adw.PreferencesGroup({title: _('About Fluid Glass')});
        page.add(groupInfo);

        const session = GLib.getenv('XDG_SESSION_TYPE') || 'wayland';
        const infoRows = [
            [_('Version'), String(version)],
            [_('Session'), session.charAt(0).toUpperCase() + session.slice(1)],
            [_('Extension ID'), EXTENSION_UUID],
            [_('License'), 'GPL-3.0-or-later'],
        ];
        for (const [title, subtitle] of infoRows) {
            groupInfo.add(new Adw.ActionRow({
                title,
                subtitle,
                subtitle_selectable: true,
                css_classes: ['property'],
            }));
        }
    }

    _applyPreset(presetId) {
        applyPreset(presetId, {master: this.sMaster, glass: this.sGlass, topbar: this.sTopbar});
        this._syncLoginScreen();
    }

    _setAccentColor(hexCode) {
        if (this.sMaster)
            this.sMaster.set_string('accent-color', hexCode);
        this._syncLoginScreen();
    }

    _syncLoginScreen() {
        try {
            return exportGreeterSnapshot({
                masterSettings: this.sMaster,
                glassSettings: this.sGlass,
                topbarSettings: this.sTopbar,
            });
        } catch (_e) {
            return false;
        }
    }

    _syncLoginScreenPrivileged(window, button) {
        const snapshotOk = this._syncLoginScreen();
        const syncScript = systemSyncScript();

        if (!syncScript) {
            if (window.add_toast) {
                window.add_toast(new Adw.Toast({
                    title: snapshotOk
                        ? _('Login screen snapshot saved')
                        : _('Could not write login screen snapshot'),
                    timeout: 3,
                }));
            }
            return;
        }

        // Settings only: the extension code, themes and icons on the login screen
        // are updated by `./install.sh`, not from here.
        const userName = GLib.get_user_name() || '';
        const scriptArgs = [
            syncScript,
            '--user-home', GLib.get_home_dir(),
            '--user-name', userName,
            '--prefs-json', getUserGreeterPrefsPath(),
            '--prefs-only',
        ];
        const argv = userName === 'root'
            ? ['/bin/bash', ...scriptArgs]
            : ['pkexec', '/bin/bash', ...scriptArgs];

        if (button) {
            button.sensitive = false;
            button.label = _('Syncing…');
        }

        try {
            const proc = Gio.Subprocess.new(
                argv,
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
            );
            proc.communicate_utf8_async(null, null, (_p, res) => {
                let stderr = '';
                try {
                    const [, , errOut] = proc.communicate_utf8_finish(res);
                    stderr = (errOut || '').trim();
                } catch (_e) {
                    // Expected: the error text is optional; the exit status decides.
                }

                if (button) {
                    button.sensitive = true;
                    button.label = _('Sync Now');
                }

                if (!window.add_toast)
                    return;

                if (proc.get_successful()) {
                    window.add_toast(new Adw.Toast({
                        title: _('Login screen synchronized — log out to preview changes'),
                        timeout: 3,
                    }));
                    return;
                }

                const exitCode = proc.get_if_exited() ? proc.get_exit_status() : -1;
                if (exitCode === 126 || exitCode === 127) {
                    window.add_toast(new Adw.Toast({
                        title: _('Authentication cancelled — login screen system settings unchanged'),
                        timeout: 3,
                    }));
                    return;
                }

                if (stderr)
                    log.error('GDM sync error:', stderr);
                window.add_toast(new Adw.Toast({
                    title: _('Failed to synchronize login screen'),
                    timeout: 3,
                }));
            });
        } catch (err) {
            log.error('Failed to start GDM sync:', err);
            if (button) {
                button.sensitive = true;
                button.label = _('Sync Now');
            }
            if (window.add_toast) {
                window.add_toast(new Adw.Toast({
                    title: _('Could not launch pkexec to synchronize login screen'),
                    timeout: 3,
                }));
            }
        }
    }
}
