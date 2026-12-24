#!/usr/bin/env bash
set -euo pipefail

APP_NAME="Archblox"
APP_ID="org.origaming.Archblox"
PKG_NAME="archblox"
VERSION="__VERSION__"
DEFAULT_PREFIX="/opt/archblox"
USER_PREFIX="$HOME/.local/opt/archblox"
BIN_NAME="archblox"

# Colors
if [ -t 1 ]; then
  B=$'\033[1m'; G=$'\033[32m'; Y=$'\033[33m'; R=$'\033[31m'; C=$'\033[36m'; Z=$'\033[0m'
else
  B=""; G=""; Y=""; R=""; C=""; Z=""
fi

info() { echo "${C}[archblox]${Z} $*"; }
ok()   { echo "${G}[archblox]${Z} $*"; }
warn() { echo "${Y}[archblox]${Z} $*"; }
err()  { echo "${R}[archblox]${Z} $*" >&2; }

have() { command -v "$1" >/dev/null 2>&1; }

MODE="install"
for a in "$@"; do
  case "$a" in
    --uninstall) MODE="uninstall" ;;
    --help|-h) echo "Usage: $0 [--uninstall]"; exit 0 ;;
  esac
done

# detect GUI
GUI=""
if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
  if have zenity; then GUI="zenity";
  elif have kdialog; then GUI="kdialog";
  elif have yad; then GUI="yad";
  fi
fi

ask_yes() {
  local prompt="$1"
  if [ "$GUI" = "zenity" ]; then
    zenity --question --title="$APP_NAME Installer" --width=420 --text="$prompt"
  elif [ "$GUI" = "kdialog" ]; then
    kdialog --yesno "$prompt" --title "$APP_NAME Installer"
  elif [ "$GUI" = "yad" ]; then
    yad --question --title="$APP_NAME Installer" --text="$prompt" --width=420
  else
    echo
    printf "%s [Y/n] " "$prompt"
    read -r ans || true
    case "${ans:-Y}" in n|N|no|NO) return 1 ;; *) return 0 ;; esac
  fi
}

show_msg() {
  local text="$1"
  if [ "$GUI" = "zenity" ]; then zenity --info --title="$APP_NAME Installer" --width=420 --text="$text" 2>/dev/null || true
  elif [ "$GUI" = "kdialog" ]; then kdialog --msgbox "$text" --title "$APP_NAME Installer" 2>/dev/null || true
  elif [ "$GUI" = "yad" ]; then yad --info --title="$APP_NAME Installer" --text="$text" --width=420 2>/dev/null || true
  else echo "$text"; fi
}

show_err() {
  local text="$1"
  if [ "$GUI" = "zenity" ]; then zenity --error --title="$APP_NAME Installer" --width=420 --text="$text" 2>/dev/null || true
  elif [ "$GUI" = "kdialog" ]; then kdialog --error "$text" --title "$APP_NAME Installer" 2>/dev/null || true
  elif [ "$GUI" = "yad" ]; then yad --error --title="$APP_NAME Installer" --text="$text" --width=420 2>/dev/null || true
  else echo "$text" >&2; fi
}

progress_start() {
  local text="$1"
  if [ "$GUI" = "zenity" ]; then
    exec 3> >(zenity --progress --pulsate --auto-close --no-cancel --title="$APP_NAME Installer" --text="$text" 2>/dev/null || cat >/dev/null)
    echo "# $text" >&3 || true
  elif [ "$GUI" = "kdialog" ]; then
    KDLG_DBUS=$(kdialog --progressbar "$text" 0 --title "$APP_NAME Installer" 2>/dev/null || true)
  else
    echo "${B}==> $text${Z}"
  fi
}
progress_step() {
  local text="$1"
  if [ "$GUI" = "zenity" ] && [ -e /proc/self/fd/3 ]; then echo "# $text" >&3 || true; fi
  if [ "$GUI" = "kdialog" ] && [ -n "${KDLG_DBUS:-}" ] && have qdbus6; then qdbus6 $KDLG_DBUS setLabelText "$text" >/dev/null 2>&1 || true; fi
  info "$text"
}
progress_end() {
  if [ "$GUI" = "zenity" ] && [ -e /proc/self/fd/3 ]; then exec 3>&- || true; fi
  if [ "$GUI" = "kdialog" ] && [ -n "${KDLG_DBUS:-}" ] && have qdbus6; then qdbus6 $KDLG_DBUS close >/dev/null 2>&1 || true; fi
}

as_root() {
  if [ "$(id -u)" -eq 0 ]; then "$@"
  elif have sudo; then sudo "$@"
  elif have doas; then doas "$@"
  else err "Need root privileges for: $*"; return 1; fi
}

