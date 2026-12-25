// App grid: the wallpaper behind the app grid (blur and brightness per monitor) and during workspace switches.
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import * as WorkspaceAnimation from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';
import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import { reportError } from '../../core/log.js';

const BG_GROUP_NAME = 'FluidGlass-AppGrid-Background';

export class AppGridBackgroundController {
    constructor(settings) {
        this._settings = settings;
        this._bgGroup = null;
        this._bgManagers = [];
        this._wsInjection = null;
        this._monitorsConId = 0;
        this._showingConId = 0;
        this._stateConId = 0;
    }

    enable() {
        this._enableWorkspaceSwitchBg();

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
        } catch (e) {
            reportError('glass/surfaces/appGridBackground.js _restack', e);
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
                // Expected: the object may already be gone.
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
                // Expected: the object may already be gone.
            }
            this._bgGroup = null;
        }
    }

    _enableWorkspaceSwitchBg() {
        if (this._wsInjection)
            return;
        this._wsInjection = new InjectionManager();
        if (!WorkspaceAnimation.MonitorGroup?.prototype?._init)
            return;
        const controller = this;
        this._wsInjection.overrideMethod(WorkspaceAnimation.MonitorGroup.prototype, '_init', original => {
            return function (...args) {
                original.apply(this, args);
                controller._attachWorkspaceSwitchBg(this);
            };
        });
    }

    _disableWorkspaceSwitchBg() {
        if (!this._wsInjection)
            return;
        this._wsInjection.clear();
        this._wsInjection = null;
    }

    _applyWorkspaceActorBlur(bgm, monitor) {
        const actor = bgm?.backgroundActor;
        if (!actor)
            return;
        if (actor.content)
            actor.content.vignette_sharpness = 0;
        this._applyBlurAndBrightness(bgm);
        const blur = this._settings.get_int('app-grid-bg-blur');
        if (blur > 0 && monitor?.width > 0 && monitor?.height > 0) {
            const padScale = 1 + (blur * 2.4) / Math.min(monitor.width, monitor.height);
            actor.set_pivot_point(0.5, 0.5);
            actor.set_scale(padScale, padScale);
        } else {
            actor.set_scale(1, 1);
        }
    }

    _attachWorkspaceSwitchBg(monitorGroup) {
        const monitor = monitorGroup?._monitor;
        if (!monitor)
            return;
        monitorGroup.set_style('background-color: #0b0e14 !important;');

        const bgGroup = new Meta.BackgroundGroup({
            name: 'FluidGlass-WorkspaceSwitch-Background',
            reactive: false,
        });
        const firstChild = monitorGroup.get_first_child();
        if (firstChild)
            monitorGroup.insert_child_below(bgGroup, firstChild);
        else
            monitorGroup.add_child(bgGroup);

        const bgm = new Background.BackgroundManager({
            container: bgGroup,
            monitorIndex: monitor.index,
            controlPosition: false,
            vignette: true,
        });
        this._applyWorkspaceActorBlur(bgm, monitor);

        const changedId = bgm.connect('changed', () => {
            GLib.idle_add(GLib.PRIORITY_LOW, () => {
                if (bgm.backgroundActor)
                    this._applyWorkspaceActorBlur(bgm, monitor);
                return GLib.SOURCE_REMOVE;
            });
        });

        monitorGroup.connect('destroy', () => {
            try {
                if (changedId)
                    bgm.disconnect(changedId);
                bgm.destroy();
            } catch (_e) {
                // Expected: the object may already be gone.
            }
        });
    }

    disable() {
        this._disableWorkspaceSwitchBg();
        if (this._monitorsConId) {
            try {
                Main.layoutManager.disconnect(this._monitorsConId);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._monitorsConId = 0;
        }
        if (this._showingConId) {
            try {
                Main.overview.disconnect(this._showingConId);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._showingConId = 0;
        }
        if (this._stateConId) {
            try {
                Main.overview?._overview?.controls?._stateAdjustment?.disconnect(this._stateConId);
            } catch (_e) {
                // Expected: the object may already be gone.
            }
            this._stateConId = 0;
        }
        this._destroyBgGroup();
        Main.layoutManager?.overviewGroup?.remove_style_class_name?.('fluid-glass-vgrid-bg-active');
    }
}
