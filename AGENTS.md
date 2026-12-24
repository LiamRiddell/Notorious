# Notorious: rules for every change

Notorious is a local-first infinite canvas where people and AI agents work on the same board
through MCP. The pages in [docs/](docs/README.md) describe how it is built; this file is the
source of truth for how a change is made. Read [docs/README.md](docs/README.md) before starting.

## Priorities, in order when they conflict
1. Performance. Every change meets the budgets in `benchmarks/budgets.json` (pan and zoom at
   the display's full refresh rate and never below 60 fps at 10,000 blocks, keystroke
   under 16 ms, change to every client under 50 ms with 15 writers, search results under
   30 ms at 100,000 blocks). A change that misses a budget does not merge.
2. Security. The core reads and writes only the app data folder, the vault folders the
   user chose and the folders they export to, each vault through its own worker fenced to
   that vault and its crash journal. The webview has no privileges. Every input from the
   UI, an agent or a file is validated. No new Deno permission without a maintainer's
   recorded decision.
3. The vault format. Synced files are written once and never changed; each change folder
   has one writer. Any format change is versioned and ships a migration.
4. Export, never lock-in. Every block type ships with its export (Markdown, CSV,
   JSON Canvas, image) in the same change, and export is never a paid feature.
5. Agents are first-class. Every user action is a registered command, which also makes it
   an MCP tool. Nothing is UI-only.
6. Collaboration first. Every edit goes through the collaboration server, even locally.
   `@notorious/collaboration-server` never imports the UI, the shell or the canvas.

## Structure
- Packages live under the `@notorious/` scope; dependencies point downwards only, as listed
  in [the architecture tour](docs/contributing/architecture-tour.md), and the
  boundary lint enforces it.
- Names are namespaced: commands as `board.block.move` (its MCP tool `board_block_move`),
  events as `board.block.moved`.
- Every core capability (storage, CRDT, sync providers, shell, renderer, search, AI
  providers, Solve Engine, app state, UI base library, validation) sits behind a small
  interface we own. Only its adapter package imports the library; everything else imports the
  interface, and the boundary lint enforces it. A new capability arrives the same way.

## Keeping the docs current
The pages in `docs/` are kept true while we build, never left describing a design we moved away from.
- Any change that alters a decision, a budget, a package, a file format, a protocol or a
  behavior described in `docs/` updates that page in the same pull request.
- A new decision is described in the pull request, and a reversed one says what it replaces
  ([decisions.md](docs/contributing/decisions.md)), never an edit that hides the history.
- A change a release note should mention adds a changeset in `.changeset/`.

## Never just stop working
A failure is caught and handled, never left to stop the app.
- Every part that can fail has an owner that catches it: a supervisor restarts a worker or the
  core, an error boundary redraws a region, the page reloads itself with its state, and Windows
  restarts the process. No error is left unhandled, and no screen goes blank or freezes.
- The person is told what happened in calm, plain words, and first that their work is safe, which
  the vault guarantees (every change kept before it counts). The words say only what is true: a
  screen never claims a reload or a retry that is not happening.
- Recovery that needs nothing from the person shows a short banner and carries on; the crash
  screen appears only when the person has to act, with one way forward (Reload) and the details
  one press away. Every recovery writes the local crash log, and nothing from it is
  sent anywhere.
- A change that adds a part that can fail adds its handling and a fault-injection test that
  breaks it, in the same change.

## Good errors
Every error is a typed error, and every error is logged and captured
([style guide](docs/style-guide.md)).
- Throw a standard class from `@notorious/validation/errors` (`ArgumentError`, `NotFoundError`
  and the rest), or a domain class over the closest one, with a code registered once in its
  class's table. The code gives the part that failed, its severity and the watchdog's recovery;
  the message is plain English for the log, and the words a person sees come from the catalog
  by the code. The page imports only that slim entry; reading an error back, the log and capture
  are `@notorious/validation/errorReports`, for the core, the workers and the host.
- Context holds safe facts only (ids, counts, sizes, durations), never text from a vault, and the
  log shortens the home folder to `~`.
- Nothing is swallowed: a `catch` names the failure it expects and throws the rest on
  (`ignoreExpected`, `fallbackWhenExpected`, `isNotoriousError`), or hands what it caught to the
  log (`logFailure`, `loggedFallback`) or, on the page, to its watchdog (`reportError`). Every
  thread's top level captures what is left unhandled and hands it to its watchdog.
- An error that crosses a thread goes as its wire form (`toWire`) and is read back with
  `fromWire`.
- `deno task style` refuses, in all shipped code with no allowance and no exceptions, a plain or
  built-in error made by hand, a class over `Error` or over `NotoriousError` itself, a catch that
  binds nothing, is empty or is bound with an underscore, and a promise handler that takes no
  error.

## Every change ships with
- Unit tests for each function it adds or changes (ordinary, boundary and hostile inputs).
- Adversarial tests, always, in the same change: security (prototype names, oversized
  input, paths escaping a vault, look-alike characters, script-shaped text, agents out of
  scope) and the paths real people take (typos, undo mid-drag, quitting mid-save, a full
  disk, a vault moved while open, an agent disconnecting with a lock held). The result is
  right or an honest refusal; never a crash, a lost edit or replicas that disagree.
- Stories in Storybook for any UI component it adds or changes, in both themes.
- Updated docs in the same change: user docs, the pages in `docs/`, the format or
  protocol spec, and the pull request's description of any decision.
- A changeset describing the change for release notes.

## Designing what a person sees
Every change a person can see holds to the same bar: consistent, keyboard friendly, accessible,
right in both themes, and fast.
- Every value is a kit token; a missing token goes into the kit, never into the app.
- Every interactive part has every state, pressed and focus included, and every surface that
  appears has an enter and an exit.
- Anything on the board that is about a block holds its size on screen at every zoom.
- Run `deno task ui:check` on the surface and its stories before opening any UI pull request, and
  answer what it reports in the pull request description ([ui-components.md](docs/contributing/ui-components.md)).
- Right-to-left and mirrored layouts are not supported yet.

## Style
- Follow [docs/style-guide.md](docs/style-guide.md); `deno task style` checks it and
  `deno task verify` runs that check as a gate.
- TypeScript in strict mode, type checked by `deno check` on the native TypeScript 7 checker (`tsgo`, switched on in
  `deno.json`; the Deno we pin carries TypeScript 6.0.3 for everything else). No escape hatches: no `any`, no comment that turns a rule off,
  no type or non-null assertions. Values from outside are read through a
  `@notorious/validation` schema and take its inferred type.
- American English everywhere: code, comments, documents and the interface. Plain,
  declarative prose with no filler, no emoji and no dashes as punctuation.
- Nothing a person or an agent sees names another product: command and parameter descriptions,
  messages, generated references and release notes describe what Notorious does in its own words.
- Full names, never abbreviations, for files, folders and everything the code declares.
- Multi-line TSDoc on every export, inline comments on complicated logic, and no walls of
  code: functions under 60 lines, blocks nested at most 4 deep.
- Every system documented in plain language under `docs/`, with Mermaid diagrams.

## Before you push
Every new clone or worktree runs `deno install` first (in the root, and in `storybook/` for the Storybook
tasks), because the workspace reads `node_modules` as installed.

Run `deno task verify` (typecheck, lint, format, tests, boundaries, budgets) and fix
everything it reports.
