# FAQ

## Does the AI change my board without asking?

The built in chat asks first. Every change it wants to make waits at an approval card, and you can allow it once, allow it for the chat, or refuse it. Edit automatically is opt-in: turn it on and it changes the board without waiting. Either way, a whole turn undoes as one step.

An agent you connect yourself, such as Claude Code, works live. You choose which boards it can reach and whether it can change them. What it does appears on the board straight away, marked with its name, and you accept or discard it in Activity.

## Can I leave with my files?

Yes. Boards are files in the vault folder you chose, so they stay on your disk. They are kept in Notorious's own format, which the [architecture tour](https://github.com/LiamRiddell/Notorious/blob/main/docs/contributing/architecture-tour.md) describes, so to use your work in another program you export it: every block type exports to Markdown, CSV, JSON Canvas, PDF or an image, and export is never a paid feature.

## Why does Windows warn me about the download?

The build is unsigned. I chose to ship this alpha unsigned, so Windows SmartScreen shows "Windows protected your PC" and names an unknown publisher. If you want to continue, choose More info, then Run anyway. If you would rather not, wait for a signed build. The release notes say whether a given build is signed.

## What is stored where?

Boards are files in the vault folder you choose, in Notorious's own format. Settings and the app's own state live in the app data folder. API keys for model providers are kept by the operating system, never in a vault and never synced. See "Where are my model keys kept?" below.

## Where are my model keys kept?

In your operating system's own secure store: Windows Credential Manager on Windows, the Keychain on macOS, and the Secret Service (GNOME Keyring or KWallet) on Linux. They are never in a vault and never synced, and a key is read only when a request to your model is sent. Two cases differ. On Linux with no running keyring, the keys go in an encrypted file that stays shut until you give a passphrase. On Windows, if Credential Manager cannot be reached, keys fall back to an interim file in the app data folder that is not encrypted, and Settings, Agents says so.

## Does anything leave my machine?

The app reads and writes only its app data folder and the vault folders you chose, and each vault runs in its own fenced worker. If you add a model provider, the app sends your chat requests straight to the endpoint you named, using your key. It allows only the endpoints you added. A crash log is written locally and nothing from it is sent anywhere. One request goes out on its own: Check for updates asks api.github.com which version of Notorious was published last, with no cookies and no account. GitHub sees your network address, as with any request, and no other identifying data, and you can turn it off in Settings. Exchange rates and link previews also fetch from the network, and both are off until you turn them on. There is no telemetry.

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
