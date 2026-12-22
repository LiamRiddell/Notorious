# @notorious/plugin-diagrams

The diagrams plugin (a request, ADR-0334): a Mermaid diagram on the board, its source stored as its
text, drawn on its card and edited where it sits beside its drawing as it is typed. It is one of the
plugins that own a block kind, as the images plugin is (ADR-0391); its manifest is the `diagrams`
row of `@notorious/plugins`, which names this package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/plugin`, `@notorious/canvas/plugin`, `@notorious/app/plugin`,
`@notorious/app/page` and `@notorious/app/fieldEditor` (from the editor only, which the view loads
on the first edit), and React. No core package imports it; the app's composition
(`apps/desktop/plugins/`) does.

## What is here

- `module.ts`: `DIAGRAMS_PAGE`, everything the plugin hands the page, and `MERMAID_KIND`, its one
  `BlockKindPart`.
- `commands.ts` (`@notorious/plugin-diagrams/commands`): `DIAGRAMS_COMMANDS`, the agent's
  `board.mermaid.export` and `board.mermaid.check`, data only, for the core, its MCP gateway and the
  board worker.
- `model.ts` (`@notorious/plugin-diagrams/model`): `DIAGRAMS_MODEL`, the plugin's model part, with
  the diagram's definition, for every process that reads a board (ADR-0368).
- `src/diagramDefinition.ts`: the diagram's definition (`MERMAID`), its size, its inset, its source
  limit and its Markdown, CSV and JSON Canvas writers.
- `src/diagramsModel.ts`: `DIAGRAMS_MODEL`, data and pure functions with no I/O.
- `src/diagramsCommands.ts`: `board.mermaid.export` and `board.mermaid.check`, which read the core's
  inputs.
- `src/diagramDrawing.ts`: how the canvas draws a diagram: its card, its drawing fitted inside it,
  and its type's words while it is drawn or cannot be.
- `src/diagramView.ts`, `src/diagramCard.tsx`, `src/problemWords.ts`: the diagram's view, its tool
  (Shift+M), its Edit and export rows, its card close up and the words of a problem.
- `src/diagramEditor.tsx`, `src/editorLayout.ts`, `src/liveDrawing.ts`, `src/sourceLook.ts`,
  `src/sourceTokens.ts`, `src/problemPlace.ts`: the editor, loaded on the first edit with
  CodeMirror's second script; its room in the diagram's own bounds, the drawing that follows the
  typing once it rests, and the source's numbered lines, colors and problem mark.
- `src/diagramsPage.ts`: the parts as the page takes them.

## What stays the core's

The diagram interface and its Mermaid adapter (`@notorious/diagrams`), the only code that imports
Mermaid, with its refusal of directives, scripts, handlers and outside addresses; the page's one
renderer (`diagramRenderer.ts`), the board's drawings of its diagrams (`boardDiagrams.ts`,
`diagramDecode.ts`) and the contract the editor draws through (`diagramDrawings.ts`); the exports of
a board's diagrams as SVG and `.mmd` and the answer to `board.mermaid.export` (`diagramExport.ts`,
`imageRequests.ts`), the PNG painted by the window as every picture is; what a Mermaid source is
(`packages/model/src/blocks/mermaidSource.ts`: its keyword and type, its fence and its file
extension), which the core's import and a note's reader take; the board's schema step that brought
the kind; and the zoom that keeps an edited block clear of the rail (`readingCamera.ts`). The
diagram's wire shape (`BLOCK_KINDS`) is the protocol's. The plugin's words are its own (ADR-0401):
its English is `words.ts` (`./words`), which the app's second script carries, said through its words
part (`src/diagramsWords.ts`), which its `PagePlugin` hands the page, and
`tests/diagramsWords.test.ts` reads every one in the accented and mirrored languages.
