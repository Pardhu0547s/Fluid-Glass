# Fluid Glass for Linux <img src="docs/screenshots/fluid-glass-icon.png" alt="Fluid Glass" width="32" height="32" align="absmiddle" />

A unified **Liquid Glass** desktop suite for GNOME:
1. **Fluid Glass Unified Extension (`fluid-glass@pardhu0547s.github.io`)**: Combines a macOS-style Top Bar, floating multi-tile Control Center, Notification Center widgets, floating Applications LaunchWindow, real-time GLSL Liquid Glass Shaders (physical refraction, chromatic dispersion & multi-pass Kawase blur), GDM Login Screen sync, and an animated magnification Dock.
2. **Fluid Glass GTK, Legacy & Shell Themes**: Translucent glass styling with specular highlights, rim reflections, and soft ambient shadows across GTK4 / Libadwaita, GTK3, GTK2, Flatpak, and GNOME Shell.
3. **MacTahoe Icon Theme**: Bundled icon theme (`MacTahoe`, `MacTahoe-dark`, `MacTahoe-light`) automatically installed and synced across modern and legacy applications.

![Desktop, Top Bar and Liquid Glass Dock](docs/screenshots/desktop-dock-and-topbar.jpg)

---

## 📸 Screenshots

### Applications LaunchWindow & Overview App Grid

| Applications LaunchWindow | Overview App Grid |
| :---: | :---: |
| ![Applications LaunchWindow](docs/screenshots/applications-launchwindow.jpg) | ![Overview App Grid](docs/screenshots/overview-app-grid.jpg) |

### Calendar & Notifications

![Calendar and Notifications](docs/screenshots/calendar-and-notifications.jpg)

### Control Center & Notification Center Widgets

| Control Center | Edit Controls | Notification Center Widgets | Edit Widgets |
| :---: | :---: | :---: | :---: |
| ![Control Center](docs/screenshots/control-center.jpg) | ![Control Center Edit Controls](docs/screenshots/control-center-edit-controls.jpg) | ![Notification Center Widgets](docs/screenshots/notification-center-widgets.jpg) | ![Notification Center Edit Widgets](docs/screenshots/notification-center-edit-widgets.jpg) |

### System Menu & Top-Bar Service Menus

| System Menu | Wi-Fi Menu |
| :---: | :---: |
| ![System Menu](docs/screenshots/system-menu.jpg) | ![Wi-Fi Menu](docs/screenshots/wifi-menu.jpg) |

| Bluetooth Menu | Battery & Power Mode Menu |
| :---: | :---: |
| ![Bluetooth Menu](docs/screenshots/bluetooth-menu.jpg) | ![Battery Menu](docs/screenshots/battery-menu.jpg) |

---

## ✨ Features

- **GLSL Liquid Glass Shader Engine**:
  - Real-time GPU refraction, lens rim curvature, chromatic dispersion, and multi-pass Kawase blur over live desktop content.
  - Automatic backdrop luminance sampling for adaptive light/dark text contrast, plus optional **Menu Frost** and **Legibility** controls.
  - **Dark Glass** on/off (Control Center tile, Fluid Glass menu and Settings): dark, frosted glass that keeps text readable on any wallpaper, or fully clear glass. Text has no shadows.
- **Floating Multi-Tile Control Center**:
  - Direct floating glass tiles with zero opaque outer container (`Super+S` shortcut supported).
  - Live **Edit Controls** mode to add, remove, reorder, and resize tiles (`Wi-Fi`, `Bluetooth`, `Now Playing`, `Dark Mode`, `Share`, `Hotspot`, `Display`, `Sound`, `Night Light`, `Airplane Mode`, and more).
- **Notification Center & Calendar**:
  - Slide-out Notification Center with customizable glass widgets (**Calendar**, **Weather**, **Screen Time**, **System Monitor**, **Battery**, **Now Playing**, **Up Next**, **Clock**) and live **Edit Widgets** mode.
- **Top-Bar Menus & Applications LaunchWindow**:
  - Top-bar menus (**System Menu**, **Wi-Fi**, **Bluetooth**, **Battery & Power Mode**, **Wired Network** and app icon menus) as separate glass tiles; the **Separate Tiles** switch (Fluid Glass menu and Settings) merges each into one sheet.
  - Floating **Applications LaunchWindow** with category pills, instant search, drag-and-drop folders, and frosted glass folder dialogs.
