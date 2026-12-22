# @notorious/canvas

The board drawn on the GPU with PixiJS, with no UI framework: its camera, its spatial index, its
gestures, and the scene that draws blocks, connectors, the selection, locks and other people's
cursors. canvas.md describes how it works and the budgets it is held to.

May depend on, as `tools/boundaries.ts` and engineering.md allow:

- `@notorious/validation`, for reading values from outside.
- `@notorious/model/blocks`, the block definitions without Loro.
- `pixi.js`, the renderer, which only this package imports.
- `perfect-freehand`, which outlines the pen's lines, imported only by `src/freehand.ts` (ADR-0106).

## What is here

Each module opens with a TSDoc header naming its issue and ADR. The modules fall into these groups,
each a part of canvas.md:

- **The scene:** `src/scene/boardScene.ts` and the modules it composes, its layers
  (`sceneLayers.ts`), its listeners and input (`sceneListeners.ts`, `sceneInput.ts` and a module per
  gesture beside it, such as `pressInput.ts` and `moveInput.ts`), one block's drawing
  (`blockSprite/blockSprite.ts`), the overlay over everything (`overlay/sceneOverlay.ts`), the theme
  read from the kit's tokens (`sceneTheme.ts`, `contrastTheme.ts`) and what each frame owes and
  spends (`frameDue.ts`, `frameSlice.ts`).
- **The view:** the camera and its eased zoom (`camera.ts`, `cameraMotion.ts`), the wheel and the
  touchpad (`wheel.ts`), the spatial index and the grids that answer what is on screen
  (`spatialIndex.ts`, `rectGrid.ts`), the grid background (`gridBackground.ts`) and the minimap
  (`minimap.ts`).
- **Level of detail and the card layer:** which form each block is drawn in (`levelOfDetail.ts`),
  the tiles far out (`farTiles.ts`), the kit's cards up close (`cardLayer.ts`), and the folds, the
  peek and the chevron of collapsible cards.
- **Staged loading:** what is on screen first (`loadOrder.ts`, `stagedBlocks.ts`), the tiles and
  fades of what waits (`waitingTiles.ts`, `pictureFades.ts`) and the load's progress.
- **Text:** the text of notes, stickies and text blocks laid out and fitted (`noteLayout.ts`,
  `textLayout.ts`, `textFit.ts`, `textRuns.ts`, `richLine.ts`, `fontWidths.ts`).
- **Connectors:** where they run and how they look (`connectorRoutes.ts`, `connectorDrawing.ts`,
  `lineLooks.ts`), what a press takes and where an end attaches (`connectorHits.ts`,
  `connectorSnap.ts`), their labels, jumps, flow and padlocks, the lines buried under cards, and the
  bend and segment handles.
- **Selection and guides:** the selection's box, handles and turn (`selectionGeometry.ts`,
  `rotateHandle.ts`, `selectionRotation.ts`), what the app is told of it (`selectionReport.ts`), the
  alignment and equal spacing guides (`snapping.ts`, `spacingGuides.ts`) and the size readout.
- **Marks on blocks:** the names above frames and their pins (`nameLabels.ts`, `namePin.ts`,
  `labeledBlocks.ts`), padlocks, link badges, fold counts, reaction pills and tag chips, found among
  the blocks on screen (`blockMarks.ts`, `onScreenMarks.ts`).
- **Frames:** what a clipping frame cuts off and a hidden frame keeps off the screen
  (`frameClip.ts`, `hiddenContent.ts`).
- **Other people:** their cursors, names and selections (`peerCursors.ts`, `peerMotion.ts`,
  `peerLabels.ts`, `peerSelections.ts`).
- **Pictures of the board:** the selection painted off screen for Copy as image and the previews
  (`selectionImage.ts`, `notePicture.ts`, `iconPicture.ts`).
- **`src/blocks/`:** one drawing per kind of block, a file named for each kind in the protocol's
  `BLOCK_KINDS` (`text.ts` draws `textBlock`), with the shared look of a style (`styleLook.ts`) and
  dashed borders (`borderDashes.ts`), the contract every drawing meets (`drawing.ts`), the gesture
  rules derived from the model's definitions (`rules.ts`) and the table that joins them
  (`registry.ts`). A kind a plugin package owns is drawn by that package and joins the table when
  the page is composed (`joinBlockDrawings`, ADR-0364 addendum).
- **`plugin.ts`** (`@notorious/canvas/plugin`): the canvas's side of a block kind a plugin owns, the
  drawing contract and the types a drawing is handed, `rulesOf`, `paintBlock` and `FALLBACK_THEME`;
  the only canvas entry a plugin package imports.
