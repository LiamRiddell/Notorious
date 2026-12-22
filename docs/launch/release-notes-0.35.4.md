# Notorious 0.35.4, first fixes for the public alpha

## What is fixed

This release is fixes only, found by testing 0.35.3 hard since it came out. If you have 0.35.3, please update: one of the fixes keeps an edit that could be lost.

**Your work**

- **A saved edit could be lost.** If the disk filled up or the app was stopped in the middle of a save, and was then stopped again before its next save, edits made in between were gone. They are kept now.
- Setting the computer's clock back no longer freezes what you see on the board.
- A network folder that kept a file but reported a failure no longer stops later saves until a restart.

**The board**

- A sentence with a number or quotation marks in it is drawn as a sentence. It used to be drawn as a calculation.
- The shading on a note's changed lines goes away. It stayed for good once a calculation had its answer.
- Pasting onto a sticky you just placed puts the text in that sticky.
- The first paste on a new board goes onto the board. It used to rename the board.

**Agents**

- **Discard puts back more:** tags, layers, front to back order, flips, folds and frame options. What you changed in between stays.
- The request for access says what the agent will be able to read and change, how long your answer lasts and how to take it back.
- An agent can place 64 pictures in one call. The limit was 8, and its message named the wrong cause.
- An agent that asks for something it may not do is told the real reason.
- **The chat comes back** after a reload or a restart, and a New chat button starts a fresh one.
- The chat says when a reply was cut short by the model's length limit, and offers to continue. The model menu says how many models there are.

**Every system**

- Links open in your browser, and so does Download in the update message. Neither worked in 0.35.3.
- In a small window, the navigation keeps the keyboard until you close it, and Escape closes it. On Home, Tab reaches every board.

**macOS and Linux**

- The app needs macOS 12 or later, and now says so. The `.deb` states the systems it runs on: Ubuntu 22.04, Debian 12 or newer.
- On Linux, a missing library is named with the package to install, and you have two minutes to answer the keyring's question.

**If you are on 0.35.3,** the Download button in its update message does nothing. Use the files below or the [download page](https://liamriddell.github.io/Notorious/download.html).

Your vaults open as they are: nothing about the files changed.

## What this is

Notorious is a local first infinite canvas where you and an AI agent work on the same board, with the same commands. The alpha is an agentic whiteboard: the board, with an agent chat beside it.

- **The board.** Notes and text, sticky notes, basic shapes, lines and connectors, frames, pen drawings, images, groups, link cards, board links and sub boards, comments, and your agents' cursors as they work.
- **The agent chat.** Name a provider and a model (your own key, or a local server such as Ollama or LM Studio), ask in plain words and watch the agent change the board. Each change shows as a step that points at the blocks it touched. The chat's changes wait for your approval (Allow once, Allow for this chat, Don't allow) or run automatically on your word, and any turn undoes as one step.
- **MCP.** The agent uses the same commands you do, and every command is also an MCP tool, so Claude Code, Codex or any other MCP client can work on the same board through an agent key. A connected agent works live: its changes land marked with its name, and you accept or discard them.
- **Local vault.** Everything is kept in a folder on your disk that you own.
- **Export, never a paid feature.** Markdown, CSV, JSON Canvas, and a picture or PDF through the Export dialog.

## Install

Every system has an installer and an archive. Each download has a `.sha256` file beside it below; check the download against it before you run it. None is signed, so your system asks once before the first launch.

| System | Installer | Archive |
| --- | --- | --- |
| Windows | `notorious-0.35.4-windows-x64-setup.exe` | `notorious-0.35.4-windows-x64.zip` |
| macOS, Apple silicon | `notorious-0.35.4-macos-arm64.dmg` | `notorious-0.35.4-macos-arm64.zip` |
| macOS, Intel | `notorious-0.35.4-macos-x64.dmg` | `notorious-0.35.4-macos-x64.zip` |
| Linux | `notorious-0.35.4-linux-x64.deb` and `notorious-0.35.4-linux-x64.AppImage` | `notorious-0.35.4-linux-x64.tar.gz` |

Full steps are on the website: https://liamriddell.github.io/Notorious/docs/

### Windows

1. Download `notorious-0.35.4-windows-x64-setup.exe` and its `.sha256` file.
2. In PowerShell, run `Get-FileHash .\notorious-0.35.4-windows-x64-setup.exe -Algorithm SHA256`. The result must match the `.sha256` file.
3. Run the setup. It installs for you alone, with no administrator right, and adds Notorious to the Start menu and to Apps and features, where you can uninstall it. Windows SmartScreen warns because the build is unsigned: choose **More info**, then **Run anyway**.

The zip works too: unzip it into an empty folder and start `notorious.exe`.

### macOS

Download the `.dmg` for Apple silicon (`arm64`) or Intel (`x64`), check it with `shasum -a 256 -c <file>.sha256`, open it and drag `notorious.app` onto the Applications link. The zip works the same way. The app has no Apple developer signature, so Gatekeeper asks before the first launch: right click the app and choose Open (on macOS 15 and later, press Done, then Open Anyway in System Settings, Privacy and Security), or run `xattr -dr com.apple.quarantine /Applications/notorious.app` first.

### Linux

On Debian, Ubuntu and relatives, run `sudo apt install ./notorious-0.35.4-linux-x64.deb`. For the AppImage, run `chmod +x notorious-0.35.4-linux-x64.AppImage` once and start it. The archive unpacks into a folder you keep. Check each download with `sha256sum --check <file>.sha256`. All need WebKitGTK 4.1 and GTK 3; the `.deb` fetches them.

Then make a vault and a board. To use the chat, add a provider and a model in Settings, Agents.

## Known issues

- **The built in chat has not met a real model yet.** Claude Code has built real boards over MCP, but every test of the chat inside the app uses a scripted model or a stand-in server, so expect the first runs with a cloud or local model to find things. Tell us what you see.
- **Screen readers have not been tried yet.** The pieces are in place and tested, but nobody has listened to the chat or the board with a screen reader.
- **Performance on a quiet machine is still to be read.** The budgets are checked in tests, not yet in the packaged app on a quiet machine.
- **No person has used it on a Mac yet.** On Windows 11 the setup was installed and uninstalled and the build passed its everyday checks. The Linux `.deb` and AppImage were installed and started on Kali Linux under WSL, not yet on a Linux desktop machine. No person has used the macOS disk images on a Mac; an automated check has started the app on a hosted Mac. Mac reports are welcome.
- **One vault, two computers.** A vault in a folder two computers share can be opened and edited on both and loses nothing, but each app shows the other's edits only when the board is opened again.
- **Discard does not put back everything.** An agent's changes to bold and lists in text, comments, the board's background, its starting view and the order of layers stay. Undo them by hand.
- **The chat keeps one conversation for each board,** on the computer it happened on. There is no list of earlier chats yet.
- **Unsigned.** Windows SmartScreen and macOS Gatekeeper warn before the first launch. Where Windows 11's Smart App Control is on, it blocks unsigned apps it does not know with no way to allow one, so Notorious will not start there.
- **Some features are held back** until they are good enough. Anything you made with them is kept.

## Changes

See [CHANGELOG.md](https://github.com/LiamRiddell/Notorious/blob/main/CHANGELOG.md).
