# Releasing

This page is for maintainers. A contributor never needs it: you add a changeset and the maintainers do the
rest. Releases are cut from the default branch and built by one workflow, `.github/workflows/release.yml`,
when a version tag is pushed.

## Before you cut

1. Every change since the last release has its changeset in `.changeset/` (see
   [.changeset/README.md](../../.changeset/README.md)).
2. `deno task verify` is green on the branch you release from, on Windows and Linux. Then `deno task scenarios`
   passes on Windows: verify runs the scenarios with no window, and this runs the window ones too
   ([write-a-scenario.md](write-a-scenario.md)).
3. The benchmarks that CI runs pass, and the canvas probe (`deno task storybook:perf --enforce`) holds its
   budgets on a quiet Windows machine. CI's own runners report a timing reading over its limit and do not
   fail on it, so the timing gate is this run, on the reference machine.
4. The user pages under `docs/features/` and the status page (`PROJECT_STATUS.md`) say what is true of
   this release, including what is held back and what has not been tried.

## Bump the version and the changelog

```sh
deno task release 0.35.3 [--date 2026-12-21]
```

`tools/release.ts` folds every changeset into a new `CHANGELOG.md` section grouped as Added, Changed, Fixed,
Removed and Security, sets the `version` of every workspace member's `deno.json` (the desktop app's is the
one the workflow checks), deletes the folded changesets and prints the release notes. To print one release's
section again: `deno run --allow-read tools/release.ts --notes 0.35.3`.

If a hand written page `docs/launch/release-notes-<version>.md` exists, the workflow publishes that as the
release notes instead of the changelog section. A release is never marked a prerelease, whatever its version: GitHub's latest
release leaves those out, and the app's update check and the download links read it (ADR-0669). The app's "What's new" sheet
shows the newest section of the `CHANGELOG.md` the build ships, which in the public tree is
`tools/publicExport/templates/changelog.md.template`, so a release adds its section there by hand too; a test fails when the
newest section there is not the app's version.

A fix that has to reach people within the hour follows
the hotfix page, with the commands and the time each takes.

Commit the result, open the pull request, and merge it to the branch the tag will be pushed from.

## Tag

The tag is `v` followed by the app's version, and the workflow refuses a tag that is not:

```sh
git tag -a v0.35.3 -m "Notorious 0.35.3"
git push origin v0.35.3
```

## What the workflow builds and checks

```mermaid
flowchart TB
  Tag["push tag vX.Y.Z"] --> Notes["notes: the tag is vX.Y.Z and equals the app's version,<br/>write the release notes"]
  Notes --> Build
  subgraph Build["build, one runner each, fail-fast off"]
    Win["windows-latest<br/>package:windows"]
    Lin["ubuntu-latest<br/>package:linux"]
    Arm["macos-latest<br/>package:mac --arch arm64"]
    Intel["macos-latest<br/>package:mac --arch x64"]
  end
  Build --> Release["release: the only job with contents: write<br/>check each .sha256, create or update the release"]
```

- **notes** checks the tag against `apps/desktop/deno.json`, so a wrong tag fails before any build, and writes
  the notes. It fails on empty notes.
- **build** runs each package task with `--version`, which must equal the app's version (a mismatch and
  `0.0.0` are refused before a build starts), and uploads each archive and its `.sha256`. The runs are
  independent: one platform failing does not stop the others, and a failed run can be run again.
- **release** runs no code from the repository. It downloads the artifacts, runs `sha256sum --check` on each
  download, then creates the release with every file attached, or updates the existing release and replaces
  the files. A draft left by an earlier failed run is removed first. A release is never public with a download
  missing.

The workflow's permissions are `contents: read` everywhere but the release job.

## What it makes, and on which host

| Download | Task | Built on | Notes |
| --- | --- | --- | --- |
| `notorious-<version>-windows-x64.zip` | `package:windows` | Windows | The only download whose build can be smoke tested here. It can be cross-built to Linux and macOS from Windows, which proves layout and checksums but not that the app starts. |
| `notorious-<version>-linux-x64.tar.gz` | `package:linux` | Linux, or cross-built from Windows | Runs on WebKitGTK 4.1 and GTK 3. |
| `notorious-<version>-macos-arm64.zip`, `...-macos-x64.zip` | `package:mac --arch arm64` or `x64` | **macOS** | Only a Mac makes the app icon (`iconutil`) and the ad hoc signature Apple silicon needs to start the app. A zip cross-built elsewhere is not an app that starts. |

Each has a `.sha256` file in the form both `sha256sum --check` and PowerShell's `Get-FileHash` read.

From 0.35.3 the same jobs also make an installer for each platform, from the build the package task left in
`dist/`: `deno task installer:windows` (a setup `.exe`, made with **Inno Setup 6** on Windows, per person with no
administrator right), `deno task installer:mac --arch arm64|x64` (a `.dmg`, made with `hdiutil`, so only on a
Mac) and `deno task installer:linux --appimagetool <path>` (a `.deb` with `dpkg-deb` and an AppImage with a
pinned `appimagetool`, so only on Linux). Each takes `--version X.Y.Z` and refuses a build whose version is
not that. On a push to the main branch and on a manual run, the same build jobs run and upload workflow
artifacts without publishing, so a broken build shows before a tag.

CI also builds the Linux and macOS downloads on every pull request (the `packages` job in
`.github/workflows/ci.yml`) and the app on all three systems (`.github/workflows/desktop.yml`), so a build
that breaks shows there first.

## Smoke test before you tag

On a Windows desktop session, with nothing else running:

```sh
deno task package:windows --version 0.35.3
deno task smoke:windows
```

`smoke:windows` builds the app and starts it with every folder it writes to inside a scratch folder, never your own
data. Over the web view's debugging port it makes a vault, a project and a board, places a note, a sticky and
a shape, types, moves, resizes and pans, quits through the menu, starts the app again and checks that
everything came back as left. Then it exports pictures through the real save dialog and switches between two
boards of 1,000 blocks, and with `--enforce` fails when a budget is missed. The first paint checks
(`smoke:first-paint-board`, `smoke:first-paint-home`, `smoke:skeleton-swap`, `smoke:new-board`,
`smoke:chat-stream`, `smoke:board-strip`) and `smoke:code-mode` each run one part alone.

Then, by hand, on each platform you can reach: unzip the download as a person would, check the `.sha256`,
start the app, make a vault, edit a board, quit and start again. Say in the release notes which platforms you
ran it on and which you did not.

## Signing

Nothing is signed. The release workflow reads no signing secret.

- **Windows.** The download is unsigned, and SmartScreen warns on first launch. The signing code is built
  (`tools/signingProvider.ts`, `tools/signPath.ts`, `tools/signWindows.ts`) and turns on when it is configured.
  The release notes say whether a download is signed.
- **macOS.** The app carries an ad hoc signature, which names no one, and is not notarized. Gatekeeper asks
  the person to confirm the first start.
- **Linux.** Unsigned. The checksum is the integrity check.

The published policy is [docs/code-signing-policy.md](../code-signing-policy.md). Turning Windows signing on
means passing the signing variables to the `package:windows` step, and changing the workflow's tests that
say it reads none.

## After the tag

1. Open the release page and read it as a user would: the notes, every file, every checksum.
2. Download one file and check its `.sha256`.
3. Update `PROJECT_STATUS.md` if the release changes what works or what is held back.
4. If the site shows the release, run `deno task site:build` and commit the pages, so they name it.
