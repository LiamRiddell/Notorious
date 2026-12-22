# Security

Notorious opens a local web view, runs a local endpoint for agents and keeps people's files, so we take
reports seriously. Thank you for taking the time to send one.

## Supported versions

Only the latest release is supported. A fix ships in a new release, not as a patch to an older one, so
update to the latest release from the
[releases page](https://github.com/LiamRiddell/Notorious/releases/latest) before you report, and say which
version you tested. While the project is in public alpha, expect rough edges and quick releases.

## Reporting a vulnerability

Please report a vulnerability privately, and not in a public issue, a pull request or a discussion. Use
GitHub's "Report a vulnerability" form on the repository's Security tab, or open a private security advisory
on the repository. Include:

- what you found and what an attacker gains from it;
- the steps to reproduce it, with the version and the operating system;
- a proof of concept, if you have one, with nothing in it that is private to anyone.

Do not put a person's vault text, a key or a token in a report. A vault's text is never needed to show a
problem.

## What to expect

- We aim to answer within three working days, to say whether we can reproduce it, and to give you a way to
  follow it.
- We keep you informed as we work and tell you when a fix ships.
- We ask that you do not disclose the problem publicly until a fix is released. We aim to ship a fix within
  90 days of your report, sooner for a serious problem, and we will tell you if we need longer and why.
- When the fix is released we publish a security advisory that describes the problem, names the affected
  versions and credits you, if you want credit.
- We will not take action against anyone who reports in good faith, stays within this policy and does not
  read, change or keep other people's data.

## In scope

- The app and its packages in this repository: the core, the workers, the page, the MCP gateway and Code
  Mode's sandbox.
- A way out of a fence: the window reaching beyond its bound functions, a vault worker reaching beyond its
  folder, an agent acting outside its permissions or reading another agent's key, a script escaping Code
  Mode's sandbox.
- A way to read or write a file outside the app data folder and the vault folders a person chose, such as a
  path that leaves a vault.
- A key, a token or a vault's secret that is stored, logged or sent where it should not be.
- A corrupt or hostile vault, board, import or message that crashes the app, loses work or runs code.
- The release workflow and the downloads: a build that does not match its checksum or its source.

## Out of scope

- Problems that need an attacker who already has the person's account, or full control of their computer.
- A model provider's own behavior, or what a model does with text a person chose to send it.
- Findings from a tool run against the project's website that do not show a real risk, such as a missing
  header on a static page with no sign in.
- Denial of service by a person who can already run code on the same computer.
- The Windows download being unsigned, which is known: it is listed in the release notes and in
  [PROJECT_STATUS.md](PROJECT_STATUS.md).
- Reports about a version that is not the latest.

## How the app is fenced

The window has no privileges. Each vault is opened by its own worker, and Deno's permissions hold that worker
to that one folder. The core that starts those workers is trusted code: it is written to touch only the app
data folder and the vault folders the person chose, but no permission holds it to them. Agents reach the core
only through a local endpoint that checks a key and its permissions. The layers and what each fence catches
are described in
[the architecture tour](docs/contributing/architecture-tour.md#security-fences).
