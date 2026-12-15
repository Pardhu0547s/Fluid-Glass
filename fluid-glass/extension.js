// Fluid Glass: entry point.
//
// The extension is three independent subsystems (glass shaders, top bar,
// dock). Each subsystem is switched by a key
// in the master schema and started/stopped through the same guarded path, so
// a failure in one never prevents the others from loading or unloading.
import './core/guard.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {PanelController} from './topbar/panelController.js';
import {GlassEngine} from './glass/engine.js';
import FluidGlassDockExt from './dock/extension.js';
import {initGlassResources} from './glass/glassEffect.js';
import {isGreeterProcess} from './core/distroColors.js';
import {
    GreeterSyncWatcher,
    applyGreeterPrefsInGdm,
    resolveGreeterWallpaperStyle,
    resolveSessionShellStylesheet,
} from './login/greeterSync.js';
import {GtkThemeSync} from './theme/gtkThemeSync.js';
import { log, logger, reportError, setDebugLogging } from './core/log.js';

const SCHEMA = 'org.gnome.shell.extensions.fluid-glass';

// The dock is an adapted standalone extension; this gives it the parent's
// settings, path and logger instead of looking up its own.
class DockSubsystem extends FluidGlassDockExt {
    constructor(parent) {
        super(parent.metadata);
        this._parent = parent;
    }

    getSettings(schemaId = `${SCHEMA}.dock`) {
        return this._parent.getSettings(schemaId);
    }

    getGlassSettings() {
        return this._parent.glassSettings;
    }

    getExtensionPath() {
        return this._parent.path;
    }

    getLogger() {
        return this._parent.logger;
    }
}

// On the login screen the settings come from the snapshot sync-gdm.sh
// wrote; they are copied into memory so nothing is written to GDM's dconf.
function memorySettings(base) {
    if (!base?.settings_schema)
        return base;
    try {
        const schema = base.settings_schema;
        const mem = Gio.Settings.new_full(schema, Gio.memory_settings_backend_new(), null);
        for (const key of schema.list_keys() ?? []) {
            try {
                mem.set_value(key, base.get_value(key));
            } catch (e) {
                reportError(`login screen setting ${key}`, e);
            }
        }
        return mem;
    } catch (_e) {
        return base;
    }
}

function guarded(what, fn) {
    try {
        return fn();
    } catch (err) {
        log.error(`${what} failed:`, err);
        return null;
    }
}

export default class FluidGlassExtension extends Extension {
    get glassSettings() {
        return this._glassSettings;
    }

    get logger() {
        return logger;
    }

    enable() {
        this._master = this.getSettings(SCHEMA);
        this._glassSettings = this.getSettings(`${SCHEMA}.glass`);
        this._topbarSettings = this.getSettings(`${SCHEMA}.topbar`);

        // Debug logging (log.debug) follows the "output-logs" setting.
        setDebugLogging(this._glassSettings.get_boolean('output-logs'));
        // (Kept apart: on the login screen _glassSettings is replaced below.)
        this._outputLogsSettings = this._glassSettings;
        this._outputLogsId = this._outputLogsSettings.connect('changed::output-logs',
            s => setDebugLogging(s.get_boolean('output-logs')));

        this._appliedSessionStylesheet = null;
        this._greeterBackdropIdleId = 0;
        this._inGreeter = Boolean(Main.sessionMode?.isGreeter) || isGreeterProcess();
        if (this._inGreeter) {
            // Login screen: the user's look, as `./install.sh` (sync-gdm.sh)
            // copied it, plus their wallpaper behind the login box.
            this._master = memorySettings(this._master);
            this._topbarSettings = memorySettings(this._topbarSettings);
            this._glassSettings = memorySettings(this._glassSettings);
            guarded('applying the login screen look', () => applyGreeterPrefsInGdm({
                masterSettings: this._master,
                glassSettings: this._glassSettings,
                topbarSettings: this._topbarSettings,
                // GNOME's session mode already says this is the login screen.
                allowNonGreeterForTest: true,
                onIconsUpdated: () => St.TextureCache.get_default()?.rescan_icon_theme?.(),
            }));
        } else if (!Main.sessionMode?.isLocked) {
            // Keep the login screen copy and legacy GTK apps in step with
            // the user's settings.
            this._greeterSync = guarded('starting the login screen sync', () => {
                const w = new GreeterSyncWatcher(this._master, this._glassSettings, this._topbarSettings);
                w.enable();
                return w;
            });
            this._gtkThemeSync = guarded('starting the GTK theme sync', () => {
                const t = new GtkThemeSync();
                t.enable();
                return t;
            });
        }
        this._syncSessionTheme();

        initGlassResources(this.path, this._glassSettings, logger);

        // Order matters: the glass managers scan the panel's menus when they
        // start, so the top bar must be in place first.
        this._subsystems = {
            topbar: {
                key: 'enable-topbar',
                allowed: () => true,
                start: () => new PanelController(this._topbarAdapter()),
                enable: s => s.enable(),
                stop: s => s.destroy(),
            },
            glass: {
                key: 'enable-glass-shaders',
                allowed: () => true,
                start: () => new GlassEngine(this.path, this._glassSettings, () => this.openPreferences()),
                enable: s => {
                    s.enable();
                    initGlassResources(this.path, this._glassSettings, s._logger);
                },
                stop: s => {
                    s.disable();
                    initGlassResources(this.path, this._glassSettings, logger);
                },
            },
            dock: {
                key: 'enable-dock',
                allowed: () => !Main.sessionMode.isLocked && !Main.sessionMode.isGreeter,
                start: () => new DockSubsystem(this),
                enable: s => s.enable(),
                stop: s => s.disable(),
            },
        };

        this._masterIds = [];
        for (const [name, sub] of Object.entries(this._subsystems)) {
            this._sync(name);
            this._masterIds.push(this._master.connect(`changed::${sub.key}`, () => this._sync(name)));
        }

        // Locking and unlocking switch the session mode without disabling us;
        // re-check what may run (the dock stops while locked and on the
        // login screen).
        this._sessionModeId = Main.sessionMode.connect('updated', () => {
            this._syncSessionTheme();
            for (const name of Object.keys(this._subsystems))
                this._sync(name);
        });
    }

