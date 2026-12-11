// Fluid Glass: entry point.
//
// The extension is three independent subsystems (glass shaders, top bar,
// dock). Each subsystem is switched by a key
// in the master schema and started/stopped through the same guarded path, so
// a failure in one never prevents the others from loading or unloading.
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {PanelController} from './topbar/panelController.js';
import {GlassEngine} from './glass/engine.js';
import FluidGlassDockExt from './dock/extension.js';
import {initGlassResources} from './glass/glassEffect.js';
import {LoginWallpaper} from './core/loginWallpaper.js';

const SCHEMA = 'org.gnome.shell.extensions.fluid-glass';
const TAG = '[FluidGlass]';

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

function guarded(what, fn) {
    try {
        return fn();
    } catch (err) {
        console.error(`${TAG} ${what} failed:`, err);
        return null;
    }
}

export default class FluidGlassExtension extends Extension {
    get glassSettings() {
        return this._glassSettings;
    }

    get logger() {
        return this._subsystems?.glass?.instance?._logger ?? console;
    }

    enable() {
        this._master = this.getSettings(SCHEMA);
        this._glassSettings = this.getSettings(`${SCHEMA}.glass`);
        this._topbarSettings = this.getSettings(`${SCHEMA}.topbar`);

        initGlassResources(this.path, this._glassSettings, console);

        // On the login screen (only after `sudo ./login-screen.sh --install`)
        // the user's wallpaper goes behind the login box.
        if (Main.sessionMode.isGreeter) {
            this._loginWallpaper = new LoginWallpaper(this.path);
            this._loginWallpaper.enable();
        }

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
                    initGlassResources(this.path, this._glassSettings, console);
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
    // the login screen with login-screen.sh; there the dock never starts.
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
        this._loginWallpaper?.disable();
        this._loginWallpaper = null;
        this._master = null;
        this._glassSettings = null;
        this._topbarSettings = null;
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
            getSettings: (schemaId = `${SCHEMA}.topbar`) => this.getSettings(schemaId),
            getMasterSettings: () => this._master,
            getGlassSettings: () => this._glassSettings,
            getLogger: () => this.logger,
            openPreferences: () => this.openPreferences(),
        };
    }
}
