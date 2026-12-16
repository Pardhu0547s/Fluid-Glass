// What the dock does when one of its settings changes. The new value is
// already in ext[key_with_underscores]; keys not listed need nothing more.

const redraw = ext => ext.animate();
const refresh = ext => ext.animate({ refresh: true });
const preview = ext => ext.animate({ preview: true });
const relayout = ext => {
    ext._updateLayout();
    ext.animate({ refresh: true });
};
const restyle = ext => {
    ext._updateStyle();
    ext._updateLayout();
    ext.animate();
};

// [keys, reaction]: settings that react the same way share one entry.
const REACTIONS = [
    [['lamp-app-animation'], ext => ext.integrations.hookCompiz()],
    [['animation-fps'], ext => ext._updateAnimationFPS()],
    [['debug-visual', 'peek-hidden-icons', 'dock-padding', 'edge-distance',
        'notification-badge-size', 'notification-badge-color', 'notification-badge-style',
        'running-indicator-size', 'running-indicator-color', 'running-indicator-style'], redraw],
    [['mounted-icon'], ext => {
        ext.services.checkMounts();
        ext.services._commitMounts();
        refresh(ext);
    }],
    // Show the new animation on the dock, when icons animate at all.
    [['animation-magnify', 'animation-spread', 'animation-rise', 'animation-rise-curve',
        'animation-bounce-height'], ext => {
        if (ext.animate_icons)
            preview(ext);
    }],
    [['clock-style', 'calendar-style'], ext => ext._updateWidgetStyle()],
    [['max-recent-items'], ext => {
        ext.services._debounceCheckDownloads();
        ext.services._debounceCheckRecents();
    }],
    [['apps-icon', 'apps-icon-front', 'calendar-icon', 'clock-icon', 'favorites-only'], refresh],
    [['downloads-path'], ext => ext.services.setupDownloads()],
    [['dock-location'], ext => {
        ext.recreateAllDocks();
        preview(ext);
    }],
    [['icon-resolution'], ext => {
        ext._updateIconResolution();
        ext._updateStyle();
        ext._updateLayout();
        ext._updateIconSpacing();
        redraw(ext);
    }],
    [['icon-effect'], ext => ext.docks.forEach(dock => dock._updateIconEffect())],
    [['icon-effect-color'], ext => {
        ext.docks.forEach(dock => dock._updateIconEffectColor(ext.icon_effect_color));
        redraw(ext);
    }],
    [['icon-spacing'], ext => ext._updateIconSpacing()],
    [['multi-monitor-preference'], ext => ext._updateMultiMonitorPreference()],
    [['icon-size', 'preferred-monitor', 'documents-icon'], relayout],
    [['autohide-dodge', 'autohide-dash'], ext => ext._updateAutohide()],
    [['shrink-icons'], ext => {
        ext._updateShrink();
        redraw(ext);
    }],
    [['border-radius'], ext => {
        ext._debouncedUpdateStyle();
        redraw(ext);
    }],
    [['separator-thickness'], ext => {
        ext._updateStyle();
        ext.recreateAllDocks();
        preview(ext);
    }],
    [['icon-border-color', 'icon-border-thickness', 'icon-border-radius', 'icon-background-color',
        'separator-color', 'border-color', 'border-thickness', 'customize-topbar', 'icon-shadow',
        'topbar-border-color', 'topbar-border-thickness', 'topbar-background-color',
        'topbar-foreground-color', 'customize-label', 'label-border-radius', 'label-border-color',
        'label-border-thickness', 'label-background-color', 'label-foreground-color', 'panel-mode'], restyle],
    [['background-color', 'blur-resolution', 'blur-background'], ext => {
        ext.integrations.hookBms();
        ext._updateBlurredBackground();
        restyle(ext);
    }],
    [['downloads-icon'], ext => {
        ext.services.setupDownloads();
        relayout(ext);
    }],
    [['trash-icon'], ext => {
        ext.services.setupTrash();
        relayout(ext);
    }],
];

export const SETTING_REACTIONS = new Map(
    REACTIONS.flatMap(([keys, reaction]) => keys.map(key => [key, reaction])));

export function reactToSetting(ext, name) {
    SETTING_REACTIONS.get(name)?.(ext);
}
