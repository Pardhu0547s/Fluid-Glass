// LaunchWindow (the Applications window): Folders and categories: which apps show under each chip, moving apps between folders, and backing up / restoring the layout.
// These methods are added to LaunchWindow.prototype in ../launchWindowManager.js.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {APP_FOLDER_CHILD_SCHEMA, listsIntersect, getAppCategories} from './appFolders.js';
import { reportError } from '../../../core/log.js';

export const FoldersMethods = {

    _getFoldersList() {
        if (!this._folderSettings)
            return [];
        const ids = this._folderSettings.get_strv('folder-children') || [];
        const basePath = `${this._folderSettings.path}folders/`;
        const result = [];
        for (const id of ids) {
            try {
                const fSettings = new Gio.Settings({
                    schema_id: APP_FOLDER_CHILD_SCHEMA,
                    path: `${basePath}${id}/`,
                });
                let name = fSettings.get_string('name') || id;
                const translate = fSettings.get_boolean('translate');
                if (translate) {
                    const translated = Shell.util_get_translated_folder_name?.(name);
                    if (translated)
                        name = translated;
                }
                const apps = fSettings.get_strv('apps') || [];
                const categories = fSettings.get_strv('categories') || [];
                const excluded = fSettings.get_strv('excluded-apps') || [];
                result.push({ id, name, rawName: fSettings.get_string('name') || id, translate, settings: fSettings, apps, categories, excluded });
            } catch (e) {
                reportError('glass/surfaces/launchWindow/folders.js _getFoldersList', e);
            }
        }
        return result;
    },
    _appBelongsToFolder(app, folder) {
        const appId = app.get_id();
        if (folder.excluded.includes(appId))
            return false;
        if (folder.apps.includes(appId))
            return true;
        if (folder.categories.length > 0) {
            const appCats = getAppCategories(app.get_app_info());
            if (listsIntersect(folder.categories, appCats))
                return true;
        }
        return false;
    },
    _getVisibleFolders(includeEmptyCustom = false) {
        const allFolders = this._getFoldersList();
        const appSys = Shell.AppSystem.get_default();
        const visibleApps = (appSys?.get_installed?.() ?? [])
            .filter(info => info?.should_show?.())
            .map(info => appSys.lookup_app(info.get_id()))
            .filter(Boolean);

        const filtered = allFolders.filter(folder => {
            if (folder.name.endsWith('.directory'))
                return false;
            if (this._sessionCreatedFolders.has(folder.id))
                return true;
            const hasApps = visibleApps.some(app => this._appBelongsToFolder(app, folder));
            if (hasApps)
                return true;
            if (includeEmptyCustom && folder.categories.length === 0)
                return true;
            return false;
        });

        const chipSort = this._settings.get_int('launchwindow-folder-sort');
        if (chipSort === 1) {
            return [...filtered].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
        }

        const customOrder = this._settings.get_strv('launchwindow-folder-order') || [];
        if (customOrder.length > 0) {
            const pos = new Map();
            customOrder.forEach((id, idx) => pos.set(id, idx));
            return [...filtered].sort((a, b) => {
                const pa = pos.has(a.id) ? pos.get(a.id) : 999999;
                const pb = pos.has(b.id) ? pos.get(b.id) : 999999;
                return pa - pb;
            });
        }

        return filtered;
    },
    _rebuildChips() {
        if (!this._chipsWrap || !this._chipsRow)
            return;

        this._chipItems = [];
        const showCats = this._settings.get_boolean('launchwindow-show-categories');
        this._chipsWrap.visible = showCats;
        if (!showCats) {
            this._activeCategory = '__all__';
            return;
        }

        this._chipsRow.destroy_all_children();
        const folders = this._getVisibleFolders(false);

        if (this._activeCategory !== '__all__' && !folders.some(f => f.id === this._activeCategory))
            this._activeCategory = '__all__';

        const makeChip = (label, catId, folderObj = null, chipIndex = -1) => {
            const active = this._activeCategory === catId;
            const btn = new St.Button({
                style_class: active ? 'lw-chip lw-chip-active' : 'lw-chip',
                label,
                reactive: true,
                can_focus: true,
                y_align: Clutter.ActorAlign.CENTER,
                button_mask: St.ButtonMask.PRIMARY,
            });
            btn._lwChipData = { catId, folder: folderObj, chipIndex, foldersList: folders };

            btn.connect('button-press-event', (_actor, event) => {
                if (event.get_button() === Clutter.BUTTON_SECONDARY && folderObj) {
                    this._openFolderChipMenu(btn, folderObj);
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            });

            btn.connect('clicked', () => {
                this._closeActiveMenu();
                this._activeCategory = catId;
                this._currentPage = 0;
                this._selectedIndex = -1;
                this._rebuildChips();
                this._rebuildGrid();
            });

            this._chipItems.push({ actor: btn, catId, folder: folderObj, chipIndex });
            return btn;
        };

        this._chipsRow.add_child(makeChip('All Apps', '__all__', null, -1));

        folders.forEach((folder, idx) => {
            this._chipsRow.add_child(makeChip(folder.name, folder.id, folder, idx));
        });

        const addBtn = new St.Button({
            style_class: 'lw-chip lw-chip-add',
            reactive: true,
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({
                icon_name: 'list-add-symbolic',
                icon_size: 13,
            }),
        });
        addBtn.connect('clicked', () => {
            this._closeActiveMenu();
            this._openFolderModal(null);
        });
        this._chipsRow.add_child(addBtn);
    },
    _folderLabelForApp(app, folders) {
        for (const folder of folders) {
            if (this._appBelongsToFolder(app, folder))
                return folder.name;
        }
        return '';
    },
    _collectFilteredApps() {
        const appSys = Shell.AppSystem.get_default();
        const installed = appSys?.get_installed?.() ?? [];
        const visibleFolders = this._getVisibleFolders(false);
        const activeFolder = this._activeCategory === '__all__'
            ? null
            : visibleFolders.find(f => f.id === this._activeCategory);

        const apps = [];
        const seen = new Set();

        for (const appInfo of installed) {
            if (!appInfo?.should_show?.())
                continue;
            const id = appInfo.get_id();
            if (!id || seen.has(id))
                continue;
            const app = appSys.lookup_app(id);
            if (!app)
                continue;
            seen.add(id);

            if (activeFolder && !this._appBelongsToFolder(app, activeFolder))
                continue;

            if (this._searchQuery) {
                const q = this._searchQuery;
                const name = (app.get_name() || '').toLowerCase();
                const desc = (app.get_description() || '').toLowerCase();
                const genericName = (appInfo.get_generic_name?.() || '').toLowerCase();
                const keywords = (appInfo.get_keywords?.() || []).join(' ').toLowerCase();
                if (!name.includes(q) && !genericName.includes(q) && !keywords.includes(q) && !desc.includes(q))
                    continue;
            }

            apps.push(app);
        }

        const sortMode = this._settings.get_int('launchwindow-sort-mode');

        if (this._searchQuery) {
            const q = this._searchQuery;
            apps.sort((a, b) => {
                const an = (a.get_name() || '').toLowerCase();
                const bn = (b.get_name() || '').toLowerCase();
                const aStarts = an.startsWith(q) ? 0 : 1;
                const bStarts = bn.startsWith(q) ? 0 : 1;
                if (aStarts !== bStarts)
                    return aStarts - bStarts;
                return an.localeCompare(bn);
            });
            return apps;
        }

        if (sortMode === 1) {
            apps.sort((a, b) => (a.get_name() || '').toLowerCase().localeCompare((b.get_name() || '').toLowerCase()));
        } else if (sortMode === 2) {
            const usage = Shell.AppUsage.get_default();
            apps.sort((a, b) => {
                const cmp = usage.compare(a.get_id(), b.get_id());
                if (cmp !== 0)
                    return cmp;
                return (a.get_name() || '').toLowerCase().localeCompare((b.get_name() || '').toLowerCase());
            });
        } else {
            const customOrder = this._settings.get_strv('launchwindow-custom-order') || [];
            const posMap = new Map();
            customOrder.forEach((id, idx) => posMap.set(id, idx));
            apps.sort((a, b) => {
                const pa = posMap.has(a.get_id()) ? posMap.get(a.get_id()) : 999999;
                const pb = posMap.has(b.get_id()) ? posMap.get(b.get_id()) : 999999;
                if (pa !== pb)
                    return pa - pb;
                return (a.get_name() || '').toLowerCase().localeCompare((b.get_name() || '').toLowerCase());
            });
        }

        return apps;
    },

    _moveAppToFolderExclusive(app, targetFolder) {
        const allFolders = this._getFoldersList();
        for (const folder of allFolders) {
            if (folder.id !== targetFolder.id && this._appBelongsToFolder(app, folder))
                this._toggleAppInFolder(app, folder, false, false);
        }
        this._toggleAppInFolder(app, targetFolder, true, false);
        this._rebuildChips();
        this._rebuildGrid();
    },

    _moveCustomApp(appsList, fromIdx, toIdx) {
        const ids = appsList.map(a => a.get_id());
        const [moved] = ids.splice(fromIdx, 1);
        ids.splice(toIdx, 0, moved);

        const existing = this._settings.get_strv('launchwindow-custom-order') || [];
        const rest = existing.filter(id => !ids.includes(id));
        this._settings.set_strv('launchwindow-custom-order', [...ids, ...rest]);
        this._selectedIndex = toIdx;
        this._rebuildGrid();
    },
    _toggleAppInFolder(app, folder, shouldInclude, rebuild = true) {
        const appId = app.get_id();
        const apps = new Set(folder.settings.get_strv('apps') || []);
        const excluded = new Set(folder.settings.get_strv('excluded-apps') || []);

        if (shouldInclude) {
            apps.add(appId);
            excluded.delete(appId);
        } else {
            apps.delete(appId);
            if (folder.categories.length > 0)
                excluded.add(appId);
        }

        folder.settings.set_strv('apps', [...apps]);
        folder.settings.set_strv('excluded-apps', [...excluded]);
        if (rebuild) {
            this._rebuildChips();
            this._rebuildGrid();
        }
    },

    _deleteFolder(folder) {
        if (!this._folderSettings)
            return;
        try {
            const keys = folder.settings.settings_schema.list_keys();
            for (const key of keys)
                folder.settings.reset(key);
            const children = (this._folderSettings.get_strv('folder-children') || [])
                .filter(id => id !== folder.id);
            this._folderSettings.set_strv('folder-children', children);
        } catch (e) {
            reportError('glass/surfaces/launchWindow/folders.js _deleteFolder', e);
        }

        if (this._activeCategory === folder.id)
            this._activeCategory = '__all__';
        this._sessionCreatedFolders.delete(folder.id);
        this._rebuildChips();
        this._rebuildGrid();
    },

    _backupFilePath() {
        return GLib.build_filenamev([GLib.get_user_config_dir(), 'fluid-glass', 'launchwindow-backup.json']);
    },
    _saveLayoutBackup() {
        try {
            const filePath = this._backupFilePath();
            GLib.mkdir_with_parents(GLib.path_get_dirname(filePath), 0o755);
            const folders = this._getFoldersList()
                .filter(f => !f.name.endsWith('.directory'))
                .map(f => ({
                    id: f.id,
                    rawName: f.rawName,
                    translate: f.translate,
                    apps: f.apps,
                    categories: f.categories,
                    excluded: f.excluded,
                }));

            const payload = {
                version: 1,
                savedAt: new Date().toISOString(),
                viewMode: this._settings.get_string('launchwindow-view-mode'),
                sortMode: this._settings.get_int('launchwindow-sort-mode'),
                folderSort: this._settings.get_int('launchwindow-folder-sort'),
                showCategories: this._settings.get_boolean('launchwindow-show-categories'),
                customOrder: this._settings.get_strv('launchwindow-custom-order') || [],
                folderOrder: this._settings.get_strv('launchwindow-folder-order') || [],
                folders,
            };

            const bytes = new TextEncoder().encode(JSON.stringify(payload, null, 2));
            GLib.file_set_contents(filePath, bytes);
            this._showToast('Layout backup saved ✓');
        } catch (e) {
            this._logger?.error?.(`[LaunchWindow] Backup save failed: ${e}`);
            this._showToast('Failed to save backup');
        }
    },
    _restoreLayoutBackup() {
        try {
            const filePath = this._backupFilePath();
            if (!GLib.file_test(filePath, GLib.FileTest.EXISTS)) {
                this._showToast('No backup found yet');
                return;
            }
            const [ok, rawBytes] = GLib.file_get_contents(filePath);
            if (!ok) {
                this._showToast('Could not read backup');
                return;
            }
            const payload = JSON.parse(new TextDecoder().decode(rawBytes));

            if (typeof payload.viewMode === 'string')
                this._settings.set_string('launchwindow-view-mode', payload.viewMode);
            if (typeof payload.sortMode === 'number')
                this._settings.set_int('launchwindow-sort-mode', payload.sortMode);
            if (typeof payload.folderSort === 'number')
                this._settings.set_int('launchwindow-folder-sort', payload.folderSort);
            if (typeof payload.showCategories === 'boolean')
                this._settings.set_boolean('launchwindow-show-categories', payload.showCategories);
            if (Array.isArray(payload.customOrder))
                this._settings.set_strv('launchwindow-custom-order', payload.customOrder);
            if (Array.isArray(payload.folderOrder))
                this._settings.set_strv('launchwindow-folder-order', payload.folderOrder);

            if (this._folderSettings && Array.isArray(payload.folders)) {
                const currentIds = new Set(this._folderSettings.get_strv('folder-children') || []);
                const basePath = `${this._folderSettings.path}folders/`;
                for (const fd of payload.folders) {
                    if (!fd?.id)
                        continue;
                    const fSettings = new Gio.Settings({
                        schema_id: APP_FOLDER_CHILD_SCHEMA,
                        path: `${basePath}${fd.id}/`,
                    });
                    if (typeof fd.rawName === 'string')
                        fSettings.set_string('name', fd.rawName);
                    if (typeof fd.translate === 'boolean')
                        fSettings.set_boolean('translate', fd.translate);
                    if (Array.isArray(fd.apps))
                        fSettings.set_strv('apps', fd.apps);
                    if (Array.isArray(fd.categories))
                        fSettings.set_strv('categories', fd.categories);
                    if (Array.isArray(fd.excluded))
                        fSettings.set_strv('excluded-apps', fd.excluded);
                    currentIds.add(fd.id);
                    this._sessionCreatedFolders.add(fd.id);
                }
                this._folderSettings.set_strv('folder-children', [...currentIds]);
            }

            this._rebuildChips();
            this._rebuildGrid();
            this._showToast('Layout backup restored ✓');
        } catch (e) {
            this._logger?.error?.(`[LaunchWindow] Backup restore failed: ${e}`);
            this._showToast('Invalid backup file');
        }
    },
};
