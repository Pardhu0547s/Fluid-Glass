import PangoCairo from 'gi://PangoCairo';
import Pango from 'gi://Pango';
import Cogl from 'gi://Cogl';
import Clutter from 'gi://Clutter';

function drawRotatedLine(ctx, color, width, angle, len, offset) {
    offset = offset || 0;
    ctx.save();
    ctx.rotate(angle);
    setColor(ctx, color, 1);
    ctx.setLineWidth(width);
    ctx.moveTo(0, offset);
    ctx.lineTo(0, len);
    ctx.stroke();
    ctx.restore();
}

function drawLine(ctx, color, width, x, y, x2, y2) {
    ctx.save();
    setColor(ctx, color, 1);
    ctx.setLineWidth(width);
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
}

function drawCircle(ctx, color, x, y, diameter, lineWidth) {
    ctx.save();
    setColor(ctx, color, 1);
    ctx.arc(x, y, diameter / 2 - diameter / 20, 0, 2 * Math.PI);
    ctx.setLineWidth(lineWidth || 0);
    if (lineWidth > 0) {
        ctx.stroke();
    } else {
        ctx.fill();
    }
    ctx.restore();
}

function drawRoundedRect(
    ctx,
    color,
    x,
    y,
    hSize,
    vSize,
    lineWidth,
    borderRadius
) {
    ctx.save();
    setColor(ctx, color, 1);
    ctx.translate(x, y);
    ctx.setLineWidth(lineWidth || 0);
    ctx.moveTo(borderRadius, 0);
    ctx.lineTo(hSize - borderRadius, 0);
    ctx.curveTo(hSize - borderRadius, 0, hSize, 0, hSize, borderRadius);
    ctx.lineTo(hSize, vSize - borderRadius);
    ctx.curveTo(
        hSize,
        vSize - borderRadius,
        hSize,
        vSize,
        hSize - borderRadius,
        vSize
    );
    ctx.lineTo(borderRadius, vSize);
    ctx.curveTo(borderRadius, vSize, 0, vSize, 0, vSize - borderRadius);
    ctx.lineTo(0, borderRadius);
    ctx.curveTo(0, borderRadius, 0, 0, borderRadius, 0);
    if (lineWidth == 0) {
        ctx.fill();
    } else {
        ctx.stroke();
    }
    ctx.restore();
}

function drawRect(ctx, color, x, y, hSize, vSize, lineWidth) {
    ctx.save();
    setColor(ctx, color, 1);
    ctx.translate(x, y);
    ctx.setLineWidth(lineWidth || 0);
    ctx.moveTo(0, 0);
    ctx.lineTo(hSize, 0);
    ctx.lineTo(hSize, vSize);
    ctx.lineTo(0, vSize);
    ctx.lineTo(0, 0);
    if (lineWidth == 0) {
        ctx.fill();
    } else {
        ctx.stroke();
    }
    ctx.restore();
}

function drawText(ctx, showtext, font = 'DejaVuSans 42') {
    ctx.save();
    let pl = PangoCairo.create_layout(ctx);
    pl.set_text(showtext, -1);
    pl.set_font_description(Pango.FontDescription.from_string(font));
    PangoCairo.update_layout(ctx, pl);
    let [w, h] = pl.get_pixel_size();
    ctx.relMoveTo(-w / 2, -h / 2);
    PangoCairo.show_layout(ctx, pl);
    ctx.relMoveTo(w / 2, 0);
    ctx.restore();
    return [w, h];
}

function setColor(ctx, clr, alpha) {
    if (typeof clr === 'string') {
        const fn = Cogl?.Color.from_string || Clutter?.Color.from_string;
        const [, cc] = fn(clr);
        ctx.setSourceRGBA(cc.red, cc.green, cc.blue, alpha);
    } else {
        if (clr.red) {
            ctx.setSourceRGBA(clr.red, clr.green, clr.blue, alpha);
        } else {
            ctx.setSourceRGBA(clr[0], clr[1], clr[2], alpha);
        }
    }
}

function setColorRgba(ctx, red, green, blue, alpha) {
    ctx.setSourceRGBA(red, green, blue, alpha);
}

export const Drawing = {
    setColor,
    setColorRgba,
    drawRotatedLine,
    drawLine,
    drawCircle,
    drawRect,
    drawRoundedRect,
    drawText,
};
