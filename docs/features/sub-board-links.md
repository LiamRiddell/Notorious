# Sub board links

A **board link** is a card on a board that stands for another board. Opening it shows that
board in the same window, and a **Back** button in the title bar takes you back to the board you
came from, where you left it. It is how one board grows "sub boards": a planning board can hold a
card for each part of the plan, and each card opens a board of its own.

A sub board is not a special kind of board. It is an ordinary board of the vault, listed in its
project and in the board switcher like any other; the card is only a link to it. The same board
can be linked from several boards, or from none, and deleting a card never deletes the board it
points to. This is what the maintainer asked for on 7 October: "when clicking sub board its just a link to
the other board and opens it visually, however add a back button to the ui to the parent board."

Decided in ADR-0072. Tracking issue: a request, with the parts in a request.

## What a person sees

### The card

- **What it shows.** The linked board's name, its project when that is not this board's
  project, and the board's preview image (the same one the vault home shows, see
  canvas.md, Board previews). A small **Open** arrow sits in the
  card's top right corner, always visible.
- **The name is always the board's own.** The card does not keep a copy of the name. Renaming
  the board renames every card that links to it, on every device, and moving the board to
  another project keeps every link working.
- **Its size.** A new card is 320 by 220 at 100% zoom. It can be resized freely down to 200 by
  140; the preview is cropped to fit and never stretched.
- **Its color.** It takes the frame's fill choices from the board palette, so a set of sub
  boards can be told apart at a glance. The preview and the name are never recolored.

*As built:* the card is `packages/app/src/blocks/boardLink/card.tsx`: the name in the
body text's weight over the project in small muted text, the preview in a framed area under them
filling the rest of the card (`preview.tsx`, SVG cropped with `slice`), and the Open arrow, a 32
by 32 round button, at the top right. The name and the project are read by the page from the
vault (`block.link`, below) and drawn as text in its own direction (`bdi`); a name with nothing
to draw shows "Untitled board" as a hint. The card's controls (the Open arrow and the states'
buttons) are the only parts of the card layer that take the pointer, out of the Tab order (the
toolbar and the menu offer the same), and the wheel over them moves the board. They run
registered commands through `CardActionsContext` (`blocks/shared/cardActions.ts`), which the
board screen provides.

### Opening a sub board

- **A press on the Open arrow** opens the linked board. So does a **double-click** anywhere on
  the card, **Enter** with the card selected, and **Open board** on the card's context toolbar
  and right-click menu.
- **A single press on the rest of the card selects it**, as for every other block, so the card
  can be moved, resized, copied and connected. A card that opened on every press could never
  be dragged, so opening has its own control, the Open arrow.
- **The board opens in this window**, as every board does (ADR-0011:
  one board per window). It opens at its own last view for this person, or fitted to its content
  the first time.

