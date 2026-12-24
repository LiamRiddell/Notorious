# Installing Notorious on Linux

Notorious for Linux comes three ways, all for 64-bit Intel and AMD computers: a `.deb` for Debian, Ubuntu and their relatives
(`notorious-<version>-linux-x64.deb`), an AppImage that runs from where you save it
(`notorious-<version>-linux-x64.AppImage`), and an archive you unpack into a folder you keep
(`notorious-<version>-linux-x64.tar.gz`, ADR-0366,
a request). The archive needs no root and writes nothing outside your home folder; the `.deb` installs system wide and needs root.

They are built by the release workflow on a Linux runner when a version tag is pushed and attached to the release
beside their `.sha256` files (release-builds.md,
ADR-0654). None is signed. The `.deb` and the AppImage have
been installed and started on Kali Linux under WSL, but not yet on a Linux desktop machine, so a bug report is welcome.

## Install the `.deb`

```sh
sha256sum --check notorious-<version>-linux-x64.deb.sha256
sudo apt install ./notorious-<version>-linux-x64.deb
```

`apt` fetches GTK 3 and WebKitGTK 4.1 for you. The program is in `/opt/notorious`, a launcher `notorious` is in `/usr/bin`, and
Notorious is in your application menu. The launcher sets the memory setting described in "Memory" below, then starts the program. Remove it with `sudo apt remove notorious`; your vaults and app data are in your home
folder and stay.

## Run the AppImage

```sh
sha256sum --check notorious-<version>-linux-x64.AppImage.sha256
chmod +x notorious-<version>-linux-x64.AppImage
./notorious-<version>-linux-x64.AppImage
```

