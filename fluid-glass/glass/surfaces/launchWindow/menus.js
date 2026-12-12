// LaunchWindow (the Applications window): Right-click menus, the options menu, dialogs (folders, reset, auto-sort) and toasts.
// These methods are added to LaunchWindow.prototype in ../launchWindowManager.js.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import { isActorValid } from '../../actors.js';
import { verticalBoxParams } from '../../shellVersion.js';
import {APP_FOLDER_CHILD_SCHEMA, slugifyFolderId} from './appFolders.js';

export const MenusMethods = {
    _showToast(message) {
        if (!this._popupLayer || !this._panel)
            return;
        if (this._toastTimeoutId) {
            GLib.Source.remove(this._toastTimeoutId);
            this._toastTimeoutId = 0;
        }
        if (this._toastActor && isActorValid(this._toastActor))
            this._toastActor.destroy();

        const toast = new St.Label({
            text: message,
            style_class: 'lw-toast',
        });
        this._popupLayer.add_child(toast);
        this._toastActor = toast;

        const [, tw] = toast.get_preferred_width(-1);
        const [, th] = toast.get_preferred_height(tw);
        const tx = Math.round(this._panel.x + (this._panel.width - tw) / 2);
        const ty = Math.round(this._panel.y + this._panel.height - th - 20);
        toast.set_position(tx, ty);
        toast.opacity = 0;
        toast.ease({
            opacity: 255,
            duration: 140,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });

        this._toastTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2200, () => {
            this._toastTimeoutId = 0;
            if (this._toastActor && isActorValid(this._toastActor)) {
                const actor = this._toastActor;
                this._toastActor = null;
                actor.ease({
                    opacity: 0,
                    duration: 180,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    onComplete: () => {
                        if (isActorValid(actor))
                            actor.destroy();
                    },
                });
            }
            return GLib.SOURCE_REMOVE;
        });
    },
    _closeActiveMenu() {
        if (this._activeMenu) {
            if (isActorValid(this._activeMenu))
                this._activeMenu.destroy();
            this._activeMenu = null;
        }
    },
    _showFloatingMenu(anchorActor, items, parentItems = null, fixedCoords = null) {
        this._closeActiveMenu();
        if (!this._popupLayer || !this._root)
            return;

        const menu = new St.BoxLayout({
            style_class: 'lw-popup-menu',
            reactive: true,
            ...verticalBoxParams(),
        });

        if (parentItems) {
            const backBtn = new St.Button({
                style_class: 'lw-menu-item lw-menu-back',
                label: '‹  Back',
                reactive: true,
                can_focus: true,
                x_expand: true,
            });
            backBtn.connect('clicked', () => {
                const pos = [menu.x, menu.y];
                this._showFloatingMenu(anchorActor, parentItems, null, pos);
            });
            menu.add_child(backBtn);
            menu.add_child(new St.Widget({
                style_class: 'lw-menu-separator',
                x_expand: true,
            }));
        }

        for (const item of items) {
            if (item.separator) {
                menu.add_child(new St.Widget({
                    style_class: 'lw-menu-separator',
                    x_expand: true,
                }));
                continue;
            }
            if (item.header) {
                menu.add_child(new St.Label({
                    text: item.header,
                    style_class: 'lw-menu-section-label',
                }));
                continue;
            }

            const row = new St.BoxLayout({
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const lbl = new St.Label({
                text: item.label,
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            row.add_child(lbl);

            if (item.submenu) {
                row.add_child(new St.Label({
                    text: '›',
                    style_class: 'lw-menu-chevron',
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            } else if (item.checked) {
                row.add_child(new St.Label({
                    text: '✓',
                    style_class: 'lw-menu-check',
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            }

            const btn = new St.Button({
                style_class: item.destructive ? 'lw-menu-item lw-menu-item-danger' : 'lw-menu-item',
                reactive: true,
                can_focus: true,
                x_expand: true,
                child: row,
            });
            btn.connect('clicked', () => {
                if (item.submenu) {
                    const pos = [menu.x, menu.y];
                    this._showFloatingMenu(anchorActor, item.submenu, items, pos);
                    return;
                }
                this._closeActiveMenu();
                item.action?.();
            });
            menu.add_child(btn);
        }

        this._popupLayer.add_child(menu);
        this._activeMenu = menu;

        const [, menuW] = menu.get_preferred_width(-1);
        const [, menuH] = menu.get_preferred_height(menuW);

        let mx;
        let my;
        if (fixedCoords) {
            mx = Math.max(12, Math.min(fixedCoords[0], this._root.width - menuW - 12));
            my = Math.max(12, Math.min(fixedCoords[1], this._root.height - menuH - 12));
        } else {
            const [ax, ay] = anchorActor.get_transformed_position();
            const [aw, ah] = anchorActor.get_transformed_size();
            const relAx = ax - this._root.x;
            const relAy = ay - this._root.y;

            mx = Math.round(relAx + aw - menuW);
            if (mx < 16)
                mx = Math.round(relAx);
            mx = Math.max(12, Math.min(mx, this._root.width - menuW - 12));

            my = Math.round(relAy + ah + 6);
            if (my + menuH > this._root.height - 12)
                my = Math.max(12, Math.round(relAy - menuH - 6));
        }

        menu.set_position(mx, my);
        menu.opacity = 0;
        menu.ease({
            opacity: 255,
            duration: 110,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
        // Grows out of the item it was opened from.
        if (fixedCoords) {
            this._popFloating(menu, 0, 0);
        } else {
            const [ax, ay] = anchorActor.get_transformed_position();
            const [aw] = anchorActor.get_transformed_size();
            const pivotX = Math.max(0, Math.min(1, (ax + aw / 2 - this._root.x - mx) / Math.max(1, menuW)));
            this._popFloating(menu, pivotX, my < ay - this._root.y ? 1 : 0);
        }
    },
    _toggleOptionsMenu() {
        if (this._activeMenu) {
            this._closeActiveMenu();
            return;
        }
        if (!this._moreBtn)
            return;

        const sortMode = this._settings.get_int('launchwindow-sort-mode');
        const chipSort = this._settings.get_int('launchwindow-folder-sort');
        const viewMode = this._settings.get_string('launchwindow-view-mode') || 'scroll';
        const showCats = this._settings.get_boolean('launchwindow-show-categories');
        const folders = this._getVisibleFolders(true);

        const folderManageItems = [
            {
                label: 'New Folder…',
                action: () => this._openFolderModal(null),
            },
            { separator: true },
            {
                label: 'Show Category Bar',
                checked: showCats,
                action: () => this._settings.set_boolean('launchwindow-show-categories', !showCats),
            },
        ];

        if (folders.length > 0) {
            folderManageItems.push({ separator: true });
            folderManageItems.push({ header: 'Manage Folders' });
            for (const f of folders) {
                folderManageItems.push({
                    label: f.name,
                    submenu: [
                        {
                            label: `Rename "${f.name}"…`,
                            action: () => this._openFolderModal(f),
                        },
                        { separator: true },
                        {
                            label: `Delete "${f.name}"`,
                            destructive: true,
                            action: () => this._deleteFolder(f),
                        },
                    ],
                });
            }
        }

        const items = [
            {
                label: 'Refresh Apps',
                action: () => {
                    this._rebuildChips();
                    this._rebuildGrid();
                    this._showToast('Applications refreshed');
                },
            },
            { separator: true },
            {
                label: 'Sort',
                submenu: [
                    { header: 'Applications' },
                    {
                        label: 'Custom Order',
                        checked: sortMode === 0,
                        action: () => this._settings.set_int('launchwindow-sort-mode', 0),
                    },
                    {
                        label: 'Alphabetical (A–Z)',
                        checked: sortMode === 1,
                        action: () => this._settings.set_int('launchwindow-sort-mode', 1),
                    },
                    {
                        label: 'Most Used',
                        checked: sortMode === 2,
                        action: () => this._settings.set_int('launchwindow-sort-mode', 2),
                    },
                    { separator: true },
                    { header: 'Folder Chips' },
                    {
                        label: 'Custom Chip Order',
                        checked: chipSort === 0,
                        action: () => this._settings.set_int('launchwindow-folder-sort', 0),
                    },
                    {
                        label: 'Alphabetical Chips (A–Z)',
                        checked: chipSort === 1,
                        action: () => this._settings.set_int('launchwindow-folder-sort', 1),
                    },
                ],
            },
            {
                label: 'Custom Folders',
                submenu: folderManageItems,
            },
            {
                label: 'Layout Backup',
                submenu: [
                    {
                        label: 'Save Layout Backup',
                        action: () => this._saveLayoutBackup(),
                    },
                    {
                        label: 'Restore Layout Backup',
                        action: () => this._restoreLayoutBackup(),
                    },
                    { separator: true },
                    {
                        label: 'Reset Custom Layout…',
                        destructive: true,
                        action: () => this._openResetLayoutModal(),
                    },
                ],
            },
            { separator: true },
            {
                label: viewMode === 'page' ? 'Switch to Scroll View' : 'Switch to Page View',
                action: () => {
                    this._settings.set_string('launchwindow-view-mode', viewMode === 'page' ? 'scroll' : 'page');
                },
            },
            {
                label: viewMode === 'list' ? 'Switch to Grid View' : 'Switch to List View',
                action: () => {
                    this._settings.set_string('launchwindow-view-mode', viewMode === 'list' ? 'scroll' : 'list');
                },
            },
            { separator: true },
            {
                label: 'LaunchWindow Settings…',
                action: () => {
                    this.close();
                    GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                        this._openPreferences();
                        return GLib.SOURCE_REMOVE;
                    });
                },
            },
        ];

        this._showFloatingMenu(this._moreBtn, items);
    },
    _openFolderChipMenu(chipActor, folder) {
        this._showFloatingMenu(chipActor, [
            {
                label: `Rename "${folder.name}"…`,
                action: () => this._openFolderModal(folder),
            },
            { separator: true },
            {
                label: `Delete "${folder.name}"`,
                destructive: true,
                action: () => this._deleteFolder(folder),
            },
        ]);
    },
    _openAppContextMenu(tileActor, app, index, currentAppsList) {
        const appId = app.get_id();
        const favs = AppFavorites.getAppFavorites();
        const isFav = favs.isFavorite(appId);
        const sortMode = this._settings.get_int('launchwindow-sort-mode');
        const folders = this._getVisibleFolders(true);

        const items = [
            {
                label: 'Open',
                action: () => this._activateApp(app),
            },
        ];

        if (app.can_open_new_window?.()) {
            items.push({
                label: 'New Window',
                action: () => this._activateApp(app, 0, true),
            });
        }

        items.push({
            label: isFav ? 'Remove from Dock' : 'Keep in Dock',
            action: () => {
                if (isFav)
                    favs.removeFavorite(appId);
                else
                    favs.addFavorite(appId);
            },
        });

        if (sortMode === 0 && !this._searchQuery && currentAppsList.length > 1) {
            items.push({ separator: true });
            if (index > 0) {
                items.push({
                    label: 'Move Earlier',
                    action: () => this._moveCustomApp(currentAppsList, index, index - 1),
                });
            }
            if (index < currentAppsList.length - 1) {
                items.push({
                    label: 'Move Later',
                    action: () => this._moveCustomApp(currentAppsList, index, index + 1),
                });
            }
        }

        if (folders.length > 0) {
            items.push({ separator: true });
            items.push({ header: 'Move to Category' });
            const inAny = folders.some(f => this._appBelongsToFolder(app, f));
            if (inAny) {
                items.push({
                    label: 'All Apps (Remove from Folder)',
                    action: () => {
                        for (const f of folders) {
                            if (this._appBelongsToFolder(app, f))
                                this._toggleAppInFolder(app, f, false, false);
                        }
                        this._rebuildChips();
                        this._rebuildGrid();
                    },
                });
            }
            for (const folder of folders) {
                const inFolder = this._appBelongsToFolder(app, folder);
                items.push({
                    label: folder.name,
                    checked: inFolder,
                    action: () => {
                        if (inFolder)
                            this._toggleAppInFolder(app, folder, false, true);
                        else
                            this._moveAppToFolderExclusive(app, folder);
                    },
                });
            }
        }

        this._showFloatingMenu(tileActor, items);
    },
    _closeActiveModal() {
        if (this._activeModal) {
            if (isActorValid(this._activeModal))
                this._activeModal.destroy();
            this._activeModal = null;
        }
        if (this._entry?.clutter_text && this._root && !this._closing)
            global.stage.set_key_focus(this._entry.clutter_text);
    },
    _centerModalCard(card) {
        const [, cw] = card.get_preferred_width(-1);
        const [, ch] = card.get_preferred_height(cw);
        const cx = Math.round(this._panel.x + (this._panel.width - cw) / 2);
        const cy = Math.round(this._panel.y + Math.max(36, (this._panel.height - ch) * 0.36));
        card.set_position(cx, cy);
        this._popFloating(card, 0.5, 0.5);
    },
    _openDisableAutoSortModal(onConfirm) {
        this._closeActiveModal();
        if (!this._popupLayer || !this._root)
            return;

        const card = new St.BoxLayout({
            style_class: 'lw-modal-card',
            reactive: true,
            ...verticalBoxParams(),
        });

        card.add_child(new St.Bin({
            style_class: 'lw-modal-badge',
            x_align: Clutter.ActorAlign.START,
            child: new St.Icon({
                icon_name: 'view-app-grid-symbolic',
                icon_size: 24,
            }),
        }));

        card.add_child(new St.Label({
            text: 'Disable Auto-Sort?',
            style_class: 'lw-modal-title',
        }));

        const sub = new St.Label({
            text: 'Moving apps manually will disable auto-sorting.',
            style_class: 'lw-modal-subtitle',
        });
        sub.clutter_text?.set({ line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR });
        card.add_child(sub);

        const stackActions = new St.BoxLayout({
            style_class: 'lw-modal-actions-vertical',
            x_expand: true,
            ...verticalBoxParams(),
        });

        const confirmBtn = new St.Button({
            style_class: 'lw-modal-btn lw-modal-btn-primary',
            label: 'Disable Auto-Sort',
            reactive: true,
            can_focus: true,
            x_expand: true,
        });
        const cancelBtn = new St.Button({
            style_class: 'lw-modal-btn lw-modal-btn-cancel',
            label: 'Cancel',
            reactive: true,
            can_focus: true,
            x_expand: true,
        });

        confirmBtn.connect('clicked', () => {
            this._closeActiveModal();
            onConfirm?.();
        });
        cancelBtn.connect('clicked', () => this._closeActiveModal());

        stackActions.add_child(confirmBtn);
        stackActions.add_child(cancelBtn);
        card.add_child(stackActions);

        this._popupLayer.add_child(card);
        this._activeModal = card;
        this._centerModalCard(card);
        global.stage.set_key_focus(confirmBtn);
    },
    _openResetLayoutModal() {
        this._closeActiveModal();
        if (!this._popupLayer || !this._root)
            return;

        const card = new St.BoxLayout({
            style_class: 'lw-modal-card',
            reactive: true,
            ...verticalBoxParams(),
        });

        card.add_child(new St.Bin({
            style_class: 'lw-modal-badge',
            x_align: Clutter.ActorAlign.START,
            child: new St.Icon({
                icon_name: 'view-app-grid-symbolic',
                icon_size: 24,
            }),
        }));

        card.add_child(new St.Label({
            text: 'Reset Custom Layout?',
            style_class: 'lw-modal-title',
        }));

        const sub = new St.Label({
            text: 'This resets custom app ordering and restores A-Z sorting.',
            style_class: 'lw-modal-subtitle',
        });
        sub.clutter_text?.set({ line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR });
        card.add_child(sub);

        const actions = new St.BoxLayout({
            style_class: 'lw-modal-actions',
            x_expand: true,
        });

        const cancelBtn = new St.Button({
            style_class: 'lw-modal-btn lw-modal-btn-cancel',
            label: 'Cancel',
            reactive: true,
            can_focus: true,
            x_expand: true,
        });
        const resetBtn = new St.Button({
            style_class: 'lw-modal-btn lw-modal-btn-danger',
            label: 'Reset',
            reactive: true,
            can_focus: true,
            x_expand: true,
        });

        cancelBtn.connect('clicked', () => this._closeActiveModal());
        resetBtn.connect('clicked', () => {
            this._settings.set_strv('launchwindow-custom-order', []);
            this._settings.set_strv('launchwindow-folder-order', []);
            this._settings.set_int('launchwindow-sort-mode', 1);
            this._closeActiveModal();
            this._rebuildChips();
            this._rebuildGrid();
            this._showToast('Layout reset to defaults');
        });

        actions.add_child(cancelBtn);
        actions.add_child(resetBtn);
        card.add_child(actions);

        this._popupLayer.add_child(card);
        this._activeModal = card;
        this._centerModalCard(card);
    },
    _openFolderModal(existingFolder = null) {
        this._closeActiveModal();
        if (!this._popupLayer || !this._root || !this._folderSettings)
            return;

        const card = new St.BoxLayout({
            style_class: 'lw-modal-card',
            reactive: true,
            ...verticalBoxParams(),
        });

        const badge = new St.Bin({
            style_class: 'lw-modal-badge',
            x_align: Clutter.ActorAlign.START,
            child: new St.Icon({
                icon_name: 'view-app-grid-symbolic',
                icon_size: 24,
            }),
        });

        const title = new St.Label({
            text: existingFolder ? 'Rename Folder' : 'New Folder',
            style_class: 'lw-modal-title',
        });

        const subtitle = new St.Label({
            text: existingFolder
                ? 'Enter a new name for this folder:'
                : 'Enter a name for the new folder:',
            style_class: 'lw-modal-subtitle',
        });

        const input = new St.Entry({
            style_class: 'lw-modal-entry',
            text: existingFolder ? existingFolder.name : '',
            hint_text: 'Folder name',
            can_focus: true,
            x_expand: true,
        });

        const actions = new St.BoxLayout({
            style_class: 'lw-modal-actions',
            x_expand: true,
        });

        const cancelBtn = new St.Button({
            style_class: 'lw-modal-btn lw-modal-btn-cancel',
            label: 'Cancel',
            reactive: true,
            can_focus: true,
            x_expand: true,
        });

        const submitBtn = new St.Button({
            style_class: 'lw-modal-btn lw-modal-btn-primary',
            label: existingFolder ? 'Save' : 'Create',
            reactive: true,
            can_focus: true,
            x_expand: true,
        });

        const commit = () => {
            const name = (input.text || '').trim();
            if (!name)
                return;
            if (existingFolder) {
                existingFolder.settings.set_string('name', name);
                existingFolder.settings.set_boolean('translate', false);
            } else {
                const currentIds = this._folderSettings.get_strv('folder-children') || [];
                const newId = slugifyFolderId(name, currentIds);
                const path = `${this._folderSettings.path}folders/${newId}/`;
                const fSettings = new Gio.Settings({
                    schema_id: APP_FOLDER_CHILD_SCHEMA,
                    path,
                });
                fSettings.set_string('name', name);
                fSettings.set_boolean('translate', false);
                fSettings.set_strv('apps', []);
                fSettings.set_strv('categories', []);
                fSettings.set_strv('excluded-apps', []);
                this._sessionCreatedFolders.add(newId);
                this._folderSettings.set_strv('folder-children', [...currentIds, newId]);
                this._activeCategory = newId;
                if (!this._settings.get_boolean('launchwindow-show-categories'))
                    this._settings.set_boolean('launchwindow-show-categories', true);
            }
            this._closeActiveModal();
            this._rebuildChips();
            this._rebuildGrid();
        };

        cancelBtn.connect('clicked', () => this._closeActiveModal());
        submitBtn.connect('clicked', commit);
        input.clutter_text.connect('activate', commit);

        actions.add_child(cancelBtn);
        actions.add_child(submitBtn);

        card.add_child(badge);
        card.add_child(title);
        card.add_child(subtitle);
        card.add_child(input);
        card.add_child(actions);

        this._popupLayer.add_child(card);
        this._activeModal = card;
        this._centerModalCard(card);

        if (input.clutter_text) {
            global.stage.set_key_focus(input.clutter_text);
            input.clutter_text.set_selection(0, -1);
        }
    },
};
