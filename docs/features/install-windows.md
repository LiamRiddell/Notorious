# Installing Notorious on Windows

Notorious for Windows comes two ways: a setup, `notorious-<version>-windows-x64-setup.exe`, and a zip,
`notorious-<version>-windows-x64.zip`, for 64-bit Windows 10 and 11. Both hold the same five files. Neither is signed
(ADR-0347), so SmartScreen asks on the first start. The setup
is described in ADR-0654 and built as
release-builds.md says.

```mermaid
flowchart LR
  Download["setup .exe and its .sha256"] --> Check["Get-FileHash"]
  Check --> Run["run the setup: no administrator needed"]
  Run --> Warn["SmartScreen: More info, Run anyway"]
  Warn --> Menu["Start menu: Notorious"]
```

## Install with the setup

1. Download the setup and the `.sha256` file beside it from the
   [latest release](https://github.com/LiamRiddell/Notorious/releases/latest).
2. Check it. In PowerShell: `(Get-FileHash .\notorious-<version>-windows-x64-setup.exe -Algorithm SHA256).Hash` must equal the
   hash in the `.sha256` file.
3. Run the setup. It installs for you alone, under `%LOCALAPPDATA%\Programs\Notorious`, and asks for no administrator right.
   SmartScreen warns because the setup is unsigned: choose **More info**, then **Run anyway**, once the hash matches.
   Where Windows 11's Smart App Control is on, it blocks unsigned apps it does not know and has no exception for one app, so
   Notorious will not start there until it is signed.
4. Pick a folder if you want another, tick **Create a desktop shortcut** if you want one, and finish. Notorious is in the Start
   menu.

A silent install for a script: `notorious-<version>-windows-x64-setup.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART`, with
`/DIR="C:\Some Folder"` to choose the folder.

## Install from the zip

Unzip `notorious-<version>-windows-x64.zip` into an empty folder of its own that you will keep and start `notorious.exe`.
Do not use `Documents\Notorious`, because new vaults go there. There is no shortcut and no uninstaller. To remove it, check
that there is no vault in the folder, then delete the folder. Before you give anybody a copy of the folder, delete
`notorious.exe.WebView2` from it, because it can hold words you typed.

## Update

Run the newer setup. It installs over the old copy (Windows knows them as one app), closes Notorious if it is open, and keeps
your vaults and app data, which are outside the program folder.

## Uninstall

Settings, Apps, Installed apps, Notorious, Uninstall (or Apps and features on Windows 10). It removes the program, the Start menu
entry and the page cache the app keeps beside its program. Your vaults and the app data in `%APPDATA%\Notorious` are not
touched; delete that app data folder by hand to forget recent vaults and settings. Deno's compiled copy of the app's code stays in
the temporary folder (`%TEMP%\deno-compile-notorious.exe.cache`) until Windows or you clear it.

## What has been tried

The setup was built on Windows and run silently into a temporary per person folder: it needed no administrator right, wrote the
five files and an uninstaller, added the Start menu entry and an Apps and features entry with the app's icon, and its silent
uninstall removed all of it (release-builds.md).
