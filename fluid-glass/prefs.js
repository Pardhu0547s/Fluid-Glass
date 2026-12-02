import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {resolveAccentColor, syncGreeterPrefs} from './distroColors.js';
import {exportGreeterSnapshot} from './greeterSync.js';

const EXTENSION_UUID = 'fluid-glass@pardhu0547s.github.io';

const SCHEMA_MASTER = 'org.gnome.shell.extensions.fluid-glass';
const SCHEMA_TOPBAR = 'org.gnome.shell.extensions.fluid-glass.topbar';
const SCHEMA_GLASS = 'org.gnome.shell.extensions.fluid-glass.glass';
const SCHEMA_DOCK = 'org.gnome.shell.extensions.fluid-glass.dock';

const LEGACY_LINTEL = 'org.gnome.shell.extensions.lintel';
const LEGACY_GLASS = 'org.gnome.shell.extensions.liquid-glass@thinkingcoding1231.gmail.com';
const LEGACY_DOCK = 'org.gnome.shell.extensions.dash2dock-lite';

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
    { id: 'apple-logo-symbolic', name: 'Apple' },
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
            } catch (_err) {}
        }
        return null;
    }

    _safeGetSettings(schemaId, legacyId = null) {
        let s = this._tryGetSettings(schemaId);
        if (!s && legacyId)
            s = this._tryGetSettings(legacyId);
        return s;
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
            } catch (_e) {}
            this._installCss(display);
        }

        this.sMaster = this._safeGetSettings(SCHEMA_MASTER);
        this.sLintel = this._safeGetSettings(SCHEMA_TOPBAR, LEGACY_LINTEL);
        this.sGlass = this._safeGetSettings(SCHEMA_GLASS, LEGACY_GLASS);
        this.sDock = this._safeGetSettings(SCHEMA_DOCK, LEGACY_DOCK);

        this._syncLoginScreen();
        window.connect('close-request', () => {
            this._syncLoginScreen();
            return false;
        });

        this._buildPresetsPage(window);
        this._buildGlassPage(window);
        this._buildControlCenterPage(window);
        this._buildDockPage(window);
        this._buildAppGridPage(window);
        this._buildTopBarPage(window);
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
        } catch (_e) {}
    }

    _hasKey(settings, key) {
        try {
            return !!settings && settings.settings_schema.has_key(key);
        } catch (_e) {
            return false;
        }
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
        const page = new Adw.PreferencesPage({
            name: 'general',
            title: _('General'),
            icon_name: 'fluid-glass-symbolic',
        });
        window.add(page);

        if (this.sMaster) {
            const groupSub = new Adw.PreferencesGroup({
                title: _('Components'),
                description: _('Choose which parts of Fluid Glass are active'),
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

        const groupPresets = new Adw.PreferencesGroup({
            title: _('Theme Preset'),
            description: _('Sets blur, tint and accent on every glass surface at once'),
        });
        page.add(groupPresets);

        const presets = [
            ['tahoe-crystal', _('Tahoe Crystal'), _('Recommended · clear refractive liquid glass')],
            ['deep-frosted', _('Deep Frosted'), _('Heavier blur for bright or busy wallpapers')],
            ['midnight-glass', _('Midnight Obsidian'), _('Darker tint with luminous edges')],
            ['electric-neon', _('Electric Neon'), _('Vivid saturation with a cyan accent')],
        ];
        const currentPreset = this.sMaster?.get_string('glass-preset') ?? '';
        let firstCheck = null;
        for (const [id, title, subtitle] of presets) {
            const check = new Gtk.CheckButton({valign: Gtk.Align.CENTER});
            if (firstCheck)
                check.set_group(firstCheck);
            else
                firstCheck = check;
            check.set_active(id === currentPreset);
            check.connect('toggled', b => {
                if (b.get_active())
                    this._applyPreset(id);
            });
            const row = new Adw.ActionRow({title, subtitle, activatable_widget: check});
            row.add_prefix(check);
            groupPresets.add(row);
        }

        const groupAccent = new Adw.PreferencesGroup({title: _('Accent')});
        page.add(groupAccent);

        const rowAcc = new Adw.ActionRow({
            title: _('Accent Color'),
            subtitle: _('Used for active toggles and highlights'),
        });
        groupAccent.add(rowAcc);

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
                const resolved = resolveAccentColor(this.sMaster, this.sLintel);
                rowAcc.set_subtitle(_('Auto: %s (matches OS / distro theme)').format(resolved));
            } else {
                rowAcc.set_subtitle(_('Custom accent: %s').format(val));
            }
        };
        updateAccentSubtitle();
        if (this.sMaster)
            this.sMaster.connect('changed::accent-color', updateAccentSubtitle);
        if (this.sLintel)
            this.sLintel.connect('changed::system-menu-icon', updateAccentSubtitle);

        const groupActions = new Adw.PreferencesGroup({title: _('Maintenance')});
        page.add(groupActions);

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
                console.error('[FluidGlass] Failed to reload:', err);
            }
        });
        reloadRow.add_suffix(reloadBtn);
        groupActions.add(reloadRow);

        const syncGreeterRow = new Adw.ActionRow({
            title: _('Sync Login Screen'),
            subtitle: _('Match GDM login screen icons, logo, top bar and liquid glass'),
        });
        const syncGreeterBtn = new Gtk.Button({
            label: _('Sync Now'),
            valign: Gtk.Align.CENTER,
        });
        syncGreeterBtn.connect('clicked', () => {
            const ok = this._syncLoginScreen();
            if (window.add_toast) {
                window.add_toast(new Adw.Toast({
                    title: ok
                        ? _('Login screen icons and liquid glass synchronized')
                        : _('Could not write login screen snapshot'),
                    timeout: 2,
                }));
            }
        });
        syncGreeterRow.add_suffix(syncGreeterBtn);
        groupActions.add(syncGreeterRow);
    }

    _buildGlassPage(window) {
        const page = new Adw.PreferencesPage({
            name: 'glass',
            title: _('Glass'),
            icon_name: 'image-adjust-shadows-symbolic',
        });
        window.add(page);

        if (this.sGlass) {
            const groupShaders = new Adw.PreferencesGroup({
                title: _('Material'),
                description: _('Applied to the dock, menus and Control Center'),
            });
            page.add(groupShaders);

            const setAll = (suffix, fn) => {
                for (const prefix of ['dock', 'panel-menu', 'menu', 'quick-settings', 'top-bar', 'notification', 'osd', 'desktop-menu']) {
                    const key = `${prefix}-${suffix}`;
                    if (this._hasKey(this.sGlass, key))
                        fn(key);
                }
            };

            this._scaleRow(groupShaders, {
                title: _('Blur Radius'),
                subtitle: _('Backdrop blur strength (px)'),
                min: 0, max: 32, step: 1, digits: 0,
                value: this.sGlass.get_int('dock-blur-radius'),
                onChange: v => setAll('blur-radius', k => this.sGlass.set_int(k, Math.round(v))),
            });
            this._scaleRow(groupShaders, {
                title: _('Tint Strength'),
                subtitle: _('Amount of white frost in the glass'),
                min: 0.04, max: 0.35, step: 0.01, digits: 2,
                value: this.sGlass.get_double('dock-tint-strength') || 0.12,
                onChange: v => setAll('tint-strength', k => this.sGlass.set_double(k, Number(v.toFixed(2)))),
            });
            this._scaleRow(groupShaders, {
                title: _('Saturation'),
                subtitle: _('Vibrancy of colors seen through the glass'),
                min: 1.0, max: 2.0, step: 0.05, digits: 2,
                value: this.sGlass.get_double('dock-saturation') || 1.5,
                onChange: v => setAll('saturation', k => this.sGlass.set_double(k, Number(v.toFixed(2)))),
            });
            this._scaleRow(groupShaders, {
                title: _('Corner Radius'),
                subtitle: _('Roundness of glass surfaces (px)'),
                min: 14, max: 36, step: 1, digits: 0,
                value: this.sGlass.get_double('dock-corner-radius') || 26.0,
                onChange: v => setAll('corner-radius', k => this.sGlass.set_double(k, Math.round(v))),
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

        if (this.sLintel) {
            const groupMenu = new Adw.PreferencesGroup({
                title: _('Top Bar Quick Adjust'),
                description: _('Quick access menu in the top bar to adjust glass settings live'),
            });
            page.add(groupMenu);

            this._switchRow(groupMenu, this.sLintel, 'show-fluid-glass-menu',
                _('Show in Top Bar'),
                _('Add a Fluid Glass status icon to the top bar with live sliders and presets'));
        }
    }

    _buildControlCenterPage(window) {
        const page = new Adw.PreferencesPage({
            name: 'cc',
            title: _('Control Center'),
            icon_name: 'control-center-symbolic',
        });
        window.add(page);

        if (!this.sLintel)
            return;

        const groupCC = new Adw.PreferencesGroup({title: _('Control Center')});
        page.add(groupCC);

        const modeRow = new Adw.ComboRow({
            title: _('Style'),
            subtitle: _('Tahoe modules or the standard GNOME Quick Settings'),
            model: Gtk.StringList.new([_('Tahoe'), _('GNOME')]),
        });
        modeRow.set_selected(this.sLintel.get_string('control-center-mode') === 'custom' ? 0 : 1);
        modeRow.connect('notify::selected', () => {
            this.sLintel.set_string('control-center-mode', modeRow.get_selected() === 0 ? 'custom' : 'native');
        });
        groupCC.add(modeRow);

        const backGlassRow = this._switchRow(groupCC, this.sLintel, 'control-center-back-glass',
            _('Background Glass Card'),
            _('Wrap all modules in one frosted card instead of floating them'));
        const syncSensitive = () => {
            if (backGlassRow)
                backGlassRow.set_sensitive(modeRow.get_selected() === 0);
        };
        modeRow.connect('notify::selected', syncSensitive);
        syncSensitive();

        const groupHint = new Adw.PreferencesGroup({
            title: _('Layout'),
        });
        page.add(groupHint);
        const hintRow = new Adw.ActionRow({
            title: _('Rearrange Modules'),
            subtitle: _('Open the Control Center and click “Edit Controls” to add, remove, resize or reorder modules'),
        });
        hintRow.add_prefix(new Gtk.Image({icon_name: 'view-grid-symbolic', valign: Gtk.Align.CENTER}));
        groupHint.add(hintRow);
    }

    _buildDockPage(window) {
        const page = new Adw.PreferencesPage({
            name: 'dock',
            title: _('Dock'),
            icon_name: 'dock-bottom-symbolic',
        });
        window.add(page);

        if (!this.sDock)
            return;

        const groupDock = new Adw.PreferencesGroup({title: _('Behavior')});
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
                } catch (_e) {}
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
        const page = new Adw.PreferencesPage({
            name: 'appgrid',
            title: _('App Grid'),
            icon_name: 'view-app-grid-symbolic',
        });
        window.add(page);

        if (!this.sGlass)
            return;

        const groupLw = new Adw.PreferencesGroup({
            title: _('LaunchWindow (macOS Tahoe Apps)'),
            description: _('Floating Liquid Glass Applications window replacing the App Grid'),
        });
        page.add(groupLw);

        this._switchRow(groupLw, this.sGlass, 'enable-launchwindow',
            _('Enable LaunchWindow'),
            _('Open floating Liquid Glass Apps window from the Dock and Super+A'));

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
            this.sGlass.set_string('launchwindow-view-mode', lwModes[r.get_selected()] || 'scroll');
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

        this._scaleRow(groupLw, {
            title: _('Columns'),
            subtitle: _('Number of columns in LaunchWindow (0 = Auto)'),
            min: 0, max: 10, step: 1, digits: 0,
            value: this.sGlass.get_int('launchwindow-columns'),
            onChange: v => this.sGlass.set_int('launchwindow-columns', Math.round(v)),
        });

        this._scaleRow(groupLw, {
            title: _('Rows per Page (Page View)'),
            subtitle: _('Number of rows per page in Page View (0 = Auto)'),
            min: 0, max: 8, step: 1, digits: 0,
            value: this.sGlass.get_int('launchwindow-rows'),
            onChange: v => this.sGlass.set_int('launchwindow-rows', Math.round(v)),
        });

        this._scaleRow(groupLw, {
            title: _('Window Width (%)'),
            subtitle: _('Percentage of screen width'),
            min: 50, max: 90, step: 2, digits: 0,
            value: this.sGlass.get_int('launchwindow-width-scale'),
            onChange: v => this.sGlass.set_int('launchwindow-width-scale', Math.round(v)),
        });

        this._scaleRow(groupLw, {
            title: _('Window Height (%)'),
            subtitle: _('Percentage of screen height'),
            min: 50, max: 90, step: 2, digits: 0,
            value: this.sGlass.get_int('launchwindow-height-scale'),
            onChange: v => this.sGlass.set_int('launchwindow-height-scale', Math.round(v)),
        });

        this._scaleRow(groupLw, {
            title: _('Gaussian Blur'),
            subtitle: _('Gaussian blur radius behind LaunchWindow (0 = Clear Liquid Glass)'),
            min: 0, max: 64, step: 2, digits: 0,
            value: this.sGlass.get_int('launchwindow-blur-radius'),
            onChange: v => this.sGlass.set_int('launchwindow-blur-radius', Math.round(v)),
        });

        this._scaleRow(groupLw, {
            title: _('Glass Tint Strength'),
            subtitle: _('Dark glass tint contrast behind app labels'),
            min: 0.0, max: 0.85, step: 0.02, digits: 2,
            value: this.sGlass.get_double('launchwindow-tint-strength'),
            onChange: v => this.sGlass.set_double('launchwindow-tint-strength', v),
        });

        const groupBg = new Adw.PreferencesGroup({
            title: _('Overview Wallpaper Background'),
            description: _('Blurred desktop wallpaper behind Overview window previews'),
        });
        page.add(groupBg);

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

        const groupMode = new Adw.PreferencesGroup({
            title: _('Fallback Full-Screen Grid (when LaunchWindow is off)'),
            description: _('macOS Launchpad and V-Shell style overview grid layout'),
        });
        page.add(groupMode);

        this._switchRow(groupMode, this.sGlass, 'enable-v-app-grid',
            _('Enable V-Shell App Grid'),
            _('Customize columns, rows, icon size, active folders, sorting, and wallpaper background'));
        this._switchRow(groupMode, this.sGlass, 'app-grid-apple-style',
            _('Liquid Glass Styling'),
            _('Squircle glass folders, hover pills, and pill search bar'));
        this._switchRow(groupMode, this.sGlass, 'app-grid-active-previews',
            _('Active Folder Previews'),
            _('Interactive clickable app icons inside folder tiles'));
        this._switchRow(groupMode, this.sGlass, 'app-grid-hide-ws-thumbnails',
            _('Hide Workspace Thumbnails in App Grid'),
            _('Expand the app grid vertically like macOS Launchpad'));
        this._switchRow(groupMode, this.sGlass, 'app-grid-show-page-arrows',
            _('Show Page Navigation Arrows'),
            _('Show left and right arrows beside the app grid'));
        this._switchRow(groupMode, this.sGlass, 'app-grid-hide-page-indicators',
            _('Hide Page Indicators'),
            _('Hide pagination dots at the bottom of the app grid'));

        const groupBehavior = new Adw.PreferencesGroup({
            title: _('Sorting and Labels'),
        });
        page.add(groupBehavior);

        const orderRow = new Adw.ComboRow({
            title: _('Sort Order'),
            subtitle: _('How apps and folders are ordered in the grid'),
            model: Gtk.StringList.new([
                _('Custom (Drag and Drop)'),
                _('Alphabetical (Folders First)'),
                _('Alphabetical (Folders Last)'),
                _('Frequent Usage'),
            ]),
        });
        orderRow.set_selected(this.sGlass.get_int('app-grid-order'));
        orderRow.connect('notify::selected', r => {
            this.sGlass.set_int('app-grid-order', r.get_selected());
        });
        groupBehavior.add(orderRow);

        const namesRow = new Adw.ComboRow({
            title: _('App Labels'),
            subtitle: _('How multi-word app names are displayed'),
            model: Gtk.StringList.new([
                _('Single Line (Expand on Hover)'),
                _('Always Full Multi-line'),
                _('Show Only on Hover'),
            ]),
        });
        namesRow.set_selected(this.sGlass.get_int('app-grid-names-mode'));
        namesRow.connect('notify::selected', r => {
            this.sGlass.set_int('app-grid-names-mode', r.get_selected());
        });
        groupBehavior.add(namesRow);

        const groupLayout = new Adw.PreferencesGroup({
            title: _('Grid Dimensions and Sizing'),
            description: _('Set 0 for automatic sizing'),
        });
        page.add(groupLayout);

        this._scaleRow(groupLayout, {
            title: _('Columns per Page'),
            subtitle: _('Number of app columns per page (0 = Auto)'),
            min: 0, max: 12, step: 1, digits: 0,
            value: this.sGlass.get_int('app-grid-columns'),
            onChange: v => this.sGlass.set_int('app-grid-columns', Math.round(v)),
        });

        this._scaleRow(groupLayout, {
            title: _('Rows per Page'),
            subtitle: _('Number of app rows per page (0 = Auto)'),
            min: 0, max: 8, step: 1, digits: 0,
            value: this.sGlass.get_int('app-grid-rows'),
            onChange: v => this.sGlass.set_int('app-grid-rows', Math.round(v)),
        });

        this._scaleRow(groupLayout, {
            title: _('Icon Size'),
            subtitle: _('App icon size in pixels (0 = Auto)'),
            min: 0, max: 144, step: 4, digits: 0,
            value: this.sGlass.get_int('app-grid-icon-size'),
            onChange: v => this.sGlass.set_int('app-grid-icon-size', Math.round(v)),
        });

        this._scaleRow(groupLayout, {
            title: _('Grid Spacing'),
            subtitle: _('Space between icons in pixels'),
            min: 8, max: 64, step: 2, digits: 0,
            value: this.sGlass.get_int('app-grid-spacing'),
            onChange: v => this.sGlass.set_int('app-grid-spacing', Math.round(v)),
        });

        this._scaleRow(groupLayout, {
            title: _('Page Width (%)'),
            subtitle: _('Horizontal screen width used by the app grid'),
            min: 50, max: 100, step: 5, digits: 0,
            value: this.sGlass.get_int('app-grid-page-width-scale'),
            onChange: v => this.sGlass.set_int('app-grid-page-width-scale', Math.round(v)),
        });

        this._scaleRow(groupLayout, {
            title: _('Page Height (%)'),
            subtitle: _('Vertical height used by the app grid'),
            min: 50, max: 100, step: 5, digits: 0,
            value: this.sGlass.get_int('app-grid-page-height-scale'),
            onChange: v => this.sGlass.set_int('app-grid-page-height-scale', Math.round(v)),
        });

        this._scaleRow(groupLayout, {
            title: _('Search Bar Width'),
            subtitle: _('Width of the overview search entry in pixels'),
            min: 240, max: 960, step: 20, digits: 0,
            value: this.sGlass.get_int('app-grid-search-width'),
            onChange: v => this.sGlass.set_int('app-grid-search-width', Math.round(v)),
        });
    }

    _buildTopBarPage(window) {
        const page = new Adw.PreferencesPage({
            name: 'menubar',
            title: _('Menu Bar'),
            icon_name: 'open-menu-symbolic',
        });
        window.add(page);

        if (!this.sLintel)
            return;

        const groupBar = new Adw.PreferencesGroup({title: _('Layout')});
        page.add(groupBar);
        this._switchRow(groupBar, this.sLintel, 'show-system-menu',
            _('System Logo Menu'), _('Logo menu on the far left'));
        this._switchRow(groupBar, this.sLintel, 'show-active-app',
            _('Active App Name'), _('Focused app title next to the logo'));
        this._switchRow(groupBar, this.sLintel, 'notification-center-enabled',
            _('Notification Center'), _('Open widgets and notifications from the clock'));
        this._switchRow(groupBar, this.sLintel, 'fullscreen-reveal',
            _('Reveal in Fullscreen'), _('Show the bar when the pointer hits the top edge'));

        this._buildLogoIconPicker(page);

        const groupClock = new Adw.PreferencesGroup({title: _('Clock')});
        page.add(groupClock);
        this._switchRow(groupClock, this.sLintel, 'clock-on-right',
            _('Clock on Right'), null);
        this._switchRow(groupClock, this.sLintel, 'clock-show-weekday',
            _('Show Weekday'), null);
        this._switchRow(groupClock, this.sLintel, 'clock-show-seconds',
            _('Show Seconds'), null);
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
        if (!this.sLintel)
            return;

        const groupLogo = new Adw.PreferencesGroup({
            title: _('System Menu Logo'),
            description: _('Select an icon from popular Linux distributions or use your system default'),
        });
        page.add(groupLogo);

        const currentVal = this.sLintel.get_string('system-menu-icon');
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
            this.sLintel.set_string('system-menu-icon', '');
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
                this.sLintel.set_string('system-menu-icon', distro.id);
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
                this.sLintel.set_string('system-menu-icon', distro.id);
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
            this.sLintel.set_string('system-menu-icon', customEntry.get_text().trim());
        });
        customEntry.connect('entry-activated', () => {
            this.sLintel.set_string('system-menu-icon', customEntry.get_text().trim());
        });
        groupLogo.add(customEntry);

        this.sLintel.connect('changed::system-menu-icon', () => {
            const val = this.sLintel.get_string('system-menu-icon');
            this._syncLoginScreen();
            previewRow.set_subtitle(this._formatLogoSubtitle(val));
            this._updateLogoPreview(previewImg, val);
            updateActiveDistro(val);
            if (customEntry.get_text() !== val)
                customEntry.set_text(val);
        });
    }

    _buildAboutPage(window) {
        const page = new Adw.PreferencesPage({
            name: 'about',
            title: _('About'),
            icon_name: 'help-about-symbolic',
        });
        window.add(page);

        const groupHero = new Adw.PreferencesGroup();
        page.add(groupHero);

        const heroBox = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 6,
            margin_top: 18,
            margin_bottom: 18,
            halign: Gtk.Align.CENTER,
        });
        const iconFile = this.dir.get_child('icons').get_child('fluid-glass-symbolic.svg');
        const heroImg = iconFile.query_exists(null)
            ? Gtk.Image.new_from_file(iconFile.get_path())
            : new Gtk.Image({icon_name: 'fluid-glass-symbolic'});
        heroImg.set_pixel_size(96);
        heroImg.set_margin_bottom(6);
        heroBox.append(heroImg);
        heroBox.append(new Gtk.Label({
            label: 'Fluid Glass',
            css_classes: ['fg-hero-title'],
        }));
        heroBox.append(new Gtk.Label({
            label: _('macOS Tahoe Liquid Glass for GNOME Shell'),
            css_classes: ['dim-label'],
        }));
        const version = this.metadata?.['version-name'] ?? this.metadata?.version ?? '1.0.0';
        heroBox.append(new Gtk.Label({
            label: _('Version %s').format(version),
            css_classes: ['caption', 'dim-label'],
        }));
        groupHero.add(heroBox);

        const groupInfo = new Adw.PreferencesGroup({title: _('System')});
        page.add(groupInfo);

        const session = GLib.getenv('XDG_SESSION_TYPE') || 'wayland';
        const infoRows = [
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
        const setGlass = (suffix, val, isInt = false) => {
            if (!this.sGlass)
                return;
            for (const prefix of ['dock', 'panel-menu', 'menu', 'quick-settings', 'top-bar', 'notification', 'osd', 'desktop-menu']) {
                const key = `${prefix}-${suffix}`;
                if (this._hasKey(this.sGlass, key)) {
                    if (isInt)
                        this.sGlass.set_int(key, val);
                    else
                        this.sGlass.set_double(key, val);
                }
            }
        };

        const curAcc = (this.sMaster?.get_string('accent-color') ?? 'auto').toLowerCase();
        const keepAuto = curAcc === 'auto' || curAcc === '' || curAcc === 'system';

        if (presetId === 'tahoe-crystal') {
            setGlass('blur-radius', 0, true);
            setGlass('tint-strength', 0.06);
            setGlass('saturation', 1.0);
            setGlass('brightness', 1.0);
            if (this.sLintel)
                this.sLintel.set_string('control-center-mode', 'custom');
            if (!keepAuto)
                this._setAccentColor('#007aff');
        } else if (presetId === 'deep-frosted') {
            setGlass('blur-radius', 20, true);
            setGlass('tint-strength', 0.28);
            setGlass('saturation', 1.4);
            setGlass('brightness', 1.0);
            if (!keepAuto)
                this._setAccentColor('#007aff');
        } else if (presetId === 'midnight-glass') {
            setGlass('blur-radius', 12, true);
            setGlass('tint-strength', 0.08);
            setGlass('saturation', 1.3);
            setGlass('brightness', 0.85);
            if (!keepAuto)
                this._setAccentColor('#007aff');
        } else if (presetId === 'electric-neon') {
            setGlass('blur-radius', 10, true);
            setGlass('tint-strength', 0.18);
            setGlass('saturation', 1.8);
            setGlass('brightness', 1.05);
            this._setAccentColor('#00c6ff');
        }

        if (this.sMaster)
            this.sMaster.set_string('glass-preset', presetId);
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
                topbarSettings: this.sLintel,
            });
        } catch (_e) {
            return false;
        }
    }
}
