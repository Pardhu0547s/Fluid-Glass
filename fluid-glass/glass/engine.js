import '../core/guard.js';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { logger } from '../core/log.js';

import {MenuManager} from './surfaces/menuManager.js';
import {PanelMenuManager, ExtraDateMenuManager} from './surfaces/panelMenuManager.js';
import {NotificationManager} from './surfaces/notificationManager.js';
import {QuickSettingsManager} from './surfaces/quickSettingsManager.js';
import {OsdManager} from './surfaces/osdManager.js';
import {DialogManager} from './surfaces/dialogManager.js';
import {DesktopLayer} from './desktop/desktopLayer.js';
import {Launcher} from './surfaces/launcherManager.js';
import {IconStyler} from './iconStyle/iconStyler.js';
import {AppGridManager} from './surfaces/appGridManager.js';
import {LaunchWindow} from './surfaces/launchWindowManager.js';
import {adaptiveColorTweener} from './animation.js';
import {trackViewPaints, untrackViewPaints} from './rendering/backdropGlass.js';
import {clearShaderSources} from './rendering/pipelines.js';
import {TextBlurMonitor} from './textBlurMonitor.js';

const QUICK_SETTINGS_DELAY_MS = 1500;

export class GlassEngine {
    constructor(extensionPath, settings, openPreferencesFn) {
        this._path = extensionPath;
        this._settings = settings;
        this._openPreferences = openPreferencesFn || (() => {});
        this._logger = logger;
    }

    enable() {
        trackViewPaints();

        const path = this._path;
        const settings = this._settings;
        const logger = this._logger;

        this._menuManager = new MenuManager(path, settings, logger);
        this._menuManager.setup();

        this._extraDateMenuManager = new ExtraDateMenuManager(path, settings, logger);
        this._extraDateMenuManager.setup();

        this._panelMenuManager = new PanelMenuManager(path, settings, logger);
        this._panelMenuManager.setup();

        const hasOverview = Boolean(Main.overview?._overview?.controls) &&
      !Main.sessionMode?.isGreeter;

        if (hasOverview) {
            this._desktopLayer = new DesktopLayer(path, settings, logger, this._openPreferences);
            this._desktopLayer.setup();

            this._iconStyler = new IconStyler(path, settings, logger);
            this._iconStyler.setup();

            this._appGridManager = new AppGridManager(path, settings, logger);
            this._appGridManager.setup();

            this._launchWindow = new LaunchWindow(path, settings, logger, this._openPreferences);
            this._launchWindow.setup();

            this._launcher = new Launcher(path, settings, logger, this._iconStyler);
            this._launcher.setup();
        }


        this._notificationManager = new NotificationManager(path, settings, logger);
        this._notificationManager.setup();

        this._osdManager = new OsdManager(path, settings, logger);
        this._osdManager.setup();

        this._dialogManager = new DialogManager(path, settings, logger);
        this._dialogManager.setup();

        this._textBlurMonitor = new TextBlurMonitor(settings);
        this._textBlurMonitor.start();

        this._quickSettingsTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, QUICK_SETTINGS_DELAY_MS, () => {
            this._quickSettingsTimeoutId = 0;
            this._quickSettingsManager = new QuickSettingsManager(path, settings, logger);
            this._quickSettingsManager.setup();
            return GLib.SOURCE_REMOVE;
        });
    }

    disable() {
        adaptiveColorTweener.stopAll();

        this._textBlurMonitor?.stop();
        this._textBlurMonitor = null;

        if (this._quickSettingsTimeoutId) {
            GLib.Source.remove(this._quickSettingsTimeoutId);
            this._quickSettingsTimeoutId = 0;
        }

        this._panelMenuManager?.cleanup();
        this._panelMenuManager = null;

        this._dialogManager?.cleanup();
        this._dialogManager = null;

        this._desktopLayer?.cleanup();
        this._desktopLayer = null;

        this._launcher?.cleanup();
        this._launcher = null;


        this._menuManager?.cleanup();
        this._menuManager = null;

        this._extraDateMenuManager?.cleanup();
        this._extraDateMenuManager = null;

        this._quickSettingsManager?.cleanup();
        this._quickSettingsManager = null;

        this._launchWindow?.cleanup();
        this._launchWindow = null;

        this._appGridManager?.cleanup();
        this._appGridManager = null;

        this._iconStyler?.cleanup();
        this._iconStyler = null;

        this._notificationManager?.cleanup();
        this._notificationManager = null;

        this._osdManager?.cleanup();
        this._osdManager = null;

        untrackViewPaints();
        clearShaderSources();
    }
}
