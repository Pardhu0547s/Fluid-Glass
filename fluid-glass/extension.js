import './guard.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import St from 'gi://St';

import {PanelController} from './topbar/panelController.js';
import {GlassEngine} from './glassEngine.js';
import FluidGlassDockExt from './dock/extension.js';
import {initGlassResources} from './glass/glassEffect.js';
import {isGreeterProcess} from './distroColors.js';
import {GreeterSyncWatcher, applyGreeterPrefsInGdm} from './greeterSync.js';
import {LegacyThemeSync} from './legacyThemeSync.js';

class DockSubsystem extends FluidGlassDockExt {
    constructor(parent) {
        super(parent.metadata);
        this._parent = parent;
    }

    getSettings(schemaId = 'org.gnome.shell.extensions.fluid-glass.dock') {
        try {
            return this._parent.getSettings(schemaId);
        } catch (_e) {
            return this._parent.getSettings('org.gnome.shell.extensions.dash2dock-lite');
        }
    }

    getGlassSettings() {
        return this._parent._glassSettings;
    }

    getExtensionPath() {
        return this._parent.dir.get_path();
    }

    getLogger() {
        return this._parent._glass?._logger ?? console;
    }
}

export default class FluidGlassExtension extends Extension {
    _safeGetSettings(schemaId, legacyId = null) {
        try {
            return this.getSettings(schemaId);
        } catch (_e) {
            if (legacyId) {
                try {
                    return this.getSettings(legacyId);
                } catch (_err) {}
            }
            throw _e;
        }
    }

    enable() {
        console.log('[FluidGlass] Enabling Unified Fluid Glass Suite...');

        this._masterSettings = this.getSettings('org.gnome.shell.extensions.fluid-glass');
        this._topbarSettings = this._safeGetSettings('org.gnome.shell.extensions.fluid-glass.topbar', 'org.gnome.shell.extensions.lintel');
        this._glassSettings = this._safeGetSettings('org.gnome.shell.extensions.fluid-glass.glass', 'org.gnome.shell.extensions.liquid-glass@thinkingcoding1231.gmail.com');
        this._dockSettings = this._safeGetSettings('org.gnome.shell.extensions.fluid-glass.dock', 'org.gnome.shell.extensions.dash2dock-lite');

        const inGreeter = Boolean(Main.sessionMode?.isGreeter) || isGreeterProcess();
        if (inGreeter) {
            try {
                applyGreeterPrefsInGdm({
                    masterSettings: this._masterSettings,
                    glassSettings: this._glassSettings,
                    topbarSettings: this._topbarSettings,
                    onIconsUpdated: () => {
                        try {
                            St.TextureCache.get_default()?.rescan_icon_theme?.();
                        } catch (_e) {}
                    },
                });
                console.log('[FluidGlass] Synchronized login screen glass & icons from user profile');
            } catch (err) {
                console.error('[FluidGlass] Failed to apply greeter sync:', err);
            }
        } else if (!Main.sessionMode?.isLocked) {
            try {
                this._greeterSync = new GreeterSyncWatcher(
                    this._masterSettings,
                    this._glassSettings,
                    this._topbarSettings
                );
                this._greeterSync.enable();
            } catch (err) {
                console.error('[FluidGlass] Failed to start greeter sync watcher:', err);
            }
            try {
                this._legacyThemeSync = new LegacyThemeSync();
                this._legacyThemeSync.enable();
            } catch (err) {
                console.error('[FluidGlass] Failed to start legacy theme sync:', err);
            }
        }

        const extensionPath = this.dir.get_path();
        initGlassResources(extensionPath, this._glassSettings, console);

        if (this._masterSettings.get_boolean('enable-topbar')) {
            try {
                this._topbar = new PanelController(this._createTopbarAdapter(extensionPath));
                this._topbar.enable();
                console.log('[FluidGlass] Topbar & Tahoe Control Center enabled');
            } catch (err) {
                console.error('[FluidGlass] Failed to initialize Topbar:', err);
            }
        }

        if (this._masterSettings.get_boolean('enable-glass-shaders')) {
            try {
                this._glass = new GlassEngine(extensionPath, this._glassSettings, () => this.openPreferences());
                this._glass.enable();
                initGlassResources(extensionPath, this._glassSettings, this._glass?._logger);
                console.log('[FluidGlass] GLSL Glass Shader engine enabled');
            } catch (err) {
                console.error('[FluidGlass] Failed to initialize Glass Engine:', err);
            }
        }

        const isLockedOrGreeter = !!(Main.sessionMode?.isGreeter || Main.sessionMode?.isLocked);
        if (!isLockedOrGreeter && this._masterSettings.get_boolean('enable-dock')) {
            try {
                this._dock = new DockSubsystem(this);
                this._dock.enable();
                console.log('[FluidGlass] Dock subsystem enabled');
            } catch (err) {
                console.error('[FluidGlass] Failed to initialize Dock:', err);
            }
        }

        this._settingsSignals = [];
        this._settingsSignals.push(
            this._masterSettings.connect('changed::enable-topbar', () => this._syncTopbarState()),
            this._masterSettings.connect('changed::enable-glass-shaders', () => this._syncGlassState()),
            this._masterSettings.connect('changed::enable-dock', () => this._syncDockState())
        );

        console.log('[FluidGlass] All subsystems initialized successfully.');
    }

