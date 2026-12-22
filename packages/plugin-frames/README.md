# @notorious/plugin-frames

The frames plugin (a request, ADR-0387): named regions that hold other blocks, drawn with the rail's
Frame tool (F) at a preset's size or any size, renamed in the band above them, hidden behind a
cover, clipped at their edges, fitted to what they hold, ordered and removed keeping what they hold.
It is the first plugin that owns a container kind; its manifest is the `frames` row of
`@notorious/plugins`, which names this package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/fragment`, `@notorious/canvas/plugin`, `@notorious/app/plugin`,
`@notorious/app/page`, and React. No core package imports it; the app's composition
(`apps/desktop/plugins/core.ts` and `page.ts`) does.

## What is here

- `module.ts`: `FRAMES_PAGE`, everything the plugin hands the page, `FRAME_KIND`, its one
  `BlockKindPart`, and the drawing's, view's and flyout's parts a plugin that depends on frames
  reads.
- `commands.ts` (`@notorious/plugin-frames/commands`): `FRAMES_COMMANDS` and the plans, data only,
  for the core, its MCP gateway and the board worker.
- `src/frameCommands.ts`: the nine board edits, `board.frame.preset`, `.wrap`, `.fit`, `.hide`,
  `.show`, `.clip`, `.reorder`, `.organize` and `.unwrap`.
- `src/framePlans.ts`: framing blocks and fitting frames to what they hold.
- `src/frameOrderPlans.ts`: moving frames in the board's order of frames, and organizing them.
- `src/frameDrawing.ts`: how the canvas draws a frame, its cover, its name band and its name label.
- `src/frameView.ts`: the frame's view: its add tool, card, editing, toolbar and menu rows.
- `src/frameCard.tsx`: the kit Frame as the card, with its own fill and border and the hidden cover.
- `src/frameNameEditor.tsx`: renaming a frame in its band, loaded on the first edit.
- `src/frameToolChoices.ts`: the Frame flyout's presets and the size a click places.
- `src/frameToolbar.ts`: Format, Hide contents, Clip content, Fit to contents and Select contents.
- `src/frameViewCommands.ts`, `src/frameViewHandlers.ts`: the person's frame view commands with
  their keys and handlers (ADR-0396): Create frame, Remove frame keeping contents, Collapse all in
  frame, the Frames panel's switch and view, and going to, stepping through and adding frames.
- `src/framesPanel.tsx`: the Frames panel, docked at the board's edge through `boardPanels`
  (ADR-0399): the rows in the order of frames, List or Thumbnails, a row's click, rename and More
  menu, and the long list drawn only where it is in view. It reads the board's frames and what their
  pictures are painted with from `BoardPanelProps.frames`, never the board's controller.
- `src/frameRowMoves.ts`: the frames a dragged row takes and the reorder a drop or Alt with Up or
  Down runs.
- `src/frameThumbnails.ts`: the pictures of the Thumbnails view, painted for the rows in view, one
  at a time, through the board's `FramePictures`, and kept for each board (`thumbnailsOf`).
- `src/framesPage.ts`: the parts as the page takes them.

## For a plugin that depends on frames

The presentations plugin depends on frames through its manifest's `dependsOn`, so it may import this
package, though it needs none of it: its slides are the core's order of frames, read through its
board part's host. What it may import: `FRAME_KIND`, `FRAME_VIEW` and `frameMenuRows`,
`FRAME_DRAWING` with `FRAME_NAME_BAND` and `FRAME_NAME_LABEL`, and `FRAME_CHOICES` and
`framePresetFor` from the main entry; `FRAMES_COMMANDS`, `planWrap`, `planFit`, `planReorder` and
`planOrganize` from `./commands`. The order of frames it steps through is the core's (`inFrameOrder`
in `@notorious/model/blocks`).

## What stays the core's

The frame is the board's one container kind, and what it holds is board data that the core keeps and
other features read whatever the switch, so it is not here:

- The frame's definition (`FRAME` in `packages/model/src/blocks/frame.ts`), with its writers: the
  model reads `canContain` from it for membership, nesting and removal, and every process reads it.
  The plugin hands the model no part.
- Membership: a block's `parent`, `board.block.reparent`, capture of a dragged block, a frame's
  contents, removal with `board.block.remove` and `planUnwrap`, which `board.frame.unwrap` runs.
- What a frame stores: its preset, hidden content, clipping and place in the order of frames
  (`FRAME_ORDER` in `@notorious/commands`), and the canvas's clipping and covers.
- The layout reading every layout command shares (`boardFitSource`, `FitSource` and
  `MAX_LAYOUT_BLOCKS` in `@notorious/commands`).
- The order of frames (`frameRows`, `steppedFrame`), which the Frames panel, Duplicate's Alt with an
  arrow and the presentations plugin's slides read, and the painting of a frame's picture
  (`BoardFramePictures`, the board's image source and `selectionPng`), which the board hands the
  panel as `FramePictures` and tells of each change and of closing.

With the plugin off, a stored frame loads, saves, merges and exports byte for byte, shows as the
read-only placeholder, and its members keep their places; the Frames panel is not drawn and nothing
asks for a frame's picture. The plugin's words are its own (ADR-0401): its English is `words.ts`
(`./words`), which the app's second script carries, said through its words part
(`src/framesWords.ts`), which its `PagePlugin` hands the page, and `tests/framesWords.test.ts` reads
every one in the accented and mirrored languages.