*As built:* `app.board.open_link { block }` is a view command: it reads the card's
`target` and calls `openFromLink`, or says why it cannot ("This board was deleted. Restore it
first", "Board not found", "Links to this board, which is open"). The Open arrow and Open board
run it. A double click and Enter zoom the view to fit the card instead (`app.view.fit_selection`
through the view's `opens`, `activationOf` in `editing/entryRequests.ts`), so a card never opens
an editor. The context toolbar holds Open board (Enter) and Change
board beside the fill, and the right-click menu Open board, Restore board (for a deleted board)
and Change board for one card.

### Going back

- **The Back button** appears in the title bar, between Home and the board's path, as soon as a
  board was opened from a link: **Clover · Home · Back · Vault › Project › Board · More**. Its
  tooltip names where it goes, "Back to Planning (Alt+Up)".
- **Back returns to the parent board exactly as you left it**: the same view (where you were
  looking and the zoom), with the card you opened selected, so you can see which sub board you
  came from.
- **Keys and the mouse.** **Alt+Up** with nothing selected goes back, as Alt+Up goes up a folder
  in File Explorer. **Alt+Backspace** goes back with or without a selection, which a block
  link needs, since it selects the blocks it names. The mouse's own back button (the side button)
  does the same. With a selection, Alt+Up keeps its meaning of duplicating upwards (ADR-0061).
  Alt+Left is not used: it is the previous frame's key and the webview's own back key, which the
  page takes back so it never leaves the app.
- **Block links share the list**. Following a block link, from a click on a linked shape
  or text block, its badge, Open link or Go to block, records where you were, on this board or
  another. Back then returns across all of them, one hop at a time, in the order you made them:
  a board link, a block link on that board, a block link to a third. A hop on one board returns
  to its view and selects the block the link was on, without opening the board again, and the
  button reads "Back to Last view". Following the same link twice within a moment (a
  double click) is one hop. A board deleted meanwhile is skipped; a block the link was on that is
  gone leaves nothing selected.
- **Going deeper.** Opening a link on a sub board goes one level deeper, and Back walks back up
  one level at a time: Planning, then Budget, then Flights; Back from Flights shows Budget, Back
  again shows Planning. The window remembers up to 50 levels; past that, the oldest is forgotten.
- **When there is no Back button.** The Back button shows only when you arrived through a link.
  Opening a board any other way (the switcher, Home, search, Ctrl+Tab, a new board) starts
  afresh, and the button goes. This keeps Back meaning one thing, "the board whose card I
  opened", rather than a browser history that mixes every way of moving between boards. Ctrl+Tab
  is planned to go to the previously shown board (no key is bound yet, app-flows.md section 13).
- **Yours alone.** Where Back leads is part of your window, like your zoom and your selection.
  It is never saved in the vault and never seen by anyone else.

```mermaid
flowchart LR
  P["Planning<br/>card for Budget selected"] -->|"Open on the Budget card"| B["Budget<br/>Back: Planning"]
  B -->|"Open on the Flights card"| F["Flights<br/>Back: Budget"]
  F -->|"Back or Alt+Up"| B
  B -->|"Back or Alt+Up"| P
  S["Switcher, Home, search<br/>or Ctrl+Tab"] -->|"starts afresh, no Back"| X["Any board"]
```

### Making a link

- **New sub board.** The fastest way: the tool rail's **Board link** item (in the More blocks
  flyout until it earns its own slot), the canvas right-click menu, and the empty board's More
  list all offer **New sub board**. It makes an "Untitled board" in this board's project, places
  its card where you pressed (or at the center of the view) and selects it, with the name ready
  to type into, as a new board's name is in the title bar.
- **Link an existing board.** The same places offer **Link a board**, which opens the board
  switcher's list in a picking form (search, recent boards, this project's boards, All projects).
  Choosing a board places its card at the press point when there is one (the board's right-click
  menu), else beside the selection or in the middle of the view, at the nearest spot that covers no
  block (`freeSpot.ts`). The board you are on is not in that list.
- **Change where a card points.** **Change board** on the card's context toolbar and menu opens
  the same picker.
- Pasting a copied card, duplicating it, and copying it between boards work as for every block;
  the copy links to the same board.

*As built:* the tool rail has a More blocks slot (a plus, last on the rail) whose flyout
lists the ways to make a kind with no slot of its own: each view's `makes`, today New sub board
and Link a board. On the kit's ToolRail (ADR-0076) it is one of the app's slots in the rail's
`tools`, its flyout a kit ToolFlyout beside it, while the kit's own + stays off. The board's right-click Add submenu lists them after the kinds, run at the
point pressed, and the empty board's More list lists them first. New sub board
(`app.board.new_sub_board`, the sub boards plugin's command, `packages/plugin-sub-boards`,
ADR-0395, offered only while the plugin is on) runs `vault.board.create` with "Untitled board" (or the next free
"Untitled board 2") beside this board, then `board.block.add` with the target, selects the card,
moves the view to it (fitted at up to 100% when the board is too far out to draw the kit's
card), and opens the name on the card, an inline field whose Enter or leaving it renames the
new board with `app.board.rename_link` (`vault.entry.rename`) and whose Escape keeps the name.
Link a board (`app.board.link_board`) and Change board (`app.board.change_link`) open the
picker, `packages/app/src/linkPicker.tsx`: the switcher's BoardSwitcherList over the top of the
board, listing this project's boards, every board after All projects, and every board whose
name holds what is typed, never the board shown. Choosing a board adds its card where the
picker was asked for, or runs `board.link.retarget`; its New board makes a new sub board, or a
new board the card is pointed at, its name ready to type.

