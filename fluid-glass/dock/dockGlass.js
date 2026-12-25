import { BackdropGlass } from '../glass/rendering/backdropGlass.js';
import {
    ensureGlassAllocated, isActorValid, placeScreenGlass, stackGlassBelow, GLASS_SHADOW_MAX_RADIUS, SHADER_PADDING,
} from '../glass/actors.js';
import { startSyncLoop, stopStageLoop } from '../glass/animation.js';
import { applyMaterial, materialKeys } from '../glass/material.js';

// The glass drawn in place of the Dock's background. It covers the Dock's
// monitor and shades only the part under the background, so that sliding or
// widening the Dock never resizes it.
export class DockGlass {
    glass = null;
    _expand = 0;
    _settingsIds = [];
    _mappedId = 0;
    // What the glass was last given: [x, y, width, height] on its monitor, and
    // where the background was on the stage then.
    _rect = null;
    _origin = null;
    _loopId = 0;
    _firstTickId = 0;
    _loopSlot = { get: () => this._loopId, set: id => { this._loopId = id; } };
    _firstTickSlot = { get: () => this._firstTickId, set: id => { this._firstTickId = id; } };

    constructor(extensionPath, dock, background, settings, logger) {
        this._extensionPath = extensionPath;
        this._dock = dock;
        this._background = background;
        this._settings = settings;
        this._logger = logger;
        const watch = (key, handler) => this._settingsIds.push(settings.connect(`changed::${key}`, handler));
        watch('enable-dock-glass', () => this._update());
        watch('dock-glass-expand', () => this._applyMaterial());
        for (const key of materialKeys(settings, 'dock'))
            watch(key, () => this._applyMaterial());
        this._update();
    }

    _update() {
        const wanted = this._settings.get_boolean('enable-dock-glass');
        if (wanted && !this.glass)
            this._create();
        else if (!wanted)
            this._remove();
    }

    _create() {
        this.glass = new BackdropGlass({
            extensionPath: this._extensionPath, settings: this._settings, logger: this._logger,
            owner: 'dock', outline: 'dock', carriesText: false,
        });
        this.glass.setPadding(SHADER_PADDING);
        this.glass.setIsDock(true);
        this.glass.setShadowMaxRadius(GLASS_SHADOW_MAX_RADIUS);
        this.glass.setLiveGeometryHook(() => this._followBackground());
        this._applyMaterial();
        this.glass.hide();
        this._background.opacity = 0;
        stackGlassBelow(this.glass, this._dock);
        this._mappedId = this._dock.connect('notify::mapped', () => this._startLoop());
        this._startLoop();
    }

    _applyMaterial() {
        if (!this.glass)
            return;
        this._expand = this._settings.get_int('dock-glass-expand');
        applyMaterial(this.glass, this._settings, 'dock');
        this.glass.queue_redraw();
    }

    _startLoop() {
        if (!this._dock.mapped) {
            this.glass.hide();
            return;
        }
        startSyncLoop(this._loopSlot, this._firstTickSlot, {
            alive: () => !!this.glass && isActorValid(this._dock) && this._dock.mapped,
            honourFreeze: true,
            errorTag: 'DockGlass',
            step: () => {
                ensureGlassAllocated(this.glass);
                this._sync();
            },
        });
    }

    _sync() {
        const monitor = this._dock._monitor;
        const [x, y] = this._background.get_transformed_position();
        const [w, h] = this._background.get_size();
        const shown = monitor && Number.isFinite(x) && Number.isFinite(y) && w > 9 && h > 9 && this._dock.opacity > 0
            && x < monitor.x + monitor.width - 1 && x + w > monitor.x + 1
            && y < monitor.y + monitor.height - 1 && y + h > monitor.y + 1;
        if (!shown) {
            this.glass.hide();
            return;
        }
        this.glass.show();
        this.glass.opacity = this._dock.opacity;
        const pad = SHADER_PADDING + this._expand;
        const rect = [x - monitor.x - pad, y - monitor.y - pad, w + pad * 2, h + pad * 2];
        const [resW, resH] = this.glass.getResolution();
        const moved = resW !== monitor.width || resH !== monitor.height
            || this.glass.x !== monitor.x || this.glass.y !== monitor.y
            || !this._rect || rect.some((v, i) => v !== this._rect[i]);
        if (moved) {
            placeScreenGlass(this.glass, monitor.x, monitor.y, monitor.width, monitor.height,
                { x: rect[0], y: rect[1], w: rect[2], h: rect[3] });
            this.glass.setResolution(monitor.width, monitor.height);
            this.glass.setGlassGeometry(...rect);
            this._rect = rect;
            this._origin = [x, y];
        }
        this.glass.syncSources(moved);
    }

    // While painting: the Dock may have moved since the last `_sync()`.
    _followBackground() {
        if (!this._rect || !this._background.mapped)
            return;
        const [x, y] = this._background.get_transformed_position();
        const [left, top, w, h] = this._rect;
        if (Number.isFinite(x) && Number.isFinite(y))
            this.glass.setGlassGeometry(left + x - this._origin[0], top + y - this._origin[1], w, h);
    }

    _remove() {
        stopStageLoop(this._loopSlot, this._firstTickSlot);
        if (!this.glass)
            return;
        if (isActorValid(this._dock)) {
            this._dock.disconnect(this._mappedId);
            this._background.opacity = 255;
        }
        this._mappedId = 0;
        this._rect = null;
        this.glass.cleanup();
        if (isActorValid(this.glass))
            this.glass.destroy();
        this.glass = null;
    }

    cleanup() {
        for (const id of this._settingsIds)
            this._settings.disconnect(id);
        this._settingsIds = [];
        this._remove();
    }
}
