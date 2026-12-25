# Performance budgets

Every change is held to these budgets, and a change that misses one does not merge. A budget of
kind max must not be exceeded and a budget of kind min must not be undershot. The numbers are in
`benchmarks/budgets.json`, and `deno task budgets` checks that file.

| Budget | Limit | What it measures |
| --- | --- | --- |
| `canvas.pan-zoom.fps` | at least 60 fps | Pan and zoom with 10,000 blocks, lowest frame rate over both gestures, read by the Storybook probe (`deno task storybook:perf`) on the largest board; the plain 1,000 block board is held to the same limit, and `storybook/scripts/thousandZoomRun.ts` reads it alone. A reading counts as ADR-0336 sets out. On a 60 Hz display the lowest reads 58 to 59 for a gesture that misses no frame, which the report shows as a miss; the maintainer words how such a reading is judged, and the limit is not changed |
| `canvas.block-headers.layout` | at most 1 ms | What a settle adds with 10,000 blocks and 400 headers on screen: the headers worked out and their collisions resolved (full, chip, hidden), 95th percentile |
| `canvas.block-headers.hover` | at most 0.2 ms | What one pointer move adds to the block headers with all 400 on screen highlighted: the button under the pointer and the check of a header shown only while highlighted, 95th percentile |
| `canvas.pan-zoom.styled.fps` | at least 60 fps | Pan and zoom with 10,000 styled blocks (fills, dashed and dotted borders, sticky colors, 1,000 frames filled at an opacity), lowest frame rate |
| `canvas.pan-zoom.stickies.fps` | at least 60 fps | Pan and zoom with 10,000 stickies at 25%, each casting its lift from the one shared texture and drawn with its paper's wash, then zoomed on into the kit's cards, lowest frame rate |
| `canvas.pan-zoom.text.fps` | at least 60 fps | Pan and zoom with 10,000 text blocks, lowest frame rate |
| `canvas.pan-zoom.note.fps` | at least 60 fps | Pan and zoom with 10,000 notes, lowest frame rate |
| `canvas.pan-zoom.frame.fps` | at least 60 fps | Pan and zoom with 10,000 frames, lowest frame rate |
| `canvas.pan-zoom.board-link.fps` | at least 60 fps | Pan and zoom with 10,000 board links, lowest frame rate |
| `canvas.pan-zoom.image.fps` | at least 60 fps | Pan and zoom with 10,000 images, lowest frame rate |
| `canvas.pan-zoom.drawing.fps` | at least 60 fps | Pan and zoom with 10,000 drawings, lowest frame rate |
| `canvas.pan-zoom.diagram.fps` | at least 60 fps | Pan and zoom with 10,000 diagrams, lowest frame rate |
| `canvas.pan-zoom.mind-map.fps` | at least 60 fps | Pan and zoom with 10,000 mind map nodes, lowest frame rate |
| `canvas.pan-zoom.comment.fps` | at least 60 fps | Pan and zoom with 10,000 comment pins, and at 1,000 and 100 pins, lowest frame rate |
| `canvas.comments.load-task` | at most 50 ms | The longest task from the first pin mounted to the last while a board of 10,000 comments loads, in one browser task: the layer mounts its pins a few at a time. The browser lists only tasks over 50 ms, so the reading is 0 or a value over 50 |
| `canvas.pan-zoom.group.fps` | at least 60 fps | Pan and zoom with 10,000 groups, lowest frame rate |
| `canvas.pan-zoom.shape.fps` | at least 60 fps | Pan and zoom with 10,000 shapes through the 21 basic outlines, lowest frame rate; the 2,000 shapes among the mixed blocks are read against canvas.pan-zoom.shapes.fps |
| `canvas.pan-zoom.link-card.fps` | at least 60 fps | Pan and zoom with 10,000 link cards for web pages, lowest frame rate; the 1,000 card board is read against canvas.pan-zoom.link-cards.fps |
| `canvas.theme-switch.fps` | at least 60 fps | Switching between the light and dark themes with 10,000 styled blocks, every block's colors drawn again, lowest frame rate |
| `canvas.pan-zoom.links.fps` | at least 60 fps | Pan and zoom with 1,000 board link cards, each drawing its board's name and preview, lowest frame rate |
| `canvas.pan-zoom.link-cards.fps` | at least 60 fps | Pan and zoom with 1,000 link cards for web pages, each with room for its picture, lowest frame rate |
| `export.link-cards.frame` | at most 50 ms | The longest page frame while 1,000 link cards with their kept pictures are painted into an image at 4x, each slice at most 4 ms |
| `export.board.frame` | at most 50 ms | The longest page frame while the 10,000 block board is painted into a picture, at about 0.27x because the canvas holds at most 8,192 pixels a side, each slice at most 4 ms |
| `canvas.pan-zoom.shapes.fps` | at least 60 fps | Pan and zoom with 10,000 blocks, 2,000 of them shapes drawing their own outlines, lowest frame rate |
| `canvas.pan-zoom.turned.fps` | at least 60 fps | Pan and zoom with 10,000 shapes each turned by its own angle, lowest frame rate |
| `canvas.pan-zoom.clipped.fps` | at least 60 fps | Pan and zoom with 10,000 blocks in 200 frames clipping what they hold, lowest frame rate |
| `page.frame-apply` | at most 4 ms | Applying one frame's changes from twenty others writing to the 10,000 block board on screen, merged into one patch, p95 |
| `page.card-commit` | at most 2 ms | A patch to one card on the 10,000 block board, from its frame's apply to React drawing that card, p95 |
| `canvas.pan-zoom.nav-panel.fps` | at least 60 fps | Pan with 10,000 blocks while the navigation panel is opened, closed and opened again (it slides by transform and the layout changes once per toggle), lowest frame rate (the display's frame rate, never below 60) |
| `chat.dock.renderer-resizes` | at most 1 count | Renderer resizes for one dock of the chat's column and for one undock, the larger, with 10,000 blocks: the card's end edge moves by clip while the camera glides and the layout takes its width once, so each is exactly 1. Counted by the host size observer callback (ChatSeams.resized), not Pixi's own resize; read by `deno task storybook:perf --dock` with the pointer idle |
| `chat.dock.fps` | at least 60 fps | Pan with 10,000 blocks while the chat's end strip docks and undocks (card clipped, camera gliding, one resize each), and with the pointer idle, lowest frame rate (the display's rate, never below 60); read by `deno task storybook:perf --dock`, which also reads canvas.pan-zoom.fps and canvas.toolbar-place with the strip closed and held |
| `chat.context.settle` | at most 2 ms | Working out the chat composer's chips and the context a message carries when 10,000 blocks are selected on a board of 10,000: the live selection chip with its cap (100 of 10,000 blocks), the board, project and vault chips and the ids sent, 95th percentile; read by `deno task benchmark:chat-context`, the same function the See popover reads |
| `chat.stream.fold` | at most 4 ms | The page's work in one animation frame to apply the words that arrived while a reply of 100,000 characters streams (the heaviest event the core sends, 16,000 characters): read the event against its schema, fold it into the words in blocks and publish it to the live store, 95th percentile; read by `deno task benchmark:chat-stream`. Reply text drawn on screen redraws only the last block, which a test proves by the identity of the earlier blocks |
| `chat.expand.first-frame` | at most 16.7 ms | From the press that expands the chat's bar into the panel over the 10,000 block board to the first frame in which the glass backplate's clip-path animation is running, with no long task (over 50 ms) in the second after; one frame, so 16.7 ms; read by `deno task storybook:perf --dock` |
| `panel.activity-scroll.fps` | at least 60 fps | Scrolling the Activity log of 10,000 entries, open over the 10,000 block board, while fifteen writers add entries, lowest frame rate (the display's frame rate, never below 60) |
| `canvas.card-move.style-writes` | at most 0.5 count | Writes to a kit card's style attribute while twenty others move blocks on the 10,000 block board for 3 seconds (the kit's rules read the attribute, so each write styles the whole card again); none allowed, so the limit is under one |
| `canvas.lod.p99-frame` | at most 16.7 ms | The mixed 10,000 block board's level of detail scenarios (fitted pan, zoom sweep, fast pan, sweep with 15 writers), 99th percentile frame time |
| `canvas.lod.long-task` | at most 50 ms | The mixed 10,000 block board's level of detail scenarios, longest task on the page |
| `canvas.lod.far-draw-calls` | at most 50 count | The mixed 10,000 block board fitted to the screen and panned, most WebGL draw calls in a frame |
| `canvas.lod.cards-per-frame` | at most 6 count | The mixed 10,000 block board's level of detail scenarios, most kit cards mounted in one frame |
| `canvas.pan-inertia.frame` | at most 0.2 ms | The work pan inertia adds to one frame (the throw stepped on the frame's time and the camera moved), 95th percentile over throws stepped at 120 Hz, with no allocation per frame; the drawing of the frame at 10,000 blocks is held by canvas.pan-zoom.fps |
| `canvas.selection.p95-frame` | at most 16.7 ms | Everything selected on the mixed 10,000 block board (Ctrl+A) while the zoom sweeps from 1% to 400% and back and the pointer moves, 95th percentile frame time |
| `canvas.selection.text.p95-frame` | at most 16.7 ms | Everything selected on the board of 10,000 text blocks (Ctrl+A) while the zoom sweeps from 1% to 400% and back and the pointer moves, 95th percentile frame time |
| `canvas.selection.note.p95-frame` | at most 16.7 ms | Everything selected on the board of 10,000 notes (Ctrl+A) while the zoom sweeps from 1% to 400% and back and the pointer moves, 95th percentile frame time |
| `canvas.selection.frame.p95-frame` | at most 16.7 ms | Everything selected on the board of 10,000 frames (Ctrl+A) while the zoom sweeps from 1% to 400% and back and the pointer moves, 95th percentile frame time |
| `canvas.selection.sticky.p95-frame` | at most 16.7 ms | Everything selected on the board of 10,000 stickies (Ctrl+A) while the zoom sweeps from 1% to 400% and back and the pointer moves, 95th percentile frame time |
| `canvas.selection.board-link.p95-frame` | at most 16.7 ms | Everything selected on the board of 10,000 board links (Ctrl+A) while the zoom sweeps from 1% to 400% and back and the pointer moves, 95th percentile frame time |
| `canvas.selection.image.p95-frame` | at most 16.7 ms | Everything selected on the board of 10,000 images (Ctrl+A) while the zoom sweeps from 1% to 400% and back and the pointer moves, 95th percentile frame time |
| `canvas.selection.drawing.p95-frame` | at most 16.7 ms | Everything selected on the board of 10,000 drawings (Ctrl+A) while the zoom sweeps from 1% to 400% and back and the pointer moves, 95th percentile frame time |
| `canvas.selection.comment.p95-frame` | at most 16.7 ms | Everything selected on the board of 10,000 notes with a comment pin each (Ctrl+A) while the zoom sweeps from 1% to 400% and back and the pointer moves, 95th percentile frame time |
| `canvas.selection.group.p95-frame` | at most 16.7 ms | Everything selected on the board of 10,000 blocks in 1,667 groups (Ctrl+A) while the zoom sweeps from 1% to 400% and back and the pointer moves, 95th percentile frame time |
| `canvas.selection.shape.p95-frame` | at most 16.7 ms | Everything selected on the board of 10,000 shapes (Ctrl+A) while the zoom sweeps from 1% to 400% and back and the pointer moves, 95th percentile frame time |
| `canvas.selection.link-card.p95-frame` | at most 16.7 ms | Everything selected on the board of 10,000 link cards (Ctrl+A) while the zoom sweeps from 1% to 400% and back and the pointer moves, 95th percentile frame time |
| `canvas.selection.alpha.p95-frame` | at most 16.7 ms | Everything selected on the board of 10,000 blocks of every alpha kind (Ctrl+A) while the zoom sweeps from 1% to 400% and back and the pointer moves, 95th percentile frame time |
| `canvas.selection.hover` | at most 1 ms | The same run, handling one pointer move with everything selected, 95th percentile |
| `canvas.lines.walk` | at most 1 ms | One step of the keyboard's walk along lines (board.selection.walk) planned on a board of 10,000 blocks and 10,000 lines: a block to the line leaving it, a line to the next at its block, a line to the block at its end; the best of nine plans of the slowest step (deno task benchmark:line-walk) |
| `canvas.drag.fps` | at least 60 fps | Drag a block with 10,000 blocks on the board, lowest frame rate |
| `canvas.resize.fps` | at least 60 fps | Resize a block by a handle with 10,000 blocks on the board, lowest frame rate |
| `canvas.connectors.drag-200-of-10k` | at most 4 ms | Route again the 400 connectors ending on 200 blocks dragged on a 10,000-block board with 2,400 connectors, one frame of the drag, p95 |
| `canvas.connectors.hub-10k` | at most 16 ms | Route again the 10,000 connectors ending on one dragged block, one frame of the drag, p95 |
| `canvas.connectors.dashes-10k` | at most 16 ms | Cut again the dashes and dots of 10,000 lines between neighboring blocks at a new width, one zoom step far out, p95 |
| `canvas.connectors.elbowed-1000` | at most 4 ms | Route again at right angles 1,000 elbowed connectors whose blocks are dragged, one frame of the drag, p95 |
| `canvas.connectors.curved-1000` | at most 4 ms | Work out and cut into lines 1,000 curved connectors whose blocks are dragged, one frame of the drag, p95 |
| `canvas.connectors.pan-10k` | at most 2 ms | Choose the connectors on screen and cull the line tiles to the view, one frame of a pan at 100% over 10,000 blocks joined by 10,000 connectors, p95 |
| `canvas.connectors.zoom-step-10k` | at most 16 ms | Hand over 10,000 connector paths at a new width and draw again only the line tiles on screen, one zoom step at 100%, p95 |
| `canvas.connectors.avoid-drag-10k` | at most 4 ms | Route again the connectors on 20 dragged blocks and the avoiding lines whose search area a moved block meets, on a 10,000-block board with 2,000 avoiding lines, one frame of the drag, p95 |
| `canvas.connectors.avoid-zoom-step-10k` | at most 8 ms | Route the 2,000 avoiding lines of a 10,000-block board again at a new width, served from what they were searched from, one zoom step, p95 |
| `canvas.connectors.avoid-pan-10k` | at most 2 ms | Choose the connectors on screen and cull the line tiles to the view, one frame of a pan at 100% over a 10,000-block board with 2,000 avoiding lines, p95 |
| `canvas.connectors.avoid-cold-2000` | at most 250 ms | Search 2,000 avoiding lines among the blocks of a 10,000-block board from nothing, as when a board opens |
| `canvas.restack.10k-blocks` | at most 16 ms | Take one block's new stacking key on a 10,000-block canvas index and read every block's stacking number again, p95 |
| `board.arrange.200-of-10k` | at most 16 ms | Bring 200 blocks to the front on a 10,000-block board, planned and applied as one change, p95 |
| `board.unlock-all.10k-blocks` | at most 50 ms | Unlock every block of a 10,000-block board where all are locked, as one change through the board actor, p95 |
| `board.replace.scan.10k-blocks` | at most 200 ms | Find and replace across a 10,000-block board for words that are in no block: every block's title and text and every connector's labels read exactly, nothing planned, through the board actor, p95 |
| `board.replace.all.10k-blocks` | at most 600 ms | Find and replace across a 10,000-block board for words that are in about a quarter of its blocks, replaced in all of them as one change with its undo, through the board actor, p95 |
| `content.plan.keystroke` | at most 16 ms | One keystroke's plan through the content actor on a content document of 10,000 cells: the version read, the owner and floor checks, the edit checked, inverted, applied and committed, p95 |
| `content.query.50k-rows.cold` | at most 150 ms | A view's first window of 120 rows of a 50,000-row content document sorted by one field, through the window query engine on a document just opened: the field's index built in 8 ms slices, the rows read and sorted, the window read, p95 |
| `content.query.50k-rows.warm` | at most 16 ms | A window of 120 rows at any place of a 50,000-row content document sorted by one field, once its index is built: a slice of the view's order and the window's reads, p95 |
| `content.first-edit.1m-cells` | at most 16 ms | The first edit after a dataset of 10,000 rows by 100 columns (1,000,000 cells, one bucket a row, ADR-0438) is opened from its snapshot: one cell set and committed, materializing only that row's bucket, p95 |
| `dataset.view.filled.50-rows.cold` | at most 100 ms | The first 120 rows in the view's order of a 1,000,000-cell dataset just opened from its snapshot, six fields each, through the window query engine, p95 |
| `dataset.view.filled.50-rows.warm` | at most 16.7 ms | The same first 120 rows once the dataset's rows and buckets are read, p95 |
| `content.step.longest-slice` | at most 16 ms | A migration step that rewrites a 10,000-cell column, run in the background in the board worker: its longest slice of writes between two yields |
| `board.undo.500-blocks` | at most 50 ms | Undo one change that added 500 stickies on a 1,000-block board with 16 writers, through the board actor, p95 |
| `board.undo.5000-blocks` | at most 300 ms | Undo one change that added 5,000 stickies (the reference whiteboard's paste limit) on a 1,000-block board with 16 writers, through the board actor, p95: the bound reading each block back from the CRDT allows |
| `board.clipboard-paste.500-cells` | at most 50 ms | Paste 500 spreadsheet cells (20 by 25) as stickies with board.clipboard.paste on a 1,000-block board with 16 writers, as one change through the board actor, p95 |
| `board.clipboard-paste.5000-cells` | at most 600 ms | Paste 5,000 spreadsheet cells (50 by 100, the reference whiteboard's limit) as stickies with board.clipboard.paste on a 1,000-block board with 16 writers, as one change through the board actor, p95: the bound writing each block into the CRDT allows |
| `canvas.open.1k-blocks` | at most 1000 ms | Open a 1,000-block board |
| `canvas.load.order.10k-blocks` | at most 16 ms | Order a 10,000-block board for its first load, the view's blocks and their frames first and the rest by distance, p95: the work before the first block is drawn |
| `canvas.load.preview.read` | at most 30 ms | Read a board's 256 KB cached preview from the app data folder, check it and encode it for the page, p95: the core's share of showing the preview within 100 ms of the open |
| `render.host.core-share` | at most 50 ms | The core's share of a picture of a board no window shows, with a stand-in hidden window that opens and answers at once (render session, host request, restricted bridge, picture request and answer, close), p95: the page's own load and paint are measured on a real build |
| `render.preview.background.core-share` | at most 150 ms | The core's share of a preview painted in the background for a board nobody opened, with a stand-in hidden window that opens and answers at once (two stamps of the board's files, render session, picture request and answer, check and write of the picture, event), from asking for the board to the picture being kept, p95: the page's own paint is measured on a real build |
| `canvas.open.page.1k-blocks` | at most 1000 ms | Open a 1,000-block mixed board on the page as the first load does, the median of seven opens: from the open call on the scene to the frame that drew the last block, with a tile for each block that waits. Leaves out the core's snapshot (canvas.open.1k-blocks) |
| `canvas.open.page.10k-blocks` | at most 1000 ms | Open a 10,000-block mixed board with 5,000 connectors on the page as the first load does, the median of seven opens: until the frame that drew the last block, 250 blocks a frame |
| `canvas.open.first-frame.10k-blocks` | at most 100 ms | Open a 10,000-block mixed board on the page, the median of seven opens: until the first drawn frame of the opened board, the blocks that meet the opening view on the canvas and tiles for the rest |
| `canvas.open.longest-frame.10k-blocks` | at most 100 ms | Open a 10,000-block mixed board on the page, the median of seven opens: the longest time between two frames while it opens, so no slice of the staged load holds the main thread |
| `vault.open.10k-blocks` | at most 1000 ms | Open a 10,000-block board from the vault, cold |
| `vault.open.10k-blocks.with-content` | at most 400 ms | Open a 10,000-block board index and the one dataset document it points at, cold, p95 of 5: the index imported, its boxes read once and culled to the view, the view's blocks read, and the dataset's first 50 rows read through its row order (ADR-0414, held to the 400 ms of board.first-paint.10k-blocks.cold) |
| `registry.read.100-of-50k` | at most 10 ms | Read 100 assets of a 50,000-asset registry by their named fields with get, each round on a registry opened fresh, p95 of 20; also measured with one entry flooded by 200,000 keys and a 5 MB value (ADR-0414) |
| `vault.sign.4kb-chunk` | at most 1 ms | Sign a 4 KB chunk with the device's Ed25519 key through Web Crypto, the mean of 2,000 (vault format 3) |
| `vault.verify.4kb-chunk` | at most 1 ms | Check a 4 KB chunk's Ed25519 signature through Web Crypto, the mean of 2,000 (vault format 3) |
| `content.hop.keystroke` | at most 4 ms | A keystroke-sized cell edit from a board worker to the content actor in the content worker pool and its update back, p95: a quarter of canvas.keystroke (ADR-0414) |
| `content.board-stall.query` | at most 16 ms | A keystroke into a 1,000-block board on its board worker, from its command to its answer, while the content worker pool loads 200,000-cell datasets and writes 10,000 cells at a time, p95, the worse of the two loads: content actors never run in a board worker (ADR-0414 §3, ADR-0436); the second load is the window queries of ADR-0437 themselves, cold sorted windows of a 50,000-row document asked for without a pause |
| `content.compact.1m-cells` | at most 2000 ms | Compact a bucketed 1,000,000-cell content document written by 15 writers in a process of its own, as the compaction worker does: its last snapshot and the chunk since imported, the snapshot written by the route ADR-0414 chooses, never aborted |
| `vault.save-stall.compaction` | at most 50 ms | The slowest acknowledgment of a board's save while the compaction worker compacts a 1,000,000-cell content document and the 50,000-entry asset registry from their files |
| `canvas.keystroke` | at most 16 ms | Keystroke to screen in a note, and in a cell of a table of 1,000 rows |
| `solve.note` | at most 50 ms | Work out a 400 line note again on its warm engine after a keystroke, p95 |
| `canvas.sticky-fit` | at most 2 ms | Fit a sticky's 3,000 characters to its box after a keystroke, p95 |
| `canvas.toolbar-place` | at most 0.2 ms | Place the context toolbar after the selection moves, with 10,000 blocks, mean of 60 |
| `canvas.context-toolbar.frame` | at most 0.5 ms | The context toolbar's own time per frame drawn (placing and showing it, and React drawing it) while panning, zooming, someone else moving the selection or an arrow held, with one block or all 10,000 selected, mean over each scenario |
| `canvas.memory.10k-blocks` | at most 500 MB | Memory with 10,000 blocks |
| `canvas.minimap.frame` | at most 1 ms | Minimap cost per frame |
| `collab.change-to-all.15-writers` | at most 50 ms | A change reaching every client with 15 writers |
| `collab.duplicate-to-all.1k-blocks` | at most 50 ms | 1,000 blocks duplicated as one change reaching every one of 15 clients, p95 |
| `collab.remove-to-all.2k-blocks` | at most 50 ms | A frame holding 2,000 blocks removed with its contents as one change reaching every one of 15 clients, p95 |
| `collab.move-to-all.10k-blocks` | at most 50 ms | A drag of 10,000 blocks, one board.block.move each in one run, reaching both clients on the board, p95 |
| `collab.style-to-all.10k-blocks` | at most 50 ms | One fill set on 10,000 blocks reaching every one of 15 clients, p95 |
| `mcp.agents-per-board` | at least 50 agents | Agents connected to one board within the read and write budgets |
| `mcp.read.p95` | at most 10 ms | An MCP read at p95 with 50 agents |
| `mcp.write-to-all` | at most 50 ms | An MCP write reaching every client |
| `code-mode.preamble.tokens` | at most 1000 count | Code Mode's always-loaded preamble for a key that reaches everything, in tokens at 3.6 characters a token |
| `code-mode.isolate.start` | at most 50 ms | Code Mode: a fresh isolate's cold start, a new QuickJS instance in a new memory made by a loaded isolate host, to ready and fenced, at the 95th percentile |
| `code-mode.isolate.ready` | at most 5 ms | Code Mode: a run's start from a ready isolate, type strip included, at the 95th percentile |
| `code-mode.check` | at most 100 ms | Code Mode: a warm type check of a 200-line script against the shipped declarations, at the 95th percentile |
| `code-mode.run.grid50` | at most 250 ms | Code Mode: the 50-sticky grid run end to end, script to answer, median |
| `search.query.100k.mid` | at most 30 ms | Results as you type, 100,000 blocks, mid-range laptop |
| `search.describe.100k` | at most 120 ms | What the page's search results say: the title and snippet of the 20 best hits of a query, read from their boards, 100,000 blocks over 100 boards, mid-range laptop (ADR-0478, 120 ms by ADR-0494) |
| `search.query.100k.weak` | at most 80 ms | Results as you type, 100,000 blocks, weak laptop |
| `search.dataset.memory` | at most 150 MB | The search worker's memory for ten datasets of 50,000 rows by 20 columns held at once as their own entries, each capped at the core's search text, beside the board index's own budget |
| `vault.walk.5k-docs` | at most 2000 ms | Which of 5,000 content documents need search to read them again: each named by its saved version from its chunk names (no chunk read), then answered cold from the vault's versions file, in the background lane (deno task benchmark:content-walk) |
| `search.edit-searchable` | at most 200 ms | An edit becoming searchable |
| `search.memory.100k` | at most 150 MB | Index memory, 100,000 blocks |
| `search.rebuild.100k.weak` | at most 120000 ms | Full rebuild of 100,000 blocks on a weak laptop |
| `search.reopen.first-answer.100k` | at most 5000 ms | Search answering from its saved files after a vault of 100,000 blocks is opened again, through the core and the search worker, from opening to the first answer that finds something |
| `search.reopen.compared.100k` | at most 60000 ms | Every board of a vault of 100,000 blocks compared with its history after it is opened again with saved search files, through the core and the search worker, from opening to the last board |
| `relationships.edit.10k` | at most 1 ms | An edit read into the relationship index of a 10,000-block board, 95th percentile |
| `relationships.read.10k` | at most 10 ms | A block read with its relationships on a 10,000-block board, 95th percentile |
| `relationships.graph.1k` | at most 10 ms | A relationship read of a whole 1,000-block board at its default budget, 95th percentile, within the MCP read budget |
| `cards.collapse.10k` | at most 16 ms | Collapsing 10,000 cards in one command |
| `cards.collapse.opened.10k` | at most 16 ms | Collapsing 10,000 cards in one command, the first time after a board opens and rests, p95 |
| `cards.collapse.imported.10k` | at most 16 ms | Collapsing 10,000 cards in one command, the first time after another device's changes arrive, p95 |
| `layout.tree.10k` | at most 50 ms | Laying 10,000 blocks joined as a random tree out as a tidy tree, the engine alone, p95 |
| `layout.mind-map.10k` | at most 50 ms | Laying 10,000 blocks joined as a random tree out as a mind map, the engine alone, p95 |
| `layout.mind-map.keystroke-1k` | at most 4 ms | Laying 1,000 blocks joined as a random tree out as a mind map with the mind map's own gaps, the engine alone, which is the layout a Tab or an Enter in a mind map adds to reading it, p95 |
| `layout.radial.10k` | at most 50 ms | Laying 10,000 blocks joined as a random tree out as a radial tree, the engine alone, p95 |
| `layout.circle.10k` | at most 50 ms | Laying 10,000 blocks joined as a random tree out on one circle, the engine alone, p95 |
| `layout.layers.10k` | at most 250 ms | Laying 10,000 blocks joined as a random tree out as a layered flow, the engine alone, p95 |
| `layout.force.10k` | at most 1500 ms | Spreading 10,000 blocks joined as a random tree by forces, the engine alone, p95 |
| `layout.grid.10k` | at most 50 ms | Laying 10,000 blocks of many sizes out as a grid in reading order, the engine alone, p95 |
| `layout.pack.10k` | at most 100 ms | Packing 10,000 blocks of many sizes tightly, largest first, at three widths, the engine alone, p95 |
| `speech.final-text` | at most 1000 ms | Final dictated text after a pause, mid-range laptop |
| `speech.streaming-words` | at most 300 ms | Streaming words appearing while speaking |
| `core.switch.1k-blocks` | at most 100 ms | Switching to a loaded 1,000-block board, the core's part, at p95 |
| `app.first-paint.board` | at most 100 ms | On the built app, from the press on a board's card on Home to the first frame the page painted with the board's canvas, opening the 10,000-block board, p95 over at least 10 opens (design specification 4.11, deno task smoke:first-paint-board, measured locally on Windows, ADR-0336) |
| `app.first-paint.home` | at most 100 ms | On the built app, from the press on Home to the first frame the page painted with Home's frame and its card skeletons or cards, with 1,000 boards in the vault, p95 over at least 10 opens (design specification 4.11, deno task smoke:first-paint-home, measured locally on Windows, ADR-0336) |
| `home.scroll.frame` | at most 16.7 ms | The 95th percentile page frame while Home's grid and then its list scroll from the top to the end and back, 120 px a frame, with 1,000 boards in one project, over two passes after a warm-up pass (deno task storybook:home-scroll, measured locally on Windows, ADR-0336) |
| `home.starred-toggle.frame` | at most 50 ms | The longest page frame in the second after each press of Home's Starred only, on and off, with 1,000 boards in one project and 100 starred, over two rounds after a warm-up round (deno task storybook:home-starred, measured locally on Windows, ADR-0336) |
| `app.skeleton.swap` | at most 16.7 ms | On the built app, the longest gap between two frames from the first frame of a 500-block board to a quarter second after its content arrived, so the cross fade holds 60 fps, p95 over at least 10 opens (design specification 4.11, deno task smoke:skeleton-swap, measured locally on Windows, ADR-0336) |
| `app.switch.1k-blocks` | at most 100 ms | Switching between two loaded 1,000-block boards on the built app, from the person's press on the board's name in the boards menu to the first frame the page drew with the new board's blocks (unsubscribing, the snapshot crossing the bridge, the scene taking it), at p95 over at least 20 switches |
| `app.board-mirror.build` | at most 2 ms | Building the screen reader mirror of a 10,000-block board: the window of at most 50 blocks round the selected one, with names, places and counts, 95th percentile |
| `core.keystroke.20-agents` | at most 16 ms | A keystroke reaching the core and back while twenty agents write, at p95 |
| `core.agent-write.20-boards` | at most 50 ms | An agent's write reaching its board's clients with twenty agents on twenty boards, at p95 |
| `core.request.p95` | at most 2 ms | A page request to the core and back, at p95 |
| `core.restart.usable-again` | at most 15000 ms | A core that fails, started again by the host's watchdog, from the failure until its board takes a write and shows it beside the note written before, the slowest of three restarts |
| `core.free.closed-boards` | at most 16 ms | Closing 100 boards of 1,000 blocks, every block read ahead, and freeing them a board to a task: the longest a thread is held, by one board's free or by a batch of the finalizers left to the runtime after a collection (measured 340 to 375 ms let go) |
| `core.board-recovery.1k-blocks` | at most 1000 ms | A board worker that fails while a page follows its loaded 1,000-block board, with notes told done and notes on their way, from the failure until the page has followed the board again, its view holds every note told done and the board has taken a new write, the slowest of five recoveries |
| `core.board-cost.error` | at most 25 percent | The most the core's count of a loaded board's memory differs from the memory it takes, over boards of 200 notes, 2,000 notes and 4,000 notes of long repeated text, each opened in a process of its own as the board worker and the vault worker hold it |
| `content.memory.per-table` | at most 30 MB | The memory of every copy of one edited 10,000 row by 20 column dataset of the tables plugin across every worker, the content worker's WebAssembly high water included, once its first 120 rows are read |
| `core.memory.50-boards-10-tables` | at most 1500 MB | The app's memory with fifty boards loaded and ten 10,000 row by 20 column datasets of the tables plugin open in the content worker, each with its first 120 rows read |
| `vault.held.classify.200-chunks` | at most 2000 ms | Classifying 200 pending own chunks of a 10,000-block board for the held rule, none touching an outdated plugin (the worst case, every chunk read), opening the document included, as the vault worker does for a sync pass after a device was away |
| `core.memory.50-boards` | at most 1500 MB | The app's memory with fifty boards loaded |
| `history.scrub.10k-blocks` | at most 16 ms | A replay frame while dragging the playhead over a 10,000-block board's history, at p95, with an agent writing to the live board |
| `history.open.10k-blocks` | at most 8000 ms | Opening History on a 10,000-block board with about 5,000 changes, reading the whole history, the first time since the worker started |
| `history.reopen.10k-blocks` | at most 500 ms | Opening History on the same board again after the first session closed and the board took 20 more changes |
| `history.since.10k-blocks` | at most 500 ms | The first page of what others changed on a 10,000-block board since a point about 10,000 changes back, at p95, from asking to open the board, the history worker's start included |
| `app.reopen.first-frame` | at most 50 ms | Opening the window again from the tray (its Open, a click or double click on the icon, or a second start) on the built app: from show to the page's next frame, with the page kept as it was left, no new web view and no launch screen. A page that started again is a miss whatever the time |
| `app.fonts.size` | at most 0.95 MB | All the typeface files the build carries for a block's text and the kit (Latin and Cyrillic subsets in WOFF2, ADR-0252), in megabytes: the kit's two written into the page and the rest handed to it by the core on first need (ADR-0264). Noto Sans, the canvas face, is counted with the script faces since ADR-0415 (app.fonts.scripts.size) |
| `app.fonts.inline.size` | at most 0.12 MB | The typeface files written into the page itself, before base64 (the kit's Bricolage Grotesque and DM Mono, whose text is the page's chrome from the first paint, ADR-0264), in megabytes. The block faces are not in the page, which took about 1.0 MB of base64 out of its style sheet |
| `app.fonts.cjk.size` | at most 18.5 MB | All the CJK font slice files the build carries (Noto Sans SC, TC, JP and KR cut by unicode-range, ADR-0261), in megabytes. They are handed to the page a slice at a time on first need, so they are not in the page |
| `board.migrate.10k-blocks` | at most 2500 ms | Migrate a 10,000-block board with a step that changes every block (renames a key, adds a default, converts a value) and checks each block's shape before and after, dry run on a copy included, p95: a one-time cost on the first open of a board after an update, off the page's thread |
| `board.migrate.noop-chain.10k-blocks` | at most 5 ms | Migrate a 10,000-block board through 25 steps that write only the new number, as most steps do, p95: it must not depend on the board's size |
| `app.fonts.cjk.slice.size` | at most 0.12 MB | The largest single CJK font slice, in megabytes: the most one request hands the page, and the most a first CJK character costs to load (ADR-0261) |
| `board.first-paint.1k-blocks` | at most 100 ms | A 1,000-block board's first paint from its index, cold, p95; the core's share with deno task benchmark:first-render, the drawn frame with smoke:windows --first-paint once pointed blocks are on the board |
| `board.first-paint.10k-blocks.cold` | at most 400 ms | A 10,000-block board's first paint, not loaded: the index imported, boxes read once and culled to the view, the view's blocks read, p95 (ADR-0414 §10); the core's share with deno task benchmark:first-render |
| `board.boxes.read.10k-blocks` | at most 40 ms | A 10,000-block board's boxes read once as the boxes root's shallow value, cold, p95 (ADR-0414 section 1, a request: 30 to 32 ms measured with two keys a block); deno task benchmark:first-render |
| `board.first-paint.10k-blocks.loaded` | at most 100 ms | A loaded 10,000-block board's first paint: boxes culled to the view and the view's blocks read, p95 (ADR-0414 §10); the core's share with deno task benchmark:first-render |
| `block.skeleton.frames` | at most 0.5 count | Frames in which a pointed block in view draws neither its skeleton nor its content while content streams in during a pan (deno task benchmark:first-render); none allowed, so the limit is under one |
| `canvas.stream.longest-frame` | at most 16.7 ms | The longest frame of the content loading's work while pointed blocks stream in during a pan at the close level (deno task benchmark:first-render); the drawn frame joins once pointed blocks are on the board |
| `canvas.zoom-out.200-tables.loads` | at most 0.5 count | Content loads started while 200 pointed tables are panned below CLOSE_ZOOM (ADR-0414 §10, deno task benchmark:first-render); none allowed, so the limit is under one |
| `canvas.zoom-out.200-tables.frame` | at most 16.7 ms | The p99 frame of the content loading's work while 200 pointed tables are panned below CLOSE_ZOOM (ADR-0414 §10, deno task benchmark:first-render) |
| `table.window.filled.cold` | at most 100 ms | A pointed table's first window (60 rows, six fields) in the page's content host from the load being asked, on a 50,000-row dataset just opened, p95 (ADR-0414 §9, deno task benchmark:table-windows); the drawn frame joins with the table's view on the board |
| `table.window.filled.warm` | at most 16.7 ms | The same first window once the engine has read the dataset's rows, p95 (ADR-0414 §9, deno task benchmark:table-windows) |
| `table.scroll.50k-rows` | at most 16.7 ms | The longest slice the page runs on its own thread while the scroller shows a 50,000-row table one window at a time and then jumps to a hundred places: the call that shows rows and each window's arrival (ADR-0414 §9, deno task benchmark:table-windows); the engine's answer runs in the content worker |
| `table.page.memory` | at most 5 MB | How much more the page's scroller holds once it has shown the whole of a 50,000-row table than for a 5,000-row one: flat in the row count, the windows in view only (ADR-0414 §9, deno task benchmark:table-windows) |
| `core.new-board.ready` | at most 250 ms | The core's share of New board, from the create to a board that has taken its first write, p95 through the real core and its workers (deno task benchmark:new-board) |
| `core.vault.create.ready` | at most 1500 ms | Create vault, from the command to the new vault open in its own worker, p95 through the real core with a crash journal folder (ADR-0434 §19, deno task benchmark:vault-start): one worker, begun while the key store is read, and the asset registry written behind the answer |
| `core.vault.open.ready` | at most 1000 ms | Opening a vault the person knows, from the command to the vault open in its own worker, p95 through the real core (ADR-0434 §19, deno task benchmark:vault-start) |
| `vault.tree.take-in.small` | at most 50 ms | The vault worker taking in one small change another device wrote to a vault tree of 100,000 entries, from the change on disk to the change in the held tree, p95 (ADR-0600, deno task benchmark:tree-take-in) |
| `app.new-board.interactive` | at most 500 ms | From the press on New board, Blank, to a board that takes a click and typing, p95 on the built app on Windows; the new board's canvas and name show at once, so this holds the create and the first load |
| `app.sticky.editor-focus` | at most 50 ms | From the press that makes a sticky to its editor holding focus, p95 on the built app on Windows; keys typed in between go to the editor |
| `app.fonts.scripts.size` | at most 2.5 MB | All the slice files of the canvas faces (Noto Sans and Noto Sans Mono in every Fontsource subset) and the script faces (one Noto Sans face for each of Arabic, Hebrew, the Indic scripts, Thai, Lao, Khmer, Myanmar, Armenian, Georgian and Ethiopic), in megabytes (ADR-0415). The core hands them to the page a slice at a time: the canvas faces' Latin, Cyrillic and Greek as the page starts, the rest on first need, so none is in the page |
| `app.fonts.scripts.slice.size` | at most 0.21 MB | The largest single slice of a canvas face or a script face, in megabytes: the most one request hands the page, and the most a first character of a script costs to load (ADR-0415) |