- **macOS or Ubuntu Look**:
  - One switch (Fluid Glass menu → **macOS Look**, or Settings → **Desktop Look**) changes apps and icons between the macOS look (Fluid Glass GTK theme, MacTahoe icons) and Ubuntu's Yaru, and back. Nothing is deleted; the glass top bar, dock and menus stay either way.
- **Notifications, Lock & Login Screen**:
  - Notification banners at the top centre (or right, in Settings).
  - Lock screen with the login screen's look: sharp wallpaper and a glass password box.
- **Fluid Animated Dock**:
  - Smooth hover magnification, autohide, window dodging, trash/folder/mount integration, and refractive glass backdrop.
- **Native Extension Preferences & Login Screen Sync**:
  - GTK4 + Libadwaita preferences window with one-click presets (**Crystal**, **Deep Frosted**, **Midnight Obsidian**, **Electric Neon**), accent colors, Reduce Motion & High Contrast accessibility support, and one-click **Sync Login Screen** for GDM.

---

## 🚀 Quick Install

```bash
git clone https://github.com/Pardhu0547s/Fluid-Glass.git
cd Fluid-Glass
./install.sh
```

The installer will:
1. Install the **Fluid Glass** extension to `~/.local/share/gnome-shell/extensions/fluid-glass@pardhu0547s.github.io` and compile GSettings schemas.
2. Install and apply the **MacTahoe Icon Theme** (`MacTahoe`, `MacTahoe-dark`, `MacTahoe-light`) to `~/.local/share/icons`.
3. Install and apply the **Fluid Glass** GTK4 / Libadwaita, GNOME Shell, and Legacy Applications (GTK2, GTK3, and Flatpak) themes and icons.
4. Put Fluid Glass on the **GDM Login Screen** with your settings and wallpaper (asks for your password once).

To leave the login screen as it is:
```bash
./install.sh --no-login-screen
```

To install only the extension and login screen, keeping your current GTK theme and icons:
```bash
./install.sh --extension-only
```

Log out and back in after installing.

---

## 🎛 Opening Extension Settings

Open settings from the GNOME **Extensions** or **Extension Manager** app, from **System Menu → Fluid Glass Settings…**, or run:
```bash
gnome-extensions prefs fluid-glass@pardhu0547s.github.io
```

---

## 📦 Requirements

- **Desktop**: GNOME Shell 51. Older versions are not supported (the code uses GNOME 51 APIs).
- **To install**: `sassc` (the themes are built on install), `glib-compile-schemas`, `dconf`, `gsettings`, `python3`, and `sudo` or `pkexec` for the login screen.
  - Ubuntu / Debian: `sudo apt install sassc libglib2.0-bin dconf-cli python3-gi`
  - Fedora: `sudo dnf install sassc glib2 dconf python3-gobject`
  - Arch: `sudo pacman -S sassc glib2 dconf python-gobject`
- **Optional**: `rsync` (faster copies), `flatpak` (themes for Flatpak apps).

---

## 🧪 Tests

```bash
tests/run-all.sh            # every check, including headless GNOME Shell runs (~3 minutes)
tests/run-all.sh --quick    # without the GNOME Shell runs (what CI runs)
```

Linting: run `npm ci` once for ESLint (`npm run lint` runs it alone), and install `shellcheck`; `run-all.sh` skips either if missing. The quick checks need `gjs` with GdkPixbuf (`gir1.2-gdkpixbuf-2.0` on Ubuntu; any GNOME desktop has it). The full run also needs `gnome-shell` 51, `gjs`, `node`, `dbus-run-session` and Python Pillow (`python3-pil`) for the contrast report. CI (`.github/workflows/tests.yml`) runs the quick checks on every push and pull request. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for how the project is put together, and [`CHANGELOG.md`](CHANGELOG.md) for what changed.

---

## 📄 License

The combined work is licensed under **GNU General Public License v3.0 or later (GPL-3.0-or-later)**. See [`COPYING`](COPYING) and [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for full licensing details and third-party attribution.
