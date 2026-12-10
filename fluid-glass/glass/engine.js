import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {UIManager} from './uiManager.js';
import {PanelMenuManager, ExtraDateMenuManager} from './panelMenuManager.js';
import {NotificationManager} from './notificationManager.js';
import {QuickSettingsManager} from './quickSettingsManager.js';
import {OsdManager} from './osdManager.js';
import {DialogManager} from './dialogManager.js';
import {DesktopLayer} from './desktop/desktopLayer.js';
import {Launcher} from './launcherManager.js';
import {IconStyler} from './iconStyle/iconStyler.js';
import {AppGridManager} from './appGridManager.js';
import {LaunchWindow} from './launchWindowManager.js';
import {Logger, setUtilsLogger} from './logger.js';
import {adaptiveColorTweener} from './animation.js';
import {trackViewPaints, untrackViewPaints} from './rendering/backdropGlass.js';
import {clearShaderSources} from './rendering/pipelines.js';

const QUICK_SETTINGS_DELAY_MS = 1500;

// Every glass "manager" exposes setup()/cleanup(). They are created in this
// order and torn down in reverse; managers flagged `overview` need the
// overview (absent on the login screen). `delayed` ones start after the panel
// has settled, because Quick Settings items are added asynchronously.
const MANAGERS = [
    {name: 'ui', create: c => new UIManager(c.path, c.settings, c.logger)},
    {name: 'extraDateMenu', create: c => new ExtraDateMenuManager(c.path, c.settings, c.logger)},
    {name: 'panelMenu', create: c => new PanelMenuManager(c.path, c.settings, c.logger)},
    {name: 'desktop', overview: true, create: c => new DesktopLayer(c.path, c.settings, c.logger, c.openPreferences)},
    {name: 'iconStyler', overview: true, create: c => new IconStyler(c.path, c.settings, c.logger)},
    {name: 'appGrid', overview: true, create: c => new AppGridManager(c.path, c.settings, c.logger)},
    {name: 'launchWindow', overview: true, create: c => new LaunchWindow(c.path, c.settings, c.logger, c.openPreferences)},
    {name: 'launcher', overview: true, create: c => new Launcher(c.path, c.settings, c.logger, c.managers.get('iconStyler'))},
    {name: 'notification', create: c => new NotificationManager(c.path, c.settings, c.logger)},
    {name: 'osd', create: c => new OsdManager(c.path, c.settings, c.logger)},
    {name: 'dialog', create: c => new DialogManager(c.path, c.settings, c.logger)},
    {name: 'quickSettings', delayed: true, create: c => new QuickSettingsManager(c.path, c.settings, c.logger)},
];

export class GlassEngine {
    constructor(extensionPath, settings, openPreferences) {
        this._ctx = {
            path: extensionPath,
            settings,
            logger: new Logger(settings),
            openPreferences: openPreferences ?? (() => {}),
            managers: new Map(),
        };
        this._logger = this._ctx.logger;
        this._delayId = 0;
    }

    enable() {
        setUtilsLogger(this._logger);
        trackViewPaints();

        const hasOverview = Boolean(Main.overview?._overview?.controls) && !Main.sessionMode?.isGreeter;
        for (const spec of MANAGERS) {
            if (!spec.delayed && (hasOverview || !spec.overview))
                this._start(spec);
        }

        this._delayId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, QUICK_SETTINGS_DELAY_MS, () => {
            this._delayId = 0;
            MANAGERS.filter(spec => spec.delayed).forEach(spec => this._start(spec));
            return GLib.SOURCE_REMOVE;
        });
    }

    disable() {
        if (this._delayId) {
            GLib.Source.remove(this._delayId);
            this._delayId = 0;
        }
        adaptiveColorTweener.stopAll();

        const started = [...this._ctx.managers.entries()].reverse();
        for (const [name, manager] of started) {
            try {
                manager.cleanup();
            } catch (err) {
                console.error(`[FluidGlass] glass manager ${name} cleanup failed:`, err);
            }
        }
        this._ctx.managers.clear();

        untrackViewPaints();
        clearShaderSources();
    }

    _start(spec) {
        let manager = null;
        try {
            manager = spec.create(this._ctx);
            this._ctx.managers.set(spec.name, manager);
            manager.setup();
        } catch (err) {
            console.error(`[FluidGlass] glass manager ${spec.name} failed to start:`, err);
            if (manager) {
                try {
                    manager.cleanup();
                } catch (_e) {
                    // Already reported the root cause above.
                }
                this._ctx.managers.delete(spec.name);
            }
        }
    }
}
