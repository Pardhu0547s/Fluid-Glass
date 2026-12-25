// A maximized window that redraws itself on every frame, like a playing video.
// Run with: gjs -m busy-window.js
import Gtk from 'gi://Gtk?version=4.0';

const app = new Gtk.Application({application_id: 'local.fluidglass.BusyWindow'});
app.connect('activate', () => {
    const area = new Gtk.DrawingArea();
    let frame = 0;
    area.set_draw_func((_area, cr, width, height) => {
        cr.setSourceRGB(0.2, 0.4, 0.6);
        cr.paint();
        cr.setSourceRGB(0.9, 0.6, 0.2);
        for (let x = frame * 8 % 160; x < width; x += 160)
            cr.rectangle(x, 0, 80, height);
        cr.fill();
        cr.$dispose();
    });
    area.add_tick_callback(() => {
        frame++;
        area.queue_draw();
        return true;
    });
    const window = new Gtk.ApplicationWindow({application: app, title: 'Busy window', child: area});
    window.maximize();
    window.present();
});
app.run([]);
