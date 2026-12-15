import GObject from 'gi://GObject';
import Cairo from 'gi://cairo';
import St from 'gi://St';

import { Drawing } from '../drawing.js';

export const Calendar = GObject.registerClass(
    {
        GTypeName: 'FluidGlass_Dock_Calendar',},
    class Calendar extends St.Widget {
        _init(x, settings = {}) {
            super._init();

            let size = x || 400;

            this.settings = settings;
            this._canvas = new CalendarCanvas(settings);
            this._canvas.width = size;
            this._canvas.height = size;
            this.add_child(this._canvas);
        }

        redraw() {
            this._canvas.settings = this.settings;
            this.visible = true;
            this._canvas.redraw();
        }

        shouldHideIcon() {
            return true;
        }
    }
);

const CalendarCanvas = GObject.registerClass(
    {
        GTypeName: 'FluidGlass_Dock_CalendarCanvas',},
    class CalendarCanvas extends St.DrawingArea {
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

            let size = width;

            const bgColor = '#dddddd';
            const dayColor = '#000000';
            const dateColor = '#ff0000';

            ctx.setOperator(Cairo.Operator.CLEAR);
            ctx.paint();

            ctx.translate(size / 2, size / 2);
            ctx.setLineWidth(1);
            ctx.setLineCap(Cairo.LineCap.ROUND);
            ctx.setOperator(Cairo.Operator.SOURCE);

            let bgSize = size * 0.85;
            let offset = size - bgSize;

            const d0 = new Date();

            Drawing.drawRoundedRect(
                ctx,
                bgColor,
                -size / 2 + offset / 2,
                -size / 2 + offset / 2,
                bgSize,
                bgSize,
                0,
                16
            );
            Drawing.setColor(ctx, dateColor, 1.0);
            ctx.moveTo(0, 14);
            Drawing.drawText(ctx, `${d0.getDate()}`, 'DejaVuSans 40');

            let dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
            Drawing.setColor(ctx, dayColor, 1.0);
            ctx.moveTo(0, -24);
            Drawing.drawText(ctx, `${dayNames[d0.getDay()]}`, 'DejaVuSans 20');

            ctx.$dispose();
        }
    }
);
