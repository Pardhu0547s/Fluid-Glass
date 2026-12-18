// Live BackdropGlass actors, for services that look at every glass surface
// (see ../textBlurMonitor.js). It imports nothing, so any module can use it
// without creating an import cycle.
export const liveBackdropGlasses = new Set();
