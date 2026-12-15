// Notification Center: Now Playing widget.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {MediaService} from '../../services/media.js';
import {CCMediaCard} from '../ccTile.js';

import {CLEAR_THEME_STYLE} from './common.js';

export const MediaWidget = GObject.registerClass({
    GTypeName: 'FluidGlass_MediaWidget',
}, class MediaWidget extends St.BoxLayout {
    _init(size) {
        super._init({
            style_class: `fluid-glass-nc-widget-card fluid-glass-nc-widget-${size} ` +
                'fluid-glass-nc-media-widget',
            style: CLEAR_THEME_STYLE,
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        this._destroyed = false;
        this._service = new MediaService();
        this._card = new CCMediaCard('fluid-glass-nc-media-content');
        this._card.y_expand = true;
        this._card.connect('previous', () => this._service?.previous());
        this._card.connect('play-pause', () => this._service?.playPause());
        this._card.connect('next', () => this._service?.next());
        this.add_child(this._card);
        this._serviceId = this._service.connect('changed', () => this._sync());
        this.connect('destroy', () => this._dispose());
        this._sync();
    }

    refresh() {
        this._sync();
    }

    _sync() {
        if (!this._service)
            return;
        this.visible = this._service.available;
        if (this.visible) {
            this._card.setTrack(
                this._service.title,
                this._service.artist,
                this._service.artUrl,
                this._service.playing);
        }
    }

    _dispose() {
        if (this._destroyed)
            return;
        this._destroyed = true;
        if (this._serviceId && this._service)
            this._service.disconnect(this._serviceId);
        this._serviceId = 0;
        this._service?.destroy();
        this._service = null;
        this._card = null;
    }
});

