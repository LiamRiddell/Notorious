# Code signing policy

Free code signing provided by [SignPath.io](https://signpath.io), certificate by
[SignPath Foundation](https://signpath.org).

> This policy takes effect when SignPath Foundation accepts the project. Until then, and for any
> release that does not say otherwise, the Windows download of Notorious is **not signed**, and
> Windows SmartScreen warns on first launch. Each release's notes say whether its download is
> signed. The page is kept true by the pull request that changes how signing works
> (architecture/code-signing.md).

## What is signed

Only the Windows download, `notorious-<version>-windows-x64.zip` on the project's
[GitHub releases](https://github.com/LiamRiddell/Notorious/releases). Two files in it are signed with
Authenticode and a trusted timestamp: `notorious.exe`, the launcher, and `notorious.dll`, which holds
the runtime and the bundled app. Nothing else is signed: not the icon, not the license files, not the
zip itself. The zip's SHA-256 is published beside it as `notorious-<version>-windows-x64.zip.sha256`.

## Who signs

When signing is on, the certificate's publisher is SignPath Foundation, which holds the key in a
hardware security module; the project never has the key. A signature means two things: SignPath
checked that the files were built from this project's open source repository, and a named person on
the team approved that signing request.

## How a release is signed

1. A release is cut from `main` by the release workflow, which builds the Windows app from the
   repository's source with `deno task package:windows`.
2. The build is sent to SignPath. Origin verification confirms the repository, branch, commit and build
   job the files came from.
3. An approver approves the request in SignPath. Every request is approved by a person; none is
   automatic.
4. The signed files are verified with `signtool verify /pa` (the signature, that it chains to a
   trusted root, and that the file is unchanged) before the zip is made. A build that does not verify
   is not published.

The build, the signing code (`tools/signingProvider.ts`, `tools/signPath.ts`) and this policy are all
in the repository, so the way a release is built and signed can be read and checked.

## Team roles

| Role | What it does | Who |
| --- | --- | --- |
| Author | Writes and merges the source code that is signed | GitHub: LiamRiddell |
| Reviewer | Reviews changes from people who are not authors | GitHub: LiamRiddell |
| Approver | Approves each signing request | GitHub: LiamRiddell |

Team members use multi-factor authentication for SignPath and for GitHub. The roles are listed to
match the members of the project in SignPath; the page is changed when they change.

## How to verify a download

In Windows, open the properties of `notorious.exe`, then Digital Signatures, and check the signer is
SignPath Foundation. Or in PowerShell:

```powershell
Get-AuthenticodeSignature .\notorious.exe | Format-List Status, SignerCertificate, TimeStamperCertificate
```

`Status` should read `Valid`. To check the zip itself, compare its SHA-256 with the `.sha256` file:

```powershell
(Get-FileHash .\notorious-<version>-windows-x64.zip -Algorithm SHA256).Hash
```

If a signed file does not verify, or the publisher is anyone else, do not run it, and report it as an
issue on the repository with the file's SHA-256 and where it was downloaded from.

## Privacy

Notorious keeps a person's work in files in the folders they choose, and has no account, no hosted
service and no telemetry of its own. Some things do leave the computer. If the person adds a hosted AI
model, their question and what the agent reads to answer it, such as the text of a board, go to that
provider. An agent they connect can send what it reads to the model it uses. A preview of a link, off until
they turn it on, and a video they play load from their sites. By itself the app asks GitHub's public
releases list once a day for the latest version number and sends nothing about the person or their work;
that is on by default and Settings, Privacy turns it off
(architecture/desktop-shell.md). On Windows the web view that draws the
window also contacts Microsoft by itself. The website's page
[Privacy and your files](https://liamriddell.github.io/Notorious/docs/privacy-and-files.html) has the whole
list. Nothing is sent to SignPath by the app. The build sends SignPath the two files being signed and nothing else.

## Reporting a problem with this policy

Open an issue at <https://github.com/LiamRiddell/Notorious/issues>. SignPath Foundation's own
policies are at <https://signpath.org/terms>.
