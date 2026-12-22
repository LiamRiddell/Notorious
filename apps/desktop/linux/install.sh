#!/bin/sh
# Adds Notorious to this person's application menu, from the folder this script is in
# (docs/features/install-linux.md, ADR-0366). It writes two files and nothing else, both under the
# person's own data folder: the launcher entry, pointing at this folder's notorious, and the
# icon. It needs no root and changes nothing outside $XDG_DATA_HOME (or ~/.local/share).
#
#     ./install.sh           add the entry and the icon
#     ./install.sh --remove  take them away again
set -eu

here=$(cd "$(dirname "$0")" && pwd -P)
data="${XDG_DATA_HOME:-}"
# The base directory specification ignores a relative value, so this does too.
case "$data" in
  /*) ;;
  *) data="${HOME:?HOME is not set}/.local/share" ;;
esac
entry="$data/applications/notorious.desktop"
icon="$data/icons/hicolor/256x256/apps/notorious.png"

refresh() {
  # Most desktops notice a new entry on their own; these only hurry them along when present.
  if command -v update-desktop-database > /dev/null 2>&1; then
    update-desktop-database "$data/applications" > /dev/null 2>&1 || true
  fi
  if command -v gtk-update-icon-cache > /dev/null 2>&1; then
    gtk-update-icon-cache --quiet "$data/icons/hicolor" > /dev/null 2>&1 || true
  fi
}

case "${1:-}" in
  "") ;;
  --remove)
    rm -f "$entry" "$icon"
    refresh
    echo "Removed Notorious from the application menu. The app folder and your vaults are untouched."
    exit 0
    ;;
  *)
    echo "Unknown option $1. Use ./install.sh to add Notorious to the menu, or --remove." >&2
    exit 2
    ;;
esac

if [ ! -f "$here/notorious" ] || [ ! -f "$here/notorious.desktop" ]; then
  echo "This script runs from the unpacked notorious folder, beside the notorious program." >&2
  exit 1
fi
# A desktop entry quotes its command with rules of its own; a folder whose path holds one of the
# characters those rules escape is refused, so the entry never starts a different program.
case "$here" in
  *'"'* | *'`'* | *'$'* | *'\'* | *'%'*)
    echo "The folder's path holds \" \` \$ \\ or %, which a menu entry cannot name safely." >&2
    echo "Move the notorious folder somewhere else, such as ~/Applications, and run this again." >&2
    exit 1
    ;;
esac
if [ "$(printf '%s' "$here" | wc -l)" -ne 0 ]; then
  echo "The folder's path holds a line break; move the notorious folder and run this again." >&2
  exit 1
fi

chmod +x "$here/notorious"
mkdir -p "$data/applications" "$(dirname "$icon")"
cp "$here/notorious.png" "$icon"
awk -v command="Exec=\"$here/notorious\"" \
  '/^Exec=/ { print command; next } { print }' "$here/notorious.desktop" > "$entry.partial"
mv "$entry.partial" "$entry"
refresh
echo "Added Notorious to the application menu: $entry"
echo "It starts $here/notorious; keep the folder where it is, or run ./install.sh again after moving it."