A browser drops the executable bit, so `chmod +x` is needed once. It needs WebKitGTK 4.1 and GTK 3 on your system (see "What
you need"). It mounts itself with FUSE (the AppImage runtime uses `fusermount3` or `fusermount`) and the mount lives
under `/tmp`. Where FUSE is missing it says so, and
`./notorious-<version>-linux-x64.AppImage --appimage-extract-and-run` is the way to start it: it unpacks the program
(about 500 MB) into `/tmp/appimage_extracted_<hash>` on every start and removes that folder when you quit. A copy that
is killed rather than quit leaves the folder behind; delete it. To remove the AppImage, delete the file.

## The archive

```mermaid
flowchart LR
  Download["notorious-version-linux-x64.tar.gz<br/>and its .sha256"] --> Check["sha256sum --check"]
  Check --> Unpack["tar -xzf: a notorious folder"]
  Unpack --> Run["./notorious"]
  Unpack --> Menu["./install.sh: in the application menu"]
```

## What you need

- A 64-bit Intel or AMD Linux (x86_64). There is no Arm build yet.
- Ubuntu 22.04 or Debian 12, or newer (and relatives such as Linux Mint 21 and Pop!_OS 22.04). The program is
  linked against the C library 2.34 (`GLIBC_2.34`) and the C++ library of GCC 12 (`GLIBCXX_3.4.30`), which
  `objdump -T` shows on `notorious`, and the `.deb` declares both (`libc6 (>= 2.34)`, `libstdc++6 (>= 12)`).
  Ubuntu 20.04 and Debian 11 are too old, and so are RHEL, Rocky Linux and AlmaLinux 9, whose C++ library comes from
  GCC 11. Current Fedora ships newer libraries than that and a `webkit2gtk4.1` package, but Notorious has not been
  run on Fedora yet; by version Fedora 36 is the oldest that should work, which was not checked.
- WebKitGTK 4.1 and GTK 3, which draw the window. Most desktops have them; if not:
  - Debian, Ubuntu and their relatives: `sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0`
  - Fedora: `sudo dnf install webkit2gtk4.1 gtk3`
  - Arch: `sudo pacman -S webkit2gtk-4.1 gtk3`
- About 500 MB of disk for the unpacked folder or the installed package.
- Optional: `secret-tool` (package `libsecret-tools` on Debian and Ubuntu, `libsecret` on Fedora and
  Arch) and a keyring such as GNOME Keyring or KWallet, to keep the keys of the AI models you add in
  the keyring. Without them Notorious keeps those keys in an encrypted file in its app data folder
  (ADR-0352).
- Each vault has a signing key for its changes (ADR-0404).
  It is kept in the same keyring as the model keys, and it is needed from the first change a vault takes, so it cannot
  wait until later. The first time a vault is made, a keyring that has no default keyring yet asks the person to choose
  a password for one, and Notorious waits 15 seconds for the answer
  (ADR-0675). If the
  person cancels, or takes longer, the key is kept in app state in the app data folder instead
  (`device.key.v<vault id>`), which only the account can read and is weaker than the keyring. The failure is written to
  the log, and the app says nothing about it yet (see the ADR).

## Install from the archive

1. Download the archive and the `.sha256` file beside it from the
   [latest release](https://github.com/LiamRiddell/Notorious/releases/latest) into the same folder.
2. Check the download is whole: `sha256sum --check notorious-<version>-linux-x64.tar.gz.sha256`
   prints `OK`. The Linux build is not signed, so this checksum is how you know it arrived as built.
3. Unpack it where you keep programs, for example `~/Applications`:

   ```sh
   mkdir -p ~/Applications
   tar -xzf notorious-<version>-linux-x64.tar.gz -C ~/Applications
   ```

   This makes `~/Applications/notorious`, holding the launcher `notorious`, the program and its runtime
   `notorious.so` in the folder `lib`, the menu entry, the installer, the icon, the license and the third-party notices.
4. Start it: `~/Applications/notorious/notorious`. Start the launcher, not the file in `lib`, so the memory setting below applies.

### Add it to the application menu

```sh
~/Applications/notorious/install.sh
```

This writes two files and nothing else: the menu entry
`~/.local/share/applications/notorious.desktop`, which starts the program in that folder, and the
icon `~/.local/share/icons/hicolor/256x256/apps/notorious.png` (under `$XDG_DATA_HOME` if you set
it). Notorious then shows in your desktop's application menu and launcher. If you move the folder,
run `install.sh` again from its new place. A folder whose path holds `"`, `` ` ``, `$`, `\`, `%` or a
line break is refused, because a menu entry cannot name it safely; move the folder somewhere plainer.

## Memory

Notorious runs a worker thread for each board and each vault, and glibc, the C library on most Linux
systems, keeps a separate pool of freed memory (an arena) for every thread. With fifty boards loaded that
was 1,473 to 1,543 MB on a GitHub Ubuntu runner against a 1,500 MB budget. Every way Notorious starts on Linux
(the AppImage's `AppRun`, the `.deb`'s `/usr/bin/notorious` launcher, and the archive's `notorious` launcher)
sets `MALLOC_ARENA_MAX=2` before the program starts, which keeps two arenas
(ADR-0662). A value you set yourself wins:
`MALLOC_ARENA_MAX=8 notorious` keeps 8. Look at `/proc/<pid>/environ` of the running program to see it. The core
benchmark sets the same value (`deno task benchmark:core`), so its reading is of what people run.

## Where Notorious keeps things

- **Your vaults** are the folders you choose; the first one is offered under
  `~/Documents/Notorious`.
- **App data** (recent vaults, settings, the search index, the crash log) is in
  `$XDG_DATA_HOME/notorious`, or `~/.local/share/notorious` when that is not set.
- **The window's page cache** is in `~/.cache/notorious`.
- **Two files in `/tmp`**: a compiled copy of the app's own code (`deno-compile-notorious.cache`) and the
  picture for the tray icon (`laufey-tray-1.png`).

## Update

Download the new archive, quit Notorious, and unpack the new archive over the old folder (step 3
above). Your vaults and app data are outside the folder and are not touched. Before 0.35.3 the program
and `notorious.so` sat at the top of the folder; the new archive replaces `notorious` with the launcher
and puts the program in `lib`, so the old `notorious.so` left at the top is unused and can be deleted.
Run `install.sh` again if you added the menu entry; the entry already points at the launcher, so this is
only needed when you moved the folder.

## Uninstall

```sh
~/Applications/notorious/install.sh --remove
rm -r ~/Applications/notorious
```

The first line takes the menu entry and the icon away; the second deletes the program. Your vaults
are untouched. To also forget your recent vaults and settings, delete `~/.local/share/notorious` and
`~/.cache/notorious`.

## If it does not start

- **A message that WebKitGTK 4.1 or GTK 3 is not installed**: every launcher (the AppImage's `AppRun`, the `.deb`'s
  `/usr/bin/notorious`, the archive's `notorious`) runs `ldd` on the program before it starts it and says in plain words
  which library is missing, with the package for apt and dnf. It prints to the terminal and, when it was not started
  from one (a menu entry) and a display is set, shows the same words in a dialog through `zenity`, `kdialog` or
  `notify-send`, the first that exists. A system without `ldd` skips the check, and the loader's own
  `error while loading shared libraries` line is what appears. A C library or C++ library that is too old gets its own
  message naming Ubuntu 22.04 and Debian 12.
- **`Permission denied`**: the archive was unpacked by a tool that dropped the file modes; run
  `chmod +x ~/Applications/notorious/notorious`, or unpack again with `tar`.
- **It waits about 25 seconds before the window opens**: GTK is waiting for the accessibility bus,
  which happens when no desktop session bus is running (over SSH, in a container). Start it with
  `dbus-run-session -- ./notorious`.
- **Agents cannot connect**: the MCP gateway is at `http://127.0.0.1:47321/mcp` while Notorious runs,
  and only one copy can hold that port; see [agent-keys.md](agent-keys.md) to add an agent.

## Building it yourself

From a clone of the repository, on Windows or Linux with Deno 2.9.9:

```sh
deno install
deno task package:linux --version X.Y.Z   # X.Y.Z is the version in apps/desktop/deno.json
```

It bundles the page, builds the Linux x64 app into `dist/notorious` (cross-built with
`deno desktop --target x86_64-unknown-linux-gnu` on Windows) and packs
`dist/notorious-<version>-linux-x64.tar.gz` with its checksum. How the build is made is in
desktop-shell.md.

## What has been tried

The build made on Windows was run in WSL (Kali Linux, WebKitGTK 4.1) on a virtual display with a
fresh home folder: it started, the welcome screen drew, a vault was made and a board edited and
saved, the MCP gateway answered, and it quit cleanly. It has not yet been tried on a Linux desktop
with a real display, a keyring or a tray icon.
