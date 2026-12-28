# Changelog

All notable changes to Fluid Glass. Newest first; dates are when the change
landed on `main`.

## Unreleased

### Fixed
- Turning the extension off puts everything back: the shell theme with its
  Applications icon, app themes, icons and the login screen return to what they
  were before, and come back when it is turned on again.
- `./install.sh --remove` puts back the themes used before, not GNOME's default.
- A two-finger swipe left or right turns the pages in Applications.
- Add Controls in the Control Center is light in light style, like the tiles.
- The screenshot panel no longer has a doubled edge or covers the Dock, and its
  text stays readable in light style.
- Applications no longer opens slowly the first time after login: its styles,
  icons and glass are prepared beforehand, in the first quiet moment.
- The login screen no longer misses settings saved while it was still copying
  the previous ones.
- A login-screen sync loop that could freeze the desktop, and a GNOME Shell
  crash when the theme or icons changed while the dock was rebuilt.
- The dock's generated launchers and stylesheet moved from the shared /tmp to
  the user's private runtime folder, so no other user can plant one.
- Dock folder lists open files and folders from an argument list, so a file
  name with quotes or spaces can no longer add arguments to the command (TD-02).
- The login-screen sync checks every value against its setting's type and
  skips bad ones, so one bad value can no longer stop the login screen
  updating (TD-07).
- Dock: mounted drives each get their own icon (they all shared one);
  a typo that broke multi-monitor dock settings; a key press in a dock
  list no longer throws (TD-03).
- The glass menus measure their first text contrast correctly.

### Added
- Settings → General → Absolute Clear: glass with no blur, tint or shading at all.
- A large date and time at the top of the login screen.
- CI runs the quick checks on every push and pull request (TD-01).
- README lists build and test requirements and how to run the tests (TD-09).
- Settings → General → Desktop Widgets: a switch (off by default) and a
  choice of widgets and position (TD-04).
- ESLint and ShellCheck in the checks and CI (TD-03).

### Changed
- Glass no longer blurs when there is text behind it. Settings → Advanced →
  Blur Text Behind Glass turns that back on.
- Applications zooms into place around its centre, like Launchpad on macOS, and
  zooms back out when it closes.
- Clearer glass: dark glass is no longer mixed with white, bright backgrounds
  keep their detail instead of turning flat grey, and the Liquid Glass slider
  starts at clear.
- Glass no longer changes between light and dark with what is behind it. It
  follows Dark Mode. "Adaptive Text Color" is now "Adaptive Top Bar Text" and
  only covers the top bar, which has no glass.
- **Liquid Glass slider** (Settings → General): one slider for all glass, the
  Dock included, from clear to frosted. It starts at clear and replaces Menu
  Frost.
- The glass is drawn by a new, shorter shader with fewer samples per pixel, a
  darker edge and brighter highlights. The blur has one method.
- The Dock's glass is synced by a quarter of the former code.
- Settings no longer lists the Parts, Surfaces, Control Center and Overview
  Background groups. The parts, the glass and the blurred wallpaper stay on.
- Less work while idle: the Wi-Fi and Bluetooth lists are only rebuilt while
  their menu is open, and moving Dock icons no longer lays out the whole shell.
- The system menu has no icons beside its items, and menus are one sheet
  unless Separate Tiles is on.
- Desktop Style offers macOS or System: the look the computer came with,
  instead of always Ubuntu's.
- The login screen keeps GDM's own background; notifications follow the clock;
  the top-bar Fluid Glass menu is gone (use Settings or the Control Center).
- GNOME Shell 50 and 51 are supported (TD-08).
- One code style everywhere: 4-space indent, camelCase names (TD-14).
- One logging helper: warnings and errors always reach the log; detailed
  output only with the "output-logs" setting. A normal session logs nothing
  (TD-15).
- The most complex code (dock animation, glass placement)
  is split into named steps; ESLint keeps new functions simple (TD-06).

### Removed
- Dark Glass, in Settings and the Control Center. The Liquid Glass slider
  frosts the glass instead.
- The Control Center's GNOME style and its Background Glass Card.
- The desktop Glass Clock with its fonts and helper process.
- Settings that had no switch anywhere: icon restyling, the second blur
  method, glass on the top bar, glass per Quick Settings toggle, and the
  shader's fine-tuning values.
- Code for GNOME 46 to 50 and for other docks.

## 2026-12-15
- Other apps' top-bar menus fit their content; Settings → Top Bar → Other
  Apps' Menus sets their minimum width and text size.

## 2026-12-12
- Merged Pardhu0547s's full suite (themes, icons, login-screen sync) with
  Dark Glass, Separate Tiles, the lock screen look and the test suite.
- macOS / Ubuntu desktop look switch.
- Login screen follows the user's preset automatically (system path unit,
  settings only) and shows the user's wallpaper.
- Simpler Fluid Glass top-bar menu and a four-page Settings window.
- Centred clock opens GNOME's calendar and notifications panel in glass.
- Tray icons stay centred; the dock follows Dark Glass.
- Project organised into `core/`, `theme/`, `login/`, `glass/surfaces/`;
  the Applications window split into parts; dead code and old-project
  leftovers removed; `ARCHITECTURE.md` added.
- Installer: `--extension-only`; the extension is enabled also with `--no-apply`.

## 2026-12-11
- Separate/merge switch for top-bar menu tiles; app icon menus as tiles.

## 2026-12-10
- Top bar crash fix when restoring destroyed panel widgets; hardened GDM sync.
- Legibility, menu frost, tiled menus, accessibility, Super+S, dock lifecycle.
