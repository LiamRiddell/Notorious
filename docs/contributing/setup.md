# Set up a clone

This page gets a fresh clone to a running app, a passing test and a green `deno task verify`. The
everyday commands are on [commands.md](commands.md), and the rules every change follows are in
[AGENTS.md](../../AGENTS.md).

## What works on each system

Notorious is built Windows first. Windows 11 is the system the maintainers develop and measure on, so
it is the only one where every task below is exercised every day. Linux and macOS run most of them.

| Task | Windows 10 and 11 (x64) | Linux (x64) | macOS (Apple silicon and Intel) |
| --- | --- | --- | --- |
| `deno task test`, `lint`, `check`, `style` and every other gate | Yes. CI runs `verify` here. | Yes. CI runs `verify` on Ubuntu. | Should work. CI does not run the gates on macOS. |
| `deno task page:dev` (the app's page in a browser tab) | Yes | Yes | Yes |
| `deno task dev` (the app in a window, reloading as you edit) | Yes. Used daily. | Builds and runs in CI. Not used daily, so expect rough edges. | Builds in CI. Not used daily, so expect rough edges. |
| `deno task storybook` (browse the stories) | Yes | Yes | Yes |
| `deno task storybook:test` and the screenshot baselines | Yes. The only system the baselines are made and compared on, in Microsoft Edge. | The stories run if `NOTORIOUS_STORYBOOK_CHROMIUM` names a Chromium. Pictures will not match the Windows baselines. | The same as Linux. |
| `deno task ui:check` | Yes | Needs a Chromium as above | Needs a Chromium as above |
| `deno task benchmark:*` | Yes. Budgets are read here. | CI runs the vault, collaboration, MCP, core, sync and relationships benchmarks here. | Not run. |
| `deno task package:windows`, `package:linux`, `package:mac` | Windows builds Windows and cross-builds Linux and macOS. | Builds Linux. | Builds macOS and needs a Mac for a working icon and signature. |
| The packaged app | Tested by hand | Installed and started under WSL, not yet on a Linux desktop | Started by an automated check on a hosted Mac, not yet used by a person |

The release workflow builds all three on GitHub-hosted runners, so a change that breaks a platform shows
there. If you only have Linux or macOS, you can still do most work: write the code and tests, run the gates and
use `deno task page:dev`. Say in your pull request what you could not run.

## Prerequisites

### All systems

- **Git.** On Windows, set `git config --global core.longpaths true` before you clone. The repository
  has long file names, and a checkout without it can stop with "Filename too long".
- **Deno 2.9.9.** CI and the release builds pin this version, and the packaged app carries it, so
  it is the version every gate is tested with. A newer Deno may work, but it is not tested and a gate that
  fails only there is not a bug in your change. Install it from [deno.com](https://deno.com), then
  `deno upgrade --version 2.9.9`. The repository turns on the `worker-options`, `kv`, `raw-imports`
  and `tsgo` unstable features in `deno.json`, so no flag is needed.
- **No Node.js, no npm.** `deno install` fetches the npm packages into `node_modules` (`"nodeModulesDir":
  "manual"`), and Storybook has its own folder, `storybook/`, with its own lock file.
- About 3 GB of free disk for `node_modules`, Storybook and a build in `dist/`.

### Windows

- **The WebView2 runtime.** It ships with Windows 11. On Windows 10, install the Evergreen runtime from
  Microsoft if `deno task dev` opens no window.
- **Microsoft Edge**, for the Storybook tests, `ui:check` and the screenshot baselines. It ships with
  Windows.
- **PowerShell** to install Deno: `irm https://deno.land/install.ps1 | iex`.
- **Inno Setup 6**, only to build the Windows installer from 0.35.3 on (`winget install
  JRSoftware.InnoSetup`). Nothing else needs it.

### Linux

The app uses the system web view, WebKitGTK. Install what CI installs:

```sh
sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-0 libgtk-3-0
```

The `-dev` packages are not needed. Add these as you need them:

- `xvfb` and `dbus-x11` to run the app with no display, as CI does. Without a desktop session bus the
  window can wait about 25 seconds for the accessibility bus; start the app as `dbus-run-session -- <command>`.
- `libsecret-tools`, which provides `secret-tool`, the one program the app may run, to keep model keys in
  the Secret Service (GNOME Keyring or KWallet). Without a running keyring, keys go in an encrypted file
  that stays shut until you give a passphrase.

### macOS

- **Xcode command line tools**: `xcode-select --install`. They provide Git, and `iconutil`, which
  `deno desktop` uses to make the app icon.

## Clone and install

```sh
git clone https://github.com/<your-fork>/Notorious.git
cd Notorious
deno install            # once per clone, in the root
cd storybook
deno install            # once per clone, for the Storybook tasks
cd ..
```

Fork the repository on GitHub first and clone your fork, as [CONTRIBUTING.md](../../CONTRIBUTING.md)
describes. Run `deno install` again in each new worktree, and after a pull that changes `deno.lock`.

## First run

```sh
deno task page:dev      # the app's page in a browser tab, at http://127.0.0.1:47400/, updating as you edit
deno task dev           # the app in a window, reloading both the core and the page as you edit
deno task test packages/commands    # one package's tests
deno task verify        # every gate, as CI runs them
```

`page:dev` is the quickest loop for interface work: it has no window and no vault dialogs, and every
save updates the open tabs. `dev` is the real app: on first start it asks you to choose a folder for a
vault. Any empty folder will do. In `dev` on Windows the web view's profile lives in a `webview` folder
inside the app data folder, never in the repository.

`page:dev` also starts two things worth knowing about. It serves the agents' address on port 47321, the same
one the installed app uses, so quit the app first. And if Claude Code is installed and signed in, it turns on
the dev agent: what you write in the page's feedback panel goes to your own Claude Code, which uses your account
and can change files in your clone. It says so as it starts. `NOTORIOUS_DEV_AGENT=off` leaves it out.

`deno task verify` takes a while on a first run, since it bundles, builds Storybook when a UI file changed
and runs every test. Run it before you push, and fix everything it reports.

To try an agent against a board without opening a vault, run `deno task mcp:dev`. It starts a core with one
generated board in memory and prints how to connect an MCP client. Nothing is saved.

### In VS Code

Install the Deno extension (`denoland.vscode-deno`) when VS Code asks, and open the repository folder. The
workspace turns Deno on, formats on save and uses the repository's `deno.json`.

- **Run the app:** Run and Debug (Ctrl+Shift+D), pick "Notorious: run the app" and press F5. The window
  opens with the debugger attached to the core, so breakpoints in `apps/desktop` and `packages/*/src` stop it.
- **Debug the tests:** the "Notorious: debug the tests" entry runs `deno test` under the debugger.
- **Build and check:** Terminal, Run Task, then "Notorious: build for Windows" or "Notorious: verify".

### Inspecting the page

The shipped web view has no DevTools. For interface work, `deno task page:dev` opens the page in an ordinary
browser tab with its DevTools. To inspect the page inside the real window, run
`deno desktop --backend cef --inspect --allow-read --allow-write --allow-env apps/desktop/window.ts`, which opens the
app in Chromium.

## Troubleshooting

- **"Filename too long" on checkout or install (Windows).** Run `git config --global core.longpaths true`,
  then clone again to a short path such as `C:\src\notorious`. A path of 200 characters before the
  repository's own folders is already too long for some tools.
- **A test or task says a package is not found, or a worker fails to start.** The workspace reads
  `node_modules` as installed, so a clone or worktree with no `deno install` has none. Run `deno install` in
  the root.
- **Stale `node_modules` after switching branches.** Run `deno install` again. If it still fails, delete
  `node_modules` (and `storybook/node_modules`) and run it once more.
- **`deno.lock` conflicts after a merge.** Take either side, then run `deno install` and commit the lock
  file it writes. Do not edit the lock file by hand. The Storybook tasks use `deno install --frozen`, which
  fails when `storybook/deno.lock` does not match `storybook/package.json`; run `deno install` in
  `storybook/` and commit the result.
- **`deno task licenses` fails offline.** It looks up each new package in the npm registry and keeps the
  answers in `.cache/licenses.json`, so only a package the lock added needs the network.
- **`deno task dev` opens no window on Windows.** Check that the WebView2 runtime is installed. A message
  that begins "The app was not started" names the reason, for example a `webview` folder that cannot be written.
- **The Storybook tasks cannot find a browser.** Install Microsoft Edge, or set `NOTORIOUS_STORYBOOK_CHROMIUM`
  to the path of a Chromium. Nothing is ever downloaded for you.
- **Port 47321 or 47400 is in use.** Another copy of Notorious is running. The app's agent endpoint is on
  47321 and `page:dev` is on 47400, and only one copy can hold each. A second app copes with a held 47321 by
  opening its agent endpoint on the next free port (ADR-0684) and showing that address in Settings, Agents;
  `page:dev` has no fallback.
