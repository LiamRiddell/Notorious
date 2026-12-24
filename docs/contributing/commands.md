# Everyday commands

Every command is a `deno task` from the repository root, defined in [deno.json](../../deno.json). Run
`deno task` with no name to list them all. Set up a clone first: [setup.md](setup.md).

## Everyday tasks

| I want to | Command |
| --- | --- |
| Run the app in a window, reloading as I edit | `deno task dev` |
| Run the app's page in a browser tab, updating as I edit | `deno task page:dev` (http://127.0.0.1:47400/) |
| Start the core and its threads with no window | `deno task desktop` |
| Try an agent against an in-memory board | `deno task mcp:dev` |
| Browse the UI stories | `deno task storybook` (http://127.0.0.1:6106/) |
| Run every story's play function and accessibility check | `deno task storybook:test` |
| Run one theme, one share of the story files | `deno task storybook:test --light --skip-pixel-ratios --shard=2/6` |
| Run one story by name, or one pixel ratio | `deno task storybook:test boardChrome "--name=Regions are announced"`, `deno task storybook:test --dark --pixel-ratio=1.5` |
| Compare one chunk of the pictures | `deno task storybook:compare --chunk=3/32 --time-limit=1800` |
| Drive the menus of one share of the stories by keyboard | `deno task storybook:keyboard --chunk=3/64` |
| Build the static Storybook | `deno task storybook:build` |
| Check the screenshot baselines | `deno task storybook:screenshots` (see [ui-components.md](ui-components.md)) |
| Run every test | `deno task test` |
| Run one package's tests | `deno task test packages/commands` |
| Run one test file | `deno task test packages/plugin-timers/tests/timerCommands.test.ts` |
| Run the tests whose name contains a phrase | `deno task test packages/plugin-timers --filter "app.timer.start"` |
| Run every scenario, or one area, tag or what a change reaches | `deno task scenarios`, `deno task scenarios e2e/scenarios/vault`, `deno task scenarios @window`, `deno task scenarios --affected` (see [write-a-scenario.md](write-a-scenario.md)) |
| Format the code | `deno fmt` (from the root, with no path) |
| Check the format only | `deno fmt --check` |
| Lint | `deno lint` |
| Typecheck everything | `deno task check` |
| Check the style guide | `deno task style` |
| Run every gate | `deno task verify` |

`deno task test` runs `deno install` first and then `deno test` with the permissions the tests need, so
anything after it, a path or `--filter`, goes to `deno test`. It reads `node_modules` as installed, so a
clone with no `deno install` has none ([setup.md](setup.md)). Run `deno fmt` from the root with no path:
the config in `deno.json` leaves out the folders that are generated or kept as written, and a path
argument can reformat a file the config would skip.

## What `deno task verify` runs

`verify` is the gate CI runs on Windows and on Linux. It runs every step even after one fails, and
prints one summary at the end that names each failing step with its output, so one run shows everything
to fix. In order:

1. `deno install`
2. Format: `deno fmt --check`
3. Lint: `deno lint`
4. Typecheck: `deno check .`
5. Boundaries: `tools/boundaries.ts`
6. The dev feedback exclusion check: no shipped source names the development feedback tool
7. Budgets: `tools/budgets.ts`
8. Migrations: `tools/migrationCheck.ts`
9. Document links: `tools/documentLinks.ts`
10. Release counts: `tools/releaseCounts.ts --check`
11. Style: `tools/style/main.ts`
12. Licenses: `tools/licenses.ts`
13. Tests: `deno test --parallel` over the whole workspace
14. The UI check: `tools/uiGateRun.ts`, which builds Storybook and draws the stories of the UI files your
    change touches. It runs only when such a file changed. `NOTORIOUS_SKIP_UI_CHECK=1` skips it, loudly,
    on a machine with no browser.
15. Bundle size: `tools/bundleSize.ts`, which bundles the page and holds it to its limits

The gates that only read run side by side. The install, the tests and the bundle size run alone.

## Each gate alone

| Gate | Command | What it checks |
| --- | --- | --- |
| Boundaries | `deno task boundaries` | Packages import only the packages below them, each third-party library is imported only by its adapter package, and a plugin imports only the interfaces a plugin may ([architecture-tour.md](architecture-tour.md)). |
| Budgets | `deno task budgets` | `benchmarks/budgets.json` is well formed: unique ids, a unit, a limit and whether a measurement must stay under it (`max`) or above it (`min`). |
| Document links | `deno task doc-links` | Every relative link in every Markdown file points at a file that exists. |
| Release counts | `deno task releases:count --check` | The goal counts in the maintainers' release plan are what its goal tables say, and every goal has a state and every release a row. A copy of the repository with no release plan has nothing to count. |
| Migrations | `deno task migration:check` | Every board format step is chained, tested and idempotent, and every format version derives from one object. |
| Licenses | `deno task licenses` | Every package in `deno.lock` has a license compatible with AGPL-3.0. |
| Style | `deno task style` | The checks in [docs/style-guide.md](../style-guide.md). |
| Translations | `deno task i18n` | No new literal user-facing string: words the app shows come from the message catalog. |
| Page storage | `deno task page-storage` | The page reads and writes browser storage only through its one gate. |
| The UI check | `deno task ui:check` | A rendered check of a UI surface and its stories ([ui-components.md](ui-components.md)). |
| The UI gate | `deno task ui:gate` | What `verify` runs: the UI check on the stories of the files you changed. |
| Dev feedback exclusion | `deno run --allow-read tools/devFeedback/exclusion.ts` | The development feedback tool is in no shipped source. |

## Generated files

Some files are written by a task from their source. A test or a gate fails when the checked-in file
differs from what its task writes, so run the task after the change and commit the result. Never edit a
generated file by hand.

| File | Written by | Source |
| --- | --- | --- |
| `docs/reference/mcp-tools.md` | `deno task mcp:reference` | The command registry in `packages/commands` and the plugins' commands |
| `docs/reference/core-api.json` | `deno task core:reference` | The Core API schemas in `packages/protocol` |
| `docs/reference/code-mode-api.md` | `deno task code-mode:reference` | The command registry, as TypeScript declarations for Code Mode |
| `packages/ui/src/tokens.ts`, `sizeTokens.ts`, `motionTokens.ts`, `colorTokens.ts`, `typeTokens.ts` | `deno task tokens:sync` | `packages/ui/tokens/tokens.json` |
| `packages/ui/src/kit/` | `deno task kit:sync <folder> <version>` | The design kit's published build. Maintainers run this; do not edit the folder. |
| `packages/ui/src/base/` | `deno task shadcn:sync <folder>` | The shadcn/ui CLI's output. Maintainers run this. |
| `packages/ui/src/iconPaths.ts`, `iconMap.ts` | `deno task icons:sync` | The icon set named in `tools/icons.ts` |
| `apps/desktop/icons/notorious.ico` | `deno task icons` | The brand's Windows PNGs |
| `THIRD_PARTY_NOTICES.md` | `deno task licenses:notices` | `deno.lock`. Run it in any change that adds, removes or updates a dependency. |
| `packages/model/tests/fixtures/` golden files | `deno task migration:golden` | The migration steps |
| `packages/mcp-code-mode/src/isolate/generated`, `src/checker/generated` | `deno task code-mode:wasm`, `deno task code-mode:library` | Code Mode's engine and the declaration library |
| The goal counts in the maintainers' release plan | `deno task releases:count` (`--check` to verify) | The goal tables of the same page. After a merge that clashed in a count, keep either side of the row and run it. |
| `site/*.html` | `deno task site:build` (`deno task site:check` to verify) | `site/source/` |
| `apps/desktop/ui/generated/` | `deno task bundle` | The page's source. Never committed. |

Add a new board format step with `deno task migration:new "describe the change"`; it writes the step, its
test and its fixture, registers the step and raises the format versions in the one file that holds them
(`packages/protocol/src/versions.ts`). `--dry-run` prints the plan and writes nothing.

## Benchmarks and budgets

`benchmarks/budgets.json` holds the performance budgets: pan and zoom at the display's refresh rate and
never below 60 fps at 10,000 blocks, a keystroke under 16 ms, a change to every client under 50 ms with
15 writers, a search under 30 ms at 100,000 blocks, and the rest. Each entry has an `id` such as
`canvas.keystroke`, a `unit`, a `limit` and a `kind`: `max` for a time that must stay under its limit,
`min` for a rate that must stay over it.

A benchmark reads its limits from that file through `benchmarks/budgetCheck.ts`, so it and
`deno task budgets` can never read a budget differently. It prints each measurement and exits with an
error when one misses its budget, or when a measurement has no budget, or nothing was measured. A change
that misses a budget does not merge. CI runs the vault, collaboration (with 15 writers), MCP, core, sync
and relationships benchmarks on Windows and Linux, and the canvas probe on Windows in Edge.

CI runs on GitHub hosted runners, which are shared and slower than the machine the budgets are read on, so
the workflows set `NOTORIOUS_HOSTED_RUNNER=1`. There a timing reading (milliseconds or frames per second)
over its limit prints a warning and goes into the job summary instead of failing the run, and a test that
holds a time to a limit (`assertFasterThan` in the test kit) prints one line instead of failing. Everything
else still fails there: a crash, a figure in megabytes, a budget with nothing measured, and every
assertion about behavior. On your own machine the variable is unset and every timing check gates, in
`deno task verify` and in each benchmark. No budget or limit is raised for either. Set the variable
yourself only to see the hosted behavior.

Run one with `deno task benchmark:<name>`. Some take a count as a trailing argument, for example
`deno task benchmark:collaboration 30`; CI passes the counts it uses.

| Area | Benchmarks |
| --- | --- |
| Collaboration and agents | `collaboration`, `locking`, `mcp`, `history`, `relationships`, `agent-content-read` |
| Vault and storage | `vault`, `vault-start`, `reopen`, `loading`, `migrations`, `tree-take-in`, `save-stall`, `new-board`, `picture-store`, `sync` |
| The core | `core` (board switch, keystroke, agent writes, request round trip, restart after a fault, memory), `freeing`, `held` |
| Search | `search`, `content-search`, `linked-board-search`, `search-worker` |
| The canvas and the board | `rendering`, `first-render`, `stacking`, `inertia`, `connectors`, `line-walk`, `avoiding`, `collapsing`, `block-headers`, `board-mirror`, `layout`, `mind-map-key`, `pasting`, `undo`, `replace`, `text-fit` |
| Content and datasets | `content`, `content-edits`, `content-stall`, `content-query`, `content-walk`, `datasets`, `dataset-keystroke`, `table-windows`, `solve` |
| The agent chat and Code Mode | `chat-context`, `chat-stream`, `code-mode`, and `evaluate:code-mode` (opt in and local; `--reference` runs the scripted answers with no model, and a real run takes a model and endpoint you name) |
| Rendered in a browser | `storybook:perf` (the whole canvas probe), `storybook:perf-board`, `storybook:perf-pointed`, `storybook:perf-selection`, `storybook:perf-align`, `storybook:comment-load`, `storybook:ghost-drag`, `storybook:home-scroll` and others. Each builds Storybook and needs Edge or a Chromium. Add `--enforce` to fail on a missed budget. |

Quiet machines give honest readings. Close other programs, and do not run two benchmarks at once.

## Building and packaging

| I want to | Command |
| --- | --- |
| Bundle the page | `deno task bundle` |
| Build the app for this platform | `deno task build:windows`, `build:linux`, `build:mac` |
| Build and pack a download | `deno task package:windows`, `package:linux`, `package:mac --arch arm64` or `--arch x64`, each with `--version X.Y.Z` |
| Run the packaged Windows app through its smoke tests | `deno task smoke:windows` (needs a Windows desktop session) |

Releasing is on [releasing.md](releasing.md).
