import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import {reportError} from '../core/report.js';

const BG_GROUP_NAME = 'FluidGlass-AppGrid-Background';

// Settings that change how the overview looks behind the app launcher.
const SETTINGS_KEYS = [
    'app-grid-search-width',
    'app-grid-apple-style',
    'app-grid-wallpaper-bg',
    'app-grid-bg-blur',
    'app-grid-bg-brightness',
];

class AppGridBackgroundController {
    constructor(settings) {
        this._settings = settings;
        this._bgGroup = null;
        this._bgManagers = [];
        this._monitorsConId = 0;
        this._showingConId = 0;
        this._stateConId = 0;
    }

    enable() {
        const overviewGroup = Main.layoutManager?.overviewGroup;
        const controls = Main.overview?._overview?.controls;
        if (!overviewGroup || !controls)
            return;

        this._destroyBgGroup();
        overviewGroup.add_style_class_name?.('fluid-glass-vgrid-bg-active');

        this._bgGroup = new Meta.BackgroundGroup({
            name: BG_GROUP_NAME,
            opacity: Main.layoutManager._startingUp ? 0 : 255,
        });
        overviewGroup.add_child(this._bgGroup);
        this._restack();
        this._rebuildMonitors();

        if (!this._monitorsConId) {
            this._monitorsConId = Main.layoutManager.connect('monitors-changed', () => {
                if (this._bgGroup)
                    this._rebuildMonitors();
            });
        }
        if (!this._showingConId) {
            this._showingConId = Main.overview.connect('showing', () => {
                this._restack();
                this._syncState();
            });
        }
        if (!this._stateConId && controls._stateAdjustment) {
            this._stateConId = controls._stateAdjustment.connect('notify::value', () => {
                this._syncState();
            });
        }
        this._syncState();
    }

    _restack() {
        const overviewGroup = Main.layoutManager?.overviewGroup;
        if (!overviewGroup || !this._bgGroup || !Main.overview?._overview)
            return;
        try {
            overviewGroup.set_child_below_sibling(this._bgGroup, Main.overview._overview);
            overviewGroup.set_child_at_index(this._bgGroup, 0);
        } catch (_e) {
            reportError('glass/appGridManager.js AppGridBackgroundController._restack', _e);
        }
    }

    _rebuildMonitors() {
        this._destroyManagers();
        if (!this._bgGroup)
            return;
        for (const monitor of Main.layoutManager.monitors) {
            const bgm = new Background.BackgroundManager({
                monitorIndex: monitor.index,
                container: this._bgGroup,
                vignette: true,
            });
            if (bgm.backgroundActor?.content) {
                bgm.backgroundActor.content.vignette_sharpness = 0;
            }
            this._applyBlurAndBrightness(bgm);
            bgm._changedId = bgm.connect('changed', () => {
                GLib.idle_add(GLib.PRIORITY_LOW, () => {
                    if (this._bgGroup)
                        this._applyBlurAndBrightness(bgm);
                    return GLib.SOURCE_REMOVE;
                });
            });
            this._bgManagers.push(bgm);
        }
    }

    _applyBlurAndBrightness(bgm) {
        const actor = bgm?.backgroundActor;
        if (!actor)
            return;
        const blur = this._settings.get_int('app-grid-bg-blur');
        const brightness = this._settings.get_double('app-grid-bg-brightness');
        if (actor.content)
            actor.content.brightness = brightness;

        let effect = actor.get_effect('fg-vgrid-blur');
        if (blur <= 0) {
            if (effect)
                actor.remove_effect(effect);
            return;
        }
        if (!effect) {
            effect = new Shell.BlurEffect({mode: Shell.BlurMode.ACTOR});
            actor.add_effect_with_name('fg-vgrid-blur', effect);
        }
        if ('sigma' in effect)
            effect.sigma = blur;
        else if ('radius' in effect)
            effect.radius = blur * 2;
        if ('brightness' in effect)
            effect.brightness = brightness;
    }

    updateSettings() {
        for (const bgm of this._bgManagers)
            this._applyBlurAndBrightness(bgm);
        this._syncState();
    }

