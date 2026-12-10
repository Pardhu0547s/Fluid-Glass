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
fluid-glass/                The GNOME Shell extension (installed as fluid-glass@pardhu0547s.github.io)
  extension.js              Entry point: starts the glass, top bar and dock, each isolated
  prefs.js                  Settings window (GTK4 / Libadwaita)
  core/                     Shared helpers: presets, distribution colours/logos, error reporting
  glass/                    Glass engine and glass on GNOME's menus, pop-ups, notifications, launcher
    engine.js               Starts the glass managers (one failing never blocks the rest)
    rendering/              Backdrop capture, blur and the glass shader pipeline
  topbar/                   Top bar, Control Center, Notification Center, status menus
    gnome/                  Thin wrappers around GNOME Shell internals
  dock/                     Animated magnifying dock
  schemas/                  GSettings schemas
  shaders/                  GLSL sources
  icons/                    Extension and distribution-logo icons
install.sh                  Installs or removes the extension
tests/                      Automated checks (see below)
INSTALL.md                  Install and usage guide
```

---

## 🧪 Testing

```bash
tests/run-all.sh            # every check, including a headless GNOME Shell run (about 3 minutes)
tests/run-all.sh --quick    # skip the headless shell run
```

The checks cover JavaScript syntax, imports, settings schemas, the shell
scripts, unit tests and the extension package. The headless run starts a
private GNOME Shell with Fluid Glass enabled and exercises every surface,
without touching your own session.

---

## 📄 License

The combined work is licensed under **GNU General Public License v3.0 or later (GPL-3.0-or-later)**. See [`COPYING`](COPYING) and [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for full licensing details and third-party attribution.