### When the linked board is gone

| What happened | What the card shows | What Open does |
| --- | --- | --- |
| The board was deleted and is in Recently deleted | "This board was deleted", grayed preview, **Restore** on the card | Nothing until restored; Restore puts the board back and the card works again |
| The board was deleted for good, or never existed in this vault (a card pasted from another vault) | "Board not found" and the board's id in small text for support | Nothing; **Change board** and Delete are offered |
| The card links to the board it is on (only possible through a paste) | "Links to this board" | Nothing |

A card never shows a wrong board: it points at the board's id, never its name, so two boards
with the same name are never confused.

*As built:* the page reads each state as `board.block.read` does in the core
(`LinkDirectory` in `packages/app/src/boardLinks.ts`, through `resolveLink`), from the vault's
tree, Recently deleted and the device's board summaries. Recently deleted names the boards each
removal took by document id (the listing's new `documents`, `REMOVAL_LISTING` in
`@notorious/protocol`), so a deleted board's card offers Restore, which runs
`app.board.restore_link` (`vault.entry.restore` with that removal). A board not found shows its
id in small monospace text with Change board and Delete (`board.block.remove`); a card on its own
board says so and offers nothing on the card. Open is dimmed in all three.

### Undo

Adding, moving, restyling, re-pointing and deleting a card are ordinary board changes, each one
undo step. **New sub board** is one undo step (ADR-0460):
Undo on the parent board takes the card back and moves the new board to Recently deleted while it is
still empty, and Redo puts both back. A board the person has filled in since is left in the
project. It was two steps a person could see until 0.31.0.

## Why it opens in place

Notorious shows one board per window, so a link opens the other board in the same window and the title
bar gets a Back button to the board the person came from. The card shows the board's name and its
preview, with a link affordance. Linking any other item to a board is a later step, below.

## Technical plan

### Data

- **A new kind, `boardLink`.** It joins `BLOCK_KINDS` in `@notorious/protocol`, which by the
  rule in block-modules.md raises `BOARD_SCHEMA` and
  `COLLABORATION_PROTOCOL_VERSION` by one, with a migration that writes only the new
  `meta.schema`. An older build refuses a board holding one by name instead of showing it with
  cards missing.
- **One field of its own, `target`**: the linked board's document id, the 26-character vault id
  under `docs/<id>/` that a board keeps through renames, moves and a restore from Recently
  deleted. It is checked by the same pattern `app.board.reopen` uses. The card stores no name,
  project or preview: those are read from the vault tree and the preview cache when it is drawn,
  so they are never stale.
- **Style.** The kind declares a `fill` from the frame's palette choices, through
  ADR-0056; nothing else.
- **Copies.** `target` joins the board fragment's block schema in
  `packages/model/src/fragment.ts` in the same change (ADR-0066),
  so copy, cut, paste and duplicate carry it.

*As built:* `boardLink` joined `BLOCK_KINDS` (then note, sticky and frame), `BOARD_SCHEMA`
went to 4 and `COLLABORATION_PROTOCOL_VERSION` to 3, and the migration from schema 3 wrote only
the number. The target is stored on the block's map as `target` and read only for a kind whose
definition takes one (`fields.target`); a malformed one reads as none, so the card reads
`missing`. The fragment went to version 2 to carry `target`, so a copy links to the same board.

