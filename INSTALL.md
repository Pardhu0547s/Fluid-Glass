# Installing and running Fluid Glass

Fluid Glass is a GNOME Shell extension that gives the Ubuntu desktop an
Apple-style liquid glass look: a glass top bar with a Control Center and
Notification Center, glass menus and notifications, an app launcher and a
magnifying dock. It keeps your own GTK, shell and icon themes.

## Requirements

- **GNOME Shell 51** (for example Ubuntu with GNOME on Wayland).
  Check with: `gnome-shell --version`
- `glib-compile-schemas` (installed with GNOME on Ubuntu; if missing:
  `sudo apt install libglib2.0-bin`)
- Optional: the **Extensions** app, to open settings with a click
  (`sudo apt install gnome-shell-extension-prefs`)

## Install

1. Get the project and go into its folder:

   ```bash
   git clone https://github.com/Pardhu0547s/Fluid-Glass.git
   cd Fluid-Glass
   ```

   (Or copy the project folder from a teammate and `cd` into it.)

2. Run the installer (no `sudo` needed; it installs for your user only):

   ```bash
   ./install.sh
   ```

   It asks for your password once, to set up the login screen as well (see
   below). This copies the extension to
   `~/.local/share/gnome-shell/extensions/fluid-glass@pardhu0547s.github.io`,
   compiles its settings and enables it.

3. **Log out and log back in.** GNOME only loads a new or updated extension
   after a fresh login.

## Run

After logging in, Fluid Glass starts by itself. You should see:

- the glass **top bar**: click the Control Center icon (two switches, top
  right) for the **Control Center**, and the clock for the
  **Notification Center**;
- **Wi-Fi, battery, Bluetooth and system menus** as glass tiles;
- the glass **dock** at the bottom;
- the **app launcher** with `Super` + `A`.

To turn it off or on without uninstalling:

```bash
gnome-extensions disable fluid-glass@pardhu0547s.github.io
gnome-extensions enable fluid-glass@pardhu0547s.github.io
```

## The login screen

`./install.sh` also puts Fluid Glass on the login screen: your wallpaper, the
glass top bar and a glass password box. That part changes system files, so
it asks for your password once. To install without it:

```bash
./install.sh --no-login-screen
```

The login screen keeps the settings and wallpaper you had when you last ran
`./install.sh`; run it again after changing them. To take it off the login
screen only:

```bash
sudo ./login-screen.sh --remove
```

## Settings

Open the settings window from the **Extensions** app, or run:

```bash
gnome-extensions prefs fluid-glass@pardhu0547s.github.io
```

**Separate Tiles** (Fluid Glass menu and Settings) shows top-bar menus, app icon menus included, as separate glass tiles or merges each into one sheet.

**Dark Glass** switches between dark, frosted glass that keeps text readable on
any wallpaper and fully clear glass. It is a tile in the Control Center, a
switch in the Fluid Glass menu and in Settings.

Useful settings: presets, accent colour, **Menu Frost** and **Legibility**
(for easier reading on busy wallpapers), tint per surface, dock size and
auto-hide, and **Show on All Monitors**. Fluid Glass also follows the
system's Reduce Motion and High Contrast settings.

## Update

Get the newer version (`git pull`, or a fresh copy of the folder), run
`./install.sh` again, then log out and in.

## Uninstall

```bash
./install.sh --uninstall
```

Then log out and back in.
This removes it from the login screen too.

## If something looks wrong

Make sure you logged out and in after installing. Then collect the log and
send it with a screenshot:

```bash
journalctl --user -b -o cat | grep -iE "fluid|JS ERROR" | tail -40
```
