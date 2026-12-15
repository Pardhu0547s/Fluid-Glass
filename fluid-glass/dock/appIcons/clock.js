import GObject from 'gi://GObject';
import Cairo from 'gi://cairo';
import St from 'gi://St';

import { Drawing } from '../drawing.js';

function _drawFrame(ctx, size, settings) {
    if (!settings.frame) {
        return;
    }
    let { background, border, borderWidth } = settings.frame;
    let radius = 18;

    ctx.save();
    let bgSize = size * settings.frame.size;
    Drawing.drawRoundedRect(
        ctx,
        background,
        -bgSize / 2,
        -bgSize / 2,
        bgSize,
        bgSize,
        0,
        radius
    );
    if (borderWidth) {
        Drawing.drawRoundedRect(
            ctx,
            border,
            -bgSize / 2,
            -bgSize / 2,
            bgSize,
            bgSize,
            borderWidth,
            radius
        );
    }
    ctx.restore();
}

function _drawDial(ctx, size, settings) {
    if (!settings.dial) {
        return;
    }
    let { background, border, borderWidth } = settings.dial;

    ctx.save();
    let bgSize = size * settings.dial.size;
    Drawing.drawCircle(ctx, background, 0, 0, bgSize);
    if (borderWidth) {
        Drawing.drawCircle(ctx, border, 0, 0, bgSize, borderWidth);
    }
    ctx.restore();
}

function _drawMarks(ctx, size, settings) {
    if (!settings.marks) {
        return;
    }
    let { color, width } = settings.marks;

    ctx.save();

    for (let i = 0; i < 12; i++) {
        let a = (360 / 12) * i;
        let mark = size * 0.75;
        Drawing.drawRotatedLine(
            ctx,
            color,
            width,
            a * (Math.PI / 180),
            -Math.floor((size * 0.9) / 2.7),
            -Math.floor(mark / 2.7)
        );
    }

    ctx.restore();
}

function _drawHands(ctx, size, date, settings) {
    const { hour, minute } = settings.hands;
    const d0 = date;
    let h0 = d0.getHours();
    const m0 = d0.getMinutes();

    Drawing.drawRotatedLine(
        ctx,
        minute,
        size / 20,
        (h0 * 30 + (m0 * 30) / 60) * (Math.PI / 180),
        -Math.floor(size / 3.7)
    );
    Drawing.drawCircle(ctx, minute, 0, 0, size / 12);
    Drawing.drawRotatedLine(
        ctx,
        hour,
        size / 33,
        m0 * 6 * (Math.PI / 180),
        -Math.floor(size / 2.7)
    );
}

function _drawClock(ctx, date, x, y, size, settings) {
    ctx.save();
    ctx.translate(x, y);
    ctx.moveTo(0, 0);

    _drawFrame(ctx, size, settings);
    _drawDial(ctx, size, settings);
    _drawMarks(ctx, size, settings);
    _drawHands(ctx, size, date, settings);

    ctx.restore();
}

export const Clock = GObject.registerClass(
    {
        GTypeName: 'FluidGlass_Dock_Clock',},
    class Clock extends St.Widget {
        _init(x, settings = {}) {
            super._init();

            let size = x || 400;

            this.settings = settings;
            this._canvas = new ClockCanvas(settings);
            this._canvas.width = size;
            this._canvas.height = size;
            this.add_child(this._canvas);
        }

        redraw() {
            this._canvas.settings = this.settings;
            this._canvas.redraw();
        }

        shouldHideIcon() {
            return this._canvas && this._canvas._hideIcon;
        }
    }
);