### Commands and agents

Every action is a registered command, so agents get the same abilities through MCP
(mcp.md).

| Command | Kind | What it does | Offered to agents |
| --- | --- | --- | --- |
| `board.block.add` with `kind: "boardLink"` and `target` | Edit | Adds a card | Yes |
| `board.link.retarget { block, target }` | Edit | Points a card at another board | Yes |
| `board.block.read` | Request | Returns a card with `target` and, resolved from the vault tree, `targetName`, `targetProject` and `targetState` (`ok`, `deleted`, `missing`, `self`, or `hidden` for a board outside the reader's scope, with the name and project left out) | Yes |
| `vault.board.create` then `board.block.add` | Vault, then edit | New sub board, run as two commands by the page | Yes, for agents whose scope is the whole vault |
| `app.board.open_link { block }` | View | Opens the linked board in this window and records the way back | No |
| `app.board.back` | View | Goes back one hop (Go back, Alt+Up with nothing selected, Alt+Backspace, the mouse's back button) | No |
| `app.link.follow { block }` | View | Follows a block's link, as its badge or a click does; with nothing named, the last block selected (Ctrl+Shift+Enter) | No |

- **Agents never drive the person's screen**, so opening and Back are view commands, as zoom and
  selection are. An agent follows a link by reading the card's `target` and then reading that
  board with the tools it already has.
- **Scope.** An agent may only link to a board inside its scope, and is refused `not_allowed`
  otherwise, so a link never becomes a way to learn about boards it cannot see. Reading a card
  whose target is outside its scope returns the `target` id with `targetName` and
  `targetProject` left out and `targetState: "hidden"`.
- **Refusals** are by name: a target that is not a vault id is `bad_block` naming
  `arguments.target`; a target the vault does not hold is `no_board`; a card pointing at its own
  board is `self_link`, a new refusal code.

*As built:* `board.block.add` takes `target` in its block, and `board.link.retarget` is
an edit command (`packages/commands/src/linkPlans.ts`), each one undo step. A target that is no
vault id is `bad_block` naming its path (`arguments.target`), a card on its own board is
`self_link`, and `no_board` is checked by the MCP gateway against the agent's vault before the
board is reached, since the board worker holds no vault tree; a board in Recently deleted counts
as one the vault does not hold. `board.block.read` resolves each card through the command's
`answer`, given the vault's boards (`VaultBoards`, from the tree and Recently deleted, built in
`packages/core/src/vaultBoards.ts`); `targetProject` is null for a board at the top of the vault.
The forks are recorded in ADR-0072's addendum.

*As built:* the MCP gateway's `refusedBoardNamed` checks the scope before the vault for every board an edit names (`board.block.add` with a link, `board.link.retarget` and the same inside `board_batch`) and refuses `not_allowed`, so a board outside the scope is refused the same way whether it exists or not. `board.block.read` answers through `scopedVaultBoards(vault, session.mayUse)`, so `resolveLink` returns `hidden`, with no `targetName` and no `targetProject`, for a target outside the scope, for an MCP agent and for the built-in agent alike. A picture an agent asks for (`board_export_image`, `board_export_pdf`, `board_clipboard_copy_image`) is painted with the boards it may use, and a card pointing at any other is drawn "This board is not available to you" with no name and no preview. The files an agent exports (`board_export_files`) are written with the same boards, so such a card reads "This board is not available to you" in Markdown, CSV and JSON Canvas. The person's own reads, pictures and exports have no scope and are unchanged. The tests are `apps/desktop/tests/toolAnswerSchemas.test.ts` (every tool that declares its answer, asked by a limited agent, names no other board), `packages/commands/tests/boardExportCommand.test.ts` (every export format, hidden against a board that never was), `packages/core/tests/boardLinkAgents.test.ts` (the scope refusals for add, retarget and batch, the hidden read, a read-only agent, a lock held by another writer, a disconnect mid-retarget with a lock held, and a new sub board for a whole-vault agent against a limited one), `packages/model/tests/boardLink.test.ts`, `packages/commands/tests/boardLink.test.ts`, `packages/mcp-gateway/tests/renderTool.test.ts`, `packages/core/tests/imageRequests.test.ts`, `packages/app/tests/boardLink.test.tsx` and the "Board hidden from the reader" story.

### The way back

- The window keeps a list of the views it left by following a link, each with the board, the view
  it showed and the block that was pressed (`{ board, camera, block }`), at most 50 entries.
  `app.board.open_link` and a block link add the view left before going on; `app.board.back` takes
  the last entry off and returns to it, opening its board with its view and selection or, for a
  step on the board shown, gliding back to the view. Opening a board any other way empties
  the list.
- The list lives in the page's app state for the window (Zustand), never in the vault and never
  in the core. Restarting the app restores the board that was open without the list, so a restart
  shows no Back button.
- Back is quick because the last three boards shown stay loaded (app-flows.md, section 13): the
  parent draws in the next frame. A parent that has been unloaded opens through the ordinary
  open path.
- If the parent was deleted meanwhile, Back skips it and goes to the entry before it; with none
  left, the button goes.

*As built:* `packages/app/src/wayBack.ts` holds the list's rules (`addStep`, `takeStep`, at
most 50) and the app store keeps the list (`wayBack`) and the view Back arrives at (`arrival`).
`openFromLink(document, block)` in `store.ts` is the entry point the board link card calls: it adds the board shown, its camera and the card, and opens the linked board.
Every other open goes through `openBoard`, which empties the list. The board's controller opens
at the arrival's camera instead of fitting, and selects the card when the board still has it.