    // This extension declares the `unlock-dialog` session mode, so GNOME keeps
    // it enabled while the screen is locked instead of calling disable(): the
    // glass effect and top bar are part of the lock screen's look. While locked
    // only those visual subsystems run; the dock (which launches apps) is
    // stopped through the `updated` handler in enable(),
    // and nothing that accepts input or exposes user data stays active.
    // It also declares `gdm`, used only when an administrator installs it for
    // the login screen with `./install.sh` (sync-gdm.sh); there the dock never
    // starts.
    disable() {
        if (this._sessionModeId) {
            Main.sessionMode.disconnect(this._sessionModeId);
            this._sessionModeId = 0;
        }
        for (const id of this._masterIds ?? [])
            this._master.disconnect(id);
        this._masterIds = null;

        // Tear down in reverse start order.
        for (const name of Object.keys(this._subsystems ?? {}).reverse())
            this._stop(name);
        this._subsystems = null;

        if (this._greeterBackdropIdleId) {
            GLib.Source.remove(this._greeterBackdropIdleId);
            this._greeterBackdropIdleId = 0;
        }
        if (this._appliedSessionStylesheet) {
            guarded('restoring the shell theme', () => {
                if (Main.getThemeStylesheet?.()?.get_path?.() === this._appliedSessionStylesheet) {
                    Main.setThemeStylesheet(null);
                    Main.loadTheme();
                }
            });
            this._appliedSessionStylesheet = null;
        }
        guarded('stopping the GTK theme sync', () => this._gtkThemeSync?.disable());
        this._gtkThemeSync = null;
        guarded('stopping the login screen sync', () => this._greeterSync?.disable());
        this._greeterSync = null;
        if (this._outputLogsId) {
            this._outputLogsSettings.disconnect(this._outputLogsId);
            this._outputLogsId = 0;
            this._outputLogsSettings = null;
        }
        setDebugLogging(false);
        this._master = null;
        this._glassSettings = null;
        this._topbarSettings = null;
    }

    // Login screen: the user's wallpaper behind the login box. Lock screen:
    // the installed Fluid Glass shell theme, when that is the session theme.
    _syncSessionTheme() {
        if (this._inGreeter) {
            this._applyGreeterBackdrop();
            return;
        }
        if (!Main.sessionMode?.isLocked) {
            this._appliedSessionStylesheet = null;
            return;
        }
        guarded('applying the lock screen shell theme', () => {
            const targetCss = resolveSessionShellStylesheet({inGreeter: false});
            if (!targetCss)
                return;
            const currentCss = Main.getThemeStylesheet?.()?.get_path?.() ?? null;
            if (currentCss && !currentCss.toLowerCase().includes('fluid-glass'))
                return;
            if (currentCss !== targetCss) {
                Main.setThemeStylesheet(targetCss);
                Main.loadTheme();
            }
            this._appliedSessionStylesheet = targetCss;
        });
    }

    _applyGreeterBackdrop() {
        const style = resolveGreeterWallpaperStyle();
        if (!style)
            return;
        const apply = () => guarded('setting the login wallpaper',
            () => Main.screenShield?._lockDialogGroup?.set_style(style));
        apply();
        if (this._greeterBackdropIdleId)
            GLib.Source.remove(this._greeterBackdropIdleId);
        this._greeterBackdropIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._greeterBackdropIdleId = 0;
            apply();
            return GLib.SOURCE_REMOVE;
        });
    }

    _sync(name) {
        const sub = this._subsystems[name];
        const want = sub.allowed() && this._master.get_boolean(sub.key);
        if (want && !sub.instance)
            this._start(name);
        else if (!want && sub.instance)
            this._stop(name);
    }

    _start(name) {
        const sub = this._subsystems[name];
        sub.instance = guarded(`starting ${name}`, () => {
            const instance = sub.start();
            try {
                sub.enable(instance);
            } catch (err) {
                // Undo whatever the half-started subsystem managed to do.
                guarded(`cleaning up ${name}`, () => sub.stop(instance));
                throw err;
            }
            return instance;
        });
    }

    _stop(name) {
        const sub = this._subsystems?.[name];
        if (!sub?.instance)
            return;
        guarded(`stopping ${name}`, () => sub.stop(sub.instance));
        sub.instance = null;
    }

    _topbarAdapter() {
        return {
            dir: this.dir,
            path: this.path,
            uuid: this.uuid,
            metadata: this.metadata,
            getSettings: (schemaId = `${SCHEMA}.topbar`) => {
                if (schemaId === `${SCHEMA}.topbar`)
                    return this._topbarSettings;
                if (schemaId === SCHEMA)
                    return this._master;
                if (schemaId === `${SCHEMA}.glass`)
                    return this._glassSettings;
                return this.getSettings(schemaId);
            },
            getMasterSettings: () => this._master,
            getGlassSettings: () => this._glassSettings,
            getLogger: () => this.logger,
            openPreferences: () => this.openPreferences(),
        };
    }
}
