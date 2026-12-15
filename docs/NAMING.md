# Naming conventions

One convention per kind of name, matching GNOME Shell's own code.

| What | Convention | Example |
|---|---|---|
| JavaScript files | camelCase | `menuGlass.js`, `launchWindowManager.js` |
| Folders inside the extension | camelCase, one word where possible | `surfaces/`, `appIcons/` |
| Shell scripts | kebab-case, verb first | `build-themes.sh`, `pack-extension.sh` |
| Top-level folders | lower case, one word | `themes/`, `scripts/`, `vendor/`, `docs/` |
| Classes | PascalCase | `MenuGlass`, `GtkThemeSync` |
| Functions, methods, variables | camelCase; private members start with `_` | `setDesktopLook`, `_syncTiles` |
| Constants | UPPER_SNAKE_CASE | `SHADER_PADDING` |
| Settings keys | kebab-case, area first | `menu-tiles`, `app-menu-min-width` |
| CSS classes | `fluid-glass-` + kebab-case | `fluid-glass-extra-status-menu-content` |
| Test checks | a sentence saying what must be true | `a preset change reaches the login screen` |

`dock/` came from Dash2Dock Lite and still uses 2-space indents and some
snake_case names (TD-14 in the audit); new code there follows this guide.