*As built:* a step is `{ entry, camera, block, at }`. `hopOnBoard(from)` in `store.ts` adds
the board shown, its camera and the block pressed when a block link goes to blocks of the same
board (called by `goToBlocks` through its `leaving` host, only when some of the blocks are still
there), and `openAtBlocks(document, blocks, from)` adds the same for another board. `goBack` opens
the step's board, or for a step on the board shown sets `viewReturn`, which the board screen takes
once and hands to the controller's `returnTo` (the camera glides, the block is selected if it is
still on the board: `returnPlan`). `addStep` leaves out a step that repeats the last (same board,
same block, within 800 ms). The title bar's button reads "Back to Last view" for a step
on the board shown. Following a link runs `app.link.follow`, which keeps the same address from
being followed twice within 600 ms (`RecentFollows`).
`app.board.back` is a view command, never offered to agents, on Alt+Up with nothing selected
(the `canvas` scope, so Alt+Up with a selection still duplicates upwards), on Alt+Backspace
and on the mouse's back button. `app.board.open_link`, which reads the card's board, came with the card.

### The title bar

The Back button belongs to the title bar for the reasons in ADR-0072: the title bar already says
where you are (ADR-0046), Back is about where you are, and the canvas corner stays free for
content. It is a 32 by 32 icon button with the kit's back arrow, `space-2` from Home and from the
path, with the tooltip and an accessible name of "Back to" and the parent's name. On a narrow
window it stays while the vault and the project give way, since it is the only way back.

*As built:* the title bar draws the kit's `back` part (kit 28) between Home and the path
while the way back leads somewhere, named for the board it goes to: the last step whose board is
still in the vault (`backTarget` in `wayBack.ts`). On Home it is never drawn.

### Rendering

- **Far:** the same colored tile as any card. **Middle:** Pixi draws the card's fill, the name
  and the preview as a texture. **Close:** the React card adds the Open arrow and the states
  above.
- Previews come from the device-only preview cache, read lazily, at most one decode per frame;
  a board without a preview yet shows its minimap tiles, as on the vault home. A board with 1,000
  link cards stays inside the pan and zoom budget in `benchmarks/budgets.json`.

