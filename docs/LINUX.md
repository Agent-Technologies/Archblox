# AppleBlox on Linux

AppleBlox can run on Linux as a Neutralino + Svelte desktop app. On Linux, AppleBlox launches Roblox through **Sober** (Flatpak) instead of the macOS Roblox client.

## Requirements

- Linux x86_64 (tested on Arch Linux)
- [Sober](https://flathub.org/apps/org.vinegarhq.Sober): `org.vinegarhq.Sober` (Flatpak)
- WebKitGTK/GTK libraries required by Neutralino (distro package names vary)
- Optional: `libsecret`/Secret Service provider for keyring cookie storage
- Optional: `notify-send` (`libnotify`) for desktop notifications

Install Sober:

```bash
flatpak install flathub org.vinegarhq.Sober
```

Log into Roblox inside Sober once before using AppleBlox account sync features.

## Install (Homebrew)

```bash
brew tap Agent-Technologies/archblox
brew install archblox
```

Run:

```bash
appleblox
# or
archblox
```

Tap repo: https://github.com/Agent-Technologies/homebrew-archblox

## Build (Linux)

```bash
bun install
# Ensure a Linux Neutralino binary exists in bin/ (appleblox-linux_x64 or neutralino-linux_x64)
bun run build:linux
```

The bundle is created at `dist/linux_x64/` and contains:

- `appleblox-bin` (Neutralino runtime)
- `resources.neu` (frontend)
- `discordrpc_ablox` (Discord RPC helper)
- `appleblox` launcher script
- desktop entry/icon

Run locally:

```bash
./dist/linux_x64/appleblox
```

## Arch Linux packaging

A PKGBUILD is provided in `packaging/arch/PKGBUILD`. After building `dist/linux_x64`:

```bash
cd packaging/arch
makepkg -f --nodeps
```

Install the resulting package with `pacman -U`.

## Flatpak (alternative)

A Flatpak manifest is provided at `packaging/flatpak/org.origaming.AppleBlox.yml`.

A local Flatpak bundle can also be created from prebuilt Linux artifacts (tested in this workspace using `flatpak build-export`/`flatpak build-bundle` with the installed `org.gnome.Platform//51` runtime).

The Flatpak needs access to Sober's data (`~/.var/app/org.vinegarhq.Sober`) and `org.freedesktop.Flatpak` so it can launch/manage Sober on the host.

## Linux data locations

AppleBlox uses XDG directories on Linux:

- Config: `~/.config/appleblox/`
- Data: `~/.local/share/appleblox/`
- Cache: `~/.cache/appleblox/`
- Logs: `~/.local/state/appleblox/logs/`

Sober data used by AppleBlox:

- Config: `~/.var/app/org.vinegarhq.Sober/config/sober/config.json`
- Cookies: `~/.var/app/org.vinegarhq.Sober/data/sober/cookies`
- Logs: `~/.var/app/org.vinegarhq.Sober/data/sober/sober_logs/`
- Asset overlay: `~/.var/app/org.vinegarhq.Sober/data/sober/asset_overlay/`

## Feature mapping / limitations

- **Roblox launch**: launches Sober (`flatpak run org.vinegarhq.Sober ...`). macOS `Roblox.app` download/bootstrapper is not used.
- **FFlags**: written into Sober's `config.json` (`fflags` object). Existing config values are preserved.
- **Mods**: applied through Sober's `asset_overlay` (mirrors Roblox APK asset paths). A Sober restart may be required after changing mods.
- **Custom fonts/icon colors**: extracted from the installed Sober Roblox APK and overlaid via `asset_overlay`.
- **Discord RPC**: uses the bundled `discordrpc_ablox` Linux binary.
- **Notifications**: uses `notify-send` when available, otherwise falls back to Neutralino notifications.
- **Account cookies**: stored in Secret Service (`secret-tool`) when available, with a local fallback in `~/.config/appleblox/credentials.json` (mode 0600). AppleBlox can also read Sober's `cookies` file.
- **URL handler delegation**: uses `xdg-mime` for `roblox-player`/`roblox` schemes.
- **Multi-instance**: best-effort; Sober/Flatpak behavior differs from macOS. AppleBlox can stop/relaunch Sober but cannot guarantee macOS-style multi-client behavior.
- **Legacy resolution / Retina workaround**: macOS-only; no-op on Linux.
- **Background Roblox updater**: macOS LaunchAgent only. On Linux, updates are managed by Flatpak/Sober.
- **WebView cookie login**: macOS-only sidecar; Linux uses manual cookie entry.

## Troubleshooting

- If Roblox is not detected, install Sober and make sure `~/.var/app/org.vinegarhq.Sober` exists.
- If mods do not appear, restart Sober/Roblox after applying mods.
- If `xdg-mime` or `secret-tool` is missing, install your distro packages (`xdg-utils`, `libsecret`).
- If Discord RPC does not connect, ensure a Discord client is running and `discordrpc_ablox` is executable.
