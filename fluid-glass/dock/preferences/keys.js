'use strict';

import { PrefKeys } from './prefKeys.js';

export const schemaId = 'org.gnome.shell.extensions.fluid-glass.dock';

export const SettingsKeys = () => {
  let settingsKeys = new PrefKeys();
  settingsKeys.setKeys({
    'debug-visual': {
      default_value: false,
      widget_type: 'switch',
    },
    'shrink-icons': {
      default_value: false,
      widget_type: 'switch',
    },
    'icon-size': {
      default_value: 0,
      widget_type: 'scale',
    },
    'animate-icons-unmute': {
      default_value: true,
      widget_type: 'switch',
    },
    'animate-icons': {
      default_value: true,
      widget_type: 'switch',
    },
    'open-app-animation': {
      default_value: false,
      widget_type: 'switch',
    },
    'lamp-app-animation': {
      default_value: false,
      widget_type: 'switch',
    },
    'autohide-dash': {
      default_value: true,
      widget_type: 'switch',
    },
    'autohide-dodge': {
      default_value: true,
      widget_type: 'switch',
    },
    'pressure-sense': {
      default_value: true,
      widget_type: 'switch',
    },
    'autohide-speed': {
      default_value: 0.5,
      widget_type: 'scale',
    },
    'background-color': {
      default_value: [0, 0, 0, 0.5],
      widget_type: 'color',
    },
    'customize-topbar': {
      default_value: false,
      widget_type: 'switch',
    },
    'topbar-border-thickness': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'topbar-border-color': {
      default_value: [1, 1, 1, 1],
      widget_type: 'color',
    },
    'topbar-background-color': {
      default_value: [0, 0, 0, 0.5],
      widget_type: 'color',
    },
    'topbar-foreground-color': {
      default_value: [0, 0, 0, 0],
      widget_type: 'color',
    },
    'customize-label': {
      default_value: false,
      widget_type: 'switch',
    },
    'hide-labels': {
      default_value: false,
      widget_type: 'switch',
    },
    'label-border-radius': {
      default_value: 0,
      widget_type: 'scale',
    },
    'label-border-thickness': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'label-border-color': {
      default_value: [1, 1, 1, 1],
      widget_type: 'color',
    },
    'label-background-color': {
      default_value: [0, 0, 0, 0.5],
      widget_type: 'color',
    },
    'label-foreground-color': {
      default_value: [0, 0, 0, 0],
      widget_type: 'color',
    },
    'favorites-only': {
      default_value: false,
      widget_type: 'switch',
    },
    'apps-icon': {
      default_value: true,
      widget_type: 'switch',
    },
    'apps-icon-front': {
      default_value: false,
      widget_type: 'switch',
    },
    'trash-icon': {
      default_value: false,
      widget_type: 'switch',
    },
    'downloads-icon': {
      default_value: false,
      widget_type: 'switch',
    },
    'downloads-path': {
      default_value: '',
      widget_type: 'string',
    },
    'downloads-icon-rotate-labels': {
      default_value: false,
      widget_type: 'switch',
    },
    'documents-icon': {
      default_value: false,
      widget_type: 'switch',
    },
    'max-recent-items': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'mounted-icon': {
      default_value: false,
      widget_type: 'switch',
    },
    'clock-icon': {
      default_value: false,
      widget_type: 'switch',
    },
    'clock-style': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'calendar-icon': {
      default_value: false,
      widget_type: 'switch',
    },
    'calendar-style': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'peek-hidden-icons': {
      default_value: false,
      widget_type: 'switch',
    },
    'animation-fps': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'animation-bounce-height': {
      default_value: 0,
      widget_type: 'scale',
    },
    'animation-bounce-frequency': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'items-pullout-angle': {
      default_value: 0,
      widget_type: 'scale',
    },
    'animation-magnify': {
      default_value: 0,
      widget_type: 'scale',
    },
    'animation-spread': {
      default_value: 0,
      widget_type: 'scale',
    },
    'animation-rise': {
      default_value: 0,
      widget_type: 'scale',
    },
    'animation-rise-curve': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'icon-shadow': {
      default_value: true,
      widget_type: 'switch',
    },
    'edge-distance': {
      default_value: 0.72,
      widget_type: 'scale',
    },
    'border-radius': {
      default_value: 0,
      widget_type: 'scale',
    },
    'border-thickness': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'border-color': {
      default_value: [1, 1, 1, 1],
      widget_type: 'color',
    },
    'separator-thickness': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'separator-color': {
      default_value: [1, 1, 1, 1],
      widget_type: 'color',
    },
    'icon-border-radius': {
      default_value: 0,
      widget_type: 'scale',
    },
    'icon-border-thickness': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'icon-border-color': {
      default_value: [1, 1, 1, 1],
      widget_type: 'color',
    },
    'icon-background-color': {
      default_value: [1, 1, 1, 0],
      widget_type: 'color',
    },
    'dock-padding': {
      default_value: 0.5,
      widget_type: 'scale',
    },
    'icon-spacing': {
      default_value: 0.5,
      widget_type: 'scale',
    },
    'panel-mode': {
      default_value: false,
      widget_type: 'switch',
    },
    'running-indicator-size': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'running-indicator-style': {
      default_value: 0,
      widget_type: 'dropdown',
      options: [
        'default',
        'dots',
        'dot',
        'dashes',
        'dash',
        'squares',
        'square',
        'segmented',
        'solid',
        'triangles',
        'triangle',
        'diamonds',
        'diamond',
        'binary',
      ],
    },
    'running-indicator-color': {
      default_value: [1, 1, 1, 1],
      widget_type: 'color',
    },
    'notification-badge-size': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'notification-badge-style': {
      default_value: 0,
      widget_type: 'dropdown',
      options: ['default', 'dot', 'dash', 'square', 'triangle', 'diamond'],
    },
    'notification-badge-color': {
      default_value: [1, 1, 1, 1],
      widget_type: 'color',
    },
    'preferred-monitor': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'multi-monitor-preference': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'dock-location': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'icon-resolution': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'icon-effect': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'icon-effect-color': {
      default_value: [1, 1, 1, 1],
      widget_type: 'color',
    },
    'msg-to-ext': {
      default_value: '',
      widget_type: 'string',
    },
    'pressure-sense-sensitivity': {
      default_value: 0.4,
      widget_type: 'scale',
    },
    'scroll-sensitivity': {
      default_value: 0.4,
      widget_type: 'scale',
    },
    'drawing-accent-color': {
      default_value: [1.0, 0, 0, 1.0],
      widget_type: 'color',
    },
    'drawing-secondary-color': {
      default_value: [1.0, 0.6, 0, 1.0],
      widget_type: 'color',
    },
    'drawing-dark-color': {
      default_value: [0.2, 0.2, 0.2, 1.0],
      widget_type: 'color',
    },
    'drawing-light-color': {
      default_value: [1.0, 1.0, 1.0, 1.0],
      widget_type: 'color',
    },
    'drawing-dark-foreground': {
      default_value: [0.8, 0.8, 0.8, 1.0],
      widget_type: 'color',
    },
    'drawing-light-foreground': {
      default_value: [0.3, 0.3, 0.3, 1.0],
      widget_type: 'color',
    },
    'multi-monitor-filter': {
      default_value: 0,
      widget_type: 'dropdown',
    },
    'overview-transparent-background': {
      default_value: false,
      widget_type: 'switch',
    },
    'overview-transparent-topbar-background': {
      default_value: false,
      widget_type: 'switch',
    },
  });

  return settingsKeys;
};
