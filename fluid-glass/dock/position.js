// Dock: which screen edge the dock sits on, its alignment, and which way its popups open.
import St from 'gi://St';

export const DockPosition = {
    BOTTOM: 'bottom',
    LEFT: 'left',
    RIGHT: 'right',
    TOP: 'top',
};

export function popupSideForPosition(position) {
    switch (position) {
        case DockPosition.LEFT:
            return St.Side.LEFT;
        case DockPosition.RIGHT:
            return St.Side.RIGHT;
        case DockPosition.TOP:
            return St.Side.TOP;
        default:
            return St.Side.BOTTOM;
    }
}

export const DockAlignment = {
    CENTER: 'center',
    START: 'start',
    END: 'end',
};
