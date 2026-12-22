# @notorious/plugin-drawings

The drawings plugin (ADR-0106): freehand lines drawn with the rail's Pen (P) or highlighter
(Shift+P), each kept as its raw points inside its box. It is the third plugin that owns a block
kind, after the stamps and tables plugins, moved by the block-kind steps of the checklist in
`packages/plugins/README.md` (ADR-0390); its manifest is the `drawings` row of `@notorious/plugins`,
which names this package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/plugin`, `@notorious/canvas/plugin`, `@notorious/app/plugin` and
`@notorious/app/page`, and React. No core package imports it; the app's composition
(`apps/desktop/plugins/page.ts` and `apps/desktop/plugins/model.ts`) does. It hands in no commands
yet, so the core's list does not name it.

## What is here

- `module.ts`: `DRAWINGS_PAGE`, everything the plugin hands the page, and `STROKE_KIND`, its one
  `BlockKindPart`.
- `model.ts` (`@notorious/plugin-drawings/model`): `DRAWINGS_MODEL`, the plugin's model part, with
  the stroke's definition and its writers, for every process that reads a board (ADR-0368).
- `src/strokeDefinition.ts`: the stroke's definition (`STROKE`), its style declaration, and its
  Markdown ("Drawings"), CSV and JSON Canvas writers, the SVG of its line (`strokeSvg`,
  `strokePath`).
- `src/drawingsModel.ts`: `DRAWINGS_MODEL`, data and pure functions with no I/O.
- `src/strokeDrawing.ts`: how the canvas draws a drawing (its outline, worked out once per points
  list and size and kept), its minimap look and what a press on it hits.
- `src/strokeView.ts`: the drawing's view: its add tool (the Pen slot), card, toolbar and instance.
- `src/strokeCard.tsx`: the card above 35%, the same outline as SVG.
- `src/strokeOutline.ts`: the outline as one SVG path, from the drawing's own `strokeOutline`.
- `src/penChoices.ts`: the Pen flyout's choices: the pen, the highlighter, the erasers and the
  lasso.
- `src/drawingsPage.ts`: the parts as the page takes them.

## What stays the core's

What the person's drawings are and what reads them whatever the switch stay in the shared packages:

- The stroke's wire shape (`STROKE_POINTS`, `PEN_TOOLS`, the style fields) is the protocol's.
- Its points (`strokePoints.ts`: simplifying, placing, the precision eraser's cut) and its ink and
  points in its box (`strokeInk.ts`: `strokeInk`, `strokePointsInBox`, `PEN_WIDTH`) are the model's;
  the recognizer Smart drawing runs (`strokeRecognition.ts`) is too.
- The pen's input is the scene's: the live line under the pen (`freehand.ts`, `inkPaint.ts`), the
  `ink` gesture and its pressure, which draw a frame with no lookup per point, and nothing in this
  package runs while a line is drawn.
- The page's side of the pen is the app's: what the line becomes on release (`inkDrawing.ts`), the
  eraser (`eraseDrawings.ts`) and the eraser's and lasso's ids (`eraserChoices.ts`), the pen's
  presets (`blocks/shared/penPresets.ts`) and Smart drawing's rail row.
- `board.stroke.recognize` and the `app.pen.*` commands stay in the shared packages, gated by the
  registry while the plugin is off as the manifest says.

The board schema step that brought drawings in is the core chain's. The plugin's words are its own
(ADR-0401): its English is `words.ts` (`./words`), which the app's second script carries, said
through its words part (`src/drawingsWords.ts`), which its `PagePlugin` hands the page, and
`tests/drawingsWords.test.ts` reads every one in the accented and mirrored languages.