    _syncDockState() {
        const isLockedOrGreeter = !!(Main.sessionMode?.isGreeter || Main.sessionMode?.isLocked);
        const want = !isLockedOrGreeter && this._masterSettings.get_boolean('enable-dock');
        if (want && !this._dock) {
            this._dock = new DockSubsystem(this);
            this._dock.enable();
        } else if (!want && this._dock) {
            this._dock.disable();
            this._dock = null;
        }
    }

    _syncGlassState() {
        const want = this._masterSettings.get_boolean('enable-glass-shaders');
        const extensionPath = this.dir.get_path();
        if (want && !this._glass) {
            this._glass = new GlassEngine(extensionPath, this._glassSettings, () => this.openPreferences());
            this._glass.enable();
        } else if (!want && this._glass) {
            this._glass.disable();
            this._glass = null;
        }
    }

    _createTopbarAdapter(extensionPath) {
        return {
            dir: this.dir,
            path: extensionPath,
            uuid: this.uuid,
            metadata: this.metadata,
            getSettings: (schemaId = 'org.gnome.shell.extensions.fluid-glass.topbar') => this._safeGetSettings(schemaId, 'org.gnome.shell.extensions.lintel'),
            getMasterSettings: () => this._masterSettings,
            getGlassSettings: () => this._glassSettings ?? this._safeGetSettings('org.gnome.shell.extensions.fluid-glass.glass', 'org.gnome.shell.extensions.liquid-glass@thinkingcoding1231.gmail.com'),
            getLogger: () => this._glass?._logger ?? console,
            openPreferences: () => this.openPreferences(),
        };
    }

    _syncTopbarState() {
        const want = this._masterSettings.get_boolean('enable-topbar');
        const extensionPath = this.dir.get_path();
        if (want && !this._topbar) {
            this._topbar = new PanelController(this._createTopbarAdapter(extensionPath));
            this._topbar.enable();
        } else if (!want && this._topbar) {
            this._topbar.destroy();
            this._topbar = null;
        }
    }

    disable() {
        console.log('[FluidGlass] Disabling Unified Fluid Glass Suite...');

        if (this._legacyThemeSync) {
            try {
                this._legacyThemeSync.disable();
            } catch (_e) {}
            this._legacyThemeSync = null;
        }

        if (this._greeterSync) {
            try {
                this._greeterSync.disable();
            } catch (_e) {}
            this._greeterSync = null;
        }

        if (this._settingsSignals) {
            for (const sig of this._settingsSignals) {
                this._masterSettings.disconnect(sig);
            }
            this._settingsSignals = [];
        }

        if (this._dock) {
            try {
                this._dock.disable();
            } catch (err) {
                console.error('[FluidGlass] Error disabling dock:', err);
            }
            this._dock = null;
        }

        if (this._glass) {
            try {
                this._glass.disable();
            } catch (err) {
                console.error('[FluidGlass] Error disabling glass engine:', err);
            }
            this._glass = null;
        }

        if (this._topbar) {
            try {
                this._topbar.destroy();
            } catch (err) {
                console.error('[FluidGlass] Error destroying topbar:', err);
            }
            this._topbar = null;
        }

        this._masterSettings = null;
        this._topbarSettings = null;
        this._glassSettings = null;
        this._dockSettings = null;

        console.log('[FluidGlass] Disabled cleanly.');
    }
}
