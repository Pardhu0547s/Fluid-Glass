// Control Center: the panel button icon (two switch tracks drawn with Cairo).
import Cairo from 'cairo';
import St from 'gi://St';

const CC_TRACK_WIDTH = 12.4;
const CC_TRACK_HEIGHT = 5.6;
const CC_TRACK_GAP = 1.2;
const CC_STROKE = 1.1;
const CC_KNOB_WIDTH = 4.6;
const CC_KNOB_HEIGHT = 2.8;

export function newControlCenterIcon() {
    const icon = new St.DrawingArea({
        style_class: 'system-status-icon fluid-glass-control-center-icon',
        width: 16,
        height: 16,
        reactive: false,
    });

    icon.connect('repaint', area => {
        const cr = area.get_context();
        const [width, height] = area.get_surface_size();
        const color = area.get_theme_node().get_foreground_color();
        const scale = Math.min(width, height) / 16;
        const offsetX = (width - 16 * scale) / 2;
        const offsetY = (height - 16 * scale) / 2;

        const px = v => offsetX + v * scale;
        const py = v => offsetY + v * scale;

        const capsule = (x, y, w, h) => {
            const r = h / 2;
            cr.newSubPath();
            cr.arc(px(x + r), py(y + r), r * scale,
                Math.PI / 2, Math.PI * 1.5);
            cr.arc(px(x + w - r), py(y + r), r * scale,
                Math.PI * 1.5, Math.PI / 2);
            cr.closePath();
        };

        const trackX = (16 - CC_TRACK_WIDTH) / 2;
        const upperY = (16 - (2 * CC_TRACK_HEIGHT + CC_TRACK_GAP)) / 2;
        const lowerY = upperY + CC_TRACK_HEIGHT + CC_TRACK_GAP;
        const knobInset = (CC_TRACK_HEIGHT - CC_KNOB_HEIGHT) / 2;
        const knobY = trackY => trackY + knobInset;

        cr.setSourceColor(color);
        cr.setLineWidth(CC_STROKE * scale);

        capsule(trackX + CC_STROKE / 2, upperY + CC_STROKE / 2,
            CC_TRACK_WIDTH - CC_STROKE, CC_TRACK_HEIGHT - CC_STROKE);
        cr.stroke();
        capsule(trackX + knobInset, knobY(upperY),
            CC_KNOB_WIDTH, CC_KNOB_HEIGHT);
        cr.fill();

        cr.setFillRule(Cairo.FillRule.EVEN_ODD);
        capsule(trackX, lowerY, CC_TRACK_WIDTH, CC_TRACK_HEIGHT);
        capsule(trackX + CC_TRACK_WIDTH - knobInset - CC_KNOB_WIDTH,
            knobY(lowerY), CC_KNOB_WIDTH, CC_KNOB_HEIGHT);
        cr.fill();

        cr.$dispose();
    });

    return icon;
}
