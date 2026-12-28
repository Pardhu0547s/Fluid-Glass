# How Fluid Glass is put together

Fluid Glass has two halves:

- **Themes** (`themes/`, `scripts/build-themes.sh`, `vendor/`): GTK and GNOME Shell themes
  built from SCSS, plus the MacTahoe icon theme.
- **The extension** (`fluid-glass/`): the glass top bar, menus, Control
  Center, Notification Center, launchers, dock, and the login and lock
  screens.

`install.sh` installs both. `tests/run-all.sh` checks both.

## The extension, from start to finish

```
extension.js                 enable(): starts three subsystems, each on its own switch
 ├─ topbar/panelController.js   top bar, Control Center, Notification Center, tray icons
 ├─ glass/engine.js             glass behind every shell surface
 │    └─ glass/surfaces/*       one manager per surface (menus, dialogs, OSD, …)
 └─ dock/extension.js           the magnifying dock (stopped while locked / on login)
```

- On the **login screen**, `extension.js` loads the settings snapshot made by
  `login/sync-gdm.sh`.
- In the **user session**, `login/greeterSync.js` keeps that snapshot up to
  date, and `theme/gtkThemeSync.js` keeps older GTK apps in step.
- When the user **turns it off**, `disable()` also puts the themes and icons
  back (`putLookAway` in `theme/desktopLook.js`) and marks the snapshot
  `turned-off`, which makes `sync-gdm.sh` give the login screen back to GNOME.
  `isTurnedOff()` in `core/shellSettings.js` tells this apart from the short
  `disable()` GNOME does when another extension is turned off.

## Folders

| Folder | What lives there |
|---|---|
| `fluid-glass/core/` | Shared plumbing: presets, error reporting, distro accent colours, greeter settings paths |
| `fluid-glass/theme/` | Desktop look (macOS ↔ system switch), GTK theme sync for older apps |
| `fluid-glass/login/` | Login screen: settings snapshot (`greeterSync.js`), the root sync script (`sync-gdm.sh`), the large clock (`loginClock.js`) |
| `fluid-glass/glass/` | The glass engine: renderer, shaders glue, actors, animation, material settings, text colors (`glassText.js`) |
| `fluid-glass/glass/surfaces/` | One manager per surface; `menuGlass.js` is the base shared by menus and Quick Settings; `launchWindow/` holds the Applications window's grid, folders, drag and drop, and menus; `appGridBackground.js` and `appGridFolderDialog.js` belong to the custom app grid |
| `fluid-glass/glass/desktop/`, `rendering/` | Desktop widgets; the glass itself: `backdropGlass.js` copies what is behind a surface, `pipelines.js` blurs it, `glassRenderer.js` sets the shader's values |
| `fluid-glass/topbar/` | Top bar: `widgets/` (menus, Control Center with `controlCenter/` for its editor and icon, Notification Center with `nc/` for its widgets), `services/` (Wi-Fi, battery, weather, …), `compat/` (GNOME internals), `adapters/` (other extensions) |
| `fluid-glass/dock/` | The dock: `dock.js` (layout, animation), `dockIcons.js` (finding and inspecting icons), `dockWindows.js` (click and scroll actions on windows), `position.js` (edge and alignment); `settings/` is its settings store, `appIcons/` draws live icons (clock, calendar) |
| `fluid-glass/schemas/` | Settings (`fluid-glass`, `.topbar`, `.glass`, `.dock`) |
| `fluid-glass/presets/` | Optional default settings (`install.sh --with-presets`) |
| `tests/` | `run-all.sh` and everything it runs |

Outside the extension:

| Folder | What lives there |
|---|---|
| `themes/` | SCSS and assets for the GTK and Shell themes |
| `scripts/` | `build-themes.sh` (themes into `dist/`), `pack-extension.sh` (extension zip) |
| `vendor/` | Third-party: the MacTahoe icon theme, kept in the repo on purpose so installing works offline and always gives the same icons (`install.sh --update-icons --icons-ref REF` refreshes it) |
| `docs/` | This file, the naming guide, README screenshots |
| `.github/workflows/` | `tests.yml` (checks on every push), `release.yml` (archives on tags) |

## Text on glass

Glass follows the system's style: light text on dark glass in the dark style,
dark text on light glass in the light style. It never changes with what is
behind it.

1. `appearance.js` reports the system's style, high contrast and the Liquid
   Glass slider.
2. `glassText.js` sets the text color, or a light/dark style class.
3. The shader (`darkScheme`, `lightScheme` in `glass.frag`) holds the backdrop on
   the other side of the text's brightness, so the text stays readable over
   both a black and a white area.

`textBlurMonitor.js` can frost a surface while text shows through it (off by
default: `glass-text-blur`). The top bar
has no glass: `topbar/theme.js` gives each of its sections light or dark text,
whichever reads better on the wallpaper. `sceneEvents.js` tells it when that may
have changed, and `backdropSampling.js` and `luminance.js` measure it. Glass
without text (the dock) passes `carriesText: false` and stays clear.

