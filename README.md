# Fluid Glass for Linux

A **liquid glass** desktop for GNOME, as one GNOME Shell extension
(`fluid-glass@pardhu0547s.github.io`). It keeps your distribution's own GTK,
shell and icon themes (Yaru on Ubuntu) and adds Apple-style glass on top:
a top bar with a Control Center and Notification Center, glass menus,
notifications and pop-ups, an app launcher and an animated dock.

---

## ✨ Features

- **Live glass**: GPU shaders refract and frost whatever is behind each panel, every frame.
- **Control Center**: GNOME's Quick Settings as separate floating glass tiles.
- **Top-bar menus**: Wi-Fi, Bluetooth, battery and system menus as glass tiles.
- **Notification Center**: notifications, calendar, weather and more as glass cards.
- **App launcher**: a floating glass Applications window with search and folders.
- **Dock**: magnification, autohide and window dodging on glass.
- **Readable text**: text switches between light and dark from what is behind it; Menu Frost and Legibility settings.
- **Settings window**: presets, accent colour, per-surface tint and frost, Reduce Motion and High Contrast support.

---

## Lock and login screens

The glass effect and top bar stay active on the lock screen (the dock is
paused while locked). The login screen is not supported.

---

## 🚀 Install

```bash
git clone https://github.com/Pardhu0547s/Fluid-Glass.git
cd Fluid-Glass
./install.sh
```

This installs the extension to
`~/.local/share/gnome-shell/extensions/fluid-glass@pardhu0547s.github.io`,
compiles its settings schemas and enables it. Log out and back in to load it.
`./install.sh --uninstall` removes it again.

---

## 🎛 Opening Extension Settings

Open settings from the GNOME **Extensions** or **Extension Manager** app, or run:
```bash
gnome-extensions prefs fluid-glass@pardhu0547s.github.io
```

---

## 📦 Requirements

- **Desktop**: GNOME Shell 51 (tested on Ubuntu, Wayland)
- **Tools**: `glib-compile-schemas` (package `libglib2.0-bin`)

---

## 🧱 Project Layout

```
fluid-glass/              GNOME Shell extension (installed as fluid-glass@pardhu0547s.github.io)
  extension.js            Entry point: starts/stops the three subsystems below, each isolated
  presets.js              Glass presets + surface list, shared by Settings and the top-bar menu
  prefs.js                Settings window (GTK4 / Libadwaita)
  glassEngine.js          Starts the glass managers in glass/ (one failing manager never blocks the rest)
  glass/                  Glass rendering, menus, pop-ups, notifications, app launcher, desktop widgets
  topbar/                 Top bar, Control Center, Notification Center
  dock/                   Animated magnifying dock
  schemas/                GSettings schemas (one per subsystem + master switches)
  shaders/                GLSL sources
install.sh                Installs or removes the extension
tests/                    Automated checks (see below)
```

---

## 🧪 Testing

```bash
tests/run-all.sh            # everything (about 3 minutes)
tests/run-all.sh --quick    # skip the headless GNOME Shell run
```

`run-all.sh` checks JavaScript syntax, that every import and runtime asset resolves (in the source
tree **and** in the packed extension zip), strict schema compilation, the shell scripts, the gjs unit
tests in `tests/unit.js`.

The end-to-end run (`tests/run-headless.sh`) boots a private, headless GNOME Shell (its own dbus,
dconf and data directories, so your session is untouched) with Fluid Glass enabled. It then opens the
overview, app grid, every panel menu, quick settings, an OSD, a notification and the Settings window,
applies every preset, toggles each subsystem, sets every settings key to a different valid value and
back, and disables/enables the extension repeatedly while checking for leaked actors. Any JS error or
GJS critical in the log fails the run. `FG_TEST_CONTROL=1 tests/run-headless.sh` runs the same
scenario without Fluid Glass, as a baseline.

---

## 📄 License

The combined work is licensed under **GNU General Public License v3.0 or later (GPL-3.0-or-later)**. See [`COPYING`](COPYING) and [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for full licensing details and third-party attribution.
