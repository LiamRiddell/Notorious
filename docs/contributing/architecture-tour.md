# Architecture tour

A map of Notorious for someone who has just cloned it: what runs, which package holds what, how an
edit travels, where the fences are and where a change goes. It takes about ten minutes to read. Every
package folder also has a `README.md`, and the code has a TSDoc comment on every export, so follow a
name from here into the code.

## What Notorious is

Notorious is a local-first infinite canvas where people and AI agents work on the same board. It ships
as one native app per platform, built with `deno desktop` on Deno 2.9. The window is the system web view
(WebView2 on Windows, WebKitGTK on Linux, WKWebView on macOS). Everything behind the window is TypeScript
on one runtime. A board is files in a folder the person chose.

Four rules shape every design choice here, and [AGENTS.md](../../AGENTS.md) holds the full list:

1. **Performance first.** Budgets live in [benchmarks/budgets.json](../../benchmarks/budgets.json).
2. **The window has no privileges.** It reaches the core only through a few bound functions that validate
   every input, and the core reaches the disk only through fenced workers.
3. **Every action is a registered command, and every command is also an MCP tool.** A feature cannot exist
   for people and not for agents.
4. **Every edit goes through the collaboration server, even on your own machine.** One path, so agents,
   people and other devices cannot disagree.

## The layers

Source code is split into packages under `packages/`, each named `@notorious/<name>`. A package may import
only packages below it. `deno task boundaries` enforces the rules in `tools/boundaries.ts`, including that
each third-party library is imported by exactly one adapter package, so replacing a library touches one
folder.

```mermaid
flowchart TB
  subgraph Apps["apps/desktop: the program"]
    HOST["Shell host, core worker entry,<br/>thread entries, plugin composition"]
  end
  subgraph Top["Composition"]
    CORE["core<br/>the headless core"]
    APP["app<br/>the UI, composed"]
    SHELL["shell<br/>window and bindings"]
  end
  subgraph Plugins["Plugins: one package per feature"]
    PLUG["plugin-stickies, plugin-shapes, plugin-frames,<br/>plugin-timers, plugin-comments ..."]
  end
  subgraph Services["Services"]
    COLLAB["collaboration-server<br/>board actors, locks, history"]
    GATEWAY["mcp-gateway and mcp-code-mode<br/>agents' door"]
    SEARCH["search"]
    SOLVE["solve-engine"]
    SYNC["sync"]
    AIP["ai-providers"]
  end
  subgraph Draw["Drawing and words"]
    CANVAS["canvas<br/>WebGL renderer"]
    UI["ui<br/>kit and tokens"]
    DIAG["diagrams"]
    I18N["i18n"]
  end
  subgraph Data["Data"]
    VAULT["vault"]
    COMMANDS["commands<br/>the registry"]
    PLUGINS["plugins<br/>manifests and host"]
    MODEL["model<br/>blocks, board on Loro"]
    STORAGE["storage, storage-local,<br/>storage-s3, storage-webdav"]
  end
  subgraph Base["Base"]
    PROTOCOL["protocol<br/>messages and schemas"]
    VALIDATION["validation<br/>schemas, typed errors"]
    COMMON["common<br/>pure helpers"]
  end
  HOST --> CORE & APP & SHELL & PLUG
  CORE --> COLLAB & GATEWAY & SEARCH & SOLVE & SYNC & AIP & VAULT
  APP --> CANVAS & UI & DIAG & I18N & COMMANDS
  PLUG --> APP & COMMANDS & PLUGINS
  COLLAB --> VAULT & COMMANDS
  GATEWAY --> COMMANDS
  VAULT --> STORAGE & MODEL
  COMMANDS --> MODEL & PLUGINS
  MODEL --> PROTOCOL
  STORAGE --> PROTOCOL
  PROTOCOL --> VALIDATION
  VALIDATION --> COMMON
```

The arrows are the main dependencies, not every one. Every package may also use `common` and `validation`.

### The packages