install_deps_arch() {
  local pkgs=(webkit2gtk-4.1 gtk3 gdk-pixbuf2 libnotify libsecret nss xdg-utils)
  local missing=()
  for p in "${pkgs[@]}"; do
    pacman -Qi "$p" >/dev/null 2>&1 || missing+=("$p")
  done
  # flatpak is optional but needed for Sober
  if ! pacman -Qi flatpak >/dev/null 2>&1; then
    missing+=(flatpak)
  fi
  if [ ${#missing[@]} -eq 0 ]; then
    ok "Dependencies already installed."
    return 0
  fi
  info "Missing packages: ${missing[*]}"
  if ask_yes "Install required dependencies with pacman?\n\n${missing[*]}"; then
    as_root pacman -S --needed --noconfirm "${missing[@]}"
  else
    warn "Skipped dependency install. Archblox may not run until they are installed."
  fi
}

install_deps() {
  progress_step "Checking dependencies..."
  if have pacman; then
    install_deps_arch
  else
    warn "Archblox is made for Arch Linux (pacman). Dependency auto-install is only supported on Arch."
    warn "Required packages: webkit2gtk-4.1 gtk3 gdk-pixbuf2 libnotify libsecret nss xdg-utils flatpak"
  fi
}

do_uninstall() {
  local prefix="$DEFAULT_PREFIX"
  [ -d "$prefix" ] || prefix="$USER_PREFIX"
  if ! ask_yes "Uninstall $APP_NAME from $prefix?"; then exit 0; fi
  progress_start "Uninstalling $APP_NAME..."
  as_root rm -rf "$prefix" 2>/dev/null || rm -rf "$prefix" || true
  as_root rm -f /usr/local/bin/archblox /usr/local/bin/appleblox 2>/dev/null || rm -f "$HOME/.local/bin/archblox" "$HOME/.local/bin/appleblox" || true
  as_root rm -f /usr/share/applications/org.origaming.Archblox.desktop "$HOME/.local/share/applications/org.origaming.Archblox.desktop" 2>/dev/null || true
  as_root rm -f /usr/share/icons/hicolor/256x256/apps/org.origaming.Archblox.png "$HOME/.local/share/icons/hicolor/256x256/apps/org.origaming.Archblox.png" 2>/dev/null || true
  progress_end
  show_msg "$APP_NAME was uninstalled."
  exit 0
}

main() {
  if [ "$MODE" = "uninstall" ]; then do_uninstall; fi

  local prefix="$DEFAULT_PREFIX"
  local install_mode="system"
  if [ "$(id -u)" -ne 0 ] && ! have sudo && ! have doas; then
    install_mode="user"
    prefix="$USER_PREFIX"
  fi

  local msg="$APP_NAME $VERSION

This will install Archblox and its required dependencies.

Install location: $prefix
"
  if ! ask_yes "$msg

Continue?"; then
    exit 0
  fi

  progress_start "Installing $APP_NAME..."

  install_deps

  progress_step "Installing $APP_NAME files..."
  if [ "$install_mode" = "system" ]; then
    as_root mkdir -p "$prefix" /usr/local/bin /usr/share/applications /usr/share/icons/hicolor/256x256/apps
    as_root cp -r "$PAYLOAD_DIR/." "$prefix/"
    as_root chmod 755 "$prefix/archblox" "$prefix/archblox-bin" || true
    [ -f "$prefix/discordrpc_ablox" ] && as_root chmod 755 "$prefix/discordrpc_ablox" || true
    as_root ln -sf "$prefix/archblox" /usr/local/bin/archblox
    as_root ln -sf "$prefix/archblox" /usr/local/bin/appleblox
    as_root cp -f "$prefix/org.origaming.Archblox.desktop" /usr/share/applications/org.origaming.Archblox.desktop
    as_root sed -i "s|^Exec=.*|Exec=$prefix/archblox|" /usr/share/applications/org.origaming.Archblox.desktop || true
    as_root cp -f "$prefix/archblox.png" /usr/share/icons/hicolor/256x256/apps/org.origaming.Archblox.png
    as_root mkdir -p /usr/share/icons/hicolor/128x128/apps /usr/share/icons/hicolor/512x512/apps
    [ -f "$prefix/archblox-128.png" ] && as_root cp -f "$prefix/archblox-128.png" /usr/share/icons/hicolor/128x128/apps/org.origaming.Archblox.png || true
    [ -f "$prefix/archblox-512.png" ] && as_root cp -f "$prefix/archblox-512.png" /usr/share/icons/hicolor/512x512/apps/org.origaming.Archblox.png || true
  else
    mkdir -p "$prefix" "$HOME/.local/bin" "$HOME/.local/share/applications" "$HOME/.local/share/icons/hicolor/256x256/apps" "$HOME/.local/share/icons/hicolor/128x128/apps" "$HOME/.local/share/icons/hicolor/512x512/apps"
    cp -r "$PAYLOAD_DIR/." "$prefix/"
    chmod 755 "$prefix/archblox" "$prefix/archblox-bin" || true
    [ -f "$prefix/discordrpc_ablox" ] && chmod 755 "$prefix/discordrpc_ablox" || true
    ln -sf "$prefix/archblox" "$HOME/.local/bin/archblox"
    ln -sf "$prefix/archblox" "$HOME/.local/bin/appleblox"
    cp -f "$prefix/org.origaming.Archblox.desktop" "$HOME/.local/share/applications/org.origaming.Archblox.desktop"
    sed -i "s|^Exec=.*|Exec=$prefix/archblox|" "$HOME/.local/share/applications/org.origaming.Archblox.desktop" || true
    cp -f "$prefix/archblox.png" "$HOME/.local/share/icons/hicolor/256x256/apps/org.origaming.Archblox.png"
  fi

  progress_step "Refreshing desktop/icon caches..."
  if have update-desktop-database; then
    if [ "$install_mode" = "system" ]; then as_root update-desktop-database /usr/share/applications >/dev/null 2>&1 || true
    else update-desktop-database "$HOME/.local/share/applications" >/dev/null 2>&1 || true; fi
  fi
  if have gtk-update-icon-cache; then
    if [ "$install_mode" = "system" ]; then as_root gtk-update-icon-cache -f /usr/share/icons/hicolor >/dev/null 2>&1 || true
    else gtk-update-icon-cache -f "$HOME/.local/share/icons/hicolor" >/dev/null 2>&1 || true; fi
  fi

  progress_end
  show_msg "$APP_NAME $VERSION installed.

Run: archblox

Note: Roblox launching requires Sober (Flatpak): org.vinegarhq.Sober"
  ok "Installed $APP_NAME $VERSION to $prefix"
  ok "Run: archblox"
}

main "$@"
