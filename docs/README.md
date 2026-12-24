# Notorious docs

Pages for people who use Notorious and for people who change it, grouped by what you want to do. Each page
changes in the same pull request as the code it describes. The rules every change follows are in
[AGENTS.md](../AGENTS.md), and the way in for a contributor is [CONTRIBUTING.md](../CONTRIBUTING.md).

## Start here

| Page | What it covers |
| --- | --- |
| [../README.md](../README.md) | What Notorious is, how to install it and how to build it. |
| [../PROJECT_STATUS.md](../PROJECT_STATUS.md) | What works, what is held back on purpose and what has not been proven. |
| [launch/faq.md](launch/faq.md) | Questions people ask: agents and approvals, your files, keys, privacy, platforms and the unsigned downloads. |
| [The announcement](https://liamriddell.github.io/Notorious/blog/public-alpha.html) | The public alpha announcement, on the website. |
| [../CHANGELOG.md](../CHANGELOG.md) | What changed in each release. |

## Set up a clone

| Page | What it covers |
| --- | --- |
| [contributing/setup.md](contributing/setup.md) | What works on Windows, macOS and Linux, the prerequisites for each, clone and install, first run and troubleshooting. |

## Everyday commands

| Page | What it covers |
| --- | --- |
| [contributing/commands.md](contributing/commands.md) | Every task for running, testing and checking, what `deno task verify` runs, each gate alone, the generated files and how budgets are checked. |
| [style-guide.md](style-guide.md) | How code and documents are written, and what `deno task style` checks. |

## Add things

| Page | What it covers |
| --- | --- |
| [contributing/add-a-command.md](contributing/add-a-command.md) | A command is also an MCP tool: declare it, give it an input schema and a plan, test it and regenerate the references. |
| [contributing/add-a-plugin.md](contributing/add-a-plugin.md) | A feature or a block kind as a plugin: the manifest, the package, the model, the page part, composition, tests and migrations. |
| [contributing/write-a-scenario.md](contributing/write-a-scenario.md) | A feature as Gherkin scenarios: the two kinds of run, a good and a bad example, and adding a step. |
| [contributing/ui-components.md](contributing/ui-components.md) | Kit tokens, where components live, stories in both themes, the UI check and the screenshot baselines. |

## Architecture

| Page | What it covers |
| --- | --- |
| [contributing/architecture-tour.md](contributing/architecture-tour.md) | The layers and packages, what runs and in which thread, how an edit flows, the security fences, the vault format in brief and where code goes. |

## Decisions

| Page | What it covers |
| --- | --- |
| [contributing/decisions.md](contributing/decisions.md) | When a change is a design decision and how to bring one up in a pull request. |

## Reference

| Page | What it covers |
| --- | --- |
| [reference/mcp-tools.md](reference/mcp-tools.md) | Every MCP tool with its input, written from the command registry by `deno task mcp:reference`. |
| [reference/code-mode-api.md](reference/code-mode-api.md) | The API an agent's Code Mode script sees. |
| [reference/core-api.json](reference/core-api.json) | The Core API's JSON Schema, written by `deno task core:reference`. |
| [../benchmarks/budgets.json](../benchmarks/budgets.json) | The performance budgets every change is held to. |

## User guides

| Page | What it covers |
| --- | --- |
| [features/install-windows.md](features/install-windows.md) | Installing on Windows with the setup or the zip, updating, uninstalling and the SmartScreen prompt. |
| [features/install-macos.md](features/install-macos.md) | Installing on macOS: the download, the checksum and the first start. |
| [features/install-linux.md](features/install-linux.md) | Installing on Linux: the libraries it needs, the download, the menu entry and what has been tried. |
| [features/agent-keys.md](features/agent-keys.md) | Adding an agent by name with what it may do, its key shown once, and putting the key in Claude Code, Claude Desktop or any MCP client. |
| [features/encrypted-vaults.md](features/encrypted-vaults.md) | Encrypted vaults: what they protect, making one, encrypting a vault you have, the key and a locked vault. |
| [features/sub-board-links.md](features/sub-board-links.md) | Cards that open another board in place, with Back in the title bar to the board you came from. |

## Maintainers

| Page | What it covers |
| --- | --- |
| [contributing/releasing.md](contributing/releasing.md) | Cutting a release: the version, the changelog, the tag, what the release workflow builds and checks, the smoke tests and the signing state. |
| [code-signing-policy.md](code-signing-policy.md) | The published code signing policy: what is signed, by whom, how a release is approved and verified. |
| [../SECURITY.md](../SECURITY.md) | How to report a vulnerability, what is in scope and what to expect. |
