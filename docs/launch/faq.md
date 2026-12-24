# FAQ

## Does the AI change my board without asking?

The built in chat asks first. The changes it wants to make wait at an approval card, and you can allow them for this turn, allow them for the chat, or refuse them. A yes for the chat goes with it to the next board you open. It does not ask before it reads a board. Edit automatically is opt-in: turn it on and it changes the board you have open without waiting, for the rest of the chat. Either way, a whole turn undoes as one step.

An agent you connect yourself, such as Claude Code, works live. You choose which boards it can reach and whether it can change them. What it does appears on the board straight away, marked with its name, and you accept or discard it in Activity.

## Can I leave with my files?

Yes. Boards are files in the vault folder you chose, and if you stop using Notorious they are still there. They are kept in Notorious's own format, which the [architecture tour](https://github.com/LiamRiddell/Notorious/blob/main/docs/contributing/architecture-tour.md) describes, so to use your work in another program you export it: every block type exports to Markdown, CSV, JSON Canvas, PDF or an image, and export is never a paid feature.

## Why does Windows warn me about the download?

The build is unsigned. I chose to ship this alpha unsigned, so Windows SmartScreen shows "Windows protected your PC" and names an unknown publisher. If you want to continue, choose More info, then Run anyway. If you would rather not, wait for a signed build. The release notes say whether a given build is signed.

## What is stored where?

Boards are files in the vault folder you choose, in Notorious's own format. Settings and the app's own state live in the app data folder. API keys for model providers are kept by the operating system, never in a vault and never synced. See "Where are my model keys kept?" below.

## Where are my model keys kept?

In your operating system's own secure store: Windows Credential Manager on Windows, the Keychain on macOS, and the Secret Service (GNOME Keyring or KWallet) on Linux. They are never in a vault and never synced, and a key is read only when Notorious sends a request to the model's provider. On Linux with no running keyring, the keys go in an encrypted file that stays shut until you give a passphrase. On Windows and macOS, if that store cannot keep a key, the key is not kept, and Settings says so.

## Does anything leave my machine?

Yes, some things do. If you add a hosted model, your question, the chat so far and whatever the agent reads to answer go straight to the endpoint you named. That can be the name, project and text of a board, and the names of the people who worked on it. Yours is the name of your account on the computer. Unless you turn that off, the agent asks before it changes a board, not before it reads one. While the board you have open is named above the message box, it can read that board, and it has to ask you before it reaches another. If you remove that name, or no board is open, it may read any board in the vault. With a model running on your computer, none of that leaves it. An agent you connect yourself can send what it reads to the model it uses. If you give it the whole vault, it can also read your chats with the built-in agent, wherever that agent changed a board.

Once a day the app asks GitHub which version was published last, and you can turn that off in Settings. Link previews are off until you turn them on. A YouTube, Vimeo or Loom video you play on a board loads from that site. On Windows the window is drawn by WebView2, Microsoft's web view, which contacts Microsoft by itself for its settings and its own updates. It also sends diagnostic data about itself, and the Diagnostic data setting in Windows turns off only the optional part.

Notorious has no telemetry of its own, and nothing from its crash log is sent anywhere. If the app or its web view crashes, your system's own crash reporting can send a report to the company that makes the system. The page Privacy and your files on the website has the whole list.

The app reads and writes its app data folder, the vault folders you chose and any folder you pick for an export, and it reads the files you add or import. Each vault runs in its own worker, which the runtime holds to that vault's folder and its crash journal. The core, the part that opens your vaults, could reach any file your account can, and its own checks keep it to those folders. The web view that draws the window and the Deno runtime keep files of their own elsewhere. On Windows some of what you type in the app is in them, in plain text. Earlier versions could also leave a model key you were testing, a passphrase or a storage password there. Notorious no longer does, but what an earlier version left is still there after you update. The same page says where, and how to clear it. The security policy on GitHub says which part is held by what, and what macOS and Linux still lack.

## Which models can I use?

Your own. Add a hosted provider with your own API key, or a local server: Ollama or LM Studio. Notorious does not resell AI. An outside MCP client can also work on a board through an agent key, and Claude Code has built real boards that way. The chat inside the app has only been tested with a scripted model so far, so which models drive it well is not known.

## Can I use one vault on two computers?

Yes, with a limit for now. Put the vault in a folder both computers can reach. You can edit it on either, and nothing is lost if both are
open, but each app shows the other's edits only when you open the board again.

## What is the license?

Notorious is licensed under the GNU Affero General Public License v3.0. Outside contributions are accepted under the same license.

## Is export a paid feature?

No. Every block type exports to Markdown, CSV, JSON Canvas, image or PDF, and that stays free.

## Is there a Mac or Linux version?

Yes, with a caveat. On Windows 11 the setup was installed and uninstalled by hand, and the build passed its everyday checks. The Linux .deb and AppImage were installed and started on Kali Linux under WSL, not yet on a Linux desktop computer. No person has used the macOS downloads on a Mac yet. An automated check has started the app on a hosted Mac, so reports from a Mac are welcome. All three are unsigned, so expect a first-launch warning on each. Tell us what you find.

## What is missing?

Some kinds are held back until they meet the quality bar. Work you already made with them is kept. Two computers can share a vault folder, with the limit above.

## How do I report a security issue?

Use the private "Report a vulnerability" form on the GitHub repository, not a public issue. The aim is to answer within three working days. The [security policy](../../SECURITY.md) says what to send.

## Is this the same as other tools called Notorious?

No. A few other projects share the name, some of them also for notes. We do not own them and are not connected to them. Get ours only from [this repository](https://github.com/LiamRiddell/Notorious/releases/latest) or [our website](https://liamriddell.github.io/Notorious/download.html). In winget ours is called Notorious Canvas, `LiamRiddell.NotoriousCanvas`, once Microsoft has accepted it.

## Where can I ask something or share a board?

In [Discussions](https://github.com/LiamRiddell/Notorious/discussions). If something is broken, open an [issue](https://github.com/LiamRiddell/Notorious/issues).
