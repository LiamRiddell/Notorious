# Installing Notorious on a Mac

Notorious for macOS comes as a disk image, `notorious-<version>-macos-<arch>.dmg`, and as a zip,
`notorious-<version>-macos-<arch>.zip`, each holding the app `notorious.app`. Pick `arm64` for a Mac
with Apple silicon (M1 and later) and `x64` for an Intel Mac. You open the image (or unzip the zip), drag the app to Applications, and open it
once with a confirmation, because the app is not signed with an Apple Developer ID and not notarized
(ADR-0651,
ADR-0347).

The image and the zip are built by the release workflow on a Mac runner when a version tag is pushed and attached to the
release beside their `.sha256` files (release-builds.md,
ADR-0654). Neither has yet been started on a Mac, so a macOS bug
report is welcome.

```mermaid
flowchart LR
  Download["notorious-version-macos-arch.dmg<br/>and its .sha256"] --> Check["shasum -a 256 --check"]
  Check --> Unzip["open the image: notorious.app<br/>and an Applications link"]
  Unzip --> Move["drag to Applications"]
  Move --> Open["right click, Open"]
  Open -->|"macOS 15 or later:<br/>refused once"| Settings["System Settings,<br/>Privacy and Security, Open Anyway"]
```

## What you need

- macOS 12 or later, and a Mac that matches the zip you chose: Apple silicon for `arm64`, Intel for `x64`. The menu
  Apple, About This Mac says which you have. The number is the highest minimum the app's own programs state in their
  Mach-O headers (`libruntime.dylib` says 12.0, the launcher 11.0 on Apple silicon and 10.15 on Intel), and the packager
  writes it into the bundle's `LSMinimumSystemVersion` (`tools/packageMac.ts`). The app has been started only by an
  automated check on a hosted Mac, not by a person on a Mac running macOS 12.
- About 500 MB of disk for the app.

## Install

1. Download the disk image (or the zip) and the `.sha256` file beside it from the
   [latest release](https://github.com/LiamRiddell/Notorious/releases/latest) into the same folder.
2. Check the download is whole. In Terminal, from that folder: `shasum -a 256 -c notorious-<version>-macos-<arch>.dmg.sha256`
   prints `OK`. The app is not signed, so this checksum is how you know the file arrived as built.
3. Double click the `.dmg`. A window opens with `notorious.app` and a link named `Applications`, with `LICENSE` and
   `THIRD_PARTY_NOTICES.md` beside them. Drag `notorious.app` onto `Applications`, then eject the image. (From the zip: double
   click it and drag `notorious.app` to `Applications`.)
4. Open it once with a confirmation, either way:
   - **Right click** (or Control click) `notorious.app`, choose **Open**, then **Open** in the dialog. On macOS 15 (Sequoia) and
     later the dialog has no Open button the first time; press **Done**, then open System Settings, Privacy and Security,
     scroll to the message about notorious, and press **Open Anyway**.
   - **Or remove the quarantine mark in Terminal**, which is what makes macOS ask:
     `xattr -dr com.apple.quarantine /Applications/notorious.app`, then open it as any app.

After the first start macOS does not ask again for this copy. Each new download asks once more, and the Terminal command above
skips it.

## Where Notorious keeps things

- **Your vaults** are the folders you choose; the first one is offered under `~/Documents/Notorious`.
- **App data** (recent vaults, settings, the search index, the crash log) is in `~/Library/Application Support/Notorious`.
- **The window's page cache** is in folders for the app in `~/Library/WebKit` and `~/Library/Caches`, and a compiled copy of the
  app's own code is in the temporary folder.
- **The keys of the AI models you add** are kept in the macOS Keychain
  (ADR-0352).

## Update

Download the new image or zip, quit Notorious, and replace `notorious.app` in `Applications` with the new one. Your vaults and app data
are outside the app and are not touched.

## Uninstall

Drag `notorious.app` to the Trash. Your vaults are untouched. To also forget your recent vaults and settings, delete
`~/Library/Application Support/Notorious`.

## If it does not start

- **"notorious is damaged and can't be opened" or "cannot be opened because the developer cannot be verified":** the quarantine
  mark is still on the app; use step 4 above. If the checksum did not read `OK`, download the zip again.
- **Nothing happens, or the app closes at once on an Apple silicon Mac:** run
  `codesign --verify --deep --strict /Applications/notorious.app` and tell us what it prints, with `uname -m`. The build signs
  the app ad hoc, which names no one and is what lets Apple silicon start it; a missing signature would show here.
- **Agents cannot connect:** the MCP gateway is at `http://127.0.0.1:47321/mcp` while Notorious runs, and only one copy can hold
  that port; see [agent-keys.md](agent-keys.md) to add an agent.

## Building it yourself

From a clone of the repository, on a Mac (or on Windows or Linux, where the bundle has no icon and no signature) with Deno 2.9.9:

```sh
deno install
deno task package:mac --version X.Y.Z --arch arm64   # or --arch x64; X.Y.Z is the version in apps/desktop/deno.json
```

It bundles the page, builds the app into `dist/notorious.app` with `deno desktop --target aarch64-apple-darwin` (or
`x86_64-apple-darwin`), and packs `dist/notorious-<version>-macos-<arch>.zip` with its checksum. How it is made is in
release-builds.md and desktop-shell.md.

## What has been tried

The build was cross-built on Windows for both targets and packed: the zip's layout, the file modes (the launcher and the runtime
library executable) and the checksum are tested. An automated check has started the app on a hosted Mac, but no person has used it on a Mac of either kind. Not yet tried: `codesign` on the
bundle, Gatekeeper's prompt on macOS 15, and the Keychain path for model keys.