*As built:* the card's look is resolved by the page, never stored: the board controller
keeps a `LinkDirectory` for the board shown and puts one `SceneLink` (state, name, project,
preview) on each link card of every snapshot and patch it hands the scene (`block.link`), the same
object per target while the board shows the same, so `sameDrawing` draws a card again only when
its board changed. When the app store's tree, Recently deleted or summaries change, the
controller asks the directory which looks changed and hands the scene those cards again
(`BoardScene.refreshBlocks`), keeping any gesture shown ahead of the core. Far out (under 15%
zoom, or under 24 pixels high on screen) the card is its fill's tile; from 15% the scene draws the
card with its name and its preview through the drawing's `picture`
(`packages/canvas/src/blocks/boardLink.ts`); from 35% the kit card. The
preview today is the board summary's tiles (the minimap tiles the vault home draws), laid out
once in a 160 by 100 frame (`layoutPreview`, `packages/canvas/src/linkLook.ts`); the scene paints
each board's frame into one texture shared by every card showing that board
(`PreviewTextures`, `previewTextures.ts`), lazily, for cards on screen only, at most one a
frame, and crops it to the card's shape through the texture's frame, never stretched. A tile of a sticky is painted in that sticky's own color (its sticky color's paper in the theme on screen, or its custom color as stored), so a board of yellow, blue, pink and green stickies reads as four colors on its card, and a tile of any other block is painted in its tone. The color travels in the summary's tile (`color`, optional: an older core sends none and the tile takes its tone), and the scene and the card paint it from the same tokens. A preview
image from the device-only preview cache will be painted the same way when that cache arrives. A
copy carries only the `target`, never the look (`sceneFragmentSource`). The 1,000 card board is
`Canvas/Board/Large board, 1,000 board links`, which `deno task storybook:perf` pans and zooms
against `canvas.pan-zoom.links.fps`.

### Search

The card is found by the linked board's name, as the vault's tree has it when the query runs
(ADR-0460): the core finds the boards whose name holds the query's words, at most eight, and asks
the index for the cards that point at them. A rename is found at once. A search result on a card
opens the card's board it sits on with the card selected, not the linked board.

### Export

Every kind ships with its export (AGENTS.md, priority 4).

- **JSON Canvas:** a `file` node pointing at the linked board's own `.canvas` file
  (`Budget.canvas`), the convention Obsidian uses for one canvas inside another, plus
  `notorious:target` with the board id. Exporting a project or vault writes the linked boards
  beside it, so the links work in the exported folder.
- **Markdown:** a line `[Budget](Budget.md)` under a "Linked boards" section, linking to that
  board's exported file.
- **CSV:** one row per card with the linked board's name and id.
- **Image and PDF:** the card as drawn.
- A card whose board is gone exports its last known state as text ("Board not found").

