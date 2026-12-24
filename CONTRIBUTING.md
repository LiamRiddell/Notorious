# Contributing to Notorious

Thank you for helping. Bug reports, fixes, stories, documentation and new ideas are all welcome. This
page is the short way in; the developer guide in [docs/contributing/](docs/contributing/setup.md) has the
detail. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Read first

1. [AGENTS.md](AGENTS.md): the rules every change follows, for people and coding agents alike.
2. [docs/contributing/setup.md](docs/contributing/setup.md): prerequisites for Windows, macOS and Linux, and
   what each system can run.
3. [docs/contributing/architecture-tour.md](docs/contributing/architecture-tour.md): a ten minute map of the
   code, and where a change goes.

The rest of the guide, by task:

| I want to | Read |
| --- | --- |
| Run, test or check something | [commands.md](docs/contributing/commands.md) |
| Add a command, which is also an MCP tool | [add-a-command.md](docs/contributing/add-a-command.md) |
| Add a feature or a block kind | [add-a-plugin.md](docs/contributing/add-a-plugin.md) |
| Write a feature as scenarios that run | [write-a-scenario.md](docs/contributing/write-a-scenario.md) |
| Change what a person sees | [ui-components.md](docs/contributing/ui-components.md) |
| Make a design decision | [decisions.md](docs/contributing/decisions.md) |
| Cut a release (maintainers) | [releasing.md](docs/contributing/releasing.md) |

## The flow

1. **Look for an issue, or open one,** for anything bigger than a small fix. Say what you want to change
   before you spend a week on it.
2. **Fork the repository** on GitHub and clone your fork. Run `deno install` in the root and in
   `storybook/` ([setup.md](docs/contributing/setup.md)).
3. **Branch from `main`.** `main` is the branch pull requests go to. Name the branch for the change, such
   as `fix/frame-title-clips`.
4. **Make the change with its tests, stories, docs and a changeset** (below).
5. **Run `deno task verify`** and fix everything it reports. It runs the same gates CI does.
6. **Open a pull request against `main`** and fill in the template: what changed, which docs changed and
   which tests cover it. For a change a person can see, say what `deno task ui:check` reported and answer
   each finding. Keep one change to a pull request.

A maintainer reviews every pull request. Expect questions, and expect to change things. Small pull requests
are reviewed faster.

## The rules in one screen

The full list is [AGENTS.md](AGENTS.md); the checks are in [docs/style-guide.md](docs/style-guide.md).

- **Performance first.** Every change meets the budgets in
  [benchmarks/budgets.json](benchmarks/budgets.json). A change that misses a budget does not merge.
- **Security.** The window has no privileges. Every input from the UI, an agent or a file is read through a
  `@notorious/validation` schema. No new Deno permission without a maintainer's agreement.
- **The vault format.** Synced files are written once and never changed. Any format change is versioned and
  ships a migration.
- **Export, never lock-in.** Every block type ships with its export (Markdown, CSV, JSON Canvas, image).
- **Agents are first class.** Every user action is a registered command, which is also an MCP tool.
- **Dependencies point down.** `deno task boundaries` enforces the layers, and a library is imported by one
  adapter package only.
- **TypeScript, strict.** No `any`, no comment that turns a rule off, no type or non-null assertions.
- **Typed errors.** Throw an error class from `@notorious/validation/errors`, never a plain `Error`, and
  never swallow one.
- **Names.** Full words, camelCase file names, American English, and no emoji or dashes as punctuation.
- **Size.** Functions under 60 lines, blocks nested at most 4 deep, a TSDoc comment on every export.
- **Every value in the interface is a kit token,** every word comes from the message catalog, and every
  interactive part has every state.

## Every change ships with

- **Unit tests** for each function added or changed: ordinary, boundary and hostile inputs.
- **Adversarial tests**, always: security (prototype names, oversized input, paths that leave a vault,
  look-alike characters, script-shaped text, agents out of scope) and the paths real people take (typos, undo
  in the middle of a drag, quitting mid-save, a full disk, a vault moved while open). The result is right or
  an honest refusal, never a crash, a lost edit or replicas that disagree.
- **Stories** in Storybook for any UI component you add or change, in both themes.
- **Docs** in the same pull request: the user pages and the developer pages that your change makes untrue.
  A change that adds or changes a command regenerates the references with `deno task mcp:reference` and
  `deno task code-mode:reference`.
- **A changeset**: one Markdown file in `.changeset/` describing the change for the release notes, as
  [.changeset/README.md](.changeset/README.md) shows.

Screenshot baselines are made on Windows with Microsoft Edge only. If you cannot make them, say which stories
need them and a maintainer will
([ui-components.md](docs/contributing/ui-components.md#screenshot-baselines)).

## Reporting

- **A bug or an idea:** open an [issue](https://github.com/LiamRiddell/Notorious/issues) and choose the
  template. Do not put private text from a vault in it; a vault's text is never needed to find a bug.
- **A security problem:** do not open an issue. Report it privately through GitHub's "Report a
  vulnerability" form on this repository, as [SECURITY.md](SECURITY.md) says.

## License

Notorious is licensed under the GNU Affero General Public License v3.0 (see [LICENSE](LICENSE)).
Contributions are accepted under the same license: by opening a pull request you agree that your
contribution is licensed under the AGPL-3.0, and that you have the right to contribute it.

A change that adds, removes or updates a dependency runs `deno task licenses:notices`, which writes the
package's license and copyright into `THIRD_PARTY_NOTICES.md`; the tests fail while `deno.lock` holds a
package the notices do not list. `deno task licenses` fails on a dependency whose license is not compatible
with AGPL-3.0.