    _syncState() {
        if (!this._bgGroup)
            return;
        const adj = Main.overview?._overview?.controls?._stateAdjustment;
        const val = adj ? adj.value : 1;
        if (val <= 0) {
            this._bgGroup.visible = false;
            return;
        }
        this._bgGroup.visible = true;
        const alpha = Math.min(Math.max(val, 0), 1);
        this._bgGroup.opacity = Math.round(alpha * 255);
        const targetBrightness = this._settings.get_double('app-grid-bg-brightness');
        const curBrightness = 1.0 + (targetBrightness - 1.0) * alpha;
        for (const bgm of this._bgManagers) {
            if (bgm.backgroundActor?.content)
                bgm.backgroundActor.content.brightness = curBrightness;
        }
    }

    _destroyManagers() {
        for (const bgm of this._bgManagers) {
            try {
                if (bgm._changedId)
                    bgm.disconnect(bgm._changedId);
                bgm.destroy();
            } catch (_e) {
                reportError('glass/appGridManager.js AppGridBackgroundController._destroyManagers', _e);
            }
        }
        this._bgManagers = [];
    }

    _destroyBgGroup() {
        this._destroyManagers();
        if (this._bgGroup) {
            try {
                this._bgGroup.destroy();
            } catch (_e) {
                reportError('glass/appGridManager.js AppGridBackgroundController._destroyBgGroup', _e);
            }
            this._bgGroup = null;
        }
    }

    disable() {
        if (this._monitorsConId) {
            try {
                Main.layoutManager.disconnect(this._monitorsConId);
            } catch (_e) {
                reportError('glass/appGridManager.js AppGridBackgroundController.disable', _e);
            }
            this._monitorsConId = 0;
        }
        if (this._showingConId) {
            try {
                Main.overview.disconnect(this._showingConId);
            } catch (_e) {
                reportError('glass/appGridManager.js AppGridBackgroundController.disable', _e);
            }
            this._showingConId = 0;
        }
        if (this._stateConId) {
            try {
                Main.overview?._overview?.controls?._stateAdjustment?.disconnect(this._stateConId);
            } catch (_e) {
                reportError('glass/appGridManager.js AppGridBackgroundController.disable', _e);
            }
            this._stateConId = 0;
        }
        this._destroyBgGroup();
        Main.layoutManager?.overviewGroup?.remove_style_class_name?.('fluid-glass-vgrid-bg-active');
    }
}

// Styles GNOME's overview behind the app launcher: an optional blurred
// wallpaper background and a glass search bar.
export class AppGridManager {
    constructor(path, settings, logger) {
        this._settings = settings;
        this._logger = logger;
        this._settingsIds = [];
        this._reapplyIdleId = 0;
        this._savedSearchWidth = null;
        this._bgController = new AppGridBackgroundController(settings);
    }

    setup() {
        for (const key of SETTINGS_KEYS)
            this._settingsIds.push(this._settings.connect(`changed::${key}`, () => this._scheduleApply()));
        this._apply();
    }

    _searchEntry() {
        return Main.overview?.searchEntry ?? Main.overview?._overview?.controls?._searchEntry ?? null;
    }

    _scheduleApply() {
        if (this._reapplyIdleId)
            return;
        this._reapplyIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._reapplyIdleId = 0;
            this._apply();
            return GLib.SOURCE_REMOVE;
        });
    }

    _apply() {
        if (this._settings.get_boolean('app-grid-wallpaper-bg')) {
            if (!this._bgController._bgGroup)
                this._bgController.enable();
            else
                this._bgController.updateSettings();
        } else {
            this._bgController.disable();
        }

        const searchEntry = this._searchEntry();
        if (!searchEntry)
            return;
        this._savedSearchWidth ??= searchEntry.width;
        const searchWidth = this._settings.get_int('app-grid-search-width');
        if (searchWidth > 0)
            searchEntry.set_width(searchWidth);
        if (this._settings.get_boolean('app-grid-apple-style'))
            searchEntry.add_style_class_name('fluid-glass-vgrid-search');
        else
            searchEntry.remove_style_class_name('fluid-glass-vgrid-search');
    }

    cleanup() {
        if (this._reapplyIdleId) {
            GLib.Source.remove(this._reapplyIdleId);
            this._reapplyIdleId = 0;
        }
        for (const id of this._settingsIds)
            this._settings.disconnect(id);
        this._settingsIds = [];
        this._bgController.disable();
        const searchEntry = this._searchEntry();
        if (searchEntry) {
            searchEntry.remove_style_class_name('fluid-glass-vgrid-search');
            if (this._savedSearchWidth > 0)
                searchEntry.set_width(this._savedSearchWidth);
        }
    }
}
