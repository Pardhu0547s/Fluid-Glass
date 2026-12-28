# Fluid Glass for Linux <img src="docs/screenshots/fluid-glass-icon.png" alt="Fluid Glass" width="32" height="32" align="absmiddle" />

Fluid Glass gives the GNOME desktop a see-through "liquid glass" look, similar to macOS.

| Dark | Light |
| :---: | :---: |
| ![Desktop, top bar and dock, dark](docs/screenshots/desktop-dark.jpg) | ![Desktop, top bar and dock, light](docs/screenshots/desktop-light.jpg) |

It comes in three parts, and the installer sets up all of them:

1. **The Fluid Glass extension**: a GNOME Shell extension that adds the glass top bar, dock, Control Center, Notification Center, Applications window and menus.
2. **The Fluid Glass themes**: make your apps (GTK4, GTK3, GTK2 and Flatpak) and GNOME Shell match the glass look.
3. **The MacTahoe icons**: a macOS-style icon set, included in this repository.

---

## What you get

- **Glass everywhere.** Menus, panels and the dock are clear glass that bends whatever is behind it at the edges. The glass is dark with white text in Dark Mode, and light with dark text otherwise.
- **Liquid Glass slider.** The glass starts out clear. One slider in Settings makes all of it more frosted.
- **Absolute Clear.** A switch in Settings → General that removes all blur, tint and shading, so the glass only bends the background at its edges. Text can be hard to read over some backgrounds.
- **Control Center.** Floating glass tiles for Wi-Fi, Bluetooth, sound, display brightness, dark mode, Night Light, airplane mode, now playing and more. Open it with `Super+S`. Use **Edit Controls** to add, remove, move and resize tiles.
- **Notification Center.** Slides out with widgets: calendar, weather, screen time, system monitor, battery, now playing, up next and a clock. Use **Edit Widgets** to change them.
- **Top bar menus.** The system menu and the Wi-Fi, Bluetooth, battery and app menus are glass too. Each menu is one sheet of glass; turn on **Separate Tiles** in Settings to give each item its own tile.
- **Applications window.** A floating window with all your apps, which zooms into place like Launchpad. It has search, category buttons (make your own with **+** and drag apps onto them), and pages you can turn with a two-finger swipe, the mouse wheel or Page Up / Page Down.
- **Dock.** Icons grow as your pointer passes over them. The dock can hide on its own and moves out of the way of windows. It also shows the trash, folders and plugged-in drives.
- **macOS or system look.** One switch (Settings → **Desktop Style**) changes your apps and icons between the macOS look and the one your system came with. Nothing is deleted, and the glass top bar, dock and menus stay either way.
- **Screenshot tool.** The panel you get with the `Print` key is glass too, and opens above the dock.
- **Login and lock screen.** The login screen has the glass look and a large clock, and keeps its own background. Your settings are copied there for you.
- **Settings window.** Ready-made styles (**Crystal**, **Deep Frosted**, **Midnight Obsidian**, **Electric Neon**), accent colours, and options for reduced motion and high contrast.

---

## Screenshots

Every picture is shown in dark and light style. The Applications window and the screenshot tool stay dark in both.

### Applications window

| Dark | Light |
| :---: | :---: |
| ![Applications window, dark](docs/screenshots/applications-window-dark.jpg) | ![Applications window, light](docs/screenshots/applications-window-light.jpg) |

### App grid

GNOME's own app grid, for when the Applications window is turned off in Settings.

| Dark | Light |
| :---: | :---: |
| ![App grid, dark](docs/screenshots/app-grid-dark.jpg) | ![App grid, light](docs/screenshots/app-grid-light.jpg) |

### Control Center

| Dark | Light |
| :---: | :---: |
| <img src="docs/screenshots/control-center-dark.jpg" alt="Control Center, dark" width="360" /> | <img src="docs/screenshots/control-center-light.jpg" alt="Control Center, light" width="360" /> |

**Edit Controls**

| Dark | Light |
| :---: | :---: |
| <img src="docs/screenshots/control-center-edit-dark.jpg" alt="Edit Controls, dark" width="360" /> | <img src="docs/screenshots/control-center-edit-light.jpg" alt="Edit Controls, light" width="360" /> |

### Notification Center

| Dark | Light |
| :---: | :---: |
| <img src="docs/screenshots/notification-center-dark.jpg" alt="Notification Center, dark" width="360" /> | <img src="docs/screenshots/notification-center-light.jpg" alt="Notification Center, light" width="360" /> |

**Edit Widgets**

| Dark | Light |
| :---: | :---: |
| <img src="docs/screenshots/notification-center-edit-dark.jpg" alt="Edit Widgets, dark" width="360" /> | <img src="docs/screenshots/notification-center-edit-light.jpg" alt="Edit Widgets, light" width="360" /> |

### Top bar menus

| Dark | Light |
| :---: | :---: |
| <img src="docs/screenshots/system-menu-dark.jpg" alt="System menu, dark" width="340" /> | <img src="docs/screenshots/system-menu-light.jpg" alt="System menu, light" width="340" /> |

