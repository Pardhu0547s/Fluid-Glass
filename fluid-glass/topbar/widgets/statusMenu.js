import GLib from 'gi://GLib';

const CLEAR_MENU_STYLE = 'background: transparent !important; background-color: transparent !important; background-image: none !important; border: none !important; box-shadow: none !important; -boxpointer-gap: 4px;';

export function styleStatusMenu(menu, contentClass = '') {
    menu.actor.add_style_class_name('fluid-glass-system-menu');
    menu.actor.add_style_class_name('fluid-glass-status-menu');
    menu.actor.add_style_class_name('fluid-glass-transparent');
    menu.actor.set_style(CLEAR_MENU_STYLE);
    menu.box.add_style_class_name('fluid-glass-system-menu-content');
    menu.box.add_style_class_name('fluid-glass-status-menu-content');
    menu.box.add_style_class_name('fluid-glass-transparent');
    menu.box.set_style(CLEAR_MENU_STYLE);
    if (contentClass)
        menu.box.add_style_class_name(contentClass);

    menu.connect('open-state-changed', (_m, open) => {
        if (open) {
            menu.actor.set_style(CLEAR_MENU_STYLE);
            menu.box.set_style(CLEAR_MENU_STYLE);
            alignRows(menu.box);
        }
    });
}

// GNOME puts a row's tick (its "ornament") first, which indents ticked rows
// past headings and plain rows. Moving it to the end of the row gives every
// row the same left edge, with ticks on the right as in the Wi-Fi menu.
function alignRows(actor) {
    for (const child of actor.get_children()) {
        const ornament = child._ornamentIcon;
        if (ornament && ornament.get_parent() === child && child.get_last_child() !== ornament) {
            child.set_child_above_sibling(ornament, null);
            if (child.label)
                child.label.x_expand = true;
        }
        alignRows(child);
    }
}

export function bindStatusToggle(toggleItem, getEnabled, setEnabled, onSettled) {
    let pendingState = null;
    let pendingTimerId = 0;
    let settleTimerId = 0;
    let syncing = false;

    const clearPending = () => {
        if (pendingTimerId) {
            GLib.Source.remove(pendingTimerId);
            pendingTimerId = 0;
        }
        pendingState = null;
    };

    const clearSettle = () => {
        if (settleTimerId) {
            GLib.Source.remove(settleTimerId);
            settleTimerId = 0;
        }
    };

    const scheduleSettle = () => {
        clearSettle();
        settleTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 140, () => {
            settleTimerId = 0;
            const sw = toggleItem?._switch;
            const align = sw?._handleAlignConstraint;
            if (sw && align) {
                const target = sw.state ? 1.0 : 0.0;
                if (Math.abs(align.factor - target) > 0.01) {
                    sw._handle?.remove_all_transitions?.();
                    align.factor = target;
                    sw._handle?.queue_relayout?.();
                    sw.queue_relayout?.();
                }
            }
            return GLib.SOURCE_REMOVE;
        });
    };

    toggleItem.connect('toggled', (_item, state) => {
        if (syncing)
            return;
        clearPending();
        pendingState = Boolean(state);
        pendingTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
            pendingTimerId = 0;
            pendingState = null;
            onSettled?.();
            return GLib.SOURCE_REMOVE;
        });
        scheduleSettle();
        setEnabled(state);
    });

    return {
        sync() {
            const actual = Boolean(getEnabled());
            if (pendingState !== null) {
                if (actual === pendingState)
                    clearPending();
                else
                    return;
            }
            syncing = true;
            try {
                toggleItem.setToggleState(actual);
            } finally {
                syncing = false;
            }
            scheduleSettle();
        },
        destroy() {
            clearPending();
            clearSettle();
        },
    };
}