| Package | What it holds |
| --- | --- |
| `common` | Pure helpers every package shares: numbers, geometry, lists, text, colors, bytes, time. Imports nothing, not even the standard library, so the page, the workers and the core can all load it. |
| `validation` | The only package that imports Valibot. Reads untrusted values through schemas with inferred types, and holds the typed errors (`@notorious/validation/errors`: `NotoriousError`, its codes and its wire form; `@notorious/validation/errorReports`: reading an error back, the log and capture). |
| `protocol` | Message types and schemas shared by every client and the server: the collaboration protocol, the Core API, worker messages, the schema library that reads them and writes their JSON Schema, and the format versions. |
| `model` | Block types and their definitions, the board on Loro (a CRDT) with its spatial index, board fragments (copy and paste), and the migrations that move older boards to the current format. |
| `storage`, `storage-local`, `storage-s3`, `storage-webdav` | The interface a vault's files are read and written through (list, read, create once, remove: no rename, no overwrite), its conformance suite, and its adapters: the local folder, S3 compatible stores and WebDAV. |
| `vault` | Vault folders, chunk logs, snapshots and blobs, and the app state store. Reads and writes only through the storage interface. |
| `plugins` | The plugin manifests (one per switchable feature), the host that turns plugins on and off while the app runs, and the reading of where a switch is set. |
| `commands` | The command registry: names, input schemas, the edits each command makes (its plan) and the edits that undo them. |
| `collaboration-server` | Board actors, locks, presence, threads, the activity log, and the history worker with its replay index. Never imports the UI, the shell or the canvas. |
| `mcp-gateway`, `mcp-code-mode` | The local MCP endpoint, generated from the command registry, and Code Mode, which lets an agent run a short script against the board inside a sandbox. |
| `search` | The search index, ranking and typo tolerance, run in a worker of its own. |
| `solve-engine` | A pool of workers that evaluate Solve notes (notes whose lines calculate). |
| `sync`, `ai-providers` | The sync worker and the model calls, each behind an interface we own. |
| `i18n` | The message catalog and translator. The app's words come from catalogs, never from string literals. |
| `canvas` | The WebGL renderer (PixiJS): drawing, culling, levels of detail, hit testing. No UI framework. |
| `diagrams` | The diagram renderer interface and its Mermaid adapter. |
| `ui` | The UI kit (tokens and components) built on shadcn/ui and the app's only source of UI. |
| `app` | The desktop UI, composed from the packages above, and the interfaces a plugin builds on (`@notorious/app/plugin`, `@notorious/app/page`). |
| `plugin-*` | One package per feature a person can switch: stickies, shapes, frames, drawings, images, groups, comments, timers, voting, presence, history, sync, encryption and more. |
| `shell` | The shell interface and its `deno desktop` adapter. The only code that touches `Deno.BrowserWindow` and the other desktop APIs. |
| `core` | The headless core: the app core that keeps vaults, boards, agents and app state, the page bridge that answers the Core API, the agent endpoint and the worker threads. |

`apps/desktop` is the program. It starts the core worker, opens the window, passes the page's calls to the
core, keeps the tray and the folder dialog, and composes the plugin packages in `apps/desktop/plugins/`,
the one folder that names them. `tools/` holds the gates, generators and build scripts, and `benchmarks/`
the performance benchmarks.

## What runs

When the app starts, the main thread is the **shell host**. It holds the native libraries a window needs
and runs none of the core's logic. It starts the **core worker**, which stays light so it never delays a
reply, and the core worker starts everything else.

```mermaid
flowchart LR
  subgraph Webview["Webview: no privileges"]
    PAGE["Page: React chrome and PixiJS canvas"]
  end
  subgraph Process["The app process: the shell host and the core are trusted, each worker is fenced"]
    SHELLHOST["Shell host (main thread)<br/>window, bound functions, tray"]
    COREW["Core worker<br/>page bridge, command registry,<br/>agent endpoint, routing, supervisor"]
    BOARDW["Board workers<br/>collaboration server actors, Loro documents"]
    VAULTW["Vault workers, one per open vault<br/>fenced to that folder<br/>and its crash journal"]
    OTHERS["Search, Solve pool, content, history,<br/>export, sync, credential, dialog workers"]
  end
  GATEWAY["MCP gateway on 127.0.0.1"]
  AGENTS["AI agents and MCP clients"]
  DISK[("Vault folder: files")]
  PAGE -->|"bound functions, validated"| SHELLHOST --> COREW
  AGENTS --> GATEWAY
  GATEWAY -.->|"runs inside the core worker"| COREW
  COREW --> BOARDW
  COREW --> OTHERS
  BOARDW -->|"batches of changes"| VAULTW --> DISK
```

