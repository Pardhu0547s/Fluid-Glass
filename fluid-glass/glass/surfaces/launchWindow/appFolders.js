// GNOME's app folders (org.gnome.desktop.app-folders): shared helpers for the
// Applications window.
export const APP_FOLDERS_SCHEMA = 'org.gnome.desktop.app-folders';

export const APP_FOLDER_CHILD_SCHEMA = 'org.gnome.desktop.app-folders.folder';

export function listsIntersect(a, b) {
    if (!a?.length || !b?.length)
        return false;
    for (const item of a) {
        if (b.includes(item))
            return true;
    }
    return false;
}

export function getAppCategories(appInfo) {
    const raw = appInfo?.get_categories?.();
    if (!raw)
        return [];
    return raw.split(';').filter(Boolean);
}

export function slugifyFolderId(name, existingIds) {
    let base = (name || 'folder')
        .trim()
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '');
    if (!base)
        base = 'Folder';
    let candidate = base;
    let suffix = 2;
    while (existingIds.includes(candidate)) {
        candidate = `${base}-${suffix}`;
        suffix += 1;
    }
    return candidate;
}
