import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Slider from 'resource:///org/gnome/shell/ui/slider.js';

import {_} from '../i18n.js';

export const CCTile = GObject.registerClass({
    GTypeName: 'FluidGlass_CCTile',
}, class CCTile extends St.Button {
    _init(iconName, title, styleClass = '') {
        const classes = ['fluid-glass-cc-tile', styleClass]
            .filter(Boolean).join(' ');
        super._init({
            style_class: classes,
            accessible_name: title,
            can_focus: true,
            x_expand: true,
            toggle_mode: true,
        });

        const box = new St.BoxLayout({
            style_class: 'fluid-glass-cc-tile-box',
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const iconProps = typeof iconName === 'string'
            ? {icon_name: iconName}
            : {gicon: iconName};
        this._icon = new St.Icon({
            ...iconProps,
            style_class: 'fluid-glass-cc-tile-icon',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._iconBadge = new St.Bin({
            style_class: 'fluid-glass-cc-tile-icon-badge',
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
            child: this._icon,
        });
        this._labels = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'fluid-glass-cc-tile-labels',
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._title = new St.Label({
            text: title,
            style_class: 'fluid-glass-cc-tile-title',
            x_align: Clutter.ActorAlign.START,
        });
        this._status = new St.Label({
            style_class: 'fluid-glass-cc-tile-status',
            x_align: Clutter.ActorAlign.START,
            visible: false,
        });
        this._title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._status.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._labels.add_child(this._title);
        this._labels.add_child(this._status);
        box.add_child(this._iconBadge);
        box.add_child(this._labels);
        this.set_child(box);
    }

    setCompact(compact) {
        this._labels.visible = !compact;
        this._iconBadge.x_expand = compact;
        this._iconBadge.x_align = compact
            ? Clutter.ActorAlign.CENTER
            : Clutter.ActorAlign.START;
        if (compact)
            this.add_style_class_name('fluid-glass-cc-tile-compact');
        else
            this.remove_style_class_name('fluid-glass-cc-tile-compact');
    }

    setTitle(text) {
        this._title.text = text;
        this.accessible_name = text;
    }

    setActive(active, statusText = '') {
        this.checked = active;
        if (active) {
            this._icon.add_style_pseudo_class('checked');
            this._iconBadge.add_style_pseudo_class('checked');
        } else {
            this._icon.remove_style_pseudo_class('checked');
            this._iconBadge.remove_style_pseudo_class('checked');
        }
        this._status.text = statusText;
        this._status.visible = Boolean(statusText);
    }

    setIcon(name) {
        this._icon.icon_name = name;
    }

    setGicon(gicon) {
        if (gicon)
            this._icon.gicon = gicon;
    }
});

function _sfIcon(filename, fallbackName = '') {
    try {
        const uri = new URL(`../icons/${filename}`, import.meta.url).href;
        const file = Gio.File.new_for_uri(uri);
        if (file.query_exists(null))
            return new Gio.FileIcon({file});
    } catch (_e) {
    }
    return fallbackName;
}

export const CCMediaCard = GObject.registerClass({
    GTypeName: 'FluidGlass_CCMediaCard',
    Signals: {
        previous: {},
        'play-pause': {},
        next: {},
    },
},
class CCMediaCard extends St.BoxLayout {
    _init(styleClass = 'fluid-glass-cc-media') {
        super._init({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: styleClass,
            accessible_name: _('Now Playing'),
            x_expand: true,
            y_expand: true,
        });

        this._currentArtUrl = null;
        this._playingState = null;

        this._artwork = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            style_class: 'fluid-glass-cc-media-artwork',
            icon_size: 20,
            width: 42,
            height: 42,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._artBin = new St.Bin({
            style_class: 'fluid-glass-cc-media-artwork-bin',
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.START,
            child: this._artwork,
        });
        this.add_child(this._artBin);

        const metadata = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'fluid-glass-cc-media-metadata',
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._title = new St.Label({
            text: _('Not Playing'),
            style_class: 'fluid-glass-cc-media-title',
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
        });
        this._artist = new St.Label({
            text: '',
            style_class: 'fluid-glass-cc-media-artist',
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
            visible: false,
        });
        this._title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._artist.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        metadata.add_child(this._title);
        metadata.add_child(this._artist);
        this.add_child(metadata);

        const controls = new St.BoxLayout({
            style_class: 'fluid-glass-cc-media-controls',
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.END,
        });
        this._playGicon = _sfIcon('tahoe-media-play-symbolic.svg', 'media-playback-start-symbolic');
        this._pauseGicon = _sfIcon('tahoe-media-pause-symbolic.svg', 'media-playback-pause-symbolic');
        const actions = [
            [_sfIcon('tahoe-media-backward-symbolic.svg', 'media-skip-backward-symbolic'), _('Previous'), 'previous'],
            [this._playGicon, _('Play'), 'play-pause'],
            [_sfIcon('tahoe-media-forward-symbolic.svg', 'media-skip-forward-symbolic'), _('Next'), 'next'],
        ];
        this._mediaButtons = [];
        for (const [iconRef, label, signal] of actions) {
            const isPlay = signal === 'play-pause';
            const iconProps = typeof iconRef === 'string'
                ? {icon_name: iconRef}
                : {gicon: iconRef};
            const icon = new St.Icon({
                ...iconProps,
                style_class: isPlay
                    ? 'fluid-glass-cc-media-control fluid-glass-cc-media-play-icon'
                    : 'fluid-glass-cc-media-control',
            });
            if (isPlay)
                this._playIcon = icon;
            const button = new St.Button({
                style_class: isPlay
                    ? 'fluid-glass-cc-media-button fluid-glass-cc-media-play'
                    : 'fluid-glass-cc-media-button',
                accessible_name: label,
                can_focus: true,
                x_expand: true,
                child: icon,
            });
            button.connect('clicked', () => this.emit(signal));
            controls.add_child(button);
            this._mediaButtons.push(button);
        }
        this.add_child(controls);
    }

    setControlsSensitive(sensitive) {
        const allow = Boolean(sensitive);
        for (const btn of this._mediaButtons) {
            btn.reactive = allow;
            btn.can_focus = allow;
            btn.opacity = allow ? 255 : 130;
        }
    }

    setTrack(title, artist, artUrl, playing) {
        const nextTitle = title || _('Not Playing');
        if (this._title.text !== nextTitle)
            this._title.text = nextTitle;

        const nextArtist = artist || '';
        if (this._artist.text !== nextArtist) {
            this._artist.text = nextArtist;
            this._artist.visible = Boolean(artist);
        }

        const isPlaying = Boolean(playing);
        if (this._playingState !== isPlaying) {
            this._playingState = isPlaying;
            const target = isPlaying ? this._pauseGicon : this._playGicon;
            if (typeof target === 'string')
                this._playIcon.icon_name = target;
            else
                this._playIcon.gicon = target;
        }

        const nextArtUrl = artUrl || '';
        if (this._currentArtUrl !== nextArtUrl) {
            this._currentArtUrl = nextArtUrl;
            if (nextArtUrl) {
                try {
                    const escaped = nextArtUrl.replace(/"/g, '\\"');
                    this._artBin.set_style(
                        `background-image: url("${escaped}"); ` +
                        'background-size: cover; background-position: center; background-repeat: no-repeat;'
                    );
                    this._artwork.visible = false;
                    return;
                } catch (_e) {
                }
            }
            this._artBin.set_style(null);
            this._artwork.visible = true;
            if (this._artwork.gicon)
                this._artwork.gicon = null;
            this._artwork.icon_size = 20;
            if (this._artwork.icon_name !== 'audio-x-generic-symbolic')
                this._artwork.icon_name = 'audio-x-generic-symbolic';
        }
    }
});

export const CCSlider = GObject.registerClass({
    GTypeName: 'FluidGlass_CCSlider',
    Signals: {
        'moved': {param_types: [GObject.TYPE_DOUBLE]},
        'icon-clicked': {},
        'accessory-clicked': {},
    },
}, class CCSlider extends St.BoxLayout {
    _init(title, iconName, trailingIconName = '', iconClickable = false, accessoryIconName = '') {
        super._init({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'fluid-glass-cc-slider',
            accessible_name: title,
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });

        this._block = false;
        this._iconClickable = iconClickable;
        this.add_child(new St.Label({
            text: title,
            style_class: 'fluid-glass-cc-slider-title',
            x_align: Clutter.ActorAlign.START,
        }));

        const row = new St.BoxLayout({
            style_class: 'fluid-glass-cc-slider-row',
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const leadProps = typeof iconName === 'string'
            ? {icon_name: iconName}
            : {gicon: iconName};
        this._icon = new St.Icon({
            ...leadProps,
            style_class: 'fluid-glass-cc-slider-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._iconButton = new St.Button({
            style_class: 'fluid-glass-cc-slider-icon-button',
            accessible_name: iconClickable ? _('Toggle %s').format(title) : title,
            can_focus: iconClickable,
            reactive: iconClickable,
            y_align: Clutter.ActorAlign.CENTER,
            child: this._icon,
        });
        this._iconButton.connect('clicked', () => this.emit('icon-clicked'));
        row.add_child(this._iconButton);

        this._slider = new Slider.Slider(0);
        this._slider.add_style_class_name('fluid-glass-cc-track');
        this._slider.accessible_name = _('%s level').format(title);
        this._slider.x_expand = true;
        this._slider.x_align = Clutter.ActorAlign.FILL;
        this._slider.y_align = Clutter.ActorAlign.CENTER;
        this._slider.connect('notify::value', () => {
            if (!this._block)
                this.emit('moved', this._slider.value);
        });
        row.add_child(this._slider);

        if (trailingIconName) {
            const trailProps = typeof trailingIconName === 'string'
                ? {icon_name: trailingIconName}
                : {gicon: trailingIconName};
            row.add_child(new St.Icon({
                ...trailProps,
                style_class: 'fluid-glass-cc-slider-trailing-icon',
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }

        if (accessoryIconName) {
            const accProps = typeof accessoryIconName === 'string'
                ? {icon_name: accessoryIconName}
                : {gicon: accessoryIconName};
            const accIcon = new St.Icon({
                ...accProps,
                style_class: 'fluid-glass-cc-slider-accessory-icon',
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._accessoryButton = new St.Button({
                style_class: 'fluid-glass-cc-slider-accessory-button',
                accessible_name: _('%s Settings').format(title),
                can_focus: true,
                y_align: Clutter.ActorAlign.CENTER,
                child: accIcon,
            });
            this._accessoryButton.connect('clicked', () => this.emit('accessory-clicked'));
            row.add_child(this._accessoryButton);
        }
        this.add_child(row);
    }

    setValue(fraction) {
        const clamped = Math.max(0, Math.min(1, fraction));
        if (Math.abs(this._slider.value - clamped) < 0.001)
            return;
        this._block = true;
        this._slider.value = clamped;
        this._block = false;
    }

    setIcon(nameOrGicon) {
        if (!nameOrGicon)
            return;
        if (typeof nameOrGicon === 'string') {
            if (this._icon.icon_name !== nameOrGicon)
                this._icon.icon_name = nameOrGicon;
        } else if (this._icon.gicon !== nameOrGicon) {
            this._icon.gicon = nameOrGicon;
        }
    }

    setAvailable(available) {
        this._slider.reactive = available;
        this._iconButton.reactive = available && this._iconClickable;
        this._iconButton.can_focus = available && this._iconClickable;
        this.opacity = available ? 255 : 150;
    }

    setAccessoryVisible(visible) {
        if (this._accessoryButton)
            this._accessoryButton.visible = Boolean(visible);
    }
});