| Piece | Where | Job |
| --- | --- | --- |
| Shell host | `apps/desktop/main.ts`, `coreHost.ts`, `packages/shell` | Opens the window, owns the bound functions the page can call, the tray and the folder dialog, and restarts the core worker if it dies. |
| Core worker | `apps/desktop/coreWorker.ts`, `packages/core` | The app core. Answers the page's Core API calls, runs the command registry and the MCP gateway, decides which boards stay loaded and watches the other workers. |
| Collaboration server | `packages/collaboration-server` | One board actor per open board: applies edits in order, keeps locks, presence and undo per writer, and sends every change to every client. Runs in board workers, so a busy board cannot stall another. |
| Vault workers | `packages/vault` | Chunk writes, snapshots, compaction, hashing. One per open vault, each allowed to read and write that folder and the vault's crash journal. |
| MCP gateway | `packages/mcp-gateway` | The agents' door: Streamable HTTP on `127.0.0.1:47321` and a standard input and output shim (`deno task mcp:stdio`). One tool per command. Every connection carries the key of an agent the person added, with its permissions. |
| Solve | `packages/solve-engine` | A pool of workers, each with a warm Solve Engine. A note sticks to one worker; the note being typed in always goes first. |
| Search | `packages/search` | The index, updated from changes and queried in its own worker. |
| Page | `packages/app`, `packages/canvas`, `packages/ui` | The UI. The canvas draws into an ordinary canvas element on the page's main thread, in the same frame as the cards, so a card, its outline and a connector always move together. |
| Plugins | `packages/plugin-*`, composed in `apps/desktop/plugins` | Features that can be switched off. Each reaches every layer through an interface that layer owns. |

Every worker talks through typed messages from `@notorious/protocol`, large payloads move as transferable
buffers, and each worker gets only the Deno permissions it needs. A failure is caught by something that
owns it: an error boundary redraws a region, the page reloads with its state, a supervisor restarts a
worker or the core, and the operating system restarts the process. Nothing is left to stop the app.

## How an edit flows

Say a person drags a sticky, or an agent calls `board_block_move`. Both end in the same place.

```mermaid
sequenceDiagram
  participant Page as Page or MCP client
  participant Core as Core worker
  participant Reg as Command registry
  participant Actor as Board actor
  participant Vault as Vault worker
  participant Others as Other clients
  Page->>Core: board.block.move { id, x, y } (a gesture's result, or a tool call)
  Core->>Core: read the input through its schema, check scope and locks
  Core->>Actor: edit message
  Actor->>Reg: plan the command against the board as it stands
  Reg-->>Actor: board operations
  Actor->>Actor: work out the undo from the board, apply as one change
  Actor-->>Page: the change, with its sequence number
  Actor-->>Others: the same change
  Actor->>Vault: batch of changes
  Vault->>Vault: write a chunk file once (journal first)
```

1. The input is read through its schema. A field that is not described is refused, so a typo or an
   injected `__proto__` never reaches a command.
2. The command's `plan` turns the input into board operations, reading the board as it stands. A command
   never writes its own undo: the board actor works out each edit's inverse just before applying it, so every
   new command can be undone the day it is written. Undo is per writer and never takes away someone else's
   change.
3. The change is applied to the board's Loro document as one change and sent to every client. Typing is
   sent as it happens and grouped, so one undo takes back a whole editing session.
4. The vault worker keeps the change in its journal before it counts, then writes it into a chunk file.
   Because of that, a crash does not lose work.