*As built:* `boardLink` in `packages/model/src/blocks/boardLink.ts` writes the formats above
through the export's `ExportLinks` (`packages/model/src/blocks/links.ts`): the `file` node names
the linked board's `.canvas` file from the export's own folder (`Kyoto/Temples.canvas` in a
project's export, `Temples.canvas` for one board), the Markdown line and the CSV row name it by
its name, and a card whose board is not written says "This board was deleted (Old)" or "Board not
found" with its id. A project's export (`AppCore.exportProject`) also writes every board its
cards link to, and those they link to in turn, at its top. The image draws the card as the canvas
does, a plain card in its fill until a request.

## Boundary

This feature deliberately does **not** cover:

- **Nesting in the data.** A sub board is an ordinary board; the vault tree stays Vault, Project,
  Board. The path in the title bar does not grow a "parent" level, because a board can be linked
  from several parents, and the vault home does not show boards inside boards.
- **Showing the other board live inside the card.** The card shows a preview image, not a live,
  editable board. A live embed would load a second board on every board that links to it.
- **Links between vaults.** Links to a frame or to one or more blocks are built, as a link on any item:
  every block can carry a link to a web page or to blocks of a board in this vault
  (a request, ADR-0119: `href` on every block,
  `board.block.link`, Link to on the sticky and shape toolbars and in the selection's menu), and
  Copy link writes a block's or a frame's address (a request,
  ADR-0118). A link to a board of another vault needs a design
  for vaults that are not open.
- **A forward button.** Back walks back up; opening the card again goes forward.
- **Opening in a new window** (Ctrl+click, Open in new window on the card). Windows hold vaults
  one at a time: a vault opens in a window of its own (a request,
  ADR-0256),
  and the core refuses a vault another window already shows (`vault_elsewhere`,
  ADR-0271). A linked board is always in
  the vault on screen, so showing it in a second window needs one vault in two windows first,
  which no decision allows yet; the card has no new window row meanwhile. Opening a board from a
  `notorious://` address outside the app is a later feature too (app-flows.md, section 1).

## Tests

- **Unit:** the `boardLink` definition and its `target` check; `board.link.retarget` and its
  undo; the read's `targetState` for each case; the back list (add, take, cap at 50, emptied by
  any other open, a deleted parent skipped); the fragment schema with `target`; each export.
- **Document level:** add, retarget, copy, paste and duplicate a card through a snapshot, undo
  and redo, and every export; open and back through the page's command runner.
- **Adversarial:** a target of `__proto__`, `constructor`, an id of the wrong length or with
  look-alike characters (refused by path, `Object.prototype` unchanged); a card pasted from
  another vault; the linked board deleted, restored, renamed and moved while the card is shown;
  two people retargeting one card at once (replicas agree); a cycle of boards linking to each
  other walked 60 levels deep (the list stops at 50, nothing hangs); a board name made of
  zero-width, direction-override or markup-shaped text (shown as text); an agent linking to a
  board outside its scope (refused); 1,000 cards on one board at the frame budget; an older build
  opening a board with a card (refused by name).

*As built:* the unit tests are in `packages/model/tests/boardLink.test.ts` (the definition,
the target check, two replicas re-pointing at once, each `targetState`, the fragment, each export
and its reading back, and an older build refusing a schema 4 board by name),
`packages/commands/tests/boardLink.test.ts` (the plans, the undo and the read's answer),
`packages/collaboration-server/tests/boardLinkCommands.test.ts` (through the board actor, every
replica, copy, paste and duplicate) and `packages/core/tests/boardLinkAgents.test.ts` and
`boardLinkExport.test.ts` (the tools agents call, a card pasted from another vault, and the
core's exports). The card's drawing, the names shown as text and the 1,000 card budget were left
to a request, the agent's scope to a request (since built), and opening and Back to a request.

*As built:* `packages/canvas/tests/boardLinkDrawing.test.ts` draws the card far and at
the middle level, each state's line and preview, names of zero-width characters, direction
overrides and markup drawn as plain text, a renamed, deleted, missing and restored board drawing
the card again, the preview laid out with hostile tile values and cropped without stretching,
and the textures painted at most one a call, shared by every card of one board, never retried
when they cannot be painted. `packages/app/tests/boardLink.test.tsx` covers each look, a linked
board renamed, moved, deleted for good and restored, hostile names and ids, the card in each
state in both themes, its rows and toolbar naming registered commands, More blocks, the board
menu and More, the picker's lists, what each link action does, the page's commands with hostile
inputs refused, and a copy carrying only the target; `packages/core/tests/removals.test.ts` the
listing's `documents`. The stories are `Blocks/Board link` (`packages/app/stories/boardLink.stories.tsx`,
plays in `storybook/harness/linkPlays.ts` over a fake vault, `fakeVault.ts`): the card at rest and
selected, each state, Restore, opening every way, its board changing while shown, odd names, New
sub board from the rail, Link a board from the menu and the card at 30%.