## Where to put a change

- **New glass surface:** add a manager in `glass/surfaces/` and start it from
  `glass/engine.js`.
- **New top-bar menu:** add it to `topbar/widgets/` and style it with
  `styleStatusMenu()`, so it gets glass tiles and the Separate Tiles switch.
- **New setting:** add the key to the matching schema, read it where it is
  used, and add it to `prefs.js` if people should change it.
- **New Control Center tile:** build it in `topbar/widgets/controlCenter.js`
  and list it in `controlCenter/constants.js` (`DEFAULT_ORDER`, `DEFAULT_SIZES`).

Names follow [`NAMING.md`](NAMING.md).

## Errors and logging

All logging goes through `core/log.js`. Every line starts with `[Fluid Glass]`;
a subsystem may add its own tag after it (`[dock]`, `[contrast]`).

| Use | When |
|---|---|
| `log.error(what, error)` | A failure the user should see every time; an `Error` is printed with its stack |
| `log.warn(...)` / `log.info(...)` | Something worth knowing that is not a failure |
| `reportError(where, error)` | A failure that should not happen; a warning once per place, so code that fails on every change cannot flood the log |
| `reportFrameLoopError(tag, error)` | A failure in per-frame code; at most once every 5 s per tag |
| `log.debug(...)` | Detailed diagnostics, only when the `output-logs` setting is on |
| an empty `catch` with a comment | Only cleanup of something that may already be gone; the comment says so |

Code that is handed a logger gets `logger` from the same module (`logger.log`
is debug-level). Do not call `console.*` or GJS `logError` directly.

Nothing else writes to the log during normal use.

## Tests

```bash
tests/run-all.sh            # everything (about 3 minutes)
tests/run-all.sh --quick    # skip the headless GNOME Shell runs
```

The headless runs start a real GNOME Shell with no screen. The audit opens
every surface and checks three things:

- the surface has glass;
- it opens with its animation;
- other apps' tray icons sit centred.

`tests/audit-report.py` adds text contrast, measured from screenshots.
`FG_TEST_PART=contrast tests/run-headless.sh` measures the contrast of every
label and symbol on every surface over six backdrops (`tests/driver/contrast.js`;
`FG_TEST_BACKDROPS=white,browser` picks some, `FG_TEST_STYLE=dark` one style). It must stay at 4.5:1, or 3:1
for large or dimmed text and symbols.
`tests/run-gdm-sync.sh` checks the login screen sync in a throwaway folder.

Checking that a refactor changes nothing:

- **Dock animation**: `FG_TEST_DOCKTRACE=/path/trace.txt tests/run-headless.sh`
  drives `dock/animator.js` by hand (scripted pointer, fixed frame time) and
  logs a hash of everything it sets (`dock-trace <hash>`); it must not change.
  The trace runs the dock at the bottom, left (with icon spacing), right and
  top, and records the dock's layout, every icon, badges and the tooltip;
  it does not cover separators, autohide or dragging.
- **Processor time and memory**: `FG_TEST_PART=load tests/run-headless.sh`
  measures a still screen, a pointer moving over the bar and the dock, and a
  window that redraws all the time. Run it alone, before and after a change.

## Known large files (candidates for splitting later)

No file is over 1,300 lines. The largest left:

| File | Lines | Possible split |
|---|---|---|
| `glass/surfaces/launcherManager.js` | ~1090 | the search results and the pinned grid |
| `topbar/widgets/notificationCenter.js` | ~1240 | the notification list and the widget column |

Split files keep one class: groups of its methods live in a plain object in
another file and are added with `Object.assign(Class.prototype, …)` (see
`controlCenter/`, `launchWindow/`, `dock/dockIcons.js`). Such methods cannot
use `super`.

## Function complexity (TD-06)

ESLint fails any function with a cyclomatic complexity over 30. The backlog
of older functions over it is empty since 2026-12-17; do not add exceptions.
Split a function only with a check that its behaviour did not change.

Already split, with no change in output: the dock's `animate` (83, plus a 105 inner
callback → phases of at most 30, same dock trace) and the glass placement in
`glassEffect.js` (103 and 42 → helpers; the Control Center region check
covers it). Later: the login-screen sync (`tests/greeter-snapshot.js`), the
wttr.in parser (unit tests), and the dock's `layout`
and tooltip (dock trace), the dock's settings handler (now a table in
`dock/settingsReactions.js`, unit-tested key by key) and the overview's dock
clearance (`dock/overviewClearance.js`, compared with the old code on 200,000
random cases). The last twelve (Applications window, app grid, folder popup,
dialogs, notifications, OSD): old and new code run on the same random fake
objects, comparing every call, value and result (4,000 to 20,000 cases each).

## Installing

`./install.sh` installs the themes, icons, extension and login screen.
`./install.sh --extension-only` keeps your current GTK theme and icons.
`./install.sh --help` lists every option.
