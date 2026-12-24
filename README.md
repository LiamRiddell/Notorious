<div align="center">

<img src="docs/launch/banner/banner.png" alt="Notorious, public alpha. An infinite canvas for you and your agents. A board of sticky notes seen through a glass lens." width="100%">

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Deno](https://img.shields.io/badge/runtime-Deno-black.svg)](https://deno.com)
[![TypeScript](https://img.shields.io/badge/language-TypeScript-3178c6.svg)](https://www.typescriptlang.org)
[![Latest release](https://img.shields.io/github/v/release/LiamRiddell/Notorious?label=release)](https://github.com/LiamRiddell/Notorious/releases/latest)
[![Windows, macOS and Linux](https://img.shields.io/badge/runs%20on-Windows%20%7C%20macOS%20%7C%20Linux-555555.svg)](#install)

[Download](https://github.com/LiamRiddell/Notorious/releases/latest) |
[Website](https://liamriddell.github.io/Notorious/) |
[Docs](https://liamriddell.github.io/Notorious/docs/) |
[Discussions](https://github.com/LiamRiddell/Notorious/discussions) |
[Build from source](#for-developers)

<br />

<img src="docs/assets/readme-hero.png" alt="A demo board with a note, a link card, a photo, stickies and connectors" width="860" />

</div>

> **Public alpha.** Expect rough edges. The downloads are unsigned, and your boards are files in
> a folder you choose. See [PROJECT_STATUS.md](PROJECT_STATUS.md) for what works and what is held back.

> Other tools are called Notorious too. We do not own them and are not connected to them. Ours comes only from
> this repository and [our website](https://liamriddell.github.io/Notorious/).

Notorious is a local-first infinite canvas where you and an AI agent work on the same board, with
the same commands.

## An infinite canvas

- Notes, text, stickies, shapes, lines and connectors, frames, pen drawings, images and link cards.
- Boards inside boards, comments, and your agents' cursors as they work.
- Built for speed: pan and zoom stay smooth on large boards.

## Agents on the same board

- Chat with an agent beside the board, with your own key or a local model such as Ollama.
- It asks before it changes anything, or let it run, and undo a whole turn in one step.
- Claude Code, Codex or any other MCP client can join the board too. It works live, under its own
  name, and you accept or discard what it did.

## Local-first

- A board is files in a folder on your disk, and every block exports to open formats, so nothing is locked in.
- Every edit is kept before it counts, so a crash does not lose your work.

## Export everything

- Markdown, CSV, JSON Canvas, PNG, JPG, SVG and PDF, for a board, a selection or a frame.
- Export is never a paid feature.

## Install

Download the installer or archive for your system from the
[latest release](https://github.com/LiamRiddell/Notorious/releases/latest). The release workflow builds
Windows, macOS and Linux packages, each as an installer and an archive. The Windows setup was
installed and started by hand on Windows 11, and the Linux packages under WSL, not yet on a Linux desktop computer; no person has used the macOS disk images on a Mac yet, though an automated check has started the app on a hosted Mac. Every package is
unsigned.

On Windows:

1. Download `notorious-<version>-windows-x64-setup.exe` (or the `.zip`) and its `.sha256` file.
2. Check the hash in PowerShell. It must match the `.sha256` file:

   ```powershell
   (Get-FileHash .\notorious-<version>-windows-x64-setup.exe -Algorithm SHA256).Hash
   ```
3. Run the setup, which installs for you alone and needs no administrator right, or unzip the zip into an empty folder and start
   `notorious.exe`. SmartScreen warns on first launch, because the build is unsigned. Choose More info, then Run anyway,
   once the hash matches. More in [docs/features/install-windows.md](docs/features/install-windows.md).

On macOS, download `notorious-<version>-macos-arm64.dmg` (Apple silicon) or `notorious-<version>-macos-x64.dmg`
(Intel), or the matching `.zip`, check it with `shasum -a 256 -c <file>.sha256`, open it and drag `notorious.app` to Applications.
The app is unsigned and not notarized, so macOS asks once: right click the app and choose Open (on macOS 15
and later, press Done, then Open Anyway in System Settings, Privacy and Security), or run
`xattr -dr com.apple.quarantine /Applications/notorious.app` first. More in
[docs/features/install-macos.md](docs/features/install-macos.md).

On Linux, download `notorious-<version>-linux-x64.deb` (then `sudo apt install ./<file>`),
`notorious-<version>-linux-x64.AppImage` (then `chmod +x` it and run it) or `notorious-<version>-linux-x64.tar.gz`
(unpack it with `tar -xzf` into a folder you keep, then run `./notorious/notorious`, or `./notorious/install.sh`
once to add it to your application menu). Check each with `sha256sum --check <file>.sha256`. It needs WebKitGTK 4.1 and GTK 3. More in
[docs/features/install-linux.md](docs/features/install-linux.md).

## For developers

### Architecture

The window has no privileges. It reaches the core only through a few bound functions that validate
every input. The core opens each vault in a worker fenced to that folder and the vault's crash journal, and agents
reach the same core over MCP. Every action is a registered command, and every command is also an MCP tool, so a
feature cannot exist for people and not for agents.

```mermaid
flowchart LR
  subgraph Page["Window: no privileges"]
    UI["Canvas and chrome"]
  end
  subgraph Core["Deno core"]
    Bound["Bound functions<br/>typed and validated"]
    Commands["Command registry"]
    Collab["Collaboration server<br/>board actors, locks, presence"]
    MCP["MCP gateway<br/>127.0.0.1 only"]
  end
  subgraph Workers["One fenced worker per vault"]
    Vault["Vault worker<br/>its folder and crash journal"]
  end
  Files[("Files<br/>in your vault folder")]
  Agents["AI agents<br/>over MCP"]

  UI --> Bound --> Commands
  Agents --> MCP --> Commands
  Commands --> Collab --> Vault --> Files
```

[docs/contributing/architecture-tour.md](docs/contributing/architecture-tour.md) is a map of the
layers, the packages, the threads and the fences, and says where code goes. The performance budgets
are in [benchmarks/budgets.json](benchmarks/budgets.json).

### Build from source

You need [Git](https://git-scm.com) and [Deno](https://deno.com) 2.9.9, the version CI and the release builds use.

```sh
deno install            # once per clone, in the root
deno task page:dev      # run the app's page in a browser tab, reloading as you edit
deno task dev           # open the app in a window
deno task verify        # every gate: format, lint, typecheck, tests, boundaries, budgets, doc links, style
```

[docs/contributing/setup.md](docs/contributing/setup.md) has the prerequisites for each system and
[docs/contributing/commands.md](docs/contributing/commands.md) the everyday commands.

### Contributing

Read [AGENTS.md](AGENTS.md) first. It holds the rules every change follows, for people and coding
agents alike. [docs/contributing/setup.md](docs/contributing/setup.md) gets a clone running, and
[CONTRIBUTING.md](CONTRIBUTING.md) is the way in. Issues are welcome. Please follow the
[Code of Conduct](CODE_OF_CONDUCT.md). Contributions are accepted under the project's AGPL-3.0
license.

## Security

Please report a vulnerability privately through GitHub's "Report a vulnerability" form on this
repository, not in a public issue. See [SECURITY.md](SECURITY.md).

## Code signing

Every download is unsigned today, and the release notes say so. Signing the Windows download through
[SignPath Foundation](https://signpath.org) is planned; how a release would be built, signed and
verified, and who approves it, is in the [code signing policy](docs/code-signing-policy.md).

## License

The core is licensed under the GNU Affero General Public License v3.0 (see
[LICENSE](LICENSE)). Contributions are accepted under the same license.