| Dark | Light |
| :---: | :---: |
| <img src="docs/screenshots/wifi-menu-dark.jpg" alt="Wi-Fi menu, dark" width="420" /> | <img src="docs/screenshots/wifi-menu-light.jpg" alt="Wi-Fi menu, light" width="420" /> |

| Dark | Light |
| :---: | :---: |
| <img src="docs/screenshots/bluetooth-menu-dark.jpg" alt="Bluetooth menu, dark" width="420" /> | <img src="docs/screenshots/bluetooth-menu-light.jpg" alt="Bluetooth menu, light" width="420" /> |

| Dark | Light |
| :---: | :---: |
| <img src="docs/screenshots/battery-menu-dark.jpg" alt="Battery menu, dark" width="400" /> | <img src="docs/screenshots/battery-menu-light.jpg" alt="Battery menu, light" width="400" /> |

### Screenshot tool

| Dark | Light |
| :---: | :---: |
| ![Screenshot tool, dark](docs/screenshots/screenshot-tool-dark.jpg) | ![Screenshot tool, light](docs/screenshots/screenshot-tool-light.jpg) |

### Calendar and notifications

Turn off **Clock on Right** in Settings to have the clock in the centre. It then opens this menu instead of the Notification Center.

| Dark | Light |
| :---: | :---: |
| ![Calendar and notifications, dark](docs/screenshots/calendar-dark.jpg) | ![Calendar and notifications, light](docs/screenshots/calendar-light.jpg) |

---

## Before you install

You need **GNOME Shell 50 or 51**. Older versions of GNOME will not work.

Install these tools first:

- **Ubuntu / Debian:** `sudo apt install sassc libglib2.0-bin dconf-cli python3-gi`
- **Fedora:** `sudo dnf install sassc glib2 dconf python3-gobject`
- **Arch:** `sudo pacman -S sassc glib2 dconf python-gobject`

`rsync` (makes copying faster) and `flatpak` (themes for Flatpak apps) are optional.

---

## Install

```bash
git clone https://github.com/Pardhu0547s/Fluid-Glass.git
cd Fluid-Glass
./install.sh
```

Then **log out and log back in**. GNOME only loads extensions when you log in.

Near the end, the installer asks for your password once. It needs it to copy Fluid Glass to the login screen.

### Install options

| What you want | Command |
| --- | --- |
| Everything (recommended) | `./install.sh` |
| Leave the login screen as it is | `./install.sh --no-login-screen` |
| Only the extension, keep your current app theme and icons | `./install.sh --extension-only` |
| Light theme instead of dark | `./install.sh --color light` |
| Sizes for a small laptop screen | `./install.sh --laptop` |
| Skip the MacTahoe icons | `./install.sh --no-icons` |
| See every option | `./install.sh --help` |

---

## Change settings

Open the Fluid Glass settings in either of these ways:

- The **Extensions** or **Extension Manager** app
- This command:

```bash
gnome-extensions prefs fluid-glass@pardhu0547s.github.io
```

---

## Update

```bash
cd Fluid-Glass
git pull
./install.sh
```

Then log out and back in.

---

## Turn it off

Turn Fluid Glass off in the **Extensions** app, or with:

```bash
gnome-extensions disable fluid-glass@pardhu0547s.github.io
```

Everything goes back to how it was before: the top bar, Dock, Applications icon, themes, icons and login screen. Apps that are already open change when you reopen them, and the login screen changes the next time you log out. Turn it on again and your Fluid Glass look comes back.

---

## Uninstall

```bash
cd Fluid-Glass
./install.sh --remove
```

This removes the extension, themes and icons and puts back your old settings. Log out and back in when it finishes.

---

## If something goes wrong

- **Nothing changed after installing:** log out and back in. GNOME only loads extensions when you log in.
- **The desktop freezes or crashes:** turn the extension off with the command below, then log out and back in. Please [open an issue](https://github.com/Pardhu0547s/Fluid-Glass/issues) and say what you were doing when it happened.

  ```bash
  gnome-extensions disable fluid-glass@pardhu0547s.github.io
  ```
- **The login screen looks wrong:** run `./install.sh --no-login-screen` to stop changing it, or `./install.sh --remove` to undo everything.

---

## For developers

Run the checks:

```bash
tests/run-all.sh --quick    # fast checks (what CI runs)
tests/run-all.sh            # everything, including GNOME Shell tests that run in the background (~3 minutes)
```

- **Quick checks:** need `gjs` with GdkPixbuf. Any GNOME desktop has it; on Ubuntu, install `gir1.2-gdkpixbuf-2.0`.
- **Full run:** also needs `gnome-shell` 51, `node`, `dbus-run-session` and Python Pillow (`python3-pil`).
- **Linters:** run `npm ci` once for ESLint (`npm run lint` runs it alone), and install `shellcheck`. `run-all.sh` skips either one if it is missing.

GitHub runs the quick checks on every push and pull request ([`.github/workflows/tests.yml`](.github/workflows/tests.yml)).

- How the project is put together: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- What changed in each version: [`CHANGELOG.md`](CHANGELOG.md)

---

## License

GPL-3.0-or-later. See [`COPYING`](COPYING), and [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for the parts that come from other projects.