Pointer gestures (drag, zoom, pan) are UI input, not commands. Their results, a block's new place, are
commands, so an agent can do the same thing by name. What a person does to their own screen (the tool,
the zoom, the selection, a menu) is a **view command** the window runs itself.

## Security fences

Each fence catches what the one before it might miss.

```mermaid
flowchart TB
  subgraph W["Webview: no privileges"]
    P["Page: strict Content Security Policy,<br/>served from 127.0.0.1"]
  end
  subgraph C["Shell host and core: trusted, can reach every file"]
    B["Bound functions with fixed names"]
    CW["Core worker: every input checked,<br/>no native libraries"]
  end
  subgraph V["Per-vault workers"]
    VW["Vault worker: its folder<br/>and that vault's crash journal"]
  end
  P -->|"fence one"| B --> CW
  CW -->|"fence two"| VW
  VW -->|"fence three: path checks in the storage adapter"| D[("Vault folder")]
  A["Agents: key and permissions<br/>127.0.0.1 only, Host checked"] --> CW
```

- **The page** loads no remote code, runs under a Content Security Policy that names its scripts by hash,
  and can call only the bound functions.
- **The agent endpoint** listens on `127.0.0.1` only, refuses a request whose Host is not local or that
  comes from a page on another site, and requires the key of an agent the person added by name with the
  permissions they chose. The built-in agent is an agent like any other.
- **The core** is trusted code, and Deno's permissions do not hold it to the vault folders: the person can
  choose any folder while it runs, so its worker may read and write every file the person's account can,
  reach only `127.0.0.1` on the network, read four named environment variables and start only the app's own
  program (for Code Mode). What it touches is held by its code: the app data folder, and the vault folders
  through the workers below. The shell host, which opens the window and starts the core, holds more: every
  file the account can reach, every environment variable, any network address, starting any program, and the
  system libraries a window, a dialog and the key store need. It holds them so it can hand each worker its
  own small part, and it runs none of the core's logic. No new Deno permission is added without a
  maintainer's decision.
- **A folder the page names** is used on Windows only when the person chose it: in the system's folder
  dialog, as the default location (`Documents\Notorious`) or a folder inside it, or as a vault this computer
  knows. Any other folder is confirmed in that
  dialog first. On macOS and Linux that check is not built yet. The app has no folder dialog there, so the
  person types the folder in the window and the core uses the folder the page names. No agent can name a
  folder on any system.
- **Each vault** is opened by a worker with read and write permission for that folder and the vault's crash
  journal, and nothing else, and every file operation goes through one adapter that resolves real paths and
  refuses anything outside the vault, so `..`, absolute paths, drive letters and symlinks that leave the
  folder do not work. The adapter is what stops a link: Deno checks a path as it is written, so its
  permissions alone would follow a link inside the vault that leads out.
- **An export** is written by a worker with permission for the folder it goes to and everything in it, so it
  can reach a vault kept in that folder. Its own code only adds files under new names, and it ends with the
  export.
- **The web view and Deno** keep files of their own that none of these fences hold: the web view's cache
  (`notorious.exe.WebView2` beside the program on Windows) and Deno's compiled copy of the app's code in the
  temporary folder. On Windows the web view's folder also keeps, in plain text, some of what a person types in
  the app, such as the names of boards, projects and vaults. The page keeps no copy of a request there
  (ADR-0703), but one an earlier version left stays until
  a request clears it.
  The web view reaches the network by itself too. On Windows it contacts Microsoft for its settings and its
  own updates, and a video played on a board loads from its site.
- **Code Mode** runs an agent's script in QuickJS compiled to WebAssembly, inside a separate process that
  gives up every Deno permission before it takes a script: no network, files, timers or imports. The app
  refuses to use a process that still holds one. An independent security review of it is still to come.
- **Secrets**, such as a model's key, live in the operating system's store (Windows Credential Manager, the
  macOS Keychain, or the Linux Secret Service), never in a vault and never synced. An encrypted vault seals
  every file but its manifest with AES-256-GCM.

