# Decisions

Notorious is built to a set of decisions: Deno and `deno desktop` for the shell, a CRDT on write-once
files for the vault, one command registry behind the interface and the agents, a plugin for each feature.
The maintainers record those decisions as they make them. This page says when a change of yours is one, and
how to bring it up.

## What the code comments cite

You will see references such as `ADR-0364` and `#1544` in code comments, test names and commit messages.
`ADR-0364` is a numbered architecture decision record and `#1544` is an issue, both from the maintainers'
own working repository. The records are not part of this repository and the issue numbers do not match
this repository's issues. Read them as a name for the decision, not a link. Every comment that cites one
is written to stand on its own, and where it is not clear, the comment is the bug: say so in an issue or
fix the wording in your pull request.

## When a change is a decision

Most changes are not. A bug fix, a new command that follows the registry's rules, a new story, a plugin that
uses the plugin interfaces as they are: these follow decisions that were made already, and the pull request
describes the change.

A change is a decision when it does any of these:

- **Adds a dependency**, or replaces one. A library is imported by exactly one adapter package behind an
  interface we own, so a new capability arrives as an interface and an adapter. Run
  `deno task licenses:notices`, and every license must be compatible with AGPL-3.0.
- **Adds or widens a Deno permission,** a network host, a folder the app may read or write, or a program it
  may run. This is never done lightly. A permission added without a recorded reason is refused.
- **Changes the vault format, a protocol message or the Core API.** Each is versioned and ships a migration
  ([add-a-plugin.md](add-a-plugin.md), "When the format changes").
- **Changes a performance budget** in `benchmarks/budgets.json`, or lands a change that misses one.
- **Adds a package,** changes which package may import which, or adds an exception to
  `tools/boundaries.ts`.
- **Changes what a command means** or removes one, since agents depend on tool names and shapes.
- **Changes a rule in [AGENTS.md](../../AGENTS.md) or [docs/style-guide.md](../style-guide.md).**
- **Reverses an earlier decision.** Name the decision, which the code comment near it usually cites, and say
  what changed since.

## How to bring one up

1. **For anything large or unclear, open an issue first** and describe the problem and your idea before you
   write the code. Maintainers answer faster to a short plan than to a large finished change.
2. **Describe the decision in your pull request.** Put it under a heading "Decision" in the description, in
   plain declarative prose:
   - the context: what is the problem and what forces apply (speed, security, the vault format, export,
     agents, collaboration);
   - the choice you made, in one or two sentences;
   - the alternatives you looked at, each with the reason it lost;
   - what it costs and what it changes: files, formats, budgets, other packages, user documentation.
3. **Measure when it is about speed.** Say how, name the benchmark, and give the numbers before and after.
4. **Update the documents your change makes untrue,** in the same pull request: the user pages under
   `docs/features/`, the reference pages that are generated, a package's `README.md`, and the code
   comment that explains the old choice.

The maintainers record an accepted decision in their own log and may ask you to reword the description.
A decision they decline is explained in the pull request, so the reasons are not lost.

## Reversing a decision

A reversed decision is never edited out of history. The pull request that reverses one says so under its
"Decision" heading, names what it replaces and why, and the maintainers record the new decision as
superseding the old. Do not rewrite a comment to hide that a choice was once different; change it to say what
is true now.

## Settling forks

Where a technical fork has a clear answer from the project's priorities (performance, then security, then the
vault format, then export, then agents, then collaboration, in that order when they conflict), choose it and
write down why in the pull request. A question about the goals of the project, its business or taste goes to
the maintainers in an issue; do not guess.