const ClockCanvas = GObject.registerClass(
    {
        GTypeName: 'FluidGlass_Dock_ClockCanvas',},
    class ClockCanvas extends St.DrawingArea {
        _init(settings = {}) {
            super._init();

            this.settings = {
                dark_color: [0.2, 0.2, 0.2, 1.0],
                light_color: [1.0, 1.0, 1.0, 1.0],
                accent_color: [1.0, 0.0, 0.0, 1.0],
                ...settings,
            };
        }

        redraw() {
            this.queue_repaint();
        }

        vfunc_repaint() {
            let ctx = this.get_context();
            let [width] = this.get_surface_size();
            ctx.setOperator(Cairo.Operator.CLEAR);
            ctx.paint();

            let size = width;

            ctx.translate(size / 2, size / 2);
            ctx.setLineWidth(1);
            ctx.setLineCap(Cairo.LineCap.ROUND);
            ctx.setOperator(Cairo.Operator.SOURCE);

            let {
                dark_color: darkColor,
                light_color: lightColor,
                accent_color: accentColor,
                dark_foreground: darkForeground,
                light_foreground: lightForeground,
                clock_style: clockStyle,
            } = this.settings;

            let hideIcon = false;

            let style = {
                hands: {
                    hour: accentColor,
                    minute: lightColor,
                },
                marks: {
                    color: [0.5, 0.5, 0.5, 1],
                    width: 0,
                },
                dial: {
                    size: 0.84,
                    background: darkColor,
                    border: [0.85, 0.85, 0.85, 1],
                    borderWidth: 0,
                },
                frame: {
                    size: 0.9,
                    background: [0.5, 0.5, 0.5, 1],
                    border: [0.25, 0.25, 0.25, 1],
                    borderWidth: 0,
                },
            };

            clockStyle = clockStyle % 7;

            switch (clockStyle) {
                case 7: {
                    style.dial.size = 0.92;
                    style.dial.background = lightColor;
                    style.hands.minute = darkColor;
                    style.frame.background = lightForeground;
                    style.marks.color = lightForeground;
                    style.marks.width = 2;
                    break;
                }
                case 6: {
                    style.dial.size = 0.92;
                    style.frame.background = darkForeground;
                    style.marks.color = darkForeground;
                    style.marks.width = 2;
                    break;
                }
                case 5: {
                    style.dial.size = 0.92;
                    style.dial.background = lightColor;
                    style.hands.minute = darkColor;
                    style.frame.background = lightForeground;
                    style = {
                        ...style,
                        marks: null,
                    };
                    break;
                }
                case 4: {
                    style.dial.size = 0.92;
                    style.frame.background = darkForeground;
                    style.marks.color = darkForeground;
                    style.marks.width = 2;
                    style = {
                        ...style,
                        marks: null,
                    };
                    break;
                }
                case 3: {
                    style.dial.size = 0.95;
                    style.dial.border = darkColor;
                    style.dial.borderWidth = 3;
                    style.dial.background = lightColor;
                    style.hands.minute = darkColor;
                    style.marks.color = lightForeground;
                    style.marks.width = 2;
                    style = {
                        ...style,
                        frame: null,
                    };
                    hideIcon = true;
                    break;
                }
                case 2: {
                    style.dial.size = 0.95;
                    style.dial.border = lightColor;
                    style.dial.borderWidth = 3;
                    style.dial.background = darkColor;
                    style.marks.color = darkForeground;
                    style.marks.width = 2;
                    style = {
                        ...style,
                        frame: null,
                    };
                    hideIcon = true;
                    break;
                }

                case 1: {
                    style.dial.size = 0.95;
                    style.dial.border = darkColor;
                    style.dial.borderWidth = 3;
                    style.dial.background = lightColor;
                    style.hands.minute = darkColor;
                    style = {
                        ...style,
                        marks: null,
                        frame: null,
                    };
                    hideIcon = true;
                    break;
                }
                case 0:
                default: {
                    style.dial.size = 0.95;
                    style.dial.border = lightColor;
                    style.dial.borderWidth = 3;
                    style.dial.background = darkColor;
                    style = {
                        ...style,
                        marks: null,
                        frame: null,
                    };
                    hideIcon = true;
                    break;
                }

            }

            _drawClock(ctx, new Date(), 0, 0, size, style);

            this._hideIcon = hideIcon;
            ctx.$dispose();
        }
    }
);