Every input from the UI, an agent or a file is read through a `@notorious/validation` schema. Read
[SECURITY.md](../../SECURITY.md) to report a problem.

## The vault format in brief

A vault is a folder the person picks, such as `~/Documents/My vault/`. The one rule that shapes it:
**every synced file is written once and never changed, and each folder of changes has exactly one writer.**
That is what lets any file sync tool carry a vault with no conflicts, and why it is not one database file.

```
My vault/
  notorious.json              vault id and format version, written once
  devices/<replica>/...       each device's own record
  tree/                       projects and boards: names, order, nesting, settings
  docs/<board id>/
    doc.json                  document type and format version, written once
    changes/<replica>/000001.chg   immutable chunks of edits, one writer per folder
    snapshots/<hash>.snap     compacted state, named by its content hash
    history/<hash>.hist       older history as checkpoints
  blobs/<hash>                images and files, stored once by content hash
```

Boards are Loro CRDT documents, so edits from two devices merge without a server deciding. The app's own
state (which vaults exist, windows, settings, the search index, the crash journal) lives in the operating
system's app data folder, never in a vault. Deleting it loses preferences only, and Open vault on a vault
folder brings everything back. Any change to the format is versioned and ships a migration in
`packages/model`; `deno task migration:check` and the golden fixtures hold every step. Every block kind ships
its export (Markdown, CSV, JSON Canvas, image), so nothing is locked in.

## Where code goes

| I want to change... | Look in |
| --- | --- |
| What a command does, or add one | `packages/commands/src` for core commands; `packages/plugin-<name>/src/*Commands.ts` for a plugin's. See [add-a-command.md](add-a-command.md). |
| The message a client and the core exchange | `packages/protocol/src` |
| How a block is stored, what it looks like in Markdown or CSV, or board migrations | `packages/model` (the kind's definition) and the plugin's `model.ts` |
| How a block is drawn on the board | `packages/canvas/src/blocks`, or the plugin's drawing for a plugin's kind |
| A card, editor, toolbar or menu on the board | `packages/app/src`, or the plugin's `module.ts` and `src/` |
| A screen, dialog, panel or setting | `packages/app/src` |
| A UI component, token or color | `packages/ui` (see [ui-components.md](ui-components.md)) |
| Words the app shows | `packages/app/src/messages` and the `*Words.ts` files beside the screens; the catalog machinery is `packages/i18n`; a plugin's words are its `words.ts` |
| Locks, presence, undo, or what happens when edits arrive | `packages/collaboration-server/src` |
| How files are written to a vault, snapshots or compaction | `packages/vault/src` and `packages/storage` |
| What an agent can do over MCP | A command (above); gateway behavior is `packages/mcp-gateway/src`; scripts are `packages/mcp-code-mode` |
| Search | `packages/search/src` |
| Solve notes and their results | `packages/solve-engine`, and `packages/plugin-solve` for how the note draws them |
| A whole feature a person can switch on or off | A plugin: see [add-a-plugin.md](add-a-plugin.md) |
| The window, the tray, a worker's permissions or the thread layout | `apps/desktop` and `packages/core` |
| A build, a gate or a generator | `tools/`, with its test in `tools/tests/` |
| A performance budget | `benchmarks/budgets.json` and the benchmark that reads it |

Tests sit beside the code: `packages/<name>/tests/*.test.ts`, and stories in `packages/<name>/stories/`.
Test helpers that compose every plugin live in `tools/testComposition`, and the kit of hostile inputs every
adversarial test uses is `tools/adversarial.ts`, imported as `#test-kit`.

## Reading further

- Every package's `README.md` says what is in it and what it may depend on.
- [commands.md](commands.md) lists every gate, including the ones that read the rules in this page.
- [docs/reference/mcp-tools.md](../reference/mcp-tools.md) lists every command as an MCP tool, and
  [docs/reference/code-mode-api.md](../reference/code-mode-api.md) the API a Code Mode script sees.
- [docs/features/](../features/agent-keys.md) describes what a person sees, such as adding an agent.
